#!/usr/bin/env node
"use strict";

const assert = require("assert");
const path = require("path");

const pwDir = process.argv[2];
const baseUrl = (process.argv[3] || "http://localhost:8081").replace(/\/$/, "");
if (!pwDir) {
  console.error("Usage: node scripts/stylefish-browser-test.js /path/to/playwright-tools [url]");
  process.exit(1);
}
const { chromium } = require(path.join(pwDir, "node_modules/playwright"));

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push("console.error: " + msg.text());
  });

  try {
    await page.goto(baseUrl + "/", { waitUntil: "networkidle" });
    await page.waitForFunction(() => {
      const s = document.getElementById("status");
      return s && /your move/i.test(s.textContent || "");
    }, { timeout: 20000 });

    // 1. Default opponent is StyleFish (Full) & live grading defaults ON (Spicy)
    const initState = await page.evaluate(() => ({
      title: document.title,
      botCurrent: document.getElementById("bot-current").textContent.trim(),
      whiteBot: document.getElementById("white-bot").value,
      blackBot: document.getElementById("black-bot").value,
      gradeOn: document.getElementById("chk-grade").checked,
      gradeStyle: document.getElementById("live-grading-style").value,
      trackerPresent: !!document.getElementById("stylefish-card"),
      sfState: window.SFStyleFishState ? window.SFStyleFishState() : null
    }));
    assert(/StyleFish/i.test(initState.title), "Title should mention StyleFish: " + initState.title);
    assert(/StyleFish.*Full/i.test(initState.botCurrent), "Default bot should be StyleFish Full: " + initState.botCurrent);
    assert.strictEqual(initState.whiteBot, "stockfish");
    assert.strictEqual(initState.blackBot, "stockfish");
    assert.strictEqual(initState.gradeOn, true, "Live grading should default ON for StyleFish");
    assert.strictEqual(initState.gradeStyle, "spicy");
    assert.strictEqual(initState.trackerPresent, false, "StyleFish tracker card should be removed");
    assert.strictEqual(initState.sfState.bot.elo, null, "Default bot must be FULL");

    // Speed up think time & delay for fast E2E verification, and spy on engine UCI commands
    await page.selectOption("#sel-time", "1000");
    await page.selectOption("#sel-delay", "0");
    await page.evaluate(() => {
      window.__uciSent = [];
      const post = engine.worker.postMessage.bind(engine.worker);
      engine.worker.postMessage = (cmd) => { window.__uciSent.push(cmd); post(cmd); };
    });

    // 2. Play 1. e4 and wait for StyleFish reply
    await page.click('.sq[data-sq="e2"]');
    await page.click('.sq[data-sq="e4"]');
    await page.waitForFunction(() => document.querySelectorAll("#moves td[data-ply]").length >= 2, { timeout: 20000 });

    const afterReply = await page.evaluate(() => ({
      plies: document.querySelectorAll("#moves td[data-ply]").length,
      uci: window.__uciSent.slice(),
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      sfState: window.SFStyleFishState()
    }));
    assert.strictEqual(afterReply.plies, 2);
    assert(afterReply.uci.includes("setoption name Skill Level value 20"), "StyleFish Full must send Skill Level 20");
    assert(afterReply.uci.includes("setoption name UCI_LimitStrength value false"), "StyleFish Full must send UCI_LimitStrength false");
    assert(!afterReply.uci.some((c) => c.includes("UCI_Elo")), "StyleFish Full must not send UCI_Elo");
    assert(!afterReply.uci.some((c) => c.startsWith("go nodes")), "StyleFish Full must not cap nodes");
    assert.strictEqual(afterReply.overflow, false, "Desktop layout must not overflow horizontally");
    assert(afterReply.sfState.lastDecision && afterReply.sfState.lastDecision.move, "StyleFish should record its move decision");

    // 3. ArrowUp / ArrowDown navigation
    await page.keyboard.press("ArrowUp");
    const statusAtStart = await page.textContent("#status");
    assert(/reviewing|start/i.test(statusAtStart), "ArrowUp should jump to start position: " + statusAtStart);
    await page.keyboard.press("ArrowDown");
    const statusLive = await page.textContent("#status");
    assert(/your move/i.test(statusLive), "ArrowDown should jump back to live game: " + statusLive);

    // 4. Take back clears StyleFish history cleanly
    await page.click("#btn-undo");
    await page.waitForFunction(() => document.querySelectorAll("#moves td[data-ply]").length === 0, { timeout: 10000 });
    const afterUndo = await page.evaluate(() => window.SFStyleFishState());
    assert.strictEqual(afterUndo.history.b.totalStyleMoves, 0, "Take back should rewind StyleFish history");

    // 5. Bot vs Bot (StyleFish Full vs StyleFish Full)
    await page.selectOption("#sel-time", "300");
    await page.selectOption("#game-mode", "bots");
    await page.click("#btn-bot-match");
    await page.waitForFunction(() => document.querySelectorAll("#moves td[data-ply]").length >= 2, { timeout: 20000 });

    const botMatchState = await page.evaluate(() => ({
      plies: document.querySelectorAll("#moves td[data-ply]").length,
      sfState: window.SFStyleFishState()
    }));
    assert(botMatchState.plies >= 2, "Bot vs Bot should play at least 2 plies");
    assert(botMatchState.sfState.lastDecision, "Bot vs Bot should record StyleFish decisions");

    assert.strictEqual(errors.length, 0, "Unexpected browser errors:\n" + errors.join("\n"));
    console.log("PASS: StyleFish browser E2E test");
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
