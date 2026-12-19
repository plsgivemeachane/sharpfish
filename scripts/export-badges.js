#!/usr/bin/env node
// Regenerate the move-grade badge family: SVG originals, transparent 256px PNGs,
// a 64px sprite strip with manifest, and the preview contact sheet.
//
//   node scripts/export-badges.js [/path/to/playwright-tools]
//
// When a Playwright tools directory is passed, Playwright renders the SVGs.
// When omitted, a local Chrome/Chromium binary is driven over headless CDP so
// rendering works without external npm dependencies.
//
// Every SVG is built from the same layered coin (cast shadow, metallic rim,
// inverted inner lip, domed face, gloss, specular arc) plus a white faceted
// glyph. All geometry lives in a 128-unit viewBox centred on (64, 64); the
// glyph stays inside a radius of about 31 units so it never crowds the rim.
"use strict";
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const output = path.resolve(__dirname, "../site/badges");
const C = 64;
const R_RIM = 53, R_LIP = 46.5, R_FACE = 43;
const f = n => +n.toFixed(2);
const pt = ([x, y]) => `${f(x)} ${f(y)}`;
const poly = points => "M" + points.map(pt).join("L") + "Z";
const polar = (cx, cy, r, deg) => [cx + r * Math.cos(deg * Math.PI / 180), cy + r * Math.sin(deg * Math.PI / 180)];

// ---------------------------------------------------------------- palette --
// center/edge: face radial gradient; hi/mid/lo: metal rim; tint: glyph foot;
// glow: glyph halo colour; aura: optional soft halo behind the whole coin.
// Optional faceStops / rimStops customize iridescent coins; split enables
// dual-palette split/fractured coins (blorn, double_blorn).
const palette = {
  // Existing 11 core grades (preserved verbatim)
  brilliant:      { center: "#8f5cf2", edge: "#2e0b6e", hi: "#f3e8ff", mid: "#b18cff", lo: "#4c1d95", tint: "#e9dcff", glow: "#c9a6ff", glowOpacity: 0.85, aura: "#a26bff" },
  great:          { center: "#18b58f", edge: "#04382c", hi: "#d5fff1", mid: "#3fd6a8", lo: "#06604a", tint: "#c9fbe8", glow: "#7bf0c9", glowOpacity: 0.55 },
  best:           { center: "#4cb84a", edge: "#0f3d16", hi: "#e1ffd8", mid: "#6fd665", lo: "#1d6b22", tint: "#d6fbcf", glow: "#a4f59a", glowOpacity: 0.5 },
  excellent:      { center: "#86b23a", edge: "#2a4110", hi: "#f2ffd6", mid: "#a7d051", lo: "#4b6b16", tint: "#ecfbc8", glow: "#d3f28f", glowOpacity: 0.35 },
  good:           { center: "#6f9468", edge: "#1f3320", hi: "#e7f2e2", mid: "#97b88e", lo: "#3e5a3a", tint: "#e0eedb", glow: "#c6e0bd", glowOpacity: 0.22 },
  ok:             { center: "#6d7d97", edge: "#1c2434", hi: "#ffffff", mid: "#c3cede", lo: "#56657e", tint: "#dbe3ef", glow: "#e2e8f2", glowOpacity: 0.18 },
  inaccuracy:     { center: "#e3aa1c", edge: "#5e3c02", hi: "#fff6cf", mid: "#fac83a", lo: "#9a6205", tint: "#fff1c2", glow: "#ffe08a", glowOpacity: 0.3 },
  mistake:        { center: "#e8781d", edge: "#5a2104", hi: "#ffe3c4", mid: "#ff9a3d", lo: "#9b3d08", tint: "#ffe6cc", glow: "#ffbf80", glowOpacity: 0.32 },
  blunder:        { center: "#d8343f", edge: "#4d0710", hi: "#ffd3d3", mid: "#f56b6b", lo: "#8f1620", tint: "#ffd9db", glow: "#ff9da2", glowOpacity: 0.4 },
  disaster:       { center: "#b0123a", edge: "#33020f", hi: "#ffc2d0", mid: "#e5355f", lo: "#6e0a22", tint: "#ffd0dc", glow: "#ff6f8f", glowOpacity: 0.45 },
  catastrophe:    { center: "#741020", edge: "#140105", hi: "#ff9b8f", mid: "#9c1c22", lo: "#2a0508", tint: "#ffc9c2", glow: "#ff4a3a", glowOpacity: 0.65, aura: "#ff2a1f" },

  // 25 new Grading v2 badges
  galaxy_brain:   {
    center: "#6e5cf6", edge: "#111654", hi: "#e4ffff", mid: "#6ce6ff", lo: "#461d99", tint: "#d9f8ff", glow: "#7cf2ff", glowOpacity: 0.9, aura: "#6fd4ff",
    faceStops: [[0, "#4ce8ff", 1], [0.42, "#7b5cf6", 0.96], [0.78, "#4b23ad", 0.96], [1, "#0f154d", 1]],
    rimStops: [[0, "#ebffff"], [0.24, "#6be6ff"], [0.52, "#9a6bff"], [0.78, "#3e1a8a"], [0.92, "#7ae6ff"], [1, "#351475"]]
  },
  oracle:         { center: "#2f57e0", edge: "#0a154d", hi: "#dce8ff", mid: "#5c88ff", lo: "#1b2e8a", tint: "#d6e4ff", glow: "#82aaff", glowOpacity: 0.65 },
  quiet_genius:   { center: "#2d8d9e", edge: "#0b2a36", hi: "#d8f6fa", mid: "#5eb8c7", lo: "#174e5e", tint: "#d2f3f7", glow: "#7fe3f0", glowOpacity: 0.5 },
  lifeline:       { center: "#10c49b", edge: "#043c35", hi: "#d6fff5", mid: "#42e3bd", lo: "#0a6b59", tint: "#ccfff2", glow: "#73f7d8", glowOpacity: 0.55 },
  zwischenzug:    { center: "#1498d8", edge: "#052d4f", hi: "#d6f2ff", mid: "#42bff5", lo: "#0a5485", tint: "#d0f0ff", glow: "#72d8ff", glowOpacity: 0.58 },
  underpromotion: { center: "#1aa6b8", edge: "#073442", hi: "#fff4cc", mid: "#e6b84c", lo: "#7a5311", tint: "#fff1c7", glow: "#ffe07d", glowOpacity: 0.55 },
  desperado:      { center: "#d97a1e", edge: "#103b42", hi: "#ffe8c2", mid: "#f09d38", lo: "#195e66", tint: "#ffe9c8", glow: "#ffb85c", glowOpacity: 0.55 },
  flex:           { center: "#d433a8", edge: "#47083b", hi: "#fff2c2", mid: "#f0b83a", lo: "#852068", tint: "#ffdaf6", glow: "#ff85df", glowOpacity: 0.6 },
  book:           { center: "#9e6b3b", edge: "#361e0c", hi: "#f5dec2", mid: "#c4925e", lo: "#5c391b", tint: "#f5e3cc", glow: "#e6ba85", glowOpacity: 0.25 },
  forced:         { center: "#4e7aa8", edge: "#162a42", hi: "#dfecfa", mid: "#7aa4cf", lo: "#2c4c70", tint: "#d8e9fa", glow: "#9cc8f5", glowOpacity: 0.28 },
  tricky:         { center: "#c9851e", edge: "#2a1452", hi: "#ffe8b8", mid: "#d99b38", lo: "#4d2485", tint: "#fff0cc", glow: "#ffbe4f", glowOpacity: 0.52 },
  blorn:          {
    center: "#b34899", edge: "#2e0b6e", hi: "#f3e8ff", mid: "#b18cff", lo: "#4c1d95", tint: "#f5dcff", glow: "#e28aff", glowOpacity: 0.82, aura: "#b84dff",
    split: "diagonal",
    secondary: { center: "#d8343f", edge: "#4d0710", hi: "#ffd3d3", mid: "#f56b6b", lo: "#8f1620", aura: "#ff3347" },
    primary:   { center: "#8f5cf2", edge: "#2e0b6e", hi: "#f3e8ff", mid: "#b18cff", lo: "#4c1d95", aura: "#a26bff" }
  },
  double_blorn:   {
    center: "#b032b8", edge: "#33051e", hi: "#ffe0ff", mid: "#d85cff", lo: "#5a1478", tint: "#ffdaf5", glow: "#ff5ce1", glowOpacity: 0.9, aura: "#ff3696",
    split: "quad",
    secondary: { center: "#d82848", edge: "#4a0514", hi: "#ffcfd9", mid: "#f75270", lo: "#8a1127", aura: "#ff2a4d" },
    primary:   { center: "#914cf7", edge: "#290966", hi: "#f3e8ff", mid: "#b782ff", lo: "#4a1994", aura: "#a259ff" }
  },
  swindle:        { center: "#1fa866", edge: "#083820", hi: "#fff3bd", mid: "#e0b83d", lo: "#135c36", tint: "#e8ffda", glow: "#85f59c", glowOpacity: 0.5 },
  stalemate_trap: { center: "#7a78ad", edge: "#232145", hi: "#f0efff", mid: "#b0aed9", lo: "#464378", tint: "#e8e7fa", glow: "#bfbcfc", glowOpacity: 0.4 },
  miss:           { center: "#e0523c", edge: "#52140b", hi: "#ffd8cf", mid: "#f57c67", lo: "#8f2416", tint: "#ffded6", glow: "#ff9580", glowOpacity: 0.38 },
  poisoned:       { center: "#82c41f", edge: "#300d45", hi: "#e8ffad", mid: "#a5e038", lo: "#4e1870", tint: "#eaffbd", glow: "#b5ff47", glowOpacity: 0.52 },
  cheap_shot:     { center: "#bf7e2a", edge: "#452909", hi: "#f5deb8", mid: "#d69c4d", lo: "#734614", tint: "#f7e3c4", glow: "#e6b873", glowOpacity: 0.28 },
  botez_gambit:   { center: "#e0246b", edge: "#4d0622", hi: "#ffcce0", mid: "#f75c97", lo: "#8a0e3d", tint: "#ffd6e6", glow: "#ff7ab0", glowOpacity: 0.58 },
  mouse_slip:     { center: "#a87052", edge: "#36251f", hi: "#f0ddd3", mid: "#c4947a", lo: "#5e3e2f", tint: "#f2e2d9", glow: "#deb49e", glowOpacity: 0.25 },
  reverse_uno:    { center: "#9c194f", edge: "#24041c", hi: "#ffbdd6", mid: "#cf3472", lo: "#4f0a2b", tint: "#ffd1e3", glow: "#ff478a", glowOpacity: 0.72, aura: "#e61e6b" },
  rollercoaster:  { center: "#eb6b21", edge: "#330b54", hi: "#ffd9ba", mid: "#ff8c42", lo: "#61178c", tint: "#ffe3cc", glow: "#ff8c47", glowOpacity: 0.55 },
  premonition:    { center: "#2bb5e0", edge: "#221054", hi: "#d6faff", mid: "#5cd8ff", lo: "#3b1c8a", tint: "#d9f7ff", glow: "#6ee8ff", glowOpacity: 0.58 },
  bullet_reflex:  { center: "#f2be16", edge: "#593b02", hi: "#fffad1", mid: "#ffd942", lo: "#9c6a04", tint: "#fff7cc", glow: "#ffe45e", glowOpacity: 0.65 },
  think_tank:     { center: "#8f4a56", edge: "#29141a", hi: "#ebd5d9", mid: "#b36f7c", lo: "#4f252e", tint: "#f2dfe3", glow: "#d98d9b", glowOpacity: 0.35 }
};

// ----------------------------------------------------------------- glyphs --
// A glyph is a list of parts. Each part is a filled path (evenodd allowed),
// optionally clipped and transformed. `facet` is a region shaded darker to give
// the two-tone bevel; by default the right half of the coin.
const RIGHT_HALF = "M64 0H128V128H64Z";
const BOTTOM_HALF = "M0 64H128V128H0Z";

function chevronUp(apexY, half, thick) {
  return poly([[C - half, apexY + half], [C, apexY], [C + half, apexY + half], [C + half, apexY + half + thick], [C, apexY + thick], [C - half, apexY + half + thick]]);
}
function chevronDown(topY, half, thick) {
  return poly([[C - half, topY], [C, topY + half], [C + half, topY], [C + half, topY + thick], [C, topY + half + thick], [C - half, topY + thick]]);
}
function chevronRight(leftX, half, thick) {
  return poly([[leftX, C - half], [leftX + half, C], [leftX, C + half], [leftX + thick, C + half], [leftX + half + thick, C], [leftX + thick, C - half]]);
}

function star(cx, cy, outer, inner) {
  const points = [];
  for (let i = 0; i < 10; i++) points.push(polar(cx, cy, i % 2 ? inner : outer, -90 + i * 36));
  let facets = "";
  for (let i = 0; i < 5; i++) facets += poly([[cx, cy], points[i * 2], points[(i * 2 + 1) % 10]]);
  return { d: poly(points), facet: facets };
}

function sparkle(cx, cy, rx, ry, waist) {
  return `M${f(cx)} ${f(cy - ry)}Q${f(cx + waist)} ${f(cy - waist)} ${f(cx + rx)} ${f(cy)}Q${f(cx + waist)} ${f(cy + waist)} ${f(cx)} ${f(cy + ry)}Q${f(cx - waist)} ${f(cy + waist)} ${f(cx - rx)} ${f(cy)}Q${f(cx - waist)} ${f(cy - waist)} ${f(cx)} ${f(cy - ry)}Z`;
}

function circlePath(cx, cy, r) {
  return `M${f(cx - r)} ${f(cy)}a${r} ${r} 0 1 0 ${f(2 * r)} 0a${r} ${r} 0 1 0 ${f(-2 * r)} 0Z`;
}

function ringArc(cx, cy, rOut, rIn, startDeg, endDeg) {
  const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  const p1 = polar(cx, cy, rOut, startDeg), p2 = polar(cx, cy, rOut, endDeg);
  const p3 = polar(cx, cy, rIn, endDeg), p4 = polar(cx, cy, rIn, startDeg);
  return `M${pt(p1)}A${f(rOut)} ${f(rOut)} 0 ${large} 1 ${pt(p2)}L${pt(p3)}A${f(rIn)} ${f(rIn)} 0 ${large} 0 ${pt(p4)}Z`;
}

function laurel(cx, cy, radius) {
  let leaves = "", stems = "";
  for (const side of [-1, 1]) {
    const arc = [];
    for (let i = 0; i < 5; i++) {
      const theta = 30 + i * 18.5;
      const rad = theta * Math.PI / 180;
      const x = cx + side * radius * Math.sin(rad), y = cy + radius * Math.cos(rad);
      arc.push([x, y]);
      const tx = side * Math.cos(rad), ty = -Math.sin(rad);
      const angle = Math.atan2(ty, tx) + side * 0.72;
      const len = 12.5 - i * 0.7, wid = 5.4 - i * 0.35;
      const ux = Math.cos(angle), uy = Math.sin(angle), nx = -uy, ny = ux;
      const p = (a, b) => [x + ux * a + nx * b, y + uy * a + ny * b];
      leaves += `M${pt(p(0, 0))}C${pt(p(len * 0.3, wid))} ${pt(p(len * 0.75, wid * 0.9))} ${pt(p(len, 0))}C${pt(p(len * 0.75, -wid * 0.9))} ${pt(p(len * 0.3, -wid))} ${pt(p(0, 0))}Z`;
    }
    const start = [cx + side * radius * Math.sin(14 * Math.PI / 180), cy + radius * Math.cos(14 * Math.PI / 180)];
    stems += `M${pt(start)}A${radius} ${radius} 0 0 ${side > 0 ? 0 : 1} ${pt(arc[4])}`;
  }
  return { leaves, stems };
}

function thumbsUp() {
  const cuff = "M36 59.5Q36 57 38.5 57H45.5Q48 57 48 59.5V88.5Q48 91 45.5 91H38.5Q36 91 36 88.5Z";
  const hand = "M51 59L60.5 40.5Q63.6 34.6 68.8 36.6Q73.4 38.6 72.1 44.6L70 55H85.5Q92.6 55 91.6 62.4L88.4 84.6Q87.4 91 81 91H51Z";
  const creases = "M73 66.4H89.6V68.6H73ZM73 74.8H88.6V77H73ZM73 83H87.6V85.2H73Z";
  return [{ d: cuff }, { d: hand + creases }];
}

function burst() {
  const cx = 63.5, cy = 63.5;
  const outer = [31, 23, 28, 21.5, 30, 22, 27, 24, 29.5, 21, 26];
  const jitter = [0, 4, -3, 5, 2, -4, 3, -2, 4, -3, 2];
  const points = [];
  outer.forEach((r, k) => {
    const a = -90 + k * 360 / 11 + jitter[k];
    points.push(polar(cx, cy, r, a));
    points.push(polar(cx, cy, 14.5, a + 180 / 11));
  });
  const shard = (angle, r, size, spin) => {
    const [x, y] = polar(cx, cy, r, angle);
    return poly([polar(x, y, size, angle + spin), polar(x, y, size * 0.55, angle + spin + 125), polar(x, y, size * 0.7, angle + spin + 230)]);
  };
  return [{ d: poly(points), facetOpacity: 0.16 }, { d: shard(-40, 37, 5.6, 10) + shard(146, 37.5, 5.2, -20) + shard(62, 37.5, 4.4, 40) }];
}

function skull() {
  const cranium = "M64 32C80.5 32 91 43.5 91 58.5C91 67.6 86.3 73.5 80.5 76.5V83H47.5V76.5C41.7 73.5 37 67.6 37 58.5C37 43.5 47.5 32 64 32Z";
  const jaw = "M49.5 85.5H78.5V91.5Q78.5 95 75 95H53Q49.5 95 49.5 91.5Z";
  const eyes = poly([[44.5, 56.5], [59.5, 60], [57.8, 70.5], [47, 69.5]]) + poly([[83.5, 56.5], [68.5, 60], [70.2, 70.5], [81, 69.5]]);
  const nose = poly([[64, 71.5], [68.2, 79.5], [59.8, 79.5]]);
  const teeth = "M56.6 85.5H59V95H56.6ZM62.8 85.5H65.2V95H62.8ZM69 85.5H71.4V95H69Z";
  return [{ d: cranium + eyes + nose, facetOpacity: 0.12 }, { d: jaw + teeth, facetOpacity: 0.12 }];
}

function shatteredCrown() {
  const body = poly([[40, 82], [36, 51], [51.5, 63], [64, 40], [76.5, 63], [92, 51], [88, 82]]);
  const band = "M38.5 85.5H89.5V94H38.5Z";
  const jewels = circlePath(36, 47.5, 4.6) + circlePath(92, 47.5, 4.6);
  const crown = body + band + jewels;
  const crack = [[65.5, 34], [60.5, 50], [67.5, 60], [59.5, 71.5], [66.5, 81], [61.5, 100]];
  const left = "M0 0H65.5" + crack.map(p => "L" + pt(p)).join("") + "V128H0Z";
  const right = "M128 0H65.5" + crack.map(p => "L" + pt(p)).join("") + "V128H128Z";
  return [
    { d: crown, clip: left, transform: "translate(-2 1) rotate(-7 44 95)", facetOpacity: 0 },
    { d: crown, clip: right, transform: "translate(2.5 2) rotate(8 86 95)", facetOpacity: 0.24, facet: "M0 0H128V128H0Z" },
    { d: poly([[61.5, 28.5], [67, 25.5], [66, 33]]) }
  ];
}

// --- 25 new Grading v2 glyph constructors ---

function galaxyNova() {
  // 8-point radiant cosmic nova with alternating cardinal/diagonal spikes and carved facets.
  const pts = [];
  for (let i = 0; i < 16; i++) {
    const isOuter = i % 2 === 0;
    const isCardinal = i % 4 === 0;
    const r = isOuter ? (isCardinal ? 31 : 23) : 8.5;
    pts.push(polar(C, C, r, -90 + i * 22.5));
  }
  let facets = "";
  for (let i = 0; i < 8; i++) facets += poly([[C, C], pts[i * 2], pts[(i * 2 + 1) % 16]]);
  // Four orbiting cosmic diamond motes in the open quadrants.
  const motes = [-67.5, -22.5, 22.5, 67.5, 112.5, 157.5, 202.5, 247.5]
    .filter((_, idx) => idx % 2 === 0)
    .map(deg => {
      const [x, y] = polar(C, C, 28.5, deg);
      return poly([[x, y - 3.6], [x + 3.2, y], [x, y + 3.6], [x - 3.2, y]]);
    }).join("");
  return [
    { d: poly(pts), facet: facets, facetOpacity: 0.22 },
    { d: motes, opacity: 0.85, facetOpacity: 0.1 }
  ];
}

function oracleEye() {
  // Faceted all-seeing eye with diamond prism iris and vertical prism rays.
  const outer = "M33 64Q64 36 95 64Q64 92 33 64Z";
  const inner = "M43.5 64Q64 46.5 84.5 64Q64 81.5 43.5 64Z";
  const prism = poly([[64, 49.5], [75.5, 64], [64, 78.5], [52.5, 64]]);
  const slit = poly([[64, 57.5], [67.8, 64], [64, 70.5], [60.2, 64]]);
  const rays = poly([[64, 32.5], [67.6, 42.5], [60.4, 42.5]]) + poly([[64, 95.5], [67.6, 85.5], [60.4, 85.5]]);
  return [
    { d: outer + inner, facetOpacity: 0.2 },
    { d: prism + slit, facetOpacity: 0.24 },
    { d: rays, opacity: 0.88, facetOpacity: 0.18 }
  ];
}

function quietGeniusGlyph() {
  // Sleek geometric crescent cradling a silent floating diamond and subtle ripple arc.
  // Outer circle (60, 64, r=26.5) minus inner offset circle (72, 60, r=21.5).
  const crescent = "M73.5 39.8A26.5 26.5 0 1 0 76.8 84.5A21.2 21.2 0 1 1 73.5 39.8Z";
  const diamond = poly([[74.5, 51], [84, 63.5], [74.5, 76], [65, 63.5]]);
  const wave = ringArc(67, 63.5, 28, 24.4, -32, 32);
  return [
    { d: crescent, facet: BOTTOM_HALF, facetOpacity: 0.16 },
    { d: diamond, facet: "M74.5 0H128V128H74.5Z", facetOpacity: 0.24 },
    { d: wave, opacity: 0.78, facetOpacity: 0.12 }
  ];
}

function lifelineShield() {
  // Bold heraldic shield with a crisp heart-pulse ECG zigzag cutout.
  const shield = "M64 33.5L90 42.5V63.5C90 79.5 77.5 90 64 95C50.5 90 38 79.5 38 63.5V42.5Z";
  // Thick closed pulse ribbon cut through the shield (evenodd).
  const pulse = poly([
    [42.5, 62.5], [52.2, 62.5], [58.5, 48.5], [65.5, 71.5], [71.5, 59.5], [85.5, 59.5],
    [85.5, 65.5], [75, 65.5], [65.2, 82.5], [58.2, 59.5], [55.2, 68.5], [42.5, 68.5]
  ]);
  return [{ d: shield + pulse, facetOpacity: 0.2 }];
}

function zwischenzugGlyph() {
  // Sharp electric Z-sidestep arrow: enters left, jogs sharply, strikes right.
  const body = poly([
    [34, 73], [52.5, 73], [63.5, 49.5], [74, 49.5], [74, 41], [93, 55.5],
    [74, 70], [74, 61.5], [68.5, 61.5], [57.5, 85], [34, 85]
  ]);
  // Accent lightning chevron flick at top-left to heighten the intermezzo energy.
  const spark = poly([[41, 44], [47, 50], [41, 56], [46, 56], [52, 50], [46, 44]]);
  return [
    { d: body, facet: BOTTOM_HALF, facetOpacity: 0.2 },
    { d: spark, opacity: 0.78, facetOpacity: 0.12 }
  ];
}

function underpromotionKnight() {
  // Stylized geometric chess knight profile facing right + small upward star.
  const knight = "M41 91V85.5L46 82.5C42.5 72 42 56.5 50 46.5L54.5 36.5L61.5 41.5L67 37.5L69.5 43.5C75.5 45.5 81.5 51.5 86 58L82.5 65.5L75.5 64.5L68 62.5L64.5 66C68.5 71.5 74 76.5 78.5 82.5L83 85.5V91Z";
  const eye = poly([[63.5, 49], [68, 52], [63.5, 55], [60.5, 52]]);
  const baseCut = "M44 85.8H80V88H44Z";
  const miniStar = sparkle(85.5, 41.5, 8.5, 10, 2.2);
  return [
    { d: knight + eye + baseCut, facetOpacity: 0.18 },
    { d: miniStar, facet: "M85.5 0H128V128H85.5Z", facetOpacity: 0.2 }
  ];
}

function desperadoSword() {
  // Diagonal snapping saber mid-swing with a flying burst spark at the fracture.
  const hilt = poly([[36, 86], [42, 92], [53, 81], [58.5, 86.5], [63, 82], [46, 65], [41.5, 69.5], [47, 75]]);
  const lowerBlade = poly([[52, 68], [60, 76], [69.5, 66.5], [66.5, 58.5], [61.5, 58.5]]);
  const upperBlade = poly([[68, 52], [75, 59], [89, 41], [90, 38], [87, 39]]);
  const spark = sparkle(54, 47, 9.5, 11, 2.5);
  const shard = poly([[78, 69], [86, 66], [83, 75]]);
  return [
    { d: hilt + lowerBlade, facet: BOTTOM_HALF, facetOpacity: 0.18 },
    { d: upperBlade, transform: "translate(2.5 -2) rotate(6 79 49)", facetOpacity: 0.22 },
    { d: spark + shard, facetOpacity: 0.15 }
  ];
}

function flexCrown() {
  // Vivid gleaming three-peak crown with double-star flourish.
  const body = poly([[40, 81], [36, 52], [51, 63], [64, 42], [77, 63], [92, 52], [88, 81]]);
  const gemCut = poly([[64, 57], [69, 64.5], [64, 72], [59, 64.5]]);
  const band = "M39 84.5H89V91.5H39Z";
  const stars = sparkle(42, 39.5, 7.2, 8.5, 1.9) + sparkle(85.5, 38.5, 9, 10.5, 2.3);
  return [
    { d: body + gemCut + band, facetOpacity: 0.22 },
    { d: stars, facetOpacity: 0.14 }
  ];
}

function openBook() {
  // Crisp geometric open book with angled left/right pages and base spine cover.
  const leftPage = "M61.5 46.5C52 42 42 42 35 45.5V82C42 78.5 52 78.5 61.5 83.5Z";
  const rightPage = "M66.5 46.5C76 42 86 42 93 45.5V82C86 78.5 76 78.5 66.5 83.5Z";
  const cover = "M35 85.5C43 82.5 53 83 64 89C75 83 85 82.5 93 85.5V90C85 87 75 87.5 64 93.5C53 87.5 43 87 35 90Z";
  return [
    { d: leftPage + rightPage, facetOpacity: 0.2 },
    { d: cover, opacity: 0.9, facetOpacity: 0.22 }
  ];
}

function forcedArrow() {
  // Single bold geometric right arrow.
  const arrow = poly([[35, 56.5], [65.5, 56.5], [65.5, 42.5], [93.5, 64], [65.5, 85.5], [65.5, 71.5], [35, 71.5]]);
  return [{ d: arrow, facet: BOTTOM_HALF, facetOpacity: 0.2 }];
}

function trickyHook() {
  // Sly hooked feint-arrow curving over and snapping back + fox-glint diamond.
  const hook = "M37 83.5C35.5 61 45 40.5 65.5 40.5C80.5 40.5 89.5 50 89.5 63C89.5 74.5 81 82.5 69.5 82.5H64V90L47.5 77L64 64V71.5H69C75.2 71.5 78.5 68 78.5 62.5C78.5 55.5 73.5 51 65 51C52.5 51 47.5 64.5 48 83.5Z";
  const glint = sparkle(43.5, 43.5, 8, 9.5, 2.1);
  return [
    { d: hook, facetOpacity: 0.2 },
    { d: glint, facet: "M43.5 0H128V128H43.5Z", facetOpacity: 0.16 }
  ];
}

function blornSplitGlyph() {
  // Half Brilliant violet sparkle (upper-left) + half Blunder crimson impact burst (lower-right),
  // separated cleanly along the jagged diagonal fracture.
  const brSparkle = sparkle(47.5, 47.5, 13.5, 16.5, 3.3);
  const brAccent = sparkle(37.5, 65.5, 5.2, 6.2, 1.4);
  // Jagged impact burst anchored in lower-right quadrant (79.5, 79.5).
  const bx = 79.5, by = 79.5;
  const radii = [19.5, 14.5, 18.5, 13.5, 18, 14, 17.5, 13.5];
  const burstPts = [];
  radii.forEach((r, k) => {
    const a = -15 + k * 45;
    burstPts.push(polar(bx, by, r, a));
    burstPts.push(polar(bx, by, 8.6, a + 22.5));
  });
  const shard = poly([[93, 55], [98, 51.5], [96.5, 58.5]]) + poly([[56, 93], [51.5, 97], [59, 96]]);
  return [
    { d: brSparkle + brAccent, clip: BLORN_LEFT_CLIP, facet: "M47.5 0H128V128H47.5Z", facetOpacity: 0.16 },
    { d: poly(burstPts) + shard, clip: BLORN_RIGHT_CLIP, facet: "M79.5 0H128V128H79.5Z", facetOpacity: 0.22 }
  ];
}

function doubleBlornGlyph() {
  // Twin-fractured chaos burst combining cardinal violet nova rays with jagged crimson impact spikes.
  const pts = [];
  const outer = [31.5, 22, 29, 21, 31.5, 22, 29, 21, 31.5, 22, 29, 21];
  const jitter = [0, 3, -3, 4, 0, -4, 3, -3, 0, 4, -3, 3];
  outer.forEach((r, k) => {
    const a = -90 + k * 30 + jitter[k];
    pts.push(polar(C, C, r, a));
    pts.push(polar(C, C, k % 3 === 0 ? 11 : 14.5, a + 15));
  });
  const coreCut = poly([[64, 52], [75, 64], [64, 76], [53, 64]]);
  const innerSpark = sparkle(64, 64, 8.5, 10.5, 2.2);
  const shards = poly([[35, 39], [41, 35], [39.5, 42]]) + poly([[93, 89], [87, 93], [88.5, 86]]) +
    poly([[91, 37], [96, 42], [89, 43]]) + poly([[37, 91], [32, 86], [39, 85]]);
  return [
    { d: poly(pts) + coreCut, facetOpacity: 0.2 },
    { d: innerSpark + shards, facetOpacity: 0.14 }
  ];
}

function swindleArrow() {
  // Bold rising U-turn reversal arrow: drops on left, loops at bottom, shoots high up right.
  const uturn = "M39.5 47H49.5V70.5C49.5 76.2 53.5 80 59 80C64.5 80 68.5 76.2 68.5 70.5V52.5H57.5L73.5 33.5L89.5 52.5H78.5V70.5C78.5 82.2 70.2 90 59 90C47.8 90 39.5 82.2 39.5 70.5Z";
  return [{ d: uturn, facetOpacity: 0.2 }];
}

function stalemateLock() {
  // Twin balanced interlocking half-arcs around a crisp central deadlock diamond.
  const arcTop = ringArc(C, C, 29.5, 20.5, 196, 344);
  const arcBot = ringArc(C, C, 29.5, 20.5, 16, 164);
  // Small inward equilibrium lock stops at the open ends.
  const stops = poly([[34.5, 58.5], [46, 58.5], [46, 62.5], [34.5, 62.5]]) +
                poly([[82, 65.5], [93.5, 65.5], [93.5, 69.5], [82, 69.5]]);
  const core = poly([[64, 51], [77, 64], [64, 77], [51, 64]]);
  const hole = circlePath(64, 64, 4.6);
  return [
    { d: arcTop + arcBot + stops, facetOpacity: 0.18 },
    { d: core + hole, facetOpacity: 0.22 }
  ];
}

function missCrosshair() {
  // Broken target ring (4 segmented quadrants) with bold central X.
  const segs =
    ringArc(C, C, 29.5, 22.8, -76, -14) +
    ringArc(C, C, 29.5, 22.8, 14, 76) +
    ringArc(C, C, 29.5, 22.8, 104, 166) +
    ringArc(C, C, 29.5, 22.8, 194, 256);
  // Crisp centered X.
  const w = 4.2, s = 14.2;
  const xShape = poly([
    [C - s, C - s + w], [C - s + w, C - s], [C, C - w], [C + s - w, C - s],
    [C + s, C - s + w], [C + w, C], [C + s, C + s - w], [C + s - w, C + s],
    [C, C + w], [C - s + w, C + s], [C - s, C + s - w], [C - w, C]
  ]);
  return [
    { d: segs, opacity: 0.9, facetOpacity: 0.16 },
    { d: xShape, facetOpacity: 0.22 }
  ];
}

function poisonedDroplet() {
  // Faceted toxic potion droplet with crescent bubble cutout and flanking venom beads.
  const drop = "M64 34C64 34 86 57.5 86 72.5C86 84.8 76.2 94.5 64 94.5C51.8 94.5 42 84.8 42 72.5C42 57.5 64 34 64 34Z";
  // Sharp venomous crescent / bio-fang cutout inside lower-left belly.
  const bubble = "M53.5 67C50 72.5 51.2 80.2 57 84.2C54.5 79.2 55 73.5 58.2 69.5Z";
  const fangs = poly([[60, 62], [64, 73.5], [66.5, 65]]) + poly([[69.5, 63], [73, 73.5], [75, 65.5]]);
  const beads = circlePath(42, 49, 4.2) + circlePath(86, 54, 3.6);
  return [
    { d: drop + bubble + fangs, facetOpacity: 0.2 },
    { d: beads, opacity: 0.85, facetOpacity: 0.14 }
  ];
}

function cheapShotDart() {
  // Crooked angular dart piercing toward a small hollow offset star.
  const dart = poly([[35, 86], [42, 74], [48, 76], [62, 62], [58.5, 58.5], [73.5, 53.5], [68.5, 68.5], [65, 65], [51, 79], [53, 85], [41, 92], [43.5, 83.5]]);
  // Small hollow 4-point star at upper-right.
  const outerS = sparkle(80.5, 45.5, 13, 13, 3.8);
  const innerS = sparkle(80.5, 45.5, 6.2, 6.2, 1.8);
  return [
    { d: dart, facet: BOTTOM_HALF, facetOpacity: 0.2 },
    { d: outerS + innerS, facet: "M80.5 0H128V128H80.5Z", facetOpacity: 0.16 }
  ];
}

function botezQueenCrown() {
  // Upside-down 5-point queen's crown split cleanly by a jagged crack, with a falling pearl!
  const band = "M39 36H89V43.5H39Z";
  const body = poly([
    [40.5, 46.5], [87.5, 46.5], [91.5, 74], [79, 62], [75, 79],
    [64, 64], [53, 79], [49, 62], [36.5, 74]
  ]);
  const pearls = circlePath(36.5, 77.5, 3.7) + circlePath(53, 82.5, 3.7) +
                 circlePath(75, 82.5, 3.7) + circlePath(91.5, 77.5, 3.7);
  const crown = band + body + pearls;
  const crack = [[65.5, 30], [61.5, 45], [66.5, 55], [62.5, 65], [65, 90]];
  const left = "M0 0H65.5" + crack.map(p => "L" + pt(p)).join("") + "V128H0Z";
  const right = "M128 0H65.5" + crack.map(p => "L" + pt(p)).join("") + "V128H128Z";
  const fallingPearl = circlePath(64, 90.5, 4.4);
  return [
    { d: crown, clip: left, transform: "translate(-2.2 -1) rotate(7 44 38)", facetOpacity: 0 },
    { d: crown, clip: right, transform: "translate(2.4 0.5) rotate(-8 86 38)", facetOpacity: 0.24, facet: "M0 0H128V128H0Z" },
    { d: fallingPearl, facetOpacity: 0.2 }
  ];
}

function mouseSlipCursor() {
  // Tilted/skidding mouse cursor arrow with crisp motion-slip speed trails.
  const cursor = poly([[47, 36], [47, 81], [58, 70], [66, 86.5], [73.5, 83], [65.5, 66.5], [80.5, 66.5]]);
  const trails =
    poly([[33, 52], [45, 47], [46, 51], [34, 56]]) +
    poly([[31, 63], [43, 58], [44, 62], [32, 67]]) +
    poly([[35, 73.5], [44, 70], [45, 73.5], [36, 77]]);
  return [
    { d: cursor, transform: "translate(5 1) rotate(18 64 64)", facetOpacity: 0.22 },
    { d: trails, opacity: 0.82, facetOpacity: 0.1 }
  ];
}

function reverseUnoArrows() {
  // Iconic opposing twin diagonal reversal arrows with 180-degree symmetry.
  const upper = "M36.5 64C37.5 49 48.5 40 65.5 40H71V32.5L90.5 46.5L71 60.5V51.5H65C54.5 51.5 48.5 56 46.5 64Z";
  const lower = "M91.5 64C90.5 79 79.5 88 62.5 88H57V95.5L37.5 81.5L57 67.5V76.5H63C73.5 76.5 79.5 72 81.5 64Z";
  return [
    { d: upper, facet: BOTTOM_HALF, facetOpacity: 0.18 },
    { d: lower, facet: BOTTOM_HALF, facetOpacity: 0.22 }
  ];
}

function rollercoasterWave() {
  // Dramatic thick zig-zag peak-trough-peak waveform ending in a sharp climbing arrow.
  const wave = poly([
    [33.5, 73], [49, 44], [65.5, 74.5], [79, 49.5], [72.5, 46.5], [89.5, 38.5],
    [91.5, 57], [85.5, 53.5], [65.5, 90.5], [49, 60], [41, 77.5]
  ]);
  return [{ d: wave, facet: BOTTOM_HALF, facetOpacity: 0.22 }];
}

function bulletBolt() {
  // Razor-sharp faceted electric lightning bolt.
  const bolt = poly([[70.5, 34.5], [43.5, 66.5], [60.5, 66.5], [53.5, 93.5], [84.5, 59], [66.5, 59]]);
  return [{ d: bolt, facetOpacity: 0.24 }];
}

function crackedHourglass() {
  // Geometric hourglass with upper/lower sand chambers split diagonally by a fracture crack.
  const topCap = "M43.5 36.5H84.5V43H43.5Z";
  const botCap = "M43.5 85H84.5V91.5H43.5Z";
  const topBulb = poly([[47, 43], [81, 43], [67, 62.5], [61, 62.5]]);
  const topAir = poly([[53, 47], [75, 47], [68, 55.5], [60, 55.5]]);
  const botBulb = poly([[61, 65.5], [67, 65.5], [81, 85], [47, 85]]);
  const botAir = poly([[62, 68.5], [66, 68.5], [73.5, 79], [54.5, 79]]);
  const glass = topCap + botCap + topBulb + topAir + botBulb + botAir;
  const crack = [[34, 71], [50, 64], [58, 69], [70, 59], [79, 63], [94, 54]];
  const upper = "M0 0H128V54" + [...crack].reverse().map(p => "L" + pt(p)).join("") + "H0Z";
  const lower = "M0 128H128V54" + [...crack].reverse().map(p => "L" + pt(p)).join("") + "H0Z";
  return [
    { d: glass, clip: upper, transform: "translate(-1.2 -1.2) rotate(-3 64 50)", facetOpacity: 0.14 },
    { d: glass, clip: lower, transform: "translate(1.4 1.3) rotate(3 64 78)", facetOpacity: 0.24, facet: RIGHT_HALF }
  ];
}

// Split-coin diagonal and quad fracture geometry for blorn & double_blorn.
// Strictly monotonic along each diagonal so the jagged lightning bolt slices cleanly edge-to-edge.
const BLORN_DIAG = [[116, 12], [95, 33], [78, 46], [81, 52], [62, 62], [66, 68], [48, 79], [50, 84], [33, 95], [12, 116]];
const BLORN_LEFT_CLIP = "M0 0H128V12" + BLORN_DIAG.map(p => "L" + pt(p)).join("") + "L0 128Z";
const BLORN_RIGHT_CLIP = "M128 128V12" + BLORN_DIAG.map(p => "L" + pt(p)).join("") + "L0 128Z";
const BLORN_CRACK_LINE = "M" + BLORN_DIAG.map(pt).join("L");

// Quad fracture for double_blorn (two intersecting jagged diagonals slicing edge-to-edge).
const QUAD_D1 = [[18, 18], [41, 44], [47, 43], [64, 64], [81, 85], [87, 84], [110, 110]];
const QUAD_D2 = [[110, 18], [84, 41], [85, 47], [64, 64], [43, 81], [44, 87], [18, 110]];
const QUAD_PRIMARY_CLIP =
  "M0 0H128L110 18L84 41L85 47L64 64L47 43L41 44L18 18Z" +
  "M0 128H128L110 110L87 84L81 85L64 64L43 81L44 87L18 110Z";
const QUAD_SECONDARY_CLIP =
  "M0 0V128L18 110L44 87L43 81L64 64L47 43L41 44L18 18Z" +
  "M128 0V128L110 110L87 84L81 85L64 64L85 47L84 41L110 18Z";
const QUAD_CRACK_LINE =
  "M" + QUAD_D1.map(pt).join("L") +
  "M" + QUAD_D2.map(pt).join("L");

const brilliantLaurel = laurel(64, 60, 33);
const bestStar = star(64, 66, 31, 13.2);

const badges = [
  // Existing 11 core grades
  { key: "brilliant", label: "Brilliant", symbol: "crowned sparkle with laurel",
    parts: [{ d: sparkle(64, 59, 20, 25, 4.4) }, { d: brilliantLaurel.leaves, facetOpacity: 0.12 }], stroke: brilliantLaurel.stems, crown: true },
  { key: "great", label: "Great", symbol: "double up chevron",
    parts: [{ d: chevronUp(38, 21, 11.5) }, { d: chevronUp(57, 21, 11.5), opacity: 0.86 }] },
  { key: "best", label: "Best", symbol: "faceted star",
    parts: [{ d: bestStar.d, facet: bestStar.facet }] },
  { key: "excellent", label: "Excellent", symbol: "thumbs up", parts: thumbsUp() },
  { key: "good", label: "Good", symbol: "check",
    parts: [{ d: poly([[36.5, 63], [45.5, 54], [57.5, 66], [82.5, 41], [91.5, 50], [57.5, 84]]) }] },
  { key: "ok", label: "OK", symbol: "diamond on dash",
    parts: [{ d: poly([[64, 41], [87, 64], [64, 87], [41, 64]]), facet: "M64 0H128V128H64ZM0 64H64V128H0Z" },
            { d: "M25.5 61Q24 61 24 62.5V65.5Q24 67 25.5 67H35V61ZM102.5 61Q104 61 104 62.5V65.5Q104 67 102.5 67H93V61Z" }] },
  { key: "inaccuracy", label: "Inaccuracy", symbol: "single down chevron",
    parts: [{ d: chevronDown(44, 24, 14.5) }] },
  { key: "mistake", label: "Mistake", symbol: "double down chevron",
    parts: [{ d: chevronDown(36.5, 21, 11.5), opacity: 0.86 }, { d: chevronDown(55.5, 21, 11.5) }] },
  { key: "blunder", label: "Blunder", symbol: "impact burst", parts: burst() },
  { key: "disaster", label: "Disaster", symbol: "skull", parts: skull() },
  { key: "catastrophe", label: "Catastrophe", symbol: "shattered crown", parts: shatteredCrown() },

  // 25 new Grading v2 badges
  { key: "galaxy_brain", label: "Galaxy Brain", symbol: "crowned cosmic 8-point nova", parts: galaxyNova(), crown: true },
  { key: "oracle", label: "Oracle", symbol: "faceted prism eye", parts: oracleEye() },
  { key: "quiet_genius", label: "Quiet Genius", symbol: "crescent and silent wave diamond", parts: quietGeniusGlyph() },
  { key: "lifeline", label: "Lifeline", symbol: "pulse shield", parts: lifelineShield() },
  { key: "zwischenzug", label: "Zwischenzug", symbol: "sidestep lightning arrow", parts: zwischenzugGlyph() },
  { key: "underpromotion", label: "Underpromotion", symbol: "knight silhouette with star", parts: underpromotionKnight() },
  { key: "desperado", label: "Desperado", symbol: "snapping saber and spark", parts: desperadoSword() },
  { key: "flex", label: "Flex", symbol: "gleaming crown with stars", parts: flexCrown() },
  { key: "book", label: "Book", symbol: "open book", parts: openBook() },
  { key: "forced", label: "Forced", symbol: "bold right arrow", parts: forcedArrow() },
  { key: "tricky", label: "Tricky", symbol: "hooked feint arrow and glint", parts: trickyHook() },
  { key: "blorn", label: "Blorn", symbol: "split sparkle and burst with crack", parts: blornSplitGlyph(), halfCrown: true },
  { key: "double_blorn", label: "Double Blorn", symbol: "twin-fractured chaos burst", parts: doubleBlornGlyph() },
  { key: "swindle", label: "Swindle", symbol: "rising U-turn arrow", parts: swindleArrow() },
  { key: "stalemate_trap", label: "Stalemate Trap", symbol: "balanced lock ring", parts: stalemateLock() },
  { key: "miss", label: "Miss", symbol: "broken crosshair with X", parts: missCrosshair() },
  { key: "poisoned", label: "Poisoned", symbol: "toxic potion droplet", parts: poisonedDroplet() },
  { key: "cheap_shot", label: "Cheap Shot", symbol: "crooked dart and hollow star", parts: cheapShotDart() },
  { key: "botez_gambit", label: "Botez Gambit", symbol: "upside-down cracked queen crown", parts: botezQueenCrown() },
  { key: "mouse_slip", label: "Mouse Slip", symbol: "slipped cursor arrow", parts: mouseSlipCursor() },
  { key: "reverse_uno", label: "Reverse Uno", symbol: "opposing reversal arrows", parts: reverseUnoArrows() },
  { key: "rollercoaster", label: "Rollercoaster", symbol: "zig-zag swing wave", parts: rollercoasterWave() },
  { key: "premonition", label: "Premonition", symbol: "double fast-forward chevrons",
    parts: [{ d: chevronRight(38, 20.5, 11.5), facet: BOTTOM_HALF, opacity: 0.86 }, { d: chevronRight(57, 20.5, 11.5), facet: BOTTOM_HALF }] },
  { key: "bullet_reflex", label: "Bullet Reflex", symbol: "lightning bolt", parts: bulletBolt() },
  { key: "think_tank", label: "Think Tank", symbol: "cracked hourglass", parts: crackedHourglass() }
];

// ------------------------------------------------------------------- coin --
function rimGrad(gradId, stops, p) {
  if (stops) {
    return `<linearGradient id="${gradId}" x1="0" y1="11" x2="0" y2="117" gradientUnits="userSpaceOnUse">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</linearGradient>`;
  }
  return `<linearGradient id="${gradId}" x1="0" y1="11" x2="0" y2="117" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${p.hi}"/><stop offset=".3" stop-color="${p.mid}"/><stop offset=".72" stop-color="${p.lo}"/><stop offset=".9" stop-color="${p.mid}"/><stop offset="1" stop-color="${p.lo}"/></linearGradient>`;
}

function lipGrad(gradId, p) {
  return `<linearGradient id="${gradId}" x1="0" y1="17.5" x2="0" y2="110.5" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${p.lo}"/><stop offset=".55" stop-color="${p.mid}"/><stop offset="1" stop-color="${p.hi}"/></linearGradient>`;
}

function faceGrad(gradId, stops, p) {
  if (stops) {
    return `<radialGradient id="${gradId}" cx="64" cy="50" r="52" gradientUnits="userSpaceOnUse">${stops.map(([o, c, op]) => `<stop offset="${o}" stop-color="${c}"${op < 1 ? ` stop-opacity="${op}"` : ""}/>`).join("")}</radialGradient>`;
  }
  return `<radialGradient id="${gradId}" cx="64" cy="50" r="52" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${p.center}"/><stop offset=".55" stop-color="${p.center}" stop-opacity=".9"/><stop offset="1" stop-color="${p.edge}"/></radialGradient>`;
}

function svgFor(badge) {
  const k = badge.key, p = palette[k];
  const id = name => `${k}-${name}`;
  const defs = [];
  defs.push(rimGrad(id("rim"), p.rimStops, p));
  defs.push(lipGrad(id("lip"), p));
  defs.push(faceGrad(id("face"), p.faceStops, p));
  defs.push(`<linearGradient id="${id("gloss")}" x1="0" y1="21" x2="0" y2="47" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff" stop-opacity=".24"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`);
  defs.push(`<linearGradient id="${id("glyph")}" x1="0" y1="34" x2="0" y2="96" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#fff"/><stop offset="1" stop-color="${p.tint}"/></linearGradient>`);
  defs.push(`<filter id="${id("cast")}" x="0" y="0" width="128" height="128" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="1.6"/></filter>`);
  defs.push(`<filter id="${id("lift")}" x="0" y="0" width="128" height="128" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feDropShadow dx="0" dy="0" stdDeviation="2.6" flood-color="${p.glow}" flood-opacity="${p.glowOpacity}"/><feDropShadow dx="0" dy="1.8" stdDeviation=".7" flood-color="${p.edge}" flood-opacity=".85"/></filter>`);
  defs.push(`<clipPath id="${id("face-clip")}"><circle cx="64" cy="64" r="${R_FACE}"/></clipPath>`);
  if (p.aura && !p.split) {
    defs.push(`<radialGradient id="${id("aura")}" cx="64" cy="64" r="62" gradientUnits="userSpaceOnUse"><stop offset=".78" stop-color="${p.aura}" stop-opacity=".55"/><stop offset=".88" stop-color="${p.aura}" stop-opacity=".2"/><stop offset="1" stop-color="${p.aura}" stop-opacity="0"/></radialGradient>`);
  }

  let coinLayers = "";
  let auraLayer = p.aura && !p.split ? `<circle cx="64" cy="64" r="62" fill="url(#${id("aura")})"/>` : "";

  if (p.split) {
    const a = p.primary, b = p.secondary;
    const clipA = p.split === "diagonal" ? BLORN_LEFT_CLIP : QUAD_PRIMARY_CLIP;
    const clipB = p.split === "diagonal" ? BLORN_RIGHT_CLIP : QUAD_SECONDARY_CLIP;
    const crackLine = p.split === "diagonal" ? BLORN_CRACK_LINE : QUAD_CRACK_LINE;
    defs.push(`<clipPath id="${id("split-a")}"><path d="${clipA}"/></clipPath>`);
    defs.push(`<clipPath id="${id("split-b")}"><path d="${clipB}"/></clipPath>`);
    defs.push(rimGrad(id("rim-a"), null, a), lipGrad(id("lip-a"), a), faceGrad(id("face-a"), null, a));
    defs.push(rimGrad(id("rim-b"), null, b), lipGrad(id("lip-b"), b), faceGrad(id("face-b"), null, b));
    defs.push(`<radialGradient id="${id("aura-a")}" cx="64" cy="64" r="62" gradientUnits="userSpaceOnUse"><stop offset=".76" stop-color="${a.aura}" stop-opacity=".58"/><stop offset=".88" stop-color="${a.aura}" stop-opacity=".22"/><stop offset="1" stop-color="${a.aura}" stop-opacity="0"/></radialGradient>`);
    defs.push(`<radialGradient id="${id("aura-b")}" cx="64" cy="64" r="62" gradientUnits="userSpaceOnUse"><stop offset=".76" stop-color="${b.aura}" stop-opacity=".58"/><stop offset=".88" stop-color="${b.aura}" stop-opacity=".22"/><stop offset="1" stop-color="${b.aura}" stop-opacity="0"/></radialGradient>`);
    defs.push(`<filter id="${id("crack-glow")}" x="0" y="0" width="128" height="128" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feDropShadow dx="0" dy="0" stdDeviation="2.2" flood-color="#fff" flood-opacity=".9"/></filter>`);

    auraLayer =
      `<circle cx="64" cy="64" r="62" fill="url(#${id("aura-a")})" clip-path="url(#${id("split-a")})"/>` +
      `<circle cx="64" cy="64" r="62" fill="url(#${id("aura-b")})" clip-path="url(#${id("split-b")})"/>`;

    const halfCoin = (tag, pal) => [
      `<g clip-path="url(#${id("split-" + tag)})">`,
      `<circle cx="64" cy="64" r="${R_RIM}" fill="url(#${id("rim-" + tag)})"/>`,
      `<circle cx="64" cy="64" r="${R_RIM - 0.6}" fill="none" stroke="${pal.edge}" stroke-opacity=".72" stroke-width="1.2"/>`,
      `<circle cx="64" cy="64" r="${R_LIP}" fill="url(#${id("lip-" + tag)})"/>`,
      `<circle cx="64" cy="64" r="${R_FACE}" fill="url(#${id("face-" + tag)})"/>`,
      `</g>`
    ].join("");

    const crackOverlay = [
      `<g clip-path="url(#${id("face-clip")})">`,
      `<path d="${crackLine}" fill="none" stroke="#14031f" stroke-opacity=".85" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round"/>`,
      `<path d="${crackLine}" fill="none" stroke="#fff7ff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" filter="url(#${id("crack-glow")})"/>`,
      `</g>`
    ].join("");

    coinLayers = [
      `<circle cx="64" cy="66.5" r="${R_RIM}" fill="#000" fill-opacity=".38" filter="url(#${id("cast")})"/>`,
      halfCoin("a", a),
      halfCoin("b", b),
      `<circle cx="64" cy="64" r="${R_FACE - 0.8}" fill="none" stroke="#000" stroke-opacity=".34" stroke-width="1.6"/>`,
      crackOverlay
    ].join("\n");
  } else {
    coinLayers = [
      `<circle cx="64" cy="66.5" r="${R_RIM}" fill="#000" fill-opacity=".38" filter="url(#${id("cast")})"/>`,
      `<circle cx="64" cy="64" r="${R_RIM}" fill="url(#${id("rim")})"/>`,
      `<circle cx="64" cy="64" r="${R_RIM - 0.6}" fill="none" stroke="${p.edge}" stroke-opacity=".7" stroke-width="1.2"/>`,
      `<circle cx="64" cy="64" r="${R_LIP}" fill="url(#${id("lip")})"/>`,
      `<circle cx="64" cy="64" r="${R_FACE}" fill="url(#${id("face")})"/>`,
      `<circle cx="64" cy="64" r="${R_FACE - 0.8}" fill="none" stroke="#000" stroke-opacity=".32" stroke-width="1.6"/>`
    ].join("\n");
  }

  const glyph = [];
  badge.parts.forEach((part, i) => {
    const facetId = id(`facet${i}`);
    defs.push(`<clipPath id="${facetId}"><path d="${part.facet || RIGHT_HALF}"/></clipPath>`);
    let clipAttr = "";
    if (part.clip) { defs.push(`<clipPath id="${id(`part${i}`)}"><path d="${part.clip}"/></clipPath>`); clipAttr = ` clip-path="url(#${id(`part${i}`)})"`; }
    const opacity = part.opacity ? ` opacity="${part.opacity}"` : "";
    const transform = part.transform ? ` transform="${part.transform}"` : "";
    glyph.push(`<g${transform}${opacity}><g${clipAttr}><path d="${part.d}" fill="url(#${id("glyph")})" fill-rule="evenodd"/><path d="${part.d}" fill="${p.lo}" fill-opacity="${part.facetOpacity ?? 0.2}" fill-rule="evenodd" clip-path="url(#${facetId})"/></g></g>`);
  });
  if (badge.stroke) glyph.unshift(`<path d="${badge.stroke}" fill="none" stroke="url(#${id("glyph")})" stroke-width="2.6" stroke-linecap="round"/>`);

  let crown = "";
  if (badge.crown) {
    const crownPath = poly([[47, 23], [43, 12], [54.5, 17], [64, 8.5], [73.5, 17], [85, 12], [81, 23]]) + circlePath(43, 11, 2.6) + circlePath(64, 8.2, 2.8) + circlePath(85, 11, 2.6);
    const gem = poly([[64, 107], [69, 112.5], [64, 118], [59, 112.5]]);
    defs.push(`<clipPath id="${id("crown-facet")}"><path d="${RIGHT_HALF}"/></clipPath>`);
    crown = `<g filter="url(#${id("crown-lift")})"><path d="${crownPath}${gem}" fill="url(#${id("crown")})" stroke="${p.lo}" stroke-width="1.6" stroke-linejoin="round" paint-order="stroke"/><path d="${crownPath}${gem}" fill="${p.lo}" fill-opacity=".28" clip-path="url(#${id("crown-facet")})"/></g>`;
    defs.push(`<filter id="${id("crown-lift")}" x="0" y="0" width="128" height="128" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feDropShadow dx="0" dy="0" stdDeviation="1.2" flood-color="${p.glow}" flood-opacity=".7"/><feDropShadow dx="0" dy="1.4" stdDeviation=".6" flood-color="${p.edge}" flood-opacity=".8"/></filter>`);
    defs.push(`<linearGradient id="${id("crown")}" x1="0" y1="5" x2="0" y2="23" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="${p.tint}"/></linearGradient>`);
  } else if (badge.halfCrown) {
    // Perched half-crown on the Brilliant violet upper-left rim of Blorn.
    const halfPath = poly([[46, 23.5], [43, 12.5], [54.5, 17.5], [64, 9], [66, 22]]) + circlePath(43, 11.5, 2.5) + circlePath(64, 8.6, 2.6);
    crown = `<g transform="rotate(-14 64 64)" filter="url(#${id("crown-lift")})"><path d="${halfPath}" fill="url(#${id("crown")})" stroke="${p.lo}" stroke-width="1.6" stroke-linejoin="round" paint-order="stroke"/></g>`;
    defs.push(`<filter id="${id("crown-lift")}" x="0" y="0" width="128" height="128" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feDropShadow dx="0" dy="0" stdDeviation="1.2" flood-color="${p.glow}" flood-opacity=".75"/><feDropShadow dx="0" dy="1.4" stdDeviation=".6" flood-color="${p.edge}" flood-opacity=".8"/></filter>`);
    defs.push(`<linearGradient id="${id("crown")}" x1="0" y1="5" x2="0" y2="24" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="${p.tint}"/></linearGradient>`);
  }

  const glossPath = `M${64 - 38} 52C${64 - 34} 30 ${64 - 18} 22 64 22C${64 + 18} 22 ${64 + 34} 30 ${64 + 38} 52C${64 + 22} 44 ${64 - 22} 44 ${64 - 38} 52Z`;
  const specular = (() => { const a = polar(64, 64, 50, 198), b = polar(64, 64, 50, 252); return `M${pt(a)}A50 50 0 0 1 ${pt(b)}`; })();

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 128 128" role="img" aria-label="${badge.label}">`,
    `<title>${badge.label}</title>`,
    `<defs>${defs.join("")}</defs>`,
    auraLayer,
    coinLayers,
    `<path d="${glossPath}" fill="url(#${id("gloss")})" clip-path="url(#${id("face-clip")})"/>`,
    `<path d="${specular}" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="1.6" stroke-linecap="round"/>`,
    `<g filter="url(#${id("lift")})">${glyph.join("")}</g>`,
    crown,
    `</svg>`
  ].filter(Boolean).join("\n") + "\n";
}

// ---------------------------------------------------------------- export --
const dataUrl = (type, body) => `data:${type};base64,` + Buffer.from(body).toString("base64");

function previewHtml(entries) {
  const tile = e => `<figure><img src="${e.png}" width="112" height="112" alt=""><figcaption><b>${e.label}</b><span>${e.symbol}</span></figcaption></figure>`;
  const strip = (size, cls) => `<div class="strip ${cls}"><em>${size}px</em><div class="row">${entries.map(e => `<img src="${e.png}" width="${size}" height="${size}" alt="">`).join("")}</div></div>`;
  const board = size => `<div class="strip board"><em>${size}px on board</em><div class="row board-row-wrap">${entries.map((e, i) => `<span class="sq ${i % 2 ? "dk" : "lt"}"><img src="${e.png}" width="${size}" height="${size}" alt=""></span>`).join("")}</div></div>`;
  return `<!doctype html><meta charset="utf-8"><style>
    html,body{margin:0;background:#0b1424;font-family:Inter,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#eef3fb}
    main{width:1160px;padding:36px 40px 40px;box-sizing:border-box;background:radial-gradient(120% 90% at 50% 0%,#16243d 0%,#0b1424 70%)}
    h1{margin:0;font-size:28px;letter-spacing:.2px} p{margin:6px 0 26px;color:#9fb1c9;font-size:15px}
    .grid{display:grid;grid-template-columns:repeat(6,1fr);row-gap:22px;column-gap:10px}
    figure{margin:0;display:flex;flex-direction:column;align-items:center}
    figcaption{display:flex;flex-direction:column;align-items:center;margin-top:8px;gap:3px;text-align:center}
    figcaption b{font-size:15px} figcaption span{font-size:11.5px;color:#93a6c0}
    h2{margin:30px 0 12px;font-size:14px;font-weight:600;color:#9fb1c9;text-transform:uppercase;letter-spacing:1.4px}
    .strip{display:flex;align-items:flex-start;gap:14px;padding:12px 16px;border-radius:12px;margin-bottom:8px}
    .strip em{font-style:normal;font-size:12px;width:92px;flex:0 0 92px;padding-top:4px;color:#93a6c0}
    .row{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
    .board-row-wrap{gap:0}
    .dark{background:#111b2c}.light{background:#eef2f7}.light em{color:#526077}
    .board{background:#111b2c}
    .sq{width:40px;height:40px;display:flex;align-items:flex-start;justify-content:flex-end;padding:2px;box-sizing:border-box}
    .lt{background:#ecdab9}.dk{background:#ae8a68}
  </style><main><h1>Sharpfish · Move grades (${entries.length})</h1><p>${entries.length} metallic coins · transparent 256px PNG + SVG · Grading v2</p>
  <div class="grid">${entries.map(tile).join("")}</div>
  <h2>Actual sizes</h2>${strip(48, "dark")}${strip(32, "dark")}${strip(24, "dark")}${strip(24, "light")}${board(24)}</main>`;
}

// ------------------------------------------------ headless CDP renderer --
function findChrome() {
  const candidates = [];
  if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);
  const pwCache = path.join(os.homedir(), ".cache", "ms-playwright");
  try {
    for (const entry of fsSync.readdirSync(pwCache).sort().reverse()) {
      if (entry.startsWith("chromium-")) {
        candidates.push(path.join(pwCache, entry, "chrome-linux64", "chrome"));
        candidates.push(path.join(pwCache, entry, "chrome-linux", "chrome"));
      }
    }
  } catch (_) { /* ignore missing cache */ }
  candidates.push("/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium");
  for (const bin of candidates) {
    if (bin && fsSync.existsSync(bin)) return bin;
  }
  throw new Error("No Playwright path provided and no local Chrome/Chromium binary found. Pass /path/to/playwright-tools or set CHROME_PATH.");
}

async function createCdpRenderer() {
  const chromePath = findChrome();
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "sharpfish-badges-"));
  const proc = spawn(chromePath, [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--hide-scrollbars",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "about:blank"
  ], { stdio: ["ignore", "pipe", "pipe"] });

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error("Timed out waiting for headless Chrome DevTools endpoint.\n" + stderr)), 15000);
    proc.stderr.on("data", chunk => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    proc.once("exit", code => { clearTimeout(timer); reject(new Error(`Chrome exited early (${code}):\n${stderr}`)); });
  });

  const port = new URL(wsUrl).port;
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json());
  const pageTarget = targets.find(t => t.type === "page") || targets[0];
  if (!pageTarget || !pageTarget.webSocketDebuggerUrl) throw new Error("No page target available in headless Chrome.");

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  ws.addEventListener("message", event => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await send("Page.enable");
  await send("Runtime.enable");
  const { frameTree } = await send("Page.getFrameTree");
  const frameId = frameTree.frame.id;

  return {
    method: `headless Chromium CDP (${path.basename(chromePath)})`,
    async setViewport(width, height) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    },
    async setContent(html) {
      await send("Page.setDocumentContent", { frameId, html });
      await send("Runtime.evaluate", {
        expression: `Promise.all([...document.images].map(img => img.complete ? Promise.resolve() : new Promise(r => { img.onload = img.onerror = r; }))).then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))`,
        awaitPromise: true
      });
    },
    async screenshot({ width, height, omitBackground, selector }) {
      await send("Emulation.setDefaultBackgroundColorOverride", omitBackground
        ? { color: { r: 0, g: 0, b: 0, a: 0 } }
        : {});
      let clip;
      if (selector) {
        const res = await send("Runtime.evaluate", {
          expression: `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: Math.ceil(r.width), height: Math.ceil(r.height), scale: 1 }; })()`,
          returnByValue: true
        });
        clip = res.result.value;
        await send("Emulation.setDeviceMetricsOverride", { width: Math.max(width, clip.width), height: Math.max(height, clip.height), deviceScaleFactor: 1, mobile: false });
      }
      const { data } = await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip } : {}), captureBeyondViewport: true });
      return Buffer.from(data, "base64");
    },
    async close() {
      try { ws.close(); } catch (_) {}
      try { proc.kill("SIGTERM"); } catch (_) {}
      await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
    }
  };
}

async function createPlaywrightRenderer(toolsDir) {
  const { chromium } = require(path.resolve(toolsDir, "node_modules/playwright"));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 256, height: 256 }, deviceScaleFactor: 1 });
  return {
    method: `Playwright (${toolsDir})`,
    async setViewport(width, height) { await page.setViewportSize({ width, height }); },
    async setContent(html) {
      await page.setContent(html);
      await page.waitForFunction(() => [...document.images].every(img => img.complete));
    },
    async screenshot({ omitBackground, selector }) {
      if (selector) return page.locator(selector).screenshot({ omitBackground: !!omitBackground });
      return page.screenshot({ omitBackground: !!omitBackground });
    },
    async close() { await browser.close(); }
  };
}

(async () => {
  const toolsDir = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : null;
  const renderer = toolsDir ? await createPlaywrightRenderer(toolsDir) : await createCdpRenderer();
  await fs.mkdir(output, { recursive: true });
  try {
    await renderer.setViewport(256, 256);
    const entries = [];
    for (const badge of badges) {
      const svg = svgFor(badge);
      await fs.writeFile(path.join(output, badge.key + ".svg"), svg);
      await renderer.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`);
      const png = await renderer.screenshot({ width: 256, height: 256, omitBackground: true });
      await fs.writeFile(path.join(output, badge.key + ".png"), png);
      entries.push({ key: badge.key, label: badge.label, color: palette[badge.key].center, symbol: badge.symbol, png: dataUrl("image/png", png) });
    }

    // Sprite: 36 x 64px horizontal strip, downscaled from the same PNGs the site serves.
    const cell = 64, spriteWidth = entries.length * cell;
    await renderer.setViewport(spriteWidth, cell);
    await renderer.setContent(`<style>html,body{margin:0;background:transparent}div{display:flex}img{display:block}</style><div>${entries.map(e => `<img src="${e.png}" width="${cell}" height="${cell}">`).join("")}</div>`);
    const spritePng = await renderer.screenshot({ width: spriteWidth, height: cell, omitBackground: true });
    await fs.writeFile(path.join(output, "sprite.png"), spritePng);

    // Preview contact sheet.
    await renderer.setViewport(1160, 800);
    await renderer.setContent(previewHtml(entries));
    const previewPng = await renderer.screenshot({ width: 1160, height: 800, omitBackground: false, selector: "main" });
    await fs.writeFile(path.join(output, "preview.png"), previewPng);

    const manifest = entries.map(({ png, ...item }, index) => ({ ...item, x: index * cell, y: 0, width: cell, height: cell }));
    await fs.writeFile(path.join(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
    console.log(`Exported ${badges.length} SVG originals, transparent 256px PNGs, ${cell}px sprite (${spriteWidth}x${cell}), manifest and preview via ${renderer.method}.`);
  } finally {
    await renderer.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
