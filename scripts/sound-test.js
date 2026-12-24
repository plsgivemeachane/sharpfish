#!/usr/bin/env node
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("site/sound.js", "utf8");

function makeParam(initial = 0) {
  return {
    value: initial,
    events: [],
    setValueAtTime(v, t) { this.value = v; this.events.push(["set", v, t]); },
    linearRampToValueAtTime(v, t) { this.value = v; this.events.push(["lin", v, t]); },
    exponentialRampToValueAtTime(v, t) { this.value = v; this.events.push(["exp", v, t]); }
  };
}

function setup({ muted = false, gradeMuted = false, broken = false, noAudio = false, noSynth = false, blockedStorage = false, slow = false } = {}) {
  const listeners = {}, played = [], stopped = [], fetched = [], stored = new Map();
  const gradeOscs = [], gradeStopped = [];
  if (muted) stored.set("sharpfish-sound", "0");
  if (gradeMuted) stored.set("sharpfish-grade-sound", "0");
  let created = 0, now = 0;
  const pending = [];
  const win = {
    addEventListener(name, fn) { listeners[name] = fn; },
    AudioContext: noAudio ? undefined : function () {
      created++;
      this.state = "suspended";
      this.currentTime = 1.25;
      this.destination = {};
      this.createGain = () => ({ gain: makeParam(1), connect() {}, disconnect() {} });
      this.resume = async () => { this.state = "running"; };
      this.decodeAudioData = async data => data;
      this.createBufferSource = () => {
        const node = { connect() {}, disconnect() {}, start() { played.push(node.buffer); }, stop() { stopped.push(node.buffer); } };
        return node;
      };
      if (!noSynth) {
        this.createOscillator = () => {
          const osc = {
            type: "sine",
            frequency: makeParam(440),
            startedAt: null,
            stoppedAt: null,
            connect() {},
            disconnect() {},
            start(t) { osc.startedAt = t; gradeOscs.push(osc); },
            stop(t) {
              if (t === undefined) gradeStopped.push(osc);
              else osc.stoppedAt = t;
            }
          };
          return osc;
        };
      }
    }
  };
  const sandbox = {
    window: win, document: { addEventListener(name, fn) { listeners[name] = fn; } },
    localStorage: { getItem(key) { if (blockedStorage) throw Error("blocked"); return stored.get(key) ?? null; },
      setItem(key, value) { if (blockedStorage) throw Error("blocked"); stored.set(key, value); } },
    performance: { now: () => now },
    fetch(url) {
      fetched.push(url);
      if (broken) return Promise.reject(Error("offline"));
      const response = { ok: true, arrayBuffer: async () => url };
      return slow ? new Promise(resolve => pending.push(() => resolve(response))) : Promise.resolve(response);
    }
  };
  vm.runInNewContext(source, sandbox);
  return { api: win.SFSound, played, stopped, fetched, listeners, stored, gradeOscs, gradeStopped,
    get created() { return created; },
    advance(ms) { now += ms; }, finishDownloads() { pending.forEach(fn => fn()); }, unlock() { listeners.pointerdown(); } };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

(async () => {
  const s = setup(), toggle = {};
  s.api.bindToggle(toggle);
  assert.equal(toggle.checked, true);
  assert.equal(s.api.isGradeSoundEnabled(), true, "grade sounds enabled by default");
  assert.equal(s.created, 0, "loading the page does not initialize or play audio");
  s.api.play("move"); await flush(); assert.equal(s.played.length, 0);
  assert.equal(s.api.playGrade("brilliant"), false, "playGrade stays silent before autoplay unlock");
  assert.equal(s.created, 0, "playGrade does not create AudioContext before unlock");

  s.unlock(); await flush();
  const before = { board: { e2: "P", d5: "p", e1: "K", f1: "R", h1: "R", a7: "P", a8: "r" } };
  for (const [move, after, finished, name] of [
    ["e2e4", {}, false, "move"], ["e2d5", {}, false, "capture"],
    ["e2d3", {}, false, "capture"], // en passant has an empty destination
    ["e1h1", {}, false, "castle"], ["e1f1", {}, false, "castle"], ["e1g1", {}, false, "castle"], ["e1c1", {}, false, "castle"],
    ["a7a8q", {}, false, "promotion"], ["a7a8q", { inCheck: true }, false, "check"],
    ["e2e4", { inCheck: true }, true, "end"], ["e2e4", {}, true, "end"],
    ["e2e4", { ate: ["Bd5"] }, false, "capture"]
  ]) {
    s.api.move(before, move, after, finished); await flush();
    assert.equal(s.played.at(-1), `sounds/${name}.mp3`, move + " routing");
  }
  // The opponent's ordinary move has its own sample; special moves keep theirs.
  s.api.move(before, "e2e4", {}, false, true); await flush();
  assert.equal(s.played.at(-1), "sounds/move-opponent.mp3", "opponent move routing");
  s.api.move(before, "e2d5", {}, false, true); await flush();
  assert.equal(s.played.at(-1), "sounds/capture.mp3", "opponent capture routing");
  // Checkmate layers the check sample with the game-end sample.
  const stoppedBeforeMate = s.stopped.length, playedBeforeMate = s.played.length;
  s.api.move(before, "e2e4", { inCheck: true, legal: [] }, true); await flush();
  assert.deepEqual(s.played.slice(playedBeforeMate), ["sounds/check.mp3", "sounds/end.mp3"], "checkmate plays check + end");
  s.api.play("premove"); await flush();
  assert.equal(s.played.at(-1), "sounds/premove.mp3", "premove sample");
  assert(s.stopped.length >= stoppedBeforeMate);
  assert.equal(s.created, 1, "reuse one audio context");
  assert.equal(s.fetched.length, 9, "fetch each sample only once");

  // Special grade cues synthesize Web Audio tones and return true.
  const specialGrades = [
    "brilliant", "galaxy_brain", "oracle", "quiet_genius",
    "great", "lifeline", "zwischenzug", "underpromotion", "desperado", "flex",
    "tricky", "blorn", "double_blorn", "swindle", "stalemate_trap",
    "miss", "poisoned", "cheap_shot", "botez_gambit", "mouse_slip", "think_tank",
    "catastrophe", "reverse_uno", "rollercoaster", "premonition", "bullet_reflex"
  ];
  for (const key of specialGrades) {
    const beforeCount = s.gradeOscs.length;
    assert.equal(s.api.playGrade(key), true, `special grade ${key} plays`);
    assert(s.gradeOscs.length > beforeCount, `special grade ${key} schedules oscillators`);
  }
  // Display-label formatting normalizes cleanly.
  const beforeLabelCount = s.gradeOscs.length;
  assert.equal(s.api.playGrade("Galaxy Brain"), true, "normalized display label plays");
  assert(s.gradeOscs.length > beforeLabelCount);

  // Consecutive playGrade cancels prior grade oscillators without stopping move sounds.
  const stoppedMoveBefore = s.stopped.length;
  const stoppedGradeBefore = s.gradeStopped.length;
  assert.equal(s.api.playGrade("blorn"), true);
  assert(s.gradeStopped.length > stoppedGradeBefore, "new grade cue cancels previous grade cue");
  assert.equal(s.stopped.length, stoppedMoveBefore, "playGrade does not cut off move sample");

  // Ordinary grades and unknown/empty keys do not spam extra sounds.
  const ordinaryGrades = [
    "best", "excellent", "good", "ok", "inaccuracy",
    "mistake", "blunder", "disaster", "book", "forced", "", null, undefined, "unknown_grade"
  ];
  const oscCountBeforeOrdinary = s.gradeOscs.length;
  for (const key of ordinaryGrades) {
    assert.equal(s.api.playGrade(key), false, `ordinary/unknown grade ${String(key)} returns false`);
  }
  assert.equal(s.gradeOscs.length, oscCountBeforeOrdinary, "ordinary grades schedule zero oscillators");

  // Grade sound toggle disables grade cues while keeping move sounds active.
  const gradeStopBeforeToggle = s.gradeStopped.length;
  assert.equal(s.api.setGradeSoundEnabled(false), false);
  assert.equal(s.api.isGradeSoundEnabled(), false);
  assert.equal(s.stored.get("sharpfish-grade-sound"), "0");
  assert(s.gradeStopped.length > gradeStopBeforeToggle, "disabling grade sounds stops active grade cue");
  assert.equal(s.api.playGrade("brilliant"), false, "playGrade muted when grade sound toggle is off");
  const movePrior = s.played.length;
  s.api.play("move"); await flush();
  assert.equal(s.played.length, movePrior + 1, "move sound still plays when only grade sound is off");

  // Re-enable via storage event from another tab.
  s.stored.set("sharpfish-grade-sound", "1");
  s.listeners.storage({ key: "sharpfish-grade-sound" });
  assert.equal(s.api.isGradeSoundEnabled(), true, "storage event re-enables grade sounds");
  assert.equal(s.api.playGrade("brilliant"), true);

  // Master mute gates both move sounds and grade cues.
  const prior = s.played.length;
  const oscBeforeMute = s.gradeOscs.length;
  toggle.checked = false; toggle.onchange();
  assert.equal(s.stored.get("sharpfish-sound"), "0");
  s.api.play("move"); await flush(); assert.equal(s.played.length, prior);
  assert.equal(s.api.playGrade("brilliant"), false, "master mute blocks playGrade");
  assert.equal(s.gradeOscs.length, oscBeforeMute);
  assert(s.stopped.length > 0, "mute stops any playing sound");
  s.stored.set("sharpfish-sound", "1"); s.listeners.storage({ key: "sharpfish-sound" });
  assert.equal(toggle.checked, true, "other tabs update the toggle");
  s.api.play("move"); s.api.play("capture"); await flush();
  assert.equal(s.played.length, prior + 1, "only latest pending event plays");
  assert.equal(s.played.at(-1), "sounds/capture.mp3");
  s.api.play("check"); s.api.playGrade("blorn");
  const gradeStopBeforeHide = s.gradeStopped.length;
  s.listeners.pagehide(); await flush();
  assert.equal(s.played.length, prior + 1, "pagehide cancels pending audio");
  assert(s.gradeStopped.length > gradeStopBeforeHide, "pagehide stops active grade cue");

  const muted = setup({ muted: true }), other = {};
  muted.api.bindToggle(other); muted.unlock(); muted.api.play("move"); await flush();
  assert.equal(muted.api.playGrade("brilliant"), false, "muted session blocks grade sound");
  assert.equal(other.checked, false); assert.equal(muted.created, 0); assert.equal(muted.fetched.length, 0);
  other.checked = true; other.onchange(); await flush(); muted.api.play("move"); await flush();
  assert.equal(muted.played.at(-1), "sounds/move.mp3", "unmuting unlocks playback");
  assert.equal(muted.api.playGrade("brilliant"), true, "unmuting unlocks grade sound");

  const gradeMutedInit = setup({ gradeMuted: true });
  assert.equal(gradeMutedInit.api.isGradeSoundEnabled(), false, "persisted grade mute is honored");
  gradeMutedInit.unlock(); await flush();
  assert.equal(gradeMutedInit.api.playGrade("galaxy_brain"), false);

  const delayed = setup({ slow: true }); delayed.unlock(); delayed.api.play("move");
  delayed.advance(500); delayed.finishDownloads(); await flush();
  assert.equal(delayed.played.length, 0, "slow downloads never play stale move sounds later");

  for (const options of [{ broken: true }, { noAudio: true }, { noSynth: true }, { blockedStorage: true }]) {
    const quiet = setup(options); quiet.unlock(); await flush(); quiet.api.play("move"); await flush();
    const res = quiet.api.playGrade("blorn");
    if (options.noAudio || options.noSynth) assert.equal(res, false, "safe no-op without Web Audio synth");
    const checkbox = {}; quiet.api.bindToggle(checkbox); checkbox.checked = false; checkbox.onchange();
    quiet.api.setGradeSoundEnabled(false);
    quiet.api.setGradeSoundEnabled(true);
  }
  console.log("PASS sound routing, autoplay unlock, mute/persistence, cancellation, caching, grade cues/toggles, slow/offline audio and blocked storage");
})().catch(error => { console.error(error); process.exitCode = 1; });
