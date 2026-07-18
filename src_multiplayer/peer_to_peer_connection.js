/*
 * Copyright (c) 2021-2026 Antonio-R1
 * License: https://github.com/Antonio-R1/racing-js/blob/main/LICENSE | GNU AGPLv3
 *
 * Networking code of the multiplayer rally game: the WebRTC
 * peer-to-peer connection between the host and one player and the
 * helper functions for encoding the signaling messages.
 */

/*
 * helper functions for encoding the WebRTC session descriptions
 * as short strings which can be shared as a link or via a messenger
 */
function _bytesToBase64Url (bytes) {
   let string = "";
   for (let i=0; i<bytes.length; i++) {
      string += String.fromCharCode (bytes[i]);
   }
   return btoa (string).replace (/\+/g, "-").replace (/\//g, "_").replace (/=+$/, "");
}

function _base64UrlToBytes (string) {
   string = string.replace (/-/g, "+").replace (/_/g, "/");
   while (string.length%4 !== 0) {
      string += "=";
   }
   let binaryString = atob (string);
   let bytes = new Uint8Array (binaryString.length);
   for (let i=0; i<binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt (i);
   }
   return bytes;
}

async function _transformBytes (bytes, transformStream) {
   let stream = new Blob([bytes]).stream ().pipeThrough (transformStream);
   let arrayBuffer = await new Response (stream).arrayBuffer ();
   return new Uint8Array (arrayBuffer);
}

/*
 * The object is converted to JSON and compressed with the deflate
 * algorithm when supported by the browser. The first character
 * indicates whether the string has been compressed.
 */
async function encodeSignalingMessage (object) {
   let bytes = new TextEncoder ().encode (JSON.stringify (object));
   if (typeof CompressionStream !== "undefined") {
      try {
         let compressedBytes = await _transformBytes (bytes, new CompressionStream ("deflate-raw"));
         return "1"+_bytesToBase64Url (compressedBytes);
      }
      catch (exception) {
         console.warn (exception);
      }
   }
   return "0"+_bytesToBase64Url (bytes);
}

async function decodeSignalingMessage (string) {
   string = string.trim ();
   let compressed = string.charAt (0)==="1";
   let bytes = _base64UrlToBytes (string.substring (1));
   if (compressed) {
      bytes = await _transformBytes (bytes, new DecompressionStream ("deflate-raw"));
   }
   return JSON.parse (new TextDecoder ().decode (bytes));
}

/*
 * A WebRTC peer-to-peer connection between the host, which runs the
 * physics simulation, and one player.
 * Since this game can be served by a simple static web server, no
 * signaling server is available. The offer of the host is shared as
 * an invitation link and the answer of the invited player is sent
 * back to the host manually, e.g. with a messenger. Therefore, the
 * connection waits for the ICE candidates to be gathered before
 * creating the invitation link and the answer code ("non-trickle ICE").
 *
 * Two data channels are used:
 *  - "objects": reliable and ordered, used for events like starting
 *    the race, key events and entering or leaving vehicles
 *  - "transforms": unreliable and unordered, used for the frequently
 *    sent transforms of the objects for saving bandwidth and for
 *    keeping the latency low, as a lost packet is replaced by a
 *    newer one anyway
 */
class PeerToPeerConnection {

   constructor (isHost) {
      let configuration = {iceServers: [{urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"]}]};
      this.rtcPeerConnection = new RTCPeerConnection (configuration);
      this.dataChannelObjects = null;
      this.dataChannelTransforms = null;
      this.onOpenCallback = null;
      this.onCloseCallback = null;
      this.onMessageCallback = null;
      this.onMessageObjectsCallback = null;
      this.username = null;
      this.index = undefined;
      this.opened = false;
      this._openDataChannels = 0;
      this.closedReported = false;
      this.lastReceiveTime = window.performance.now ();
      // The heartbeat timeout is only armed when a message has been
      // received after the start of the race: generating the world
      // can take longer than the timeout, so a peer which is still
      // generating must not be considered disconnected.
      this.heartbeatArmed = false;

      let connection = this;
      this.rtcPeerConnection.onconnectionstatechange = function () {
         let state = connection.rtcPeerConnection.connectionState;
         if (state==="connected") {
            // fallback for data channels whose "open" event fired
            // before the handlers had been attached
            if (connection.dataChannelObjects) {
               connection._checkDataChannelAlreadyOpen (connection.dataChannelObjects);
            }
            if (connection.dataChannelTransforms) {
               connection._checkDataChannelAlreadyOpen (connection.dataChannelTransforms);
            }
         }
         if (state==="failed" || state==="closed") {
//            connection._handleConnectionLost ();
         }
      };
      if (isHost) {
         this._initDataChannelObjects (this.rtcPeerConnection.createDataChannel ("objects"));
         this._initDataChannelTransforms (this.rtcPeerConnection.createDataChannel ("transforms",
                                                                                    {ordered: false, maxRetransmits: 0}));
      }
      else {
         this.rtcPeerConnection.ondatachannel = function (event) {
            if (event.channel.label==="objects") {
               connection._initDataChannelObjects (event.channel);
            }
            else if (event.channel.label==="transforms") {
               connection._initDataChannelTransforms (event.channel);
            }
         };
      }
   }

   _initDataChannelObjects (dataChannel) {
      let connection = this;
      dataChannel.binaryType = "arraybuffer";
      this.dataChannelObjects = dataChannel;
      dataChannel.onopen = () => connection._handleDataChannelOpen (dataChannel);
      dataChannel.onclose = () => connection._handleDataChannelClose (dataChannel);
      dataChannel.onmessage = function (event) {
         connection.lastReceiveTime = window.performance.now ();
         connection.heartbeatArmed = true;
         if (typeof event.data === "string") {
            if (connection.onMessageObjectsCallback) {
               connection.onMessageObjectsCallback (connection, JSON.parse (event.data));
            }
         }
         else if (connection.onMessageCallback) {
            connection.onMessageCallback (connection, new Float32Array (event.data));
         }
      };
      this._checkDataChannelAlreadyOpen (dataChannel);
   }

   _initDataChannelTransforms (dataChannel) {
      let connection = this;
      dataChannel.binaryType = "arraybuffer";
      this.dataChannelTransforms = dataChannel;
      dataChannel.onopen = () => connection._handleDataChannelOpen (dataChannel);
      dataChannel.onclose = () => connection._handleDataChannelClose (dataChannel);
      dataChannel.onmessage = function (event) {
         connection.lastReceiveTime = window.performance.now ();
         connection.heartbeatArmed = true;
         if (connection.onMessageCallback) {
            connection.onMessageCallback (connection, new Float32Array (event.data));
         }
      };
      this._checkDataChannelAlreadyOpen (dataChannel);
   }

   /*
    * A data channel created by the other peer can already be open
    * when it is announced by the "datachannel" event: the "open"
    * event does not fire anymore in this case, so the state is
    * checked directly after attaching the handlers.
    */
   _checkDataChannelAlreadyOpen (dataChannel) {
      if (dataChannel.readyState==="open") {
         this._handleDataChannelOpen (dataChannel);
      }
   }

   /*
    * True when the connection can be used for the game. The state is
    * derived directly from the reliable data channel instead of
    * counted "open" events or the state of the peer connection,
    * because those are not reported reliably in every browser.
    */
   isConnected () {
      return !this.closedReported && this.dataChannelObjects!==null &&
             this.dataChannelObjects.readyState==="open";
   }

   /*
    * Called when the connection has been lost or could not be
    * established at all, e.g. because the other peer has closed the
    * tab of the browser or because no route between the peers has
    * been found. This is detected by the state of the connection, by
    * closed data channels and by a heartbeat timeout. The callback is
    * also fired for connections which have never been opened, so that
    * a failed join attempt becomes visible instead of hanging
    * forever.
    */
   _handleConnectionLost (force) {
      if (this.closedReported) {
         return;
      }
      // A reported "failed" or "closed" state while the data channel
      // is still usable is ignored: the state of the channel is the
      // ground truth. Only the heartbeat timeout may close a
      // connection whose channel still claims to be open.
      if (!force && this.isConnected ()) {
         return;
      }
      this.closedReported = true;
      this.opened = false;
      if (this.onCloseCallback) {
         this.onCloseCallback (this);
      }
   }

   _handleDataChannelOpen (dataChannel) {
      // counted at most once per channel, as the open state can be
      // detected by the "open" event and by the direct check
      if (dataChannel.openCounted) {
         return;
      }
      dataChannel.openCounted = true;
      this._openDataChannels++;
      if (this._openDataChannels===2) {
         this.opened = true;
         this.lastReceiveTime = window.performance.now ();
         if (this.onOpenCallback) {
            this.onOpenCallback (this);
         }
      }
   }

   _handleDataChannelClose (dataChannel) {
      if (dataChannel.openCounted) {
         dataChannel.openCounted = false;
         this._openDataChannels--;
      }
      this._handleConnectionLost ();
   }

   /*
    * Waits for the gathering of the ICE candidates before the
    * invitation link or the answer code is created (non-trickle ICE),
    * but never longer than a moment, as the gathering does not reach
    * the "complete" state on every machine.
    */
   _waitForIceGathering () {
      let rtcPeerConnection = this.rtcPeerConnection;
      return new Promise (function (resolve) {
         if (rtcPeerConnection.iceGatheringState==="complete") {
            resolve ();
            return;
         }
         let timeout = window.setTimeout (resolve, 2500);
         rtcPeerConnection.onicegatheringstatechange = function () {
            if (rtcPeerConnection.iceGatheringState==="complete") {
               window.clearTimeout (timeout);
               resolve ();
            }
         };
      });
   }

   /*
    * true when a server reflexive candidate has been gathered, i.e.
    * when the STUN server has been reached and the own public address
    * is known
    */
   _checkStunAvailable () {
      let sdp = this.rtcPeerConnection.localDescription ? this.rtcPeerConnection.localDescription.sdp : "";
      this.stunAvailable = sdp.indexOf (" typ srflx")>=0;
      return this.stunAvailable;
   }

   /*
    * called at the host for creating the code of the invitation link
    */
   async createInvitationCode () {
      // the id is used for assigning the automatically transferred
      // answer code of the invited player to this connection
      this.inviteId = Math.floor (0xffffffff*Math.random ()).toString (36)+
                      Math.floor (0xffffffff*Math.random ()).toString (36);
      let offer = await this.rtcPeerConnection.createOffer ();
      await this.rtcPeerConnection.setLocalDescription (offer);
      await this._waitForIceGathering ();
      this._checkStunAvailable ();
      return encodeSignalingMessage ({type: "offer", sdp: this.rtcPeerConnection.localDescription.sdp,
                                      id: this.inviteId});
   }

   /*
    * called at the invited player for creating the answer code
    * which needs to be sent back to the host
    */
   async createAnswerCode (invitationCode) {
      let message = await decodeSignalingMessage (invitationCode);
      if (message.type!=="offer") {
         throw new Error ("The invitation code is not valid.");
      }
      this.inviteId = message.id;
      await this.rtcPeerConnection.setRemoteDescription ({type: "offer", sdp: message.sdp});
      let answer = await this.rtcPeerConnection.createAnswer ();
      await this.rtcPeerConnection.setLocalDescription (answer);
      await this._waitForIceGathering ();
      this._checkStunAvailable ();
      return encodeSignalingMessage ({type: "answer", sdp: this.rtcPeerConnection.localDescription.sdp,
                                      id: this.inviteId});
   }

   /*
    * called at the host with the answer code of the invited player
    */
   async acceptAnswerCode (answerCode) {
      let message = await decodeSignalingMessage (answerCode);
      if (message.type!=="answer") {
         throw new Error ("The answer code is not valid.");
      }
      await this.rtcPeerConnection.setRemoteDescription ({type: "answer", sdp: message.sdp});
   }

   sendObject (object) {
      if (this.dataChannelObjects && this.dataChannelObjects.readyState==="open") {
         try {
            this.dataChannelObjects.send (JSON.stringify (object));
         }
         catch (exception) {
            console.warn (exception);
         }
      }
   }

   sendBytes (bytes) {
      if (this.dataChannelObjects && this.dataChannelObjects.readyState==="open") {
         try {
            this.dataChannelObjects.send (bytes);
         }
         catch (exception) {
            console.warn (exception);
         }
      }
   }

   sendBytesUnreliable (bytes) {
      if (this.dataChannelTransforms && this.dataChannelTransforms.readyState==="open") {
         try {
            this.dataChannelTransforms.send (bytes);
         }
         catch (exception) {
            console.warn (exception);
         }
      }
   }

   close () {
      // deliberate local close: no "connection lost" callback
      this.closedReported = true;
      if (this.dataChannelObjects) {
         this.dataChannelObjects.close ();
      }
      if (this.dataChannelTransforms) {
         this.dataChannelTransforms.close ();
      }
      this.rtcPeerConnection.close ();
   }
}

export {PeerToPeerConnection, encodeSignalingMessage, decodeSignalingMessage};
export default PeerToPeerConnection;
