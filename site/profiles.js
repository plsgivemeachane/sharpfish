/* Local player profiles and the Glicko-2 rating they earn in ranked games against bots.
   Everything stays in this browser. Bot ratings are the engine-scale estimates
   in bots.js, so a profile's rating is on that scale too (not Chess.com/FIDE). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(globalThis);
  else root.SFProfiles = factory(root);
})(typeof self === "object" ? self : globalThis, function (root) {
  "use strict";
  var KEY = "sharpfish.profiles.v1";
  var RATING_MIN = 100, RATING_MAX = 3200, MAX_NAME = 24;
  var MATCH_RANGE = 200, MATCH_STEP = 50;
  var SCALE = 400 / Math.LN10; // rating points per Glicko-2 unit
  var TAU = 0.5, VOLATILITY_START = 0.06;
  // The floor keeps an even game worth about 10 points, so progress always shows.
  var DEVIATION_START = 250, DEVIATION_MIN = 60, SETTLED = 110;
  // Scaled so a settled rating (60) is unsettled again (110) after a year away.
  var DAY = 86400000, PERIODS_PER_DAY = 0.21436;
  var GAME_LIMIT = 500, RUN_LIMIT = 100; // totals are counted separately, so trimming loses no stats
  var memory = null; // used when the browser blocks or has no room for storage

  // ---------------------------------------------------------------- Rating
  function clampRating(value) { return Math.max(RATING_MIN, Math.min(RATING_MAX, Math.round(value))); }
  // Glicko-2 (glicko.net/glicko/glicko2.pdf). Besides the rating, a player has a
  // deviation (how unsure the rating is) and a volatility (how erratic results are).
  // results: [{ rating, deviation, score }]; periods: rating periods since the last update.
  function glicko2(player, results, periods) {
    var phi = player.deviation / SCALE, sigma = player.volatility, a = Math.log(sigma * sigma);
    var inverseV = 0, sum = 0;
    results.forEach(function (r) {
      var other = (r.deviation || 0) / SCALE;
      var g = 1 / Math.sqrt(1 + 3 * other * other / (Math.PI * Math.PI));
      var expected = 1 / (1 + Math.exp(-g * (player.rating - r.rating) / SCALE));
      inverseV += g * g * expected * (1 - expected);
      sum += g * (r.score - expected);
    });
    var v = 1 / inverseV, delta = v * sum;
    function f(x) {
      var e = Math.exp(x), d = phi * phi + v + e;
      return e * (delta * delta - d) / (2 * d * d) - (x - a) / (TAU * TAU);
    }
    var A = a, B, n = 1;
    if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
    else { while (f(a - n * TAU) < 0) n++; B = a - n * TAU; }
    var fA = f(A), fB = f(B);
    while (Math.abs(B - A) > 1e-6) {
      var C = A + (A - B) * fA / (fB - fA), fC = f(C);
      if (fC * fB <= 0) { A = B; fA = fB; } else fA /= 2;
      B = C; fB = fC;
    }
    sigma = Math.exp(A / 2);
    var after = 1 / Math.sqrt(1 / (phi * phi + sigma * sigma * periods) + inverseV);
    return { rating: player.rating + SCALE * after * after * sum, deviation: SCALE * after, volatility: sigma };
  }
  function periodsSince(at, now) { return Math.max(0, now - at) / DAY * PERIODS_PER_DAY; }
  function limitDeviation(value) { return Math.max(DEVIATION_MIN, Math.min(DEVIATION_START, value)); }
  // One ranked game. The bots never change, so their ratings are taken as exact.
  function rateGame(player, opponent, score, now) {
    var next = glicko2(player, [{ rating: opponent, score: score }], periodsSince(player.ratedAt, now));
    return { rating: clampRating(next.rating), deviation: limitDeviation(next.deviation), volatility: next.volatility, ratedAt: now };
  }
  // The deviation right now: it grows while you are away.
  function deviation(p, now) {
    var phi = p.deviation / SCALE;
    return limitDeviation(SCALE * Math.sqrt(phi * phi +
      p.volatility * p.volatility * periodsSince(p.ratedAt, now === undefined ? Date.now() : now)));
  }
  // The rating is probably (95%) between these two.
  function likelyRange(p, now) {
    var spread = 2 * deviation(p, now);
    return [clampRating(p.rating - spread), clampRating(p.rating + spread)];
  }
  function settling(p, now) { return deviation(p, now) > SETTLED; }
  function unsure(at) { return { deviation: DEVIATION_START, volatility: VOLATILITY_START, ratedAt: at }; }
  // Profiles from before Glicko-2 keep their rating; their games tell how sure it is.
  function upgrade(p) {
    if ([p.deviation, p.volatility, p.ratedAt].every(Number.isFinite)) return;
    var state = unsure(p.runStartedAt || p.createdAt || Date.now());
    p.games.forEach(function (g) {
      state.rating = g.before;
      state = rateGame(state, g.opponentElo, g.score, g.at);
    });
    p.deviation = state.deviation; p.volatility = state.volatility; p.ratedAt = state.ratedAt;
  }
  function gamesPlayed(p) { return p.wins + p.draws + p.losses; }
  // A random opponent rating within MATCH_RANGE, on the 50-point grid the bots are
  // calibrated on. low..high is the measured range; it always overlaps, because
  // ratings stop at RATING_MIN and RATING_MAX.
  function matchElo(rating, low, high) {
    var first = Math.ceil(Math.max(low, rating - MATCH_RANGE) / MATCH_STEP);
    var last = Math.floor(Math.min(high, rating + MATCH_RANGE) / MATCH_STEP);
    return MATCH_STEP * (first + Math.floor(Math.random() * (last - first + 1)));
  }

  // ---------------------------------------------------------------- Storage
  function empty() { return { version: 1, active: null, profiles: [] }; }
  function usable(p) {
    return p && typeof p.id === "string" && typeof p.name === "string" && Array.isArray(p.games) &&
      Array.isArray(p.pastRuns) && ["rating", "startRating", "peak", "wins", "draws", "losses"]
      .every(function (k) { return Number.isFinite(p[k]); });
  }
  function load() {
    if (memory) return JSON.parse(memory);
    var raw = null;
    try { raw = root.localStorage.getItem(KEY); } catch (_) {}
    if (!raw) return empty();
    try {
      var data = JSON.parse(raw);
      if (!Array.isArray(data.profiles) || !data.profiles.every(usable)) throw new Error("Unreadable profiles");
      data.profiles.forEach(upgrade);
      if (!data.profiles.some(function (p) { return p.id === data.active; }))
        data.active = data.profiles.length ? data.profiles[0].id : null;
      return data;
    } catch (_) {
      // Keep the unreadable copy: the next save would overwrite it.
      try { root.localStorage.setItem(KEY + ".unreadable", raw); } catch (_) {}
      return empty();
    }
  }
  function save(data) {
    var raw = JSON.stringify(data);
    try { root.localStorage.setItem(KEY, raw); memory = null; }
    catch (_) { memory = raw; }
  }
  function durable() { return memory === null; }
  // Always read the latest copy first, so two tabs do not undo each other.
  function change(id, edit) {
    var data = load(), p = data.profiles.find(function (x) { return x.id === id; });
    if (!p) return null;
    var result = edit(p, data);
    if (result) save(data);
    return result;
  }
  function newId(prefix) {
    return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }

  // ---------------------------------------------------------------- Profiles
  function cleanName(value) {
    var name = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    return Array.from(name).slice(0, MAX_NAME).join("");
  }
  function validRating(value) {
    var text = String(value == null ? "" : value).trim(), n = Number(text);
    return text && Number.isInteger(n) && n >= RATING_MIN && n <= RATING_MAX ? n : null;
  }
  function startRun(p, rating) {
    p.rating = p.startRating = p.peak = rating;
    p.wins = p.draws = p.losses = 0;
    p.games = []; p.pending = null; p.runStartedAt = Date.now();
    Object.assign(p, unsure(p.runStartedAt));
  }
  function create(name, rating) {
    name = cleanName(name); rating = validRating(rating);
    if (!name || rating === null) return null;
    var data = load(), p = { id: newId("profile"), name: name, createdAt: Date.now(), pastRuns: [] };
    startRun(p, rating);
    data.profiles.push(p); data.active = p.id;
    save(data);
    return p;
  }
  function list() { return load().profiles; }
  function get(id) { return list().find(function (p) { return p.id === id; }) || null; }
  function active() { var data = load(); return data.profiles.find(function (p) { return p.id === data.active; }) || null; }
  function select(id) { return change(id, function (p, data) { data.active = id; return p; }); }
  function rename(id, name) {
    name = cleanName(name);
    return name ? change(id, function (p) { p.name = name; return p; }) : null;
  }
  function remove(id) {
    return change(id, function (p, data) {
      data.profiles = data.profiles.filter(function (x) { return x.id !== id; });
      if (data.active === id) data.active = data.profiles.length ? data.profiles[0].id : null;
      return p;
    });
  }
  // Start over at any rating. The finished run is kept as one summary line;
  // an unfinished ranked game is dropped without counting.
  function reset(id, rating) {
    rating = validRating(rating);
    if (rating === null) return null;
    return change(id, function (p) {
      if (gamesPlayed(p)) {
        p.pastRuns.unshift({ startedAt: p.runStartedAt, endedAt: Date.now(), startRating: p.startRating,
          rating: p.rating, peak: p.peak, wins: p.wins, draws: p.draws, losses: p.losses });
        p.pastRuns.length = Math.min(p.pastRuns.length, RUN_LIMIT);
      }
      startRun(p, rating);
      return p;
    });
  }

  // ---------------------------------------------------------------- Ranked games
  // A game is held as `pending` from the player's first move until it is
  // settled, so reloading resumes it instead of escaping the result.
  function begin(id, pending) {
    return change(id, function (p) {
      if (p.pending || !pending.id || !Number.isFinite(pending.opponentElo)) return null;
      p.pending = Object.assign({ startedAt: Date.now() }, pending);
      return p.pending;
    });
  }
  function progress(id, gameId, patch) {
    return change(id, function (p) {
      if (!p.pending || p.pending.id !== gameId) return null;
      Object.assign(p.pending, patch, { id: gameId });
      return p.pending;
    });
  }
  function discard(id, gameId) {
    return change(id, function (p) {
      if (!p.pending || p.pending.id !== gameId) return null;
      p.pending = null;
      return p;
    });
  }
  // Null when this game is no longer pending (already counted, reset or deleted).
  function settle(id, gameId, score, reason) {
    if (score !== 0 && score !== 0.5 && score !== 1) return null;
    return change(id, function (p) {
      var g = p.pending;
      if (!g || g.id !== gameId) return null;
      var now = Date.now(), before = p.rating, next = rateGame(p, g.opponentElo, score, now), after = next.rating;
      var entry = { id: gameId, at: now, historyId: g.historyId || null, bot: g.bot, opponentElo: g.opponentElo,
        color: g.color, score: score, reason: String(reason || ""), moves: (g.moves || []).length,
        before: before, after: after };
      Object.assign(p, next);
      p.peak = Math.max(p.peak, after);
      p[score === 1 ? "wins" : score === 0 ? "losses" : "draws"]++;
      p.games.push(entry);
      if (p.games.length > GAME_LIMIT) p.games.splice(0, p.games.length - GAME_LIMIT);
      p.pending = null;
      return entry;
    });
  }

  return { KEY: KEY, RATING_MIN: RATING_MIN, RATING_MAX: RATING_MAX, MAX_NAME: MAX_NAME, GAME_LIMIT: GAME_LIMIT,
    glicko2: glicko2, rateGame: rateGame, deviation: deviation, likelyRange: likelyRange, settling: settling, matchElo: matchElo,
    gamesPlayed: gamesPlayed, cleanName: cleanName, validRating: validRating, newId: newId, durable: durable,
    create: create, list: list, get: get, active: active, select: select, rename: rename, remove: remove, reset: reset,
    begin: begin, progress: progress, discard: discard, settle: settle };
});
