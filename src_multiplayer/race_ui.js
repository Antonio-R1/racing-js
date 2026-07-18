/*
 * Copyright (c) 2021-2026 Antonio-R1
 * License: https://github.com/Antonio-R1/racing-js/blob/main/LICENSE | GNU AGPLv3
 *
 * User interface of the multiplayer rally game:
 * the start dialog, the head-up display with the players and the tasks,
 * the settings overlay and small toast notifications.
 * The user interface is created with HTML elements on top of the canvas.
 */

var raceUiStyle = `
.race-ui-overlay {
   position: absolute;
   top: 0;
   left: 0;
   right: 0;
   bottom: 0;
   display: flex;
   align-items: center;
   justify-content: center;
   background: rgba(8, 10, 18, 0.55);
   backdrop-filter: blur(3px);
   z-index: 300;
   font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
}
.race-ui-dialog {
   width: min(680px, 92%);
   max-height: 92%;
   overflow-y: auto;
   background: linear-gradient(160deg, #232735 0%, #171a24 100%);
   color: #e8eaf0;
   border: 1px solid #3a4054;
   border-radius: 14px;
   box-shadow: 0 18px 50px rgba(0, 0, 0, 0.6);
   padding: 22px 26px;
   box-sizing: border-box;
   text-align: left;
}
.race-ui-dialog h1 {
   margin: 0 0 2px 0;
   font-size: 26px;
   letter-spacing: 1px;
}
.race-ui-dialog h1 span {
   color: #ffb300;
}
.race-ui-subtitle {
   margin: 0 0 16px 0;
   color: #9aa1b5;
   font-size: 13px;
}
.race-ui-tabs {
   display: flex;
   gap: 6px;
   margin-bottom: 16px;
}
.race-ui-tab {
   flex: 1;
   padding: 9px 6px;
   text-align: center;
   background: #2a2f40;
   color: #c7ccdb;
   border: 1px solid #3a4054;
   border-radius: 8px;
   cursor: pointer;
   font-size: 14px;
   user-select: none;
}
.race-ui-tab.race-ui-tab-active {
   background: #ffb300;
   border-color: #ffb300;
   color: #1b1d26;
   font-weight: bold;
}
.race-ui-row {
   display: flex;
   align-items: center;
   gap: 10px;
   margin: 10px 0;
   flex-wrap: wrap;
}
.race-ui-row label {
   min-width: 110px;
   color: #c7ccdb;
   font-size: 14px;
}
.race-ui-dialog input[type="text"], .race-ui-dialog textarea {
   background: #14161f;
   color: #e8eaf0;
   border: 1px solid #3a4054;
   border-radius: 6px;
   padding: 8px 10px;
   font-size: 14px;
   outline: none;
   box-sizing: border-box;
}
.race-ui-dialog input[type="text"]:focus, .race-ui-dialog textarea:focus {
   border-color: #ffb300;
}
.race-ui-dialog textarea {
   width: 100%;
   resize: vertical;
   font-family: monospace;
   font-size: 12px;
}
.race-ui-button {
   background: #2f6fed;
   color: #ffffff;
   border: none;
   border-radius: 7px;
   padding: 9px 16px;
   font-size: 14px;
   cursor: pointer;
}
.race-ui-button:hover {
   filter: brightness(1.15);
}
.race-ui-button:disabled {
   background: #3a4054;
   color: #858ca0;
   cursor: default;
}
.race-ui-button.race-ui-button-primary {
   background: #ffb300;
   color: #1b1d26;
   font-weight: bold;
   padding: 10px 26px;
}
.race-ui-button.race-ui-button-secondary {
   background: #2a2f40;
   color: #c7ccdb;
   border: 1px solid #3a4054;
}
.race-ui-panel {
   background: rgba(20, 22, 31, 0.6);
   border: 1px solid #303649;
   border-radius: 10px;
   padding: 12px 14px;
   margin: 12px 0;
}
.race-ui-panel-title {
   font-size: 13px;
   text-transform: uppercase;
   letter-spacing: 1px;
   color: #9aa1b5;
   margin-bottom: 8px;
}
.race-ui-step {
   display: flex;
   gap: 10px;
   margin: 10px 0;
}
.race-ui-step-number {
   flex-shrink: 0;
   width: 22px;
   height: 22px;
   border-radius: 50%;
   background: #ffb300;
   color: #1b1d26;
   font-weight: bold;
   font-size: 13px;
   display: flex;
   align-items: center;
   justify-content: center;
   margin-top: 1px;
}
.race-ui-step-content {
   flex: 1;
   font-size: 13px;
   color: #c7ccdb;
}
.race-ui-players {
   min-height: 24px;
}
.race-ui-player {
   display: flex;
   align-items: center;
   gap: 8px;
   padding: 3px 0;
   font-size: 14px;
}
.race-ui-status-dot {
   width: 9px;
   height: 9px;
   border-radius: 50%;
   background: #4caf50;
   flex-shrink: 0;
}
.race-ui-status-dot.race-ui-status-disconnected {
   background: #e53935;
}
.race-ui-status-dot.race-ui-status-connecting {
   background: #ffb300;
}
.race-ui-note {
   font-size: 12px;
   color: #9aa1b5;
   border-left: 3px solid #ffb300;
   padding-left: 10px;
   margin-top: 14px;
}
.race-ui-buttons {
   display: flex;
   justify-content: flex-end;
   gap: 10px;
   margin-top: 18px;
}
.race-ui-hud {
   position: absolute;
   top: 10px;
   left: 10px;
   min-width: 190px;
   background: rgba(15, 17, 26, 0.72);
   border: 1px solid rgba(90, 100, 130, 0.35);
   border-radius: 10px;
   padding: 10px 12px;
   color: #e8eaf0;
   font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
   font-size: 13px;
   z-index: 200;
   pointer-events: none;
   user-select: none;
}
.race-ui-hud-score {
   font-size: 19px;
   font-weight: bold;
   color: #ffb300;
}
.race-ui-hud-task-title {
   font-size: 14px;
   font-weight: bold;
   color: #7fd4ff;
   margin-bottom: 2px;
}
.race-ui-hud-task-detail {
   font-size: 12px;
   color: #c7ccdb;
   line-height: 1.4;
   margin-bottom: 6px;
   max-width: 230px;
}
.race-ui-hud-guidance {
   display: flex;
   align-items: center;
   gap: 8px;
   margin-bottom: 6px;
}
.race-ui-hud-surface {
   font-size: 12px;
   color: #c7ccdb;
   margin-bottom: 4px;
}
.race-ui-hud-surface b {
   color: #ffffff;
}
.race-ui-hud-arrow {
   display: inline-block;
   font-size: 24px;
   color: #ffb300;
   width: 28px;
   text-align: center;
}
.race-ui-hud-distance {
   font-size: 15px;
   color: #ffffff;
}
.race-ui-hud-tasks {
   margin: 6px 0;
   color: #c7ccdb;
   line-height: 1.5;
}
.race-ui-hud-players-title {
   margin-top: 6px;
   font-size: 11px;
   text-transform: uppercase;
   letter-spacing: 1px;
   color: #9aa1b5;
}
.race-ui-gear {
   position: absolute;
   top: 10px;
   right: 10px;
   width: 38px;
   height: 38px;
   border-radius: 50%;
   background: rgba(15, 17, 26, 0.72);
   border: 1px solid rgba(90, 100, 130, 0.35);
   color: #e8eaf0;
   font-size: 20px;
   cursor: pointer;
   z-index: 200;
}
.race-ui-gear:hover {
   background: rgba(40, 44, 60, 0.9);
}
.race-ui-toasts {
   position: absolute;
   top: 60px;
   right: 10px;
   display: flex;
   flex-direction: column;
   gap: 6px;
   z-index: 250;
   pointer-events: none;
}
.race-ui-toast {
   background: rgba(15, 17, 26, 0.85);
   border-left: 3px solid #ffb300;
   color: #e8eaf0;
   font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
   font-size: 13px;
   padding: 8px 12px;
   border-radius: 6px;
   animation: race-ui-toast-in 0.25s ease-out;
}
@keyframes race-ui-toast-in {
   from { opacity: 0; transform: translateX(30px); }
   to { opacity: 1; transform: translateX(0); }
}
.race-ui-settings-row {
   display: flex;
   align-items: center;
   gap: 12px;
   margin: 12px 0;
}
.race-ui-settings-row label {
   flex: 1;
   font-size: 14px;
   color: #c7ccdb;
}
.race-ui-settings-row input[type="range"] {
   flex: 1;
   accent-color: #ffb300;
}
.race-ui-settings-row input[type="checkbox"] {
   accent-color: #ffb300;
   width: 17px;
   height: 17px;
}
.race-ui-settings-row select {
   background: #232839;
   color: #e8eaf2;
   border: 1px solid #454d66;
   border-radius: 6px;
   font-size: 14px;
   padding: 4px 8px;
}
.race-ui-settings-value {
   width: 60px;
   text-align: right;
   color: #9aa1b5;
   font-size: 13px;
}
.race-ui-click-overlay {
   z-index: 280;
   cursor: pointer;
}
.race-ui-click-hint {
   color: #ffffff;
   font-size: 26px;
   font-weight: bold;
   text-align: center;
   text-shadow: 0 2px 12px rgba(0, 0, 0, 0.8);
   padding: 18px 30px;
   border: 2px solid rgba(255, 179, 0, 0.8);
   border-radius: 12px;
   background: rgba(15, 17, 26, 0.6);
   animation: race-ui-click-hint-pulse 1.6s ease-in-out infinite;
   user-select: none;
}
@keyframes race-ui-click-hint-pulse {
   0% { transform: scale(1); }
   50% { transform: scale(1.05); }
   100% { transform: scale(1); }
}
.race-ui-trophy {
   position: absolute;
   top: 10px;
   right: 56px;
   width: 38px;
   height: 38px;
   border-radius: 50%;
   background: rgba(15, 17, 26, 0.72);
   border: 1px solid rgba(90, 100, 130, 0.35);
   color: #ffb300;
   font-size: 19px;
   cursor: pointer;
   z-index: 200;
}
.race-ui-trophy:hover {
   background: rgba(40, 44, 60, 0.9);
}
.race-ui-leaderboard-table {
   width: 100%;
   border-collapse: collapse;
   font-size: 14px;
   margin: 6px 0;
}
.race-ui-leaderboard-table th {
   text-align: left;
   font-size: 12px;
   text-transform: uppercase;
   letter-spacing: 1px;
   color: #9aa1b5;
   font-weight: normal;
   padding: 6px 10px;
   border-bottom: 1px solid #3a4054;
}
.race-ui-leaderboard-table td {
   padding: 8px 10px;
   border-bottom: 1px solid #262b3a;
   color: #e8eaf0;
}
.race-ui-leaderboard-table tr:last-child td {
   border-bottom: none;
}
.race-ui-leaderboard-table td.race-ui-leaderboard-number {
   text-align: right;
   font-variant-numeric: tabular-nums;
}
.race-ui-leaderboard-table th.race-ui-leaderboard-number {
   text-align: right;
}
.race-ui-leaderboard-rank {
   display: inline-flex;
   align-items: center;
   justify-content: center;
   width: 24px;
   height: 24px;
   border-radius: 50%;
   background: #2a2f40;
   color: #c7ccdb;
   font-weight: bold;
   font-size: 13px;
}
.race-ui-leaderboard-rank.race-ui-leaderboard-rank-1 {
   background: #ffb300;
   color: #1b1d26;
}
.race-ui-leaderboard-rank.race-ui-leaderboard-rank-2 {
   background: #b8c2d0;
   color: #1b1d26;
}
.race-ui-leaderboard-rank.race-ui-leaderboard-rank-3 {
   background: #b07040;
   color: #1b1d26;
}
.race-ui-leaderboard-self td {
   background: rgba(255, 179, 0, 0.08);
}
.race-ui-leaderboard-score {
   color: #ffb300;
   font-weight: bold;
}
.race-ui-leaderboard-disconnected {
   color: #858ca0;
   font-style: italic;
}
`;

class RaceUI {

   constructor () {
      if (!document.getElementById ("race_ui_style")) {
         let style = document.createElement ("style");
         style.id = "race_ui_style";
         style.textContent = raceUiStyle;
         document.head.appendChild (style);
      }
      this.container = document.getElementById ("div_plane");
      this.startDialogOverlay = null;
      this.hud = null;
      this.gearButton = null;
      this.toasts = null;
      this.settingsOverlay = null;
      this.infoOverlay = null;
      this.leaderboardOverlay = null;
      this.trophyButton = null;
      this.clickToContinueOverlay = null;
      this.clickToContinueText = null;
   }

   _element (tag, className, parent, html) {
      let element = document.createElement (tag);
      if (className) {
         element.className = className;
      }
      if (html!==undefined) {
         element.innerHTML = html;
      }
      if (parent) {
         parent.appendChild (element);
      }
      return element;
   }

   _copyToClipboard (text) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
         navigator.clipboard.writeText (text).catch (() => {});
      }
   }

   /*
    * shows the start dialog of the game with the three modes
    * "play alone", "host" and "join"
    */
   showStartDialog (callbacks) {
      this.closeStartDialog ();
      let ui = this;
      this.startDialogCallbacks = callbacks;
      let overlay = this._element ("div", "race-ui-overlay", this.container);
      this.startDialogOverlay = overlay;
      let dialog = this._element ("div", "race-ui-dialog", overlay);

      this._element ("h1", null, dialog, "RALLY <span>Multiplayer</span>");
      this._element ("p", "race-ui-subtitle", dialog,
                     "Race through a procedurally generated world &ndash; on foot, by car and by airplane.");

      // tabs for the mode
      let tabs = this._element ("div", "race-ui-tabs", dialog);
      let tabSingle = this._element ("div", "race-ui-tab race-ui-tab-active", tabs, "Play alone");
      let tabHost = this._element ("div", "race-ui-tab", tabs, "Create a game");
      let tabJoin = this._element ("div", "race-ui-tab", tabs, "Join a game");
      this.mode = "single";

      // user name and seed
      let rowName = this._element ("div", "race-ui-row", dialog);
      this._element ("label", null, rowName, "User name");
      let inputUsername = this._element ("input", null, rowName);
      inputUsername.type = "text";
      inputUsername.maxLength = 15;
      inputUsername.placeholder = "your name";
      this.inputUsername = inputUsername;

      let rowSeed = this._element ("div", "race-ui-row", dialog);
      this._element ("label", null, rowSeed, "Seed of the world");
      let inputSeed = this._element ("input", null, rowSeed);
      inputSeed.type = "text";
      inputSeed.value = Math.floor (1000000*Math.random ()).toString ();
      this.inputSeed = inputSeed;
      let buttonRandomSeed = this._element ("button", "race-ui-button race-ui-button-secondary", rowSeed, "&#127922; random");
      buttonRandomSeed.onclick = function () {
         inputSeed.value = Math.floor (1000000*Math.random ()).toString ();
      };
      this.rowSeed = rowSeed;

      // panel of the host mode
      let panelHost = this._element ("div", "race-ui-panel", dialog);
      panelHost.style.display = "none";
      this.panelHost = panelHost;
      this._element ("div", "race-ui-panel-title", panelHost, "Invite players");

      let step1 = this._element ("div", "race-ui-step", panelHost);
      this._element ("div", "race-ui-step-number", step1, "1");
      let step1Content = this._element ("div", "race-ui-step-content", step1,
         "Create an invitation link and send it to the player you want to invite.<br>");
      let buttonCreateInvitation = this._element ("button", "race-ui-button", step1Content, "Create invitation link");
      buttonCreateInvitation.style.margin = "6px 0";
      let textareaInvitation = this._element ("textarea", null, step1Content);
      textareaInvitation.rows = 2;
      textareaInvitation.readOnly = true;
      textareaInvitation.placeholder = "the invitation link appears here";
      this.textareaInvitation = textareaInvitation;
      let buttonCopyInvitation = this._element ("button", "race-ui-button race-ui-button-secondary", step1Content, "copy");
      buttonCopyInvitation.onclick = () => this._copyToClipboard (textareaInvitation.value);

      this.divHostStatus = this._element ("div", "race-ui-step-content", panelHost, "");
      this.divHostStatus.style.margin = "4px 0 4px 32px";

      let step2 = this._element ("div", "race-ui-step", panelHost);
      this._element ("div", "race-ui-step-number", step2, "2");
      let step2Content = this._element ("div", "race-ui-step-content", step2,
         "The answer code of the invited player is added automatically when possible. "+
         "Otherwise paste the answer code which the invited player sends back to you "+
         "and add the player manually.<br>");
      let textareaAnswer = this._element ("textarea", null, step2Content);
      textareaAnswer.rows = 2;
      textareaAnswer.placeholder = "answer code of the invited player";
      this.textareaAnswer = textareaAnswer;
      let buttonAddPlayer = this._element ("button", "race-ui-button", step2Content, "Add player");
      buttonAddPlayer.style.margin = "6px 0";

      let step3 = this._element ("div", "race-ui-step", panelHost);
      this._element ("div", "race-ui-step-number", step3, "3");
      this._element ("div", "race-ui-step-content", step3,
         "Repeat the steps for every player and start the race with the \"Start\" button.");

      this._element ("div", "race-ui-panel-title", panelHost, "Players");
      this.divPlayers = this._element ("div", "race-ui-players", panelHost,
                                       "<i style='color: #9aa1b5'>no players added yet</i>");

      // panel of the join mode
      let panelJoin = this._element ("div", "race-ui-panel", dialog);
      panelJoin.style.display = "none";
      this.panelJoin = panelJoin;
      this._element ("div", "race-ui-panel-title", panelJoin, "Join a game");

      let joinStep1 = this._element ("div", "race-ui-step", panelJoin);
      this._element ("div", "race-ui-step-number", joinStep1, "1");
      let joinStep1Content = this._element ("div", "race-ui-step-content", joinStep1,
         "The invitation is filled in automatically when this page has been opened with an invitation link. "+
         "Otherwise paste it here.<br>");
      let textareaOffer = this._element ("textarea", null, joinStep1Content);
      textareaOffer.rows = 2;
      textareaOffer.placeholder = "invitation link or code";
      this.textareaOffer = textareaOffer;
      let buttonJoin = this._element ("button", "race-ui-button", joinStep1Content, "Connect");
      buttonJoin.style.margin = "6px 0";
      this.buttonJoin = buttonJoin;

      // The step with the answer code is hidden as long as the answer
      // code can be transferred to the host automatically. It is only
      // shown when the code has to be sent back manually.
      let joinStep2 = this._element ("div", "race-ui-step", panelJoin);
      joinStep2.style.display = "none";
      this.joinStep2 = joinStep2;
      this._element ("div", "race-ui-step-number", joinStep2, "2");
      let joinStep2Content = this._element ("div", "race-ui-step-content", joinStep2,
         "Send this answer code back to the host, e.g. with a messenger.<br>");
      let textareaAnswerClient = this._element ("textarea", null, joinStep2Content);
      textareaAnswerClient.rows = 2;
      textareaAnswerClient.readOnly = true;
      textareaAnswerClient.placeholder = "your answer code appears here";
      this.textareaAnswerClient = textareaAnswerClient;
      let buttonCopyAnswer = this._element ("button", "race-ui-button race-ui-button-secondary", joinStep2Content, "copy");
      buttonCopyAnswer.onclick = () => this._copyToClipboard (textareaAnswerClient.value);

      this.divJoinStatus = this._element ("div", "race-ui-step-content", panelJoin, "");
      this.divJoinStatus.style.marginTop = "8px";

      this._element ("div", "race-ui-note", dialog,
         "The multiplayer mode uses direct WebRTC peer-to-peer connections without any game server. "+
         "The whole world is simulated by the player who creates the game. "+
         "<b>When both players are behind symmetric NATs, the connection cannot be established</b> "+
         "(that would require a TURN relay server) &ndash; in this case try a different network, "+
         "e.g. a mobile hotspot.");

      let buttons = this._element ("div", "race-ui-buttons", dialog);
      let buttonCancel = this._element ("button", "race-ui-button race-ui-button-secondary", buttons, "Cancel");
      let buttonStart = this._element ("button", "race-ui-button race-ui-button-primary", buttons, "Start");
      this.buttonStart = buttonStart;

      let selectTab = function (mode) {
         ui.mode = mode;
         tabSingle.classList.toggle ("race-ui-tab-active", mode==="single");
         tabHost.classList.toggle ("race-ui-tab-active", mode==="host");
         tabJoin.classList.toggle ("race-ui-tab-active", mode==="join");
         panelHost.style.display = mode==="host" ? "block" : "none";
         panelJoin.style.display = mode==="join" ? "block" : "none";
         ui.rowSeed.style.display = mode==="join" ? "none" : "flex";
         buttonStart.style.display = mode==="join" ? "none" : "inline-block";
      };
      tabSingle.onclick = () => selectTab ("single");
      tabHost.onclick = () => selectTab ("host");
      tabJoin.onclick = () => selectTab ("join");
      this.selectTab = selectTab;

      buttonCreateInvitation.onclick = function () {
         callbacks.onCreateInvitation ();
      };
      buttonAddPlayer.onclick = function () {
         callbacks.onAddPlayer (textareaAnswer.value);
      };
      buttonJoin.onclick = function () {
         callbacks.onJoin (textareaOffer.value);
      };
      buttonStart.onclick = function () {
         callbacks.onStart ({mode: ui.mode,
                             username: inputUsername.value.trim (),
                             seed: inputSeed.value.trim ()});
      };
      buttonCancel.onclick = function () {
         callbacks.onCancel ();
      };
   }

   getConfig () {
      return {mode: this.mode,
              username: this.inputUsername ? this.inputUsername.value.trim () : "",
              seed: this.inputSeed ? this.inputSeed.value.trim () : ""};
   }

   setInvitation (text) {
      if (this.textareaInvitation) {
         this.textareaInvitation.value = text;
      }
   }

   setAnswerCode (text) {
      if (this.textareaAnswerClient) {
         this.textareaAnswerClient.value = text;
      }
   }

   setJoinStatus (html) {
      if (this.divJoinStatus) {
         this.divJoinStatus.innerHTML = html;
      }
   }

   setHostStatus (html) {
      if (this.divHostStatus) {
         this.divHostStatus.innerHTML = html;
      }
   }

   /*
    * shows or hides the step of the join panel with the answer code
    * which has to be sent back to the host manually
    */
   setManualAnswerVisible (visible) {
      if (this.joinStep2) {
         this.joinStep2.style.display = visible ? "flex" : "none";
      }
   }

   setJoinButtonEnabled (enabled) {
      if (this.buttonJoin) {
         this.buttonJoin.disabled = !enabled;
      }
   }

   /*
    * Updates the list of the players in the start dialog.
    * "players" is an array of objects with "name" and "state"
    * ("connected", "connecting" or "disconnected").
    */
   setDialogPlayers (players) {
      if (!this.divPlayers) {
         return;
      }
      this.divPlayers.innerHTML = "";
      if (players.length===0) {
         this.divPlayers.innerHTML = "<i style='color: #9aa1b5'>no players added yet</i>";
         return;
      }
      for (let player of players) {
         let divPlayer = this._element ("div", "race-ui-player", this.divPlayers);
         let dotClass = "race-ui-status-dot";
         if (player.state==="connecting") {
            dotClass += " race-ui-status-connecting";
         }
         else if (player.state==="disconnected") {
            dotClass += " race-ui-status-disconnected";
         }
         this._element ("span", dotClass, divPlayer);
         this._element ("span", null, divPlayer).textContent = player.name+
            (player.state==="connecting" ? " (connecting ...)" : "");
      }
   }

   selectJoinMode (invitation) {
      if (this.selectTab) {
         this.selectTab ("join");
         this.textareaOffer.value = invitation;
      }
   }

   closeStartDialog () {
      if (this.startDialogOverlay) {
         this.startDialogOverlay.remove ();
         this.startDialogOverlay = null;
      }
   }

   /*
    * head-up display with the score, the tasks and the players
    */
   showHUD (onSettingsClick, onLeaderboardClick) {
      if (this.hud) {
         return;
      }
      this.hud = this._element ("div", "race-ui-hud", this.container);
      this.hudTaskTitle = this._element ("div", "race-ui-hud-task-title", this.hud, "");
      this.hudTaskDetail = this._element ("div", "race-ui-hud-task-detail", this.hud, "");
      let guidance = this._element ("div", "race-ui-hud-guidance", this.hud);
      this.hudArrow = this._element ("span", "race-ui-hud-arrow", guidance, "&#11014;");
      this.hudDistance = this._element ("span", "race-ui-hud-distance", guidance, "");
      this.hudGuidance = guidance;
      this.hudSurface = this._element ("div", "race-ui-hud-surface", this.hud, "");
      this._lastSurfaceText = "";
      this.hudScore = this._element ("div", "race-ui-hud-score", this.hud, "0");
      this.hudTasks = this._element ("div", "race-ui-hud-tasks", this.hud, "");
      this.hudPlayersTitle = this._element ("div", "race-ui-hud-players-title", this.hud, "Players");
      this.hudPlayers = this._element ("div", null, this.hud, "");

      this.gearButton = this._element ("button", "race-ui-gear", this.container, "&#9881;");
      this.gearButton.title = "settings";
      this.gearButton.onclick = onSettingsClick;

      // the button for reopening the leaderboard, only shown when
      // the own player has completed all tasks
      this.trophyButton = this._element ("button", "race-ui-trophy", this.container, "&#127942;");
      this.trophyButton.title = "leaderboard";
      this.trophyButton.style.display = "none";
      this.trophyButton.onclick = onLeaderboardClick;

      this.toasts = this._element ("div", "race-ui-toasts", this.container);
   }

   setLeaderboardButtonVisible (visible) {
      if (this.trophyButton) {
         this.trophyButton.style.display = visible ? "block" : "none";
      }
   }

   updateHUD ({score, taskTitle, taskDetail, tasks, players, connectedCount}) {
      if (!this.hud) {
         return;
      }
      this.hudTaskTitle.innerHTML = taskTitle;
      this.hudTaskDetail.innerHTML = taskDetail;
      this.hudScore.innerHTML = score+" points";
      this.hudTasks.innerHTML =
         "&#128176; 1. Coins (on foot): "+tasks.coins[0]+" / "+tasks.coins[1]+"<br>"+
         "&#127937; 2. Checkpoints (car): "+tasks.checkpoints[0]+" / "+tasks.checkpoints[1]+"<br>"+
         "&#128993; 3. Rings (airplane): "+tasks.rings[0]+" / "+tasks.rings[1];
      this.hudPlayersTitle.innerHTML = "Players ("+connectedCount+" / "+players.length+" connected)";
      this.hudPlayers.innerHTML = "";
      for (let player of players) {
         let divPlayer = this._element ("div", "race-ui-player", this.hudPlayers);
         let dotClass = "race-ui-status-dot"+(player.connected ? "" : " race-ui-status-disconnected");
         this._element ("span", dotClass, divPlayer);
         let name = this._element ("span", null, divPlayer);
         name.textContent = player.name+(player.self ? " (you)" : "")+" – "+player.score;
         if (player.self) {
            name.style.color = "#ffb300";
         }
      }
   }

   /*
    * Rotates the arrow of the head-up display which points into the
    * direction of the current target.
    * "angleDegrees" is relative to the view direction of the camera,
    * "null" hides the arrow.
    */
   /*
    * Shows the type of the surface below the own pilot or vehicle,
    * "null" hides the line, e.g. while flying.
    */
   setSurface (html) {
      if (!this.hud || html===this._lastSurfaceText) {
         return;
      }
      this._lastSurfaceText = html;
      if (html===null) {
         this.hudSurface.style.display = "none";
         return;
      }
      this.hudSurface.style.display = "block";
      this.hudSurface.innerHTML = html;
   }

   /*
    * A fullscreen hint which asks the user to click, shown when the
    * race starts and when the game has lost the focus, because the
    * game only receives keyboard input and can only play audio when
    * it is focused.
    */
   showClickToContinue (text, onClick) {
      if (this.clickToContinueOverlay) {
         this.clickToContinueText.innerHTML = text;
         return;
      }
      let ui = this;
      let overlay = this._element ("div", "race-ui-overlay race-ui-click-overlay", this.container);
      this.clickToContinueOverlay = overlay;
      this.clickToContinueText = this._element ("div", "race-ui-click-hint", overlay, text);
      overlay.onclick = function () {
         ui.hideClickToContinue ();
         if (onClick) {
            onClick ();
         }
      };
   }

   hideClickToContinue () {
      if (this.clickToContinueOverlay) {
         this.clickToContinueOverlay.remove ();
         this.clickToContinueOverlay = null;
         this.clickToContinueText = null;
      }
   }

   isClickToContinueShown () {
      return !!this.clickToContinueOverlay;
   }

   setGuidance (angleDegrees, distanceText) {
      if (!this.hud) {
         return;
      }
      if (angleDegrees===null) {
         this.hudGuidance.style.display = "none";
         return;
      }
      this.hudGuidance.style.display = "flex";
      this.hudArrow.style.transform = "rotate("+angleDegrees.toFixed (1)+"deg)";
      this.hudDistance.textContent = distanceText;
   }

   toast (text) {
      if (!this.toasts) {
         return;
      }
      let toast = this._element ("div", "race-ui-toast", this.toasts);
      toast.textContent = text;
      window.setTimeout (function () {
         toast.style.transition = "opacity 0.5s";
         toast.style.opacity = "0";
         window.setTimeout (() => toast.remove (), 500);
      }, 4500);
   }

   /*
    * settings overlay with graphics and sound settings
    */
   showSettings (settings, callbacks) {
      this.hideSettings ();
      let ui = this;
      let overlay = this._element ("div", "race-ui-overlay", this.container);
      this.settingsOverlay = overlay;
      let dialog = this._element ("div", "race-ui-dialog", overlay);
      dialog.style.width = "min(460px, 92%)";
      this._element ("h1", null, dialog, "<span>Settings</span>");

      let panelGraphics = this._element ("div", "race-ui-panel", dialog);
      this._element ("div", "race-ui-panel-title", panelGraphics, "Graphics");

      let rowDistance = this._element ("div", "race-ui-settings-row", panelGraphics);
      this._element ("label", null, rowDistance, "Draw distance");
      let inputDistance = this._element ("input", null, rowDistance);
      inputDistance.type = "range";
      inputDistance.min = "800";
      inputDistance.max = "2400";
      inputDistance.step = "100";
      inputDistance.value = settings.drawDistance;
      let valueDistance = this._element ("div", "race-ui-settings-value", rowDistance, settings.drawDistance+" m");

      let rowQuality = this._element ("div", "race-ui-settings-row", panelGraphics);
      this._element ("label", null, rowQuality, "Graphics quality");
      let inputQuality = this._element ("select", null, rowQuality);
      for (let quality of [["low", "Low"], ["medium", "Medium"], ["high", "High"]]) {
         let option = this._element ("option", null, inputQuality, quality[1]);
         option.value = quality[0];
      }
      inputQuality.value = settings.quality ? settings.quality : "medium";

      let rowGrass = this._element ("div", "race-ui-settings-row", panelGraphics);
      this._element ("label", null, rowGrass, "Grass");
      let inputGrass = this._element ("input", null, rowGrass);
      inputGrass.type = "checkbox";
      inputGrass.checked = settings.grass!==false;

      let rowTrees = this._element ("div", "race-ui-settings-row", panelGraphics);
      this._element ("label", null, rowTrees, "Detailed 3d trees near the camera");
      let inputTrees = this._element ("input", null, rowTrees);
      inputTrees.type = "checkbox";
      inputTrees.checked = settings.detailedTrees;

      let rowFps = this._element ("div", "race-ui-settings-row", panelGraphics);
      this._element ("label", null, rowFps, "Limit the frame rate to 30 FPS");
      let inputFps = this._element ("input", null, rowFps);
      inputFps.type = "checkbox";
      inputFps.checked = settings.throttleFps;

      let panelSound = this._element ("div", "race-ui-panel", dialog);
      this._element ("div", "race-ui-panel-title", panelSound, "Sound");

      let rowVolume = this._element ("div", "race-ui-settings-row", panelSound);
      this._element ("label", null, rowVolume, "Volume");
      let inputVolume = this._element ("input", null, rowVolume);
      inputVolume.type = "range";
      inputVolume.min = "0";
      inputVolume.max = "100";
      inputVolume.value = Math.round (100*settings.volume);
      let valueVolume = this._element ("div", "race-ui-settings-value", rowVolume, Math.round (100*settings.volume)+" %");

      let applySettings = function () {
         valueDistance.innerHTML = inputDistance.value+" m";
         valueVolume.innerHTML = inputVolume.value+" %";
         callbacks.onChange ({drawDistance: parseInt (inputDistance.value),
                              quality: inputQuality.value,
                              grass: inputGrass.checked,
                              detailedTrees: inputTrees.checked,
                              throttleFps: inputFps.checked,
                              volume: 0.01*parseInt (inputVolume.value)});
      };
      inputDistance.oninput = applySettings;
      inputQuality.onchange = applySettings;
      inputGrass.onchange = applySettings;
      inputTrees.onchange = applySettings;
      inputFps.onchange = applySettings;
      inputVolume.oninput = applySettings;

      let buttons = this._element ("div", "race-ui-buttons", dialog);
      let buttonMainMenu = this._element ("button", "race-ui-button race-ui-button-secondary", buttons, "Main menu");
      let buttonResume = this._element ("button", "race-ui-button race-ui-button-primary", buttons, "Resume");
      buttonMainMenu.onclick = function () {
         ui.hideSettings ();
         callbacks.onMainMenu ();
      };
      buttonResume.onclick = function () {
         ui.hideSettings ();
         if (callbacks.onClose) {
            callbacks.onClose ();
         }
      };
   }

   hideSettings () {
      if (this.settingsOverlay) {
         this.settingsOverlay.remove ();
         this.settingsOverlay = null;
      }
   }

   isSettingsShown () {
      return this.settingsOverlay!==null;
   }

   /*
    * The leaderboard shown when all tasks have been completed, styled
    * like the other menus. "players" is an array of objects with the
    * properties "name", "score", "coins", "coinsRequired",
    * "checkpoints", "checkpointsCount", "rings", "ringsRequired",
    * "connected" and "self".
    */
   showLeaderboard (players) {
      this.hideLeaderboard ();
      let ui = this;
      let overlay = this._element ("div", "race-ui-overlay", this.container);
      this.leaderboardOverlay = overlay;
      let dialog = this._element ("div", "race-ui-dialog", overlay);
      dialog.style.width = "min(560px, 92%)";
      this._element ("h1", null, dialog, "&#127942; <span>Leaderboard</span>");
      this._element ("p", "race-ui-subtitle", dialog, "Final standings of the rally");

      let sortedPlayers = players.slice ().sort ((a, b) => b.score-a.score);

      let panel = this._element ("div", "race-ui-panel", dialog);
      let table = this._element ("table", "race-ui-leaderboard-table", panel);
      let headerRow = this._element ("tr", null, table);
      this._element ("th", null, headerRow, "#");
      this._element ("th", null, headerRow, "Player");
      this._element ("th", "race-ui-leaderboard-number", headerRow, "&#128176; Coins");
      this._element ("th", "race-ui-leaderboard-number", headerRow, "&#127937; Checkpoints");
      this._element ("th", "race-ui-leaderboard-number", headerRow, "&#128993; Rings");
      this._element ("th", "race-ui-leaderboard-number", headerRow, "Score");

      for (let i=0; i<sortedPlayers.length; i++) {
         let player = sortedPlayers[i];
         let row = this._element ("tr", player.self ? "race-ui-leaderboard-self" : null, table);
         let rankCell = this._element ("td", null, row);
         this._element ("span", "race-ui-leaderboard-rank race-ui-leaderboard-rank-"+(i+1), rankCell, (i+1).toString ());
         let nameCell = this._element ("td", player.connected ? null : "race-ui-leaderboard-disconnected", row);
         nameCell.textContent = player.name+(player.self ? " (you)" : "")+
                                (player.connected ? "" : " (disconnected)");
         this._element ("td", "race-ui-leaderboard-number", row,
                        player.coins+" / "+player.coinsRequired);
         this._element ("td", "race-ui-leaderboard-number", row,
                        player.checkpoints+" / "+player.checkpointsCount);
         this._element ("td", "race-ui-leaderboard-number", row,
                        player.rings+" / "+player.ringsRequired);
         this._element ("td", "race-ui-leaderboard-number race-ui-leaderboard-score", row,
                        player.score.toString ());
      }

      this._element ("div", "race-ui-note", dialog,
         "You can reopen the leaderboard at any time with the &#127942; button at the top right.");

      let buttons = this._element ("div", "race-ui-buttons", dialog);
      let buttonClose = this._element ("button", "race-ui-button race-ui-button-primary", buttons, "Close");
      buttonClose.onclick = function () {
         ui.hideLeaderboard ();
         if (canvas) {
            canvas.focus ();
         }
      };
   }

   hideLeaderboard () {
      if (this.leaderboardOverlay) {
         this.leaderboardOverlay.remove ();
         this.leaderboardOverlay = null;
      }
   }

   isLeaderboardShown () {
      return !!this.leaderboardOverlay;
   }

   /*
    * simple dialog with a title, a text and an "ok" button
    */
   showInfoDialog (title, text, onOk) {
      if (this.infoOverlay) {
         this.infoOverlay.remove ();
      }
      let ui = this;
      let overlay = this._element ("div", "race-ui-overlay", this.container);
      this.infoOverlay = overlay;
      let dialog = this._element ("div", "race-ui-dialog", overlay);
      dialog.style.width = "min(420px, 92%)";
      this._element ("h1", null, dialog, title);
      this._element ("div", "race-ui-step-content", dialog, text);
      let buttons = this._element ("div", "race-ui-buttons", dialog);
      let buttonOk = this._element ("button", "race-ui-button race-ui-button-primary", buttons, "ok");
      buttonOk.onclick = function () {
         overlay.remove ();
         ui.infoOverlay = null;
         if (onOk) {
            onOk ();
         }
      };
   }

   destroy () {
      this.closeStartDialog ();
      this.hideSettings ();
      this.hideLeaderboard ();
      this.hideClickToContinue ();
      if (this.infoOverlay) {
         this.infoOverlay.remove ();
         this.infoOverlay = null;
      }
      if (this.hud) {
         this.hud.remove ();
         this.hud = null;
      }
      if (this.gearButton) {
         this.gearButton.remove ();
         this.gearButton = null;
      }
      if (this.trophyButton) {
         this.trophyButton.remove ();
         this.trophyButton = null;
      }
      if (this.toasts) {
         this.toasts.remove ();
         this.toasts = null;
      }
   }
}

export default RaceUI;
