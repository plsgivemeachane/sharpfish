"use strict";

// Ratings, titles and avatars beside the player names on the analysis board.
//
// Each comes from, in order:
//   1. a value the user set with the edit button (kept per saved game),
//   2. the PGN tags ([WhiteElo], [WhiteTitle], [WhiteAvatar] / [WhiteImage]),
//   3. for Chess.com games, the player's public Chess.com profile (avatar and title),
// and otherwise the plain colored dot.
(function () {
  var TITLES = ["GM", "IM", "FM", "CM", "NM", "WGM", "WIM", "WFM", "WCM", "WNM", "LM"];
  var OVERRIDES_KEY = "sharpfish.playerMeta";
  var PROFILE_PREFIX = "sharpfish.chesscom.";
  var PROFILE_TTL = 7 * 24 * 3600 * 1000;
  var MISS_TTL = 24 * 3600 * 1000;
  // Names the site writes itself; they are not real accounts.
  var PLACEHOLDER_NAMES = /^(white|black|you|friend|\?|stockfish.*)$/i;
  var pending = {};

  function storage(key, value) {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem(key) || "null");
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) { return null; }
  }

  function recordKey(rec) { return rec && rec.id ? String(rec.id) : "scratch"; }

  function overridesFor(rec) {
    var all = storage(OVERRIDES_KEY) || {};
    return all[recordKey(rec)] || {};
  }

  function setOverride(rec, color, value) {
    var all = storage(OVERRIDES_KEY) || {}, key = recordKey(rec);
    var entry = all[key] || {};
    if (value && (value.elo || value.title)) entry[color] = value;
    else delete entry[color];
    if (Object.keys(entry).length) all[key] = entry;
    else delete all[key];
    storage(OVERRIDES_KEY, all);
  }

  function validElo(value) {
    var n = Number(String(value == null ? "" : value).trim());
    return Number.isInteger(n) && n >= 100 && n <= 3500 ? n : null;
  }
  function validTitle(value) {
    var t = String(value || "").trim().toUpperCase();
    return TITLES.indexOf(t) >= 0 ? t : null;
  }
  function validImage(value) {
    try {
      var url = new URL(String(value || "").trim());
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
    } catch (_) { return null; }
  }

  function isChessCom(headers) {
    return /(^|[./])chess\.com(\/|$)/i.test(String(headers.Site || "")) ||
      /(^|[./])chess\.com(\/|$)/i.test(String(headers.Link || ""));
  }

  // The declared PGN/user values for one side, without network lookups.
  function declared(rec, color) {
    var headers = rec && rec.headers || {};
    var side = color === "w" ? "White" : "Black";
    var override = overridesFor(rec)[color] || {};
    return {
      name: headers[side] || "",
      elo: validElo(override.elo) || validElo(headers[side + "Elo"]),
      title: validTitle(override.title) || validTitle(headers[side + "Title"]),
      image: validImage(headers[side + "Avatar"]) || validImage(headers[side + "Image"]),
      chessCom: isChessCom(headers)
    };
  }

  // Public Chess.com profile, cached in localStorage (misses too, for a day).
  function chessComProfile(name) {
    var user = String(name || "").trim().toLowerCase();
    if (!/^[a-z0-9_-]{3,25}$/.test(user) || PLACEHOLDER_NAMES.test(user)) return Promise.resolve(null);
    var cached = storage(PROFILE_PREFIX + user);
    if (cached && Date.now() - cached.at < (cached.miss ? MISS_TTL : PROFILE_TTL)) {
      return Promise.resolve(cached.miss ? null : cached);
    }
    if (pending[user]) return pending[user];
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = controller && setTimeout(function () { controller.abort(); }, 6000);
    pending[user] = fetch("https://api.chess.com/pub/player/" + encodeURIComponent(user), {
      credentials: "omit", referrerPolicy: "no-referrer", signal: controller ? controller.signal : undefined
    }).then(function (response) {
      if (response.status === 404) return { miss: true };
      if (!response.ok) throw new Error("Chess.com " + response.status);
      return response.json().then(function (data) {
        return { avatar: validImage(data.avatar), title: validTitle(data.title) };
      });
    }).then(function (profile) {
      profile.at = Date.now();
      storage(PROFILE_PREFIX + user, profile);
      return profile.miss ? null : profile;
    }, function () {
      // Network or CORS failure: keep the default look and retry on a later visit.
      return null;
    }).finally(function () {
      if (timer) clearTimeout(timer);
      delete pending[user];
    });
    return pending[user];
  }

  function child(tag, className, before) {
    var el = tag.querySelector("." + className);
    if (!el) {
      el = document.createElement(className === "tag-edit" ? "button" : className === "tag-avatar" ? "img" : "span");
      el.className = className;
      if (before) tag.insertBefore(el, before);
      else tag.appendChild(el);
    }
    return el;
  }

  function setAvatar(tag, url) {
    var dot = tag.querySelector(".tag-side");
    var img = tag.querySelector(".tag-avatar");
    if (!url) {
      if (img) img.remove();
      if (dot) dot.hidden = false;
      return;
    }
    if (img && img.dataset.src === url) return;
    img = child(tag, "tag-avatar", dot ? dot.nextSibling : tag.firstChild);
    img.alt = "";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.dataset.src = url;
    img.hidden = true;
    img.onload = function () { img.hidden = false; if (dot) dot.hidden = true; };
    img.onerror = function () { img.remove(); if (dot) dot.hidden = false; };
    img.src = url;
  }

  function closeForms() {
    document.querySelectorAll(".player-meta-form").forEach(function (form) {
      var owner = document.getElementById(form.dataset.for);
      var edit = owner && owner.querySelector(".tag-edit");
      if (edit) edit.setAttribute("aria-expanded", "false");
      form.remove();
    });
  }

  function openForm(tag, rec, color, onChange) {
    var wasOpen = document.querySelector('.player-meta-form[data-for="' + tag.id + '"]');
    closeForms();
    if (wasOpen) return;
    var info = declared(rec, color), side = color === "w" ? "White" : "Black";
    var form = document.createElement("form");
    form.className = "player-meta-form";
    form.dataset.for = tag.id;
    form.autocomplete = "off";
    form.noValidate = true;
    var select = document.createElement("select");
    select.setAttribute("aria-label", side + " title");
    [""].concat(TITLES).forEach(function (t) {
      var option = document.createElement("option");
      option.value = t; option.textContent = t || "No title";
      select.appendChild(option);
    });
    select.value = info.title || "";
    var input = document.createElement("input");
    input.type = "number"; input.min = "100"; input.max = "3500"; input.step = "1";
    input.inputMode = "numeric"; input.placeholder = side + " rating";
    input.setAttribute("aria-label", side + " rating");
    input.value = info.elo || "";
    var save = document.createElement("button");
    save.type = "submit"; save.className = "btn primary"; save.textContent = "Save";
    var cancel = document.createElement("button");
    cancel.type = "button"; cancel.className = "btn"; cancel.textContent = "Cancel";
    var error = document.createElement("span");
    error.className = "player-meta-error"; error.setAttribute("role", "status");
    form.append(select, input, save, cancel, error);
    cancel.onclick = function () { closeForms(); tag.querySelector(".tag-edit").focus(); };
    form.addEventListener("keydown", function (event) {
      if (event.key === "Escape") { event.preventDefault(); cancel.onclick(); }
    });
    form.onsubmit = function (event) {
      event.preventDefault();
      var raw = input.value.trim(), elo = raw ? validElo(raw) : null;
      if (raw && !elo) { error.textContent = "Rating must be a whole number from 100 to 3500."; input.focus(); return; }
      setOverride(rec, color, { elo: elo || undefined, title: select.value || undefined });
      closeForms();
      tag.dataset.metaKey = "";
      if (onChange) onChange();
      tag.querySelector(".tag-edit").focus();
    };
    tag.after(form);
    tag.querySelector(".tag-edit").setAttribute("aria-expanded", "true");
    input.focus();
  }

  // Decorate one player tag. Cheap to call on every render.
  function render(tag, rec, color, onChange) {
    if (!tag) return;
    var info = declared(rec, color);
    var nameEl = tag.querySelector(".tag-name");
    var key = [recordKey(rec), color, info.name, info.elo, info.title, info.image, info.chessCom].join("|");
    // Rating and edit button sit right after the name, whatever follows it.
    var rating = child(tag, "tag-rating", nameEl.nextSibling);
    var edit = child(tag, "tag-edit", rating.nextSibling);
    if (!edit.dataset.ready) {
      edit.dataset.ready = "1";
      edit.type = "button";
      edit.textContent = "✎";
      edit.setAttribute("aria-expanded", "false");
    }
    var sideName = color === "w" ? "White" : "Black";
    edit.setAttribute("aria-label", "Set " + sideName + " rating and title");
    edit.title = "Set " + sideName + " rating and title";
    edit.onclick = function () { openForm(tag, rec, color, onChange); };
    if (tag.dataset.metaKey === key) return;
    tag.dataset.metaKey = key;
    var form = document.querySelector('.player-meta-form[data-for="' + tag.id + '"]');
    if (form) closeForms();

    var title = child(tag, "tag-title", nameEl);
    title.textContent = info.title || "";
    title.hidden = !info.title;
    rating.textContent = info.elo ? "(" + info.elo + ")" : "";
    setAvatar(tag, info.image);

    var named = info.name && !PLACEHOLDER_NAMES.test(info.name.trim());
    if (info.chessCom && named && (!info.image || !info.title)) {
      chessComProfile(info.name).then(function (profile) {
        if (!profile || tag.dataset.metaKey !== key) return;
        if (!info.image && profile.avatar) setAvatar(tag, profile.avatar);
        if (!info.title && profile.title) { title.textContent = profile.title; title.hidden = false; }
      });
    }
  }

  // Header values the user set, for the exported PGN.
  function exportHeaders(rec) {
    var out = {}, overrides = overridesFor(rec);
    ["w", "b"].forEach(function (color) {
      var side = color === "w" ? "White" : "Black", value = overrides[color] || {};
      if (validElo(value.elo)) out[side + "Elo"] = String(validElo(value.elo));
      if (validTitle(value.title)) out[side + "Title"] = validTitle(value.title);
    });
    return out;
  }

  window.SFPlayerMeta = {
    render: render,
    exportHeaders: exportHeaders,
    declared: declared,
    chessComProfile: chessComProfile,
    titles: TITLES.slice()
  };
})();
