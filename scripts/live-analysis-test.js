#!/usr/bin/env node
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const pending = [], statuses = [], saved = [], store = new Map();
const context = {
  localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
  STOCK_ENGINE_FILE: "test-engine",
  SFAnalysis: {
    supportsRecord: () => true,
    historyKey: (record, ply) => record.moves.slice(0, ply).join(" "),
    isValidGrade: (grade, record, index, engine, specialMoves) => !!grade && grade.specialMoves === specialMoves,
    Analyzer: class {
      grade(record, index, options) { return new Promise((resolve, reject) => { this.reject = reject; pending.push({ index, options, resolve, reject }); }); }
      dispose() { if (this.reject) this.reject(Object.assign(new Error("cancelled"), { name: "AbortError" })); }
    }
  },
  SFHistory: { updateGrades: async (id, revision, patch) => saved.push(patch) },
  SFAppHooks: { onGradeStatus: text => statuses.push(text), setGrade: () => {} }
};
context.window = context;
context.SFAnalysis.createAnalyzer = () => new context.SFAnalysis.Analyzer();
context.SFAnalysis.engineForRecord = () => context.STOCK_ENGINE_FILE;
context.SFAnalysis.variantRules = () => null;
vm.runInNewContext(fs.readFileSync(require.resolve("../site/live-analysis.js"), "utf8"), context);
const settle = () => new Promise(resolve => setImmediate(resolve));
(async () => {
  const live = context.SFLive;
  assert.equal(live.init(), false);
  assert.equal(live.specialMoves(), true);
  live.schedule({ id: "game", revision: 1, moves: ["a", "b", "c"], grades: {} });
  live.toggle(true);
  assert.equal(pending[0].index, 2, "latest live move is graded before the older backlog");
  pending.shift().resolve({ specialMoves: true });
  await settle();
  assert.equal(pending[0].index, 1, "older moves are filled in afterward");
  live.setSpecialMoves(false);
  await settle();
  assert.equal(pending.at(-1).index, 2);
  assert.equal(pending.at(-1).options.specialMoves, false, "special-grade preference reaches the engine");
  assert.equal(store.get("sharpfish-special-grading"), "0");
  live.toggle(false);
  const count = pending.length;
  await settle();
  assert.equal(pending.length, count, "turning grading off cancels instead of draining the backlog");
  assert(saved.length > 0);
  pending.length = 0;
  live.schedule({ id: "retry-game", revision: 1, moves: ["Be2", "reply"], grades: {} });
  live.toggle(true);
  pending.shift().resolve({ specialMoves: false });
  await settle();
  assert.equal(pending[0].index, 0);
  pending.shift().reject(new Error("temporary engine failure"));
  await settle();
  assert.equal(pending[0].index, 0, "a failed Be2 grade is retried automatically");
  pending.shift().resolve({ specialMoves: false });
  await settle();
  assert.equal(statuses.at(-1), "Moves graded");
  live.cancel();
  live.schedule({ id: "bounded", revision: 1, moves: ["old-line"], grades: {} });
  pending.shift().reject(new Error("persistent failure"));
  await settle();
  pending.shift().reject(new Error("persistent failure"));
  await settle();
  assert.equal(pending.length, 0, "persistent failures stop after two bounded attempts");
  assert.match(statuses.at(-1), /could not be graded/);
  live.schedule({ id: "bounded", revision: 2, moves: ["new-line"], grades: {} });
  assert.equal(pending[0].index, 0, "a failure at the same index on an old line does not skip a new move");
  live.toggle(false);
  await settle();
  live.cancel(); pending.length = 0;
  const delivered = [];
  context.SFAppHooks.setGrade = (index, grade, id, revision) => delivered.push({ index, id, revision });
  let releaseSave;
  context.SFHistory.updateGrades = (id, revision) => revision === 1 ? new Promise(resolve => { releaseSave = resolve; }) : Promise.resolve();
  live.schedule({ id: "save-race", revision: 1, moves: ["Be2"], grades: {} });
  live.toggle(true);
  pending.shift().resolve({ specialMoves: false });
  await settle();
  live.schedule({ id: "save-race", revision: 2, moves: ["Be2", "reply"], grades: {} });
  assert(delivered.some(g => g.index === 0 && g.revision === 2), "a completed grade is delivered to the newer game revision while its original save is pending");
  releaseSave(); await settle();
  live.toggle(false); await settle();

  // Grading v2: style/targetElo localStorage sync, moveMeta forwarding, live retrospective reclassifyGame, and instant setOptions.
  const realCore = require("../site/analysis-core.js");
  const v2Store = new Map([
    ["sharpfish-live-grading", "1"],
    ["sharpfish.gradingStyle", "expressive"],
    ["sharpfish.targetElo", "1600"]
  ]);
  const v2Pending = [], v2Saved = [], v2Batches = [];
  const v2Context = {
    localStorage: { getItem: key => v2Store.get(key) ?? null, setItem: (key, value) => v2Store.set(key, value) },
    STOCK_ENGINE_FILE: "test-engine-v2",
    SFAnalysis: Object.assign({}, realCore, {
      Analyzer: class {
        grade(record, index, options) {
          return new Promise((resolve, reject) => {
            this.reject = reject;
            v2Pending.push({ record, index, options, resolve, reject });
          });
        }
        dispose() { if (this.reject) this.reject(Object.assign(new Error("cancelled"), { name: "AbortError" })); }
      }
    }),
    SFHistory: { updateGrades: async (id, revision, patch) => v2Saved.push({ id, revision, patch }) },
    SFAppHooks: {
      onGradeStatus: () => {},
      setGrades: (patch, id, revision, meta) => v2Batches.push({ patch, id, revision, meta })
    }
  };
  v2Context.window = v2Context;
  v2Context.SFAnalysis.createAnalyzer = () => new v2Context.SFAnalysis.Analyzer();
  v2Context.SFAnalysis.engineForRecord = () => v2Context.STOCK_ENGINE_FILE;
  vm.runInNewContext(fs.readFileSync(require.resolve("../site/live-analysis.js"), "utf8"), v2Context);
  const v2Live = v2Context.SFLive;
  assert.equal(v2Live.init(), true);
  assert.equal(v2Live.style(), "expressive", "loads sharpfish.gradingStyle from localStorage");
  assert.equal(v2Live.targetElo(), 1600, "loads sharpfish.targetElo from localStorage");

  const metaRec = {
    id: "v2-live-game",
    revision: 1,
    startFen: "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
    moves: ["f3g5", "g8h6"],
    san: ["Ng5", "Nh6"],
    moveMeta: [
      { movetimeMs: 500, clockRemainingMs: 120000, wasPremove: true },
      { movetimeMs: 1200, clockRemainingMs: null, wasPremove: false }
    ],
    grades: {}
  };
  v2Live.schedule(metaRec);
  assert.equal(v2Pending.length, 1);
  assert.equal(v2Pending[0].index, 1);
  assert.equal(v2Pending[0].options.style, "expressive");
  assert.equal(v2Pending[0].options.targetElo, 1600);
  assert.deepEqual(v2Pending[0].options.moveMeta, metaRec.moveMeta[1], "passes moveMeta[index] to analyzer.grade");

  // Switch to spicy BEFORE resolving; setOptions persists to localStorage without cancelling Stockfish.
  const gradeCallsBefore = v2Pending.length;
  v2Live.setOptions({ style: "spicy", targetElo: "engine" });
  assert.equal(v2Store.get("sharpfish.gradingStyle"), "spicy");
  assert.equal(v2Store.get("sharpfish.targetElo"), "engine");
  assert.equal(v2Pending.length, gradeCallsBefore, "setOptions does not restart Stockfish");

  // Build realistic v2 grades with raw probe evidence to verify 2-ply retrospective Swindle + Sprung! and instant setOptions reclassification.
  const makeGrade = (ply, side, opts) => {
    const raw = Object.assign({ best: opts.best, played: opts.played }, opts.extraRaw || {});
    const classified = realCore.classify(Object.assign({ side, raw, style: "spicy", targetElo: "engine", specialMoves: true }, opts));
    return Object.assign(classified, {
      playedMove: metaRec.moves[ply],
      bestMove: opts.bestMove || metaRec.moves[ply],
      side,
      depth: 16,
      raw,
      specialEvidence: opts.specialEvidence || null,
      moveMeta: metaRec.moveMeta[ply],
      historyKey: realCore.historyKey(metaRec, ply + 1),
      config: { model: "centipawn", movetime: 2000, specialMoves: true, engine: "test-engine-v2", version: realCore.VERSION }
    });
  };

  // Resolve ply 1 (Black plays Nh6 falling into the trap, turning -460 for White into +120 for White).
  v2Pending.shift().resolve(makeGrade(1, "b", {
    best: { cp: -460, depth: 16, pv: ["d7d5"] },
    played: { cp: 120, depth: 16, pv: ["g8h6"] },
    bestMove: "d7d5"
  }));
  await settle();

  // Now ply 0 is requested with White's premove moveMeta and current spicy/engine options.
  assert.equal(v2Pending.length, 1);
  assert.equal(v2Pending[0].index, 0);
  assert.equal(v2Pending[0].options.style, "spicy");
  assert.equal(v2Pending[0].options.targetElo, "engine");
  assert.deepEqual(v2Pending[0].options.moveMeta, metaRec.moveMeta[0]);

  // Resolve ply 0: White was dead lost (-400), played a tricky sharp try, and Black's ply 1 flipped eval to +120 -> Swindle + Sprung!
  v2Pending.shift().resolve(makeGrade(0, "w", {
    best: { cp: -400, depth: 16, pv: ["d2d3"] },
    played: { cp: -460, depth: 16, pv: ["f3g5"] },
    bestMove: "d2d3",
    extraRaw: {
      afterReply1: { cp: -460, pv: ["d7d5"] },
      afterReply2: { cp: 120, pv: ["g8h6", "g5f7"] },
      probes: { shallow: { cp: -300, pv: ["g8h6"] } }
    }
  }));
  await settle();
  const latestBatch = v2Batches.at(-1);
  assert.equal(latestBatch.meta.newIndex, 0);
  assert.equal(latestBatch.patch[0].key, "swindle", "2-ply retrospective reclassifyGame upgrades ply 0 to Swindle live");
  assert.equal(latestBatch.patch[0].outcome, "Sprung!", "retrospective outcome pill Sprung! set live");

  // Instant re-grade via setOptions({ style: "classic" }) downgrades Swindle without calling Stockfish.
  const callsBeforeRegrade = v2Pending.length;
  v2Live.setOptions({ style: "classic", targetElo: 800 });
  assert.equal(v2Pending.length, callsBeforeRegrade, "instant re-grade runs synchronously with zero engine calls");
  const regradeBatch = v2Batches.at(-1);
  assert.equal(regradeBatch.meta.reclassified, true, "reclassification batch is flagged so audio does not double-play");
  assert.notEqual(regradeBatch.patch[0].key, "swindle", "classic style removes spicy Swindle label immediately");

  // Switching back to spicy restores Swindle immediately without engine calls.
  v2Live.setOptions({ style: "spicy", targetElo: "engine" });
  assert.equal(v2Pending.length, callsBeforeRegrade);
  assert.equal(v2Batches.at(-1).patch[0].key, "swindle", "switching back to spicy restores Swindle synchronously");
  v2Live.toggle(false);
  await settle();

  // Verify app.js live grading helpers: gradeKeyOf, gradeTitleOf, outcomeClassOf, streak tiers, and deduplicated playGrade audio.
  const appSource = fs.readFileSync(require.resolve("../site/app.js"), "utf8");
  function extractDecl(name) {
    const start = appSource.indexOf("function " + name + "(");
    assert.notEqual(start, -1, `site/app.js must define ${name}()`);
    const open = appSource.indexOf("{", start);
    let depth = 0, quote = null, escaped = false;
    for (let i = open; i < appSource.length; i++) {
      const ch = appSource[i];
      if (quote) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === "\"" || ch === "'" || ch === "`") { quote = ch; continue; }
      if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) return appSource.slice(start, i + 1);
    }
    throw new Error(`unterminated declaration: ${name}`);
  }
  const playedAudio = [];
  let appRenders = 0;
  const appCtx = {
    window: null,
    SFAnalysis: realCore,
    STOCK_ENGINE_FILE: "test-engine-v2",
    SFSound: { playGrade: key => { playedAudio.push(key); return true; } },
    playedGradeAudio: Object.create(null),
    pendingFxPopPly: null,
    game: { historyId: "g1", historyRevision: 1, moves: [], boards: [], grades: {}, view: null },
    shownPly: () => appCtx.game.moves.length,
    $: id => id === "chk-grade" ? { checked: true } : null,
    render: () => { appRenders++; }
  };
  appCtx.window = appCtx;
  vm.createContext(appCtx);
  for (const fn of ["gradeKeyOf", "gradeTitleOf", "outcomeClassOf", "applyIncomingGrades", "liveBestStreak", "formatStreak"]) {
    vm.runInContext(extractDecl(fn), appCtx);
  }
  assert.equal(appCtx.gradeKeyOf({ key: "flex", label: "Style Points" }), "flex");
  assert.equal(appCtx.gradeKeyOf({ key: "galaxy_brain", label: "Galaxy Brain" }), "galaxy_brain");
  assert.equal(appCtx.gradeKeyOf({ label: "Think-Tank Blunder" }), "think_tank");
  assert.equal(appCtx.gradeKeyOf({ label: "Good" }), "good");
  assert.equal(appCtx.gradeTitleOf({ label: "Brilliant", explanation: "Nxe5!! sacrifices the knight." }), "Brilliant — Nxe5!! sacrifices the knight.");
  assert.equal(appCtx.gradeTitleOf({ label: "Best" }), "Best");
  assert.equal(appCtx.outcomeClassOf("Sprung!"), "outcome-sprung");
  assert.equal(appCtx.outcomeClassOf("Got away with it"), "outcome-escaped");
  assert.equal(appCtx.outcomeClassOf("Punished"), "outcome-punished");
  assert.equal(appCtx.outcomeClassOf("Sidestepped"), "outcome-sidestepped");
  assert.equal(appCtx.outcomeClassOf("Missed punishment"), "outcome-missed");

  // Audio deduplication + FX pop trigger
  appCtx.game.moves = ["e2e4", "e7e5"];
  const hk0 = realCore.historyKey({ startFen: null, moves: appCtx.game.moves }, 1);
  const hk1 = realCore.historyKey({ startFen: null, moves: appCtx.game.moves }, 2);
  appCtx.applyIncomingGrades({ 1: { key: "brilliant", label: "Brilliant", historyKey: hk1 } }, "g1", 1, { newIndex: 1 });
  assert.deepEqual(playedAudio, ["brilliant"], "plays audio once on newly graded move");
  assert.equal(appCtx.pendingFxPopPly, 1, "marks latest square for fx-pop");
  appCtx.pendingFxPopPly = null;
  appCtx.applyIncomingGrades({ 1: { key: "brilliant", label: "Brilliant", historyKey: hk1 } }, "g1", 1, { newIndex: 1 });
  assert.deepEqual(playedAudio, ["brilliant"], "duplicate delivery for same ply does not double-play audio");
  appCtx.applyIncomingGrades({ 0: { key: "swindle", label: "Swindle", historyKey: hk0 }, 1: { key: "best", label: "Best", historyKey: hk1 } }, "g1", 1, { reclassified: true });
  assert.deepEqual(playedAudio, ["brilliant"], "reclassification never triggers extra grade audio");
  assert.equal(appCtx.pendingFxPopPly, null, "reclassification does not trigger fx-pop");

  // Accuracy streak tiers (3-4x Streak, 5-9x Machine Mode, 10+x Stockfish Mode!, resets on break)
  assert.equal(appCtx.formatStreak(2), null);
  assert.equal(appCtx.formatStreak(3).text, "3× Streak");
  assert.equal(appCtx.formatStreak(4).text, "4× Streak");
  assert.equal(appCtx.formatStreak(5).text, "5× Machine Mode");
  assert.equal(appCtx.formatStreak(9).text, "9× Machine Mode");
  assert.equal(appCtx.formatStreak(10).text, "10× Stockfish Mode!");

  const streakMoves = Array.from({ length: 20 }, (_, i) => i % 2 === 0 ? "e2e4" : "e7e5");
  const streakRec = { id: "s1", startFen: null, moves: streakMoves };
  appCtx.game.moves = streakMoves;
  appCtx.game.boards = streakMoves.map((_, i) => ({ turn: i % 2 === 0 ? "w" : "b" }));
  appCtx.game.grades = {};
  for (let i = 0; i < 20; i++) {
    appCtx.game.grades[i] = {
      key: i % 2 === 0 ? (i === 4 ? "brilliant" : "best") : "good",
      objectiveKey: i % 2 === 0 ? "best" : "good",
      objectiveLabel: i % 2 === 0 ? "Best" : "Good",
      version: realCore.VERSION,
      model: "centipawn",
      depth: 16,
      historyKey: realCore.historyKey(streakRec, i + 1),
      config: { model: "centipawn", movetime: 2000, specialMoves: true, engine: "test-engine-v2", version: realCore.VERSION }
    };
  }
  assert.equal(appCtx.liveBestStreak("w", streakRec, true), 10, "counts 10 consecutive White Best/Brilliant moves");
  assert.equal(appCtx.liveBestStreak("b", streakRec, true), 0, "Black has 0 streak on Good moves");
  // Break White's streak at the latest White ply (index 18)
  appCtx.game.grades[18].objectiveKey = "inaccuracy";
  appCtx.game.grades[18].objectiveLabel = "Inaccuracy";
  appCtx.game.grades[18].key = "inaccuracy";
  assert.equal(appCtx.liveBestStreak("w", streakRec, true), 0, "streak resets cleanly when broken");

  console.log("PASS latest-first grading, settings, cancellation, bounded retry, changed lines, grade delivery, v2 options, moveMeta, live retrospective reclassifyGame, instant setOptions, streaks and audio deduplication");
})().catch(error => { console.error(error); process.exitCode = 1; });
