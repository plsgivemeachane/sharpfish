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
const { BOT_GROUPS } = require(path.resolve(__dirname, "../site/bots.js"));
const bots = BOT_GROUPS.flatMap(g => g.bots);
const game = (id, elo) => ({ id, opponentElo: elo, bot: { id: "martin", name: "Martin" }, color: "w", moves: ["e2e4"] });
const play = (p, id, elo, score) => { assert(P.begin(p.id, game(id, elo))); return P.settle(p.id, id, score, "test"); };

// Elo: even games are symmetric, upsets pay more, hopeless wins pay nothing.
assert.equal(P.expectedScore(1200, 1200), 0.5);
assert(Math.abs(P.expectedScore(1200, 1600) - 1 / 11) < 1e-12);
assert.equal(P.ratingAfter(1200, 1200, 1, 0), 1230);
assert.equal(P.ratingAfter(1200, 1200, 0, 10), 1180);
assert.equal(P.ratingAfter(1200, 1200, 0.5, 50), 1200);
assert(P.ratingAfter(1200, 1600, 1, 50) > P.ratingAfter(1200, 1200, 1, 50));
assert.equal(P.ratingAfter(2500, 250, 1, 50), 2500);
assert.equal(P.ratingAfter(P.RATING_MIN, 250, 0, 0), P.RATING_MIN, "rating floor");

// Matchmaking: every bot in range comes up, none outside it, never one twice in a row.
const drawn = (rating, last) => new Set(Array.from({ length: 2000 }, () => P.match(rating, bots, last).id));
assert.deepEqual([...drawn(800)].sort(), ["juno", "milo", "sunny", "tobi"]);
assert.deepEqual([...drawn(800, "juno")].sort(), ["milo", "sunny", "tobi"]);
assert.deepEqual([...drawn(100)].sort(), ["martin", "noodle", "pebble"], "thin roster: the closest three");
assert.deepEqual([...drawn(3200)].sort(), ["dario", "mei", "sasha"], "Full strength is never drawn");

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

// One pending game, settled exactly once, by the Elo formula.
const expected = P.ratingAfter(800, 800, 1, 0) - 800;
assert(P.begin(a.id, game("g1", 800)));
assert.equal(P.begin(a.id, game("other", 800)), null);
assert.equal(P.progress(a.id, "other", { moves: [] }), null);
assert(P.progress(a.id, "g1", { moves: ["e2e4", "e7e5"] }));
const first = P.settle(a.id, "g1", 1, "Checkmate");
assert.equal(first.after - first.before, expected);
assert.equal(first.moves, 2);
assert.equal(P.settle(a.id, "g1", 1, "Checkmate"), null);
assert.equal(P.get(a.id).wins, 1);
assert.equal(P.get(b.id).rating, 1500, "profiles are independent");

// Reset archives the run, drops an unfinished game, and starts clean.
P.begin(a.id, game("g2", 800));
assert.equal(P.reset(a.id, "nope"), null);
const reset = P.reset(a.id, 1000);
assert.deepEqual([reset.rating, reset.peak, reset.wins, reset.games.length, reset.pending], [1000, 1000, 0, 0, null]);
assert.equal(reset.pastRuns[0].rating, first.after);
assert.equal(P.settle(a.id, "g2", 0, "late"), null, "a dropped game cannot count later");
P.reset(a.id, 900);
assert.equal(P.get(a.id).pastRuns.length, 1, "an empty run is not archived");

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
