"use strict";

const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const { chromium } = process.argv[2]
  ? require(path.resolve(process.argv[2], "node_modules/playwright"))
  : require("playwright");
const base = process.argv[3] || "http://localhost:8096";
const variants = process.argv.slice(4);

async function boardState(page, ply) {
  await page.waitForFunction(expected => game.duo?.online && !pos?.pending &&
    game.boards.length === expected + 1, ply);
  return page.evaluate(() => ({
    fen: pos.fen, board: pos.board, legal: pos.legal, ate: pos.ate, guilty: pos.guilty,
    startFen: game.startFen, moves: game.moves, over: game.over
  }));
}

async function synchronized(host, guest, ply) {
  const [white, black] = await Promise.all([boardState(host, ply), boardState(guest, ply)]);
  assert.deepEqual(white, black);
  return white;
}

async function makeMove(page, move) {
  await page.waitForFunction(() => canMove());
  if (move[1] === "@") await page.locator(`.pocket-piece.mine[data-drop="${move.slice(0, 2)}"]`).click(); // Crazyhouse drop
  else await page.locator(`[data-sq="${move.slice(0, 2)}"]`).click();
  await page.locator(`[data-sq="${move.slice(2, 4)}"]`).click();
}

async function scpMove(page, fallback) {
  return page.evaluate(async preferred => {
    for (const move of pos.legal) {
      const lines = await engine.request([positionCmd() + " " + move, "d", "isready"], line => line === "readyok");
      if (lines.some(line => /^SCP-096 ate:\s+\S/.test(line))) return move;
    }
    return pos.legal.includes(preferred) ? preferred : pos.legal[0];
  }, fallback);
}

async function verifyVariant(browser, variant) {
  const [host, guest] = await Promise.all([browser.newPage(), browser.newPage()]);
  const errors = [];
  for (const page of [host, guest]) {
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => errors.push(error.message));
  }
  try {
    await host.goto(base);
    assert.equal(await host.locator("#duo-variant").inputValue(), "classic");
    await host.selectOption("#duo-variant", variant);
    await host.locator("#duo-launch button").click();
    const link = host.locator("#duo-link");
    await link.waitFor({ state: "visible" });
    const invite = await link.inputValue();
    assert.equal(new URL(invite).origin, new URL(base).origin);
    assert.match(invite, /\/d\/[2-9A-HJ-NP-Z]{6}$/);
    await host.locator("#duo-qr svg").waitFor({ state: "visible" });
    const room = invite.slice(-6);
    if (variant !== "classic") {
      const response = await fetch(`${base}/api/duo/${room}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Duo-Seat": randomBytes(16).toString("hex") },
        body: "{}"
      });
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /different variant/);
    }
    await guest.goto(invite);
    assert.equal(new URL(guest.url()).pathname, `/variants/${variant}/`);
    await guest.getByRole("button", { name: "Join Duo" }).click();
    let state = await synchronized(host, guest, 0);
    if (variant === "scp-096") assert.match(state.fen, /\*/);
    if (variant === "courier") {
      assert.match(state.startFen, /courier=[a-h]2,[a-h]7$/);
      assert.deepEqual(Object.values(state.board).filter(piece => /[Cc]/.test(piece)).sort(), ["C", "c"]);
    }

    const opening = variant === "atomic" || variant === "remorse" ? ["e2e4", "d7d5", "e4d5"]
      : variant === "antichess" ? ["e2e4", "d7d5", "e4d5", "d8d5"]
      : variant === "crazyhouse" ? ["e2e4", "d7d5", "e4d5", "g8f6", "P@e4"]
      : ["d2d4", "d7d5", "g1f3", "g8f6"];
    for (let ply = 0; ply < opening.length && !state.over; ply++) {
      const player = ply % 2 ? guest : host;
      const desired = opening[ply];
      if (variant === "alternating-colors" && ply === 2) {
        assert(!state.legal.includes("e2e3"));
        assert(state.legal.includes("e2e4"));
      }
      if (variant === "antichess" && ply === 3) assert.deepEqual(state.legal, ["d8d5"], "captures are forced");
      if (variant === "crazyhouse" && ply === 4) assert(state.legal.includes("P@e4"), "captured pawn is in the pocket");
      const move = variant === "scp-096" && ply % 2 ? await scpMove(player, desired)
        : state.legal.includes(desired) ? desired : state.legal.find(legal => legal.length === 4);
      await makeMove(player, move);
      state = await synchronized(host, guest, ply + 1);
      assert.equal(state.moves[ply], move);
    }
    if (variant === "atomic") assert.equal(state.board.d5, undefined);
    if (variant === "remorse") assert(state.guilty.includes("d5"));
    if (variant === "crazyhouse") assert.equal(state.board.e4, "P", "the dropped pawn reached both players");
    await Promise.all([host.reload(), guest.reload()]);
    assert.deepEqual(await synchronized(host, guest, state.moves.length), state);
    assert.equal(await host.evaluate(() => game.playerColor), "w");
    assert.equal(await guest.evaluate(() => game.playerColor), "b");

    // Verify Viewer + Rematch on seeded variants (chess960, scp-096, courier) and classic.
    if (["classic", "chess960", "scp-096", "courier"].includes(variant)) {
      const viewer = await browser.newPage();
      viewer.setDefaultTimeout(15000);
      viewer.on("pageerror", error => errors.push(error.message));
      try {
        await viewer.goto(invite);
        await viewer.getByRole("button", { name: "Watch live", exact: true }).click();
        assert.deepEqual(await boardState(viewer, state.moves.length), state);
        await host.getByRole("button", { name: "Rematch", exact: true }).click();
        await guest.getByRole("button", { name: "Accept rematch", exact: true }).click();
        await Promise.all([
          host.waitForFunction(() => game.duo?.round === 2 && game.playerColor === "b" && !pos?.pending),
          guest.waitForFunction(() => game.duo?.round === 2 && game.playerColor === "w" && !pos?.pending),
          viewer.waitForFunction(() => game.duo?.round === 2 && game.duo?.color === "v" && !pos?.pending)
        ]);
        const r2State = await synchronized(guest, host, 0);
        assert.deepEqual(await boardState(viewer, 0), r2State);
      } finally {
        await viewer.close();
      }
    }

    assert.deepEqual(errors, []);
    console.log(`PASS ${variant}: variant-bound invite, synchronized board and legal moves, refresh replay`);
  } finally {
    await Promise.all([host.close(), guest.close()]);
  }
}

async function main() {
  const response = await fetch(`${base}/api/duo`);
  assert.equal(response.status, 200);
  const available = (await response.json()).variants;
  const browser = await chromium.launch();
  try {
    for (const variant of variants.length ? variants : available) {
      await verifyVariant(browser, variant);
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
