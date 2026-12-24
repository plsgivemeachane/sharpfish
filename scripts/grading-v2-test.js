#!/usr/bin/env node
"use strict";
const assert = require("node:assert/strict");
const core = require("../site/analysis-core.js");
const book = require("../site/opening-book.js");

function pos(fen) {
  const parsed = core.parseBoard(fen);
  const legal = core.generateLegalMoves(parsed.board, parsed.turn, parsed.castling, parsed.ep);
  const kingSq = Object.keys(parsed.board).find(sq => parsed.board[sq] === (parsed.turn === "w" ? "K" : "k"));
  const inCheck = !!kingSq && core.attacked(parsed.board, kingSq, parsed.turn !== "w");
  return { ...parsed, legal, inCheck };
}

function after(p, move) {
  const nb = core.applyBoard(p.board, move);
  const nextTurn = p.turn === "w" ? "b" : "w";
  const legal = core.generateLegalMoves(nb, nextTurn, "-", "-");
  const kingSq = Object.keys(nb).find(sq => nb[sq] === (nextTurn === "w" ? "K" : "k"));
  const inCheck = !!kingSq && core.attacked(nb, kingSq, nextTurn !== "w");
  return { board: nb, turn: nextTurn, legal, inCheck };
}

// ============================================================ 1. Canonical 36 Grade Keys & Metadata
assert.equal(core.VERSION, "2.0.0");
assert.deepEqual(core.STYLES, ["classic", "expressive", "spicy"]);
assert.deepEqual(core.TARGET_ELOS, [800, 1200, 1600, 2000, "engine"]);

const EXPECTED_KEYS = [
  "best", "excellent", "good", "ok", "inaccuracy", "mistake", "blunder", "disaster", "catastrophe",
  "galaxy_brain", "brilliant", "oracle", "quiet_genius", "great", "lifeline", "zwischenzug", "underpromotion", "desperado", "flex",
  "book", "forced",
  "tricky", "blorn", "double_blorn", "swindle", "stalemate_trap",
  "miss", "poisoned", "cheap_shot", "botez_gambit", "mouse_slip", "reverse_uno", "rollercoaster",
  "premonition", "bullet_reflex", "think_tank"
];
assert.equal(EXPECTED_KEYS.length, 36);
assert.equal(core.ALL_LABELS.length, 36, "ALL_LABELS exports all 36 canonical keys");
assert.equal(Object.keys(core.GRADE_META).length, 36, "GRADE_META maps all 36 canonical keys");
for (const key of EXPECTED_KEYS) {
  assert(core.ALL_LABELS.includes(key), `missing key in ALL_LABELS: ${key}`);
  const meta = core.GRADE_META[key];
  assert(meta, `missing GRADE_META entry: ${key}`);
  assert.equal(meta.key, key);
  assert.equal(typeof meta.label, "string");
  assert(meta.label.length > 0);
  assert(["objective", "positive", "context", "trap", "negative", "clock"].includes(meta.category));
  assert(/^#[0-9a-f]{6}$/i.test(meta.color), `invalid color for ${key}: ${meta.color}`);
  assert(core.STYLES.includes(meta.style), `invalid style for ${key}: ${meta.style}`);
  assert.equal(typeof meta.priority, "number");
  assert.equal(typeof meta.shortDesc, "string");
}
assert.equal(core.GRADE_META.flex.label, "Style Points");
assert.equal(core.GRADE_META.think_tank.label, "Think-Tank Blunder");
assert.equal(core.GRADE_META.galaxy_brain.label, "Galaxy Brain");

// ============================================================ 2. Opening Book (exact, prefix, transposition, non-startpos)
assert(book.LINE_COUNT >= 120, `expected >= 120 opening lines, got ${book.LINE_COUNT}`);
const ruy = book.lookup(["e2e4", "e7e5", "g1f3", "b8c6", "f1b5"]);
assert.deepEqual(ruy, { eco: "C60", name: "Ruy Lopez", inBook: true });
const sicilianNajdorf = book.lookup(["e2e4", "c7c5", "g1f3", "d7d6", "d2d4", "c5d4", "f3d4", "g8f6", "b1c3", "a7a6"]);
assert.equal(sicilianNajdorf.eco, "B90");
assert.equal(sicilianNajdorf.inBook, true);
// Transposition: 1. d4 Nf6 2. c4 e6 3. Nc3 d5 == 1. d4 d5 2. c4 e6 3. Nc3 Nf6
const qgdTrans = book.lookup(["d2d4", "g8f6", "c2c4", "e7e6", "b1c3", "d7d5"]);
assert(qgdTrans && qgdTrans.inBook && qgdTrans.eco.startsWith("D"), "transpositions into QGD are recognized");
assert.equal(book.lookup([]), null);
assert.equal(book.lookup(["a2a4", "h7h5", "a4a5", "h5h4"]), null);
assert.equal(book.lookup(["e2e4"], "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"), null, "non-standard startpos is never in book");
const id = book.identify(["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5", "a2a3", "h7h6"]);
assert(id && id.eco === "C50" && id.ply === 6, "identify returns deepest in-book opening");

// ============================================================ 3. WDL Expected-Score Blending
const deadLost = core.classify({ best: { cp: -800 }, played: { cp: -1200 }, side: "w" });
assert(!["blunder", "disaster", "catastrophe"].includes(deadLost.objectiveKey), "-8.0 -> -12.0 is NOT Disaster/Blunder");
assert(deadLost.winProbBefore < 0.1 && deadLost.winProbAfter < 0.05 && deadLost.winProbLoss < 0.06);

const criticalSwing = core.classify({ best: { cp: 150 }, played: { cp: -50 }, side: "w" });
assert(["mistake", "blunder"].includes(criticalSwing.objectiveKey), "+1.5 -> -0.5 is penalized as Mistake/Blunder");
assert(criticalSwing.winProbLoss > 0.15);

const wdlDraw = core.classify({
  best: { cp: 120, wdl: [60, 880, 60] },
  played: { cp: 10, wdl: [20, 960, 20] },
  side: "w"
});
assert(wdlDraw.winProbLoss < 0.01 && ["good", "ok"].includes(wdlDraw.objectiveKey), "drawn WDL softens cp noise");

// ============================================================ 4. Elo-Calibrated Grading & Style Filtering
const slip = { best: { cp: 100 }, played: { cp: -10 }, side: "w" }; // ~108 qualityLoss
assert.equal(core.classify({ ...slip, targetElo: "engine" }).key, "inaccuracy");
assert.equal(core.classify({ ...slip, targetElo: 1200 }).key, "ok");
assert.equal(core.classify({ ...slip, targetElo: 800 }).key, "good");

// ============================================================ 5. Special Positive Grades (board-level & evidence-level)
// 5a. Galaxy Brain (Brilliant + Oracle + Only Move)
const pStart = pos(core.START_FEN);
const gbGrade = core.classify({
  best: { cp: 250, depth: 18, pv: ["e2e4"] },
  played: { cp: 250, depth: 18, pv: ["e2e4"] },
  side: "w",
  pos: pStart,
  move: "e2e4",
  bestMove: "e2e4",
  legalMoveCount: 20,
  raw: {
    root: { alternatives: [{ cp: 250, pv: ["e2e4"] }, { cp: 50, pv: ["d2d4"] }] },
    rootShallow: { best: { cp: 200, pv: ["d2d4"] }, played: { cp: -50, pv: ["e2e4"] }, depth: 5 }
  },
  specialEvidence: {
    materialBalance: 0,
    acceptances: [{ reply: "d7e4", scoreCp: 260, offeredMaterialChange: -320, recaptureMaterialChange: -320, materialChange: 0, depth: 14 }]
  },
  style: "spicy"
});
assert.equal(gbGrade.key, "galaxy_brain");
assert.equal(gbGrade.label, "Galaxy Brain");
assert(gbGrade.spiceTags.includes("Sacrifice") && gbGrade.spiceTags.includes("Horizon") && gbGrade.spiceTags.includes("Only Move"));
assert(gbGrade.explanation.includes("e4"));
const gbFull = {
  ...gbGrade,
  playedMove: "e2e4",
  bestMove: "e2e4",
  legalMoveCount: 20,
  raw: {
    best: { cp: 250, depth: 18, pv: ["e2e4"] },
    played: { cp: 250, depth: 18, pv: ["e2e4"] },
    root: { alternatives: [{ cp: 250, pv: ["e2e4"] }, { cp: 50, pv: ["d2d4"] }] },
    rootShallow: { best: { cp: 200, pv: ["d2d4"] }, played: { cp: -50, pv: ["e2e4"] }, depth: 5 }
  }
};
const gbRec = { startFen: "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1", moves: ["e2e4"], boards: [pStart] };
assert.equal(core.reclassifyMove(gbFull, gbRec, 0, { style: "expressive" }).key, "brilliant");
assert.equal(core.reclassifyMove(gbFull, gbRec, 0, { style: "classic" }).key, "brilliant");
assert.equal(core.reclassifyMove(gbFull, gbRec, 0, { specialMoves: false }).key, "best");

// 5b. Oracle
const oracleGrade = core.classify({
  best: { cp: 150, depth: 18, pv: ["g1f3"] },
  played: { cp: 150, depth: 18, pv: ["g1f3"] },
  side: "w",
  pos: pStart,
  move: "g1f3",
  legalMoveCount: 20,
  raw: { rootShallow: { best: { cp: 120, pv: ["e2e4"] }, played: { cp: -100, pv: ["g1f3"] }, depth: 5 } },
  style: "expressive"
});
assert.equal(oracleGrade.key, "oracle");
assert(oracleGrade.spiceTags.includes("Horizon"));

// 5c. Quiet Genius (quiet only-move + delayedPayoff 4+ plies)
const qgPos = pos("4k3/8/8/8/8/8/4P3/4K2R w K - 0 1");
const qgGrade = core.classify({
  best: { cp: 250, pv: ["e1d1"] },
  played: { cp: 250, pv: ["e1d1"] },
  side: "w",
  pos: qgPos,
  move: "e1d1",
  legalMoveCount: 10,
  raw: { root: { alternatives: [{ cp: 250, pv: ["e1d1"] }, { cp: 50, pv: ["h1f1"] }] } },
  specialEvidence: { delayedPayoff: true },
  style: "expressive"
});
assert.equal(qgGrade.key, "quiet_genius");
assert(qgGrade.spiceTags.includes("Quiet") && qgGrade.spiceTags.includes("Only Move"));

// 5d. Lifeline (defensive only-move: alt <= -200, best >= -80, gap >= 200)
const lifelineGrade = core.classify({
  best: { cp: -30, pv: ["e1d1"] },
  played: { cp: -30, pv: ["e1d1"] },
  side: "w",
  pos: qgPos,
  move: "e1d1",
  legalMoveCount: 10,
  raw: { root: { alternatives: [{ cp: -30, pv: ["e1d1"] }, { cp: -260, pv: ["h1f1"] }] } },
  style: "expressive"
});
assert.equal(lifelineGrade.key, "lifeline");
assert.equal(lifelineGrade.label, "Lifeline");

// 5e. Zwischenzug (opponent just captured our rook on d4; instead of recapturing on d4, we play Bg6+!)
const zwPrev = pos("4k3/8/8/8/3R4/8/4q3/1B4K1 b - - 0 1");
const zwPos = after(zwPrev, "e2d4"); // Black captured our rook on d4
const zwGrade = core.classify({
  best: { cp: 300, pv: ["b1g6"] },
  played: { cp: 300, pv: ["b1g6"] },
  side: "w",
  prevPos: zwPrev,
  prevMove: "e2d4",
  pos: zwPos,
  move: "b1g6",
  legalMoveCount: 10,
  style: "expressive"
});
assert.equal(zwGrade.key, "zwischenzug");
assert(zwGrade.explanation.includes("Bg6+"));

// 5f. Underpromotion (f7f8r avoids stalemate when f7f8q stalemates Black king on h7)
const upStalePos = pos("8/5P1k/8/7K/8/8/8/8 w - - 0 1");
const upGrade = core.classify({
  best: { cp: 500, pv: ["f7f8r"] },
  played: { cp: 500, pv: ["f7f8r"] },
  side: "w",
  pos: upStalePos,
  move: "f7f8r",
  legalMoveCount: upStalePos.legal.length,
  style: "expressive"
});
assert.equal(upGrade.key, "underpromotion", "pure-JS detects =q stalemate avoidance for underpromotion");

// 5g. Desperado (trapped bishop on a7 attacked by rook a8 with no safe retreat captures b6 pawn before dying)
const trappedPos = pos("r1k5/B1p5/1p6/8/8/8/8/6K1 w - - 0 1");
const despGrade = core.classify({
  best: { cp: -100, pv: ["a7b6"] },
  played: { cp: -100, pv: ["a7b6"] },
  side: "w",
  pos: trappedPos,
  move: "a7b6",
  legalMoveCount: trappedPos.legal.length,
  style: "expressive"
});
assert.equal(despGrade.key, "desperado");

// 5h. Style Points (flex): sound sacrifice while ALREADY up > +500 material
const flexPos = pos("4k3/8/8/8/8/8/3Q4/R3K2R w KQ - 0 1"); // White up Q + 2R (+1900)
const flexGrade = core.classify({
  best: { cp: 1500, pv: ["d2d8"] },
  played: { cp: 1500, pv: ["d2d8"] },
  side: "w",
  pos: flexPos,
  move: "d2d8",
  legalMoveCount: flexPos.legal.length,
  specialEvidence: {
    materialBalance: 1900,
    acceptances: [{ reply: "e8d8", scoreCp: 1400, offeredMaterialChange: -900, recaptureMaterialChange: -900, materialChange: -900, depth: 12 }]
  },
  style: "expressive"
});
assert.equal(flexGrade.key, "flex");
assert.equal(flexGrade.label, "Style Points");

// ============================================================ 6. Context / Neutral (Book, Forced)
const bookGrade = core.classify({
  best: { cp: 30, pv: ["e2e4"] },
  played: { cp: 25, pv: ["e2e4"] },
  side: "w",
  pos: pStart,
  move: "e2e4",
  record: { moves: ["e2e4"] },
  index: 0,
  style: "expressive"
});
assert.equal(bookGrade.key, "book");
assert.equal(bookGrade.opening.eco, "B00");

const forcedOnly = pos("8/8/8/8/8/6k1/7r/7K w - - 0 1");
assert.equal(forcedOnly.legal.length, 1);
const forcedGrade = core.classify({
  best: { cp: -500, pv: ["h1g1"] },
  played: { cp: -500, pv: ["h1g1"] },
  side: "w",
  pos: forcedOnly,
  move: "h1g1",
  legalMoveCount: 1,
  style: "expressive"
});
assert.equal(forcedGrade.key, "forced");
assert.equal(core.classify({ best: { cp: -500 }, played: { cp: -500 }, side: "w", pos: forcedOnly, move: "h1g1", legalMoveCount: 1, style: "classic" }).key, "best");

// ============================================================ 7. Trap & Chaos (Tricky, Blorn, Stalemate Trap)
// 7a. Tricky: mild inaccuracy (loss 120cp), afterPos MultiPV cliff >= 180cp, natural/shallow reply fails badly
const trickyPos = pos("r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 3");
const trickyAfter = after(trickyPos, "f3g5");
const trickyGrade = core.classify({
  best: { cp: 50, pv: ["d2d3"] },
  played: { cp: -70, pv: ["f3g5"] },
  side: "w",
  pos: trickyPos,
  afterPos: trickyAfter,
  move: "f3g5",
  bestMove: "d2d3",
  raw: {
    afterReply1: { cp: -70, pv: ["d7d5", "e4d5"] },
    afterReply2: { cp: 280, pv: ["g8h6", "g5f7"] }, // cliff = 350cp!
    probes: {
      shallow: { cp: -50, pv: ["g8h6"] },
      medium: { cp: -70, pv: ["d7d5"] },
      deep: { cp: -70, pv: ["d7d5"] }
    }
  },
  style: "expressive"
});
assert.equal(trickyGrade.key, "tricky");
assert(trickyGrade.trap && trickyGrade.trap.baitMove === "g8h6" && trickyGrade.trap.baitSan === "Nh6" && trickyGrade.trap.punishMove === "g5f7" && trickyGrade.trap.baitLossCp >= 180);

// 7b. Blorn: offers real material, objectively Blunder, yet shallow illusion / single hard refutation holds!
const blornPos = pos("rnbqk2r/pppp1ppp/5n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4");
const blornAfter = after(blornPos, "c4f7"); // Bxf7+ unsound sac? Wait: Kxf7 loses bishop (330) for pawn (100) => -230 deficit!
const blornGrade = core.classify({
  best: { cp: 20, pv: ["c2c3"] },
  played: { cp: -300, pv: ["c4f7"] },
  side: "w",
  pos: blornPos,
  afterPos: blornAfter,
  move: "c4f7",
  bestMove: "c2c3",
  difficulty: { discoverability: "hard", naturalness: "unnatural" },
  raw: {
    afterReply1: { cp: -300, pv: ["e8f7", "f3e5"] },
    afterReply2: { cp: 150, pv: ["e8f8", "f3e5"] },
    probes: { shallow: { cp: 40, pv: ["e8f8"] }, medium: { cp: -200, pv: ["e8f7"] }, deep: { cp: -300, pv: ["e8f7"] } }
  },
  style: "spicy"
});
assert.equal(blornGrade.key, "blorn");
assert(blornGrade.trap && blornGrade.refutation && blornGrade.refutation.move === "e8f7");
assert(blornGrade.spiceTags.includes("Sacrifice") && blornGrade.spiceTags.includes("Trap") && blornGrade.spiceTags.includes("Chaos"));

// 7c. Stalemate Trap: down >= 500cp material, offers rook so taking it stalemates White!
// White Kh1, Rg2; Black Kh3, Qf4, Ra8 -> White plays Rg3+! If Qxg3 -> Kh1 has g1/g2 covered by Q, h2 covered by Q & K -> STALEMATE!
const stalePos = pos("r7/8/8/8/5q2/7k/6R1/7K w - - 0 1");
const staleGrade = core.classify({
  best: { cp: 0, pv: ["g2g3"] },
  played: { cp: 0, pv: ["g2g3"] },
  side: "w",
  pos: stalePos,
  move: "g2g3",
  legalMoveCount: stalePos.legal.length,
  style: "spicy"
});
assert.equal(staleGrade.key, "stalemate_trap");

// ============================================================ 8. Special Negative Grades
// 8a. Miss (had clearly winning >= +250, drops to ~0.0, stays >= -60)
const missGrade = core.classify({
  best: { cp: 380, pv: ["e2e4"] },
  played: { cp: 20, pv: ["a2a3"] },
  side: "w",
  pos: pStart,
  move: "a2a3",
  bestMove: "e2e4",
  style: "expressive"
});
assert.equal(missGrade.key, "miss");
assert.equal(missGrade.label, "Miss");

// 8b. Poisoned (tempting capture that turns out to be Blunder/Disaster)
const poisPos = pos("r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 w kq - 0 5");
const poisGrade = core.classify({
  best: { cp: 30, pv: ["c2c3"] },
  played: { cp: -400, pv: ["f3e5"] },
  side: "w",
  pos: poisPos,
  move: "f3e5",
  bestMove: "c2c3",
  style: "spicy"
});
assert.equal(poisGrade.key, "poisoned");
assert(poisGrade.spiceTags.includes("Greed"));

// 8c. Cheap Shot (while losing <= -150, threatens Qxf7# mate-in-1 with easy refutation)
const csPos2 = pos("r2qkb1r/pppppppp/8/8/2B5/8/PPPP1PPP/3QK3 w kq - 0 1");
const csAfter = after(csPos2, "d1f3"); // threatens Qxf7# (e8 blocked by d8,e7,f8!)
const csGrade = core.classify({
  best: { cp: -450, pv: ["c4b3"] },
  played: { cp: -850, pv: ["d1f3"] },
  side: "w",
  pos: csPos2,
  afterPos: csAfter,
  move: "d1f3",
  difficulty: { discoverability: "very-easy", naturalness: "natural" },
  style: "spicy"
});
assert.equal(csGrade.key, "cheap_shot");

// 8d. Botez Gambit (hangs Queen outright to trivial 1-ply Bxg4 capture)
const botezPos = pos("rnbqkbnr/ppp2ppp/3p4/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3");
const botezAfter = after(botezPos, "d1g4"); // c8 bishop takes g4! Bxg4 loses full Queen!
const botezGrade = core.classify({
  best: { cp: 30, pv: ["g1f3"] },
  played: { cp: -850, pv: ["d1g4"] },
  side: "w",
  pos: botezPos,
  afterPos: botezAfter,
  move: "d1g4",
  difficulty: { discoverability: "very-easy", naturalness: "very-natural", immediate: true },
  raw: { afterReply1: { cp: -850, pv: ["c8g4"] } },
  style: "spicy"
});
assert.equal(botezGrade.key, "botez_gambit");
assert(botezGrade.explanation.includes("Qg4") && botezGrade.explanation.includes("Bxg4"));

// 8e. Mouse Slip (Case 1: Kf1 when O-O was legal; Case 2: Rook stops 1 sq short of capture)
const msCastlePos = pos("r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4");
const msCastle = core.classify({
  best: { cp: 50, pv: ["e1g1"] },
  played: { cp: -320, pv: ["e1f1"] },
  side: "w",
  pos: msCastlePos,
  move: "e1f1",
  bestMove: "e1g1",
  style: "spicy"
});
assert.equal(msCastle.key, "mouse_slip");
assert(msCastle.explanation.includes("O-O"));

const msSlidePos = pos("3rk3/8/8/8/8/8/8/3RK3 w - - 0 1");
const msSlide = core.classify({
  best: { cp: 400, pv: ["d1d8"] },
  played: { cp: -500, pv: ["d1d7"] }, // stopped 1 sq short of Rxd8!
  side: "w",
  pos: msSlidePos,
  move: "d1d7",
  bestMove: "d1d8",
  style: "spicy"
});
assert.equal(msSlide.key, "mouse_slip");
assert(msSlide.explanation.includes("Rxd8"));

// 8f. Reverse Uno (had forced mate FOR mover, played move hands forced mate AGAINST mover)
const revUno = core.classify({
  best: { mate: 2, mateWinner: "w", pv: ["d1h5"] },
  played: { mate: -1, mateWinner: "b", pv: ["g2g4"] },
  side: "w",
  mateEvidence: { winner: "b", distance: 1, confirmed: true, depth: 12, bestDepth: 12 },
  style: "spicy"
});
assert.equal(revUno.key, "reverse_uno");
assert.equal(revUno.objectiveKey, "catastrophe");

// ============================================================ 9. Clock & Premove Grades
const premGrade = core.classify({
  best: { cp: 40, pv: ["e2e4"] },
  played: { cp: 40, pv: ["e2e4"] },
  side: "w",
  pos: pStart,
  move: "e2e4",
  moveMeta: { wasPremove: true, movetimeMs: 120, clockRemainingMs: 60000 },
  style: "spicy"
});
assert.equal(premGrade.key, "premonition");
assert(premGrade.spiceTags.includes("Premove"));

const bulletGrade = core.classify({
  best: { cp: 250, pv: ["e2e4"] },
  played: { cp: 250, pv: ["e2e4"] },
  side: "w",
  pos: pStart,
  move: "e2e4",
  great: true,
  moveMeta: { wasPremove: false, movetimeMs: 800, clockRemainingMs: 5000 },
  style: "spicy"
});
assert.equal(bulletGrade.key, "bullet_reflex");
assert(bulletGrade.spiceTags.includes("Clock"));

const tankGrade = core.classify({
  best: { cp: 50, pv: ["e2e4"] },
  played: { cp: -400, pv: ["f2f3"] },
  side: "w",
  pos: pStart,
  move: "f2f3",
  moveMeta: { wasPremove: false, movetimeMs: 45000, clockRemainingMs: 90000 },
  style: "spicy"
});
assert.equal(tankGrade.key, "think_tank");
assert.equal(tankGrade.label, "Think-Tank Blunder");
assert(tankGrade.spiceTags.includes("Clock"));

// ============================================================ 10. 2-Ply & 3-Ply Retrospective Pass (reclassifyGame)
// 10a. Double Blorn + Swindle + Rollercoaster + Outcome Pills
const retroRecord = {
  moves: ["c4f7", "c5f2", "e1f2", "g8f6", "d1h5", "g7g6"],
  boards: [
    blornPos,
    blornAfter,
    after(blornAfter, "c5f2"),
    pos(core.START_FEN),
    pos(core.START_FEN),
    pos(core.START_FEN)
  ]
};
function makeCached(overrides) {
  return Object.assign({
    version: core.VERSION,
    model: "centipawn",
    depth: 16,
    legalMoveCount: 20,
    config: { model: "centipawn", movetime: 2000, specialMoves: true, engine: "test" }
  }, overrides);
}

// Double Blorn: ply 0 is Blorn (White), ply 1 is Blorn (Black)
const doubleBlornGrades = [
  makeCached({
    side: "w", playedMove: "c4f7", bestMove: "c2c3",
    raw: {
      best: { cp: 20, pv: ["c2c3"] }, played: { cp: -300, pv: ["c4f7"] },
      afterReply1: { cp: -300, pv: ["e8f7"] }, afterReply2: { cp: 150, pv: ["e8f8"] },
      probes: { shallow: { cp: 40, pv: ["e8f8"] } }
    },
    specialEvidence: { materialOffer: { reply: "e8f7", offeredDeficit: -230, recaptureDeficit: -230 } },
    difficulty: { discoverability: "hard", naturalness: "unnatural" }
  }),
  makeCached({
    side: "b", playedMove: "c5f2", bestMove: "e8f7",
    raw: {
      best: { cp: -300, pv: ["e8f7"] }, played: { cp: 280, pv: ["c5f2"] },
      afterReply1: { cp: 280, pv: ["e1f2"] }, afterReply2: { cp: -200, pv: ["e1f1"] },
      probes: { shallow: { cp: -50, pv: ["e1f1"] } }
    },
    specialEvidence: { materialOffer: { reply: "e1f2", offeredDeficit: -230, recaptureDeficit: -230 } },
    difficulty: { discoverability: "hard", naturalness: "unnatural" }
  })
];
const reDoubleBlorn = core.reclassifyGame({ moves: ["c4f7", "c5f2"], boards: [blornPos, blornAfter] }, doubleBlornGrades, { style: "spicy" });
assert.equal(reDoubleBlorn[0].key, "blorn");
assert.equal(reDoubleBlorn[1].key, "double_blorn", "consecutive blorns promote the second to Double Blorn");
assert.equal(reDoubleBlorn[0].outcome, "Sprung!", "opponent fell into the blorn instead of refuting");

// Swindle: mover dead lost (<= -300cp), plays tricky move, opponent blunders so eval flips >= -50cp!
const swindleGrades = [
  makeCached({
    side: "w", playedMove: "f3g5", bestMove: "d2d3",
    raw: {
      best: { cp: -400, pv: ["d2d3"] }, played: { cp: -460, pv: ["f3g5"] },
      afterReply1: { cp: -460, pv: ["d7d5"] }, afterReply2: { cp: 120, pv: ["g8h6", "g5f7"] },
      probes: { shallow: { cp: -300, pv: ["g8h6"] } }
    }
  }),
  makeCached({
    side: "b", playedMove: "g8h6", bestMove: "d7d5",
    raw: { best: { cp: -460, pv: ["d7d5"] }, played: { cp: 120, pv: ["g8h6"] } }
  })
];
const reSwindle = core.reclassifyGame({ moves: ["f3g5", "g8h6"], boards: [trickyPos, trickyAfter] }, swindleGrades, { style: "spicy" });
assert.equal(reSwindle[0].key, "swindle", "lost sharp try that flips to winning/equal becomes Swindle");
assert.equal(reSwindle[0].outcome, "Sprung!");

// Rollercoaster: 3+ consecutive plies swinging >= 300cp across 0.0
// Ply 0 (W): best +300, played -200 (W blunders from +300 to -200!)
// Ply 1 (B): best -200, played +250 (B blunders from -200 to +250! Swing = 450 across 0)
// Ply 2 (W): best +250, played -300 (W blunders from +250 to -300! Swing = 550 across 0)
const rcValidGrades = [
  makeCached({ side: "w", playedMove: "a2a3", bestMove: "e2e4", raw: { best: { cp: 300, pv: ["e2e4"] }, played: { cp: -200, pv: ["a2a3"] } } }),
  makeCached({ side: "b", playedMove: "a7a6", bestMove: "e7e5", raw: { best: { cp: -200, pv: ["e7e5"] }, played: { cp: 250, pv: ["a7a6"] } } }),
  makeCached({ side: "w", playedMove: "h2h3", bestMove: "d2d4", raw: { best: { cp: 250, pv: ["d2d4"] }, played: { cp: -300, pv: ["h2h3"] } } })
];
const reRc = core.reclassifyGame({ moves: ["a2a3", "a7a6", "h2h3"] }, rcValidGrades, { style: "spicy" });
assert.equal(reRc[0].key, "rollercoaster");
assert.equal(reRc[1].key, "rollercoaster");
assert.equal(reRc[2].key, "rollercoaster");
assert.equal(reRc[0].outcome, "Got away with it");
assert.equal(reRc[1].outcome, "Got away with it");

// Object-map container support in reclassifyGame + "Sidestepped", "Punished", "Missed punishment"
const outcomeGradesObj = {
  0: makeCached({
    side: "w", playedMove: "f3g5", bestMove: "d2d3",
    raw: {
      best: { cp: 50, pv: ["d2d3"] }, played: { cp: -70, pv: ["f3g5"] },
      afterReply1: { cp: -70, pv: ["d7d5"] }, afterReply2: { cp: 280, pv: ["g8h6", "g5f7"] },
      probes: { shallow: { cp: -50, pv: ["g8h6"] } }
    }
  }),
  1: makeCached({ side: "b", playedMove: "d7d5", bestMove: "d7d5", raw: { best: { cp: -70, pv: ["d7d5"] }, played: { cp: -70, pv: ["d7d5"] } } }),
  2: makeCached({ side: "w", playedMove: "a2a3", bestMove: "e4d5", raw: { best: { cp: -70, pv: ["e4d5"] }, played: { cp: -350, pv: ["a2a3"] }, afterReply1: { cp: -350, pv: ["d5c4"] } } }),
  3: makeCached({ side: "b", playedMove: "d5c4", bestMove: "d5c4", raw: { best: { cp: -350, pv: ["d5c4"] }, played: { cp: -350, pv: ["d5c4"] } } }),
  4: makeCached({ side: "w", playedMove: "h2h3", bestMove: "d2d3", raw: { best: { cp: 50, pv: ["d2d3"] }, played: { cp: -150, pv: ["h2h3"] }, afterReply1: { cp: -150, pv: ["e5e4"] } } }),
  5: makeCached({ side: "b", playedMove: "h7h6", bestMove: "e5e4", raw: { best: { cp: -150, pv: ["e5e4"] }, played: { cp: -20, pv: ["h7h6"] } } })
};
const reObj = core.reclassifyGame({ moves: ["f3g5", "d7d5", "a2a3", "d5c4", "h2h3", "h7h6"], boards: [trickyPos, trickyAfter] }, outcomeGradesObj, { style: "spicy" });
assert(!Array.isArray(reObj), "preserves object-map container shape");
assert.equal(reObj[0].outcome, "Sidestepped");
assert.equal(reObj[2].outcome, "Punished");
assert.equal(reObj[4].outcome, "Missed punishment");

// ============================================================ 11. Cache Stability Across Style & TargetElo
const recCache = { moves: ["e2e4"] };
const gCache = {
  version: core.VERSION,
  model: "centipawn",
  depth: 16,
  style: "spicy",
  targetElo: "engine",
  historyKey: core.historyKey(recCache, 1),
  config: { model: "centipawn", movetime: 2000, specialMoves: true, engine: "stockfish" }
};
assert(core.isValidGrade(gCache, recCache, 0, "stockfish"));
const gClassic = { ...gCache, style: "classic", targetElo: 800 };
assert(core.isValidGrade(gClassic, recCache, 0, "stockfish"), "changing style or targetElo never invalidates cached engine probes");

// ============================================================ 12. Game Insights (Phases, Streaks, Tilt Zones, Critical Moments, Awards)
const insMoves = Array.from({ length: 14 }, (_, i) => i % 2 === 0 ? "e2e4" : "e7e5");
// White plays 5 consecutive Best moves (plies 0, 2, 4, 6, 8) -> machineModePlies!
// Black plays Blunder (ply 1), then 3 consecutive errors (plies 3, 5, 7) -> tiltZone!
const endBoard = pos("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1");
const insBoards = insMoves.map((_, i) => ({ ...(i >= 10 ? endBoard : pStart), turn: i % 2 === 0 ? "w" : "b" }));
const insGrades = [
  // ply 0 W: Best (book)
  core.classify({ best: { cp: 30 }, played: { cp: 30 }, side: "w", move: "e2e4" }),
  // ply 1 B: Blunder (tilt trigger!)
  core.classify({ best: { cp: 30 }, played: { cp: 400 }, side: "b", move: "e7e5" }),
  // ply 2 W: Best (Brilliant!)
  core.classify({ best: { cp: 400 }, played: { cp: 400 }, side: "w", move: "e2e4", brilliant: true }),
  // ply 3 B: Mistake (tilt error #1)
  core.classify({ best: { cp: 400 }, played: { cp: 650 }, side: "b", move: "e7e5" }),
  // ply 4 W: Best
  core.classify({ best: { cp: 650 }, played: { cp: 650 }, side: "w", move: "e2e4" }),
  // ply 5 B: Inaccuracy (tilt error #2)
  core.classify({ best: { cp: 0 }, played: { cp: 100 }, side: "b", move: "e7e5" }),
  // ply 6 W: Best
  core.classify({ best: { cp: 100 }, played: { cp: 100 }, side: "w", move: "e2e4" }),
  // ply 7 B: Blunder (tilt error #3 -> 3 consecutive errors after ply 1 blunder!)
  core.classify({ best: { cp: 100 }, played: { cp: 500 }, side: "b", move: "e7e5" }),
  // ply 8 W: Best (#5 in a row -> Machine Mode!)
  core.classify({ best: { cp: 500 }, played: { cp: 500 }, side: "w", move: "e2e4" }),
  // ply 9 B: Best (ends tilt)
  core.classify({ best: { cp: 500 }, played: { cp: 500 }, side: "b", move: "e7e5" }),
  // ply 10 W (endgame): Tricky with trap
  Object.assign(core.classify({ best: { cp: 50 }, played: { cp: -50 }, side: "w", move: "e2e4", tricky: true }), {
    trap: { baitMove: "e7e5", baitSan: "e5", punishMove: "d2d4", punishSan: "d4", baitLossCp: 250 },
    outcome: "Sprung!"
  }),
  // ply 11 B (endgame): Blorn
  core.classify({ best: { cp: -50 }, played: { cp: 350 }, side: "b", move: "e7e5", blorn: true }),
  // ply 12 W (endgame): Best
  core.classify({ best: { cp: 350 }, played: { cp: 350 }, side: "w", move: "e2e4" }),
  // ply 13 B (endgame): Best
  core.classify({ best: { cp: 350 }, played: { cp: 350 }, side: "b", move: "e7e5" })
];

const insights = core.gameInsights({ moves: insMoves, boards: insBoards }, insGrades);
assert(insights.phases.w.opening.moves > 0);
assert(insights.phases.w.endgame.moves > 0);
assert.equal(insights.streaks.w.maxBest, 5);
assert.deepEqual(insights.streaks.w.machineModePlies, [0, 2, 4, 6, 8]);
assert.equal(insights.tiltZones.b.length, 1);
assert.deepEqual(insights.tiltZones.b[0], { startPly: 3, endPly: 7, count: 3 });
assert.equal(insights.tiltZones.w.length, 0);
assert(insights.criticalMoments.length >= 2);
assert.equal(insights.awards.moveOfTheGame.key, "brilliant");
assert.equal(insights.awards.moveOfTheGame.ply, 2);
assert.equal(insights.awards.biggestBlorn.key, "blorn");
assert.equal(insights.awards.biggestBlorn.ply, 11);
assert.equal(insights.awards.sneakiestTrap.key, "tricky");
assert.equal(insights.awards.sneakiestTrap.ply, 10);
assert(insights.awards.chaosRating > 0 && insights.awards.chaosRating <= 100);
assert(insights.awards.playstyle.w.title && insights.awards.playstyle.w.subtitle);
assert(insights.awards.playstyle.b.title && insights.awards.playstyle.b.subtitle);

// ============================================================ 13. Move Guide Book (all 36 grades have rules + legal verified example)
assert(core.GRADE_GUIDE && typeof core.GRADE_GUIDE === "object", "GRADE_GUIDE exported");
assert.equal(Object.keys(core.GRADE_GUIDE).length, 36, "GRADE_GUIDE covers all 36 grades");
for (const key of core.ALL_LABELS) {
  const g = core.GRADE_GUIDE[key];
  assert(g && g.howToAcquire && g.howToAcquire.length > 15, `GRADE_GUIDE[${key}] has howToAcquire`);
  assert(Array.isArray(g.requirements) && g.requirements.length >= 1, `GRADE_GUIDE[${key}] has requirements`);
  assert(g.tip && g.tip.length > 10, `GRADE_GUIDE[${key}] has tip`);
  assert(g.example && g.example.fen && Array.isArray(g.example.moves) && g.example.moves.length >= 1, `GRADE_GUIDE[${key}] has at least one example`);
  assert(Number.isInteger(g.example.targetIdx) && g.example.targetIdx >= 0 && g.example.targetIdx < g.example.moves.length, `GRADE_GUIDE[${key}] targetIdx in range`);
  let cur = core.positionFromFen(g.example.fen);
  for (const m of g.example.moves) cur = core.stepPosition(cur, m);
  assert(cur && cur.fen, `GRADE_GUIDE[${key}] example moves replay cleanly`);
}
// Pure-JS stepPosition castling & en passant checks
const epStart = core.positionFromFen("rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3");
const epAfter = core.stepPosition(epStart, "e5d6");
assert.equal(epAfter.board.d5, undefined, "en passant removes captured pawn");
assert.equal(epAfter.board.d6, "P");
assert.equal(epAfter.san, "exd6");

// Stockfish piece-count compatibility check
assert.equal(core.stockfishSupportError(core.positionFromFen(core.START_FEN).board), null);
assert.equal(core.stockfishSupportError(core.positionFromFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPP2/RNQQKQNR w KQkq - 0 1").board), null, "3Q + 6P is Stockfish-compatible");
assert.equal(core.stockfishSupportError(core.positionFromFen("rnbqkbnr/pppppppp/8/8/8/8/QQQQQQQQ/3QK3 w kq - 0 1").board), null, "9Q + 0P is Stockfish-compatible");
assert.match(core.stockfishSupportError(core.positionFromFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNQQKQNR w KQkq - 0 1").board), /remove 2 White pawns/i, "3Q + 8P reports exact Stockfish limit");
assert.match(core.stockfishSupportError(core.positionFromFen("rnbqkbnr/pppppppp/8/8/8/8/QQQQQQQQ/QQQQKQQQ w kq - 0 1").board), /remove 6 White/i, "15Q + 0P reports exact Stockfish limit");

// ============================================================ 11. Maia 3 human model (mocked raw.maia)
const MAIA = "maia3-5m-fp16";
function maiaRaw(entries, probedReplies) {
  const byElo = {};
  for (const [elo, e] of Object.entries(entries)) {
    byElo[elo] = { before: { playedProb: 0.1, bestProb: 0.2, topMoves: [], ...(e.before || {}) } };
    if (e.after) byElo[elo].after = { refutationProb: null, topReplies: [], replyProbs: {}, queenCaptureProb: null, ...e.after };
  }
  return { model: MAIA, byElo, probedReplies: probedReplies || {} };
}
function withMaia(input, maia) { return { ...input, raw: { ...(input.raw || {}), maia } }; }
const trickyInput = {
  best: { cp: 50, pv: ["d2d3"] }, played: { cp: -70, pv: ["f3g5"] }, side: "w",
  pos: trickyPos, afterPos: trickyAfter, move: "f3g5", bestMove: "d2d3",
  raw: {
    afterReply1: { cp: -70, pv: ["d7d5", "e4d5"] },
    afterReply2: { cp: 280, pv: ["g8h6", "g5f7"] },
    probes: { shallow: { cp: -50, pv: ["g8h6"] }, medium: { cp: -70, pv: ["d7d5"] }, deep: { cp: -70, pv: ["d7d5"] } }
  },
  style: "expressive"
};

// 11a. Fallback parity: no raw.maia (or no entry for the bucket) grades exactly as Stockfish-only.
const plainTricky = core.classify(trickyInput);
assert.equal(plainTricky.humanModel, null);
assert.equal(plainTricky.human, null);
const emptyMaia = core.classify(withMaia(trickyInput, { model: MAIA, byElo: {}, probedReplies: {} }));
assert.equal(emptyMaia.key, plainTricky.key);
assert.equal(emptyMaia.explanation, plainTricky.explanation);
assert.deepEqual(emptyMaia.spiceTags, plainTricky.spiceTags);
for (const g of [plainTricky, blornGrade, poisGrade, csGrade, botezGrade, oracleGrade]) assert.equal(g.human, null, "no human data without raw.maia");

// 11b. Tricky: humans at the active bucket (engine -> 1600) actually fall for the bait.
const humanTricky = core.classify(withMaia(trickyInput, maiaRaw({ 1600: { after: { replyProbs: { d7d5: 0.30, g8h6: 0.45 } } } })));
assert.equal(humanTricky.key, "tricky");
assert.equal(humanTricky.humanModel, MAIA);
assert.equal(humanTricky.trap.baitMove, "g8h6");
assert.equal(humanTricky.trap.baitProb, 0.45);
assert.equal(humanTricky.trap.humanElo, 1600);
assert.equal(humanTricky.human.trapFailProb, 0.45);
assert.equal(humanTricky.human.safeReplyProb, 0.30);
assert.match(humanTricky.explanation, /45% of 1600/);

// 11c. Tricky suppressed: most humans find the safe reply, even though shallow search falls for it.
const safeTricky = core.classify(withMaia(trickyInput, maiaRaw({ 1600: { after: { replyProbs: { d7d5: 0.80, g8h6: 0.05 } } } })));
assert.notEqual(safeTricky.key, "tricky", "safeReplyProb > 0.55 rejects Tricky");
assert(!safeTricky.trap || safeTricky.trap.kind === "offer" || !safeTricky.spiceTags.includes("Trap") || safeTricky.key !== "tricky");

// 11d. Maia-guided Stockfish probe supplies the bait; the bucket follows targetElo.
const probed = { h7h6: { cp: 300, pv: ["h7h6", "g5f7"] } };
const probedMaia = maiaRaw({
  800: { after: { replyProbs: { d7d5: 0.25, h7h6: 0.40, g8h6: 0.02 } } },
  1600: { after: { replyProbs: { d7d5: 0.85, h7h6: 0.05 } } }
}, probed);
const probedTricky = core.classify({ ...withMaia(trickyInput, probedMaia), targetElo: 800 });
assert.equal(probedTricky.key, "tricky");
assert.equal(probedTricky.trap.baitMove, "h7h6");
assert.equal(probedTricky.trap.punishMove, "g5f7");
assert.equal(probedTricky.trap.humanElo, 800);
assert.notEqual(core.classify({ ...withMaia(trickyInput, maiaRaw({
  800: { after: { replyProbs: { d7d5: 0.25, h7h6: 0.40 } } },
  1600: { after: { replyProbs: { d7d5: 0.85, h7h6: 0.05 } } }
}, probed)), targetElo: 1600 }).key, "tricky", "a stronger bucket sees through the same trap");
// Reclassification reuses stored raw.maia when the rating changes.
const probedCached = makeCached({ ...probedTricky, playedMove: "f3g5", bestMove: "d2d3",
  raw: { ...trickyInput.raw, best: trickyInput.best, played: trickyInput.played, maia: probedMaia } });
const tRec = { moves: ["f3g5"], boards: [trickyPos, trickyAfter] };
assert.equal(core.reclassifyMove(probedCached, tRec, 0, { style: "expressive", targetElo: 800 }).key, "tricky");
assert.notEqual(core.reclassifyMove(probedCached, tRec, 0, { style: "expressive", targetElo: 1600 }).key, "tricky");

// 11e. Human trap stats over verified replies.
const stats = core.humanTrapStats({ elo: 1200, after: { replyProbs: { d7d5: 0.3, g8h6: 0.15 } }, probed },
  trickyInput.raw.afterReply1, trickyInput.raw.afterReply2, "b");
assert.equal(stats.refutationProb, 0.3);
assert.equal(stats.safeReplyProb, 0.3);
assert.equal(stats.trapFailProb, 0.15);
assert.equal(stats.bestBait, null, "no single bait reaches 20%");
assert.equal(stats.topFail.move, "g8h6");
assert.equal(stats.topFail.dropCp, 350);

// 11f. Blorn: allowed when few humans find the refutation, suppressed when most do.
const blornInput = {
  best: { cp: 20, pv: ["c2c3"] }, played: { cp: -300, pv: ["c4f7"] }, side: "w",
  pos: blornPos, afterPos: blornAfter, move: "c4f7", bestMove: "c2c3",
  difficulty: { discoverability: "hard", naturalness: "unnatural" },
  raw: {
    afterReply1: { cp: -300, pv: ["e8f7", "f3e5"] },
    afterReply2: { cp: 150, pv: ["e8f8", "f3e5"] },
    probes: { shallow: { cp: 40, pv: ["e8f8"] }, medium: { cp: -200, pv: ["e8f7"] }, deep: { cp: -300, pv: ["e8f7"] } }
  },
  style: "spicy"
};
const humanBlorn = core.classify(withMaia(blornInput, maiaRaw({ 1600: { after: { replyProbs: { e8f7: 0.25, e8f8: 0.55 } } } })));
assert.equal(humanBlorn.key, "blorn");
assert.match(humanBlorn.explanation, /25% of 1600/);
const obviousBlorn = core.classify(withMaia(blornInput, maiaRaw({ 1600: { after: { replyProbs: { e8f7: 0.70, e8f8: 0.20 } } } })));
assert.notEqual(obviousBlorn.key, "blorn", "P(refutation) >= 0.60 suppresses Blorn");
const temptingBlorn = core.classify(withMaia(blornInput, maiaRaw({ 1600: { after: { replyProbs: { e8f7: 0.45, e8f8: 0.45 } } } })));
assert.equal(temptingBlorn.key, "blorn", "trapFailProb >= 0.40 keeps Blorn despite a 45% refutation");

// 11g. Poisoned: the capture must tempt humans.
const poisInput = {
  best: { cp: 30, pv: ["c2c3"] }, played: { cp: -400, pv: ["f3e5"] }, side: "w",
  pos: poisPos, move: "f3e5", bestMove: "c2c3", style: "spicy"
};
const topFive = ["c2c3", "d2d3", "b1c3", "h2h3", "a2a3"].map(move => ({ move, prob: 0.15 }));
assert.notEqual(core.classify(withMaia(poisInput, maiaRaw({ 1600: { before: { playedProb: 0.02, bestProb: 0.15, topMoves: topFive } } }))).key, "poisoned");
const humanPoison = core.classify(withMaia(poisInput, maiaRaw({ 1600: { before: { playedProb: 0.30, bestProb: 0.15 } } })));
assert.equal(humanPoison.key, "poisoned");
assert.match(humanPoison.explanation, /30% of 1600/);
assert.equal(core.classify(withMaia(poisInput, maiaRaw({ 1600: { before: { playedProb: 0.05, bestProb: 0.15,
  topMoves: [{ move: "c2c3", prob: 0.15 }, { move: "f3e5", prob: 0.05 }] } } }))).key, "poisoned", "a top-3 human move stays tempting");

// 11h. Cheap Shot: needs an easy human defense; a hard one turns the threat into a trap.
const csInput = {
  best: { cp: -450, pv: ["c4b3"] }, played: { cp: -850, pv: ["d1f3"] }, side: "w",
  pos: csPos2, afterPos: csAfter, move: "d1f3",
  difficulty: { discoverability: "very-easy", naturalness: "natural" }, style: "spicy"
};
const easyDefense = core.classify(withMaia(csInput, maiaRaw({ 1600: { after: { mateThreat: { defenseProb: 0.80, failReply: "a7a6", failProb: 0.05, mateMove: "f3f7" } } } })));
assert.equal(easyDefense.key, "cheap_shot");
assert.match(easyDefense.explanation, /80% of 1600/);
assert.notEqual(core.classify(withMaia(csInput, maiaRaw({ 1600: { after: { mateThreat: { defenseProb: 0.50, failReply: "a7a6", failProb: 0.2, mateMove: "f3f7" } } } }))).key, "cheap_shot", "0.45-0.60 is neither");
const hardDefense = core.classify(withMaia(csInput, maiaRaw({ 1600: { after: { mateThreat: { defenseProb: 0.30, failReply: "a7a6", failProb: 0.40, mateMove: "f3f7" } } } })));
assert.notEqual(hardDefense.key, "cheap_shot");
assert(hardDefense.trap && hardDefense.trap.kind === "mate-threat" && hardDefense.trap.baitMove === "a7a6" && hardDefense.trap.punishMove === "f3f7");
assert.equal(hardDefense.trap.baitProb, 0.40);
assert.equal(hardDefense.trap.trapFailProb, 0.7);
assert(hardDefense.spiceTags.includes("Trap"));

// 11i. Botez Gambit: humans must actually take the queen.
const botezInput = {
  best: { cp: 30, pv: ["g1f3"] }, played: { cp: -850, pv: ["d1g4"] }, side: "w",
  pos: botezPos, afterPos: botezAfter, move: "d1g4",
  difficulty: { discoverability: "very-easy", naturalness: "very-natural", immediate: true },
  raw: { afterReply1: { cp: -850, pv: ["c8g4"] } }, style: "spicy"
};
assert.equal(core.classify(withMaia(botezInput, maiaRaw({ 1600: { after: { queenCaptureProb: 0.92, replyProbs: { c8g4: 0.92 } } } }))).key, "botez_gambit");
assert.notEqual(core.classify(withMaia(botezInput, maiaRaw({ 1600: { after: { queenCaptureProb: 0.30, replyProbs: { c8g4: 0.30 } } } }))).key, "botez_gambit");

// 11j. Oracle: gated on 2000-rated humans not finding it.
const oracleInput = {
  best: { cp: 150, depth: 18, pv: ["g1f3"] }, played: { cp: 150, depth: 18, pv: ["g1f3"] }, side: "w",
  pos: pStart, move: "g1f3", legalMoveCount: 20,
  raw: { rootShallow: { best: { cp: 120, pv: ["e2e4"] }, played: { cp: -100, pv: ["g1f3"] }, depth: 5 } },
  style: "expressive"
};
assert.equal(core.classify(withMaia(oracleInput, maiaRaw({ 2000: { before: { playedProb: 0.04, bestProb: 0.04 } } }))).key, "oracle");
assert.notEqual(core.classify(withMaia(oracleInput, maiaRaw({ 2000: { before: { playedProb: 0.30, bestProb: 0.30 } } }))).key, "oracle");

// 11k. Human difficulty adjustment: forgive natural misses of obscure moves, punish obvious misses.
const slipHuman = (before, targetElo) => core.classify({ ...slip, targetElo, raw: { maia: maiaRaw({ 1600: { before }, 800: { before } }) } });
assert.equal(slipHuman({ playedProb: 0.10, bestProb: 0.30 }, "engine").key, "inaccuracy", "neutral human data changes nothing");
assert.equal(slipHuman({ playedProb: 0.30, bestProb: 0.05 }, "engine").key, "ok", "+1 when the best move is obscure");
assert.equal(slipHuman({ playedProb: 0.30, bestProb: 0.01 }, "engine").key, "good", "+2 when the best move is very obscure");
assert.equal(slipHuman({ playedProb: 0.30, bestProb: 0.01 }, "engine").human.adjustment, 2);
assert.equal(slipHuman({ playedProb: 0.02, bestProb: 0.80 }, 800).key, "ok", "-1 when the best move was obvious (800: good -> ok)");

// 11l. Cache validity: display tolerance and upgrade-only regrading.
const classicRec = { moves: ["e2e4"], startFen: core.START_FEN };
const sfGrade = { version: core.VERSION, model: "centipawn", depth: 16, historyKey: core.historyKey(classicRec, 1),
  config: { model: "centipawn", movetime: 2000, specialMoves: true, engine: "e", humanModel: null } };
const huGrade = { ...sfGrade, config: { ...sfGrade.config, humanModel: MAIA } };
assert(core.isValidGrade(sfGrade, classicRec, 0, "e", true, 2000), "display check accepts Stockfish-only grades");
assert(core.isValidGrade(huGrade, classicRec, 0, "e", true, 2000), "display check accepts human grades");
assert(!core.isValidGrade(sfGrade, classicRec, 0, "e", true, 2000, MAIA), "a ready model upgrades Stockfish-only grades");
assert(core.isValidGrade(huGrade, classicRec, 0, "e", true, 2000, MAIA));
assert(!core.isValidGrade(huGrade, classicRec, 0, "e", true, 2000, null), "explicit Stockfish-only rejects human grades");
const scpRec = { ...classicRec, variant: { slug: "scp-096" } };
const scpGrade = { ...sfGrade, historyKey: core.historyKey(scpRec, 1) };
assert(core.isValidGrade(scpGrade, scpRec, 0, "e", true, 2000, MAIA), "other variants stay Stockfish-only");
assert.equal(core.humanModelFor(scpRec, MAIA), null);
assert.equal(core.humanModelFor({ ...classicRec, variant: { slug: "elo-ladder" } }, MAIA), MAIA);

// 11m. buildMaiaPayload: per-bucket summaries, probabilities for verified replies, queen and mate-threat data.
const policyOf = (entries) => Object.fromEntries(entries);
const out = [
  Object.fromEntries(core.MAIA_BUCKETS.map(elo => [elo, { policy: policyOf([["d2d3", 0.5], ["f3g5", 0.2], ["b1c3", 0.3]]) }])),
  Object.fromEntries(core.MAIA_BUCKETS.map(elo => [elo, { policy: policyOf([["d7d5", 0.6], ["g8h6", 0.3], ["h7h6", 0.004], ["a7a6", 0.096]]) }]))
];
const payload = core.buildMaiaPayload(MAIA, out, trickyPos, trickyAfter, "f3g5", "d2d3",
  { afterReply1: { pv: ["d7d5"] }, afterReply2: { pv: ["g8h6"] } }, { h7h6: { cp: 300, pv: ["h7h6", "g5f7"] } }, "w");
assert.equal(payload.model, MAIA);
assert.deepEqual(Object.keys(payload.byElo).map(Number), core.MAIA_BUCKETS);
const p1600 = payload.byElo[1600];
assert.equal(p1600.before.playedProb, 0.2);
assert.equal(p1600.before.bestProb, 0.5);
assert.equal(p1600.before.topMoves[0].move, "d2d3");
assert.equal(p1600.after.refutationProb, 0.6);
assert.equal(p1600.after.replyProbs.h7h6, 0.004, "probed replies are kept even below the 1% list cutoff");
assert.equal(p1600.after.queenCaptureProb, 0, "no reply attacks the queen square");
assert.equal(p1600.after.mateThreat, undefined, "no mate threat in this position");
assert.equal(core.buildMaiaPayload(MAIA, null, trickyPos, trickyAfter, "f3g5", "d2d3", {}, {}, "w"), null);
const csPayload = core.buildMaiaPayload(MAIA, [
  { 1600: { policy: { d1f3: 0.4 } } },
  { 1600: { policy: { e7e6: 0.5, a7a6: 0.3, d7d5: 0.2 } } }
], csPos2, csAfter, "d1f3", "c4b3", { afterReply1: { pv: ["e7e6"] } }, {}, "w");
const threat = csPayload.byElo[1600].after.mateThreat;
assert(threat, "mate-in-1 threats record human defense odds");
assert.equal(threat.failReply, "a7a6");
assert(["f3f7", "c4f7"].includes(threat.mateMove), "Qxf7# or Bxf7# punishes a7a6");
assert(Math.abs(threat.defenseProb - 0.7) < 1e-9);
assert.deepEqual(Object.keys(csPayload.byElo), ["1600"], "buckets without output are skipped");
assert(JSON.parse(JSON.stringify(payload)), "payload is serialisable for IndexedDB");

console.log("PASS grading v2: 36 canonical grades, opening book, WDL/Elo model, all special detectors, 2-ply/3-ply reclassifyGame, cache stability, gameInsights, 36 Guide Book examples, and Maia human-model rules");
