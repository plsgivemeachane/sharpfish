"use strict";

(function () {
  var variant = document.currentScript.dataset.variant;
  if (!engine) return;

  document.querySelector(".controls .divider").insertAdjacentHTML("beforebegin", `
    <div id="duo-controls" hidden>
      <div class="row">
        <button id="duo-start" class="btn" type="button">Play a friend (Duo)</button>
        <button id="duo-back" class="btn" type="button" hidden>Back to bots</button>
        <a id="duo-variants" class="btn quiet" href="/#variants" hidden>All variants</a>
      </div>
      <label id="duo-share" class="duo-share" hidden>Invite link
        <input id="duo-link" type="text" readonly>
      </label>
      <button id="duo-copy" class="btn btn-sm" type="button" hidden>Copy invite</button>
      <div id="duo-status" class="hint" role="status"></div>
    </div>`);

  var api = "/api/duo";
  var invitePattern = /^#duo=([a-f0-9]{32})$/;
  var invite = invitePattern.exec(location.hash);
  var create = location.hash === "#duo-create";
  // Fragment-only navigation does not rerun the page's room initialization.
  window.addEventListener("hashchange", function (event) {
    if (location.hash === "#duo-create" || invitePattern.test(location.hash) || invitePattern.test(new URL(event.oldURL).hash)) location.reload();
  });
  var roomId = invite && invite[1];
  var start = $("duo-start");
  var back = $("duo-back");
  var link = $("duo-link");
  var copy = $("duo-copy");
  var status = $("duo-status");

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
    if (changed) render();
    var message = state.joined ? "Friend joined · untimed" : "Share the invite link to start the game.";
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

  async function connect() {
    start.disabled = true;
    status.textContent = "Connecting…";
    try {
      var key = "sharpfish.duo." + roomId;
      var seat = (roomId && sessionStorage.getItem(key)) || seatToken();
      if (roomId) sessionStorage.setItem(key, seat);
      var state = await request(roomId ? "/" + roomId + "/join" : "", seat, {});
      sessionStorage.setItem("sharpfish.duo." + state.room, seat);
      var room = { id: state.room, seat: seat, joined: false, online: false,
        board: window.installDuoVariant(variant),
        submit: function (move) { return submit(room, move); } };
      game.duo = room;
      var url = new URL(location.href);
      url.hash = "duo=" + room.id;
      history.replaceState(null, "", url);
      link.value = url.href;
      $("duo-share").hidden = copy.hidden = state.color !== "w";
      $("game-heading").textContent = "Duo · " + (state.color === "w" ? "White" : "Black");
      $("sel-clock").disabled = true;
      $("bots-heading").closest(".bots-card").hidden = true;
      start.hidden = true;
      back.hidden = false;
      $("duo-variants").hidden = true;
      syncGameMode();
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
    }
  }

  start.onclick = connect;
  back.onclick = function () {
    history.replaceState(null, "", location.pathname + location.search);
    location.reload();
  };
  copy.onclick = async function () {
    link.select();
    try {
      await navigator.clipboard.writeText(link.value);
      copy.textContent = "Copied!";
    } catch (error) {
      copy.textContent = "Link selected — copy it manually";
    }
  };
  if (roomId) {
    start.textContent = "Join Duo";
    back.hidden = false;
  }
  request("").then(function (data) {
    if (!data.duo) return;
    $("duo-controls").hidden = false;
    $("duo-variants").hidden = !data.variants || data.variants.length < 2;
    if (create || (roomId && sessionStorage.getItem("sharpfish.duo." + roomId))) connect();
  }).catch(function () {
    if (!roomId && !create) return;
    $("duo-controls").hidden = false;
    start.hidden = true;
    status.textContent = "Duo isn't available on this server.";
  });
})();
