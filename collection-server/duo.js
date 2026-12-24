"use strict";

(function () {
  var variant = document.currentScript.dataset.variant;
  if (!engine) return;
  var ELO_MIN = -1e9, ELO_MAX = 1e9;

  var brand = document.querySelector(".top .brand");
  if (brand) {
    brand.insertAdjacentHTML("beforeend", '<span id="duo-mode-pill" class="duo-mode-pill" hidden>Multiplayer</span>');
  }

  var statusCard = document.querySelector(".status-card");
  if (statusCard) {
    statusCard.insertAdjacentHTML("afterend", `
      <section id="duo-banner" class="card duo-card" aria-labelledby="duo-banner-title" hidden>
        <div class="card-head">
          <h2 id="duo-banner-title" class="card-title">Duo</h2>
          <button id="duo-code-badge" class="duo-code-badge" type="button" title="Copy room code" hidden></button>
        </div>
        <p id="duo-banner-copy" class="duo-banner-copy" hidden></p>
        <div id="duo-share" class="duo-share" hidden>
          <div id="duo-qr-wrap" class="duo-qr-wrap" hidden>
            <div id="duo-qr" class="duo-qr"></div>
            <div class="duo-qr-hint">Scan on phone to join</div>
          </div>
          <div class="duo-link-row">
            <label class="visually-hidden" for="duo-link">Invite link</label>
            <input id="duo-link" class="duo-input" type="text" readonly>
          </div>
        </div>
        <div id="duo-banner-actions" class="row split" hidden>
          <button id="duo-copy" class="btn primary" type="button" hidden>Copy invite</button>
        </div>
      </section>`);
  }

  document.querySelector(".controls .divider").insertAdjacentHTML("beforebegin", `
    <div id="duo-controls" hidden>
      <div id="duo-idle-actions" class="duo-stack">
        <div id="duo-idle-row" class="row">
          <button id="duo-start" class="btn" type="button">Play a friend (Duo)</button>
          <a id="duo-variants" class="btn quiet" href="/#variants" hidden>All variants</a>
        </div>
        <form id="duo-join-form" class="duo-join-form" autocomplete="off">
          <label class="visually-hidden" for="duo-code-input">Room code</label>
          <input id="duo-code-input" class="duo-input duo-code-input" type="text"
            placeholder="Room code" maxlength="64" spellcheck="false" autocapitalize="characters">
          <button id="duo-code-join" class="btn" type="submit">Join</button>
        </form>
      </div>
      <div id="duo-active-bar" class="row duo-active-bar" hidden>
        <button id="duo-rematch" class="btn" type="button" hidden>Rematch</button>
        <button id="duo-share-link" class="btn quiet" type="button" hidden>Copy link</button>
        <button id="duo-profile" class="btn quiet" type="button" aria-expanded="false" aria-controls="duo-profile-form" hidden>Edit profile</button>
        <button id="duo-back" class="btn" type="button" hidden>Back to bots</button>
      </div>
      <form id="duo-profile-form" class="duo-profile-form" autocomplete="off" novalidate hidden>
        <label class="visually-hidden" for="duo-profile-name">Name</label>
        <input id="duo-profile-name" class="duo-input" type="text" maxlength="24" placeholder="Name" spellcheck="false">
        <label class="visually-hidden" for="duo-profile-title">Title</label>
        <select id="duo-profile-title" class="duo-input">
          <option value="">No title</option>
          ${["GM","IM","FM","CM","NM","WGM","WIM","WFM","WCM","WNM","LM"].map(function (t) { return '<option value="' + t + '">' + t + '</option>'; }).join("")}
        </select>
        <label class="visually-hidden" for="duo-profile-elo">Rating</label>
        <input id="duo-profile-elo" class="duo-input" type="number" min="${ELO_MIN}" max="${ELO_MAX}" step="1" placeholder="Rating">
        <div class="duo-profile-picture">
          <img id="duo-profile-preview" alt="" hidden>
          <input id="duo-profile-file" type="file" accept="image/*" aria-label="Picture file" hidden>
          <button id="duo-profile-upload" class="btn quiet" type="button">Upload picture</button>
          <button id="duo-profile-remove" class="btn quiet" type="button" aria-label="Remove picture" hidden>Remove</button>
        </div>
        <button class="btn primary" type="submit">Save</button>
      </form>
      <div id="duo-status" class="hint" role="status"></div>
    </div>`);

  var api = "/api/duo";
  var invitePattern = /^#(?:d|duo)=([A-Za-z0-9]{6})$/;
  var invite = invitePattern.exec(location.hash);
  var create = location.hash === "#duo-create";
  var duoAvailable = false;
  var hasMultipleVariants = false;
  var roomInfo = null;
  var roomNotFound = false;

  // Fragment-only navigation does not rerun the page's room initialization.
  window.addEventListener("hashchange", function (event) {
    if (location.hash === "#duo-create" || invitePattern.test(location.hash) || invitePattern.test(new URL(event.oldURL).hash)) location.reload();
  });

  var roomId = invite && invite[1].toUpperCase();
  var modePill = $("duo-mode-pill");
  var banner = $("duo-banner");
  var bannerHead = banner && banner.querySelector(".card-head");
  var controlsHead = document.querySelector(".controls .card-head");
  var bannerTitle = $("duo-banner-title");
  var codeBadge = $("duo-code-badge");
  var bannerCopy = $("duo-banner-copy");
  var bannerActions = $("duo-banner-actions");
  var shareBox = $("duo-share");
  var qrWrap = $("duo-qr-wrap");
  var qrBox = $("duo-qr");
  var controls = $("duo-controls");
  var idleActions = $("duo-idle-actions");
  var idleRow = $("duo-idle-row");
  var joinForm = $("duo-join-form");
  var codeInput = $("duo-code-input");
  var codeJoin = $("duo-code-join");
  var activeBar = $("duo-active-bar");
  var start = $("duo-start");
  var rematchBtn = $("duo-rematch");
  var shareLinkBtn = $("duo-share-link");
  var back = $("duo-back");
  var profileBtn = $("duo-profile");
  var profileForm = $("duo-profile-form");
  var profileTitle = $("duo-profile-title");
  var profileElo = $("duo-profile-elo");
  var profileName = $("duo-profile-name");
  var profileFile = $("duo-profile-file");
  var profilePreview = $("duo-profile-preview");
  var profileRemove = $("duo-profile-remove");
  var profileImage = null; // picture chosen in the open form
  var PROFILE_KEY = "sharpfish.duo.profile";
  var variantsLink = $("duo-variants");
  var link = $("duo-link");
  var copy = $("duo-copy");
  var status = $("duo-status");

  function parseRoomCode(raw) {
    var text = String(raw || "").trim();
    if (!text) return null;
    var pathMatch = /\/d\/([A-Za-z0-9]{6})(?:\/|$|[?#])/.exec(text);
    if (pathMatch) return pathMatch[1].toUpperCase();
    var hashMatch = /#(?:d|duo)=([A-Za-z0-9]{6})$/.exec(text);
    if (hashMatch) return hashMatch[1].toUpperCase();
    var clean = text.replace(/[\s-]+/g, "").toUpperCase();
    return /^[A-Za-z0-9]{6}$/.test(clean) ? clean : null;
  }

  function inviteUrlFor(code) {
    return new URL("/d/" + code, location.origin).href;
  }

  function headingFor(room) {
    if (room.color === "v") return "Watching · Live";
    return "Duo · " + (room.color === "w" ? "White" : "Black");
  }

  function plural(count, singular) {
    return count + " " + (count === 1 ? singular : singular + "s");
  }

  function statusFor(room) {
    var viewerSuffix = room.viewers > 0 ? " · " + plural(room.viewers, "viewer") : "";
    var roundPrefix = room.round > 1 ? "Round " + room.round + " · " : "";
    if (room.color === "v") return roundPrefix + "Watching live · untimed" + viewerSuffix;
    if (room.joined) return roundPrefix + "Friend joined · untimed" + viewerSuffix;
    return "Scan the QR code, share the link, or send code " + room.id + ".";
  }

  function renderQr(url) {
    if (!qrBox || !qrWrap) return;
    if (window.DuoQR) {
      try {
        qrBox.innerHTML = window.DuoQR.toSvg(url);
        qrWrap.hidden = false;
        return;
      } catch (error) { /* fall through to link-only */ }
    }
    qrWrap.hidden = true;
  }

  function syncDuoUi() {
    var room = game.duo;
    var active = Boolean(room);
    var isViewer = active && room.color === "v";
    var waitingHost = active && !isViewer && !room.joined && room.color === "w";
    var invitePending = !active && Boolean(roomId);
    var creatingPending = !active && create;
    var duoMode = active || invitePending || creatingPending;
    var oppColor = active && !isViewer ? (room.color === "w" ? "b" : "w") : null;
    var rematchList = active ? (room.rematch || []) : [];
    var selfRematch = active && !isViewer && rematchList.includes(room.color);
    var oppRematch = active && !isViewer && rematchList.includes(oppColor);
    var isOver = active && Boolean(game.over);
    var showRematchBanner = active && !isViewer && room.joined && (isOver || oppRematch || selfRematch);

    document.body.classList.toggle("duo-mode", duoMode);
    document.body.classList.toggle("duo-invite-pending", invitePending || creatingPending);
    document.body.classList.toggle("duo-waiting", waitingHost);
    document.body.classList.toggle("duo-active", active);
    document.body.classList.toggle("duo-viewer", isViewer);
    document.body.classList.toggle("duo-rematch-open", showRematchBanner);
    profileBtn.hidden = !active || isViewer;
    if (profileBtn.hidden) closeProfileForm();

    if (modePill) {
      modePill.hidden = !duoMode;
      modePill.classList.toggle("is-viewer", isViewer);
      if (isViewer) {
        modePill.textContent = room.viewers > 1 ? "Spectating · " + room.viewers + " watching" : "Spectating";
      } else if (active && room.viewers > 0) {
        modePill.textContent = "Multiplayer · " + room.viewers + " watching";
      } else {
        modePill.textContent = "Multiplayer";
      }
    }

    if ((invitePending || creatingPending) && banner) {
      banner.hidden = false;
      controls.hidden = true;
      rematchBtn.hidden = true;
      shareLinkBtn.hidden = true;
      var willWatch = Boolean(roomInfo && roomInfo.joined && roomInfo.variant === variant);
      if (creatingPending) bannerTitle.textContent = "Starting Duo room";
      else if (roomNotFound) bannerTitle.textContent = "Room unavailable";
      else if (willWatch) bannerTitle.textContent = "Live match";
      else bannerTitle.textContent = "Duo invite";

      if (roomId) {
        codeBadge.textContent = roomId;
        codeBadge.hidden = false;
        if (bannerHead) bannerHead.append(codeBadge);
      } else {
        codeBadge.hidden = true;
      }

      if (creatingPending) {
        bannerCopy.textContent = "Creating your room…";
      } else if (roomNotFound) {
        bannerCopy.textContent = "This room expired or no longer exists.";
      } else if (willWatch) {
        var extra = roomInfo.viewers > 0 ? " · " + plural(roomInfo.viewers, "viewer") : "";
        bannerCopy.textContent = "Both seats are taken. Watch this match live" + extra + ".";
      } else {
        bannerCopy.textContent = duoAvailable ? "Your friend invited you to play Black." : "Checking Duo room…";
      }
      bannerCopy.hidden = false;
      shareBox.hidden = true;
      copy.hidden = true;
      bannerActions.hidden = false;
      start.className = "btn primary";
      if (willWatch) {
        start.textContent = "Watch live";
      } else {
        start.innerHTML = '<span class="side-dot b" aria-hidden="true"></span>Join Duo';
      }
      start.hidden = creatingPending || roomNotFound || !duoAvailable;
      back.hidden = false;
      bannerActions.append(start, back);
      banner.append(status);
      return;
    }

    if (waitingHost && banner) {
      banner.hidden = false;
      controls.hidden = true;
      rematchBtn.hidden = true;
      shareLinkBtn.hidden = true;
      bannerTitle.textContent = "Invite a friend";
      codeBadge.textContent = room.id;
      codeBadge.hidden = false;
      if (bannerHead) bannerHead.append(codeBadge);
      bannerCopy.hidden = true;
      shareBox.hidden = false;
      copy.hidden = false;
      start.hidden = true;
      back.hidden = false;
      bannerActions.hidden = false;
      bannerActions.append(copy, profileBtn, back);
      placeProfileForm(bannerActions);
      banner.append(status);
      return;
    }

    shareBox.hidden = true;
    copy.hidden = true;

    if (active) {
      controls.hidden = false;
      idleActions.hidden = true;
      activeBar.hidden = false;
      start.hidden = true;
      back.hidden = false;
      shareLinkBtn.hidden = false;
      codeBadge.textContent = room.id;
      codeBadge.hidden = false;
      if (controlsHead) controlsHead.append(codeBadge);

      if (showRematchBanner && banner) {
        banner.hidden = false;
        bannerTitle.textContent = oppRematch ? "Rematch offer" : (isOver ? "Game over" : "Rematch requested");
        if (oppRematch) bannerCopy.textContent = "Your friend wants a rematch. Colors will swap.";
        else if (selfRematch) bannerCopy.textContent = "Waiting for your friend to accept the rematch…";
        else bannerCopy.textContent = "Play another round with swapped colors.";
        bannerCopy.hidden = false;
        bannerActions.hidden = false;
        rematchBtn.hidden = false;
        if (oppRematch) {
          rematchBtn.className = "btn primary";
          rematchBtn.textContent = "Accept rematch";
          rematchBtn.disabled = Boolean(room.rematching);
        } else if (selfRematch) {
          rematchBtn.className = "btn";
          rematchBtn.textContent = "Rematch requested…";
          rematchBtn.disabled = true;
        } else {
          rematchBtn.className = "btn primary";
          rematchBtn.textContent = "Rematch";
          rematchBtn.disabled = Boolean(room.rematching);
        }
        bannerActions.append(rematchBtn);
      } else {
        if (banner) banner.hidden = true;
        var canMidRematch = !isViewer && room.joined && game.moves.length > 0;
        rematchBtn.hidden = !canMidRematch;
        rematchBtn.className = "btn";
        rematchBtn.textContent = "Rematch";
        rematchBtn.disabled = Boolean(room.rematching);
        if (canMidRematch) activeBar.prepend(rematchBtn);
      }

      activeBar.append(shareLinkBtn, profileBtn, back);
      placeProfileForm(activeBar);
      controls.append(status);
      return;
    }

    // Idle solo state
    if (banner) banner.hidden = true;
    controls.hidden = !duoAvailable;
    idleActions.hidden = false;
    activeBar.hidden = true;
    rematchBtn.hidden = true;
    shareLinkBtn.hidden = true;
    codeBadge.hidden = true;
    if (bannerHead) bannerHead.append(codeBadge);
    start.className = "btn";
    start.textContent = "Play a friend (Duo)";
    start.hidden = false;
    back.hidden = true;
    variantsLink.hidden = !hasMultipleVariants;
    idleRow.prepend(start);
    activeBar.append(rematchBtn, shareLinkBtn, back);
    controls.append(status);
  }

  async function request(path, seat, body, cursor) {
    var headers = { "X-Duo-Variant": variant };
    if (cursor) headers["X-Duo-Grades"] = cursor;
    if (seat) headers["X-Duo-Seat"] = seat;
    var options = { cache: "no-store", headers: headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      options.method = "POST";
      options.body = JSON.stringify(body);
    }
    var controller = new AbortController();
    options.signal = controller.signal;
    var timeout = setTimeout(function () { controller.abort(); }, 10000);
    try {
      var result = await fetch(api + path, options);
      var data = await result.json();
    } finally {
      clearTimeout(timeout);
    }
    if (!result.ok) {
      var error = new Error(data.error);
      error.status = result.status;
      throw error;
    }
    return data;
  }

  // Your own self-declared name, picture, rating and title, remembered across rooms.
  function savedProfile() {
    try {
      var data = JSON.parse(localStorage.getItem(PROFILE_KEY) || "{}");
      var profile = {};
      if (Number.isInteger(data.elo) && data.elo >= ELO_MIN && data.elo <= ELO_MAX) profile.elo = data.elo;
      if (typeof data.title === "string" && profileTitle.querySelector('option[value="' + data.title + '"]') && data.title) profile.title = data.title;
      if (typeof data.name === "string" && data.name) profile.name = data.name;
      if (typeof data.image === "string" && data.image.startsWith("data:image/jpeg;base64,")) profile.image = data.image;
      return profile;
    } catch (error) { return {}; }
  }

  // The form follows its button from the invite card to the match controls when
  // the friend joins. Moving it drops the focus, so hand that back.
  function placeProfileForm(anchor) {
    if (anchor.nextElementSibling === profileForm) return;
    var focused = profileForm.contains(document.activeElement) ? document.activeElement : null;
    anchor.after(profileForm);
    if (focused) focused.focus();
  }

  function closeProfileForm() {
    profileForm.hidden = true;
    profileBtn.setAttribute("aria-expanded", "false");
  }

  async function sendProfile(room, profile) {
    var state = await request("/" + room.id + "/profile", room.seat, {
      elo: profile.elo === undefined ? null : profile.elo,
      title: profile.title === undefined ? null : profile.title,
      name: profile.name === undefined ? null : profile.name,
      image: profile.image === undefined ? null : profile.image
    });
    await sync(room, state);
  }

  // The room state only names each picture; fetch the ones not seen yet.
  function loadProfileImages(room) {
    ["w", "b"].forEach(function (color) {
      var id = (room.profiles[color] || {}).image;
      if (!id || room.images[id] || room.imageRequests[id]) return;
      room.imageRequests[id] = true;
      request("/" + room.id + "/image/" + id, room.seat).then(function (data) {
        room.images[id] = data.image;
        if (game.duo === room) render();
      }).catch(function (error) {
        // Gone for good, or try again on the next poll.
        if (error.status !== 404) delete room.imageRequests[id];
      });
    });
  }

  // Center-crop to a small square JPEG that the server accepts.
  async function shrinkPicture(file) {
    var url = URL.createObjectURL(file);
    try {
      var img = new Image();
      await new Promise(function (resolve, reject) { img.onload = resolve; img.onerror = reject; img.src = url; });
      var side = Math.min(img.naturalWidth, img.naturalHeight);
      var canvas = document.createElement("canvas");
      canvas.width = canvas.height = 96;
      var ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 96, 96);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 96, 96);
      for (var quality = 0.85; quality > 0.1; quality -= 0.15) {
        var data = canvas.toDataURL("image/jpeg", quality);
        if (data.length <= 12 * 1024) return data;
      }
      throw new Error("Picture too detailed");
    } finally { URL.revokeObjectURL(url); }
  }

  function showProfilePicture(image) {
    profileImage = image || null;
    profilePreview.hidden = profileRemove.hidden = !image;
    if (image) profilePreview.src = image;
    else profilePreview.removeAttribute("src");
  }

  function seatToken() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), function (byte) {
      return byte.toString(16).padStart(2, "0");
    }).join("");
  }

  async function applyState(room, state) {
    if (state.round < room.round) return;
    var prevOnline = room.online;
    var prevJoined = room.joined;
    var prevRound = room.round;
    var prevColor = room.color;
    var prevViewers = room.viewers;
    var prevRematch = (room.rematch || []).join(",");
    var prevOver = Boolean(room.over);
    var prevMoves = game.moves.length;

    var prevProfiles = JSON.stringify(room.profiles || {});
    room.profiles = state.profiles || {};
    loadProfileImages(room);
    room.joined = state.joined;
    room.viewers = state.viewers || 0;
    room.rematch = state.rematch || [];

    // A token change before the first move restarts the empty board.
    var retoken = state.round === room.round && state.tokens !== room.tokens && !state.moves.length;
    if (retoken) {
      room.tokens = state.tokens;
      await room.board.start(state);
    }

    if (state.round && state.round !== room.round) {
      room.grading.reset();
      room.round = state.round;
      room.color = state.color;
      room.seed = state.seed;
      room.tokens = state.tokens;
      room.rematching = false;
      $("game-heading").textContent = headingFor(room);
      await room.board.start(state);
    }

    for (var move of state.moves.slice(game.moves.length)) {
      if (game.over || !pos.legal.includes(move)) {
        room.closed = true;
        room.online = false;
        status.textContent = "The room contains an invalid move. Start a new room to play again.";
        return;
      }
      await room.board.move(move);
    }

    // A rendering or storage error must never interrupt the game connection.
    try { room.grading.receive(state.analysis); }
    catch (error) {
      console.error("Duo grading failed", error);
      SFAppHooks.onGradeStatus("Unable to display server grades. Reload to retry.");
    }
    room.online = true;
    room.over = Boolean(game.over);
    var changed = !prevOnline || prevJoined !== room.joined || prevRound !== room.round ||
      prevColor !== room.color || prevViewers !== room.viewers ||
      prevRematch !== room.rematch.join(",") || prevOver !== room.over ||
      (prevMoves === 0 && game.moves.length > 0) || retoken || prevProfiles !== JSON.stringify(room.profiles);
    if (changed) {
      syncDuoUi();
      render();
    }
    var message = statusFor(room);
    if (status.textContent !== message) status.textContent = message;
  }

  async function sync(room, state) {
    if (room.syncing) {
      await room.syncing;
      if (!state) return;
    }
    if (room.closed) return;
    room.syncing = (async function () {
      try {
        await applyState(room, state || await request("/" + room.id, room.seat, undefined, room.grading.cursor(room.round)));
      } catch (error) {
        room.online = false;
        room.closed = error.status === 404 || error.status === 403;
        status.textContent = room.closed ? error.message : "Connection interrupted. Retrying…";
      } finally {
        room.syncing = null;
      }
    })();
    await room.syncing;
  }

  async function submit(room, move) {
    if (room.color === "v") return;
    room.sending = true;
    var ply = game.moves.length;
    try {
      var state = await request("/" + room.id + "/move", room.seat, { move: move, ply: ply, round: room.round });
      await sync(room, state);
    } catch (error) {
      await sync(room);
      if (room.online && game.moves.length === ply) status.textContent = error.message || "Move not sent. Try again.";
    } finally {
      room.sending = false;
    }
  }

  async function setTokens(room, tokens) {
    if (room.color === "v") return;
    try {
      await sync(room, await request("/" + room.id + "/tokens", room.seat, { tokens: tokens }));
    } catch (error) {
      await sync(room);
      if (room.online) status.textContent = error.message || "Couldn't change the tokens.";
    }
  }

  async function requestRematch() {
    var room = game.duo;
    if (!room || room.color === "v" || room.rematching) return;
    room.rematching = true;
    syncDuoUi();
    try {
      var state = await request("/" + room.id + "/rematch", room.seat, { round: room.round });
      await sync(room, state);
    } catch (error) {
      await sync(room);
      if (room.online) status.textContent = error.message || "Couldn't send rematch request.";
    } finally {
      room.rematching = false;
      syncDuoUi();
    }
  }

  async function connect(targetRoom) {
    var joinId = targetRoom !== undefined ? targetRoom : roomId;
    start.disabled = true;
    codeJoin.disabled = true;
    status.textContent = "Connecting…";
    try {
      var key = "sharpfish.duo." + joinId;
      var seat = (joinId && sessionStorage.getItem(key)) || seatToken();
      if (joinId) sessionStorage.setItem(key, seat);
      // A variant may add room settings at creation (LLM Chess: starting tokens).
      var options = !joinId && typeof window.SFDuoCreateOptions === "function" ? window.SFDuoCreateOptions() : {};
      var state = await request(joinId ? "/" + joinId + "/join" : "", seat, options);
      roomId = state.room;
      create = false;
      roomInfo = null;
      roomNotFound = false;
      sessionStorage.setItem("sharpfish.duo." + state.room, seat);
      var room = {
        id: state.room,
        color: state.color,
        seat: seat,
        joined: state.joined,
        round: state.round || 1,
        seed: state.seed,
        tokens: state.tokens,
        viewers: state.viewers || 0,
        rematch: state.rematch || [],
        over: false,
        rematching: false,
        images: {},
        imageRequests: {},
        online: false,
        board: window.installDuoVariant(variant),
        grading: window.installDuoGrading(variant),
        submit: function (move) { return submit(room, move); },
        setTokens: function (tokens) { return setTokens(room, tokens); }
      };
      game.duo = room;
      var url = new URL(location.href);
      url.hash = "d=" + room.id;
      history.replaceState(null, "", url);
      var sharedUrl = inviteUrlFor(room.id);
      link.value = sharedUrl;
      if (state.color === "w" && !state.joined) renderQr(sharedUrl);
      $("game-heading").textContent = headingFor(room);
      $("sel-clock").disabled = true;
      $("bots-heading").closest(".bots-card").hidden = true;
      variantsLink.hidden = true;
      syncGameMode();
      syncDuoUi();
      await room.board.start(state);
      await applyState(room, state);
      var mine = savedProfile();
      if (room.color !== "v" && Object.keys(mine).length && !(room.profiles || {})[room.color]) {
        sendProfile(room, mine).catch(function () { /* the profile is optional */ });
      }
      async function poll() {
        await sync(room);
        if (!room.closed) setTimeout(poll, 1000);
      }
      if (!room.closed) setTimeout(poll, 1000);
    } catch (error) {
      status.textContent = error.status || game.duo ? error.message : "Couldn't connect to Duo. Try again.";
    } finally {
      start.disabled = false;
      codeJoin.disabled = false;
    }
  }

  profileBtn.onclick = function () {
    var room = game.duo;
    if (!room) return;
    if (!profileForm.hidden) return closeProfileForm();
    var saved = savedProfile();
    var mine = (room.profiles || {})[room.color] || saved;
    profileName.value = mine.name || "";
    showProfilePicture(mine === saved ? saved.image : mine.image && (room.images[mine.image] || saved.image));
    profileTitle.value = mine.title || "";
    profileElo.value = mine.elo != null ? String(mine.elo) : "";
    profileForm.hidden = false;
    profileBtn.setAttribute("aria-expanded", "true");
    profileName.focus();
  };
  profileForm.onsubmit = async function (event) {
    event.preventDefault();
    var room = game.duo;
    if (!room || room.color === "v") return;
    var profile = {};
    var raw = profileElo.value.trim();
    if (raw) {
      var elo = Number(raw);
      if (!Number.isInteger(elo) || elo < ELO_MIN || elo > ELO_MAX) {
        status.textContent = "Rating must be a whole number from " + ELO_MIN + " to " + ELO_MAX + ".";
        profileElo.focus();
        return;
      }
      profile.elo = elo;
    }
    if (profileTitle.value) profile.title = profileTitle.value;
    if (profileName.value.trim()) profile.name = profileName.value.trim();
    if (profileImage) profile.image = profileImage;
    try {
      await sendProfile(room, profile);
      try { localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); }
      catch (error) { /* still set for this room */ }
      closeProfileForm();
      profileBtn.focus();
    } catch (error) {
      status.textContent = error.message || "Couldn't save your profile.";
    }
  };
  $("duo-profile-upload").onclick = function () { profileFile.click(); };
  profileRemove.onclick = function () { showProfilePicture(null); $("duo-profile-upload").focus(); };
  profileFile.onchange = async function () {
    var file = profileFile.files[0];
    profileFile.value = "";
    if (!file) return;
    try { showProfilePicture(await shrinkPicture(file)); }
    catch (error) { status.textContent = "That file isn't a picture this browser can read."; }
  };
  profileForm.addEventListener("keydown", function (event) {
    if (event.key === "Escape") { closeProfileForm(); profileBtn.focus(); }
  });

  start.onclick = function () { connect(); };
  rematchBtn.onclick = requestRematch;
  back.onclick = function () {
    history.replaceState(null, "", location.pathname + location.search);
    location.reload();
  };

  joinForm.onsubmit = async function (event) {
    event.preventDefault();
    var code = parseRoomCode(codeInput.value);
    if (!code) {
      status.textContent = "Enter a 6-character room code.";
      codeInput.focus();
      return;
    }
    codeJoin.disabled = true;
    status.textContent = "Looking up room…";
    try {
      var info = await request("/" + code + "/info");
      if (info.variant !== variant) {
        location.assign("/d/" + code);
        return;
      }
      await connect(code);
    } catch (error) {
      status.textContent = error.status ? error.message : "Couldn't reach Duo. Try again.";
    } finally {
      codeJoin.disabled = false;
    }
  };

  var copyReset;
  copy.onclick = async function () {
    link.select();
    clearTimeout(copyReset);
    try {
      await navigator.clipboard.writeText(link.value);
      copy.textContent = "Copied!";
      copyReset = setTimeout(function () { copy.textContent = "Copy invite"; }, 1800);
    } catch (error) {
      copy.textContent = "Link selected — copy it manually";
    }
  };

  var shareReset;
  shareLinkBtn.onclick = async function () {
    if (!game.duo) return;
    clearTimeout(shareReset);
    try {
      await navigator.clipboard.writeText(inviteUrlFor(game.duo.id));
      shareLinkBtn.textContent = "Copied!";
      shareReset = setTimeout(function () { shareLinkBtn.textContent = "Copy link"; }, 1800);
    } catch (error) {
      shareLinkBtn.textContent = "Copy failed";
      shareReset = setTimeout(function () { shareLinkBtn.textContent = "Copy link"; }, 1800);
    }
  };

  if (codeBadge) {
    var badgeReset;
    codeBadge.onclick = async function () {
      var code = game.duo ? game.duo.id : roomId;
      if (!code) return;
      clearTimeout(badgeReset);
      try {
        await navigator.clipboard.writeText(code);
        codeBadge.textContent = "Copied!";
        badgeReset = setTimeout(function () { codeBadge.textContent = code; }, 1400);
      } catch (error) { /* clipboard optional */ }
    };
  }

  // Apply dedicated multiplayer layout immediately to avoid flashing bot UI.
  if (roomId || create) syncDuoUi();

  request("").then(async function (data) {
    if (!data.duo) return;
    duoAvailable = true;
    hasMultipleVariants = Boolean(data.variants && data.variants.length >= 2);
    if (roomId && !sessionStorage.getItem("sharpfish.duo." + roomId)) {
      try {
        roomInfo = await request("/" + roomId + "/info");
      } catch (error) {
        if (error.status === 404) roomNotFound = true;
      }
    }
    syncDuoUi();
    if (create || (roomId && sessionStorage.getItem("sharpfish.duo." + roomId))) connect();
  }).catch(function () {
    if (!roomId && !create) return;
    duoAvailable = false;
    syncDuoUi();
    if (bannerCopy) bannerCopy.hidden = true;
    status.textContent = "Duo isn't available on this server.";
  });
})();
