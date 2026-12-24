/* Background grading shares the review policy and never occupies the playing engine. */
(function (root) {
  "use strict";
  var STYLE_KEY = "sharpfish.gradingStyle";
  var ELO_KEY = "sharpfish.targetElo";
  var specialMoves = true, enabled = false, current = null, analyzer = null, running = null, epoch = 0, failed = {};
  var style = "spicy", targetElo = "engine", humanTried = {};

  function normalizeStyle(value) {
    return value === "classic" || value === "expressive" || value === "spicy" ? value : "spicy";
  }
  function normalizeTargetElo(value) {
    if (value === "engine" || value == null || value === "") return "engine";
    var num = Number(value);
    return (num === 800 || num === 1200 || num === 1600 || num === 2000) ? num : "engine";
  }
  function remember(value) { try { root.localStorage.setItem("sharpfish-live-grading", value ? "1" : "0"); } catch (_) {} }
  function rememberStyle(value) { try { root.localStorage.setItem(STYLE_KEY, value); } catch (_) {} }
  function rememberTargetElo(value) { try { root.localStorage.setItem(ELO_KEY, String(value)); } catch (_) {} }
  function status(text) { if (root.SFAppHooks && root.SFAppHooks.onGradeStatus) root.SFAppHooks.onGradeStatus(text); }
  function valid(grade, record, index) {
    return root.SFAnalysis && root.SFAnalysis.isValidGrade(grade, record, index, root.STOCK_ENGINE_FILE, specialMoves);
  }
  // The optional Maia human model (shared opt-in with the review page) is used only once loaded.
  function maiaClient() { return root.SFMaiaClient && root.SFMaiaClient.enabled() ? root.SFMaiaClient : null; }
  function activeHumanModel() { var c = maiaClient(); return c ? c.activeModel() : null; }
  // Grades needing work: invalid ones, plus (once per move) Stockfish-only grades when the model is ready.
  function current_(grade, record, index) {
    if (!valid(grade, record, index)) return false;
    var active = activeHumanModel();
    if (!active || humanTried[root.SFAnalysis.historyKey(record, index + 1)] === active) return true;
    return root.SFAnalysis.isValidGrade(grade, record, index, root.STOCK_ENGINE_FILE, specialMoves, undefined, active);
  }
  function gradeSignature(grade) {
    if (!grade) return "";
    return [
      grade.key || "",
      grade.label || "",
      grade.outcome || "",
      grade.explanation || "",
      Array.isArray(grade.spiceTags) ? grade.spiceTags.join(",") : "",
      grade.style || "",
      grade.targetElo != null ? String(grade.targetElo) : ""
    ].join("|");
  }
  function deliver(patch, record, meta) {
    var indices = Object.keys(patch || {});
    if (!indices.length || !root.SFAppHooks) return;
    if (typeof root.SFAppHooks.setGrades === "function") {
      root.SFAppHooks.setGrades(patch, record.id, record.revision, meta || {});
      return;
    }
    if (typeof root.SFAppHooks.setGrade === "function") {
      indices.forEach(function (i) {
        var ply = +i;
        var itemMeta = Object.assign({}, meta || {}, {
          isNew: meta && meta.newIndex === ply,
          reclassified: !!(meta && (meta.reclassified || (meta.newIndex != null && meta.newIndex !== ply)))
        });
        root.SFAppHooks.setGrade(ply, patch[i], record.id, record.revision, itemMeta);
      });
    }
  }
  function reclassifyCurrent(newIndex) {
    if (!current || !current.grades || !root.SFAnalysis || typeof root.SFAnalysis.reclassifyGame !== "function") {
      var fallback = {};
      if (newIndex != null && current && current.grades && current.grades[newIndex]) fallback[newIndex] = current.grades[newIndex];
      return fallback;
    }
    var validMap = {}, beforeSig = {};
    Object.keys(current.grades).forEach(function (i) {
      var ply = +i;
      if (valid(current.grades[i], current, ply)) {
        validMap[i] = current.grades[i];
        beforeSig[i] = gradeSignature(current.grades[i]);
      }
    });
    if (!Object.keys(validMap).length) return {};
    var reclassified = root.SFAnalysis.reclassifyGame(current, validMap, {
      style: style,
      targetElo: targetElo,
      specialMoves: specialMoves
    });
    var patch = {};
    Object.keys(reclassified || {}).forEach(function (i) {
      var nextGrade = reclassified[i];
      if (!nextGrade) return;
      current.grades[i] = nextGrade;
      if (+i === newIndex || gradeSignature(nextGrade) !== beforeSig[i]) {
        patch[i] = nextGrade;
      }
    });
    return patch;
  }
  function interrupt() {
    epoch++;
    if (analyzer) analyzer.dispose();
    analyzer = null; running = null;
  }
  function drain() {
    if (running || !enabled || !current || !root.SFAnalysis || !root.SFAnalysis.engineForRecord(current) || !root.SFAnalysis.supportsRecord(current)) return;
    var record = current;
    var index = -1, retry = -1, unavailable = 0;
    for (var i = record.moves.length - 1; i >= 0; i--) {
      if (current_(record.grades && record.grades[i], record, i)) continue;
      var attempts = failed[root.SFAnalysis.historyKey(record, i + 1)] || 0;
      if (!attempts) { index = i; break; }
      if (attempts < 2 && retry < 0) retry = i;
      else if (attempts >= 2) unavailable++;
    }
    if (index < 0) index = retry;
    if (index < 0) {
      var incompatible = Object.keys(record.grades || {}).filter(function (i) { return valid(record.grades[i], record, +i) && record.grades[i].unavailable; }).length;
      status(unavailable ? unavailable + (unavailable === 1 ? " move" : " moves") + " could not be graded after retrying. Toggle grading to retry." : incompatible ? "Moves graded; " + incompatible + " unavailable" + (root.SFAnalysis.variantRules(record) ? "." : " in ordinary chess.") : "Moves graded"); return;
    }
    if (!analyzer) analyzer = root.SFAnalysis.createAnalyzer(record);
    var job = { epoch: epoch, id: record.id, index: index, key: root.SFAnalysis.historyKey(record, index + 1) };
    var moveMeta = record.moveMeta && record.moveMeta[index] ? record.moveMeta[index] : null;
    var maia = activeHumanModel() ? root.SFMaiaClient.provider() : null;
    if (maia) humanTried[job.key] = maia.model;
    running = job; status((failed[job.key] ? "Retrying move " : "Grading move ") + (index + 1) + "…");
    analyzer.grade(record, index, {
      specialMoves: specialMoves,
      style: style,
      targetElo: targetElo,
      moveMeta: moveMeta,
      maia: maia
    }).then(async function (grade) {
      if (!enabled || epoch !== job.epoch || !current || current.id !== job.id || root.SFAnalysis.historyKey(current, index + 1) !== job.key) return;
      current.grades = current.grades || {};
      current.grades[index] = grade;
      delete failed[job.key];
      var patch = reclassifyCurrent(index);
      if (!patch[index]) patch[index] = current.grades[index];
      try { await root.SFHistory.updateGrades(current.id, current.revision, patch); }
      catch (_) { status("Grade ready; local saving failed."); }
      if (epoch === job.epoch && current && current.id === job.id && root.SFAnalysis.historyKey(current, index + 1) === job.key) {
        deliver(patch, current, { newIndex: index });
      }
    }).catch(function (error) {
      if (job.epoch !== epoch) return;
      failed[job.key] = (failed[job.key] || 0) + 1;
      if (analyzer) analyzer.dispose();
      analyzer = null;
      if (failed[job.key] >= 2 && root.SFAppHooks && root.SFAppHooks.onGradeError) root.SFAppHooks.onGradeError(error);
    }).then(function () { if (running === job) { running = null; drain(); } });
  }
  function schedule(record) {
    if (!record || !record.id) return;
    if (current && current.id === record.id && current.revision > record.revision) return;
    if (current && current.id !== record.id) { interrupt(); failed = {}; }
    var carried = {};
    if (current && current.id === record.id) {
      record.grades = Object.assign({}, record.grades || {});
      Object.keys(current.grades || {}).forEach(function (i) {
        if (!valid(record.grades[i], record, +i) && valid(current.grades[i], record, +i)) carried[i] = record.grades[i] = current.grades[i];
      });
    }
    current = record;
    var carriedIndices = Object.keys(carried);
    // A newer move can be saved before the previous grade's write completes.
    // Deliver retained grades to that revision too, or the UI stays blank even
    // though drain correctly sees a completed grade in its own copy.
    if (carriedIndices.length) {
      deliver(carried, record, { carried: true });
      root.SFHistory.updateGrades(record.id, record.revision, carried).catch(function () { status("Grade ready; local saving failed."); });
    }
    drain();
  }
  function setOptions(opts) {
    opts = opts || {};
    var changed = false;
    if (opts.style !== undefined) {
      var nextStyle = normalizeStyle(opts.style);
      if (nextStyle !== style) changed = true;
      style = nextStyle;
      rememberStyle(style);
    }
    if (opts.targetElo !== undefined) {
      var nextElo = normalizeTargetElo(opts.targetElo);
      if (nextElo !== targetElo) changed = true;
      targetElo = nextElo;
      rememberTargetElo(targetElo);
    }
    if (opts.specialMoves !== undefined) {
      var nextSpecial = !!opts.specialMoves;
      if (nextSpecial !== specialMoves) {
        specialMoves = nextSpecial;
        try { root.localStorage.setItem("sharpfish-special-grading", specialMoves ? "1" : "0"); } catch (_) {}
        interrupt();
        failed = {};
        drain();
        return { style: style, targetElo: targetElo, specialMoves: specialMoves };
      }
    }
    if (changed && current && current.grades) {
      var patch = reclassifyCurrent(null);
      if (Object.keys(patch).length) {
        deliver(patch, current, { reclassified: true });
        if (root.SFHistory && root.SFHistory.updateGrades) {
          root.SFHistory.updateGrades(current.id, current.revision, patch).catch(function () { status("Grade ready; local saving failed."); });
        }
      }
    }
    return { style: style, targetElo: targetElo, specialMoves: specialMoves };
  }
  var api = {
    init: function (opts) {
      try {
        enabled = root.localStorage.getItem("sharpfish-live-grading") === "1";
        specialMoves = root.localStorage.getItem("sharpfish-special-grading") !== "0";
        style = normalizeStyle(root.localStorage.getItem(STYLE_KEY));
        targetElo = normalizeTargetElo(root.localStorage.getItem(ELO_KEY));
      } catch (_) {}
      if (opts && opts.style !== undefined) style = normalizeStyle(opts.style);
      if (opts && opts.targetElo !== undefined) targetElo = normalizeTargetElo(opts.targetElo);
      var c = maiaClient(); if (enabled && c) c.load();
      return enabled;
    },
    enabled: function () { return enabled; },
    specialMoves: function () { return specialMoves; },
    style: function () { return style; },
    targetElo: function () { return targetElo; },
    options: function () { return { style: style, targetElo: targetElo, specialMoves: specialMoves }; },
    setOptions: setOptions,
    setSpecialMoves: function (value) { specialMoves = !!value; try { root.localStorage.setItem("sharpfish-special-grading", specialMoves ? "1" : "0"); } catch (_) {} interrupt(); failed = {}; drain(); },
    toggle: function (value) {
      enabled = !!value; remember(enabled); failed = {};
      if (!enabled) { interrupt(); status(""); } else { var c = maiaClient(); if (c) c.load(); drain(); }
      return enabled;
    },
    schedule: schedule,
    cancel: function () { interrupt(); current = null; failed = {}; status(""); }
  };
  if (root.SFMaiaClient) {
    var wasReady = false;
    root.SFMaiaClient.onStatus(function (st) {
      var ready = st.enabled && st.state === "ready";
      if (ready && !wasReady) drain(); // upgrade Stockfish-only grades in the background
      wasReady = ready;
    });
  }
  root.SFLive = api;
  root.SFLiveAnalysis = api;
})(typeof self === "object" ? self : window);
