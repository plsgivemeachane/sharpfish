"use strict";

// Names, ratings, titles and avatars of the two players on the analysis board.
//
// Each comes from, in order:
//   1. a value the user set with the edit button (kept per saved game;
//      a scratch board's last until the page closes),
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
  var MAX_NAME = 40;
  var ELO_MIN = -1e9, ELO_MAX = 1e9;
  var IMAGE_SIZE = 96;
  var pending = {};
  var scratchOverrides = {};
  var parsedOverrides = { raw: null, value: {} };

  function storage(key, value) {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem(key) || "null");
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) { return null; }
  }

  function recordKey(rec) { return rec && rec.id ? String(rec.id) : "scratch"; }

  // Read on every render, and pictures make it large, so parse only on change.
  function savedOverrides() {
    var raw = null;
    try { raw = localStorage.getItem(OVERRIDES_KEY); } catch (_) {}
    if (raw !== parsedOverrides.raw) parsedOverrides = { raw: raw, value: storage(OVERRIDES_KEY) || {} };
    return parsedOverrides.value;
  }
  // Scratch-board ids start over on every visit, so theirs are never stored.
  function overridesFor(rec) {
    return (!rec || rec.isScratch ? scratchOverrides : savedOverrides())[recordKey(rec)] || {};
  }

  // False when the browser has no room left for it.
  function setOverride(rec, color, value) {
    var scratch = !rec || rec.isScratch, key = recordKey(rec);
    var all = Object.assign({}, scratch ? scratchOverrides : savedOverrides());
    var entry = Object.assign({}, all[key]);
    if (Object.keys(value).some(function (k) { return value[k] !== undefined; })) entry[color] = value;
    else delete entry[color];
    if (Object.keys(entry).length) all[key] = entry;
    else delete all[key];
    if (scratch) { scratchOverrides = all; return true; }
    return storage(OVERRIDES_KEY, all) === true;
  }

  function validName(value) {
    var name = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
    return name ? Array.from(name).slice(0, MAX_NAME).join("") : null;
  }
  function validElo(value) {
    var text = String(value == null ? "" : value).trim();
    if (!text) return null;
    var n = Number(text);
    return Number.isInteger(n) && n >= ELO_MIN && n <= ELO_MAX ? n : null;
  }
  function validTitle(value) {
    var t = String(value || "").trim().toUpperCase();
    return TITLES.indexOf(t) >= 0 ? t : null;
  }
  var DATA_IMAGE = /^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+=*$/;
  function validImage(value) {
    return DATA_IMAGE.test(value) ? value : webImage(value);
  }
  function webImage(value) {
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
    var hidden = override.image === "none";
    var overrideElo = validElo(override.elo);
    return {
      name: validName(override.name) || headers[side] || "",
      // The name to look up on Chess.com, whatever the user renamed it to.
      account: headers[side] || "",
      imageHidden: hidden,
      elo: overrideElo != null ? overrideElo : validElo(headers[side + "Elo"]),
      title: validTitle(override.title) || validTitle(headers[side + "Title"]),
      image: hidden ? null : validImage(override.image) || validImage(headers[side + "Avatar"]) || validImage(headers[side + "Image"]),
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

  function loadImage(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.referrerPolicy = "no-referrer";
      img.onload = function () { resolve(img); };
      img.onerror = reject;
      img.src = url;
    });
  }
  // Center-crop a chosen file to a small square, so it fits in localStorage.
  function shrinkImage(file) {
    var url = URL.createObjectURL(file);
    return loadImage(url).then(function (img) {
      var side = Math.min(img.naturalWidth, img.naturalHeight), canvas = document.createElement("canvas");
      if (!side) throw new Error("Empty image");
      canvas.width = canvas.height = IMAGE_SIZE;
      var ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, IMAGE_SIZE, IMAGE_SIZE);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, IMAGE_SIZE, IMAGE_SIZE);
      return canvas.toDataURL("image/jpeg", 0.85);
    }).finally(function () { URL.revokeObjectURL(url); });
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
    var override = overridesFor(rec)[color] || {};
    var nameInput = document.createElement("input");
    nameInput.type = "text"; nameInput.maxLength = MAX_NAME; nameInput.className = "player-meta-name";
    nameInput.placeholder = info.account || side;
    nameInput.setAttribute("aria-label", side + " name");
    nameInput.value = info.name;
    var select = document.createElement("select");
    select.setAttribute("aria-label", side + " title");
    [""].concat(TITLES).forEach(function (t) {
      var option = document.createElement("option");
      option.value = t; option.textContent = t || "No title";
      select.appendChild(option);
    });
    select.value = info.title || "";
    var input = document.createElement("input");
    input.type = "number"; input.min = String(ELO_MIN); input.max = String(ELO_MAX); input.step = "1";
    input.placeholder = side + " rating";
    input.setAttribute("aria-label", side + " rating");
    input.value = info.elo != null ? String(info.elo) : "";
    var save = document.createElement("button");
    save.type = "submit"; save.className = "btn primary"; save.textContent = "Save";
    var cancel = document.createElement("button");
    cancel.type = "button"; cancel.className = "btn"; cancel.textContent = "Cancel";
    var error = document.createElement("span");
    error.className = "player-meta-error"; error.setAttribute("role", "status");

    // Picture: `image` is the pending override ("none" hides the game's own one).
    var shown = tag.querySelector(".tag-avatar"), image = override.image;
    var original = override.image ? null : shown && shown.dataset.src;
    var preview = document.createElement("img");
    preview.className = "player-meta-preview"; preview.alt = "";
    preview.referrerPolicy = "no-referrer";
    var file = document.createElement("input");
    file.type = "file"; file.accept = "image/*"; file.hidden = true;
    file.setAttribute("aria-label", side + " picture file");
    var upload = document.createElement("button");
    upload.type = "button"; upload.className = "btn"; upload.textContent = "Upload picture";
    upload.onclick = function () { file.click(); };
    var link = document.createElement("input");
    link.type = "url"; link.className = "player-meta-link"; link.placeholder = "or paste an image link";
    link.setAttribute("aria-label", side + " picture link");
    link.value = webImage(override.image) || "";
    var reset = document.createElement("button");
    reset.type = "button"; reset.className = "btn";
    function showPicture() {
      var src = image === "none" ? null : image || original;
      preview.hidden = !src;
      if (src) preview.src = src; else preview.removeAttribute("src");
      reset.hidden = !image && !original;
      reset.textContent = image === "none" ? "Restore picture" : "Remove picture";
    }
    preview.onerror = function () { preview.hidden = true; };
    reset.onclick = function () {
      // Removing your own picture brings back the game's; removing that hides it.
      image = image ? undefined : "none";
      link.value = ""; error.textContent = "";
      showPicture();
      if (reset.hidden) upload.focus();
    };
    file.onchange = function () {
      var chosen = file.files[0];
      file.value = "";
      if (!chosen) return;
      error.textContent = "";
      shrinkImage(chosen).then(function (data) { image = data; link.value = ""; showPicture(); }, function () {
        error.textContent = "That file isn't a picture this browser can read.";
      });
    };
    showPicture();

    function row() {
      var div = document.createElement("div");
      div.className = "player-meta-row";
      div.append.apply(div, arguments);
      return div;
    }
    form.append(row(nameInput, select, input), row(preview, upload, file, link, reset), row(save, cancel), error);
    cancel.onclick = function () { closeForms(); tag.querySelector(".tag-edit").focus(); };
    form.addEventListener("keydown", function (event) {
      if (event.key === "Escape") { event.preventDefault(); cancel.onclick(); }
    });
    form.onsubmit = function (event) {
      event.preventDefault();
      var raw = input.value.trim(), elo = raw ? validElo(raw) : null;
      if (raw && elo == null) { error.textContent = "Rating must be a whole number from " + ELO_MIN + " to " + ELO_MAX + "."; input.focus(); return; }
      var typed = link.value.trim(), url = typed && webImage(typed);
      if (typed && !url) { error.textContent = "The picture link must start with http:// or https://."; link.focus(); return; }
      save.disabled = true;
      (url && url !== override.image ? loadImage(url) : Promise.resolve()).then(function () {
        if (!form.isConnected) return;
        var name = validName(nameInput.value);
        var saved = setOverride(rec, color, {
          name: name && name !== info.account ? name : undefined,
          elo: elo != null ? elo : undefined,
          title: select.value || undefined,
          image: url || image || undefined
        });
        if (!saved) { error.textContent = "This browser's storage is full, so nothing was saved."; return; }
        closeForms();
        tag.dataset.metaKey = "";
        if (onChange) onChange();
        tag.querySelector(".tag-edit").focus();
      }, function () {
        error.textContent = "That link didn't load as a picture. Try uploading it instead.";
        link.focus();
      }).finally(function () { save.disabled = false; });
    };
    tag.after(form);
    tag.querySelector(".tag-edit").setAttribute("aria-expanded", "true");
    nameInput.focus();
  }

  // Decorate one player tag. Cheap to call on every render.
  function render(tag, rec, color, onChange) {
    if (!tag) return;
    var info = declared(rec, color);
    var nameEl = tag.querySelector(".tag-name");
    var key = [recordKey(rec), color, info.name, info.elo, info.title, info.image, info.imageHidden, info.chessCom].join("|");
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
    edit.setAttribute("aria-label", "Edit " + sideName + " name, picture, rating and title");
    edit.title = "Edit " + sideName + " name, picture, rating and title";
    edit.onclick = function () { openForm(tag, rec, color, onChange); };
    if (tag.dataset.metaKey === key) return;
    tag.dataset.metaKey = key;
    var form = document.querySelector('.player-meta-form[data-for="' + tag.id + '"]');
    if (form) closeForms();

    var title = child(tag, "tag-title", nameEl);
    title.textContent = info.title || "";
    title.hidden = !info.title;
    rating.textContent = info.elo != null ? "(" + info.elo + ")" : "";
    setAvatar(tag, info.image);

    var named = info.account && !PLACEHOLDER_NAMES.test(info.account.trim());
    var wantsImage = !info.image && !info.imageHidden;
    if (info.chessCom && named && (wantsImage || !info.title)) {
      chessComProfile(info.account).then(function (profile) {
        if (!profile || tag.dataset.metaKey !== key) return;
        if (wantsImage && profile.avatar) setAvatar(tag, profile.avatar);
        if (!info.title && profile.title) { title.textContent = profile.title; title.hidden = false; }
      });
    }
  }

  // Header values the user set, for the exported PGN. Null drops the game's own
  // tag: a hidden picture, or an uploaded one, which is too long for a PGN tag.
  function exportHeaders(rec) {
    var out = {}, overrides = overridesFor(rec);
    ["w", "b"].forEach(function (color) {
      var side = color === "w" ? "White" : "Black", value = overrides[color] || {};
      if (validName(value.name)) out[side] = validName(value.name);
      var exportedElo = validElo(value.elo);
      if (exportedElo != null) out[side + "Elo"] = String(exportedElo);
      if (validTitle(value.title)) out[side + "Title"] = validTitle(value.title);
      ["Avatar", "Image"].forEach(function (tag) {
        var own = rec && rec.headers && rec.headers[side + tag];
        if (own && (value.image || DATA_IMAGE.test(own))) out[side + tag] = null;
      });
      if (webImage(value.image)) out[side + "Avatar"] = webImage(value.image);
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
