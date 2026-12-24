"use strict";

// One server-owned move prefix per process. Use the same versioned engine
// identifiers as the browser so history validation also works after reload.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { variant, seed, moves, tokens } = JSON.parse(fs.readFileSync(0, "utf8"));
if (!/^[a-z0-9-]+$/.test(variant) || !moves.length ||
    !moves.every(move => /^([a-h][1-8][a-h][1-8][qrbnk]?(?:![a-z]{2,8})?|[PNBRQ]@[a-h][1-8]|0000)$/.test(move))) throw Error("Invalid room line");
const site = path.resolve("site");
const dir = path.join(site, "variants", variant);
global.window = global;
global.location = { href: "http://localhost/variants/" + variant + "/" };
require(path.join(dir, "engine-file.js"));
if (fs.existsSync(path.join(dir, "opening-book.js"))) require(path.join(dir, "opening-book.js"));
const core = require(path.join(dir, "analysis-core.js"));

global.Worker = class EngineWorker {
  constructor(file) {
    const script = file.startsWith("/") ? path.join(site, file) : path.join(dir, file);
    this.child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "inherit"] });
    createInterface({ input: this.child.stdout }).on("line", data => this.onmessage?.({data}));
    const failed = error => this.onerror?.(error);
    this.child.on("error", failed);
    this.child.stdin.on("error", failed);
    this.child.on("exit", () => failed(Error("Engine exited")));
  }
  postMessage(command) { this.child.stdin.write(command + "\n"); }
  terminate() { this.onerror = null; this.child.kill(); }
};

// Snapshot variants analyze the ordinary-chess projection of the pre-move
// board. Reconstruct it from the room seed, never from a player's supplied FEN.
async function snapshot() {
  // LLM Chess keeps its rules in JavaScript; replay them with the room's tokens.
  if (variant === "llm-chess") {
    const rules = require(path.join(dir, "llm-rules.js"));
    const start = rules.start(0);
    start.tok = { w: rules.clampTokens(tokens), b: rules.clampTokens(tokens) };
    let state = start;
    for (const move of moves.slice(0, -1)) {
      if (!rules.legal(state).includes(move)) throw Error("Illegal LLM Chess move " + move);
      state = rules.play(state, move);
    }
    return { fen: rules.fen(state) };
  }
  const worker = new Worker(ENGINE_FILE);
  try {
    const prefix = moves.slice(0, -1);
    return await new Promise((resolve, reject) => {
      const board = {};
      worker.onerror = reject;
      worker.onmessage = ({data}) => {
        if (data.startsWith("Fen: ")) board.fen = data.slice(5).trim();
        if (data === "readyok") {
          if (board.fen) resolve(board);
          else reject(Error("Missing variant position"));
        }
      };
      if (variant === "scp-096") worker.postMessage("ucinewgame duoseed " + seed);
      if (variant === "alternating-colors") worker.postMessage("ucinewgame duo");
      worker.postMessage("position startpos" + (prefix.length ? " moves " + prefix.join(" ") : ""));
      worker.postMessage("d");
      worker.postMessage("isready");
    });
  } finally {
    worker.terminate();
  }
}

async function grade() {
  const index = moves.length - 1;
  const record = { variant: SHARPFISH_VARIANT, startFen: null, moves, boards: [] };
  if (variant === "chess960") record.startFen = require(path.join(dir, "chess960.js")).start(seed % 960);
  if (variant === "courier") {
    const files = "abcdefgh";
    record.startFen = core.START_FEN + " courier=" + files[seed & 7] + "2," + files[(seed >>> 3) & 7] + "7";
  }
  if (core.snapshotAnalysis(record)) record.boards[index] = await snapshot();
  // Variants in RULES (analysis-core.js) pick their own engine and Objective grades here.
  const analyzer = core.createAnalyzer(record);
  try {
    return await analyzer.grade(record, index, {style: "spicy", targetElo: "engine", specialMoves: true});
  } finally {
    analyzer.dispose();
  }
}

grade().then(result => console.log(JSON.stringify(result))).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
