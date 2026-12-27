/* ExoChess (exotic chess) rules: ordinary chess plus moves bought with tokens.
 * The files and the published slug keep the variant's first name, "llm".
 *
 * Shared by the play page, Duo and the Node grader, so all three agree on the
 * legal moves. Stock Stockfish only ever sees the ordinary six-field FEN this
 * module produces. Every position stays loadable there: one king per side, no
 * pawns on the first or last rank, and castling rights only where the king
 * and rook still stand on their home squares.
 *
 * Move encoding (keeps squares at [0,2) and [2,4) for the rest of the site):
 *   e2e4, e7e8q        ordinary chess
 *   a1a5!hop           a glitch: stretched piece geometry, costs tokens
 *   d1h5!jet           a spell from the book, from one square to another
 *   c1c1!evolve        a spell on one square
 *   N@f6, Q@d4         Sky-Drop (N, P) and Monster Reborn (Q, R)
 *   0000               Skip Turn
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LLMRules = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var FILES = "abcdefgh";
  var START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  var MAX_TOKENS = 1000, DEFAULT_TOKENS = 3;

  // Glitches appear as extra targets when you pick up a piece.
  // Spells live in the spell book.
  var KINDS = {
    air:    { cost: 1, name: "Air Passant", glyph: "☁", spell: false, text: "A pawn captures diagonally onto an empty square (promotes on the last rank)." },
    self:   { cost: 1, name: "Self-Capture", glyph: "⟲", spell: false, text: "Capture one of your own pieces with an ordinary move." },
    castle: { cost: 1, name: "Bishop-Eating Castle", glyph: "†", spell: false, text: "Castle kingside through your own bishop. The bishop is eaten." },
    hop:    { cost: 1, name: "Kangaroo", glyph: "⤴", spell: false, text: "A queen, rook or bishop jumps over exactly one piece." },
    fig:    { cost: 1, name: "Action-Figure Bishop", glyph: "✦", spell: false, text: "A bishop captures an orthogonally adjacent piece." },
    diag:   { cost: 1, name: "Diagonal Rook", glyph: "⟋", spell: false, text: "A rook captures a diagonally adjacent piece." },
    knook:  { cost: 1, name: "Knook", glyph: "♘", spell: false, text: "A rook moves like a knight." },
    xray:   { cost: 2, name: "X-Ray", glyph: "⌁", spell: false, text: "A bishop or rook captures through one or two pieces." },
    pass:   { cost: 1, name: "Skip Turn", glyph: "…", spell: true, text: "Pass the move. Not while in check." },
    demote: { cost: 1, name: "Demotion", glyph: "⇩", spell: true, text: "Your queen becomes a knight." },
    jet:    { cost: 2, name: "Private Jet", glyph: "✈", spell: true, text: "Fly any piece but the king to any square except a king's." },
    drop:   { cost: 2, name: "Sky-Drop", glyph: "@", spell: true, text: "Drop a new knight or pawn on an empty square." },
    shift:  { cost: 2, name: "Shapeshift", glyph: "⇄", spell: true, text: "Your bishop becomes a rook." },
    evolve: { cost: 3, name: "Evolution", glyph: "⇧", spell: true, text: "Your bishop becomes a queen." },
    reborn: { cost: 3, name: "Monster Reborn", glyph: "✝", spell: true, text: "Bring back one of your captured queens or rooks." },
    swap:   { cost: 3, name: "Impostor", glyph: "◐", spell: true, text: "An enemy pawn, knight, bishop or rook joins your side." },
    rook:   { cost: 3, name: "Third Rook", glyph: "♜", spell: true, text: "Spawn a rook on your back rank, if you have fewer than three." }
  };

  function idx(sq) { return FILES.indexOf(sq[0]) + (Number(sq[1]) - 1) * 8; }
  function name(i) { return FILES[i & 7] + ((i >> 3) + 1); }
  function colorOf(p) { return p ? (p === p.toUpperCase() ? "w" : "b") : null; }
  function other(c) { return c === "w" ? "b" : "w"; }
  function typeOf(p) { return p ? p.toUpperCase() : ""; }
  function ofColor(t, c) { return c === "w" ? t.toUpperCase() : t.toLowerCase(); }
  function clampTokens(n) {
    n = Math.floor(Number(n));
    return Number.isFinite(n) ? Math.max(0, Math.min(MAX_TOKENS, n)) : DEFAULT_TOKENS;
  }

  function kindOf(move) {
    if (move === "0000") return "pass";
    if (/^[NP]@/.test(move)) return "drop";
    if (/^[QR]@/.test(move)) return "reborn";
    var bang = move.indexOf("!");
    return bang < 0 ? null : move.slice(bang + 1);
  }
  function cost(move) { var k = kindOf(move); return k ? KINDS[k].cost : 0; }
  function isSpell(move) { var k = kindOf(move); return !!k && KINDS[k].spell; }

  // ------------------------------------------------------------ State
  // { b: [64], turn, castle, ep (-1 or index), half, full, tok: {w, b}, grave }
  // grave lists captured pieces by FEN letter (its case is the owner's colour).
  function parse(fen, tokens) {
    var parts = String(fen || START_FEN).trim().split(/\s+/);
    var b = new Array(64).fill("");
    parts[0].split("/").forEach(function (row, i) {
      var f = 0;
      for (var ch of row) {
        if (/\d/.test(ch)) f += Number(ch);
        else { b[(7 - i) * 8 + f] = ch; f++; }
      }
    });
    var tok = { w: DEFAULT_TOKENS, b: DEFAULT_TOKENS };
    if (parts[6]) { var t = parts[6].split("/"); tok = { w: clampTokens(t[0]), b: clampTokens(t[1]) }; }
    if (tokens != null) tok = typeof tokens === "object" ? { w: clampTokens(tokens.w), b: clampTokens(tokens.b) } : { w: clampTokens(tokens), b: clampTokens(tokens) };
    return {
      b: b, turn: parts[1] || "w", castle: parts[2] && parts[2] !== "-" ? parts[2] : "",
      ep: parts[3] && parts[3] !== "-" ? idx(parts[3]) : -1,
      half: Number(parts[4]) || 0, full: Number(parts[5]) || 1,
      tok: tok, grave: parts[7] && parts[7] !== "-" ? parts[7] : ""
    };
  }
  function start(tokens) { return parse(START_FEN, tokens == null ? DEFAULT_TOKENS : tokens); }
  function clone(s) {
    return { b: s.b.slice(), turn: s.turn, castle: s.castle, ep: s.ep, half: s.half, full: s.full, tok: { w: s.tok.w, b: s.tok.b }, grave: s.grave };
  }
  function placement(b) {
    var rows = [];
    for (var r = 7; r >= 0; r--) {
      var row = "", empty = 0;
      for (var f = 0; f < 8; f++) {
        var p = b[r * 8 + f];
        if (!p) { empty++; continue; }
        if (empty) { row += empty; empty = 0; }
        row += p;
      }
      rows.push(row + (empty || ""));
    }
    return rows.join("/");
  }
  // The ordinary six-field FEN that stock Stockfish loads.
  function fen(s) {
    return [placement(s.b), s.turn, s.castle || "-", s.ep >= 0 ? name(s.ep) : "-", s.half, s.full].join(" ");
  }
  function xfen(s) { return fen(s) + " " + s.tok.w + "/" + s.tok.b + " " + (s.grave || "-"); }
  function repKey(s) {
    return [placement(s.b), s.turn, s.castle || "-", s.ep >= 0 ? name(s.ep) : "-", s.tok.w + "/" + s.tok.b, s.grave.split("").sort().join("") || "-"].join(" ");
  }
  function boardMap(s) {
    var out = {};
    for (var i = 0; i < 64; i++) if (s.b[i]) out[name(i)] = s.b[i];
    return out;
  }

  // ------------------------------------------------------------ Attacks
  var KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
  var KING = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  var ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  var DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  function step(i, d) {
    var f = (i & 7) + d[0], r = (i >> 3) + d[1];
    return f < 0 || f > 7 || r < 0 || r > 7 ? -1 : r * 8 + f;
  }
  function attacked(b, sq, by) {
    var pawnRank = by === "w" ? -1 : 1, t, i, d;
    for (i = -1; i <= 1; i += 2) {
      t = step(sq, [i, pawnRank]);
      if (t >= 0 && b[t] === ofColor("p", by)) return true;
    }
    for (i = 0; i < 8; i++) {
      t = step(sq, KNIGHT[i]); if (t >= 0 && b[t] === ofColor("n", by)) return true;
      t = step(sq, KING[i]); if (t >= 0 && b[t] === ofColor("k", by)) return true;
    }
    for (i = 0; i < 8; i++) {
      d = KING[i];
      var straight = d[0] === 0 || d[1] === 0;
      t = step(sq, d);
      while (t >= 0) {
        var p = b[t];
        if (p) {
          if (colorOf(p) === by && (typeOf(p) === "Q" || typeOf(p) === (straight ? "R" : "B"))) return true;
          break;
        }
        t = step(t, d);
      }
    }
    return false;
  }
  function kingSq(b, c) { return b.indexOf(ofColor("k", c)); }
  function inCheck(s, c) {
    c = c || s.turn;
    var k = kingSq(s.b, c);
    return k >= 0 && attacked(s.b, k, other(c));
  }

  // ------------------------------------------------------------ Applying moves
  var HOME = { K: ["e1", "h1", "K", "R"], Q: ["e1", "a1", "K", "R"], k: ["e8", "h8", "k", "r"], q: ["e8", "a8", "k", "r"] };
  function sanitizeCastle(s, touched) {
    s.castle = Object.keys(HOME).filter(function (right) {
      var h = HOME[right];
      return s.castle.indexOf(right) >= 0 && touched.indexOf(idx(h[0])) < 0 && touched.indexOf(idx(h[1])) < 0 &&
        s.b[idx(h[0])] === h[2] && s.b[idx(h[1])] === h[3];
    }).join("");
  }
  function capture(s, sq) { if (s.b[sq]) { s.grave += s.b[sq]; s.b[sq] = ""; return true; } return false; }

  // Plays a move without checking that it is legal. Returns the new state.
  function play(state, move) {
    var s = clone(state), c = s.turn, kind = kindOf(move), touched = [], took = false, pawnMove = false;
    var ep = -1;
    if (move === "0000") {
      // Skip: nothing moves.
    } else if (/^[A-Z]@/.test(move)) {
      var at = idx(move.slice(2, 4));
      s.b[at] = ofColor(move[0], c);
      if (kind === "reborn") s.grave = s.grave.replace(ofColor(move[0], c), "");
      touched.push(at);
      pawnMove = move[0] === "P";
    } else {
      var from = idx(move.slice(0, 2)), to = idx(move.slice(2, 4)), promo = /[qrbn]/.test(move[4] || "") ? move[4] : "";
      var piece = s.b[from];
      touched.push(from, to);
      if (from === to) {
        // One-square spells.
        if (kind === "demote") s.b[to] = ofColor("n", c);
        else if (kind === "shift") s.b[to] = ofColor("r", c);
        else if (kind === "evolve") s.b[to] = ofColor("q", c);
        else if (kind === "swap") s.b[to] = ofColor(typeOf(s.b[to]), c);
        else if (kind === "rook") s.b[to] = ofColor("r", c);
      } else if (kind === "castle") {
        var rank = c === "w" ? 0 : 56;
        capture(s, rank + 5); took = true;
        s.b[rank + 6] = piece; s.b[rank + 4] = "";
        s.b[rank + 5] = s.b[rank + 7]; s.b[rank + 7] = "";
        touched.push(rank + 7);
      } else {
        pawnMove = typeOf(piece) === "P";
        if (!kind && pawnMove && to === state.ep && !s.b[to]) {
          var victim = to + (c === "w" ? -8 : 8);
          capture(s, victim); took = true;
        }
        if (capture(s, to)) took = true;
        s.b[to] = promo ? ofColor(promo, c) : piece;
        s.b[from] = "";
        if (!kind && typeOf(piece) === "K" && Math.abs((to & 7) - (from & 7)) === 2) {
          var rookFrom = to > from ? to + 1 : to - 2, rookTo = to > from ? to - 1 : to + 1;
          s.b[rookTo] = s.b[rookFrom]; s.b[rookFrom] = "";
        }
        if (!kind && pawnMove && Math.abs(to - from) === 16) {
          var passed = (from + to) / 2, enemyPawn = ofColor("p", other(c));
          if ([-1, 1].some(function (df) { var t = step(to, [df, 0]); return t >= 0 && s.b[t] === enemyPawn; })) ep = passed;
        }
      }
    }
    if (kind) s.tok[c] -= KINDS[kind].cost;
    s.ep = ep;
    sanitizeCastle(s, touched);
    s.half = took || pawnMove ? 0 : s.half + 1;
    if (c === "b") s.full++;
    s.turn = other(c);
    return s;
  }

  // ------------------------------------------------------------ Move generation
  function slides(type) { return type === "B" ? DIAG : type === "R" ? ORTHO : type === "Q" ? KING : null; }
  function enemyTarget(b, t, c) { var p = b[t]; return p && colorOf(p) !== c && typeOf(p) !== "K"; }
  function ownTarget(b, t, c) { var p = b[t]; return p && colorOf(p) === c && typeOf(p) !== "K"; }
  function lastRank(t, c) { return (t >> 3) === (c === "w" ? 7 : 0); }
  function withPromos(list, from, to, c, suffix) {
    var base = name(from) + name(to);
    if (lastRank(to, c)) ["q", "r", "b", "n"].forEach(function (p) { list.push(base + p + suffix); });
    else list.push(base + suffix);
  }

  // Ordinary chess, pseudo-legal. Castling checks its own squares here.
  function ordinary(s) {
    var b = s.b, c = s.turn, list = [], dir = c === "w" ? 1 : -1;
    for (var from = 0; from < 64; from++) {
      var p = b[from];
      if (!p || colorOf(p) !== c) continue;
      var type = typeOf(p), t, i;
      if (type === "P") {
        t = step(from, [0, dir]);
        if (t >= 0 && !b[t]) {
          withPromos(list, from, t, c, "");
          var startRank = c === "w" ? 1 : 6, t2 = step(t, [0, dir]);
          if ((from >> 3) === startRank && t2 >= 0 && !b[t2]) list.push(name(from) + name(t2));
        }
        for (i = -1; i <= 1; i += 2) {
          t = step(from, [i, dir]);
          if (t < 0) continue;
          if ((b[t] && colorOf(b[t]) !== c) || t === s.ep) withPromos(list, from, t, c, "");
        }
      } else if (type === "N" || type === "K") {
        (type === "N" ? KNIGHT : KING).forEach(function (d) {
          var t = step(from, d);
          if (t >= 0 && (!b[t] || colorOf(b[t]) !== c)) list.push(name(from) + name(t));
        });
      } else {
        slides(type).forEach(function (d) {
          for (var t = step(from, d); t >= 0; t = step(t, d)) {
            if (!b[t]) { list.push(name(from) + name(t)); continue; }
            if (colorOf(b[t]) !== c) list.push(name(from) + name(t));
            break;
          }
        });
      }
    }
    var rank = c === "w" ? 0 : 56, enemy = other(c);
    if (b[rank + 4] === ofColor("k", c) && !attacked(b, rank + 4, enemy)) {
      if (s.castle.indexOf(ofColor("k", c)) >= 0 && !b[rank + 5] && !b[rank + 6] &&
          !attacked(b, rank + 5, enemy) && !attacked(b, rank + 6, enemy)) list.push(name(rank + 4) + name(rank + 6));
      if (s.castle.indexOf(ofColor("q", c)) >= 0 && !b[rank + 3] && !b[rank + 2] && !b[rank + 1] &&
          !attacked(b, rank + 3, enemy) && !attacked(b, rank + 2, enemy)) list.push(name(rank + 4) + name(rank + 2));
    }
    return list;
  }

  // Glitches: extra targets for a picked-up piece. Each costs tokens.
  function glitches(s) {
    var b = s.b, c = s.turn, list = [], dir = c === "w" ? 1 : -1;
    for (var from = 0; from < 64; from++) {
      var p = b[from];
      if (!p || colorOf(p) !== c) continue;
      var type = typeOf(p), t, i;
      // Self-Capture: ordinary geometry onto your own piece.
      if (type === "P") {
        for (i = -1; i <= 1; i += 2) {
          t = step(from, [i, dir]);
          if (t < 0) continue;
          if (ownTarget(b, t, c)) withPromos(list, from, t, c, "!self");
          else if (!b[t] && t !== s.ep) withPromos(list, from, t, c, "!air");
        }
      } else if (type === "N" || type === "K") {
        (type === "N" ? KNIGHT : KING).forEach(function (d) {
          var t = step(from, d);
          if (t >= 0 && ownTarget(b, t, c)) list.push(name(from) + name(t) + "!self");
        });
      } else {
        slides(type).forEach(function (d) {
          var t = step(from, d);
          while (t >= 0 && !b[t]) t = step(t, d);
          if (t >= 0 && ownTarget(b, t, c)) list.push(name(from) + name(t) + "!self");
        });
        // Kangaroo: over exactly one piece, onto an empty square or the next enemy.
        slides(type).forEach(function (d) {
          var t = step(from, d);
          while (t >= 0 && !b[t]) t = step(t, d);
          if (t < 0) return;
          for (t = step(t, d); t >= 0; t = step(t, d)) {
            if (!b[t]) { list.push(name(from) + name(t) + "!hop"); continue; }
            if (enemyTarget(b, t, c)) list.push(name(from) + name(t) + "!hop");
            break;
          }
        });
      }
      if (type === "B" || type === "R") {
        // X-Ray: capture through one or two pieces.
        slides(type).forEach(function (d) {
          var passed = 0;
          for (var t = step(from, d); t >= 0 && passed <= 2; t = step(t, d)) {
            if (!b[t]) continue;
            if (passed >= 1 && enemyTarget(b, t, c)) list.push(name(from) + name(t) + "!xray");
            passed++;
          }
        });
        (type === "B" ? ORTHO : DIAG).forEach(function (d) {
          var t = step(from, d);
          if (t >= 0 && enemyTarget(b, t, c)) list.push(name(from) + name(t) + (type === "B" ? "!fig" : "!diag"));
        });
      }
      if (type === "R") {
        KNIGHT.forEach(function (d) {
          var t = step(from, d);
          if (t >= 0 && (!b[t] || enemyTarget(b, t, c))) list.push(name(from) + name(t) + "!knook");
        });
      }
    }
    var rank = c === "w" ? 0 : 56;
    if (s.castle.indexOf(ofColor("k", c)) >= 0 && b[rank + 4] === ofColor("k", c) && b[rank + 5] === ofColor("b", c) &&
        !b[rank + 6] && !attacked(b, rank + 4, other(c)) && !attacked(b, rank + 5, other(c)) && !attacked(b, rank + 6, other(c)))
      list.push(name(rank + 4) + name(rank + 6) + "!castle");
    return list;
  }

  function spells(s) {
    var b = s.b, c = s.turn, list = [], rooks = 0, i;
    for (i = 0; i < 64; i++) if (b[i] === ofColor("r", c)) rooks++;
    if (!inCheck(s)) list.push("0000");
    for (var from = 0; from < 64; from++) {
      var p = b[from], type = typeOf(p);
      if (!p) {
        list.push("N@" + name(from));
        if ((from >> 3) > 0 && (from >> 3) < 7) list.push("P@" + name(from));
        if (s.grave.indexOf(ofColor("q", c)) >= 0) list.push("Q@" + name(from));
        if (s.grave.indexOf(ofColor("r", c)) >= 0) list.push("R@" + name(from));
        if ((from >> 3) === (c === "w" ? 0 : 7) && rooks < 3) list.push(name(from) + name(from) + "!rook");
        continue;
      }
      var sq = name(from);
      if (colorOf(p) !== c) {
        if (/[PNBR]/.test(type)) list.push(sq + sq + "!swap");
        continue;
      }
      if (type === "Q") list.push(sq + sq + "!demote");
      if (type === "B") list.push(sq + sq + "!shift", sq + sq + "!evolve");
      if (type === "K") continue;
      for (var to = 0; to < 64; to++) {
        if (to === from || (b[to] && (colorOf(b[to]) === c || typeOf(b[to]) === "K"))) continue;
        if (type === "P" && ((to >> 3) === 0 || (to >> 3) === 7)) continue;
        list.push(sq + name(to) + "!jet");
      }
    }
    return list;
  }

  // Stockfish refuses (and its WASM build exits on) a material count that
  // ordinary promotion could never reach. Spells must stay inside it.
  function representable(b) {
    return ["w", "b"].every(function (c) {
      var n = { P: 0, N: 0, B: 0, R: 0, Q: 0, K: 0 };
      b.forEach(function (p) { if (p && colorOf(p) === c) n[typeOf(p)]++; });
      var extra = Math.max(n.N - 2, 0) + Math.max(n.B - 2, 0) + Math.max(n.R - 2, 0) + Math.max(n.Q - 1, 0);
      return n.K === 1 && n.P <= 8 && extra <= 8 - n.P;
    });
  }

  var cache = { key: null, value: null };
  // Every legal move: ordinary chess, then affordable glitches and spells.
  // A from/to pair keeps only its cheapest encoding, so clicking a square is
  // never ambiguous (Kangaroo beats X-Ray through one piece).
  function legal(s) {
    var key = xfen(s);
    if (cache.key === key) return cache.value;
    var budget = s.tok[s.turn], seen = Object.create(null), out = [];
    function keep(move) {
      var k = kindOf(move);
      if (k && KINDS[k].cost > budget) return;
      var next = play(s, move);
      if (inCheck(next, s.turn) || !representable(next.b)) return;
      if (k && !KINDS[k].spell) {
        var pair = move.slice(0, 4) + (/[qrbn]/.test(move[4] || "") ? move[4] : "");
        if (pair in seen) return;
        seen[pair] = true;
      }
      out.push(move);
    }
    var plain = ordinary(s);
    plain.forEach(function (m) { seen[m] = true; });
    plain.forEach(function (m) { if (!inCheck(play(s, m), s.turn)) out.push(m); });
    if (budget > 0) {
      glitches(s).sort(function (a, b) { return cost(a) - cost(b); }).forEach(keep);
      spells(s).forEach(keep);
    }
    cache = { key: key, value: out };
    return out;
  }

  // ------------------------------------------------------------ Advice
  // Why each trick or spell can or cannot be played right now, for the side to
  // move. Derived from the same generators and filters as legal(), so the
  // advice cannot disagree with the rules.
  //   { hop: { count: 2, squares: ["a1"], why: null, short: "", unlock: "" }, ... }
  // why: "tokens" | "shape" | "room" | "king" | "cheaper"
  function powers(s) {
    var c = s.turn, budget = s.tok[c], checked = inCheck(s), out = {}, tally = {};
    Object.keys(KINDS).forEach(function (k) {
      out[k] = { count: 0, squares: [], why: null, short: "", unlock: "" };
      tally[k] = { any: 0, room: 0 };
    });
    legal(s).forEach(function (m) {
      var k = kindOf(m);
      if (!k) return;
      out[k].count++;
      var sq = m === "0000" ? null : m[1] === "@" ? m.slice(2, 4) : m.slice(0, 2);
      if (sq && out[k].squares.indexOf(sq) < 0) out[k].squares.push(sq);
    });
    glitches(s).concat(spells(s)).forEach(function (m) {
      var k = kindOf(m);
      if (out[k].count) return;
      tally[k].any++;
      if (!representable(play(s, m).b)) tally[k].room++;
      else if (!inCheck(play(s, m), c)) tally[k].cheaper = true;
    });
    Object.keys(KINDS).forEach(function (k) {
      var o = out[k], t = tally[k], price = KINDS[k].cost;
      if (o.count) return;
      function set(why, short, unlock) { o.why = why; o.short = short; o.unlock = unlock; }
      if (price > budget) set("tokens", "Needs " + price + (price === 1 ? " token" : " tokens"),
        "It costs " + price + " and you have " + budget + ". Spent tokens don't come back, so start the next game with more.");
      else if (!t.any) set.apply(null, ["shape"].concat(shapeAdvice(s, k)));
      else if (t.cheaper) set("cheaper", "Cheaper trick fits", "A cheaper trick already reaches those squares.");
      else if (t.room === t.any) set("room", ROOM[k],
ROOM[k] + " first" + (budget > price ? ", or Self-Capture one (1 token)" : "") + ". Your army is full, so there's no room for an extra piece until then.");
      else if (checked) set("king", "Stops no check", "You're in check, and this wouldn't stop it.");
      else set("king", "Exposes your king", "It would leave your king in check.");
    });
    return out;
  }
  // What frees a slot for one more piece of the kind being made.
  var ROOM = {
    demote: "Lose a pawn or a knight", drop: "Lose a pawn or a knight", shift: "Lose a pawn or a rook",
    evolve: "Lose a pawn or your queen", rook: "Lose a pawn or a rook", swap: "Lose a pawn"
  };
  function shapeAdvice(s, k) {
    var white = s.turn === "w", r = white ? "1" : "8";
    function own(types) { return s.b.some(function (p) { return p && colorOf(p) === s.turn && types.indexOf(typeOf(p)) >= 0; }); }
    if (k === "air") return own("P") ? ["No free diagonal", "Get a pawn that has an empty square diagonally ahead of it."] : ["Needs a pawn", "You have no pawns left."];
    if (k === "self") return ["Nothing in reach", "Put one of your pieces where another can capture it. Kings can't be captured."];
    if (k === "castle") return ["Set up castling", "Keep your king on e" + r + " and rook on h" + r + " unmoved and your bishop on f" + r + ", then clear g" + r + ". You can't castle out of, through or into check."];
    if (k === "hop") return own("QRB") ? ["Nothing to jump", "Line up your queen, rook or bishop with one piece, with a free square or an enemy right behind it."] : ["Needs Q, R or B", "You have no queen, rook or bishop."];
    if (k === "fig") return own("B") ? ["Touch an enemy", "Put a bishop directly beside, above or below an enemy piece."] : ["Needs a bishop", "You have no bishop."];
    if (k === "diag") return own("R") ? ["Touch an enemy", "Put a rook on a square that touches an enemy piece corner to corner."] : ["Needs a rook", "You have no rook."];
    if (k === "knook") return own("R") ? ["No free landing", "Your rooks need a knight's jump to a free or enemy square."] : ["Needs a rook", "You have no rook."];
    if (k === "xray") return own("BR") ? ["Line up a target", "Line up a bishop or rook with an enemy piece hidden behind one or two others."] : ["Needs B or R", "You have no bishop or rook."];
    if (k === "pass") return ["Not in check", "Get out of check first. You can't skip a turn while in check."];
    if (k === "demote") return ["Needs your queen", "You have no queen."];
    if (k === "jet") return ["Needs a piece", "Only your king is left, and kings don't fly."];
    if (k === "shift" || k === "evolve") return ["Needs a bishop", "You have no bishop."];
    if (k === "reborn") return ["Lose Q or R", "Your queen or a rook must be captured first. Then you can bring it back."];
    if (k === "swap") return ["No one to turn", "Your opponent has no pawn, knight, bishop or rook left."];
    if (k === "rook") return s.b.filter(function (p) { return p === ofColor("r", s.turn); }).length >= 3 ?
      ["You have three", "You already have three rooks."] : ["Clear back rank", "Move a piece off your back rank, so the rook has an empty square to appear on."];
    return ["No empty square", "There is no empty square on the board."];
  }

  // ------------------------------------------------------------ Notation
  function san(s, move, legalMoves) {
    var kind = kindOf(move), info = kind && KINDS[kind];
    if (move === "0000") return "…pass";
    if (/^[A-Z]@/.test(move)) return info.glyph === "@" ? move : info.glyph + move;
    var from = move.slice(0, 2), to = move.slice(2, 4), promo = /[qrbn]/.test(move[4] || "") ? move[4] : "";
    var piece = s.b[idx(from)], type = typeOf(piece);
    if (from === to) {
      var target = typeOf(s.b[idx(to)]);
      var result = { demote: "N", shift: "R", evolve: "Q", swap: target, rook: "R" }[kind];
      return info.glyph + (kind === "rook" ? to : (target === "P" ? "" : target) + to + "=" + result);
    }
    if (kind === "castle") return "O-O" + info.glyph;
    var capture = !!s.b[idx(to)] || (!kind && type === "P" && from[0] !== to[0]);
    var text;
    if (type === "P") text = (capture || kind === "air" ? from[0] + "x" : "") + to + (promo ? "=" + promo.toUpperCase() : "");
    else if (!kind && type === "K" && Math.abs(FILES.indexOf(to[0]) - FILES.indexOf(from[0])) === 2) text = to[0] === "g" ? "O-O" : "O-O-O";
    else {
      text = type;
      var rivals = (legalMoves || []).filter(function (m) {
        return m !== move && kindOf(m) === kind && m.slice(2, 4) === to && s.b[idx(m.slice(0, 2))] === piece;
      }).map(function (m) { return m.slice(0, 2); });
      if (rivals.length) {
        var sameFile = rivals.some(function (r) { return r[0] === from[0]; });
        var sameRank = rivals.some(function (r) { return r[1] === from[1]; });
        text += !sameFile ? from[0] : !sameRank ? from[1] : from;
      }
      text += (capture ? "x" : "") + to;
    }
    return info ? info.glyph + text : text;
  }

  // Draw by material only when neither side could buy more material.
  function insufficient(s) {
    if (s.tok.w >= 2 || s.tok.b >= 2) return false;
    var others = s.b.filter(function (p) { return p && typeOf(p) !== "K"; });
    return others.length === 0 || (others.length === 1 && /[NB]/.test(typeOf(others[0])));
  }

  function replay(moves, tokens) {
    var s = start(tokens);
    var states = [s];
    (moves || []).forEach(function (m) {
      if (legal(s).indexOf(m) < 0) throw new Error("Illegal ExoChess move " + m + " at ply " + states.length);
      s = play(s, m);
      states.push(s);
    });
    return states;
  }

  return {
    START_FEN: START_FEN, MAX_TOKENS: MAX_TOKENS, DEFAULT_TOKENS: DEFAULT_TOKENS, KINDS: KINDS,
    clampTokens: clampTokens, kindOf: kindOf, cost: cost, isSpell: isSpell,
    parse: parse, start: start, play: play, legal: legal, powers: powers, ordinary: function (s) {
      return legal(s).filter(function (m) { return !kindOf(m); });
    },
    fen: fen, xfen: xfen, repKey: repKey, boardMap: boardMap, inCheck: inCheck,
    san: san, insufficient: insufficient, replay: replay, representable: representable
  };
});
