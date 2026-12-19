#!/usr/bin/env node
"use strict";
const assert = require("node:assert/strict");
const core = require("../site/analysis-core.js");

function record(count, initial = "w", forced = false) {
  return { moves: Array.from({ length: count }, (_, i) => String(i)),
    boards: Array.from({ length: count }, (_, i) => ({ turn: i % 2 ? initial === "w" ? "b" : "w" : initial, legal: forced ? ["one"] : ["one", "two"] })) };
}
const game = record(12);
const grades = game.moves.map((_, i) => core.classify({ loss: i % 2 ? 50 : 20 }));
const result = core.performanceSummary(game, grades);
assert(Math.abs(result.w.accuracy - 100 * Math.exp(-0.1)) < 1e-9);
assert(result.w.elo > result.b.elo, "better decisions produce a higher performance estimate");
assert.equal(result.w.averageLossCp, 20);
assert.equal(result.b.averageLossCp, 50);
assert.equal(result.w.analyzed, 6);
assert.equal(result.w.decisions, 6);
assert(Number.isInteger(result.w.elo / 50));
assert.deepEqual(core.performanceSummary(game, grades.map(g => ({ ...g, label: "Brilliant", adjustment: 2 }))), result,
  "human forgiveness and special labels do not inflate accuracy or Elo");
const incomplete = core.performanceSummary(game, grades.slice(0, 10));
assert.equal(incomplete.w.analyzed, 5);
assert.equal(incomplete.w.elo, null, "partial coverage never produces a finished Elo estimate");
assert(incomplete.w.accuracy > 0, "partial accuracy is available with explicit coverage");
for (const missing of [null, {}, { lossCp: NaN }, { lossCp: -1 }]) {
  assert.equal(core.performanceSummary(record(1), [missing]).w.analyzed, 0, "missing scores never become perfect moves");
}
assert.equal(core.performanceSummary(record(1), [{ lossCp: 0 }]).w.accuracy, 100);
assert.equal(core.performanceSummary(record(1), [{ lossCp: 0 }]).w.elo, null, "one move cannot establish Elo");
const perfect = core.performanceSummary(game, grades.map(() => ({ lossCp: 0 })));
assert.equal(perfect.w.accuracy, 100);
assert.equal(perfect.w.elo, 2800);
const forced = core.performanceSummary(record(12, "w", true), grades);
assert.equal(forced.w.elo, null, "forced replies do not create rating evidence");
assert.equal(forced.w.decisions, 0);
assert.equal(core.performanceSummary({ ...game, boards: [] }, grades).w.elo, null, "unknown legal choices are not counted as decisions");
const blackFirst = core.performanceSummary(record(3, "b"), [{ lossCp: 0 }, { lossCp: 100 }, { lossCp: 0 }]);
assert.equal(blackFirst.b.analyzed, 2);
assert.equal(blackFirst.b.accuracy, 100);
assert(blackFirst.w.accuracy < blackFirst.b.accuracy);
const empty = core.performanceSummary({ moves: [] }, []);
assert.equal(empty.w.accuracy, null);
assert.equal(empty.w.elo, null);
const catastrophic = core.classify({ best: { cp: 0 }, played: { mate: -1, mateWinner: "b" }, side: "w",
  mateEvidence: { winner: "b", distance: 1, confirmed: true, depth: 10, bestDepth: 10 } });
catastrophic.raw = { best: { cp: 0 }, played: { mate: -1, mateWinner: "b" } };
const mate = core.performanceSummary(record(1), [catastrophic]);
assert(mate.w.accuracy < 1, "allowing a verified mate counts as a serious error");
const retainedWin = core.classify({ best: { cp: 3098 }, played: { cp: 1819 }, side: "w" });
assert(core.performanceSummary(record(1), [retainedWin]).w.accuracy > 50,
  "accuracy uses the retained-win safeguard rather than repeating raw CP over-penalization");
const collapse = core.performanceSummary(game, grades.map(() => ({ lossCp: 100000 })));
assert.equal(collapse.w.elo, 100);
assert(Number.isFinite(collapse.w.accuracy));

// Sloppy ~500-Elo win against a blundering bot shouldn't inflate to 1600+ Elo.
const sloppyGrades = game.moves.map((_, i) => i % 2 === 0
  ? { qualityLossCp: i === 0 ? 220 : 55, lossCp: i === 0 ? 350 : 280 }
  : { qualityLossCp: 180, lossCp: 350 });
const sloppyPerf = core.performanceSummary(game, sloppyGrades);
assert(sloppyPerf.w.elo < 1200, `sloppy game with blunders should not inflate to 1600+, got ${sloppyPerf.w.elo}`);

// Material summary computes captured pieces and net material advantage accurately.
const mat = core.materialSummary(core.parseBoard("rnb1kbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3").board);
assert.deepEqual(mat.captured.w, ["q"]);
assert.deepEqual(mat.captured.b, []);
assert.equal(mat.advantage.w, 9);
assert.equal(mat.advantage.b, 0);

// Move of the Game skips trivial early opening Best moves.
const boringRec = { moves: ["e2e4", "e7e5", "g1f3", "b8c6"], san: ["e4", "e5", "Nf3", "Nc6"] };
const boringGrades = boringRec.moves.map((m, i) => core.classify({ loss: 0, side: i % 2 ? "b" : "w", move: m }));
assert.equal(core.gameInsights(boringRec, boringGrades).awards.moveOfTheGame, null, "trivial opening Best moves should not win Move of the Game");

console.log("PASS performance coverage, per-side accuracy, monotonic Elo, forced moves, missing scores, mates, retained wins, material, and label independence");
