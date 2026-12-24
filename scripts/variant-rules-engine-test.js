#!/usr/bin/env node
"use strict";
// Grading Antichess, Crazyhouse and Atomic with their own engines, and Chess960
// with stock Stockfish, end to end.
//   node scripts/variant-rules-engine-test.js <antichess engine.js> <crazyhouse engine.js> <atomic engine.js>
// Engine paths default to the sibling worktrees used to build those branches.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const path = require("node:path");
const file = "site/engine/stockfish-19-lite-single.js";
const engines = {
  antichess: path.resolve(process.argv[2] || path.join(__dirname, "../../antichess-wt", file)),
  crazyhouse: path.resolve(process.argv[3] || path.join(__dirname, "../../crazyhouse-wt", file)),
  atomic: path.resolve(process.argv[4] || path.join(__dirname, "../../atomic-wt", file))
};
global.Worker = class {
  constructor(script) {
    this.child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "ignore"] });
    createInterface({ input: this.child.stdout }).on("line", data => this.onmessage && this.onmessage({ data }));
  }
  postMessage(command) { this.child.stdin.write(command + "\n"); }
  terminate() { this.child.kill(); }
};
global.SHARPFISH_ANALYSIS_ENGINES = engines;
global.STOCK_ENGINE_FILE = path.join(__dirname, "../site/stock-engine/stockfish-stock.js");
const core = require("../site/analysis-core.js");
const using = async (slug, body) => {
  const analyzer = core.createAnalyzer({ variant: { slug } });
  try { await body(analyzer); } finally { analyzer.dispose(); }
};
const only9 = new Set(["best", "excellent", "good", "ok", "inaccuracy", "mistake", "blunder", "disaster", "catastrophe"]);

async function crazyhouse() {
  await using("crazyhouse", async a => {
    // Pawn drop written both ways, a knight drop, and a drop that mates.
    const rec = await a.replay('[Variant "Crazyhouse"]\n\n1. e4 d5 2. exd5 Qxd5 3. Nc3 Qa5 4. @e4 Nf6 *');
    assert.equal(rec.variant.slug, "crazyhouse");
    assert.equal(rec.moves[6], "P@e4");
    assert.deepEqual(rec.boards[4].pocket, { w: { P: 1 }, b: { P: 1 } });
    const g = await a.grade(rec, 6, { style: "spicy" });
    assert(only9.has(g.key), g.key);
    assert.equal(g.playedMove, "P@e4");
    assert.equal(g.unavailable, undefined, "drops are graded");
    assert(core.isValidGrade(g, rec, 6, "ignored", true), "caller's stock engine and special setting do not matter");
    assert(!core.isValidGrade(g, Object.assign({}, rec, { variant: { slug: "classic" } }), 6, engines.crazyhouse, false), "not valid for ordinary chess");

    const mate = '[Variant "Crazyhouse"]\n[SetUp "1"]\n[FEN "6k1/5ppp/8/8/8/8/5PPP/6K1[R] w - - 0 1"]\n\n';
    const hit = await a.replay(mate + "1. R@a8# 1-0"), best = await a.grade(hit, 0);
    assert.equal(best.key, "best");
    assert.equal((await a.evaluate(hit, 1, { movetime: 100 })).mateWinner, "w");
    const missed = await a.replay(mate + "1. h3 *"), slip = await a.grade(missed, 0);
    assert.equal(slip.bestMove, "R@a8");
    assert(["inaccuracy", "mistake", "blunder", "disaster"].includes(slip.key), "missing a mating drop is an error, got " + slip.key);
    assert.match(slip.explanation, /R@a8/);
    // Seventeen white pieces: beyond ordinary chess, ordinary here.
    const crowd = await a.replay('[Variant "Crazyhouse"]\n[SetUp "1"]\n[FEN "4k3/8/1B6/8/8/8/PPPPPPPP/RNBQKBNR[] w KQ - 0 1"]\n\n1. Nf3 *');
    assert(only9.has((await a.grade(crowd, 0)).key));
    const summary = core.performanceSummary(rec, rec.moves.map((_, i) => i === 6 ? g : null));
    assert.equal(summary.w.analyzed, 1);
    core.gameInsights(rec, { 6: g });
  });
}
async function antichess() {
  await using("antichess", async a => {
    const rec = await a.replay('[Variant "Antichess"]\n\n1. e4 b5 2. Bxb5 *');
    assert.deepEqual(rec.boards[2].legal, ["f1b5"], "captures are forced");
    const forced = await a.grade(rec, 2);
    assert.equal(forced.key, "best");
    const opening = await a.grade(rec, 0);
    assert(only9.has(opening.key));
    // Forced captures are analyzed but say nothing about accuracy.
    const bad = Object.assign({}, opening, { qualityLossCp: 200 });
    const summary = core.performanceSummary(rec, [bad, null, forced]);
    assert.equal(summary.w.analyzed, 2);
    assert(Math.abs(summary.w.accuracy - 100 * Math.exp(-1)) < 1e-9);
    // Kings are ordinary pieces: capture one, and win by losing the last piece.
    const king = await a.replay('[Variant "Antichess"]\n[SetUp "1"]\n[FEN "8/8/8/8/8/k7/1P6/8 w - - 0 1"]\n\n1. bxa3 0-1');
    assert.equal(king.boards[1].legal.length, 0);
    const end = await a.evaluate(king, 1, { movetime: 100 });
    assert.equal(end.mateWinner, "b", "running out of pieces wins");
    assert.equal(end.scoreText, "Win");
    const promo = await a.replay('[Variant "Antichess"]\n[SetUp "1"]\n[FEN "8/P7/8/8/8/8/7r/8 w - - 0 1"]\n\n1. a8=K *');
    assert.equal(promo.moves[0], "a7a8k");
    assert(only9.has((await a.grade(promo, 0)).key));
    await assert.rejects(a.replay("1. e4 e5 *"), /variant does not match/);
  });
  // An engine that plays something else must never grade the game.
  const wrong = new core.Analyzer(engines.crazyhouse, { rules: "antichess" });
  await assert.rejects(wrong.position(null, []), /does not play Antichess/);
  wrong.dispose();
}
async function atomic() {
  await using("atomic", async a => {
    const rec = await a.replay('[Variant "Atomic"]\n\n1. Nf3 a6 2. Ne5 h6 3. Nxd7# 1-0');
    assert.equal(rec.variant.slug, "atomic");
    // The capture explodes the king, the queen and both pieces that met.
    for (const sq of ["e5", "d7", "c8", "d8", "e8"]) assert.equal(rec.boards[5].board[sq], undefined, sq);
    assert.equal(rec.boards[5].board.e7, "p", "pawns beside the blast survive");
    const best = await a.grade(rec, 0);
    assert(only9.has(best.key), best.key);
    const boom = await a.replay('[Variant "Atomic"]\n[SetUp "1"]\n[FEN "3qk3/8/8/8/8/8/8/3QK3 w - - 0 1"]\n\n1. Qxd8# 1-0');
    const end = await a.evaluate(boom, 1, { movetime: 100 });
    assert.equal(end.mateWinner, "w", "exploding the king wins");
    assert.equal((await a.grade(boom, 0)).key, "best");
    assert.equal(end.scoreText, "Win");
  });
}
async function chess960() {
  await using("chess960", async a => {
    const fen = "rk5r/pppppppp/8/8/8/8/PPPPPPPP/RK5R w HAha - 0 1";
    const rec = await a.replay(`[Variant "Chess960"]\n[SetUp "1"]\n[FEN "${fen}"]\n\n1. O-O O-O 2. e4 *`);
    assert.equal(rec.moves[0], "b1h1", "castling is king takes rook");
    assert.equal(rec.boards[1].board.g1, "K");
    assert.equal(rec.boards[1].board.f1, "R");
    assert.equal(rec.san[1], "O-O");
    const g = await a.grade(rec, 0);
    assert.equal(g.playedMove, "b1h1");
    assert(!g.unavailable);
  });
}
Promise.all([crazyhouse(), antichess(), atomic(), chess960()]).then(() => console.log("PASS Antichess, Crazyhouse, Atomic and Chess960 analysis")).catch(error => { console.error(error); process.exit(1); });
