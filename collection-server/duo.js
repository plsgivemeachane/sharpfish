"use strict";

(function () {
  var variant = document.currentScript.dataset.variant;
  if (!engine) return;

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
      <div id="duo-active-bar" class="row" hidden>
        <button id="duo-back" class="btn" type="button" hidden>Back to bots</button>
      </div>
      <div id="duo-status" class="hint" role="status"></div>
    </div>`);

  var api = "/api/duo";
  var invitePattern = /^#(?:d|duo)=([A-Za-z0-9]{6})$/;
  var invite = invitePattern.exec(location.hash);
  var create = location.hash === "#duo-create";
  var duoAvailable = false;
  var hasMultipleVariants = false;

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
  var back = $("duo-back");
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
    var active = Boolean(game.duo);
    var waitingHost = active && !game.duo.joined && game.duo.color === "w";
    var invitePending = !active && Boolean(roomId);
    var creatingPending = !active && create;
    var duoMode = active || invitePending || creatingPending;

    document.body.classList.toggle("duo-mode", duoMode);
    document.body.classList.toggle("duo-invite-pending", invitePending || creatingPending);
    document.body.classList.toggle("duo-waiting", waitingHost);
    document.body.classList.toggle("duo-active", active);
    if (modePill) modePill.hidden = !duoMode;

    if ((invitePending || creatingPending) && banner) {
      banner.hidden = false;
      controls.hidden = true;
      bannerTitle.textContent = creatingPending ? "Starting Duo room" : "Duo invite";
      if (roomId) {
        codeBadge.textContent = roomId;
        codeBadge.hidden = false;
        if (bannerHead) bannerHead.append(codeBadge);
      } else {
        codeBadge.hidden = true;
      }
      bannerCopy.textContent = creatingPending
        ? "Creating your room…"
        : (duoAvailable ? "Your friend invited you to play Black." : "Checking Duo room…");
      bannerCopy.hidden = false;
      shareBox.hidden = true;
      copy.hidden = true;
      bannerActions.hidden = false;
      start.className = "btn primary";
      start.innerHTML = '<span class="side-dot b" aria-hidden="true"></span>Join Duo';
      start.hidden = creatingPending || !duoAvailable;
      back.hidden = false;
      bannerActions.append(start, back);
      banner.append(status);
      return;
    }

    if (waitingHost && banner) {
      banner.hidden = false;
      controls.hidden = true;
      bannerTitle.textContent = "Invite a friend";
      codeBadge.textContent = game.duo.id;
      codeBadge.hidden = false;
      if (bannerHead) bannerHead.append(codeBadge);
      bannerCopy.hidden = true;
      shareBox.hidden = false;
      copy.hidden = false;
      start.hidden = true;
      back.hidden = false;
      bannerActions.hidden = false;
      bannerActions.append(copy, back);
      banner.append(status);
      return;
    }

    if (banner) banner.hidden = true;
    shareBox.hidden = true;
    copy.hidden = true;

    if (active) {
      controls.hidden = false;
      idleActions.hidden = true;
      activeBar.hidden = false;
      start.hidden = true;
      back.hidden = false;
      codeBadge.textContent = game.duo.id;
      codeBadge.hidden = false;
      if (controlsHead) controlsHead.append(codeBadge);
      activeBar.append(back);
      controls.append(status);
      return;
    }

    // Idle solo state
    controls.hidden = !duoAvailable;
    idleActions.hidden = false;
    activeBar.hidden = true;
    codeBadge.hidden = true;
    if (bannerHead) bannerHead.append(codeBadge);
    start.className = "btn";
    start.textContent = "Play a friend (Duo)";
    start.hidden = false;
    back.hidden = true;
    variantsLink.hidden = !hasMultipleVariants;
    idleRow.prepend(start);
    activeBar.append(back);
    controls.append(status);
  }

  async function request(path, seat, body) {
    var headers = { "X-Duo-Variant": variant };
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

  function seatToken() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), function (byte) {
      return byte.toString(16).padStart(2, "0");
    }).join("");
  }

  async function applyState(room, state) {
    var changed = !room.online || room.joined !== state.joined;
    room.joined = state.joined;
    for (var move of state.moves.slice(game.moves.length)) {
      if (game.over || !pos.legal.includes(move)) {
        room.closed = true;
        room.online = false;
        status.textContent = "The room contains an invalid move. Start a new room to play again.";
        return;
      }
      await room.board.move(move);
    }
    room.online = true;
    if (changed) {
      syncDuoUi();
      render();
    }
    var message = state.joined
      ? "Friend joined · untimed"
      : "Scan the QR code, share the link, or send code " + room.id + ".";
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
        await applyState(room, state || await request("/" + room.id, room.seat));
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
    room.sending = true;
    var ply = game.moves.length;
    try {
      var state = await request("/" + room.id + "/move", room.seat, { move: move, ply: ply });
      await sync(room, state);
    } catch (error) {
      await sync(room);
      if (room.online && game.moves.length === ply) status.textContent = error.message || "Move not sent. Try again.";
    } finally {
      room.sending = false;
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
      var state = await request(joinId ? "/" + joinId + "/join" : "", seat, {});
      roomId = state.room;
      create = false;
      sessionStorage.setItem("sharpfish.duo." + state.room, seat);
      var room = {
        id: state.room,
        color: state.color,
        seat: seat,
        joined: state.joined,
        online: false,
        board: window.installDuoVariant(variant),
        submit: function (move) { return submit(room, move); }
      };
      game.duo = room;
      var url = new URL(location.href);
      url.hash = "d=" + room.id;
      history.replaceState(null, "", url);
      var sharedUrl = inviteUrlFor(room.id);
      link.value = sharedUrl;
      if (state.color === "w" && !state.joined) renderQr(sharedUrl);
      $("game-heading").textContent = "Duo · " + (state.color === "w" ? "White" : "Black");
      $("sel-clock").disabled = true;
      $("bots-heading").closest(".bots-card").hidden = true;
      variantsLink.hidden = true;
      syncGameMode();
      syncDuoUi();
      await room.board.start(state);
      await applyState(room, state);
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

  start.onclick = function () { connect(); };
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

  request("").then(function (data) {
    if (!data.duo) return;
    duoAvailable = true;
    hasMultipleVariants = Boolean(data.variants && data.variants.length >= 2);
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
