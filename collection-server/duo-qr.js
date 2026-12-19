"use strict";

// Minimal ISO/IEC 18004 QR Code (Model 2, Byte mode, Error Correction M, Versions 1-10)
// Generates an inline SVG string locally with zero external dependencies.
(function (root) {
  // Error Correction Level M tables for versions 1..10:
  // [dataCodewords, ecPerBlock, blocksGroup1, dataGroup1, blocksGroup2, dataGroup2]
  var VERSIONS = [
    null,
    [16, 10, 1, 16, 0, 0],
    [28, 16, 1, 28, 0, 0],
    [44, 26, 1, 44, 0, 0],
    [64, 18, 2, 32, 0, 0],
    [86, 24, 2, 43, 0, 0],
    [108, 16, 4, 27, 0, 0],
    [124, 18, 4, 31, 0, 0],
    [154, 22, 2, 38, 2, 39],
    [182, 22, 3, 36, 2, 37],
    [216, 26, 4, 43, 1, 44]
  ];

  var ALIGN = [
    null,
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50]
  ];

  // GF(256) with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1)
  var GF_EXP = new Uint8Array(512);
  var GF_LOG = new Uint8Array(256);
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) GF_EXP[j] = GF_EXP[j - 255];
  })();

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGenerator(degree) {
    var poly = [1];
    for (var i = 0; i < degree; i++) {
      var next = new Array(poly.length + 1).fill(0);
      var factor = GF_EXP[i];
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecLen) {
    var gen = rsGenerator(ecLen);
    var rem = new Uint8Array(ecLen);
    for (var i = 0; i < data.length; i++) {
      var factor = data[i] ^ rem[0];
      rem.copyWithin(0, 1);
      rem[ecLen - 1] = 0;
      if (factor !== 0) {
        for (var j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return rem;
  }

  function utf8Bytes(text) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text);
    var encoded = unescape(encodeURIComponent(text));
    var out = new Uint8Array(encoded.length);
    for (var i = 0; i < encoded.length; i++) out[i] = encoded.charCodeAt(i);
    return out;
  }

  function chooseVersion(byteLen) {
    for (var v = 1; v < VERSIONS.length; v++) {
      var countBits = v <= 9 ? 8 : 16;
      var capacityBits = VERSIONS[v][0] * 8;
      if (4 + countBits + byteLen * 8 <= capacityBits) return v;
    }
    throw new Error("QR input too long (" + byteLen + " bytes)");
  }

  function encodeCodewords(bytes, version) {
    var spec = VERSIONS[version];
    var totalData = spec[0];
    var bits = [];
    function pushBits(val, len) {
      for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    }
    // Byte mode indicator (0100) + character count + UTF-8 bytes
    pushBits(4, 4);
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (var i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

    // Terminator (up to 4 zero bits) and pad to byte boundary
    var capBits = totalData * 8;
    pushBits(0, Math.min(4, capBits - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    var data = new Uint8Array(totalData);
    for (var b = 0; b < bits.length; b += 8) {
      var byte = 0;
      for (var k = 0; k < 8; k++) byte = (byte << 1) | bits[b + k];
      data[b >> 3] = byte;
    }
    var pad = [0xec, 0x11];
    for (var p = bits.length >> 3, pi = 0; p < totalData; p++, pi ^= 1) data[p] = pad[pi];

    // Split into RS blocks and interleave data + error correction codewords
    var ecLen = spec[1];
    var blocks = [];
    var offset = 0;
    for (var g1 = 0; g1 < spec[2]; g1++) {
      blocks.push(data.subarray(offset, offset + spec[3]));
      offset += spec[3];
    }
    for (var g2 = 0; g2 < spec[4]; g2++) {
      blocks.push(data.subarray(offset, offset + spec[5]));
      offset += spec[5];
    }
    var ecBlocks = blocks.map(function (blk) { return rsRemainder(blk, ecLen); });

    var out = [];
    var maxData = Math.max(spec[3], spec[5]);
    for (var d = 0; d < maxData; d++) {
      for (var bi = 0; bi < blocks.length; bi++) {
        if (d < blocks[bi].length) out.push(blocks[bi][d]);
      }
    }
    for (var e = 0; e < ecLen; e++) {
      for (var ei = 0; ei < ecBlocks.length; ei++) out.push(ecBlocks[ei][e]);
    }
    return out;
  }

  function formatBits(mask) {
    // EC level M = 00 (2 bits), mask = 3 bits
    var data = mask & 7;
    var rem = data << 10;
    for (var i = 4; i >= 0; i--) {
      if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function versionBits(version) {
    var rem = version << 12;
    for (var i = 5; i >= 0; i--) {
      if (rem & (1 << (i + 12))) rem ^= 0x1f25 << i;
    }
    return (version << 12) | rem;
  }

  function makeGrid(n) {
    var g = new Array(n);
    for (var i = 0; i < n; i++) g[i] = new Int8Array(n); // 0=unset, 1=light, 2=dark
    return g;
  }

  function setFunctionModule(grid, isFunc, r, c, dark) {
    grid[r][c] = dark ? 2 : 1;
    isFunc[r][c] = 1;
  }

  function placeFinder(grid, isFunc, r0, c0, n) {
    for (var dr = -1; dr <= 7; dr++) {
      var r = r0 + dr;
      if (r < 0 || r >= n) continue;
      for (var dc = -1; dc <= 7; dc++) {
        var c = c0 + dc;
        if (c < 0 || c >= n) continue;
        var inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        var dark = inOuter && (
          dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
          (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
        );
        setFunctionModule(grid, isFunc, r, c, dark);
      }
    }
  }

  function placeAlignment(grid, isFunc, cr, cc) {
    for (var dr = -2; dr <= 2; dr++) {
      for (var dc = -2; dc <= 2; dc++) {
        var dist = Math.max(Math.abs(dr), Math.abs(dc));
        setFunctionModule(grid, isFunc, cr + dr, cc + dc, dist !== 1);
      }
    }
  }

  function placeFormat(grid, isFunc, bits, n) {
    var coords1 = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    for (var i = 0; i < 15; i++) {
      var dark = Boolean((bits >>> (14 - i)) & 1);
      setFunctionModule(grid, isFunc, coords1[i][0], coords1[i][1], dark);
      if (i < 7) setFunctionModule(grid, isFunc, n - 1 - i, 8, dark);
      else setFunctionModule(grid, isFunc, 8, n - 15 + i, dark);
    }
    setFunctionModule(grid, isFunc, n - 8, 8, true); // Dark module
  }

  function placeVersion(grid, isFunc, version, n) {
    if (version < 7) return;
    var bits = versionBits(version);
    for (var i = 0; i < 18; i++) {
      var dark = Boolean((bits >>> i) & 1);
      var a = Math.floor(i / 3), b = n - 11 + (i % 3);
      setFunctionModule(grid, isFunc, b, a, dark);
      setFunctionModule(grid, isFunc, a, b, dark);
    }
  }

  function maskBit(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    }
    return false;
  }

  function penalty(grid, n) {
    var score = 0;
    // Rule 1: adjacent runs of 5+ same-color modules
    for (var r = 0; r < n; r++) {
      var runR = 1, runC = 1;
      for (var c = 1; c < n; c++) {
        if (grid[r][c] === grid[r][c - 1]) runR++;
        else { if (runR >= 5) score += runR - 2; runR = 1; }
        if (grid[c][r] === grid[c - 1][r]) runC++;
        else { if (runC >= 5) score += runC - 2; runC = 1; }
      }
      if (runR >= 5) score += runR - 2;
      if (runC >= 5) score += runC - 2;
    }
    // Rule 2: 2x2 blocks
    for (var y = 0; y < n - 1; y++) {
      for (var x = 0; x < n - 1; x++) {
        var v = grid[y][x];
        if (v === grid[y][x + 1] && v === grid[y + 1][x] && v === grid[y + 1][x + 1]) score += 3;
      }
    }
    // Rule 3: finder-like patterns in rows and columns
    function finderLike(line) {
      var hits = 0;
      for (var i = 0; i <= n - 11; i++) {
        if (line[i] === 2 && line[i + 1] === 1 && line[i + 2] === 2 && line[i + 3] === 2 &&
            line[i + 4] === 2 && line[i + 5] === 1 && line[i + 6] === 2 &&
            line[i + 7] === 1 && line[i + 8] === 1 && line[i + 9] === 1 && line[i + 10] === 1) hits++;
        if (line[i] === 1 && line[i + 1] === 1 && line[i + 2] === 1 && line[i + 3] === 1 &&
            line[i + 4] === 2 && line[i + 5] === 1 && line[i + 6] === 2 &&
            line[i + 7] === 2 && line[i + 8] === 2 && line[i + 9] === 1 && line[i + 10] === 2) hits++;
      }
      return hits * 40;
    }
    var col = new Int8Array(n);
    for (var row = 0; row < n; row++) {
      score += finderLike(grid[row]);
      for (var k = 0; k < n; k++) col[k] = grid[k][row];
      score += finderLike(col);
    }
    // Rule 4: dark module balance
    var dark = 0;
    for (var ry = 0; ry < n; ry++) {
      for (var rx = 0; rx < n; rx++) if (grid[ry][rx] === 2) dark++;
    }
    var pct = Math.abs(dark * 100 / (n * n) - 50);
    score += Math.floor(pct / 5) * 10;
    return score;
  }

  function encodeMatrix(text) {
    var bytes = utf8Bytes(String(text));
    var version = chooseVersion(bytes.length);
    var n = version * 4 + 17;
    var codewords = encodeCodewords(bytes, version);

    var base = makeGrid(n);
    var isFunc = makeGrid(n);
    placeFinder(base, isFunc, 0, 0, n);
    placeFinder(base, isFunc, 0, n - 7, n);
    placeFinder(base, isFunc, n - 7, 0, n);

    for (var t = 8; t < n - 8; t++) {
      setFunctionModule(base, isFunc, 6, t, t % 2 === 0);
      setFunctionModule(base, isFunc, t, 6, t % 2 === 0);
    }

    var centers = ALIGN[version];
    for (var ai = 0; ai < centers.length; ai++) {
      for (var aj = 0; aj < centers.length; aj++) {
        var cr = centers[ai], cc = centers[aj];
        if ((ai === 0 && aj === 0) || (ai === 0 && aj === centers.length - 1) ||
            (ai === centers.length - 1 && aj === 0)) continue;
        placeAlignment(base, isFunc, cr, cc);
      }
    }

    placeFormat(base, isFunc, 0, n);
    placeVersion(base, isFunc, version, n);

    // Place data bits in upward/downward 2-column zig-zag
    var bitIdx = 0;
    var totalBits = codewords.length * 8;
    for (var right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      var upward = ((right + 1) & 2) === 0;
      for (var step = 0; step < n; step++) {
        var r = upward ? n - 1 - step : step;
        for (var dx = 0; dx < 2; dx++) {
          var c = right - dx;
          if (isFunc[r][c]) continue;
          var bit = false;
          if (bitIdx < totalBits) {
            bit = Boolean((codewords[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1);
            bitIdx++;
          }
          base[r][c] = bit ? 2 : 1;
        }
      }
    }

    // Try all 8 masks and select the lowest-penalty grid
    var bestGrid = null, bestScore = Infinity, bestMask = 0;
    for (var mask = 0; mask < 8; mask++) {
      var candidate = makeGrid(n);
      for (var row = 0; row < n; row++) {
        for (var col = 0; col < n; col++) {
          var dark = base[row][col] === 2;
          if (!isFunc[row][col] && maskBit(mask, row, col)) dark = !dark;
          candidate[row][col] = dark ? 2 : 1;
        }
      }
      placeFormat(candidate, makeGrid(n), formatBits(mask), n);
      var sc = penalty(candidate, n);
      if (sc < bestScore) {
        bestScore = sc;
        bestGrid = candidate;
        bestMask = mask;
      }
    }

    var modules = new Array(n);
    for (var mr = 0; mr < n; mr++) {
      modules[mr] = new Uint8Array(n);
      for (var mc = 0; mc < n; mc++) modules[mr][mc] = bestGrid[mr][mc] === 2 ? 1 : 0;
    }
    return { version: version, size: n, mask: bestMask, modules: modules };
  }

  function toSvg(text, quiet) {
    var q = quiet == null ? 4 : quiet;
    var qr = encodeMatrix(text);
    var n = qr.size;
    var total = n + q * 2;
    var path = [];
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (qr.modules[r][c]) path.push("M" + (c + q) + " " + (r + q) + "h1v1h-1z");
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + " " + total +
      '" shape-rendering="crispEdges" role="img" aria-label="QR code for Duo invite link">' +
      '<rect width="100%" height="100%" fill="#fff"/>' +
      '<path fill="#000" d="' + path.join("") + '"/></svg>';
  }

  var api = { encode: encodeMatrix, toSvg: toSvg };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.DuoQR = api;
})(typeof window !== "undefined" ? window : globalThis);
