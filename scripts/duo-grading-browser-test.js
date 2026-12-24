"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = process.argv[2]
  ? require(path.resolve(process.argv[2], "node_modules/playwright"))
  : require("playwright");

const base = process.argv[3] || "http://localhost:8096";
const requestedVariants = process.argv.slice(4);

async function isolatedPage(browser, style = "spicy", elo = "engine") {
  const page = await browser.newPage();
  await page.addInitScript(({ style, elo }) => {
    if (!localStorage.getItem("sharpfish.gradingStyle")) {
      localStorage.setItem("sharpfish.gradingStyle", style);
      localStorage.setItem("sharpfish.targetElo", elo);
      localStorage.setItem("sharpfish-special-grading", "0");
    }
    window.__duoLocalGradeCalls = 0;
    window.addEventListener("DOMContentLoaded", () => {
      const Analyzer = SFAnalysis.Analyzer;
      SFAnalysis.Analyzer = function (...args) {
        const analyzer = new Analyzer(...args);
        analyzer.grade = function () {
          window.__duoLocalGradeCalls++;
          throw new Error("Unexpected local grade");
        };
        return analyzer;
      };
    });
  }, {style, elo});
  return page;
}

async function waitForGrade(page, index, timeout = 30000) {
  await page.waitForFunction(i => {
    const grade = window.game?.grades?.[i];
    return grade && (grade.depth > 0 || grade.unavailable === true);
  }, index, { timeout });
  return page.evaluate(i => {
    const record = historyRecord(), grade = game.grades[i];
    if (!SFAnalysis.isValidGrade(grade, record, i, STOCK_ENGINE_FILE, SFLive.specialMoves())) {
      throw new Error("Invalid server grade");
    }
    return SFAnalysis.reclassifyGame ? SFAnalysis.reclassifyGame(record, game.grades,
      {style:"spicy", targetElo:"engine", specialMoves:true, moveMeta:null})[i] : grade;
  }, index);
}

async function boardMove(page, move) {
  await page.waitForFunction(() => game.duo?.online && !pos?.pending && canMove());
  await page.locator(`[data-sq="${move.slice(0, 2)}"]`).click();
  await page.locator(`[data-sq="${move.slice(2, 4)}"]`).click();
}

async function createRoom(host, variant) {
  await host.goto(`${base}/variants/${variant}/`);
  await host.locator("#duo-start").click();
  await host.getByText("Waiting for a friend…", { exact: true }).waitFor();
  return host.locator("#duo-link").inputValue();
}

async function joinRoom(page, invite) {
  await page.goto(invite);
  const join = page.getByRole("button", { name: "Join Duo", exact: true });
  await join.waitFor();
  await join.click();
  await page.waitForFunction(() => game.duo?.online && !pos?.pending);
}

async function assertServerState(page, invite, expectedGrade) {
  const room = invite.slice(-6);
  const seat = await page.evaluate(code => sessionStorage.getItem("sharpfish.duo." + code), room);
  const variant = await page.evaluate(() => SHARPFISH_VARIANT.slug);
  const response = await fetch(`${base}/api/duo/${room}`, { headers: {
    "X-Duo-Seat": seat, "X-Duo-Variant": variant, "X-Duo-Grades": "1:0"
  } });
  assert.equal(response.status, 200);
  const state = await response.json();
  const evidence = state.analysis.items.find(([i]) => i === 0)[1];
  assert.deepEqual(evidence.raw, expectedGrade.raw);
  assert.equal(evidence.historyKey, expectedGrade.historyKey);
}

async function verifyClassic(browser) {
  const host = await isolatedPage(browser, "classic", "800");
  const guest = await isolatedPage(browser);
  const viewer = await isolatedPage(browser);
  try {
    const invite = await createRoom(host, "classic");
    await joinRoom(guest, invite);
    assert.equal(await host.inputValue("#live-grading-style"), "spicy");
    assert.equal(await host.inputValue("#live-target-elo"), "engine");
    assert.equal(await host.locator("#chk-grade").isChecked(), false);
    assert.equal(await guest.locator("#chk-grade").isChecked(), false);

    await host.locator("#chk-grade").check();
    await guest.locator("#chk-grade").check();
    await boardMove(host, "e2e4");
    const [hostGrade, guestGrade] = await Promise.all([waitForGrade(host, 0), waitForGrade(guest, 0)]);
    assert.deepEqual(hostGrade, guestGrade);
    assert.equal(await host.evaluate(() => __duoLocalGradeCalls), 0);
    assert.equal(await guest.evaluate(() => __duoLocalGradeCalls), 0);
    await assertServerState(host, invite, hostGrade);

    // Disabling the UI does not erase the room's authoritative result.
    await guest.locator("#chk-grade").uncheck();
    assert.deepEqual(await waitForGrade(guest, 0), hostGrade);
    await boardMove(guest, "c7c5");
    const reply = await waitForGrade(host, 1);
    assert.equal(await guest.evaluate(() => game.grades[1]), undefined);
    await guest.locator("#chk-grade").check();
    assert.deepEqual(await waitForGrade(guest, 1), reply);

    // A late spectator receives the same grade from the room.
    await viewer.goto(invite);
    await viewer.getByRole("button", { name: "Watch live", exact: true }).click();
    await viewer.locator("#chk-grade").check();
    const viewerGrade = await waitForGrade(viewer, 0);
    assert.deepEqual(viewerGrade, hostGrade);
    await assertServerState(viewer, invite, viewerGrade);
    assert.deepEqual(await waitForGrade(viewer, 1), reply);
    assert.equal(await viewer.evaluate(() => __duoLocalGradeCalls), 0);

    // Reloading must replay shared grades, and rematch must clear the previous round.
    await Promise.all([host.reload(), guest.reload(), viewer.reload()]);
    await Promise.all([waitForGrade(host, 0), waitForGrade(guest, 0), waitForGrade(viewer, 0)]);
    assert.deepEqual(await waitForGrade(host, 0), hostGrade);
    await host.getByRole("button", { name: "Rematch", exact: true }).click();
    await guest.getByRole("button", { name: "Accept rematch", exact: true }).click();
    await Promise.all([
      host.waitForFunction(() => game.duo?.round === 2 && game.moves.length === 0),
      guest.waitForFunction(() => game.duo?.round === 2 && game.moves.length === 0),
      viewer.waitForFunction(() => game.duo?.round === 2 && game.moves.length === 0)
    ]);
    assert.equal(await host.evaluate(() => Object.keys(game.grades || {}).length), 0);
    assert.equal(await guest.evaluate(() => Object.keys(game.grades || {}).length), 0);
    assert.equal(await viewer.evaluate(() => Object.keys(game.grades || {}).length), 0);
    assert.equal(await host.evaluate(() => localStorage.getItem("sharpfish.gradingStyle")), "classic");
    assert.equal(await host.evaluate(() => localStorage.getItem("sharpfish.targetElo")), "800");
    assert.equal(await host.evaluate(() => localStorage.getItem("sharpfish-special-grading")), "0");
    assert.equal(await guest.evaluate(() => localStorage.getItem("sharpfish.gradingStyle")), "spicy");
    // Compare a non-book tactical mistake in the new round after colors swap.
    await boardMove(guest, "f2f3");
    await boardMove(host, "e7e5");
    await boardMove(guest, "g2g4");
    await boardMove(host, "d8h4");
    await Promise.all([host, guest, viewer].map(page => page.waitForFunction(() => Object.keys(game.grades).length === 4)));
    const grades = await Promise.all([host, guest, viewer].map(page => waitForGrade(page, 2)));
    assert.equal(grades[0].objectiveLabel, "Catastrophe");
    assert.deepEqual(grades[0], grades[1]);
    assert.deepEqual(grades[0], grades[2]);
    console.log("PASS classic: authoritative shared grade, viewer/reload replay and rematch reset");
  } finally {
    await Promise.all([host.close(), guest.close(), viewer.close()]);
  }
}

async function verifyVariant(browser, variant) {
  const host = await isolatedPage(browser);
  const guest = await isolatedPage(browser);
  try {
    const invite = await createRoom(host, variant);
    await joinRoom(guest, invite);

    await host.locator("#chk-grade").check();
    await guest.locator("#chk-grade").check();
    const move = variant === "remorse" ? "e2e4" : await host.evaluate(() => pos.legal[0]);
    await boardMove(host, move);
    const [hostGrade, guestGrade] = await Promise.all([waitForGrade(host, 0), waitForGrade(guest, 0)]);
    assert.deepEqual(hostGrade, guestGrade);
    assert.equal(await host.evaluate(() => __duoLocalGradeCalls), 0);
    assert.equal(await guest.evaluate(() => __duoLocalGradeCalls), 0);
    await assertServerState(host, invite, hostGrade);
    if (variant === "remorse") {
      await boardMove(guest, "d7d5");
      await boardMove(host, "e4d5");
      await boardMove(guest, "g8f6");
      const afterCapture = await waitForGrade(host, 3);
      assert.match(afterCapture.historyKey, /\|rules:remorse$/);
      assert(!afterCapture.unavailable, "graded by the variant's own engine");
      assert.deepEqual(await waitForGrade(guest, 3), afterCapture);
    }
    console.log(`PASS ${variant}: authoritative shared grade`);
  } finally {
    await Promise.all([host.close(), guest.close()]);
  }
}

async function main() {
  const capability = await fetch(`${base}/api/duo`);
  assert.equal(capability.status, 200);
  const available = (await capability.json()).variants;
  const variants = requestedVariants.length ? requestedVariants : available;
  const browser = await chromium.launch();
  try {
    if (variants.includes("classic")) await verifyClassic(browser);
    for (const variant of variants.filter(item => item !== "classic")) await verifyVariant(browser, variant);
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
