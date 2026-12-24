/* LLM Chess effects: one quiet visual and one soft tone per hallucination.
   Everything is drawn on a layer beside the board, so redraws of the board
   never restart an effect. Reduced motion keeps only a short fade. */
(function () {
  "use strict";

  var FILES = "abcdefgh";
  var reduceMotion = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  var VIOLET = "#bb9af7", CYAN = "#7dcfff", GOLD = "#e0af68", GREEN = "#9ece6a", RED = "#f7768e", PALE = "#c0caf5";

  // shape: where and how it is drawn; tone: [start Hz, end Hz, seconds, wave]
  var FX = {
    air:    { shape: "puff",   color: PALE,   tone: [660, 990, 0.18, "sine"] },
    self:   { shape: "implode", color: RED,   tone: [440, 220, 0.2, "triangle"] },
    castle: { shape: "ring",   color: GOLD,   tone: [330, 495, 0.22, "triangle"] },
    hop:    { shape: "arc",    color: GREEN,  tone: [520, 780, 0.14, "sine"] },
    fig:    { shape: "spark",  color: GOLD,   tone: [880, 1320, 0.12, "triangle"] },
    diag:   { shape: "slash",  color: CYAN,   tone: [600, 400, 0.14, "triangle"] },
    knook:  { shape: "arc",    color: VIOLET, tone: [392, 588, 0.16, "triangle"] },
    xray:   { shape: "beam",   color: CYAN,   tone: [1200, 300, 0.24, "sine"] },
    pass:   { shape: "board",  color: PALE,   tone: [300, 300, 0.25, "sine"] },
    demote: { shape: "fall",   color: VIOLET, tone: [520, 260, 0.22, "sine"] },
    jet:    { shape: "trail",  color: CYAN,   tone: [300, 900, 0.3, "sine"] },
    drop:   { shape: "land",   color: PALE,   tone: [880, 440, 0.16, "sine"] },
    shift:  { shape: "ring",   color: VIOLET, tone: [440, 660, 0.2, "triangle"] },
    evolve: { shape: "rise",   color: GOLD,   tone: [440, 880, 0.32, "sine"] },
    reborn: { shape: "rise",   color: VIOLET, tone: [220, 660, 0.4, "sine"] },
    swap:   { shape: "spin",   color: RED,    tone: [494, 370, 0.26, "triangle"] },
    rook:   { shape: "land",   color: GOLD,   tone: [262, 392, 0.24, "triangle"] }
  };

  var layer = null;
  function getLayer(boardEl) {
    if (layer && layer.isConnected) return layer;
    layer = document.createElement("div");
    layer.className = "llm-fx";
    layer.setAttribute("aria-hidden", "true");
    boardEl.parentElement.appendChild(layer);
    return layer;
  }
  function fit(boardEl) {
    var l = getLayer(boardEl);
    l.style.left = boardEl.offsetLeft + "px";
    l.style.top = boardEl.offsetTop + "px";
    l.style.width = boardEl.offsetWidth + "px";
    l.style.height = boardEl.offsetHeight + "px";
    return l;
  }
  function center(sq, flipped) { // in eighths of the board
    var f = FILES.indexOf(sq[0]), r = Number(sq[1]);
    var x = flipped ? 7 - f : f, y = flipped ? r - 1 : 8 - r;
    return { x: x + 0.5, y: y + 0.5 };
  }
  function el(l, cls, color) {
    var e = document.createElement("div");
    e.className = "llm-fx-" + cls;
    e.style.setProperty("--fx", color);
    l.appendChild(e);
    return e;
  }
  function at(e, p, size) {
    e.style.left = (p.x / 8 * 100) + "%";
    e.style.top = (p.y / 8 * 100) + "%";
    e.style.width = e.style.height = (size / 8 * 100) + "%";
  }
  function run(e, frames, ms, delay) {
    var a = e.animate(frames, { duration: ms, delay: delay || 0, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)", fill: "both" });
    // Drop the layer once idle: its pixel size would outlive a resize.
    a.onfinish = a.oncancel = function () {
      var l = e.parentElement;
      e.remove();
      if (l && !l.childElementCount) l.remove();
    };
    return a;
  }
  function line(l, a, b, color, cls) {
    var e = el(l, cls, color);
    var dx = b.x - a.x, dy = b.y - a.y;
    e.style.left = (a.x / 8 * 100) + "%";
    e.style.top = (a.y / 8 * 100) + "%";
    e.style.width = (Math.hypot(dx, dy) / 8 * 100) + "%";
    e.style.transform = "rotate(" + Math.atan2(dy, dx) + "rad)";
    return e;
  }

  // Squares involved in a move, as written in llm-rules.js.
  function squares(move) {
    if (/^[A-Z]@/.test(move)) return { to: move.slice(2, 4) };
    if (move === "0000") return {};
    return { from: move.slice(0, 2), to: move.slice(2, 4) };
  }

  function show(kind, move, boardEl, flipped) {
    var fx = FX[kind];
    if (!fx || !boardEl || !boardEl.parentElement || typeof Element.prototype.animate !== "function") return;
    var l = fit(boardEl), sq = squares(move), color = fx.color;
    var to = sq.to && center(sq.to, flipped), from = sq.from && sq.from !== sq.to && center(sq.from, flipped);
    var e;
    if (reduceMotion || fx.shape === "board") {
      e = el(l, "wash", color);
      if (to && fx.shape !== "board") at(e, to, 1);
      else e.classList.add("whole");
      run(e, [{ opacity: 0 }, { opacity: 0.45, offset: 0.3 }, { opacity: 0 }], reduceMotion ? 500 : 900);
      return;
    }
    switch (fx.shape) {
      case "puff":
        e = el(l, "puff", color); at(e, to, 1.1);
        run(e, [{ opacity: 0.7, transform: "translate(-50%,-50%) scale(0.4)" }, { opacity: 0, transform: "translate(-50%,-50%) scale(1.25)" }], 650);
        break;
      case "implode":
        e = el(l, "ring", color); at(e, to, 1.2);
        run(e, [{ opacity: 0, transform: "translate(-50%,-50%) scale(1.3) rotate(0deg)" }, { opacity: 0.8, offset: 0.35 }, { opacity: 0, transform: "translate(-50%,-50%) scale(0.3) rotate(120deg)" }], 600);
        break;
      case "ring":
        e = el(l, "ring", color); at(e, to, 0.9);
        run(e, [{ opacity: 0.85, transform: "translate(-50%,-50%) scale(0.5)" }, { opacity: 0, transform: "translate(-50%,-50%) scale(1.4)" }], 700);
        break;
      case "spark":
        e = el(l, "spark", color); at(e, to, 0.8);
        run(e, [{ opacity: 0, transform: "translate(-50%,-50%) scale(0.3) rotate(0deg)" }, { opacity: 0.9, offset: 0.3 }, { opacity: 0, transform: "translate(-50%,-50%) scale(1.1) rotate(45deg)" }], 650);
        break;
      case "slash":
        e = el(l, "slash", color); at(e, to, 1);
        run(e, [{ opacity: 0, transform: "translate(-50%,-50%) rotate(-45deg) scaleX(0)" }, { opacity: 0.9, offset: 0.4, transform: "translate(-50%,-50%) rotate(-45deg) scaleX(1)" }, { opacity: 0, transform: "translate(-50%,-50%) rotate(-45deg) scaleX(1)" }], 550);
        break;
      case "arc":
        if (from) {
          e = el(l, "dot", color); at(e, from, 0.22);
          var mid = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 0.6 };
          run(e, [
            { opacity: 0.9, left: from.x / 8 * 100 + "%", top: from.y / 8 * 100 + "%" },
            { left: mid.x / 8 * 100 + "%", top: mid.y / 8 * 100 + "%", offset: 0.5 },
            { opacity: 0, left: to.x / 8 * 100 + "%", top: to.y / 8 * 100 + "%" }
          ], 420);
        }
        e = el(l, "ring", color); at(e, to, 0.7);
        run(e, [{ opacity: 0.8, transform: "translate(-50%,-50%) scale(0.6)" }, { opacity: 0, transform: "translate(-50%,-50%) scale(1.2)" }], 500, from ? 300 : 0);
        break;
      case "beam":
      case "trail":
        if (from) {
          e = line(l, from, to, color, fx.shape);
          run(e, [{ opacity: 0, clipPath: "inset(0 100% 0 0)" }, { opacity: 0.9, clipPath: "inset(0 0 0 0)", offset: 0.4 }, { opacity: 0, clipPath: "inset(0 0 0 100%)" }], fx.shape === "beam" ? 500 : 800);
        }
        e = el(l, "ring", color); at(e, to, 0.8);
        run(e, [{ opacity: 0.8, transform: "translate(-50%,-50%) scale(0.5)" }, { opacity: 0, transform: "translate(-50%,-50%) scale(1.3)" }], 600, from ? 250 : 0);
        break;
      case "fall":
        e = el(l, "chevron", color); at(e, to, 0.6);
        run(e, [{ opacity: 0, transform: "translate(-50%,-90%)" }, { opacity: 0.85, offset: 0.4 }, { opacity: 0, transform: "translate(-50%,-10%)" }], 650);
        break;
      case "land":
        e = el(l, "shadow", color); at(e, to, 1);
        run(e, [{ opacity: 0, transform: "translate(-50%,-50%) scale(1.5)" }, { opacity: 0.6, transform: "translate(-50%,-50%) scale(0.7)", offset: 0.6 }, { opacity: 0, transform: "translate(-50%,-50%) scale(1)" }], 650);
        break;
      case "rise":
        e = el(l, "column", color); at(e, to, 1);
        run(e, [{ opacity: 0, transform: "translate(-50%,-50%) scaleY(0.2)" }, { opacity: 0.6, transform: "translate(-50%,-50%) scaleY(1)", offset: 0.4 }, { opacity: 0, transform: "translate(-50%,-70%) scaleY(1.1)" }], 900);
        break;
      case "spin":
        e = el(l, "half", color); at(e, to, 0.95);
        run(e, [{ opacity: 0, transform: "translate(-50%,-50%) rotate(0deg)" }, { opacity: 0.7, offset: 0.3 }, { opacity: 0, transform: "translate(-50%,-50%) rotate(180deg)" }], 700);
        break;
    }
  }

  // ---- Sound: a single soft tone, synthesized, sharing the page's sound switch.
  var ctx = null;
  function soundOn() {
    try { return localStorage.getItem("sharpfish-sound") !== "0"; } catch (_) { return true; }
  }
  function tone(kind) {
    var fx = FX[kind];
    if (!fx || !soundOn()) return;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      ctx = ctx || new AC();
      if (ctx.state === "suspended") ctx.resume();
      var t = ctx.currentTime, osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = fx.tone[3];
      osc.frequency.setValueAtTime(fx.tone[0], t);
      osc.frequency.exponentialRampToValueAtTime(fx.tone[1], t + fx.tone[2]);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.07, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + fx.tone[2] + 0.12);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + fx.tone[2] + 0.15);
    } catch (_) { /* audio is optional */ }
  }

  window.LLMFX = { show: show, tone: tone };
}());
