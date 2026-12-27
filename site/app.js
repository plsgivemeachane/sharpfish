// Play against the engine built by ./make-web.sh.
//
// The engine is the single source of truth for the rules: after every move the
// page asks it for the position ("d") and the legal moves ("go perft 1"). So if
// a fork changes the rules in src/variant/config.h, this board follows them
// with no JavaScript changes.
"use strict";

var BADGE_ROOT = (window.SHARPFISH_VARIANT || {}).badgePath || "badges/";
var GRADE_FX_KEY = "sharpfish.gradeFx";

function escHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function gradeKeyOf(grade) {
  if (!grade) return "";
  if (grade.key) return String(grade.key).toLowerCase();
  var label = String(grade.label || grade.objectiveLabel || "").trim();
  if (window.SFAnalysis && window.SFAnalysis.GRADE_META) {
    var keys = Object.keys(window.SFAnalysis.GRADE_META);
    for (var i = 0; i < keys.length; i++) {
      if (window.SFAnalysis.GRADE_META[keys[i]].label === label) return keys[i];
    }
  }
  return label.toLowerCase().replace(/[^a-z]+/g, "_").replace(/^_|_$/g, "");
}
function gradeTitleOf(grade) {
  if (!grade) return "";
  var label = grade.label || grade.objectiveLabel || "";
  return label + (grade.explanation ? " — " + grade.explanation : "");
}
function outcomeClassOf(outcome) {
  if (outcome === "Sprung!") return "outcome-sprung";
  if (outcome === "Got away with it") return "outcome-escaped";
  if (outcome === "Punished") return "outcome-punished";
  if (outcome === "Sidestepped") return "outcome-sidestepped";
  if (outcome === "Missed punishment") return "outcome-missed";
  return "";
}
function readGradeFx() {
  try {
    var v = localStorage.getItem(GRADE_FX_KEY);
    return v !== "false" && v !== "0";
  } catch (_) { return true; }
}
function writeGradeFx(value) {
  try { localStorage.setItem(GRADE_FX_KEY, value ? "true" : "false"); } catch (_) {}
}

// ---------------------------------------------------------------- Engine
// Avatar next to your name: a drawn person. The engine's avatar comes from
// the chosen bot (bots.js); Stockfish's is the official logo
// (stockfishchess.org, GPLv3).
var YOU_AVATAR = '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="16" fill="#2f7fd8"/>' +
       '<circle cx="16" cy="12.5" r="5.5" fill="#e8f2ff"/>' +
       '<path d="M6 27.5c1.6-5.2 5.4-8 10-8s8.4 2.8 10 8a16 16 0 0 1-20 0z" fill="#e8f2ff"/></svg>';
var tagState = new WeakMap();
function setTag(el, who, engineName, selectedBot) {
  var displayBot = selectedBot || bot;
  var name = who === "you" ? "You" : displayBot.id === "stockfish" ? engineName : displayBot.name;
  var rating = who === "you" ? "" : botRating(displayBot);
  var key = who + name + rating + displayBot.avatar;
  if (tagState.get(el) === key) return; // skip rebuilding on every render
  tagState.set(el, key);
  var avatarClass = who === "you" ? "avatar-you" : displayBot.id === "stockfish" ? "avatar-engine" : "avatar-bot";
  el.innerHTML = '<span class="avatar ' + avatarClass + '"></span><span class="tag-name"></span>' +
    '<span class="tag-rating"></span><span class="tag-material"></span>';
  if (who === "you") el.firstChild.innerHTML = YOU_AVATAR;
  else el.firstChild.appendChild(avatarImg(displayBot));
  el.children[1].textContent = name;
  el.children[2].textContent = rating ? "(" + rating + ")" : "";
}

function renderMaterial(board, flipped) {
  if (!window.SFAnalysis || !SFAnalysis.materialSummary) return;
  var startBoard = game.boards && game.boards[0] && game.boards[0].board || null;
  var mat = SFAnalysis.materialSummary(board, startBoard);
  function fill(tagId, side) {
    var host = $(tagId);
    if (!host) return;
    var el = host.querySelector(".tag-material");
    if (!el) return;
    var caps = mat.captured[side] || [], adv = mat.advantage[side] || 0;
    var key = caps.join("") + "|" + adv;
    if (el.dataset.matKey === key) return;
    el.dataset.matKey = key;
    if (!caps.length && !adv) { el.innerHTML = ""; el.removeAttribute("aria-label"); return; }
    var html = "", prev = null;
    for (var i = 0; i < caps.length; i++) {
      var pc = caps[i], type = pc.toUpperCase();
      if (type !== prev) {
        if (prev !== null) html += "</span>";
        html += '<span class="mat-group">';
        prev = type;
      }
      html += '<img class="mat-piece" src="' + pieceImg(pc) + '" alt="" aria-hidden="true">';
    }
    if (prev !== null) html += "</span>";
    if (adv > 0) html += '<span class="mat-diff">+' + adv + "</span>";
    el.innerHTML = html;
    el.setAttribute("aria-label", (adv > 0 ? "Up " + adv + " material" : "Material even"));
  }
  fill("tag-top", flipped ? "w" : "b");
  fill("tag-bottom", flipped ? "b" : "w");
}

function avatarImg(b) {
  var img = document.createElement("img");
  img.src = b.avatar;
  img.alt = "";
  return img;
}

// Small wrapper around the Web Worker. Requests run one at a time; each one
// sends some UCI commands and collects output lines until a "done" line.
function Engine(file) {
  var self = this;
  var listeners = [];
  this.worker = new Worker(file);
  this.worker.onmessage = function (e) {
    String(e.data).split("\n").forEach(function (line) {
      listeners.slice().forEach(function (fn) { fn(line); });
    });
  };
  this.queue = Promise.resolve();

  this.request = function (commands, isDone, onLine) {
    var job = self.queue.then(function () {
      return new Promise(function (resolve) {
        var lines = [];
        function listen(line) {
          lines.push(line);
          if (onLine) onLine(line);
          if (isDone(line)) {
            listeners.splice(listeners.indexOf(listen), 1);
            resolve(lines);
          }
        }
        listeners.push(listen);
        commands.forEach(function (c) { self.worker.postMessage(c); });
      });
    });
    self.queue = job.catch(function () {});
    return job;
  };

  // Sent straight away (not queued) so it can interrupt a search.
  this.stop = function () { self.worker.postMessage("stop"); };
}

// ---------------------------------------------------------------- Helpers
var FILES = "abcdefgh";
var PIECE_NAMES = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };

function pieceImg(p) { // p is a FEN letter, e.g. "N" or "q"
  var color = p === p.toUpperCase() ? "w" : "b";
  return "pieces/" + color + p.toUpperCase() + ".svg";
}

function parseBoard(fen) { // -> { e4: "P", ... }
  var board = {};
  fen.split(" ")[0].split("/").forEach(function (row, i) {
    var file = 0;
    for (var ch of row) {
      if (/\d/.test(ch)) file += Number(ch);
      else board[FILES[file++] + (8 - i)] = ch;
    }
  });
  return board;
}

function isWhite(p) { return p && p === p.toUpperCase(); }

// Standard algebraic notation for a UCI move, using the board and the legal
// moves before the move. "+"/"#" are added later, once the engine reports
// whether the new position is check or mate.
function toSan(pos, uci) {
  if (pos.state) return LLMRules.san(pos.state, uci, pos.legal);
  var from = uci.slice(0, 2), to = uci.slice(2, 4), promo = uci[4];
  var piece = pos.board[from];
  var type = piece.toUpperCase();
  var dx = FILES.indexOf(to[0]) - FILES.indexOf(from[0]);

  if (type === "K" && Math.abs(dx) === 2) return dx > 0 ? "O-O" : "O-O-O";

  var capture = !!pos.board[to] || (type === "P" && dx !== 0);
  if (type === "P") {
    return (capture ? from[0] + "x" : "") + to + (promo ? "=" + promo.toUpperCase() : "");
  }

  var san = type;
  var rivals = pos.legal.filter(function (m) {
    return m !== uci && m.slice(2, 4) === to && pos.board[m.slice(0, 2)] === piece;
  }).map(function (m) { return m.slice(0, 2); });
  if (rivals.length) {
    var sameFile = rivals.some(function (s) { return s[0] === from[0]; });
    var sameRank = rivals.some(function (s) { return s[1] === from[1]; });
    san += !sameFile ? from[0] : !sameRank ? from[1] : from;
  }
  return san + (capture ? "x" : "") + to;
}

function insufficientMaterial(board) {
  var others = Object.values(board).filter(function (p) { return p.toUpperCase() !== "K"; });
  return others.length === 0 || (others.length === 1 && /[nbNB]/.test(others[0]));
}

// ---------------------------------------------------------------- State
var engine;
var engineName = "Stockfish";
var game = {
  moves: [],        // UCI moves from the start position
  san: [],          // matching SAN strings
  moveMeta: [],     // per-ply timing & premove metadata: { movetimeMs, clockRemainingMs, wasPremove }
  repKeys: [],      // position keys, for threefold repetition
  playerColor: "w",
  flipped: false,
  over: null,       // result text when the game has ended
  boards: [],       // snapshot after each ply (0 = start): { board, lastMove, turn, inCheck }
  view: null,       // ply being reviewed, or null for the live position
  token: 0,         // bumped on new game / take back to ignore stale engine replies
  historyId: null,
  historyRevision: 0,
  grades: {}
};
var pos = null;     // { fen, board, turn, legal: [uci], inCheck }
var selected = null;
var thinking = false;
var premoves = []; // queued UCI moves, checked against engine legality one at a time
var spellMode = null;  // ExoChess: the trick or spell armed from the Exotic moves card
var infoKind = null;   // ExoChess: the trick or spell the card is explaining
var spellPiece = null; // piece chosen for Sky-Drop (N/P) or Monster Reborn (Q/R)
var turnStartedAt = 0;
var gradeFxEnabled = readGradeFx();
var pendingFxPopPly = null;
var playedGradeAudio = Object.create(null);

var $ = function (id) { return document.getElementById(id); };
var boardEl = $("board");

function variantInfo() {
  var v = window.SHARPFISH_VARIANT || {};
  return { slug: v.slug || window.SHARPFISH_RULES || "classic", title: v.title || "Classic", path: v.path || location.pathname, supported: v.supported !== false, analysisMode: v.analysisMode };
}
// Set on variants whose own engine drives the eval bar and grades (Antichess,
// Crazyhouse); null where stock Stockfish does.
function analysisRules() { return window.SFAnalysis ? SFAnalysis.variantRules({ variant: variantInfo() }) : null; }
function historyRecord() {
  if (!game.historyId) return null;
  return {
    id: game.historyId, createdAt: game.historyCreatedAt, updatedAt: Date.now(), revision: game.historyRevision,
    variant: variantInfo(), startFen: null, moves: game.moves.slice(), san: game.san.slice(),
    moveMeta: (game.moveMeta || []).map(function (m) { return m ? Object.assign({}, m) : null; }),
    boards: game.boards.map(function (b) {
      return Object.assign({}, b);
    }), headers: {
      White: game.botMatch ? game.matchBots.w.name : game.playerColor === "w" ? "You" : bot.name,
      Black: game.botMatch ? game.matchBots.b.name : game.playerColor === "b" ? "You" : bot.name,
      Event: variantInfo().title
    }, result: game.over ? (/White wins/.test(game.over) ? "1-0" : /Black wins/.test(game.over) ? "0-1" : "1/2-1/2") : "*",
    grades: game.grades || {}, meta: { playerColor: game.playerColor, botMatch: !!game.botMatch,
      bot: botMetadata(bot), botProfiles: (game.botProfiles || []).slice(),
      matchBots: game.matchBots ? { w: botMetadata(game.matchBots.w), b: botMetadata(game.matchBots.b) } : null }
  };
}
function persistGame() {
  if (!window.SFHistory || (!game.historyId && !game.moves.length)) return Promise.resolve(null);
  if (!game.historyId) { game.historyId = window.SFHistory.newId(); game.historyCreatedAt = Date.now(); game.historyRevision = 0; game.grades = {}; }
  game.historyRevision++;
  var record = historyRecord();
  return window.SFHistory.save(record).then(function (saved) {
    if (saved && saved._durable === false) $("history-status").textContent = "History is session-only — browser storage unavailable";
    if (saved && game.historyId === record.id && game.historyRevision === record.revision && window.SFLive) window.SFLive.schedule(saved);
    updateHistoryLinks();
    return saved;
  }).catch(function () { $("history-status").textContent = "Local history could not be saved. Play can continue."; return null; });
}
window.SFAppHooks = window.SFAppHooks || {};
function updateHistoryLinks() {
  var href = game.historyId ? "analysis.html?game=" + encodeURIComponent(game.historyId) : "analysis.html";
  ["history-link", "analyze-link"].forEach(function (id) { var el = $(id); if (el) el.href = href; });
}
function applyIncomingGrades(patch, id, revision, meta) {
  if (id !== game.historyId || revision !== game.historyRevision) return;
  meta = meta || {};
  var newIdx = meta.newIndex;
  var applied = false;
  Object.keys(patch || {}).forEach(function (k) {
    var idx = Number(k), grade = patch[k];
    if (!Number.isInteger(idx) || idx < 0 || idx >= game.moves.length || !grade) return;
    game.grades[idx] = grade;
    applied = true;
    var isFresh = !meta.reclassified && !meta.carried && (newIdx == null || idx === newIdx);
    if (isFresh && !grade.unavailable) {
      var gradeSeenKey = id + ":" + idx + ":" + (grade.historyKey || idx);
      if (!playedGradeAudio[gradeSeenKey]) {
        playedGradeAudio[gradeSeenKey] = true;
        if (idx === shownPly() - 1) pendingFxPopPly = idx;
        if (game.view === null && window.SFSound && typeof window.SFSound.playGrade === "function") {
          window.SFSound.playGrade(gradeKeyOf(grade));
        }
      }
    }
  });
  if (applied) render();
}
window.SFAppHooks.setGrade = function (index, grade, id, revision, meta) {
  var patch = {}; patch[index] = grade;
  applyIncomingGrades(patch, id, revision, Object.assign({ newIndex: meta && meta.reclassified ? null : index }, meta || {}));
};
window.SFAppHooks.setGrades = function (patch, id, revision, meta) {
  applyIncomingGrades(patch, id, revision, meta);
};
window.SFAppHooks.onGradeError = function () { $("grade-status").textContent = "Some moves need another analysis attempt. Toggle grading to retry."; };
window.SFAppHooks.onGradeStatus = function (text) { $("grade-status").textContent = text; };

// ---------------------------------------------------------------- Engine I/O
// ExoChess: the rules live in llm-rules.js, not the engine. Positions are
// replayed in JavaScript and sent to stock Stockfish as plain FENs; the bot
// side has no tokens, so the engine only ever sees ordinary chess.
function positionCmd(ply) { // ply: how many moves to include (default: all)
  var states = llmStates();
  return "position fen " + LLMRules.fen(states[ply == null ? game.moves.length : Math.min(ply, states.length - 1)]);
}

// Tokens each side starts with: the room's setting in Duo, otherwise your
// setting for you and none for the bot (it is plain Stockfish).
function startTokens() {
  if (game.duo) { var t = LLMRules.clampTokens(game.duo.tokens); return { w: t, b: t }; }
  if (game.botMatch) return { w: 0, b: 0 };
  var mine = tokenSetting();
  return game.playerColor === "w" ? { w: mine, b: 0 } : { w: 0, b: mine };
}
function llmStates() {
  var states = game.llmStates;
  if (!states || !states.length) {
    var first = LLMRules.start(0);
    first.tok = startTokens();
    states = game.llmStates = [first];
  }
  if (states.length > game.moves.length + 1) states.length = game.moves.length + 1;
  while (states.length < game.moves.length + 1) {
    states.push(LLMRules.play(states[states.length - 1], game.moves[states.length - 1]));
  }
  return states;
}
function positionOf(s) {
  return {
    fen: LLMRules.fen(s),
    xfen: LLMRules.xfen(s),
    state: s,
    board: LLMRules.boardMap(s),
    turn: s.turn,
    halfmove: s.half,
    repKey: LLMRules.repKey(s),
    legal: LLMRules.legal(s),
    inCheck: LLMRules.inCheck(s, s.turn),
    tokens: { w: s.tok.w, b: s.tok.b }
  };
}
function refreshPosition() {
  return Promise.resolve().then(function () { return positionOf(llmStates()[game.moves.length]); });
}

function formatScore(info, turn) {
  var m = info.match(/score (cp|mate) (-?\d+)/);
  if (!m) return "";
  var n = Number(m[2]) * (turn === "w" ? 1 : -1); // to White's point of view
  if (m[1] === "mate") return (n > 0 ? "#" : "#-") + Math.abs(n);
  return (n > 0 ? "+" : "") + (n / 100).toFixed(2);
}

// The shortest wait before a bot plays (Settings → Move delay), which leaves
// time to set up premoves. "Instant" plays as soon as the search ends.
function minBotMoveMs() { return Number($("sel-delay").value) || 0; }

function engineMove() {
  var token = game.token;
  var turn = pos.turn;
  var started = performance.now();
  thinking = true;
  render();

  var activeBot = game.botMatch ? game.matchBots[turn] : bot;
  var search = botSearchConfig(activeBot, $("sel-time").value);
  engine.request(search.commands.concat([positionCmd(), search.go]),
    function (l) { return l.indexOf("bestmove") === 0; },
    function (l) {
      if (token !== game.token || l.indexOf("info depth") !== 0) return;
      if (/ multipv (?!1 )\d+/.test(l)) return; // weak bots score every move; show the main line
      var depth = (l.match(/ depth (\d+)/) || [])[1];
      // Show search progress only; the bot's own score would hint at its plan.
      if (depth && formatScore(l, turn)) $("engine-line").textContent = "Depth " + depth;
    }
  ).then(async function (lines) {
    if (token !== game.token) return;
    // A fast search still leaves time to plan. This wait does not occupy the
    // engine request queue; a new game/takeback can start immediately.
    await new Promise(function (resolve) {
      setTimeout(resolve, Math.max(0, minBotMoveMs() - (performance.now() - started)));
    });
    if (token !== game.token) return;
    thinking = false;
    var best = lines[lines.length - 1].split(" ")[1];
    if (best && best !== "(none)" && pos.legal.indexOf(best) < 0) {
      best = pos.legal.filter(function (m) { return !LLMRules.kindOf(m); })[0];
    }
    if (best && best !== "(none)") {
      var profiles = game.botProfiles || (game.botProfiles = []);
      var profile = botMetadata(activeBot);
      var previous = profiles.slice().reverse().find(function (entry) { return entry.side === turn; });
      if (!previous || JSON.stringify(previous.profile) !== JSON.stringify(profile) || previous.movetime !== search.limits.movetime)
        profiles.push({ ply: game.moves.length, side: turn, profile: profile, movetime: search.limits.movetime });
      playMove(best);
    }
    else render();
  });
}

// ---------------------------------------------------------------- Eval bar
// Driven by the stock Stockfish build in site/stock-engine/, not your variant,
// so it shows how plain Stockfish rates the game. Your variant may only remove
// moves, so every position it reaches is a normal chess position stock
// Stockfish can judge (it just does not know about your rule changes).
var EVAL_TIME_MS = 2000;
var evalEngine = null;
var evalKey = null;     // position being analysed
var evalRunning = false;

function winShare(cp) { // centipawns (White's view) -> White's share of the bar, 0..1
  return 1 / (1 + Math.exp(-0.00368208 * cp)); // same curve as Lichess
}

function setEvalBar(share, text, title) {
  var bar = $("evalbar");
  bar.style.setProperty("--white", (share * 100).toFixed(1) + "%");
  bar.classList.toggle("white-better", share >= 0.5);
  bar.title = title;
  $("eval-label").textContent = text;
}

function analyse() {
  if (!evalEngine || !pos || pos.pending || !$("chk-eval").checked) return;
  var viewed = game.view === null ? pos : game.boards[game.view], variant = variantInfo(), key;
  try {
    key = SFAnalysis.snapshotAnalysis({ variant: variant }) ? "position fen " + SFAnalysis.analysisFen({ variant: variant, boards: [viewed] }, 0) : positionCmd(game.view);
  } catch (error) {
    if (evalRunning) evalEngine.stop();
    evalRunning = false; evalKey = null;
    setEvalBar(0.5, "—", error.message); $("evalbar").classList.add("off"); return;
  }
  $("evalbar").classList.remove("off");
  if (key === evalKey) return;
  evalKey = key;
  if (evalRunning) evalEngine.stop(); // a new position: drop the old search
  evalRunning = true;
  var turn = game.view === null ? pos.turn : game.boards[game.view].turn;
  evalEngine.request([key, "go movetime " + EVAL_TIME_MS],
    function (l) { return l.indexOf("bestmove") === 0; },
    function (l) {
      if (evalKey !== key || l.indexOf("info depth") !== 0) return;
      var m = l.match(/score (cp|mate) (-?\d+)/);
      if (!m) return;
      var depth = (l.match(/ depth (\d+)/) || [])[1];
      var n = Number(m[2]);
      var rules = analysisRules();
      var title = (rules ? rules.title + " engine" : "Stock Stockfish") + " · depth " + depth;
      if (m[1] === "mate") {
        // "mate 0" = the side to move is already mated
        var whiteWins = n === 0 ? turn === "b" : (n > 0) === (turn === "w");
        setEvalBar(whiteWins ? 1 : 0, n === 0 ? "#" : "M" + Math.abs(n), title);
      } else {
        // Variant engines score on their own scale; show ordinary-chess centipawns.
        var cp = (turn === "w" ? n : -n) * (rules ? rules.scale : 1);
        setEvalBar(winShare(cp), (Math.abs(cp) / 100).toFixed(1), title + " · " + (rules ? (cp >= 0 ? "+" : "") + (cp / 100).toFixed(2) : formatScore(l, turn)));
      }
    }
  ).then(function () { if (evalKey === key) evalRunning = false; });
}

function toggleEval() {
  var on = $("chk-eval").checked;
  $("evalbar").classList.toggle("off", !on);
  if (!on && evalRunning) evalEngine.stop();
  evalKey = null; // re-analyse when switched back on
  analyse();
}

// ---------------------------------------------------------------- Game flow
function snapshot(p, lastMove) {
  return { fen: p.fen, xfen: p.xfen, tokens: p.tokens, board: p.board,
    legal: p.legal.filter(function (m) { return !LLMRules.kindOf(m); }),
    lastMove: lastMove, turn: p.turn, inCheck: p.inCheck };
}

// Review: step through earlier positions without changing the game.
function viewPly(ply) {
  var live = game.boards.length - 1;
  ply = Math.max(0, Math.min(ply, live));
  var previous = shownPly();
  clearPremoves();
  game.view = ply === live ? null : ply;
  selected = null;
  render();
  if (window.SFSound && ply !== previous) {
    if (ply > previous) SFSound.move(game.boards[ply - 1], game.moves[ply - 1], game.boards[ply], ply === live && !!game.over);
    else SFSound.play("move");
  }
}
function shownPly() { return game.view === null ? game.boards.length - 1 : game.view; }

function playMove(uci, opts) {
  opts = opts || {};
  var wasPremove = !!opts.wasPremove;
  var movetimeMs = wasPremove ? 0 : (turnStartedAt > 0 ? Math.max(0, Math.round(performance.now() - turnStartedAt)) : null);
  var clockRemainingMs = null;
  $("promo").hidden = true;
  if (!game.botMatch && pos.turn === game.playerColor) { // your move stops your clock
    var timed = !!clock.since;
    stopClock();
    if (clock.base > 0) clockRemainingMs = Math.max(0, Math.round(clock.left));
    if (timed) clock.left += clock.inc;
  }
  var token = game.token;
  var before = pos;
  var kind = LLMRules.kindOf(uci);
  spellMode = null; spellPiece = null;
  if (pos.turn === game.playerColor) infoKind = null; // keep reading while the opponent moves
  if (pos.turn === game.playerColor) shapes = []; // your move clears your arrows
  game.san.push(toSan(pos, uci));
  game.moves.push(uci);
  game.moveMeta.push({ movetimeMs: movetimeMs, clockRemainingMs: clockRemainingMs, wasPremove: wasPremove });
  if (!drag) selected = null;
  pos = Object.assign({}, pos, { lastMove: uci, pending: true });
  render();

  refreshPosition().then(function (next) {
    if (token !== game.token) return;
    next.lastMove = uci;
    pos = next;
    game.repKeys.push(next.repKey);
    game.boards.push(snapshot(next, uci));

    var i = game.san.length - 1;
    if (!next.legal.length) game.san[i] += next.inCheck ? "#" : "";
    else if (next.inCheck) game.san[i] += "+";

    checkGameOver();
    if (kind && game.view === null) {
      if (window.LLMFX) { LLMFX.tone(kind); LLMFX.show(kind, uci, boardEl, game.flipped); }
      if (window.SFSound && game.over) SFSound.play("end");
    } else if (window.SFSound && game.view === null) SFSound.move(before, uci, next, !!game.over, !game.botMatch && before.turn !== game.playerColor);
    persistGame();
    turnStartedAt = performance.now();
    if (game.over) clearPremoves();
    if (runPremove()) return;
    render();
    maybeEngineTurn();
  });
}

function checkGameOver() {
  var winner = pos.turn === "w" ? "Black" : "White";
  if (!pos.legal.length) {
    game.over = pos.inCheck ? "Checkmate — " + winner + " wins" : "Stalemate — draw";
  } else if (pos.halfmove >= 100) {
    game.over = "Draw by the 50-move rule";
  } else if (game.repKeys.filter(function (k) { return k === pos.repKey; }).length >= 3) {
    game.over = "Draw by threefold repetition";
  } else if (LLMRules.insufficient(pos.state)) {
    game.over = "Draw — insufficient material";
  } else {
    game.over = null;
  }
}

// ---------------------------------------------------------------- Your clock
// Only the human side is timed; the bot keeps its own think time and delay.
// As on most chess sites, your first move is free: the clock starts after it.
var clock = { base: 0, inc: 0, left: 0, since: 0, timer: 0, flagged: false };

function resetClock() {
  var parts = $("sel-clock").value.split("+"); // "minutes+increment seconds"
  stopClock();
  clock.base = (Number(parts[0]) || 0) * 60000;
  clock.inc = (Number(parts[1]) || 0) * 1000;
  clock.left = clock.base;
  clock.flagged = false;
}
function clockLeft() {
  return clock.since ? Math.max(0, clock.left - (performance.now() - clock.since)) : clock.left;
}
function stopClock() {
  if (clock.since) { clock.left = clockLeft(); clock.since = 0; }
  clearInterval(clock.timer); clock.timer = 0;
}
function playerMoveCount() {
  return game.playerColor === "w" ? Math.ceil(game.moves.length / 2) : Math.floor(game.moves.length / 2);
}
function syncClock() { // run exactly while it is your live turn
  var run = clock.base > 0 && !game.botMatch && !game.over && pos && !pos.pending &&
    pos.turn === game.playerColor && playerMoveCount() > 0;
  if (run && !clock.since) { clock.since = performance.now(); clock.timer = setInterval(tickClock, 100); }
  else if (!run) stopClock();
  drawClock();
}
function tickClock() {
  if (clockLeft() > 0) { drawClock(); return; }
  stopClock();
  clock.left = 0; clock.flagged = true;
  game.over = "Time out — " + (game.playerColor === "w" ? "Black" : "White") + " wins";
  if (drag) endDrag();
  selected = null; $("promo").hidden = true;
  clearPremoves();
  if (window.SFSound) SFSound.play("end");
  persistGame();
  render();
}
function formatClock(ms) {
  if (ms < 10000) return "0:0" + (Math.floor(ms / 100) / 10).toFixed(1); // tenths when it matters
  var secs = Math.ceil(ms / 1000);
  return Math.floor(secs / 60) + ":" + String(secs % 60).padStart(2, "0");
}
function drawClock() {
  var youTop = game.playerColor === (game.flipped ? "w" : "b");
  var el = $(youTop ? "clock-top" : "clock-bottom");
  $(youTop ? "clock-bottom" : "clock-top").hidden = true;
  el.hidden = !(clock.base > 0 && !game.botMatch);
  if (el.hidden) return;
  var left = clockLeft();
  el.textContent = formatClock(left);
  el.classList.toggle("running", !!clock.since);
  el.classList.toggle("low", left < 10000);
  el.classList.toggle("flagged", clock.flagged);
}

function maybeEngineTurn() {
  if (pos && !pos.pending && !thinking && !game.over && (game.botMatch || pos.turn !== game.playerColor)) engineMove();
}

function newGame(color, botMatch, silent) {
  clearPremoves();
  if (window.SFSound) SFSound.stop();
  var token = ++game.token;
  pos = null;
  if (thinking) engine.stop();
  thinking = false;
  game.moves = []; game.san = []; game.moveMeta = []; game.over = null;
  game.botProfiles = [];
  game.llmStates = null; cancelPower(); powersShown = null;
  game.historyId = null; game.historyCreatedAt = null; game.historyRevision = 0; game.grades = {};
  playedGradeAudio = Object.create(null);
  pendingFxPopPly = null;
  turnStartedAt = 0;
  updateHistoryLinks();
  if (window.SFLive) window.SFLive.cancel();
  updateHistoryLinks();
  game.boards = []; game.view = null;
  game.botMatch = !!botMatch;
  game.matchBots = botMatch ? { w: findBot($("white-bot").value), b: findBot($("black-bot").value) } : null;
  game.playerColor = color;
  game.flipped = color === "b";
  game.llmStates = null; llmStates(); // tokens depend on the side you play
  resetClock();
  selected = null;
  $("engine-line").innerHTML = "&nbsp;";
  engine.request(["ucinewgame", "isready"], function (l) { return l === "readyok"; });
  refreshPosition().then(function (p) {
    if (token !== game.token) return;
    pos = p;
    game.repKeys = [p.repKey];
    game.boards = [snapshot(p, null)];
    turnStartedAt = performance.now();
    render();
    if (window.SFSound && !silent) SFSound.play("start");
    maybeEngineTurn();
  });
}

function takeBack() {
  if (game.botMatch || clock.flagged) return; // a lost-on-time game stays lost
  clearPremoves();
  if (!game.moves.length) return;
  if (window.SFSound) SFSound.stop();
  var token = ++game.token;
  pos = Object.assign({}, pos, { pending: true });
  if (thinking) engine.stop();
  thinking = false;
  // Undo back to the last position where it is the player's turn.
  do {
    game.moves.pop(); game.san.pop(); game.moveMeta.pop(); game.repKeys.pop();
  } while (game.moves.length && (game.moves.length % 2 === 0 ? "w" : "b") !== game.playerColor);
  // If that leaves the engine to move (playing Black, all undone), it moves again below.
  game.boards.length = game.moves.length + 1;
  Object.keys(game.grades).forEach(function (k) { if (Number(k) >= game.moves.length) delete game.grades[k]; });
  Object.keys(playedGradeAudio).forEach(function (k) {
    var parts = k.split(":");
    if (Number(parts[1]) >= game.moves.length) delete playedGradeAudio[k];
  });
  pendingFxPopPly = null;
  game.historyRevision++;
  game.view = null;
  game.over = null;
  selected = null;
  refreshPosition().then(function (p) {
    if (token !== game.token) return;
    p.lastMove = game.moves[game.moves.length - 1];
    pos = p;
    turnStartedAt = performance.now();
    render();
    if (window.SFSound) SFSound.play("move");
    persistGame();
    maybeEngineTurn();
  });
}

// ---------------------------------------------------------------- Bots
// The opponent: a bot from bots.js, or a custom Elo from the slider.
var bot = loadBot();

function loadBot() {
  try {
    var saved = JSON.parse(localStorage.getItem("sharpfish-bot"));
    if (saved && saved.id === "custom") return customBot(saved.elo);
    if (saved && findBot(saved.id)) return findBot(saved.id);
  } catch (e) { /* storage blocked: use the default */ }
  return findBot("martin");
}

function chooseBot(b) {
  bot = b;
  try {
    localStorage.setItem("sharpfish-bot", JSON.stringify({ id: b.id, elo: b.elo }));
  } catch (e) { /* storage blocked: fine, just not remembered */ }
  setStrength();
  renderBots();
  render();
}

function strengthCommands(selectedBot) {
  return botSearchConfig(selectedBot).commands;
}

function setStrength() {
  engine.request(strengthCommands(bot).concat("isready"), function (l) { return l === "readyok"; });
}

function renderBots() {
  var box = $("bot-groups");
  if (!box.firstChild) {
    BOT_GROUPS.forEach(function (g) {
      var group = document.createElement("div");
      group.className = "bot-group";
      group.innerHTML = '<div class="bot-group-name"></div><div class="bot-grid"></div>';
      group.firstChild.textContent = g.name;
      g.bots.forEach(function (b) {
        var btn = document.createElement("button");
        btn.className = "bot";
        btn.dataset.id = b.id;
        btn.title = b.name + " (" + botRating(b) + ")";
        btn.setAttribute("aria-label", btn.title);
        btn.appendChild(avatarImg(b));
        btn.onclick = function () { chooseBot(b); };
        group.lastChild.appendChild(btn);
      });
      box.appendChild(group);
    });
  }
  box.querySelectorAll(".bot").forEach(function (btn) {
    btn.classList.toggle("chosen", btn.dataset.id === bot.id);
    btn.setAttribute("aria-pressed", btn.dataset.id === bot.id);
  });
  $("bot-current").textContent = (bot.custom ? "Custom" : bot.name) + " · " + botRating(bot);
  var slider = $("rng-elo");
  slider.value = bot.elo === FULL ? slider.max : bot.elo;
  $("elo-out").textContent = botRating(bot);
}

function sliderBot() {
  var v = Number($("rng-elo").value);
  return customBot(v > ELO_MAX ? FULL : v);
}

// ---------------------------------------------------------------- Input
function canMove() {
  return !game.botMatch && pos && !pos.pending && !thinking && !game.over && game.view === null &&
    pos.turn === game.playerColor;
}

// Premoves are speculative: geometry is only a preview. The engine's legal
// moves remain authoritative when each queued move reaches the player's turn.
function canPremove() {
  return !game.botMatch && pos && !pos.pending && !game.over && game.view === null &&
    pos.turn !== game.playerColor;
}

function clearPremoves() {
  premoves = [];
  selected = null;
  $("promo").hidden = true;
  if (drag) endDrag();
}

function premoveBoard(base) {
  var board = Object.assign({}, base || pos.board);
  premoves.forEach(function (uci) {
    var from = uci.slice(0, 2), to = uci.slice(2, 4), piece = board[from];
    if (!piece || (isWhite(piece) ? "w" : "b") !== game.playerColor) return;
    if (piece.toUpperCase() === "P" && from[0] !== to[0] && !board[to]) {
      var captured = to[0] + from[1];
      if (board[captured] === (isWhite(piece) ? "p" : "P")) delete board[captured];
    }
    delete board[from];
    board[to] = uci[4] ? (isWhite(piece) ? uci[4].toUpperCase() : uci[4]) : piece;
    if (piece.toUpperCase() === "K" && Math.abs(FILES.indexOf(to[0]) - FILES.indexOf(from[0])) === 2) {
      var rookFrom = (to[0] === "g" ? "h" : "a") + from[1];
      var rookTo = (to[0] === "g" ? "f" : "d") + from[1];
      if (board[rookFrom] === (isWhite(piece) ? "R" : "r")) {
        board[rookTo] = board[rookFrom];
        delete board[rookFrom];
      }
    }
  });
  return board;
}

function premoveMoves(from) {
  var board = premoveBoard(), piece = board[from];
  if (!piece || (isWhite(piece) ? "w" : "b") !== game.playerColor) return [];
  var moves = [], type = piece.toUpperCase(), direction = isWhite(piece) ? 1 : -1;
  for (var f = 0; f < 8; f++) for (var rank = 1; rank <= 8; rank++) {
    var to = FILES[f] + rank;
    // A friendly piece may be captured before this premove executes.
    if (to === from) continue;
    var dx = Math.abs(f - FILES.indexOf(from[0])), dy = rank - Number(from[1]), ay = Math.abs(dy);
    var allowed = type === "N" ? dx * ay === 2 :
      type === "B" ? dx === ay : type === "R" ? dx === 0 || dy === 0 :
      type === "Q" ? dx === ay || dx === 0 || dy === 0 :
      type === "K" ? Math.max(dx, ay) === 1 ||
        (from === (isWhite(piece) ? "e1" : "e8") && dy === 0 && dx === 2) :
      type === "P" && ((dy === direction && dx <= 1) ||
        (dx === 0 && dy === direction * 2 && Number(from[1]) === (isWhite(piece) ? 2 : 7)));
    if (!allowed) continue;
    if (type === "P" && (rank === 1 || rank === 8)) {
      ["q", "r", "b", "n"].forEach(function (p) { moves.push(from + to + p); });
    } else moves.push(from + to);
  }
  return moves;
}

function queuePremove(uci) {
  premoves.push(uci);
  if (window.SFSound) SFSound.play("premove");
  selected = null;
  noAnimSq = null;
  render();
}

function runPremove() {
  if (!premoves.length || !canMove()) return false;
  var uci = premoves.shift();
  if (pos.legal.indexOf(uci) < 0) { clearPremoves(); return false; }
  playMove(uci, { wasPremove: true });
  return true;
}

// Ordinary moves and tricks (which cost tokens) come from the piece you pick.
// An armed trick or spell shows only its own moves.
function movesFrom(sq) {
  if (canPremove()) return premoveMoves(sq);
  return pos.legal.filter(function (m) {
    if (m.slice(0, 2) !== sq || m[1] === "@") return false;
    var k = LLMRules.kindOf(m);
    return spellMode ? k === spellMode : !k || !LLMRules.KINDS[k].spell;
  });
}

// Spells cast on a square rather than with a piece: square -> move.
var SQUARE_SPELLS = { demote: 1, shift: 1, evolve: 1, swap: 1, rook: 1, drop: 1, reborn: 1 };
function spellTargets() {
  var out = {};
  if (!spellMode || !SQUARE_SPELLS[spellMode] || !pos || pos.pending || !canMove()) return out;
  pos.legal.forEach(function (m) {
    if (LLMRules.kindOf(m) !== spellMode) return;
    if (m[1] === "@") { if (m[0] === spellPiece) out[m.slice(2, 4)] = m; }
    else out[m.slice(2, 4)] = m;
  });
  return out;
}

function tryMove(from, to, anchorEl) {
  var queued = canPremove();
  if (!queued && !canMove()) return false;
  var options = movesFrom(from).filter(function (m) { return m.slice(2, 4) === to; });
  if (!options.length) return false;
  var commit = queued ? function (uci) { if (canPremove()) queuePremove(uci); } :
    function (uci) { if (canMove() && pos.legal.indexOf(uci) >= 0) playMove(uci); };
  if (options.length === 1) { commit(options[0]); return true; }
  showPromotion(options, anchorEl, commit);
  return true;
}

function showPromotion(options, anchorEl, commit) {
  var box = $("promo");
  var white = game.playerColor === "w";
  box.innerHTML = "";
  ["q", "n", "r", "b"].forEach(function (p) {
    var uci = options.find(function (m) { return m[4] === p; });
    if (!uci) return; // the variant may forbid underpromotion
    var btn = document.createElement("button");
    btn.setAttribute("aria-label", "Promote to " + PIECE_NAMES[p]);
    btn.innerHTML = '<img src="' + pieceImg(white ? p.toUpperCase() : p) + '" alt="">';
    btn.onclick = function () { box.hidden = true; commit(uci); };
    box.appendChild(btn);
  });
  var r = anchorEl.getBoundingClientRect();
  box.style.left = r.left + "px";
  box.style.top = r.top + "px";
  box.style.width = r.width + "px";
  Array.from(box.children).forEach(function (b) { b.style.height = r.height + "px"; });
  box.hidden = false;
}

document.addEventListener("pointerdown", function (e) {
  var box = $("promo");
  if (!box.hidden && !box.contains(e.target)) {
    box.hidden = true; selected = null; noAnimSq = null; render();
  }
}, true);

function squareAt(x, y) {
  var el = document.elementFromPoint(x, y);
  var sq = el && el.closest(".sq");
  return sq && boardEl.contains(sq) ? sq : null;
}

var drag = null;

// ---- Annotations: right-click a square for a circle, right-drag for an arrow.
// Default = blue, Shift = red, Alt/Ctrl = purple, Shift+Alt = yellow. Left click clears them.
var shapes = [];      // { from, to, color }; from === to is a circle
var drawing = null;   // the shape being drawn right now
var SHAPE_COLORS = { blue: "#2589e8", red: "#882020", purple: "#a855f7", yellow: "#e68f00" };

function shapeColor(e) {
  var alt = e.altKey || e.ctrlKey || e.metaKey;
  return e.shiftKey && alt ? "yellow" : e.shiftKey ? "red" : alt ? "purple" : "blue";
}

boardEl.addEventListener("contextmenu", function (e) { e.preventDefault(); });
boardEl.addEventListener("auxclick", function (e) { if (e.button === 1) e.preventDefault(); });

boardEl.addEventListener("pointerdown", function (e) {
  if (e.button === 1) {
    e.preventDefault();
    clearPremoves();
    render();
    return;
  }
  if (e.button === 2 && !drag) {
    var sqEl = e.target.closest(".sq");
    if (!sqEl) return;
    drawing = { from: sqEl.dataset.sq, to: sqEl.dataset.sq, color: shapeColor(e) };
    try { boardEl.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ }
    drawShapes();
  } else if (e.button === 0 && shapes.length) {
    shapes = [];
    drawShapes();
  }
});

boardEl.addEventListener("pointermove", function (e) {
  if (!drawing) return;
  var t = squareAt(e.clientX, e.clientY);
  if (t && t.dataset.sq !== drawing.to) { drawing.to = t.dataset.sq; drawShapes(); }
});

boardEl.addEventListener("pointerup", function (e) {
  if (!drawing || e.button !== 2) return;
  var s = drawing;
  drawing = null;
  var i = shapes.findIndex(function (x) { return x.from === s.from && x.to === s.to; });
  if (i < 0) shapes.push(s);
  else if (shapes[i].color === s.color) shapes.splice(i, 1); // same shape again = erase
  else shapes[i] = s;                                       // other color = recolor
  drawShapes();
});

function drawShapes() {
  var svg = $("shapes");
  if (!svg) return;
  var list = drawing ? shapes.concat(Object.assign({ preview: true }, drawing)) : shapes;
  svg.innerHTML = list.map(shapeSvg).join("");
}

function shapeSvg(s) { // board is an 8x8 viewBox, one unit per square
  var a = sqXY(s.from), b = sqXY(s.to);
  var ax = a.x + 0.5, ay = a.y + 0.5, bx = b.x + 0.5, by = b.y + 0.5;
  var color = SHAPE_COLORS[s.color];
  var g = '<g opacity="' + (s.preview ? 0.55 : 0.8) + '">';
  if (s.from === s.to) {
    return g + '<circle cx="' + ax + '" cy="' + ay + '" r="0.46" fill="none" stroke="' + color +
      '" stroke-width="0.07"/></g>';
  }
  var pts = [[ax, ay]];
  var dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
  if (dx * dy === 2) pts.push(dy > dx ? [ax, by] : [bx, ay]); // knight jump: draw an L
  var last = pts[pts.length - 1];
  var ux = bx - last[0], uy = by - last[1], len = Math.hypot(ux, uy);
  ux /= len; uy /= len;
  var HEAD = 0.42, HALF = 0.26;
  var baseX = bx - ux * HEAD, baseY = by - uy * HEAD;
  pts.push([baseX + ux * 0.02, baseY + uy * 0.02]);
  var head = [[bx, by], [baseX - uy * HALF, baseY + ux * HALF], [baseX + uy * HALF, baseY - ux * HALF]];
  var str = function (p) { return p.map(function (q) { return q[0].toFixed(3) + "," + q[1].toFixed(3); }).join(" "); };
  return g + '<polyline points="' + str(pts) + '" fill="none" stroke="' + color +
    '" stroke-width="0.16" stroke-linejoin="round"/>' +
    '<polygon points="' + str(head) + '" fill="' + color + '"/></g>';
}

// ---- Moving pieces with the left button (drag or click-click).
boardEl.addEventListener("pointerdown", function (e) {
  var sqEl = e.target.closest(".sq");
  if (!sqEl || (!canMove() && !canPremove()) || e.button > 0) return;
  var sq = sqEl.dataset.sq;
  if (spellMode && SQUARE_SPELLS[spellMode]) {
    var cast = spellTargets()[sq];
    e.preventDefault();
    if (cast) playMove(cast);
    else { cancelPower(); render(); }
    return;
  }
  var piece = (canPremove() ? premoveBoard() : pos.board)[sq];
  // Picking a piece that can't do the armed trick goes back to ordinary play.
  if (spellMode && piece && (isWhite(piece) ? "w" : "b") === game.playerColor && !movesFrom(sq).length) cancelPower();

  // Clicking a highlighted target finishes a click-move.
  if (selected && sq !== selected && tryMove(selected, sq, sqEl)) return;

  if (piece && (isWhite(piece) ? "w" : "b") === game.playerColor) {
    // Capture first: render() below replaces the element under the pointer,
    // and some browsers end the gesture when the pressed element disappears.
    try { boardEl.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ }
    e.preventDefault();
    var wasSelected = selected === sq;
    selected = sq;
    render();
    startDrag(sq, e, wasSelected);
  } else {
    clearPremoves();
    render();
  }
});

// The piece is picked up as soon as it is pressed: it pops to the cursor and
// follows it. Releasing without moving counts as a click.
function startDrag(sq, e, wasSelected) {
  var sqEl = squareEl(sq);
  var img = sqEl.querySelector(".piece");
  var size = sqEl.getBoundingClientRect().width;
  var ghost = img.cloneNode();
  ghost.className = "ghost";
  ghost.style.width = ghost.style.height = size + "px";
  ghost.style.left = e.clientX + "px";
  ghost.style.top = e.clientY + "px";
  document.body.appendChild(ghost);
  document.body.classList.add("grabbing");
  img.classList.add("dragging");
  if (!reduceMotion) { // "lift": grow from the square up to the cursor
    var r = img.getBoundingClientRect();
    var ox = r.left + r.width / 2 - e.clientX, oy = r.top + r.height / 2 - e.clientY;
    ghost.animate([
      { transform: "translate(calc(-50% + " + ox + "px), calc(-50% + " + oy + "px)) scale(1)" },
      { transform: "translate(-50%, -50%) scale(1.15)" }
    ], { duration: 120, easing: "ease-out" });
  }
  drag = { from: sq, img: img, ghost: ghost, x: e.clientX, y: e.clientY, moved: false,
           wasSelected: wasSelected, pointerId: e.pointerId };
}

function endDrag() {
  var d = drag;
  drag = null;
  d.ghost.remove();
  document.body.classList.remove("grabbing");
  d.img.classList.remove("dragging");
  if (d.over) d.over.classList.remove("drag-over");
  return d;
}

boardEl.addEventListener("pointermove", function (e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  drag.ghost.style.left = e.clientX + "px";
  drag.ghost.style.top = e.clientY + "px";
  if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
  drag.moved = true;
  var over = squareAt(e.clientX, e.clientY);
  if (over !== drag.over) {
    if (drag.over) drag.over.classList.remove("drag-over");
    if (over) over.classList.add("drag-over");
    drag.over = over;
  }
});

boardEl.addEventListener("pointerup", function (e) {
  if (!drag || e.button !== 0) return;
  var d = endDrag();
  if (d.moved) {
    var target = squareAt(e.clientX, e.clientY);
    noAnimSq = target && target.dataset.sq; // dropped pieces land in place, no slide
    if (!(target && target.dataset.sq !== d.from && tryMove(d.from, target.dataset.sq, target))) {
      // Illegal drop: let the piece fly back home from where it was let go.
      noAnimSq = null;
      var r = d.img.getBoundingClientRect();
      anims.push({ type: "snap", to: d.from, start: performance.now(),
        dx: e.clientX - (r.left + r.width / 2), dy: e.clientY - (r.top + r.height / 2) });
      render();
    }
  } else if (d.wasSelected) {
    selected = null; // second click on the same piece deselects it
    render();
  }
});

// The browser can take the pointer away (alt-tab, touch gestures): put the
// piece back instead of leaving it stuck to the cursor.
["pointercancel", "lostpointercapture"].forEach(function (type) {
  boardEl.addEventListener(type, function (e) {
    if (drag && e.pointerId === drag.pointerId) { endDrag(); render(); }
  });
});

// ---------------------------------------------------------------- Animation
// Every redraw compares the new board with the one on screen and slides the
// pieces that moved. That covers your moves, engine moves, castling, take
// backs and new games with one mechanism. Animations in progress survive a
// redraw: they are re-created at the point they had reached.
var ANIM_MS = 220;
var reduceMotion = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
var shownPremoves = false; // speculative boards must not seed real-move animations
var shownBoard = null;  // board as last drawn
var anims = [];         // { type: "slide"|"fade"|"snap", ... , start }
var noAnimSq = null;    // where a dragged piece was dropped: it should not slide

function sqXY(sq) { // square name -> column/row on screen, 0..7
  var f = FILES.indexOf(sq[0]), r = Number(sq[1]);
  return game.flipped ? { x: 7 - f, y: r - 1 } : { x: f, y: 8 - r };
}

function squareEl(sq) { return boardEl.querySelector('.sq[data-sq="' + sq + '"]'); }

function diffAnims(before, after) {
  if (!before || reduceMotion) return;
  var gone = Object.keys(before).filter(function (s) { return before[s] !== after[s]; });
  var came = Object.keys(after).filter(function (s) { return before[s] !== after[s]; });
  if (!gone.length && !came.length) return;

  var now = performance.now(), used = {};
  function dist(a, b) { var p = sqXY(a), q = sqXY(b); return Math.hypot(p.x - q.x, p.y - q.y); }
  function nearest(to, match) {
    var best = null;
    gone.forEach(function (s) {
      if (!used[s] && match(before[s], s) && (!best || dist(s, to) < dist(best, to))) best = s;
    });
    return best;
  }
  came.forEach(function (to) {
    var p = after[to], pawn = isWhite(p) ? "P" : "p";
    var from = nearest(to, function (q) { return q === p; }) ||
      // promotion: the new piece comes from a pawn next to it
      nearest(to, function (q, s) { return p !== pawn && q === pawn && dist(s, to) < 1.5; });
    if (!from) return;
    used[from] = true;
    if (to !== noAnimSq) anims.push({ type: "slide", from: from, to: to, start: now });
  });
  // Pieces that vanished were captured: fade them out.
  gone.forEach(function (s) {
    if (!used[s] && s !== noAnimSq) anims.push({ type: "fade", sq: s, piece: before[s], start: now });
  });
  noAnimSq = null;
}

function applyAnims() {
  var now = performance.now(), size = boardEl.clientWidth / 8;
  anims = anims.filter(function (a) { return now - a.start < ANIM_MS; });
  anims.forEach(function (a) {
    var opts = { duration: ANIM_MS, easing: "cubic-bezier(0.25, 0.8, 0.25, 1)" };
    var el, anim;
    if (a.type === "fade") {
      el = document.createElement("img");
      el.className = "piece captured";
      el.src = pieceImg(a.piece);
      el.alt = "";
      squareEl(a.sq).appendChild(el);
      anim = el.animate([{ opacity: 1 }, { opacity: 0 }], opts);
      anim.onfinish = function () { el.remove(); };
    } else {
      el = squareEl(a.to).querySelector(".piece:not(.captured)");
      if (!el) return;
      var dx = a.dx, dy = a.dy;
      if (a.type === "slide") {
        var p = sqXY(a.from), q = sqXY(a.to);
        dx = (p.x - q.x) * size; dy = (p.y - q.y) * size;
      }
      el.classList.add("moving");
      anim = el.animate([{ transform: "translate(" + dx + "px," + dy + "px)" }, { transform: "none" }], opts);
      anim.onfinish = function () { el.classList.remove("moving"); };
    }
    anim.currentTime = now - a.start;
  });
}

// ---------------------------------------------------------------- Render
function render() {
  if (!pos) return;
  var flipped = game.flipped;
  var destMoves = selected ? movesFrom(selected) : [];
  var dests = destMoves.map(function (m) { return m.slice(2, 4); });
  var destCost = {}; // square -> token cost, when reaching it is a trick
  if (!canPremove() && spellMode !== "jet") destMoves.forEach(function (m) {
    var k = LLMRules.kindOf(m), t = m.slice(2, 4);
    if (k && !(t in destCost)) destCost[t] = { cost: LLMRules.cost(m), kind: k };
  });
  var spellSq = spellTargets();
  // An armed trick lights up the pieces that can perform it.
  var sources = spellMode && !SQUARE_SPELLS[spellMode] && !selected && !pos.pending && canMove() ? powersFor(pos).squares(spellMode) : [];
  var last = pos.lastMove ? [pos.lastMove.slice(0, 2), pos.lastMove.slice(2, 4)] : [];
  var kingSq = null;
  var shown = game.view === null ? null : game.boards[game.view];
  if (shown) last = shown.lastMove ? [shown.lastMove.slice(0, 2), shown.lastMove.slice(2, 4)] : [];
  var src = shown || (pos.pending ? null : pos);
  if (src && src.inCheck) {
    var k = src.turn === "w" ? "K" : "k";
    kingSq = Object.keys(src.board).find(function (s) { return src.board[s] === k; });
  }

  // While waiting for the engine to confirm a move, show the move already made.
  var board = shown ? shown.board : pos.board;
  if (!shown && pos.pending && pos.lastMove && pos.state) {
    board = LLMRules.boardMap(LLMRules.play(pos.state, pos.lastMove));
  }
  var shownLast = shown ? shown.lastMove : pos.lastMove;
  var lastKind = shownLast ? LLMRules.kindOf(shownLast) : null;
  if (shownLast && shownLast[1] === "@") last = [shownLast.slice(2, 4)];
  else if (shownLast === "0000") last = [];

  // Keep the final queue projection visible even while a played move is
  // awaiting confirmation. Never animate between speculative snapshots.
  var projecting = !shown && premoves.length > 0;
  if (projecting) board = premoveBoard(board);

  var html = "", shownGradeKey = "";
  var liveRecord = game.historyId ? historyRecord() : null;
  var liveSpecial = window.SFLive ? SFLive.specialMoves() : true;
  var moveIndex = shownPly() - 1;
  var activeGrade = game.grades && game.grades[moveIndex];
  var canShowBoardGrade = !projecting && !pos.pending && $("chk-grade").checked && activeGrade && !activeGrade.unavailable &&
    window.SFAnalysis && window.SFAnalysis.isValidGrade(activeGrade, liveRecord, moveIndex, window.STOCK_ENGINE_FILE, liveSpecial);
  for (var row = 0; row < 8; row++) {
    for (var col = 0; col < 8; col++) {
      var file = flipped ? 7 - col : col;
      var rank = flipped ? row + 1 : 8 - row;
      var sq = FILES[file] + rank;
      var cls = "sq " + ((file + rank) % 2 ? "dark" : "light");
      if (last.indexOf(sq) >= 0) cls += " last" + (lastKind ? " glitch" : "");
      if (sq === selected) cls += " sel";
      var queuedAt = game.view === null ? premoves.reduce(function (list, m, i) {
        if (m.slice(2, 4) === sq) list.push(i + 1);
        return list;
      }, []) : [];
      if (queuedAt.length) cls += " premove";
      if (sq === kingSq) cls += " check";
      if (dests.indexOf(sq) >= 0) cls += " dest" + (board[sq] ? " occupied" : "") + (destCost[sq] ? " token" : "");
      if (sources.indexOf(sq) >= 0) cls += " power-src";
      if (spellSq[sq]) cls += " dest spell" + (board[sq] ? " occupied" : "");
      html += '<div class="' + cls + '" data-sq="' + sq + '" role="gridcell">';
      if (destCost[sq]) {
        var info = LLMRules.KINDS[destCost[sq].kind];
        html += '<span class="tok-cost" title="' + escHtml(info.name + " · " + destCost[sq].cost + (destCost[sq].cost === 1 ? " token" : " tokens")) + '"><span aria-hidden="true">' + info.glyph + "</span>" + destCost[sq].cost + "</span>";
      }
      if (lastKind && last.length && last[last.length - 1] === sq) {
        html += '<span class="glitch-mark" title="' + escHtml(LLMRules.KINDS[lastKind].name) + '">' + LLMRules.KINDS[lastKind].glyph + "</span>";
      }
      if (col === 0) html += '<span class="coord rank">' + rank + "</span>";
      if (row === 7) html += '<span class="coord file">' + FILES[file] + "</span>";
      if (board[sq]) {
        var pc = board[sq];
        html += '<img class="piece" draggable="false" src="' + pieceImg(pc) + '" alt="' +
          (isWhite(pc) ? "white " : "black ") + PIECE_NAMES[pc.toLowerCase()] + '">';
        var displayedMove = last.length === 2 && last[1] === sq;
        if (canShowBoardGrade && displayedMove) {
          var gradeKey = gradeKeyOf(activeGrade);
          var gradeLabel = activeGrade.label || activeGrade.objectiveLabel || "";
          var gradeTitle = gradeTitleOf(activeGrade);
          var fxPop = pendingFxPopPly === moveIndex ? " fx-pop" : "";
          shownGradeKey = gradeKey;
          html += '<img class="move-grade-overlay grade-' + escHtml(gradeKey) + fxPop + '" src="' + BADGE_ROOT + escHtml(gradeKey) + '.png" alt="' +
            escHtml(gradeLabel) + '" title="' + escHtml(gradeTitle) + '" aria-label="' + escHtml(gradeLabel) + '">';
        }
      }
      if (queuedAt.length) html += '<span class="premove-order">' + queuedAt.join(",") + "</span>";
      html += "</div>";
    }
  }
  pendingFxPopPly = null;
  html += '<svg id="shapes" class="shapes" viewBox="0 0 8 8" aria-hidden="true"></svg>';
  if (projecting || shownPremoves) { anims = []; noAnimSq = null; }
  else diffAnims(shownBoard, board);
  shownPremoves = projecting;
  shownBoard = board;
  boardEl.innerHTML = html;
  boardEl.classList.toggle("grade-fx-on", gradeFxEnabled);
  if (shownGradeKey) boardEl.dataset.grade = shownGradeKey; else delete boardEl.dataset.grade;
  applyAnims();
  // The board DOM changes when the bot moves, but the user's pointer capture
  // and ghost belong to the ongoing gesture. Rebind its source image.
  if (drag) {
    var source = squareEl(drag.from).querySelector(".piece:not(.captured)");
    if (source && source.getAttribute("src") === drag.ghost.getAttribute("src")) {
      drag.img = source;
      source.classList.add("dragging");
    } else {
      endDrag();
      selected = null; // the bot captured the piece being held
    }
  }
  drawShapes();

  var youTop = game.playerColor === (flipped ? "w" : "b");
  if (game.botMatch) {
    setTag($("tag-top"), "engine", engineName, game.matchBots[flipped ? "w" : "b"]);
    setTag($("tag-bottom"), "engine", engineName, game.matchBots[flipped ? "b" : "w"]);
  } else {
    setTag($("tag-top"), youTop ? "you" : "engine", engineName);
    setTag($("tag-bottom"), youTop ? "engine" : "you", engineName);
  }
  renderMaterial(board, flipped);

  // Status line
  var status;
  if (game.over) status = game.over;
  else if (thinking) status = game.botMatch ? game.matchBots[pos.turn].name + " is thinking…" : "Engine is thinking…";
  else if (!game.botMatch && pos.turn === game.playerColor) status = "Your move" + (pos.inCheck ? " — check!" : "");
  else status = "Waiting…";
  if (game.view !== null) status = "Reviewing move " + game.view + " of " + game.moves.length +
    (thinking ? " · engine is thinking" : "") + " — press End to return";
  $("premove-state").hidden = !premoves.length;
  $("premove-count").textContent = premoves.length + (premoves.length === 1 ? " premove queued" : " premoves queued");
  $("status").textContent = status;
  $("status").classList.toggle("reviewing", game.view !== null);

  renderMoves();
  renderStreaks(flipped, liveRecord, liveSpecial);
  $("btn-undo").disabled = game.botMatch || clock.flagged || !game.moves.length;
  var ply = shownPly(), live = game.boards.length - 1;
  $("btn-first").disabled = $("btn-prev").disabled = ply <= 0;
  $("btn-next").disabled = $("btn-last").disabled = ply >= live;
  $("evalbar").classList.toggle("flipped", flipped);
  renderPowers(shown || pos);
  syncClock();
  analyse();
}

function liveBestStreak(side, record, special) {
  if (!$("chk-grade").checked || !window.SFAnalysis || !record) return 0;
  var limit = shownPly() - 1;
  if (limit < 0) return 0;
  function validAt(ply) {
    var g = game.grades && game.grades[ply];
    return window.SFAnalysis.isValidGrade(g, record, ply, window.STOCK_ENGINE_FILE, special) ? g : null;
  }
  var sidePlies = [];
  for (var i = 0; i <= limit; i++) {
    var b = game.boards[i];
    var s = (b && b.turn) || (i % 2 === 0 ? "w" : "b");
    if (s === side) sidePlies.push(i);
  }
  if (!sidePlies.length) return 0;
  var end = sidePlies.length - 1;
  if (!validAt(sidePlies[end]) && end > 0 && validAt(sidePlies[end - 1])) end--;
  var streak = 0;
  for (var k = end; k >= 0; k--) {
    var g = validAt(sidePlies[k]);
    if (!g || g.unavailable) break;
    var isBest = g.objectiveKey === "best" || g.objectiveLabel === "Best" || g.key === "best";
    if (!isBest) break;
    streak++;
  }
  return streak;
}
function formatStreak(count) {
  if (count >= 10) return { text: count + "\u00d7 Stockfish Mode!", cls: "streak-stockfish", tier: "stockfish" };
  if (count >= 5) return { text: count + "\u00d7 Machine Mode", cls: "streak-machine", tier: "machine" };
  if (count >= 3) return { text: count + "\u00d7 Streak", cls: "streak-warm", tier: "streak" };
  return null;
}
function renderStreaks(flipped, record, special) {
  function apply(el, count) {
    if (!el) return;
    var info = formatStreak(count);
    el.className = "streak-pill" + (info ? " " + info.cls : "");
    if (!info) {
      el.hidden = true;
      el.textContent = "";
      delete el.dataset.tier;
      delete el.dataset.streak;
      el.removeAttribute("title");
      return;
    }
    el.hidden = false;
    el.textContent = info.text;
    el.dataset.tier = info.tier;
    el.dataset.streak = String(count);
    el.title = count + " consecutive Best moves";
  }
  apply($("streak-top"), liveBestStreak(flipped ? "w" : "b", record, special));
  apply($("streak-bottom"), liveBestStreak(flipped ? "b" : "w", record, special));
}

function renderMoves() {
  var body = $("moves");
  var rows = "";
  var cur = shownPly() - 1; // index into game.san of the move shown on the board
  var record = game.historyId ? historyRecord() : null;
  var special = window.SFLive ? SFLive.specialMoves() : true;
  function validLiveGrade(index) {
    var grade = game.grades && game.grades[index];
    if (!$("chk-grade").checked || !window.SFAnalysis || !record) return null;
    return window.SFAnalysis.isValidGrade(grade, record, index, window.STOCK_ENGINE_FILE, special) ? grade : null;
  }
  function cell(j) {
    if (j >= game.san.length) return "<td></td>";
    var grade = validLiveGrade(j);
    var label = grade && !grade.unavailable && (grade.label || grade.objectiveLabel);
    var key = label ? gradeKeyOf(grade) : "";
    var title = label ? gradeTitleOf(grade) : "";
    var icon = label ? '<img class="move-grade-list-icon" src="' + BADGE_ROOT + escHtml(key) + '.png" alt="" aria-hidden="true">' : "";
    var textGrade = grade && grade.unavailable ? ' <span class="move-grade" title="Unavailable">Unavailable</span>' : label ? ' <span class="move-grade grade-' + escHtml(key) + '" title="' + escHtml(title) + '" aria-label="' + escHtml(label) + '">' + escHtml(label) + "</span>" : "";
    var outcome = grade && grade.outcome ? ' <span class="outcome-pill ' + escHtml(outcomeClassOf(grade.outcome)) + '" title="' + escHtml(grade.outcome) + '">' + escHtml(grade.outcome) + "</span>" : "";
    var glitchCls = LLMRules.kindOf(game.moves[j]) ? " glitch-move" : "";
    return '<td data-ply="' + (j + 1) + '" class="' + (j === cur ? "current" : "") + glitchCls + '"><span class="move-grade-slot" title="' + escHtml(title || "Grade pending") + '">' + icon + '</span>' + escHtml(game.san[j]) + textGrade + outcome + "</td>";
  }
  for (var i = 0; i < game.san.length; i += 2) {
    rows += "<tr><td>" + (i / 2 + 1) + ".</td>" + cell(i) + cell(i + 1) + "</tr>";
  }
  body.innerHTML = rows;
  $("moves-empty").hidden = game.san.length > 0;
  $("moves-empty").textContent = game.botMatch ? "The bots are ready to play." : game.playerColor === "w"
    ? "No moves yet. You play White — make the first move."
    : "No moves yet. The engine plays White.";
  var card = body.closest(".moves-card");
  var curEl = body.querySelector("td.current");
  if (game.view === null) card.scrollTop = card.scrollHeight;
  else if (curEl) curEl.scrollIntoView({ block: "nearest" });
}

function pgn() {
  var out = analysisRules() ? '[Variant "' + analysisRules().title + '"]\n\n' :
    SFAnalysis.snapshotAnalysis({ variant: variantInfo() }) ? '[Variant "' + variantInfo().slug + '"]\n\n' : "";
  game.san.forEach(function (s, i) { out += (i % 2 === 0 ? (i / 2 + 1) + ". " : "") + s + " "; });
  if (game.over) {
    out += /White wins/.test(game.over) ? "1-0" : /Black wins/.test(game.over) ? "0-1" : "1/2-1/2";
  }
  return out.trim();
}

// ---------------------------------------------------------------- Exotic moves
// Tokens you start with in your games against the bot, and the default for
// new Duo rooms. Each room keeps the count it was created with.
var TOKENS_KEY = "sharpfish-llm-tokens";
function tokenSetting() {
  var el = $("num-tokens"), raw = el ? el.value : null;
  if (raw === null || raw === "") { try { raw = localStorage.getItem(TOKENS_KEY); } catch (_) { raw = null; } }
  return raw === null || raw === "" ? LLMRules.DEFAULT_TOKENS : LLMRules.clampTokens(Number(raw));
}
window.SFDuoCreateOptions = function () { return { tokens: tokenSetting() }; };

function setupPowers() {
  var input = $("num-tokens");
  input.max = LLMRules.MAX_TOKENS;
  input.value = tokenSetting();
  input.onchange = function () {
    var n = LLMRules.clampTokens(Number(input.value));
    input.value = n;
    try { localStorage.setItem(TOKENS_KEY, String(n)); } catch (_) { /* not remembered */ }
    // In Duo the room holds the count; either player may change it until
    // the first move, and both boards restart from the room's answer.
    if (game.duo) {
      if (game.duo.setTokens && !game.moves.length) game.duo.setTokens(n);
      return;
    }
    // Like the clock: a new count applies at once until the game has begun.
    if (!game.moves.length && pos && !pos.pending) {
      game.llmStates = null;
      pos = positionOf(llmStates()[0]);
      game.boards = [snapshot(pos, null)];
      render();
    }
  };
  Object.keys(LLMRules.KINDS).forEach(function (kind) {
    var info = LLMRules.KINDS[kind];
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "power";
    btn.dataset.kind = kind;
    btn.innerHTML = '<span class="llm-glyph" aria-hidden="true"></span><span class="power-main"><span class="power-name"></span>' +
      '<span class="power-state"></span></span><span class="llm-cost"></span>';
    btn.querySelector(".llm-glyph").textContent = info.glyph;
    btn.querySelector(".power-name").textContent = info.name;
    btn.querySelector(".llm-cost").textContent = info.cost;
    btn.querySelector(".llm-cost").title = tokenText(info.cost);
    btn.onclick = function () { choosePower(kind); };
    $(info.spell ? "llm-spells" : "llm-tricks").appendChild(btn);
  });
  // The panel is rebuilt as the game changes, so its buttons are delegated.
  $("llm-detail").onclick = function (e) {
    var btn = e.target.closest("button[data-act]");
    if (!btn) return;
    if (btn.dataset.act === "close") { cancelPower(); render(); }
    else if (btn.dataset.act === "use") armPower(infoKind);
    else if (btn.dataset.act === "pass") { if (canMove() && pos.legal.indexOf("0000") >= 0) playMove("0000"); }
    else if (btn.dataset.act === "piece") { spellPiece = btn.dataset.piece; render(); }
    else if (btn.dataset.act === "trick") choosePower(btn.dataset.kind, true);
  };
}

function tokenText(n) { return n + (n === 1 ? " token" : " tokens"); }
function cancelPower() { spellMode = null; spellPiece = null; infoKind = null; }

// What each trick and spell can do for you. While the opponent thinks this
// looks ahead as if it were your turn, so the card stays readable.
var powersShown = null; // { key, value }, reused until the position changes
function powersFor(p) {
  if (p.state && !p.pending) {
    var s = p.state, me = game.playerColor;
    var key = p.xfen + me;
    if (!powersShown || powersShown.key !== key) {
      if (s.turn !== me) s = LLMRules.parse([p.fen.split(" ")[0], me, s.castle || "-", "-", s.half, s.full, s.tok.w + "/" + s.tok.b, s.grave || "-"].join(" "));
      var value = LLMRules.powers(s);
      powersShown = { key: key, value: value, squares: function (kind) { return value[kind].squares; } };
    }
  }
  return powersShown;
}

// Pressing a trick or spell explains it, and arms it when it can be played.
function choosePower(kind, keepPiece) {
  if (infoKind === kind && !keepPiece) { cancelPower(); render(); return; }
  cancelPower();
  infoKind = kind;
  if (!keepPiece) selected = null;
  if (game.view === null && canMove() && powersFor(pos).value[kind].count) armPower(kind);
  else render();
}
function armPower(kind) {
  if (!kind || !canMove()) return;
  var moves = pos.legal.filter(function (m) { return LLMRules.kindOf(m) === kind; });
  if (!moves.length) return;
  if (kind !== "pass") { // Skip Turn waits for its own button
    spellMode = kind;
    if (kind === "drop" || kind === "reborn") {
      spellPiece = (kind === "drop" ? ["N", "P"] : ["Q", "R"]).find(function (p) { return moves.some(function (m) { return m[0] === p; }); });
    }
    if (SQUARE_SPELLS[kind] || (selected && !movesFrom(selected).length)) selected = null;
    // On a phone the card sits below the board: bring the targets into view.
    var box = boardEl.getBoundingClientRect();
    if (box.top < 0) boardEl.scrollIntoView({ block: "start", behavior: reduceMotion ? "auto" : "smooth" });
  }
  render();
}

// One tiny board per trick. "." is an empty square, ">" becomes; from/to are
// [column, row] and draw the arrow.
var POWER_DEMOS = {
  air:    { rows: ["...", ".P."], from: [1, 1], to: [2, 0] },
  self:   { rows: ["..P", "...", "B.."], from: [0, 2], to: [2, 0] },
  castle: { rows: ["KB.R"], from: [0, 0], to: [2, 0] },
  hop:    { rows: ["RP.."], from: [0, 0], to: [3, 0] },
  fig:    { rows: ["Bn"], from: [0, 0], to: [1, 0] },
  diag:   { rows: [".n", "R."], from: [0, 1], to: [1, 0] },
  knook:  { rows: [".n", "..", "R."], from: [0, 2], to: [1, 0] },
  xray:   { rows: ["Rppn"], from: [0, 0], to: [3, 0] },
  demote: { rows: ["Q>N"] },
  jet:    { rows: ["..q", "PP.", "N.."], from: [0, 2], to: [2, 0] },
  drop:   { rows: [".>N"] },
  shift:  { rows: ["B>R"] },
  evolve: { rows: ["B>Q"] },
  reborn: { rows: [".>Q"] },
  swap:   { rows: ["n>N"] },
  rook:   { rows: [".>R"] }
};
function demoHtml(kind) {
  var d = POWER_DEMOS[kind];
  if (!d) return "";
  var cols = d.rows[0].length, html = "";
  d.rows.forEach(function (row, y) {
    row.split("").forEach(function (ch, x) {
      if (ch === ">") { html += '<span class="demo-arrow">→</span>'; return; }
      var hit = d.to && d.to[0] === x && d.to[1] === y;
      html += '<span class="' + ((x + y) % 2 ? "dark" : "light") + (hit ? " hit" : "") + '">' +
        (ch === "." ? "" : '<img src="' + pieceImg(ch) + '" alt="">') + "</span>";
    });
  });
  if (d.from) {
    var ax = d.from[0] + 0.5, ay = d.from[1] + 0.5, bx = d.to[0] + 0.5, by = d.to[1] + 0.5;
    var len = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / len, uy = (by - ay) / len;
    var hx = bx - ux * 0.3, hy = by - uy * 0.3; // arrow head base
    html += '<svg viewBox="0 0 ' + cols + " " + d.rows.length + '"><path d="M' + ax + " " + ay + "L" + hx + " " + hy + '"/><polygon points="' +
      [[bx, by], [hx - uy * 0.18, hy + ux * 0.18], [hx + uy * 0.18, hy - ux * 0.18]].map(function (p) { return p[0].toFixed(3) + "," + p[1].toFixed(3); }).join(" ") + '"/></svg>';
  }
  return '<div class="demo" aria-hidden="true" style="--cols:' + cols + '">' + html + "</div>";
}

function powerDetail(live, mine) {
  var info, html;
  if (infoKind) {
    info = LLMRules.KINDS[infoKind];
    var p = powersFor(pos).value[infoKind], todo;
    if (game.over) todo = "This game is over. Start a new one to try it.";
    else if (!p.count) todo = '<strong>To unlock:</strong> ' + escHtml(p.unlock);
    else if (!live) todo = game.view !== null ? "Return to the current move to use it." :
      game.botMatch || (game.duo && game.duo.color === "v") ? "Only players can use it." : "<strong>Ready</strong> on your next turn, if the position still allows it.";
    else if (infoKind === "pass") todo = '<button type="button" class="btn btn-sm primary" data-act="pass">Skip my turn · ' + tokenText(info.cost) + "</button>";
    else if (spellMode !== infoKind) todo = '<button type="button" class="btn btn-sm primary" data-act="use">Use it now</button>';
    else if (infoKind === "drop" || infoKind === "reborn") {
      todo = "<strong>Now:</strong> choose a piece, then click a highlighted square." + '<span class="power-pieces">' +
        (infoKind === "drop" ? ["N", "P"] : ["Q", "R"]).filter(function (piece) {
          return pos.legal.some(function (m) { return m[0] === piece && LLMRules.kindOf(m) === infoKind; });
        }).map(function (piece) {
          return '<button type="button" class="spell-piece' + (spellPiece === piece ? " active" : "") + '" data-act="piece" data-piece="' + piece +
            '" aria-pressed="' + (spellPiece === piece) + '" aria-label="' + PIECE_NAMES[piece.toLowerCase()] + '"><img src="' +
            pieceImg(pos.turn === "w" ? piece : piece.toLowerCase()) + '" alt=""></button>';
        }).join("") + "</span>";
    }
    else todo = "<strong>Now:</strong> " + (SQUARE_SPELLS[infoKind] ? "click a highlighted square." :
      selected ? "click where it goes." : "pick a glowing piece, then where it goes.");
    html = '<button type="button" class="detail-close" data-act="close" aria-label="Close ' + escHtml(info.name) + '">×</button>' +
      demoHtml(infoKind) + '<div class="detail-text"><strong class="detail-name">' + escHtml(info.name) + "</strong> <span>" + tokenText(info.cost) +
      "</span><p>" + escHtml(info.text) + '</p></div><div class="detail-todo' + (p.count ? "" : " locked") + '">' + todo + "</div>";
    return html;
  }
  if (live && selected && !canPremove()) {
    var counts = {};
    movesFrom(selected).forEach(function (m) { var k = LLMRules.kindOf(m); if (k) counts[k] = (counts[k] || 0) + 1; });
    var kinds = Object.keys(counts);
    if (kinds.length) return '<div class="detail-text"><p>With tokens, this ' + PIECE_NAMES[pos.board[selected].toLowerCase()] + " can also use:</p></div>" +
      '<div class="detail-chips">' + kinds.map(function (k) {
        info = LLMRules.KINDS[k];
        return '<button type="button" class="chip" data-act="trick" data-kind="' + k + '"><span class="llm-glyph" aria-hidden="true">' + info.glyph + "</span>" +
          escHtml(info.name) + '<span class="llm-cost">' + info.cost + "</span></button>";
      }).join("") + "</div>";
  }
  return '<div class="detail-text"><p>' + (game.botMatch ? "Bots play ordinary chess. Play a bot yourself, or invite a friend, to use these." :
    !mine ? "You have no tokens left, so it's ordinary chess from here. Start a game with more to use these." :
    "Break the rules of chess, for a price. <strong>Tap any move below</strong> to see how it works, when it unlocks and where you can use it. " +
    "When you pick up a piece, violet targets on the board cost tokens.") + "</p></div>";
}

function renderPowers(p) {
  if (!p || !$("llm-card")) return;
  var tokens = p.tokens || { w: 0, b: 0 };
  ["w", "b"].forEach(function (c) {
    $("llm-count-" + c).textContent = tokens[c];
    $("llm-unit-" + c).textContent = tokens[c] === 1 ? "token" : "tokens";
    var who = game.duo ? (game.duo.color === c ? "You" : game.duo.color === "v" ? (c === "w" ? "White" : "Black") : "Friend")
      : game.botMatch ? (c === "w" ? "White" : "Black") : game.playerColor === c ? "You" : "Bot";
    $("llm-who-" + c).textContent = who;
    $("llm-side-" + c).classList.toggle("to-move", !game.over && p.turn === c);
  });
  var input = $("num-tokens");
  input.disabled = !!game.duo && (game.duo.color === "v" || game.moves.length > 0 || !game.duo.setTokens);
  // Mirror the room's count, even into a focused input once the room changes it.
  if (game.duo && (document.activeElement !== input || input.dataset.room !== String(game.duo.tokens))) {
    input.value = LLMRules.clampTokens(game.duo.tokens);
    input.dataset.room = String(game.duo.tokens);
  }
  $("llm-start-note").textContent = !game.duo
    ? "Tokens for you against the bot (0–1000) and for new Duo rooms. The bot always plays ordinary chess." +
      (game.moves.length ? " A new number applies from your next game." : "")
    : input.disabled ? "Both players started with " + tokenText(LLMRules.clampTokens(game.duo.tokens)) + ". Locked once the first move is played."
    : "Both players get this many tokens (0–1000). Either of you can change it until the first move.";

  var live = game.view === null && canMove();
  if (spellMode && !live) { spellMode = null; spellPiece = null; }
  var known = powersFor(pos);
  if (!known) return; // first position still loading
  $("llm-card").querySelectorAll(".power").forEach(function (btn) {
    var kind = btn.dataset.kind, power = known.value[kind], ready = power.count > 0;
    var n = power.squares.length;
    btn.classList.toggle("locked", !ready);
    btn.classList.toggle("active", infoKind === kind);
    btn.setAttribute("aria-pressed", infoKind === kind);
    btn.querySelector(".power-state").textContent = !ready ? power.short :
      SQUARE_SPELLS[kind] || kind === "pass" ? "Ready" : n + (n === 1 ? " piece ready" : " pieces ready");
  });
  var html = powerDetail(live, (pos.tokens || {})[game.playerColor]);
  var detail = $("llm-detail");
  if (detail.dataset.html !== html) {
    var act = detail.contains(document.activeElement) && document.activeElement.dataset;
    detail.innerHTML = html;
    detail.dataset.html = html;
    var again = act && act.piece && detail.querySelector('[data-piece="' + act.piece + '"]');
    if (again) again.focus({ preventScroll: true });
  }
}

// ---------------------------------------------------------------- Start
function syncGameMode() {
  var bots = $("game-mode").value === "bots";
  $("bot-match-options").hidden = !bots;
  $("btn-new-white").parentElement.hidden = bots;
}
$("game-mode").onchange = syncGameMode;
window.addEventListener("pageshow", syncGameMode);
syncGameMode();
["white-bot", "black-bot"].forEach(function (id) {
  BOT_GROUPS.forEach(function (group) {
    group.bots.forEach(function (b) {
      var option = document.createElement("option");
      option.value = b.id;
      option.textContent = b.name + " · " + botRating(b);
      $(id).appendChild(option);
    });
  });
});
$("white-bot").value = "stockfish";
$("black-bot").value = "stockfish";
$("btn-bot-match").onclick = function () { newGame("w", true); };
$("btn-new-white").onclick = function () { newGame("w"); };
$("btn-new-black").onclick = function () { newGame("b"); };
$("btn-undo").onclick = takeBack;
// A new time control applies at once until you have moved, otherwise next game.
$("sel-clock").onchange = function () { if (!playerMoveCount() && !game.over) { resetClock(); render(); } };
$("btn-cancel-premoves").onclick = function () { clearPremoves(); render(); };
$("btn-flip").onclick = function () { game.flipped = !game.flipped; render(); };
$("btn-copy").onclick = function () {
  var btn = this;
  navigator.clipboard.writeText(pgn()).then(function () {
    btn.textContent = "Copied!";
    setTimeout(function () { btn.textContent = "Copy PGN"; }, 1200);
  });
};
$("rng-elo").oninput = function () {  // live label while dragging
  var b = sliderBot();
  $("elo-out").textContent = botRating(b);
};
$("rng-elo").onchange = function () { chooseBot(sliderBot()); };
$("btn-first").onclick = function () { viewPly(0); };
$("btn-prev").onclick = function () { viewPly(shownPly() - 1); };
$("btn-next").onclick = function () { viewPly(shownPly() + 1); };
$("btn-last").onclick = function () { viewPly(Infinity); };
$("moves").onclick = function (e) {
  var td = e.target.closest("td[data-ply]");
  if (td) viewPly(Number(td.dataset.ply));
};
document.addEventListener("keydown", function (e) {
  if (e.key === "Escape") {
    var guideModal = $("grades-guide-modal");
    if (guideModal && !guideModal.hidden) { closeGradesGuide(); return; }
    cancelPower();
    clearPremoves(); render(); return;
  }
  if (e.altKey || e.ctrlKey || e.metaKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  var to = { ArrowLeft: shownPly() - 1, ArrowRight: shownPly() + 1, ArrowUp: 0, ArrowDown: Infinity, Home: 0, End: Infinity }[e.key];
  if (to === undefined || !game.boards.length) return;
  e.preventDefault();
  viewPly(to);
});
// Clicking the board while reviewing jumps back to the game.
boardEl.addEventListener("pointerdown", function (e) {
  if (game.view === null || e.button > 0) return;
  e.stopPropagation();
  viewPly(Infinity);
}, true);
$("chk-eval").onchange = toggleEval;
if (window.SFSound) SFSound.bindToggle($("chk-sound"));
var gradingSupported = !!window.SFAnalysis && !!SFAnalysis.engineForRecord({ variant: variantInfo() }) && SFAnalysis.supportsRecord({ variant: variantInfo() });
$("chk-grade").checked = window.SFLive ? window.SFLive.init() : false;
if (!gradingSupported) {
  $("chk-grade").checked = false; $("chk-grade").disabled = true;
  $("grade-status").textContent = "Move grading is available for standard chess.";
}
// Great/Brilliant needs extra engine evidence; its own switch (persisted by
// SFLive) cancels the in-flight grade and regrades with the new setting.
$("chk-special-grades").checked = window.SFLive ? SFLive.specialMoves() : true;
$("chk-special-grades").disabled = !gradingSupported;
$("chk-special-grades").onchange = function () { if (window.SFLive) SFLive.setSpecialMoves(this.checked); render(); };
$("chk-grade").onchange = function () { if (window.SFLive) window.SFLive.toggle(this.checked); render(); };

// Live Grading v2 controls (synced via localStorage with analysis.html)
function syncGradingControls() {
  var styleSel = $("live-grading-style");
  var eloSel = $("live-target-elo");
  var fxChk = $("live-grade-fx");
  if (styleSel) {
    styleSel.value = window.SFLive ? SFLive.style() : "spicy";
    styleSel.disabled = !gradingSupported;
  }
  if (eloSel) {
    eloSel.value = window.SFLive ? String(SFLive.targetElo()) : "engine";
    eloSel.disabled = !gradingSupported;
  }
  if (fxChk) {
    fxChk.checked = gradeFxEnabled;
    fxChk.disabled = !gradingSupported;
  }
  boardEl.classList.toggle("grade-fx-on", gradeFxEnabled);
}
syncGradingControls();
if (analysisRules()) {
  // These games use the Objective grades only, so style and special probes do not apply.
  ["live-grading-style", "chk-special-grades"].forEach(function (id) { if ($(id)) $(id).closest("label").hidden = true; });
  $("chk-eval").closest("label").querySelector(".field-note").textContent = analysisRules().title + " engine";
}
if ($("live-grading-style")) {
  $("live-grading-style").onchange = function () {
    if (window.SFLive) SFLive.setOptions({ style: this.value });
    render();
  };
}
if ($("live-target-elo")) {
  $("live-target-elo").onchange = function () {
    if (window.SFLive) SFLive.setOptions({ targetElo: this.value });
    render();
  };
}
if ($("live-grade-fx")) {
  $("live-grade-fx").onchange = function () {
    gradeFxEnabled = !!this.checked;
    writeGradeFx(gradeFxEnabled);
    boardEl.classList.toggle("grade-fx-on", gradeFxEnabled);
  };
}
function syncStoredGradingPrefs() {
  gradeFxEnabled = readGradeFx();
  if (window.SFLive) {
    var storedStyle = null, storedElo = null;
    try {
      storedStyle = localStorage.getItem("sharpfish.gradingStyle");
      storedElo = localStorage.getItem("sharpfish.targetElo");
    } catch (_) {}
    var opts = {};
    if (storedStyle !== null) opts.style = storedStyle;
    if (storedElo !== null) opts.targetElo = storedElo;
    if (opts.style !== undefined || opts.targetElo !== undefined) SFLive.setOptions(opts);
  }
  syncGradingControls();
  render();
}
window.addEventListener("storage", function (e) {
  if (!e.key || e.key === "sharpfish.gradingStyle" || e.key === "sharpfish.targetElo" || e.key === GRADE_FX_KEY) {
    syncStoredGradingPrefs();
  }
});
window.addEventListener("pageshow", syncStoredGradingPrefs);

// Move Grades Guide Modal (rendered dynamically from SFAnalysis.GRADE_META)
var GUIDE_CATEGORIES = [
  { id: "positive",  title: "Special Positive" },
  { id: "clock",     title: "Clock & Premove" },
  { id: "trap",      title: "Trap & Chaos" },
  { id: "negative",  title: "Special Negative" },
  { id: "context",   title: "Context & Neutral" },
  { id: "objective", title: "Objective Core" }
];
var TIER_LABELS = { classic: "Classic", expressive: "Expressive", spicy: "Spicy" };
var gradesGuideBuilt = false;

function buildGradesGuide() {
  var body = $("grades-guide-body");
  if (!body || gradesGuideBuilt || !window.SFAnalysis || !window.SFAnalysis.GRADE_META) return;
  var meta = window.SFAnalysis.GRADE_META;
  var keys = Array.isArray(window.SFAnalysis.ALL_LABELS) ? window.SFAnalysis.ALL_LABELS : Object.keys(meta);
  var grouped = Object.create(null);
  keys.forEach(function (key) {
    var entry = meta[key];
    if (!entry) return;
    var cat = entry.category || "other";
    (grouped[cat] || (grouped[cat] = [])).push(entry);
  });
  var html = "";
  var renderedCats = Object.create(null);
  function renderGroup(catId, title) {
    var list = grouped[catId];
    if (!list || !list.length) return;
    renderedCats[catId] = true;
    html += '<section class="guide-group" data-category="' + escHtml(catId) + '">';
    html += '<h3 class="guide-group-title">' + escHtml(title) + ' (' + list.length + ')</h3>';
    html += '<div class="guide-grid">';
    list.forEach(function (entry) {
      var styleKey = entry.style || "classic";
      var tierLabel = TIER_LABELS[styleKey] || styleKey;
      var gInfo = window.SFAnalysis.GRADE_GUIDE && window.SFAnalysis.GRADE_GUIDE[entry.key];
      html += '<article class="guide-item" data-grade-key="' + escHtml(entry.key) + '" style="--grade-accent:' + escHtml(entry.color || "#1fa3b8") + '">';
      html += '<img class="guide-coin" src="' + BADGE_ROOT + escHtml(entry.key) + '.png" alt="' + escHtml(entry.label) + '" width="30" height="30" loading="lazy">';
      html += '<div class="guide-meta"><div class="guide-head">';
      html += '<span class="guide-name">' + escHtml(entry.label) + '</span>';
      html += '<span class="guide-tier tier-' + escHtml(styleKey) + '">' + escHtml(tierLabel) + '</span>';
      html += '</div><p class="guide-desc">' + escHtml(entry.shortDesc || "") + '</p>';
      if (gInfo && gInfo.howToAcquire) {
        html += '<p class="guide-how"><strong>How to acquire:</strong> ' + escHtml(gInfo.howToAcquire) + '</p>';
      }
      html += '<a class="guide-example-link" href="guide.html#grade-' + escHtml(entry.key) + '">See verified example →</a>';
      html += '</div></article>';
    });
    html += '</div></section>';
  }
  GUIDE_CATEGORIES.forEach(function (cat) { renderGroup(cat.id, cat.title); });
  Object.keys(grouped).forEach(function (catId) { if (!renderedCats[catId]) renderGroup(catId, catId); });
  body.innerHTML = html;
  gradesGuideBuilt = true;
}
function openGradesGuide() {
  var modal = $("grades-guide-modal");
  if (!modal) return;
  buildGradesGuide();
  modal.hidden = false;
  var closeBtn = $("btn-grades-guide-close");
  if (closeBtn) closeBtn.focus();
}
function closeGradesGuide() {
  var modal = $("grades-guide-modal");
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  var trigger = $("btn-grades-guide");
  if (trigger) trigger.focus();
}
if ($("btn-grades-guide")) $("btn-grades-guide").onclick = openGradesGuide;
if ($("btn-grades-guide-close")) $("btn-grades-guide-close").onclick = closeGradesGuide;
if ($("grades-guide-modal")) {
  $("grades-guide-modal").addEventListener("click", function (e) {
    if (e.target === this) closeGradesGuide();
  });
}

(function start() {
  if (!window.ENGINE_FILE) {
    $("status").textContent = "No engine found. Run ./make-web.sh first.";
    return;
  }
  engine = new Engine(window.ENGINE_FILE);
  $("evalbar").classList.toggle("off", !$("chk-eval").checked); // off unless ticked
  var evalFile = window.SFAnalysis ? SFAnalysis.engineForRecord({ variant: variantInfo() }) : window.STOCK_ENGINE_FILE;
  if (evalFile) {
    evalEngine = new Engine(evalFile);
    evalEngine.worker.onerror = function () { $("evalbar").classList.add("off"); evalEngine = null; };
    evalEngine.request(["uci"], function (l) { return l === "uciok"; });
  } else {
    $("evalbar").classList.add("off");
  }
  engine.worker.onerror = function (e) {
    $("status").textContent = "Engine failed to load: " + (e.message || "unknown error");
  };
  renderBots();
  setupPowers();
  engine.request(["uci"], function (l) { return l === "uciok"; }).then(function (lines) {
    var id = lines.find(function (l) { return l.indexOf("id name ") === 0; });
    var name = id ? id.slice(8) : "Engine";
    engineName = name;
    document.title = "Sharpfish · " + name.replace(/ \(based on.*\)/, "");
    render();
  });
  setStrength();
  newGame("w", false, true);
})();
