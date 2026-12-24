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
  var LINES_KEY = "sharpfish.engineLines";
  var TOP_MOVE_KEY = "sharpfish.topMove";

  var $ = function (id) { return document.getElementById(id); };
  var FILES = "abcdefgh";
  var PIECE_NAMES = { P: "pawn", N: "knight", B: "bishop", R: "rook", Q: "queen", K: "king", C: "courier" };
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
    blorn:          "Blunder + Brilliant: unsound sacrifice that tricks shallow search or has only 1 hard refutation (one few humans find, per Maia when on).",
    double_blorn:   "2-ply retrospective: counter-Blorn immediately following your opponent's Blorn!",
    tricky:         "Not objectively best, yet creates a steep >= 1.8 pawn cliff where natural replies lose (or that Maia predicts humans fall for).",
    swindle:        "2-ply retrospective: dead lost (<= -3.0), plays a sharp try, opponent flips the game.",
    stalemate_trap: "Down >= 5 pawns of material, sacrifices pieces to force or bait stalemate.",
    miss:           "Had a winning position (>= +2.5 or mate), dropped the win yet stayed roughly equal.",
    poisoned:       "Tempting natural capture that turns out to be a Blunder or Disaster.",
    cheap_shot:     "Losing move threatening mate-in-1 when opponent has an easy refutation (that most humans find, per Maia when on).",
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
    lines: null, linesHover: null, linesPressed: false, quiet: false,
    shownKey: null, shownBoard: null, shownRecordId: null, shownFlipped: false, lastNav: 0,
    noAnimSq: null, snapAnim: null,
    shapes: [], drawing: null,
    alternative: null, alternativeAnalyzer: null, alternativeToken: 0, alternativePending: false,
    trapPreview: null, trapAnalyzer: null, trapToken: 0, trapPending: false,
    topMove: readStorage(TOP_MOVE_KEY, "0") === "1", topLine: null,
    puzzle: null, puzzleAnalyzer: null, puzzleToken: 0,
    mainBranches: Object.create(null), nodeById: Object.create(null),
    activeNodeId: null, lastActiveNodeId: null,
    varSelectedSq: null, varPromoPending: null, varPending: false, varAnalyzer: null,
    varGradeAnalyzer: null, varGradeToken: 0,
    drag: null, undo: null, menuTarget: null,
    editor: null,
    guideStyle: "all", guideCat: "all", guideSearch: "", guideLastFocus: null,
    resumeGradingOnRestore: false
  };
  var scratchSeq = 0;

  function activeNode() {
    return state.activeNodeId != null ? (state.nodeById[state.activeNodeId] || null) : null;
  }
  function inVariation() { return !!activeNode(); }
  function hasBranchesAt(ply) {
    var list = state.mainBranches[ply];
    return !!(list && list.length);
  }
  function hasAnyBranches() {
    return Object.keys(state.mainBranches).some(function (k) { return state.mainBranches[k] && state.mainBranches[k].length > 0; });
  }
  function nodePath(node) {
    var path = [];
    var cur = node;
    while (cur) {
      path.push(cur);
      cur = cur.parentType === "node" ? state.nodeById[cur.parentId] : null;
    }
    path.reverse();
    return path;
  }
  function rootOfNode(node) {
    var cur = node;
    while (cur && cur.parentType === "node") cur = state.nodeById[cur.parentId];
    return cur || null;
  }
  function firstTreeNode() {
    var plys = Object.keys(state.mainBranches).map(Number).sort(function (a, b) { return a - b; });
    for (var i = 0; i < plys.length; i++) {
      var list = state.mainBranches[plys[i]];
      if (list && list.length) return list[0];
    }
    return null;
  }
  function allBranchNodes() {
    var out = [];
    function walk(list) {
      if (!list) return;
      for (var i = 0; i < list.length; i++) {
        out.push(list[i]);
        walk(list[i].children);
      }
    }
    Object.keys(state.mainBranches).map(Number).sort(function (a, b) { return a - b; }).forEach(function (p) {
      walk(state.mainBranches[p]);
    });
    return out;
  }
  function totalBranchCount() {
    var count = 0;
    function walk(list) {
      if (!list) return;
      for (var i = 0; i < list.length; i++) {
        var n = list[i];
        while (n) {
          if (n.children.length > 1) {
            count += n.children.length - 1;
            for (var c = 1; c < n.children.length; c++) walk([n.children[c]]);
          }
          n = n.children[0] || null;
        }
      }
    }
    Object.keys(state.mainBranches).forEach(function (k) {
      var list = state.mainBranches[k];
      if (list && list.length) {
        count += list.length;
        walk(list);
      }
    });
    return count;
  }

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
    var out = {}, rows = String(fen || "").split(" ")[0].replace(/\[[^\]]*\]$/, "").replace(/~/g, "").split("/");
    rows.forEach(function (row, y) { var x = 0; for (var i = 0; i < row.length; i++) { var c = row[i]; if (/\d/.test(c)) x += Number(c); else out[FILES[x++] + (8 - y)] = c; } });
    return out;
  }
  function boardAt(record, ply) {
    if (state.editor) return state.editor.board;
    if (state.puzzle) {
      if (state.puzzle.previewBoard) return state.puzzle.previewBoard;
      return boardAtRaw(record, state.puzzle.current().index);
    }
    var cur = activeNode();
    if (cur && cur.boardSnap) return cur.boardSnap.board;
    if (state.trapPreview && record === state.record && ply === state.ply) return state.trapPreview.position.board;
    if (state.alternative && record === state.record && ply === state.ply) return state.alternative.position.board;
    return boardAtRaw(record, ply);
  }
  function boardAtRaw(record, ply) {
    if (!record) return SFAnalysis.parseBoard(SFAnalysis.START_FEN).board;
    var snap = record.boards && record.boards[ply];
    if (!snap) return ply === 0 ? SFAnalysis.startOf(record).board : {};
    if (snap.board && typeof snap.board === "object") return snap.board;
    return boardFromFen(snap.fen);
  }
  function sideAt(record, ply) { var snap = record && record.boards && record.boards[ply]; return snap && snap.turn || (ply % 2 ? "b" : "w"); }
  function moveCount() { return state.record && state.record.moves ? state.record.moves.length : 0; }
  function isWhite(p) { return !!p && p === p.toUpperCase(); }
  function pieceAsset(piece) { if (piece === "*") return "pieces/scp096.png"; return "pieces/" + (isWhite(piece) ? "w" : "b") + piece.toUpperCase() + ".svg"; }
  // Games whose rules bind both players are analyzed by their own engine (null for the rest).
  function rulesOf(record) { return record ? SFAnalysis.variantRules(record) : null; }
  function engineName(record) { var rules = rulesOf(record); return rules ? "The " + rules.title + " engine" : "Stockfish"; }
  // Long-lived analyzers are reused only while the engine stays the same.
  function sharedAnalyzer(slot, record) {
    var file = SFAnalysis.engineForRecord(record);
    if (state[slot] && state[slot].file !== file) { state[slot].dispose(); state[slot] = null; }
    if (!state[slot]) { state[slot] = SFAnalysis.createAnalyzer(record); state[slot].file = file; }
    return state[slot];
  }
  function isSupported(record) { return !!SFAnalysis.engineForRecord(record) && SFAnalysis.supportsRecord(record); }
  // A name the user set wins over the PGN's.
  function playerName(record, color) {
    if (window.SFPlayerMeta) return SFPlayerMeta.declared(record, color).name;
    return (record && record.headers || {})[color === "w" ? "White" : "Black"] || "";
  }
  function displayTitle(record) { var w = playerName(record, "w"), b = playerName(record, "b"); return w || b ? (w || "White") + " — " + (b || "Black") : (record.result && record.result !== "*" ? record.result : "Saved game"); }
  function resultText(record) { return record.result && record.result !== "*" ? " · " + record.result : " · in progress"; }
  function setError(message) { $("error").hidden = !message; $("error").textContent = message || ""; }
  function reduceMotion() { return !!(motionQuery && motionQuery.matches); }

  function validGrade(record, index, grade) {
    return !!(window.SFAnalysis && SFAnalysis.isValidGrade(grade, record, index, window.STOCK_ENGINE_FILE, specialOn(), analysisTime()));
  }
  // Optional Maia human model: only a model that is already loaded is used, so grading never waits on a download.
  function maiaProvider() { return window.SFMaiaClient ? SFMaiaClient.provider() : null; }
  function activeHumanModel() { return window.SFMaiaClient ? SFMaiaClient.activeModel() : null; }
  // A displayable grade is "current" unless the human model is ready and the grade lacks it (upgrade only).
  function currentGrade(record, index, grade) {
    if (!validGrade(record, index, grade)) return false;
    var active = activeHumanModel();
    return !active || SFAnalysis.isValidGrade(grade, record, index, window.STOCK_ENGINE_FILE, specialOn(), analysisTime(), active);
  }
  function nodeNeedsGrade(node) {
    if (!node.grade) return true;
    var active = activeHumanModel();
    if (!active || node.humanTried === active || node.grade.unavailable || !node.grade.config) return false;
    return (node.grade.config.humanModel || null) !== SFAnalysis.humanModelFor(state.record, active);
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
    if (!state.record || !window.SFAnalysis) return;
    var style = currentStyle(), targetElo = currentTargetElo(), special = specialOn();
    allBranchNodes().forEach(function (node) {
      var raw = node.grade;
      if (!raw || raw.unavailable) { node.displayGrade = null; return; }
      if (hasReclassifiableData(raw) && typeof SFAnalysis.reclassifyMove === "function") {
        var built = buildNodeRecord(node);
        node.displayGrade = SFAnalysis.reclassifyMove(raw, built.record, built.moveIndex, {
          style: style, targetElo: targetElo, specialMoves: special
        });
      } else {
        node.displayGrade = raw;
      }
    });
  }
  function activeVariationGrade() {
    var cur = activeNode();
    if (!cur || !$("grade-toggle").checked) return null;
    var g = cur.displayGrade || cur.grade;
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
  function originOf(uci) { return SFAnalysis.isDrop(uci) ? uci.slice(2, 4) : uci.slice(0, 2); }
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
        if (a.type === "slide" && state.noAnimSq && a.to === state.noAnimSq) return;
        var p = sqXY(a.from), q = sqXY(a.to);
        el.classList.add("moving");
        anim = el.animate([{ transform: "translate(" + (p.x - q.x) * size + "px," + (p.y - q.y) * size + "px)" }, { transform: "none" }], opts);
        anim.onfinish = function () { el.classList.remove("moving"); };
      }
    });
    state.noAnimSq = null;
  }
  function runSnapBack(sq, dx, dy) {
    if (reduceMotion()) return;
    var cell = squareEl(sq);
    var el = cell && cell.querySelector(".piece:not(.captured)");
    if (!el) return;
    el.classList.add("moving");
    var anim = el.animate([{ transform: "translate(" + dx + "px," + dy + "px)" }, { transform: "none" }],
      { duration: 160, easing: "cubic-bezier(0.25, 0.8, 0.25, 1)" });
    anim.onfinish = anim.oncancel = function () { el.classList.remove("moving"); };
  }

  function lastMoveSquares() {
    if (state.editor) return [];
    if (state.puzzle) {
      if (state.puzzle.solvedMove) return [originOf(state.puzzle.solvedMove), state.puzzle.solvedMove.slice(2, 4)];
      var pi = state.puzzle.current().index;
      var prev = pi > 0 && state.record && state.record.moves[pi - 1];
      return prev ? [originOf(prev), prev.slice(2, 4)] : [];
    }
    var cur = activeNode();
    if (cur) return [originOf(cur.uci), cur.uci.slice(2, 4)];
    var move = state.trapPreview ? state.trapPreview.move :
      state.alternative ? state.alternative.move :
      state.record && state.ply > 0 && state.record.moves[state.ply - 1];
    return move ? [originOf(move), move.slice(2, 4)] : [];
  }
  // Position shown when no puzzle or editor is open.
  function shownSnap() {
    var cur = activeNode();
    return cur ? cur.boardSnap :
      state.trapPreview ? state.trapPreview.position :
      state.alternative ? state.alternative.position :
      state.record && state.record.boards && state.record.boards[state.ply];
  }
  function checkSquare(board) {
    if (state.editor) return null;
    if (state.puzzle) {
      var pSnap = state.puzzle.previewSnap || (state.record && state.record.boards && state.record.boards[state.puzzle.current().index]);
      if (!pSnap || !pSnap.inCheck) return null;
      var pk = pSnap.turn === "w" ? "K" : "k";
      return Object.keys(board).find(function (s) { return board[s] === pk; }) || null;
    }
    var snap = shownSnap();
    if (!snap || !snap.inCheck) return null;
    var k = snap.turn === "w" ? "K" : "k";
    return Object.keys(board).find(function (s) { return board[s] === k; }) || null;
  }

  function renderBoard(triggerFx) {
    var rec = state.record, cur = activeNode();
    var modeKey = state.editor ? ("editor|" + state.editor.rev) :
      state.puzzle ? ("puzzle|" + state.puzzle.idx + "|" + (state.puzzle.solvedMove || (state.puzzle.previewMove || "base"))) :
      cur ? ("node|" + cur.id) :
      state.trapPreview ? ("trap|" + state.trapPreview.move) :
      state.alternative ? ("alt|" + state.alternative.move) : "played";
    var key = (rec ? rec.id : "start") + "|" + state.ply + "|" + (state.flipped ? "b" : "w") + "|" + modeKey;
    $("board").classList.toggle("puzzle-active", !!state.puzzle);
    $("board").classList.toggle("interactive-ready", canInteractiveMove());
    $("board").classList.toggle("editor-active", !!state.editor);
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
    var animate = !state.editor && state.shownBoard && !reduceMotion() && state.shownRecordId === (rec && rec.id) && state.shownFlipped === state.flipped;
    var now = performance.now(), duration = now - state.lastNav < ANIM_MS ? QUICK_MS : ANIM_MS;
    var anims = animate ? diffAnims(state.shownBoard, board) : [];
    el.getAnimations && el.getAnimations({ subtree: true }).forEach(function (a) { a.cancel(); });
    el.textContent = "";
    var last = lastMoveSquares(), check = checkSquare(board);
    // Remorse Chess: who may not capture.
    var remorse = !state.editor && !state.puzzle && rulesOf(rec) && rulesOf(rec).guilt && shownSnap() || {};
    for (var row = 0; row < 8; row++) for (var col = 0; col < 8; col++) {
      var file = state.flipped ? 7 - col : col, rank = state.flipped ? row + 1 : 8 - row, sq = FILES[file] + rank;
      var cell = document.createElement("div");
      var piece = board[sq], guilty = (remorse.guilty || []).indexOf(sq) >= 0, ready = (remorse.ready || []).indexOf(sq) >= 0;
      cell.className = "sq " + ((file + rank) % 2 ? "dark" : "light") +
        (last.indexOf(sq) >= 0 ? " last" : "") +
        (sq === check ? " check" : "") +
        (piece ? " has-piece" : "") + (guilty ? " remorse-guilty" : "") + (ready ? " remorse-ready" : "");
      cell.dataset.sq = sq; cell.setAttribute("role", "gridcell");
      if (col === 0) { var r = document.createElement("span"); r.className = "coord rank"; r.textContent = rank; cell.appendChild(r); }
      if (row === 7) { var f = document.createElement("span"); f.className = "coord file"; f.textContent = FILES[file]; cell.appendChild(f); }
      if (piece) {
        var img = document.createElement("img"); img.className = "piece"; img.draggable = false; img.src = pieceAsset(piece);
        img.alt = piece === "*" ? "SCP-096" : (isWhite(piece) ? "White " : "Black ") + (PIECE_NAMES[piece.toUpperCase()] || "piece") +
          (guilty ? ", guilty" + (ready ? ", ready to recover" : "") : "");
        cell.setAttribute("aria-label", sq + ", " + img.alt); cell.appendChild(img);
        if (guilty) {
          var mark = document.createElement("span");
          mark.className = "remorse-mark" + (ready ? " ready" : ""); mark.setAttribute("aria-hidden", "true");
          cell.appendChild(mark);
        }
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
    else state.noAnimSq = null;
    state.lastNav = now;
    state.shownKey = key; state.shownBoard = Object.assign({}, board); state.shownRecordId = rec && rec.id; state.shownFlipped = state.flipped;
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
    if (state.editor || state.alternative || state.trapPreview || state.puzzle) return;
    var grade, move, cur = activeNode();
    if (cur) {
      grade = activeVariationGrade();
      move = cur.uci;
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
    return typeof u === "string" && /^([a-h][1-8][a-h][1-8][qrbnk]?|[PNBRQ]@[a-h][1-8])$/.test(u);
  }
  function drawTacticalArrows() {
    var svg = $("tactical-shapes"); if (!svg) return;
    if (state.editor) { svg.innerHTML = ""; return; }
    var list = [];
    if (state.puzzle) {
      var pItem = state.puzzle.current();
      if (state.puzzle.solved && state.puzzle.solvedMove && isValidUci(state.puzzle.solvedMove)) {
        list.push({ from: originOf(state.puzzle.solvedMove), to: state.puzzle.solvedMove.slice(2, 4), color: "engineGreen", opacity: 0.85, kind: "puzzle-solved" });
      } else if (state.puzzle.hintLevel >= 2 && pItem && isValidUci(pItem.grade.bestMove)) {
        list.push({ from: originOf(pItem.grade.bestMove), to: pItem.grade.bestMove.slice(2, 4), color: "engineGreen", opacity: 0.8, kind: "puzzle-hint" });
      }
      svg.innerHTML = list.map(shapeSvg).join("");
      return;
    }
    if (state.trapPreview) {
      var tm = state.trapPreview.move, pm = state.trapPreview.punishMove;
      if (isValidUci(tm)) list.push({ from: originOf(tm), to: tm.slice(2, 4), color: "amber", dashed: true, opacity: 0.9, kind: "trap-bait" });
      if (isValidUci(pm)) list.push({ from: originOf(pm), to: pm.slice(2, 4), color: "engineGreen", opacity: 0.92, kind: "trap-punish" });
      svg.innerHTML = list.map(shapeSvg).join("");
      return;
    }
    if (state.alternative || !$("grade-toggle").checked || !tacticalArrowsOn()) {
      svg.innerHTML = "";
      return;
    }
    var grade, played, cur = activeNode();
    if (cur) {
      grade = activeVariationGrade();
      played = cur.uci;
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
      list.push({ from: originOf(grade.bestMove), to: grade.bestMove.slice(2, 4), color: "engineGreen", opacity: 0.78, width: 0.14, kind: "best" });
    }
    // 2. Amber dashed arrow: bait/trap reply on Tricky / Blorn / trap moves.
    if (grade.trap && isValidUci(grade.trap.baitMove)) {
      list.push({ from: originOf(grade.trap.baitMove), to: grade.trap.baitMove.slice(2, 4), color: "amber", dashed: true, opacity: 0.86, width: 0.14, kind: "trap" });
    }
    // 3. Crimson arrow: refutation move on Blorn / Blunder / Disaster / Catastrophe / major errors.
    if (grade.refutation && isValidUci(grade.refutation.move) &&
        (REFUTATION_ARROW_KEYS[key] || REFUTATION_ARROW_KEYS[objKey])) {
      list.push({ from: originOf(grade.refutation.move), to: grade.refutation.move.slice(2, 4), color: "crimson", opacity: 0.84, width: 0.14, kind: "refutation" });
    }
    svg.innerHTML = list.map(shapeSvg).join("");
  }
  function drawShapes() {
    var svg = $("shapes"); if (!svg) return;
    var list = state.drawing ? state.shapes.concat(Object.assign({ preview: true }, state.drawing)) : state.shapes;
    if (state.alternative) list = list.concat({ from: originOf(state.alternative.move), to: state.alternative.move.slice(2, 4), color: "green" });
    var hovered = linesOn() && state.lines && state.lines.rows[state.linesHover], first = hovered && hovered.moves[0];
    if (first) list = list.concat({ from: originOf(first.uci), to: first.uci.slice(2, 4), color: "cyan", kind: "line" });
    var top = shownTopMove();
    if (top) list = list.concat({ from: originOf(top), to: top.slice(2, 4), color: "blue", opacity: 0.85, kind: "top-move" });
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

  // ------------------------------------------------------------ Piece pickup & drag animation (matches play page)
  function startPieceDrag(mode, sq, e, wasSelected, pieceOverride) {
    endPieceDrag();
    var sqEl = sq ? squareEl(sq) : null;
    var img = sqEl ? sqEl.querySelector(".piece:not(.captured)") : null;
    var boardRect = $("board").getBoundingClientRect();
    var size = sqEl ? sqEl.getBoundingClientRect().width : (boardRect.width / 8 || 64);
    var ghost;
    if (img) {
      ghost = img.cloneNode();
    } else if (pieceOverride) {
      ghost = document.createElement("img");
      ghost.src = pieceAsset(pieceOverride);
      ghost.alt = "";
    } else {
      return;
    }
    ghost.className = "ghost";
    ghost.style.width = ghost.style.height = size + "px";
    ghost.style.left = e.clientX + "px";
    ghost.style.top = e.clientY + "px";
    document.body.appendChild(ghost);
    document.body.classList.add("grabbing");
    if (img) img.classList.add("dragging");
    if (!reduceMotion() && img) {
      var r = img.getBoundingClientRect();
      var ox = r.left + r.width / 2 - e.clientX, oy = r.top + r.height / 2 - e.clientY;
      ghost.animate([
        { transform: "translate(calc(-50% + " + ox + "px), calc(-50% + " + oy + "px)) scale(1)" },
        { transform: "translate(-50%, -50%) scale(1.15)" }
      ], { duration: 120, easing: "ease-out" });
    }
    state.drag = {
      mode: mode, from: sq, piece: pieceOverride || null, img: img, ghost: ghost,
      x: e.clientX, y: e.clientY, moved: false, wasSelected: !!wasSelected,
      pointerId: e.pointerId, over: null
    };
  }
  function endPieceDrag() {
    var d = state.drag;
    if (!d) return null;
    state.drag = null;
    if (d.ghost) d.ghost.remove();
    document.body.classList.remove("grabbing");
    if (d.img) d.img.classList.remove("dragging");
    if (d.over) d.over.classList.remove("drag-over");
    return d;
  }

  var boardEl = $("board");
  boardEl.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  boardEl.addEventListener("pointerdown", function (e) {
    var cell = e.target.closest(".sq");
    if (state.editor) {
      if (!cell) return;
      e.preventDefault();
      handleEditorPointerDown(cell.dataset.sq, e);
      return;
    }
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
  function handleGlobalPointerMove(e) {
    if (state.drawing) {
      var dCell = squareAt(e.clientX, e.clientY);
      if (dCell && dCell.dataset.sq !== state.drawing.to) { state.drawing.to = dCell.dataset.sq; drawShapes(); }
      return;
    }
    var d = state.drag;
    if (!d || (d.pointerId != null && e.pointerId != null && e.pointerId !== d.pointerId)) return;
    if (d.ghost) {
      d.ghost.style.left = e.clientX + "px";
      d.ghost.style.top = e.clientY + "px";
    }
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    d.moved = true;
    var over = squareAt(e.clientX, e.clientY);
    if (over !== d.over) {
      if (d.over) d.over.classList.remove("drag-over");
      if (over) over.classList.add("drag-over");
      d.over = over;
    }
  }
  function handleGlobalPointerUp(e) {
    if (state.drawing && e.button === state.drawing.button) {
      var cell = squareAt(e.clientX, e.clientY); if (cell) state.drawing.to = cell.dataset.sq;
      delete state.drawing.button; finishShape();
      return;
    }
    var d = state.drag;
    if (!d || (e.button !== 0 && d.mode !== "editor-palette")) return;
    endPieceDrag();
    var target = squareAt(e.clientX, e.clientY);
    if (d.mode === "editor-palette") {
      if (target && d.piece) editorPlacePiece(target.dataset.sq, d.piece, false);
      return;
    }
    if (d.mode === "editor-move") {
      if (d.moved) {
        if (target) {
          if (target.dataset.sq !== d.from) editorMovePiece(d.from, target.dataset.sq);
        } else {
          editorRemovePiece(d.from);
        }
      }
      return;
    }
    if (d.mode === "puzzle") {
      if (d.moved) {
        if (target && target.dataset.sq !== d.from && attemptPuzzleMove(d.from, target.dataset.sq, true)) return;
        if (d.img) {
          var pr = d.img.getBoundingClientRect();
          runSnapBack(d.from, e.clientX - (pr.left + pr.width / 2), e.clientY - (pr.top + pr.height / 2));
        }
      } else if (d.wasSelected && state.puzzle) {
        state.puzzle.selectedSq = null;
        updatePuzzleHighlights();
      }
      return;
    }
    if (d.mode === "var") {
      if (d.moved) {
        if (target && target.dataset.sq !== d.from && attemptVarMove(d.from, target.dataset.sq, true)) return;
        if (d.img) {
          var vr = d.img.getBoundingClientRect();
          runSnapBack(d.from, e.clientX - (vr.left + vr.width / 2), e.clientY - (vr.top + vr.height / 2));
        }
      } else if (d.wasSelected) {
        state.varSelectedSq = null;
        updateVarHighlights();
      }
    }
  }
  window.addEventListener("pointermove", handleGlobalPointerMove);
  window.addEventListener("pointerup", handleGlobalPointerUp);
  ["pointercancel", "lostpointercapture"].forEach(function (type) {
    boardEl.addEventListener(type, function () {
      state.drawing = null;
      endPieceDrag();
      drawShapes();
    });
  });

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

  // ------------------------------------------------------------ Move list (2-column + multi-branch tree) & Rich Coaching Card
  function renderMoves() {
    var list = $("moves"), rec = state.record, focused = document.activeElement && list.contains(document.activeElement) ? document.activeElement.dataset.ply : null;
    list.textContent = "";
    var hasMoves = !!(rec && rec.moves.length);
    var hasBranches = hasAnyBranches();
    $("moves-col-head").hidden = !(hasMoves || hasBranches);
    $("moves-empty").hidden = hasMoves || hasBranches;
    $("moves-empty").textContent = !rec ? "Play any move on the board, paste a PGN, or edit a custom position." :
      rec.isScratch && rec.startFen && !rulesOf(rec) ? "From position — play any move on the board to begin analyzing." :
      rec.isScratch ? "Play any move on the board (White or Black), paste a PGN, or click From position." :
      "This game has no moves.";
    var counts = { w: {}, b: {} }, showGrades = $("grade-toggle").checked;
    if (!rec) {
      $("counts").textContent = "";
      $("next-mistake").disabled = true;
      $("next-critical").disabled = true;
      $("retry-mistakes").disabled = true;
      return;
    }
    var start = SFAnalysis.startOf(rec), offset = start.turn === "b" ? 1 : 0;

    function buildBranchBlock(rootNode) {
      var block = document.createElement("div");
      block.className = "variation-branch";
      block.dataset.branchRoot = String(rootNode.id);

      var lineEl = document.createElement("div");
      lineEl.className = "variation-line";
      var wrap = document.createElement("div");
      wrap.className = "variation-moves";

      var spine = [];
      var cur = rootNode;
      while (cur) {
        spine.push(cur);
        cur = cur.children[0] || null;
      }

      var subContainers = [];
      for (var vi = 0; vi < spine.length; vi++) {
        var node = spine[vi];
        var zeroPly = node.absPly - 1;
        var isBlack = ((zeroPly + offset) % 2) === 1;
        var moveNum = start.fullmove + Math.floor((zeroPly + offset) / 2);
        if (!isBlack || vi === 0) {
          var numSpan = document.createElement("span");
          numSpan.className = "var-num";
          numSpan.textContent = moveNum + (isBlack ? "…" : ".");
          wrap.appendChild(numSpan);
        }
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "var-move" + (state.activeNodeId === node.id ? " active" : "");
        btn.dataset.nodeId = String(node.id);
        btn.dataset.varStep = String(vi + 1);
        var vg = showGrades ? (node.displayGrade || node.grade) : null;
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
        sanSpan.textContent = node.san || node.uci;
        btn.appendChild(sanSpan);
        (function (nodeId) {
          btn.onclick = function () { if (state.puzzle) exitPuzzle(); goToNode(nodeId); };
        })(node.id);
        wrap.appendChild(btn);

        if (node.children.length > 1) {
          for (var ci = 1; ci < node.children.length; ci++) {
            subContainers.push(node.children[ci]);
          }
        }
      }

      var clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "var-clear";
      clearBtn.title = "Delete this branch";
      clearBtn.setAttribute("aria-label", "Delete branch");
      clearBtn.textContent = "×";
      clearBtn.onclick = function () { deleteFrom({ nodeId: rootNode.id }); };

      lineEl.append(wrap, clearBtn);
      block.appendChild(lineEl);

      if (subContainers.length) {
        var subs = document.createElement("div");
        subs.className = "variation-sub-branches";
        subContainers.forEach(function (subRoot) {
          subs.appendChild(buildBranchBlock(subRoot));
        });
        block.appendChild(subs);
      }
      return block;
    }

    function appendVariationRow(ply) {
      var roots = state.mainBranches[ply];
      if (!roots || !roots.length) return;
      var vli = document.createElement("li");
      vli.className = "variation-row";
      vli.dataset.branchPly = String(ply);
      roots.forEach(function (rootNode) {
        vli.appendChild(buildBranchBlock(rootNode));
      });
      list.appendChild(vli);
    }

    if (hasBranchesAt(0)) appendVariationRow(0);

    (rec.san || []).forEach(function (move, i) {
      var grade = shownGrade(i), raw = rec.grades && rec.grades[i], unavailable = showGrades && validGrade(rec, i, raw) && raw.unavailable;
      var side = sideAt(rec, i);
      var isBlack = side === "b";
      var fullNum = start.fullmove + Math.floor((i + offset) / 2);
      var rowAlt = Math.floor((i + offset) / 2) % 2 === 1;

      if (isBlack && (i === 0 || hasBranchesAt(i))) {
        var ph = document.createElement("div");
        ph.className = "move-placeholder" + (rowAlt ? " row-alt" : "");
        ph.setAttribute("aria-hidden", "true");
        ph.textContent = fullNum + ". …";
        list.appendChild(ph);
      }

      var li = document.createElement("li");
      li.className = "move-cell side-" + side + (rowAlt ? " row-alt" : "");
      li.dataset.ply = i + 1;
      if (!inVariation() && state.ply === i + 1) { li.classList.add("selected"); li.setAttribute("aria-current", "step"); }
      var number = document.createElement("span"); number.className = "muted"; number.textContent = fullNum + (isBlack ? "…" : ".");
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
      badge.title = unavailable ? raw.reason : (grade ? displayLabel : "");
      if (grade) { counts[side][key] = (counts[side][key] || 0) + 1; }
      li.tabIndex = 0; li.setAttribute("role", "button"); li.append(number, slot, text, badge);
      li.onclick = function () { if (state.puzzle) exitPuzzle(); goTo(i + 1); };
      li.onkeydown = function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (state.puzzle) exitPuzzle(); goTo(i + 1); } };
      list.appendChild(li);
      if (hasBranchesAt(i + 1)) appendVariationRow(i + 1);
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
    $("counts").textContent = showGrades && rec.moves.length ? "White: " + countText("w") + "  |  Black: " + countText("b") : "";
    $("next-mistake").disabled = !rec.moves.length || !showGrades;
    $("next-critical").disabled = !rec.moves.length || !showGrades || !(state.insights && state.insights.criticalMoments.length);
    $("retry-mistakes").disabled = !rec.moves.length || !showGrades || !collectMistakePuzzles().length;
  }

  function scrollMoveIntoView() {
    var list = $("moves"), li = list.querySelector(inVariation() ? ".var-move.active" : "li.selected");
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
        cur.board = SFAnalysis.applyBoard(cur.board, u, cur.turn, rulesOf(rec));
        cur.turn = cur.turn === "w" ? "b" : "w";
        cur.ep = "-";
      } catch (_) { break; }
    }
    return out.join(" ");
  }

  function renderDetail() {
    var detail = $("move-detail"), rec = state.record;
    detail.textContent = "";
    if (state.editor) { detail.textContent = "Editing board state. Click 'Analyze from position' when ready."; return; }
    if (!rec) { detail.textContent = "Play any move on the board, paste a PGN, or choose a saved game."; return; }
    var cur = activeNode();
    if (cur) {
      var vSan = cur.san || cur.uci;
      if (!isSupported(rec)) { detail.textContent = "Variation: " + vSan + ". Click any move in the list to return."; return; }
      if (!$("grade-toggle").checked) { detail.textContent = "Variation: " + vSan + ". Turn on grading to judge branch moves."; return; }
      var vg = activeVariationGrade();
      if (!vg) { detail.textContent = "Analyzing variation move " + vSan + "…"; return; }
      var built = buildNodeRecord(cur);
      renderGradeCard(detail, vg, cur.uci, vSan, built.record, built.moveIndex);
      return;
    }
    var unavailable = rec.grades && rec.grades[state.ply - 1];
    if ($("grade-toggle").checked && validGrade(rec, state.ply - 1, unavailable) && unavailable.unavailable) { detail.textContent = unavailable.reason; return; }
    if (!isSupported(rec)) { detail.textContent = rec.engineUnsupportedReason || "Replay only: this variant's custom rules cannot be graded by standard Stockfish."; return; }
    if (!$("grade-toggle").checked) { detail.textContent = "Turn on grading to analyze the recorded moves."; return; }
    if (!state.ply) { detail.textContent = "Select a move or drag a piece on the board to explore."; return; }
    var g = shownGrade(state.ply - 1);
    if (!g) { detail.textContent = "This move has not been graded yet."; return; }
    if (state.alternative) { detail.textContent = engineName(rec) + " alternative: " + state.alternative.san + ". Move a piece to explore further, or click the move list to return."; return; }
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
    renderLines();
    var rec = state.record, n = moveCount(), cur = activeNode();
    $("game-title").textContent = !rec ? "Play on the board, paste a PGN, or open a saved game" :
      rec.isScratch ? ((rec.headers && rec.headers.Event) || (rec.startFen ? "From position" : "Analysis board")) + (n ? " · " + n + (n === 1 ? " ply" : " plies") : " · play both sides") :
      displayTitle(rec) + resultText(rec);
    var openBadge = $("opening-badge");
    var openingInfo = state.insights && state.insights.opening;
    if (!openingInfo && rec && rec.moves && rec.moves.length && window.SFOpeningBook && !rulesOf(rec)) {
      openingInfo = SFOpeningBook.identify(rec.moves, rec.startFen);
    }
    if (openingInfo && openingInfo.name) {
      openBadge.hidden = false;
      openBadge.textContent = (openingInfo.eco ? openingInfo.eco + " · " : "") + openingInfo.name;
    } else {
      openBadge.hidden = true;
      openBadge.textContent = "";
    }

    [["tag-top", state.flipped ? "w" : "b"], ["tag-bottom", state.flipped ? "b" : "w"]].forEach(function (t) {
      var tag = $(t[0]), white = t[1] === "w";
      tag.querySelector(".tag-side").className = "tag-side " + t[1];
      tag.querySelector(".tag-name").textContent = playerName(rec, t[1]) || (white ? "White" : "Black");
      if (window.SFPlayerMeta) SFPlayerMeta.render(tag, rec, t[1], function () { render(); refreshHistory(); });
    });
    var varLabel = "";
    if (cur) {
      var vPath = nodePath(cur), root = vPath[0];
      var tail = cur;
      var totalLen = vPath.length;
      while (tail.children[0]) { tail = tail.children[0]; totalLen++; }
      var bp = root.parentPly;
      var startInfo = SFAnalysis.startOf(rec);
      var off = startInfo.turn === "b" ? 1 : 0;
      var bpMoveNum = bp ? (startInfo.fullmove + Math.floor((bp - 1 + off) / 2)) + (((bp - 1 + off) % 2) ? "…" : ".") : "";
      varLabel = "Variation " + vPath.length + " / " + totalLen + (bp ? " · after " + bpMoveNum + (rec.san[bp - 1] || "") : " · from the start");
    }
    $("position-label").textContent = state.editor ? "Editing position" :
      state.puzzle ? ("Puzzle " + (state.puzzle.idx + 1) + " / " + state.puzzle.list.length) :
      state.trapPreview ? ("Trap " + state.ply + " / " + n) :
      cur ? varLabel :
      (state.alternative ? "Alternative " : "Position ") + state.ply + " / " + n;
    var navBlocked = !!state.puzzle || !!state.editor || !rec;
    $("first").disabled = $("prev").disabled = navBlocked || (!cur && state.ply === 0);
    $("next").disabled = navBlocked || (cur ? !cur.children.length : state.ply >= n);
    $("last").disabled = navBlocked || (cur ? !cur.children.length : state.ply >= n);
    $("setup-position").setAttribute("aria-pressed", String(!!state.editor));
    $("setup-position").disabled = !!state.puzzle;
    $("new-board").disabled = !!state.puzzle;
    renderAnalysisMaterial();
    $("copy").disabled = !rec;
    var supported = isSupported(rec);
    var rules = rulesOf(rec);
    $("remorse-key").hidden = !rules || !rules.guilt;
    if (rec) $("board-rules").value = boardKind(rec);
    $("board-rules").disabled = !!state.puzzle;
    $("analysis-context").hidden = !rules && (!rec || !SFAnalysis.snapshotAnalysis(rec));
    $("analysis-context").textContent = rules ? rules.title + " analysis: evaluated by the " + rules.title + " engine and graded with the nine Objective grades." :
      "Ordinary chess analysis: SCP and custom move restrictions are ignored.";
    $("eval-toggle").closest("label").querySelector(".field-note").textContent = rules ? rules.title + " engine" : "stock Stockfish";
    ["grading-style", "special-toggle"].forEach(function (id) { $(id).closest("label").hidden = !!rules; });
    $("grade-toggle").disabled = $("eval-toggle").disabled = $("special-toggle").disabled = !!rec && !supported;
    $("grading-style").disabled = $("target-elo").disabled = $("grade-fx-toggle").disabled = $("tactical-arrows-toggle").disabled = !!rec && !supported;
    $("analysis-time").disabled = !!rec && !supported;

    var alternativeButton = $("alternative-move");
    alternativeButton.disabled = !!state.puzzle || state.alternativePending || (!state.alternative && !alternativeGrade());
    alternativeButton.textContent = state.alternativePending ? "Loading alternative…" : state.alternative ? "Played move" : "Alternative move";
    alternativeButton.setAttribute("aria-pressed", String(!!state.alternative));
    alternativeButton.title = state.alternative ? "Return to the recorded move" : "Show the engine's alternative to the recorded move";

    var topBtn = $("top-move");
    topBtn.disabled = !engineReady();
    topBtn.textContent = state.topMove ? "Hide top move" : "Top move";
    topBtn.setAttribute("aria-pressed", String(state.topMove));
    if ($("top-move-status").hidden === topMoveOn()) { renderTopMove(); drawShapes(); }
    var trapBtn = $("trap-move"), tg = trapGrade();
    var showTrap = !state.puzzle && (!!state.trapPreview || state.trapPending || !!tg);
    trapBtn.hidden = !showTrap;
    trapBtn.disabled = !showTrap || state.trapPending;
    trapBtn.textContent = state.trapPending ? "Loading trap…" : state.trapPreview ? "Hide trap" : "See trap";
    trapBtn.setAttribute("aria-pressed", String(!!state.trapPreview));
    trapBtn.title = state.trapPreview ? "Return to the recorded move" : "Preview the tempting bait reply and its punishment";

    var remaining = rec && supported && $("grade-toggle").checked && rec.moves.some(function (_, i) { return !currentGrade(rec, i, rec.grades && rec.grades[i]); });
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
    var summary = SFAnalysis.performanceSummary(rec, grades);
    [["w", "white", "White"], ["b", "black", "Black"]].forEach(function (row) {
      var player = summary[row[0]], prefix = "performance-" + row[1];
      var name = playerName(rec, row[0]);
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
    if (unavailable) text += " " + unavailable + " unavailable" + (rulesOf(rec) ? "." : " in ordinary chess.");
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
    if (!state.record || state.editor) return;
    ply = Math.max(0, Math.min(moveCount(), ply));
    if (ply === state.ply && !inVariation() && !state.alternative && !state.alternativePending && !state.trapPreview && !state.trapPending) return;
    var previous = inVariation() ? -1 : state.ply;
    state.activeNodeId = null; state.varSelectedSq = null; state.varPromoPending = null;
    clearAlternative();
    clearTrapPreview();
    state.ply = ply; state.shapes = []; state.drawing = null;
    render(true); scrollMoveIntoView(); scheduleEval();
    if (!state.quiet && window.SFSound && previous === -1) SFSound.play("move");
    else if (!state.quiet && window.SFSound && ply !== previous) {
      if (ply > previous) SFSound.move(state.record.boards[ply - 1], state.record.moves[ply - 1], state.record.boards[ply], ply === moveCount() && ["1-0", "0-1", "1/2-1/2"].includes(state.record.result));
      else SFSound.play("move");
      var g = shownGrade(ply - 1);
      if (g && typeof SFSound.playGrade === "function") SFSound.playGrade(gradeKey(g));
    }
  }

  // ------------------------------------------------------------ Alternative & Trap Previews
  function alternativeGrade() {
    if (inVariation() || state.editor) return null;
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
    var analyzer = SFAnalysis.createAnalyzer(rec);
    state.alternativeAnalyzer = analyzer; state.alternativePending = true;
    $("alternative-status").hidden = false; $("alternative-status").textContent = "Loading the engine's alternative…";
    renderControls();
    try {
      var projected = SFAnalysis.snapshotAnalysis(rec), before = projected ? await analyzer.recordPosition(rec, ply - 1) : rec.boards[ply - 1];
      var moves = projected ? [move] : rec.moves.slice(0, ply - 1).concat(move), startFen = projected ? before.fen : SFAnalysis.startFenOf(rec);
      var position = await analyzer.position(startFen, moves);
      if (token !== state.alternativeToken || rec !== state.record || ply !== state.ply) return;
      if (!alternativeGrade() || alternativeGrade().bestMove !== move) { clearAlternative(); renderControls(); return; }
      var san = SFAnalysis.sanCore(before, move) + SFAnalysis.moveSuffix(position);
      state.alternative = { move: move, position: position, san: san,
        record: projected ? { variant: rec.variant, moves: rec.moves.slice(), boards: rec.boards.slice(0, ply).concat(position) } : { startFen: startFen, variant: rec.variant, moves: moves, boards: rec.boards.slice(0, ply).concat(position) } };
      state.shapes = []; state.drawing = null;
      $("alternative-status").textContent = engineName(rec) + ": " + san + " instead of " + (rec.san[ply - 1] || rec.moves[ply - 1]) + ".";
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
    if (inVariation() || state.editor) return null;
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
    var analyzer = SFAnalysis.createAnalyzer(rec);
    state.trapAnalyzer = analyzer; state.trapPending = true;
    $("alternative-status").hidden = false; $("alternative-status").textContent = "Loading trap line…";
    renderControls();
    try {
      var projected = SFAnalysis.snapshotAnalysis(rec);
      var afterPos = projected ? await analyzer.recordPosition(rec, ply) : rec.boards[ply];
      var position = null;
      try {
        var moves = projected ? [baitMove] : rec.moves.slice(0, ply).concat(baitMove);
        var startFen = projected ? afterPos.fen : SFAnalysis.startFenOf(rec);
        position = await analyzer.position(startFen, moves);
      } catch (_) {
        // Pure-JS fallback so synthetic trap tests work even without a live WASM worker reply.
        if (afterPos && afterPos.board) {
          position = { board: SFAnalysis.applyBoard(afterPos.board, baitMove, afterPos.turn, rulesOf(rec)), turn: afterPos.turn === "w" ? "b" : "w", inCheck: false, legal: [] };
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
      if (Number.isFinite(trap.baitProb) && trap.humanElo) {
        var pct = trap.baitProb * 100, pctText = pct < 1 ? "<1" : pct >= 10 ? Math.round(pct) : pct.toFixed(1).replace(/\.0$/, "");
        statusText += " · Maia: ~" + pctText + "% of " + trap.humanElo + "-rated players play " + baitSan;
      }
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
    ["q", "r", "b", "n", "k"].forEach(function (p) {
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
    ["q", "r", "b", "n", "k"].forEach(function (p) {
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
  // Crazyhouse pockets for the shown position. On your turn a pocket piece can be
  // clicked or dragged onto the board; "N@" then acts as its origin square.
  function pocketSnap() {
    if (state.puzzle) return state.puzzle.previewSnap || state.record.boards[state.puzzle.current().index];
    return interactiveSnap();
  }
  function selectedDrop() { return state.puzzle ? state.puzzle.selectedSq : state.varSelectedSq; }
  function renderPockets() {
    var snap = pocketSnap(), pocket = SFAnalysis.pocketOf(snap);
    var ready = state.puzzle ? !state.puzzle.solved && !state.puzzle.pending : canInteractiveMove();
    [["tag-top", state.flipped ? "w" : "b"], ["tag-bottom", state.flipped ? "b" : "w"]].forEach(function (t) {
      var el = $(t[0]).querySelector(".tag-material"), side = t[1], own = pocket[side], mine = ready && snap && snap.turn === side;
      if (!el) return;
      var key = "pocket|" + side + JSON.stringify(own) + mine + selectedDrop();
      if (el.dataset.matKey === key) return;
      el.dataset.matKey = key; el.textContent = "";
      el.setAttribute("aria-label", (side === "w" ? "White" : "Black") + " pocket");
      ["Q", "R", "B", "N", "P"].forEach(function (type) {
        if (!own[type]) return;
        var btn = document.createElement("button"), img = document.createElement("img");
        btn.type = "button"; btn.className = "pocket-piece" + (mine && selectedDrop() === type + "@" ? " sel" : "");
        btn.dataset.drop = type + "@"; btn.disabled = !mine;
        btn.setAttribute("aria-label", "Drop " + PIECE_NAMES[type] + (own[type] > 1 ? " (" + own[type] + " in pocket)" : ""));
        img.src = pieceAsset(side === "w" ? type : type.toLowerCase()); img.alt = ""; img.draggable = false;
        btn.appendChild(img);
        if (own[type] > 1) { var n = document.createElement("span"); n.className = "pocket-count"; n.textContent = own[type]; btn.appendChild(n); }
        el.appendChild(btn);
      });
    });
  }
  function handlePocketPointerDown(e) {
    var btn = e.target.closest && e.target.closest(".tag-material .pocket-piece");
    if (!btn || btn.disabled || e.button !== 0) return;
    e.preventDefault();
    var drop = btn.dataset.drop, was = selectedDrop() === drop, puzzle = !!state.puzzle;
    if (puzzle) { state.puzzle.selectedSq = drop; updatePuzzleHighlights(); }
    else { state.varSelectedSq = drop; updateVarHighlights(); }
    var piece = pocketSnap().turn === "w" ? drop[0] : drop[0].toLowerCase();
    renderPockets();
    startPieceDrag(puzzle ? "puzzle" : "var", drop, e, was, piece);
  }
  document.addEventListener("pointerdown", handlePocketPointerDown);
  // Captured pieces and the +N lead beside each player, for the shown position.
  function renderAnalysisMaterial() {
    var rec = state.record, board = rec && boardAt(rec, state.ply);
    if (rec && !state.editor && rulesOf(rec) && rulesOf(rec).pockets) { renderPockets(); return; }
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
        attemptPuzzleMove(state.puzzle.selectedSq, sq, false);
        return;
      }
    }
    if (ownPiece) {
      e.preventDefault();
      var wasSelected = state.puzzle.selectedSq === sq;
      state.puzzle.selectedSq = sq;
      state.puzzle.wrongSq = null;
      updatePuzzleHighlights();
      try { $("board").setPointerCapture(e.pointerId); } catch (_) { /* synthetic pointer */ }
      startPieceDrag("puzzle", sq, e, wasSelected);
    } else {
      state.puzzle.selectedSq = null;
      updatePuzzleHighlights();
    }
  }
  function attemptPuzzleMove(from, to, fromDrag) {
    if (!state.puzzle || state.puzzle.solved || state.puzzle.pending) return false;
    var legals = puzzleLegalMoves();
    var matches = legals.filter(function (u) { return u.slice(0, 2) === from && u.slice(2, 4) === to; });
    if (!matches.length) { state.puzzle.selectedSq = null; updatePuzzleHighlights(); return false; }
    state.puzzle.selectedSq = null;
    if (fromDrag) state.noAnimSq = to;
    if (matches.length > 1) {
      state.puzzle.promoPending = { from: from, to: to, choices: matches };
      renderPromoPicker();
      return true;
    }
    evaluatePuzzleCandidate(matches[0]);
    return true;
  }
  async function evaluatePuzzleCandidate(uci) {
    if (!state.puzzle || !state.record) return;
    var p = state.puzzle, item = p.current(), rec = state.record, grade = item.grade;
    var before = rec.boards && rec.boards[item.index];
    var san = before && before.board ? SFAnalysis.sanCore(before, uci) : uci;
    var side = sideAt(rec, item.index);
    var afterBoard = before && before.board ? SFAnalysis.applyBoard(before.board, uci, side, rulesOf(rec)) : null;

    // 1. Exact match with Stockfish's best move -> Instant solve!
    if (uci === grade.bestMove) {
      var gain = Number.isFinite(grade.lossCp) && grade.lossCp > 0 ? " (+" + (grade.lossCp / 100).toFixed(1) + " better than the game!)" : "!";
      p.solved = true; p.solvedMove = uci; p.previewBoard = afterBoard; p.previewMove = uci; p.wrongSq = null;
      renderPuzzleBanner("Solved! " + san + " is " + (rulesOf(rec) ? "the engine" : "Stockfish") + "'s top move" + gain, "solved");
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
    var analyzer = SFAnalysis.createAnalyzer(rec);
    state.puzzleAnalyzer = analyzer;
    try {
      var projected = SFAnalysis.snapshotAnalysis(rec);
      var moves = projected ? [uci] : rec.moves.slice(0, item.index).concat(uci);
      var startFen = projected ? before.fen : SFAnalysis.startFenOf(rec);
      var posAfter = await analyzer.position(startFen, moves);
      var candRec = projected
        ? { variant: rec.variant, moves: moves, boards: [before, posAfter] }
        : { startFen: startFen, variant: rec.variant, moves: moves, boards: rec.boards.slice(0, item.index + 1).concat(posAfter) };
      var candEval = await analyzer.evaluate(candRec, projected ? 1 : item.index + 1, { movetime: 400 });
      if (token !== state.puzzleToken || !state.puzzle) return;

      var bestRaw = grade.raw && grade.raw.best;
      var playedRaw = grade.raw && grade.raw.played;
      var goodEnough = false, gainText = "";
      if (bestRaw) {
        var cResult = SFAnalysis.classify({ best: bestRaw, played: candEval, side: side, rules: rulesOf(rec) && rulesOf(rec).slug });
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

  // ------------------------------------------------------------ Interactive analysis (playable board & multi-branch move tree)
  // Moving a piece on the board plays immediately (both sides!). On a fresh
  // scratchpad or "From position" board, playing at the end extends the main
  // line; playing a different move anywhere creates a sibling branch without
  // removing existing moves or sub-branches. Saved/imported PGN games are never
  // mutated: branching creates a full multi-branch tree graded by Stockfish.
  var varSeq = 0;
  function canInteractiveMove() {
    return !!state.record && (isSupported(state.record) || !!state.record.isScratch) && !!window.SFAnalysis && !state.puzzle &&
      !state.editor && !state.trapPreview && !state.trapPending && !state.alternativePending && !state.varPending;
  }
  function interactiveSnap() {
    var cur = activeNode();
    if (cur) return cur.boardSnap;
    if (state.alternative) return state.alternative.position;
    return state.record && state.record.boards && state.record.boards[state.ply];
  }
  function snapLegal(snap) {
    if (!snap || !snap.board) return [];
    if (Array.isArray(snap.legal)) return snap.legal;
    return SFAnalysis.generateLegalMoves(snap.board, snap.turn, snap.castling, snap.ep);
  }
  function buildNodeRecord(node) {
    var rec = state.record;
    var path = nodePath(node);
    var root = path[0];
    var branchPly = root.parentPly;
    var pathMoves = path.map(function (n) { return n.uci; });
    var pathSan = path.map(function (n) { return n.san; });
    var pathBoards = path.map(function (n) { return n.boardSnap; });
    if (SFAnalysis.snapshotAnalysis(rec)) {
      var baseSnap = root.baseSnap || rec.boards[branchPly];
      return {
        offset: 0,
        moveIndex: path.length - 1,
        evalPly: path.length,
        record: { variant: rec.variant, moves: pathMoves, san: pathSan, boards: [baseSnap].concat(pathBoards) }
      };
    }
    return {
      offset: branchPly,
      moveIndex: branchPly + path.length - 1,
      evalPly: branchPly + path.length,
      record: {
        startFen: SFAnalysis.startFenOf(rec), variant: rec.variant,
        moves: rec.moves.slice(0, branchPly).concat(pathMoves),
        san: (rec.san || []).slice(0, branchPly).concat(pathSan),
        boards: rec.boards.slice(0, branchPly + 1).concat(pathBoards)
      }
    };
  }
  function clearVariation() {
    state.varGradeToken++;
    if (state.varGradeAnalyzer) state.varGradeAnalyzer.dispose();
    state.varGradeAnalyzer = null;
    state.mainBranches = Object.create(null);
    state.nodeById = Object.create(null);
    state.activeNodeId = null;
    state.lastActiveNodeId = null;
    state.varSelectedSq = null;
    state.varPromoPending = null;
    dismissUndo(); closeMoveMenu();
    endPieceDrag();
  }
  function removeSubtreeFromIndex(node) {
    delete state.nodeById[node.id];
    (node.children || []).forEach(removeSubtreeFromIndex);
  }
  function deleteBranchNode(nodeId) {
    var node = state.nodeById[nodeId];
    if (!node) return;
    var wasInside = false;
    var check = activeNode();
    while (check) {
      if (check.id === nodeId) { wasInside = true; break; }
      check = check.parentType === "node" ? state.nodeById[check.parentId] : null;
    }
    var parentType = node.parentType, parentPly = node.parentPly, parentId = node.parentId;
    if (parentType === "main") {
      var roots = state.mainBranches[parentPly];
      if (roots) {
        var idx = roots.indexOf(node);
        if (idx >= 0) roots.splice(idx, 1);
        if (!roots.length) delete state.mainBranches[parentPly];
      }
    } else {
      var pNode = state.nodeById[parentId];
      if (pNode) {
        var cIdx = pNode.children.indexOf(node);
        if (cIdx >= 0) pNode.children.splice(cIdx, 1);
      }
    }
    removeSubtreeFromIndex(node);
    if (state.lastActiveNodeId != null && !state.nodeById[state.lastActiveNodeId]) {
      var fallback = firstTreeNode();
      state.lastActiveNodeId = fallback ? fallback.id : null;
    }
    if (wasInside) {
      state.varSelectedSq = null; state.varPromoPending = null; state.shapes = []; state.drawing = null;
      if (parentType === "node" && state.nodeById[parentId]) {
        state.activeNodeId = parentId;
        state.lastActiveNodeId = parentId;
      } else {
        state.activeNodeId = null;
        state.ply = parentPly;
      }
      render(true);
      scheduleEval();
    } else {
      renderMoves();
      renderControls();
    }
  }
  // Cut the main line before move `index` (0-based). Branches that started from a
  // removed position go too; alternatives to the removed move itself stay.
  function truncateMainLine(index) {
    var rec = state.record, moved = state.ply > index;
    var preview = !!(state.alternative || state.alternativePending || state.trapPreview || state.trapPending);
    stopGrading(state.paused); clearAlternative(); clearTrapPreview();
    function before(map) {
      if (Array.isArray(map)) return map.slice(0, index);
      var out = {};
      Object.keys(map || {}).forEach(function (k) { if (Number(k) < index) out[k] = map[k]; });
      return out;
    }
    rec.moves = rec.moves.slice(0, index);
    rec.san = (rec.san || []).slice(0, index);
    rec.boards = rec.boards.slice(0, index + 1);
    rec.grades = before(rec.grades);
    rec.moveMeta = before(rec.moveMeta);
    // The game no longer reaches its recorded ending.
    rec.result = "*";
    rec.headers = Object.assign({}, rec.headers);
    if (rec.headers.Result) rec.headers.Result = "*";
    delete rec.headers.Termination;
    Object.keys(state.mainBranches).forEach(function (ply) {
      if (Number(ply) <= index) return;
      state.mainBranches[ply].forEach(removeSubtreeFromIndex);
      delete state.mainBranches[ply];
    });
    if (state.lastActiveNodeId != null && !state.nodeById[state.lastActiveNodeId]) {
      var fallback = firstTreeNode();
      state.lastActiveNodeId = fallback ? fallback.id : null;
    }
    if (moved) {
      state.activeNodeId = null; state.ply = index;
      state.varSelectedSq = null; state.varPromoPending = null; state.shapes = []; state.drawing = null;
    }
    afterTreeChange(moved || preview);
  }
  function afterTreeChange(reevaluate) {
    recomputeDisplayGrades();
    render(reevaluate);
    if (reevaluate) { scrollMoveIntoView(); scheduleEval(); }
    if (!state.record.moves.length) $("progress").textContent = "";
    else if (!state.paused) gradeAll();
  }

  // Everything a deletion can change, so one Undo puts it all back.
  function captureTree() {
    var rec = state.record, branches = Object.create(null);
    Object.keys(state.mainBranches).forEach(function (ply) { branches[ply] = state.mainBranches[ply].slice(); });
    return {
      record: rec,
      fields: { moves: rec.moves, san: rec.san, boards: rec.boards, moveMeta: rec.moveMeta, result: rec.result, headers: rec.headers },
      grades: Object.assign({}, rec.grades),
      branches: branches,
      nodes: Object.keys(state.nodeById).map(function (id) { var n = state.nodeById[id]; return { node: n, children: n.children.slice() }; }),
      ply: state.ply, activeNodeId: state.activeNodeId, lastActiveNodeId: state.lastActiveNodeId
    };
  }
  function undoDelete() {
    var saved = state.undo;
    if (!saved || saved.record !== state.record || !canEditMoves()) return;
    var rec = state.record;
    dismissUndo(); closeMoveMenu();
    stopGrading(state.paused); clearAlternative(); clearTrapPreview();
    Object.assign(rec, saved.fields);
    rec.grades = Object.assign({}, saved.grades, rec.grades);
    state.mainBranches = saved.branches;
    state.nodeById = Object.create(null);
    saved.nodes.forEach(function (entry) { entry.node.children = entry.children; state.nodeById[entry.node.id] = entry.node; });
    state.ply = saved.ply; state.activeNodeId = saved.activeNodeId; state.lastActiveNodeId = saved.lastActiveNodeId;
    state.varSelectedSq = null; state.varPromoPending = null; state.shapes = []; state.drawing = null;
    afterTreeChange(true);
    gradeVariation();
  }
  function dismissUndo() { state.undo = null; $("moves-undo").hidden = true; }

  function canEditMoves() { return !!state.record && !state.editor && !state.puzzle && !state.varPending; }
  // A move is { nodeId } inside a variation or { ply } on the main line.
  function currentMoveTarget() {
    if (state.alternative || state.trapPreview) return null;
    return inVariation() ? { nodeId: state.activeNodeId } : state.ply > 0 ? { ply: state.ply } : null;
  }
  function moveTargetOf(el) {
    var hit = el && el.closest && el.closest("#moves .var-move, #moves li.move-cell");
    return !hit ? null : hit.dataset.nodeId ? { nodeId: Number(hit.dataset.nodeId) } : { ply: Number(hit.dataset.ply) };
  }
  function moveTargetElement(target) {
    return $("moves").querySelector(target.nodeId ? '.var-move[data-node-id="' + target.nodeId + '"]' : 'li.move-cell[data-ply="' + target.ply + '"]');
  }
  // Name and size of what deleting from this move removes; null if it is gone.
  function describeMove(target) {
    var rec = state.record, node = target.nodeId ? state.nodeById[target.nodeId] : null;
    if (!rec || (target.nodeId ? !node : !(target.ply >= 1 && target.ply <= rec.moves.length))) return null;
    var start = SFAnalysis.startOf(rec), at = (node ? node.absPly : target.ply) - 1 + (start.turn === "b" ? 1 : 0);
    function size(n) { return n.children.reduce(function (sum, c) { return sum + size(c); }, 1); }
    return {
      label: (start.fullmove + Math.floor(at / 2)) + (at % 2 ? "… " : ". ") + (node ? node.san || node.uci : rec.san[target.ply - 1] || rec.moves[target.ply - 1]),
      after: (node ? size(node) : rec.moves.length - target.ply + 1) - 1
    };
  }
  // Delete a move and everything that follows it.
  function deleteFrom(target) {
    if (!target || !canEditMoves()) return;
    var info = describeMove(target);
    if (!info) return;
    var saved = captureTree();
    closeMoveMenu();
    if (target.nodeId) deleteBranchNode(target.nodeId); else truncateMainLine(target.ply - 1);
    state.undo = saved;
    $("moves-undo-text").textContent = "Deleted " + info.label +
      (info.after ? " and the " + (info.after === 1 ? "move" : info.after + " moves") + " after it." : ".") +
      (!target.nodeId && !state.record.isScratch ? " Your saved game keeps every move." : "");
    $("moves-undo").hidden = false;
  }
  // First move of the block a variation move is listed in.
  function branchStart(node) {
    var parent = node.parentType === "node" ? state.nodeById[node.parentId] : null;
    return parent && parent.children[0] === node ? branchStart(parent) : node;
  }

  function closeMoveMenu(refocus) {
    var menu = $("move-menu"), target = menu.hidden ? null : state.menuTarget;
    // A hidden item keeps focus until the next frame and would swallow keys.
    if (menu.contains(document.activeElement)) document.activeElement.blur();
    menu.hidden = true; state.menuTarget = null;
    var el = refocus && target && moveTargetElement(target);
    if (el) el.focus({ preventScroll: true });
  }
  function openMoveMenu(target, x, y) {
    closeMoveMenu();
    var info = canEditMoves() && describeMove(target);
    if (!info) return;
    var menu = $("move-menu");
    menu.textContent = "";
    var head = document.createElement("div");
    head.className = "move-menu-head"; head.textContent = info.label; head.setAttribute("role", "presentation");
    menu.appendChild(head);
    menu.setAttribute("aria-label", "Actions for " + info.label);
    function item(text, note, action) {
      var b = document.createElement("button");
      b.type = "button"; b.className = "move-menu-item"; b.setAttribute("role", "menuitem"); b.tabIndex = -1;
      var label = document.createElement("span"); label.textContent = text;
      var hint = document.createElement("span"); hint.className = "move-menu-note"; hint.textContent = note;
      b.append(label, hint);
      b.onclick = action;
      menu.appendChild(b);
    }
    item("Delete from here", info.after ? "+ " + info.after + " after" : "", function () { deleteFrom(target); });
    var node = target.nodeId ? state.nodeById[target.nodeId] : null, first = node && branchStart(node);
    if (first && first !== node) item("Delete whole variation", "", function () { deleteFrom({ nodeId: first.id }); });
    state.menuTarget = target;
    menu.hidden = false;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8)) + "px";
    menu.querySelector(".move-menu-item").focus({ preventScroll: true });
  }
  function bindMoveMenu() {
    var list = $("moves"), menu = $("move-menu"), press = null, swallowClick = false;
    list.addEventListener("contextmenu", function (e) {
      var target = moveTargetOf(e.target);
      if (!target || !canEditMoves()) return;
      e.preventDefault();
      var box = e.target.getBoundingClientRect(), keyboard = !e.clientX && !e.clientY;
      openMoveMenu(target, keyboard ? box.left : e.clientX, keyboard ? box.bottom : e.clientY);
    });
    // iOS sends no contextmenu event, so a long press is timed here.
    function endPress() { if (press) clearTimeout(press.timer); press = null; }
    list.addEventListener("pointerdown", function (e) {
      swallowClick = false; endPress();
      var target = e.pointerType === "touch" && moveTargetOf(e.target);
      if (!target) return;
      press = { x: e.clientX, y: e.clientY, timer: setTimeout(function () {
        press = null; swallowClick = true; openMoveMenu(target, e.clientX, e.clientY);
      }, 500) };
    });
    list.addEventListener("pointermove", function (e) { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) endPress(); });
    ["pointerup", "pointercancel"].forEach(function (type) { window.addEventListener(type, endPress); });
    list.addEventListener("click", function (e) {
      if (!swallowClick) return;
      swallowClick = false; e.preventDefault(); e.stopPropagation();
    }, true);

    document.addEventListener("pointerdown", function (e) { if (!menu.hidden && !menu.contains(e.target)) closeMoveMenu(); }, true);
    ["wheel", "resize", "blur"].forEach(function (type) { window.addEventListener(type, function () { closeMoveMenu(); }, { passive: true }); });
    menu.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    menu.addEventListener("keydown", function (e) {
      var items = Array.from(menu.querySelectorAll(".move-menu-item")), at = items.indexOf(document.activeElement);
      if (e.key === "Escape" || e.key === "Tab") closeMoveMenu(true);
      else if (e.key === "ArrowDown") items[(at + 1) % items.length].focus();
      else if (e.key === "ArrowUp") items[(at + items.length - 1) % items.length].focus();
      else if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); return; }
      e.preventDefault(); e.stopPropagation();
    });
    $("moves-undo-btn").onclick = undoDelete;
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
      attemptVarMove(state.varSelectedSq, sq, false);
      return;
    }
    if (own) {
      e.preventDefault();
      var wasSelected = state.varSelectedSq === sq;
      state.varSelectedSq = sq;
      updateVarHighlights();
      try { $("board").setPointerCapture(e.pointerId); } catch (_) { /* synthetic pointer */ }
      startPieceDrag("var", sq, e, wasSelected);
    } else {
      state.varSelectedSq = null;
      updateVarHighlights();
    }
  }
  function attemptVarMove(from, to, fromDrag) {
    var matches = snapLegal(interactiveSnap()).filter(function (u) { return u.slice(0, 2) === from && u.slice(2, 4) === to; });
    state.varSelectedSq = null;
    if (!matches.length) { updateVarHighlights(); return false; }
    if (fromDrag) state.noAnimSq = to;
    if (matches.length > 1) {
      state.varPromoPending = { from: from, to: to, choices: matches };
      updateVarHighlights();
      renderPromoPicker();
      return true;
    }
    playVarMove(matches[0]);
    return true;
  }
  function goToNode(nodeId) {
    var node = state.nodeById[nodeId];
    if (!node || state.editor) return;
    var prev = activeNode();
    var isForward = prev && node.parentType === "node" && node.parentId === prev.id;
    clearAlternative(); clearTrapPreview();
    state.activeNodeId = node.id;
    state.lastActiveNodeId = node.id;
    var root = rootOfNode(node);
    state.ply = root ? root.parentPly : state.ply;
    state.varSelectedSq = null; state.varPromoPending = null; state.shapes = []; state.drawing = null;
    render(true); scrollMoveIntoView(); scheduleEval();
    if (!state.quiet && window.SFSound && (!prev || prev.id !== node.id)) {
      var beforeSnap = node.parentType === "node" && state.nodeById[node.parentId]
        ? state.nodeById[node.parentId].boardSnap
        : (node.baseSnap || (state.record && state.record.boards[node.parentPly]));
      if (isForward && beforeSnap) SFSound.move(beforeSnap, node.uci, node.boardSnap);
      else SFSound.play("move");
    }
  }
  // Arrow keys and replay buttons walk the active branch or main line.
  function stepNav(delta) {
    if (state.editor || !state.record) return;
    var cur = activeNode();
    if (!cur) {
      if (delta === Infinity) goTo(moveCount());
      else if (delta === -Infinity) goTo(0);
      else goTo(state.ply + delta);
      return;
    }
    if (delta === -Infinity) { goTo(0); return; }
    if (delta === Infinity) {
      var tail = cur;
      while (tail.children && tail.children.length) tail = tail.children[0];
      if (tail.id !== cur.id) goToNode(tail.id);
      return;
    }
    if (delta < 0) {
      if (cur.parentType === "node" && state.nodeById[cur.parentId]) goToNode(cur.parentId);
      else goTo(cur.parentPly);
    } else if (cur.children && cur.children.length) {
      goToNode(cur.children[0].id);
    }
  }
  function createChildNode(parentType, parentPly, parentId, baseSnap, beforeSnap, uci, afterSnap, absPly) {
    var san = afterSnap.san || (SFAnalysis.sanCore(beforeSnap, uci) + SFAnalysis.moveSuffix(Object.assign({ legal: [] }, afterSnap)));
    var node = {
      id: ++varSeq,
      parentType: parentType,
      parentPly: parentPly,
      parentId: parentId,
      baseSnap: parentType === "main" ? baseSnap : null,
      uci: uci,
      san: san,
      boardSnap: afterSnap,
      absPly: absPly,
      grade: null,
      displayGrade: null,
      children: []
    };
    dismissUndo();
    state.nodeById[node.id] = node;
    if (parentType === "main") {
      if (!state.mainBranches[parentPly]) state.mainBranches[parentPly] = [];
      state.mainBranches[parentPly].push(node);
    } else {
      state.nodeById[parentId].children.push(node);
    }
    return node;
  }
  function stepSnapPureJs(beforeSnap, uci) {
    if (!beforeSnap || !beforeSnap.board) return null;
    try {
      return SFAnalysis.stepPosition(beforeSnap, uci);
    } catch (_) {
      return null;
    }
  }
  async function playVarMove(uci) {
    var rec = state.record;
    if (!rec || state.varPending || state.editor) return;
    var cur = activeNode();

    // 1. Existing continuation? Navigate without creating duplicates or removing sub-moves!
    if (cur) {
      var existingChild = cur.children.find(function (c) { return c.uci === uci; });
      if (existingChild) { goToNode(existingChild.id); return; }
    } else if (!state.alternative) {
      if (rec.moves[state.ply] === uci) { goTo(state.ply + 1); return; }
      var existingRoot = (state.mainBranches[state.ply] || []).find(function (n) { return n.uci === uci; });
      if (existingRoot) { goToNode(existingRoot.id); return; }
    }

    // 2. On a fresh scratchpad / From-Position board at the end of the main line, extend main line directly!
    if (!cur && !state.alternative && rec.isScratch && state.ply === rec.moves.length) {
      var beforeMain = rec.boards[state.ply], afterMain = null;
      if (!rulesOf(rec)) afterMain = stepSnapPureJs(beforeMain, uci);
      else {
        // Only the variant engine knows the resulting position and its legal moves.
        var mainEpoch = state.epoch; state.varPending = true;
        try {
          afterMain = await sharedAnalyzer("varAnalyzer", rec).position(SFAnalysis.startFenOf(rec), rec.moves.concat(uci));
          afterMain.san = SFAnalysis.sanCore(beforeMain, uci) + SFAnalysis.moveSuffix(afterMain);
        } catch (err) {
          if (err.name !== "AbortError") setError("Could not play that move: " + (err.message || err));
        } finally { state.varPending = false; }
        if (mainEpoch !== state.epoch || rec !== state.record) return;
        if (!afterMain) { renderBoard(); return; }
      }
      if (afterMain) {
        dismissUndo();
        rec.moves.push(uci);
        rec.san.push(afterMain.san);
        rec.boards.push(afterMain);
        state.ply = rec.moves.length;
        state.varSelectedSq = null; state.varPromoPending = null; state.shapes = []; state.drawing = null;
        recomputeDisplayGrades();
        render(true); scrollMoveIntoView(); scheduleEval(true);
        if (!state.quiet && window.SFSound) SFSound.move(beforeMain, uci, afterMain, afterMain.legal.length === 0);
        if ($("grade-toggle").checked && !state.grading) gradeAll();
        return;
      }
    }

    var epoch = state.epoch;
    var fromAlternative = !cur && !!state.alternative;
    var projected = SFAnalysis.snapshotAnalysis(rec);

    // 3. Fast synchronous pure-JS path for standard chess (0ms lag, feels identical to play page!)
    if (!projected && !fromAlternative && !rulesOf(rec)) {
      var beforeSync = cur ? cur.boardSnap : rec.boards[state.ply];
      var afterSync = stepSnapPureJs(beforeSync, uci);
      if (afterSync) {
        var newNode = cur
          ? createChildNode("node", rootOfNode(cur).parentPly, cur.id, null, beforeSync, uci, afterSync, cur.absPly + 1)
          : createChildNode("main", state.ply, null, beforeSync, beforeSync, uci, afterSync, state.ply + 1);
        clearAlternative(); clearTrapPreview();
        state.activeNodeId = newNode.id;
        state.lastActiveNodeId = newNode.id;
        state.ply = rootOfNode(newNode).parentPly;
        state.varSelectedSq = null; state.varPromoPending = null; state.shapes = []; state.drawing = null;
        render(true); scrollMoveIntoView(); scheduleEval(true);
        if (!state.quiet && window.SFSound) SFSound.move(beforeSync, uci, afterSync);
        gradeVariation();
        return;
      }
    }

    // 4. Fallback / Alternative-preview / Snapshot-variant path via Stockfish analyzer
    var analyzer = sharedAnalyzer("varAnalyzer", rec);
    state.varPending = true; state.varPromoPending = null; renderPromoPicker();
    try {
      var parentNode = cur;
      var branchPly = cur ? rootOfNode(cur).parentPly : fromAlternative ? state.ply - 1 : state.ply;
      var baseSnap = cur ? rootOfNode(cur).baseSnap : (projected ? await analyzer.recordPosition(rec, branchPly) : rec.boards[branchPly]);
      if (epoch !== state.epoch || rec !== state.record) return;

      var queue = fromAlternative ? [state.alternative.move, uci] : [uci];
      var shownBefore = null;
      for (var qi = 0; qi < queue.length; qi++) {
        var m = queue[qi];
        // Reuse existing node if already present in the tree!
        if (!parentNode) {
          var hitRoot = (state.mainBranches[branchPly] || []).find(function (n) { return n.uci === m; });
          if (hitRoot) { parentNode = hitRoot; continue; }
        } else {
          var hitChild = parentNode.children.find(function (c) { return c.uci === m; });
          if (hitChild) { parentNode = hitChild; continue; }
        }
        var prevSnap = parentNode ? parentNode.boardSnap : baseSnap;
        if (Array.isArray(prevSnap.legal) && prevSnap.legal.indexOf(m) < 0) throw new Error("Illegal move");
        var prefixMoves = parentNode ? nodePath(parentNode).map(function (n) { return n.uci; }) : [];
        var line = prefixMoves.concat(m);
        var after = projected
          ? await analyzer.position(baseSnap.fen, line)
          : ((!rulesOf(rec) && stepSnapPureJs(prevSnap, m)) || await analyzer.position(SFAnalysis.startFenOf(rec), rec.moves.slice(0, branchPly).concat(line)));
        if (epoch !== state.epoch || rec !== state.record) return;
        shownBefore = prevSnap;
        parentNode = parentNode
          ? createChildNode("node", branchPly, parentNode.id, null, prevSnap, m, after, parentNode.absPly + 1)
          : createChildNode("main", branchPly, null, baseSnap, prevSnap, m, after, branchPly + 1);
      }

      clearAlternative(); clearTrapPreview();
      state.activeNodeId = parentNode.id;
      state.lastActiveNodeId = parentNode.id;
      state.ply = branchPly;
      state.varSelectedSq = null; state.shapes = []; state.drawing = null;
      state.varPending = false;
      render(true); scrollMoveIntoView(); scheduleEval(true);
      if (!state.quiet && window.SFSound && shownBefore) SFSound.move(shownBefore, uci, parentNode.boardSnap);
      gradeVariation();
    } catch (err) {
      if (err.name !== "AbortError") setError("Could not play that move: " + (err.message || err));
    } finally {
      state.varPending = false;
      if (epoch === state.epoch) renderBoard();
    }
  }
  function nextUngradedNode() {
    // Prioritize the node currently on screen first, then remaining tree nodes.
    var cur = activeNode();
    if (cur && nodeNeedsGrade(cur)) return cur;
    var all = allBranchNodes();
    for (var i = 0; i < all.length; i++) {
      if (nodeNeedsGrade(all[i])) return all[i];
    }
    return null;
  }
  // Grade ungraded branch moves across all branches with the same settings as the game.
  async function gradeVariation() {
    var rec = state.record;
    if (!rec || !$("grade-toggle").checked || !isSupported(rec) || !hasAnyBranches()) return;
    if (state.varGradeAnalyzer) return; // running pass automatically picks up newly added nodes
    var token = state.varGradeToken, epoch = state.epoch;
    var analyzer = SFAnalysis.createAnalyzer(rec);
    state.varGradeAnalyzer = analyzer;
    function current() { return token === state.varGradeToken && epoch === state.epoch && state.record === rec && $("grade-toggle").checked; }
    try {
      while (current()) {
        var node = nextUngradedNode();
        if (!node) break;
        var built = buildNodeRecord(node), grade;
        node.humanTried = activeHumanModel(); // one upgrade attempt per node, even if the model yields nothing
        try {
          grade = await analyzer.grade(built.record, built.moveIndex, {
            specialMoves: specialOn(), difficulty: true, movetime: analysisTime(),
            style: currentStyle(), targetElo: currentTargetElo(), moveMeta: null, maia: maiaProvider()
          });
        } catch (err) {
          if (err.name === "AbortError") return;
          grade = { unavailable: true, reason: err.message || "Could not grade this move." };
        }
        if (!current() || !state.nodeById[node.id]) continue;
        node.grade = grade;
        reclassifyVariationGrades();
        renderMoves(); renderDetail();
        if (state.activeNodeId === node.id) {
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

  // ------------------------------------------------------------ Board Editor ("From position")
  var EDITOR_WHITE = ["K", "Q", "R", "B", "N", "P"];
  var EDITOR_BLACK = ["k", "q", "r", "b", "n", "p"];
  function buildEditorPalettes() {
    var wWrap = $("editor-palette-white"), bWrap = $("editor-palette-black");
    if (!wWrap || !bWrap || wWrap.childNodes.length) return;
    function makeBtn(piece) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "palette-btn";
      btn.dataset.tool = piece;
      btn.setAttribute("aria-pressed", "false");
      var label = (isWhite(piece) ? "White " : "Black ") + PIECE_NAMES[piece.toUpperCase()];
      btn.title = "Place " + label + " (click or drag to board)";
      btn.setAttribute("aria-label", "Place " + label);
      var img = document.createElement("img");
      img.src = pieceAsset(piece);
      img.alt = "";
      btn.appendChild(img);
      btn.addEventListener("pointerdown", function (e) {
        if (e.button !== 0 || !state.editor) return;
        e.preventDefault();
        setEditorTool(piece);
        startPieceDrag("editor-palette", null, e, false, piece);
      });
      return btn;
    }
    EDITOR_WHITE.forEach(function (p) { wWrap.appendChild(makeBtn(p)); });
    EDITOR_BLACK.forEach(function (p) { bWrap.appendChild(makeBtn(p)); });
    document.querySelectorAll(".palette-tools .palette-btn").forEach(function (btn) {
      btn.onclick = function () { setEditorTool(this.dataset.tool); };
    });
  }
  function setEditorTool(tool) {
    if (!state.editor) return;
    state.editor.tool = tool;
    document.querySelectorAll("#position-editor .palette-btn").forEach(function (btn) {
      var active = btn.dataset.tool === tool;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }
  function editorCastlingString() {
    var c = "";
    if ($("ed-castle-K").checked) c += "K";
    if ($("ed-castle-Q").checked) c += "Q";
    if ($("ed-castle-k").checked) c += "k";
    if ($("ed-castle-q").checked) c += "q";
    return c || "-";
  }
  function editorRawFen(ed) {
    var rows = [];
    for (var r = 8; r >= 1; r--) {
      var empty = 0, row = "";
      for (var f = 0; f < 8; f++) {
        var p = ed.board[FILES[f] + r];
        if (p) { if (empty) { row += empty; empty = 0; } row += p; }
        else empty++;
      }
      if (empty) row += empty;
      rows.push(row);
    }
    return rows.join("/") + " " + ed.turn + " " + (ed.castling || "-") + " " + (ed.ep || "-") + " 0 1";
  }
  function updateEditorEpOptions() {
    var ed = state.editor;
    if (!ed) return;
    var sel = $("editor-ep");
    var validEps = [];
    var targetRank = ed.turn === "w" ? "6" : "3";
    var pawnRank = ed.turn === "w" ? "5" : "4";
    var oppPawn = ed.turn === "w" ? "p" : "P";
    for (var f = 0; f < 8; f++) {
      var sq = FILES[f] + targetRank;
      if (!ed.board[sq] && ed.board[FILES[f] + pawnRank] === oppPawn) validEps.push(sq);
    }
    if (ed.ep !== "-" && validEps.indexOf(ed.ep) < 0) ed.ep = "-";
    sel.textContent = "";
    var none = document.createElement("option"); none.value = "-"; none.textContent = "None"; sel.appendChild(none);
    validEps.forEach(function (sq) {
      var opt = document.createElement("option"); opt.value = sq; opt.textContent = sq; sel.appendChild(opt);
    });
    sel.value = ed.ep;
  }
  function syncEditorUi(skipFenField) {
    var ed = state.editor;
    if (!ed) return;
    // Sanitize castling checkboxes against actual king/rook squares
    var rights = { K: ["e1", "K", "h1", "R"], Q: ["e1", "K", "a1", "R"], k: ["e8", "k", "h8", "r"], q: ["e8", "k", "a8", "r"] };
    var cleanC = "";
    ["K", "Q", "k", "q"].forEach(function (ch) {
      var req = rights[ch];
      var possible = ed.board[req[0]] === req[1] && ed.board[req[2]] === req[3];
      var cb = $("ed-castle-" + ch);
      cb.disabled = !possible;
      if (!possible) cb.checked = false;
      else cb.checked = ed.castling.indexOf(ch) >= 0;
      if (cb.checked) cleanC += ch;
    });
    ed.castling = cleanC || "-";
    $("editor-turn").value = ed.turn;
    updateEditorEpOptions();

    var fen = editorRawFen(ed);
    if (!skipFenField) $("editor-fen").value = fen;
    var engineWarning = null;
    try {
      SFAnalysis.parseBoard(fen);
      ed.valid = true;
      ed.error = "";
      engineWarning = SFAnalysis.stockfishSupportError ? SFAnalysis.stockfishSupportError(ed.board) : null;
    } catch (err) {
      ed.valid = false;
      ed.error = err.message || "Invalid position.";
    }
    $("editor-error").hidden = ed.valid;
    $("editor-error").textContent = ed.error;
    $("editor-warning").hidden = !(ed.valid && engineWarning);
    $("editor-warning").textContent = engineWarning ? engineWarning + " You can still play this board without engine evaluation/grading." : "";
    $("editor-apply").disabled = !ed.valid;
    $("editor-apply").textContent = (ed.valid && engineWarning) ? "Play from position (no engine)" : "Analyze from position";
    ed.rev++;
    renderBoard(false);
    renderControls();
  }
  function enterEditorMode() {
    if (state.puzzle) exitPuzzle();
    clearAlternative(); clearTrapPreview();
    stopGrading(true); stopEval();
    buildEditorPalettes();
    var snap = interactiveSnap() || (state.record && state.record.boards && state.record.boards[0]) || SFAnalysis.positionFromFen(SFAnalysis.START_FEN);
    state.editor = {
      board: Object.assign({}, snap.board || {}),
      turn: snap.turn || "w",
      castling: snap.castling || "-",
      ep: snap.ep || "-",
      tool: "move",
      valid: true,
      error: "",
      rev: 1
    };
    state.varSelectedSq = null; state.varPromoPending = null;
    $("position-editor").hidden = false;
    setEditorTool("move");
    syncEditorUi(false);
    renderDetail();
  }
  function exitEditorMode() {
    if (!state.editor) return;
    endPieceDrag();
    state.editor = null;
    $("position-editor").hidden = true;
    render();
    scheduleEval();
  }
  function editorPlacePiece(sq, piece, allowToggle) {
    if (!state.editor) return;
    if (allowToggle && state.editor.board[sq] === piece) delete state.editor.board[sq];
    else state.editor.board[sq] = piece;
    syncEditorUi(false);
  }
  function editorRemovePiece(sq) {
    if (!state.editor || !state.editor.board[sq]) return;
    delete state.editor.board[sq];
    syncEditorUi(false);
  }
  function editorMovePiece(from, to) {
    if (!state.editor || !state.editor.board[from]) return;
    var p = state.editor.board[from];
    delete state.editor.board[from];
    state.editor.board[to] = p;
    syncEditorUi(false);
  }
  function handleEditorPointerDown(sq, e) {
    var ed = state.editor;
    if (!ed) return;
    if (e.button === 2 || ed.tool === "erase") {
      editorRemovePiece(sq);
      return;
    }
    if (e.button !== 0) return;
    if (ed.tool === "move") {
      if (ed.board[sq]) {
        try { $("board").setPointerCapture(e.pointerId); } catch (_) {}
        startPieceDrag("editor-move", sq, e, false, ed.board[sq]);
      }
      return;
    }
    editorPlacePiece(sq, ed.tool, true);
  }
  function loadFenIntoEditor(fenStr, skipFenField) {
    if (!state.editor) return;
    var parts = String(fenStr || "").trim().split(/\s+/);
    var ranks = (parts[0] || "").split("/");
    if (ranks.length !== 8) {
      state.editor.valid = false;
      state.editor.error = "Invalid FEN: expected 8 ranks.";
      $("editor-warning").hidden = true;
      $("editor-error").hidden = false;
      $("editor-error").textContent = state.editor.error;
      $("editor-apply").disabled = true;
      return;
    }
    var board = {}, ok = true;
    ranks.forEach(function (row, ri) {
      var file = 0;
      for (var i = 0; i < row.length; i++) {
        var c = row[i];
        if (/^[1-8]$/.test(c)) file += +c;
        else if ("pnbrqkPNBRQK".indexOf(c) >= 0 && file < 8) board[FILES[file++] + (8 - ri)] = c;
        else ok = false;
      }
      if (file !== 8) ok = false;
    });
    if (!ok) {
      state.editor.valid = false;
      state.editor.error = "Invalid FEN board placement.";
      $("editor-error").hidden = false;
      $("editor-error").textContent = state.editor.error;
      $("editor-apply").disabled = true;
      return;
    }
    state.editor.board = board;
    state.editor.turn = parts[1] === "b" ? "b" : "w";
    state.editor.castling = parts[2] && /^[KQkq]+$/.test(parts[2]) ? parts[2] : "-";
    state.editor.ep = parts[3] && /^[a-h][36]$/.test(parts[3]) ? parts[3] : "-";
    syncEditorUi(skipFenField);
  }
  function createScratchRecord(startFen, title, preMoves, moveMeta) {
    var pos = SFAnalysis.positionFromFen(startFen || SFAnalysis.START_FEN);
    var isCustom = pos.fen !== SFAnalysis.START_FEN;
    var engineReason = SFAnalysis.stockfishSupportError ? SFAnalysis.stockfishSupportError(pos.board) : null;
    var rec = {
      id: "scratch-" + (++scratchSeq),
      isScratch: true,
      engineUnsupportedReason: engineReason,
      startFen: isCustom ? pos.fen : null,
      headers: { Event: title || (isCustom ? "From position" : "Analysis board"), White: "White", Black: "Black" },
      moves: [],
      san: [],
      boards: [pos],
      grades: {},
      moveMeta: moveMeta || {},
      result: "*",
      variant: { slug: "classic", title: title || (isCustom ? "From position" : "Analysis board"), path: "/variants/classic/", supported: !engineReason }
    };
    if (SFAnalysis.isChess960(rec)) rec.variant = { slug: "chess960", title: "Chess960", path: "/variants/chess960/", supported: !engineReason, chess960: true };
    if (Array.isArray(preMoves)) {
      var curPos = pos;
      for (var i = 0; i < preMoves.length; i++) {
        curPos = SFAnalysis.stepPosition(curPos, preMoves[i]);
        rec.moves.push(preMoves[i]);
        rec.san.push(curPos.san);
        rec.boards.push(curPos);
      }
    }
    return rec;
  }
  // Which rules a board follows: a RULES slug, "chess960" or "standard". Variants
  // that only restrict the engine are analyzed as ordinary chess.
  function boardKind(record) {
    var rules = rulesOf(record);
    return rules ? rules.slug : SFAnalysis.isChess960(record) ? "chess960" : "standard";
  }
  function pageKind() { return boardKind({ variant: { slug: window.SHARPFISH_RULES || (window.SHARPFISH_VARIANT || {}).slug } }); }
  // Offers every kind of board this page has an engine for.
  function fillBoardRules() {
    var select = $("board-rules");
    Array.from(select.options).forEach(function (option) {
      var kind = option.value;
      if (!SFAnalysis.engineForRecord({ variant: { slug: kind === "standard" ? "classic" : kind } })) option.remove();
    });
    select.value = pageKind();
    select.onchange = function () { newBoard(select.value); };
  }
  function newBoard(kind) {
    openNewBoard(kind).catch(function (err) { if (err.name !== "AbortError") setError(err.message || "Could not open a new board."); });
  }
  async function openNewBoard(kind) {
    var rules = SFAnalysis.rulesFor(kind);
    if (kind === "chess960") { await openScratchBoard(SFAnalysis.chess960Start(Math.floor(Math.random() * 960)), "Chess960 board"); return; }
    if (!rules) { await openScratchBoard(SFAnalysis.START_FEN, "Analysis board"); return; }
    var epoch = state.epoch, startFen = rules.couriers ? SFAnalysis.courierStart() : null;
    var variant = { slug: rules.slug, title: rules.title, path: "/variants/" + rules.slug + "/", supported: true };
    var start = await sharedAnalyzer("varAnalyzer", { variant: variant }).position(startFen, []);
    if (epoch !== state.epoch) return; // another game was opened meanwhile
    if (state.editor) { state.editor = null; $("position-editor").hidden = true; }
    if (location.search) history.replaceState(null, "", location.pathname);
    await openRecord({ id: "scratch-" + (++scratchSeq), isScratch: true, startFen: startFen, variant: variant,
      headers: { Event: rules.title + " board", White: "White", Black: "Black" },
      moves: [], san: [], boards: [start], grades: {}, moveMeta: {}, result: "*" });
  }
  async function openScratchBoard(startFen, title, preMoves, targetPly, moveMeta) {
    if (state.editor) {
      state.editor = null;
      $("position-editor").hidden = true;
    }
    var rec = createScratchRecord(startFen, title, preMoves, moveMeta);
    if (location.search) history.replaceState(null, "", location.pathname);
    await openRecord(rec);
    if (Number.isFinite(targetPly) && targetPly > 0 && targetPly <= rec.moves.length) {
      goTo(targetPly);
    }
  }

  // ------------------------------------------------------------ Move Guide Book Modal
  function guideInfoFor(key) {
    var shared = window.SFAnalysis && SFAnalysis.GRADE_GUIDE && SFAnalysis.GRADE_GUIDE[key];
    if (shared) return shared;
    return { howToAcquire: GUIDE_TRIGGERS[key] || "", requirements: [], tip: "" };
  }
  function renderGradesGuide(highlightKey) {
    var body = $("guide-body"), metaMap = window.SFAnalysis && SFAnalysis.GRADE_META;
    if (!metaMap) return;
    var query = state.guideSearch.trim().toLowerCase();
    var styleFilter = state.guideStyle;
    var catFilter = state.guideCat;
    body.textContent = "";
    var totalShown = 0;

    CATEGORY_GROUPS.forEach(function (group) {
      if (catFilter !== "all" && group.id !== catFilter) return;
      var entries = SFAnalysis.ALL_LABELS.map(function (k) { return metaMap[k]; }).filter(function (m) {
        if (!m || m.category !== group.id) return false;
        if (styleFilter !== "all" && m.style !== styleFilter) return false;
        if (query) {
          var gInfo = guideInfoFor(m.key);
          var hay = (m.label + " " + m.key + " " + m.shortDesc + " " + (gInfo.howToAcquire || "") + " " + (gInfo.requirements || []).join(" ") + " " + (gInfo.tip || "") + " " + group.title).toLowerCase();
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
        var gInfo = guideInfoFor(m.key);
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

        if (gInfo.howToAcquire) {
          var acq = document.createElement("div"); acq.className = "guide-acquire-box";
          var acqLabel = document.createElement("span"); acqLabel.className = "guide-acquire-label"; acqLabel.textContent = "How to acquire";
          var trig = document.createElement("p"); trig.className = "guide-card-trigger"; trig.textContent = gInfo.howToAcquire;
          acq.append(acqLabel, trig);
          if (gInfo.requirements && gInfo.requirements.length) {
            var reqs = document.createElement("div"); reqs.className = "guide-reqs";
            gInfo.requirements.forEach(function (r) {
              var chip = document.createElement("span"); chip.className = "guide-req-chip"; chip.textContent = r;
              reqs.appendChild(chip);
            });
            acq.appendChild(reqs);
          }
          content.appendChild(acq);
        }
        if (gInfo.tip) {
          var tip = document.createElement("p"); tip.className = "guide-tip"; tip.textContent = "Tip: " + gInfo.tip;
          content.appendChild(tip);
        }
        if (gInfo.example && gInfo.example.fen) {
          var tryBtn = document.createElement("button");
          tryBtn.type = "button";
          tryBtn.className = "guide-try-btn";
          tryBtn.textContent = "Try example on board";
          tryBtn.title = gInfo.example.title || ("Load " + m.label + " example");
          tryBtn.onclick = function () {
            closeGradesGuide();
            var ex = gInfo.example;
            var targetPly = Number.isFinite(ex.targetIdx) ? ex.targetIdx + 1 : (ex.moves ? ex.moves.length : 0);
            openScratchBoard(ex.fen, m.label + " — " + (ex.title || "Example"), ex.moves || [], targetPly, ex.moveMeta || null);
          };
          content.appendChild(tryBtn);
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
      state.guideCat = "all";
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
    document.querySelectorAll(".guide-cat-filter").forEach(function (btn) {
      var active = btn.dataset.cat === state.guideCat;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  // ------------------------------------------------------------ Evaluation
  function engineReady() { return !!state.record && isSupported(state.record) && !!window.SFAnalysis && !state.puzzle && !state.editor; }
  function evalOn() { return engineReady() && $("eval-toggle").checked; }
  // "Top move" shares the eval search, so it also runs that search when the eval bar is off.
  function topMoveOn() { return state.topMove && engineReady(); }
  function searchOn() { return evalOn() || topMoveOn(); }
  function shownTopMove() {
    return topMoveOn() && state.topLine && isValidUci(state.topLine.move) ? state.topLine.move : null;
  }
  function setTopLine(e, record, ply, partial) {
    var pv = e && Array.isArray(e.pv) ? e.pv : [];
    state.topLine = { move: pv[0] || null, line: formatPvSan(record, ply, pv), score: e.scoreText || "", depth: e.depth || 0, partial: !!partial };
    drawShapes(); renderTopMove();
  }
  function renderTopMove(message) {
    var el = $("top-move-status"); if (!el) return;
    el.hidden = !topMoveOn();
    if (el.hidden) return;
    el.textContent = "";
    var t = state.topLine;
    if (message) { el.textContent = message; return; }
    if (!t) { el.textContent = "Finding Stockfish's top move…"; return; }
    if (!t.move) { el.textContent = t.score === "Checkmate" ? "Checkmate: no moves left." : "No legal moves."; return; }
    var moves = t.line.split(" ");
    el.append("Top move: ");
    var strong = document.createElement("strong"); strong.textContent = moves[0] || t.move; el.append(strong);
    el.append(" (" + t.score + (t.depth ? ", depth " + t.depth : "") + (t.partial ? "…" : "") + ")");
    if (moves.length > 1) el.append(" · line " + t.line);
  }
  function toggleTopMove() {
    state.topMove = !state.topMove;
    writeStorage(TOP_MOVE_KEY, state.topMove ? "1" : "0");
    if (state.topMove && !state.evalBusy && !state.topLine) scheduleEval(true);
    drawShapes(); renderTopMove(); renderControls();
  }
  function showEval(visible) { $("evalbar").classList.toggle("off", !visible); $("eval-readout").classList.toggle("off", !visible); }
  function stopEval() {
    clearTimeout(state.evalTimer); state.evalTimer = 0; state.evalToken++;
    if (state.evalBusy && state.evalAnalyzer) state.evalAnalyzer.cancel();
    state.evalBusy = false;
  }
  function scheduleEval(immediate) {
    stopEval();
    state.lines = null; state.linesPressed = false;
    state.topLine = null; drawShapes(); renderTopMove();
    showEval(evalOn());
    if (!searchOn()) { renderControls(); return; }
    $("eval-readout").classList.add("pending"); $("eval-label").textContent = "…"; $("eval-detail").textContent = "Evaluating";
    state.evalTimer = setTimeout(function () { state.evalTimer = 0; evaluatePosition(); }, immediate ? 0 : 60);
    renderControls();
  }
  function showEvaluation(e, partial) {
    var cp = e.cp == null ? (e.mateWinner === "w" ? 10000 : e.mateWinner === "b" ? -10000 : 0) : e.cp;
    var share = 1 / (1 + Math.exp(-0.00368208 * cp)); // same curve as the play page
    $("evalbar-white").style.height = (share * 100).toFixed(1) + "%";
    $("eval-label").textContent = e.scoreText || (cp / 100).toFixed(1);
    var lead = e.mate != null ? (e.mateWinner === "w" ? "White" : "Black") + (rulesOf(state.record) && !rulesOf(state.record).checks ? " wins" : " mates") : e.scoreText === "Draw" ? "Draw" : e.scoreText === "Checkmate" ? "Checkmate" : Math.abs(cp) < 35 ? "Equal" : (cp > 0 ? "White" : "Black") + " better";
    $("eval-detail").textContent = lead + (e.depth ? " · depth " + e.depth : "") + (partial ? "…" : "");
    $("eval-readout").classList.remove("pending");
    $("eval-readout").classList.toggle("black-better", cp < 0);
  }
  async function evaluatePosition() {
    if (!searchOn()) return;
    var token = ++state.evalToken, epoch = state.epoch, ply = state.ply, target = state.alternative ? state.alternative.record : state.record;
    var cur = activeNode();
    if (cur) {
      var built = buildNodeRecord(cur);
      target = built.record; ply = built.evalPly;
    }
    var evalAnalyzer = sharedAnalyzer("evalAnalyzer", state.record);
    state.evalBusy = true; renderControls();
    try {
      var base = SFAnalysis.snapshotAnalysis(target) ? await evalAnalyzer.recordPosition(target, ply) : target.boards[ply];
      if (token !== state.evalToken || epoch !== state.epoch) return;
      var live = function (e) {
        if (token !== state.evalToken || epoch !== state.epoch) return;
        showEvaluation(e, true); setTopLine(e, target, ply, true);
        if (e.complete) showLines(e, base);
      };
      var e = await evalAnalyzer.evaluate(target, ply, { movetime: analysisTime(), multiPV: Math.max(1, lineCount()), onProgress: live });
      if (token !== state.evalToken || epoch !== state.epoch) return;
      showEvaluation(e, false); setTopLine(e, target, ply, false); showLines(e, base);
    } catch (err) {
      if (token === state.evalToken && epoch === state.epoch && err.name !== "AbortError") {
        $("eval-label").textContent = "—"; $("eval-detail").textContent = "Unavailable";
        $("eval-readout").classList.remove("pending"); $("eval-readout").title = err.message;
        $("evalbar").classList.add("off");
        state.lines = { rows: [], note: "Unavailable for this position" }; renderLines();
        renderTopMove("Top move unavailable for this position.");
        if (err.name !== "AnalysisUnavailableError") setError("Evaluation could not finish: " + err.message);
      }
    } finally {
      if (token === state.evalToken) { state.evalBusy = false; renderControls(); }
    }
  }

  // ------------------------------------------------------------ Engine lines
  // The eval bar's own search, shown as its best few moves with their
  // continuations. Clicking a move plays the line up to it as a variation.
  var LINE_PLIES = 12;
  function lineCount() { return Number($("lines-count").value); }
  function linesOn() { return evalOn() && !state.trapPreview && !state.trapPending; }
  function lineMoves(base, pv) {
    var rules = rulesOf(state.record), pos = base, out = [], fen = String(base.fen || "").split(" "), number = +fen[5] || 1;
    for (var i = 0; i < Math.min(LINE_PLIES, pv.length) && isValidUci(pv[i]); i++) {
      var san, next;
      try {
        if (!rules) { next = SFAnalysis.stepPosition(pos, pv[i]); san = next.san; }
        else {
          san = SFAnalysis.formatSan(pos, pv[i]);
          var turn = pos.turn === "w" ? "b" : "w", board = SFAnalysis.applyBoard(pos.board, pv[i], pos.turn, rules);
          if (!board) break;
          // Only used to tell apart two pieces that reach the same square.
          next = { board: board, turn: turn, rules: pos.rules, legal: SFAnalysis.generateLegalMoves(board, turn, "-", "-") };
          if (rules.guilt) {
            Object.assign(next, SFAnalysis.guiltAfter(pos, pv[i]));
            next.legal = next.legal.filter(function (m) { return !next.board[m.slice(2, 4)] || next.guilty.indexOf(m.slice(0, 2)) < 0; });
          }
        }
      } catch (_) { break; }
      out.push({ uci: pv[i], san: san, number: pos.turn === "w" ? number + "." : i ? "" : number + "…" });
      if (pos.turn === "b") number++;
      pos = next;
    }
    return out;
  }
  function showLines(e, base) {
    state.lines = {
      depth: e.depth, note: e.alternatives.length ? "" : e.scoreText,
      rows: e.alternatives.slice(0, lineCount()).map(function (line) {
        var black = line.mate != null ? line.mateWinner === "b" : line.cp < 0;
        return { black: black, moves: lineMoves(base, line.pv),
          score: line.mate != null ? (black ? "−M" : "M") + Math.abs(line.mate) : (line.cp >= 0 ? "+" : "") + (line.cp / 100).toFixed(2) };
      }).filter(function (row) { return row.moves.length; })
    };
    renderLines(); drawShapes();
  }
  function renderLines() {
    var card = $("engine-lines"), list = $("lines-list"), count = lineCount(), shown = state.lines;
    card.hidden = !linesOn();
    card.dataset.count = count;
    list.style.setProperty("--rows", count);
    if (state.linesPressed) return; // replacing a pressed button would lose its click
    $("lines-depth").textContent = count && shown && shown.depth ? "depth " + shown.depth : "";
    if (card.hidden || !count) { list.textContent = ""; list.dataset.key = ""; return; }
    var html = shown && shown.rows.length ? shown.rows.map(function (row, r) {
      return '<li class="line-row" data-line="' + r + '"><span class="line-score' + (row.black ? " black" : "") + '">' + row.score + '</span><span class="line-moves">' +
        row.moves.map(function (m, i) {
          return '<button type="button" class="line-move" data-move="' + i + '" title="Play the line up to here">' + (m.number ? '<span class="line-num">' + m.number + "</span>" : "") + escapeAttr(m.san) + "</button>";
        }).join("") + "</span></li>";
    }).join("") : '<li class="lines-empty">' + escapeAttr(shown ? shown.note : "Thinking…") + "</li>";
    if (list.dataset.key === html) return;
    var focus = document.activeElement, at = list.contains(focus) && focus.closest(".line-row") ? [focus.closest(".line-row").dataset.line, focus.dataset.move] : null;
    list.innerHTML = html; list.dataset.key = html;
    // Each line keeps to one row: drop the moves that wrapped out of sight.
    list.querySelectorAll(".line-moves").forEach(function (el) {
      Array.from(el.children).filter(function (b) { return b.offsetTop > el.children[0].offsetTop; }).forEach(function (b) { b.remove(); });
    });
    var again = at && list.querySelector('[data-line="' + at[0] + '"] [data-move="' + at[1] + '"]');
    if (again) again.focus({ preventScroll: true });
  }
  async function playLine(row, last) {
    var line = state.lines && state.lines.rows[row], epoch = state.epoch;
    if (!line || !canInteractiveMove()) return;
    var moves = line.moves.slice(0, last + 1);
    try {
      for (var i = 0; i < moves.length; i++) {
        var before = interactiveSnap();
        state.quiet = i < moves.length - 1; // one sound for the whole line
        await playVarMove(moves[i].uci);
        if (epoch !== state.epoch || interactiveSnap() === before) return;
      }
    } finally { state.quiet = false; }
  }
  (function () {
    var list = $("lines-list");
    function hover(row) { if (row !== state.linesHover) { state.linesHover = row; drawShapes(); } }
    function rowOf(e) { var el = e.target.closest(".line-row"); return el ? Number(el.dataset.line) : null; }
    list.addEventListener("pointerover", function (e) { hover(rowOf(e)); });
    list.addEventListener("pointerleave", function () { hover(null); });
    list.addEventListener("focusin", function (e) { hover(rowOf(e)); });
    list.addEventListener("focusout", function (e) { if (!list.contains(e.relatedTarget)) hover(null); });
    list.addEventListener("pointerdown", function () { state.linesPressed = true; });
    ["pointerup", "pointercancel"].forEach(function (type) {
      window.addEventListener(type, function () {
        if (state.linesPressed) setTimeout(function () { state.linesPressed = false; renderLines(); }, 0); // after the click
      });
    });
    list.addEventListener("click", function (e) {
      var move = e.target.closest(".line-move");
      if (move) playLine(rowOf(e), Number(move.dataset.move));
    });
    var saved = readStorage(LINES_KEY, "3");
    if (["0", "1", "2", "3"].includes(saved)) $("lines-count").value = saved;
    $("lines-count").onchange = function () { writeStorage(LINES_KEY, this.value); scheduleEval(true); };
  })();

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
    if (!inVariation() && index === state.ply - 1) {
      updateOverlay(true); // never rebuilds squares
      drawTacticalArrows();
      var g = shownGrade(index);
      if (g && window.SFSound && typeof SFSound.playGrade === "function") SFSound.playGrade(gradeKey(g));
    }
  }
  async function gradeAll() {
    stopGrading(false);
    var rec = state.record;
    if (!rec || !rec.moves.length || !$("grade-toggle").checked || !isSupported(rec) || !window.SFAnalysis) { renderControls(); return; }
    var token = state.gradeToken, epoch = state.epoch, special = specialOn(), movetime = analysisTime();
    var analyzer = SFAnalysis.createAnalyzer(rec);
    state.gradeAnalyzer = analyzer; state.grading = true; renderControls();
    function current() { return token === state.gradeToken && epoch === state.epoch && state.record === rec && special === specialOn() && movetime === analysisTime() && $("grade-toggle").checked; }
    var done = false;
    try {
      for (var i = 0; i < rec.moves.length; i++) {
        if (!current()) break;
        if (currentGrade(rec, i, rec.grades && rec.grades[i])) continue;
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
              moveMeta: meta,
              maia: maiaProvider()
            });
            break;
          } catch (err) {
            if (!current() || attempt === 1) throw err;
            analyzer.dispose(); analyzer = SFAnalysis.createAnalyzer(rec);
            state.gradeAnalyzer = analyzer;
            $("progress").textContent = "Retrying move " + (i + 1) + " / " + rec.moves.length + "…";
          }
        }
        if (!current()) break; // a stale setting or game must not overwrite the active one
        rec.grades = rec.grades || {}; rec.grades[i] = grade; rec.updatedAt = Date.now();
        onGradeChanged(i);
        if (!rec.isScratch) {
          var patch = {}; patch[i] = grade;
          try { await SFHistory.updateGrades(rec.id, rec.revision, patch); } catch (_) { $("progress").textContent = "Grade ready; local saving failed."; }
        }
      }
      done = current();
      if (done) {
        var unavailable = Object.keys(rec.grades || {}).filter(function (i) { return validGrade(rec, +i, rec.grades[i]) && rec.grades[i].unavailable; }).length;
        $("progress").textContent = unavailable ? (rec.moves.length - unavailable) + " moves graded; " + unavailable + " unavailable" + (rulesOf(rec) ? "." : " in ordinary chess.") : rec.moves.length ? "All " + rec.moves.length + " moves graded." : "";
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
  function legacyVariationSummary() {
    var refNode = activeNode() || (state.lastActiveNodeId != null ? state.nodeById[state.lastActiveNodeId] : null) || firstTreeNode();
    if (!refNode) return null;
    var path = nodePath(refNode);
    var root = path[0];
    var cursor = inVariation() ? path.length : 0;
    var spine = path.slice();
    var tail = refNode;
    while (tail.children && tail.children.length) {
      tail = tail.children[0];
      spine.push(tail);
    }
    return {
      branchPly: root.parentPly,
      moves: spine.map(function (n) { return n.uci; }),
      san: spine.map(function (n) { return n.san; }),
      cursor: cursor,
      active: inVariation(),
      grades: spine.map(function (n) { var g = n.displayGrade || n.grade; return g ? gradeKey(g) : null; })
    };
  }
  window.SFReviewHooks = {
    setGrade: SFReviewSetGrade,
    displayGrade: function (index) { return state.displayGrades && state.displayGrades[index] || null; },
    storedGrade: function (index) { return state.record && state.record.grades && state.record.grades[index] || null; },
    insights: function () { return state.insights; },
    puzzle: function () { return state.puzzle ? { idx: state.puzzle.idx, count: state.puzzle.list.length, solved: state.puzzle.solved } : null; },
    openGuide: openGradesGuide,
    openEditor: enterEditorMode,
    state: function () {
      return {
        ply: state.ply, flipped: state.flipped, shapes: state.shapes.slice(), grading: state.grading,
        style: currentStyle(), targetElo: currentTargetElo(), gradeFx: gradeFxOn(),
        trapPreview: !!state.trapPreview, puzzleActive: !!state.puzzle,
        topMove: shownTopMove(), topLine: state.topLine ? Object.assign({}, state.topLine) : null,
        editorActive: !!state.editor,
        isScratch: !!(state.record && state.record.isScratch),
        startFen: state.record && state.record.startFen || null,
        moveCount: moveCount(),
        branchCount: totalBranchCount(),
        activeNodeId: state.activeNodeId,
        variation: legacyVariationSummary()
      };
    }
  };

  // ------------------------------------------------------------ Games
  async function openRecord(record) {
    if (window.SFSound) SFSound.stop();
    state.epoch++; stopGrading(false); stopEval(); clearAlternative(); clearTrapPreview(); clearVariation();
    if (state.puzzle) { state.puzzle = null; $("puzzle-banner").hidden = true; }
    if (state.editor) { state.editor = null; $("position-editor").hidden = true; }
    state.record = record; state.ply = 0; state.shapes = []; state.drawing = null; setError("");
    var supported = isSupported(record);
    $("grade-toggle").checked = $("eval-toggle").checked = supported; // supported games start analyzed
    $("progress").textContent = "";
    recomputeDisplayGrades();
    render(); $("moves").scrollTop = 0;
    if (typeof window.scrollTo === "function") window.scrollTo(0, 0);
    if (!supported) {
      showEval(false);
      var rules = rulesOf(record);
      setError(record.engineUnsupportedReason || (rules ? "The " + rules.title + " engine is not available on this page. Replay is available." : window.STOCK_ENGINE_FILE ? "This variant has no ordinary-chess analysis adapter yet. Replay is available." : "The stock Stockfish analysis engine is unavailable. Replay is available."));
      return;
    }
    if (record.moves && record.moves.length) gradeAll();
    scheduleEval(true);
  }
  var importToken = 0;
  async function importPgn(text) {
    if (!window.SFAnalysis || !SFAnalysis.Analyzer) throw new Error("Analysis engine is unavailable.");
    var slug = SFAnalysis.parsePgn(text).variant, source = { variant: { slug: slug || "classic" } };
    if (!SFAnalysis.engineForRecord(source)) throw new Error(slug ? "The " + (rulesOf(source) || { title: "stock" }).title + " engine is not available on this page." : "Analysis engine is unavailable.");
    var token = ++importToken, analyzer = SFAnalysis.createAnalyzer(source);
    $("progress").textContent = "Reading PGN…";
    try {
      var rec = await analyzer.replay(text); // the displayed game stays until this validates
      if (token !== importToken) return;
      rec.id = SFHistory.newId(); rec.createdAt = Date.now(); rec.updatedAt = rec.createdAt; rec.revision = 1; rec.grades = {};
      if (!slug) rec.variant = { slug: "classic", title: "Standard chess PGN", path: "/variants/classic/", supported: true };
      await SFHistory.save(rec);
      await refreshHistory();
      history.replaceState(null, "", "?game=" + encodeURIComponent(rec.id));
      await openRecord(rec);
      if (!state.grading) $("progress").textContent = "Game saved locally.";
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
  function formatBranchPgn(rootNode, initial, offset) {
    var parts = [];
    var cur = rootNode;
    var first = true;
    while (cur) {
      var zeroPly = cur.absPly - 1;
      var black = (zeroPly + offset) % 2;
      if (!black || first) parts.push((initial.fullmove + Math.floor((zeroPly + offset) / 2)) + (black ? "..." : "."));
      parts.push(cur.san || cur.uci);
      if (cur.children.length > 1) {
        for (var ci = 1; ci < cur.children.length; ci++) {
          parts.push("(" + formatBranchPgn(cur.children[ci], initial, offset) + ")");
        }
      }
      cur = cur.children[0] || null;
      first = false;
    }
    return parts.join(" ");
  }
  function pgnText() {
    if (!state.record) return "";
    var rec = state.record, headers = Object.assign({}, rec.headers || {}, window.SFPlayerMeta ? SFPlayerMeta.exportHeaders(rec) : {}), out = "";
    if (SFAnalysis.snapshotAnalysis(rec)) headers.Variant = rec.variant.slug;
    if (rulesOf(rec)) headers.Variant = rulesOf(rec).pgn || rulesOf(rec).title;
    if (SFAnalysis.isChess960(rec)) headers.Variant = "Chess960";
    if (SFAnalysis.startFenOf(rec)) { headers.SetUp = "1"; headers.FEN = SFAnalysis.startFenOf(rec); }
    Object.keys(headers).forEach(function (key) { if (headers[key] != null) out += "[" + key + " " + JSON.stringify(String(headers[key])) + "]\n"; });
    if (out) out += "\n";
    var initial = SFAnalysis.startOf(rec), offset = initial.turn === "b" ? 1 : 0;
    if (hasBranchesAt(0)) {
      state.mainBranches[0].forEach(function (root) { out += "(" + formatBranchPgn(root, initial, offset) + ") "; });
    }
    (rec.san || []).forEach(function (move, i) {
      var black = (i + offset) % 2;
      if (!black || i === 0 || hasBranchesAt(i)) out += (initial.fullmove + Math.floor((i + offset) / 2)) + (black ? "... " : ". ");
      out += move + " ";
      if (hasBranchesAt(i + 1)) {
        state.mainBranches[i + 1].forEach(function (root) { out += "(" + formatBranchPgn(root, initial, offset) + ") "; });
      }
    });
    return (out + (rec.result || "*")).trim();
  }

  // ------------------------------------------------------------ Human trap model (Maia 3)
  function maiaStatusText(st) {
    if (!st.enabled) return "";
    if (!st.supported) return "Not supported in this browser; grading uses Stockfish only.";
    if (st.state === "loading") {
      if (!st.total) return "Loading human model…";
      return "Downloading human model… " + Math.round(100 * st.loaded / st.total) + "% of " + (st.total / 1048576).toFixed(1) + " MB";
    }
    if (st.state === "ready") return st.cached ? "Human model ready (cached)." : "Human model ready (downloaded and cached).";
    if (st.state === "failed") return "Human model unavailable (" + (st.error || "error") + "); grading uses Stockfish only.";
    return "Human model will load when grading starts.";
  }
  function bindMaiaToggle() {
    var toggle = $("maia-toggle"), badge = $("maia-status");
    if (!toggle || !window.SFMaiaClient) { if (toggle) toggle.closest("label").hidden = true; return; }
    toggle.checked = SFMaiaClient.enabled();
    var wasReady = false;
    function show(st) {
      var text = maiaStatusText(st);
      badge.hidden = !text; badge.textContent = text;
      badge.dataset.state = st.state;
      var ready = st.state === "ready" && st.enabled;
      if (ready && !wasReady && $("grade-toggle").checked) { gradeAll(); gradeVariation(); } // upgrade Stockfish-only grades
      wasReady = ready;
    }
    SFMaiaClient.onStatus(show);
    show(SFMaiaClient.status());
    toggle.onchange = function () {
      SFMaiaClient.setEnabled(this.checked);
      if (!this.checked) renderControls();
    };
    if (SFMaiaClient.enabled() && $("grade-toggle").checked) SFMaiaClient.load();
  }
  $("grade-toggle").addEventListener("change", function () {
    if (this.checked && window.SFMaiaClient && SFMaiaClient.enabled()) SFMaiaClient.load();
  });

  // ------------------------------------------------------------ Controls & Preferences
  if (window.SFSound) SFSound.bindToggle($("sound-toggle"));
  $("special-toggle").checked = readStorage(SPECIAL_KEY, "1") !== "0";
  bindMaiaToggle();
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
    state.varGradeToken++;
    if (state.varGradeAnalyzer) { state.varGradeAnalyzer.dispose(); state.varGradeAnalyzer = null; }
    allBranchNodes().forEach(function (n) { n.grade = null; n.displayGrade = null; });
    recomputeDisplayGrades(); render();
    if ($("grade-toggle").checked) { gradeAll(); gradeVariation(); }
    scheduleEval(true);
  };
  $("analyze").onclick = async function () { setError(""); try { await importPgn($("pgn-input").value); } catch (e) { setError(e.message || "Could not read PGN."); $("progress").textContent = ""; } };
  $("pgn-file").onchange = function () { var file = this.files[0]; if (!file) return; var reader = new FileReader(); reader.onload = function () { $("pgn-input").value = reader.result; }; reader.readAsText(file); };
  $("grade-toggle").onchange = function () {
    var wasPreview = !!state.alternative || !!state.trapPreview;
    clearAlternative(); clearTrapPreview();
    if (state.puzzle && !this.checked) exitPuzzle();
    if (wasPreview) scheduleEval();
    if (this.checked) { recomputeDisplayGrades(); render(); gradeAll(); gradeVariation(); }
    else { stopGrading(false); $("progress").textContent = "Grading off."; render(); }
  };
  $("special-toggle").onchange = function () {
    var wasPreview = !!state.alternative || !!state.trapPreview;
    clearAlternative(); clearTrapPreview();
    if (wasPreview) scheduleEval();
    writeStorage(SPECIAL_KEY, this.checked ? "1" : "0");
    stopGrading(false); // the in-flight grade used the old setting
    state.varGradeToken++;
    if (state.varGradeAnalyzer) { state.varGradeAnalyzer.dispose(); state.varGradeAnalyzer = null; }
    allBranchNodes().forEach(function (n) { n.grade = null; n.displayGrade = null; });
    recomputeDisplayGrades(); render();
    if ($("grade-toggle").checked) { gradeAll(); gradeVariation(); }
  };
  $("eval-toggle").onchange = function () { scheduleEval(true); };
  $("cancel").onclick = function () {
    if (state.grading || state.evalBusy || state.evalTimer) {
      var wasGrading = state.grading; stopEval(); $("eval-label").textContent = "–"; $("eval-detail").textContent = "Stopped";
      if (!state.lines) state.lines = { rows: [], note: "Stopped" };
      if (wasGrading) { stopGrading(true); $("progress").textContent = "Grading stopped."; }
      renderControls();
    } else gradeAll();
  };
  $("first").onclick = function () { stepNav(-Infinity); };
  $("prev").onclick = function () { stepNav(-1); };
  $("next").onclick = function () { stepNav(1); };
  $("last").onclick = function () { stepNav(Infinity); };
  $("flip").onclick = function () { state.flipped = !state.flipped; render(); };
  fillBoardRules();
  $("new-board").onclick = function () { newBoard($("board-rules").value); };
  $("setup-position").onclick = function () { if (state.editor) exitEditorMode(); else enterEditorMode(); };
  $("alternative-move").onclick = toggleAlternative;
  $("trap-move").onclick = toggleTrapPreview;
  $("top-move").onclick = toggleTopMove;

  // Board Editor ("From position") controls
  $("editor-start").onclick = function () { loadFenIntoEditor(SFAnalysis.START_FEN, false); };
  $("editor-kings").onclick = function () { loadFenIntoEditor("4k3/8/8/8/8/8/8/4K3 w - - 0 1", false); };
  $("editor-clear").onclick = function () {
    if (!state.editor) return;
    state.editor.board = {}; state.editor.turn = "w"; state.editor.castling = "-"; state.editor.ep = "-";
    syncEditorUi(false);
  };
  $("editor-turn").onchange = function () {
    if (!state.editor) return;
    state.editor.turn = this.value === "b" ? "b" : "w";
    syncEditorUi(false);
  };
  ["K", "Q", "k", "q"].forEach(function (ch) {
    $("ed-castle-" + ch).onchange = function () {
      if (!state.editor) return;
      state.editor.castling = editorCastlingString();
      syncEditorUi(false);
    };
  });
  $("editor-ep").onchange = function () {
    if (!state.editor) return;
    state.editor.ep = this.value || "-";
    syncEditorUi(false);
  };
  $("editor-fen").addEventListener("input", function () {
    loadFenIntoEditor(this.value, true);
  });
  $("editor-copy-fen").onclick = function () {
    if (navigator.clipboard) navigator.clipboard.writeText($("editor-fen").value);
  };
  $("editor-apply").onclick = function () {
    if (!state.editor || !state.editor.valid) return;
    var fen = editorRawFen(state.editor);
    openScratchBoard(fen, "From position");
  };
  $("editor-cancel").onclick = exitEditorMode;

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
      renderPuzzleBanner("Hint: " + engineName(state.record) + " recommends " + san + ".");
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
  if ($("header-guide-btn") && $("header-guide-btn").tagName === "BUTTON") {
    $("header-guide-btn").onclick = function () { openGradesGuide(); };
  }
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
  document.querySelectorAll(".guide-cat-filter").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.guideCat = this.dataset.cat || "all";
      syncGuideFilterButtons();
      renderGradesGuide(null);
    });
  });

  bindMoveMenu();
  $("refresh-history").onclick = refreshHistory;
  $("copy").onclick = function () { navigator.clipboard && navigator.clipboard.writeText(pgnText()); };
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !$("grades-guide-modal").hidden) { e.preventDefault(); closeGradesGuide(); return; }
    if (!$("grades-guide-modal").hidden) return;
    if (e.key === "Escape" && state.editor) { e.preventDefault(); exitEditorMode(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && state.undo && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) { e.preventDefault(); undoDelete(); return; }
    if (e.altKey || e.ctrlKey || e.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.key === "f" || e.key === "F") { $("flip").click(); return; }
    if ((e.key === "t" || e.key === "T") && !$("top-move").disabled) { toggleTopMove(); return; }
    if (state.puzzle || state.editor) return;
    if ((e.key === "Delete" || e.key === "Backspace") && !e.repeat) {
      var doomed = currentMoveTarget();
      if (doomed) { e.preventDefault(); deleteFrom(doomed); }
      return;
    }
    var step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -Infinity, ArrowDown: Infinity, Home: -Infinity, End: Infinity }[e.key];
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
    try {
      await refreshHistory();
      var params = new URLSearchParams(location.search);
      var id = params.get("game");
      var fenParam = params.get("fen");
      if (id) {
        var rec = await SFHistory.get(id);
        if (rec) { await openRecord(rec); return; }
        setError("That saved game is no longer in local history.");
      } else if (fenParam) {
        try {
          var movesParam = params.get("moves") ? params.get("moves").split(/[\s,]+/).filter(Boolean) : [];
          var titleParam = params.get("title") || "From position";
          var plyParam = params.get("ply") != null ? Number(params.get("ply")) : movesParam.length;
          var customRec = createScratchRecord(fenParam, titleParam, movesParam);
          var metaParam = params.get("moveMeta");
          if (metaParam) {
            try { customRec.moveMeta = JSON.parse(metaParam); } catch (_) {}
          }
          await openRecord(customRec);
          if (Number.isFinite(plyParam) && plyParam > 0 && plyParam <= customRec.moves.length) goTo(plyParam);
          return;
        } catch (err) {
          setError("Invalid FEN parameter: " + (err.message || err));
        }
      }
      // Start with a fresh playable board at the starting position (user can play both sides immediately!)
      if (pageKind() !== "standard") await openNewBoard(pageKind());
      else await openRecord(createScratchRecord(SFAnalysis.START_FEN, "Analysis board"));
    } catch (e) {
      render();
      setError(e.message || "History is unavailable.");
    }
  }());
}());
