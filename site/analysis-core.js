/* Sharpfish analysis core v2. Browser/Node UMD module with optional SFOpeningBook support. */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SFAnalysis = api;
}(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  var VERSION = "2.0.0";
  var GRADE_TIME_MS = 2000;
  function gradeTime(value) { return Number.isFinite(value) ? Math.max(1000, Math.min(30000, Math.floor(value))) : GRADE_TIME_MS; }
  function now() { return typeof performance === "object" ? performance.now() : Date.now(); }
  var START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  var RESULT = { "1-0": true, "0-1": true, "1/2-1/2": true, "*": true };
  var FILES = "abcdefgh";
  var PIECES = "pnbrqkPNBRQK";
  var VALUE = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 20000 };

  // Full game variants graded by their own engine instead of stock Stockfish.
  // `scale` turns the engine's centipawns into ordinary-chess ones: measured from
  // self-play results with scripts/variant-calibration.js, so +1.00 always means
  // the same winning chances and every threshold below keeps its meaning.
  // These games only use the nine Objective grades.
  var RULES = {
    antichess: { slug: "antichess", title: "Antichess", engineId: /antichess/i, scale: 0.58, checks: false },
    crazyhouse: { slug: "crazyhouse", title: "Crazyhouse", engineId: /crazyhouse/i, scale: 0.6, checks: true, pockets: true },
    atomic: { slug: "atomic", title: "Atomic Chess", pgn: "Atomic", engineId: /atomic/i, scale: 0.15, checks: true, explosions: true },
    courier: { slug: "courier", title: "Courier", engineId: /courier/i, scale: 0.61, checks: true, couriers: true },
    remorse: { slug: "remorse", title: "Remorse Chess", pgn: "Remorse", engineId: /remorse/i, scale: 0.34, checks: true, guilt: true }
  };
  function rulesFor(slug) { return Object.prototype.hasOwnProperty.call(RULES, slug) ? RULES[slug] : null; }
  // PGN files name a variant by its title ("Atomic") or its slug.
  function rulesForPgn(name) {
    return rulesFor(name) || Object.keys(RULES).map(rulesFor).find(function (rules) {
      return [rules.pgn, rules.title].some(function (known) { return known && known.toLowerCase() === name; });
    }) || null;
  }
  // Chess960 is ordinary chess to the engine, with its own castling notation:
  // rights name the rook's file ("HAha") and the king moves onto its own rook.
  var CHESS960_PGN = /^(?:chess\s*960|fischer\s*r+andom(?:\s*chess)?)$/;
  function rookRights(castling) { return /^[A-Ha-h]+$/.test(castling || ""); }
  function isChess960(record) {
    var variant = record && record.variant;
    return !!(variant && (variant.slug === "chess960" || variant.chess960) || record && record.startFen && rookRights(String(record.startFen).split(/\s+/)[2]));
  }
  function variantRules(record) { return rulesFor(record && record.variant && record.variant.slug); }
  // The engine that evaluates and grades a record; null when this page has none.
  // The collection registry comes first so every page and the Duo server agree.
  function engineForRecord(record) {
    var env = root || {}, rules = variantRules(record);
    if (!rules) return env.STOCK_ENGINE_FILE || null;
    var registry = env.SHARPFISH_ANALYSIS_ENGINES || {};
    if (registry[rules.slug]) return registry[rules.slug];
    var local = env.SHARPFISH_RULES || (env.SHARPFISH_VARIANT || {}).slug;
    return local === rules.slug && env.ENGINE_FILE || null;
  }

  var STYLES = ["classic", "expressive", "spicy"];
  var TARGET_ELOS = [800, 1200, 1600, 2000, "engine"];
  var STYLE_RANK = { classic: 0, expressive: 1, spicy: 2 };

  // Canonical 36 grade definitions (exact lowercase snake_case keys).
  var GRADE_LIST = [
    // Special Positive (10)
    { key: "galaxy_brain",   label: "Galaxy Brain",       category: "positive",  color: "#c026d3", style: "spicy",      priority: 100, shortDesc: "Only-move tactical sacrifice hidden past shallow calculation." },
    { key: "brilliant",      label: "Brilliant",          category: "positive",  color: "#8f5cf2", style: "classic",    priority: 95,  shortDesc: "Sound tactical sacrifice that maintains or wins the position." },
    { key: "oracle",         label: "Oracle",             category: "positive",  color: "#06b6d4", style: "expressive", priority: 90,  shortDesc: "Deep best move that looks bad to shallow search." },
    { key: "quiet_genius",   label: "Quiet Genius",       category: "positive",  color: "#0ea5e9", style: "expressive", priority: 88,  shortDesc: "Quiet only-move whose tactical payoff arrives moves later." },
    { key: "underpromotion", label: "Underpromotion",     category: "positive",  color: "#a855f7", style: "expressive", priority: 86,  shortDesc: "Promotes to a knight, rook, or bishop when queening fails." },
    { key: "zwischenzug",    label: "Zwischenzug",        category: "positive",  color: "#14b8a6", style: "expressive", priority: 85,  shortDesc: "Forcing in-between move instead of the expected recapture or retreat." },
    { key: "desperado",      label: "Desperado",          category: "positive",  color: "#f59e0b", style: "expressive", priority: 84,  shortDesc: "Doomed piece grabs maximum value before falling." },
    { key: "lifeline",       label: "Lifeline",           category: "positive",  color: "#10b981", style: "expressive", priority: 83,  shortDesc: "Defensive only-move that saves a position on the brink of collapse." },
    { key: "great",          label: "Great",              category: "positive",  color: "#18b58f", style: "classic",    priority: 82,  shortDesc: "Critical only-move that uniquely preserves or seizes advantage." },
    { key: "flex",           label: "Style Points",       category: "positive",  color: "#ec4899", style: "expressive", priority: 80,  shortDesc: "Flashy sound sacrifice while already far ahead in material." },
    // Clock & Premove (3)
    { key: "bullet_reflex",  label: "Bullet Reflex",      category: "clock",     color: "#38bdf8", style: "spicy",      priority: 96,  shortDesc: "Critical Great, Brilliant, or Lifeline move played under time pressure." },
    { key: "premonition",    label: "Premonition",        category: "clock",     color: "#6366f1", style: "spicy",      priority: 84,  shortDesc: "Best or Great move predicted ahead of time via premove." },
    { key: "think_tank",     label: "Think-Tank Blunder", category: "clock",     color: "#991b1b", style: "spicy",      priority: 86,  shortDesc: "Spent a large chunk of clock only to play a major blunder." },
    // Trap & Chaos (5)
    { key: "swindle",        label: "Swindle",            category: "trap",      color: "#f97316", style: "spicy",      priority: 92,  shortDesc: "Sharp practical try from a lost position that flips the game." },
    { key: "double_blorn",   label: "Double Blorn",       category: "trap",      color: "#e11d48", style: "spicy",      priority: 91,  shortDesc: "Back-to-back unsound tactical sacrifices in a wild mutual melee." },
    { key: "stalemate_trap", label: "Stalemate Trap",     category: "trap",      color: "#8b5cf6", style: "spicy",      priority: 87,  shortDesc: "Down heavy material, sacrifices pieces to force or bait stalemate." },
    { key: "blorn",          label: "Blorn",              category: "trap",      color: "#fb7185", style: "spicy",      priority: 81,  shortDesc: "Unsound sacrifice that looks brilliant and requires a sharp refutation." },
    { key: "tricky",         label: "Tricky",             category: "trap",      color: "#eab308", style: "expressive", priority: 75,  shortDesc: "Not objectively top, yet sets a dangerous practical trap." },
    // Special Negative (7)
    { key: "reverse_uno",    label: "Reverse Uno",        category: "negative",  color: "#dc2626", style: "spicy",      priority: 94,  shortDesc: "Had a forced mate and instead walked into being mated." },
    { key: "botez_gambit",   label: "Botez Gambit",       category: "negative",  color: "#e11d48", style: "spicy",      priority: 89,  shortDesc: "Hangs the queen outright to an obvious one-move capture." },
    { key: "mouse_slip",     label: "Mouse Slip",         category: "negative",  color: "#f43f5e", style: "spicy",      priority: 88,  shortDesc: "Stops one square short of a capture or misses castling." },
    { key: "poisoned",       label: "Poisoned",           category: "negative",  color: "#84cc16", style: "spicy",      priority: 76,  shortDesc: "Tempting capture that turns out to be a toxic blunder." },
    { key: "cheap_shot",     label: "Cheap Shot",         category: "negative",  color: "#ea580c", style: "spicy",      priority: 74,  shortDesc: "Desperate mate-in-1 threat in a lost position with an easy refutation." },
    { key: "miss",           label: "Miss",               category: "negative",  color: "#f59e0b", style: "expressive", priority: 72,  shortDesc: "Missed a clearly winning blow while remaining roughly equal." },
    { key: "rollercoaster",  label: "Rollercoaster",      category: "negative",  color: "#d946ef", style: "spicy",      priority: 70,  shortDesc: "Part of a wild multi-move evaluation swing across 0.0." },
    // Context / Neutral (2)
    { key: "book",           label: "Book",               category: "context",   color: "#a78bfa", style: "expressive", priority: 65,  shortDesc: "Standard opening theory move." },
    { key: "forced",         label: "Forced",             category: "context",   color: "#94a3b8", style: "expressive", priority: 64,  shortDesc: "The only legal move in the position." },
    // Objective (9)
    { key: "best",           label: "Best",               category: "objective", color: "#4cb84a", style: "classic",    priority: 50,  shortDesc: "Matches the engine's top choice." },
    { key: "excellent",      label: "Excellent",          category: "objective", color: "#86b23a", style: "classic",    priority: 45,  shortDesc: "Nearly optimal move with minimal evaluation loss." },
    { key: "good",           label: "Good",               category: "objective", color: "#6f9468", style: "classic",    priority: 40,  shortDesc: "Solid move that keeps the position on track." },
    { key: "ok",             label: "OK",                 category: "objective", color: "#6d7d97", style: "classic",    priority: 35,  shortDesc: "Playable move with a modest inaccuracy." },
    { key: "inaccuracy",     label: "Inaccuracy",         category: "objective", color: "#e3aa1c", style: "classic",    priority: 30,  shortDesc: "Slight slip that concedes some advantage." },
    { key: "mistake",        label: "Mistake",            category: "objective", color: "#e8781d", style: "classic",    priority: 25,  shortDesc: "Clear error that noticeably worsens the position." },
    { key: "blunder",        label: "Blunder",            category: "objective", color: "#d8343f", style: "classic",    priority: 20,  shortDesc: "Serious error that drops major material or advantage." },
    { key: "disaster",       label: "Disaster",           category: "objective", color: "#b0123a", style: "classic",    priority: 15,  shortDesc: "Collapses the position into a decisive loss." },
    { key: "catastrophe",    label: "Catastrophe",        category: "objective", color: "#741020", style: "classic",    priority: 10,  shortDesc: "Allows or accelerates a verified short forced mate (M1-M5)." }
  ];

  var GRADE_META = Object.create(null);
  var ALL_LABELS = [];
  GRADE_LIST.forEach(function (entry) {
    GRADE_META[entry.key] = entry;
    ALL_LABELS.push(entry.key);
  });

  // Complete guidebook for acquiring all 36 move grades (conditions, requirements, tips & Stockfish-verified examples).
  var GRADE_GUIDE = {
    // --- Special Positive (10) ---
    galaxy_brain: {
      howToAcquire: "Pass Brilliant + Oracle + Only Move (Great or Lifeline) on the exact same move: offer a sound material sacrifice (>= 1.5 pawns) that is the only winning/saving move and looks >= 1.5 pawns worse to shallow search (d4–d7) yet deep search confirms Best.",
      requirements: ["Style: Spicy", "Special probes ON", "Brilliant + Oracle + Only Move"],
      tip: "Look for deep forcing sacrifices (like Kasparov's immortal rook sacrifices) whose true payoff only unfolds 6+ plies deep.",
      example: { title: "Kasparov–Topalov 1999: 25. Re7+!!", fen: "b2r3r/k4p1p/p2q1np1/Np1P4/3p1Q2/P4PPB/1PP4P/1K2R3 w - - 0 25", moves: ["e1e7"], targetIdx: 0, caption: "Re7+!! offers the rook with check, is the sole winning move, and fools shallow search before deep search confirms it crushes." }
    },
    brilliant: {
      howToAcquire: "Play a Best or Excellent move (while not in check and not already up > +5 pawns of material) that leaves a piece en prise costing >= 1.5 pawns if accepted (even after any immediate recapture on that square), while every legal acceptance stays sound (>= -0.50 pawns and within 0.50 quality points of played).",
      requirements: ["Style: Classic+", "Special probes ON", "Material <= +5"],
      tip: "Sacrifice a minor piece, exchange, or queen for a forcing mating net or tactic that wins more back.",
      example: { title: "Légal's Mate: 5. Nxe5!!", fen: START_FEN, moves: ["e2e4", "e7e5", "g1f3", "d7d6", "f1c4", "c8g4", "b1c3", "g7g6", "f3e5"], targetIdx: 8, caption: "Nxe5!! offers the White queen on d1 — if Black accepts Bxd1, 6. Bxf7+ Ke7 7. Nd5# is checkmate." }
    },
    oracle: {
      howToAcquire: "Play Stockfish's Best move (when multiple legal moves exist) in a position where a shallow search (depth 4–7) judges your move >= 1.50 pawns worse than its shallow favorite, yet deep search proves it is Best. With the Human trap model on, it also needs fewer than 10% of 2000-rated players (per Maia 3) to find the move.",
      requirements: ["Style: Expressive+", "Special probes ON", "Deep Best vs Shallow dislike"],
      tip: "Spot deep horizon tactics, sacrifices, or prophylaxis whose concrete justification lies beyond depth 7.",
      example: { title: "Kasparov–Topalov 1999: 24. Rxd4!!", fen: "b2r3r/k4p1p/p2q1np1/NppP4/3p1Q2/P4PPB/1PP4P/1K1RR3 w - - 0 24", moves: ["d1d4"], targetIdx: 0, caption: "Rxd4!! looks losing to a shallow search, yet deep calculation reveals an unstoppable king hunt." }
    },
    quiet_genius: {
      howToAcquire: "Play a Best or Excellent non-capture, non-check, non-sacrifice only-move (Great or Lifeline) whose tactical payoff (>= +2.0 pawns of material) lands 4 or more plies later in the engine's principal variation.",
      requirements: ["Style: Expressive+", "Special probes ON", "Quiet only-move + delayed payoff"],
      tip: "In pawn endgames and sharp middlegames, look for the quiet push or king step whose payoff arrives moves later.",
      example: { title: "Outrunning the square: 1. h6!", fen: "8/8/8/3k3P/8/8/8/K7 w - - 0 1", moves: ["h5h6"], targetIdx: 0, caption: "h6! is a quiet pawn push — the only winning move — promoting to a queen on ply 5 outside Black's king square." }
    },
    underpromotion: {
      howToAcquire: "Promote a pawn to a Knight, Rook, or Bishop on a Best or Excellent move when promoting to a Queen is significantly worse or causes stalemate.",
      requirements: ["Style: Expressive+", "Special probes ON", "Promote to N/R/B"],
      tip: "Watch for stalemate traps (promote to Rook/Bishop) or immediate royal forks and mate threats (promote to Knight).",
      example: { title: "Rook promotion avoids stalemate: 1. g8=R!", fen: "8/6P1/8/8/8/8/8/k1K5 w - - 0 1", moves: ["g7g8r"], targetIdx: 0, caption: "Promoting to a Queen (g8=Q) controls a2 and stalemates Black's king on a1; g8=R! leaves a2 legal and wins easily." }
    },
    zwischenzug: {
      howToAcquire: "Play Stockfish's Best move (beating alternatives by >= 0.40 pawns) by inserting a forcing check or higher-value threat in-between instead of making the expected recapture or retreating an attacked piece.",
      requirements: ["Style: Expressive+", "Special probes ON", "In-between Best move"],
      tip: "Before automatically recapturing, ask: do I have an intermediate check or stronger threat first?",
      example: { title: "In-between rook check: 2. Rxd8+!", fen: "3qk3/5ppp/8/3n4/8/2N5/PP3PPP/3R2K1 b - - 0 1", moves: ["d5c3", "d1d8"], targetIdx: 1, caption: "After 1... Nxc3, instead of recapturing bxc3, White inserts 2. Rxd8+! winning Black's queen first." }
    },
    desperado: {
      howToAcquire: "Play a Best or Excellent move with an attacked piece that has no safe quiet retreat (every quiet square is also attacked), capturing or giving check on an attacked square to grab maximum value before it falls.",
      requirements: ["Style: Expressive+", "Special probes ON", "Trapped piece grabs material"],
      tip: "When a piece is doomed anyway, sell its life as dearly as possible by taking an enemy piece before dying.",
      example: { title: "Trapped knight sells itself: 1. Nxg6!", fen: "6kN/5ppp/6b1/8/8/8/5PPP/6K1 w - - 0 1", moves: ["h8g6"], targetIdx: 0, caption: "White's knight on h8 is trapped and attacked by the king, so 1. Nxg6! snatches Black's bishop before falling." }
    },
    lifeline: {
      howToAcquire: "Play a Best or Excellent defensive only-move in a collapsing position where the second-best move drops to <= -2.00 pawns (or mate), while your move saves the game (>= -0.80 pawns, gap >= 2.00 pawns).",
      requirements: ["Style: Expressive+", "Special probes ON", "Defensive gap >= 2.0 pawns"],
      tip: "When your pieces or king are under immediate threat, find the single concrete resource that turns the tables.",
      example: { title: "Only move while queen is attacked: 4. Qxf7#!", fen: "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4", moves: ["h5f7"], targetIdx: 0, caption: "White's queen on h5 is attacked by Nf6 — any passive move loses material, while Qxf7# is the sole winning strike." }
    },
    great: {
      howToAcquire: "Play a Best or Excellent critical only-move (quality loss <= 0.15 pawns) that beats the second-best legal move by >= 1.60 pawns to seize or preserve an advantage (without being a collapsing defense).",
      requirements: ["Style: Classic+", "Special probes ON", "Gap >= 1.6 pawns"],
      tip: "Spot the single decisive tactic — like a royal fork or pin — when ordinary developing moves leave the game equal.",
      example: { title: "Decisive royal fork: 1. Nxc7+!", fen: "r3k1nr/ppp2ppp/8/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 1", moves: ["d5c7"], targetIdx: 0, caption: "Nxc7+! forks Black's king and a8 rook to win decisive material, whereas other moves leave the game roughly equal." }
    },
    flex: {
      howToAcquire: "Play a flashy, sound sacrifice (Best or Excellent) when you are already more than a full rook (+5.0 pawns) ahead in material.",
      requirements: ["Style: Expressive+", "Special probes ON", "Material > +5 + sacrifice"],
      tip: "When way ahead in material, finish in style with a sound queen or rook sacrifice leading to forced mate.",
      example: { title: "Queen sacrifice finish while up +9: 1. Qxd8+!", fen: "3rr1k1/5ppp/8/8/8/3Q4/5PPP/3RR1K1 w - - 0 1", moves: ["d3d8"], targetIdx: 0, caption: "Already up a queen, White flashes 1. Qxd8+! Rxd8 2. Rxd8# for Style Points." }
    },
    // --- Clock & Premove (3) ---
    bullet_reflex: {
      howToAcquire: "Play a Great, Brilliant, or Lifeline move in a live timed game in under 2 seconds (or with under 10 seconds remaining on your clock).",
      requirements: ["Style: Spicy", "Live clock metadata", "< 2s think or < 10s left"],
      tip: "Turn on a clock in Play mode (such as 1+0 or 3+0) and land a critical tactical strike rapidly.",
      example: { title: "Instant 0.9s tactical kill: 4. Qxf7#!", fen: "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4", moves: ["h5f7"], targetIdx: 0, moveMeta: { 0: { movetimeMs: 900, clockRemainingMs: 7500 } }, caption: "Landing a critical Lifeline/Great move in 0.9s with 7.5s on the clock earns Bullet Reflex." }
    },
    premonition: {
      howToAcquire: "Queue a premove during live play that lands as a Best or Great move.",
      requirements: ["Style: Spicy", "Live play premove", "Best or Great move"],
      tip: "While your opponent thinks in Play mode, premove a strong recapture or natural Best move.",
      example: { title: "Premoved Best move: 8. Re1", fen: "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8", moves: ["f1e1"], targetIdx: 0, moveMeta: { 0: { wasPremove: true } }, caption: "When 8. Re1 (Stockfish's Best move) is predicted ahead of time via a premove, it is graded Premonition." }
    },
    think_tank: {
      howToAcquire: "Spend more than 30 seconds (or > 25% of your remaining clock) in a timed live game, only to play a Blunder, Disaster, or Catastrophe.",
      requirements: ["Style: Spicy", "Live clock metadata", "> 30s or > 25% clock + Blunder+"],
      tip: "After a long think, do one final sanity check for simple 1-move captures before releasing your piece!",
      example: { title: "45-second think into hanging a bishop: 8. Ba6??", fen: "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8", moves: ["d3a6"], targetIdx: 0, moveMeta: { 0: { movetimeMs: 45000, clockRemainingMs: 60000 } }, caption: "Burning 45 seconds on the clock only to hang the bishop to bxa6 earns Think-Tank Blunder." }
    },
    // --- Traps & Chaos (5) ---
    swindle: {
      howToAcquire: "2-ply retrospective: while dead lost (<= -3.00 pawns), play a sharp practical try (Tricky, Blorn, Stalemate Trap, or Cheap Shot) and watch your opponent blunder the game back to >= -0.50 pawns for you on the very next ply.",
      requirements: ["Style: Spicy", "2-ply retrospective", "Lost <= -3.0 -> opponent flips game"],
      tip: "Keep setting mating or tactical threats when down material — one careless reply flips the entire game!",
      example: { title: "Down two rooks, mate threat flips the game: 15. Qg3!", fen: "2r2rk1/ppp2ppp/8/q7/4r3/4Q3/PBP2PPP/6K1 w - - 0 15", moves: ["e3g3", "a5a2"], targetIdx: 0, caption: "Dead lost, White plays 15. Qg3 threatening Qxg7#. When Black greedily grabs 15... Qxa2??, White wins — upgrading Qg3 to Swindle!" }
    },
    double_blorn: {
      howToAcquire: "2-ply retrospective: immediately answer your opponent's Blorn with a counter-Blorn of your own — back-to-back unsound sacrifices in a wild mutual melee.",
      requirements: ["Style: Spicy", "Special probes ON", "2 consecutive Blorns"],
      tip: "Occurs when both sides ignore defense and hurl unsound speculative sacrifices at each other on back-to-back plies.",
      example: { title: "Mutual unsound sacrifices: 5. Bh6?! Bxf2+?!", fen: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R w KQkq - 0 5", moves: ["c1h6", "c5f2"], targetIdx: 1, caption: "White tosses a Blorn with 5. Bh6?! and Black immediately fires back with 5... Bxf2+?! — earning Double Blorn!" }
    },
    stalemate_trap: {
      howToAcquire: "While down >= 5 pawns of material, sacrifice material so that an opponent's legal capture leaves your king stalemated (or deliver stalemate directly).",
      requirements: ["Style: Spicy", "Special probes ON", "Down >= 5 material"],
      tip: "When hopelessly down material in an endgame, look for a 'crazy rook' or queen offer that removes your own last legal moves.",
      example: { title: "Crazy Rook stalemate offer: 1... Rf1+!", fen: "7k/8/6Q1/8/8/8/5r2/2R4K b - - 0 1", moves: ["f2f1"], targetIdx: 0, caption: "Down Q+R vs R (-9), Black sacrifices the rook with 1... Rf1+! — taking it leaves Black's king on h8 stalemated." }
    },
    blorn: {
      howToAcquire: "Play a Mistake, Blunder, or Disaster (quality loss >= 1.8 pawns) that offers >= 1.5 pawns of material (after immediate recapture) AND either fools shallow search into thinking you are fine (>= -0.50) or leaves only one hard-to-find refutation (cliff >= 1.8 pawns). With the Human trap model on, the refutation must be one that at most 30% of players at your grading rating find (or at least 40% fall into a losing reply); if 60%+ would find it, it is not a Blorn.",
      requirements: ["Style: Spicy", "Special probes ON", "Unsound tricky sacrifice"],
      tip: "A 'Blunder + Brilliant': looks terrifyingly brilliant and punishes careless replies, even though Stockfish refutes it.",
      example: { title: "Speculative sacrifice: 4. Bxf7+?!", fen: "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4", moves: ["c4f7"], targetIdx: 0, caption: "Bxf7+?! looks flashy and drags Black's king out, but objectively drops a piece after Kxf7 — classic Blorn." }
    },
    tricky: {
      howToAcquire: "Play a Good, OK, or Inaccuracy move (loss <= 1.60 pawns) that isn't Stockfish's top choice, yet creates a steep >= 2.20 pawn cliff where a natural or shallow-preferred opponent reply loses badly. With the Human trap model on, the cliff is judged by people instead of shallow search: players at your grading rating (Maia 3) must pick a losing reply (drop >= 2.0 pawns) at least 35% of the time, or one specific bait at least 20% of the time, while no more than 55% find a safe reply. A mate-in-1 threat that under 45% of them can parry also counts.",
      requirements: ["Style: Expressive+", "Special probes ON", "Trap cliff >= 2.2 pawns"],
      tip: "Offer subtle tactical bait where the obvious capture or natural reply walks into a decisive counter-strike.",
      example: { title: "Poisoned rook offer: 1. Rd4?!", fen: "r4rk1/pp4p1/4p2p/2p5/8/7P/PP4P1/R2R2K1 w - - 0 1", moves: ["d1d4"], targetIdx: 0, caption: "Rd4?! isn't Stockfish's #1 move, yet creates a sharp evaluation cliff if Black misplays the response." }
    },
    // --- Special Negative (7) ---
    reverse_uno: {
      howToAcquire: "Have a forced checkmate for your side, and instead play a move that hands a forced checkmate directly to your opponent.",
      requirements: ["Style: Spicy", "Had forced mate -> allows mate"],
      tip: "Never overlook your opponent's back-rank checkmate when you have your own mate-in-1 on the board!",
      example: { title: "Missed Rxe8#, allowed Rxe1#: 1. Nd5??", fen: "4r1k1/ppp2ppp/2n5/8/8/2N5/PPP2PPP/4R1K1 w - - 0 1", moves: ["c3d5"], targetIdx: 0, caption: "White had forced mate with 1. Rxe8#, but played 1. Nd5?? and walked straight into 1... Rxe1#!" }
    },
    botez_gambit: {
      howToAcquire: "Play a Blunder or Disaster that hangs your Queen outright to an obvious 1-move capture with no tactical compensation. With the Human trap model on, at least 50% of players at your grading rating (per Maia 3) must actually take the queen.",
      requirements: ["Style: Spicy", "Special probes ON", "Hangs Queen cleanly"],
      tip: "Before moving your queen, scan every enemy piece and pawn defending the target square.",
      example: { title: "Queen hung in 1 move: 3. Qg5??", fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", moves: ["d1h5", "g7g6", "h5g5"], targetIdx: 2, caption: "After 2. Qh5 g6, retreating to 3. Qg5?? places the queen directly in front of Black's queen on d8." }
    },
    mouse_slip: {
      howToAcquire: "Drop >= 3.0 pawns by stepping your King 1 square toward castling instead of castling, or stopping a sliding piece (Queen/Rook/Bishop) 1 square short of the best move/capture.",
      requirements: ["Style: Spicy", "Drop >= 3.0 pawns", "Castling slip or 1-square short slider"],
      tip: "Slow down when castling — dropping the king on f1 instead of g1 turns O-O into a classic Mouse Slip.",
      example: { title: "Missed kingside castling: 4. Kf1??", fen: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4", moves: ["e1f1"], targetIdx: 0, caption: "Stepping Kf1 instead of castling O-O forfeits castling rights, traps the h1 rook, and drops over 3 pawns." }
    },
    poisoned: {
      howToAcquire: "Make a tempting capture that turns out to be a Blunder or Disaster (without being a Botez Gambit or Blorn). With the Human trap model on, the capture must actually tempt players at your grading rating: at least 12% of them (per Maia 3) play it, or it is among their top 3 moves.",
      requirements: ["Style: Spicy", "Capture + Blunder/Disaster"],
      tip: "Ask why a central pawn or piece is undefended before taking it — beware discovered attacks and pins.",
      example: { title: "Poisoned central pawn: 10... Nxd4??", fen: "r1bq1rk1/pp2bppp/2n1pn2/8/3P4/2NB1N2/PP3PPP/R1BQ1RK1 b - - 0 10", moves: ["c6d4"], targetIdx: 0, caption: "Grabbing the d4 pawn with 10... Nxd4?? drops a full piece after Nxd4 — classic Poisoned capture." }
    },
    cheap_shot: {
      howToAcquire: "While already losing (<= -1.50 pawns), play a worsening move (loss >= 1.0 pawn or allowing mate) that threatens mate-in-1 when the opponent has an easy, natural refutation. With the Human trap model on, at least 60% of players at your grading rating (per Maia 3) must find a defense; if fewer than 45% do, the threat counts as Tricky instead.",
      requirements: ["Style: Spicy", "Losing <= -1.5 + easy-to-refute M1 threat"],
      tip: "One-move hope-chess mate threats when you're behind usually fail to simple defense — look for real counterplay.",
      example: { title: "Hope-chess mate threat: 15. Qg3?", fen: "2r2rk1/ppp2ppp/8/q7/4r3/4Q3/PBP2PPP/6K1 w - - 0 15", moves: ["e3g3"], targetIdx: 0, caption: "Down heavy material, White ignores the e4 rook to threaten Qxg7# — easily refuted by Black." }
    },
    miss: {
      howToAcquire: "Start from a clearly winning position (>= +2.50 pawns or forced mate) and play an Inaccuracy, Mistake, or Blunder that drops the win (>= 1.50 quality loss or >= 14% win chance) while staying roughly equal (>= -0.60).",
      requirements: ["Style: Expressive+", "Had >= +2.5/mate -> drops to equal"],
      tip: "When you have a winning attack, check all checks and back-rank mates before playing a passive defensive move.",
      example: { title: "Missed back-rank mate: 1. Rf1?", fen: "6k1/5ppp/8/8/8/8/5PPP/3rR1K1 w - - 0 1", moves: ["e1f1"], targetIdx: 0, caption: "White had mate-in-1 with 1. Re8#, but played 1. Rf1? — missing the win while keeping the game equal." }
    },
    rollercoaster: {
      howToAcquire: "3-ply retrospective: play part of 3 or more consecutive half-moves where the evaluation swings >= 3.00 pawns back and forth across 0.0.",
      requirements: ["Style: Spicy", "3-ply retrospective", "3+ swings >= 3.0p across 0.0"],
      tip: "Happens in wild mutual blunders where both players repeatedly miss hanging pieces across consecutive turns.",
      example: { title: "Three-turn mutual rook blindness: 1. a3?? a6?? 2. b3??", fen: "6k1/pp3pp1/2p4p/3R4/4r3/5P1P/PP4P1/6K1 w - - 0 1", moves: ["a2a3", "a7a6", "b2b3"], targetIdx: 1, caption: "Both rooks sit attacked by pawns while both players push flank pawns — swinging the eval wildly across 0.0 three plies in a row!" }
    },
    // --- Context & Neutral (2) ---
    book: {
      howToAcquire: "Play a move within the first 16 plies from the standard starting position that matches Sharpfish's ECO opening book (including transpositions).",
      requirements: ["Style: Expressive+", "Standard startpos", "Within 16 plies"],
      tip: "Play established mainlines and gambits (Ruy Lopez, Italian, Sicilian, French, Queen's Gambit, London, King's Indian, etc.).",
      example: { title: "Ruy Lopez opening theory: 3. Bb5", fen: START_FEN, moves: ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5"], targetIdx: 4, caption: "3. Bb5 enters the C60 Ruy Lopez inside Sharpfish's opening book." }
    },
    forced: {
      howToAcquire: "Play a move in a position where only 1 legal move exists (for example escaping check with a single legal block or capture).",
      requirements: ["Style: Expressive+", "Exactly 1 legal move"],
      tip: "Forced moves are excluded from Elo estimation since there was no alternative choice.",
      example: { title: "Only legal block against check: 3. g3", fen: "rnb1kbnr/pppp1ppp/8/4p3/5P1q/8/PPPPP1PP/RNBQKBNR w KQkq - 1 3", moves: ["g2g3"], targetIdx: 0, caption: "Against 2... Qh4+, g2-g3 is literally White's only legal move on the board." }
    },
    // --- Objective (9) ---
    best: {
      howToAcquire: "Match Stockfish's top move or lose <= 0.10 pawns of quality (at Engine rating; wider tolerance at lower Grade-as-Rating targets), or preserve the fastest forced mate.",
      requirements: ["Style: Classic+", "Quality loss <= 0.10 pawns (Engine)"],
      tip: "Compare candidate moves by checking forcing lines and piece activity first.",
      example: { title: "Optimal central rook development: 8. Re1", fen: "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8", moves: ["f1e1"], targetIdx: 0, caption: "8. Re1 supports e4 and aligns cleanly with Stockfish's top evaluation (<= 0.10 pawn loss)." }
    },
    excellent: {
      howToAcquire: "Play a near-optimal move losing > 0.10 up to 0.25 pawns of quality at Engine target (up to 0.70 at 800 Elo target).",
      requirements: ["Style: Classic+", "Loss 0.10–0.25 pawns (Engine)"],
      tip: "Almost indistinguishable from Stockfish's #1 choice in practical play.",
      example: { title: "Useful prophylactic move: 8. a3", fen: "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8", moves: ["a2a3"], targetIdx: 0, caption: "8. a3 is very solid, conceding ~0.17 pawns compared to White's sharpest continuation." }
    },
    good: {
      howToAcquire: "Play a solid move losing > 0.25 up to 0.50 pawns of quality at Engine target (or delaying a forced mate while staying mating).",
      requirements: ["Style: Classic+", "Loss 0.25–0.50 pawns (Engine)"],
      tip: "Keeps your game healthy even if a sharper move existed.",
      example: { title: "Playable flank move: 8. g3", fen: "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8", moves: ["g2g3"], targetIdx: 0, caption: "8. g3 stays perfectly playable while conceding roughly 0.34 pawns to Black." }
    },
    ok: {
      howToAcquire: "Play a playable move losing > 0.50 up to 0.75 pawns of quality at Engine target.",
      requirements: ["Style: Classic+", "Loss 0.50–0.75 pawns (Engine)"],
      tip: "A slight concession — look for more coordinated development before pushing central breaks.",
      example: { title: "Premature central break: 8. e4", fen: "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8", moves: ["e3e4"], targetIdx: 0, caption: "8. e4 opens the center slightly too early, losing around 0.53 pawns — graded OK." }
    },
    inaccuracy: {
      howToAcquire: "Lose > 0.75 up to 1.25 pawns of quality at Engine target (or miss a small tactical nuance).",
      requirements: ["Style: Classic+", "Loss 0.75–1.25 pawns (Engine)"],
      tip: "Check the green arrow in analysis to see the cleaner alternative.",
      example: { title: "Premature bishop trade: 6. Bxd5", fen: "r1bqk2r/ppp2ppp/2n2n2/3pp3/1bB1P3/2NP1N2/PPP2PPP/R1BQK2R w KQkq - 0 6", moves: ["c4d5"], targetIdx: 0, caption: "6. Bxd5 gives up the active bishop pair and loses ~1.09 pawns — graded Inaccuracy." }
    },
    mistake: {
      howToAcquire: "Lose > 1.25 up to 2.50 pawns of quality at Engine target, giving the opponent a clear edge or letting an advantage slip.",
      requirements: ["Style: Classic+", "Loss 1.25–2.50 pawns (Engine)"],
      tip: "Use 'Retry mistakes' in the analysis page to practice finding the better move!",
      example: { title: "Allowing a strong central capture: 5. Nc3?", fen: "rnbqkb1r/ppp2ppp/3p4/4p3/2B1n3/5N2/PPPP1PPP/RNBQ1RK1 w kq - 0 5", moves: ["b1c3"], targetIdx: 0, caption: "5. Nc3? misses White's stronger central resources and concedes ~1.37 pawns — graded Mistake." }
    },
    blunder: {
      howToAcquire: "Lose > 2.50 up to 5.00 pawns of quality at Engine target — typically dropping a minor piece, rook, or tactical combo.",
      requirements: ["Style: Classic+", "Loss 2.50–5.00 pawns (Engine)"],
      tip: "Do a quick blunder check (hanging pieces, checks, captures) before releasing the piece.",
      example: { title: "Dropping a minor piece: 8. Nc4??", fen: "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8", moves: ["d2c4"], targetIdx: 0, caption: "8. Nc4?? walks directly into dxc4, losing a piece and collapsing White's bishop — graded Blunder." }
    },
    disaster: {
      howToAcquire: "Lose > 5.00 pawns of quality at Engine target, collapsing into a completely lost position.",
      requirements: ["Style: Classic+", "Loss > 5.00 pawns (Engine)"],
      tip: "Usually caused by hanging major material or allowing a decisive tactical sequence.",
      example: { title: "Hanging a bishop into a lost position: 8. Ba6??", fen: "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8", moves: ["d3a6"], targetIdx: 0, caption: "8. Ba6?? drops a full bishop cleanly to bxa6 for zero compensation (> 5.0 pawns lost) — graded Disaster." }
    },
    catastrophe: {
      howToAcquire: "Allow or accelerate a Stockfish-verified forced checkmate in 1 to 5 moves (M1–M5) for the opponent.",
      requirements: ["Style: Classic+", "Allows verified opponent M1–M5"],
      tip: "Always watch king-safety diagonals and back-rank checks before pushing kingside pawns.",
      example: { title: "Walking into Fool's Mate (M1): 2. g4??", fen: START_FEN, moves: ["f2f3", "e7e5", "g2g4"], targetIdx: 2, caption: "2. g4?? opens the e1–h4 diagonal and hands Black immediate checkmate with 2... Qh4#!" }
    }
  };

  var LABELS = ["Best", "Excellent", "Good", "OK", "Inaccuracy", "Mistake", "Blunder", "Disaster", "Catastrophe"];
  var OBJECTIVE_KEYS = ["best", "excellent", "good", "ok", "inaccuracy", "mistake", "blunder", "disaster", "catastrophe"];
  var ERROR_KEYS = { inaccuracy: true, mistake: true, blunder: true, disaster: true, catastrophe: true };
  var SEVERE_ERROR_KEYS = { blunder: true, disaster: true, catastrophe: true };
  var POSITIVE_SPECIAL_KEYS = {
    galaxy_brain: true, brilliant: true, oracle: true, quiet_genius: true,
    underpromotion: true, zwischenzug: true, desperado: true, lifeline: true,
    great: true, flex: true, bullet_reflex: true, premonition: true
  };

  var ELO_THRESHOLDS = {
    engine: [10, 25, 50, 75, 125, 250, 500],
    2000:   [12, 30, 60, 90, 150, 280, 520],
    1600:   [15, 40, 80, 120, 190, 320, 560],
    1200:   [20, 55, 105, 160, 250, 380, 620],
    800:    [25, 70, 140, 210, 320, 460, 700]
  };

  function getOpeningBook() {
    if (root && root.SFOpeningBook) return root.SFOpeningBook;
    if (typeof require === "function") {
      try { return require("./opening-book.js"); } catch (_) {}
    }
    return null;
  }

  function normalizeStyle(style) {
    return Object.prototype.hasOwnProperty.call(STYLE_RANK, style) ? style : "spicy";
  }
  function normalizeTargetElo(targetElo) {
    if (targetElo === "engine" || targetElo == null) return "engine";
    var num = Number(targetElo);
    if (Object.prototype.hasOwnProperty.call(ELO_THRESHOLDS, num)) return num;
    return "engine";
  }
  function styleAllows(key, style) {
    var meta = GRADE_META[key];
    if (!meta) return false;
    return STYLE_RANK[meta.style] <= STYLE_RANK[normalizeStyle(style)];
  }

  function fail(message, index) {
    var e = new Error(message + (index == null ? "" : " (at token " + index + ")"));
    e.code = "PGN_ERROR";
    e.index = index;
    throw e;
  }
  function cleanTag(v) { return String(v).replace(/\\([\\"])/g, "$1"); }
  function normalizeSan(s) {
    return String(s).trim().replace(/[!?]+$/g, "").replace(/[+#]+$/g, "").replace(/0/g, "O").replace(/e\.p\.?$/i, "");
  }
  function isDrop(uci) { return !!uci && uci[1] === "@"; }
  // Variant positions may lack kings or carry a pocket ("[Pn]") and promoted
  // markers ("~"). The variant engine is the judge of legality, not this parser.
  function parseVariantBoard(fen) {
    var p = String(fen).trim().split(/\s+/), board = {}, pocket = { w: {}, b: {} };
    if (p.length < 4 || !/^[wb]$/.test(p[1])) fail("Invalid FEN");
    var held = p[0].match(/\[([PNBRQpnbrq]*)\]$/), ranks = p[0].replace(/\[[^\]]*\]$/, "").replace(/~/g, "").split("/");
    if (ranks.length !== 8) fail("Invalid FEN: expected 8 ranks");
    ranks.forEach(function (row, ri) {
      var file = 0;
      Array.from(row).forEach(function (c) {
        if (/^[1-8]$/.test(c)) file += +c;
        else if (PIECES.indexOf(c) >= 0 && file < 8) board[FILES[file++] + (8 - ri)] = c;
        else fail("Invalid FEN board");
      });
      if (file !== 8) fail("Invalid FEN rank");
    });
    if (held) Array.from(held[1]).forEach(function (c) {
      var own = pocket[white(c) ? "w" : "b"], type = c.toUpperCase();
      own[type] = (own[type] || 0) + 1;
    });
    p[4] = p[4] || "0"; p[5] = p[5] || "1";
    // Courier's engine stores each courier as a pawn and lists their squares.
    var couriers = p.slice(6).join(" ").match(/\bcourier=(\S+)/);
    if (couriers) couriers[1].split(",").forEach(function (sq) {
      if (/^p$/i.test(board[sq] || "")) board[sq] = white(board[sq]) ? "C" : "c";
    });
    return { fen: p.join(" "), board: board, pocket: pocket, turn: p[1], halfmove: +p[4] || 0, fullmove: +p[5] || 1, castling: p[2], ep: p[3] };
  }
  function pocketOf(pos) {
    if (pos && pos.pocket) return pos.pocket;
    try { return parseVariantBoard(pos.fen).pocket; } catch (_) { return { w: {}, b: {} }; }
  }
  // The FEN a record starts from; null for the ordinary starting position. Courier
  // games always have one (random couriers), which played games keep elsewhere.
  function startFenOf(record) {
    if (!record) return null;
    var rules = variantRules(record);
    if (record.startFen || !rules || !rules.couriers) return record.startFen || null;
    var first = record.boards && record.boards[0];
    return record.meta && record.meta.courierFen || first && first.fen || null;
  }
  // Random couriers for a new Courier game.
  function courierStart() {
    function file() { return FILES[Math.floor(Math.random() * 8)]; }
    return START_FEN + " courier=" + file() + "2," + file() + "7";
  }
  // Square of the side to move's courier if it can walk off the board, which wins.
  function courierExit(pos) {
    var own = pos.turn === "w" ? "C" : "c", rank = pos.turn === "w" ? "8" : "1";
    return FILES.split("").some(function (file) { return pos.board[file + rank] === own; });
  }
  // Starting position of a record, read with the record's own rules.
  function startOf(record) {
    var fen = startFenOf(record);
    if (!fen) return parseBoard(START_FEN);
    return variantRules(record) ? parseVariantBoard(fen) : parseBoard(fen, isChess960(record));
  }
  // Start position 0-959 in the usual Chess960 numbering (518 is ordinary chess).
  function chess960Start(id) {
    if (!Number.isInteger(id) || id < 0 || id > 959) fail("Chess960 positions run from 0 to 959");
    var row = [], n = id, knights = [[0,1],[0,2],[0,3],[0,4],[1,2],[1,3],[1,4],[2,3],[2,4],[3,4]];
    function free() { return [0,1,2,3,4,5,6,7].filter(function (file) { return !row[file]; }); }
    row[n % 4 * 2 + 1] = "B"; n = Math.floor(n / 4);
    row[n % 4 * 2] = "B"; n = Math.floor(n / 4);
    row[free()[n % 6]] = "Q"; n = Math.floor(n / 6);
    var open = free(); knights[n].forEach(function (i) { row[open[i]] = "N"; });
    var rest = free(); row[rest[0]] = row[rest[2]] = "R"; row[rest[1]] = "K";
    var rank = row.join(""), rights = FILES[rest[2]].toUpperCase() + FILES[rest[0]].toUpperCase();
    return rank.toLowerCase() + "/pppppppp/8/8/8/8/PPPPPPPP/" + rank + " w " + rights + rights.toLowerCase() + " - 0 1";
  }
  // "KQkq" on a Chess960 board means the outermost rook on that side of the king.
  function toRookRights(board, castling) {
    return castling.replace(/[KQkq]/g, function (right) {
      var isW = right === right.toUpperCase(), rank = isW ? "1" : "8", files = FILES.split("");
      var king = files.findIndex(function (file) { return board[file + rank] === (isW ? "K" : "k"); });
      if (right.toUpperCase() === "K") files.reverse();
      var rook = files.find(function (file) { return board[file + rank] === (isW ? "R" : "r"); });
      if (king < 0 || !rook || (FILES.indexOf(rook) > king) !== (right.toUpperCase() === "K")) fail("FEN castling rights require the king and rook");
      return isW ? rook.toUpperCase() : rook;
    });
  }
  function parseBoard(fen, chess960) {
    var p = String(fen).trim().split(/\s+/);
    if (p.length < 4 || p.length > 6 || !/^[wb]$/.test(p[1])) fail("Invalid FEN");
    var board = {};
    var ranks = p[0].split("/");
    if (ranks.length !== 8) fail("Invalid FEN: expected 8 ranks");
    ranks.forEach(function (row, ri) {
      var file = 0;
      for (var i = 0; i < row.length; ++i) {
        var c = row[i];
        if (/^[1-8]$/.test(c)) file += +c;
        else if (PIECES.indexOf(c) >= 0 && file < 8) board[FILES[file++] + (8 - ri)] = c;
        else fail("Invalid FEN board");
      }
      if (file !== 8) fail("Invalid FEN rank");
    });
    var squares = Object.keys(board);
    if (squares.filter(function (sq) { return board[sq] === "K"; }).length !== 1 || squares.filter(function (sq) { return board[sq] === "k"; }).length !== 1) fail("FEN must contain exactly one king per side");
    var wk = squares.filter(function (sq) { return board[sq] === "K"; })[0], bk = squares.filter(function (sq) { return board[sq] === "k"; })[0];
    if (Math.abs(FILES.indexOf(wk[0]) - FILES.indexOf(bk[0])) <= 1 && Math.abs(+wk[1] - +bk[1]) <= 1) fail("FEN kings may not be adjacent");
    if (p[2] !== "-" && (!/^(?:[KQkq]+|[A-Ha-h]+)$/.test(p[2]) || /(.).*\1/.test(p[2]))) fail("Invalid FEN castling rights");
    if (chess960 && /^[KQkq]+$/.test(p[2])) p[2] = toRookRights(board, p[2]);
    if (p[3] !== "-" && !/^[a-h][36]$/.test(p[3])) fail("Invalid FEN en-passant square");
    if (p.length >= 5 && (!/^\d+$/.test(p[4]) || +p[4] < 0)) fail("Invalid FEN halfmove clock");
    if (p.length >= 6 && (!/^\d+$/.test(p[5]) || +p[5] < 1)) fail("Invalid FEN fullmove number");
    if (squares.some(function (sq) { return /[pP]/.test(board[sq]) && /[18]/.test(sq[1]); })) fail("FEN pawn on promotion rank");
    if (+p[4] > 100000 || +p[5] > 100000) fail("FEN move clock is too large");
    var rights = { K: ["e1", "K", "h1", "R"], Q: ["e1", "K", "a1", "R"], k: ["e8", "k", "h8", "r"], q: ["e8", "k", "a8", "r"] };
    if (p[2] !== "-") p[2].split("").forEach(function (right) {
      if (rookRights(right)) {
        var home = white(right) ? "1" : "8";
        if ((white(right) ? wk : bk)[1] !== home || board[right.toLowerCase() + home] !== (white(right) ? "R" : "r")) fail("FEN castling rights require the king and rook");
        return;
      }
      var required = rights[right];
      if (board[required[0]] !== required[1] || board[required[2]] !== required[3]) fail("FEN castling rights require the king and rook");
    });
    if (p[3] !== "-") {
      if (p[3][1] !== (p[1] === "w" ? "6" : "3") || board[p[3]] || board[p[3][0] + (p[1] === "w" ? "5" : "4")] !== (p[1] === "w" ? "p" : "P")) fail("Invalid FEN en-passant state");
    }
    if (attacked(board, p[1] === "w" ? bk : wk, p[1] === "w")) fail("FEN side not to move is in check");
    p[4] = p[4] || "0"; p[5] = p[5] || "1";
    return { fen: p.join(" "), board: board, turn: p[1], halfmove: +(p[4] || 0), fullmove: +(p[5] || 1), castling: p[2], ep: p[3] };
  }
  // Chess960 castling is written as the king capturing its own rook.
  function rookCastle(board, uci) {
    var from = uci.slice(0, 2), to = uci.slice(2, 4), king = board[from];
    if (!king || king.toUpperCase() !== "K" || from[1] !== to[1] || board[to] !== (white(king) ? "R" : "r")) return null;
    var short = to[0] > from[0];
    return { king: (short ? "g" : "c") + from[1], rook: (short ? "f" : "d") + from[1], san: short ? "O-O" : "O-O-O" };
  }
  function sanCore(pos, uci) {
    if (!pos || !pos.board || !uci || uci.length < 4) return "";
    if (isDrop(uci)) return uci;
    var from = uci.slice(0, 2), to = uci.slice(2, 4), promo = uci[4];
    var piece = pos.board[from];
    if (!piece) return "";
    var type = piece.toUpperCase();
    var dx = FILES.indexOf(to[0]) - FILES.indexOf(from[0]);
    var castle = rookCastle(pos.board, uci);
    if (castle) return castle.san;
    if (type === "K" && Math.abs(dx) === 2) return dx > 0 ? "O-O" : "O-O-O";
    var capture = !!pos.board[to] || (type === "P" && dx !== 0);
    if (type === "P") return (capture ? from[0] + "x" : "") + to + (promo ? "=" + promo.toUpperCase() : "");
    var san = type;
    var rivals = (pos.legal || []).filter(function (m) { return m !== uci && m.slice(2, 4) === to && pos.board[m.slice(0, 2)] === piece; }).map(function (m) { return m.slice(0, 2); });
    if (rivals.length) {
      var file = rivals.some(function (s) { return s[0] === from[0]; });
      var rank = rivals.some(function (s) { return s[1] === from[1]; });
      san += !file ? from[0] : !rank ? from[1] : from;
    }
    return san + (capture ? "x" : "") + to;
  }
  function formatSan(pos, uci) {
    if (!uci) return "";
    var core = sanCore(pos, uci);
    if (!core) return uci;
    if (!pos || !pos.board) return core;
    var rules = rulesFor(pos.rules);
    if (rules && !rules.checks) return core;
    var next = applyBoard(pos.board, uci, pos.turn, rules);
    if (!next) return core;
    var moverWhite = isDrop(uci) ? pos.turn === "w" : white(pos.board[uci.slice(0, 2)]);
    var oppKing = findKing(next, !moverWhite);
    if (rules && rules.explosions) {
      if (!oppKing) return core + "#";
      if (kingsTouch(next)) return core; // touching kings can never be captured
    }
    if (oppKing && attacked(next, oppKing, moverWhite, rules && rules.guilt ? guiltAfter(pos, uci).guilty : null)) {
      if (rules) return core + "+"; // a drop may still block, so never claim mate here
      var oppLegal = generateLegalMoves(next, moverWhite ? "b" : "w", "-", "-");
      return core + (oppLegal.length ? "+" : "#");
    }
    return core;
  }
  function tokenize(text) {
    text = String(text || "").replace(/\r/g, "");
    var tags = Object.create(null), body = text, tokens = [], i = 0, started = false;
    while (i < body.length) {
      if (/\s/.test(body[i])) { ++i; continue; }
      if (body[i] === "[") {
        if (started) fail("Only one game per import is supported");
        var tag = body.slice(i).match(/^\[\s*([A-Za-z0-9_]+)\s+"((?:\\[\\"]|[^"\\])*)"\s*\]/);
        if (!tag || Object.prototype.hasOwnProperty.call(tags, tag[1])) fail("Invalid or duplicate PGN tag");
        tags[tag[1]] = cleanTag(tag[2]); i += tag[0].length; continue;
      }
      if (body[i] === "{") { var end = body.indexOf("}", i + 1); if (end < 0) fail("Unclosed PGN comment"); i = end + 1; continue; }
      if (body[i] === ";") { var nl = body.indexOf("\n", i + 1); i = nl < 0 ? body.length : nl + 1; continue; }
      if (body[i] === "(") { tokens.push("("); ++i; continue; }
      if (body[i] === ")") { tokens.push(")"); ++i; continue; }
      if (body[i] === "}") fail("Unexpected PGN comment close");
      started = true;
      var j = i;
      while (j < body.length && !/[\s{}();]/.test(body[j])) ++j;
      tokens.push(body.slice(i, j)); i = j;
    }
    return { tags: tags, tokens: tokens };
  }
  function parsePgn(text, limits) {
    limits = limits || {};
    if (String(text || "").length > (limits.maxBytes || 1024 * 1024)) fail("PGN is too large");
    var data = tokenize(text), tokens = data.tokens, main = [], depth = 0, variations = 0, result = data.tags.Result || "*";
    if (!RESULT[result]) fail("Invalid PGN result");
    var variantName = String(data.tags.Variant || "").trim().toLowerCase(), rules = rulesForPgn(variantName), chess960 = CHESS960_PGN.test(variantName);
    if (variantName && !rules && !chess960 && variantName !== "standard") fail("Unsupported PGN variant");
    var sanToken = rules && rules.slug === "crazyhouse" ? /^(?:O-O(?:-O)?|0-0(?:-0)?|[PNBRQ]?@[a-h][1-8]|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)[+#]?[!?]*$/ :
      rules && rules.couriers ? /^(?:O-O(?:-O)?|0-0(?:-0)?|C[a-h]?[1-8]?[a-h][1-8]|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)[+#]?[!?]*$/ :
      rules && rules.slug === "antichess" ? /^[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBNK])?[+#]?[!?]*$/ :
      /^(?:O-O(?:-O)?|0-0(?:-0)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)[+#]?[!?]*$/;
    var sawResult = false;
    for (var i = 0; i < tokens.length; ++i) {
      var t = tokens[i];
      if (t === "(") { if (++depth > (limits.maxVariationDepth || 8)) fail("PGN variation nesting is too deep", i); ++variations; continue; }
      if (t === ")") { if (!depth--) fail("Unexpected variation close", i); continue; }
      if (depth) continue;
      var compact = t.match(/^(\d+)\.(\.\.)?(.+)$/);
      if (compact) { t = compact[3]; if (!t) continue; }
      if (/^\$\d+$/.test(t) || /^\d+\.(\.\.)?$/.test(t) || /^\.+$/.test(t)) continue;
      if (RESULT[t]) { if (sawResult) fail("Only one game per import is supported", i); if (result !== "*" && result !== t) fail("Conflicting PGN result", i); result = t; sawResult = true; continue; }
      if (/^[!?+#=]+$/.test(t)) continue;
      if (sawResult) fail("Moves found after PGN result", i);
      if (!sanToken.test(t)) fail("Invalid SAN token: " + t, i);
      main.push(t);
      if (main.length > (limits.maxMoves || 4000)) fail("PGN has too many moves", i);
    }
    if (depth) fail("Unclosed PGN variation");
    if (data.tags.SetUp === "1" && !data.tags.FEN) fail("SetUp tag requires FEN");
    if (data.tags.SetUp && data.tags.SetUp !== "0" && data.tags.SetUp !== "1") fail("Invalid SetUp tag");
    if (data.tags.SetUp === "0" && data.tags.FEN) fail("FEN conflicts with SetUp tag");
    var start = data.tags.FEN ? (rules ? parseVariantBoard(data.tags.FEN) : parseBoard(data.tags.FEN, chess960)).fen : null;
    return { headers: data.tags, tokens: main, result: result, variationCount: variations, startFen: start, variant: rules ? rules.slug : chess960 ? "chess960" : null };
  }

  // ------------------------------------------------------------ Board helpers & pure-JS legal moves
  function white(piece) { return !!piece && piece === piece.toUpperCase(); }
  function findKing(board, isWhite) {
    var target = isWhite ? "K" : "k";
    var squares = Object.keys(board);
    for (var i = 0; i < squares.length; i++) if (board[squares[i]] === target) return squares[i];
    return null;
  }
  // `guilty` lists squares whose pieces cannot capture (Remorse Chess).
  function attacked(board, square, byWhite, guilty) {
    if (!square || square.length < 2) return false;
    var tx = FILES.indexOf(square[0]), ty = +square[1];
    return Object.keys(board).some(function (from) {
      var piece = board[from]; if (white(piece) !== byWhite || guilty && guilty.indexOf(from) >= 0) return false;
      var x = FILES.indexOf(from[0]), y = +from[1], dx = tx - x, dy = ty - y, ax = Math.abs(dx), ay = Math.abs(dy), type = piece.toUpperCase();
      if (!ax && !ay) return false;
      if (type === "P") return ax === 1 && dy === (byWhite ? 1 : -1);
      if (type === "N") return ax * ay === 2;
      if (type === "K") return Math.max(ax, ay) === 1;
      if (!(type === "B" && ax === ay || type === "R" && (!dx || !dy) || type === "Q" && (ax === ay || !dx || !dy))) return false;
      var sx = Math.sign(dx), sy = Math.sign(dy); x += sx; y += sy;
      while (x !== tx || y !== ty) { if (board[FILES[x] + y]) return false; x += sx; y += sy; }
      return true;
    });
  }
  function kingsTouch(board) {
    var w = findKing(board, true), b = findKing(board, false);
    return !!w && !!b && Math.abs(FILES.indexOf(w[0]) - FILES.indexOf(b[0])) <= 1 && Math.abs(+w[1] - +b[1]) <= 1;
  }
  // An Atomic capture removes both pieces and every non-pawn next to the square.
  function explode(board, square) {
    var file = FILES.indexOf(square[0]), rank = +square[1];
    delete board[square];
    Object.keys(board).forEach(function (sq) {
      if (board[sq].toUpperCase() !== "P" && Math.abs(FILES.indexOf(sq[0]) - file) <= 1 && Math.abs(+sq[1] - rank) <= 1) delete board[sq];
    });
    return board;
  }
  // Who is guilty after a Remorse Chess move: a capture makes the capturer guilty,
  // and a guilty piece that starts and ends its turn beside a friendly bishop (or
  // is one) recovers. `ready` lists the pieces that can recover on their next turn.
  function guiltAfter(pos, uci) {
    var board = pos.board, next = applyBoard(board, uci), from = uci.slice(0, 2), to = uci.slice(2, 4);
    if (!next) return { guilty: [], ready: [] };
    var side = white(board[from]), castle = rookCastle(board, uci), moves = {};
    var kingSide = to[0] === "g", standard = !castle && board[from].toUpperCase() === "K" && Math.abs(FILES.indexOf(from[0]) - FILES.indexOf(to[0])) === 2;
    moves[from] = castle ? castle.king : to;
    if (castle) moves[to] = castle.rook;
    if (standard) moves[(kingSide ? "h" : "a") + from[1]] = (kingSide ? "f" : "d") + from[1];
    var took = !castle && (!!board[to] || board[from].toUpperCase() === "P" && from[0] !== to[0]);
    function besideBishop(at, sq) {
      return Object.keys(at).some(function (other) {
        return at[other].toUpperCase() === "B" && white(at[other]) === white(at[sq]) &&
          Math.max(Math.abs(FILES.indexOf(other[0]) - FILES.indexOf(sq[0])), Math.abs(+other[1] - +sq[1])) <= 1;
      });
    }
    var guilty = (pos.guilty || []).filter(function (sq) { return board[sq]; }).map(function (sq) {
      return { sq: moves[sq] || sq, own: white(board[sq]) === side, ready: besideBishop(board, sq) };
    }).filter(function (item) {
      if (!next[item.sq] || !item.own && (white(next[item.sq]) === side)) return false; // captured
      return !(item.own && item.ready && !(took && item.sq === to) && besideBishop(next, item.sq));
    }).map(function (item) { return item.sq; });
    if (took && guilty.indexOf(to) < 0) guilty.push(to);
    return { guilty: guilty, ready: guilty.filter(function (sq) { return besideBishop(next, sq); }) };
  }
  // `turn` is only needed for drops, which have no origin square to read a color
  // from; `rules` only for variants whose captures change more than two squares.
  function applyBoard(board, move, turn, rules) {
    if (!board || !move || move.length < 4) return null;
    if (isDrop(move)) {
      var target = move.slice(2, 4);
      if (board[target] || !turn) return null;
      var dropped = Object.assign({}, board);
      dropped[target] = turn === "w" ? move[0].toUpperCase() : move[0].toLowerCase();
      return dropped;
    }
    var next = Object.assign({}, board), from = move.slice(0, 2), to = move.slice(2, 4), piece = next[from];
    if (!piece) return null;
    var castle = rookCastle(board, move);
    if (castle) {
      delete next[from]; delete next[to];
      next[castle.king] = piece; next[castle.rook] = board[to];
      return next;
    }
    var captures = !!next[to] || piece.toUpperCase() === "P" && from[0] !== to[0];
    if (piece.toUpperCase() === "P" && from[0] !== to[0] && !next[to]) delete next[to[0] + from[1]];
    delete next[from]; next[to] = move[4] ? (white(piece) ? move[4].toUpperCase() : move[4].toLowerCase()) : piece;
    if (piece.toUpperCase() === "K" && Math.abs(FILES.indexOf(from[0]) - FILES.indexOf(to[0])) === 2) {
      var rookFrom = (to[0] === "g" ? "h" : "a") + from[1], rookTo = (to[0] === "g" ? "f" : "d") + from[1];
      next[rookTo] = next[rookFrom]; delete next[rookFrom];
    }
    if (captures && rules && rules.explosions) return explode(next, to);
    return next;
  }
  function generateLegalMoves(board, turn, castling, ep) {
    if (!board) return [];
    var isW = turn === "w", moves = [];
    castling = castling || "-"; ep = ep || "-";
    function pushIfLegal(from, to, promo) {
      var uci = from + to + (promo || "");
      var next = applyBoard(board, uci);
      if (!next) return;
      var kSq = findKing(next, isW);
      if (kSq && !attacked(next, kSq, !isW)) moves.push(uci);
    }
    var squares = Object.keys(board);
    for (var si = 0; si < squares.length; si++) {
      var from = squares[si], piece = board[from];
      if (!piece || white(piece) !== isW) continue;
      var x = FILES.indexOf(from[0]), y = +from[1], type = piece.toUpperCase();
      if (type === "P") {
        var dir = isW ? 1 : -1, startRank = isW ? 2 : 7, promoRank = isW ? 8 : 1;
        var ny = y + dir;
        if (ny >= 1 && ny <= 8) {
          var fwd = FILES[x] + ny;
          if (!board[fwd]) {
            if (ny === promoRank) { ["q", "r", "b", "n"].forEach(function (pr) { pushIfLegal(from, fwd, pr); }); }
            else {
              pushIfLegal(from, fwd);
              if (y === startRank) {
                var fwd2 = FILES[x] + (y + 2 * dir);
                if (!board[fwd2]) pushIfLegal(from, fwd2);
              }
            }
          }
          for (var dx = -1; dx <= 1; dx += 2) {
            var nx = x + dx;
            if (nx < 0 || nx > 7) continue;
            var capSq = FILES[nx] + ny;
            var target = board[capSq];
            if ((target && white(target) !== isW) || capSq === ep) {
              if (ny === promoRank) { ["q", "r", "b", "n"].forEach(function (pr) { pushIfLegal(from, capSq, pr); }); }
              else pushIfLegal(from, capSq);
            }
          }
        }
      } else if (type === "N") {
        var nd = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
        for (var ni = 0; ni < 8; ni++) {
          var nnx = x + nd[ni][0], nny = y + nd[ni][1];
          if (nnx < 0 || nnx > 7 || nny < 1 || nny > 8) continue;
          var nsq = FILES[nnx] + nny;
          if (!board[nsq] || white(board[nsq]) !== isW) pushIfLegal(from, nsq);
        }
      } else if (type === "K") {
        for (var kx = -1; kx <= 1; kx++) for (var ky = -1; ky <= 1; ky++) {
          if (!kx && !ky) continue;
          var knx = x + kx, kny = y + ky;
          if (knx < 0 || knx > 7 || kny < 1 || kny > 8) continue;
          var ksq = FILES[knx] + kny;
          if (!board[ksq] || white(board[ksq]) !== isW) pushIfLegal(from, ksq);
        }
        var rank = isW ? "1" : "8";
        if (rookRights(castling)) {
          if (from[1] === rank && !attacked(board, from, !isW)) castling.split("").forEach(function (right) {
            if (white(right) !== isW) return;
            var rookSq = right.toLowerCase() + rank, castle = rookCastle(board, from + rookSq);
            if (!castle) return;
            var kingTo = FILES.indexOf(castle.king[0]), rookTo = FILES.indexOf(castle.rook[0]), rookFile = FILES.indexOf(right.toLowerCase());
            for (var cf = Math.min(x, kingTo, rookTo, rookFile); cf <= Math.max(x, kingTo, rookTo, rookFile); cf++) {
              var between = FILES[cf] + rank;
              if (between !== from && between !== rookSq && board[between]) return;
              if (cf >= Math.min(x, kingTo) && cf <= Math.max(x, kingTo) && attacked(board, between, !isW)) return;
            }
            pushIfLegal(from, rookSq);
          });
        } else if (from === "e" + rank && !attacked(board, from, !isW)) {
          if (castling.indexOf(isW ? "K" : "k") >= 0 && !board["f" + rank] && !board["g" + rank] &&
              !attacked(board, "f" + rank, !isW) && !attacked(board, "g" + rank, !isW)) {
            pushIfLegal(from, "g" + rank);
          }
          if (castling.indexOf(isW ? "Q" : "q") >= 0 && !board["d" + rank] && !board["c" + rank] && !board["b" + rank] &&
              !attacked(board, "d" + rank, !isW) && !attacked(board, "c" + rank, !isW)) {
            pushIfLegal(from, "c" + rank);
          }
        }
      } else {
        var dirs = type === "B" ? [[1,1],[1,-1],[-1,1],[-1,-1]] :
                   type === "R" ? [[1,0],[-1,0],[0,1],[0,-1]] :
                                  [[1,1],[1,-1],[-1,1],[-1,-1],[1,0],[-1,0],[0,1],[0,-1]];
        for (var di = 0; di < dirs.length; di++) {
          var sx = x + dirs[di][0], sy = y + dirs[di][1];
          while (sx >= 0 && sx <= 7 && sy >= 1 && sy <= 8) {
            var ssq = FILES[sx] + sy;
            if (!board[ssq]) { pushIfLegal(from, ssq); }
            else { if (white(board[ssq]) !== isW) pushIfLegal(from, ssq); break; }
            sx += dirs[di][0]; sy += dirs[di][1];
          }
        }
      }
    }
    return moves;
  }
  function boardToFen(board, turn, castling, ep, halfmove, fullmove) {
    var rows = [];
    for (var r = 8; r >= 1; r--) {
      var empty = 0, row = "";
      for (var f = 0; f < 8; f++) {
        var p = board[FILES[f] + r];
        if (p) { if (empty) { row += empty; empty = 0; } row += p; }
        else empty++;
      }
      if (empty) row += empty;
      rows.push(row);
    }
    var c = "";
    if (rookRights(castling)) {
      c = castling.split("").filter(function (right) { return board[right.toLowerCase() + (white(right) ? "1" : "8")] === (white(right) ? "R" : "r"); }).join("");
    } else if (castling && castling !== "-") {
      if (castling.indexOf("K") >= 0 && board.e1 === "K" && board.h1 === "R") c += "K";
      if (castling.indexOf("Q") >= 0 && board.e1 === "K" && board.a1 === "R") c += "Q";
      if (castling.indexOf("k") >= 0 && board.e8 === "k" && board.h8 === "r") c += "k";
      if (castling.indexOf("q") >= 0 && board.e8 === "k" && board.a8 === "r") c += "q";
    }
    if (!c) c = "-";
    var t = turn === "b" ? "b" : "w";
    var epSq = "-";
    if (ep && /^[a-h][36]$/.test(ep)) {
      if (ep[1] === (t === "w" ? "6" : "3") && !board[ep] && board[ep[0] + (t === "w" ? "5" : "4")] === (t === "w" ? "p" : "P")) {
        epSq = ep;
      }
    }
    var hm = Number.isFinite(halfmove) && halfmove >= 0 ? Math.floor(halfmove) : 0;
    var fm = Number.isFinite(fullmove) && fullmove >= 1 ? Math.floor(fullmove) : 1;
    return rows.join("/") + " " + t + " " + c + " " + epSq + " " + hm + " " + fm;
  }
  function positionFromFen(fen) {
    var parsed = parseBoard(fen || START_FEN);
    var isW = parsed.turn === "w";
    var kSq = findKing(parsed.board, isW);
    var inCheck = !!(kSq && attacked(parsed.board, kSq, !isW));
    var legal = generateLegalMoves(parsed.board, parsed.turn, parsed.castling, parsed.ep);
    return {
      fen: parsed.fen,
      board: parsed.board,
      turn: parsed.turn,
      castling: parsed.castling,
      ep: parsed.ep,
      halfmove: parsed.halfmove,
      fullmove: parsed.fullmove,
      inCheck: inCheck,
      legal: legal
    };
  }
  function stockfishSupportError(board) {
    if (!board || typeof board !== "object") return null;
    var counts = { w: { P: 0, N: 0, B: 0, R: 0, Q: 0, K: 0 }, b: { P: 0, N: 0, B: 0, R: 0, Q: 0, K: 0 } };
    var total = 0;
    Object.keys(board).forEach(function (sq) {
      var p = board[sq];
      if (!p || p === "*") return;
      var t = p.toUpperCase();
      if (!counts.w.hasOwnProperty(t)) return;
      counts[white(p) ? "w" : "b"][t]++;
      total++;
    });
    if (total > 32) {
      return "Stockfish supports at most 32 pieces on the board (currently " + total + ").";
    }
    var sides = [["w", "White"], ["b", "Black"]];
    for (var i = 0; i < sides.length; i++) {
      var c = counts[sides[i][0]], name = sides[i][1];
      if (c.P > 8) {
        return "Stockfish supports at most 8 pawns per side (" + name + " has " + c.P + ").";
      }
      var extra = Math.max(c.N - 2, 0) + Math.max(c.B - 2, 0) + Math.max(c.R - 2, 0) + Math.max(c.Q - 1, 0);
      var maxExtra = 8 - c.P;
      if (extra > maxExtra) {
        var over = extra - maxExtra;
        return "Stockfish requires extra pieces (beyond 1Q, 2R, 2B, 2N) to replace missing pawns: " + name +
          " has " + extra + " extra " + (extra === 1 ? "piece" : "pieces") + " with " + c.P + " " + (c.P === 1 ? "pawn" : "pawns") +
          " (remove " + over + " " + name + " " + (over === 1 ? "pawn or extra piece" : "pawns or extra pieces") + " for Stockfish analysis).";
      }
    }
    return null;
  }
  function stepPosition(pos, uci) {
    if (!pos || !pos.board || !uci || uci.length < 4) fail("Illegal move");
    if (pos.castling == null && pos.fen) { // saved games keep only the FEN
      var fields = String(pos.fen).split(/\s+/);
      pos = Object.assign({}, pos, { castling: fields[2], ep: fields[3], halfmove: +fields[4] || 0, fullmove: +fields[5] || 1 });
    }
    var legal = Array.isArray(pos.legal) ? pos.legal : generateLegalMoves(pos.board, pos.turn, pos.castling, pos.ep);
    if (legal.indexOf(uci) < 0) fail("Illegal move: " + uci);
    var from = uci.slice(0, 2), to = uci.slice(2, 4);
    var piece = pos.board[from], isW = white(piece), type = piece.toUpperCase();
    var capture = !!pos.board[to] && white(pos.board[to]) !== isW || (type === "P" && from[0] !== to[0]);
    var nextBoard = applyBoard(pos.board, uci);
    var nextTurn = isW ? "b" : "w";
    var nextCastling = pos.castling || "-";
    if (rookRights(nextCastling)) {
      nextCastling = nextCastling.split("").filter(function (right) {
        var home = right.toLowerCase() + (white(right) ? "1" : "8");
        return !(type === "K" && white(right) === isW) && from !== home && to !== home;
      }).join("") || "-";
    } else if (nextCastling !== "-") {
      if (from === "e1" || to === "e1") nextCastling = nextCastling.replace(/[KQ]/g, "");
      if (from === "h1" || to === "h1") nextCastling = nextCastling.replace("K", "");
      if (from === "a1" || to === "a1") nextCastling = nextCastling.replace("Q", "");
      if (from === "e8" || to === "e8") nextCastling = nextCastling.replace(/[kq]/g, "");
      if (from === "h8" || to === "h8") nextCastling = nextCastling.replace("k", "");
      if (from === "a8" || to === "a8") nextCastling = nextCastling.replace("q", "");
      if (!nextCastling) nextCastling = "-";
    }
    var nextEp = "-";
    if (type === "P" && Math.abs(+to[1] - +from[1]) === 2) {
      nextEp = from[0] + (isW ? "3" : "6");
    }
    var nextHalf = (type === "P" || capture) ? 0 : (pos.halfmove || 0) + 1;
    var nextFull = (pos.fullmove || 1) + (isW ? 0 : 1);
    var fen = boardToFen(nextBoard, nextTurn, nextCastling, nextEp, nextHalf, nextFull);
    var oppKing = findKing(nextBoard, nextTurn === "w");
    var inCheck = !!(oppKing && attacked(nextBoard, oppKing, isW));
    var nextLegal = generateLegalMoves(nextBoard, nextTurn, nextCastling, nextEp);
    var san = sanCore({ board: pos.board, legal: legal }, uci) + (inCheck ? (nextLegal.length ? "+" : "#") : "");
    return {
      fen: fen,
      board: nextBoard,
      turn: nextTurn,
      castling: nextCastling,
      ep: nextEp,
      halfmove: nextHalf,
      fullmove: nextFull,
      inCheck: inCheck,
      legal: nextLegal,
      san: san
    };
  }
  var MAT_POINTS = { Q: 9, R: 5, B: 3, N: 3, P: 1 };
  var MAT_ORDER = ["Q", "R", "B", "N", "P"];
  var DEFAULT_START_COUNTS = {
    w: { Q: 1, R: 2, B: 2, N: 2, P: 8 },
    b: { Q: 1, R: 2, B: 2, N: 2, P: 8 }
  };
  function countSidePieces(board) {
    var counts = { w: { Q: 0, R: 0, B: 0, N: 0, P: 0 }, b: { Q: 0, R: 0, B: 0, N: 0, P: 0 } };
    if (!board) return counts;
    Object.keys(board).forEach(function (sq) {
      var p = board[sq];
      if (!p) return;
      var t = p.toUpperCase();
      if (!MAT_POINTS[t]) return;
      counts[white(p) ? "w" : "b"][t]++;
    });
    return counts;
  }
  function materialSummary(board, startBoard) {
    var cur = countSidePieces(board);
    var base = startBoard ? countSidePieces(startBoard) : DEFAULT_START_COUNTS;
    var captured = { w: [], b: [] };
    var pts = { w: 0, b: 0 };
    MAT_ORDER.forEach(function (t) {
      pts.w += cur.w[t] * MAT_POINTS[t];
      pts.b += cur.b[t] * MAT_POINTS[t];
      var lostBlack = Math.max(0, base.b[t] - cur.b[t]);
      for (var i = 0; i < lostBlack; i++) captured.w.push(t.toLowerCase());
      var lostWhite = Math.max(0, base.w[t] - cur.w[t]);
      for (var j = 0; j < lostWhite; j++) captured.b.push(t);
    });
    var diff = pts.w - pts.b;
    return {
      captured: captured,
      points: pts,
      diff: diff,
      advantage: { w: diff > 0 ? diff : 0, b: diff < 0 ? -diff : 0 }
    };
  }
  function material(board, side) {
    if (!board) return 0;
    return Object.keys(board).reduce(function (sum, sq) {
      var piece = board[sq], v = VALUE[piece.toUpperCase()] || 0;
      return sum + (white(piece) === (side === "w") ? v : -v);
    }, 0);
  }
  function nonPawnMaterial(board) {
    if (!board) return 0;
    return Object.keys(board).reduce(function (sum, sq) {
      var t = board[sq].toUpperCase();
      if (t === "P" || t === "K") return sum;
      return sum + (VALUE[t] || 0);
    }, 0);
  }
  function hasQueen(board, isW) {
    if (!board) return false;
    var q = isW ? "Q" : "q";
    return Object.keys(board).some(function (sq) { return board[sq] === q; });
  }
  function ensureBoard(pos, rules) {
    if (!pos) return null;
    if (rules && pos.rules !== rules.slug) pos = Object.assign({}, pos, { rules: rules.slug });
    if (pos.board && typeof pos.board === "object") return pos;
    if (pos.fen) {
      try {
        var parsed = (rulesFor(pos.rules) ? parseVariantBoard : parseBoard)(pos.fen);
        return Object.assign({}, pos, parsed);
      } catch (_) {}
    }
    return null;
  }
  function posFromRecord(record, ply) {
    if (!record) return null;
    var snap = record.boards && record.boards[ply], rules = variantRules(record);
    var pos = ensureBoard(snap, rules);
    // Ordinary move generation below does not know variant rules.
    if (rules) return pos;
    if (pos) {
      if (!pos.legal && pos.board) pos = Object.assign({}, pos, { legal: generateLegalMoves(pos.board, pos.turn, pos.castling, pos.ep) });
      return pos;
    }
    if (ply >= 0 && record.moves && ply <= record.moves.length) {
      try {
        var cur = parseBoard(record.startFen || START_FEN, isChess960(record));
        for (var i = 0; i < ply; i++) {
          var nb = applyBoard(cur.board, record.moves[i]);
          if (!nb) return null;
          cur = { board: nb, turn: cur.turn === "w" ? "b" : "w", castling: "-", ep: "-" };
        }
        cur.legal = generateLegalMoves(cur.board, cur.turn, cur.castling, cur.ep);
        var kSq = findKing(cur.board, cur.turn === "w");
        cur.inCheck = !!kSq && attacked(cur.board, kSq, cur.turn !== "w");
        return cur;
      } catch (_) {}
    }
    return null;
  }
  function naturalness(pos, move) {
    if (!pos || !pos.board || !move || move.length < 4) return { category: "unknown", check: false, obvious: false, capture: false, sacrifice: false, quiet: false };
    var piece = pos.board[move.slice(0, 2)], target = pos.board[move.slice(2, 4)], next = applyBoard(pos.board, move);
    if (target && white(target) === white(piece)) target = null; // Chess960 castling
    if (!piece || !next) return { category: "unknown", check: false, obvious: false, capture: false, sacrifice: false, quiet: false };
    var sideWhite = white(piece), king = findKing(next, !sideWhite);
    var check = !!king && attacked(next, king, sideWhite), capture = !!target || piece.toUpperCase() === "P" && move[0] !== move[2];
    var safe = !attacked(next, move.slice(2, 4), !sideWhite), sacrifice = !safe && (!target || VALUE[target.toUpperCase()] < VALUE[piece.toUpperCase()] - 150);
    var obvious = capture && safe && target && VALUE[target.toUpperCase()] >= 300;
    return { category: obvious ? "very-natural" : sacrifice ? "unnatural" : capture || check ? "natural" : "neutral",
      check: check, obvious: !!obvious, capture: capture, sacrifice: sacrifice, quiet: !check && !capture && !move[4] };
  }
  function delayedPayoff(pos, pv) {
    if (!pos || !pos.board || !pv || !pv.length) return false;
    var board = pos.board, side = pos.turn, initial = material(board, side), first = pv[0] && naturalness(pos, pv[0]);
    if (!first || !first.quiet) return false;
    for (var i = 0; i < Math.min(8, pv.length); i++) {
      board = applyBoard(board, pv[i]); if (!board) return false;
      if (material(board, side) - initial >= 200) return i >= 4;
    }
    return false;
  }

  // ------------------------------------------------------------ Scoring & WDL-blended model
  function expectedScore(ev, side) {
    if (!ev) return null;
    var whiteScore;
    if (ev.mateWinner) whiteScore = ev.mateWinner === "w" ? 1 : 0;
    else if (ev.mate != null) whiteScore = ev.mate > 0 ? 1 : 0;
    else if (ev.wdl && ev.wdl.length === 3) whiteScore = (ev.wdl[0] + ev.wdl[1] / 2) / 1000;
    else if (ev.cp != null && Number.isFinite(ev.cp)) whiteScore = 1 / (1 + Math.exp(-0.00368208 * ev.cp));
    else return null;
    return side === "b" ? 1 - whiteScore : whiteScore;
  }
  // CP scores are White-oriented. Mate remains a separate ordered outcome.
  function centipawnLoss(best, played, side) {
    if (!best || !played || !Number.isFinite(best.cp) || !Number.isFinite(played.cp)) return null;
    return (side === "b" ? -1 : 1) * (best.cp - played.cp);
  }
  function moverScore(ev, side) {
    if (ev && ev.mateWinner) return ev.mateWinner === (side || "w") ? Infinity : -Infinity;
    return ev && Number.isFinite(ev.cp) ? ev.cp * (side === "b" ? -1 : 1) : null;
  }
  function whiteNumericEval(ev) {
    if (!ev) return null;
    if (ev.mateWinner) return ev.mateWinner === "w" ? 2000 : -2000;
    if (ev.mate != null) return ev.mate > 0 ? 2000 : -2000;
    return Number.isFinite(ev.cp) ? ev.cp : null;
  }
  // Symmetric logarithmic saturation: linear within [-300, +300], compressed beyond
  // so both winning surplus (+15 -> +6) and dead-lost drift (-8 -> -12) avoid over-penalization.
  function qualityScore(cp) {
    var sign = cp < 0 ? -1 : 1, abs = Math.abs(cp);
    return sign * (abs <= 300 ? abs : 300 + 100 * Math.log1p((abs - 300) / 100));
  }
  // Blend Stockfish's WDL expected-score loss with symmetric centipawn quality loss.
  // Derivative of logistic sigmoid at 0cp is 0.00368208/4 => 1086.34 cp per 1.0 expected score.
  var WP_TO_CP = 1086.34;
  function blendedQualityLoss(best, played, side) {
    var rawLoss = centipawnLoss(best, played, side);
    if (rawLoss == null) return null;
    var clampedRaw = Math.max(0, rawLoss);
    var symLoss = Math.max(0, qualityScore(moverScore(best, side)) - qualityScore(moverScore(played, side)));
    var wpBefore = expectedScore(best, side), wpAfter = expectedScore(played, side);
    if (wpBefore == null || wpAfter == null) return symLoss;
    var wpLoss = Math.max(0, wpBefore - wpAfter);
    var blended = 0.55 * (wpLoss * WP_TO_CP) + 0.45 * symLoss;
    return Math.min(clampedRaw, Math.max(0, blended));
  }
  function scoresConflict(best, played, side, tolerance) {
    var cp = centipawnLoss(best, played, side);
    if (cp != null) return cp < -(tolerance || 20);
    var a = moverScore(best, side), b = moverScore(played, side);
    if (a == null || b == null) return true;
    if (a !== b) return b > a;
    if (!best.mateWinner) return false;
    return best.mateWinner === (side || "w") ? Math.abs(played.mate) < Math.abs(best.mate) : Math.abs(played.mate) > Math.abs(best.mate);
  }
  function objectiveLabelForThresholds(loss, thresholds) {
    if (!Number.isFinite(loss) || loss < 0) throw new Error("Invalid centipawn loss");
    if (loss <= thresholds[0]) return "Best";
    if (loss <= thresholds[1]) return "Excellent";
    if (loss <= thresholds[2]) return "Good";
    if (loss <= thresholds[3]) return "OK";
    if (loss <= thresholds[4]) return "Inaccuracy";
    if (loss <= thresholds[5]) return "Mistake";
    if (loss <= thresholds[6]) return "Blunder";
    return "Disaster";
  }
  function objectiveLabel(loss) {
    return objectiveLabelForThresholds(loss, ELO_THRESHOLDS.engine);
  }
  function worsensShortMate(best, played, side) {
    var opponent = side === "b" ? "w" : "b";
    return !!(best && played && played.mateWinner === opponent && Number.isFinite(played.mate) &&
      Math.abs(played.mate) >= 1 && Math.abs(played.mate) <= 5 &&
      (best.mateWinner !== opponent || Math.abs(best.mate) > Math.abs(played.mate)));
  }

  // ------------------------------------------------------------ Tactical & special detectors
  function detectZwischenzug(prevPos, prevMove, pos, move, side) {
    if (!prevPos || !prevPos.board || !prevMove || !pos || !pos.board || !move) return false;
    var sideW = side === "w";
    var prevTo = prevMove.slice(2, 4);
    var movedTo = move.slice(2, 4), movedFrom = move.slice(0, 2);
    // Must not simply be recapturing on the square opponent just moved to.
    if (movedTo === prevTo) return false;
    var prevCaptured = prevPos.board[prevTo];
    var oppCapturedOurs = !!prevCaptured && white(prevCaptured) === sideW && VALUE[prevCaptured.toUpperCase()] >= 300;
    // Or opponent's last move newly attacked one of our valuable pieces (equal/higher or undefended >= 300).
    var oppPiece = pos.board[prevTo];
    var oppVal = oppPiece ? (VALUE[oppPiece.toUpperCase()] || 0) : 0;
    var threatenedSquare = null;
    if (!oppCapturedOurs) {
      var sqs = Object.keys(pos.board);
      for (var i = 0; i < sqs.length; i++) {
        var sq = sqs[i], p = pos.board[sq];
        if (white(p) !== sideW || p.toUpperCase() === "K") continue;
        var v = VALUE[p.toUpperCase()] || 0;
        if (v < 300) continue;
        var attackedNow = attacked(pos.board, sq, !sideW);
        var attackedBefore = attacked(prevPos.board, sq, !sideW);
        if (attackedNow && (!attackedBefore || v >= oppVal) && (!attacked(pos.board, sq, sideW) || v > oppVal)) {
          threatenedSquare = sq;
          break;
        }
      }
    }
    if (!oppCapturedOurs && !threatenedSquare) return false;
    // If we simply retreated the threatened piece, not a zwischenzug.
    if (threatenedSquare && movedFrom === threatenedSquare) return false;
    var nat = naturalness(pos, move);
    if (nat.check) return true;
    // Or creates a higher-value threat (attacks opponent queen/rook or captures higher piece elsewhere).
    var next = applyBoard(pos.board, move);
    if (!next) return false;
    var minThreatVal = threatenedSquare ? (VALUE[pos.board[threatenedSquare].toUpperCase()] || 300) : (prevCaptured ? VALUE[prevCaptured.toUpperCase()] : 300);
    var targetNow = pos.board[movedTo];
    if (targetNow && white(targetNow) !== sideW && VALUE[targetNow.toUpperCase()] >= minThreatVal) return true;
    var nextSqs = Object.keys(next);
    for (var j = 0; j < nextSqs.length; j++) {
      var esq = nextSqs[j], ep = next[esq];
      if (white(ep) === sideW || ep.toUpperCase() === "K") continue;
      if ((VALUE[ep.toUpperCase()] || 0) >= Math.max(500, minThreatVal) &&
          attacked(next, esq, sideW) && !attacked(pos.board, esq, sideW)) return true;
    }
    return false;
  }

  function detectDesperado(pos, move, side) {
    if (!pos || !pos.board || !move) return false;
    var from = move.slice(0, 2), to = move.slice(2, 4);
    var piece = pos.board[from];
    if (!piece) return false;
    var type = piece.toUpperCase(), pieceVal = VALUE[type] || 0;
    if (pieceVal < 300 || type === "K") return false;
    var sideW = side === "w";
    if (!attacked(pos.board, from, !sideW)) return false;
    // Check if the piece is captured/disrupting rather than retreating safely.
    var nat = naturalness(pos, move);
    if (!nat.capture && !nat.check) return false;
    var legal = pos.legal && pos.legal.length ? pos.legal : generateLegalMoves(pos.board, side, pos.castling, pos.ep);
    var pieceMoves = legal.filter(function (m) { return m.slice(0, 2) === from; });
    if (!pieceMoves.length) return false;
    // Every quiet retreat must be unsafe (still attacked by opponent).
    var hasSafeRetreat = pieceMoves.some(function (m) {
      var dst = m.slice(2, 4);
      if (pos.board[dst]) return false; // capture, not quiet retreat
      var nb = applyBoard(pos.board, m);
      return nb && !attacked(nb, dst, !sideW);
    });
    if (hasSafeRetreat) return false;
    // And the destination itself is attacked (the piece is still doomed / selling itself).
    var next = applyBoard(pos.board, move);
    if (!next) return false;
    return attacked(next, to, !sideW);
  }

  function detectStalemateTrap(pos, move, afterPos, side, played) {
    if (!pos || !pos.board || !move) return false;
    if (material(pos.board, side) > -500) return false;
    var nextBoard = afterPos && afterPos.board ? afterPos.board : applyBoard(pos.board, move);
    if (!nextBoard) return false;
    var opp = side === "w" ? "b" : "w";
    var oppLegal = afterPos && afterPos.legal ? afterPos.legal : generateLegalMoves(nextBoard, opp, "-", "-");
    // Direct stalemate delivered or forced draw with zero legal replies for opponent? (Rare, usually opponent captures into stalemate)
    if (!oppLegal.length) {
      var oppKing = findKing(nextBoard, opp === "w");
      if (oppKing && !attacked(nextBoard, oppKing, side === "w")) return true;
    }
    // Check if any legal opponent capture (especially of moved piece or offered piece) stalemates mover!
    var movedTo = move.slice(2, 4);
    var stalematingCaptures = oppLegal.filter(function (reply) {
      var capSq = reply.slice(2, 4);
      if (!nextBoard[capSq] || white(nextBoard[capSq]) !== (side === "w")) return false;
      var afterCap = applyBoard(nextBoard, reply);
      if (!afterCap) return false;
      var moverKing = findKing(afterCap, side === "w");
      if (!moverKing || attacked(afterCap, moverKing, opp === "w")) return false;
      var moverReplies = generateLegalMoves(afterCap, side, "-", "-");
      return moverReplies.length === 0 && (capSq === movedTo || VALUE[nextBoard[capSq].toUpperCase()] >= 300);
    });
    if (stalematingCaptures.length > 0) return true;
    // Also check if played score is 0.00 draw while down >= 500cp and mover just offered a piece with check.
    if (played && Number.isFinite(played.cp) && Math.abs(played.cp) <= 15 && naturalness(pos, move).sacrifice) {
      return oppLegal.some(function (reply) {
        var afterCap = applyBoard(nextBoard, reply);
        if (!afterCap) return false;
        var moverKing = findKing(afterCap, side === "w");
        return moverKing && !attacked(afterCap, moverKing, opp === "w") && generateLegalMoves(afterCap, side, "-", "-").length === 0;
      });
    }
    return false;
  }

  function threatensMateIn1(afterBoard, side) {
    if (!afterBoard) return false;
    var opp = side === "w" ? "b" : "w";
    var oppKing = findKing(afterBoard, opp === "w");
    // If opponent is already in check, it's not a "threatens mate-in-1" quiet cheap shot; skip unless legal moves check out.
    if (oppKing && attacked(afterBoard, oppKing, side === "w")) return false;
    var pseudoNext = generateLegalMoves(afterBoard, side, "-", "-");
    for (var i = 0; i < pseudoNext.length; i++) {
      var nb = applyBoard(afterBoard, pseudoNext[i]);
      if (!nb) continue;
      var k = findKing(nb, opp === "w");
      if (k && attacked(nb, k, side === "w") && generateLegalMoves(nb, opp, "-", "-").length === 0) {
        return true;
      }
    }
    return false;
  }

  function detectMouseSlip(pos, move, bestMove, lossCp, qualityLossCp, played, side) {
    if (!pos || !pos.board || !move) return false;
    var opp = side === "w" ? "b" : "w";
    var dropsBig = (lossCp != null && lossCp >= 300) || (qualityLossCp != null && qualityLossCp >= 250) || (played && played.mateWinner === opp);
    if (!dropsBig) return false;
    var from = move.slice(0, 2), to = move.slice(2, 4);
    var piece = pos.board[from];
    if (!piece) return false;
    var type = piece.toUpperCase();
    var legal = pos.legal && pos.legal.length ? pos.legal : generateLegalMoves(pos.board, side, pos.castling, pos.ep);
    // Case 0: a Chess960 king steps toward a rook it could have castled with.
    var missed = type === "K" && !rookCastle(pos.board, move) && to[1] === from[1] && legal.find(function (m) {
      var castle = m.slice(0, 2) === from && rookCastle(pos.board, m);
      return castle && castle.king !== to && m[2] > from[0] === to[0] > from[0];
    });
    if (missed) return { reason: "castling", intended: missed };
    // Case 1: King moves 1 sq toward rook when castling in that direction was legal.
    if (type === "K" && (from === "e1" || from === "e8")) {
      var rank = from[1];
      if (to === "f" + rank && legal.indexOf(from + "g" + rank) >= 0) return { reason: "castling", intended: from + "g" + rank };
      if (to === "d" + rank && legal.indexOf(from + "c" + rank) >= 0) return { reason: "castling", intended: from + "c" + rank };
    }
    // Case 2: Sliding piece (B, R, Q) stops 1 square short along the exact same ray of a legal capture or bestMove.
    if (type === "B" || type === "R" || type === "Q") {
      var fx = FILES.indexOf(from[0]), fy = +from[1], tx = FILES.indexOf(to[0]), ty = +to[1];
      var dx = tx - fx, dy = ty - fy;
      var sx = Math.sign(dx), sy = Math.sign(dy);
      var nx = tx + sx, ny = ty + sy;
      if (nx >= 0 && nx <= 7 && ny >= 1 && ny <= 8) {
        var oneFurther = from + FILES[nx] + ny;
        if (legal.indexOf(oneFurther) >= 0) {
          var targetFurther = pos.board[FILES[nx] + ny];
          if (bestMove === oneFurther || (targetFurther && white(targetFurther) !== (side === "w"))) {
            return { reason: "short_slide", intended: oneFurther };
          }
        }
      }
    }
    return false;
  }

  function detectBotezGambit(pos, afterPos, move, side, objIdx, difficulty, afterReply1) {
    if (!pos || !pos.board || !move || objIdx < 6) return false;
    var sideW = side === "w", opp = sideW ? "b" : "w";
    var nextBoard = afterPos && afterPos.board ? afterPos.board : applyBoard(pos.board, move);
    if (!nextBoard) return false;
    var queenChar = sideW ? "Q" : "q";
    // Find mover's queen(s) on nextBoard.
    var qSq = Object.keys(nextBoard).find(function (sq) { return nextBoard[sq] === queenChar; });
    if (!qSq) return false;
    var oppLegal = afterPos && afterPos.legal ? afterPos.legal : generateLegalMoves(nextBoard, opp, "-", "-");
    var queenCaps = oppLegal.filter(function (m) { return m.slice(2, 4) === qSq; });
    if (!queenCaps.length) return false;
    // Verify at least one trivial queen capture loses >= 600 material after best recapture (not a queen trade!).
    var bestCap = null;
    for (var i = 0; i < queenCaps.length; i++) {
      var cap = queenCaps[i];
      var afterCap = applyBoard(nextBoard, cap);
      if (!afterCap) continue;
      var capperVal = VALUE[nextBoard[cap.slice(0, 2)].toUpperCase()] || 0;
      var offered = material(afterCap, side) - material(pos.board, side);
      var moverReplies = generateLegalMoves(afterCap, side, "-", "-").filter(function (r) { return r.slice(2, 4) === qSq; });
      var afterRecap = moverReplies.reduce(function (bestM, r) {
        var nb = applyBoard(afterCap, r);
        return nb ? Math.max(bestM, material(nb, side) - material(pos.board, side)) : bestM;
      }, offered);
      if (afterRecap <= -550 || (capperVal < 900 && offered <= -800 && afterRecap <= -500)) {
        bestCap = { move: cap, afterRecap: afterRecap };
        break;
      }
    }
    if (!bestCap) return false;
    // If afterReply1 exists, either it captures the queen or is an even bigger punishment while queen hangs trivially.
    var easy = !difficulty || !difficulty.discoverability || difficulty.discoverability === "very-easy" || difficulty.discoverability === "normal" ||
      (afterReply1 && afterReply1.pv && afterReply1.pv[0] && afterReply1.pv[0].slice(2, 4) === qSq);
    if (!easy) return false;
    return bestCap;
  }

  function detectMaterialOffer(pos, afterPos, move, side) {
    if (!pos || !pos.board || !move) return null;
    var nextBoard = afterPos && afterPos.board ? afterPos.board : applyBoard(pos.board, move);
    if (!nextBoard) return null;
    var opp = side === "w" ? "b" : "w";
    var oppLegal = afterPos && afterPos.legal ? afterPos.legal : generateLegalMoves(nextBoard, opp, "-", "-");
    var movedTo = move.slice(2, 4);
    var bestOffer = null;
    for (var i = 0; i < oppLegal.length; i++) {
      var reply = oppLegal[i], sq = reply.slice(2, 4), offered = nextBoard[sq];
      if (!offered || white(offered) !== (side === "w") || VALUE[offered.toUpperCase()] < 300) continue;
      if (sq !== movedTo && attacked(pos.board, sq, side === "b")) continue;
      var afterCap = applyBoard(nextBoard, reply);
      if (!afterCap) continue;
      var offeredDeficit = material(afterCap, side) - material(pos.board, side);
      var moverReplies = generateLegalMoves(afterCap, side, "-", "-").filter(function (r) { return r.slice(2, 4) === sq; });
      var recaptureDeficit = moverReplies.reduce(function (change, r) {
        var nb = applyBoard(afterCap, r);
        return nb ? Math.max(change, material(nb, side) - material(pos.board, side)) : change;
      }, offeredDeficit);
      if (offeredDeficit <= -150 && recaptureDeficit <= -150) {
        if (!bestOffer || recaptureDeficit < bestOffer.recaptureDeficit) {
          bestOffer = { reply: reply, offeredDeficit: offeredDeficit, recaptureDeficit: recaptureDeficit };
        }
      }
    }
    return bestOffer;
  }

  // ------------------------------------------------------------ Spice tags & human-readable SAN explanations
  function addTag(tags, tag) {
    if (tag && tags.indexOf(tag) < 0) tags.push(tag);
  }
  function buildExplanation(ctx) {
    var key = ctx.key, san = ctx.playedSan || ctx.playedMove || "The move";
    var bestSan = ctx.bestSan || ctx.bestMove || "";
    var refSan = ctx.refutation && ctx.refutation.san || "";
    var trap = ctx.trap, human = ctx.human;
    switch (key) {
      case "galaxy_brain":
        return san + "! Only-move sacrifice hidden beyond shallow calculation.";
      case "brilliant":
        return san + "! A sound tactical sacrifice with full compensation.";
      case "oracle":
        return san + "! Looks dubious at low depth, yet deep search proves it best.";
      case "quiet_genius":
        return san + "! A quiet only-move whose tactical payoff arrives moves later.";
      case "underpromotion":
        return san + "! Underpromoting outperforms promoting to a queen here.";
      case "zwischenzug":
        return san + "! A sharp forcing in-between move instead of recapturing or retreating.";
      case "desperado":
        return san + "! The doomed piece sells itself for maximum value before falling.";
      case "lifeline":
        return san + "! The only defensive move that holds the position together.";
      case "great":
        return san + "! The only move that keeps the advantage.";
      case "flex":
        return san + "! Style points — a flashy sound sacrifice while already far ahead.";
      case "premonition":
        return san + "! Nailed the top move ahead of time on a premove.";
      case "bullet_reflex":
        return san + "! Found the critical move under intense time pressure.";
      case "think_tank":
        return san + "?? Spent heavy clock time before blundering" + (refSan ? " into " + refSan : "") + (bestSan && bestSan !== san ? " (" + bestSan + " was best)." : ".");
      case "book":
        return ctx.opening ? san + " is standard theory (" + ctx.opening.eco + " " + ctx.opening.name + ")." : san + " is a standard opening book move.";
      case "forced":
        return san + " is the only legal move.";
      case "tricky":
        if (trap && trap.baitSan && trap.kind === "mate-threat" && trap.trapFailProb != null) {
          return san + " sets a mate-in-1 trap — ~" + percent(trap.trapFailProb) + " of " + trap.humanElo + " players miss the defense" +
            (trap.punishSan ? ", e.g. " + trap.baitSan + " allows " + trap.punishSan + "." : ".");
        }
        if (trap && trap.baitSan && trap.baitProb != null && trap.humanElo) {
          return san + " sets a practical trap — ~" + percent(trap.baitProb) + " of " + trap.humanElo + " players fall for " + trap.baitSan +
            (trap.baitLossCp != null ? ", losing ~" + (Math.min(trap.baitLossCp, 1000) / 100).toFixed(1) + " pawns" : "") +
            (trap.punishSan ? " to " + trap.punishSan : "") + ".";
        }
        return trap && trap.baitSan
          ? san + " sets a practical trap — if the opponent plays " + trap.baitSan + ", " + (trap.punishSan || "a tactic") + " punishes it."
          : san + " isn't top engine choice, yet sets a dangerous practical trap.";
      case "blorn":
        if (human && human.refutationProb != null && refSan) {
          return san + "?! An unsound sacrifice refuted by " + refSan + ", which only ~" + percent(human.refutationProb) + " of " + human.elo + " players find" +
            (trap && trap.baitSan && trap.baitMove !== (ctx.refutation && ctx.refutation.move) ? "; " + trap.baitSan + " falls right into the trap." : ".");
        }
        return san + "?! An unsound sacrifice" + (refSan ? " refuted by " + refSan : "") + (trap && trap.baitSan ? ", though " + trap.baitSan + " falls right into the trap." : " that looks brilliant at a glance.");
      case "double_blorn":
        return san + "?! Counter-sacrifice! Back-to-back unsound sacrifices in a wild melee.";
      case "swindle":
        return san + "! Swindled a lost position after the opponent tripped over the complications.";
      case "stalemate_trap":
        return san + "! Down heavy material, offers pieces to force or bait stalemate.";
      case "miss":
        return san + " misses a clearly winning chance" + (bestSan && bestSan !== san ? " (" + bestSan + ")" : "") + ", leaving the position roughly equal.";
      case "poisoned":
        if (human && human.playedProb != null) {
          return san + "? Taking that material is poisoned" + (refSan ? " — " + refSan + " punishes it" : "") +
            " (~" + percent(human.playedProb) + " of " + human.elo + " players would grab it).";
        }
        return san + "? Taking that material is poisoned" + (refSan ? " — " + refSan + " punishes it." : ".");
      case "cheap_shot":
        if (human && human.defenseProb != null) {
          return san + "? A desperate mate-in-1 threat" + (refSan ? " easily met by " + refSan : "") +
            " (~" + percent(human.defenseProb) + " of " + human.elo + " players find a defense).";
        }
        return san + "? A desperate mate-in-1 threat easily met" + (refSan ? " by " + refSan : "") + ".";
      case "botez_gambit":
        return san + "?? Hangs the queen outright" + (refSan ? " to " + refSan : "") + ".";
      case "mouse_slip":
        return san + "?? Looks like a mouse slip" + (ctx.mouseSlipIntendedSan ? " instead of " + ctx.mouseSlipIntendedSan : "") + ".";
      case "reverse_uno":
        return san + "?? Threw away a forced mate and walked straight into being mated" + (refSan ? " (" + refSan + ")" : "") + ".";
      case "rollercoaster":
        return san + "?! Another wild evaluation swing across 0.0 in a chaotic sequence.";
      case "best":
        return bestSan && bestSan !== san ? san + " is as strong as the engine's top choice, " + bestSan + "." : san + " matches the engine's top choice.";
      case "excellent":
        return san + " is nearly as strong as " + (bestSan && bestSan !== san ? bestSan : "the best move") + ".";
      case "good":
        return san + " is a solid move" + (bestSan && bestSan !== san ? " (" + bestSan + " was slightly stronger)." : ".");
      case "ok":
        return san + " is playable" + (bestSan && bestSan !== san ? ", though " + bestSan + " was cleaner." : ".");
      case "inaccuracy":
        return san + " is a slight inaccuracy" + (bestSan && bestSan !== san ? "; " + bestSan + " kept more control." : ".");
      case "mistake":
        return san + " is a mistake" + (refSan ? " allowing " + refSan : "") + (bestSan && bestSan !== san ? " (" + bestSan + " was stronger)." : ".");
      case "blunder":
        return san + " is a blunder" + (refSan ? " — " + refSan + " punishes it" : "") + (bestSan && bestSan !== san ? " (best was " + bestSan + ")." : ".");
      case "disaster":
        return san + " collapses the position" + (refSan ? " after " + refSan : "") + (bestSan && bestSan !== san ? " (best was " + bestSan + ")." : ".");
      case "catastrophe":
        if (ctx.rules === "antichess") return san + "?? lets the opponent force a win" + (refSan ? " starting with " + refSan : "") + (bestSan && bestSan !== san ? " (best was " + bestSan + ")." : ".");
        return san + "?? walks into a forced mate" + (refSan ? " starting with " + refSan : "") + (bestSan && bestSan !== san ? " (best was " + bestSan + ")." : ".");
      default:
        return san + " (" + (GRADE_META[key] ? GRADE_META[key].label : key) + ").";
    }
  }

  // Variant games: engine loss only. Book, trap, sacrifice and difficulty
  // detectors reason about ordinary chess, so none of them apply.
  function classifyObjective(input, r) {
    var key = OBJECTIVE_KEYS[r.idx], pos = ensureBoard(input.pos, r.rules), afterPos = ensureBoard(input.afterPos, r.rules);
    var move = input.move || (input.played && input.played.pv && input.played.pv[0]) || null;
    var bestMove = input.bestMove || (input.best && input.best.pv && input.best.pv[0]) || null;
    var line = r.objIdx >= 4 && input.played && input.played.pv ? input.played.pv.slice(1, 7) : [];
    var refutation = line.length ? { move: line[0], san: afterPos ? formatSan(afterPos, line[0]) : line[0], pv: line } : null;
    return {
      label: GRADE_META[key].label, key: key, objectiveLabel: r.objective, objectiveKey: OBJECTIVE_KEYS[r.objIdx],
      side: input.side || null, adjustment: 0, lossCp: r.loss, qualityLossCp: r.qualityLoss,
      lossPoints: r.loss == null ? null : r.loss / 100,
      winProbBefore: r.winProbBefore, winProbAfter: r.winProbAfter, winProbLoss: r.winProbLoss,
      mateChange: r.mateChange, model: "centipawn", style: r.style, targetElo: r.targetElo, spiceTags: [], trap: null,
      refutation: refutation,
      explanation: buildExplanation({ key: key, rules: r.rules.slug, playedMove: move, bestMove: bestMove, refutation: refutation,
        playedSan: pos && move ? formatSan(pos, move) : move || "", bestSan: pos && bestMove ? formatSan(pos, bestMove) : bestMove || "" }),
      outcome: null, opening: null, difficulty: {}, mateEvidence: input.mateEvidence || null,
      specialEvidence: null, specialFlags: {}, version: VERSION
    };
  }

  // ------------------------------------------------------------ Core v2 Classifier
  // ------------------------------------------------------------ Maia 3 human-likelihood helpers
  // `raw.maia` (written by Analyzer.grade when the optional human model ran) stores compact Maia 3
  // policies for every Sharpfish rating bucket, so switching "Grade as rating" stays synchronous.
  // Every rule below falls back to the Stockfish-only logic when `raw.maia` is absent.
  var MAIA_BUCKETS = [800, 1200, 1600, 2000], MAIA_BASELINE_ELO = 1600;
  var MAIA_PROBE_MIN_PROB = 0.15, MAIA_MAX_PROBES = 2, MAIA_REPLY_KEEP = 12;
  function maiaSupportsRecord(record) {
    if (!record || record.engineUnsupportedReason || snapshotAnalysis(record)) return false;
    var variant = record.variant;
    return !variant || ["classic", "elo-ladder"].includes(variant.slug);
  }
  // The human model a grade of this record should carry when `model` is the active one.
  function humanModelFor(record, model) { return model && maiaSupportsRecord(record) ? model : null; }
  function maiaBucket(targetElo) { return MAIA_BUCKETS.indexOf(targetElo) >= 0 ? targetElo : MAIA_BASELINE_ELO; }
  function maiaView(raw, bucket) {
    var maia = raw && raw.maia, entry = maia && maia.byElo && maia.byElo[bucket];
    if (!entry || !entry.before) return null;
    return { elo: bucket, before: entry.before, after: entry.after || null, probed: maia.probedReplies || {} };
  }
  function roundProb(p) { return Math.round(p * 10000) / 10000; }
  function topPolicy(policy, n, minProb) {
    return Object.keys(policy || {}).filter(function (m) { return !minProb || policy[m] >= minProb; })
      .sort(function (a, b) { return policy[b] - policy[a]; })
      .slice(0, n).map(function (m) { return { move: m, prob: roundProb(policy[m]) }; });
  }
  function listProb(list, move) {
    if (!list || !move) return null;
    for (var i = 0; i < list.length; i++) if (list[i].move === move) return list[i].prob;
    return null;
  }
  function humanReplyProb(after, move) {
    if (!after || !move) return 0;
    if (after.replyProbs && Object.prototype.hasOwnProperty.call(after.replyProbs, move)) return after.replyProbs[move];
    var listed = listProb(after.topReplies, move);
    return listed == null ? 0 : listed;
  }
  function humanMoveRank(before, move) {
    var list = before && before.topMoves || [];
    for (var i = 0; i < list.length; i++) if (list[i].move === move) return i + 1;
    return null;
  }
  function compactEval(ev) {
    return ev ? { cp: Number.isFinite(ev.cp) ? ev.cp : null, mate: ev.mate != null ? ev.mate : null,
      mateWinner: ev.mateWinner || null, depth: ev.depth || 0, pv: (ev.pv || []).slice(0, 6) } : null;
  }
  // How many centipawns (opponent's view) a reply gives up versus the engine's best reply.
  function replyDrop(bestScore, score) {
    if (bestScore == null || score == null) return null;
    if (bestScore === score) return 0;
    if (bestScore === -Infinity) return 0;
    if (score === -Infinity) return 1000;
    if (bestScore === Infinity) return score < 300 ? 500 : 150;
    if (score === Infinity) return 0;
    return bestScore - score;
  }
  // Replies a mate-in-1 threat can't stop: after `reply`, the mover has a mating move.
  function mateInOneAfter(board, side) {
    var opp = side === "w" ? "b" : "w", moves = generateLegalMoves(board, side, "-", "-");
    for (var i = 0; i < moves.length; i++) {
      var nb = applyBoard(board, moves[i]);
      if (!nb) continue;
      var k = findKing(nb, opp === "w");
      if (k && attacked(nb, k, side === "w") && generateLegalMoves(nb, opp, "-", "-").length === 0) return moves[i];
    }
    return null;
  }
  // Maia-selected human replies worth a Stockfish searchmoves probe (P >= 15% in any bucket).
  function maiaProbeCandidates(afterOut, known) {
    if (!afterOut) return [];
    var best = Object.create(null);
    MAIA_BUCKETS.forEach(function (elo) {
      var policy = afterOut[elo] && afterOut[elo].policy || {};
      Object.keys(policy).forEach(function (m) { if (policy[m] >= MAIA_PROBE_MIN_PROB) best[m] = Math.max(best[m] || 0, policy[m]); });
    });
    return Object.keys(best).sort(function (a, b) { return best[b] - best[a]; }).slice(0, 3)
      .filter(function (m) { return known.indexOf(m) < 0; }).slice(0, MAIA_MAX_PROBES);
  }
  // Serialisable per-bucket human data for raw.maia.
  function buildMaiaPayload(model, out, pos, afterPos, move, bestMove, raw, probed, side) {
    var beforeOut = out && out[0], afterOut = out && out[1];
    if (!beforeOut) return null;
    var reply1 = raw.afterReply1 && raw.afterReply1.pv && raw.afterReply1.pv[0] || null;
    var relevant = [reply1, raw.afterReply2 && raw.afterReply2.pv && raw.afterReply2.pv[0]].concat(Object.keys(probed));
    var queenSquares = [], mateThreat = null;
    if (afterPos && afterPos.board && afterPos.legal) {
      var queen = side === "w" ? "Q" : "q";
      queenSquares = Object.keys(afterPos.board).filter(function (sq) { return afterPos.board[sq] === queen; });
      var offer = detectMaterialOffer(pos, afterPos, move, side);
      if (offer) relevant.push(offer.reply);
      if (threatensMateIn1(afterPos.board, side)) {
        mateThreat = afterPos.legal.map(function (reply) {
          var nb = applyBoard(afterPos.board, reply);
          return { reply: reply, mate: nb ? mateInOneAfter(nb, side) : null };
        });
      }
    }
    var byElo = {};
    MAIA_BUCKETS.forEach(function (elo) {
      var before = beforeOut[elo] && beforeOut[elo].policy;
      if (!before) return;
      var entry = { before: { playedProb: roundProb(before[move] || 0), bestProb: roundProb(before[bestMove] || 0), topMoves: topPolicy(before, 5) } };
      var after = afterOut && afterOut[elo] && afterOut[elo].policy;
      if (after) {
        var replyProbs = {};
        topPolicy(after, MAIA_REPLY_KEEP, 0.01).forEach(function (r) { replyProbs[r.move] = r.prob; });
        relevant.forEach(function (m) { if (m && after[m] != null) replyProbs[m] = roundProb(after[m]); });
        entry.after = {
          refutationProb: reply1 ? roundProb(after[reply1] || 0) : null,
          topReplies: topPolicy(after, 5),
          replyProbs: replyProbs,
          queenCaptureProb: queenSquares.length ? roundProb(Object.keys(after).reduce(function (sum, m) {
            return sum + (queenSquares.indexOf(m.slice(2, 4)) >= 0 ? after[m] : 0);
          }, 0)) : null
        };
        if (mateThreat) {
          var defense = 0, fail = null;
          mateThreat.forEach(function (r) {
            var p = after[r.reply] || 0;
            if (!r.mate) defense += p;
            else if (!fail || p > fail.prob) fail = { reply: r.reply, prob: p, mate: r.mate };
          });
          entry.after.mateThreat = { defenseProb: roundProb(defense),
            failReply: fail ? fail.reply : null, failProb: fail ? roundProb(fail.prob) : 0, mateMove: fail ? fail.mate : null };
        }
      }
      byElo[elo] = entry;
    });
    return { model: model, byElo: byElo, probedReplies: probed };
  }
  // Human trap statistics over Stockfish-verified replies (afterReply1/2 + Maia-guided probes).
  function humanTrapStats(view, afterReply1, afterReply2, opponent) {
    if (!view || !view.after || !afterReply1 || !afterReply1.pv || !afterReply1.pv[0]) return null;
    var bestScore = moverScore(afterReply1, opponent), evals = Object.create(null);
    evals[afterReply1.pv[0]] = afterReply1;
    if (afterReply2 && afterReply2.pv && afterReply2.pv[0]) evals[afterReply2.pv[0]] = afterReply2;
    Object.keys(view.probed || {}).forEach(function (m) { if (!evals[m]) evals[m] = view.probed[m]; });
    var stats = { trapFailProb: 0, safeReplyProb: 0, bestBait: null, topFail: null,
      refutationProb: humanReplyProb(view.after, afterReply1.pv[0]), elo: view.elo };
    Object.keys(evals).forEach(function (m) {
      var p = humanReplyProb(view.after, m), ev = evals[m];
      var drop = m === afterReply1.pv[0] ? 0 : replyDrop(bestScore, moverScore(ev, opponent));
      if (drop == null) return;
      if (drop <= 80) stats.safeReplyProb += p;
      if (drop >= 200) {
        stats.trapFailProb += p;
        var bait = { move: m, prob: p, dropCp: Math.round(drop), punishMove: ev.pv && ev.pv[1] || null };
        if (!stats.topFail || p > stats.topFail.prob) stats.topFail = bait;
        if (p >= 0.20 && (!stats.bestBait || p > stats.bestBait.prob)) stats.bestBait = bait;
      }
    });
    stats.trapFailProb = roundProb(stats.trapFailProb);
    stats.safeReplyProb = roundProb(stats.safeReplyProb);
    return stats;
  }
  function percent(p) { return Math.round(p * 100) + "%"; }

  function classify(input) {
    input = input || {};
    var side = input.side || "w";
    var opponent = side === "w" ? "b" : "w";
    var style = normalizeStyle(input.style);
    var targetElo = normalizeTargetElo(input.targetElo);
    var allowSpecial = input.specialMoves !== false;
    var rules = rulesFor(input.rules);

    var loss = centipawnLoss(input.best, input.played, side);
    var qualityLoss = null, objective, mateChange = null;
    var winProbBefore = null, winProbAfter = null, winProbLoss = null;

    if (input.best && input.played && (Number.isFinite(input.best.cp) || input.best.mateWinner) &&
        (Number.isFinite(input.played.cp) || input.played.mateWinner)) {
      winProbBefore = expectedScore(input.best, side);
      winProbAfter = expectedScore(input.played, side);
      if (winProbBefore != null && winProbAfter != null) {
        winProbLoss = Math.max(0, winProbBefore - winProbAfter);
      }
    }

    if (loss == null && Number.isFinite(input.loss)) loss = input.loss;
    if (loss != null) {
      if (loss < -20) throw new Error("Played move score conflicts with best score; deeper analysis needed");
      loss = Math.max(0, loss);
      qualityLoss = loss;
      if (input.best && input.played && Number.isFinite(input.best.cp) && Number.isFinite(input.played.cp) &&
          !input.best.mateWinner && !input.played.mateWinner) {
        qualityLoss = blendedQualityLoss(input.best, input.played, side);
      }
      objective = objectiveLabel(qualityLoss);
    } else {
      var best = input.best, played = input.played;
      if (!best || !played || (!best.mateWinner && !played.mateWinner)) throw new Error("Cannot classify an incomplete engine score");
      if (scoresConflict(best, played, side)) throw new Error("Played move score conflicts with best score; deeper analysis needed");
      if (best.mateWinner && best.mateWinner === played.mateWinner) {
        var bestDistance = Math.abs(best.mate), playedDistance = Math.abs(played.mate);
        mateChange = { winner: played.mateWinner, bestDistance: bestDistance, playedDistance: playedDistance };
        objective = bestDistance === playedDistance ? "Best" : played.mateWinner === opponent ? "Blunder" : "Good";
      } else if (played.mateWinner === opponent) objective = "Disaster";
      else if (played.mateWinner === side) objective = "Best";
      else {
        var remaining = moverScore(played, side);
        objective = remaining >= 300 ? "Inaccuracy" : remaining >= 0 ? "Mistake" : remaining >= -200 ? "Blunder" : "Disaster";
      }
    }

    var mate = input.mateEvidence;
    // Only verified, newly allowed or accelerated M1-M5 can earn the last tier.
    if (worsensShortMate(input.best, input.played, side) && mate && mate.winner === opponent &&
        Number.isInteger(mate.distance) && mate.distance >= 1 && mate.distance <= 5 &&
        (input.best.mateWinner !== opponent || Math.abs(input.best.mate) > mate.distance) &&
        mate.confirmed === true && mate.depth > 0 && mate.bestDepth > 0) {
      objective = "Catastrophe";
    }

    var objIdx = LABELS.indexOf(objective);
    var objectiveKey = OBJECTIVE_KEYS[objIdx];

    // Elo-calibrated starting tier for displayed grade (objectiveLabel/objectiveKey stay engine-calibrated).
    var eloIdx = objIdx;
    if (targetElo !== "engine") {
      if (qualityLoss != null) {
        eloIdx = LABELS.indexOf(objectiveLabelForThresholds(qualityLoss, ELO_THRESHOLDS[targetElo]));
      } else if (objective !== "Best") {
        // For mate losses at lower Elo, grant 1 step forgiveness only on non-immediate mates (distance >= 4).
        var dist = mate && mate.distance || (input.played && input.played.mate ? Math.abs(input.played.mate) : 99);
        if (targetElo <= 1200 && dist >= 4 && !(input.difficulty && input.difficulty.immediate)) {
          eloIdx = Math.max(1, objIdx - 1);
        }
      }
    }

    if (rules) return classifyObjective(input, { rules: rules, side: side, style: style, targetElo: targetElo, objective: objective,
      objIdx: objIdx, idx: objective === "Best" ? 0 : Math.max(1, Math.min(objective === "Catastrophe" ? 8 : 7, eloIdx)),
      loss: loss, qualityLoss: qualityLoss, mateChange: mateChange,
      winProbBefore: winProbBefore, winProbAfter: winProbAfter, winProbLoss: winProbLoss });

    // Practical difficulty adjustment (same asymmetric rules as v1).
    var d = input.difficulty || {};
    var discovery = d.discoverability === "very-hard" ? 2 : d.discoverability === "hard" ? 1 : 0;
    var naturalDiff = d.naturalness === "very-unnatural" ? 2 : d.naturalness === "unnatural" ? 1 : 0;
    var hard = discovery + naturalDiff + (d.delayed ? 1 : 0), adjustment = 0;
    if (hard >= 1) adjustment = hard >= 4 ? 2 : 1;
    if (!hard && d.discoverability === "very-easy" && d.naturalness === "very-natural" && d.immediate === true && ((loss != null && loss >= 25) || eloIdx >= 6)) {
      adjustment = -1;
    }
    // Human findability (Maia 3, active rating bucket) blended into the Stockfish probe heuristic:
    // forgive natural human moves that miss an obscure resource, punish missing an obvious one.
    var humanElo = maiaBucket(targetElo);
    var human = maiaView(input.raw, humanElo);
    var humanAdjustment = 0;
    if (human && objective !== "Best") {
      var hb = human.before.bestProb, hp = human.before.playedProb;
      if (hp >= 0.20 && hb < 0.03) humanAdjustment = 2;
      else if (hp >= 0.20 && hb < 0.08) humanAdjustment = 1;
      else if (hb >= 0.65 && hp < 0.05) humanAdjustment = -1;
      adjustment = Math.max(-1, Math.min(2, adjustment + humanAdjustment));
    }
    var worst = objective === "Catastrophe" ? 8 : 7;
    var finalIdx = objective === "Best" ? 0 : Math.max(1, Math.min(worst, eloIdx - adjustment));
    var baseKey = OBJECTIVE_KEYS[finalIdx];

    // Gather board & probe context for 2-axis special classification.
    var pos = ensureBoard(input.pos);
    var afterPos = ensureBoard(input.afterPos);
    var prevPos = ensureBoard(input.prevPos);
    var move = input.move || input.playedMove || (input.played && input.played.pv && input.played.pv[0]) || null;
    var bestMove = input.bestMove || (input.best && input.best.pv && input.best.pv[0]) || null;
    if (pos && move && !afterPos) {
      var nb = applyBoard(pos.board, move);
      if (nb) afterPos = { board: nb, turn: opponent, legal: generateLegalMoves(nb, opponent, "-", "-") };
    }
    var legalCount = Number.isInteger(input.legalMoveCount) ? input.legalMoveCount : (pos && Array.isArray(pos.legal) ? pos.legal.length : null);
    var nat = pos && move ? naturalness(pos, move) : (input.natural || null);
    var se = input.specialEvidence || {};
    var raw = input.raw || {};
    var moveMeta = input.moveMeta || null;
    var opening = input.opening || null;
    if (!opening && input.record && Array.isArray(input.record.moves) && Number.isInteger(input.index)) {
      var book = getOpeningBook();
      if (book) opening = book.lookup(input.record.moves.slice(0, input.index + 1), input.record.startFen);
    }

    var vb = input.best ? moverScore(input.best, side) : null;
    var vp = input.played ? moverScore(input.played, side) : null;

    // Extract afterPos MultiPV & shallow reply info.
    var afterDeep = raw.afterDeep || (raw.probes && raw.probes.deep) || raw.mateConfirmation || null;
    var afterReply1 = raw.afterReply1 || (afterDeep && afterDeep.alternatives && afterDeep.alternatives[0]) || afterDeep || null;
    var afterReply2 = raw.afterReply2 || (afterDeep && afterDeep.alternatives && afterDeep.alternatives[1]) || null;
    var afterShallow = raw.probes && raw.probes.shallow || null;
    var afterMedium = raw.probes && raw.probes.medium || null;
    var shallowReplyEval = raw.probes && raw.probes.shallowReplyEval || null;

    var refutation = null;
    if (afterReply1 && afterReply1.pv && afterReply1.pv.length && objIdx >= 4) {
      var refMove = afterReply1.pv[0];
      refutation = {
        move: refMove,
        san: afterPos ? formatSan(afterPos, refMove) : refMove,
        pv: afterReply1.pv.slice(0, 6)
      };
    }

    // Evaluate each special condition independently so reclassifyMove & spiceTags are crystal clear.
    var flags = Object.create(null);
    var trap = input.trap || null;
    var spiceTags = [];

    // 1. Opening Book
    if (input.book === true || (opening && opening.inBook && objIdx <= 5)) {
      flags.book = true;
      addTag(spiceTags, "Theory");
    }

    // 2. Forced Move
    if (input.forced === true || legalCount === 1) {
      flags.forced = true;
      addTag(spiceTags, "Forced");
    }

    // 3. Only-move / Great / Lifeline
    var altLine = raw.root && raw.root.alternatives && move
      ? raw.root.alternatives.find(function (line) { return line && line.pv && line.pv[0] !== move; })
      : null;
    var rootPlayed = raw.root && raw.root.alternatives && move
      ? raw.root.alternatives.find(function (line) { return line && line.pv && line.pv[0] === move; })
      : null;
    var altScore = se.onlyMove && se.onlyMove.altScore !== undefined ? se.onlyMove.altScore
      : (altLine ? moverScore(altLine, side) : null);
    var onlyMoveGap = se.onlyMove && se.onlyMove.gap !== undefined ? se.onlyMove.gap
      : (vb != null && altScore != null ? vb - altScore : null);

    var isOnlyMove = input.great === true || (
      objIdx <= 1 && (qualityLoss == null || qualityLoss <= 15) &&
      (legalCount == null || legalCount > 1) && (!raw.root || !!rootPlayed) &&
      altScore != null && vb != null &&
      ((vb - altScore >= 160 && ((vb >= -50 && altScore < -160) || (vb >= 200 && altScore < 90))) ||
       (vb === Infinity && altScore < 200))
    );
    var isLifeline = input.lifeline === true || (
      objIdx <= 1 && (legalCount == null || legalCount > 1) && (!raw.root || !!rootPlayed) &&
      altScore != null && vb != null &&
      ((altScore <= -200 && vb >= -80 && (vb - altScore >= 200 || altScore === -Infinity)))
    );
    if (isOnlyMove) { flags.great = true; addTag(spiceTags, "Only Move"); }
    if (isLifeline) { flags.lifeline = true; addTag(spiceTags, "Only Move"); addTag(spiceTags, "Defense"); }

    // 4. Brilliant & Flex (Style Points)
    var matBalance = pos ? material(pos.board, side) : (se.materialBalance != null ? se.materialBalance : 0);
    var verifiedSac = false;
    if (Array.isArray(se.acceptances) && se.acceptances.length > 0 && objIdx <= 1) {
      var allSound = se.acceptances.every(function (a) {
        var comp = a.mateWinner ? (a.mateWinner === side ? Infinity : -Infinity) : a.scoreCp;
        if (comp == null || comp < -50) return false;
        if (vp === Infinity && comp !== Infinity) return false;
        if (Number.isFinite(vp) && Number.isFinite(comp) && qualityScore(vp) - qualityScore(comp) > 50) return false;
        return true;
      });
      var anyOffer = se.acceptances.some(function (a) { return a.offeredMaterialChange <= -150 && a.recaptureMaterialChange <= -150; });
      verifiedSac = allSound && anyOffer;
    }
    var isBrilliant = (input.brilliant === true || (verifiedSac && matBalance <= 500 && (!pos || !pos.inCheck))) && objIdx <= 1;
    var isFlex = (input.flex === true || (
      objIdx <= 1 && (legalCount == null || legalCount > 1) && matBalance > 500 &&
      (verifiedSac || (nat && nat.sacrifice && input.best && input.best.mateWinner === side))
    ));
    if (isBrilliant) { flags.brilliant = true; addTag(spiceTags, "Sacrifice"); }
    if (isFlex) { flags.flex = true; addTag(spiceTags, "Sacrifice"); }

    // 5. Oracle (Horizon): shallow probe thinks move is Mistake/Blunder (blended quality loss >= 150), yet deep says Best.
    var isOracle = input.oracle === true;
    if (!isOracle && objIdx === 0 && (legalCount == null || legalCount > 1)) {
      var oracleInfo = se.oracle || null;
      if (oracleInfo && (oracleInfo.shallowQualityLossCp != null ? oracleInfo.shallowQualityLossCp >= 150 : oracleInfo.shallowLossCp >= 150)) isOracle = true;
      else if (raw.rootShallow && raw.rootShallow.best && raw.rootShallow.played) {
        var sQLoss = blendedQualityLoss(raw.rootShallow.best, raw.rootShallow.played, side);
        var sBest = moverScore(raw.rootShallow.best, side), sPlayed = moverScore(raw.rootShallow.played, side);
        if ((sQLoss != null && sQLoss >= 150) || (sPlayed === -Infinity && sBest > -Infinity)) isOracle = true;
      }
    }
    // Human gate: a move most 2000-rated players would play anyway is no horizon discovery.
    var expertView = maiaView(input.raw, 2000);
    if (isOracle && input.oracle !== true && expertView && expertView.before.playedProb >= 0.10) isOracle = false;
    if (isOracle && objIdx === 0) { flags.oracle = true; addTag(spiceTags, "Horizon"); }

    // 6. Galaxy Brain trifecta (Brilliant + Oracle + Only Move)
    if (input.galaxy_brain === true || (flags.brilliant && flags.oracle && (flags.great || flags.lifeline))) {
      flags.galaxy_brain = true;
      addTag(spiceTags, "Sacrifice");
      addTag(spiceTags, "Horizon");
      addTag(spiceTags, "Only Move");
    }

    // 7. Quiet Genius (quiet non-capture/non-check/non-sac + Only Move + delayedPayoff 4+ plies)
    var isQuietGenius = input.quiet_genius === true || (
      objIdx <= 1 && (flags.great || flags.lifeline) && !flags.brilliant &&
      nat && nat.quiet && !nat.sacrifice &&
      (se.delayedPayoff === true || (pos && input.best && delayedPayoff(pos, input.best.pv)))
    );
    if (isQuietGenius) { flags.quiet_genius = true; addTag(spiceTags, "Quiet"); addTag(spiceTags, "Only Move"); }

    // 8. Underpromotion
    var isUnderpromo = input.underpromotion === true;
    if (!isUnderpromo && objIdx <= 1 && move && move.length === 5 && /[nrb]/i.test(move[4])) {
      var up = se.underpromotion;
      if (up && up.betterThanQueen) isUnderpromo = true;
      else if (pos && pos.board) {
        // Pure-JS check: does =q cause stalemate while underpromotion avoids it?
        var qBoard = applyBoard(pos.board, move.slice(0, 4) + "q");
        if (qBoard) {
          var oppK = findKing(qBoard, opponent === "w");
          if (oppK && !attacked(qBoard, oppK, side === "w") && generateLegalMoves(qBoard, opponent, "-", "-").length === 0) {
            isUnderpromo = true;
          }
        }
      }
    }
    if (isUnderpromo) { flags.underpromotion = true; addTag(spiceTags, "Tactic"); }

    // 9. Zwischenzug (must be Best move and meaningfully beat the obvious alternative when MultiPV is present)
    if (input.zwischenzug === true || (
      objIdx === 0 && (legalCount == null || legalCount > 1) &&
      (onlyMoveGap == null || onlyMoveGap >= 40) &&
      detectZwischenzug(prevPos, input.prevMove, pos, move, side)
    )) {
      flags.zwischenzug = true;
      addTag(spiceTags, "Tactic");
    }

    // 10. Desperado
    if (input.desperado === true || (objIdx <= 1 && (legalCount == null || legalCount > 1) && detectDesperado(pos, move, side))) {
      flags.desperado = true;
      addTag(spiceTags, "Tactic");
    }

    // 11. Tricky & Blorn (using afterPos MultiPV >= 2 & shallow reply probes)
    var cliffGap = null;
    if (afterReply1 && afterReply2) {
      var r1 = moverScore(afterReply1, opponent), r2 = moverScore(afterReply2, opponent);
      if (r1 != null && r2 != null) {
        if (r1 === Infinity && r2 < 300) cliffGap = 500;
        else if (Number.isFinite(r1) && Number.isFinite(r2)) cliffGap = r1 - r2;
      }
    }
    // Determine best candidate bait move for trap metadata.
    var baitMove = null, baitLossCp = null, baitReplyScore = null, punishMove = null, baitProb = null;
    var humanTrap = humanTrapStats(human, afterReply1, afterReply2, opponent);
    if (humanTrap) {
      var humanBait = humanTrap.bestBait || humanTrap.topFail;
      if (humanBait) {
        baitMove = humanBait.move; baitLossCp = humanBait.dropCp; baitProb = humanBait.prob;
        punishMove = humanBait.punishMove;
      }
    } else if (afterReply1 && afterReply1.pv && afterReply1.pv.length) {
      var r1Score = moverScore(afterReply1, opponent);
      if (afterShallow && afterShallow.pv && afterShallow.pv[0] && afterShallow.pv[0] !== afterReply1.pv[0]) {
        var shMv = afterShallow.pv[0];
        var shEval = shallowReplyEval && shallowReplyEval.move === shMv ? shallowReplyEval.eval
          : (afterReply2 && afterReply2.pv && afterReply2.pv[0] === shMv ? afterReply2 : null);
        if (shEval) {
          var shScore = moverScore(shEval, opponent);
          var drop = (r1Score === Infinity && shScore < 300) ? 500 : (Number.isFinite(r1Score) && Number.isFinite(shScore) ? r1Score - shScore : null);
          if (drop != null && drop >= 180) {
            baitMove = shMv; baitLossCp = Math.round(drop); baitReplyScore = shScore;
            punishMove = shEval.pv && shEval.pv[1] || null;
          }
        }
      }
      if (!baitMove && cliffGap != null && cliffGap >= 180 && afterReply2 && afterReply2.pv && afterReply2.pv[0]) {
        var r2Nat = afterPos ? naturalness(afterPos, afterReply2.pv[0]) : null;
        var r1Nat = afterPos ? naturalness(afterPos, afterReply1.pv[0]) : null;
        var r1Hard = d.discoverability === "hard" || d.discoverability === "very-hard" || (r1Nat && (r1Nat.quiet || r1Nat.sacrifice));
        var r2Natural = r2Nat && (r2Nat.capture || r2Nat.check || r2Nat.obvious);
        if (r1Hard || r2Natural || (afterShallow && afterShallow.pv && afterShallow.pv[0] !== afterReply1.pv[0])) {
          baitMove = afterReply2.pv[0];
          baitLossCp = Math.round(cliffGap);
          baitReplyScore = moverScore(afterReply2, opponent);
          punishMove = afterReply2.pv[1] || null;
        }
      }
    }

    function buildTrapObject() {
      if (trap) return trap;
      if (!baitMove) return null;
      var baitAfterBoard = afterPos && afterPos.board ? applyBoard(afterPos.board, baitMove) : null;
      var baitAfterPos = baitAfterBoard ? { board: baitAfterBoard, turn: side } : null;
      return {
        baitMove: baitMove,
        baitSan: afterPos ? formatSan(afterPos, baitMove) : baitMove,
        punishMove: punishMove || null,
        punishSan: punishMove && baitAfterPos ? formatSan(baitAfterPos, punishMove) : (punishMove || null),
        baitLossCp: baitLossCp,
        baitProb: baitProb,
        trapFailProb: humanTrap ? humanTrap.trapFailProb : null,
        humanElo: humanTrap ? humanElo : null
      };
    }

    // Tricky: Good/OK/Inaccuracy (loss <= 160cp, objIdx 2..4) + sharp cliff >= 220cp + natural/shallow reply fails badly
    // With Maia: the trap must catch real players (one >= 20% reply losing >= 2 pawns, or >= 35%
    // combined), and the safe replies must not be the obvious human choice (<= 55%).
    var trickyWindow = objIdx >= 2 && objIdx <= 4 &&
      (qualityLoss != null ? qualityLoss <= 160 : (loss != null && loss <= 160));
    var isTricky = input.tricky === true || (trickyWindow && (humanTrap
      ? (!!humanTrap.bestBait || humanTrap.trapFailProb >= 0.35) && humanTrap.safeReplyProb <= 0.55 && baitMove != null
      : cliffGap != null && cliffGap >= 220 && baitMove != null && baitLossCp != null && baitLossCp >= 220));
    if (isTricky) {
      flags.tricky = true;
      trap = buildTrapObject();
      addTag(spiceTags, "Trap");
    }

    // Blorn: Real material offer (offeredDeficit <= -150, recaptureDeficit <= -150) + Mistake/Blunder/Disaster + human illusion
    var offerInfo = se.materialOffer || (pos && move && objIdx >= 5 && !pos.inCheck ? detectMaterialOffer(pos, afterPos, move, side) : null);
    var blornObjective = objIdx >= 5 && objIdx <= 7 && ((qualityLoss != null && qualityLoss >= 180) || (winProbLoss != null && winProbLoss >= 0.14) || objIdx >= 6);
    var shallowIllusion = false;
    if (afterShallow) {
      var shOpp = moverScore(afterShallow, opponent);
      if (shOpp != null && shOpp <= 50) shallowIllusion = true; // shallow thinks opponent isn't winning -> mover looks fine/good!
    }
    if (!shallowIllusion && raw.rootShallow && raw.rootShallow.played) {
      var rsPlayed = moverScore(raw.rootShallow.played, side);
      if (rsPlayed != null && rsPlayed >= -50) shallowIllusion = true;
    }
    var singleHardRefutation = cliffGap != null && cliffGap >= 180 && (
      (baitReplyScore != null && baitReplyScore <= 50) ||
      (d.discoverability === "hard" || d.discoverability === "very-hard" || d.naturalness === "unnatural" || d.naturalness === "very-unnatural")
    );
    // With Maia: humans must actually struggle to refute it; an easily found refutation (>= 60%) stays a plain error.
    var blornIllusion = humanTrap
      ? (humanTrap.refutationProb <= 0.30 || humanTrap.trapFailProb >= 0.40) && humanTrap.refutationProb < 0.60
      : shallowIllusion || singleHardRefutation;
    var isBlorn = input.blorn === true || (
      blornObjective && offerInfo && offerInfo.offeredDeficit <= -150 && offerInfo.recaptureDeficit <= -150 &&
      blornIllusion
    );
    if (isBlorn) {
      flags.blorn = true;
      trap = buildTrapObject() || (offerInfo ? {
        baitMove: offerInfo.reply,
        baitSan: afterPos ? formatSan(afterPos, offerInfo.reply) : offerInfo.reply,
        punishMove: null,
        punishSan: null,
        baitLossCp: cliffGap != null ? Math.round(cliffGap) : null,
        baitProb: human && human.after ? humanReplyProb(human.after, offerInfo.reply) : null,
        trapFailProb: humanTrap ? humanTrap.trapFailProb : null,
        humanElo: humanTrap ? humanElo : null
      } : null);
      if (!refutation && afterReply1 && afterReply1.pv && afterReply1.pv[0]) {
        refutation = { move: afterReply1.pv[0], san: afterPos ? formatSan(afterPos, afterReply1.pv[0]) : afterReply1.pv[0], pv: afterReply1.pv.slice(0, 6) };
      }
      addTag(spiceTags, "Sacrifice");
      addTag(spiceTags, "Trap");
      addTag(spiceTags, "Chaos");
    }

    // 12. Stalemate Trap
    if (input.stalemate_trap === true || detectStalemateTrap(pos, move, afterPos, side, input.played)) {
      flags.stalemate_trap = true;
      addTag(spiceTags, "Trap");
      addTag(spiceTags, "Endgame");
    }

    // 13. Reverse Uno (had forced mate FOR mover, played move hands forced mate AGAINST mover)
    if (input.reverse_uno === true || (input.best && input.played && input.best.mateWinner === side && input.played.mateWinner === opponent)) {
      flags.reverse_uno = true;
      addTag(spiceTags, "Chaos");
    }

    // 14. Botez Gambit (hangs Queen outright to trivial 1-ply capture, Blunder/Disaster)
    var botezInfo = input.botez_gambit === true ? true : (objIdx >= 6 && objIdx <= 7 ? detectBotezGambit(pos, afterPos, move, side, objIdx, d, afterReply1) : false);
    // With Maia: only a queen most players would simply take counts as a clean hang.
    if (botezInfo && input.botez_gambit !== true && human && human.after && human.after.queenCaptureProb != null &&
        human.after.queenCaptureProb < 0.50) botezInfo = false;
    if (botezInfo) {
      flags.botez_gambit = true;
      if (!refutation && botezInfo && botezInfo.move) {
        refutation = { move: botezInfo.move, san: afterPos ? formatSan(afterPos, botezInfo.move) : botezInfo.move, pv: [botezInfo.move] };
      }
      addTag(spiceTags, "Chaos");
    }

    // 15. Mouse Slip
    var mouseSlipInfo = input.mouse_slip === true ? { reason: "manual", intended: null } : detectMouseSlip(pos, move, bestMove, loss, qualityLoss, input.played, side);
    if (mouseSlipInfo) {
      flags.mouse_slip = true;
      addTag(spiceTags, "Chaos");
    }

    // 16. Miss (had clearly winning >= +250 or mate, drops win with loss >= 150 / winProbLoss >= 0.14, yet remains >= -60 and not still crushing)
    var isMiss = input.miss === true || (
      objIdx >= 4 && objIdx <= 6 &&
      vb != null && vp != null &&
      (vb >= 250 || (input.best && input.best.mateWinner === side)) &&
      vp >= -60 && vp < 250 &&
      ((qualityLoss != null && qualityLoss >= 150) || (winProbLoss != null && winProbLoss >= 0.14) || (input.best && input.best.mateWinner === side && (!input.played || !input.played.mateWinner)))
    );
    if (isMiss) { flags.miss = true; }

    // 17. Poisoned (tempting capture that turns out to be Blunder/Disaster)
    // With Maia: the capture must have tempted players (>= 12% or one of their top 3 choices).
    var temptingCapture = !human || human.before.playedProb >= 0.12 || (humanMoveRank(human.before, move) || 99) <= 3;
    if (input.poisoned === true || (objIdx >= 6 && objIdx <= 7 && nat && nat.capture && temptingCapture && !flags.botez_gambit && !flags.blorn)) {
      flags.poisoned = true;
      addTag(spiceTags, "Greed");
    }

    // 18. Cheap Shot (while losing <= -150, threatens mate-in-1 where opponent has an easy natural refutation winning even more)
    var hopeChess = vb != null && vb <= -150 && afterPos && afterPos.board &&
      ((loss != null && loss >= 100) || objIdx >= 5 || (input.played && input.played.mateWinner === opponent));
    var mateThreat = human && human.after && human.after.mateThreat || null;
    var isCheapShot = input.cheap_shot === true;
    if (!isCheapShot && hopeChess && mateThreat) {
      // With Maia: hope-chess only when most players find a defence (>= 60%). When many miss it
      // (< 45%), the threat is a genuine practical trap, eligible for Tricky (and Swindle).
      if (mateThreat.defenseProb >= 0.60) isCheapShot = true;
      else if (mateThreat.defenseProb < 0.45 && mateThreat.failReply && input.tricky !== false) {
        flags.tricky = true;
        if (!trap) {
          var failBoard = afterPos.board ? applyBoard(afterPos.board, mateThreat.failReply) : null;
          trap = {
            kind: "mate-threat",
            baitMove: mateThreat.failReply,
            baitSan: formatSan(afterPos, mateThreat.failReply),
            punishMove: mateThreat.mateMove || null,
            punishSan: mateThreat.mateMove && failBoard ? formatSan({ board: failBoard, turn: side }, mateThreat.mateMove) : (mateThreat.mateMove || null),
            baitLossCp: null,
            baitProb: mateThreat.failProb,
            trapFailProb: roundProb(1 - mateThreat.defenseProb),
            humanElo: humanElo
          };
        }
        addTag(spiceTags, "Trap");
      }
    } else if (!isCheapShot && !mateThreat) {
      isCheapShot = hopeChess &&
        (!d.discoverability || d.discoverability === "very-easy" || d.discoverability === "normal") &&
        threatensMateIn1(afterPos.board, side);
    }
    if (isCheapShot) {
      flags.cheap_shot = true;
      addTag(spiceTags, "Trap");
    }

    // 19. Clock & Premove (only when moveMeta is provided)
    if (moveMeta) {
      if (moveMeta.wasPremove === true) {
        addTag(spiceTags, "Premove");
        if (objIdx === 0 || flags.great) flags.premonition = true;
      }
      var fastMove = (Number.isFinite(moveMeta.movetimeMs) && moveMeta.movetimeMs < 2000) ||
                     (Number.isFinite(moveMeta.clockRemainingMs) && moveMeta.clockRemainingMs < 10000);
      if (fastMove && (flags.great || flags.brilliant || flags.lifeline)) {
        flags.bullet_reflex = true;
        addTag(spiceTags, "Clock");
      }
      var spent = Number.isFinite(moveMeta.movetimeMs) ? moveMeta.movetimeMs : null;
      var rem = Number.isFinite(moveMeta.clockRemainingMs) ? moveMeta.clockRemainingMs : null;
      var longThink = spent != null && (spent > 30000 || (rem != null && spent + rem > 0 && spent / (spent + rem) > 0.25));
      if (longThink && objIdx >= 6) {
        flags.think_tank = true;
        addTag(spiceTags, "Clock");
      }
    }

    // Select final grade key respecting `allowSpecial`, `style`, and `GRADE_META[k].priority`.
    var finalKey = baseKey;
    if (allowSpecial) {
      var candidates = Object.keys(flags).filter(function (k) {
        return flags[k] && styleAllows(k, style);
      });
      if (candidates.length) {
        candidates.sort(function (a, b) {
          return (GRADE_META[b] ? GRADE_META[b].priority : 0) - (GRADE_META[a] ? GRADE_META[a].priority : 0);
        });
        finalKey = candidates[0];
      }
    }

    var finalMeta = GRADE_META[finalKey] || GRADE_META[baseKey];
    var playedSan = pos && move ? formatSan(pos, move) : (input.playedSan || move || "");
    var bestSan = pos && bestMove ? formatSan(pos, bestMove) : (input.bestSan || bestMove || "");
    var mouseSlipIntendedSan = mouseSlipInfo && mouseSlipInfo.intended && pos ? formatSan(pos, mouseSlipInfo.intended) : null;

    var explanation = buildExplanation({
      key: finalKey,
      playedSan: playedSan,
      playedMove: move,
      bestSan: bestSan,
      bestMove: bestMove,
      refutation: refutation,
      trap: trap,
      opening: opening,
      mouseSlipIntendedSan: mouseSlipIntendedSan,
      human: human ? {
        elo: humanElo,
        playedProb: human.before.playedProb,
        refutationProb: humanTrap ? humanTrap.refutationProb : null,
        defenseProb: mateThreat ? mateThreat.defenseProb : null
      } : null
    });

    return {
      label: finalMeta.label,
      key: finalKey,
      objectiveLabel: objective,
      objectiveKey: objectiveKey,
      side: input.side || null,
      adjustment: eloIdx - finalIdx,
      lossCp: loss,
      qualityLossCp: qualityLoss,
      lossPoints: loss == null ? null : loss / 100,
      winProbBefore: winProbBefore,
      winProbAfter: winProbAfter,
      winProbLoss: winProbLoss,
      mateChange: mateChange,
      model: "centipawn",
      humanModel: input.raw && input.raw.maia ? input.raw.maia.model || null : null,
      human: human ? {
        elo: humanElo,
        playedProb: human.before.playedProb,
        bestProb: human.before.bestProb,
        refutationProb: humanTrap ? humanTrap.refutationProb : null,
        trapFailProb: humanTrap ? humanTrap.trapFailProb : null,
        safeReplyProb: humanTrap ? humanTrap.safeReplyProb : null,
        mateDefenseProb: mateThreat ? mateThreat.defenseProb : null,
        adjustment: humanAdjustment
      } : null,
      style: style,
      targetElo: targetElo,
      spiceTags: spiceTags,
      trap: trap || null,
      refutation: refutation || null,
      explanation: explanation,
      outcome: null,
      opening: opening ? { eco: opening.eco, name: opening.name } : null,
      difficulty: d,
      mateEvidence: mate || null,
      specialEvidence: input.specialEvidence || null,
      specialFlags: flags,
      version: VERSION
    };
  }

  // ------------------------------------------------------------ Instant Synchronous Reclassification
  function reclassifyMove(grade, record, index, options) {
    if (!grade || grade.unavailable) return grade;
    options = options || {};
    var style = normalizeStyle(options.style !== undefined ? options.style : grade.style);
    var targetElo = normalizeTargetElo(options.targetElo !== undefined ? options.targetElo : grade.targetElo);
    var specialMoves = options.specialMoves !== undefined
      ? options.specialMoves
      : (grade.config && grade.config.specialMoves !== undefined ? grade.config.specialMoves : true);
    var rules = variantRules(record) || rulesFor(grade.config && grade.config.rules);

    var pos = posFromRecord(record, index) || (grade.beforeFen ? ensureBoard({ fen: grade.beforeFen, legal: grade.analysisLegalMoves }) : null);
    var afterPos = posFromRecord(record, index + 1);
    var prevPos = index > 0 ? posFromRecord(record, index - 1) : null;
    var prevMove = index > 0 && record && record.moves ? record.moves[index - 1] : null;
    var move = grade.playedMove || (record && record.moves && record.moves[index]) || null;
    var raw = grade.raw || {};
    var best = raw.best || null;
    var played = raw.played || null;
    var side = grade.side || (pos && pos.turn) || (index % 2 ? "b" : "w");

    var classified;
    if (best && played) {
      classified = classify({
        best: best,
        played: played,
        side: side,
        difficulty: grade.difficulty,
        mateEvidence: grade.mateEvidence,
        specialEvidence: grade.specialEvidence,
        raw: raw,
        pos: pos,
        afterPos: afterPos,
        prevPos: prevPos,
        prevMove: prevMove,
        move: move,
        bestMove: grade.bestMove,
        record: record,
        index: index,
        legalMoveCount: grade.legalMoveCount,
        moveMeta: options.moveMeta !== undefined ? options.moveMeta : grade.moveMeta,
        opening: grade.opening ? Object.assign({ inBook: true }, grade.opening) : null,
        rules: rules && rules.slug,
        style: style,
        targetElo: targetElo,
        specialMoves: specialMoves
      });
    } else {
      // Synthetic/partial grade without raw engine objects: re-run via numeric loss if present.
      var lossVal = Number.isFinite(grade.lossCp) ? grade.lossCp : (Number.isFinite(grade.qualityLossCp) ? grade.qualityLossCp : 0);
      var manualFlags = grade.specialFlags || {};
      classified = classify(Object.assign({}, manualFlags, {
        loss: lossVal,
        side: side,
        difficulty: grade.difficulty,
        mateEvidence: grade.mateEvidence,
        specialEvidence: grade.specialEvidence,
        pos: pos,
        afterPos: afterPos,
        prevPos: prevPos,
        prevMove: prevMove,
        move: move,
        bestMove: grade.bestMove,
        record: record,
        index: index,
        legalMoveCount: grade.legalMoveCount,
        moveMeta: options.moveMeta !== undefined ? options.moveMeta : grade.moveMeta,
        opening: grade.opening ? Object.assign({ inBook: true }, grade.opening) : null,
        rules: rules && rules.slug,
        style: style,
        targetElo: targetElo,
        specialMoves: specialMoves
      }));
    }

    return Object.assign({}, grade, classified, {
      bestMove: grade.bestMove,
      playedMove: move,
      pv: grade.pv,
      depth: grade.depth,
      elapsedMs: grade.elapsedMs,
      raw: grade.raw,
      side: side,
      legalMoveCount: grade.legalMoveCount,
      analysisLegalMoves: grade.analysisLegalMoves,
      beforeFen: grade.beforeFen,
      specialEvidence: grade.specialEvidence,
      moveMeta: options.moveMeta !== undefined ? options.moveMeta : (grade.moveMeta || null),
      historyKey: grade.historyKey,
      config: grade.config,
      configKey: grade.configKey
    });
  }

  function reclassifyGame(record, grades, options) {
    options = options || {};
    var isArray = Array.isArray(grades);
    var style = normalizeStyle(options.style);
    var targetElo = normalizeTargetElo(options.targetElo);
    var allowSpecial = options.specialMoves !== false;
    var allowSpicy = allowSpecial && styleAllows("swindle", style);
    var totalMoves = record && Array.isArray(record.moves) ? record.moves.length : (isArray ? grades.length : Object.keys(grades || {}).length);

    var out = isArray ? new Array(grades.length) : {};
    function getG(i) { return isArray ? out[i] : out[i]; }
    function setG(i, v) { out[i] = v; }
    // Objective grades stand alone: no multi-move sequences to resolve.
    if (variantRules(record)) {
      Object.keys(grades || {}).forEach(function (i) { setG(i, reclassifyMove(grades[i], record, +i, options)); });
      return out;
    }

    for (var i = 0; i < totalMoves; i++) {
      var orig = grades && grades[i];
      if (!orig) { if (isArray && i < grades.length) out[i] = orig; continue; }
      setG(i, reclassifyMove(orig, record, i, Object.assign({}, options, { style: style, targetElo: targetElo })));
    }
    if (isArray && grades.length > totalMoves) {
      for (var extra = totalMoves; extra < grades.length; extra++) {
        out[extra] = grades[extra] ? reclassifyMove(grades[extra], record, extra, Object.assign({}, options, { style: style, targetElo: targetElo })) : grades[extra];
      }
    }

    var len = isArray ? out.length : totalMoves;

    // 2-ply retrospective pass: Double Blorn, Swindle, and Outcome pills.
    for (var k = 0; k < len; k++) {
      var cur = getG(k);
      if (!cur || cur.unavailable) continue;
      var curObjIdx = LABELS.indexOf(cur.objectiveLabel);
      var prev = k > 0 ? getG(k - 1) : null;
      var next = k + 1 < len ? getG(k + 1) : null;

      // Double Blorn: previous move was blorn and current move is ALSO blorn.
      if (allowSpicy && prev && !prev.unavailable &&
          (prev.key === "blorn" || prev.key === "double_blorn" || (prev.specialFlags && prev.specialFlags.blorn)) &&
          (cur.key === "blorn" || (cur.specialFlags && cur.specialFlags.blorn))) {
        var tagsDb = cur.spiceTags.slice();
        addTag(tagsDb, "Chaos");
        var posDb = posFromRecord(record, k);
        cur = Object.assign({}, cur, {
          key: "double_blorn",
          label: GRADE_META.double_blorn.label,
          spiceTags: tagsDb,
          explanation: buildExplanation({
            key: "double_blorn",
            playedSan: posDb && cur.playedMove ? formatSan(posDb, cur.playedMove) : cur.playedMove,
            playedMove: cur.playedMove
          })
        });
        setG(k, cur);
      }

      if (!next || next.unavailable) continue;
      var nextObjIdx = LABELS.indexOf(next.objectiveLabel);
      var nextLoss = Number.isFinite(next.qualityLossCp) ? next.qualityLossCp : (Number.isFinite(next.lossCp) ? next.lossCp : 0);
      var nextMove = next.playedMove || (record && record.moves && record.moves[k + 1]) || null;
      var side = cur.side || (k % 2 ? "b" : "w");
      var curBestScore = cur.raw && cur.raw.best ? moverScore(cur.raw.best, side) : null;
      var nextPlayedScore = next.raw && next.raw.played ? moverScore(next.raw.played, side) : null;

      // Swindle: dead lost (<= -300cp), played sharp/tricky/blorn move, opponent's reply flips eval to >= -50cp for mover!
      var wasSharpTry = cur.key === "tricky" || cur.key === "blorn" || cur.key === "stalemate_trap" || cur.key === "cheap_shot" ||
        !!cur.trap || (cur.specialFlags && (cur.specialFlags.tricky || cur.specialFlags.blorn || cur.specialFlags.stalemate_trap)) ||
        (cur.spiceTags && (cur.spiceTags.indexOf("Trap") >= 0 || cur.spiceTags.indexOf("Sacrifice") >= 0));
      if (allowSpicy && curBestScore != null && curBestScore <= -300 && wasSharpTry &&
          nextPlayedScore != null && nextPlayedScore >= -50) {
        var tagsSw = cur.spiceTags.slice();
        addTag(tagsSw, "Trap"); addTag(tagsSw, "Chaos");
        var posSw = posFromRecord(record, k);
        cur = Object.assign({}, cur, {
          key: "swindle",
          label: GRADE_META.swindle.label,
          spiceTags: tagsSw,
          outcome: "Sprung!",
          explanation: buildExplanation({
            key: "swindle",
            playedSan: posSw && cur.playedMove ? formatSan(posSw, cur.playedMove) : cur.playedMove,
            playedMove: cur.playedMove
          })
        });
        setG(k, cur);
        continue;
      }

      // Outcome pills: "Sprung!", "Sidestepped", "Got away with it", "Punished", "Missed punishment"
      var isTrapMove = cur.key === "tricky" || cur.key === "stalemate_trap" || cur.key === "cheap_shot" || !!cur.trap;
      var isBlornMove = cur.key === "blorn" || cur.key === "double_blorn";
      var outcome = null;

      if (isTrapMove || isBlornMove) {
        var fellForBait = (cur.trap && cur.trap.baitMove && nextMove === cur.trap.baitMove) || nextLoss >= 150 || nextObjIdx >= 5;
        var foundRef = (cur.refutation && cur.refutation.move && nextMove === cur.refutation.move) || nextObjIdx <= 1;
        if (fellForBait) outcome = "Sprung!";
        else if (isBlornMove && foundRef) outcome = "Punished";
        else if (foundRef) outcome = "Sidestepped";
        else if (isBlornMove && nextLoss >= 100) outcome = "Got away with it";
        else outcome = "Sidestepped";
      } else if (curObjIdx >= 5) {
        var exactRef = cur.refutation && cur.refutation.move && nextMove === cur.refutation.move;
        if (exactRef || nextObjIdx <= 1) {
          outcome = "Punished";
        } else if (curObjIdx >= 6 && (nextLoss >= 200 || nextObjIdx >= 6 ||
            (curBestScore != null && nextPlayedScore != null && nextPlayedScore >= curBestScore - 100))) {
          outcome = "Got away with it";
        } else if (nextLoss >= 100 || nextObjIdx >= 4) {
          outcome = "Missed punishment";
        }
      }

      if (outcome) {
        cur = Object.assign({}, cur, { outcome: outcome });
        setG(k, cur);
      }
    }

    // 3-ply retrospective pass: Rollercoaster (3+ consecutive plies swinging >= 300cp back and forth across 0.0).
    if (allowSpicy && len >= 3) {
      var evals = [];
      for (var ei = 0; ei < len; ei++) {
        var g = getG(ei);
        evals.push(g && !g.unavailable && g.raw && g.raw.played ? whiteNumericEval(g.raw.played) : null);
      }
      var rollerPlies = Object.create(null);
      for (var ri = 0; ri + 2 < len; ri++) {
        var e0 = evals[ri], e1 = evals[ri + 1], e2 = evals[ri + 2];
        if (e0 == null || e1 == null || e2 == null) continue;
        var cross1 = ((e0 > 0 && e1 < 0) || (e0 < 0 && e1 > 0)) && Math.abs(e1 - e0) >= 300;
        var cross2 = ((e1 > 0 && e2 < 0) || (e1 < 0 && e2 > 0)) && Math.abs(e2 - e1) >= 300;
        if (cross1 && cross2) {
          rollerPlies[ri] = true;
          rollerPlies[ri + 1] = true;
          rollerPlies[ri + 2] = true;
        }
      }
      Object.keys(rollerPlies).forEach(function (idxStr) {
        var idx = +idxStr, g = getG(idx);
        if (!g || g.unavailable) return;
        var tagsRc = g.spiceTags.slice();
        addTag(tagsRc, "Chaos");
        var meta = GRADE_META[g.key];
        // Don't overwrite higher-priority dramatic specials (like Reverse Uno, Swindle, Double Blorn, Brilliant, Catastrophe).
        var keepKey = g.key === "catastrophe" || (meta && meta.priority > GRADE_META.rollercoaster.priority);
        if (keepKey) {
          setG(idx, Object.assign({}, g, { spiceTags: tagsRc }));
        } else {
          var posRc = posFromRecord(record, idx);
          setG(idx, Object.assign({}, g, {
            key: "rollercoaster",
            label: GRADE_META.rollercoaster.label,
            spiceTags: tagsRc,
            explanation: buildExplanation({
              key: "rollercoaster",
              playedSan: posRc && g.playedMove ? formatSan(posRc, g.playedMove) : g.playedMove,
              playedMove: g.playedMove
            })
          }));
        }
      });
    }

    return out;
  }

  // ------------------------------------------------------------ UCI Info Parser
  function parseInfo(lines, turn, count) {
    var depths = {};
    lines.forEach(function (line) {
      if (!/^info depth\b/.test(line) || /\b(?:lowerbound|upperbound)\b/.test(line)) return;
      var depth = line.match(/\bdepth (\d+)/), score = line.match(/\bscore (cp|mate) (-?\d+)/);
      if (!depth || !score) return;
      var mpv = +(line.match(/\bmultipv (\d+)/) || [0, 1])[1];
      var pv = line.match(/\bpv\s+(.+)$/), wdl = line.match(/\bwdl (\d+) (\d+) (\d+)/);
      var n = +score[2] * (turn === "w" ? 1 : -1);
      var row = { cp: score[1] === "cp" ? n : null, mate: score[1] === "mate" ? n : null,
        depth: +depth[1], pv: pv ? pv[1].trim().split(/\s+/) : [], wdl: null };
      if (row.mate != null) row.mateWinner = +score[2] === 0 ? (turn === "w" ? "b" : "w") : n > 0 ? "w" : "b";
      if (wdl) row.wdl = turn === "w" ? [+wdl[1], +wdl[2], +wdl[3]] : [+wdl[3], +wdl[2], +wdl[1]];
      (depths[row.depth] || (depths[row.depth] = {}))[mpv] = row;
    });
    var completed = Object.keys(depths).map(Number).sort(function (a, b) { return b - a; }).find(function (depth) {
      for (var i = 1; i <= count; i++) if (!depths[depth][i]) return false;
      return true;
    });
    if (completed == null) throw new Error("Engine returned no completed exact evaluation");
    var result = Object.assign({}, depths[completed][1]);
    result.alternatives = [];
    for (var i = 1; i <= count; i++) result.alternatives.push(depths[completed][i]);
    result.scoreText = result.mate != null ? (result.mateWinner === "b" ? "−M" : "M") + Math.abs(result.mate) :
      (result.cp >= 0 ? "+" : "") + (result.cp / 100).toFixed(2);
    return result;
  }

  // ------------------------------------------------------------ Performance Summary & Game Insights
  var MATE_PERFORMANCE_LOSS = { Best: 0, Good: 40, Inaccuracy: 100, Mistake: 180, Blunder: 350, Disaster: 700, Catastrophe: 1000 };
  function performanceLoss(grade) {
    if (!grade || grade.unavailable) return null;
    if (Number.isFinite(grade.qualityLossCp) && grade.qualityLossCp >= 0) return Math.min(1000, grade.qualityLossCp);
    if (Number.isFinite(grade.lossCp) && grade.lossCp >= 0) return Math.min(1000, grade.lossCp);
    var raw = grade.raw;
    if (raw && raw.best && raw.played && (raw.best.mateWinner || raw.played.mateWinner) &&
        Object.prototype.hasOwnProperty.call(MATE_PERFORMANCE_LOSS, grade.objectiveLabel)) return MATE_PERFORMANCE_LOSS[grade.objectiveLabel];
    return null;
  }
  function performanceSummary(record, grades) {
    function empty() { return { total: 0, analyzed: 0, decisions: 0, accuracy: null, elo: null, averageLossCp: null }; }
    var result = { w: empty(), b: empty(), minDecisions: 5 };
    var sums = { w: { accuracy: 0, rated: 0, loss: 0, rawExcess: 0, severe: 0 }, b: { accuracy: 0, rated: 0, loss: 0, rawExcess: 0, severe: 0 } };
    var rules = variantRules(record);
    var initial = startOf(record).turn;
    ((record && record.moves) || []).forEach(function (_, index) {
      var pos = record.boards && record.boards[index], grade = grades && grades[index];
      var side = grade && grade.side || pos && pos.turn || (index % 2 ? initial === "w" ? "b" : "w" : initial);
      var player = result[side], loss = performanceLoss(grade);
      player.total++;
      if (loss == null) return;
      player.analyzed++;
      var choices = grade && Number.isInteger(grade.legalMoveCount) ? grade.legalMoveCount : pos && Array.isArray(pos.legal) ? pos.legal.length : 0;
      // Antichess forces most captures; counting them would inflate accuracy.
      if (choices > 1 || !rules) { sums[side].accuracy += 100 * Math.exp(-loss / 200); sums[side].rated++; }
      if (choices > 1) {
        player.decisions++;
        sums[side].loss += loss;
        if (grade && Number.isFinite(grade.lossCp) && grade.lossCp > loss) {
          sums[side].rawExcess += Math.min(400, grade.lossCp - loss);
        }
        if (loss >= 200) sums[side].severe++;
      }
    });
    ["w", "b"].forEach(function (side) {
      var player = result[side];
      if (sums[side].rated) player.accuracy = sums[side].accuracy / sums[side].rated;
      if (player.decisions) player.averageLossCp = sums[side].loss / player.decisions;
      if (player.analyzed === player.total && player.decisions >= result.minDecisions) {
        var eloLoss = player.averageLossCp + 0.15 * (sums[side].rawExcess / player.decisions);
        var severePenalty = (sums[side].severe / player.decisions) * 750;
        var rawElo = 2800 - 800 * Math.log1p(eloLoss / 7) - severePenalty;
        player.elo = Math.round(Math.max(100, Math.min(2800, rawElo)) / 50) * 50;
      }
    });
    return result;
  }

  function gameInsights(record, grades) {
    var moves = (record && record.moves) || [];
    var initial = startOf(record).turn;
    var book = variantRules(record) ? null : getOpeningBook();
    var openingInfo = book ? book.identify(moves, record && record.startFen) : null;

    function emptyPhase() { return { moves: 0, accuracy: null, averageLossCp: null, bestCount: 0, errorCount: 0, _accSum: 0, _lossSum: 0 }; }
    var phases = {
      w: { opening: emptyPhase(), middlegame: emptyPhase(), endgame: emptyPhase() },
      b: { opening: emptyPhase(), middlegame: emptyPhase(), endgame: emptyPhase() }
    };
    var streaks = {
      w: { maxBest: 0, currentBest: 0, machineModePlies: [] },
      b: { maxBest: 0, currentBest: 0, machineModePlies: [] }
    };
    var tiltZones = { w: [], b: [] };
    var criticalMoments = [];

    var curStreakPlies = { w: [], b: [] };
    var tiltState = { w: { armed: false, triggerPly: -1, startPly: -1, endPly: -1, count: 0 }, b: { armed: false, triggerPly: -1, startPly: -1, endPly: -1, count: 0 } };
    var sideCounts = {
      w: { total: 0, accSum: 0, blunders: 0, specials: 0, traps: 0, sacrifices: 0, lifelines: 0, speed: 0, blorns: 0 },
      b: { total: 0, accSum: 0, blunders: 0, specials: 0, traps: 0, sacrifices: 0, lifelines: 0, speed: 0, blorns: 0 }
    };

    var leftOpening = false;
    var inEndgame = false;
    var bestMoveAward = null, bestMoveRank = -1;
    var biggestBlorn = null, biggestBlornLoss = -1;
    var sneakiestTrap = null, sneakiestTrapScore = -1;
    var chaosPoints = 0, prevEval = null;

    var DRAMATIC_KEYS = {
      galaxy_brain: true, brilliant: true, oracle: true, quiet_genius: true, lifeline: true,
      zwischenzug: true, underpromotion: true, desperado: true, flex: true,
      swindle: true, double_blorn: true, blorn: true, stalemate_trap: true,
      reverse_uno: true, botez_gambit: true, mouse_slip: true, think_tank: true,
      catastrophe: true, premonition: true, bullet_reflex: true, rollercoaster: true
    };

    function flushStreak(side) {
      if (curStreakPlies[side].length >= 5) {
        streaks[side].machineModePlies = streaks[side].machineModePlies.concat(curStreakPlies[side]);
      }
      curStreakPlies[side] = [];
    }
    function flushTilt(side) {
      var ts = tiltState[side];
      if (ts.count >= 3) {
        tiltZones[side].push({ startPly: ts.startPly, endPly: ts.endPly, count: ts.count });
      }
      ts.armed = false; ts.triggerPly = -1; ts.startPly = -1; ts.endPly = -1; ts.count = 0;
    }

    for (var i = 0; i < moves.length; i++) {
      var grade = grades && grades[i];
      var pos = posFromRecord(record, i);
      var side = (grade && grade.side) || (pos && pos.turn) || (i % 2 ? (initial === "w" ? "b" : "w") : initial);

      // Phase detection (monotonic Opening -> Middlegame -> Endgame).
      var board = pos && pos.board;
      var npm = board ? nonPawnMaterial(board) : null;
      var queensPresent = board ? (hasQueen(board, true) || hasQueen(board, false)) : true;
      var inBook = !!(grade && (grade.key === "book" || grade.opening)) || (openingInfo && i < openingInfo.ply);
      if (!leftOpening && ((i >= 16 && !inBook) || (i >= 10 && !inBook && !queensPresent) || i >= 24)) {
        leftOpening = true;
      }
      if (!inEndgame && npm != null && (npm <= 2600 || (!queensPresent && npm <= 3200))) {
        inEndgame = true;
        leftOpening = true;
      }
      var phaseName = inEndgame ? "endgame" : (!leftOpening ? "opening" : "middlegame");

      if (!grade || grade.unavailable) continue;

      var objKey = grade.objectiveKey || (grade.objectiveLabel ? grade.objectiveLabel.toLowerCase() : null) || "best";
      var key = grade.key || objKey;
      var label = grade.label || (GRADE_META[key] && GRADE_META[key].label) || grade.objectiveLabel || "Best";
      var loss = performanceLoss(grade);
      var san = (record.san && record.san[i]) || (pos && moves[i] ? formatSan(pos, moves[i]) : moves[i]);

      // Phase accumulation
      if (loss != null) {
        var bucket = phases[side][phaseName];
        bucket.moves++;
        bucket._accSum += 100 * Math.exp(-loss / 200);
        bucket._lossSum += loss;
        if (objKey === "best" || POSITIVE_SPECIAL_KEYS[key]) bucket.bestCount++;
        if (ERROR_KEYS[objKey]) bucket.errorCount++;

        var sc = sideCounts[side];
        sc.total++;
        sc.accSum += 100 * Math.exp(-loss / 200);
      }

      // Playstyle counters
      var scSide = sideCounts[side];
      if (SEVERE_ERROR_KEYS[objKey]) scSide.blunders++;
      if (POSITIVE_SPECIAL_KEYS[key]) scSide.specials++;
      if (key === "tricky" || key === "swindle" || key === "stalemate_trap") scSide.traps++;
      if (key === "brilliant" || key === "galaxy_brain" || key === "flex" || key === "blorn" || key === "double_blorn") scSide.sacrifices++;
      if (key === "blorn" || key === "double_blorn") scSide.blorns++;
      if (key === "lifeline") scSide.lifelines++;
      if (key === "bullet_reflex" || key === "premonition") scSide.speed++;

      // Streaks (consecutive Best moves per side)
      var isBestStreak = objKey === "best";
      if (isBestStreak) {
        curStreakPlies[side].push(i);
        streaks[side].currentBest = curStreakPlies[side].length;
        if (streaks[side].currentBest > streaks[side].maxBest) streaks[side].maxBest = streaks[side].currentBest;
      } else {
        flushStreak(side);
        streaks[side].currentBest = 0;
      }

      // Tilt zones: 3+ consecutive errors following a Blunder/Disaster/Catastrophe.
      var ts = tiltState[side];
      var isError = !!ERROR_KEYS[objKey];
      var isSevere = !!SEVERE_ERROR_KEYS[objKey];
      if (ts.armed) {
        if (isError) {
          if (ts.count === 0) ts.startPly = i;
          ts.endPly = i;
          ts.count++;
        } else {
          flushTilt(side);
        }
      } else if (isSevere) {
        ts.armed = true;
        ts.triggerPly = i;
        ts.count = 0;
      }

      // Chaos & eval swings
      var curEval = grade.raw && grade.raw.played ? whiteNumericEval(grade.raw.played) : null;
      var crossedZero = false;
      if (curEval != null && prevEval != null) {
        var swing = Math.abs(curEval - prevEval);
        if (((curEval > 0 && prevEval < 0) || (curEval < 0 && prevEval > 0)) && swing >= 250) {
          crossedZero = true;
          chaosPoints += 12;
        } else if (swing >= 300) {
          chaosPoints += 5;
        }
      }
      if (curEval != null) prevEval = curEval;
      if (key === "double_blorn" || key === "swindle" || key === "reverse_uno") chaosPoints += 18;
      else if (key === "blorn" || key === "rollercoaster" || key === "galaxy_brain") chaosPoints += 12;
      else if (key === "brilliant" || key === "tricky" || key === "stalemate_trap" || key === "botez_gambit") chaosPoints += 8;
      else if (SEVERE_ERROR_KEYS[objKey]) chaosPoints += 4;

      // Critical moments
      var bigWpSwing = grade.winProbLoss != null && grade.winProbLoss >= 0.25;
      if (DRAMATIC_KEYS[key] || bigWpSwing || (SEVERE_ERROR_KEYS[objKey] && crossedZero)) {
        criticalMoments.push({
          ply: i,
          side: side,
          key: key,
          label: label,
          san: san,
          reason: grade.explanation || (san + " (" + label + ")")
        });
      }

      // Awards: Move of the Game (require genuine tactical/special impact; skip trivial opening moves)
      var meta = GRADE_META[key];
      var gapBonus = grade.specialEvidence && grade.specialEvidence.onlyMove ? Math.min(500, grade.specialEvidence.onlyMove.gap || 0) : 0;
      if (POSITIVE_SPECIAL_KEYS[key]) {
        var specialRank = (meta ? meta.priority : 80) * 1000 + gapBonus;
        if (specialRank > bestMoveRank) {
          bestMoveRank = specialRank;
          bestMoveAward = { ply: i, side: side, key: key, label: label, san: san, reason: grade.explanation || label };
        }
      } else if (key === "best" && !inBook) {
        var impact = gapBonus;
        if (/#$/.test(san)) impact += 400;
        var gd = grade.difficulty || {};
        if (gd.discoverability === "very-hard") impact += 250;
        else if (gd.discoverability === "hard") impact += 140;
        if (gd.naturalness === "very-unnatural") impact += 200;
        else if (gd.naturalness === "unnatural") impact += 110;
        if (gd.delayed) impact += 120;
        if (phaseName !== "opening") impact += 50;
        if (/[x+]/.test(san) && i >= 6) impact += 50;
        if ((i >= 6 || /#$/.test(san) || gapBonus >= 100) && impact >= 90) {
          var bestRank = 50000 + impact;
          if (bestRank > bestMoveRank) {
            bestMoveRank = bestRank;
            bestMoveAward = { ply: i, side: side, key: key, label: label, san: san, reason: grade.explanation || label };
          }
        }
      }

      // Awards: Biggest Blorn
      if (key === "blorn" || key === "double_blorn") {
        var bScore = (key === "double_blorn" ? 10000 : 0) + (grade.lossCp || grade.qualityLossCp || 0);
        if (bScore > biggestBlornLoss) {
          biggestBlornLoss = bScore;
          biggestBlorn = { ply: i, side: side, key: key, label: label, san: san, lossCp: grade.lossCp, reason: grade.explanation || label };
        }
      }

      // Awards: Sneakiest Trap
      if (key === "swindle" || key === "stalemate_trap" || key === "tricky" || (key === "blorn" && grade.trap)) {
        var tScore = (key === "swindle" ? 5000 : key === "stalemate_trap" ? 4000 : 2000) +
                     (grade.outcome === "Sprung!" ? 3000 : 0) +
                     (grade.trap && grade.trap.baitLossCp ? grade.trap.baitLossCp : 0);
        if (tScore > sneakiestTrapScore) {
          sneakiestTrapScore = tScore;
          sneakiestTrap = {
            ply: i, side: side, key: key, label: label, san: san,
            baitLossCp: grade.trap && grade.trap.baitLossCp || null,
            outcome: grade.outcome || null,
            reason: grade.explanation || label
          };
        }
      }
    }

    ["w", "b"].forEach(function (side) {
      flushStreak(side);
      flushTilt(side);
      ["opening", "middlegame", "endgame"].forEach(function (ph) {
        var b = phases[side][ph];
        if (b.moves > 0) {
          b.accuracy = b._accSum / b.moves;
          b.averageLossCp = b._lossSum / b.moves;
        }
        delete b._accSum;
        delete b._lossSum;
      });
    });

    function pickPlaystyle(side) {
      var sc = sideCounts[side];
      var acc = sc.total > 0 ? sc.accSum / sc.total : null;
      if (sc.total === 0) return { title: "Unrated", subtitle: "Not enough analyzed moves yet." };
      if (acc >= 92 && sc.blunders === 0) return { title: "The Machine", subtitle: "Clinical, engine-like precision from start to finish." };
      if (sc.blorns >= 1 && sc.sacrifices >= 2) return { title: "The Mad Scientist", subtitle: "Relentless sacrifices and chaotic tactical experiments." };
      if (sc.traps >= 2) return { title: "The Trickster", subtitle: "Always setting practical traps and swindles." };
      if (sc.specials >= 2 && sc.blunders >= 2) return { title: "The Glass Cannon", subtitle: "Brilliant flashes paired with wild, high-wire blunders." };
      if (sc.lifelines >= 1 && acc >= 75) return { title: "The Escape Artist", subtitle: "Ice-cold defensive resources under relentless pressure." };
      if (sc.speed >= 2) return { title: "The Speed Demon", subtitle: "Razor-sharp intuition under intense time pressure." };
      if (sc.specials >= 2) return { title: "The Tactician", subtitle: "Sharp calculation and decisive forcing blows." };
      if (acc >= 80 && sc.blunders <= 1) return { title: "The Solid Positionalist", subtitle: "Disciplined, low-error chess with steady control." };
      return { title: "The Adventurer", subtitle: "Bold, double-edged fighting chess." };
    }

    var chaosRating = Math.max(0, Math.min(100, Math.round(chaosPoints)));

    return {
      opening: openingInfo ? { eco: openingInfo.eco, name: openingInfo.name, ply: openingInfo.ply } : null,
      phases: phases,
      streaks: streaks,
      tiltZones: tiltZones,
      criticalMoments: criticalMoments,
      awards: {
        moveOfTheGame: bestMoveAward,
        biggestBlorn: biggestBlorn,
        sneakiestTrap: sneakiestTrap,
        chaosRating: chaosRating,
        playstyle: {
          w: pickPlaystyle("w"),
          b: pickPlaystyle("b")
        }
      }
    };
  }

  // ------------------------------------------------------------ Variant & Cache Helpers
  function supportsRecord(record) {
    if (!record || record.engineUnsupportedReason) return false;
    var variant = record.variant;
    return !variant || ["classic", "alternating-colors", "scp-096", "sufferfish", "stylefish", "courier", "chess960", "remorse"].includes(variant.slug) || variant.supported !== false;
  }
  function snapshotAnalysis(record) {
    var variant = record && record.variant;
    if (variantRules(record)) return false; // graded by its own engine
    return !!variant && (["alternating-colors", "scp-096"].includes(variant.slug) || variant.analysisMode === "standard-snapshot");
  }
  function unavailable(message) {
    var error = new Error(message); error.name = "AnalysisUnavailableError"; return error;
  }
  function analysisFen(record, ply) {
    var snapshot = record.boards && record.boards[ply], fen = snapshot && snapshot.fen;
    if (!fen) throw unavailable("This position has no saved board for ordinary chess analysis.");
    // Variant engines may append their own fields after the six ordinary ones.
    var fields = String(fen).trim().split(/\s+/).slice(0, 6), originalRights = fields[2], ep = fields[3];
    if (record.variant && record.variant.slug === "scp-096") {
      fields[0] = fields[0].replace(/\*/g, "1").replace(/[1-8]+/g, function (run) {
        return String(Array.from(run).reduce(function (sum, digit) { return sum + Number(digit); }, 0));
      });
    }
    try {
      fields[2] = fields[3] = "-";
      var parsed = parseBoard(fields.join(" ")), board = parsed.board;
      var rights = { K: ["e1", "K", "h1", "R"], Q: ["e1", "K", "a1", "R"], k: ["e8", "k", "h8", "r"], q: ["e8", "k", "a8", "r"] };
      fields[2] = Object.keys(rights).filter(function (right) {
        var required = rights[right];
        return String(originalRights).includes(right) && board[required[0]] === required[1] && board[required[2]] === required[3];
      }).join("") || "-";
      fields[3] = ep;
      try { parseBoard(fields.join(" ")); } catch (_) { fields[3] = "-"; }
      return parseBoard(fields.join(" ")).fen;
    } catch (error) { throw unavailable("Unavailable in ordinary chess: " + error.message); }
  }
  function positionCommand(record, ply, extra) {
    if (snapshotAnalysis(record)) return "position fen " + analysisFen(record, ply) + (extra && extra.length ? " moves " + extra.join(" ") : "");
    var moves = record.moves.slice(0, ply).concat(extra || []);
    var start = startFenOf(record);
    return (start ? "position fen " + start : "position startpos") + (moves.length ? " moves " + moves.join(" ") : "");
  }
  function historyKey(record, ply) {
    var key = (startFenOf(record) || START_FEN) + "|" + record.moves.slice(0, ply).join(" "), rules = variantRules(record);
    if (rules) key += "|rules:" + rules.slug;
    if (snapshotAnalysis(record)) {
      var snapshot = record.boards && record.boards[ply - 1] || {};
      key += "|standard-snapshot-v1|" + (snapshot.fen || "missing");
    }
    return key;
  }
  // Cache identity covers engine probes only; changing `style` or `targetElo`
  // NEVER invalidates cached grades and reclassifies synchronously via reclassifyMove/reclassifyGame.
  // `humanModel`: undefined accepts grades with or without human data (display callers); a model id
  // (or null) requires the grade to match what grading this record with that model would produce,
  // so Stockfish-only grades upgrade once Maia becomes available.
  function isValidGrade(grade, record, index, engine, specialMoves, movetime, humanModel) {
    var rules = variantRules(record);
    if (rules) { engine = engineForRecord(record); specialMoves = false; }
    return !!(grade && record && record.moves && index >= 0 && index < record.moves.length &&
      grade.version === VERSION && grade.model === "centipawn" && (grade.depth > 0 || grade.unavailable === true) &&
      grade.config && grade.config.model === "centipawn" && grade.config.movetime === gradeTime(movetime) &&
      grade.config.specialMoves === (specialMoves !== false) &&
      (grade.config.rules || null) === (rules ? rules.slug : null) && (!rules || grade.config.scale === rules.scale) &&
      grade.config.engine === engine && grade.historyKey === historyKey(record, index + 1) &&
      (humanModel === undefined || (grade.config.humanModel || null) === humanModelFor(record, humanModel)));
  }
  function abortError() { var error = new Error("Analysis cancelled"); error.name = "AbortError"; return error; }

  // ------------------------------------------------------------ Stockfish Worker Analyzer
  // Express a variant engine's scores in ordinary-chess centipawns (see RULES).
  // Its WDL assumes ordinary chess, so winning chances come from the score.
  function calibrate(info, rules) {
    info.alternatives.concat(info).forEach(function (line) {
      line.wdl = null;
      if (Number.isFinite(line.cp)) { line.engineCp = line.cp; line.cp = Math.round(line.cp * rules.scale); }
    });
    if (info.mate == null) info.scoreText = (info.cp >= 0 ? "+" : "") + (info.cp / 100).toFixed(2);
    return info;
  }
  function createAnalyzer(record) {
    var rules = variantRules(record);
    return new Analyzer(engineForRecord(record), { rules: rules && rules.slug });
  }
  // "+", "#" or nothing, for the position a move led to.
  function moveSuffix(pos, rules) {
    rules = rules || rulesFor(pos.rules);
    if (rules && !rules.checks) return "";
    // A courier wins on its own turn, so the opponent's last move is not a mate.
    return gameOver(pos) && !escaped(pos) && terminalWinner(pos, rules) ? "#" : pos.inCheck ? "+" : "";
  }
  // Courier: the side to move walks its courier off the board and wins, unless it
  // is already checkmated. Engine positions carry the answer, saved ones do not.
  function escaped(pos) {
    return !!pos.escaped || !!pos.board && pos.rules === "courier" && !(pos.inCheck && !pos.legal.length) && courierExit(pos);
  }
  function gameOver(pos) { return !pos.legal.length || pos.atomicResult === "draw" || escaped(pos); }
  // Who has won a position with no moves left; null for a draw.
  function terminalWinner(pos, rules) {
    var opponent = pos.turn === "w" ? "b" : "w";
    if (rules && rules.slug === "antichess") return pos.turn; // running out of moves (or pieces) wins
    if (rules && rules.explosions && (!findKing(pos.board, true) || !findKing(pos.board, false))) return findKing(pos.board, true) ? "w" : "b";
    if (rules && rules.couriers && escaped(pos)) return pos.turn;
    return pos.inCheck && !pos.legal.length ? opponent : null;
  }
  function Analyzer(workerFile, analyzerOptions) {
    var rules = rulesFor(analyzerOptions && analyzerOptions.rules);
    var self = this, worker = null, active = null, ready = null, castling960 = false, lastHashScope = null, disposed = false, generation = 0, queue = Promise.resolve();
    function assertActive(token) { if (disposed || token !== generation) throw abortError(); }
    function stopWorker(error) {
      if (active) active.reject(error || abortError());
      if (worker) worker.terminate();
      worker = null; ready = null; castling960 = false; lastHashScope = null;
    }
    // Switches the engine between ordinary and Chess960 castling when needed.
    function positionCommands(record, ply, extra) {
      var wanted = !rules && !snapshotAnalysis(record) && isChess960(record), command = positionCommand(record, ply, extra);
      if (wanted === castling960) return [command];
      castling960 = wanted;
      return ["setoption name UCI_Chess960 value " + wanted, command];
    }
    function request(commands, done, token, timeout) {
      assertActive(token);
      return new Promise(function (resolve, reject) {
        var lines = [], currentWorker = worker;
        var timer = setTimeout(function () { stopWorker(new Error("Engine timed out; try again")); }, timeout || 25000);
        function finish(error) {
          if (active !== item) return;
          clearTimeout(timer); active = null;
          if (error) reject(error); else resolve(lines);
        }
        var item = { reject: finish, line: function (line) {
          lines.push(line);
          if (line.indexOf("info string CRITICAL ERROR:") === 0) {
            var m = line.match(/Reason:\s*(.+)$/);
            stopWorker(unavailable(m ? m[1].trim() : "Stockfish rejected this position."));
            return;
          }
          if (done(line)) finish();
        } };
        active = item;
        try { commands.forEach(function (command) { currentWorker.postMessage(command); }); } catch (error) { finish(error); }
      });
    }
    function ensureReady(token) {
      assertActive(token);
      if (ready) return ready;
      worker = new Worker(workerFile);
      var created = worker;
      created.onmessage = function (event) {
        if (worker !== created || !active) return;
        String(event.data).split("\n").forEach(function (line) { if (active) active.line(line); });
      };
      created.onerror = function (event) { if (event.preventDefault) event.preventDefault(); if (worker === created) stopWorker(new Error("Engine failed to load: " + (event.message || "unknown error"))); };
      ready = (async function () {
        var hello = await request(["uci"], function (line) { return line === "uciok"; }, token, 15000);
        if (rules && !hello.some(function (line) { return /^id name /.test(line) && rules.engineId.test(line); }))
          throw new Error("The analysis engine does not play " + rules.title);
        await request(["setoption name UCI_LimitStrength value false", "setoption name Skill Level value 20", "setoption name UCI_ShowWDL value true", "isready"], function (line) { return line === "readyok"; }, token);
      }());
      return ready;
    }
    function run(operation) {
      var token = generation;
      var job = queue.then(async function () { assertActive(token); await ensureReady(token); assertActive(token); return operation(token); });
      queue = job.catch(function () {});
      return job;
    }
    async function position(record, ply, token, extra, timeout) {
      assertActive(token);
      var lines = await request(positionCommands(record, ply, extra).concat("d", "go perft 1", "isready"), function (line) { return line === "readyok"; }, token, timeout);
      var fen = "", check = false, legal = [], declared = null, guilt = { guilty: [], ready: [] };
      lines.forEach(function (line) {
        if (line.indexOf("Fen: ") === 0) fen = line.slice(5).trim();
        else if (line.indexOf("Checkers:") === 0) check = !!line.slice(9).trim();
        else if (/^Remorse (?:guilty|ready):/.test(line)) guilt[line.slice(8, line.indexOf(":"))] = line.slice(line.indexOf(":") + 1).trim().split(/\s+/).filter(Boolean);
        else if (/^Atomic result: /.test(line)) declared = line.slice(15).trim();
        else { var m = line.match(/^([a-h][1-8][a-h][1-8][qrbnk]?|[PNBRQ]@[a-h][1-8]): \d+$/); if (m) legal.push(m[1]); }
      });
      if (!fen) throw new Error("Engine did not return a position");
      var parsed = rules ? parseVariantBoard(fen) : parseBoard(fen);
      var pos = { fen: fen, board: parsed.board, turn: parsed.turn, castling: parsed.castling, ep: parsed.ep, legal: legal, inCheck: check };
      if (rules) Object.assign(pos, { rules: rules.slug, pocket: parsed.pocket });
      if (rules && rules.guilt) Object.assign(pos, guilt);
      if (rules && rules.couriers && escaped(pos)) { pos.escaped = true; pos.legal = []; } // the game is over
      if (declared) pos.atomicResult = declared;
      return pos;
    }
    async function recordPosition(record, ply, token, timeout) {
      if (snapshotAnalysis(record)) return position(record, ply, token, null, timeout);
      var cached = record.boards && record.boards[ply];
      if (cached && cached.fen && cached.legal) return ensureBoard(cached, rules) || cached;
      return position(record, ply, token, null, timeout);
    }
    async function evaluate(record, ply, options, token) {
      options = options || {}; assertActive(token);
      var pos = await recordPosition(record, ply, token, options.timeout);
      var startCheck = rules ? null : record.startFen ? stockfishSupportError(parseBoard(record.startFen, isChess960(record)).board) : null;
      var posCheck = rules ? null : stockfishSupportError(pos.board);
      if (startCheck || posCheck) throw unavailable(startCheck || posCheck);
      if (gameOver(pos)) {
        var winner = terminalWinner(pos, rules);
        return { cp: winner ? null : 0, mate: winner ? 0 : null, mateWinner: winner, wdl: winner === "w" ? [1000, 0, 0] : winner === "b" ? [0, 0, 1000] : [0, 1000, 0], depth: 0, pv: [], alternatives: [], scoreText: winner ? (pos.inCheck && winner !== pos.turn ? "Checkmate" : "Win") : "Draw" };
      }
      var timed = Number.isFinite(options.movetime), depth = options.depth || (timed ? null : 12);
      var forced = options.searchmoves ? [].concat(options.searchmoves) : null;
      if (forced && forced.some(function (move) { return !pos.legal.includes(move); })) throw new Error("Cannot evaluate an illegal move");
      var count = Math.min(options.multiPV || 2, forced ? forced.length : pos.legal.length);
      var limit = (timed ? "movetime " + Math.max(1, Math.floor(options.movetime)) : "") +
        (depth ? (timed ? " " : "") + "depth " + depth : "");
      var hashScope = (rules ? rules.slug : "stock") + "|" + (record.startFen || START_FEN) + "|" + (isChess960(record) ? 1 : 0);
      var shouldClear = options.clearHash === true || (!options.keepHash && lastHashScope !== null && lastHashScope !== hashScope);
      var commands = shouldClear ? ["setoption name Clear Hash"] : [];
      lastHashScope = hashScope;
      commands = commands.concat("setoption name MultiPV value " + count, positionCommands(record, ply),
        "go " + limit + (forced ? " searchmoves " + forced.join(" ") : ""));
      var onProgress = typeof options.onProgress === "function" ? options.onProgress : null;
      var depthLines = [];
      var lines = await request(commands, function (line) {
        if (onProgress && /^info depth\b/.test(line) && generation === token) {
          // The main line is reported at once; `complete` marks a report holding
          // every requested line, all from the same depth.
          var partial = null, nth = +(line.match(/\bmultipv (\d+)/) || [0, 1])[1];
          if (nth === 1) depthLines = [];
          depthLines.push(line);
          try {
            partial = parseInfo(nth === count ? depthLines : [line], pos.turn, nth === count ? count : 1);
            partial.complete = nth === count;
          } catch (_) {}
          if (partial) onProgress(rules ? calibrate(partial, rules) : partial);
        }
        return /^bestmove\b/.test(line);
      }, token,
        options.timeout || (timed ? options.movetime + 2000 : 120000));
      assertActive(token);
      var info = parseInfo(lines, pos.turn, count);
      if (!timed && info.depth < depth) throw new Error("Search stopped before the requested depth");
      return rules ? calibrate(info, rules) : info;
    }

    this.position = function (fen, moves) { return run(function (token) { return position({ startFen: fen, moves: moves || [] }, (moves || []).length, token); }); };
    this.recordPosition = function (record, ply) { return run(function (token) { return recordPosition(record, ply, token); }); };
    this.replay = function (text) {
      var parsed;
      try {
        parsed = parsePgn(text);
        if (!(parsed.variant === "chess960" && !rules) && parsed.variant !== (rules ? rules.slug : null)) fail("PGN variant does not match the analysis engine");
      } catch (error) { return Promise.reject(error); }
      return run(async function (token) {
        var record = { startFen: parsed.startFen, moves: [], san: [], boards: [], headers: parsed.headers, result: parsed.result, variationCount: parsed.variationCount };
        if (rules) record.variant = { slug: rules.slug, title: rules.title, path: "/variants/" + rules.slug + "/", supported: true };
        else if (parsed.variant === "chess960") record.variant = { slug: "chess960", title: "Chess960", path: "/variants/chess960/", supported: true, chess960: true };
        var suffixes = !rules || rules.checks;
        record.boards.push(await position(record, 0, token));
        for (var i = 0; i < parsed.tokens.length; i++) {
          assertActive(token);
          var pos = record.boards[i], wanted = normalizeSan(parsed.tokens[i]).replace(/^@/, "P@");
          var candidates = pos.legal.filter(function (move) { return normalizeSan(sanCore(pos, move)) === wanted; });
          if (candidates.length !== 1) fail((candidates.length ? "Ambiguous" : "Illegal") + " SAN: " + parsed.tokens[i], i + 1);
          record.moves.push(candidates[0]);
          var next = await position(record, i + 1, token);
          var suffix = moveSuffix(next, rules);
          if (suffixes && /#/.test(parsed.tokens[i]) && suffix !== "#") fail("Checkmate suffix does not match position", i + 1);
          if (suffixes && /\+/.test(parsed.tokens[i]) && !next.inCheck) fail("Check suffix does not match position", i + 1);
          record.san.push(sanCore(pos, candidates[0]) + suffix);
          record.boards.push(next);
        }
        return record;
      });
    };
    this.evaluate = function (record, ply, options) { return run(function (token) { return evaluate(record, ply, options, token); }); };

    this.grade = function (record, index, options) {
      options = options || {};
      var originalRecord = record, originalIndex = index;
      var style = normalizeStyle(options.style);
      var targetElo = normalizeTargetElo(options.targetElo);
      var specialEnabled = !rules && options.specialMoves !== false;
      // One place for the settings a cached grade must match.
      var identity = { model: "centipawn", movetime: gradeTime(options.movetime), specialMoves: specialEnabled, engine: workerFile, version: VERSION };
      if (rules) { identity.rules = rules.slug; identity.scale = rules.scale; }
      var moveMeta = options.moveMeta || null;
      // Optional human model ({ model, predict(positions) }); standard-chess records only.
      var maia = options.maia && typeof options.maia.predict === "function" && options.maia.model &&
        maiaSupportsRecord(originalRecord) ? options.maia : null;

      return run(async function (token) {
        var budget = gradeTime(options.movetime), scale = budget / GRADE_TIME_MS;
        var started = now(), deadline = started + budget;
        var pos = await recordPosition(record, index, token, budget + 200), move = record.moves[index];
        if (!pos.legal.includes(move)) {
          if (snapshotAnalysis(record)) throw unavailable("The recorded move is unavailable in ordinary chess when custom rules are ignored.");
          throw new Error("No legal move at requested index");
        }
        // Without special-move probes, a variant grade can spend more on the search itself.
        var rootShare = !rules ? 800 : pos.legal.length === 1 ? 300 : 1250, playedShare = rules ? 650 : 550;
        var prevPos = originalIndex > 0 ? posFromRecord(originalRecord, originalIndex - 1) : null;
        var prevMove = originalIndex > 0 ? originalRecord.moves[originalIndex - 1] : null;
        if (snapshotAnalysis(record)) {
          record = { startFen: pos.fen, moves: [move], boards: [pos] }; index = 0;
        }
        async function search(ply, quota, settings) {
          var remaining = Math.floor(deadline - now());
          if (remaining < 15) return null;
          return evaluate(record, ply, Object.assign({}, settings, { movetime: Math.min(Math.floor(quota), remaining), timeout: remaining + 200 }), token);
        }

        // 0. Maia 3 runs in its own worker on the before/after positions while Stockfish searches.
        var maiaPromise = null;
        if (maia) {
          var maiaAfter = null;
          try { maiaAfter = stepPosition(pos, move); } catch (_) { maiaAfter = null; }
          var maiaPositions = [pos].concat(maiaAfter && maiaAfter.legal.length ? [maiaAfter] : []);
          maiaPromise = Promise.resolve().then(function () { return maia.predict(maiaPositions); })
            .then(function (out) { return Array.isArray(out) && out[0] ? out : null; }, function () { return null; });
        }

        // 1. Main root search (preserves exact 800 * scale budget scaling).
        var root = await search(index, rootShare * scale, { multiPV: 2 });
        if (!root) throw new Error("Analysis budget expired before the position was evaluated");
        var best = root, played = root.alternatives.find(function (line) { return line.pv[0] === move; });
        if (!played) {
          best = await search(index, playedShare * scale, { multiPV: 2, searchmoves: [root.pv[0], move], keepHash: true });
          if (!best) throw new Error("Analysis budget expired before the played move was evaluated");
          played = best.alternatives.find(function (line) { return line.pv[0] === move; });
        }
        if (!played) throw new Error("Engine did not evaluate the played move");

        var raw = { best: best, played: played, root: root };
        var provisional = classify({ best: best, played: played, side: pos.turn, specialMoves: false, rules: rules && rules.slug });
        var afterPos = await recordPosition(record, index + 1, token, Math.max(1, deadline - now()) + 200);
        var mateEvidence = null, difficulty = {}, opponent = pos.turn === "w" ? "b" : "w";
        var maiaOut = maiaPromise ? await maiaPromise : null, maiaProbed = {};
        assertActive(token);

        // 2. After-position probes: MultiPV >= 2 (unless short-mate confirmation needs focused MultiPV 1)
        // plus shallow/medium difficulty & trap probes.
        var checkShortMate = worsensShortMate(best, played, pos.turn);
        if (provisional.objectiveLabel !== "Best" && afterPos.legal.length && (!rules || checkShortMate)) {
          var replyMpv = checkShortMate ? 1 : Math.min(2, afterPos.legal.length);
          var deep = await search(index + 1, 280 * scale, { multiPV: replyMpv });
          if (deep) {
            raw.afterDeep = deep;
            raw.afterReply1 = deep.alternatives[0] || deep;
            raw.afterReply2 = deep.alternatives[1] || null;
          }
          if (deep && checkShortMate) {
            raw.mateConfirmation = deep;
            if (deep.mateWinner === opponent && Number.isFinite(deep.mate)) {
              mateEvidence = { winner: opponent, distance: Math.abs(deep.mate),
                depth: deep.depth, bestDepth: best.depth, confirmed: true };
            }
          }
          if (deep && !rules && options.difficulty !== false) {
            var shallow = await search(index + 1, 25, { depth: 4, multiPV: 1, clearHash: true });
            var medium = await search(index + 1, 45, { depth: 7, multiPV: 1, clearHash: true });
            if (shallow && medium && deep.depth > medium.depth && medium.depth >= shallow.depth) {
              var unseen = centipawnLoss(deep, shallow, afterPos.turn);
              var mediumGap = centipawnLoss(deep, medium, afterPos.turn);
              var same = shallow.pv[0] === deep.pv[0] && medium.pv[0] === deep.pv[0];
              var recognized = same && moverScore(shallow, afterPos.turn) >= 200 && moverScore(medium, afterPos.turn) >= 200;
              var hiddenMate = deep.mateWinner === afterPos.turn && shallow.mateWinner !== afterPos.turn && !recognized;
              var stable = unseen != null && Math.abs(unseen) < 25 || deep.mateWinner === shallow.mateWinner && deep.mate === shallow.mate || recognized;
              var natural = naturalness(afterPos, deep.pv[0]);
              if (hiddenMate && medium.mateWinner !== afterPos.turn || unseen > 150 && mediumGap > 60) difficulty.discoverability = "very-hard";
              else if (hiddenMate || unseen > 60 || mediumGap > 40) difficulty.discoverability = "hard";
              else difficulty.discoverability = same && stable ? "very-easy" : "normal";
              difficulty.naturalness = natural.category;
              if (natural.quiet && difficulty.discoverability === "very-hard") difficulty.naturalness = "unnatural";
              difficulty.delayed = difficulty.discoverability !== "very-easy" && delayedPayoff(afterPos, deep.pv);
              difficulty.immediate = natural.obvious || deep.mate != null && Math.abs(deep.mate) === 1 && natural.check;
              if (difficulty.immediate && natural.check && deep.mate != null) difficulty.naturalness = "very-natural";
              difficulty.evidence = { shallowDepth: shallow.depth, mediumDepth: medium.depth, deepDepth: deep.depth, shallowReply: shallow.pv[0], mediumReply: medium.pv[0], deepReply: deep.pv[0], unseenGain: unseen, mediumGap: mediumGap, natural: natural };
              raw.probes = { shallow: shallow, medium: medium, deep: deep };

              // If shallow reply differs from both reply #1 and #2, probe it quickly to evaluate trap bait loss.
              // (Replaced by Maia-guided probes of the replies humans actually play when the model ran.)
              if (!maiaOut && specialEnabled && shallow.pv[0] && shallow.pv[0] !== deep.pv[0] &&
                  (!raw.afterReply2 || shallow.pv[0] !== raw.afterReply2.pv[0]) &&
                  (deadline - now()) > 120) {
                var baitProbe = await search(index + 1, Math.min(90 * scale, 120), { searchmoves: [shallow.pv[0]], multiPV: 1, keepHash: true });
                if (baitProbe) raw.probes.shallowReplyEval = { move: shallow.pv[0], eval: baitProbe };
              }
            } else if (shallow) {
              raw.probes = { shallow: shallow, medium: medium || null, deep: deep };
            }
          }
          // Maia-guided verification: Stockfish evaluates the 1-2 likeliest human replies it hasn't already scored.
          if (deep && maiaOut && maiaOut[1] && specialEnabled) {
            var known = [raw.afterReply1 && raw.afterReply1.pv[0], raw.afterReply2 && raw.afterReply2.pv[0]].filter(Boolean);
            var humanReplies = maiaProbeCandidates(maiaOut[1], known);
            for (var hi = 0; hi < humanReplies.length; hi++) {
              if (deadline - now() <= 120 || !afterPos.legal.includes(humanReplies[hi])) break;
              var humanProbe = await search(index + 1, Math.min(110 * scale, 120), { searchmoves: [humanReplies[hi]], multiPV: 1, keepHash: true });
              if (humanProbe) maiaProbed[humanReplies[hi]] = compactEval(humanProbe);
            }
          }
        }
        if (maiaOut) raw.maia = buildMaiaPayload(maia.model, maiaOut, pos, afterPos, move, best.pv[0], raw, maiaProbed, pos.turn);

        // 3. Special-move verification probes (Oracle shallow probe, Underpromotion =q probe, Sacrifice acceptances).
        var specialEvidence = null;
        var alternative = root.alternatives.find(function (line) { return line.pv[0] !== move; });
        var rootPlayed = root.alternatives.find(function (line) { return line.pv[0] === move; });
        var matBal = material(pos.board, pos.turn);

        if (specialEnabled && pos.legal.length > 1) {
          var evData = { materialBalance: matBal };
          var hasSpecialData = false;

          // 3a. Root shallow probe for Oracle / Galaxy Brain (when move is Best and budget allows).
          if (provisional.objectiveLabel === "Best" && rootPlayed && best.depth > 6 && (deadline - now()) > 100) {
            var shRoot = await search(index, 30, { depth: 5, multiPV: 2 });
            if (shRoot && shRoot.depth < best.depth) {
              var shPlayed = shRoot.alternatives.find(function (l) { return l.pv[0] === move; });
              if (!shPlayed && (deadline - now()) > 60) {
                var shCheck = await search(index, 30, { depth: 5, multiPV: 2, searchmoves: [shRoot.pv[0], move] });
                if (shCheck) {
                  shRoot = shCheck;
                  shPlayed = shCheck.alternatives.find(function (l) { return l.pv[0] === move; });
                }
              }
              if (shPlayed) {
                raw.rootShallow = { best: shRoot, played: shPlayed, depth: shRoot.depth };
                var shLoss = centipawnLoss(shRoot, shPlayed, pos.turn);
                var shQLoss = blendedQualityLoss(shRoot, shPlayed, pos.turn);
                if (shQLoss != null && shQLoss >= 150) {
                  evData.oracle = {
                    shallowBest: shRoot.pv[0],
                    shallowBestCp: shRoot.cp,
                    shallowPlayedCp: shPlayed.cp,
                    shallowLossCp: shLoss,
                    shallowQualityLossCp: shQLoss,
                    shallowDepth: shRoot.depth
                  };
                  hasSpecialData = true;
                }
              }
            }
          }

          // 3b. Underpromotion probe: compare against =q.
          if (["Best", "Excellent"].includes(provisional.objectiveLabel) && move.length === 5 && /[nrb]/i.test(move[4])) {
            var queenMove = move.slice(0, 4) + "q";
            if (pos.legal.includes(queenMove) && (deadline - now()) > 100) {
              var qProbe = await search(index, Math.min(140 * scale, 180), { searchmoves: [queenMove], multiPV: 1, keepHash: true });
              if (qProbe) {
                var pScore = moverScore(played, pos.turn), qScore = moverScore(qProbe, pos.turn);
                var betterThanQ = (pScore === Infinity && qScore !== Infinity) ||
                  (pScore === Infinity && qScore === Infinity && Math.abs(played.mate) < Math.abs(qProbe.mate)) ||
                  (Number.isFinite(pScore) && Number.isFinite(qScore) && pScore - qScore >= 100);
                evData.underpromotion = { promo: move[4], queenEval: qProbe, playedEval: played, betterThanQueen: betterThanQ };
                hasSpecialData = true;
              }
            }
          }

          // 3c. Only-move & delayed payoff evidence.
          if (rootPlayed && ["Best", "Excellent"].includes(provisional.objectiveLabel)) {
            var vb = moverScore(best, pos.turn), vp = moverScore(played, pos.turn);
            var altScore = alternative ? moverScore(alternative, pos.turn) : null;
            if (alternative && vb != null && altScore != null) {
              evData.onlyMove = { gap: vb - altScore, vb: vb, altScore: altScore };
            }
            if (delayedPayoff(pos, best.pv)) {
              evData.delayedPayoff = true;
              hasSpecialData = true;
            }

            // 3d. Sacrifice acceptance verification (Brilliant when matBal <= 500, Flex/Style Points when matBal > 500).
            var checkSac = !pos.inCheck && vb >= -50 && (matBal <= 500 || vb >= 200);
            var accepts = checkSac ? afterPos.legal.filter(function (reply) {
              var square = reply.slice(2, 4), offered = afterPos.board[square];
              return offered && white(offered) === (pos.turn === "w") && VALUE[offered.toUpperCase()] >= 300 &&
                (square === move.slice(2, 4) || !attacked(pos.board, square, pos.turn === "b"));
            }) : [];
            if (accepts.length) {
              var accepted = [];
              var perCapMax = matBal <= 500 ? 400 * scale : 200 * scale;
              for (var ai = 0; ai < accepts.length; ai++) {
                var reply = accepts[ai];
                var quota = Math.min(perCapMax, Math.floor((deadline - now()) / (accepts.length - ai)));
                var acceptance = await search(index + 1, quota, { searchmoves: reply, multiPV: 1 });
                if (!acceptance) break;
                var compensation = moverScore(acceptance, pos.turn);
                var afterCapture = await position(record, index + 1, token, [reply], Math.max(1, deadline - now()) + 200);
                var offeredDeficit = material(afterCapture.board, pos.turn) - matBal;
                var recaptureDeficit = afterCapture.legal.reduce(function (change, candidate) {
                  if (candidate.slice(2, 4) !== reply.slice(2, 4)) return change;
                  return Math.max(change, material(applyBoard(afterCapture.board, candidate), pos.turn) - matBal);
                }, offeredDeficit);
                var response = acceptance.pv[1], returned = response ? applyBoard(afterCapture.board, response) : afterCapture.board;
                var deficit = returned ? material(returned, pos.turn) - matBal : 0;
                accepted.push({
                  reply: reply,
                  scoreCp: Number.isFinite(compensation) ? compensation : null,
                  mateWinner: acceptance.mateWinner || null,
                  offeredMaterialChange: offeredDeficit,
                  recaptureMaterialChange: recaptureDeficit,
                  materialChange: deficit,
                  depth: acceptance.depth
                });
              }
              if (accepted.length === accepts.length) {
                evData.verifiedDepth = best.depth;
                evData.acceptances = accepted;
                hasSpecialData = true;
              }
            }
          }

          // 3e. Blorn material offer check (pure JS, 0ms).
          var provIdx = LABELS.indexOf(provisional.objectiveLabel);
          if (provIdx >= 5 && !pos.inCheck) {
            var matOffer = detectMaterialOffer(pos, afterPos, move, pos.turn);
            if (matOffer) {
              evData.materialOffer = matOffer;
              hasSpecialData = true;
            }
          }

          if (hasSpecialData || evData.onlyMove) specialEvidence = evData;
        }

        var book = getOpeningBook();
        var opening = book && !rules && !snapshotAnalysis(originalRecord)
          ? book.lookup(originalRecord.moves.slice(0, originalIndex + 1), originalRecord.startFen)
          : null;

        var result = classify({
          best: best,
          played: played,
          side: pos.turn,
          difficulty: difficulty,
          mateEvidence: mateEvidence,
          specialEvidence: specialEvidence,
          raw: raw,
          pos: pos,
          afterPos: afterPos,
          prevPos: prevPos,
          prevMove: prevMove,
          move: move,
          bestMove: best.pv[0],
          record: originalRecord,
          index: originalIndex,
          legalMoveCount: pos.legal.length,
          moveMeta: moveMeta,
          opening: opening,
          rules: rules && rules.slug,
          style: style,
          targetElo: targetElo,
          specialMoves: specialEnabled
        });

        return Object.assign(result, {
          bestMove: best.pv[0],
          playedMove: move,
          pv: best.pv,
          depth: Math.min(best.depth, played.depth),
          elapsedMs: Math.round(now() - started),
          raw: raw,
          side: pos.turn,
          legalMoveCount: pos.legal.length,
          analysisLegalMoves: pos.legal.slice(),
          beforeFen: pos.fen,
          specialEvidence: specialEvidence,
          moveMeta: moveMeta,
          historyKey: historyKey(originalRecord, originalIndex + 1),
          config: Object.assign(identity, { humanModel: raw.maia ? maia.model : null }),
          configKey: VERSION + "|movetime=" + budget + "|specialMoves=" + specialEnabled + (rules ? "|rules=" + rules.slug + "@" + rules.scale : "") + "|engine=" + workerFile +
            (raw.maia ? "|human=" + maia.model : "")
        });
      }).catch(function (error) {
        if (error.name !== "AnalysisUnavailableError") throw error;
        return { unavailable: true, reason: error.message, version: VERSION, model: "centipawn", depth: 0,
          historyKey: historyKey(originalRecord, originalIndex + 1),
          config: Object.assign(identity, { humanModel: maia ? maia.model : null }) };
      });
    };
    this.cancel = function () { generation++; stopWorker(abortError()); queue = Promise.resolve(); };
    this.dispose = function () { disposed = true; self.cancel(); };
  }

  return {
    VERSION: VERSION,
    START_FEN: START_FEN,
    STYLES: STYLES,
    TARGET_ELOS: TARGET_ELOS,
    GRADE_META: GRADE_META,
    GRADE_GUIDE: GRADE_GUIDE,
    ALL_LABELS: ALL_LABELS,
    parsePgn: parsePgn,
    parseBoard: parseBoard,
    boardToFen: boardToFen,
    positionFromFen: positionFromFen,
    stockfishSupportError: stockfishSupportError,
    stepPosition: stepPosition,
    classify: classify,
    reclassifyMove: reclassifyMove,
    reclassifyGame: reclassifyGame,
    gameInsights: gameInsights,
    objectiveLabel: objectiveLabel,
    centipawnLoss: centipawnLoss,
    expectedScore: expectedScore,
    parseInfo: parseInfo,
    historyKey: historyKey,
    isValidGrade: isValidGrade,
    humanModelFor: humanModelFor,
    maiaSupportsRecord: maiaSupportsRecord,
    MAIA_BUCKETS: MAIA_BUCKETS.slice(),
    buildMaiaPayload: buildMaiaPayload,
    humanTrapStats: humanTrapStats,
    attacked: attacked,
    applyBoard: applyBoard,
    generateLegalMoves: generateLegalMoves,
    naturalness: naturalness,
    delayedPayoff: delayedPayoff,
    material: material,
    moverScore: moverScore,
    blendedQualityLoss: blendedQualityLoss,
    whiteNumericEval: whiteNumericEval,
    detectMaterialOffer: detectMaterialOffer,
    detectZwischenzug: detectZwischenzug,
    detectDesperado: detectDesperado,
    detectStalemateTrap: detectStalemateTrap,
    detectBotezGambit: detectBotezGambit,
    detectMouseSlip: detectMouseSlip,
    threatensMateIn1: threatensMateIn1,
    sanCore: sanCore,
    formatSan: formatSan,
    materialSummary: materialSummary,
    performanceSummary: performanceSummary,
    supportsRecord: supportsRecord,
    snapshotAnalysis: snapshotAnalysis,
    analysisFen: analysisFen,
    Analyzer: Analyzer,
    createAnalyzer: createAnalyzer,
    engineForRecord: engineForRecord,
    variantRules: variantRules,
    startFenOf: startFenOf,
    courierStart: courierStart,
    guiltAfter: guiltAfter,
    gameOver: gameOver,
    rulesFor: rulesFor,
    isChess960: isChess960,
    moveSuffix: moveSuffix,
    chess960Start: chess960Start,
    startOf: startOf,
    pocketOf: pocketOf,
    isDrop: isDrop
  };
}));
