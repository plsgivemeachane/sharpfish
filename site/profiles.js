/* Local player profiles and the Elo they earn in ranked games against bots.
   Everything stays in this browser. Bot ratings are the engine-scale estimates
   in bots.js, so a profile's rating is on that scale too (not Chess.com/FIDE). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(globalThis);
  else root.SFProfiles = factory(root);
})(typeof self === "object" ? self : globalThis, function (root) {
  "use strict";
  var KEY = "sharpfish.profiles.v1";
  var RATING_MIN = 100, RATING_MAX = 3200, MAX_NAME = 24;
  var MATCH_RANGE = 200, MATCH_MIN = 3;
  var GAME_LIMIT = 500, RUN_LIMIT = 100; // totals are counted separately, so trimming loses no stats
  var memory = null; // used when the browser blocks or has no room for storage

  // ---------------------------------------------------------------- Rating
  function expectedScore(rating, opponent) {
    return 1 / (1 + Math.pow(10, (opponent - rating) / 400));
  }
  // Move fast while the rating is still a guess, then settle down.
  function kFactor(games) { return games < 10 ? 60 : games < 30 ? 40 : 20; }
  function clampRating(value) { return Math.max(RATING_MIN, Math.min(RATING_MAX, Math.round(value))); }
  function ratingAfter(rating, opponent, score, games) {
    return clampRating(rating + kFactor(games) * (score - expectedScore(rating, opponent)));
  }
  function gamesPlayed(p) { return p.wins + p.draws + p.losses; }
  // A random opponent within MATCH_RANGE of the rating, or one of the closest few
  // where the roster is thin. Not the same one twice in a row.
  function match(rating, bots, lastId) {
    var near = bots.filter(function (b) { return Number.isFinite(b.elo); }).sort(function (a, b) {
      return Math.abs(a.elo - rating) - Math.abs(b.elo - rating);
    }).filter(function (b, i) { return i < MATCH_MIN || Math.abs(b.elo - rating) <= MATCH_RANGE; })
      .filter(function (b) { return b.id !== lastId; });
    return near[Math.floor(Math.random() * near.length)];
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
      var before = p.rating, after = ratingAfter(before, g.opponentElo, score, gamesPlayed(p));
      var entry = { id: gameId, at: Date.now(), historyId: g.historyId || null, bot: g.bot, opponentElo: g.opponentElo,
        color: g.color, score: score, reason: String(reason || ""), moves: (g.moves || []).length,
        before: before, after: after };
      p.rating = after;
      p.peak = Math.max(p.peak, after);
      p[score === 1 ? "wins" : score === 0 ? "losses" : "draws"]++;
      p.games.push(entry);
      if (p.games.length > GAME_LIMIT) p.games.splice(0, p.games.length - GAME_LIMIT);
      p.pending = null;
      return entry;
    });
  }

  return { KEY: KEY, RATING_MIN: RATING_MIN, RATING_MAX: RATING_MAX, MAX_NAME: MAX_NAME, GAME_LIMIT: GAME_LIMIT,
    expectedScore: expectedScore, kFactor: kFactor, ratingAfter: ratingAfter, match: match, MATCH_RANGE: MATCH_RANGE,
    gamesPlayed: gamesPlayed, cleanName: cleanName, validRating: validRating, newId: newId, durable: durable,
    create: create, list: list, get: get, active: active, select: select, rename: rename, remove: remove, reset: reset,
    begin: begin, progress: progress, discard: discard, settle: settle };
});
