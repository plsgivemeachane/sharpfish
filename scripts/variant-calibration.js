#!/usr/bin/env node
"use strict";
// Measures how a variant engine's centipawn score maps to game results, for the
// `scale` values of RULES in site/analysis-core.js.
//
//   node scripts/variant-calibration.js <engine.js> <games> [workers] [movetimeMs]
//
// Plays engine self-play from randomized openings with occasional random moves,
// records (score, result) pairs and fits P(result) = 1 / (1 + exp(-k * cp)).
// Ordinary chess uses k = 0.00368208, so scale = k / 0.00368208.
const { spawn, fork } = require("node:child_process");
const { createInterface } = require("node:readline");
const path = require("node:path");
const ORDINARY = 0.00368208;

function engine(file) {
  const child = spawn(process.execPath, [file], { stdio: ["pipe", "pipe", "ignore"] });
  let lines = [], wait = null;
  createInterface({ input: child.stdout }).on("line", line => {
    lines.push(line);
    if (wait && wait.done(line)) { const out = lines; lines = []; const w = wait; wait = null; w.resolve(out); }
  });
  return {
    ask: (commands, done) => new Promise(resolve => { lines = []; wait = { done, resolve }; commands.forEach(c => child.stdin.write(c + "\n")); }),
    quit: () => child.kill()
  };
}
// Courier games start from random courier pawns and end when one walks off its last rank.
const file = () => "abcdefgh"[Math.floor(Math.random() * 8)];
const courierStart = () => `fen rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1 courier=${file()}2,${file()}7`;
function courierEscaped(fen, turn) {
  const squares = (/ courier=(\S+)/.exec(fen) || ["", ""])[1].split(",").filter(sq => sq[1] === (turn ? "8" : "1"));
  const ranks = fen.split(" ")[0].split("/").map(row => row.replace(/\d/g, n => ".".repeat(n)));
  return squares.some(sq => ranks[8 - sq[1]]["abcdefgh".indexOf(sq[0])] === (turn ? "P" : "p"));
}
async function play(uci, movetime, start) {
  const moves = [], samples = [], opening = 4 + Math.floor(Math.random() * 7);
  for (let ply = 0; ply < 300; ply++) {
    const position = "position " + start + (moves.length ? " moves " + moves.join(" ") : "");
    const info = await uci.ask([position, "d", "go perft 1", "isready"], line => line === "readyok");
    const legal = info.map(l => /^(\S{4,5}): \d+$/.exec(l)).filter(Boolean).map(m => m[1]);
    const fen = info.find(l => l.startsWith("Fen: ")).slice(5), turn = / w /.test(fen) ? 1 : 0;
    const declared = /^\w+ result:\s*(white|black|draw)$/i.exec(info.find(l => /^\w+ result:/i.test(l)) || "");
    let result = declared ? { white: 1, black: 0, draw: 0.5 }[declared[1].toLowerCase()] : null;
    if (result == null && !legal.length) result = /Checkers: \S/.test(info.join("\n")) ? 1 - turn : 0.5;
    if (result == null && courierEscaped(fen, turn)) result = turn;
    if (result == null && +fen.split(" ")[4] >= 100) result = 0.5;
    if (result != null) return samples.map(cp => [cp, result]);
    let move = legal[Math.floor(Math.random() * legal.length)];
    if (ply >= opening) {
      const out = await uci.ask(["go movetime " + movetime], line => line.startsWith("bestmove"));
      const score = out.filter(l => / score /.test(l)).map(l => / score (cp|mate) (-?\d+)/.exec(l)).filter(Boolean).at(-1);
      if (score && score[1] === "cp") samples.push(turn ? +score[2] : -score[2]);
      // A few random moves keep lopsided positions from always being converted perfectly.
      if (Math.random() > 0.06) move = out.at(-1).split(" ")[1];
    }
    moves.push(move);
  }
  return samples.map(cp => [cp, 0.5]);
}
async function worker(file, games, movetime) {
  const uci = engine(file);
  const hello = await uci.ask(["uci"], line => line === "uciok");
  const courier = hello.some(line => /^id name .*courier/i.test(line));
  for (let i = 0; i < games; i++) process.send(await play(uci, movetime, courier ? courierStart() : "startpos"));
  uci.quit();
}
function fit(pairs) {
  const loss = k => pairs.reduce((sum, [cp, r]) => {
    const p = Math.min(1 - 1e-9, Math.max(1e-9, 1 / (1 + Math.exp(-k * cp))));
    return sum - r * Math.log(p) - (1 - r) * Math.log(1 - p);
  }, 0);
  let lo = 0, hi = 0.05;
  for (let i = 0; i < 80; i++) { const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3; if (loss(a) < loss(b)) hi = b; else lo = a; }
  return (lo + hi) / 2;
}
if (process.argv[2] === "--worker") worker(process.argv[3], +process.argv[4], +process.argv[5]).then(() => process.exit());
else {
  const [file, total, count = "4", movetime = "60"] = process.argv.slice(2), games = [];
  let live = +count;
  for (let i = 0; i < +count; i++) {
    const child = fork(__filename, ["--worker", path.resolve(file), Math.ceil(+total / +count), movetime]);
    child.on("message", pairs => { if (pairs.length) games.push(pairs); });
    child.on("exit", () => {
      if (--live) return;
      const pairs = games.flat(), k = fit(pairs), boot = [];
      // Bootstrap by whole games: positions of one game share a result.
      for (let b = 0; b < 200; b++) boot.push(fit(Array.from({ length: games.length }, () => games[Math.floor(Math.random() * games.length)]).flat()) / ORDINARY);
      boot.sort((a, b) => a - b);
      const results = games.map(g => g[0][1]);
      console.log(`${games.length} games (${results.filter(r => r === 1).length} white, ${results.filter(r => r === 0).length} black, ${results.filter(r => r === 0.5).length} draws), ${pairs.length} positions`);
      console.log(`scale ${(k / ORDINARY).toFixed(2)} (95% ${boot[4].toFixed(2)}-${boot[195].toFixed(2)})`);
      for (const [a, b] of [[0, 50], [50, 100], [100, 200], [200, 400], [400, 800], [800, 1600], [1600, 1e9]]) {
        const bin = pairs.map(([cp, r]) => cp < 0 ? [-cp, 1 - r] : [cp, r]).filter(([cp]) => cp >= a && cp < b);
        if (bin.length) console.log(`  |cp| ${a}-${b}: n=${bin.length} scored ${(bin.reduce((s, x) => s + x[1], 0) / bin.length).toFixed(3)} fit ${(bin.reduce((s, x) => s + 1 / (1 + Math.exp(-k * x[0])), 0) / bin.length).toFixed(3)}`);
      }
    });
  }
}
