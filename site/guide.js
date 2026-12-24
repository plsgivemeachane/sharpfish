/* Dedicated Move Guide Book page: renders all 36 Sharpfish move grades with
 * exact acquisition criteria, interactive mini-boards, step-through replay,
 * and direct Open-in-Analysis links. */
(function () {
  "use strict";
  var BADGE_ROOT = (window.SHARPFISH_VARIANT || {}).badgePath || "badges/";
  var FILES = "abcdefgh";
  var CATEGORY_GROUPS = [
    { id: "positive",  title: "Special Positive" },
    { id: "trap",      title: "Traps & Chaos" },
    { id: "negative",  title: "Special Negative" },
    { id: "objective", title: "Objective" },
    { id: "context",   title: "Context & Neutral" },
    { id: "clock",     title: "Clock & Premove" }
  ];

  var $ = function (id) { return document.getElementById(id); };
  var filterState = { style: "all", cat: "all", query: "" };

  function isWhite(p) { return !!p && p === p.toUpperCase(); }
  function pieceAsset(p) { return "pieces/" + (isWhite(p) ? "w" : "b") + p.toUpperCase() + ".svg"; }

  function buildExampleSteps(example) {
    var pos0 = SFAnalysis.positionFromFen(example.fen);
    var steps = [{ pos: pos0, move: null, san: null }];
    var cur = pos0;
    (example.moves || []).forEach(function (uci) {
      cur = SFAnalysis.stepPosition(cur, uci);
      steps.push({ pos: cur, move: uci, san: cur.san });
    });
    return steps;
  }

  function sqXY(sq, flipped) {
    var f = FILES.indexOf(sq[0]), r = Number(sq[1]);
    return flipped ? { x: 7 - f, y: r - 1 } : { x: f, y: 8 - r };
  }

  function arrowSvg(from, to, flipped, color) {
    var a = sqXY(from, flipped), b = sqXY(to, flipped);
    var ax = a.x + 0.5, ay = a.y + 0.5, bx = b.x + 0.5, by = b.y + 0.5;
    var pts = [[ax, ay]], dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
    if (dx * dy === 2) pts.push(dy > dx ? [ax, by] : [bx, ay]);
    var lastPt = pts[pts.length - 1], ux = bx - lastPt[0], uy = by - lastPt[1], len = Math.hypot(ux, uy);
    if (!len) return "";
    ux /= len; uy /= len;
    var HEAD = 0.42, HALF = 0.25, baseX = bx - ux * HEAD, baseY = by - uy * HEAD;
    pts.push([baseX + ux * 0.02, baseY + uy * 0.02]);
    var head = [[bx, by], [baseX - uy * HALF, baseY + ux * HALF], [baseX + uy * HALF, baseY - ux * HALF]];
    var str = function (p) { return p.map(function (q) { return q[0].toFixed(3) + "," + q[1].toFixed(3); }).join(" "); };
    return '<g opacity="0.86"><polyline points="' + str(pts) + '" fill="none" stroke="' + color +
      '" stroke-width="0.16" stroke-linejoin="round"/><polygon points="' + str(head) + '" fill="' + color + '"/></g>';
  }

  function analysisUrl(meta, example) {
    var params = new URLSearchParams();
    params.set("fen", example.fen);
    if (example.moves && example.moves.length) params.set("moves", example.moves.join(","));
    var targetPly = Number.isFinite(example.targetIdx) ? example.targetIdx + 1 : (example.moves ? example.moves.length : 0);
    params.set("ply", String(targetPly));
    params.set("title", meta.label + " — " + (example.title || "Example"));
    if (example.moveMeta) params.set("moveMeta", JSON.stringify(example.moveMeta));
    return "analysis.html?" + params.toString();
  }

  function renderMiniBoard(container, steps, stepIdx, flipped, meta, targetStepIdx) {
    var st = steps[stepIdx] || steps[0];
    var pos = st.pos;
    var board = pos.board;
    var lastMove = st.move;
    var nextMove = stepIdx + 1 === targetStepIdx ? steps[targetStepIdx].move : null;
    var checkSq = null;
    if (pos.inCheck) {
      var kChar = pos.turn === "w" ? "K" : "k";
      checkSq = Object.keys(board).find(function (s) { return board[s] === kChar; }) || null;
    }

    container.textContent = "";
    for (var row = 0; row < 8; row++) {
      for (var col = 0; col < 8; col++) {
        var file = flipped ? 7 - col : col;
        var rank = flipped ? row + 1 : 8 - row;
        var sq = FILES[file] + rank;
        var cell = document.createElement("div");
        var isLast = lastMove && (lastMove.slice(0, 2) === sq || lastMove.slice(2, 4) === sq);
        cell.className = "mini-sq " + ((file + rank) % 2 ? "dark" : "light") +
          (isLast ? " last" : "") + (sq === checkSq ? " check" : "");
        cell.dataset.sq = sq;
        var piece = board[sq];
        if (piece) {
          var img = document.createElement("img");
          img.className = "mini-piece";
          img.src = pieceAsset(piece);
          img.alt = "";
          img.draggable = false;
          cell.appendChild(img);
        }
        if (stepIdx === targetStepIdx && lastMove && lastMove.slice(2, 4) === sq) {
          var badge = document.createElement("img");
          badge.className = "mini-badge";
          badge.src = BADGE_ROOT + meta.key + ".png";
          badge.alt = meta.label;
          badge.title = meta.label;
          cell.appendChild(badge);
        }
        container.appendChild(cell);
      }
    }

    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "mini-shapes");
    svg.setAttribute("viewBox", "0 0 8 8");
    svg.setAttribute("aria-hidden", "true");
    if (nextMove) {
      svg.innerHTML = arrowSvg(nextMove.slice(0, 2), nextMove.slice(2, 4), flipped, meta.color || "#34bfd3");
    } else if (lastMove && stepIdx === targetStepIdx) {
      svg.innerHTML = arrowSvg(lastMove.slice(0, 2), lastMove.slice(2, 4), flipped, meta.color || "#34bfd3");
    }
    container.appendChild(svg);
  }

  function buildEntryCard(meta, guide, hashTarget) {
    var card = document.createElement("article");
    card.className = "entry-card" + (hashTarget === meta.key ? " targeted" : "");
    card.id = "grade-" + meta.key;
    card.dataset.gradeKey = meta.key;
    card.style.setProperty("--grade-color", meta.color || "#34bfd3");

    // Left: Detailed explanation & rules
    var info = document.createElement("div");
    info.className = "entry-info";

    var head = document.createElement("div");
    head.className = "entry-head";
    var coin = document.createElement("img");
    coin.className = "entry-coin";
    coin.src = BADGE_ROOT + meta.key + ".png";
    coin.alt = meta.label;
    coin.loading = "lazy";

    var titles = document.createElement("div");
    titles.className = "entry-titles";
    var nameRow = document.createElement("div");
    nameRow.className = "entry-name-row";
    var h3 = document.createElement("h3");
    h3.className = "entry-name";
    h3.textContent = meta.label;
    var stylePill = document.createElement("span");
    stylePill.className = "style-pill style-" + meta.style;
    stylePill.textContent = meta.style.charAt(0).toUpperCase() + meta.style.slice(1);
    nameRow.append(h3, stylePill);

    var shortP = document.createElement("p");
    shortP.className = "entry-short";
    shortP.textContent = meta.shortDesc;
    titles.append(nameRow, shortP);
    head.append(coin, titles);
    info.appendChild(head);

    var acqBox = document.createElement("div");
    acqBox.className = "acquire-box";
    var kicker = document.createElement("span");
    kicker.className = "acquire-kicker";
    kicker.textContent = "How to acquire";
    var acqText = document.createElement("p");
    acqText.className = "acquire-text";
    acqText.textContent = guide.howToAcquire || "";
    acqBox.append(kicker, acqText);
    if (guide.requirements && guide.requirements.length) {
      var reqs = document.createElement("div");
      reqs.className = "req-chips";
      guide.requirements.forEach(function (r) {
        var chip = document.createElement("span");
        chip.className = "req-chip";
        chip.textContent = r;
        reqs.appendChild(chip);
      });
      acqBox.appendChild(reqs);
    }
    info.appendChild(acqBox);

    if (guide.tip) {
      var tipP = document.createElement("p");
      tipP.className = "entry-tip";
      var strong = document.createElement("strong");
      strong.textContent = "Tip: ";
      tipP.append(strong, document.createTextNode(guide.tip));
      info.appendChild(tipP);
    }

    var ex = guide.example;
    if (ex && ex.moveMeta) {
      var firstMeta = ex.moveMeta[ex.targetIdx || 0];
      if (firstMeta) {
        var note = document.createElement("p");
        note.className = "entry-meta-note";
        if (firstMeta.wasPremove) note.textContent = "Live play metadata: queued as a premove.";
        else if (Number.isFinite(firstMeta.movetimeMs)) {
          note.textContent = "Live play metadata: " + (firstMeta.movetimeMs / 1000).toFixed(1) + "s move time" +
            (Number.isFinite(firstMeta.clockRemainingMs) ? ", " + (firstMeta.clockRemainingMs / 1000).toFixed(1) + "s left on clock." : ".");
        }
        if (note.textContent) info.appendChild(note);
      }
    }

    card.appendChild(info);

    // Right: Interactive verified example board
    if (ex && ex.fen) {
      var exCol = document.createElement("div");
      exCol.className = "example-col";

      var exHead = document.createElement("div");
      exHead.className = "example-header";
      var exKicker = document.createElement("span");
      exKicker.className = "example-kicker";
      exKicker.textContent = "Verified Example";
      var exTitle = document.createElement("span");
      exTitle.className = "example-title";
      exTitle.textContent = ex.title || meta.label + " example";
      exHead.append(exKicker, exTitle);
      exCol.appendChild(exHead);

      var steps = buildExampleSteps(ex);
      var targetStepIdx = Number.isFinite(ex.targetIdx) ? ex.targetIdx + 1 : steps.length - 1;
      var moverTurn = steps[Math.max(0, targetStepIdx - 1)].pos.turn;
      var flipped = moverTurn === "b";
      var curStep = targetStepIdx;

      var boardEl = document.createElement("div");
      boardEl.className = "mini-board";
      boardEl.setAttribute("role", "img");
      boardEl.setAttribute("aria-label", meta.label + " example board: " + (ex.title || ""));

      var controls = document.createElement("div");
      controls.className = "example-controls";
      var prevBtn = document.createElement("button");
      prevBtn.type = "button"; prevBtn.className = "btn"; prevBtn.textContent = "◀ Before";
      var stepLbl = document.createElement("span");
      stepLbl.className = "example-step-label";
      var nextBtn = document.createElement("button");
      nextBtn.type = "button"; nextBtn.className = "btn"; nextBtn.textContent = "Play ▶";

      function syncStep() {
        renderMiniBoard(boardEl, steps, curStep, flipped, meta, targetStepIdx);
        prevBtn.disabled = curStep <= 0;
        nextBtn.disabled = curStep >= steps.length - 1;
        prevBtn.textContent = steps.length === 2 ? "◀ Before" : "◀ Prev";
        nextBtn.textContent = steps.length === 2 ? "Play ▶" : "Next ▶";
        var s = steps[curStep];
        stepLbl.textContent = curStep === 0 ? "Before" : (s.san || s.move) + " (" + curStep + "/" + (steps.length - 1) + ")";
      }
      prevBtn.onclick = function () { if (curStep > 0) { curStep--; syncStep(); } };
      nextBtn.onclick = function () { if (curStep < steps.length - 1) { curStep++; syncStep(); } };
      controls.append(prevBtn, stepLbl, nextBtn);

      syncStep();
      exCol.append(boardEl, controls);

      if (ex.caption) {
        var cap = document.createElement("p");
        cap.className = "example-caption";
        cap.textContent = ex.caption;
        exCol.appendChild(cap);
      }

      var actions = document.createElement("div");
      actions.className = "example-actions";
      var openLink = document.createElement("a");
      openLink.className = "btn primary";
      openLink.href = analysisUrl(meta, ex);
      openLink.textContent = "Open in Analysis →";
      var copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "btn";
      copyBtn.textContent = "Copy FEN";
      copyBtn.onclick = function () {
        var fenToCopy = steps[Math.max(0, targetStepIdx - 1)].pos.fen;
        if (navigator.clipboard) navigator.clipboard.writeText(fenToCopy);
        copyBtn.textContent = "Copied!";
        setTimeout(function () { copyBtn.textContent = "Copy FEN"; }, 1200);
      };
      actions.append(openLink, copyBtn);
      exCol.appendChild(actions);

      card.appendChild(exCol);
    }

    return card;
  }

  function render() {
    var root = $("guide-sections");
    if (!root || !window.SFAnalysis || !SFAnalysis.GRADE_META) return;
    var metaMap = SFAnalysis.GRADE_META;
    var guideMap = SFAnalysis.GRADE_GUIDE || {};
    var query = filterState.query.trim().toLowerCase();
    var hashTarget = location.hash && location.hash.indexOf("#grade-") === 0 ? location.hash.slice(7) : null;
    root.textContent = "";
    var shown = 0;

    CATEGORY_GROUPS.forEach(function (group) {
      if (filterState.cat !== "all" && group.id !== filterState.cat) return;
      var entries = SFAnalysis.ALL_LABELS.map(function (k) { return metaMap[k]; }).filter(function (m) {
        if (!m || m.category !== group.id) return false;
        if (filterState.style !== "all" && m.style !== filterState.style) return false;
        if (query) {
          var g = guideMap[m.key] || {};
          var hay = (m.label + " " + m.key + " " + m.shortDesc + " " + (g.howToAcquire || "") + " " +
            (g.requirements || []).join(" ") + " " + (g.tip || "") + " " +
            (g.example && g.example.title || "") + " " + (g.example && g.example.caption || "") + " " + group.title).toLowerCase();
          if (hay.indexOf(query) < 0) return false;
        }
        return true;
      });
      if (!entries.length) return;
      shown += entries.length;

      var sec = document.createElement("section");
      sec.className = "category-section";
      sec.dataset.category = group.id;
      var head = document.createElement("div");
      head.className = "category-head";
      var h2 = document.createElement("h2");
      h2.className = "category-title";
      h2.textContent = group.title;
      var cnt = document.createElement("span");
      cnt.className = "category-count";
      cnt.textContent = entries.length + (entries.length === 1 ? " move" : " moves");
      head.append(h2, cnt);
      sec.appendChild(head);

      var list = document.createElement("div");
      list.className = "entries-list";
      entries.forEach(function (m) {
        list.appendChild(buildEntryCard(m, guideMap[m.key] || {}, hashTarget));
      });
      sec.appendChild(list);
      root.appendChild(sec);
    });

    if (!shown) {
      var empty = document.createElement("p");
      empty.className = "guide-empty";
      empty.textContent = "No move grades match your current search or filter.";
      root.appendChild(empty);
    }
    $("guide-count").textContent = shown + " / " + SFAnalysis.ALL_LABELS.length + " moves";
  }

  $("guide-search").addEventListener("input", function () {
    filterState.query = this.value;
    render();
  });
  document.querySelectorAll(".filter-pill").forEach(function (btn) {
    btn.addEventListener("click", function () {
      filterState.style = this.dataset.style || "all";
      document.querySelectorAll(".filter-pill").forEach(function (b) {
        var on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", String(on));
      });
      render();
    });
  });
  document.querySelectorAll(".cat-pill").forEach(function (btn) {
    btn.addEventListener("click", function () {
      filterState.cat = this.dataset.cat || "all";
      document.querySelectorAll(".cat-pill").forEach(function (b) {
        var on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", String(on));
      });
      render();
    });
  });

  render();
  if (location.hash && location.hash.indexOf("#grade-") === 0) {
    var targetEl = document.getElementById(location.hash.slice(1));
    if (targetEl) targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}());
