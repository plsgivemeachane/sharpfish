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
  const white = seat(), black = seat(), viewer = seat(), stranger = seat();
  const created = await apiRequest("", white, {});
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  const code = createdBody.room;
  assert.match(code, SHORT_CODE, `expected 6-char room code, got ${code}`);
  assert.equal(createdBody.round, 1);
  assert.equal(createdBody.role, "player");

  const info = await apiRequest("/" + code.toLowerCase() + "/info");
  assert.equal(info.status, 200);
  assert.deepEqual(await info.json(), { room: code, variant: "classic", joined: false, round: 1, viewers: 0 });
  assert.equal((await apiRequest("/ZZZZZZ/info")).status, 404);

  const shortRedirect = await fetch(base + "/d/" + code.toLowerCase(), { redirect: "manual" });
  assert.equal(shortRedirect.status, 302);
  assert.equal(shortRedirect.headers.get("location"), "/variants/classic/#d=" + code);

  const room = "/" + code;
  const move = room + "/move";
  const rematch = room + "/rematch";
  const opening = { move: "e2e4", ply: 0, round: 1 };
  assert.equal((await apiRequest(room, stranger)).status, 403);
  assert.equal((await apiRequest(move, white, opening)).status, 409);
  assert.equal((await apiRequest(rematch, white, { round: 1 })).status, 409);
  assert.equal((await apiRequest(room + "/join", black, {})).status, 200);

  // Third person joining after both seats are filled becomes a live viewer.
  const viewerJoin = await apiRequest(room + "/join", viewer, {});
  assert.equal(viewerJoin.status, 200);
  const viewerState = await viewerJoin.json();
  assert.equal(viewerState.color, "v");
  assert.equal(viewerState.role, "viewer");
  assert.equal(viewerState.viewers, 1);
  assert.equal((await apiRequest(room, stranger)).status, 403);
  assert.equal((await apiRequest(move, viewer, opening)).status, 403);
  assert.equal((await apiRequest(rematch, viewer, { round: 1 })).status, 403);

  assert.equal((await apiRequest(move, black, opening)).status, 409);
  assert.equal((await apiRequest(move, white, { move: "invalid", ply: 0 })).status, 400);
  const concurrent = await Promise.all([apiRequest(move, white, opening), apiRequest(move, white, opening)]);
  assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 409]);
  assert.deepEqual((await (await apiRequest(room, black)).json()).moves, ["e2e4"]);
  assert.deepEqual((await (await apiRequest(room, viewer)).json()).moves, ["e2e4"]);

  // Mutual rematch swaps colors, increments round, and resets moves for players and viewers.
  assert.equal((await apiRequest(rematch, white, { round: 99 })).status, 409);
  const r1 = await apiRequest(rematch, white, { round: 1 });
  assert.equal(r1.status, 200);
  assert.deepEqual((await r1.json()).rematch, ["w"]);

  const r2 = await apiRequest(rematch, black, { round: 1 });
  assert.equal(r2.status, 200);
  const r2Body = await r2.json();
  assert.equal(r2Body.round, 2);
  assert.equal(r2Body.color, "w");
  assert.deepEqual(r2Body.moves, []);
  assert.deepEqual(r2Body.rematch, []);

  const whiteR2 = await (await apiRequest(room, white)).json();
  assert.equal(whiteR2.round, 2);
  assert.equal(whiteR2.color, "b");
  const viewerR2 = await (await apiRequest(room, viewer)).json();
  assert.equal(viewerR2.round, 2);
  assert.equal(viewerR2.color, "v");
  assert.equal((await apiRequest(move, black, { move: "d2d4", ply: 0, round: 1 })).status, 409);
  assert.equal((await apiRequest(move, black, { move: "d2d4", ply: 0, round: 2 })).status, 200);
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
    const [host, guest, viewer, mobile] = pages;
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

    // The profile can be filled in while waiting; the friend joining must not lose it.
    await host.locator("#duo-profile").click();
    await host.locator("#duo-profile-name").fill("Half typed");
    assert(await host.evaluate(() => document.getElementById("duo-banner").contains(document.getElementById("duo-profile-form"))), "form opens under the invite");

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

    assert.equal(await host.locator("#duo-profile-form").isVisible(), true, "form stays open when the friend joins");
    assert.equal(await host.locator("#duo-profile-name").inputValue(), "Half typed");
    assert.equal(await host.evaluate(() => document.activeElement.id), "duo-profile-name", "typing goes on uninterrupted");
    await host.locator("#duo-profile-name").fill("");
    await host.locator("#duo-profile").click();
    await host.locator("#duo-profile-form").waitFor({ state: "hidden" });

    // Play opening moves before Viewer joins mid-game.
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

    // Third person joins via homepage code box after the game started -> becomes a live Viewer!
    await viewer.goto(base);
    await viewer.locator("#duo-home-code").fill(code.toLowerCase());
    await viewer.locator("#duo-join-home button").click();
    const watchBtn = viewer.getByRole("button", { name: "Watch live", exact: true });
    await watchBtn.waitFor({ state: "visible" });
    await watchBtn.click();
    await viewer.getByRole("heading", { name: "Watching · Live", exact: true }).waitFor();
    await moveCount(viewer, 2);
    assert.equal(await viewer.locator("#duo-mode-pill").textContent(), "Spectating");
    assert.equal(await viewer.locator("#tag-top .tag-name").textContent(), "Black");
    assert.equal(await viewer.locator("#tag-bottom .tag-name").textContent(), "White");
    assert.equal(await viewer.evaluate(() => canMove()), false);
    assert.equal(await viewer.locator("#duo-rematch").isVisible(), false);
    await host.waitForFunction(() => document.getElementById("duo-mode-pill").textContent.includes("1 watching"));

    // Edit profile: the host declares theirs; the friend and the viewer see it beside the name.
    assert.equal(await viewer.locator("#duo-profile").isVisible(), false, "viewers cannot set a rating");
    await host.locator("#duo-profile").click();
    await host.locator("#duo-profile-form").waitFor({ state: "visible" });
    await host.selectOption("#duo-profile-title", "GM");
    await host.locator("#duo-profile-elo").fill("2450");
    await host.locator("#duo-profile-form button[type=submit]").click();
    await host.locator("#duo-profile-form").waitFor({ state: "hidden" });
    assert.equal(await host.locator("#tag-bottom .tag-rating").textContent(), "(2450)");
    assert.equal(await host.locator("#tag-bottom .tag-title").textContent(), "GM");
    await guest.waitForFunction(() => document.querySelector("#tag-top .tag-rating").textContent === "(2450)");
    assert.equal(await guest.locator("#tag-top .tag-title").textContent(), "GM");
    assert.equal(await guest.locator("#tag-bottom .tag-title").count(), 0);
    await viewer.waitForFunction(() => document.querySelector("#tag-bottom .tag-rating").textContent === "(2450)");
    assert.equal(await viewer.locator("#tag-bottom .tag-title").textContent(), "GM");
    const headers = await guest.evaluate(() => historyRecord().headers);
    assert.equal(headers.WhiteElo, "2450");
    assert.equal(headers.WhiteTitle, "GM");
    assert.equal(headers.BlackElo, undefined);

    // Name and picture: a large file is shrunk, shown to everyone, and saved with the game.
    const photo = await host.evaluate(() => {
      const c = document.createElement("canvas"); c.width = 900; c.height = 600;
      const x = c.getContext("2d"); x.fillStyle = "#c33"; x.fillRect(0, 0, 900, 600);
      return c.toDataURL("image/png").split(",")[1];
    });
    assert.equal(await viewer.locator(".duo-edit-me").count(), 0, "no pencil for viewers");
    assert.equal(await guest.locator(".duo-edit-me").count(), 1, "only beside your own name");
    assert.equal(await guest.locator("#tag-bottom .duo-edit-me").count(), 1);
    await host.locator("#tag-bottom .duo-edit-me").click();
    await host.locator("#duo-profile-form").waitFor({ state: "visible" });
    assert.equal(await host.locator("#duo-profile-elo").inputValue(), "2450", "form keeps the current profile");
    await host.locator("#duo-profile-name").fill("Ngọc <b>Ánh</b>");
    await host.locator("#duo-profile-file").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: Buffer.from(photo, "base64") });
    await host.locator("#duo-profile-preview").waitFor({ state: "visible" });
    await host.locator("#duo-profile-form button[type=submit]").click();
    await host.locator("#duo-profile-form").waitFor({ state: "hidden" });
    for (const [page, tag] of [[host, "#tag-bottom"], [guest, "#tag-top"], [viewer, "#tag-bottom"]]) {
      await page.locator(tag + " .duo-photo").waitFor({ state: "visible" });
      assert.equal(await page.locator(tag + " .tag-name").textContent(), "Ngọc <b>Ánh</b>");
      assert.equal(await page.locator(tag + " .duo-photo").evaluate(i => i.decode().then(() => i.naturalWidth)), 96);
    }
    const named = await guest.evaluate(() => historyRecord().headers);
    assert.equal(named.White, "Ngọc <b>Ánh</b>");
    assert.equal(named.Black, "You");
    assert.match(named.WhiteAvatar, /^data:image\/jpeg;base64,/);

    // Offline reconnect while host plays a move, then continue to Scholar's mate so Rematch banner appears!
    await guest.context().setOffline(true);
    await guest.getByText("Connection interrupted. Retrying…", { exact: true }).waitFor();
    await boardMove(host, "d1", "h5");
    await Promise.all([moveCount(host, 3), moveCount(viewer, 3)]);
    await guest.context().setOffline(false);
    await moveCount(guest, 3);

    await guest.waitForFunction(() => canMove());
    await boardMove(guest, "b8", "c6");
    await Promise.all([moveCount(host, 4), moveCount(guest, 4), moveCount(viewer, 4)]);
    await host.waitForFunction(() => canMove());
    await boardMove(host, "f1", "c4");
    await Promise.all([moveCount(host, 5), moveCount(guest, 5), moveCount(viewer, 5)]);
    // Host premoves Qxf7# while the friend thinks; it is sent once Nf6 lands.
    await host.waitForFunction(() => canPremove());
    assert.equal(await viewer.evaluate(() => canPremove()), false, "viewers cannot premove");
    await boardMove(host, "h5", "f7");
    await host.waitForFunction(() => premoves.length === 1);
    assert.equal(await host.locator("#premove-state").isVisible(), true, "premove queue shown in Duo");
    await guest.waitForFunction(() => canMove());
    await boardMove(guest, "g8", "f6");
    await Promise.all([moveCount(host, 7), moveCount(guest, 7), moveCount(viewer, 7)]);
    assert.equal(await guest.evaluate(() => game.moves[6]), "h5f7", "premove reached the friend");
    assert.equal(await host.evaluate(() => premoves.length), 0);
    assert.match(await viewer.locator("#status").textContent(), /checkmate/i);

    // Rematch flow: Host clicks Rematch, Guest accepts -> colors swap & Viewer follows Round 2 live!
    const hostRematch = host.getByRole("button", { name: "Rematch", exact: true });
    await hostRematch.waitFor({ state: "visible" });
    await hostRematch.click();
    await host.getByRole("button", { name: "Rematch requested…", exact: true }).waitFor({ state: "visible" });

    const acceptRematch = guest.getByRole("button", { name: "Accept rematch", exact: true });
    await acceptRematch.waitFor({ state: "visible" });
    await acceptRematch.click();

    await Promise.all([
      host.waitForFunction(() => game.duo?.round === 2 && game.playerColor === "b" && game.moves.length === 0 && !pos?.pending),
      guest.waitForFunction(() => game.duo?.round === 2 && game.playerColor === "w" && game.moves.length === 0 && !pos?.pending),
      viewer.waitForFunction(() => game.duo?.round === 2 && game.duo?.color === "v" && game.moves.length === 0 && !pos?.pending)
    ]);
    await guest.getByRole("heading", { name: "Duo · White", exact: true }).waitFor();
    await host.getByRole("heading", { name: "Duo · Black", exact: true }).waitFor();
    assert.equal(await host.locator("#duo-banner").isVisible(), false);
    assert.equal(await guest.locator("#duo-banner").isVisible(), false);

    // Swapped colors play Round 2 and Viewer sees every move live.
    await guest.waitForFunction(() => canMove());
    await boardMove(guest, "d2", "d4");
    await Promise.all([moveCount(host, 1), moveCount(guest, 1), moveCount(viewer, 1)]);
    await host.waitForFunction(() => canMove());
    await boardMove(host, "d7", "d5");
    await Promise.all([moveCount(host, 2), moveCount(guest, 2), moveCount(viewer, 2)]);
    assert.deepEqual(await viewer.evaluate(() => game.moves), ["d2d4", "d7d5"]);

    // Reload all three tabs: players keep swapped Round 2 seats and Viewer keeps watching seamlessly.
    await Promise.all([host.reload(), guest.reload(), viewer.reload()]);
    await Promise.all([moveCount(host, 2), moveCount(guest, 2), moveCount(viewer, 2)]);
    assert.equal(await host.evaluate(() => game.playerColor), "b");
    assert.equal(await guest.evaluate(() => game.playerColor), "w");
    assert.equal(await viewer.evaluate(() => game.duo.color), "v");
    assert.equal(await host.evaluate(() => pos.fen), await guest.evaluate(() => pos.fen));
    assert.equal(await viewer.evaluate(() => pos.fen), await guest.evaluate(() => pos.fen));

    // Also verify joining directly by typing a 6-char room code on the board page.
    await host.getByRole("button", { name: "Back to bots", exact: true }).click();
    await host.locator("#duo-start").waitFor({ state: "visible" });
    await host.locator("#duo-start").click();
    await host.locator("#duo-code-badge").waitFor({ state: "visible" });
    const code2 = await host.locator("#duo-code-badge").textContent();
    await viewer.goto(base + "/variants/classic/");
    await viewer.locator("#duo-code-input").fill(code2.toLowerCase());
    await viewer.locator("#duo-code-join").click();
    await viewer.getByRole("heading", { name: "Duo · Black", exact: true }).waitFor();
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
    console.log("PASS Duo short IDs/links, QR, Viewer mode, profiles, Rematch with color swap, dedicated multiplayer UI, premoves, reconnect, refresh, and return to bots");
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
