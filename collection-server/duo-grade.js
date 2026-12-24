"use strict";

// One server-owned move prefix per process. Use the same versioned engine
// identifiers as the browser so history validation also works after reload.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { variant, seed, moves } = JSON.parse(fs.readFileSync(0, "utf8"));
if (!/^[a-z0-9-]+$/.test(variant) || !moves.length ||
    !moves.every(move => /^([a-h][1-8][a-h][1-8][qrbnk]?|[PNBRQ]@[a-h][1-8])$/.test(move))) throw Error("Invalid room line");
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
  const worker = new Worker(ENGINE_FILE);
  try {
    let start = "startpos";
    if (variant === "courier") {
      const files = "abcdefgh";
      start = "fen rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1 courier=" +
        files[seed & 7] + "2," + files[(seed >>> 3) & 7] + "7";
    }
    const prefix = moves.slice(0, -1);
    return await new Promise((resolve, reject) => {
      const board = {};
      worker.onerror = reject;
      worker.onmessage = ({data}) => {
        if (data.startsWith("Fen: ")) board.fen = data.slice(5).trim();
        const remorse = data.match(/^Remorse (guilty|ready):(.*)$/);
        if (remorse) board[remorse[1]] = remorse[2].trim().split(/\s+/).filter(Boolean);
        if (data === "readyok") {
          if (board.fen) resolve(board);
          else reject(Error("Missing variant position"));
        }
      };
      if (variant === "scp-096") worker.postMessage("ucinewgame duoseed " + seed);
      if (variant === "alternating-colors") worker.postMessage("ucinewgame duo");
      worker.postMessage("position " + start + (prefix.length ? " moves " + prefix.join(" ") : ""));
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
  if (core.snapshotAnalysis(record)) record.boards[index] = await snapshot();
  const atomic = variant === "atomic";
  // Antichess and Crazyhouse pick their own engine and Objective grades here.
  const analyzer = core.createAnalyzer ? core.createAnalyzer(record) : new core.Analyzer(STOCK_ENGINE_FILE, {atomic});
  try {
    return await analyzer.grade(record, index, {style: "spicy", targetElo: "engine", specialMoves: !atomic});
  } finally {
    analyzer.dispose();
  }
}

grade().then(result => console.log(JSON.stringify(result))).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
