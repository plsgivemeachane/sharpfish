/* Profile page: shows and manages the profiles kept by profiles.js. */
(function () {
  "use strict";
  var P = window.SFProfiles, PAGE = 20;
  var $ = function (id) { return document.getElementById(id); };
  var shown = PAGE, saved = {}; // saved: ids of games still in local history
  var armed = null;

  function signed(n) { return n > 0 ? "+" + n : n < 0 ? "−" + -n : "0"; }
  function date(at) { return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); }
  function say(text) {
    $("message").textContent = P.durable() ? text : text + " This browser is not saving site data, so it will be lost when you leave.";
  }
  function row(cells) {
    var tr = document.createElement("tr");
    cells.forEach(function (cell) {
      var td = document.createElement("td");
      if (cell instanceof Node) td.appendChild(cell); else td.textContent = cell;
      tr.appendChild(td);
    });
    return tr;
  }

  // A button that acts on its second press.
  function confirmPress(btn, prompt) {
    if (armed && armed.btn === btn) { disarm(); return true; }
    disarm();
    armed = { btn: btn, label: btn.textContent, timer: setTimeout(disarm, 5000) };
    btn.textContent = prompt;
    return false;
  }
  function disarm() {
    if (!armed) return;
    clearTimeout(armed.timer);
    armed.btn.textContent = armed.label;
    armed = null;
  }

  function renderBots(p) {
    var by = {};
    p.games.forEach(function (g) {
      // Custom opponents share an id, so tell them apart by rating.
      var key = g.bot.id + "|" + g.opponentElo;
      var b = by[key] || (by[key] = { name: g.bot.name, elo: g.opponentElo, w: 0, d: 0, l: 0 });
      b[g.score === 1 ? "w" : g.score === 0 ? "l" : "d"]++;
    });
    $("bot-rows").replaceChildren.apply($("bot-rows"), Object.keys(by).map(function (k) { return by[k]; })
      .sort(function (a, b) { return b.elo - a.elo; }).map(function (b) {
        return row([b.name + " (" + b.elo + ")", b.w, b.d, b.l, Math.round(100 * (b.w + b.d / 2) / (b.w + b.d + b.l)) + "%"]);
      }));
  }

  function renderGames(p) {
    var games = p.games.slice().reverse();
    $("game-rows").replaceChildren.apply($("game-rows"), games.slice(0, shown).map(function (g) {
      var result = document.createElement("span"), reason = document.createElement("span"), link = "";
      result.textContent = (g.score === 1 ? "Won" : g.score === 0 ? "Lost" : "Drew") + " as " + (g.color === "w" ? "White" : "Black") + " ";
      reason.className = "reason";
      reason.textContent = g.reason.replace(/ — .*$/, "");
      result.appendChild(reason);
      if (g.historyId && saved[g.historyId]) {
        link = document.createElement("a");
        link.href = "analysis.html?game=" + encodeURIComponent(g.historyId);
        link.textContent = "Review";
      }
      return row([g.bot.name + " (" + g.opponentElo + ")", g.after + " (" + signed(g.after - g.before) + ")", link, result, date(g.at)]);
    }));
    $("btn-more").hidden = games.length <= shown;
  }

  // One line, one point per game, starting from the rating before the first one shown.
  function renderChart(p) {
    var box = $("chart"), W = box.clientWidth, H = 200, left = 44, right = 12, top = 10, bottom = 24;
    var points = [{ rating: p.games[0].before, label: "Before these games" }].concat(p.games.map(function (g) {
      return { rating: g.after, label: signed(g.after - g.before) + " vs " + g.bot.name + ", " + date(g.at) };
    }));
    var values = points.map(function (q) { return q.rating; });
    var low = Math.min.apply(null, values), high = Math.max.apply(null, values);
    var step = [20, 50, 100, 200, 500, 1000].find(function (s) { return (high - low) / s <= 4; }) || 1000;
    low = Math.floor(low / step) * step; high = Math.max(low + step, Math.ceil(high / step) * step);
    var x = function (i) { return left + (W - left - right) * i / (points.length - 1); };
    var y = function (v) { return top + (H - top - bottom) * (high - v) / (high - low); };
    var svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" tabindex="0" aria-label="Rating went from ' + values[0] + " to " +
      values[values.length - 1] + " over " + p.games.length + (p.games.length === 1 ? " game" : " games") + '. Use the arrow keys to read each game.">';
    for (var v = low; v <= high; v += step)
      svg += '<line class="grid" x1="' + left + '" x2="' + (W - right) + '" y1="' + y(v) + '" y2="' + y(v) + '"/>' +
        '<text x="' + (left - 8) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + v + "</text>";
    svg += '<text x="' + left + '" y="' + (H - 4) + '">' + (p.games.length < P.gamesPlayed(p) ? "Last " + p.games.length + " games" : "Start") + "</text>" +
      '<text x="' + (W - right) + '" y="' + (H - 4) + '" text-anchor="end">Now</text>' +
      '<polyline class="line" points="' + points.map(function (q, i) { return x(i).toFixed(1) + "," + y(q.rating).toFixed(1); }).join(" ") + '"/>' +
      '<line class="cross" y1="' + top + '" y2="' + (H - bottom) + '" visibility="hidden"/><circle class="dot" r="5"/></svg>';
    box.innerHTML = svg + '<div class="chart-tip" hidden><strong></strong><span></span></div>';
    var el = box.querySelector("svg"), cross = box.querySelector(".cross"), dot = box.querySelector(".dot"), tip = box.querySelector(".chart-tip");
    var at = points.length - 1;
    function mark(i) {
      at = i;
      dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(points[i].rating));
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i));
    }
    function show(i) {
      mark(Math.max(0, Math.min(points.length - 1, i)));
      cross.setAttribute("visibility", "visible");
      tip.firstChild.textContent = points[at].rating;
      tip.lastChild.textContent = points[at].label;
      tip.hidden = false;
      tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, x(at) - tip.offsetWidth / 2)) + "px";
    }
    function hide() { mark(points.length - 1); cross.setAttribute("visibility", "hidden"); tip.hidden = true; }
    mark(at);
    el.onpointermove = el.onpointerdown = function (e) {
      show(Math.round((e.clientX - el.getBoundingClientRect().left - left) / (W - left - right) * (points.length - 1)));
    };
    el.onpointerleave = el.onblur = hide;
    el.onkeydown = function (e) {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      show(at + (e.key === "ArrowLeft" ? -1 : 1));
    };
  }

  function render() {
    disarm();
    var p = P.active(), all = P.list();
    ["overview", "manage"].forEach(function (id) { $(id).hidden = !p; });
    ["chart-card", "bots-card", "games-card"].forEach(function (id) { $(id).hidden = !p || !p.games.length; });
    $("runs-card").hidden = !p || !p.pastRuns.length;
    document.title = (p ? p.name : "Your profile") + " — Sharpfish";
    if (!p) return;
    $("profile-name").textContent = p.name;
    $("profile-rating").textContent = p.rating;
    var played = P.gamesPlayed(p);
    $("profile-settling").textContent = played < 10 ? "still settling, " + played + " of 10 games" : "";
    $("switch-field").hidden = all.length < 2;
    $("profile-select").replaceChildren.apply($("profile-select"), all.map(function (x) {
      return new Option(x.name + " (" + x.rating + ")", x.id, false, x.id === p.id);
    }));
    $("stat-games").textContent = played;
    $("stat-record").textContent = p.wins + " / " + p.draws + " / " + p.losses;
    $("stat-peak").textContent = p.peak;
    $("stat-start").textContent = p.startRating;
    $("play-link").textContent = p.pending ? "Resume your ranked game" : "Play a ranked game";
    $("rename-input").value = p.name;
    $("reset-input").value = p.startRating;
    if (p.games.length) { renderChart(p); renderBots(p); renderGames(p); }
    $("run-rows").replaceChildren.apply($("run-rows"), p.pastRuns.map(function (r) {
      return row([date(r.endedAt), r.startRating, r.rating, r.peak, r.wins + " / " + r.draws + " / " + r.losses]);
    }));
  }

  $("profile-select").onchange = function () { P.select(this.value); shown = PAGE; say(""); render(); };
  $("btn-more").onclick = function () { shown += PAGE; renderGames(P.active()); };
  $("create-level").onchange = function () {
    $("create-rating").hidden = $("create-rating-label").hidden = this.value !== "custom";
  };
  $("create-form").onsubmit = function (e) {
    e.preventDefault();
    var level = $("create-level").value;
    var p = P.create($("create-name").value, level === "custom" ? $("create-rating").value : level);
    if (!p) { say("Enter a name and a whole-number rating from " + P.RATING_MIN + " to " + P.RATING_MAX + "."); return; }
    this.reset(); $("create-level").onchange();
    shown = PAGE;
    render(); say("Profile created.");
    window.scrollTo(0, 0);
  };
  $("rename-form").onsubmit = function (e) {
    e.preventDefault();
    var done = P.rename(P.active().id, $("rename-input").value);
    render(); say(done ? "Name saved." : "Enter a name.");
  };
  $("reset-form").onsubmit = function (e) {
    e.preventDefault();
    var p = P.active(), rating = P.validRating($("reset-input").value);
    if (rating === null) { say("Enter a whole-number rating from " + P.RATING_MIN + " to " + P.RATING_MAX + "."); return; }
    if (!confirmPress($("btn-reset"), "Confirm reset")) {
      say("Press again to reset to " + rating + "." + (p.pending ? " Your unfinished game won't count." : ""));
      return;
    }
    P.reset(p.id, rating);
    shown = PAGE;
    render(); say("Rating reset to " + rating + ".");
  };
  $("btn-delete").onclick = function () {
    var p = P.active();
    if (!confirmPress(this, "Confirm delete")) { say("Press again to delete " + p.name + ". This can't be undone."); return; }
    P.remove(p.id);
    render(); say("Profile deleted.");
  };
  window.addEventListener("storage", function (e) { if (e.key === P.KEY) render(); });
  var width = 0;
  window.addEventListener("resize", function () {
    var p = P.active();
    if (p && p.games.length && $("chart").clientWidth !== width) { width = $("chart").clientWidth; renderChart(p); }
  });

  render();
  if (!P.durable()) say("");
  if (window.SFHistory) SFHistory.list().then(function (rows) {
    rows.forEach(function (r) { saved[r.id] = true; });
    var p = P.active();
    if (p && p.games.length) renderGames(p);
  });
})();
