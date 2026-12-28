#!/usr/bin/env node
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const store = new Map();
let full = false;
globalThis.localStorage = {
  getItem: k => store.has(k) ? store.get(k) : null,
  setItem: (k, v) => { if (full) throw new Error("quota"); store.set(k, String(v)); }
};
const P = require(path.resolve(__dirname, "../site/profiles.js"));
const { BOT_CALIBRATION } = require(path.resolve(__dirname, "../site/bots.js"));
const game = (id, elo) => ({ id, opponentElo: elo, bot: { id: "martin", name: "Martin" }, color: "w", moves: ["e2e4"] });
const play = (p, id, elo, score) => { assert(P.begin(p.id, game(id, elo))); return P.settle(p.id, id, score, "test"); };

// Glicko-2: the worked example in Glickman's paper.
const near = (actual, wanted, within) => assert(Math.abs(actual - wanted) <= within, `${actual} is not ${wanted}`);
const paper = P.glicko2({ rating: 1500, deviation: 200, volatility: 0.06 },
  [[1400, 30, 1], [1550, 100, 0], [1700, 300, 0]].map(([rating, deviation, score]) => ({ rating, deviation, score })), 1);
near(paper.rating, 1464.06, 0.02); near(paper.deviation, 151.52, 0.01); near(paper.volatility, 0.05999, 0.00001);

// Single games: symmetric when even, upsets pay more, hopeless wins pay nothing.
const DAY = 86400000;
const player = (rating, deviation) => ({ rating, deviation, volatility: 0.06, ratedAt: 0 });
const change = (rating, deviation, elo, score, now = 0) => P.rateGame(player(rating, deviation), elo, score, now).rating - rating;
assert.equal(change(1200, 60, 1200, 1), 10);
assert.equal(change(1200, 60, 1200, 0), -10);
assert.equal(change(1200, 60, 1200, 0.5), 0);
assert(change(1200, 60, 1400, 1) > change(1200, 60, 1200, 1));
assert(change(1200, 250, 1200, 1) > 100, "unsure ratings move fast");
assert.equal(change(2500, 60, 250, 1), 0);
assert.equal(P.rateGame(player(P.RATING_MIN, 250), 250, 0, 0).rating, P.RATING_MIN, "rating floor");

// Certainty: grows with play, fades with time away, and stays within its limits.
let steady = player(1200, 250), settledAfter = 0;
for (let i = 1; i <= 60; i++) {
  steady = P.rateGame(steady, 1200, i % 2, 0);
  if (!settledAfter && !P.settling(steady, 0)) settledAfter = i;
}
assert(settledAfter >= 6 && settledAfter <= 12, "settles after " + settledAfter);
assert.equal(steady.deviation, 60);
near(P.deviation(player(1200, 60), 365 * DAY), 110, 1);
assert.equal(P.deviation(player(1200, 60), -DAY), 60, "a clock set back changes nothing");
assert.equal(P.deviation(player(1200, 60), 1e6 * DAY), 250);
assert(change(1200, 60, 1200, 1, 365 * DAY) > 20, "a break makes the rating move faster");
assert.deepEqual(P.likelyRange(player(1200, 60), 0), [1080, 1320]);
for (const start of [100, 800, 3200]) for (const score of [0, 1]) { // long streaks stay finite
  let s = player(start, 250);
  for (let i = 0; i < 300; i++) s = P.rateGame(s, P.matchElo(s.rating, 250, 3100), score, i * DAY);
  assert(s.rating >= P.RATING_MIN && s.rating <= P.RATING_MAX && s.deviation >= 60 && s.deviation <= 250 && s.volatility > 0 && s.volatility < 1, JSON.stringify(s));
}

// Matchmaking: every step in range comes up and nothing outside the measured range.
const drawn = rating => [...new Set(Array.from({ length: 3000 }, () => P.matchElo(rating, ...BOT_CALIBRATION.supportedRange)))].sort((a, b) => a - b);
assert.deepEqual(drawn(800), [600, 650, 700, 750, 800, 850, 900, 950, 1000]);
assert.deepEqual(drawn(823), [650, 700, 750, 800, 850, 900, 950, 1000]);
assert.deepEqual(drawn(P.RATING_MIN), [250, 300]);
assert.deepEqual(drawn(P.RATING_MAX), [3000, 3050, 3100]);

// Profiles and validation.
assert.equal(P.active(), null);
assert.equal(P.create("  ", 800), null);
assert.equal(P.create("A", 99), null);
assert.equal(P.create("A", "80.5"), null);
const a = P.create("  Ann   Lee ", "800");
assert.equal(a.name, "Ann Lee");
const b = P.create("Bo", 1500);
assert.equal(P.active().id, b.id);
P.select(a.id);
assert.equal(P.active().id, a.id);

// One pending game, settled exactly once, by Glicko-2.
const expected = change(800, 250, 800, 1);
assert(P.begin(a.id, game("g1", 800)));
assert.equal(P.begin(a.id, game("other", 800)), null);
assert.equal(P.progress(a.id, "other", { moves: [] }), null);
assert(P.progress(a.id, "g1", { moves: ["e2e4", "e7e5"] }));
const first = P.settle(a.id, "g1", 1, "Checkmate");
assert.equal(first.after - first.before, expected);
assert.equal(first.moves, 2);
assert.equal(P.settle(a.id, "g1", 1, "Checkmate"), null);
assert.equal(P.get(a.id).wins, 1);
assert(P.get(a.id).deviation < 250);
assert.equal(P.get(b.id).rating, 1500, "profiles are independent");

// Reset archives the run, drops an unfinished game, and starts clean.
P.begin(a.id, game("g2", 800));
assert.equal(P.reset(a.id, "nope"), null);
const reset = P.reset(a.id, 1000);
assert.deepEqual([reset.rating, reset.peak, reset.wins, reset.games.length, reset.pending], [1000, 1000, 0, 0, null]);
assert.equal(reset.deviation, 250, "a reset rating is a guess again");
assert.equal(reset.pastRuns[0].rating, first.after);
assert.equal(P.settle(a.id, "g2", 0, "late"), null, "a dropped game cannot count later");
P.reset(a.id, 900);
assert.equal(P.get(a.id).pastRuns.length, 1, "an empty run is not archived");

// A profile saved before Glicko-2 keeps its rating and record.
play(a, "old1", 900, 1); play(a, "old2", 900, 0);
const modern = P.get(a.id), old = JSON.parse(store.get(P.KEY));
for (const p of old.profiles) { delete p.deviation; delete p.volatility; delete p.ratedAt; }
store.set(P.KEY, JSON.stringify(old));
const upgraded = P.get(a.id);
assert.deepEqual([upgraded.rating, upgraded.wins, upgraded.losses], [modern.rating, 1, 1]);
near(upgraded.deviation, modern.deviation, 0.5);
assert.equal(P.get(b.id).deviation, 250, "no games: still a guess");
P.reset(a.id, 900);

// Long practice: the log is bounded but totals are not.
for (let i = 0; i < P.GAME_LIMIT + 5; i++) play(a, "n" + i, 900, i % 2);
assert.equal(P.get(a.id).games.length, P.GAME_LIMIT);
assert.equal(P.gamesPlayed(P.get(a.id)), P.GAME_LIMIT + 5);
assert(store.get(P.KEY).length < 250000);

P.remove(a.id);
assert.equal(P.active().id, b.id);

// Storage failures keep the session working, and damage is not overwritten.
full = true;
assert(play(b, "q1", 1500, 1));
assert.equal(P.durable(), false);
assert.equal(P.get(b.id).wins, 1);
full = false;
P.rename(b.id, "Bob");
assert.equal(P.durable(), true);
store.set(P.KEY, "{broken");
assert.deepEqual(P.list(), []);
assert.equal(store.get(P.KEY + ".unreadable"), "{broken");
console.log("profiles: ok");
