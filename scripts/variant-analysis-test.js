#!/usr/bin/env node
"use strict";
const assert = require("node:assert/strict");
const core = require("../site/analysis-core.js");
const scp = fen => ({ variant: { slug: "scp-096", supported: false }, moves: ["e2e4"], boards: [{ fen }] });
const fen = "rnbqkbnr/pppppppp/8/3*4/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
assert(core.supportsRecord(scp(fen)), "old saved SCP records must become analyzable");
assert(core.supportsRecord({ variant: { slug: "alternating-colors", supported: false } }));
assert(core.supportsRecord({ variant: { slug: "sufferfish", supported: false } }));
assert.equal(core.supportsRecord({ variant: { slug: "unknown-custom", supported: false } }), false);
assert.equal(core.analysisFen(scp(fen), 0), core.START_FEN, "remove SCP and merge empty squares");
assert.equal(core.analysisFen(scp("4k3/8/8/8/8/8/4P3/4K3 w KQkq e6 0 10"), 0), "4k3/8/8/8/8/8/4P3/4K3 w - - 0 10", "repair absent rooks and stale EP");
assert.throws(() => core.analysisFen(scp("8/8/8/8/8/8/4P3/4K2* b - - 0 1"), 0), /king/i);
assert.throws(() => core.analysisFen(scp("4k3/8/4*3/8/8/8/4R3/4K3 w - - 0 1"), 0), /check/i, "removing the blocker cannot leave the other king already checked");
assert.throws(() => core.analysisFen(scp("4k3/8/4?3/8/8/8/4P3/4K3 w - - 0 1"), 0), /FEN/i);

// Antichess and Crazyhouse: own engine, Objective grades, tolerant parsing.
const own = (slug, extra) => Object.assign({ variant: { slug, supported: true, analysisMode: "standard-snapshot" }, moves: ["e2e4"], boards: [] }, extra);
assert.equal(core.snapshotAnalysis(own("crazyhouse")), false, "records saved before own-engine analysis upgrade too");
assert.equal(core.engineForRecord(own("crazyhouse")), null, "no engine without a registry");
globalThis.SHARPFISH_ANALYSIS_ENGINES = { crazyhouse: "/zh.js" }; globalThis.STOCK_ENGINE_FILE = "stock.js";
assert.equal(core.engineForRecord(own("crazyhouse")), "/zh.js");
assert.equal(core.engineForRecord(own("antichess")), null, "never falls back to the wrong rules");
assert.equal(core.engineForRecord(own("alternating-colors")), "stock.js", "engine-only rules keep stock Stockfish");
globalThis.SHARPFISH_RULES = "antichess"; globalThis.ENGINE_FILE = "engine/local.js";
assert.equal(core.engineForRecord(own("antichess")), "engine/local.js", "single-variant pages use their own engine");
assert.notEqual(core.historyKey(own("crazyhouse"), 1), core.historyKey({ moves: ["e2e4"] }, 1));
assert.equal(core.parsePgn('[Variant "Crazyhouse"]\n\n1. e4 d5 2. exd5 Qxd5 3. N@f3 @e6 *').variant, "crazyhouse");
assert.equal(core.parsePgn('[Variant "Antichess"]\n\n1. e4 b5 2. a8=K *').variant, "antichess");
assert.throws(() => core.parsePgn("1. e4 N@f3 *"), /Invalid SAN/, "no drops in ordinary chess");
assert.throws(() => core.parsePgn('[Variant "Antichess"]\n\n1. O-O *'), /Invalid SAN/, "no castling in Antichess");
assert.throws(() => core.parsePgn('[Variant "Horde"]\n\n1. e4 *'), /Unsupported PGN variant/);
assert.equal(core.applyBoard({}, "N@f3", "b").f3, "n");
assert.equal(core.applyBoard({ f3: "P" }, "N@f3", "b"), null);
const ev = (cp, pv) => ({ cp, mate: null, depth: 8, pv });
const pos = { fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[] w KQkq - 0 1", legal: ["e2e4", "g1f3"] };
for (const style of ["classic", "spicy"]) {
  const bad = core.classify({ best: ev(40, ["g1f3"]), played: ev(-400, ["e2e4", "P@e6", "e4e5"]), side: "w", rules: "crazyhouse", pos, move: "e2e4", style, moveMeta: { wasPremove: true } });
  assert(["blunder", "disaster"].includes(bad.key), bad.key);
  assert.deepEqual([bad.spiceTags, bad.trap, bad.refutation.move], [[], null, "P@e6"], "engine reply is the refutation");
}
const a = scp(fen), b = scp(fen.replace("3*4", "4*3"));
assert.notEqual(core.historyKey(a, 1), core.historyKey(b, 1), "same UCI moves with a different variant snapshot cannot share grades");
assert.equal(a.boards[0].fen, fen, "projection never edits recorded replay");
const grades = Array.from({ length: 10 }, () => ({ side: "b", legalMoveCount: 20, qualityLossCp: 0 }));
const performance = core.performanceSummary({ moves: Array(10).fill("e2e4"), boards: Array(10).fill({ turn: "w", legal: ["e2e4"] }) }, grades);
assert.equal(performance.b.analyzed, 10, "performance uses analysis-side metadata");
assert.equal(performance.b.decisions, 10, "performance uses standard legal choices");
assert.equal(performance.b.elo, 2800);
// Courier and Remorse: rules bind both players, so records saved for stock
// analysis upgrade to their own engine.
const start = core.START_FEN + " courier=d2,f7";
const courier = extra => own("courier", Object.assign({ boards: [{ fen: start }] }, extra));
for (const slug of ["courier", "remorse"]) assert.equal(core.snapshotAnalysis(own(slug)), false, slug + " is graded by its own engine");
assert.equal(core.startFenOf(courier()), start, "saved games name their couriers on the first board");
assert.equal(core.startFenOf(courier({ startFen: start, boards: [] })), start);
assert.equal(core.startFenOf(own("remorse", { boards: [{ fen: core.START_FEN }] })), null);
assert.equal(core.historyKey(courier(), 1), core.historyKey(courier({ boards: [], meta: { courierFen: start } }), 1));
assert.notEqual(core.historyKey(courier(), 1), core.historyKey(courier({ boards: [{ fen: start.replace("d2", "a2") }] }), 1), "other couriers, other game");
assert.match(core.courierStart(), / courier=[a-h]2,[a-h]7$/);
assert.deepEqual(core.guiltAfter({ board: { e4: "P", d5: "p", a1: "R" }, guilty: [] }, "e4d5").guilty, ["d5"]);
assert.deepEqual(core.guiltAfter({ board: { d5: "Q", e4: "B" }, guilty: ["d5"] }, "d5d4").guilty, [], "recovers beside a bishop");
assert.deepEqual(core.guiltAfter({ board: { d5: "Q", e4: "B" }, guilty: ["d5"] }, "d5d8").guilty, ["d8"], "must also end beside it");
console.log("PASS own-engine variants, legacy variant support, SCP projection/validation, metadata repair, immutable snapshots, distinct fingerprints and standard performance decisions");
