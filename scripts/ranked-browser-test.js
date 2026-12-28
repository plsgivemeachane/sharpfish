#!/usr/bin/env node
"use strict";
// node scripts/ranked-browser-test.js /path/to/playwright-tools http://localhost:8080 [screenshot-dir]
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(path.resolve(process.argv[2], "node_modules/playwright"));
const base = (process.argv[3] || "http://localhost:8080").replace(/\/$/, "");
const shots = process.argv[4];

(async () => {
  const browser = await chromium.launch();
  try {
    for (const width of [1366, 360]) {
      const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage(), errors = [];
      page.on("pageerror", e => errors.push(e.message));
      const ready = n => page.waitForFunction(n => typeof pos !== "undefined" && pos && !pos.pending && !thinking && game.moves.length === n, n, { timeout: 20000 });
      const move = async (from, to) => { await page.locator(`[data-sq="${from}"]`).click(); await page.locator(`[data-sq="${to}"]`).click(); };
      const follow = async (link, url) => { await page.locator(link).first().click(); await page.waitForURL(url, { waitUntil: "load" }); };
      // Press Play until the random color is the one wanted; ends with that player to move.
      const playAs = async color => {
        for (let i = 0; ; i++) {
          const got = await page.evaluate(() => game.playerColor);
          await ready(got === "w" ? 0 : 1);
          if (got === color) return;
          assert(i < 40, "color is not random");
          await page.locator("#btn-new-ranked").click();
        }
      };
      const profile = () => page.evaluate(() => SFProfiles.active());
      const shot = async name => { if (shots) await page.screenshot({ path: path.join(shots, `${name}-${width}.png`), fullPage: true }); };
      const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "horizontal overflow");

      // Casual play is unchanged, and ranked asks for a profile first.
      await page.goto(base + "/");
      await ready(0);
      assert.equal(await page.evaluate(() => game.ranked), null);
      assert(await page.locator("#btn-new-white").isVisible() && await page.locator("#btn-new-black").isVisible());
      assert.equal(await page.locator("#btn-new-ranked").isVisible(), false);
      assert.equal(await page.locator("#ranked-panel").isVisible(), false);
      await page.locator("#game-mode").selectOption("ranked");
      assert(await page.locator("#btn-new-ranked").isDisabled());
      assert.equal(await page.locator("#btn-new-white").isVisible() || await page.locator("#btn-new-black").isVisible(), false);
      await follow("#ranked-profile-link", /profile\.html/);
      await page.locator("#create-name").fill("<b>Ann</b>");
      await page.locator("#create-form button").click();
      assert.equal(await page.locator("#profile-name").textContent(), "<b>Ann</b>");
      assert.equal(await page.locator("#profile-rating").textContent(), "800");
      assert.equal(await page.locator("#profile-settling").textContent(), "likely 300–1300, still settling");
      await follow("#play-link", /mode=ranked/);
      await playAs("b");
      await playAs("w");
      assert.equal((await profile()).pending, null, "nothing counts before your first move");

      // The opponent is drawn near the rating and hidden; the casual choice is kept.
      const drawn = await page.evaluate(() => { const b = game.ranked.bot; return { id: b.id, name: b.name, elo: b.elo }; });
      assert(Math.abs(drawn.elo - 800) <= 200);
      assert.equal(await page.evaluate(() => bot.id), "martin");
      const hidden = async () => {
        assert.match(await page.locator("#tag-top").textContent(), /^\??Hidden opponent$/);
        assert.equal(await page.locator("#tag-top img:not(.mat-piece)").count(), 0);
        assert.equal(await page.locator(".bots-card").isVisible(), false);
        assert(!(await page.locator("#ranked-panel").innerText()).replace("800", "").includes(String(drawn.elo)), "opponent rating leaked: " + drawn.elo);
      };
      await hidden();
      await page.evaluate(() => { document.getElementById("chk-eval").click(); document.getElementById("sel-delay").value = "0";
        document.getElementById("sel-time").value = "300"; });
      await page.evaluate(() => { window.sent = []; const post = engine.worker.postMessage.bind(engine.worker);
        engine.worker.postMessage = c => { sent.push(c); post(c); }; });
      await move("e2", "e4");
      await ready(2);
      assert((await page.evaluate(() => sent)).some(c => /^go .*movetime 2000$/.test(c)), "ranked keeps a full search");
      await hidden();
      const live = await page.evaluate(() => SFHistory.get(game.historyId));
      assert.equal(live.headers.Black, "Hidden opponent");
      assert.equal(live.headers.BlackElo, undefined);
      assert.equal(live.meta.bot, null);
      assert.deepEqual(live.meta.botProfiles, []);
      assert.equal((await profile()).pending.moves.length, 2);
      assert(await page.locator("#btn-undo").isDisabled());
      assert(await page.locator("#game-mode").isDisabled());
      assert(await page.locator("#evalbar").evaluate(e => e.classList.contains("off")), "no evaluation during ranked");
      assert.equal(await page.locator("#btn-new-ranked").isVisible(), false);
      await page.evaluate(() => chooseBot(findBot("pebble")));
      assert.equal(await page.evaluate(() => game.ranked.bot.elo), drawn.elo);
      await fits();
      await shot("ranked");

      // Reloading resumes the same game, and it can still be finished.
      const before = await page.evaluate(() => ({ fen: pos.fen, san: game.san, id: game.ranked.id, history: game.historyId }));
      await page.reload();
      await ready(2);
      assert.deepEqual(await page.evaluate(() => ({ fen: pos.fen, san: game.san, id: game.ranked.id, history: game.historyId })), before);
      assert.equal(await page.evaluate(() => game.ranked.bot.elo), drawn.elo);
      await hidden();
      await page.evaluate(() => { document.getElementById("sel-delay").value = "0"; });
      const next = await page.evaluate(() => pos.legal.find(m => m.length === 4));
      await move(next.slice(0, 2), next.slice(2, 4));
      await ready(4);
      await page.locator("#btn-resign").click();
      assert.equal((await profile()).losses, 0, "one press does not resign");
      await page.locator("#btn-resign").click();
      const lost = await profile();
      assert.equal(lost.losses, 1);
      assert.equal(lost.pending, null);
      assert(lost.rating < 800);
      assert.match(await page.locator("#status").textContent(), /You resigned/);
      assert.match(await page.locator("#ranked-result").textContent(), new RegExp("800 → " + lost.rating));
      assert((await page.locator("#ranked-result").textContent()).includes(`Your opponent was rated ${drawn.elo}.`));
      assert((await page.locator("#tag-top").textContent()).includes(`(${drawn.elo})`), "revealed after the game");
      assert.equal((await page.evaluate(() => SFHistory.get(game.historyId))).headers.BlackElo, String(drawn.elo));
      assert(await page.locator("#btn-undo").isDisabled(), "a finished ranked game cannot be taken back");
      await shot("resigned");

      // A real checkmate as Black, with the bot's replies scripted.
      await page.evaluate(() => { const script = ["f2f3", "g2g4"]; engineMove = () => playMove(script[game.moves.length / 2]); });
      await page.locator("#btn-new-ranked").click();
      await playAs("b");
      assert.equal((await profile()).pending, null);
      await move("e7", "e5"); await ready(3);
      await move("d8", "h4"); await ready(4);
      const won = await profile();
      assert.equal(won.wins, 1);
      assert(won.rating > lost.rating);
      assert.equal(won.games[1].reason, "Checkmate — Black wins");
      const saved = await page.evaluate(async id => SFHistory.get(id), won.games[1].historyId);
      assert.equal(saved.headers.BlackElo, String(lost.rating));
      assert.equal(saved.result, "0-1");

      // Profile page: chart, review link, reset, second profile, delete.
      await follow("#profile-chip", /profile\.html/);
      assert.equal(await page.locator("#game-rows tr").count(), 2);
      await page.locator("#chart svg").focus();
      await page.keyboard.press("ArrowLeft");
      assert.equal(await page.locator(".chart-tip strong").textContent(), String(lost.rating));
      await fits();
      await shot("profile");
      await follow("#game-rows a", /analysis\.html/);
      await page.waitForFunction(() => document.body.textContent.includes("Qh4#"));
      await page.goBack({ waitUntil: "load" });
      await page.locator("#reset-input").fill("1000");
      await page.locator("#btn-reset").click();
      assert.equal((await profile()).rating, won.rating, "one press does not reset");
      await page.locator("#btn-reset").click();
      assert.equal((await profile()).rating, 1000);
      assert.equal(await page.locator("#run-rows tr").count(), 1);
      assert.equal(await page.locator("#games-card").isVisible(), false);
      await page.locator("#create-name").fill("Bo");
      await page.locator("#create-form button").click();
      assert.equal(await page.locator("#profile-select option").count(), 2);
      await page.locator("#btn-delete").click();
      await page.locator("#btn-delete").click();
      assert.equal((await profile()).name, "<b>Ann</b>");

      // Back to casual: take-backs work again.
      await page.goto(base + "/");
      await ready(0);
      await page.evaluate(() => { document.getElementById("sel-delay").value = "0"; });
      await move("d2", "d4"); await ready(2);
      await page.locator("#btn-undo").click(); await ready(0);
      assert.equal((await profile()).pending, null);

      // Duo is never ranked, even with ranked mode selected and a profile active.
      const beforeDuo = await profile();
      const duo = await page.evaluate(() => {
        game.duo = {};
        document.getElementById("game-mode").value = "ranked";
        newGame("w", false, true, { profile: SFProfiles.active(), bot });
        const direct = game.ranked;
        startGame("w");
        return [direct, game.ranked];
      });
      assert.deepEqual(duo, [null, null]);
      await ready(0);
      await move("d2", "d4"); await ready(2);
      assert.deepEqual(await profile(), beforeDuo);
      assert.deepEqual(errors, []);
      console.log(`ranked ${width}px: ok (drew ${drawn.elo})`);
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
