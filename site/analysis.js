/* Standalone, read-only PGN/history review. No bots are started here.
 * The recorded game is never edited: navigation, drawing, previews, puzzles
 * and analysis only change what is displayed and the stored grades. */
(function () {
  "use strict";
  var BADGE_ROOT = (window.SHARPFISH_VARIANT || {}).badgePath || "badges/";
  var SPECIAL_KEY = "sharpfish-special-grading";
  var TIME_KEY = "sharpfish-analysis-time";
  var STYLE_KEY = "sharpfish.gradingStyle";
  var ELO_KEY = "sharpfish.targetElo";
  var FX_KEY = "sharpfish.gradeFx";
  var ARROWS_KEY = "sharpfish.tacticalArrows";

  var $ = function (id) { return document.getElementById(id); };
  var FILES = "abcdefgh";
  var PIECE_NAMES = { P: "pawn", N: "knight", B: "bishop", R: "rook", Q: "queen", K: "king" };
  var SHAPE_COLORS = {
    blue: "#2589e8", red: "#882020", purple: "#a855f7", yellow: "#e68f00",
    green: "#57c7a2", engineGreen: "#4cb84a", amber: "#e3aa1c", crimson: "#d8343f", cyan: "#34bfd3"
  };
  var ANIM_MS = 220, QUICK_MS = 120;
  var motionQuery = window.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : null;

  var BAD_KEYS = {
    inaccuracy: 1, mistake: 1, blunder: 1, disaster: 1, catastrophe: 1,
    miss: 1, poisoned: 1, cheap_shot: 1, botez_gambit: 1, mouse_slip: 1,
    reverse_uno: 1, think_tank: 1, blorn: 1, double_blorn: 1
  };
  var PUZZLE_KEYS = {
    mistake: 1, blunder: 1, disaster: 1, catastrophe: 1,
    miss: 1, poisoned: 1, cheap_shot: 1, botez_gambit: 1, mouse_slip: 1,
    reverse_uno: 1, think_tank: 1, blorn: 1, double_blorn: 1
  };
  var REFUTATION_ARROW_KEYS = {
    blorn: 1, double_blorn: 1, blunder: 1, disaster: 1, catastrophe: 1,
    botez_gambit: 1, poisoned: 1, mouse_slip: 1, reverse_uno: 1, think_tank: 1
  };
  var GRAPH_PIN_KEYS = {
    galaxy_brain: 1, brilliant: 1, blorn: 1, double_blorn: 1, tricky: 1,
    oracle: 1, swindle: 1, miss: 1, catastrophe: 1, reverse_uno: 1
  };
  var OUTCOME_CLASSES = {
    "Sprung!": "outcome-sprung",
    "Got away with it": "outcome-escaped",
    "Punished": "outcome-punished",
    "Sidestepped": "outcome-sidestepped",
    "Missed punishment": "outcome-missed"
  };
  var CATEGORY_GROUPS = [
    { id: "positive",  title: "Special Positive" },
    { id: "trap",      title: "Traps & Chaos" },
    { id: "negative",  title: "Special Negative" },
    { id: "objective", title: "Objective" },
    { id: "context",   title: "Context & Neutral" },
    { id: "clock",     title: "Clock & Premove" }
  ];
  var GUIDE_TRIGGERS = {
    galaxy_brain:   "Passes Brilliant + Oracle + Only Move simultaneously.",
    brilliant:      "Verified material sacrifice (material <= +5) that holds or wins.",
    oracle:         "Shallow search (d4–d7) hates it (>= 1.5 pawns worse), yet deep search calls it Best.",
    quiet_genius:   "Non-capture, non-check only-move with a delayed tactical payoff 4+ plies later.",
    underpromotion: "Promotes to N/R/B when queening is significantly worse or stalemates.",
    zwischenzug:    "Forcing in-between check or higher threat instead of expected recapture/retreat.",
    desperado:      "Trapped piece with no safe retreat grabs material or disrupts before dying.",
    lifeline:       "Defensive only-move that saves a collapsing position (gap >= 2.0 pawns).",
    great:          "Critical only-move with a sharp gap (>= 1.25 pawns) over the second-best move.",
    flex:           "Flashy sound sacrifice while already up more than a rook (+5 material).",
    blorn:          "Blunder + Brilliant: unsound sacrifice that tricks shallow search or has only 1 hard refutation.",
    double_blorn:   "2-ply retrospective: counter-Blorn immediately following your opponent's Blorn!",
    tricky:         "Not objectively best, yet creates a steep >= 1.8 pawn cliff where natural replies lose.",
    swindle:        "2-ply retrospective: dead lost (<= -3.0), plays a sharp try, opponent flips the game.",
    stalemate_trap: "Down >= 5 pawns of material, sacrifices pieces to force or bait stalemate.",
    miss:           "Had a winning position (>= +2.5 or mate), dropped the win yet stayed roughly equal.",
    poisoned:       "Tempting natural capture that turns out to be a Blunder or Disaster.",
    cheap_shot:     "Losing move threatening mate-in-1 when opponent has an easy refutation.",
    botez_gambit:   "Hangs your Queen outright to a trivial 1-move capture with no compensation.",
    mouse_slip:     "King steps 1 square toward castling or slider stops 1 square short, dropping >= 3.0 pawns.",
    reverse_uno:    "Had a forced mate for you and instead handed a forced mate to your opponent.",
    rollercoaster:  "3-ply retrospective: 3+ consecutive moves swinging >= 3.0 pawns across 0.0.",
    premonition:    "Best or Great move predicted ahead of time using a premove.",
    bullet_reflex:  "Great, Brilliant, or Lifeline move played in < 2s or with < 10s on the clock.",
    think_tank:     "Spent > 30s (or > 25% of remaining clock) only to play a major blunder."
  };

  var LABEL_TO_KEY = Object.create(null);
  function initGradeLookups() {
    if (!window.SFAnalysis || !SFAnalysis.GRADE_META) return;
    Object.keys(SFAnalysis.GRADE_META).forEach(function (k) {
      var m = SFAnalysis.GRADE_META[k];
      LABEL_TO_KEY[k] = k;
      LABEL_TO_KEY[String(m.label || "").toLowerCase()] = k;
      LABEL_TO_KEY[String(m.label || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")] = k;
    });
  }
  initGradeLookups();

  function gradeKey(gradeOrLabel) {
    if (!gradeOrLabel) return "";
    if (typeof gradeOrLabel === "object") {
      if (gradeOrLabel.key && window.SFAnalysis && SFAnalysis.GRADE_META && SFAnalysis.GRADE_META[gradeOrLabel.key]) {
        return gradeOrLabel.key;
      }
      gradeOrLabel = gradeOrLabel.label || gradeOrLabel.objectiveLabel || gradeOrLabel.key || "";
    }
    var raw = String(gradeOrLabel).trim().toLowerCase();
    if (LABEL_TO_KEY[raw]) return LABEL_TO_KEY[raw];
    var snake = raw.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    return LABEL_TO_KEY[snake] || snake;
  }
  function gradeMeta(key) {
    return (window.SFAnalysis && SFAnalysis.GRADE_META && SFAnalysis.GRADE_META[key]) || null;
  }

  var state = {
    record: null, ply: 0, flipped: false, epoch: 0,
    displayGrades: {}, insights: null,
    gradeAnalyzer: null, gradeToken: 0, grading: false, paused: false,
    evalAnalyzer: null, evalToken: 0, evalTimer: 0, evalBusy: false,
    shownKey: null, shownBoard: null, shownRecordId: null, shownFlipped: false, lastNav: 0,
    shapes: [], drawing: null,
    alternative: null, alternativeAnalyzer: null, alternativeToken: 0, alternativePending: false,
    trapPreview: null, trapAnalyzer: null, trapToken: 0, trapPending: false,
    puzzle: null, puzzleAnalyzer: null, puzzleToken: 0, puzzleDrag: null,
    variation: null, inVariation: false, varSelectedSq: null, varDrag: null, varPromoPending: null,
    varGradeAnalyzer: null, varGradeToken: 0,
    guideStyle: "all", guideSearch: "", guideLastFocus: null,
    resumeGradingOnRestore: false
  };

  // ------------------------------------------------------------ Settings helpers
  function readStorage(key, fallback) {
    try { var v = localStorage.getItem(key); return v == null ? fallback : v; } catch (_) { return fallback; }
  }
  function writeStorage(key, val) {
    try { localStorage.setItem(key, val); } catch (_) { /* storage blocked */ }
  }
  function currentStyle() {
    var el = $("grading-style");
    var val = el ? el.value : "spicy";
    return ["classic", "expressive", "spicy"].includes(val) ? val : "spicy";
  }
  function currentTargetElo() {
    var el = $("target-elo");
    var val = el ? el.value : "engine";
    if (val === "engine") return "engine";
    var n = Number(val);
    return [800, 1200, 1600, 2000].includes(n) ? n : "engine";
  }
  function gradeFxOn() { var el = $("grade-fx-toggle"); return !el || el.checked; }
  function tacticalArrowsOn() { var el = $("tactical-arrows-toggle"); return !el || el.checked; }
  function specialOn() { var el = $("special-toggle"); return !el || el.checked; }
  function analysisTime() { return Number($("analysis-time").value); }
  function syncBoardFxClass() {
    $("board").classList.toggle("grade-fx-on", gradeFxOn());
  }

  // ------------------------------------------------------------ Positions & Reclassification
  function boardFromFen(fen) {
    var out = {}, rows = String(fen || "").split(" ")[0].split("/");
    rows.forEach(function (row, y) { var x = 0; for (var i = 0; i < row.length; i++) { var c = row[i]; if (/\d/.test(c)) x += Number(c); else out[FILES[x++] + (8 - y)] = c; } });
    return out;
  }
  function boardAt(record, ply) {
    if (state.puzzle) {
      if (state.puzzle.previewBoard) return state.puzzle.previewBoard;
      return boardAtRaw(record, state.puzzle.current().index);
    }
    if (state.inVariation && state.variation && state.variation.cursor > 0) {
      return state.variation.boards[state.variation.cursor].board;
    }
    if (state.trapPreview && record === state.record && ply === state.ply) return state.trapPreview.position.board;
    if (state.alternative && record === state.record && ply === state.ply) return state.alternative.position.board;
    return boardAtRaw(record, ply);
  }
  function boardAtRaw(record, ply) {
    if (!record) return SFAnalysis.parseBoard(SFAnalysis.START_FEN).board;
    var snap = record.boards && record.boards[ply];
    if (!snap) return ply === 0 ? SFAnalysis.parseBoard(record.startFen || SFAnalysis.START_FEN).board : {};
    if (snap.board && typeof snap.board === "object") return snap.board;
    return boardFromFen(snap.fen);
  }
  function sideAt(record, ply) { var snap = record && record.boards && record.boards[ply]; return snap && snap.turn || (ply % 2 ? "b" : "w"); }
  function moveCount() { return state.record && state.record.moves ? state.record.moves.length : 0; }
  function isWhite(p) { return !!p && p === p.toUpperCase(); }
  function pieceAsset(piece) { if (piece === "*") return "pieces/scp096.png"; return "pieces/" + (isWhite(piece) ? "w" : "b") + piece.toUpperCase() + ".svg"; }
  function isSupported(record) { return !!window.STOCK_ENGINE_FILE && SFAnalysis.supportsRecord(record); }
  function displayTitle(record) { var h = record.headers || {}; return h.White || h.Black ? (h.White || "White") + " — " + (h.Black || "Black") : (record.result && record.result !== "*" ? record.result : "Saved game"); }
  function resultText(record) { return record.result && record.result !== "*" ? " · " + record.result : " · in progress"; }
  function setError(message) { $("error").hidden = !message; $("error").textContent = message || ""; }
  function reduceMotion() { return !!(motionQuery && motionQuery.matches); }

  function validGrade(record, index, grade) {
    return !!(window.SFAnalysis && SFAnalysis.isValidGrade(grade, record, index, window.STOCK_ENGINE_FILE, specialOn(), analysisTime()));
  }
  function hasReclassifiableData(grade) {
    return !!(grade && !grade.unavailable && (
      (grade.raw && grade.raw.best && grade.raw.played) ||
      Number.isFinite(grade.lossCp) ||
      Number.isFinite(grade.qualityLossCp)
    ));
  }
  function recomputeDisplayGrades() {
    var rec = state.record;
    state.displayGrades = {};
    state.insights = null;
    if (!rec || !window.SFAnalysis) return;
    var reclassifiable = {}, staticSynthetic = {};
    var hasReclassifiable = false;
    var style = currentStyle(), targetElo = currentTargetElo(), special = specialOn();
    for (var i = 0; i < (rec.moves || []).length; i++) {
      var raw = rec.grades && rec.grades[i];
      if (!validGrade(rec, i, raw)) continue;
      if (raw.unavailable) { state.displayGrades[i] = raw; continue; }
      if (hasReclassifiableData(raw)) {
        reclassifiable[i] = raw;
        hasReclassifiable = true;
      } else {
        staticSynthetic[i] = raw;
      }
    }
    if (hasReclassifiable && typeof SFAnalysis.reclassifyGame === "function") {
      var reclassified = SFAnalysis.reclassifyGame(rec, reclassifiable, {
        style: style,
        targetElo: targetElo,
        specialMoves: special
      });
      Object.keys(reclassified).forEach(function (k) {
        if (reclassified[k]) state.displayGrades[k] = reclassified[k];
      });
    }
    Object.keys(staticSynthetic).forEach(function (k) {
      var g = staticSynthetic[k];
      var key = gradeKey(g);
      state.displayGrades[k] = Object.assign({ key: key, objectiveKey: gradeKey(g.objectiveLabel || g.label) }, g);
    });
    if (typeof SFAnalysis.gameInsights === "function") {
      state.insights = SFAnalysis.gameInsights(rec, state.displayGrades);
    }
    reclassifyVariationGrades();
  }
  function reclassifyVariationGrades() {
    var v = state.variation;
    if (!v || !window.SFAnalysis) return;
    v.displayGrades = {};
    var style = currentStyle(), targetElo = currentTargetElo(), special = specialOn();
    var built = buildVariationRecord(v);
    Object.keys(v.grades || {}).forEach(function (k) {
      var idx = Number(k), raw = v.grades[k];
      if (!raw || raw.unavailable) return;
      if (hasReclassifiableData(raw) && typeof SFAnalysis.reclassifyMove === "function") {
        v.displayGrades[idx] = SFAnalysis.reclassifyMove(raw, built.record, built.offset + idx, {
          style: style, targetElo: targetElo, specialMoves: special
        });
      } else {
        v.displayGrades[idx] = raw;
      }
    });
  }
  function activeVariationGrade() {
    if (!state.inVariation || !state.variation || state.variation.cursor <= 0 || !$("grade-toggle").checked) return null;
    var g = state.variation.displayGrades[state.variation.cursor - 1] || state.variation.grades[state.variation.cursor - 1];
    return g && !g.unavailable ? g : null;
  }
  function shownGrade(index) {
    var rec = state.record;
    if (!rec || index < 0 || !$("grade-toggle").checked) return null;
    var grade = state.displayGrades && state.displayGrades[index];
    return grade && !grade.unavailable ? grade : null;
  }

  // ------------------------------------------------------------ Board & Animations
  function sqXY(sq) {
    var f = FILES.indexOf(sq[0]), r = Number(sq[1]);
    return state.flipped ? { x: 7 - f, y: r - 1 } : { x: f, y: 8 - r };
  }
  function squareEl(sq) { return $("board").querySelector('.sq[data-sq="' + sq + '"]'); }

  function diffAnims(before, after) {
    var gone = Object.keys(before).filter(function (s) { return before[s] !== after[s]; });
    var came = Object.keys(after).filter(function (s) { return before[s] !== after[s]; });
    var used = {}, list = [];
    function dist(a, b) { var p = sqXY(a), q = sqXY(b); return Math.hypot(p.x - q.x, p.y - q.y); }
    function nearest(to, match) {
      var best = null;
      gone.forEach(function (s) { if (!used[s] && match(before[s], s) && (!best || dist(s, to) < dist(best, to))) best = s; });
      return best;
    }
    came.forEach(function (to) {
      var p = after[to], pawn = isWhite(p) ? "P" : "p";
      var from = nearest(to, function (q) { return q === p; }) ||
        nearest(to, function (q, s) { return p !== pawn && q === pawn && dist(s, to) < 1.5; }) ||
        nearest(to, function (q, s) { return p === pawn && q !== pawn && isWhite(q) === isWhite(p) && dist(s, to) < 1.5; });
      if (from) { used[from] = true; list.push({ type: "slide", from: from, to: to }); }
      else list.push({ type: "appear", sq: to });
    });
    gone.forEach(function (s) { if (!used[s]) list.push({ type: "fade", sq: s, piece: before[s] }); });
    return list;
  }
  function applyAnims(list, duration) {
    var size = $("board").clientWidth / 8, opts = { duration: duration, easing: "cubic-bezier(0.25, 0.8, 0.25, 1)" };
    list.forEach(function (a) {
      var el, anim;
      if (a.type === "fade") {
        var cell = squareEl(a.sq); if (!cell) return;
        el = document.createElement("img"); el.className = "piece captured"; el.src = pieceAsset(a.piece); el.alt = ""; el.draggable = false;
        cell.appendChild(el);
        anim = el.animate([{ opacity: 1 }, { opacity: 0 }], opts);
        anim.onfinish = anim.oncancel = function () { el.remove(); };
      } else {
        var target = squareEl(a.type === "slide" ? a.to : a.sq);
        el = target && target.querySelector(".piece:not(.captured)");
        if (!el) return;
        if (a.type === "appear") { el.animate([{ opacity: 0 }, { opacity: 1 }], opts); return; }
        var p = sqXY(a.from), q = sqXY(a.to);
        el.classList.add("moving");
        anim = el.animate([{ transform: "translate(" + (p.x - q.x) * size + "px," + (p.y - q.y) * size + "px)" }, { transform: "none" }], opts);
        anim.onfinish = function () { el.classList.remove("moving"); };
      }
    });
  }

  function lastMoveSquares() {
    if (state.puzzle) {
      if (state.puzzle.solvedMove) return [state.puzzle.solvedMove.slice(0, 2), state.puzzle.solvedMove.slice(2, 4)];
      var pi = state.puzzle.current().index;
      var prev = pi > 0 && state.record && state.record.moves[pi - 1];
      return prev ? [prev.slice(0, 2), prev.slice(2, 4)] : [];
    }
    if (state.inVariation && state.variation && state.variation.cursor > 0) {
      var vm = state.variation.moves[state.variation.cursor - 1];
      return vm ? [vm.slice(0, 2), vm.slice(2, 4)] : [];
    }
    var move = state.trapPreview ? state.trapPreview.move :
      state.alternative ? state.alternative.move :
      state.record && state.ply > 0 && state.record.moves[state.ply - 1];
    return move ? [move.slice(0, 2), move.slice(2, 4)] : [];
  }
  function checkSquare(board) {
    if (state.puzzle) {
      var pSnap = state.puzzle.previewSnap || (state.record && state.record.boards && state.record.boards[state.puzzle.current().index]);
      if (!pSnap || !pSnap.inCheck) return null;
      var pk = pSnap.turn === "w" ? "K" : "k";
      return Object.keys(board).find(function (s) { return board[s] === pk; }) || null;
    }
    var snap = (state.inVariation && state.variation && state.variation.cursor > 0) ? state.variation.boards[state.variation.cursor] :
      state.trapPreview ? state.trapPreview.position :
      state.alternative ? state.alternative.position :
      state.record && state.record.boards && state.record.boards[state.ply];
    if (!snap || !snap.inCheck) return null;
    var k = snap.turn === "w" ? "K" : "k";
    return Object.keys(board).find(function (s) { return board[s] === k; }) || null;
  }

  function renderBoard(triggerFx) {
    var rec = state.record;
    var modeKey = state.puzzle ? ("puzzle|" + state.puzzle.idx + "|" + (state.puzzle.solvedMove || (state.puzzle.previewMove || "base"))) :
      state.inVariation && state.variation ? ("var|" + state.variation.branchPly + "|" + state.variation.cursor + "|" + state.variation.moves.slice(0, state.variation.cursor).join(",")) :
      state.trapPreview ? ("trap|" + state.trapPreview.move) :
      state.alternative ? ("alt|" + state.alternative.move) : "played";
    var key = (rec ? rec.id : "start") + "|" + state.ply + "|" + (state.flipped ? "b" : "w") + "|" + modeKey;
    $("board").classList.toggle("puzzle-active", !!state.puzzle);
    $("board").classList.toggle("interactive-ready", canInteractiveMove());
    syncBoardFxClass();
    if (key === state.shownKey) {
      updateOverlay(triggerFx);
      updatePuzzleHighlights();
      updateVarHighlights();
      drawTacticalArrows();
      drawShapes();
      renderPromoPicker();
      return;
    }
    var board = boardAt(rec, state.ply), el = $("board");
    var animate = state.shownBoard && !reduceMotion() && state.shownRecordId === (rec && rec.id) && state.shownFlipped === state.flipped;
    var now = performance.now(), duration = now - state.lastNav < ANIM_MS ? QUICK_MS : ANIM_MS;
    var anims = animate ? diffAnims(state.shownBoard, board) : [];
    el.getAnimations && el.getAnimations({ subtree: true }).forEach(function (a) { a.cancel(); });
    el.textContent = "";
    var last = lastMoveSquares(), check = checkSquare(board);
    for (var row = 0; row < 8; row++) for (var col = 0; col < 8; col++) {
      var file = state.flipped ? 7 - col : col, rank = state.flipped ? row + 1 : 8 - row, sq = FILES[file] + rank;
      var cell = document.createElement("div");
      var piece = board[sq];
      cell.className = "sq " + ((file + rank) % 2 ? "dark" : "light") +
        (last.indexOf(sq) >= 0 ? " last" : "") +
        (sq === check ? " check" : "") +
        (piece ? " has-piece" : "");
      cell.dataset.sq = sq; cell.setAttribute("role", "gridcell");
      if (col === 0) { var r = document.createElement("span"); r.className = "coord rank"; r.textContent = rank; cell.appendChild(r); }
      if (row === 7) { var f = document.createElement("span"); f.className = "coord file"; f.textContent = FILES[file]; cell.appendChild(f); }
      if (piece) {
        var img = document.createElement("img"); img.className = "piece"; img.draggable = false; img.src = pieceAsset(piece);
        img.alt = piece === "*" ? "SCP-096" : (isWhite(piece) ? "White " : "Black ") + (PIECE_NAMES[piece.toUpperCase()] || "piece");
        cell.setAttribute("aria-label", sq + ", " + img.alt); cell.appendChild(img);
      } else cell.setAttribute("aria-label", sq);
      el.appendChild(cell);
    }
    var tacticalSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    tacticalSvg.setAttribute("class", "shapes tactical-shapes");
    tacticalSvg.setAttribute("viewBox", "0 0 8 8");
    tacticalSvg.setAttribute("aria-hidden", "true");
    tacticalSvg.id = "tactical-shapes";
    el.appendChild(tacticalSvg);

    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "shapes"); svg.setAttribute("viewBox", "0 0 8 8"); svg.setAttribute("aria-hidden", "true"); svg.id = "shapes";
    el.appendChild(svg);

    if (anims.length) applyAnims(anims, duration);
    state.lastNav = now;
    state.shownKey = key; state.shownBoard = board; state.shownRecordId = rec && rec.id; state.shownFlipped = state.flipped;
    $("evalbar").classList.toggle("flipped", state.flipped);
    $("flip").setAttribute("aria-pressed", String(state.flipped));
    updateOverlay(triggerFx);
    updatePuzzleHighlights();
    updateVarHighlights();
    drawTacticalArrows();
    drawShapes();
    renderPromoPicker();
  }

  function updateOverlay(triggerFx) {
    var board = $("board");
    board.querySelectorAll(".move-grade-overlay").forEach(function (n) { n.remove(); });
    delete board.dataset.grade;
    if (state.alternative || state.trapPreview || state.puzzle) return;
    var grade, move;
    if (state.inVariation && state.variation && state.variation.cursor > 0) {
      grade = activeVariationGrade();
      move = state.variation.moves[state.variation.cursor - 1];
    } else {
      var index = state.ply - 1;
      grade = shownGrade(index);
      move = state.record && state.record.moves[index];
    }
    if (!grade || !move) return;
    var cell = squareEl(move.slice(2, 4)); if (!cell) return;
    var key = gradeKey(grade);
    var label = grade.label || (gradeMeta(key) && gradeMeta(key).label) || grade.objectiveLabel || key;
    var badge = document.createElement("img");
    badge.className = "move-grade-overlay grade-" + key + (triggerFx && gradeFxOn() ? " fx-pop" : "");
    badge.src = BADGE_ROOT + key + ".png";
    badge.alt = label; badge.title = label; badge.setAttribute("aria-label", label);
    cell.appendChild(badge);
    board.dataset.grade = key;
  }

  // ------------------------------------------------------------ Annotations & Tactical Arrows
  function shapeColor(e) {
    var alt = e.altKey || e.ctrlKey || e.metaKey;
    return e.shiftKey && alt ? "yellow" : e.shiftKey ? "red" : alt ? "purple" : "blue";
  }
  function shapeSvg(s) { // 8x8 viewBox, one unit per square
    var a = sqXY(s.from), b = sqXY(s.to), ax = a.x + 0.5, ay = a.y + 0.5, bx = b.x + 0.5, by = b.y + 0.5;
    var color = SHAPE_COLORS[s.color] || s.color || SHAPE_COLORS.blue;
    var opacity = s.opacity != null ? s.opacity : (s.preview ? 0.55 : 0.8);
    var extra = s.kind ? ' data-kind="' + s.kind + '"' : "";
    var g = '<g opacity="' + opacity + '" data-shape="' + s.from + s.to + '"' + extra + ">";
    if (s.from === s.to) return g + '<circle cx="' + ax + '" cy="' + ay + '" r="0.46" fill="none" stroke="' + color + '" stroke-width="0.07"/></g>';
    var pts = [[ax, ay]], dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
    if (dx * dy === 2) pts.push(dy > dx ? [ax, by] : [bx, ay]); // knight jump: draw an L
    var lastPt = pts[pts.length - 1], ux = bx - lastPt[0], uy = by - lastPt[1], len = Math.hypot(ux, uy);
    if (!len) return g + "</g>";
    ux /= len; uy /= len;
    var HEAD = 0.42, HALF = 0.26, baseX = bx - ux * HEAD, baseY = by - uy * HEAD;
    pts.push([baseX + ux * 0.02, baseY + uy * 0.02]);
    var head = [[bx, by], [baseX - uy * HALF, baseY + ux * HALF], [baseX + uy * HALF, baseY - ux * HALF]];
    var str = function (p) { return p.map(function (q) { return q[0].toFixed(3) + "," + q[1].toFixed(3); }).join(" "); };
    var dash = s.dashed ? ' stroke-dasharray="0.22 0.14" stroke-linecap="butt"' : "";
    return g + '<polyline points="' + str(pts) + '" fill="none" stroke="' + color + '" stroke-width="' + (s.width || 0.16) + '" stroke-linejoin="round"' + dash + '/><polygon points="' + str(head) + '" fill="' + color + '"/></g>';
  }
  function isValidUci(u) {
    return typeof u === "string" && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u);
  }
  function drawTacticalArrows() {
    var svg = $("tactical-shapes"); if (!svg) return;
    var list = [];
    if (state.puzzle) {
      var pItem = state.puzzle.current();
      if (state.puzzle.solved && state.puzzle.solvedMove && isValidUci(state.puzzle.solvedMove)) {
        list.push({ from: state.puzzle.solvedMove.slice(0, 2), to: state.puzzle.solvedMove.slice(2, 4), color: "engineGreen", opacity: 0.85, kind: "puzzle-solved" });
      } else if (state.puzzle.hintLevel >= 2 && pItem && isValidUci(pItem.grade.bestMove)) {
        list.push({ from: pItem.grade.bestMove.slice(0, 2), to: pItem.grade.bestMove.slice(2, 4), color: "engineGreen", opacity: 0.8, kind: "puzzle-hint" });
      }
      svg.innerHTML = list.map(shapeSvg).join("");
      return;
    }
    if (state.trapPreview) {
      var tm = state.trapPreview.move, pm = state.trapPreview.punishMove;
      if (isValidUci(tm)) list.push({ from: tm.slice(0, 2), to: tm.slice(2, 4), color: "amber", dashed: true, opacity: 0.9, kind: "trap-bait" });
      if (isValidUci(pm)) list.push({ from: pm.slice(0, 2), to: pm.slice(2, 4), color: "engineGreen", opacity: 0.92, kind: "trap-punish" });
      svg.innerHTML = list.map(shapeSvg).join("");
      return;
    }
    if (state.alternative || !$("grade-toggle").checked || !tacticalArrowsOn()) {
      svg.innerHTML = "";
      return;
    }
    var grade, played;
    if (state.inVariation && state.variation && state.variation.cursor > 0) {
      grade = activeVariationGrade();
      played = state.variation.moves[state.variation.cursor - 1];
    } else {
      var index = state.ply - 1, rec = state.record;
      grade = shownGrade(index);
      played = rec && rec.moves && rec.moves[index];
    }
    if (!grade) { svg.innerHTML = ""; return; }
    var key = gradeKey(grade), objKey = gradeKey(grade.objectiveKey || grade.objectiveLabel);
    // 1. Green arrow: Stockfish's best move when move wasn't Best / Book / Forced.
    if (isValidUci(grade.bestMove) && grade.bestMove !== played &&
        key !== "best" && key !== "book" && key !== "forced" && objKey !== "best") {
      list.push({ from: grade.bestMove.slice(0, 2), to: grade.bestMove.slice(2, 4), color: "engineGreen", opacity: 0.78, width: 0.14, kind: "best" });
    }
    // 2. Amber dashed arrow: bait/trap reply on Tricky / Blorn / trap moves.
    if (grade.trap && isValidUci(grade.trap.baitMove)) {
      list.push({ from: grade.trap.baitMove.slice(0, 2), to: grade.trap.baitMove.slice(2, 4), color: "amber", dashed: true, opacity: 0.86, width: 0.14, kind: "trap" });
    }
    // 3. Crimson arrow: refutation move on Blorn / Blunder / Disaster / Catastrophe / major errors.
    if (grade.refutation && isValidUci(grade.refutation.move) &&
        (REFUTATION_ARROW_KEYS[key] || REFUTATION_ARROW_KEYS[objKey])) {
      list.push({ from: grade.refutation.move.slice(0, 2), to: grade.refutation.move.slice(2, 4), color: "crimson", opacity: 0.84, width: 0.14, kind: "refutation" });
    }
    svg.innerHTML = list.map(shapeSvg).join("");
  }
  function drawShapes() {
    var svg = $("shapes"); if (!svg) return;
    var list = state.drawing ? state.shapes.concat(Object.assign({ preview: true }, state.drawing)) : state.shapes;
    if (state.alternative) list = list.concat({ from: state.alternative.move.slice(0, 2), to: state.alternative.move.slice(2, 4), color: "green" });
    svg.innerHTML = list.map(shapeSvg).join("");
  }
  function clearShapes() { state.shapes = []; state.drawing = null; drawShapes(); }
  function squareAt(x, y) {
    var hit = document.elementFromPoint(x, y), cell = hit && hit.closest && hit.closest(".sq");
    return cell && $("board").contains(cell) ? cell : null;
  }
  function finishShape() {
    var s = state.drawing; state.drawing = null; if (!s) return;
    var i = state.shapes.findIndex(function (x) { return x.from === s.from && x.to === s.to; });
    if (i < 0) state.shapes.push(s);
    else if (state.shapes[i].color === s.color) state.shapes.splice(i, 1); // same shape again erases it
    else state.shapes[i] = s;                                              // another color recolors it
    drawShapes();
  }

  var boardEl = $("board");
  boardEl.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  boardEl.addEventListener("pointerdown", function (e) {
    var cell = e.target.closest(".sq");
    var draws = e.button === 2;
    if (draws && cell) {
      e.preventDefault();
      state.drawing = { from: cell.dataset.sq, to: cell.dataset.sq, color: shapeColor(e), button: e.button };
      try { boardEl.setPointerCapture(e.pointerId); } catch (_) { /* synthetic pointer */ }
      drawShapes();
      return;
    }
    if (e.button === 0 && state.puzzle && cell && !state.puzzle.solved && !state.puzzle.pending && !state.puzzle.promoPending) {
      handlePuzzlePointerDown(cell.dataset.sq, e);
      return;
    }
    if (e.button === 0 && state.shapes.length) clearShapes();
    if (e.button === 0 && cell && !state.puzzle && !state.varPromoPending && canInteractiveMove()) {
      handleVarPointerDown(cell.dataset.sq, e);
    }
  });
  boardEl.addEventListener("pointermove", function (e) {
    if (!state.drawing) return;
    var cell = squareAt(e.clientX, e.clientY);
    if (cell && cell.dataset.sq !== state.drawing.to) { state.drawing.to = cell.dataset.sq; drawShapes(); }
  });
  boardEl.addEventListener("pointerup", function (e) {
    if (state.drawing && e.button === state.drawing.button) {
      var cell = squareAt(e.clientX, e.clientY); if (cell) state.drawing.to = cell.dataset.sq;
      delete state.drawing.button; finishShape();
      return;
    }
    if (state.puzzleDrag && e.button === 0) {
      var dragFrom = state.puzzleDrag.from;
      state.puzzleDrag = null;
      var dropCell = squareAt(e.clientX, e.clientY);
      if (dropCell && dropCell.dataset.sq !== dragFrom) {
        attemptPuzzleMove(dragFrom, dropCell.dataset.sq);
      }
      return;
    }
    if (state.varDrag && e.button === 0) {
      var vFrom = state.varDrag.from;
      state.varDrag = null;
      var vDrop = squareAt(e.clientX, e.clientY);
      if (vDrop && vDrop.dataset.sq !== vFrom) {
        attemptVarMove(vFrom, vDrop.dataset.sq);
      }
    }
  });
  boardEl.addEventListener("pointercancel", function () { state.drawing = null; state.puzzleDrag = null; state.varDrag = null; drawShapes(); });

  // ------------------------------------------------------------ Interactive SVG Eval Graph
  function evalCpFromRaw(rawObj) {
    if (!rawObj) return null;
    if (rawObj.mate != null || rawObj.mateWinner) {
      return rawObj.mateWinner === "w" ? 10000 : rawObj.mateWinner === "b" ? -10000 : 0;
    }
    return Number.isFinite(rawObj.cp) ? rawObj.cp : null;
  }
  function cpToGraphY(cp) {
    var share = 1 / (1 + Math.exp(-0.00368208 * cp));
    return 78 - share * 72; // 6 (White winning) .. 42 (0.0) .. 78 (Black winning)
  }
  function renderEvalGraph() {
    var wrap = $("eval-graph-wrap"), svg = $("eval-graph"), rec = state.record;
    var show = !!(rec && isSupported(rec) && rec.moves && rec.moves.length);
    wrap.hidden = !show;
    if (!show) { svg.innerHTML = ""; return; }

    var W = 320, H = 84, PAD_X = 8, n = rec.moves.length;
    function plyX(p) { return PAD_X + (p / Math.max(1, n)) * (W - PAD_X * 2); }

    var points = [];
    var firstG = state.displayGrades[0];
    var startCp = (firstG && firstG.raw && evalCpFromRaw(firstG.raw.best)) || 0;
    points.push({ ply: 0, cp: startCp, x: plyX(0), y: cpToGraphY(startCp) });
    var lastCp = startCp;
    var hasAnyEval = !!(firstG && firstG.raw && firstG.raw.best);
    for (var i = 0; i < n; i++) {
      var g = state.displayGrades[i];
      var cp = g && g.raw ? evalCpFromRaw(g.raw.played) : null;
      if (cp != null) { lastCp = cp; hasAnyEval = true; points.push({ ply: i + 1, cp: cp, x: plyX(i + 1), y: cpToGraphY(cp) }); }
      else if (g && !g.unavailable && Number.isFinite(g.lossCp)) {
        // Fallback approximation if synthetic grade only has lossCp
        var sign = sideAt(rec, i) === "w" ? -1 : 1;
        lastCp = Math.max(-1000, Math.min(1000, lastCp + sign * g.lossCp));
        hasAnyEval = true;
        points.push({ ply: i + 1, cp: lastCp, x: plyX(i + 1), y: cpToGraphY(lastCp) });
      }
    }

    var parts = [];
    // Background half shading
    parts.push('<rect x="0" y="0" width="' + W + '" height="42" fill="rgba(227, 240, 250, 0.04)"/>');
    // Tilt Zones
    var ins = state.insights;
    if (ins && ins.tiltZones) {
      ["w", "b"].forEach(function (side) {
        (ins.tiltZones[side] || []).forEach(function (tz) {
          var x1 = plyX(Math.max(0, tz.startPly));
          var x2 = plyX(Math.min(n, tz.endPly + 1));
          parts.push('<rect class="eval-tilt-zone" x="' + x1.toFixed(1) + '" y="0" width="' + Math.max(4, x2 - x1).toFixed(1) + '" height="' + H + '"><title>Tilt zone (' + (side === "w" ? "White" : "Black") + ', ' + tz.count + ' errors)</title></rect>');
        });
      });
    }
    // Midline (0.00)
    parts.push('<line class="eval-midline" x1="0" y1="42" x2="' + W + '" y2="42"/>');

    if (hasAnyEval && points.length >= 2) {
      var linePts = points.map(function (pt) { return pt.x.toFixed(1) + "," + pt.y.toFixed(1); }).join(" ");
      var areaPts = points[0].x.toFixed(1) + ",42 " + linePts + " " + points[points.length - 1].x.toFixed(1) + ",42";
      parts.push('<polygon class="eval-area-white" points="' + areaPts + '"/>');
      parts.push('<polyline class="eval-line" points="' + linePts + '"/>');
    }

    // Playhead at state.ply
    var playX = plyX(state.ply);
    parts.push('<line class="eval-playhead" x1="' + playX.toFixed(1) + '" y1="2" x2="' + playX.toFixed(1) + '" y2="' + (H - 2) + '"/>');

    // Clickable Critical Moment Pins
    var pinMap = Object.create(null);
    if ($("grade-toggle").checked) {
      if (ins && ins.criticalMoments) {
        ins.criticalMoments.forEach(function (cm) { pinMap[cm.ply] = cm; });
      }
      for (var mi = 0; mi < n; mi++) {
        var mg = shownGrade(mi);
        if (mg && GRAPH_PIN_KEYS[gradeKey(mg)] && !pinMap[mi]) {
          pinMap[mi] = { ply: mi, key: gradeKey(mg), label: mg.label, san: (rec.san && rec.san[mi]) || rec.moves[mi] };
        }
      }
    }
    var ptByPly = Object.create(null);
    points.forEach(function (pt) { ptByPly[pt.ply] = pt; });
    Object.keys(pinMap).map(Number).sort(function (a, b) { return a - b; }).forEach(function (idx) {
      var cm = pinMap[idx], targetPly = idx + 1;
      var pt = ptByPly[targetPly] || { x: plyX(targetPly), y: 42 };
      var meta = gradeMeta(cm.key);
      var color = (meta && meta.color) || "#f59e0b";
      var r = targetPly === state.ply ? 5.2 : 3.8;
      var moveNum = Math.floor(idx / 2) + 1 + (idx % 2 ? "…" : ".");
      var title = escapeAttr(moveNum + " " + (cm.san || "") + " — " + (cm.label || cm.key));
      parts.push('<g class="eval-pin" data-ply="' + targetPly + '" data-key="' + escapeAttr(cm.key) + '"><circle cx="' + pt.x.toFixed(1) + '" cy="' + pt.y.toFixed(1) + '" r="' + r + '" fill="' + color + '"/><title>' + title + "</title></g>");
    });

    svg.innerHTML = parts.join("");
  }
  function escapeAttr(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  $("eval-graph").addEventListener("click", function (e) {
    if (!state.record || !moveCount()) return;
    if (state.puzzle) exitPuzzle();
    var pin = e.target.closest && e.target.closest(".eval-pin");
    if (pin && pin.dataset.ply) { goTo(Number(pin.dataset.ply)); return; }
    var rect = this.getBoundingClientRect();
    if (!rect.width) return;
    var frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    goTo(Math.round(frac * moveCount()));
  });

  // ------------------------------------------------------------ Move list & Rich Coaching Card
  function renderMoves() {
    var list = $("moves"), rec = state.record, focused = document.activeElement && list.contains(document.activeElement) ? document.activeElement.dataset.ply : null;
    list.textContent = "";
    $("moves-empty").hidden = !!(rec && rec.moves.length);
    $("moves-empty").textContent = rec ? "This game has no moves." : "No game loaded. The board shows the starting position.";
    var counts = { w: {}, b: {} }, showGrades = $("grade-toggle").checked;
    if (!rec) {
      $("counts").textContent = "";
      $("next-mistake").disabled = true;
      $("next-critical").disabled = true;
      $("retry-mistakes").disabled = true;
      return;
    }
    var start = rec.startFen ? SFAnalysis.parseBoard(rec.startFen) : { turn: "w", fullmove: 1 }, offset = start.turn === "b" ? 1 : 0;
    function appendVariationRow() {
      var v = state.variation;
      if (!v || !v.moves.length) return;
      var vli = document.createElement("li");
      vli.className = "variation-row";
      var wrap = document.createElement("div");
      wrap.className = "variation-moves";
      for (var vi = 0; vi < v.moves.length; vi++) {
        var absPly = v.branchPly + vi;
        var isBlack = ((absPly + offset) % 2) === 1;
        var moveNum = start.fullmove + Math.floor((absPly + offset) / 2);
        if (!isBlack || vi === 0) {
          var numSpan = document.createElement("span");
          numSpan.className = "var-num";
          numSpan.textContent = moveNum + (isBlack ? "…" : ".");
          wrap.appendChild(numSpan);
        }
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "var-move" + (state.inVariation && v.cursor === vi + 1 ? " active" : "");
        btn.dataset.varStep = String(vi + 1);
        var vg = showGrades ? (v.displayGrades[vi] || v.grades[vi]) : null;
        if (vg && !vg.unavailable) {
          var vKey = gradeKey(vg);
          var vIcon = document.createElement("img");
          vIcon.className = "var-grade-icon";
          vIcon.src = BADGE_ROOT + vKey + ".png";
          vIcon.alt = vg.label || vKey;
          btn.title = (vg.label || vKey) + (vg.explanation ? " — " + vg.explanation : "");
          btn.appendChild(vIcon);
        }
        var sanSpan = document.createElement("span");
        sanSpan.textContent = v.san[vi] || v.moves[vi];
        btn.appendChild(sanSpan);
        (function (step) {
          btn.onclick = function () { goToVariation(step); };
        })(vi + 1);
        wrap.appendChild(btn);
      }
      var clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "var-clear";
      clearBtn.title = "Clear variation";
      clearBtn.setAttribute("aria-label", "Clear variation");
      clearBtn.textContent = "×";
      clearBtn.onclick = function () {
        var backPly = v.branchPly;
        clearVariation();
        state.ply = backPly;
        render(true);
        scheduleEval();
      };
      vli.append(wrap, clearBtn);
      list.appendChild(vli);
    }
    if (state.variation && state.variation.branchPly === 0 && state.variation.moves.length) {
      appendVariationRow();
    }
    (rec.san || []).forEach(function (move, i) {
      var grade = shownGrade(i), raw = rec.grades && rec.grades[i], unavailable = showGrades && validGrade(rec, i, raw) && raw.unavailable;
      var li = document.createElement("li"); li.dataset.ply = i + 1;
      if (!state.inVariation && state.ply === i + 1) { li.classList.add("selected"); li.setAttribute("aria-current", "step"); }
      var number = document.createElement("span"); number.className = "muted"; number.textContent = (start.fullmove + Math.floor((i + offset) / 2)) + (sideAt(rec, i) === "b" ? "…" : ".");
      var slot = document.createElement("span"); slot.className = "move-grade-slot";
      var key = grade ? gradeKey(grade) : "";
      if (grade) {
        var icon = document.createElement("img"); icon.className = "move-grade-list-icon";
        icon.src = BADGE_ROOT + key + ".png"; icon.alt = ""; slot.appendChild(icon);
      }
      var text = document.createElement("span"); text.textContent = move || rec.moves[i] || "?";
      var badge = document.createElement("span"); badge.className = "move-label " + key;
      var displayLabel = grade ? (grade.label || (gradeMeta(key) && gradeMeta(key).label) || grade.objectiveLabel) : "";
      badge.textContent = grade ? displayLabel : unavailable ? "Unavailable" : showGrades && isSupported(rec) ? "Pending" : "—";
      badge.setAttribute("aria-label", unavailable ? raw.reason : grade ? displayLabel : showGrades ? "Grade pending" : "Grade hidden");
      if (unavailable) badge.title = raw.reason;
      if (grade) { var side = sideAt(rec, i); counts[side][key] = (counts[side][key] || 0) + 1; }
      li.tabIndex = 0; li.setAttribute("role", "button"); li.append(number, slot, text, badge);
      li.onclick = function () { if (state.puzzle) exitPuzzle(); goTo(i + 1); };
      li.onkeydown = function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (state.puzzle) exitPuzzle(); goTo(i + 1); } };
      list.appendChild(li);
      if (state.variation && state.variation.branchPly === i + 1 && state.variation.moves.length) {
        appendVariationRow();
      }
    });
    if (focused) { var again = list.querySelector('li[data-ply="' + focused + '"]'); if (again) again.focus({ preventScroll: true }); }
    var order = (window.SFAnalysis && SFAnalysis.ALL_LABELS) || [];
    function countText(side) {
      return Object.keys(counts[side]).sort(function (a, b) {
        var ia = order.indexOf(a), ib = order.indexOf(b);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
      }).map(function (k) {
        var meta = gradeMeta(k);
        return (meta ? meta.label : k) + " " + counts[side][k];
      }).join(" · ") || "—";
    }
    $("counts").textContent = showGrades ? "White: " + countText("w") + "  |  Black: " + countText("b") : "";
    $("next-mistake").disabled = !rec.moves.length || !showGrades;
    $("next-critical").disabled = !rec.moves.length || !showGrades || !(state.insights && state.insights.criticalMoments.length);
    $("retry-mistakes").disabled = !rec.moves.length || !showGrades || !collectMistakePuzzles().length;
  }

  function scrollMoveIntoView() {
    var list = $("moves"), li = list.querySelector(state.inVariation ? ".var-move.active" : "li.selected");
    if (!li) { if (state.ply === 0) list.scrollTop = 0; return; }
    var top = li.offsetTop - list.offsetTop, bottom = top + li.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }

  function formatPvSan(rec, plyBefore, pv) {
    if (!pv || !pv.length || !window.SFAnalysis) return "";
    var pos = rec && rec.boards && rec.boards[plyBefore];
    if (!pos || !pos.board) return pv.slice(0, 5).join(" ");
    var cur = { board: Object.assign({}, pos.board), turn: pos.turn, castling: pos.castling, ep: pos.ep };
    var out = [];
    for (var i = 0; i < Math.min(5, pv.length); i++) {
      var u = pv[i];
      if (!isValidUci(u)) break;
      try {
        out.push(SFAnalysis.sanCore(cur, u));
        cur.board = SFAnalysis.applyBoard(cur.board, u);
        cur.turn = cur.turn === "w" ? "b" : "w";
        cur.ep = "-";
      } catch (_) { break; }
    }
    return out.join(" ");
  }

  function renderDetail() {
    var detail = $("move-detail"), rec = state.record;
    detail.textContent = "";
    if (!rec) { detail.textContent = "Import a PGN or choose a saved game."; return; }
    if (state.inVariation && state.variation && state.variation.cursor > 0) {
      var v = state.variation, vIdx = v.cursor - 1;
      var vSan = v.san[vIdx] || v.moves[vIdx];
      if (!isSupported(rec)) { detail.textContent = "Variation: " + vSan + ". Click any move in the list to return."; return; }
      if (!$("grade-toggle").checked) { detail.textContent = "Variation: " + vSan + ". Turn on grading to judge branch moves."; return; }
      var vg = activeVariationGrade();
      if (!vg) { detail.textContent = "Analyzing variation move " + vSan + "…"; return; }
      var built = buildVariationRecord(v);
      renderGradeCard(detail, vg, v.moves[vIdx], vSan, built.record, built.offset + vIdx);
      return;
    }
    var unavailable = rec.grades && rec.grades[state.ply - 1];
    if ($("grade-toggle").checked && validGrade(rec, state.ply - 1, unavailable) && unavailable.unavailable) { detail.textContent = unavailable.reason; return; }
    if (!isSupported(rec)) { detail.textContent = "Replay only: this variant's custom rules cannot be graded by standard Stockfish."; return; }
    if (!$("grade-toggle").checked) { detail.textContent = "Turn on grading to analyze the recorded moves."; return; }
    if (!state.ply) { detail.textContent = "Select a move or drag a piece on the board to explore."; return; }
    var g = shownGrade(state.ply - 1);
    if (!g) { detail.textContent = "This move has not been graded yet."; return; }
    if (state.alternative) { detail.textContent = "Stockfish alternative: " + state.alternative.san + ". Move a piece to explore further, or click the move list to return."; return; }
    if (state.trapPreview) {
      var trapMsg = "Trap line: opponent takes the bait " + state.trapPreview.baitSan;
      if (state.trapPreview.punishSan) trapMsg += " → punish with " + state.trapPreview.punishSan + "!";
      if (state.trapPreview.baitLossCp) trapMsg += " (~" + (state.trapPreview.baitLossCp / 100).toFixed(1) + " pawns)";
      detail.textContent = trapMsg + ". The saved game is unchanged.";
      return;
    }
    renderGradeCard(detail, g, rec.moves[state.ply - 1], (rec.san && rec.san[state.ply - 1]) || rec.moves[state.ply - 1], rec, state.ply - 1);
  }
  function renderGradeCard(detail, g, playedMove, playedSan, pvRec, pvPlyBefore) {
    var key = gradeKey(g), meta = gradeMeta(key);
    var label = g.label || (meta && meta.label) || g.objectiveLabel || key;
    var card = document.createElement("div"); card.className = "detail-card";

    // Header: clickable grade chip (opens Grades Guide modal to this exact grade!) + ΔWin% / eval metric
    var head = document.createElement("div"); head.className = "detail-head";
    var gradeBtn = document.createElement("button");
    gradeBtn.type = "button"; gradeBtn.className = "detail-grade-btn";
    gradeBtn.dataset.gradeKey = key;
    gradeBtn.title = "View \"" + label + "\" in the Move Grades Guide";
    var coin = document.createElement("img"); coin.className = "detail-coin"; coin.src = BADGE_ROOT + key + ".png"; coin.alt = "";
    var nameSpan = document.createElement("span"); nameSpan.textContent = label;
    var qSpan = document.createElement("span"); qSpan.className = "detail-info-hint"; qSpan.textContent = "?";
    gradeBtn.append(coin, nameSpan, qSpan);
    gradeBtn.onclick = function () { openGradesGuide(key); };
    head.appendChild(gradeBtn);

    var metrics = document.createElement("div"); metrics.className = "detail-metrics";
    if (Number.isFinite(g.winProbLoss) && g.winProbLoss > 0.004) {
      var wp = document.createElement("span"); wp.className = "detail-metric";
      wp.textContent = "−" + (g.winProbLoss * 100).toFixed(1) + "% win";
      wp.title = "Expected score loss (WDL win probability)";
      metrics.appendChild(wp);
    } else if (Number.isFinite(g.lossCp) && g.lossCp > 0) {
      var cpSpan = document.createElement("span"); cpSpan.className = "detail-metric";
      cpSpan.textContent = "−" + (g.lossCp / 100).toFixed(2) + " pawns";
      metrics.appendChild(cpSpan);
    } else if (g.raw && g.raw.played && g.raw.played.scoreText) {
      var evSpan = document.createElement("span"); evSpan.className = "detail-metric";
      evSpan.textContent = g.raw.played.scoreText;
      metrics.appendChild(evSpan);
    }
    if (g.opening && g.opening.name) {
      var opSpan = document.createElement("span"); opSpan.className = "detail-metric";
      opSpan.textContent = (g.opening.eco ? g.opening.eco + " · " : "") + g.opening.name;
      metrics.appendChild(opSpan);
    }
    if (metrics.childNodes.length) head.appendChild(metrics);
    card.appendChild(head);

    // Spice & Outcome pills
    var tags = Array.isArray(g.spiceTags) ? g.spiceTags : [];
    if (tags.length || g.outcome) {
      var pills = document.createElement("div"); pills.className = "grade-pills";
      tags.forEach(function (t) {
        var sp = document.createElement("span"); sp.className = "spice-pill"; sp.textContent = t;
        pills.appendChild(sp);
      });
      if (g.outcome) {
        var op = document.createElement("span");
        op.className = "outcome-pill " + (OUTCOME_CLASSES[g.outcome] || "");
        op.textContent = g.outcome;
        pills.appendChild(op);
      }
      card.appendChild(pills);
    }

    // Human-readable SAN explanation
    var exp = document.createElement("p"); exp.className = "detail-explanation";
    if (g.explanation) {
      exp.textContent = g.explanation;
    } else {
      var bestSan = g.bestMove && pvRec && pvRec.boards && pvRec.boards[pvPlyBefore] ? SFAnalysis.sanCore(pvRec.boards[pvPlyBefore], g.bestMove) : g.bestMove;
      exp.textContent = bestSan && g.bestMove !== playedMove
        ? playedSan + " (" + label + "). Best was " + bestSan + "."
        : playedSan + " (" + label + ").";
    }
    card.appendChild(exp);

    // Best PV line in SAN (if different from played or useful context)
    if (g.pv && g.pv.length) {
      var sanLine = formatPvSan(pvRec, pvPlyBefore, g.pv);
      if (sanLine) {
        var lineP = document.createElement("p"); lineP.className = "detail-line";
        lineP.textContent = "Best line: " + sanLine;
        card.appendChild(lineP);
      }
    }

    detail.appendChild(card);
  }

  // ------------------------------------------------------------ Controls, Performance & Insights
  function renderControls() {
    var rec = state.record, n = moveCount();
    $("game-title").textContent = rec ? displayTitle(rec) + resultText(rec) : "Paste a PGN or open a saved game";
    var openBadge = $("opening-badge");
    if (state.insights && state.insights.opening && state.insights.opening.name) {
      openBadge.hidden = false;
      openBadge.textContent = (state.insights.opening.eco ? state.insights.opening.eco + " · " : "") + state.insights.opening.name;
    } else {
      openBadge.hidden = true;
      openBadge.textContent = "";
    }

    var h = rec && rec.headers || {};
    [["tag-top", state.flipped ? "w" : "b"], ["tag-bottom", state.flipped ? "b" : "w"]].forEach(function (t) {
      var tag = $(t[0]), white = t[1] === "w";
      tag.querySelector(".tag-side").className = "tag-side " + t[1];
      tag.querySelector(".tag-name").textContent = (white ? h.White : h.Black) || (white ? "White" : "Black");
    });
    $("position-label").textContent = state.puzzle ? ("Puzzle " + (state.puzzle.idx + 1) + " / " + state.puzzle.list.length) :
      state.trapPreview ? ("Trap " + state.ply + " / " + n) :
      state.inVariation && state.variation ? ("Variation " + state.variation.cursor + " / " + state.variation.moves.length + (state.variation.branchPly ? " · after " + Math.ceil(state.variation.branchPly / 2) + (state.variation.branchPly % 2 ? "." : "…") + (rec.san[state.variation.branchPly - 1] || "") : " · from the start")) :
      (state.alternative ? "Alternative " : "Position ") + state.ply + " / " + n;
    var inVar = state.inVariation && state.variation;
    $("first").disabled = $("prev").disabled = !!state.puzzle || !rec || (!inVar && state.ply === 0);
    $("next").disabled = !!state.puzzle || !rec || (inVar ? state.variation.cursor >= state.variation.moves.length : state.ply >= n);
    $("last").disabled = !!state.puzzle || !rec || (!inVar && state.ply >= n);
    renderAnalysisMaterial();
    $("copy").disabled = !rec;
    var supported = isSupported(rec);
    $("analysis-context").hidden = !rec || !SFAnalysis.snapshotAnalysis(rec);
    $("grade-toggle").disabled = $("eval-toggle").disabled = $("special-toggle").disabled = !!rec && !supported;
    $("grading-style").disabled = $("target-elo").disabled = $("grade-fx-toggle").disabled = $("tactical-arrows-toggle").disabled = !!rec && !supported;
    $("analysis-time").disabled = !!rec && !supported;

    var alternativeButton = $("alternative-move");
    alternativeButton.disabled = !!state.puzzle || state.alternativePending || (!state.alternative && !alternativeGrade());
    alternativeButton.textContent = state.alternativePending ? "Loading alternative…" : state.alternative ? "Played move" : "Alternative move";
    alternativeButton.setAttribute("aria-pressed", String(!!state.alternative));
    alternativeButton.title = state.alternative ? "Return to the recorded move" : "Show Stockfish's alternative to the recorded move";

    var trapBtn = $("trap-move"), tg = trapGrade();
    var showTrap = !state.puzzle && (!!state.trapPreview || state.trapPending || !!tg);
    trapBtn.hidden = !showTrap;
    trapBtn.disabled = !showTrap || state.trapPending;
    trapBtn.textContent = state.trapPending ? "Loading trap…" : state.trapPreview ? "Hide trap" : "See trap";
    trapBtn.setAttribute("aria-pressed", String(!!state.trapPreview));
    trapBtn.title = state.trapPreview ? "Return to the recorded move" : "Preview the tempting bait reply and its punishment";

    var remaining = rec && supported && $("grade-toggle").checked && rec.moves.some(function (_, i) { return !validGrade(rec, i, rec.grades && rec.grades[i]); });
    var evaluating = state.evalBusy || !!state.evalTimer;
    var resume = !state.grading && !evaluating && state.paused && remaining;
    $("cancel").textContent = resume ? "Resume grading" : state.grading ? "Stop grading" : evaluating ? "Stop evaluation" : "Stop";
    $("cancel").disabled = !(state.grading || evaluating || resume);
    document.querySelectorAll("#history-list button").forEach(function (b) { if (rec && b.dataset.id === rec.id) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current"); });
    renderPerformance();
  }

  function renderPerformance() {
    var rec = state.record;
    $("performance").hidden = !rec || !isSupported(rec);
    if (!rec || !isSupported(rec)) return;
    var grades = rec.moves.map(function (_, i) { var grade = rec.grades && rec.grades[i]; return validGrade(rec, i, grade) ? grade : null; });
    var summary = SFAnalysis.performanceSummary(rec, grades), headers = rec.headers || {};
    [["w", "white", "White"], ["b", "black", "Black"]].forEach(function (row) {
      var player = summary[row[0]], prefix = "performance-" + row[1];
      var name = headers[row[2]] || "";
      $(prefix + "-name").textContent = name; $(prefix + "-name").hidden = !name || name === row[2];
      $(prefix + "-accuracy").textContent = player.accuracy == null ? "—" : player.accuracy.toFixed(1) + "%";
      $(prefix + "-accuracy").title = player.analyzed + " / " + player.total + " moves analyzed";
      $(prefix + "-elo").textContent = player.elo == null ? "—" : "≈ " + player.elo;
      $(prefix + "-elo").title = player.elo != null ? "Single-match performance estimate from average objective score loss" :
        player.analyzed < player.total ? "Waiting for this player's moves to be analyzed" : "Needs at least " + summary.minDecisions + " decisions with more than one legal move";
    });
    var analyzed = summary.w.analyzed + summary.b.analyzed, total = rec.moves.length;
    var text = !total ? "No moves to analyze." : analyzed < total ?
      analyzed + " / " + total + " moves analyzed." + (analyzed ? " Accuracy is provisional." : "") : "All " + total + " moves analyzed.";
    if (analyzed < total && !$("grade-toggle").checked) text += " Turn on grading to continue.";
    else if (analyzed === total && total && (summary.w.elo == null || summary.b.elo == null)) text += " Elo needs at least " + summary.minDecisions + " decisions per player.";
    var unavailable = grades.filter(function (grade) { return grade && grade.unavailable; }).length;
    if (unavailable) text += " " + unavailable + " unavailable in ordinary chess.";
    $("performance-progress").textContent = text;
    renderInsights(analyzed);
  }

  function renderInsights(analyzedCount) {
    var panel = $("insights-panel"), ins = state.insights;
    if (!ins || !analyzedCount) { panel.hidden = true; return; }
    panel.hidden = false;

    // 1. Phase Breakdown
    var pb = $("phase-breakdown"); pb.textContent = "";
    [["opening", "Opening"], ["middlegame", "Middlegame"], ["endgame", "Endgame"]].forEach(function (ph) {
      var w = ins.phases.w[ph[0]], b = ins.phases.b[ph[0]];
      if (!w.moves && !b.moves) return;
      var row = document.createElement("div"); row.className = "phase-row";
      var name = document.createElement("span"); name.className = "phase-name"; name.textContent = ph[1];
      row.appendChild(name);
      [["W", w, "w"], ["B", b, "b"]].forEach(function (item) {
        var cell = document.createElement("div"); cell.className = "phase-cell";
        var top = document.createElement("div"); top.className = "phase-cell-top";
        var s = document.createElement("span"); s.className = "phase-cell-side"; s.textContent = item[0];
        var v = document.createElement("span"); v.className = "phase-cell-val";
        v.textContent = item[1].accuracy == null ? "—" : item[1].accuracy.toFixed(0) + "%";
        top.append(s, v);
        var bar = document.createElement("div"); bar.className = "phase-bar";
        var fill = document.createElement("div"); fill.className = "phase-bar-fill " + item[2];
        fill.style.width = (item[1].accuracy == null ? 0 : Math.max(0, Math.min(100, item[1].accuracy))).toFixed(0) + "%";
        bar.appendChild(fill);
        cell.append(top, bar);
        row.appendChild(cell);
      });
      pb.appendChild(row);
    });

    // 2. Streaks & Chaos Meter
    var ss = $("streak-summary"); ss.textContent = "";
    [["White", ins.streaks.w], ["Black", ins.streaks.b]].forEach(function (item) {
      var chip = document.createElement("span");
      var isMachine = item[1].maxBest >= 5;
      chip.className = "streak-chip" + (isMachine ? " machine" : "");
      chip.textContent = item[0] + " best streak: " + item[1].maxBest + (isMachine ? " · Machine Mode" : "");
      ss.appendChild(chip);
    });

    var cm = $("chaos-meter"); cm.textContent = "";
    var chaos = ins.awards.chaosRating || 0;
    var tier = chaos >= 75 ? "Absolute Cinema" : chaos >= 45 ? "Wild" : chaos >= 20 ? "Sharp" : "Calm";
    var chHead = document.createElement("div"); chHead.className = "chaos-head";
    var chLbl = document.createElement("span"); chLbl.className = "chaos-label"; chLbl.textContent = "Chaos rating";
    var chVal = document.createElement("span"); chVal.className = "chaos-val"; chVal.textContent = chaos + " / 100 · " + tier;
    chHead.append(chLbl, chVal);
    var track = document.createElement("div"); track.className = "chaos-track";
    var fill = document.createElement("div"); fill.className = "chaos-fill"; fill.style.width = chaos + "%";
    track.appendChild(fill);
    cm.append(chHead, track);

    // 3. Playstyle Tags
    var ps = $("playstyle-cards"); ps.textContent = "";
    [["w", "White"], ["b", "Black"]].forEach(function (side) {
      var info = ins.awards.playstyle[side[0]];
      if (!info) return;
      var card = document.createElement("div"); card.className = "playstyle-card";
      var sRow = document.createElement("div"); sRow.className = "playstyle-side";
      var dot = document.createElement("span"); dot.className = "tag-side " + side[0];
      sRow.append(dot, document.createTextNode(side[1]));
      var title = document.createElement("div"); title.className = "playstyle-title"; title.textContent = info.title;
      var sub = document.createElement("div"); sub.className = "playstyle-sub"; sub.textContent = info.subtitle;
      card.append(sRow, title, sub);
      ps.appendChild(card);
    });

    // 4. Clickable Game Awards
    var awardsSec = $("awards-section"), awardsList = $("awards-list");
    awardsList.textContent = "";
    var items = [];
    if (ins.awards.moveOfTheGame) items.push({ kicker: "Move of the Game", award: ins.awards.moveOfTheGame });
    if (ins.awards.biggestBlorn) items.push({ kicker: "Biggest Blorn", award: ins.awards.biggestBlorn });
    if (ins.awards.sneakiestTrap) items.push({ kicker: "Sneakiest Trap", award: ins.awards.sneakiestTrap });
    awardsSec.hidden = !items.length;
    items.forEach(function (entry) {
      var a = entry.award, k = gradeKey(a.key || a.label);
      var btn = document.createElement("button"); btn.type = "button"; btn.className = "award-card";
      btn.dataset.ply = a.ply + 1;
      var coin = document.createElement("img"); coin.className = "award-coin"; coin.src = BADGE_ROOT + k + ".png"; coin.alt = "";
      var body = document.createElement("div"); body.className = "award-body";
      var kicker = document.createElement("span"); kicker.className = "award-kicker"; kicker.textContent = entry.kicker;
      var main = document.createElement("span"); main.className = "award-main";
      var moveNum = Math.floor(a.ply / 2) + 1 + (a.side === "b" ? "…" : ".");
      main.textContent = moveNum + " " + (a.san || "") + " (" + a.label + ")";
      if (a.outcome) {
        var op = document.createElement("span"); op.className = "outcome-pill " + (OUTCOME_CLASSES[a.outcome] || ""); op.textContent = a.outcome;
        main.appendChild(op);
      }
      var desc = document.createElement("span"); desc.className = "award-desc"; desc.textContent = a.reason || "";
      body.append(kicker, main, desc);
      btn.append(coin, body);
      btn.onclick = function () { if (state.puzzle) exitPuzzle(); goTo(a.ply + 1); };
      awardsList.appendChild(btn);
    });
  }

  function render(triggerFx) {
    renderBoard(triggerFx);
    renderEvalGraph();
    renderMoves();
    renderDetail();
    renderControls();
  }

  // ------------------------------------------------------------ Navigation
  function goTo(ply) {
    if (!state.record) return;
    ply = Math.max(0, Math.min(moveCount(), ply));
    if (ply === state.ply && !state.inVariation && !state.alternative && !state.alternativePending && !state.trapPreview && !state.trapPending) return;
    var previous = state.inVariation ? -1 : state.ply;
    state.inVariation = false; state.varSelectedSq = null; state.varPromoPending = null;
    clearAlternative();
    clearTrapPreview();
    state.ply = ply; state.shapes = []; state.drawing = null;
    render(true); scrollMoveIntoView(); scheduleEval();
    if (window.SFSound && previous === -1) SFSound.play("move");
    else if (window.SFSound && ply !== previous) {
      if (ply > previous) SFSound.move(state.record.boards[ply - 1], state.record.moves[ply - 1], state.record.boards[ply], ply === moveCount() && ["1-0", "0-1", "1/2-1/2"].includes(state.record.result));
      else SFSound.play("move");
      var g = shownGrade(ply - 1);
      if (g && typeof SFSound.playGrade === "function") SFSound.playGrade(gradeKey(g));
    }
  }

  // ------------------------------------------------------------ Alternative & Trap Previews
  function alternativeGrade() {
    if (state.inVariation) return null;
    var grade = shownGrade(state.ply - 1), rec = state.record;
    if (!isSupported(rec) || !grade) return null;
    var key = gradeKey(grade);
    if (key === "best" || key === "excellent") return null;
    var move = rec.moves[state.ply - 1], before = rec.boards && rec.boards[state.ply - 1];
    var legal = grade.analysisLegalMoves || (!SFAnalysis.snapshotAnalysis(rec) && before && before.legal);
    return grade.bestMove && grade.bestMove !== move && legal && legal.includes(grade.bestMove) ? grade : null;
  }
  function clearAlternative() {
    state.alternativeToken++;
    if (state.alternativeAnalyzer) state.alternativeAnalyzer.dispose();
    state.alternativeAnalyzer = null; state.alternativePending = false; state.alternative = null;
    if (!state.trapPreview && !state.trapPending) $("alternative-status").hidden = true;
  }
  async function toggleAlternative() {
    if (state.puzzle) return;
    if (state.alternative) { clearAlternative(); render(); scheduleEval(); return; }
    var grade = alternativeGrade(); if (!grade || state.alternativePending) return;
    clearTrapPreview();
    var rec = state.record, ply = state.ply, move = grade.bestMove, token = ++state.alternativeToken;
    var analyzer = new SFAnalysis.Analyzer(window.STOCK_ENGINE_FILE);
    state.alternativeAnalyzer = analyzer; state.alternativePending = true;
    $("alternative-status").hidden = false; $("alternative-status").textContent = "Loading Stockfish's alternative…";
    renderControls();
    try {
      var projected = SFAnalysis.snapshotAnalysis(rec), before = projected ? await analyzer.recordPosition(rec, ply - 1) : rec.boards[ply - 1];
      var moves = projected ? [move] : rec.moves.slice(0, ply - 1).concat(move), startFen = projected ? before.fen : rec.startFen;
      var position = await analyzer.position(startFen, moves);
      if (token !== state.alternativeToken || rec !== state.record || ply !== state.ply) return;
      if (!alternativeGrade() || alternativeGrade().bestMove !== move) { clearAlternative(); renderControls(); return; }
      var san = SFAnalysis.sanCore(before, move) + (position.inCheck ? position.legal.length ? "+" : "#" : "");
      state.alternative = { move: move, position: position, san: san,
        record: projected ? { variant: rec.variant, moves: rec.moves.slice(), boards: rec.boards.slice(0, ply).concat(position) } : { startFen: startFen, moves: moves, boards: rec.boards.slice(0, ply).concat(position) } };
      state.shapes = []; state.drawing = null;
      $("alternative-status").textContent = "Stockfish: " + san + " instead of " + (rec.san[ply - 1] || rec.moves[ply - 1]) + ".";
      render(); scheduleEval(true);
      if (window.SFSound) SFSound.move(before, move, position);
    } catch (err) {
      if (token === state.alternativeToken && err.name !== "AbortError") $("alternative-status").textContent = "Could not load the alternative. Try again.";
    } finally {
      analyzer.dispose();
      if (token === state.alternativeToken) { state.alternativeAnalyzer = null; state.alternativePending = false; renderControls(); }
    }
  }

  function trapGrade() {
    if (state.inVariation) return null;
    var grade = shownGrade(state.ply - 1), rec = state.record;
    if (!isSupported(rec) || !grade || !grade.trap || !isValidUci(grade.trap.baitMove)) return null;
    return grade;
  }
  function clearTrapPreview() {
    state.trapToken++;
    if (state.trapAnalyzer) state.trapAnalyzer.dispose();
    state.trapAnalyzer = null; state.trapPending = false; state.trapPreview = null;
    if (!state.alternative && !state.alternativePending) $("alternative-status").hidden = true;
  }
  async function toggleTrapPreview() {
    if (state.puzzle) return;
    if (state.trapPreview) { clearTrapPreview(); render(); scheduleEval(); return; }
    var grade = trapGrade(); if (!grade || state.trapPending) return;
    clearAlternative();
    var rec = state.record, ply = state.ply, trap = grade.trap, baitMove = trap.baitMove;
    var token = ++state.trapToken;
    var analyzer = new SFAnalysis.Analyzer(window.STOCK_ENGINE_FILE);
    state.trapAnalyzer = analyzer; state.trapPending = true;
    $("alternative-status").hidden = false; $("alternative-status").textContent = "Loading trap line…";
    renderControls();
    try {
      var projected = SFAnalysis.snapshotAnalysis(rec);
      var afterPos = projected ? await analyzer.recordPosition(rec, ply) : rec.boards[ply];
      var position = null;
      try {
        var moves = projected ? [baitMove] : rec.moves.slice(0, ply).concat(baitMove);
        var startFen = projected ? afterPos.fen : rec.startFen;
        position = await analyzer.position(startFen, moves);
      } catch (_) {
        // Pure-JS fallback so synthetic trap tests work even without a live WASM worker reply.
        if (afterPos && afterPos.board) {
          position = { board: SFAnalysis.applyBoard(afterPos.board, baitMove), turn: afterPos.turn === "w" ? "b" : "w", inCheck: false, legal: [] };
        } else throw _;
      }
      if (token !== state.trapToken || rec !== state.record || ply !== state.ply) return;
      var baitSan = trap.baitSan || (afterPos && afterPos.board ? SFAnalysis.sanCore(afterPos, baitMove) : baitMove);
      var punishMove = isValidUci(trap.punishMove) ? trap.punishMove : null;
      var punishSan = trap.punishSan || (punishMove && position && position.board ? SFAnalysis.sanCore(position, punishMove) : punishMove);
      state.trapPreview = {
        move: baitMove,
        baitSan: baitSan,
        punishMove: punishMove,
        punishSan: punishSan,
        baitLossCp: trap.baitLossCp || null,
        position: position
      };
      state.shapes = []; state.drawing = null;
      var statusText = "Trap preview: if opponent plays " + baitSan;
      if (punishSan) statusText += ", punish with " + punishSan + "!";
      if (trap.baitLossCp) statusText += " (drops ~" + (trap.baitLossCp / 100).toFixed(1) + " pawns)";
      $("alternative-status").textContent = statusText;
      render();
      if (window.SFSound && afterPos) SFSound.move(afterPos, baitMove, position);
    } catch (err) {
      if (token === state.trapToken && err.name !== "AbortError") $("alternative-status").textContent = "Could not preview trap line.";
    } finally {
      analyzer.dispose();
      if (token === state.trapToken) { state.trapAnalyzer = null; state.trapPending = false; renderControls(); }
    }
  }

  // ------------------------------------------------------------ Retry Your Mistakes (Puzzle Mode)
  function collectMistakePuzzles() {
    var rec = state.record;
    if (!rec || !isSupported(rec) || !$("grade-toggle").checked) return [];
    var out = [];
    for (var i = 0; i < (rec.moves || []).length; i++) {
      var g = shownGrade(i);
      if (!g) continue;
      var key = gradeKey(g);
      if (!PUZZLE_KEYS[key]) continue;
      var played = rec.moves[i], before = rec.boards && rec.boards[i];
      var legal = g.analysisLegalMoves || (before && before.legal) || (before && before.board ? SFAnalysis.generateLegalMoves(before) : null);
      if (!isValidUci(g.bestMove) || g.bestMove === played || (legal && !legal.includes(g.bestMove))) continue;
      out.push({ index: i, grade: g, key: key, played: played, playedSan: (rec.san && rec.san[i]) || played });
    }
    return out;
  }
  function puzzleLegalMoves() {
    if (!state.puzzle || !state.record) return [];
    var item = state.puzzle.current();
    var before = state.record.boards && state.record.boards[item.index];
    if (item.grade.analysisLegalMoves && item.grade.analysisLegalMoves.length) return item.grade.analysisLegalMoves;
    if (before && Array.isArray(before.legal) && before.legal.length) return before.legal;
    if (before && before.board && SFAnalysis.generateLegalMoves) return SFAnalysis.generateLegalMoves(before);
    return [];
  }
  function enterPuzzleMode() {
    var list = collectMistakePuzzles();
    if (!list.length) return;
    clearAlternative(); clearTrapPreview(); clearVariation();
    state.shapes = []; state.drawing = null;
    state.puzzle = {
      list: list,
      idx: 0,
      selectedSq: null,
      hintLevel: 0,
      solved: false,
      solvedMove: null,
      previewBoard: null,
      previewMove: null,
      previewSnap: null,
      pending: false,
      wrongSq: null,
      promoPending: null,
      originalPly: state.ply,
      originalFlipped: state.flipped,
      current: function () { return this.list[this.idx]; }
    };
    loadPuzzleIndex(0);
  }
  function loadPuzzleIndex(idx) {
    if (!state.puzzle) return;
    state.puzzleToken++;
    if (state.puzzleAnalyzer) { state.puzzleAnalyzer.dispose(); state.puzzleAnalyzer = null; }
    state.puzzle.idx = idx;
    state.puzzle.selectedSq = null;
    state.puzzle.hintLevel = 0;
    state.puzzle.solved = false;
    state.puzzle.solvedMove = null;
    state.puzzle.previewBoard = null;
    state.puzzle.previewMove = null;
    state.puzzle.previewSnap = null;
    state.puzzle.pending = false;
    state.puzzle.wrongSq = null;
    state.puzzle.promoPending = null;
    var item = state.puzzle.current();
    state.ply = item.index + 1;
    state.flipped = sideAt(state.record, item.index) === "b";
    renderPuzzleBanner("Click or drag a piece on the board to try a better move.", "");
    render();
    scrollMoveIntoView();
  }
  function exitPuzzle() {
    if (!state.puzzle) return;
    state.puzzleToken++;
    if (state.puzzleAnalyzer) { state.puzzleAnalyzer.dispose(); state.puzzleAnalyzer = null; }
    var origPly = state.puzzle.originalPly, origFlip = state.puzzle.originalFlipped;
    state.puzzle = null;
    state.puzzleDrag = null;
    $("puzzle-banner").hidden = true;
    state.ply = Math.max(0, Math.min(moveCount(), origPly));
    state.flipped = origFlip;
    render();
    scrollMoveIntoView();
    scheduleEval();
  }
  function renderPuzzleBanner(feedbackText, feedbackClass) {
    var banner = $("puzzle-banner");
    if (!state.puzzle) { banner.hidden = true; return; }
    banner.hidden = false;
    var item = state.puzzle.current();
    var sideName = sideAt(state.record, item.index) === "w" ? "White" : "Black";
    var moveNum = Math.floor(item.index / 2) + 1 + (sideName === "Black" ? "…" : ".");
    $("puzzle-counter").textContent = (state.puzzle.idx + 1) + " / " + state.puzzle.list.length;
    $("puzzle-prompt").textContent = sideName + " to move — find a better move than " + moveNum + " " + item.playedSan + " (" + item.grade.label + ").";
    var fb = $("puzzle-feedback");
    if (feedbackText !== undefined) {
      fb.textContent = feedbackText;
      fb.className = "puzzle-feedback" + (feedbackClass ? " " + feedbackClass : "");
    }
    $("puzzle-hint").disabled = state.puzzle.solved || state.puzzle.pending || state.puzzle.hintLevel >= 2;
    $("puzzle-hint").textContent = state.puzzle.hintLevel === 0 ? "Hint" : state.puzzle.hintLevel === 1 ? "Show move" : "Hint shown";
    $("puzzle-skip").hidden = state.puzzle.solved;
    $("puzzle-skip").disabled = state.puzzle.pending;
    $("puzzle-next").hidden = !state.puzzle.solved;
    $("puzzle-next").textContent = state.puzzle.idx + 1 < state.puzzle.list.length ? "Next puzzle" : "Finish";
  }
  function updatePuzzleHighlights() {
    var board = $("board");
    board.querySelectorAll(".sq").forEach(function (sq) {
      sq.classList.remove("puzzle-selected", "puzzle-legal", "puzzle-hint-from", "puzzle-wrong");
    });
    if (!state.puzzle) return;
    var item = state.puzzle.current();
    if (state.puzzle.hintLevel >= 1 && !state.puzzle.solved && isValidUci(item.grade.bestMove)) {
      var hEl = squareEl(item.grade.bestMove.slice(0, 2));
      if (hEl) hEl.classList.add("puzzle-hint-from");
    }
    if (state.puzzle.wrongSq) {
      var wEl = squareEl(state.puzzle.wrongSq);
      if (wEl) wEl.classList.add("puzzle-wrong");
    }
    if (state.puzzle.selectedSq && !state.puzzle.solved) {
      var sEl = squareEl(state.puzzle.selectedSq);
      if (sEl) sEl.classList.add("puzzle-selected");
      var legals = puzzleLegalMoves();
      legals.forEach(function (u) {
        if (u.slice(0, 2) === state.puzzle.selectedSq) {
          var tEl = squareEl(u.slice(2, 4));
          if (tEl) tEl.classList.add("puzzle-legal");
        }
      });
    }
  }
  function renderPromoPicker() {
    var board = $("board");
    board.querySelectorAll(".puzzle-promo-picker").forEach(function (n) { n.remove(); });
    if (!state.puzzle && state.varPromoPending) { renderVarPromoPicker(board, state.varPromoPending); return; }
    if (!state.puzzle || !state.puzzle.promoPending) return;
    var pp = state.puzzle.promoPending;
    var wrap = document.createElement("div"); wrap.className = "puzzle-promo-picker";
    var box = document.createElement("div"); box.className = "puzzle-promo-box";
    var side = sideAt(state.record, state.puzzle.current().index);
    ["q", "r", "b", "n"].forEach(function (p) {
      var move = pp.from + pp.to + p;
      if (!pp.choices.includes(move)) return;
      var btn = document.createElement("button"); btn.type = "button"; btn.className = "puzzle-promo-btn";
      btn.setAttribute("aria-label", "Promote to " + PIECE_NAMES[p.toUpperCase()]);
      var img = document.createElement("img"); img.src = pieceAsset(side === "w" ? p.toUpperCase() : p); img.alt = "";
      btn.appendChild(img);
      btn.onclick = function () { state.puzzle.promoPending = null; renderPromoPicker(); evaluatePuzzleCandidate(move); };
      box.appendChild(btn);
    });
    wrap.appendChild(box);
    board.appendChild(wrap);
  }
  function renderVarPromoPicker(board, pp) {
    var snap = interactiveSnap(), side = snap && snap.turn || "w";
    var wrap = document.createElement("div"); wrap.className = "puzzle-promo-picker";
    var box = document.createElement("div"); box.className = "puzzle-promo-box";
    ["q", "r", "b", "n"].forEach(function (p) {
      var move = pp.from + pp.to + p;
      if (!pp.choices.includes(move)) return;
      var btn = document.createElement("button"); btn.type = "button"; btn.className = "puzzle-promo-btn";
      btn.setAttribute("aria-label", "Promote to " + PIECE_NAMES[p.toUpperCase()]);
      var img = document.createElement("img"); img.src = pieceAsset(side === "w" ? p.toUpperCase() : p); img.alt = "";
      btn.appendChild(img);
      btn.onclick = function (ev) { ev.stopPropagation(); state.varPromoPending = null; renderPromoPicker(); playVarMove(move); };
      box.appendChild(btn);
    });
    wrap.onpointerdown = function (ev) { ev.stopPropagation(); };
    wrap.onclick = function (ev) { if (ev.target === wrap) { state.varPromoPending = null; renderPromoPicker(); } };
    wrap.appendChild(box);
    board.appendChild(wrap);
  }
  // Captured pieces and the +N lead beside each player, for the shown position.
  function renderAnalysisMaterial() {
    var rec = state.record, board = rec && boardAt(rec, state.ply);
    [["tag-top", state.flipped ? "w" : "b"], ["tag-bottom", state.flipped ? "b" : "w"]].forEach(function (t) {
      var el = $(t[0]).querySelector(".tag-material");
      if (!el) return;
      var mat = board && window.SFAnalysis && SFAnalysis.materialSummary ? SFAnalysis.materialSummary(board, rec.boards[0] && rec.boards[0].board) : null;
      var caps = mat ? mat.captured[t[1]] || [] : [], adv = mat ? mat.advantage[t[1]] || 0 : 0, key = caps.join("") + "|" + adv;
      if (el.dataset.matKey === key) return;
      el.dataset.matKey = key; el.textContent = "";
      var group = null, prev = null;
      caps.forEach(function (pc) {
        if (pc.toUpperCase() !== prev) { group = document.createElement("span"); group.className = "mat-group"; el.appendChild(group); prev = pc.toUpperCase(); }
        var img = document.createElement("img"); img.className = "mat-piece"; img.src = pieceAsset(pc); img.alt = ""; img.setAttribute("aria-hidden", "true");
        group.appendChild(img);
      });
      if (adv > 0) { var d = document.createElement("span"); d.className = "mat-diff"; d.textContent = "+" + adv; el.appendChild(d); }
      if (caps.length || adv) el.setAttribute("aria-label", adv > 0 ? "Up " + adv + " material" : "Material even"); else el.removeAttribute("aria-label");
    });
  }
  function handlePuzzlePointerDown(sq, e) {
    var board = boardAt(state.record, state.ply);
    var side = sideAt(state.record, state.puzzle.current().index);
    var piece = board[sq];
    var ownPiece = piece && (side === "w" ? isWhite(piece) : !isWhite(piece));
    if (state.puzzle.selectedSq && state.puzzle.selectedSq !== sq) {
      var legals = puzzleLegalMoves();
      var matches = legals.filter(function (u) { return u.slice(0, 2) === state.puzzle.selectedSq && u.slice(2, 4) === sq; });
      if (matches.length) {
        attemptPuzzleMove(state.puzzle.selectedSq, sq);
        return;
      }
    }
    if (ownPiece) {
      state.puzzle.selectedSq = state.puzzle.selectedSq === sq ? null : sq;
      state.puzzle.wrongSq = null;
      state.puzzleDrag = { from: sq };
      updatePuzzleHighlights();
    } else {
      state.puzzle.selectedSq = null;
      updatePuzzleHighlights();
    }
  }
  function attemptPuzzleMove(from, to) {
    if (!state.puzzle || state.puzzle.solved || state.puzzle.pending) return;
    var legals = puzzleLegalMoves();
    var matches = legals.filter(function (u) { return u.slice(0, 2) === from && u.slice(2, 4) === to; });
    if (!matches.length) { state.puzzle.selectedSq = null; updatePuzzleHighlights(); return; }
    state.puzzle.selectedSq = null;
    if (matches.length > 1) {
      state.puzzle.promoPending = { from: from, to: to, choices: matches };
      renderPromoPicker();
      return;
    }
    evaluatePuzzleCandidate(matches[0]);
  }
  async function evaluatePuzzleCandidate(uci) {
    if (!state.puzzle || !state.record) return;
    var p = state.puzzle, item = p.current(), rec = state.record, grade = item.grade;
    var before = rec.boards && rec.boards[item.index];
    var san = before && before.board ? SFAnalysis.sanCore(before, uci) : uci;
    var side = sideAt(rec, item.index);
    var afterBoard = before && before.board ? SFAnalysis.applyBoard(before.board, uci) : null;

    // 1. Exact match with Stockfish's best move -> Instant solve!
    if (uci === grade.bestMove) {
      var gain = Number.isFinite(grade.lossCp) && grade.lossCp > 0 ? " (+" + (grade.lossCp / 100).toFixed(1) + " better than the game!)" : "!";
      p.solved = true; p.solvedMove = uci; p.previewBoard = afterBoard; p.previewMove = uci; p.wrongSq = null;
      renderPuzzleBanner("Solved! " + san + " is Stockfish's top move" + gain, "solved");
      render();
      if (window.SFSound) {
        if (before && afterBoard) SFSound.move(before, uci, { board: afterBoard, inCheck: false });
        if (typeof SFSound.playGrade === "function") SFSound.playGrade("best");
      }
      return;
    }

    // 2. Played the same mistake again -> Instant gentle retry!
    if (uci === item.played) {
      p.wrongSq = uci.slice(2, 4);
      renderPuzzleBanner("That's the move played in the game (" + san + ") — try a stronger alternative!", "retry");
      updatePuzzleHighlights();
      return;
    }

    // 3. Evaluate alternative candidate via Stockfish to see if it's Good or better!
    p.pending = true; p.previewBoard = afterBoard; p.previewMove = uci;
    renderPuzzleBanner("Checking " + san + "…");
    render();
    var token = ++state.puzzleToken;
    var analyzer = new SFAnalysis.Analyzer(window.STOCK_ENGINE_FILE);
    state.puzzleAnalyzer = analyzer;
    try {
      var projected = SFAnalysis.snapshotAnalysis(rec);
      var moves = projected ? [uci] : rec.moves.slice(0, item.index).concat(uci);
      var startFen = projected ? before.fen : rec.startFen;
      var posAfter = await analyzer.position(startFen, moves);
      var candRec = projected
        ? { variant: rec.variant, moves: moves, boards: [before, posAfter] }
        : { startFen: startFen, moves: moves, boards: rec.boards.slice(0, item.index + 1).concat(posAfter) };
      var candEval = await analyzer.evaluate(candRec, projected ? 1 : item.index + 1, { movetime: 400 });
      if (token !== state.puzzleToken || !state.puzzle) return;

      var bestRaw = grade.raw && grade.raw.best;
      var playedRaw = grade.raw && grade.raw.played;
      var goodEnough = false, gainText = "";
      if (bestRaw) {
        var cResult = SFAnalysis.classify({ best: bestRaw, played: candEval, side: side });
        goodEnough = ["Best", "Excellent", "Good"].includes(cResult.objectiveLabel);
        if (goodEnough && playedRaw) {
          var pLoss = SFAnalysis.centipawnLoss(bestRaw, playedRaw, side);
          var cLoss = SFAnalysis.centipawnLoss(bestRaw, candEval, side);
          if (Number.isFinite(pLoss) && Number.isFinite(cLoss) && pLoss - cLoss > 30) {
            gainText = " (+" + ((pLoss - cLoss) / 100).toFixed(1) + " better than the game!)";
          }
        }
      }
      if (goodEnough) {
        p.solved = true; p.solvedMove = uci; p.previewBoard = posAfter.board; p.previewSnap = posAfter; p.wrongSq = null;
        renderPuzzleBanner("Solved! " + san + " is a strong improvement" + (gainText || "!"), "solved");
        if (window.SFSound) {
          SFSound.move(before, uci, posAfter);
          if (typeof SFSound.playGrade === "function") SFSound.playGrade("good");
        }
      } else {
        p.previewBoard = null; p.previewMove = null; p.previewSnap = null; p.wrongSq = uci.slice(2, 4);
        renderPuzzleBanner("Not quite — " + san + " still gives up the advantage. Try again or use Hint!", "retry");
      }
    } catch (err) {
      if (token !== state.puzzleToken || !state.puzzle) return;
      p.previewBoard = null; p.previewMove = null; p.previewSnap = null; p.wrongSq = uci.slice(2, 4);
      renderPuzzleBanner("Not quite — try another move or click Hint!", "retry");
    } finally {
      analyzer.dispose();
      if (state.puzzleAnalyzer === analyzer) state.puzzleAnalyzer = null;
      if (token === state.puzzleToken && state.puzzle) { p.pending = false; renderPuzzleBanner(); render(); }
    }
  }

  // ------------------------------------------------------------ Interactive analysis (variations)
  // Moving a piece on the board branches an "alternate universe" off the
  // shown position. The saved game never changes: the branch lives beside the
  // move list, is graded with the same engine settings, and clicking any
  // recorded move returns to the main line.
  var varSeq = 0;
  function canInteractiveMove() {
    return !!state.record && isSupported(state.record) && !!window.SFAnalysis && !state.puzzle &&
      !state.trapPreview && !state.trapPending && !state.alternativePending && !state.varPending;
  }
  function interactiveSnap() {
    var v = state.variation;
    if (state.inVariation && v && v.cursor > 0) return v.boards[v.cursor];
    if (state.alternative) return state.alternative.position;
    return state.record && state.record.boards && state.record.boards[state.ply];
  }
  function snapLegal(snap) {
    if (!snap || !snap.board) return [];
    if (Array.isArray(snap.legal)) return snap.legal;
    return SFAnalysis.generateLegalMoves(snap.board, snap.turn, snap.castling, snap.ep);
  }
  function buildVariationRecord(v) {
    var rec = state.record;
    if (SFAnalysis.snapshotAnalysis(rec)) {
      return { offset: 0, record: { variant: rec.variant, moves: v.moves.slice(), san: v.san.slice(), boards: v.boards.slice() } };
    }
    return { offset: v.branchPly, record: {
      startFen: rec.startFen, variant: rec.variant,
      moves: rec.moves.slice(0, v.branchPly).concat(v.moves),
      san: (rec.san || []).slice(0, v.branchPly).concat(v.san),
      boards: rec.boards.slice(0, v.branchPly + 1).concat(v.boards.slice(1))
    } };
  }
  function clearVariation() {
    state.varGradeToken++;
    if (state.varGradeAnalyzer) state.varGradeAnalyzer.dispose();
    state.varGradeAnalyzer = null;
    state.variation = null; state.inVariation = false;
    state.varSelectedSq = null; state.varDrag = null; state.varPromoPending = null;
  }
  function updateVarHighlights() {
    var board = $("board");
    board.querySelectorAll(".var-selected, .var-legal").forEach(function (sq) { sq.classList.remove("var-selected", "var-legal"); });
    if (!state.varSelectedSq || !canInteractiveMove()) return;
    var sEl = squareEl(state.varSelectedSq);
    if (sEl) sEl.classList.add("var-selected");
    snapLegal(interactiveSnap()).forEach(function (u) {
      if (u.slice(0, 2) !== state.varSelectedSq) return;
      var tEl = squareEl(u.slice(2, 4));
      if (tEl) tEl.classList.add("var-legal");
    });
  }
  function handleVarPointerDown(sq, e) {
    var snap = interactiveSnap();
    if (!snap || !snap.board) return;
    var piece = snap.board[sq], own = piece && piece !== "*" && (isWhite(piece) ? "w" : "b") === snap.turn;
    if (state.varSelectedSq && state.varSelectedSq !== sq &&
        snapLegal(snap).some(function (u) { return u.slice(0, 2) === state.varSelectedSq && u.slice(2, 4) === sq; })) {
      attemptVarMove(state.varSelectedSq, sq);
      return;
    }
    if (own) {
      state.varSelectedSq = sq;
      state.varDrag = { from: sq };
      try { $("board").setPointerCapture(e.pointerId); } catch (_) { /* synthetic pointer */ }
    } else state.varSelectedSq = null;
    updateVarHighlights();
  }
  function attemptVarMove(from, to) {
    var matches = snapLegal(interactiveSnap()).filter(function (u) { return u.slice(0, 2) === from && u.slice(2, 4) === to; });
    state.varSelectedSq = null;
    if (!matches.length) { updateVarHighlights(); return; }
    if (matches.length > 1) { state.varPromoPending = { from: from, to: to, choices: matches }; updateVarHighlights(); renderPromoPicker(); return; }
    playVarMove(matches[0]);
  }
  function goToVariation(step) {
    var v = state.variation;
    if (!v || !v.moves.length) return;
    step = Math.max(1, Math.min(v.moves.length, step));
    var previous = state.inVariation ? v.cursor : 0;
    clearAlternative(); clearTrapPreview();
    state.inVariation = true; v.cursor = step; state.ply = v.branchPly;
    state.varSelectedSq = null; state.varPromoPending = null; state.shapes = []; state.drawing = null;
    render(true); scrollMoveIntoView(); scheduleEval();
    if (window.SFSound && step !== previous) {
      if (step > previous) SFSound.move(v.boards[step - 1], v.moves[step - 1], v.boards[step]);
      else SFSound.play("move");
    }
  }
  // Arrow keys and replay buttons walk the branch while it is shown.
  function stepNav(delta) {
    var v = state.variation;
    if (!state.inVariation || !v) {
      if (delta === Infinity) goTo(moveCount());
      else if (delta === -Infinity) goTo(0);
      else goTo(state.ply + delta);
      return;
    }
    if (delta === -Infinity || delta === Infinity) { goTo(delta < 0 ? 0 : moveCount()); return; }
    var next = v.cursor + delta;
    if (next <= 0) goTo(v.branchPly);
    else goToVariation(next);
  }
  async function playVarMove(uci) {
    var rec = state.record;
    if (!rec || state.varPending) return;
    var v = state.variation, cursor = state.inVariation && v ? v.cursor : 0;
    if (cursor > 0) {
      if (v.moves[cursor] === uci) { goToVariation(cursor + 1); return; }
    } else if (!state.alternative) {
      if (rec.moves[state.ply] === uci) { goTo(state.ply + 1); return; } // just the game move
      if (v && v.branchPly === state.ply && v.moves[0] === uci) { goToVariation(1); return; }
    }
    var epoch = state.epoch, fromAlternative = cursor === 0 && state.alternative;
    var branchPly = cursor > 0 ? v.branchPly : fromAlternative ? state.ply - 1 : state.ply;
    var seed = cursor > 0 ? v.moves.slice(0, cursor) : fromAlternative ? [state.alternative.move] : [];
    var projected = SFAnalysis.snapshotAnalysis(rec);
    if (!state.varAnalyzer) state.varAnalyzer = new SFAnalysis.Analyzer(window.STOCK_ENGINE_FILE);
    var analyzer = state.varAnalyzer;
    state.varPending = true; state.varPromoPending = null; renderPromoPicker();
    try {
      var root = cursor > 0 ? v.boards[0] : projected ? await analyzer.recordPosition(rec, branchPly) : rec.boards[branchPly];
      var next = cursor > 0 ? { id: v.id, branchPly: branchPly, moves: v.moves.slice(0, cursor), san: v.san.slice(0, cursor),
          boards: v.boards.slice(0, cursor + 1), grades: {}, displayGrades: {}, cursor: 0 }
        : { id: ++varSeq, branchPly: branchPly, moves: [], san: [], boards: [root], grades: {}, displayGrades: {}, cursor: 0 };
      if (cursor > 0) for (var g = 0; g < cursor; g++) if (v.grades[g]) next.grades[g] = v.grades[g]; // keep the shared prefix's grades
      var queue = (cursor > 0 ? [] : seed).concat(uci);
      for (var i = 0; i < queue.length; i++) {
        var before = next.boards[next.boards.length - 1], m = queue[i];
        if (Array.isArray(before.legal) && before.legal.indexOf(m) < 0) throw new Error("Illegal move");
        var line = next.moves.concat(m);
        var after = projected ? await analyzer.position(root.fen, line) : await analyzer.position(rec.startFen, rec.moves.slice(0, branchPly).concat(line));
        if (epoch !== state.epoch || rec !== state.record) return;
        next.san.push(SFAnalysis.sanCore(before, m) + (after.inCheck ? after.legal.length ? "+" : "#" : ""));
        next.moves.push(m); next.boards.push(after);
      }
      state.varGradeToken++; // a cut or replaced branch makes pending grades stale
      if (state.varGradeAnalyzer) { state.varGradeAnalyzer.dispose(); state.varGradeAnalyzer = null; }
      var shownBefore = next.boards[next.boards.length - 2];
      clearAlternative(); clearTrapPreview();
      state.variation = next; state.inVariation = true; next.cursor = next.moves.length; state.ply = branchPly;
      state.varSelectedSq = null; state.shapes = []; state.drawing = null;
      reclassifyVariationGrades();
      state.varPending = false;
      render(true); scrollMoveIntoView(); scheduleEval(true);
      if (window.SFSound) SFSound.move(shownBefore, uci, next.boards[next.boards.length - 1]);
      gradeVariation();
    } catch (err) {
      if (err.name !== "AbortError") setError("Could not play that move: " + (err.message || err));
    } finally {
      state.varPending = false;
      if (epoch === state.epoch) renderBoard();
    }
  }
  // Grade branch moves in order with the same settings as the game itself.
  async function gradeVariation() {
    var v = state.variation, rec = state.record;
    if (!v || !rec || !$("grade-toggle").checked || !isSupported(rec)) return;
    if (state.varGradeAnalyzer) return; // a running pass picks up newly appended moves
    var token = state.varGradeToken, analyzer = new SFAnalysis.Analyzer(window.STOCK_ENGINE_FILE);
    state.varGradeAnalyzer = analyzer;
    function current() { return token === state.varGradeToken && state.variation === v && state.record === rec && $("grade-toggle").checked; }
    try {
      for (var i = 0; i < v.moves.length; i++) {
        if (!current()) return;
        if (v.grades[i]) continue;
        var built = buildVariationRecord(v), grade;
        try {
          grade = await analyzer.grade(built.record, built.offset + i, {
            specialMoves: specialOn(), difficulty: true, movetime: analysisTime(),
            style: currentStyle(), targetElo: currentTargetElo(), moveMeta: null
          });
        } catch (err) {
          if (err.name === "AbortError") return;
          grade = { unavailable: true, reason: err.message || "Could not grade this move." };
        }
        if (!current()) return;
        v.grades[i] = grade;
        reclassifyVariationGrades();
        renderMoves(); renderDetail();
        if (state.inVariation && v.cursor === i + 1) {
          updateOverlay(true); drawTacticalArrows();
          var shown = activeVariationGrade();
          if (shown && window.SFSound && typeof SFSound.playGrade === "function") SFSound.playGrade(gradeKey(shown));
        }
      }
    } finally {
      analyzer.dispose();
      if (state.varGradeAnalyzer === analyzer) state.varGradeAnalyzer = null;
    }
  }

  // ------------------------------------------------------------ Move Grades Guide Modal
  function renderGradesGuide(highlightKey) {
    var body = $("guide-body"), metaMap = window.SFAnalysis && SFAnalysis.GRADE_META;
    if (!metaMap) return;
    var query = state.guideSearch.trim().toLowerCase();
    var styleFilter = state.guideStyle;
    body.textContent = "";
    var totalShown = 0;

    CATEGORY_GROUPS.forEach(function (group) {
      var entries = SFAnalysis.ALL_LABELS.map(function (k) { return metaMap[k]; }).filter(function (m) {
        if (!m || m.category !== group.id) return false;
        if (styleFilter !== "all" && m.style !== styleFilter) return false;
        if (query) {
          var hay = (m.label + " " + m.key + " " + m.shortDesc + " " + (GUIDE_TRIGGERS[m.key] || "") + " " + group.title).toLowerCase();
          if (hay.indexOf(query) < 0) return false;
        }
        return true;
      });
      if (!entries.length) return;
      totalShown += entries.length;

      var sec = document.createElement("section"); sec.className = "guide-group";
      var h3 = document.createElement("h3"); h3.className = "guide-group-title";
      h3.textContent = group.title + " ";
      var cnt = document.createElement("span"); cnt.className = "guide-group-count"; cnt.textContent = "(" + entries.length + ")";
      h3.appendChild(cnt);
      sec.appendChild(h3);

      var grid = document.createElement("div"); grid.className = "guide-grid";
      entries.forEach(function (m) {
        var card = document.createElement("article");
        card.className = "guide-card" + (highlightKey === m.key ? " highlighted" : "");
        card.dataset.gradeKey = m.key;
        card.style.setProperty("--grade-color", m.color || "#34bfd3");

        var coin = document.createElement("img");
        coin.className = "guide-coin"; coin.src = BADGE_ROOT + m.key + ".png"; coin.alt = m.label; coin.loading = "lazy";
        var content = document.createElement("div"); content.className = "guide-card-body";
        var head = document.createElement("div"); head.className = "guide-card-head";
        var name = document.createElement("span"); name.className = "guide-card-name"; name.textContent = m.label;
        var st = document.createElement("span"); st.className = "guide-style-pill style-" + m.style;
        st.textContent = m.style.charAt(0).toUpperCase() + m.style.slice(1);
        head.append(name, st);

        var desc = document.createElement("p"); desc.className = "guide-card-desc"; desc.textContent = m.shortDesc;
        content.append(head, desc);
        if (GUIDE_TRIGGERS[m.key]) {
          var trig = document.createElement("p"); trig.className = "guide-card-trigger"; trig.textContent = GUIDE_TRIGGERS[m.key];
          content.appendChild(trig);
        }
        card.append(coin, content);
        grid.appendChild(card);
      });
      sec.appendChild(grid);
      body.appendChild(sec);
    });

    if (!totalShown) {
      var empty = document.createElement("p"); empty.className = "guide-empty";
      empty.textContent = "No move grades match your filter.";
      body.appendChild(empty);
    }
    $("guide-count").textContent = totalShown + " / " + SFAnalysis.ALL_LABELS.length + " grades";
  }

  function openGradesGuide(highlightKey) {
    var modal = $("grades-guide-modal");
    state.guideLastFocus = document.activeElement;
    if (highlightKey) {
      state.guideStyle = "all";
      state.guideSearch = "";
      $("guide-search").value = "";
      syncGuideFilterButtons();
    }
    renderGradesGuide(highlightKey || null);
    modal.hidden = false;
    document.body.classList.add("modal-open");
    if (highlightKey) {
      var target = modal.querySelector('.guide-card[data-grade-key="' + highlightKey + '"]');
      if (target) {
        requestAnimationFrame(function () {
          target.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "center" });
        });
      }
    } else {
      $("guide-body").scrollTop = 0;
    }
    $("guide-modal-close").focus({ preventScroll: true });
  }
  function closeGradesGuide() {
    var modal = $("grades-guide-modal");
    if (modal.hidden) return;
    modal.hidden = true;
    document.body.classList.remove("modal-open");
    if (state.guideLastFocus && typeof state.guideLastFocus.focus === "function") {
      try { state.guideLastFocus.focus({ preventScroll: true }); } catch (_) {}
    }
    state.guideLastFocus = null;
  }
  function syncGuideFilterButtons() {
    document.querySelectorAll(".guide-filter").forEach(function (btn) {
      var active = btn.dataset.style === state.guideStyle;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  // ------------------------------------------------------------ Evaluation
  function evalOn() { return !!state.record && isSupported(state.record) && $("eval-toggle").checked && !!window.SFAnalysis && !state.puzzle; }
  function showEval(visible) { $("evalbar").classList.toggle("off", !visible); $("eval-readout").classList.toggle("off", !visible); }
  function stopEval() {
    clearTimeout(state.evalTimer); state.evalTimer = 0; state.evalToken++;
    if (state.evalBusy && state.evalAnalyzer) state.evalAnalyzer.cancel();
    state.evalBusy = false;
  }
  function scheduleEval(immediate) {
    stopEval();
    if (!evalOn()) { showEval(false); renderControls(); return; }
    showEval(true);
    $("eval-readout").classList.add("pending"); $("eval-label").textContent = "…"; $("eval-detail").textContent = "Evaluating";
    state.evalTimer = setTimeout(function () { state.evalTimer = 0; evaluatePosition(); }, immediate ? 0 : 60);
    renderControls();
  }
  function showEvaluation(e, partial) {
    var cp = e.cp == null ? (e.mateWinner === "w" ? 10000 : e.mateWinner === "b" ? -10000 : 0) : e.cp;
    var share = 1 / (1 + Math.exp(-0.00368208 * cp)); // same curve as the play page
    $("evalbar-white").style.height = (share * 100).toFixed(1) + "%";
    $("eval-label").textContent = e.scoreText || (cp / 100).toFixed(1);
    var lead = e.mate != null ? (e.mateWinner === "w" ? "White" : "Black") + " mates" : e.scoreText === "Draw" ? "Draw" : e.scoreText === "Checkmate" ? "Checkmate" : Math.abs(cp) < 35 ? "Equal" : (cp > 0 ? "White" : "Black") + " better";
    $("eval-detail").textContent = lead + (e.depth ? " · depth " + e.depth : "") + (partial ? "…" : "");
    $("eval-readout").classList.remove("pending");
    $("eval-readout").classList.toggle("black-better", cp < 0);
  }
  async function evaluatePosition() {
    if (!evalOn()) return;
    var token = ++state.evalToken, epoch = state.epoch, ply = state.ply, target = state.alternative ? state.alternative.record : state.record;
    if (state.inVariation && state.variation) {
      var built = buildVariationRecord(state.variation);
      target = built.record; ply = built.offset + state.variation.cursor;
    }
    if (!state.evalAnalyzer) state.evalAnalyzer = new SFAnalysis.Analyzer(window.STOCK_ENGINE_FILE);
    state.evalBusy = true; renderControls();
    try {
      var live = function (e) { if (token === state.evalToken && epoch === state.epoch) showEvaluation(e, true); };
      var e = await state.evalAnalyzer.evaluate(target, ply, { movetime: analysisTime(), onProgress: live });
      if (token !== state.evalToken || epoch !== state.epoch) return;
      showEvaluation(e, false);
    } catch (err) {
      if (token === state.evalToken && epoch === state.epoch && err.name !== "AbortError") {
        $("eval-label").textContent = "—"; $("eval-detail").textContent = "Unavailable";
        $("eval-readout").classList.remove("pending"); $("eval-readout").title = err.message;
        $("evalbar").classList.add("off");
        if (err.name !== "AnalysisUnavailableError") setError("Evaluation could not finish: " + err.message);
      }
    } finally {
      if (token === state.evalToken) { state.evalBusy = false; renderControls(); }
    }
  }

  // ------------------------------------------------------------ Grading
  function stopGrading(paused) {
    state.gradeToken++;
    if (state.gradeAnalyzer) state.gradeAnalyzer.dispose();
    state.gradeAnalyzer = null; state.grading = false; state.paused = !!paused;
  }
  function onGradeChanged(index) {
    recomputeDisplayGrades();
    if (index === state.ply - 1 && state.alternative && (!alternativeGrade() || alternativeGrade().bestMove !== state.alternative.move)) {
      clearAlternative(); render(true); scheduleEval(); return;
    }
    renderEvalGraph(); renderMoves(); renderDetail(); renderControls();
    if (index === state.ply - 1) {
      updateOverlay(true); // never rebuilds squares
      drawTacticalArrows();
      var g = shownGrade(index);
      if (g && window.SFSound && typeof SFSound.playGrade === "function") SFSound.playGrade(gradeKey(g));
    }
  }
  async function gradeAll() {
    stopGrading(false);
    var rec = state.record;
    if (!rec || !$("grade-toggle").checked || !isSupported(rec) || !window.SFAnalysis) { renderControls(); return; }
    var token = state.gradeToken, epoch = state.epoch, special = specialOn(), movetime = analysisTime();
    var analyzer = new SFAnalysis.Analyzer(window.STOCK_ENGINE_FILE);
    state.gradeAnalyzer = analyzer; state.grading = true; renderControls();
    function current() { return token === state.gradeToken && epoch === state.epoch && state.record === rec && special === specialOn() && movetime === analysisTime() && $("grade-toggle").checked; }
    var done = false;
    try {
      for (var i = 0; i < rec.moves.length; i++) {
        if (!current()) break;
        if (validGrade(rec, i, rec.grades && rec.grades[i])) continue;
        $("progress").textContent = "Grading move " + (i + 1) + " / " + rec.moves.length + "…";
        var grade;
        var meta = rec.moveMeta && rec.moveMeta[i] || null;
        for (var attempt = 0; attempt < 2; attempt++) {
          try {
            grade = await analyzer.grade(rec, i, {
              specialMoves: special,
              difficulty: true,
              movetime: movetime,
              style: currentStyle(),
              targetElo: currentTargetElo(),
              moveMeta: meta
            });
            break;
          } catch (err) {
            if (!current() || attempt === 1) throw err;
            analyzer.dispose(); analyzer = new SFAnalysis.Analyzer(window.STOCK_ENGINE_FILE);
            state.gradeAnalyzer = analyzer;
            $("progress").textContent = "Retrying move " + (i + 1) + " / " + rec.moves.length + "…";
          }
        }
        if (!current()) break; // a stale setting or game must not overwrite the active one
        rec.grades = rec.grades || {}; rec.grades[i] = grade; rec.updatedAt = Date.now();
        onGradeChanged(i);
        var patch = {}; patch[i] = grade;
        try { await SFHistory.updateGrades(rec.id, rec.revision, patch); } catch (_) { $("progress").textContent = "Grade ready; local saving failed."; }
      }
      done = current();
      if (done) {
        var unavailable = Object.keys(rec.grades || {}).filter(function (i) { return validGrade(rec, +i, rec.grades[i]) && rec.grades[i].unavailable; }).length;
        $("progress").textContent = unavailable ? (rec.moves.length - unavailable) + " moves graded; " + unavailable + " unavailable in ordinary chess." : rec.moves.length ? "All " + rec.moves.length + " moves graded." : "";
      }
    } catch (err) {
      if (token === state.gradeToken && err.name !== "AbortError") setError(err.message || "Move grading failed.");
    } finally {
      analyzer.dispose();
      if (state.gradeAnalyzer === analyzer) { state.gradeAnalyzer = null; state.grading = false; state.paused = !done; renderControls(); }
    }
  }
  function SFReviewSetGrade(index, grade) { // used by browser regressions to inject results
    if (!state.record) return;
    state.record.grades = state.record.grades || {}; state.record.grades[index] = grade; onGradeChanged(index);
  }
  window.SFReviewHooks = {
    setGrade: SFReviewSetGrade,
    displayGrade: function (index) { return state.displayGrades && state.displayGrades[index] || null; },
    insights: function () { return state.insights; },
    puzzle: function () { return state.puzzle ? { idx: state.puzzle.idx, count: state.puzzle.list.length, solved: state.puzzle.solved } : null; },
    openGuide: openGradesGuide,
    state: function () {
      return {
        ply: state.ply, flipped: state.flipped, shapes: state.shapes.slice(), grading: state.grading,
        style: currentStyle(), targetElo: currentTargetElo(), gradeFx: gradeFxOn(),
        trapPreview: !!state.trapPreview, puzzleActive: !!state.puzzle,
        variation: state.variation ? { branchPly: state.variation.branchPly, moves: state.variation.moves.slice(), san: state.variation.san.slice(),
          cursor: state.variation.cursor, active: state.inVariation,
          grades: state.variation.moves.map(function (_, i) { var g = state.variation.displayGrades[i] || state.variation.grades[i]; return g ? gradeKey(g) : null; }) } : null
      };
    }
  };

  // ------------------------------------------------------------ Games
  async function openRecord(record) {
    if (window.SFSound) SFSound.stop();
    state.epoch++; stopGrading(false); stopEval(); clearAlternative(); clearTrapPreview(); clearVariation();
    if (state.puzzle) { state.puzzle = null; $("puzzle-banner").hidden = true; }
    state.record = record; state.ply = 0; state.shapes = []; state.drawing = null; setError("");
    var supported = isSupported(record);
    $("grade-toggle").checked = $("eval-toggle").checked = supported; // supported games start analyzed
    $("progress").textContent = "";
    recomputeDisplayGrades();
    render(); $("moves").scrollTop = 0;
    if (typeof window.scrollTo === "function") window.scrollTo(0, 0);
    if (!supported) { showEval(false); setError(window.STOCK_ENGINE_FILE ? "This variant has no ordinary-chess analysis adapter yet. Replay is available." : "The stock Stockfish analysis engine is unavailable. Replay is available."); return; }
    gradeAll(); scheduleEval(true);
  }
  var importToken = 0;
  async function importPgn(text) {
    if (!window.SFAnalysis || !SFAnalysis.Analyzer || !window.STOCK_ENGINE_FILE) throw new Error("Analysis engine is unavailable.");
    var token = ++importToken, analyzer = new SFAnalysis.Analyzer(window.STOCK_ENGINE_FILE);
    $("progress").textContent = "Reading PGN…";
    try {
      var rec = await analyzer.replay(text); // the displayed game stays until this validates
      if (token !== importToken) return;
      rec.id = SFHistory.newId(); rec.createdAt = Date.now(); rec.updatedAt = rec.createdAt; rec.revision = 1; rec.grades = {};
      rec.variant = { slug: "classic", title: "Standard chess PGN", path: "/variants/classic/", supported: true };
      await SFHistory.save(rec);
      history.replaceState(null, "", "?game=" + encodeURIComponent(rec.id));
      await openRecord(rec);
      if (!state.grading) $("progress").textContent = "Game saved locally.";
      await refreshHistory();
    } finally { analyzer.dispose(); }
  }
  async function refreshHistory() {
    var list = $("history-list"); list.textContent = "";
    var records = await SFHistory.list(); $("history-empty").hidden = records.length > 0;
    records.forEach(function (rec) {
      var li = document.createElement("li"), button = document.createElement("button");
      button.type = "button"; button.dataset.id = rec.id;
      button.textContent = new Date(rec.createdAt || Date.now()).toLocaleString() + " · " + displayTitle(rec);
      button.onclick = async function () { var fresh = (await SFHistory.get(rec.id)) || rec; await openRecord(fresh); history.replaceState(null, "", "?game=" + encodeURIComponent(rec.id)); };
      li.appendChild(button); list.appendChild(li);
    });
    renderControls();
  }
  function pgnText() {
    if (!state.record) return "";
    var rec = state.record, headers = Object.assign({}, rec.headers || {}), out = "";
    if (SFAnalysis.snapshotAnalysis(rec)) headers.Variant = rec.variant.slug;
    if (rec.startFen) { headers.SetUp = "1"; headers.FEN = rec.startFen; }
    Object.keys(headers).forEach(function (key) { out += "[" + key + " " + JSON.stringify(String(headers[key])) + "]\n"; });
    if (out) out += "\n";
    var initial = rec.startFen ? SFAnalysis.parseBoard(rec.startFen) : { turn: "w", fullmove: 1 }, offset = initial.turn === "b" ? 1 : 0;
    (rec.san || []).forEach(function (move, i) {
      var black = (i + offset) % 2;
      if (!black || i === 0) out += (initial.fullmove + Math.floor((i + offset) / 2)) + (black ? "... " : ". ");
      out += move + " ";
    });
    return (out + (rec.result || "*")).trim();
  }

  // ------------------------------------------------------------ Controls & Preferences
  if (window.SFSound) SFSound.bindToggle($("sound-toggle"));
  $("special-toggle").checked = readStorage(SPECIAL_KEY, "1") !== "0";
  var savedTime = readStorage(TIME_KEY, "2000");
  if (["1000", "2000", "5000", "10000", "30000"].includes(savedTime)) $("analysis-time").value = savedTime;
  var savedStyle = readStorage(STYLE_KEY, "spicy");
  if (["classic", "expressive", "spicy"].includes(savedStyle)) $("grading-style").value = savedStyle;
  var savedElo = readStorage(ELO_KEY, "engine");
  if (["800", "1200", "1600", "2000", "engine"].includes(savedElo)) $("target-elo").value = savedElo;
  var savedFx = readStorage(FX_KEY, "1");
  $("grade-fx-toggle").checked = savedFx !== "0" && savedFx !== "false";
  $("tactical-arrows-toggle").checked = readStorage(ARROWS_KEY, "1") !== "0";
  syncBoardFxClass();

  function applyInstantRegrade() {
    recomputeDisplayGrades();
    if (state.trapPreview && !trapGrade()) clearTrapPreview();
    if (state.alternative && !alternativeGrade()) { clearAlternative(); scheduleEval(); }
    render();
  }
  $("grading-style").onchange = function () {
    writeStorage(STYLE_KEY, this.value);
    applyInstantRegrade();
  };
  $("target-elo").onchange = function () {
    writeStorage(ELO_KEY, this.value);
    applyInstantRegrade();
  };
  $("grade-fx-toggle").onchange = function () {
    writeStorage(FX_KEY, this.checked ? "1" : "0");
    syncBoardFxClass();
    updateOverlay(this.checked);
  };
  $("tactical-arrows-toggle").onchange = function () {
    writeStorage(ARROWS_KEY, this.checked ? "1" : "0");
    drawTacticalArrows();
  };
  window.addEventListener("storage", function (e) {
    if (e.key === STYLE_KEY && ["classic", "expressive", "spicy"].includes(e.newValue)) {
      $("grading-style").value = e.newValue; applyInstantRegrade();
    } else if (e.key === ELO_KEY && ["800", "1200", "1600", "2000", "engine"].includes(e.newValue)) {
      $("target-elo").value = e.newValue; applyInstantRegrade();
    } else if (e.key === FX_KEY) {
      $("grade-fx-toggle").checked = e.newValue !== "0" && e.newValue !== "false"; syncBoardFxClass();
    }
  });

  $("analysis-time").onchange = function () {
    writeStorage(TIME_KEY, this.value);
    stopGrading(false); clearAlternative(); clearTrapPreview();
    recomputeDisplayGrades(); render();
    if ($("grade-toggle").checked) gradeAll();
    scheduleEval(true);
  };
  $("analyze").onclick = async function () { setError(""); try { await importPgn($("pgn-input").value); } catch (e) { setError(e.message || "Could not read PGN."); $("progress").textContent = ""; } };
  $("pgn-file").onchange = function () { var file = this.files[0]; if (!file) return; var reader = new FileReader(); reader.onload = function () { $("pgn-input").value = reader.result; }; reader.readAsText(file); };
  $("grade-toggle").onchange = function () {
    var wasPreview = !!state.alternative || !!state.trapPreview;
    clearAlternative(); clearTrapPreview();
    if (state.puzzle && !this.checked) exitPuzzle();
    if (wasPreview) scheduleEval();
    if (this.checked) { recomputeDisplayGrades(); render(); gradeAll(); }
    else { stopGrading(false); $("progress").textContent = "Grading off."; render(); }
  };
  $("special-toggle").onchange = function () {
    var wasPreview = !!state.alternative || !!state.trapPreview;
    clearAlternative(); clearTrapPreview();
    if (wasPreview) scheduleEval();
    writeStorage(SPECIAL_KEY, this.checked ? "1" : "0");
    stopGrading(false); // the in-flight grade used the old setting
    recomputeDisplayGrades(); render();
    if ($("grade-toggle").checked) gradeAll();
  };
  $("eval-toggle").onchange = function () { scheduleEval(true); };
  $("cancel").onclick = function () {
    if (state.grading || state.evalBusy || state.evalTimer) {
      var wasGrading = state.grading; stopEval(); $("eval-label").textContent = "–"; $("eval-detail").textContent = "Stopped";
      if (wasGrading) { stopGrading(true); $("progress").textContent = "Grading stopped."; }
      renderControls();
    } else gradeAll();
  };
  $("first").onclick = function () { stepNav(-Infinity); };
  $("prev").onclick = function () { stepNav(-1); };
  $("next").onclick = function () { stepNav(1); };
  $("last").onclick = function () { stepNav(Infinity); };
  $("flip").onclick = function () { state.flipped = !state.flipped; render(); };
  $("alternative-move").onclick = toggleAlternative;
  $("trap-move").onclick = toggleTrapPreview;

  $("next-mistake").onclick = function () {
    if (state.puzzle) exitPuzzle();
    for (var i = state.ply; i < moveCount(); i++) { var g = shownGrade(i); if (g && BAD_KEYS[gradeKey(g)]) { goTo(i + 1); return; } }
    for (var j = 0; j < state.ply; j++) { var g2 = shownGrade(j); if (g2 && BAD_KEYS[gradeKey(g2)]) { goTo(j + 1); return; } }
  };
  $("next-critical").onclick = function () {
    if (state.puzzle) exitPuzzle();
    var cms = state.insights && state.insights.criticalMoments;
    if (!cms || !cms.length) return;
    var next = cms.find(function (m) { return m.ply + 1 > state.ply; }) || cms[0];
    goTo(next.ply + 1);
  };
  $("retry-mistakes").onclick = enterPuzzleMode;
  $("puzzle-hint").onclick = function () {
    if (!state.puzzle || state.puzzle.solved) return;
    state.puzzle.hintLevel = Math.min(2, state.puzzle.hintLevel + 1);
    var best = state.puzzle.current().grade.bestMove;
    if (state.puzzle.hintLevel === 1) {
      renderPuzzleBanner("Hint: try moving the piece on " + best.slice(0, 2) + ".");
    } else {
      var before = state.record.boards && state.record.boards[state.puzzle.current().index];
      var san = before && before.board ? SFAnalysis.sanCore(before, best) : best;
      renderPuzzleBanner("Hint: Stockfish recommends " + san + ".");
    }
    updatePuzzleHighlights();
    drawTacticalArrows();
  };
  $("puzzle-skip").onclick = function () {
    if (!state.puzzle) return;
    if (state.puzzle.idx + 1 < state.puzzle.list.length) loadPuzzleIndex(state.puzzle.idx + 1);
    else exitPuzzle();
  };
  $("puzzle-next").onclick = function () {
    if (!state.puzzle) return;
    if (state.puzzle.idx + 1 < state.puzzle.list.length) loadPuzzleIndex(state.puzzle.idx + 1);
    else exitPuzzle();
  };
  $("puzzle-exit").onclick = exitPuzzle;

  // Move Grades Guide modal controls
  $("grades-guide-btn").onclick = function () { openGradesGuide(); };
  $("guide-modal-close").onclick = closeGradesGuide;
  $("grades-guide-modal").addEventListener("click", function (e) {
    if (e.target && e.target.hasAttribute("data-close-guide")) closeGradesGuide();
  });
  $("guide-search").addEventListener("input", function () {
    state.guideSearch = this.value;
    renderGradesGuide(null);
  });
  document.querySelectorAll(".guide-filter").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.guideStyle = this.dataset.style || "all";
      syncGuideFilterButtons();
      renderGradesGuide(null);
    });
  });

  $("refresh-history").onclick = refreshHistory;
  $("copy").onclick = function () { navigator.clipboard && navigator.clipboard.writeText(pgnText()); };
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !$("grades-guide-modal").hidden) { e.preventDefault(); closeGradesGuide(); return; }
    if (!$("grades-guide-modal").hidden) return;
    if (e.altKey || e.ctrlKey || e.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.key === "f" || e.key === "F") { $("flip").click(); return; }
    if (state.puzzle) return;
    var step = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[e.key];
    if (step === undefined || !state.record) return;
    e.preventDefault();
    stepNav(step);
  });
  window.addEventListener("pagehide", function () {
    state.resumeGradingOnRestore = state.grading;
    stopGrading(state.paused); stopEval(); clearAlternative(); clearTrapPreview();
    state.varGradeToken++;
    if (state.varGradeAnalyzer) { state.varGradeAnalyzer.dispose(); state.varGradeAnalyzer = null; }
    if (state.varAnalyzer) { state.varAnalyzer.dispose(); state.varAnalyzer = null; }
    if (state.puzzleAnalyzer) { state.puzzleAnalyzer.dispose(); state.puzzleAnalyzer = null; }
    if (state.evalAnalyzer) state.evalAnalyzer.dispose();
    state.evalAnalyzer = null;
  });
  window.addEventListener("pageshow", function (event) {
    if (!event.persisted) return;
    render();
    if (state.resumeGradingOnRestore && $("grade-toggle").checked) gradeAll();
    state.resumeGradingOnRestore = false;
    gradeVariation();
    scheduleEval(true);
  });

  (async function start() {
    render();
    try {
      await refreshHistory();
      var id = new URLSearchParams(location.search).get("game");
      if (id) { var rec = await SFHistory.get(id); if (rec) await openRecord(rec); else setError("That saved game is no longer in local history."); }
    } catch (e) { setError(e.message || "History is unavailable."); }
  }());
}());
