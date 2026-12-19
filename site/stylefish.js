/* StyleFish: Stockfish variant move selector that hunts non-Objective style moves
 * while staying within Stockfish's 1600-Elo comeback budget (~600-900cp in complex
 * middlegames) and maximizing style variety without spamming one label.
 *
 * UMD module: works in both the browser (window.SFStyleFish) and Node.js.
 */
(function (root, factory) {
  var analysis = (root && root.SFAnalysis) || (typeof require === "function" ? require("./analysis-core.js") : null);
  var book = (root && root.SFOpeningBook) || null;
  if (!book && typeof require === "function") {
    try { book = require("./opening-book.js"); } catch (_) { book = null; }
  }
  var api = factory(analysis, book);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SFStyleFish = api;
}(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this, function (SFAnalysis, SFOpeningBook) {
  "use strict";

  var FILES = "abcdefgh";
  var VALUE = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 20000 };

  // Base flair values for every non-Objective grade key.
  // Objective moves (best..catastrophe) intentionally have no base style value
  // and serve purely as the fallback when no safe style move exists.
  var BASE_STYLE_SCORE = {
    galaxy_brain:   132,
    double_blorn:   124,
    brilliant:      118,
    underpromotion: 115,
    oracle:         112,
    quiet_genius:   108,
    stalemate_trap: 106,
    swindle:        104,
    blorn:          100,
    zwischenzug:     98,
    desperado:       96,
    flex:            94,
    lifeline:        92,
    tricky:          88,
    great:           82,
    bullet_reflex:   95,
    premonition:     86,
    rollercoaster:   66,
    miss:            56,
    cheap_shot:      54,
    poisoned:        52,
    mouse_slip:      50,
    botez_gambit:    48,
    book:            34,
    forced:          10
  };

  // Recovery threshold: once StyleFish has spent enough eval to sit <= -550 cp,
  // it stops paying extra eval for traps/negatives and plays sound Positive,
  // Stalemate Trap, Swindle, or Stockfish Best moves to climb back and win.
  var RECOVERY_MODE_CP = -550;

  function now() {
    return typeof performance === "object" && performance.now ? performance.now() : Date.now();
  }

  function gradeMeta(key) {
    return (SFAnalysis && SFAnalysis.GRADE_META && SFAnalysis.GRADE_META[key]) || null;
  }

  function isObjectiveKey(key) {
    var meta = gradeMeta(key);
    return !meta || meta.category === "objective";
  }

  function countNonKingPieces(board) {
    if (!board) return 0;
    var count = 0;
    var squares = Object.keys(board);
    for (var i = 0; i < squares.length; i++) {
      var p = board[squares[i]];
      if (p && p.toUpperCase() !== "K") count++;
    }
    return count;
  }

  function boardComplexity(board) {
    // 0.0 at <= 6 non-king pieces (simplified endgame), 1.0 at >= 24 pieces (full middlegame).
    var n = countNonKingPieces(board);
    return Math.max(0, Math.min(1, (n - 6) / 18));
  }

  // Stockfish 3200 can recover from roughly 600-900 cp down against a 1600 human
  // in complex positions, but needs tighter margins as pieces come off the board.
  function comebackFloorCp(board, key, category, currentBestCp) {
    var c = boardComplexity(board);
    if (category === "positive" || key === "forced" || key === "book") {
      return -Infinity; // Positive moves are Best/Excellent; forced has no choice.
    }
    if (key === "stalemate_trap" || key === "swindle") {
      return -Infinity; // Desperation resources specifically for lost positions.
    }
    if (key === "reverse_uno") {
      return Infinity; // Never allowed: never trade a forced mate for getting mated.
    }
    if (category === "trap") {
      // Tricky / Blorn / Double Blorn: -800 cp in complex middlegame -> -450 cp in bare endgame.
      var trapFloor = -Math.round(450 + 350 * c);
      return Math.max(-850, trapFloor);
    }
    if (category === "negative") {
      if (key === "miss") return -60;
      if (key === "botez_gambit") {
        // Up to a full queen (~850 cp) ONLY in complex middlegames when not already down.
        if (c < 0.65 || (currentBestCp != null && currentBestCp < -50)) return Infinity;
        return -850;
      }
      if (key === "cheap_shot") {
        // Cheap shot only exists when already <= -150; allow within middlegame comeback zone.
        return c >= 0.45 ? -Math.round(500 + 250 * c) : -500;
      }
      // mouse_slip, poisoned, rollercoaster: -650 cp in middlegame -> -350 cp in endgame.
      return -Math.round(350 + 300 * c);
    }
    return -500;
  }

  function createSideHistory() {
    return {
      counts: Object.create(null),
      recent: [],
      entries: [],
      totalStyleMoves: 0,
      negativeCount: 0,
      lastCategory: null
    };
  }

  function normalizeSideHistory(history) {
    if (!history) return createSideHistory();
    return {
      counts: history.counts || Object.create(null),
      recent: Array.isArray(history.recent) ? history.recent : [],
      entries: Array.isArray(history.entries) ? history.entries : [],
      totalStyleMoves: Number(history.totalStyleMoves) || 0,
      negativeCount: Number(history.negativeCount) || 0,
      lastCategory: history.lastCategory || null
    };
  }

  function recordStyleChoice(history, choice) {
    var h = normalizeSideHistory(history);
    if (!choice || !choice.grade || !choice.grade.key) return h;
    var key = choice.grade.key;
    var meta = gradeMeta(key);
    var cat = meta ? meta.category : "objective";
    if (cat !== "objective") {
      h.counts[key] = (h.counts[key] || 0) + 1;
      h.recent = h.recent.concat(key).slice(-6);
      h.totalStyleMoves++;
      if (cat === "negative") h.negativeCount++;
    }
    h.lastCategory = cat;
    h.entries = h.entries.concat({
      ply: choice.ply != null ? choice.ply : null,
      move: choice.move,
      san: choice.san || choice.move,
      key: key,
      label: (meta && meta.label) || choice.grade.label || key,
      category: cat,
      isStyleMove: cat !== "objective",
      reason: choice.reason || ""
    });
    return h;
  }

  function rebuildSideHistory(entries, maxPlyExclusive) {
    var h = createSideHistory();
    (entries || []).forEach(function (entry) {
      if (maxPlyExclusive != null && entry.ply != null && entry.ply >= maxPlyExclusive) return;
      h = recordStyleChoice(h, {
        ply: entry.ply,
        move: entry.move,
        san: entry.san,
        grade: { key: entry.key, label: entry.label },
        reason: entry.reason
      });
    });
    return h;
  }

  function varietyMultiplier(key, history) {
    var h = normalizeSideHistory(history);
    var count = h.counts[key] || 0;
    var mult = count === 0 ? 1.50 : count === 1 ? 0.68 : count === 2 ? 0.34 : 0.15;
    if (key === "book" && count >= 2) return 0;
    var last = h.recent.length ? h.recent[h.recent.length - 1] : null;
    if (last === key && key !== "double_blorn" && key !== "rollercoaster") {
      mult *= 0.45;
    } else if (h.recent.slice(-2).indexOf(key) >= 0 && key !== "double_blorn") {
      mult *= 0.75;
    }
    return mult;
  }

  function evaluateCandidateSafety(candidate, board, side, bestScoreObj, history) {
    var h = normalizeSideHistory(history);
    var grade = candidate && candidate.grade;
    if (!grade || !grade.key) return { allowed: false, reason: "Missing grade" };

    var key = grade.key;
    var meta = gradeMeta(key);
    if (!meta || meta.category === "objective") {
      return { allowed: false, reason: "Objective move" };
    }
    if (key === "reverse_uno") {
      return { allowed: false, reason: "Reverse Uno is forbidden" };
    }

    var opp = side === "w" ? "b" : "w";
    var played = candidate.played || null;
    var bestVal = bestScoreObj ? SFAnalysis.moverScore(bestScoreObj, side) : null;
    var playedVal = played ? SFAnalysis.moverScore(played, side) : null;

    // Never walk into a forced checkmate unless the best move is also getting mated
    // (and even then, never accelerate the mate unless delivering a stalemate trap).
    if (played && played.mateWinner === opp) {
      var bestGetsMated = bestScoreObj && bestScoreObj.mateWinner === opp;
      if (!bestGetsMated && key !== "stalemate_trap") {
        return { allowed: false, reason: "Allows forced mate" };
      }
      if (bestGetsMated && key !== "stalemate_trap") {
        var bestDist = Math.abs(bestScoreObj.mate || 0);
        var playDist = Math.abs(played.mate || 0);
        if (playDist < bestDist) {
          return { allowed: false, reason: "Accelerates forced mate" };
        }
      }
    }

    var cat = meta.category;
    var count = h.counts[key] || 0;

    // Anti-spam hard gates.
    if (key === "book" && count >= 2) {
      return { allowed: false, reason: "Book variety cap reached" };
    }
    if (cat === "negative") {
      if (count >= 1) return { allowed: false, reason: "Negative style already collected" };
      if (h.lastCategory === "negative") return { allowed: false, reason: "No back-to-back negative styles" };
      if (h.negativeCount >= 2) return { allowed: false, reason: "Game negative-style cap reached" };
    }
    if ((key === "blorn" || key === "double_blorn") && count >= 3) {
      return { allowed: false, reason: "Blorn variety cap reached" };
    }

    // Recovery mode: when already deeply down (<= -550 cp), only play sound Positive
    // moves, Stalemate Traps, Swindles, or Stockfish Best.
    var inRecovery = bestVal != null && bestVal !== Infinity && bestVal <= RECOVERY_MODE_CP;
    if (inRecovery && cat !== "positive" && key !== "stalemate_trap" && key !== "swindle" && key !== "forced") {
      return { allowed: false, reason: "Recovery mode active" };
    }

    // Check dynamic 600-900cp Stockfish-vs-1600 comeback floor.
    var floor = comebackFloorCp(board, key, cat, Number.isFinite(bestVal) ? bestVal : null);
    if (floor === Infinity) {
      return { allowed: false, reason: "Position too simplified or too behind for " + meta.label };
    }
    if (floor > -Infinity && playedVal != null && playedVal !== Infinity) {
      if (playedVal < floor) {
        return { allowed: false, reason: "Exceeds 1600 comeback floor (" + Math.round(playedVal) + " < " + floor + " cp)" };
      }
    }

    // Extra guard for repeated blorns: require tighter eval margin after 2nd blorn.
    if (key === "blorn" && count >= 2 && playedVal != null && Number.isFinite(playedVal) && playedVal < -450) {
      return { allowed: false, reason: "Repeated Blorn below tighter margin" };
    }

    // For Tricky/Blorn: ensure it actually has a practical trap/illusion or cliff (< 1600 deception).
    if (key === "tricky" || key === "blorn") {
      var hasTrap = !!(grade.trap && (grade.trap.baitLossCp == null || grade.trap.baitLossCp >= 180));
      var hasIllusion = !!candidate.shallowIllusion;
      var hasCliff = candidate.cliffGap != null && candidate.cliffGap >= 180;
      if (!hasTrap && !hasIllusion && !hasCliff) {
        return { allowed: false, reason: "Insufficient 1600 trap deception" };
      }
    }

    return { allowed: true, floorCp: floor, inRecovery: inRecovery };
  }

  function scoreCandidate(candidate, history) {
    var grade = candidate && candidate.grade;
    if (!grade || !grade.key || isObjectiveKey(grade.key)) return -Infinity;

    var key = grade.key;
    var base = BASE_STYLE_SCORE[key] || 40;
    var mult = varietyMultiplier(key, history);
    if (mult <= 0) return -Infinity;

    var score = base * mult;

    // Reward practical 1600-level deception on Trap & Chaos moves.
    if (grade.trap && Number.isFinite(grade.trap.baitLossCp) && grade.trap.baitLossCp >= 180) {
      score += Math.min(22, Math.round((grade.trap.baitLossCp - 160) / 18));
    }
    if (candidate.shallowIllusion) score += 12;
    if (grade.difficulty && (grade.difficulty.discoverability === "hard" || grade.difficulty.discoverability === "very-hard")) {
      score += 10;
    }

    // Mild eval-loss tiebreaker (capped at 14 pts) so fresh Blorns/Tricky moves still
    // outrank repeated mundane styles while sharper/safer lines win tiebreaks.
    var loss = Number.isFinite(grade.qualityLossCp) ? grade.qualityLossCp : (Number.isFinite(grade.lossCp) ? grade.lossCp : 0);
    score -= Math.min(14, Math.max(0, loss) / 55);

    return Math.round(score * 10) / 10;
  }

  // Pick the winning move from already-classified candidates (pure, synchronous, unit-testable).
  function selectBestCandidate(candidates, bestFallback, board, side, bestScoreObj, history) {
    var h = normalizeSideHistory(history);
    var bestVal = bestScoreObj ? SFAnalysis.moverScore(bestScoreObj, side) : null;
    var inRecovery = bestVal != null && bestVal !== Infinity && bestVal <= RECOVERY_MODE_CP;
    var passing = [];
    var rejected = [];

    for (var i = 0; i < candidates.length; i++) {
      var cand = candidates[i];
      var safety = evaluateCandidateSafety(cand, board, side, bestScoreObj, h);
      if (!safety.allowed) {
        rejected.push({ move: cand.move, key: cand.grade && cand.grade.key, reason: safety.reason });
        continue;
      }
      var score = scoreCandidate(cand, h);
      if (!Number.isFinite(score)) {
        rejected.push({ move: cand.move, key: cand.grade && cand.grade.key, reason: "Zero variety score" });
        continue;
      }
      passing.push(Object.assign({}, cand, { styleScore: score, floorCp: safety.floorCp }));
    }

    passing.sort(function (a, b) {
      if (b.styleScore !== a.styleScore) return b.styleScore - a.styleScore;
      var aLoss = Number.isFinite(a.grade.qualityLossCp) ? a.grade.qualityLossCp : 0;
      var bLoss = Number.isFinite(b.grade.qualityLossCp) ? b.grade.qualityLossCp : 0;
      return aLoss - bLoss;
    });

    if (passing.length) {
      var chosen = passing[0];
      var isFresh = !(h.counts[chosen.grade.key] > 0);
      var reasonParts = [];
      reasonParts.push(isFresh ? "new style" : "repeat #" + ((h.counts[chosen.grade.key] || 0) + 1));
      if (chosen.grade.trap && chosen.grade.trap.baitSan) {
        reasonParts.push("baits " + chosen.grade.trap.baitSan);
      } else if (chosen.shallowIllusion) {
        reasonParts.push("fools shallow search");
      }
      return {
        move: chosen.move,
        san: chosen.san,
        grade: chosen.grade,
        isStyleMove: true,
        styleScore: chosen.styleScore,
        budgetMode: inRecovery ? "recovery" : "hunting",
        floorCp: chosen.floorCp,
        bestMove: bestFallback.move,
        reason: chosen.grade.label + " (" + reasonParts.join(", ") + ")",
        rejected: rejected
      };
    }

    var fallbackReason = inRecovery
      ? "Recovery mode — playing Stockfish Best to claw back"
      : (rejected.some(function (r) { return /floor|mate|simplified|Reverse Uno|behind/i.test(r.reason); })
        ? "Style moves too risky for 1600 budget — playing Best"
        : "No safe style move available — playing Best");

    return {
      move: bestFallback.move,
      san: bestFallback.san,
      grade: bestFallback.grade,
      isStyleMove: false,
      styleScore: 0,
      budgetMode: inRecovery ? "recovery" : "hunting",
      floorCp: comebackFloorCp(board, "tricky", "trap", Number.isFinite(bestVal) ? bestVal : null),
      bestMove: bestFallback.move,
      reason: fallbackReason,
      rejected: rejected
    };
  }

  // ------------------------------------------------------------ Pure-JS Candidate Harvester
  function kingSquareOf(board, isWhiteSide) {
    var k = isWhiteSide ? "K" : "k";
    var sqs = Object.keys(board);
    for (var i = 0; i < sqs.length; i++) if (board[sqs[i]] === k) return sqs[i];
    return null;
  }

  function sqDist(a, b) {
    if (!a || !b) return 8;
    return Math.max(Math.abs(FILES.indexOf(a[0]) - FILES.indexOf(b[0])), Math.abs(Number(a[1]) - Number(b[1])));
  }

  function afterPosQuick(pos, uci, opp) {
    var nb = SFAnalysis.applyBoard(pos.board, uci);
    if (!nb) return null;
    var legal = SFAnalysis.generateLegalMoves(nb, opp, "-", "-");
    var oppK = kingSquareOf(nb, opp === "w");
    var givesCheck = !!(oppK && SFAnalysis.attacked(nb, oppK, pos.turn === "w"));
    return { board: nb, turn: opp, legal: legal, inCheck: givesCheck };
  }

  function prevWasBlorn(grades, plyIndex) {
    if (!grades || plyIndex <= 0) return false;
    var prev = grades[plyIndex - 1];
    if (!prev || prev.unavailable) return false;
    return prev.key === "blorn" || prev.key === "double_blorn" || !!(prev.specialFlags && prev.specialFlags.blorn);
  }

  function prevRollercoasterReady(grades, plyIndex) {
    if (!grades || plyIndex < 2 || !SFAnalysis.whiteNumericEval) return null;
    var g0 = grades[plyIndex - 2], g1 = grades[plyIndex - 1];
    if (!g0 || !g1 || g0.unavailable || g1.unavailable) return null;
    var e0 = g0.raw && g0.raw.played ? SFAnalysis.whiteNumericEval(g0.raw.played) : null;
    var e1 = g1.raw && g1.raw.played ? SFAnalysis.whiteNumericEval(g1.raw.played) : null;
    if (e0 == null || e1 == null) return null;
    if (((e0 > 0 && e1 < 0) || (e0 < 0 && e1 > 0)) && Math.abs(e1 - e0) >= 300) {
      return { e0: e0, e1: e1 };
    }
    return null;
  }

  function harvestCandidates(pos, prevPos, prevMove, root, moves, startFen, grades, history) {
    var side = pos.turn;
    var opp = side === "w" ? "b" : "w";
    var h = normalizeSideHistory(history);
    var bestLine = root.alternatives[0];
    var bestMove = bestLine.pv[0];
    var vb = SFAnalysis.moverScore(bestLine, side);
    var matBal = SFAnalysis.material(pos.board, side);
    var inRecovery = vb != null && vb !== Infinity && vb <= RECOVERY_MODE_CP;
    var oppKing = kingSquareOf(pos.board, opp === "w");

    var byMove = Object.create(null);
    var rootMap = Object.create(null);
    root.alternatives.forEach(function (line, idx) {
      if (line && line.pv && line.pv[0]) rootMap[line.pv[0]] = { line: line, rank: idx };
    });

    function addCandidate(uci, tag, priority) {
      if (!uci || pos.legal.indexOf(uci) < 0) return;
      if (!byMove[uci]) {
        byMove[uci] = { move: uci, tags: [], priority: priority, rootLine: rootMap[uci] ? rootMap[uci].line : null };
      }
      if (byMove[uci].tags.indexOf(tag) < 0) byMove[uci].tags.push(tag);
      if (priority > byMove[uci].priority) byMove[uci].priority = priority;
    }

    // 1. Always inspect top move for Positive/Book/Forced styles.
    addCandidate(bestMove, "top", 100);

    // 2. Inspect MultiPV alternatives for sound positives, Tricky window (loss 25..165), Miss, and Book.
    var trickyCount = 0;
    for (var i = 0; i < root.alternatives.length; i++) {
      var line = root.alternatives[i];
      var m = line && line.pv && line.pv[0];
      if (!m) continue;
      var qLoss = SFAnalysis.blendedQualityLoss ? SFAnalysis.blendedQualityLoss(bestLine, line, side) : SFAnalysis.centipawnLoss(bestLine, line, side);
      var vp = SFAnalysis.moverScore(line, side);
      var isSound = (qLoss != null && qLoss <= 25) || (bestLine.mateWinner === side && line.mateWinner === side && Math.abs(line.mate) === Math.abs(bestLine.mate));

      if (isSound) {
        if (m.length === 5 && /[nrb]/i.test(m[4])) addCandidate(m, "underpromotion", 118);
        if (SFAnalysis.detectDesperado && SFAnalysis.detectDesperado(pos, m, side)) addCandidate(m, "desperado", 108);
        if (i === 0 && SFAnalysis.detectZwischenzug && SFAnalysis.detectZwischenzug(prevPos, prevMove, pos, m, side)) addCandidate(m, "zwischenzug", 110);
        var offer = !pos.inCheck && SFAnalysis.detectMaterialOffer ? SFAnalysis.detectMaterialOffer(pos, null, m, side) : null;
        if (offer) addCandidate(m, matBal > 500 ? "flex" : "brilliant", 122);
      } else if (!inRecovery && qLoss != null && qLoss > 25 && qLoss <= 165 && trickyCount < 3) {
        var nat = SFAnalysis.naturalness(pos, m);
        var sharpBonus = (nat.check ? 10 : 0) + (nat.capture ? 6 : 0) + (nat.sacrifice ? 8 : 0);
        addCandidate(m, "tricky", 88 + sharpBonus - trickyCount * 4);
        trickyCount++;
      } else if (!inRecovery && !(h.counts.miss > 0) && h.lastCategory !== "negative" && h.negativeCount < 2 &&
                 (vb >= 250 || bestLine.mateWinner === side) && vp != null && vp >= -60 && vp < 250 &&
                 (qLoss == null || qLoss >= 150)) {
        addCandidate(m, "miss", 58);
      }

      if (SFOpeningBook && moves.length < 16 && (h.counts.book || 0) < 2 && (qLoss == null || qLoss <= 180)) {
        var bk = SFOpeningBook.lookup(moves.concat(m), startFen);
        if (bk && bk.inBook) addCandidate(m, "book", 40);
      }
    }

    // 3. Scan ALL legal moves in pure JS for hidden style gems outside MultiPV:
    //    - Blorn / Double Blorn / Brilliant material offers (e.g., 4. Bxf7+!?)
    //    - Stalemate Trap when down >= 500cp material
    //    - Underpromotions
    //    - Controlled Special Negatives (cheap_shot, mouse_slip, poisoned, botez_gambit)
    var sacCandidates = [];
    var cheapShotCand = null;
    var mouseSlipCand = null;
    var poisonedCand = null;
    var botezCand = null;
    var allowNegScan = !inRecovery && h.lastCategory !== "negative" && h.negativeCount < 2;
    var comp = boardComplexity(pos.board);
    var doubleBlornReady = prevWasBlorn(grades, moves.length);

    for (var li = 0; li < pos.legal.length; li++) {
      var uci = pos.legal[li];
      var from = uci.slice(0, 2), to = uci.slice(2, 4);
      var piece = pos.board[from];
      if (!piece) continue;
      var type = piece.toUpperCase();
      var afterP = null;

      // Underpromotion scan
      if (uci.length === 5 && /[nrb]/i.test(uci[4]) && !byMove[uci]) {
        afterP = afterP || afterPosQuick(pos, uci, opp);
        if (afterP && afterP.inCheck) addCandidate(uci, "underpromotion", 104);
      }

      // Stalemate Trap scan when down >= 500cp material
      if (matBal <= -500 && SFAnalysis.detectStalemateTrap) {
        afterP = afterP || afterPosQuick(pos, uci, opp);
        if (SFAnalysis.detectStalemateTrap(pos, uci, afterP, side, null)) {
          addCandidate(uci, "stalemate_trap", 116);
        }
      }

      // Material offer scan (discovers Blorn / Double Blorn / Brilliant even outside MultiPV!)
      if (!pos.inCheck && !inRecovery && SFAnalysis.detectMaterialOffer) {
        var targetPiece = pos.board[to];
        var movesValuable = VALUE[type] >= 300;
        // Quick pre-filter before full detectMaterialOffer: either moved piece is >= minor, or captures, or creates check.
        if (movesValuable || targetPiece || uci.length === 5) {
          afterP = afterP || afterPosQuick(pos, uci, opp);
          var matOffer = afterP ? SFAnalysis.detectMaterialOffer(pos, afterP, uci, side) : null;
          if (matOffer && matOffer.offeredDeficit <= -150 && matOffer.recaptureDeficit <= -150) {
            var sharpness = 0;
            if (afterP.inCheck) sharpness += 45;
            if (targetPiece) sharpness += 25 + Math.min(20, (VALUE[targetPiece.toUpperCase()] || 0) / 25);
            if (oppKing && sqDist(to, oppKing) <= 2) sharpness += 22;
            if (rootMap[uci]) sharpness += 30;
            if (type === "Q" && !afterP.inCheck && !targetPiece) sharpness -= 40; // avoid aimless queen hangs in blorn bucket
            if (doubleBlornReady) sharpness += 25;
            sacCandidates.push({ move: uci, sharpness: sharpness, offer: matOffer });
          }
        }
      }

      // Cheap Shot scan (when already losing <= -150)
      if (allowNegScan && !cheapShotCand && !(h.counts.cheap_shot > 0) && vb != null && vb <= -150 && SFAnalysis.threatensMateIn1) {
        afterP = afterP || afterPosQuick(pos, uci, opp);
        if (afterP && SFAnalysis.threatensMateIn1(afterP.board, side)) {
          cheapShotCand = uci;
        }
      }

      // Mouse Slip scan (king step instead of castling, or 1-square short of bestMove)
      if (allowNegScan && !mouseSlipCand && !(h.counts.mouse_slip > 0) && SFAnalysis.detectMouseSlip) {
        if (SFAnalysis.detectMouseSlip(pos, uci, bestMove, 400, 400, null, side)) {
          mouseSlipCand = uci;
        }
      }

      // Poisoned capture scan
      if (allowNegScan && !poisonedCand && !(h.counts.poisoned > 0) && pos.board[to] && !rootMap[uci] && type !== "Q") {
        poisonedCand = uci;
      }

      // Botez Gambit scan (only in complex middlegames when not already losing)
      if (allowNegScan && !botezCand && !(h.counts.botez_gambit > 0) && type === "Q" && comp >= 0.65 && vb != null && vb >= -50) {
        afterP = afterP || afterPosQuick(pos, uci, opp);
        if (afterP && SFAnalysis.detectBotezGambit && SFAnalysis.detectBotezGambit(pos, afterP, uci, side, 6, null, null)) {
          // Prefer a queen move that doesn't trivially allow mate and is near the action
          if (!afterP.inCheck) botezCand = uci;
        }
      }
    }

    sacCandidates.sort(function (a, b) { return b.sharpness - a.sharpness; });
    for (var si = 0; si < Math.min(3, sacCandidates.length); si++) {
      var sc = sacCandidates[si];
      addCandidate(sc.move, doubleBlornReady ? "double_blorn" : "blorn", (doubleBlornReady ? 114 : 98) - si * 4);
    }

    if (cheapShotCand) addCandidate(cheapShotCand, "cheap_shot", 54);
    if (mouseSlipCand) addCandidate(mouseSlipCand, "mouse_slip", 50);
    if (poisonedCand) addCandidate(poisonedCand, "poisoned", 48);
    if (botezCand) addCandidate(botezCand, "botez_gambit", 44);

    // Rollercoaster check: if previous 2 plies already crossed 0.0 by >= 300cp, include a MultiPV candidate that swings back.
    var rcInfo = allowNegScan && !(h.counts.rollercoaster > 0) ? prevRollercoasterReady(grades, moves.length) : null;
    if (rcInfo) {
      for (var ri = 1; ri < root.alternatives.length; ri++) {
        var rLine = root.alternatives[ri];
        var rm = rLine && rLine.pv && rLine.pv[0];
        if (!rm) continue;
        var e2 = SFAnalysis.whiteNumericEval(rLine);
        if (e2 != null && ((rcInfo.e1 > 0 && e2 < 0) || (rcInfo.e1 < 0 && e2 > 0)) && Math.abs(e2 - rcInfo.e1) >= 300) {
          addCandidate(rm, "rollercoaster", 72);
          break;
        }
      }
    }

    return Object.keys(byMove).map(function (k) { return byMove[k]; }).sort(function (a, b) {
      return b.priority - a.priority;
    });
  }

  // ------------------------------------------------------------ Stockfish Probe Helpers
  function buildDifficulty(deep, shallow, medium, afterPos) {
    var difficulty = {};
    if (!deep || !shallow || !afterPos) return difficulty;
    var unseen = SFAnalysis.centipawnLoss(deep, shallow, afterPos.turn);
    var mediumGap = medium ? SFAnalysis.centipawnLoss(deep, medium, afterPos.turn) : unseen;
    var same = shallow.pv[0] === deep.pv[0] && (!medium || medium.pv[0] === deep.pv[0]);
    var shScore = SFAnalysis.moverScore(shallow, afterPos.turn);
    var medScore = medium ? SFAnalysis.moverScore(medium, afterPos.turn) : shScore;
    var recognized = same && shScore >= 200 && medScore >= 200;
    var hiddenMate = deep.mateWinner === afterPos.turn && shallow.mateWinner !== afterPos.turn && !recognized;
    var stable = (unseen != null && Math.abs(unseen) < 25) || (deep.mateWinner === shallow.mateWinner && deep.mate === shallow.mate) || recognized;
    var natural = deep.pv && deep.pv[0] ? SFAnalysis.naturalness(afterPos, deep.pv[0]) : { category: "normal", quiet: false, obvious: false, check: false };

    if ((hiddenMate && (!medium || medium.mateWinner !== afterPos.turn)) || (unseen != null && unseen > 150 && mediumGap != null && mediumGap > 60)) {
      difficulty.discoverability = "very-hard";
    } else if (hiddenMate || (unseen != null && unseen > 60) || (mediumGap != null && mediumGap > 40)) {
      difficulty.discoverability = "hard";
    } else {
      difficulty.discoverability = same && stable ? "very-easy" : "normal";
    }
    difficulty.naturalness = natural.category;
    if (natural.quiet && difficulty.discoverability === "very-hard") difficulty.naturalness = "unnatural";
    difficulty.delayed = difficulty.discoverability !== "very-easy" && SFAnalysis.delayedPayoff(afterPos, deep.pv);
    difficulty.immediate = natural.obvious || (deep.mate != null && Math.abs(deep.mate) === 1 && natural.check);
    if (difficulty.immediate && natural.check && deep.mate != null) difficulty.naturalness = "very-natural";
    return difficulty;
  }

  function appendMoveToPositionCmd(positionCmd, extraMoves) {
    if (!extraMoves || !extraMoves.length) return positionCmd;
    return /\bmoves\b/.test(positionCmd)
      ? positionCmd + " " + extraMoves.join(" ")
      : positionCmd + " moves " + extraMoves.join(" ");
  }

  async function runUciSearch(engine, commands, turn, multiPV, isCancelled, onDepth) {
    if (isCancelled && isCancelled()) return null;
    var lines = await engine.request(
      commands,
      function (l) { return l.indexOf("bestmove") === 0; },
      function (l) {
        if (isCancelled && isCancelled()) { engine.stop(); return; }
        if (onDepth && l.indexOf("info depth") === 0 && !/ multipv (?!1 )\d+/.test(l)) {
          var dm = l.match(/\bdepth (\d+)/);
          if (dm) onDepth(Number(dm[1]));
        }
      }
    );
    if (isCancelled && isCancelled()) return null;
    try {
      return SFAnalysis.parseInfo(lines, turn, multiPV);
    } catch (_) {
      // Fall back to MultiPV 1 if higher PV didn't finish within tiny budget.
      try { return SFAnalysis.parseInfo(lines, turn, 1); } catch (__) { return null; }
    }
  }

  // ------------------------------------------------------------ Main Async Move Chooser
  async function chooseMove(ctx) {
    var engine = ctx.engine;
    var pos = ctx.pos;
    var side = pos.turn;
    var opp = side === "w" ? "b" : "w";
    var moves = ctx.moves || [];
    var startFen = ctx.startFen || null;
    var grades = ctx.grades || {};
    var history = normalizeSideHistory(ctx.sideHistory);
    var movetime = Number.isFinite(Number(ctx.movetime)) ? Math.max(200, Math.floor(Number(ctx.movetime))) : 2000;
    var isCancelled = typeof ctx.isCancelled === "function" ? ctx.isCancelled : function () { return false; };
    var onStatus = typeof ctx.onStatus === "function" ? ctx.onStatus : null;
    var positionCmd = ctx.positionCmd || ((startFen ? "position fen " + startFen : "position startpos") + (moves.length ? " moves " + moves.join(" ") : ""));
    var searchCommands = Array.isArray(ctx.searchCommands) ? ctx.searchCommands : [
      "setoption name Skill Level value 20",
      "setoption name UCI_LimitStrength value false"
    ];

    if (!pos || !pos.legal || !pos.legal.length) return null;

    // Single legal move: instant Forced move.
    if (pos.legal.length === 1) {
      var onlyUci = pos.legal[0];
      var onlySan = SFAnalysis.formatSan(pos, onlyUci);
      var forcedGrade = {
        key: "forced",
        label: "Forced",
        objectiveKey: "best",
        objectiveLabel: "Best",
        lossCp: 0,
        qualityLossCp: 0,
        explanation: onlySan + " is the only legal move."
      };
      return {
        move: onlyUci,
        san: onlySan,
        grade: forcedGrade,
        isStyleMove: true,
        styleScore: 10,
        budgetMode: "hunting",
        floorCp: -Infinity,
        bestMove: onlyUci,
        reason: "Forced (only legal move)",
        candidatesChecked: 1
      };
    }

    var started = now();
    var deadline = started + movetime;
    function timeLeft() { return Math.max(0, Math.floor(deadline - now())); }

    try {
      // 1. Root MultiPV discovery search.
      var rootMpv = Math.min(pos.legal.length, movetime >= 1200 ? 10 : movetime >= 600 ? 6 : 4);
      var rootTime = Math.max(80, Math.min(Math.round(movetime * 0.34), 720));
      var root = await runUciSearch(
        engine,
        searchCommands.concat([
          "setoption name MultiPV value " + rootMpv,
          positionCmd,
          "go movetime " + rootTime
        ]),
        side,
        rootMpv,
        isCancelled,
        function (d) { if (onStatus) onStatus("StyleFish · Depth " + d); }
      );
      if (!root || isCancelled()) return null;

      var bestLine = root.alternatives[0];
      var bestMove = bestLine.pv[0];
      var bestSan = SFAnalysis.formatSan(pos, bestMove);
      var vb = SFAnalysis.moverScore(bestLine, side);

      // 1b. Quick shallow root probe for Oracle / Galaxy Brain detection.
      var rootShallow = null;
      if (bestLine.depth > 6 && timeLeft() > 240) {
        var shRoot = await runUciSearch(
          engine,
          ["setoption name MultiPV value 2", positionCmd, "go depth 5 movetime " + Math.min(50, timeLeft() - 180)],
          side,
          2,
          isCancelled
        );
        if (shRoot && shRoot.depth < bestLine.depth) {
          var shPlayed = shRoot.alternatives.find(function (l) { return l.pv && l.pv[0] === bestMove; });
          if (!shPlayed && timeLeft() > 180) {
            var shCheck = await runUciSearch(
              engine,
              ["setoption name MultiPV value 2", positionCmd, "go depth 5 movetime " + Math.min(45, timeLeft() - 140) + " searchmoves " + shRoot.pv[0] + " " + bestMove],
              side,
              2,
              isCancelled
            );
            if (shCheck) {
              shRoot = shCheck;
              shPlayed = shCheck.alternatives.find(function (l) { return l.pv && l.pv[0] === bestMove; });
            }
          }
          if (shPlayed) rootShallow = { best: shRoot, played: shPlayed, depth: shRoot.depth };
        }
      }
      if (isCancelled()) return null;

      // 2. Harvest high-potential style candidates synchronously (pure JS).
      var harvested = harvestCandidates(pos, ctx.prevPos, ctx.prevMove, root, moves, startFen, grades, history);
      var shortlist = harvested.slice(0, movetime >= 1500 ? 7 : 4);

      // 3. Batch-evaluate any shortlisted candidates not already in root MultiPV.
      var missing = shortlist.filter(function (c) { return !c.rootLine; }).map(function (c) { return c.move; });
      if (missing.length && timeLeft() > 160) {
        var batchTime = Math.max(60, Math.min(220, Math.floor(timeLeft() * 0.25)));
        var batchInfo = await runUciSearch(
          engine,
          [
            "setoption name MultiPV value " + missing.length,
            positionCmd,
            "go movetime " + batchTime + " searchmoves " + missing.join(" ")
          ],
          side,
          missing.length,
          isCancelled
        );
        if (batchInfo && batchInfo.alternatives) {
          batchInfo.alternatives.forEach(function (line) {
            var m = line && line.pv && line.pv[0];
            if (!m) return;
            var item = shortlist.find(function (c) { return c.move === m; });
            if (item) item.rootLine = line;
          });
        }
      }
      if (isCancelled()) return null;

      // 4. Verify each shortlisted candidate using targeted probes + exact SFAnalysis.classify().
      var matBal = SFAnalysis.material(pos.board, side);
      var doubleBlornReady = prevWasBlorn(grades, moves.length);
      var rcInfo = prevRollercoasterReady(grades, moves.length);
      var evaluated = [];
      var bestFallback = {
        move: bestMove,
        san: bestSan,
        played: bestLine,
        grade: {
          key: "best",
          label: "Best",
          objectiveKey: "best",
          objectiveLabel: "Best",
          lossCp: 0,
          qualityLossCp: 0,
          explanation: bestSan + " matches the engine's top choice."
        }
      };

      for (var ci = 0; ci < shortlist.length; ci++) {
        if (isCancelled()) return null;
        var cand = shortlist[ci];
        var move = cand.move;
        var played = cand.rootLine;
        if (!played) continue;

        // Avoid noisy score conflict if batch search evaluated a move slightly higher than root.
        var bestForMove = bestLine;
        var rawLossCheck = SFAnalysis.centipawnLoss(bestLine, played, side);
        if ((rawLossCheck != null && rawLossCheck < -10) || (SFAnalysis.moverScore(played, side) > SFAnalysis.moverScore(bestLine, side))) {
          bestForMove = played;
        }

        // Pre-filter moves that walk into forced mate (unless stalemate_trap) or are way below floor.
        var vp = SFAnalysis.moverScore(played, side);
        if (played.mateWinner === opp && bestLine.mateWinner !== opp && cand.tags.indexOf("stalemate_trap") < 0) {
          continue;
        }
        if (vp != null && Number.isFinite(vp) && vp < -900 && cand.tags.indexOf("stalemate_trap") < 0 && cand.tags.indexOf("swindle") < 0) {
          continue;
        }

        var afterPos = afterPosQuick(pos, move, opp);
        var qLoss = SFAnalysis.blendedQualityLoss ? SFAnalysis.blendedQualityLoss(bestForMove, played, side) : SFAnalysis.centipawnLoss(bestForMove, played, side);
        var provObj = qLoss != null ? SFAnalysis.objectiveLabel(Math.max(0, qLoss)) : (played.mateWinner === side ? "Best" : "Blunder");
        var isSound = provObj === "Best" || provObj === "Excellent";

        var raw = { best: bestForMove, played: played, root: root };
        var specialEvidence = { materialBalance: matBal };
        var difficulty = {};
        var cliffGap = null;
        var shallowIllusion = false;

        // Only-move evidence for top candidates.
        var altLine = root.alternatives.find(function (l) { return l && l.pv && l.pv[0] !== move; });
        if (altLine && isSound) {
          var altSc = SFAnalysis.moverScore(altLine, side);
          var vbCur = SFAnalysis.moverScore(bestForMove, side);
          if (vbCur != null && altSc != null) {
            specialEvidence.onlyMove = { gap: vbCur - altSc, vb: vbCur, altScore: altSc };
          }
          if (SFAnalysis.delayedPayoff(pos, played.pv)) {
            specialEvidence.delayedPayoff = true;
          }
        }

        // Oracle evidence on best move.
        if (move === bestMove && rootShallow && rootShallow.best && rootShallow.played) {
          raw.rootShallow = rootShallow;
          var shQLoss = SFAnalysis.blendedQualityLoss(rootShallow.best, rootShallow.played, side);
          if (shQLoss != null && shQLoss >= 150) {
            specialEvidence.oracle = { shallowQualityLossCp: shQLoss, shallowDepth: rootShallow.depth };
          }
        }

        // Underpromotion probe against =q.
        if (isSound && move.length === 5 && /[nrb]/i.test(move[4]) && timeLeft() > 110) {
          var qMove = move.slice(0, 4) + "q";
          if (pos.legal.indexOf(qMove) >= 0) {
            var qProbe = await runUciSearch(
              engine,
              ["setoption name MultiPV value 1", positionCmd, "go movetime " + Math.min(90, timeLeft() - 60) + " searchmoves " + qMove],
              side, 1, isCancelled
            );
            if (qProbe) {
              var qSc = SFAnalysis.moverScore(qProbe, side);
              var betterThanQ = (vp === Infinity && qSc !== Infinity) ||
                (vp === Infinity && qSc === Infinity && Math.abs(played.mate) < Math.abs(qProbe.mate)) ||
                (Number.isFinite(vp) && Number.isFinite(qSc) && vp - qSc >= 100);
              specialEvidence.underpromotion = { promo: move[4], betterThanQueen: betterThanQ };
            }
          }
        }

        // Sound sacrifice acceptance probes (Brilliant / Flex / Galaxy Brain).
        if (isSound && !pos.inCheck && afterPos && afterPos.legal.length &&
            (cand.tags.indexOf("brilliant") >= 0 || cand.tags.indexOf("flex") >= 0 || (move === bestMove && SFAnalysis.detectMaterialOffer(pos, afterPos, move, side))) &&
            timeLeft() > 140) {
          var accepts = afterPos.legal.filter(function (reply) {
            var sq = reply.slice(2, 4), offered = afterPos.board[sq];
            return offered && VALUE[offered.toUpperCase()] >= 300 &&
              (sq === move.slice(2, 4) || !SFAnalysis.attacked(pos.board, sq, side === "b"));
          });
          if (accepts.length && accepts.length <= 3) {
            var accepted = [];
            var afterCmd = appendMoveToPositionCmd(positionCmd, [move]);
            for (var ai = 0; ai < accepts.length; ai++) {
              if (timeLeft() < 80) break;
              var reply = accepts[ai];
              var accProbe = await runUciSearch(
                engine,
                ["setoption name MultiPV value 1", afterCmd, "go movetime " + Math.min(110, Math.floor((timeLeft() - 40) / (accepts.length - ai))) + " searchmoves " + reply],
                opp, 1, isCancelled
              );
              if (!accProbe) break;
              var compSc = SFAnalysis.moverScore(accProbe, side);
              var afterCapBoard = SFAnalysis.applyBoard(afterPos.board, reply);
              var offeredDeficit = SFAnalysis.material(afterCapBoard, side) - matBal;
              var moverReplies = SFAnalysis.generateLegalMoves(afterCapBoard, side, "-", "-").filter(function (r) { return r.slice(2, 4) === reply.slice(2, 4); });
              var recapDeficit = moverReplies.reduce(function (chg, r) {
                var nb = SFAnalysis.applyBoard(afterCapBoard, r);
                return nb ? Math.max(chg, SFAnalysis.material(nb, side) - matBal) : chg;
              }, offeredDeficit);
              accepted.push({
                reply: reply,
                scoreCp: Number.isFinite(compSc) ? compSc : null,
                mateWinner: accProbe.mateWinner || null,
                offeredMaterialChange: offeredDeficit,
                recaptureMaterialChange: recapDeficit,
                depth: accProbe.depth
              });
            }
            if (accepted.length === accepts.length) {
              specialEvidence.acceptances = accepted;
            }
          }
        }

        // After-position trap/refutation probes for non-Best moves (Tricky / Blorn / Negatives).
        if (!isSound && afterPos && afterPos.legal.length && timeLeft() > 110) {
          var afterCmd2 = appendMoveToPositionCmd(positionCmd, [move]);
          var replyMpv = Math.min(2, afterPos.legal.length);
          var deepBudget = Math.max(55, Math.min(140, Math.floor(timeLeft() * 0.35)));
          var deep = await runUciSearch(
            engine,
            ["setoption name MultiPV value " + replyMpv, afterCmd2, "go movetime " + deepBudget],
            opp, replyMpv, isCancelled
          );
          if (deep) {
            raw.afterDeep = deep;
            raw.afterReply1 = deep.alternatives[0] || deep;
            raw.afterReply2 = deep.alternatives[1] || null;
            if (raw.afterReply1 && raw.afterReply2) {
              var r1 = SFAnalysis.moverScore(raw.afterReply1, opp);
              var r2 = SFAnalysis.moverScore(raw.afterReply2, opp);
              if (r1 != null && r2 != null) {
                cliffGap = (r1 === Infinity && r2 < 300) ? 500 : (Number.isFinite(r1) && Number.isFinite(r2) ? r1 - r2 : null);
              }
            }
            // Shallow probe (depth 4 ~ <1600 tactical horizon) to test trap bait & shallow illusion.
            if (timeLeft() > 75) {
              var shAfter = await runUciSearch(
                engine,
                ["setoption name MultiPV value 1", afterCmd2, "go depth 4 movetime " + Math.min(35, timeLeft() - 40)],
                opp, 1, isCancelled
              );
              if (shAfter) {
                raw.probes = { shallow: shAfter, medium: null, deep: deep };
                var shOppScore = SFAnalysis.moverScore(shAfter, opp);
                if (shOppScore != null && shOppScore <= 50) shallowIllusion = true;
                difficulty = buildDifficulty(deep, shAfter, null, afterPos);
                // If shallow reply differs from reply #1 and #2, quickly score the bait reply!
                if (shAfter.pv[0] && deep.pv[0] && shAfter.pv[0] !== deep.pv[0] &&
                    (!raw.afterReply2 || shAfter.pv[0] !== raw.afterReply2.pv[0]) && timeLeft() > 85) {
                  var baitProbe = await runUciSearch(
                    engine,
                    ["setoption name MultiPV value 1", afterCmd2, "go movetime " + Math.min(65, timeLeft() - 35) + " searchmoves " + shAfter.pv[0]],
                    opp, 1, isCancelled
                  );
                  if (baitProbe) raw.probes.shallowReplyEval = { move: shAfter.pv[0], eval: baitProbe };
                }
              }
            }
          }
          if (!pos.inCheck && SFAnalysis.detectMaterialOffer) {
            var matOff = SFAnalysis.detectMaterialOffer(pos, afterPos, move, side);
            if (matOff) specialEvidence.materialOffer = matOff;
          }
        }
        if (isCancelled()) return null;

        // Opening book lookup.
        var opening = SFOpeningBook && moves.length < 16 ? SFOpeningBook.lookup(moves.concat(move), startFen) : null;

        // Run exact SFAnalysis.classify!
        var classified = null;
        try {
          classified = SFAnalysis.classify({
            best: bestForMove,
            played: played,
            side: side,
            difficulty: difficulty,
            specialEvidence: specialEvidence,
            raw: raw,
            pos: pos,
            afterPos: afterPos,
            prevPos: ctx.prevPos || null,
            prevMove: ctx.prevMove || null,
            move: move,
            bestMove: bestForMove.pv[0],
            legalMoveCount: pos.legal.length,
            opening: opening,
            style: "spicy",
            targetElo: "engine",
            specialMoves: true
          });
        } catch (_) {
          continue;
        }

        // Retrospective 2-ply Double Blorn upgrade if opponent just played a Blorn!
        if (doubleBlornReady && (classified.key === "blorn" || (classified.specialFlags && classified.specialFlags.blorn))) {
          classified = Object.assign({}, classified, {
            key: "double_blorn",
            label: SFAnalysis.GRADE_META.double_blorn.label
          });
        }
        // Retrospective 3-ply Rollercoaster check!
        if (rcInfo && isObjectiveKey(classified.key) && SFAnalysis.whiteNumericEval) {
          var e2Now = SFAnalysis.whiteNumericEval(played);
          if (e2Now != null && ((rcInfo.e1 > 0 && e2Now < 0) || (rcInfo.e1 < 0 && e2Now > 0)) && Math.abs(e2Now - rcInfo.e1) >= 300) {
            classified = Object.assign({}, classified, {
              key: "rollercoaster",
              label: SFAnalysis.GRADE_META.rollercoaster.label
            });
          }
        }

        var candEntry = {
          move: move,
          san: SFAnalysis.formatSan(pos, move),
          played: played,
          grade: classified,
          cliffGap: cliffGap,
          shallowIllusion: shallowIllusion
        };
        if (move === bestMove) bestFallback = candEntry;
        evaluated.push(candEntry);

        // Early exit if we already found an uncollected Tier-S Positive move (e.g. Brilliant/Galaxy Brain/Oracle/Underpromotion)
        // and we have little budget left.
        var quickSafety = evaluateCandidateSafety(candEntry, pos.board, side, bestLine, history);
        if (quickSafety.allowed && scoreCandidate(candEntry, history) >= 155 && timeLeft() < 260) {
          break;
        }
        if (timeLeft() < 75) break;
      }

      var picked = selectBestCandidate(evaluated, bestFallback, pos.board, side, bestLine, history);
      picked.candidatesChecked = evaluated.length;
      picked.evalCp = Number.isFinite(vb) ? Math.round(vb) : null;
      return picked;
    } finally {
      // Restore MultiPV to 1 so subsequent normal searches are clean.
      if (!isCancelled()) {
        try {
          await engine.request(["setoption name MultiPV value 1", "isready"], function (l) { return l === "readyok"; });
        } catch (_) {}
      }
    }
  }

  return {
    BASE_STYLE_SCORE: BASE_STYLE_SCORE,
    RECOVERY_MODE_CP: RECOVERY_MODE_CP,
    countNonKingPieces: countNonKingPieces,
    boardComplexity: boardComplexity,
    comebackFloorCp: comebackFloorCp,
    createSideHistory: createSideHistory,
    recordStyleChoice: recordStyleChoice,
    rebuildSideHistory: rebuildSideHistory,
    varietyMultiplier: varietyMultiplier,
    evaluateCandidateSafety: evaluateCandidateSafety,
    scoreCandidate: scoreCandidate,
    selectBestCandidate: selectBestCandidate,
    chooseMove: chooseMove
  };
}));
