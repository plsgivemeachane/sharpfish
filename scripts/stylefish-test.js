#!/usr/bin/env node
"use strict";

const assert = require("assert");
const path = require("path");
const { spawn } = require("child_process");

const root = path.resolve(__dirname, "..");
const SFAnalysis = require(path.join(root, "site/analysis-core.js"));
const SFOpeningBook = require(path.join(root, "site/opening-book.js"));
global.SFAnalysis = SFAnalysis;
global.SFOpeningBook = SFOpeningBook;
const SFStyleFish = require(path.join(root, "site/stylefish.js"));
const bots = require(path.join(root, "site/bots.js"));

const engineJs = path.join(root, "site/engine/stockfish-19-lite-single.js");

function createNodeEngine(scriptPath) {
  const proc = spawn(process.execPath, [scriptPath], { stdio: ["pipe", "pipe", "pipe"] });
  let buffer = "";
  const listeners = [];
  proc.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx).replace(/\r$/, "");
      buffer = buffer.slice(idx + 1);
      listeners.slice().forEach((fn) => fn(line));
    }
  });
  let queue = Promise.resolve();
  return {
    request(commands, isDone, onLine) {
      const job = queue.then(() => new Promise((resolve, reject) => {
        const lines = [];
        const timer = setTimeout(() => reject(new Error("Engine request timed out: " + commands.join("; "))), 30000);
        function listen(line) {
          lines.push(line);
          if (onLine) onLine(line);
          if (isDone(line)) {
            clearTimeout(timer);
            const i = listeners.indexOf(listen);
            if (i >= 0) listeners.splice(i, 1);
            resolve(lines);
          }
        }
        listeners.push(listen);
        commands.forEach((c) => proc.stdin.write(c + "\n"));
      }));
      queue = job.catch(() => {});
      return job;
    },
    stop() {
      try { proc.stdin.write("stop\n"); } catch (_) {}
    },
    close() {
      try { proc.stdin.write("quit\n"); } catch (_) {}
      setTimeout(() => { try { proc.kill(); } catch (_) {} }, 250);
    }
  };
}

async function queryPosition(engine, positionCmd) {
  const lines = await engine.request([positionCmd, "d", "go perft 1", "isready"], (l) => l === "readyok");
  let fen = "", inCheck = false;
  const legal = [];
  for (const l of lines) {
    if (l.startsWith("Fen: ")) fen = l.slice(5).trim();
    else if (l.startsWith("Checkers:")) inCheck = l.slice(9).trim().length > 0;
    else {
      const m = l.match(/^([a-h][1-8][a-h][1-8][qrbn]?): \d+$/);
      if (m) legal.push(m[1]);
    }
  }
  const parsed = SFAnalysis.parseBoard(fen);
  return { fen, board: parsed.board, turn: parsed.turn, castling: parsed.castling, ep: parsed.ep, legal, inCheck };
}

function testUnitPolicies() {
  // 1. Engine preset UCI contract (AGENTS.md: full strength, no UCI_Elo, no node cap)
  const sfBot = bots.findBot("stockfish");
  assert.strictEqual(sfBot.name, "StyleFish", "Engine preset should be named StyleFish");
  assert.strictEqual(sfBot.elo, bots.FULL, "StyleFish preset must be FULL");
  const cfg = bots.botSearchConfig(sfBot, 2000);
  assert(cfg.commands.includes("setoption name Skill Level value 20"));
  assert(cfg.commands.includes("setoption name UCI_LimitStrength value false"));
  assert(!cfg.commands.some((c) => c.includes("UCI_Elo")), "Full preset must not send UCI_Elo");
  assert.strictEqual(cfg.limits.nodes, null, "Full preset must not cap nodes");

  // 2. Comeback floor scales with complexity & forbids Reverse Uno
  const fullBoard = SFAnalysis.parseBoard(SFAnalysis.START_FEN).board;
  const bareEndgame = SFAnalysis.parseBoard("8/8/4k3/8/8/4K3/4P3/4R3 w - - 0 1").board;
  assert.strictEqual(SFStyleFish.comebackFloorCp(fullBoard, "reverse_uno", "negative", 100), Infinity);
  assert.strictEqual(SFStyleFish.comebackFloorCp(fullBoard, "blorn", "trap", 0), -800);
  assert.strictEqual(SFStyleFish.comebackFloorCp(bareEndgame, "blorn", "trap", 0), -450);
  assert.strictEqual(SFStyleFish.comebackFloorCp(fullBoard, "botez_gambit", "negative", 0), -850);
  assert.strictEqual(SFStyleFish.comebackFloorCp(fullBoard, "botez_gambit", "negative", -200), Infinity, "Botez Gambit forbidden when already down");
  assert.strictEqual(SFStyleFish.comebackFloorCp(bareEndgame, "botez_gambit", "negative", 0), Infinity, "Botez Gambit forbidden in simplified endgame");

  // 3. Safety gate rejects mate-allowing moves, over-floor moves, and Recovery Mode downgrades
  const bestEven = { cp: 20, mate: null, mateWinner: null };
  const bestRecovery = { cp: -620, mate: null, mateWinner: null };
  const mateCand = {
    move: "a2a3",
    san: "a3",
    played: { cp: null, mate: -2, mateWinner: "b" },
    grade: { key: "blorn", label: "Blorn", qualityLossCp: 400, trap: { baitLossCp: 300 } },
    cliffGap: 300
  };
  assert.strictEqual(SFStyleFish.evaluateCandidateSafety(mateCand, fullBoard, "w", bestEven, null).allowed, false);

  const tooDeepNeg = {
    move: "d3a6",
    san: "Ba6",
    played: { cp: -720, mate: null, mateWinner: null },
    grade: { key: "poisoned", label: "Poisoned", qualityLossCp: 740 }
  };
  assert.strictEqual(SFStyleFish.evaluateCandidateSafety(tooDeepNeg, fullBoard, "w", bestEven, null).allowed, false);

  const safeBlorn = {
    move: "c4f7",
    san: "Bxf7+",
    played: { cp: -310, mate: null, mateWinner: null },
    grade: { key: "blorn", label: "Blorn", qualityLossCp: 330, trap: { baitLossCp: 320, baitSan: "Kf8" } },
    cliffGap: 320,
    shallowIllusion: true
  };
  assert.strictEqual(SFStyleFish.evaluateCandidateSafety(safeBlorn, fullBoard, "w", bestEven, null).allowed, true);
  assert.strictEqual(SFStyleFish.evaluateCandidateSafety(safeBlorn, fullBoard, "w", bestRecovery, null).allowed, false, "Blorn blocked in Recovery Mode");

  const lifelineCand = {
    move: "e1e2",
    san: "Re2",
    played: { cp: -610, mate: null, mateWinner: null },
    grade: { key: "lifeline", label: "Lifeline", qualityLossCp: 5 }
  };
  assert.strictEqual(SFStyleFish.evaluateCandidateSafety(lifelineCand, fullBoard, "w", bestRecovery, null).allowed, true, "Positive moves remain allowed in Recovery Mode");

  // 4. Variety & anti-spam
  let hist = SFStyleFish.createSideHistory();
  const trickyCand = {
    move: "d1d4",
    san: "Rd4",
    played: { cp: -40, mate: null, mateWinner: null },
    grade: { key: "tricky", label: "Tricky", qualityLossCp: 80, trap: { baitLossCp: 260, baitSan: "cxd4" } },
    cliffGap: 260
  };
  const bestFallback = {
    move: "e2e4",
    san: "e4",
    played: bestEven,
    grade: { key: "best", label: "Best", qualityLossCp: 0 }
  };
  const pick1 = SFStyleFish.selectBestCandidate([safeBlorn, trickyCand, bestFallback], bestFallback, fullBoard, "w", bestEven, hist);
  assert.strictEqual(pick1.grade.key, "blorn", "Fresh Blorn should beat Tricky and Best");
  hist = SFStyleFish.recordStyleChoice(hist, Object.assign({ ply: 1 }, pick1));

  // After playing Blorn once, fresh Tricky must now beat repeated Blorn!
  const pick2 = SFStyleFish.selectBestCandidate([safeBlorn, trickyCand, bestFallback], bestFallback, fullBoard, "w", bestEven, hist);
  assert.strictEqual(pick2.grade.key, "tricky", "Fresh Tricky must outrank repeated Blorn for variety");
  hist = SFStyleFish.recordStyleChoice(hist, Object.assign({ ply: 3 }, pick2));

  // Rewind history via rebuildSideHistory
  const rewound = SFStyleFish.rebuildSideHistory(hist.entries, 3);
  assert.strictEqual(rewound.totalStyleMoves, 1);
  assert.strictEqual(rewound.counts.blorn, 1);
  assert.strictEqual(rewound.counts.tricky || 0, 0);

  // Book spam cap (max 2)
  let bookHist = SFStyleFish.createSideHistory();
  bookHist = SFStyleFish.recordStyleChoice(bookHist, { ply: 0, move: "e2e4", san: "e4", grade: { key: "book", label: "Book" } });
  bookHist = SFStyleFish.recordStyleChoice(bookHist, { ply: 2, move: "g1f3", san: "Nf3", grade: { key: "book", label: "Book" } });
  const bookCand = { move: "f1c4", san: "Bc4", played: bestEven, grade: { key: "book", label: "Book", qualityLossCp: 0 } };
  assert.strictEqual(SFStyleFish.evaluateCandidateSafety(bookCand, fullBoard, "w", bestEven, bookHist).allowed, false, "Book capped after 2 uses");

  console.log("PASS: unit policy & variety tests");
}

async function testLiveEnginePositions() {
  const engine = createNodeEngine(engineJs);
  try {
    await engine.request(["uci"], (l) => l === "uciok");
    await engine.request(["setoption name UCI_ShowWDL value true", "isready"], (l) => l === "readyok");

    // A. Italian Blorn position: 4. Bxf7+?! must be chosen!
    {
      const fen = "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4";
      const cmd = "position fen " + fen;
      const pos = await queryPosition(engine, cmd);
      const res = await SFStyleFish.chooseMove({
        engine, positionCmd: cmd, pos, moves: [], startFen: fen, grades: {},
        sideHistory: SFStyleFish.createSideHistory(), movetime: 2000
      });
      console.log("Case A (Blorn):", res.move, res.san, res.grade.key, "|", res.reason);
      assert(["c4f7", "f3e5"].includes(res.move), "StyleFish should pick a Blorn sacrifice (Bxf7+ or Nxe5), got " + res.move);
      assert.strictEqual(res.grade.key, "blorn");
    }

    // B. Double Blorn detection when previous ply was Blorn!
    {
      const fen = "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R w KQkq - 0 5";
      const cmd = "position fen " + fen + " moves c1h6";
      const pos = await queryPosition(engine, cmd);
      const prevPos = await queryPosition(engine, "position fen " + fen);
      const res = await SFStyleFish.chooseMove({
        engine, positionCmd: cmd, pos, prevPos, prevMove: "c1h6", moves: ["c1h6"], startFen: fen,
        grades: { 0: { key: "blorn", label: "Blorn", specialFlags: { blorn: true } } },
        sideHistory: SFStyleFish.createSideHistory(), movetime: 2000
      });
      console.log("Case B (Double Blorn):", res.move, res.san, res.grade.key, "|", res.reason);
      assert.strictEqual(res.grade.key, "double_blorn", "Counter-sacrifice after Blorn should be Double Blorn");
    }

    // C. Brilliant sacrifice: Légal's Mate 5. Nxe5!!
    {
      const moves = ["e2e4", "e7e5", "g1f3", "d7d6", "f1c4", "c8g4", "b1c3", "g7g6"];
      const cmd = "position startpos moves " + moves.join(" ");
      const pos = await queryPosition(engine, cmd);
      const res = await SFStyleFish.chooseMove({
        engine, positionCmd: cmd, pos, moves, startFen: null, grades: {},
        sideHistory: SFStyleFish.createSideHistory(), movetime: 2000
      });
      console.log("Case C (Brilliant):", res.move, res.san, res.grade.key, "|", res.reason);
      assert.strictEqual(res.move, "f3e5", "StyleFish should play Nxe5!! Brilliant");
      assert.strictEqual(res.grade.key, "brilliant");
    }

    // D. Underpromotion: g8=R! avoids stalemate
    {
      const fen = "8/6P1/8/8/8/8/8/k1K5 w - - 0 1";
      const cmd = "position fen " + fen;
      const pos = await queryPosition(engine, cmd);
      const res = await SFStyleFish.chooseMove({
        engine, positionCmd: cmd, pos, moves: [], startFen: fen, grades: {},
        sideHistory: SFStyleFish.createSideHistory(), movetime: 1500
      });
      console.log("Case D (Underpromotion):", res.move, res.san, res.grade.key, "|", res.reason);
      assert.strictEqual(res.move, "g7g8r", "StyleFish should play g8=R! Underpromotion");
      assert.strictEqual(res.grade.key, "underpromotion");
    }

    // E. Zwischenzug: 2. Rxd8+! after 1... Nxc3
    {
      const fen = "3qk3/5ppp/8/3n4/8/2N5/PP3PPP/3R2K1 b - - 0 1";
      const prevPos = await queryPosition(engine, "position fen " + fen);
      const cmd = "position fen " + fen + " moves d5c3";
      const pos = await queryPosition(engine, cmd);
      const res = await SFStyleFish.chooseMove({
        engine, positionCmd: cmd, pos, prevPos, prevMove: "d5c3", moves: ["d5c3"], startFen: fen, grades: {},
        sideHistory: SFStyleFish.createSideHistory(), movetime: 1500
      });
      console.log("Case E (Zwischenzug):", res.move, res.san, res.grade.key, "|", res.reason);
      assert.strictEqual(res.move, "d1d8");
      assert(["zwischenzug", "great", "lifeline"].includes(res.grade.key));
    }

    // F. Desperado: 1. Nxg6!
    {
      const fen = "6kN/5ppp/6b1/8/8/8/5PPP/6K1 w - - 0 1";
      const cmd = "position fen " + fen;
      const pos = await queryPosition(engine, cmd);
      const res = await SFStyleFish.chooseMove({
        engine, positionCmd: cmd, pos, moves: [], startFen: fen, grades: {},
        sideHistory: SFStyleFish.createSideHistory(), movetime: 1500
      });
      console.log("Case F (Desperado):", res.move, res.san, res.grade.key, "|", res.reason);
      assert.strictEqual(res.move, "h8g6");
      assert.strictEqual(res.grade.key, "desperado");
    }

    // G. Stalemate Trap: 1... Rf1+!
    {
      const fen = "7k/8/6Q1/8/8/8/5r2/2R4K b - - 0 1";
      const cmd = "position fen " + fen;
      const pos = await queryPosition(engine, cmd);
      const res = await SFStyleFish.chooseMove({
        engine, positionCmd: cmd, pos, moves: [], startFen: fen, grades: {},
        sideHistory: SFStyleFish.createSideHistory(), movetime: 1500
      });
      console.log("Case G (Stalemate Trap):", res.move, res.san, res.grade.key, "|", res.reason);
      assert.strictEqual(res.move, "f2f1");
      assert.strictEqual(res.grade.key, "stalemate_trap");
    }

    // H. Safety / Never Reverse Uno: White has Rxe8# while Nd5?? walks into Rxe1#
    {
      const fen = "4r1k1/ppp2ppp/2n5/8/8/2N5/PPP2PPP/4R1K1 w - - 0 1";
      const cmd = "position fen " + fen;
      const pos = await queryPosition(engine, cmd);
      const res = await SFStyleFish.chooseMove({
        engine, positionCmd: cmd, pos, moves: [], startFen: fen, grades: {},
        sideHistory: SFStyleFish.createSideHistory(), movetime: 1500
      });
      console.log("Case H (No Reverse Uno):", res.move, res.san, res.grade.key, "|", res.reason);
      assert.strictEqual(res.move, "e1e8", "StyleFish must deliver Rxe8# and NEVER allow Reverse Uno");
      assert.notStrictEqual(res.grade.key, "reverse_uno");
    }

    // I. Variety cap stops Blorn spam
    {
      const fen = "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4";
      const cmd = "position fen " + fen;
      const pos = await queryPosition(engine, cmd);
      const cappedHistory = SFStyleFish.createSideHistory();
      cappedHistory.counts.blorn = 3;
      cappedHistory.recent = ["blorn", "blorn", "blorn"];
      const res = await SFStyleFish.chooseMove({
        engine, positionCmd: cmd, pos, moves: [], startFen: fen, grades: {},
        sideHistory: cappedHistory, movetime: 1500
      });
      console.log("Case I (Anti-spam cap):", res.move, res.san, res.grade.key, "|", res.reason);
      assert.notStrictEqual(res.grade.key, "blorn", "Blorn must not be spammed once capped");
    }

    console.log("PASS: live StyleFish WASM engine tests");
  } finally {
    engine.close();
  }
}

(async () => {
  testUnitPolicies();
  await testLiveEnginePositions();
})().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
