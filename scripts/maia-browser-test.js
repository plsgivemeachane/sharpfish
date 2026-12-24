#!/usr/bin/env node
"use strict";
// Browser regression for the optional Maia 3 human model on the review page.
//
//   node scripts/maia-browser-test.js /path/to/playwright-tools http://localhost:8080
//
// Checks: default-off toggle, no model traffic while off, progress + ready status, worker
// MIME/caching, human data stored with grades, cached reload, and Stockfish-only fallback when
// the model cannot be fetched. Playwright stays in a separate tools directory.
const assert = require("node:assert/strict");
const path = require("node:path");

const [toolsDir, baseArg] = process.argv.slice(2);
if (!toolsDir || !baseArg) { console.error("usage: maia-browser-test.js <playwright-tools-dir> <base-url>"); process.exit(2); }
const { chromium } = require(path.resolve(toolsDir, "node_modules", "playwright"));
const base = baseArg.replace(/\/$/, "") + "/";
const PGN = "1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 4. d3 Ne7";

async function gradesDone(page, count, timeout) {
  await page.waitForFunction(n => {
    const hooks = window.SFReviewHooks;
    if (!hooks) return false;
    for (let i = 0; i < n; i++) if (!hooks.storedGrade(i)) return false;
    return !hooks.state().grading;
  }, count, { timeout });
}
async function stored(page, count) {
  return page.evaluate(n => Array.from({ length: n }, (_, i) => {
    const g = window.SFReviewHooks.storedGrade(i);
    return g && { key: g.key, humanModel: g.config && g.config.humanModel || null, hasMaia: !!(g.raw && g.raw.maia), human: g.human || null };
  }), count);
}
async function analyze(page) {
  await page.fill("#pgn-input", PGN);
  await page.click("#analyze");
}

(async () => {
  const browser = await chromium.launch();
  try {
    // 1. Default off: no human-model requests, Stockfish-only grades.
    const context = await browser.newContext();
    const page = await context.newPage();
    const modelRequests = [];
    page.on("request", r => { if (/maia3-|onnxruntime-web/.test(r.url())) modelRequests.push(r.url()); });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(base + "analysis.html");
    assert.equal(await page.isChecked("#maia-toggle"), false, "human model is opt-in");
    assert.equal(await page.isHidden("#maia-status"), true);
    await page.selectOption("#analysis-time", "1000");
    await analyze(page);
    await gradesDone(page, 8, 120000);
    const off = await stored(page, 8);
    assert(off.every(g => g && g.humanModel === null && !g.hasMaia), "grades stay Stockfish-only while off");
    assert.equal(modelRequests.length, 0, "no model download while off");

    // 2. Enable: progress, ready, then the open game regrades with human data.
    const assetHeaders = {};
    page.on("response", r => {
      const u = r.url();
      if (/\.onnx$|ort-wasm-simd-threaded\.(wasm|mjs)$|ort\.wasm\.min\.js$/.test(u)) assetHeaders[u.split("/").pop()] = { status: r.status(), type: r.headers()["content-type"] || "" };
    });
    const started = Date.now();
    await page.check("#maia-toggle");
    await page.waitForFunction(() => /Human model ready/.test(document.querySelector("#maia-status").textContent), null, { timeout: 120000 });
    const loadMs = Date.now() - started;
    const readyText = await page.textContent("#maia-status");
    assert.match(readyText, /downloaded and cached/);
    assert.equal(assetHeaders["maia3-5m-fp16-v1.onnx"].status, 200);
    assert.match(assetHeaders["ort-wasm-simd-threaded.wasm"].type, /application\/wasm/);
    assert.match(assetHeaders["ort.wasm.min.js"].type, /javascript/);
    await page.waitForFunction(() => {
      const h = window.SFReviewHooks;
      for (let i = 0; i < 8; i++) { const g = h.storedGrade(i); if (!g || !g.config || g.config.humanModel !== "maia3-5m-fp16") return false; }
      return !h.state().grading;
    }, null, { timeout: 180000 });
    const on = await stored(page, 8);
    assert(on.every(g => g.hasMaia && g.humanModel === "maia3-5m-fp16"), "every move regraded with human data");
    assert(on.filter(g => g.human).length >= 1, "classified grades expose human stats");

    // 3. Reload: model comes from Cache Storage, toggle persisted, saved grades not regraded.
    await page.reload();
    assert.equal(await page.isChecked("#maia-toggle"), true, "opt-in persists");
    await page.waitForFunction(() => /Human model ready \(cached\)/.test(document.querySelector("#maia-status").textContent), null, { timeout: 60000 });

    assert.deepEqual(errors, [], "no page errors");
    await context.close();

    // 4. Fallback: the model is unreachable -> failed badge, grades still produced (Stockfish-only).
    const broken = await browser.newContext();
    await broken.addInitScript(() => localStorage.setItem("sharpfish-maia-enabled", "1"));
    await broken.route(/maia3-5m-fp16-v1\.onnx$/, route => route.fulfill({ status: 404, body: "" }));
    const page2 = await broken.newPage();
    await page2.goto(base + "analysis.html");
    await page2.selectOption("#analysis-time", "1000");
    await page2.waitForFunction(() => /unavailable/.test(document.querySelector("#maia-status").textContent), null, { timeout: 60000 });
    await analyze(page2);
    await gradesDone(page2, 8, 120000);
    const fallback = await stored(page2, 8);
    assert(fallback.every(g => g && g.humanModel === null && !g.hasMaia), "failed model falls back to Stockfish-only grading");
    await broken.close();

    console.log(`PASS maia browser: opt-in default, no traffic while off, ready in ${loadMs}ms, ${on.length} moves regraded with human data, cached reload, 404 fallback`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
