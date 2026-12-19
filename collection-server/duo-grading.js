"use strict";

// Installed only after joining a room. Leaving Duo reloads the solo page.
window.installDuoGrading = function (variant) {
  var live = window.SFLive;
  var policy = { style: "spicy", targetElo: "engine", specialMoves: variant !== "atomic" };
  var offset = 0, failed = 0, evidence = {};
  live.cancel();
  // Variant play pages normally schedule a local search after each history save.
  live.schedule = function () {};
  live.specialMoves = function () { return policy.specialMoves; };
  if (live.options) {
    live.options = function () { return Object.assign({}, policy); };
    live.style = function () { return policy.style; };
    live.targetElo = function () { return policy.targetElo; };
  }
  function syncPolicy() {
    var special = $("chk-special-grades");
    special.checked = policy.specialMoves;
    special.disabled = true;
    if ($("live-grading-style")) {
      $("live-grading-style").value = policy.style;
      $("live-grading-style").disabled = true;
      $("live-target-elo").value = policy.targetElo;
      $("live-target-elo").disabled = true;
    }
  }
  syncPolicy();
  window.addEventListener("storage", syncPolicy);
  window.addEventListener("pageshow", syncPolicy);

  function publish(record, patch, latest) {
    if (SFAnalysis.reclassifyGame) {
      // Resolve multi-move badges from shared evidence before local clock badges.
      patch = SFAnalysis.reclassifyGame(record, evidence, policy);
      Object.keys(patch).forEach(function (key) {
        var meta = record.moveMeta && record.moveMeta[key];
        if (!meta) return;
        var local = SFAnalysis.reclassifyMove(evidence[key], record, +key,
          Object.assign({ moveMeta: meta }, policy));
        if (["bullet_reflex", "premonition", "think_tank"].includes(local.key)) patch[key] = local;
      });
    }
    if (SFAppHooks.setGrades) {
      SFAppHooks.setGrades(patch, record.id, record.revision, { newIndex: latest });
    } else {
      Object.keys(patch).forEach(function (key) {
        SFAppHooks.setGrade(+key, patch[key], record.id, record.revision);
      });
    }
    SFHistory.updateGrades(record.id, record.revision, patch).catch(function () {
      SFAppHooks.onGradeStatus("Server grades ready. Local saving failed.");
    });
  }

  return {
    reset: function () {
      offset = failed = 0;
      evidence = {};
      SFAppHooks.onGradeStatus("");
    },
    cursor: function (round) {
      return live.enabled() && offset < game.moves.length ? round + ":" + offset : null;
    },
    receive: function (batch) {
      if (!live.enabled() || !batch || batch.offset !== offset) return;
      var record = historyRecord(), patch = {}, latest = -1;
      if (!record) return;
      for (var item of batch.items) {
        var index = item[0], grade = item[1];
        if (index >= record.moves.length) break;
        offset++;
        if (!grade || !SFAnalysis.isValidGrade(grade, record, index, window.STOCK_ENGINE_FILE, policy.specialMoves)) {
          failed++;
          continue;
        }
        evidence[index] = patch[index] = grade;
        latest = Math.max(index, latest);
      }
      if (latest >= 0) publish(record, patch, latest);
      SFAppHooks.onGradeStatus(offset < record.moves.length ?
        "Server grading · " + offset + "/" + record.moves.length :
        failed ? "Server could not grade " + failed + " move(s)." : "Moves graded by server");
    }
  };
};
