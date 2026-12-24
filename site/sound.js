/* Shared chess sounds. Samples are served locally; see sounds/README.md. */
(function () {
  "use strict";
  var KEY = "sharpfish-sound", GRADE_KEY = "sharpfish-grade-sound";
  var ROOT = (window.SHARPFISH_VARIANT || {}).soundPath || "sounds/";
  var NAMES = ["move", "move-opponent", "capture", "check", "castle", "promotion", "premove", "start", "end"];
  var context = null, gain = null, files = {}, buffers = {}, active = [], activeGrade = [], generation = 0, toggles = [];
  var enabled = readPreference(KEY);
  var gradeEnabled = readPreference(GRADE_KEY);

  function readPreference(storageKey) {
    try { return localStorage.getItem(storageKey) !== "0"; } catch (_) { return true; }
  }
  function writePreference(storageKey, value) {
    try { localStorage.setItem(storageKey, value ? "1" : "0"); } catch (_) { /* session preference still works */ }
  }
  function fetchFile(name) {
    if (!files[name]) files[name] = fetch(ROOT + name + ".mp3").then(function (response) {
      if (!response.ok) throw new Error("Sound unavailable");
      return response.arrayBuffer();
    }).catch(function () { return null; });
    return files[name];
  }
  function preload() { if (enabled) NAMES.forEach(fetchFile); }
  function buffer(name) {
    if (!buffers[name]) buffers[name] = fetchFile(name).then(function (data) {
      return data && context ? context.decodeAudioData(data.slice(0)) : null;
    }).catch(function () { return null; });
    return buffers[name];
  }
  // Only create/resume audio inside a gesture. Initial page loads stay silent,
  // and browsers that block audio never interrupt chess or accumulate a queue.
  function unlock() {
    if (!enabled) return;
    try {
      if (!context) {
        var Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        context = new Audio(); gain = context.createGain(); gain.gain.value = 0.55;
        gain.connect(context.destination);
      }
      if (context.state !== "running") context.resume().catch(function () {});
      NAMES.forEach(buffer);
    } catch (_) { /* Audio is optional. */ }
  }
  function stopGrade() {
    activeGrade.forEach(function (osc) { try { osc.stop(); } catch (_) { /* already ended */ } });
    activeGrade = [];
  }
  function stop() {
    generation++;
    active.forEach(function (source) { try { source.stop(); } catch (_) { /* already ended */ } });
    active = [];
    stopGrade();
  }
  // layer=true keeps the current sample ringing (checkmate = check + end).
  function play(name, layer) {
    if (!enabled || !context || context.state !== "running" || NAMES.indexOf(name) < 0) return;
    if (!layer) stop();
    var token = generation, started = performance.now();
    buffer(name).then(function (decoded) {
      if (!decoded || !enabled || token !== generation || context.state !== "running" || performance.now() - started > 400) return;
      try {
        var source = context.createBufferSource(); source.buffer = decoded; source.connect(gain);
        source.onended = function () { source.disconnect(); active = active.filter(function (s) { return s !== source; }); };
        active.push(source); source.start();
      } catch (_) { /* Missing audio hardware must not affect play. */ }
    });
  }
  // opponent=true plays the opponent's move sample for an ordinary move.
  function move(before, uci, after, finished, opponent) {
    if (!before || !after || !before.board || !uci) return;
    var from = uci.slice(0, 2), to = uci.slice(2, 4), piece = (before.board[from] || "").toUpperCase();
    var mate = after.inCheck && Array.isArray(after.legal) && !after.legal.length;
    if (mate) { play("check"); play("end", true); return; }
    var chess960Castle = piece === "K" && before.board[to] === (before.board[from] === "K" ? "R" : "r");
    var name = finished ? "end" : after.inCheck ? "check" : uci.length === 5 ? "promotion" :
      piece === "K" && (Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2 || chess960Castle) ? "castle" :
      before.board[to] || (piece === "P" && from[0] !== to[0]) || (after.ate && after.ate.length) ? "capture" : opponent ? "move-opponent" : "move";
    play(name);
  }

  // Lightweight Web Audio API synthesis for special move-grade cues.
  function setParam(param, value, time) {
    if (!param) return;
    if (typeof param.setValueAtTime === "function") param.setValueAtTime(value, time);
    else param.value = value;
  }
  function rampParam(param, value, time, exp) {
    if (!param) return;
    if (exp && value > 0 && typeof param.exponentialRampToValueAtTime === "function") param.exponentialRampToValueAtTime(value, time);
    else if (typeof param.linearRampToValueAtTime === "function") param.linearRampToValueAtTime(value, time);
    else param.value = value;
  }
  function scheduleTone(now, type, fStart, fEnd, offset, dur, peak, expFreq) {
    var osc = context.createOscillator();
    var env = context.createGain();
    var t0 = now + offset, t1 = t0 + dur, attack = Math.min(0.012, dur * 0.25);
    osc.type = type;
    setParam(osc.frequency, fStart, t0);
    if (fEnd !== fStart) rampParam(osc.frequency, fEnd, t1, expFreq !== false);
    setParam(env.gain, 0.0001, t0);
    rampParam(env.gain, peak, t0 + attack, false);
    rampParam(env.gain, 0.0001, t1, true);
    osc.connect(env);
    env.connect(gain);
    osc.onended = function () {
      try { osc.disconnect(); } catch (_) {}
      try { env.disconnect(); } catch (_) {}
      activeGrade = activeGrade.filter(function (n) { return n !== osc; });
    };
    activeGrade.push(osc);
    osc.start(t0);
    osc.stop(t1 + 0.02);
  }

  function normalizeGradeKey(gradeKey) {
    return String(gradeKey || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  }

  // Cue map for special grades only; ordinary grades return false (no extra sound).
  var GRADE_CUES = {
    brilliant: function (t) {
      // Bright rising harmonic chime
      scheduleTone(t, "sine", 1046.5, 1046.5, 0.00, 0.14, 0.24);
      scheduleTone(t, "sine", 1318.5, 1318.5, 0.05, 0.16, 0.24);
      scheduleTone(t, "triangle", 1568.0, 1568.0, 0.10, 0.20, 0.20);
      scheduleTone(t, "sine", 2093.0, 2093.0, 0.15, 0.28, 0.22);
    },
    galaxy_brain: function (t) {
      // Shimmering cosmic chord
      scheduleTone(t, "sine", 523.25, 526.0, 0.00, 0.42, 0.18);
      scheduleTone(t, "triangle", 783.99, 787.0, 0.02, 0.40, 0.16);
      scheduleTone(t, "sine", 1174.66, 1180.0, 0.05, 0.38, 0.16);
      scheduleTone(t, "sine", 1567.98, 2093.0, 0.10, 0.34, 0.14);
      scheduleTone(t, "sine", 2349.32, 2349.32, 0.14, 0.30, 0.11);
    },
    oracle: cueCrystallineBell,
    quiet_genius: cueCrystallineBell,
    great: cueDoubleChime,
    lifeline: cueDoubleChime,
    zwischenzug: cueDoubleChime,
    underpromotion: cueDoubleChime,
    desperado: cueDoubleChime,
    flex: cueDoubleChime,
    tricky: function (t) {
      // Sly mischievous two-note glint
      scheduleTone(t, "triangle", 587.33, 622.25, 0.00, 0.09, 0.22);
      scheduleTone(t, "triangle", 830.61, 880.00, 0.08, 0.14, 0.24);
    },
    blorn: function (t) {
      // Sparkling chime that glitches/cracks into a punchy bass drop
      scheduleTone(t, "sine", 1046.5, 1046.5, 0.00, 0.07, 0.24);
      scheduleTone(t, "sine", 1318.5, 1396.9, 0.04, 0.06, 0.24);
      scheduleTone(t, "sawtooth", 640.0, 190.0, 0.09, 0.07, 0.22);
      scheduleTone(t, "sine", 122.0, 42.0, 0.13, 0.24, 0.36);
      scheduleTone(t, "triangle", 86.0, 38.0, 0.14, 0.22, 0.22);
    },
    double_blorn: function (t) {
      // Twin sparkle-glitch fractures slamming into a heavy double bass drop
      scheduleTone(t, "sine", 1174.7, 1318.5, 0.00, 0.06, 0.24);
      scheduleTone(t, "sawtooth", 720.0, 220.0, 0.05, 0.05, 0.22);
      scheduleTone(t, "sine", 1480.0, 1396.9, 0.10, 0.05, 0.22);
      scheduleTone(t, "sawtooth", 580.0, 160.0, 0.14, 0.06, 0.24);
      scheduleTone(t, "sine", 132.0, 38.0, 0.18, 0.28, 0.38);
      scheduleTone(t, "triangle", 94.0, 36.0, 0.19, 0.26, 0.24);
    },
    swindle: cueSneakyTriad,
    stalemate_trap: cueSneakyTriad,
    miss: cueHollowThump,
    poisoned: cueHollowThump,
    cheap_shot: cueHollowThump,
    botez_gambit: cueComicalBonk,
    mouse_slip: cueComicalBonk,
    think_tank: cueComicalBonk,
    catastrophe: cueEmberBoom,
    reverse_uno: cueEmberBoom,
    rollercoaster: function (t) {
      // Swooping up-down-up rollercoaster wave
      scheduleTone(t, "triangle", 340.0, 680.0, 0.00, 0.09, 0.22);
      scheduleTone(t, "triangle", 680.0, 260.0, 0.08, 0.10, 0.22);
      scheduleTone(t, "sine", 260.0, 740.0, 0.17, 0.12, 0.22);
    },
    premonition: cueElectricZap,
    bullet_reflex: cueElectricZap
  };

  function cueCrystallineBell(t) {
    scheduleTone(t, "sine", 880.0, 880.0, 0.00, 0.28, 0.22);
    scheduleTone(t, "sine", 1318.5, 1318.5, 0.01, 0.24, 0.16);
    scheduleTone(t, "sine", 1975.5, 1975.5, 0.02, 0.20, 0.10);
  }
  function cueDoubleChime(t) {
    scheduleTone(t, "sine", 659.25, 659.25, 0.00, 0.11, 0.22);
    scheduleTone(t, "triangle", 987.77, 987.77, 0.07, 0.16, 0.22);
  }
  function cueSneakyTriad(t) {
    scheduleTone(t, "triangle", 587.33, 587.33, 0.00, 0.08, 0.20);
    scheduleTone(t, "triangle", 698.46, 698.46, 0.07, 0.08, 0.22);
    scheduleTone(t, "sine", 880.00, 880.00, 0.14, 0.14, 0.24);
  }
  function cueHollowThump(t) {
    scheduleTone(t, "triangle", 329.63, 246.94, 0.00, 0.12, 0.20);
    scheduleTone(t, "sine", 142.0, 72.0, 0.06, 0.15, 0.26);
  }
  function cueComicalBonk(t) {
    scheduleTone(t, "triangle", 285.0, 102.0, 0.00, 0.19, 0.26);
    scheduleTone(t, "sine", 175.0, 88.0, 0.13, 0.11, 0.24);
  }
  function cueEmberBoom(t) {
    scheduleTone(t, "sine", 98.0, 36.0, 0.00, 0.34, 0.38);
    scheduleTone(t, "triangle", 146.8, 55.0, 0.01, 0.28, 0.22);
  }
  function cueElectricZap(t) {
    scheduleTone(t, "sawtooth", 920.0, 1760.0, 0.00, 0.05, 0.16);
    scheduleTone(t, "triangle", 1680.0, 540.0, 0.04, 0.08, 0.20);
  }

  function playGrade(gradeKey) {
    var key = normalizeGradeKey(gradeKey);
    var cue = GRADE_CUES[key];
    if (!cue || !enabled || !gradeEnabled || !context || context.state !== "running") return false;
    if (typeof context.createOscillator !== "function" || typeof context.createGain !== "function") return false;
    try {
      stopGrade();
      var now = typeof context.currentTime === "number" ? context.currentTime : 0;
      cue(now);
      return true;
    } catch (_) {
      /* Missing synth hardware or mock limitations must not affect play. */
      return false;
    }
  }
  function setGradeSoundEnabled(value) {
    gradeEnabled = !!value;
    if (!gradeEnabled) stopGrade();
    writePreference(GRADE_KEY, gradeEnabled);
    return gradeEnabled;
  }
  function isGradeSoundEnabled() {
    return gradeEnabled;
  }

  function sync() { toggles.forEach(function (el) { el.checked = enabled; }); }
  function bindToggle(el) {
    if (!el) return;
    toggles.push(el); sync();
    el.onchange = function () {
      enabled = el.checked; stop();
      writePreference(KEY, enabled);
      sync();
      if (enabled) { preload(); unlock(); }
    };
  }
  document.addEventListener("pointerdown", unlock, true);
  document.addEventListener("keydown", unlock, true);
  window.addEventListener("storage", function (event) {
    if (event.key === KEY || event.key === null) { enabled = readPreference(KEY); if (!enabled) stop(); sync(); preload(); }
    if (event.key === GRADE_KEY || event.key === null) { gradeEnabled = readPreference(GRADE_KEY); if (!gradeEnabled) stopGrade(); }
  });
  window.addEventListener("pageshow", function () {
    enabled = readPreference(KEY);
    gradeEnabled = readPreference(GRADE_KEY);
    if (!enabled) stop();
    else if (!gradeEnabled) stopGrade();
    sync(); preload();
  });
  window.addEventListener("pagehide", stop);
  window.SFSound = {
    play: play,
    move: move,
    stop: stop,
    bindToggle: bindToggle,
    playGrade: playGrade,
    setGradeSoundEnabled: setGradeSoundEnabled,
    isGradeSoundEnabled: isGradeSoundEnabled
  };
  preload();
}());
