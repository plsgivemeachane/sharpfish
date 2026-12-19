"use strict";

// Independent ISO/IEC 18004 QR decoder + test suite to verify collection-server/duo-qr.js
const assert = require("node:assert/strict");
const DuoQR = require("../collection-server/duo-qr.js");

const VERSIONS = [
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
const ALIGN = [
  null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  GF_EXP[i] = x;
  GF_LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]);

function parseSvgToGrid(svg) {
  const vb = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
  assert(vb, "SVG missing viewBox");
  const total = Number(vb[1]);
  assert.equal(total, Number(vb[2]));
  const quiet = 4;
  const n = total - quiet * 2;
  const grid = Array.from({ length: n }, () => new Uint8Array(n));
  const pathMatch = /<path fill="#000" d="([^"]*)"/.exec(svg);
  assert(pathMatch, "SVG missing path");
  const re = /M(\d+) (\d+)h1v1h-1z/g;
  let m;
  while ((m = re.exec(pathMatch[1])) !== null) {
    const c = Number(m[1]) - quiet;
    const r = Number(m[2]) - quiet;
    assert(r >= 0 && r < n && c >= 0 && c < n, `module out of bounds (${r},${c})`);
    grid[r][c] = 1;
  }
  return grid;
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
    default: throw new Error("bad mask");
  }
}

function decodeSvg(svg) {
  const g = parseSvgToGrid(svg);
  const n = g.length;
  const version = (n - 17) / 4;
  assert(Number.isInteger(version) && version >= 1 && version <= 10, `bad version ${version}`);

  // Verify all 3 finder patterns + dark module + timing patterns
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    for (let dr = 0; dr < 7; dr++) {
      for (let dc = 0; dc < 7; dc++) {
        const expected = (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)) ? 1 : 0;
        assert.equal(g[r0 + dr][c0 + dc], expected, `finder mismatch at ${r0 + dr},${c0 + dc}`);
      }
    }
  }
  assert.equal(g[n - 8][8], 1, "dark module must be 1");
  for (let t = 8; t < n - 8; t++) {
    assert.equal(g[6][t], t % 2 === 0 ? 1 : 0, `horizontal timing at ${t}`);
    assert.equal(g[t][6], t % 2 === 0 ? 1 : 0, `vertical timing at ${t}`);
  }

  // Read both copies of format info and verify BCH + exact match
  const coords1 = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ];
  let f1 = 0, f2 = 0;
  for (let i = 0; i < 15; i++) {
    f1 = (f1 << 1) | g[coords1[i][0]][coords1[i][1]];
    const b2 = i < 7 ? g[n - 1 - i][8] : g[8][n - 15 + i];
    f2 = (f2 << 1) | b2;
  }
  assert.equal(f1, f2, "format info copies disagree");
  const unmaskedFmt = f1 ^ 0x5412;
  // Verify BCH(15,5) remainder mod 0x537 == 0
  let rem = unmaskedFmt;
  for (let i = 4; i >= 0; i--) if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
  assert.equal(rem, 0, "format BCH syndrome non-zero");
  const ecLevel = (unmaskedFmt >>> 13) & 3;
  const mask = (unmaskedFmt >>> 10) & 7;
  assert.equal(ecLevel, 0, "expected EC level M (00)");

  // Verify version info for version >= 7
  if (version >= 7) {
    let v1 = 0, v2 = 0;
    for (let i = 0; i < 18; i++) {
      const a = Math.floor(i / 3), b = n - 11 + (i % 3);
      v1 |= g[b][a] << i;
      v2 |= g[a][b] << i;
    }
    assert.equal(v1, v2, "version info copies disagree");
    assert.equal(v1 >>> 12, version, "version number mismatch");
    let vrem = v1;
    for (let i = 5; i >= 0; i--) if (vrem & (1 << (i + 12))) vrem ^= 0x1f25 << i;
    assert.equal(vrem, 0, "version BCH syndrome non-zero");
    if (version === 7) assert.equal(v1, 0x07c94, "ISO Table D.1 Version 7 mismatch");
  }

  // Build function-module mask
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n));
  const mark = (r0, c0, h, w) => {
    for (let r = r0; r < r0 + h; r++) {
      for (let c = c0; c < c0 + w; c++) if (r >= 0 && r < n && c >= 0 && c < n) isFunc[r][c] = 1;
    }
  };
  mark(0, 0, 9, 9);
  mark(0, n - 8, 9, 8);
  mark(n - 8, 0, 8, 9);
  for (let t = 0; t < n; t++) { isFunc[6][t] = 1; isFunc[t][6] = 1; }
  const centers = ALIGN[version];
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === centers.length - 1) || (i === centers.length - 1 && j === 0)) continue;
      mark(centers[i] - 2, centers[j] - 2, 5, 5);
    }
  }
  if (version >= 7) { mark(n - 11, 0, 3, 6); mark(0, n - 11, 6, 3); }

  // Read unmasked bitstream
  const bits = [];
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (isFunc[r][c]) continue;
        bits.push(g[r][c] ^ (maskBit(mask, r, c) ? 1 : 0));
      }
    }
  }

  const spec = VERSIONS[version];
  const ecLen = spec[1];
  const blockLengths = [
    ...Array(spec[2]).fill(spec[3]),
    ...Array(spec[4]).fill(spec[5])
  ];
  const totalCodewords = spec[0] + ecLen * blockLengths.length;
  const codewords = [];
  for (let i = 0; i < totalCodewords; i++) {
    let val = 0;
    for (let k = 0; k < 8; k++) val = (val << 1) | bits[i * 8 + k];
    codewords.push(val);
  }

  // De-interleave blocks and verify Reed-Solomon syndromes == 0 for every block
  const blocks = blockLengths.map(() => []);
  const ecBlocks = blockLengths.map(() => []);
  let cursor = 0;
  const maxData = Math.max(...blockLengths);
  for (let d = 0; d < maxData; d++) {
    for (let b = 0; b < blocks.length; b++) {
      if (d < blockLengths[b]) blocks[b].push(codewords[cursor++]);
    }
  }
  for (let e = 0; e < ecLen; e++) {
    for (let b = 0; b < ecBlocks.length; b++) ecBlocks[b].push(codewords[cursor++]);
  }
  assert.equal(cursor, totalCodewords);

  for (let b = 0; b < blocks.length; b++) {
    const full = blocks[b].concat(ecBlocks[b]);
    for (let root = 0; root < ecLen; root++) {
      const x = GF_EXP[root];
      let val = 0;
      for (const coeff of full) val = gfMul(val, x) ^ coeff;
      assert.equal(val, 0, `RS syndrome non-zero for version ${version} block ${b} root ${root}`);
    }
  }

  // Reassemble data bitstream and decode Byte mode UTF-8 payload
  const dataBytes = [].concat(...blocks);
  const dataBits = [];
  for (const byte of dataBytes) {
    for (let k = 7; k >= 0; k--) dataBits.push((byte >>> k) & 1);
  }
  let pos = 0;
  const readBits = len => {
    let v = 0;
    for (let i = 0; i < len; i++) v = (v << 1) | dataBits[pos++];
    return v;
  };
  assert.equal(readBits(4), 4, "expected Byte mode (0100)");
  const count = readBits(version <= 9 ? 8 : 16);
  const payload = new Uint8Array(count);
  for (let i = 0; i < count; i++) payload[i] = readBits(8);
  return { version, text: new TextDecoder().decode(payload) };
}

const cases = [
  { text: "http://a/d/K7M9P2", expectedVersion: 2 },
  { text: "http://192.168.1.42:8080/d/K7M9P2", expectedVersion: 3 },
  { text: "https://sharpfish.yuzukateam.io.vn/d/K7M9P2", expectedVersion: 4 },
  { text: "A".repeat(14), expectedVersion: 1 },
  { text: "B".repeat(26), expectedVersion: 2 },
  { text: "C".repeat(42), expectedVersion: 3 },
  { text: "D".repeat(62), expectedVersion: 4 },
  { text: "E".repeat(84), expectedVersion: 5 },
  { text: "F".repeat(106), expectedVersion: 6 },
  { text: "G".repeat(122), expectedVersion: 7 },
  { text: "H".repeat(152), expectedVersion: 8 },
  { text: "I".repeat(180), expectedVersion: 9 },
  { text: "J".repeat(213), expectedVersion: 10 },
  { text: "http://10.0.0.5:8080/d/9X4W2K", expectedVersion: 3 }
];

for (const c of cases) {
  const svg = DuoQR.toSvg(c.text);
  const decoded = decodeSvg(svg);
  assert.equal(decoded.text, c.text);
  assert.equal(decoded.version, c.expectedVersion, `unexpected version for len=${c.text.length}`);
}

console.log(`PASS DuoQR verified across ${cases.length} cases (Versions 1-10, ISO format/version BCH, RS syndromes, UTF-8 round-trip)`);
