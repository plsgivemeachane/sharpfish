"use strict";

const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const { chromium } = process.argv[2]
  ? require(path.resolve(process.argv[2], "node_modules/playwright"))
  : require("playwright");
const base = process.argv[3] || "http://localhost:8096";

async function apiRequest(route, seat, body) {
  return fetch(base + "/api/duo" + route, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", "X-Duo-Seat": seat },
    body: body ? JSON.stringify(body) : undefined
  });
}

async function verifyApi() {
  const seat = () => randomBytes(16).toString("hex");
  const white = seat(), black = seat(), stranger = seat();
  const created = await apiRequest("", white, {});
  assert.equal(created.status, 201);
  const room = "/" + (await created.json()).room;
  const move = room + "/move";
  const opening = { move: "e2e4", ply: 0 };
  assert.equal((await apiRequest(room, stranger)).status, 403);
  assert.equal((await apiRequest(move, white, opening)).status, 409);
  assert.equal((await apiRequest(room + "/join", black, {})).status, 200);
  assert.equal((await apiRequest(room + "/join", stranger, {})).status, 409);
  assert.equal((await apiRequest(move, stranger, opening)).status, 403);
  assert.equal((await apiRequest(move, black, opening)).status, 409);
  assert.equal((await apiRequest(move, white, { move: "invalid", ply: 0 })).status, 400);
  const concurrent = await Promise.all([apiRequest(move, white, opening), apiRequest(move, white, opening)]);
  assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 409]);
  assert.deepEqual((await (await apiRequest(room, black)).json()).moves, ["e2e4"]);
}

async function boardMove(page, from, to) {
  await page.locator(`[data-sq="${from}"]`).click();
  await page.locator(`[data-sq="${to}"]`).click();
}

async function moveCount(page, count) {
  await page.waitForFunction(expected => game.moves.length === expected && !pos.pending, count);
}

async function main() {
  await verifyApi();
  const browser = await chromium.launch();
  const errors = [];
  try {
    const pages = await Promise.all([browser.newPage(), browser.newPage(), browser.newPage()]);
    for (const page of pages) page.on("pageerror", error => errors.push(error.message));
    const [host, guest, third] = pages;
    await host.goto(base + "/variants/classic/");
    await host.selectOption("#sel-clock", "1+0");
    await host.locator("#duo-start").waitFor({ state: "visible" });
    assert.equal(await host.locator("#duo-back").isVisible(), false);
    assert.equal(await host.locator("#duo-copy").isVisible(), false);
    await host.locator("#duo-start").click();
    await host.getByText("Waiting for a friend…", { exact: true }).waitFor();
    assert.equal(await host.locator("#duo-start").isVisible(), false);
    assert.equal(await host.locator("#duo-back").isVisible(), true);
    assert.equal(await host.locator("#duo-copy").isVisible(), true);
    const invite = await host.locator("#duo-link").inputValue();
    assert.match(invite, /#duo=[a-f0-9]{32}$/);
    const shared = new URL(invite);
    assert.equal(shared.origin, new URL(base).origin);
    // A pasted invite can be a fragment-only navigation in an existing tab.
    await guest.goto(shared.origin + shared.pathname);
    await guest.locator("#duo-start").waitFor({ state: "visible" });
    await guest.goto(invite);
    await guest.getByRole("button", { name: "Join Duo", exact: true }).click();
    await guest.getByRole("heading", { name: "Duo · Black", exact: true }).waitFor();
    assert.equal(await guest.locator("#duo-start").isVisible(), false);
    assert.equal(await guest.locator("#duo-copy").isVisible(), false);
    await host.waitForFunction(() => canMove());
    await boardMove(host, "e2", "e4");
    await guest.waitForFunction(() => canMove());
    assert.equal(await guest.evaluate(() => game.moves[0]), "e2e4");
    await boardMove(guest, "e7", "e5");
    await Promise.all([moveCount(host, 2), moveCount(guest, 2)]);
    assert.deepEqual(await host.evaluate(() => game.moves), ["e2e4", "e7e5"]);
    assert.equal(await host.evaluate(() => pos.fen), await guest.evaluate(() => pos.fen));
    assert.equal(await host.locator("#clock-bottom").isVisible(), false);
    assert.equal(await host.locator("#btn-undo").isDisabled(), true);
    assert.equal(await host.evaluate(() => thinking), false);

    await third.goto(invite);
    await third.getByRole("button", { name: "Join Duo", exact: true }).click();
    await third.getByText("Both seats are already taken.", { exact: true }).waitFor();

    await guest.context().setOffline(true);
    await guest.getByText("Connection interrupted. Retrying…", { exact: true }).waitFor();
    await boardMove(host, "g1", "f3");
    await moveCount(host, 3);
    await guest.context().setOffline(false);
    await moveCount(guest, 3);

    await Promise.all([host.reload(), guest.reload()]);
    await Promise.all([moveCount(host, 3), moveCount(guest, 3)]);
    assert.equal(await host.evaluate(() => game.playerColor), "w");
    assert.equal(await guest.evaluate(() => game.playerColor), "b");
    assert.equal(await host.evaluate(() => pos.fen), await guest.evaluate(() => pos.fen));
    await host.getByRole("button", { name: "Back to bots", exact: true }).click();
    await host.locator("#duo-start").waitFor({ state: "visible" });
    await host.waitForFunction(() => !game.duo && pos && !pos.pending);
    await host.selectOption("#sel-delay", "0");
    await host.selectOption("#sel-time", "300");
    await boardMove(host, "d2", "d4");
    await moveCount(host, 2);
    assert.equal(await host.evaluate(() => game.moves[0]), "d2d4");
    assert.deepEqual(errors, []);
    console.log("PASS Duo seat checks, concurrent move rejection, sync, reconnect, refresh, and return to bots");
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
