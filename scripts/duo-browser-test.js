"use strict";

const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const { chromium } = process.argv[2]
  ? require(path.resolve(process.argv[2], "node_modules/playwright"))
  : require("playwright");
const DuoQR = require("../collection-server/duo-qr.js");
const base = process.argv[3] || "http://localhost:8096";

const SHORT_CODE = /^[2-9A-HJ-NP-Z]{6}$/;

async function apiRequest(route, seat, body) {
  const headers = { "Content-Type": "application/json" };
  if (seat) headers["X-Duo-Seat"] = seat;
  return fetch(base + "/api/duo" + route, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
}

async function verifyApi() {
  const seat = () => randomBytes(16).toString("hex");
  const white = seat(), black = seat(), stranger = seat();
  const created = await apiRequest("", white, {});
  assert.equal(created.status, 201);
  const code = (await created.json()).room;
  assert.match(code, SHORT_CODE, `expected 6-char room code, got ${code}`);

  const info = await apiRequest("/" + code.toLowerCase() + "/info");
  assert.equal(info.status, 200);
  assert.deepEqual(await info.json(), { room: code, variant: "classic", joined: false });
  assert.equal((await apiRequest("/ZZZZZZ/info")).status, 404);

  const shortRedirect = await fetch(base + "/d/" + code.toLowerCase(), { redirect: "manual" });
  assert.equal(shortRedirect.status, 302);
  assert.equal(shortRedirect.headers.get("location"), "/variants/classic/#d=" + code);

  const room = "/" + code;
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
    const pages = await Promise.all([browser.newPage(), browser.newPage(), browser.newPage(), browser.newPage()]);
    for (const page of pages) page.on("pageerror", error => errors.push(error.message));
    const [host, guest, third, mobile] = pages;
    await mobile.setViewportSize({ width: 390, height: 844 });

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
    assert.match(invite, /\/d\/[2-9A-HJ-NP-Z]{6}$/);
    const code = invite.slice(-6);
    assert.equal(await host.locator("#duo-code-badge").textContent(), code);
    const shared = new URL(invite);
    assert.equal(shared.origin, new URL(base).origin);

    // Local SVG QR code matches the exact short invite URL.
    await host.locator("#duo-qr svg").waitFor({ state: "visible" });
    const renderedPath = await host.locator("#duo-qr path").getAttribute("d");
    const expectedPath = /d="([^"]*)"/.exec(DuoQR.toSvg(invite))[1];
    assert.equal(renderedPath, expectedPath);

    // Mobile invite layout: Join Duo is immediately at the top above the board.
    await mobile.goto(invite);
    const mobileJoin = mobile.getByRole("button", { name: "Join Duo", exact: true });
    await mobileJoin.waitFor({ state: "visible" });
    const joinBox = await mobileJoin.boundingBox();
    const boardBox = await mobile.locator("#board").boundingBox();
    assert(joinBox && boardBox, "expected join button and board bounding boxes");
    assert(joinBox.y + joinBox.height < 420, `Join Duo should sit near top on mobile, got y=${joinBox.y}`);
    assert(joinBox.y < boardBox.y, "Join Duo should appear above the board on mobile");
    assert.equal(await mobile.locator("#btn-new-white").isVisible(), false);
    assert.equal(await mobile.locator(".bots-card").isVisible(), false);
    await mobile.close();

    // Fragment-only navigation in an existing tab still opens the top Join Duo UI cleanly.
    await guest.goto(base + "/variants/classic/");
    await guest.locator("#duo-start").waitFor({ state: "visible" });
    await guest.goto(base + "/variants/classic/#d=" + code);
    const guestJoin = guest.getByRole("button", { name: "Join Duo", exact: true });
    await guestJoin.waitFor({ state: "visible" });
    assert.equal(await guest.locator("#duo-mode-pill").isVisible(), true);
    assert.equal(await guest.locator("#btn-new-white").isVisible(), false);
    assert.equal(await guest.locator(".bots-card").isVisible(), false);
    const guestJoinBox = await guestJoin.boundingBox();
    assert(guestJoinBox && guestJoinBox.y < 240, `Join Duo should sit at the top on desktop, got y=${guestJoinBox?.y}`);
    await guestJoin.click();

    await guest.getByRole("heading", { name: "Duo · Black", exact: true }).waitFor();
    assert.equal(await guest.locator("#duo-start").isVisible(), false);
    assert.equal(await guest.locator("#duo-copy").isVisible(), false);
    assert.equal(await guest.locator("#duo-mode-pill").isVisible(), true);
    assert.equal(await guest.locator("#duo-code-badge").textContent(), code);
    // Dedicated multiplayer interface hides bot/solo controls while keeping Sound, Eval bar, and move grading.
    for (const hiddenSel of [".bots-card", "#game-mode", "#btn-undo", "#sel-time", "#sel-delay", "#sel-clock", ".tips"]) {
      assert.equal(await guest.locator(hiddenSel).isVisible(), false, `${hiddenSel} should be hidden in Duo`);
    }
    for (const visibleSel of ["#chk-sound", "#chk-eval", "#chk-grade"]) {
      assert.equal(await guest.locator(visibleSel).isVisible(), true, `${visibleSel} should stay visible in Duo`);
    }

    await host.waitForFunction(() => canMove());
    assert.equal(await host.locator("#duo-banner").isVisible(), false);
    assert.equal(await host.locator("#duo-back").isVisible(), true);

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

    // Third person joining via homepage code box hits the room and is rejected cleanly.
    await third.goto(base);
    await third.locator("#duo-home-code").fill(code.toLowerCase());
    await third.locator("#duo-join-home button").click();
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

    // Also verify joining directly by typing a 6-char room code on the board page.
    await host.getByRole("button", { name: "Back to bots", exact: true }).click();
    await host.locator("#duo-start").waitFor({ state: "visible" });
    await host.locator("#duo-start").click();
    await host.locator("#duo-code-badge").waitFor({ state: "visible" });
    const code2 = await host.locator("#duo-code-badge").textContent();
    await third.goto(base + "/variants/classic/");
    await third.locator("#duo-code-input").fill(code2.toLowerCase());
    await third.locator("#duo-code-join").click();
    await third.getByRole("heading", { name: "Duo · Black", exact: true }).waitFor();
    await host.waitForFunction(() => canMove());

    await host.getByRole("button", { name: "Back to bots", exact: true }).click();
    await host.locator("#duo-start").waitFor({ state: "visible" });
    await host.waitForFunction(() => !game.duo && pos && !pos.pending);
    await host.selectOption("#sel-delay", "0");
    await host.selectOption("#sel-time", "300");
    await boardMove(host, "d2", "d4");
    await moveCount(host, 2);
    assert.equal(await host.evaluate(() => game.moves[0]), "d2d4");
    assert.deepEqual(errors, []);
    console.log("PASS Duo short IDs/links, QR code, dedicated multiplayer UI (with eval+grading), desktop+mobile Join, sync, reconnect, refresh, and return to bots");
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
