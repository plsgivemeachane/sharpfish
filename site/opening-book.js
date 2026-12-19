/* Sharpfish compact ECO opening book. Dependency-free browser/Node UMD module. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SFOpeningBook = api;
}(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  var MAX_PLY = 16;

  // Compact ECO repertoire: ~165 mainlines, sidelines, gambits and opening traps (up to 16 plies).
  var RAW_LINES = [
    // --- Ply 1–2 roots ---
    ["B00", "King's Pawn Opening", "e2e4"],
    ["A40", "Queen's Pawn Opening", "d2d4"],
    ["A10", "English Opening", "c2c4"],
    ["A04", "Reti Opening", "g1f3"],
    ["A02", "Bird's Opening", "f2f4"],
    ["A01", "Larsen's Opening", "b2b3"],
    ["A00", "Polish Opening", "b2b4"],
    ["A00", "King's Fianchetto Opening", "g2g3"],
    ["A00", "Van't Kruijs Opening", "e2e3"],
    ["A00", "Dunst Opening", "b1c3"],

    // --- A00–A39 Flank openings ---
    ["A02", "Bird's Opening: From's Gambit", "f2f4 e7e5 f4e5 d7d6 e5d6 f8d6"],
    ["A03", "Bird's Opening: Dutch Variation", "f2f4 d7d5 g1f3 g8f6 e2e3 g7g6"],
    ["A01", "Larsen's Opening: Modern Variation", "b2b3 e7e5 c1b2 b8c6 e2e3 g8f6 f1b5"],
    ["A05", "Reti Opening: King's Indian Attack", "g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1 e8g8"],
    ["A06", "Reti Opening: Tennison Gambit", "g1f3 d7d5 e2e4 d5e4 f3g5"],
    ["A09", "Reti Opening: Advance Variation", "g1f3 d7d5 c2c4 d5d4"],
    ["A09", "Reti Opening: Accepted", "g1f3 d7d5 c2c4 d5c4"],
    ["A10", "English Opening: Anglo-Dutch", "c2c4 f7f5 b1c3 g8f6 g2g3"],
    ["A13", "English Opening: Agincourt Defense", "c2c4 e7e6 g1f3 d7d5 g2g3 g8f6 f1g2"],
    ["A15", "English Opening: Anglo-Indian", "c2c4 g8f6 b1c3 e7e6 g1f3 f8b4"],
    ["A16", "English Opening: Anglo-Grunfeld", "c2c4 g8f6 b1c3 d7d5 c4d5 f6d5"],
    ["A20", "English Opening: Reversed Sicilian", "c2c4 e7e5"],
    ["A21", "English Opening: Kramnik-Shirov Counterattack", "c2c4 e7e5 b1c3 f8b4"],
    ["A22", "English Opening: Bremen System", "c2c4 e7e5 b1c3 g8f6 g2g3"],
    ["A25", "English Opening: Sicilian Reversed Closed", "c2c4 e7e5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7"],
    ["A28", "English Opening: Four Knights", "c2c4 e7e5 b1c3 g8f6 g1f3 b8c6"],
    ["A29", "English Opening: Four Knights Fianchetto", "c2c4 e7e5 b1c3 g8f6 g1f3 b8c6 g2g3 f8b4 f1g2 e8g8 e1g1"],
    ["A30", "English Opening: Symmetrical", "c2c4 c7c5"],
    ["A34", "English Opening: Symmetrical Three Knights", "c2c4 c7c5 b1c3 b8c6 g1f3 g8f6 d2d4 c5d4 f3d4"],
    ["A36", "English Opening: Ultra-Symmetrical", "c2c4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7"],

    // --- A40–A99 Queen's Pawn sidelines, Benoni, Dutch ---
    ["A40", "Englund Gambit", "d2d4 e7e5 d4e5 b8c6 g1f3 d8e7"],
    ["A41", "Old Indian Defense", "d2d4 d7d6 c2c4 e7e5 g1f3 b8d7"],
    ["A43", "Old Benoni Defense", "d2d4 c7c5 d4d5 e7e5 e2e4 d7d6"],
    ["A45", "Indian Defense", "d2d4 g8f6"],
    ["A50", "Indian Defense: Normal", "d2d4 g8f6 c2c4"],
    ["E00", "Indian Defense: Queen's Pawn", "d2d4 g8f6 c2c4 e7e6"],
    ["A45", "Trompowsky Attack", "d2d4 g8f6 c1g5"],
    ["A45", "Trompowsky Attack: Classical", "d2d4 g8f6 c1g5 f6e4 g5f4 d7d5"],
    ["A46", "Torre Attack", "d2d4 g8f6 g1f3 e7e6 c1g5"],
    ["A48", "London System", "d2d4 g8f6 g1f3 g7g6 c1f4 f8g7 e2e3 e8g8"],
    ["A52", "Budapest Gambit", "d2d4 g8f6 c2c4 e7e5 d4e5 f6g4"],
    ["A52", "Budapest Gambit: Adler Variation", "d2d4 g8f6 c2c4 e7e5 d4e5 f6g4 g1f3 b8c6 c1f4 f8b4"],
    ["A53", "Old Indian Defense: Main Line", "d2d4 g8f6 c2c4 d7d6 b1c3 b8d7 e2e4 e7e5"],
    ["A57", "Benko Gambit", "d2d4 g8f6 c2c4 c7c5 d4d5 b7b5 c4b5 a7a6"],
    ["A58", "Benko Gambit: Accepted", "d2d4 g8f6 c2c4 c7c5 d4d5 b7b5 c4b5 a7a6 b5a6 c8a6 b1c3"],
    ["A60", "Benoni Defense: Modern", "d2d4 g8f6 c2c4 c7c5 d4d5 e7e6 b1c3 e6d5 c4d5 d7d6"],
    ["A65", "Benoni Defense: Modern Main Line", "d2d4 g8f6 c2c4 c7c5 d4d5 e7e6 b1c3 e6d5 c4d5 d7d6 e2e4 g7g6 f1d3 f8g7"],
    ["A70", "Benoni Defense: Classical", "d2d4 g8f6 c2c4 c7c5 d4d5 e7e6 b1c3 e6d5 c4d5 d7d6 e2e4 g7g6 g1f3 f8g7 f1e2"],
    ["A80", "Dutch Defense", "d2d4 f7f5"],
    ["A80", "Dutch Defense: Staunton Gambit", "d2d4 f7f5 e2e4 f5e4 b1c3 g8f6 c1g5"],
    ["A87", "Dutch Defense: Leningrad", "d2d4 f7f5 g2g3 g8f6 f1g2 g7g6 g1f3 f8g7 e1g1 e8g8 c2c4 d7d6"],
    ["A90", "Dutch Defense: Stonewall", "d2d4 f7f5 g2g3 g8f6 f1g2 e7e6 g1f3 d7d5 e1g1 f8d6 c2c4 c7c6"],
    ["A96", "Dutch Defense: Classical", "d2d4 f7f5 g2g3 g8f6 f1g2 e7e6 g1f3 f8e7 e1g1 e8g8 c2c4 d7d6"],

    // --- B00–B19 Semi-open e4 defenses ---
    ["B00", "Nimzowitsch Defense", "e2e4 b8c6 d2d4 d7d5"],
    ["B00", "Owen's Defense", "e2e4 b7b6 d2d4 c8b7 f1d3"],
    ["B01", "Scandinavian Defense", "e2e4 d7d5 e4d5"],
    ["B01", "Scandinavian Defense: Mieses-Kotrc", "e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6 g1f3"],
    ["B01", "Scandinavian Defense: Modern", "e2e4 d7d5 e4d5 g8f6 d2d4 f6d5 g1f3"],
    ["B01", "Scandinavian Defense: Gubinsky-Melts", "e2e4 d7d5 e4d5 d8d5 b1c3 d5d6 d2d4 g8f6"],
    ["B02", "Alekhine's Defense", "e2e4 g8f6 e4e5 f6d5"],
    ["B03", "Alekhine's Defense: Four Pawns Attack", "e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 c2c4 d5b6 f2f4"],
    ["B04", "Alekhine's Defense: Modern", "e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 g1f3 c8g4 f1e2"],
    ["B06", "Modern Defense", "e2e4 g7g6 d2d4 f8g7 b1c3 d7d6"],
    ["B07", "Pirc Defense", "e2e4 d7d6 d2d4 g8f6 b1c3 g7g6"],
    ["B08", "Pirc Defense: Classical", "e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 g1f3 f8g7 f1e2 e8g8 e1g1"],
    ["B09", "Pirc Defense: Austrian Attack", "e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 f2f4 f8g7 g1f3 e8g8"],
    ["B10", "Caro-Kann Defense", "e2e4 c7c6"],
    ["B10", "Caro-Kann Defense: Two Knights", "e2e4 c7c6 b1c3 d7d5 g1f3 c8g4 h2h3 g4f3 d1f3"],
    ["B12", "Caro-Kann Defense: Advance", "e2e4 c7c6 d2d4 d7d5 e4e5 c8f5"],
    ["B12", "Caro-Kann Defense: Short Variation", "e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6 f1e2 c6c5"],
    ["B12", "Caro-Kann Defense: Fantasy", "e2e4 c7c6 d2d4 d7d5 f2f3"],
    ["B13", "Caro-Kann Defense: Exchange", "e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 f1d3 b8c6 c2c3"],
    ["B14", "Caro-Kann Defense: Panov Attack", "e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 c2c4 g8f6 b1c3 e7e6"],
    ["B15", "Caro-Kann Defense: Tartakower", "e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 g8f6 e4f6 e7f6"],
    ["B17", "Caro-Kann Defense: Karpov Variation", "e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 b8d7"],
    ["B18", "Caro-Kann Defense: Classical", "e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5 e4g3 f5g6 h2h4 h7h6"],

    // --- B20–B99 Sicilian Defense ---
    ["B20", "Sicilian Defense", "e2e4 c7c5"],
    ["B21", "Sicilian Defense: Smith-Morra Gambit", "e2e4 c7c5 d2d4 c5d4 c2c3 d4c3 b1c3"],
    ["B22", "Sicilian Defense: Alapin", "e2e4 c7c5 c2c3 g8f6 e4e5 f6d5 d2d4 c5d4"],
    ["B22", "Sicilian Defense: Alapin d5", "e2e4 c7c5 c2c3 d7d5 e4d5 d8d5 d2d4 g8f6 g1f3"],
    ["B23", "Sicilian Defense: Closed", "e2e4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7 d2d3 d7d6"],
    ["B23", "Sicilian Defense: Grand Prix Attack", "e2e4 c7c5 b1c3 b8c6 f2f4 g7g6 g1f3 f8g7 f1b5"],
    ["B27", "Sicilian Defense: Hyperaccelerated Dragon", "e2e4 c7c5 g1f3 g7g6 d2d4 c5d4 f3d4 f8g7"],
    ["B30", "Sicilian Defense: Old Sicilian", "e2e4 c7c5 g1f3 b8c6"],
    ["B30", "Sicilian Defense: Rossolimo", "e2e4 c7c5 g1f3 b8c6 f1b5 g7g6 e1g1 f8g7"],
    ["B32", "Sicilian Defense: Kalashnikov", "e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 e7e5 d4b5 d7d6"],
    ["B33", "Sicilian Defense: Sveshnikov", "e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e5 d4b5 d7d6 c1g5 a7a6"],
    ["B35", "Sicilian Defense: Accelerated Dragon", "e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g7g6 b1c3 f8g7 c1e3 g8f6 f1c4"],
    ["B40", "Sicilian Defense: French Variation", "e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4"],
    ["B42", "Sicilian Defense: Kan", "e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 a7a6 f1d3"],
    ["B45", "Sicilian Defense: Four Knights", "e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 g8f6 b1c3 b8c6"],
    ["B48", "Sicilian Defense: Taimanov", "e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6 b1c3 d8c7 c1e3 a7a6"],
    ["B50", "Sicilian Defense: Modern", "e2e4 c7c5 g1f3 d7d6"],
    ["B50", "Sicilian Defense: Open", "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3"],
    ["B51", "Sicilian Defense: Moscow", "e2e4 c7c5 g1f3 d7d6 f1b5 c8d7 b5d7 d8d7"],
    ["B56", "Sicilian Defense: Classical", "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 b8c6"],
    ["B60", "Sicilian Defense: Richter-Rauzer", "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 b8c6 c1g5 e7e6"],
    ["B70", "Sicilian Defense: Dragon", "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6"],
    ["B76", "Sicilian Defense: Dragon Yugoslav Attack", "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6 c1e3 f8g7 f2f3 e8g8 d1d2 b8c6"],
    ["B80", "Sicilian Defense: Scheveningen", "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e6"],
    ["B81", "Sicilian Defense: Keres Attack", "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e6 g2g4"],
    ["B90", "Sicilian Defense: Najdorf", "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6"],
    ["B90", "Sicilian Defense: Najdorf English Attack", "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 c1e3 e7e5 d4b3 c8e6 f2f3"],
    ["B92", "Sicilian Defense: Najdorf Opocensky", "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 f1e2 e7e5 d4b3 f8e7"],
    ["B96", "Sicilian Defense: Najdorf Poisoned Pawn", "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 c1g5 e7e6 f2f4 d8b6"],

    // --- C00–C19 French Defense ---
    ["C00", "French Defense", "e2e4 e7e6 d2d4 d7d5"],
    ["C01", "French Defense: Exchange", "e2e4 e7e6 d2d4 d7d5 e4d5 e6d5 g1f3 g8f6 f1d3"],
    ["C02", "French Defense: Advance", "e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6 g1f3 d8b6"],
    ["C03", "French Defense: Tarrasch", "e2e4 e7e6 d2d4 d7d5 b1d2"],
    ["C05", "French Defense: Tarrasch Closed", "e2e4 e7e6 d2d4 d7d5 b1d2 g8f6 e4e5 f6d7 f1d3 c7c5 c2c3"],
    ["C07", "French Defense: Tarrasch Open", "e2e4 e7e6 d2d4 d7d5 b1d2 c7c5 e4d5 d8d5 g1f3 c5d4"],
    ["C10", "French Defense: Rubinstein", "e2e4 e7e6 d2d4 d7d5 b1c3 d5e4 c3e4 b8d7 g1f3 g8f6"],
    ["C11", "French Defense: Classical", "e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 e4e5 f6d7 f2f4 c7c5 g1f3"],
    ["C13", "French Defense: Classical Burn", "e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 c1g5 d5e4 c3e4 f8e7"],
    ["C15", "French Defense: Winawer", "e2e4 e7e6 d2d4 d7d5 b1c3 f8b4"],
    ["C18", "French Defense: Winawer Main Line", "e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5 c7c5 a2a3 b4c3 b2c3 g8e7"],

    // --- C20–C59 Open e4 e5 games & traps ---
    ["C20", "King's Pawn Game", "e2e4 e7e5"],
    ["C20", "Wayward Queen Attack", "e2e4 e7e5 d1h5 b8c6 f1c4 g7g6 h5f3 g8f6"],
    ["C21", "Center Game", "e2e4 e7e5 d2d4 e5d4 d1d4 b8c6 d4e3"],
    ["C21", "Danish Gambit", "e2e4 e7e5 d2d4 e5d4 c2c3 d4c3 f1c4 c3b2 c1b2"],
    ["C23", "Bishop's Opening", "e2e4 e7e5 f1c4 g8f6 d2d3"],
    ["C25", "Vienna Game", "e2e4 e7e5 b1c3"],
    ["C26", "Vienna Game: Falkbeer", "e2e4 e7e5 b1c3 g8f6 f1c4 f6e4 d1h5 e4d6"],
    ["C29", "Vienna Gambit", "e2e4 e7e5 b1c3 g8f6 f2f4 d7d5 f4e5 f6e4"],
    ["C30", "King's Gambit", "e2e4 e7e5 f2f4"],
    ["C30", "King's Gambit Declined: Classical", "e2e4 e7e5 f2f4 f8c5 g1f3 d7d6"],
    ["C31", "King's Gambit Declined: Falkbeer Countergambit", "e2e4 e7e5 f2f4 d7d5 e4d5 e5e4"],
    ["C33", "King's Gambit Accepted: Bishop's Gambit", "e2e4 e7e5 f2f4 e5f4 f1c4"],
    ["C36", "King's Gambit Accepted: Modern", "e2e4 e7e5 f2f4 e5f4 g1f3 d7d5 e4d5 g8f6"],
    ["C37", "King's Gambit Accepted: Muzio", "e2e4 e7e5 f2f4 e5f4 g1f3 g7g5 f1c4 g5g4 e1g1"],
    ["C40", "Elephant Gambit", "e2e4 e7e5 g1f3 d7d5 e4d5"],
    ["C40", "Latvian Gambit", "e2e4 e7e5 g1f3 f7f5 f3e5 d8f6"],
    ["C41", "Philidor Defense", "e2e4 e7e5 g1f3 d7d6 d2d4"],
    ["C41", "Philidor Defense: Hanham", "e2e4 e7e5 g1f3 d7d6 d2d4 b8d7 f1c4 c7c6"],
    ["C42", "Petrov's Defense", "e2e4 e7e5 g1f3 g8f6"],
    ["C42", "Petrov's Defense: Classical", "e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4 d2d4 d6d5 f1d3"],
    ["C42", "Petrov's Defense: Stafford Gambit", "e2e4 e7e5 g1f3 g8f6 f3e5 b8c6 e5c6 d7c6"],
    ["C43", "Petrov's Defense: Steinitz Attack", "e2e4 e7e5 g1f3 g8f6 d2d4 f6e4 f1d3 d7d5"],
    ["C44", "King's Knight Opening", "e2e4 e7e5 g1f3 b8c6"],
    ["C44", "Ponziani Opening", "e2e4 e7e5 g1f3 b8c6 c2c3 g8f6 d2d4"],
    ["C44", "Scotch Gambit", "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f1c4"],
    ["C45", "Scotch Game", "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4"],
    ["C45", "Scotch Game: Classical", "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 f8c5 c1e3 d8f6 c2c3"],
    ["C45", "Scotch Game: Schmidt", "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 d4c6 b7c6 e4e5"],
    ["C46", "Three Knights Opening", "e2e4 e7e5 g1f3 b8c6 b1c3 g7g6"],
    ["C47", "Four Knights Game: Scotch", "e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 d2d4 e5d4 f3d4 f8b4"],
    ["C48", "Four Knights Game: Spanish", "e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1b5 f8b4 e1g1 e8g8"],
    ["C49", "Four Knights Game: Symmetrical", "e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1b5 f8b4 e1g1 e8g8 d2d3 d7d6"],
    ["C50", "Italian Game", "e2e4 e7e5 g1f3 b8c6 f1c4"],
    ["C50", "Italian Game: Giuoco Piano", "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5"],
    ["C50", "Italian Game: Hungarian Defense", "e2e4 e7e5 g1f3 b8c6 f1c4 f8e7 d2d4 d7d6"],
    ["C50", "Italian Game: Blackburne Shilling Gambit", "e2e4 e7e5 g1f3 b8c6 f1c4 c6d4 f3e5 d8g5"],
    ["C51", "Italian Game: Evans Gambit", "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b2b4 c5b4 c2c3 b4a5 d2d4"],
    ["C53", "Italian Game: Giuoco Piano", "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d4 e5d4 c3d4 c5b4"],
    ["C54", "Italian Game: Giuoco Pianissimo", "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6 e1g1 a7a6"],
    ["C55", "Italian Game: Two Knights Defense", "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6"],
    ["C57", "Italian Game: Fried Liver Attack", "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 f6d5 g5f7 e8f7 d1f3"],
    ["C57", "Italian Game: Traxler Counterattack", "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 f8c5"],
    ["C58", "Italian Game: Polerio Defense", "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 c6a5 c4b5 c7c6 d5c6 b7c6"],

    // --- C60–C99 Ruy Lopez ---
    ["C60", "Ruy Lopez", "e2e4 e7e5 g1f3 b8c6 f1b5"],
    ["C62", "Ruy Lopez: Steinitz Defense", "e2e4 e7e5 g1f3 b8c6 f1b5 d7d6 d2d4 c8d7"],
    ["C63", "Ruy Lopez: Schliemann Defense", "e2e4 e7e5 g1f3 b8c6 f1b5 f7f5 b1c3 f5e4 c3e4"],
    ["C64", "Ruy Lopez: Classical", "e2e4 e7e5 g1f3 b8c6 f1b5 f8c5 c2c3 g8f6 e1g1"],
    ["C65", "Ruy Lopez: Berlin Defense", "e2e4 e7e5 g1f3 b8c6 f1b5 g8f6"],
    ["C67", "Ruy Lopez: Berlin Endgame", "e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f6e4 d2d4 e4d6 b5c6 d7c6 d4e5 d6f5 d1d8 e8d8"],
    ["C68", "Ruy Lopez: Exchange Variation", "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6 d7c6 e1g1"],
    ["C70", "Ruy Lopez: Morphy Defense", "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4"],
    ["C77", "Ruy Lopez: Anderssen Variation", "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 d2d3"],
    ["C78", "Ruy Lopez: Arkhangelsk", "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 b7b5 a4b3 c8b7"],
    ["C80", "Ruy Lopez: Open", "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f6e4 d2d4 b7b5 a4b3 d7d5 d4e5 c8e6"],
    ["C84", "Ruy Lopez: Closed", "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7"],
    ["C88", "Ruy Lopez: Closed Anti-Marshall", "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 e8g8 a2a4"],
    ["C89", "Ruy Lopez: Marshall Attack", "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 e8g8 c2c3 d7d5"],
    ["C92", "Ruy Lopez: Closed Zaitsev/Main", "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8"],

    // --- D00–D69 Queen's Pawn, London, Queen's Gambit, Slav ---
    ["D00", "Queen's Pawn Game", "d2d4 d7d5"],
    ["D00", "Jobava London System", "d2d4 d7d5 b1c3 g8f6 c1f4"],
    ["D00", "Blackmar-Diemer Gambit", "d2d4 d7d5 e2e4 d5e4 b1c3 g8f6 f2f3"],
    ["D01", "Richter-Veresov Attack", "d2d4 d7d5 b1c3 g8f6 c1g5"],
    ["D02", "London System", "d2d4 d7d5 c1f4 g8f6 e2e3 c7c5 c2c3 b8c6"],
    ["D02", "London System: Classical", "d2d4 d7d5 g1f3 g8f6 c1f4 e7e6 e2e3 f8d6"],
    ["D05", "Colle System", "d2d4 d7d5 g1f3 g8f6 e2e3 e7e6 f1d3 c7c5 c2c3"],
    ["D06", "Queen's Gambit", "d2d4 d7d5 c2c4"],
    ["D07", "Queen's Gambit Declined: Chigorin", "d2d4 d7d5 c2c4 b8c6 b1c3 g8f6 g1f3 c8g4"],
    ["D08", "Albin Countergambit", "d2d4 d7d5 c2c4 e7e5 d4e5 d5d4"],
    ["D10", "Slav Defense", "d2d4 d7d5 c2c4 c7c6"],
    ["D11", "Slav Defense: Modern", "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 e2e3 c8f5"],
    ["D12", "Slav Defense: Quiet Variation", "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 e2e3 c8f5 b1c3 e7e6"],
    ["D13", "Slav Defense: Exchange", "d2d4 d7d5 c2c4 c7c6 c4d5 c6d5 b1c3 g8f6 g1f3 b8c6 c1f4"],
    ["D15", "Slav Defense: Three Knights", "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4 a2a4 c8f5"],
    ["D20", "Queen's Gambit Accepted", "d2d4 d7d5 c2c4 d5c4"],
    ["D24", "Queen's Gambit Accepted: Classical", "d2d4 d7d5 c2c4 d5c4 g1f3 g8f6 b1c3 a7a6 e2e4"],
    ["D27", "Queen's Gambit Accepted: Main Line", "d2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6 f1c4 c7c5 e1g1 a7a6"],
    ["D30", "Queen's Gambit Declined", "d2d4 d7d5 c2c4 e7e6"],
    ["D35", "Queen's Gambit Declined: Normal", "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6"],
    ["D31", "Queen's Gambit Declined: Semi-Slav", "d2d4 d7d5 c2c4 e7e6 b1c3 c7c6"],
    ["D32", "Tarrasch Defense", "d2d4 d7d5 c2c4 e7e6 b1c3 c7c5 c4d5 e6d5 g1f3 b8c6"],
    ["D35", "Queen's Gambit Declined: Exchange", "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c4d5 e6d5 c1g5 f8e7 e2e3"],
    ["D37", "Queen's Gambit Declined: Harrwitz", "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 g1f3 f8e7 c1f4"],
    ["D38", "Queen's Gambit Declined: Ragozin", "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 g1f3 f8b4"],
    ["D39", "Queen's Gambit Declined: Vienna", "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 g1f3 d5c4 e2e4 f8b4"],
    ["D43", "Semi-Slav Defense", "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 e7e6"],
    ["D45", "Semi-Slav Defense: Main Line", "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 e7e6 e2e3 b8d7 d1c2"],
    ["D46", "Semi-Slav Defense: Meran", "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 e7e6 e2e3 b8d7 f1d3 d5c4 d3c4 b7b5"],
    ["D52", "Queen's Gambit Declined: Cambridge Springs", "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 b8d7 e2e3 c7c6 g1f3 d8a5"],
    ["D53", "Queen's Gambit Declined: Orthodox", "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3"],
    ["D56", "Queen's Gambit Declined: Lasker Defense", "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 h7h6 g5h4 e8g8 g1f3 f6e4"],
    ["D58", "Queen's Gambit Declined: Tartakower", "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 h7h6 g5h4 e8g8 g1f3 b7b6"],

    // --- D70–D99 Grunfeld Defense ---
    ["D80", "Grunfeld Defense", "d2d4 g8f6 c2c4 g7g6 b1c3 d7d5"],
    ["D85", "Grunfeld Defense: Exchange", "d2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5 f6d5 e2e4 d5c3 b2c3 f8g7"],
    ["D90", "Grunfeld Defense: Three Knights", "d2d4 g8f6 c2c4 g7g6 b1c3 d7d5 g1f3 f8g7"],
    ["D97", "Grunfeld Defense: Russian System", "d2d4 g8f6 c2c4 g7g6 b1c3 d7d5 g1f3 f8g7 d1b3 d5c4 b3c4 e8g8 e2e4"],

    // --- E00–E99 Indian Defenses & Catalan ---
    ["E00", "Catalan Opening", "d2d4 g8f6 c2c4 e7e6 g2g3 d7d5 f1g2"],
    ["E04", "Catalan Opening: Open", "d2d4 g8f6 c2c4 e7e6 g2g3 d7d5 f1g2 d5c4 g1f3"],
    ["E06", "Catalan Opening: Closed", "d2d4 g8f6 c2c4 e7e6 g2g3 d7d5 f1g2 f8e7 g1f3 e8g8 e1g1"],
    ["E11", "Bogo-Indian Defense", "d2d4 g8f6 c2c4 e7e6 g1f3 f8b4 c1d2"],
    ["E12", "Queen's Indian Defense", "d2d4 g8f6 c2c4 e7e6 g1f3 b7b6"],
    ["E15", "Queen's Indian Defense: Fianchetto", "d2d4 g8f6 c2c4 e7e6 g1f3 b7b6 g2g3 c8a6 b2b3"],
    ["E20", "Nimzo-Indian Defense", "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4"],
    ["E24", "Nimzo-Indian Defense: Samisch", "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 a2a3 b4c3 b2c3"],
    ["E32", "Nimzo-Indian Defense: Classical", "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 d1c2 e8g8 a2a3 b4c3 c2c3"],
    ["E41", "Nimzo-Indian Defense: Hubner", "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 c7c5 f1d3 b8c6 g1f3 b4c3"],
    ["E46", "Nimzo-Indian Defense: Rubinstein", "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 e8g8 g1e2 d7d5"],
    ["E54", "Nimzo-Indian Defense: Gligoric", "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 e8g8 f1d3 d7d5 g1f3 c7c5 e1g1"],
    ["E60", "King's Indian Defense", "d2d4 g8f6 c2c4 g7g6"],
    ["E61", "King's Indian Defense: Main", "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7"],
    ["E62", "King's Indian Defense: Fianchetto", "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 g1f3 d7d6 g2g3 e8g8 f1g2"],
    ["E70", "King's Indian Defense: Normal", "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6"],
    ["E73", "King's Indian Defense: Averbakh", "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 f1e2 e8g8 c1g5"],
    ["E76", "King's Indian Defense: Four Pawns Attack", "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 f2f4 e8g8 g1f3 c7c5"],
    ["E80", "King's Indian Defense: Samisch", "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 f2f3 e8g8 c1e3"],
    ["E90", "King's Indian Defense: Classical", "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8 f1e2 e7e5"],
    ["E97", "King's Indian Defense: Mar del Plata", "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8 f1e2 e7e5 e1g1 b8c6 d4d5 c6e7"]
  ];

  // Minimal board stepper for transposition hashing (startpos only).
  function createStartState() {
    var b = {};
    var back = "rnbqkbnr";
    var files = "abcdefgh";
    for (var i = 0; i < 8; i++) {
      b[files[i] + "8"] = back[i];
      b[files[i] + "7"] = "p";
      b[files[i] + "2"] = "P";
      b[files[i] + "1"] = back[i].toUpperCase();
    }
    return { board: b, turn: "w", castling: "KQkq", ep: "-" };
  }

  function stepState(st, move) {
    if (!move || move.length < 4) return null;
    var from = move.slice(0, 2), to = move.slice(2, 4), promo = move[4];
    var b = st.board, piece = b[from];
    if (!piece) return null;
    var isW = piece === piece.toUpperCase();
    if ((st.turn === "w") !== isW) return null;
    var type = piece.toUpperCase();
    var nb = Object.assign({}, b);
    delete nb[from];
    // En passant capture
    if (type === "P" && from[0] !== to[0] && !b[to]) {
      delete nb[to[0] + from[1]];
    }
    nb[to] = promo ? (isW ? promo.toUpperCase() : promo.toLowerCase()) : piece;
    // Castling rook move
    if (type === "K" && Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2) {
      var rf = (to[0] === "g" ? "h" : "a") + from[1];
      var rt = (to[0] === "g" ? "f" : "d") + from[1];
      nb[rt] = nb[rf];
      delete nb[rf];
    }
    // Update castling rights
    var c = st.castling;
    if (c !== "-") {
      if (from === "e1" || to === "e1") c = c.replace(/[KQ]/g, "");
      if (from === "h1" || to === "h1") c = c.replace("K", "");
      if (from === "a1" || to === "a1") c = c.replace("Q", "");
      if (from === "e8" || to === "e8") c = c.replace(/[kq]/g, "");
      if (from === "h8" || to === "h8") c = c.replace("k", "");
      if (from === "a8" || to === "a8") c = c.replace("q", "");
      if (!c) c = "-";
    }
    var ep = "-";
    if (type === "P" && Math.abs(+to[1] - +from[1]) === 2) {
      ep = from[0] + (isW ? "3" : "6");
    }
    return { board: nb, turn: isW ? "b" : "w", castling: c, ep: ep };
  }

  function stateKey(st) {
    var b = st.board, files = "abcdefgh", out = "";
    for (var r = 8; r >= 1; r--) {
      var empty = 0;
      for (var f = 0; f < 8; f++) {
        var p = b[files[f] + r];
        if (p) { if (empty) { out += empty; empty = 0; } out += p; }
        else empty++;
      }
      if (empty) out += empty;
      if (r > 1) out += "/";
    }
    return out + " " + st.turn + " " + st.castling;
  }

  // Build exact-sequence index and transposition position index.
  var seqMap = Object.create(null);
  var posMap = Object.create(null);

  var sortedLines = RAW_LINES.map(function (row) {
    return { eco: row[0], name: row[1], moves: row[2].trim().split(/\s+/) };
  }).sort(function (a, b) { return a.moves.length - b.moves.length; });

  sortedLines.forEach(function (entry) {
    var st = createStartState();
    var prefix = [];
    for (var i = 0; i < entry.moves.length; i++) {
      var mv = entry.moves[i];
      st = stepState(st, mv);
      if (!st) break;
      prefix.push(mv);
      var key = prefix.join(" ");
      var isEnd = i === entry.moves.length - 1;
      var info = { eco: entry.eco, name: entry.name, ply: i + 1 };
      if (isEnd || !seqMap[key]) seqMap[key] = info;
      var pKey = stateKey(st) + "|" + (i + 1);
      if (isEnd || !posMap[pKey]) posMap[pKey] = info;
    }
  });

  function isStandardStart(startFen) {
    if (!startFen) return true;
    return String(startFen).trim().split(/\s+/).slice(0, 4).join(" ") ===
      START_FEN.split(" ").slice(0, 4).join(" ");
  }

  function lookup(movesUci, startFen) {
    if (!Array.isArray(movesUci) || !movesUci.length || movesUci.length > MAX_PLY) return null;
    if (!isStandardStart(startFen)) return null;
    var key = movesUci.join(" ");
    var hit = seqMap[key];
    if (hit) return { eco: hit.eco, name: hit.name, inBook: true };
    var st = createStartState();
    for (var i = 0; i < movesUci.length; i++) {
      st = stepState(st, movesUci[i]);
      if (!st) return null;
    }
    hit = posMap[stateKey(st) + "|" + movesUci.length];
    return hit ? { eco: hit.eco, name: hit.name, inBook: true } : null;
  }

  function identify(movesUci, startFen) {
    if (!Array.isArray(movesUci) || !movesUci.length || !isStandardStart(startFen)) return null;
    var limit = Math.min(movesUci.length, MAX_PLY);
    var best = null;
    for (var ply = 1; ply <= limit; ply++) {
      var hit = lookup(movesUci.slice(0, ply), startFen);
      if (hit) best = { eco: hit.eco, name: hit.name, ply: ply, inBook: true };
    }
    return best;
  }

  return {
    MAX_PLY: MAX_PLY,
    LINE_COUNT: RAW_LINES.length,
    lookup: lookup,
    identify: identify
  };
}));
