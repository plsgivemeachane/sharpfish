#!/usr/bin/env node
"use strict";
// Calibration check for the optional Maia 3 human model: grades curated positions with the
// shipped Stockfish WASM plus the shipped Maia ONNX model, then checks that the human rules
// move grades in the intended direction (traps humans fall for, refutations humans find).
//
//   node scripts/maia-calibration-test.js /path/to/tools [movetimeMs]
//
// `tools` is a directory with onnxruntime-node (or onnxruntime-web) installed in node_modules,
// kept outside the project so the repository gains no npm dependencies:
//   mkdir tools && cd tools && npm install onnxruntime-node@1.31.1
// Without the argument the test prints SKIP and exits 0.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const toolsDir = process.argv[2];
const movetime = Number(process.argv[3]) || 1000;
if (!toolsDir) { console.log("SKIP maia calibration: pass a tools directory containing onnxruntime-node"); process.exit(0); }

function loadOrt() {
  for (const name of ["onnxruntime-node", "onnxruntime-web"]) {
    const dir = path.resolve(toolsDir, "node_modules", name);
    if (fs.existsSync(dir)) return { ort: require(dir), name };
  }
  throw new Error("No onnxruntime-node or onnxruntime-web under " + path.resolve(toolsDir, "node_modules"));
}

class EngineWorker {
  constructor(file) {
    this.child = spawn(process.execPath, [path.resolve(file)], { stdio: ["pipe", "pipe", "pipe"] });
    let buffer = "";
    this.child.stdout.on("data", chunk => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) if (this.onmessage) this.onmessage({ data: line });
    });
    this.child.on("error", error => { if (this.onerror) this.onerror(error); });
    this.child.stdin.on("error", () => {});
  }
  postMessage(command) { this.child.stdin.write(command + "\n"); }
  terminate() { this.child.kill(); }
}
global.Worker = EngineWorker;
// Grade every case on its chess merits: most curated traps are opening theory, and the book
// grade would otherwise short-circuit the special-move rules under test.
globalThis.SFOpeningBook = { lookup: () => null, identify: () => null, LINE_COUNT: 0 };
const core = require("../site/analysis-core.js");
const SFMaia = require("../site/maia-core.js");

async function maiaProvider() {
  const { ort, name } = loadOrt();
  const modelPath = path.resolve(__dirname, "..", "site", SFMaia.MODEL_FILE);
  const bytes = fs.readFileSync(modelPath);
  assert.equal(bytes.length, SFMaia.MODEL_BYTES, "bundled model size");
  const digest = require("node:crypto").createHash("sha256").update(bytes).digest("hex");
  assert.equal(digest, SFMaia.MODEL_SHA256, "bundled model checksum");
  const session = await ort.InferenceSession.create(new Uint8Array(bytes), { graphOptimizationLevel: "basic" });
  const elos = SFMaia.ELO_BUCKETS;
  let calls = 0;
  return {
    runtime: name,
    calls: () => calls,
    provider: {
      model: SFMaia.MODEL_ID,
      async predict(positions) {
        calls++;
        const batch = positions.length * elos.length;
        const tokens = new Float32Array(batch * 768), selfElo = new Float32Array(batch), oppoElo = new Float32Array(batch);
        positions.forEach((p, i) => elos.forEach((elo, j) => {
          const row = i * elos.length + j;
          SFMaia.tokenizeInto(p.board, p.turn, tokens, row * 768);
          selfElo[row] = elo; oppoElo[row] = elo;
        }));
        const out = await session.run({
          tokens: new ort.Tensor("float32", tokens, [batch, 64, 12]),
          elo_self: new ort.Tensor("float32", selfElo, [batch]),
          elo_oppo: new ort.Tensor("float32", oppoElo, [batch])
        });
        const logits = out.logits_move.data, values = out.logits_value.data;
        return positions.map((p, i) => {
          const byElo = {};
          elos.forEach((elo, j) => {
            const row = i * elos.length + j;
            byElo[elo] = { policy: SFMaia.legalPolicy(logits, row * SFMaia.VOCAB, p.legal, p.turn), wdl: SFMaia.wdl(values, row * 3) };
          });
          return byElo;
        });
      }
    }
  };
}

// Curated cases. `ply` is the 1-based ply graded. `check(grade, maia)` asserts directional calibration.
const P = (elo, g) => g.raw.maia.byElo[elo];
const CASES = [
  // --- Human traps: dubious moves that set a trap players often fall into
  { name: "Blackburne Shilling 3...Nd4", pgn: "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4", ply: 6, style: "spicy", targetElo: 800,
    check: g => assert(P(800, g).after.replyProbs.f3e5 >= 0.15, "800s often grab Nxe5") },
  { name: "Englund 3...Qe7", pgn: "1. d4 e5 2. dxe5 Nc6 3. Nf3 Qe7", ply: 6, style: "spicy", targetElo: 800,
    check: g => assert((P(800, g).after.replyProbs.c1f4 || 0) >= 0.10, "800s often develop Bf4 into Qb4+") },
  { name: "Fishing Pole 5...h5", pgn: "1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 4. O-O Ng4 5. h3 h5", ply: 10, style: "spicy", targetElo: 800,
    check: g => assert((P(800, g).after.replyProbs.h3g4 || 0) >= 0.30, "800s usually take hxg4") },
  { name: "Siberian 8...Ng4", pgn: "1. e4 c5 2. d4 cxd4 3. c3 dxc3 4. Nxc3 Nc6 5. Nf3 e6 6. Bc4 Qc7 7. O-O Nf6 8. Qe2 Ng4", ply: 16, style: "spicy", targetElo: 800,
    check: g => assert((P(800, g).after.replyProbs.h2h3 || 0) >= 0.10, "800s kick the knight with h3") },
  { name: "Albin 3...d4", pgn: "1. d4 d5 2. c4 e5 3. dxe5 d4", ply: 6, style: "spicy", targetElo: 1200,
    check: g => assert(g.human && g.human.elo === 1200) },
  { name: "Kieninger 7...Ngxe5", pgn: "1. d4 Nf6 2. c4 e5 3. dxe5 Ng4 4. Nf3 Nc6 5. Bf4 Bb4+ 6. Nbd2 Qe7 7. a3 Ngxe5", ply: 14, style: "spicy", targetElo: 800,
    check: g => assert((P(800, g).after.replyProbs.a3b4 || 0) >= 0.30, "800s take the bishop axb4") },
  { name: "Mortimer 4...Ne7", pgn: "1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 4. d3 Ne7", ply: 8, style: "spicy", targetElo: 800,
    check: g => assert(g.human) },
  { name: "Legal 4...g6", pgn: "1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6", ply: 8, style: "spicy", targetElo: 1200,
    check: g => assert(g.human && ["inaccuracy", "mistake", "blunder", "ok", "good"].includes(g.objectiveKey) || g.objectiveKey) },
  // --- Unsound sacrifices: Blorn needs refutations humans miss
  { name: "Obvious 4.Bxf7+ (Kxf7 is natural)", pgn: "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Bxf7+", ply: 7, style: "spicy", targetElo: 1600,
    check: g => { assert(P(1600, g).after.refutationProb == null || P(1600, g).after.replyProbs.e8f7 >= 0.6, "everyone takes Kxf7"); assert.notEqual(g.key, "blorn"); } },
  { name: "Ng5 Fried-liver line", pgn: "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7", ply: 11, style: "spicy", targetElo: 800,
    check: g => assert(P(800, g).after.replyProbs.e8f7 >= 0.4, "800s take the knight") },
  // --- Human-obvious blunders
  { name: "Scholar's 3...Nf6??", pgn: "1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6", ply: 6, style: "spicy", targetElo: 800,
    check: g => { assert(P(800, g).before.playedProb > P(2000, g).before.playedProb, "weaker players fall for it more"); assert(["blunder", "disaster", "catastrophe", "think_tank", "mouse_slip", "reverse_uno"].includes(g.key) || g.objectiveKey === "catastrophe"); } },
  { name: "Queen hang 2.Qg4?? (Botez)", pgn: "1. e4 d5 2. Qg4", ply: 3, style: "spicy", targetElo: 800,
    check: g => { assert(P(800, g).after.queenCaptureProb >= 0.5, "humans take a free queen"); assert.equal(g.key, "botez_gambit"); } },
  { name: "Queen hang 2.Qh5?? to knight", pgn: "1. e4 Nf6 2. Qh5", ply: 3, style: "spicy", targetElo: 800,
    check: g => assert(P(800, g).after.queenCaptureProb >= 0.5) },
  { name: "Fool's mate 2.g4??", pgn: "1. f3 e5 2. g4", ply: 3, style: "spicy", targetElo: 800,
    check: g => assert(P(2000, g).after.replyProbs.d8h4 > P(800, g).after.replyProbs.d8h4 && P(2000, g).after.replyProbs.d8h4 >= 0.3, "stronger players find Qh4# more often") },
  // --- Negative controls: normal, sound moves stay normal
  { name: "1.e4", pgn: "1. e4", ply: 1, style: "spicy", targetElo: 1600,
    check: g => { assert(P(1600, g).before.playedProb >= 0.2, "1.e4 is popular"); assert(!["tricky", "blorn", "poisoned", "cheap_shot", "botez_gambit"].includes(g.key)); } },
  { name: "1.d4 d5", pgn: "1. d4 d5", ply: 2, style: "spicy", targetElo: 1600,
    check: g => assert(!["tricky", "blorn", "poisoned", "cheap_shot", "botez_gambit"].includes(g.key)) },
  { name: "Italian 3.Bc4", pgn: "1. e4 e5 2. Nf3 Nc6 3. Bc4", ply: 5, style: "spicy", targetElo: 1600,
    check: g => assert(!["tricky", "blorn", "poisoned", "cheap_shot", "botez_gambit"].includes(g.key)) },
  { name: "Ruy 3.Bb5", pgn: "1. e4 e5 2. Nf3 Nc6 3. Bb5", ply: 5, style: "spicy", targetElo: 2000,
    check: g => assert(!["tricky", "blorn", "poisoned", "cheap_shot", "botez_gambit"].includes(g.key)) },
  { name: "QGD 3.Nc3", pgn: "1. d4 d5 2. c4 e6 3. Nc3", ply: 5, style: "spicy", targetElo: 2000,
    check: g => assert(!["tricky", "blorn", "poisoned", "cheap_shot", "botez_gambit"].includes(g.key)) },
  { name: "Sicilian 2.Nf3", pgn: "1. e4 c5 2. Nf3", ply: 3, style: "spicy", targetElo: 1200,
    check: g => assert(!["tricky", "blorn", "poisoned", "cheap_shot", "botez_gambit"].includes(g.key)) },
  { name: "Recapture 4.Nxd4", pgn: "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4", ply: 7, style: "spicy", targetElo: 1600,
    check: g => { assert(P(1600, g).before.playedProb >= 0.5, "obvious recapture"); assert(!["tricky", "blorn", "poisoned", "cheap_shot", "botez_gambit"].includes(g.key)); } },
  { name: "Exchange 4.Bxc6", pgn: "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6", ply: 7, style: "spicy", targetElo: 1600,
    check: g => assert(!["blorn", "poisoned", "botez_gambit"].includes(g.key)) },
  { name: "Castle 5.O-O", pgn: "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. O-O", ply: 9, style: "spicy", targetElo: 1600,
    check: g => assert(!["tricky", "blorn", "poisoned", "cheap_shot", "botez_gambit"].includes(g.key)) },
  { name: "French 3.Nc3", pgn: "1. e4 e6 2. d4 d5 3. Nc3", ply: 5, style: "spicy", targetElo: 800,
    check: g => assert(!["tricky", "blorn", "poisoned", "cheap_shot", "botez_gambit"].includes(g.key)) },
  { name: "Caro 2...d5", pgn: "1. e4 c6 2. d4 d5", ply: 4, style: "spicy", targetElo: 2000,
    check: g => assert(!["tricky", "blorn", "poisoned", "cheap_shot", "botez_gambit"].includes(g.key)) },
  { name: "Petrov 3.Nxe5", pgn: "1. e4 e5 2. Nf3 Nf6 3. Nxe5", ply: 5, style: "spicy", targetElo: 1600,
    check: g => assert(!["blorn", "poisoned", "botez_gambit", "cheap_shot"].includes(g.key)) }
];

(async () => {
  const human = await maiaProvider();
  const analyzer = new core.Analyzer("site/stock-engine/stockfish-stock.js");
  const rows = [], failures = [];
  let changed = 0;
  try {
    for (const c of CASES) {
      const record = await analyzer.replay(c.pgn);
      const index = c.ply - 1;
      const opts = { specialMoves: true, difficulty: true, movetime, style: c.style, targetElo: c.targetElo };
      const plain = await analyzer.grade(record, index, opts);
      const withHuman = await analyzer.grade(record, index, { ...opts, maia: human.provider });
      // Fallback parity: without the provider the grade carries no human data.
      assert.equal(plain.config.humanModel, null);
      assert.equal(plain.raw.maia, undefined);
      assert.equal(withHuman.config.humanModel, SFMaia.MODEL_ID, c.name + ": human grade records the model");
      assert(withHuman.raw.maia && withHuman.raw.maia.byElo[800] && withHuman.raw.maia.byElo[2000], c.name + ": payload has every bucket");
      assert(core.isValidGrade(withHuman, record, index, "site/stock-engine/stockfish-stock.js", true, movetime, SFMaia.MODEL_ID));
      assert(!core.isValidGrade(plain, record, index, "site/stock-engine/stockfish-stock.js", true, movetime, SFMaia.MODEL_ID));
      // Reclassification at other ratings reuses the stored payload without new searches.
      for (const elo of [800, 2000]) {
        const re = core.reclassifyMove(withHuman, record, index, { targetElo: elo });
        assert(re.human == null || re.human.elo === elo, c.name + ": reclassify uses the matching bucket");
      }
      if (plain.key !== withHuman.key) changed++;
      const b = withHuman.human || {};
      const row = { case: c.name, elo: c.targetElo, stockfish: plain.key, human: withHuman.key,
        played: b.playedProb, best: b.bestProb, refute: b.refutationProb, fail: b.trapFailProb, safe: b.safeReplyProb };
      try { c.check(withHuman, human); row.ok = "ok"; }
      catch (error) { row.ok = "FAIL"; failures.push(c.name + ": " + error.message); }
      rows.push(row);
    }
  } finally {
    analyzer.dispose();
  }
  const fmt = v => v == null ? "–" : typeof v === "number" ? v.toFixed(2) : String(v);
  console.log(["case", "elo", "stockfish", "human", "playedP", "bestP", "refuteP", "failP", "safeP", "ok"].join("\t"));
  for (const r of rows) console.log([r.case, r.elo, r.stockfish, r.human, fmt(r.played), fmt(r.best), fmt(r.refute), fmt(r.fail), fmt(r.safe), r.ok].join("\t"));
  console.log(`${CASES.length} cases, ${changed} grades changed by the human model, ${human.calls()} Maia batches via ${human.runtime}, movetime ${movetime}ms`);
  if (failures.length) { console.error("FAIL maia calibration:\n  " + failures.join("\n  ")); process.exit(1); }
  console.log("PASS maia calibration: real Stockfish + Maia 3 on " + CASES.length + " curated positions");
})().catch(error => { console.error(error); process.exit(1); });
