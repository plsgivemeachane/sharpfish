/* Sharpfish Maia 3 worker: loads the bundled ONNX model once and answers batched
 * human-move predictions for the grader. Single-threaded WASM only (no WebGPU), so it
 * needs no cross-origin isolation and stays small on phones.
 *
 * Messages in:  { type: "init" }
 *               { type: "predict", id, positions: [{ board, turn, legal }], elos: [800, ...] }
 * Messages out: { type: "progress", loaded, total }
 *               { type: "ready", cached, loadMs }
 *               { type: "result", id, outputs: [[{ policy: {uci: p}, wdl }, ...per elo], ...per position], ms }
 *               { type: "error", id?, message }
 */
"use strict";
var ORT_DIR = "vendor/onnxruntime-web-1.31.1/";
importScripts(ORT_DIR + "ort.wasm.min.js", "maia-core.js");

var CACHE_NAME = "sharpfish-maia-v1";
var WASM_FILE = ORT_DIR + "ort-wasm-simd-threaded.wasm";
var WASM_BYTES = 14848852; // uncompressed; the server may gzip it in transit
var session = null, initPromise = null;

function absolute(path) { return new URL(path, self.location.href).href; }

function hex(buffer) {
  return Array.prototype.map.call(new Uint8Array(buffer), function (b) { return (b < 16 ? "0" : "") + b.toString(16); }).join("");
}

async function openCache() {
  try { return self.caches ? await self.caches.open(CACHE_NAME) : null; } catch (_) { return null; }
}

// Fetch bytes, preferring Cache Storage. `progress` = { base, total } reports streaming progress
// across both downloads (runtime + model) as one bar.
async function loadBytes(cache, path, expectedSha, expectedBytes, progress) {
  var url = absolute(path);
  if (cache) {
    var hit = await cache.match(url);
    if (hit) {
      var cachedBytes = await hit.arrayBuffer();
      if (!expectedBytes || cachedBytes.byteLength === expectedBytes) return { bytes: cachedBytes, cached: true };
      await cache.delete(url);
    }
  }
  var response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) throw new Error("Download failed (" + response.status + ") for " + path);
  var bytes;
  if (progress && response.body && response.body.getReader) {
    var reader = response.body.getReader(), chunks = [], loaded = 0, lastPost = 0;
    for (;;) {
      var step = await reader.read();
      if (step.done) break;
      chunks.push(step.value); loaded += step.value.byteLength;
      var t = Date.now();
      if (t - lastPost > 120) { lastPost = t; self.postMessage({ type: "progress", loaded: progress.base + loaded, total: progress.total }); }
    }
    var joined = new Uint8Array(loaded), at = 0;
    chunks.forEach(function (c) { joined.set(c, at); at += c.byteLength; });
    bytes = joined.buffer;
    self.postMessage({ type: "progress", loaded: progress.base + loaded, total: progress.total });
  } else {
    bytes = await response.arrayBuffer();
  }
  if (expectedBytes && bytes.byteLength !== expectedBytes) throw new Error(path + " has an unexpected size");
  if (expectedSha && self.crypto && self.crypto.subtle) {
    var digest = hex(await self.crypto.subtle.digest("SHA-256", bytes));
    if (digest !== expectedSha) throw new Error(path + " failed its integrity check");
  }
  if (cache) {
    try {
      await cache.put(url, new Response(bytes.slice(0), { headers: { "Content-Type": "application/octet-stream" } }));
    } catch (_) { /* quota or private mode: keep working without the cache */ }
  }
  return { bytes: bytes, cached: false };
}

function init() {
  if (initPromise) return initPromise;
  initPromise = (async function () {
    var started = Date.now();
    var cache = await openCache();
    var total = WASM_BYTES + SFMaia.MODEL_BYTES;
    var wasm = await loadBytes(cache, WASM_FILE, null, WASM_BYTES, { base: 0, total: total });
    var model = await loadBytes(cache, SFMaia.MODEL_FILE, SFMaia.MODEL_SHA256, SFMaia.MODEL_BYTES, { base: WASM_BYTES, total: total });
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmBinary = wasm.bytes;
    ort.env.wasm.wasmPaths = { mjs: absolute(ORT_DIR + "ort-wasm-simd-threaded.mjs"), wasm: absolute(WASM_FILE) };
    // "basic": higher optimisation levels hit an ORT layer-norm fusion bug on this export.
    session = await ort.InferenceSession.create(new Uint8Array(model.bytes), {
      executionProviders: ["wasm"], graphOptimizationLevel: "basic"
    });
    return { cached: model.cached && wasm.cached, loadMs: Date.now() - started };
  }());
  initPromise.catch(function () { initPromise = null; });
  return initPromise;
}

async function predict(positions, elos) {
  var batch = positions.length * elos.length;
  var tokens = new Float32Array(batch * 768), self_ = new Float32Array(batch), oppo = new Float32Array(batch);
  positions.forEach(function (p, i) {
    elos.forEach(function (elo, j) {
      var row = i * elos.length + j;
      SFMaia.tokenizeInto(p.board, p.turn, tokens, row * 768);
      self_[row] = elo; oppo[row] = elo;
    });
  });
  var out = await session.run({
    tokens: new ort.Tensor("float32", tokens, [batch, 64, 12]),
    elo_self: new ort.Tensor("float32", self_, [batch]),
    elo_oppo: new ort.Tensor("float32", oppo, [batch])
  });
  var logits = out.logits_move.data, values = out.logits_value.data;
  return positions.map(function (p, i) {
    return elos.map(function (_, j) {
      var row = i * elos.length + j;
      return { policy: SFMaia.legalPolicy(logits, row * SFMaia.VOCAB, p.legal, p.turn), wdl: SFMaia.wdl(values, row * 3) };
    });
  });
}

self.onmessage = function (event) {
  var msg = event.data || {};
  if (msg.type === "init") {
    init().then(function (info) { self.postMessage({ type: "ready", cached: info.cached, loadMs: info.loadMs }); },
      function (error) { self.postMessage({ type: "error", message: String(error && error.message || error) }); });
  } else if (msg.type === "predict") {
    var t = Date.now();
    init().then(function () { return predict(msg.positions || [], msg.elos || SFMaia.ELO_BUCKETS); })
      .then(function (outputs) { self.postMessage({ type: "result", id: msg.id, outputs: outputs, ms: Date.now() - t }); },
        function (error) { self.postMessage({ type: "error", id: msg.id, message: String(error && error.message || error) }); });
  }
};
