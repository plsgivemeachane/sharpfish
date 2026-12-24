/* Sharpfish Maia 3 helpers: board tokenization, move vocabulary and policy decoding.
 * Browser/Node UMD module (root.SFMaia). Pure and synchronous: no model, no I/O.
 *
 * Matches the upstream Maia3 code (github.com/CSSLab/maia3, maia3/dataset.py and utils.py):
 *  - tokens [64, 12]: square index a1=0 .. h8=63; channels 0-5 = P N B R Q K of the side
 *    to move, 6-11 = the opponent. The board is mirrored (ranks flipped, colours swapped)
 *    when Black is to move, so the mover always appears as White moving up the board.
 *  - move vocabulary (4352): from*64 + to for every square pair, then 256 promotions
 *    "<f>7<g>8<q|r|b|n>" ordered by from-file, to-file, piece.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SFMaia = api;
}(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var MODEL_ID = "maia3-5m-fp16";
  var MODEL_FILE = "models/maia3-5m-fp16-v1.onnx";
  var MODEL_BYTES = 10755531;
  var MODEL_SHA256 = "ca22fc3031975932e693f9758149302efc177749165443ed52de828add8864fa";
  // Sharpfish's "Grade as rating" buckets; "engine" grading borrows the 1600 human baseline.
  var ELO_BUCKETS = [800, 1200, 1600, 2000];
  var ENGINE_BASELINE_ELO = 1600;
  var VOCAB = 4352;
  var TOP_N = 5;
  var FILES = "abcdefgh";
  var PIECE_CHANNEL = { P: 0, N: 1, B: 2, R: 3, Q: 4, K: 5 };
  var PROMO_ORDER = "qrbn";

  function squareIndex(sq) { return FILES.indexOf(sq[0]) + 8 * (+sq[1] - 1); }
  function mirrorSquare(sq) { return sq[0] + (9 - +sq[1]); }
  function mirrorMove(uci) { return mirrorSquare(uci.slice(0, 2)) + mirrorSquare(uci.slice(2, 4)) + uci.slice(4); }

  // Write one position's 768 floats into `out` at `offset` (out must be zeroed there).
  function tokenizeInto(board, turn, out, offset) {
    var black = turn === "b";
    Object.keys(board).forEach(function (sq) {
      var piece = board[sq];
      var type = piece && piece.toUpperCase();
      if (!PIECE_CHANNEL.hasOwnProperty(type)) return;
      var isWhite = piece === type;
      var mover = black ? !isWhite : isWhite;
      var s = squareIndex(black ? mirrorSquare(sq) : sq);
      out[offset + s * 12 + PIECE_CHANNEL[type] + (mover ? 0 : 6)] = 1;
    });
    return out;
  }
  function tokenize(board, turn) { return tokenizeInto(board, turn, new Float32Array(64 * 12), 0); }

  // Vocabulary index of a real (unmirrored) UCI move for the given side to move, or -1.
  function moveIndex(uci, turn) {
    if (!uci || uci.length < 4) return -1;
    var m = turn === "b" ? mirrorMove(uci) : uci;
    if (m.length > 4) {
      var p = PROMO_ORDER.indexOf(m[4]);
      if (p < 0 || m[1] !== "7" || m[3] !== "8") return -1;
      return 4096 + (FILES.indexOf(m[0]) * 8 + FILES.indexOf(m[2])) * 4 + p;
    }
    return squareIndex(m.slice(0, 2)) * 64 + squareIndex(m.slice(2, 4));
  }

  // Softmax of the model's logits restricted to `legal` moves. Returns { uci: prob }.
  function legalPolicy(logits, offset, legal, turn) {
    var idx = legal.map(function (m) { return moveIndex(m, turn); });
    var max = -Infinity;
    idx.forEach(function (i) { if (i >= 0 && logits[offset + i] > max) max = logits[offset + i]; });
    var out = {}, sum = 0;
    if (!Number.isFinite(max)) return out;
    idx.forEach(function (i, k) {
      var e = i >= 0 ? Math.exp(logits[offset + i] - max) : 0;
      out[legal[k]] = e; sum += e;
    });
    legal.forEach(function (m) { out[m] = sum > 0 ? out[m] / sum : 0; });
    return out;
  }
  function wdl(valueLogits, offset) {
    var a = valueLogits[offset], b = valueLogits[offset + 1], c = valueLogits[offset + 2];
    var m = Math.max(a, b, c), ea = Math.exp(a - m), eb = Math.exp(b - m), ec = Math.exp(c - m), s = ea + eb + ec;
    return { loss: ea / s, draw: eb / s, win: ec / s };
  }
  function round(p) { return Math.round(p * 10000) / 10000; }
  function topMoves(policy, n) {
    return Object.keys(policy).sort(function (a, b) { return policy[b] - policy[a]; })
      .slice(0, n || TOP_N).map(function (m) { return { move: m, prob: round(policy[m]) }; });
  }
  function bucketFor(targetElo) {
    var n = Number(targetElo);
    return ELO_BUCKETS.indexOf(n) >= 0 ? n : ENGINE_BASELINE_ELO;
  }
  // Stored prob for a move from a compact list, 0 when Maia ranked it below the cut.
  function probOf(list, move) {
    if (!list || !move) return 0;
    for (var i = 0; i < list.length; i++) if (list[i].move === move) return list[i].prob;
    return 0;
  }

  return {
    MODEL_ID: MODEL_ID,
    MODEL_FILE: MODEL_FILE,
    MODEL_BYTES: MODEL_BYTES,
    MODEL_SHA256: MODEL_SHA256,
    ELO_BUCKETS: ELO_BUCKETS.slice(),
    ENGINE_BASELINE_ELO: ENGINE_BASELINE_ELO,
    VOCAB: VOCAB,
    TOP_N: TOP_N,
    tokenize: tokenize,
    tokenizeInto: tokenizeInto,
    moveIndex: moveIndex,
    mirrorMove: mirrorMove,
    legalPolicy: legalPolicy,
    wdl: wdl,
    topMoves: topMoves,
    bucketFor: bucketFor,
    probOf: probOf
  };
}));
