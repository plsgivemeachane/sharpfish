"use strict";

window.installDuoVariant = function (variant) {
  var boardStart = newGame, boardMove = playMove, boardRender = render;
  var boardCanMove = canMove, boardCanPremove = canPremove, boardEngineTurn = maybeEngineTurn, boardRunPremove = runPremove;
  var boardResetClock = resetClock, boardTag = setTag, boardHistory = historyRecord;
  var boardMode = syncGameMode;
  var waiting;

  function afterPosition(ply, action) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        waiting = null;
        reject(new Error("The variant engine did not finish applying the position."));
      }, 15000);
      waiting = function () {
        if (!pos || pos.pending || game.boards.length !== ply + 1) return;
        clearTimeout(timer);
        waiting = null;
        resolve();
      };
      try { action(); } catch (error) {
        clearTimeout(timer);
        waiting = null;
        reject(error);
      }
    });
  }

  render = function () {
    boardRender();
    if (game.duo && pos) {
      $("btn-undo").disabled = true;
      if ($("moves-empty") && !game.san.length) {
        $("moves-empty").textContent = "No moves yet. White plays first.";
      }
      if (game.duo.color === "v") {
        if (!game.over && game.view === null) {
          $("status").textContent = (pos.turn === "w" ? "White" : "Black") + " to move" + (pos.inCheck ? " — check!" : "");
        }
      } else if (!game.duo.joined) {
        $("status").textContent = "Waiting for a friend…";
      } else if (!game.over && game.view === null && pos.turn !== game.playerColor) {
        $("status").textContent = "Friend's move";
      }
    }
    if (waiting) waiting();
  };
  playMove = function (move) {
    if (game.duo) return game.duo.submit(move);
    return boardMove(move);
  };
  canMove = function () {
    return boardCanMove() && (!game.duo || (game.duo.color !== "v" && game.duo.joined && game.duo.online && !game.duo.sending));
  };
  // Players can queue premoves while their friend thinks. Viewers cannot.
  canPremove = function () {
    return boardCanPremove() && (!game.duo || (game.duo.color !== "v" && game.duo.joined && game.duo.online));
  };
  // A friend's move arrives inside a room sync that waits for this render.
  // Sending the premove synchronously would make that sync wait on itself,
  // so let the remote move finish rendering and send the premove next tick.
  var premoveTimer = 0;
  runPremove = function () {
    if (!game.duo) return boardRunPremove();
    if (premoves.length && !premoveTimer) {
      premoveTimer = setTimeout(function () {
        premoveTimer = 0;
        if (!game.duo) return;
        boardRunPremove();
        render();
      }, 0);
    }
    return false;
  };
  maybeEngineTurn = function () { if (!game.duo) return boardEngineTurn(); };
  resetClock = function () {
    boardResetClock();
    if (game.duo) clock.base = clock.inc = clock.left = 0;
  };
  // A pencil beside your own name opens the profile form that duo.js runs.
  function editButton() {
    var edit = document.createElement("button");
    edit.type = "button";
    edit.className = "duo-edit-me";
    edit.textContent = "✎";
    edit.title = "Edit your name and picture";
    edit.setAttribute("aria-label", edit.title);
    edit.onclick = function () {
      if ($("duo-profile-form").hidden) $("duo-profile").click();
      $("duo-profile-form").scrollIntoView({ block: "nearest" });
      $("duo-profile-name").focus();
    };
    return edit;
  }
  // Show what a player declared about themselves: picture, title, name, rating.
  function decorateTag(element, color, fallback, mine) {
    var profile = (game.duo.profiles || {})[color] || {};
    var nameEl = element.querySelector(".tag-name");
    if (mine && !element.querySelector(".duo-edit-me")) element.querySelector(".tag-rating").after(editButton());
    nameEl.textContent = profile.name || fallback;
    var avatar = element.querySelector(".avatar"), src = game.duo.images[profile.image];
    var photo = avatar.querySelector(".duo-photo");
    if (src) {
      if (!photo) {
        photo = document.createElement("img");
        photo.className = "duo-photo";
        photo.alt = "";
        avatar.appendChild(photo);
      }
      if (photo.src !== src) photo.src = src;
    } else if (photo) photo.remove();
    var badge = element.querySelector(".tag-title");
    if (profile.title) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "tag-title";
        nameEl.before(badge);
      }
      badge.textContent = profile.title;
    } else if (badge) badge.remove();
    element.querySelector(".tag-rating").textContent = profile.elo != null ? "(" + profile.elo + ")" : "";
  }
  setTag = function (element, who, name, selectedBot) {
    if (game.duo && game.duo.color === "v") {
      boardTag(element, "you", name, selectedBot);
      if (who === "you") decorateTag(element, "w", "White");
      else decorateTag(element, "b", "Black");
    } else if (game.duo) {
      boardTag(element, "you", name, selectedBot);
      var mine = game.duo.color;
      if (who === "you") decorateTag(element, mine, "You", true);
      else decorateTag(element, mine === "w" ? "b" : "w", "Friend");
    } else boardTag(element, who, name, selectedBot);
  };
  historyRecord = function () {
    var record = boardHistory();
    if (!game.duo || !record) return record;
    if (game.duo.color === "v") {
      record.headers.White = "White";
      record.headers.Black = "Black";
    } else {
      record.headers[game.playerColor === "w" ? "Black" : "White"] = "Friend";
    }
    ["w", "b"].forEach(function (color) {
      var profile = (game.duo.profiles || {})[color] || {};
      var side = color === "w" ? "White" : "Black";
      if (profile.name) record.headers[side] = profile.name;
      if (game.duo.images[profile.image]) record.headers[side + "Avatar"] = game.duo.images[profile.image];
      if (profile.elo != null) record.headers[side + "Elo"] = String(profile.elo);
      if (profile.title) record.headers[side + "Title"] = profile.title;
    });
    record.headers.Event += " Duo";
    record.meta.bot = null;
    return record;
  };
  syncGameMode = function () {
    boardMode();
    if (!game.duo) return;
    $("game-mode").closest("label").hidden = true;
    $("bot-match-options").hidden = true;
    $("btn-new-white").parentElement.hidden = true;
  };
  window.addEventListener("pageshow", syncGameMode);

  return {
    async start(state) {
      var boardColor = state.color === "v" ? "w" : state.color;
      if (game.duo) game.duo.tokens = state.tokens; // read by LLM Chess when the board starts
      var configured = Promise.resolve();
      var ready = afterPosition(0, function () {
        if (variant === "scp-096" || variant === "alternating-colors") {
          var command = variant === "scp-096" ? "ucinewgame duoseed " + state.seed : "ucinewgame duo";
          var confirmation = variant === "scp-096" ? "Duo seed " + state.seed : "Duo alternating colors";
          var request = engine.request;
          engine.request = function (commands, done, onLine) {
            if (commands[0] !== "ucinewgame") return request(commands, done, onLine);
            var result = request([command, ...commands.slice(1)], done, onLine);
            configured = result.then(function (lines) {
              if (!lines.includes("info string " + confirmation)) {
                throw new Error("This variant needs a Duo-aware engine build.");
              }
            });
            return result;
          };
          try { boardStart(boardColor, false, true); } finally { engine.request = request; }
        } else if (variant === "chess960") {
          $("chess960-position").value = state.seed % 960;
          $("chess960-position").disabled = true;
          boardStart(boardColor, false, true);
        } else if (variant === "courier") {
          var randomFen = randomCourierFen;
          randomCourierFen = function () {
            return START_FEN + " courier=" + FILES[state.seed & 7] + "2," + FILES[(state.seed >>> 3) & 7] + "7";
          };
          try { boardStart(boardColor, false, true); } finally { randomCourierFen = randomFen; }
        } else boardStart(boardColor, false, true);
      });
      await Promise.all([ready, configured]);
    },
    move(move) {
      return afterPosition(game.moves.length + 1, function () { boardMove(move); });
    }
  };
};
