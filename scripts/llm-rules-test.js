// ExoChess rules: random games full of exotic moves. Every position must
// load in stock Stockfish with the same ordinary legal moves and check state.
//   node scripts/llm-rules-test.js [games] [plies]
"use strict";
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const assert = require("node:assert/strict");
const R = require(path.join(__dirname, "..", "site", "llm-rules.js"));

const games = Number(process.argv[2]) || 40, plies = Number(process.argv[3]) || 120;
const engine = spawn(process.execPath, [path.join(__dirname, "..", "site", "stock-engine", "stockfish-stock.js")], { stdio: ["pipe", "pipe", "inherit"] });
const lines = createInterface({ input: engine.stdout });
let waiter = null, buffer = [];
lines.on("line", line => { buffer.push(line); if (waiter && waiter.done(line)) { const w = waiter; waiter = null; w.resolve(buffer.splice(0)); } });
function ask(commands, done) {
  return new Promise(resolve => { waiter = { done, resolve }; commands.forEach(c => { engine.stdin.write(c + "\n"); }); });
}
let seed = 12345;
function rand(n) { seed = (seed * 1103515245 + 12345) >>> 0; return seed % n; }

(async () => {
  await ask(["uci"], l => l === "uciok");
  // Unit checks on hand-made positions.
  let s = R.parse("4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1", 3);
  assert.ok(R.legal(s).includes("a1b3!knook"));
  assert.ok(R.legal(s).includes("0000"));
  s = R.parse("4k3/8/8/8/8/8/8/4KB1R w K - 0 1", 1);
  assert.ok(R.legal(s).includes("e1g1!castle"));
  const castled = R.play(s, "e1g1!castle");
  assert.equal(R.fen(castled), "4k3/8/8/8/8/8/8/5RK1 b - - 0 1");
  assert.equal(castled.tok.w, 0);
  assert.equal(castled.grave, "B");
  s = R.parse("4k3/8/8/3p4/8/8/8/3QK3 w - - 0 1", 3);
  assert.ok(R.legal(s).includes("d1d1!demote"));
  assert.ok(!R.legal(s).includes("d1e8!jet"), "kings are never captured");
  s = R.parse("4k3/8/8/8/8/8/8/4K3 w - - 0 1", 1);
  assert.ok(!R.legal(s).some(m => R.cost(m) > 1), "only affordable moves");
  s = R.parse("4k3/8/8/8/8/8/1q6/K7 w - - 0 1", 3);
  assert.ok(!R.legal(s).includes("0000"), "no skipping out of check");
  s = R.parse("3k4/1P6/8/8/8/8/8/4K3 w - - 0 1", 1);
  assert.ok(R.legal(s).includes("b7a8q!air"));
  // Kangaroo beats X-Ray through one piece for the same squares.
  s = R.parse("4k3/8/8/r7/8/8/P7/R3K3 w - - 0 1", 5);
  assert.ok(R.legal(s).includes("a1a5!hop") && !R.legal(s).includes("a1a5!xray"));

  // Never build a position Stockfish refuses: the start has no room to drop.
  s = R.start(1000);
  assert.ok(!R.legal(s).some(m => /^[NP]@/.test(m) || m.endsWith("!rook")), "start is full");
  s = R.parse("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPP1/RNBQKBNR w KQkq - 0 1", 1000);
  assert.ok(R.legal(s).includes("P@e4") && R.legal(s).includes("N@e4"), "one missing pawn buys one extra piece");
  assert.ok(R.representable(R.play(s, "N@e4").b) && !R.legal(R.play(R.play(s, "N@e4"), "0000")).some(m => /^N@/.test(m)));

  // Advice: every trick is ready or says why not, and following it works.
  const why = (fen, kind, tokens = 1000) => R.powers(R.parse(fen, tokens))[kind];
  const START = R.START_FEN;
  assert.equal(R.powers(R.start(1000)).knook.count > 0, true, "a trick is ready on move one");
  for (const k of ["demote", "drop", "shift", "evolve", "swap"]) assert.equal(why(START, k).why, "room", k);
  assert.equal(why(START, "reborn").why, "shape");
  assert.equal(why(START, "rook").why, "shape");
  assert.equal(why(START, "jet", 1).why, "tokens");
  assert.equal(why("4k3/8/8/8/8/8/1q6/K7 w - - 0 1", "pass").why, "shape");
  const without = (row1, row2 = "PPPPPPPP") => `rnbqkbnr/pppppppp/8/8/8/8/${row2}/${row1} w kq - 0 1`;
  for (const k of ["demote", "drop", "shift", "evolve", "swap"]) assert.ok(why(without("RNBQKBNR", "PPPPPPP1"), k).count, k + " wakes after losing a pawn");
  for (const k of ["demote", "drop"]) assert.ok(why(without("RNBQKB1R"), k).count, k + " wakes after losing a knight");
  assert.ok(why(without("RNBQKBN1"), "shift").count && why(without("RNBQKBN1"), "rook").count && why(without("RNB1KBNR"), "evolve").count);
  assert.equal(why(without("RNBQKB1R"), "rook").short, "Lose a pawn or a rook");

  let positions = 0;
  for (let g = 0; g < games; g++) {
    s = R.start(rand(2) ? 1000 : 6);
    const keys = [R.repKey(s)];
    for (let ply = 0; ply < plies; ply++) {
      const all = R.legal(s);
      const fen = R.fen(s);
      const out = await ask(["position fen " + fen, "d", "go perft 1"], l => l.startsWith("Nodes searched"));
      const engineFen = (out.find(l => l.startsWith("Fen: ")) || "").slice(5).trim();
      const checkers = (out.find(l => l.startsWith("Checkers:")) || "").slice(9).trim();
      const theirs = out.map(l => (l.match(/^([a-h][1-8][a-h][1-8][qrbn]?): \d+$/) || [])[1]).filter(Boolean).sort();
      const ours = all.filter(m => !R.kindOf(m)).sort();
      assert.equal(engineFen.split(" ").slice(0, 3).join(" "), fen.split(" ").slice(0, 3).join(" "), "engine reads FEN " + fen);
      assert.deepEqual(ours, theirs, "ordinary moves differ at " + fen);
      assert.equal(R.inCheck(s), checkers.length > 0, "check state at " + fen);
      const advice = R.powers(s);
      for (const k of Object.keys(R.KINDS)) {
        const n = all.filter(m => R.kindOf(m) === k).length, a = advice[k];
        assert.equal(a.count, n, k + " count at " + fen);
        assert.equal(!n, !!(a.why && a.short && a.unlock), k + " advice at " + fen);
      }
      positions++;
      if (!all.length) break;
      const tokenMoves = all.filter(m => R.kindOf(m));
      const pick = tokenMoves.length && rand(10) < 6 ? tokenMoves[rand(tokenMoves.length)] : all[rand(all.length)];
      const san = R.san(s, pick, all);
      assert.ok(san && !/undefined/.test(san), "SAN for " + pick);
      s = R.play(s, pick);
      assert.equal(R.parse(R.xfen(s)).tok.w, s.tok.w);
      assert.equal(s.b.filter(p => p === "K").length, 1);
      assert.equal(s.b.filter(p => p === "k").length, 1);
      assert.ok(!s.b.slice(0, 8).concat(s.b.slice(56)).some(p => p === "P" || p === "p"), "no pawns on back ranks");
      keys.push(R.repKey(s));
      if (s.half >= 100 || R.insufficient(s)) break;
    }
  }
  console.log("exochess rules ok: " + positions + " positions matched stock Stockfish");
  engine.kill();
})().catch(error => { console.error(error); engine.kill(); process.exit(1); });
