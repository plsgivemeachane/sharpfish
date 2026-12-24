/* Sharpfish Maia 3 client (main thread): lazily owns at most one maia-worker.js.
 *
 * SFMaiaClient.enabled() / setEnabled(on)  persisted opt-in toggle (default off)
 * SFMaiaClient.status()                    { state: off|idle|loading|ready|failed, loaded, total, cached, error }
 * SFMaiaClient.onStatus(fn)                subscribe; returns an unsubscribe function
 * SFMaiaClient.activeModel()               model id only once the model is loaded, else null
 * SFMaiaClient.provider()                  { model, predict(positions) } for SFAnalysis grade(), or null
 * SFMaiaClient.load()                      start the download/initialisation (no-op when off)
 * SFMaiaClient.dispose()                   terminate the worker
 *
 * A failed load or prediction marks the client failed for the rest of the session, so
 * grading falls back to Stockfish-only instead of retrying in a loop.
 */
(function (root) {
  "use strict";
  var STORAGE_KEY = "sharpfish-maia-enabled";
  var INIT_IDLE_MS = 30000, PREDICT_MS = 10000;
  var worker = null, readyPromise = null, nextId = 1, pending = Object.create(null), listeners = [];
  var state = { state: "off", loaded: 0, total: 0, cached: false, error: null };

  function readEnabled() { try { return root.localStorage.getItem(STORAGE_KEY) === "1"; } catch (_) { return false; } }
  function supported() { return typeof root.Worker === "function" && typeof root.WebAssembly === "object"; }
  function emit(patch) {
    state = Object.assign({}, state, patch);
    listeners.slice().forEach(function (fn) { try { fn(status()); } catch (_) {} });
  }
  function status() { return Object.assign({ enabled: readEnabled(), supported: supported() }, state); }

  function rejectAll(error) {
    Object.keys(pending).forEach(function (id) { var p = pending[id]; delete pending[id]; clearTimeout(p.timer); p.reject(error); });
  }
  function terminate() {
    if (worker) worker.terminate();
    worker = null; readyPromise = null;
    rejectAll(new Error("Human model stopped"));
  }
  function fail(message) {
    terminate();
    emit({ state: "failed", error: message || "Human model unavailable" });
  }

  function load() {
    if (!readEnabled()) return Promise.resolve(false);
    if (state.state === "failed") return Promise.resolve(false);
    if (!supported()) { fail("This browser cannot run the human model"); return Promise.resolve(false); }
    if (readyPromise) return readyPromise;
    emit({ state: "loading", loaded: 0, total: 0, error: null });
    var created = new Worker("maia-worker.js");
    worker = created;
    readyPromise = new Promise(function (resolve) {
      var idle = null;
      function bump() {
        clearTimeout(idle);
        idle = setTimeout(function () { if (worker === created) fail("Human model timed out while loading"); resolve(false); }, INIT_IDLE_MS);
      }
      bump();
      created.onmessage = function (event) {
        if (worker !== created) return;
        var msg = event.data || {};
        if (msg.type === "progress") { bump(); emit({ loaded: msg.loaded, total: msg.total }); }
        else if (msg.type === "ready") { clearTimeout(idle); emit({ state: "ready", cached: !!msg.cached, loaded: state.total || state.loaded }); resolve(true); }
        else if (msg.type === "result" || (msg.type === "error" && msg.id)) {
          var p = pending[msg.id];
          if (!p) return;
          delete pending[msg.id]; clearTimeout(p.timer);
          if (msg.type === "result") p.resolve(msg.outputs);
          else { p.reject(new Error(msg.message)); fail(msg.message); }
        } else if (msg.type === "error") { clearTimeout(idle); fail(msg.message); resolve(false); }
      };
      created.onerror = function (event) {
        if (event && event.preventDefault) event.preventDefault();
        clearTimeout(idle);
        if (worker === created) fail("Human model failed to start" + (event && event.message ? ": " + event.message : ""));
        resolve(false);
      };
      created.postMessage({ type: "init" });
    });
    return readyPromise;
  }

  // positions: [{ board, turn, legal }]; resolves to one { 800: {policy, wdl}, ... } per position.
  function predict(positions) {
    if (state.state !== "ready" || !worker) return Promise.reject(new Error("Human model is not ready"));
    var elos = root.SFMaia.ELO_BUCKETS;
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      var timer = setTimeout(function () {
        if (!pending[id]) return;
        delete pending[id];
        reject(new Error("Human model prediction timed out"));
        fail("Human model prediction timed out");
      }, PREDICT_MS);
      pending[id] = { resolve: function (outputs) {
        resolve(outputs.map(function (perElo) {
          var byElo = {};
          perElo.forEach(function (entry, j) { byElo[elos[j]] = entry; });
          return byElo;
        }));
      }, reject: reject, timer: timer };
      worker.postMessage({ type: "predict", id: id, elos: elos,
        positions: positions.map(function (p) { return { board: p.board, turn: p.turn, legal: p.legal }; }) });
    });
  }

  var api = {
    MODEL_ID: root.SFMaia ? root.SFMaia.MODEL_ID : "maia3-5m-fp16",
    enabled: readEnabled,
    supported: supported,
    setEnabled: function (on) {
      try { root.localStorage.setItem(STORAGE_KEY, on ? "1" : "0"); } catch (_) {}
      if (on) {
        if (state.state === "off" || state.state === "failed") emit({ state: "idle", error: null });
        load();
      } else { terminate(); emit({ state: "off", loaded: 0, total: 0, error: null }); }
    },
    status: status,
    onStatus: function (fn) {
      listeners.push(fn);
      return function () { listeners = listeners.filter(function (f) { return f !== fn; }); };
    },
    load: load,
    activeModel: function () { return readEnabled() && state.state === "ready" ? api.MODEL_ID : null; },
    provider: function () {
      return api.activeModel() ? { model: api.MODEL_ID, predict: predict } : null;
    },
    dispose: terminate
  };
  if (readEnabled()) state.state = "idle";
  root.SFMaiaClient = api;
  if (root.addEventListener) root.addEventListener("pagehide", function (e) { if (!e.persisted) terminate(); });
}(typeof window !== "undefined" ? window : this));
