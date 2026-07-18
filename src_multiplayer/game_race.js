/*
 * Copyright (c) 2021-2026 Antonio-R1
 * License: https://github.com/Antonio-R1/racing-js/blob/main/LICENSE | GNU AGPLv3
 *
 * Multiplayer rally game.
 *
 * The world of the game is procedurally generated from a seed, so that
 * all peers can generate the same world without transferring it.
 * The whole physics simulation runs on the computer of the user who has
 * created the game. The other players are connected with WebRTC
 * peer-to-peer connections and only exchange the user input and
 * the transforms of the objects.
 *
 * There are three tasks: passing the checkpoints of the rally with a
 * car, flying through the rings with an airplane and collecting the
 * coins in the villages on foot.
 */

import * as THREE from './three_js/build/three.module.js';
import Game from './game.js';
import {Menu} from './menu.js';
import Camera from './camera.js';
import Car from './car.js';
import Plane from './plane.js';
import Pilot from './pilot.js';
import SkySphere from './sky.js';
import RaceWorld from './race_world.js';
import RaceUI from './race_ui.js';

/*
 * types of the messages exchanged between the peers
 */
var START_RACE = 0;
var PILOT_TRANSFORM = 1;
var CAR_TRANSFORM = 2;
var AIRPLANE_TRANSFORM = 3;
var KEY_DOWN_EVENT = 4;
var KEY_UP_EVENT = 5;
var ADD_PILOT_TO_AIRPLANE = 6;
var ADD_PILOT_TO_CAR = 7;
var REMOVE_PILOT_FROM_VEHICLE = 8;
var PILOT_START_WALKING = 9;
var PILOT_STOP_WALKING = 10;
var MOUSE_EVENT = 11;
var CHECKPOINT = 12;
var VEHICLES_NEARBY = 13;
var CAR_TOGGLE_LIGHTS = 14;
var CAR_TOGGLE_BRAKING_LIGHTS = 15;
var CAR_TOGGLE_REVERSE_GEAR_LIGHTS = 16;
var AIRPLANE_THROTTLE = 17;
var AIRPLANE_SET_THROTTLE = 18;
var HELLO = 19;
var PLAYER_DISCONNECTED = 20;
var COLLECT_COIN = 21;
var COLLECT_RING = 22;
var PING = 23;

/*
 * The points depend on how many players have been faster: the first
 * player who collects a specific coin, passes a checkpoint or flies
 * through a specific ring gets the most points, the following players
 * get less (the last entry of each array is used for all later
 * players). Since only some of the coins and rings are required, a
 * player who is behind can still earn the full first collector points
 * by heading for coins and rings which the leading player has not
 * touched. The later tasks are worth more points, so the outcome of
 * the race stays open until the end.
 */
var CHECKPOINT_SCORES = [180, 150, 130, 120];
var FINISH_SCORES = [700, 600, 550, 500];
var COIN_SCORES = [100, 70, 50];
var RING_SCORES = [300, 200, 150];

/*
 * returns the points for the player who is the "rank"-th (zero based)
 * to collect a collectible or to pass a checkpoint
 */
function scoreForRank (scores, rank) {
   return scores[Math.min (rank, scores.length-1)];
}

/*
 * returns a ranking (zero based) as an ordinal string, e.g. "2nd"
 */
function ordinalString (rank) {
   let ranking = rank+1;
   let suffix = ranking===1 ? "st"
              : ranking===2 ? "nd"
              : ranking===3 ? "rd" : "th";
   return ranking+suffix;
}

/*
 * the three tasks which have to be done in this order
 */
var TASK_COINS = 0;
var TASK_CHECKPOINTS = 1;
var TASK_RINGS = 2;
var TASK_DONE = 3;
var COINS_REQUIRED = 5;
var RINGS_REQUIRED = 6;

/*
 * after this time without any message a peer is considered
 * disconnected, e.g. when the tab of the browser has been closed
 */
var CONNECTION_TIMEOUT = 7000;

var ARROW_UP = 0;
var ARROW_DOWN = 1;
var ARROW_LEFT = 2;
var ARROW_RIGHT = 3;

var ARROW_UP_STRING = "ArrowUp";
var ARROW_DOWN_STRING = "ArrowDown";
var ARROW_LEFT_STRING = "ArrowLeft";
var ARROW_RIGHT_STRING = "ArrowRight";

var DefaultFilter = 1;
var StaticFilter = 2;
var AllFilter = -1;
var RigidBodyFilter = 64;

var DISABLE_DEACTIVATION = 4;
var CF_NO_CONTACT_RESPONSE = 4;

/*
 * Friction coefficients of the wheels on the different surfaces.
 * The values are the friction coefficients used by the raycast
 * vehicle: on tarmac the wheels have a lot of grip while the car
 * slips on gravel and especially on grass.
 */
var FRICTION_TARMAC = 5;
var FRICTION_GRAVEL = 3;
var FRICTION_SHOULDER = 3;
var FRICTION_GRASS = 1;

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

class Player {
   constructor (username) {
      this.username = username;
      this.pilot = null;
      this.connected = true;
      this.score = 0;
      this.task = TASK_COINS;
      this.coins = 0;
      this.rings = 0;
   }
}

class GameRace extends Game {

   constructor () {
      super ();
      this.score = 0;
      this.updatesPerSecond = 240;
      this.updateInterval = 1/this.updatesPerSecond;
      this.lastTimeAnimate = 0;
      this.username = null;
      this.seed = null;
      this.disablePause = true;
      this.cars = [];
      this.airplanes = [];
      this.pilots = [];
      this.clock = new THREE.Clock ();
      this.rigidBodies = [];
      this.started = false;
      this.server = false;
      this.serverConnection = null;
      this.clientConnectionArray = [];
      this.pendingConnection = null;
      this.signalingChannel = null;
      this._answerRetryInterval = null;
      this._answerDelivered = false;
      this._helloInterval = null;
      this._dialogPlayersInterval = null;
      this.players = [];
      this.pilotIndex = 0;
      this.pilot = null;
      this.world = null;
      this.ui = new RaceUI ();
      this.currentCheckpointRanking = 0;
      this.checkpointsRanking = [];
      this.startTime = 0;
      this.networkSendInterval = 1/30;
      this.timeSinceLastNetworkSend = 0;
      this.timeSinceLastWorldUpdate = 10;
      this.timeSinceLastCollectiblesCheck = 0;
      this.float32Array = new Float32Array (8);
      this.float32ArrayCar = new Float32Array (8+4*6+3);
      this.float32ArrayAirplane = new Float32Array (8+3*6+2);
      this.float32ArrayMouse = new Float32Array (3);
      this.TRANSFORM_CONST = new Ammo.btTransform ();
      this._cameraWorldPosition = new THREE.Vector3 ();
      this._wheelWorldPosition = new THREE.Vector3 ();

      this.settings = {drawDistance: 1600, detailedTrees: true, throttleFps: false, volume: volume,
                       quality: "medium", grass: true};
      try {
         let storedSettings = window.localStorage.getItem ("race_settings");
         if (storedSettings) {
            Object.assign (this.settings, JSON.parse (storedSettings));
         }
      }
      catch (exception) {
      }

      this.initPhysicsWorld ();
   }

   showPauseDialog () {
      return false;
   }

   initPhysicsWorld () {
      var collisionConfiguration = new Ammo.btDefaultCollisionConfiguration ();
      var dispatcher = new Ammo.btCollisionDispatcher (collisionConfiguration);
      var broadphase = new Ammo.btDbvtBroadphase ();
      var solver = new Ammo.btSequentialImpulseConstraintSolver ();
      this.physicsWorld = new Ammo.btDiscreteDynamicsWorld (dispatcher, broadphase, solver, collisionConfiguration);
      let overlappingPairCache = this.physicsWorld.getPairCache ();
      overlappingPairCache.setInternalGhostPairCallback (new Ammo.btGhostPairCallback ());
      this.physicsWorld.setGravity (new Ammo.btVector3 (0, -9.81, 0));

      var game = this;
      this.contactResultCallback = new Ammo.ConcreteContactResultCallback ();
      this.contactResultCallback.addSingleResult = function (cp, colObj0Wrap, partId0, index0, colObj1Wrap, partId1, index1) {
         let manifoldPoint = Ammo.wrapPointer (cp, Ammo.btManifoldPoint);
         if (manifoldPoint.getDistance ()>0) {
            return;
         }

         let collisionObjectWrapper0 = Ammo.wrapPointer (colObj0Wrap, Ammo.btCollisionObjectWrapper);
         let collisionObject0 = Ammo.castObject (collisionObjectWrapper0.getCollisionObject (), Ammo.btRigidBody);

         let collisionObjectWrapper1 = Ammo.wrapPointer (colObj1Wrap, Ammo.btCollisionObjectWrapper);
         let collisionObject1 = Ammo.castObject (collisionObjectWrapper1.getCollisionObject (), Ammo.btGhostObject);

         if (collisionObject1.type==="checkpoint" && collisionObject0.object3d && collisionObject0.object3d.pilot) {
            let pilot = collisionObject0.object3d.pilot;
            // the checkpoints only count during the checkpoint task
            // and in the right order
            if (game.players[pilot.index].task===TASK_CHECKPOINTS &&
                pilot.currentCheckpoint===collisionObject1.objectIndex) {
               let checkpointTime = Math.round (0.1*(window.performance.now ()-game.startTime));
               game.handleCheckpointPassed (pilot.index, collisionObject1.objectIndex, checkpointTime);
               game.sendObjectToClients ({t: CHECKPOINT, p: pilot.index, s: checkpointTime, c: collisionObject1.objectIndex});
            }
         }
      };
   }

   addStaticTriangleMeshBodyFromArrays (positionsArray, indexArray, type) {
      let triangles = new Ammo.btTriangleMesh ();

      let triangle1 = new Ammo.btVector3 ();
      let triangle2 = new Ammo.btVector3 ();
      let triangle3 = new Ammo.btVector3 ();

      for (let i=0; i*3<indexArray.length; i++) {
         triangle1.setValue (positionsArray[indexArray[i*3]*3],
                             positionsArray[indexArray[i*3]*3+1],
                             positionsArray[indexArray[i*3]*3+2]);
         triangle2.setValue (positionsArray[indexArray[i*3+1]*3],
                             positionsArray[indexArray[i*3+1]*3+1],
                             positionsArray[indexArray[i*3+1]*3+2]);
         triangle3.setValue (positionsArray[indexArray[i*3+2]*3],
                             positionsArray[indexArray[i*3+2]*3+1],
                             positionsArray[indexArray[i*3+2]*3+2]);
         triangles.addTriangle (triangle1, triangle2, triangle3);
      }

      Ammo.destroy (triangle1);
      Ammo.destroy (triangle2);
      Ammo.destroy (triangle3);

      let triangleShape = new Ammo.btBvhTriangleMeshShape (triangles, true, true);
      let transform = new Ammo.btTransform ();
      transform.setIdentity ();
      let motionState = new Ammo.btDefaultMotionState (transform);
      let localInertia = new Ammo.btVector3 (0, 0, 0);
      let body = new Ammo.btRigidBody (new Ammo.btRigidBodyConstructionInfo (0, motionState, triangleShape, localInertia));
      body.setRestitution (0.5);
      body.type = type;
      this.physicsWorld.addRigidBody (body, StaticFilter | RigidBodyFilter,
                                      AllFilter ^ StaticFilter ^ RigidBodyFilter);
      return body;
   }

   /*
    * Adds a static rigid body with the shape of the triangles of the
    * passed geometry. The vertices of the geometry need to be in
    * world space.
    */
   addStaticTriangleMeshBody (geometry, type) {
      return this.addStaticTriangleMeshBodyFromArrays (geometry.attributes.position.array,
                                                       geometry.index.array, type);
   }

   /*
    * a static cylinder, e.g. for the pillars of the bridges, so that
    * the pilots and the vehicles cannot pass through them
    */
   addStaticCylinderBody (x, y, z, radius, height, type="pillar") {
      let shape = new Ammo.btCylinderShape (new Ammo.btVector3 (radius, 0.5*height, radius));
      let transform = new Ammo.btTransform ();
      transform.setIdentity ();
      transform.setOrigin (new Ammo.btVector3 (x, y+0.5*height, z));
      let motionState = new Ammo.btDefaultMotionState (transform);
      let localInertia = new Ammo.btVector3 (0, 0, 0);
      let body = new Ammo.btRigidBody (new Ammo.btRigidBodyConstructionInfo (0, motionState, shape, localInertia));
      body.type = type;
      this.physicsWorld.addRigidBody (body, StaticFilter | RigidBodyFilter,
                                      AllFilter ^ StaticFilter ^ RigidBodyFilter);
      return body;
   }

   addStaticBoxBody (x, y, z, rotationY, width, height, depth, type="house") {
      let shape = new Ammo.btBoxShape (new Ammo.btVector3 (0.5*width, 0.5*height, 0.5*depth));
      let transform = new Ammo.btTransform ();
      transform.setIdentity ();
      transform.setOrigin (new Ammo.btVector3 (x, y+0.5*height, z));
      transform.setRotation (new Ammo.btQuaternion (0, Math.sin (0.5*rotationY), 0, Math.cos (0.5*rotationY)));
      let motionState = new Ammo.btDefaultMotionState (transform);
      let localInertia = new Ammo.btVector3 (0, 0, 0);
      let body = new Ammo.btRigidBody (new Ammo.btRigidBodyConstructionInfo (0, motionState, shape, localInertia));
      body.type = type;
      this.physicsWorld.addRigidBody (body, StaticFilter | RigidBodyFilter,
                                      AllFilter ^ StaticFilter ^ RigidBodyFilter);
      return body;
   }

   /*
    * Adds an invisible ghost object across the road used for detecting
    * when a vehicle has passed a checkpoint.
    */
   addCheckpointGhostObject (x, y, z, rotationY, halfWidth, halfHeight, halfDepth, objectIndex) {
      let shape = new Ammo.btBoxShape (new Ammo.btVector3 (halfWidth, halfHeight, halfDepth));
      let ghostObject = new Ammo.btGhostObject ();
      ghostObject.setCollisionShape (shape);
      ghostObject.setCollisionFlags (CF_NO_CONTACT_RESPONSE);
      let transform = new Ammo.btTransform ();
      transform.setIdentity ();
      transform.setOrigin (new Ammo.btVector3 (x, y, z));
      transform.setRotation (new Ammo.btQuaternion (0, Math.sin (0.5*rotationY), 0, Math.cos (0.5*rotationY)));
      ghostObject.setWorldTransform (transform);
      ghostObject.type = "checkpoint";
      ghostObject.objectIndex = objectIndex;
      this.physicsWorld.addCollisionObject (ghostObject, DefaultFilter^StaticFilter,
                                            AllFilter^StaticFilter^RigidBodyFilter);
   }

   /*
    * A static plane slightly below the water surface resets vehicles
    * which have driven or fallen into the water.
    */
   _addResetPlane (y) {
      var staticPlaneShape = new Ammo.btStaticPlaneShape (new Ammo.btVector3 (0, 1, 0), 0);
      var transform = new Ammo.btTransform ();
      transform.setIdentity ();
      transform.setOrigin (new Ammo.btVector3 (0, y, 0));
      var motionState = new Ammo.btDefaultMotionState (transform);
      var localInertia = new Ammo.btVector3 (0, 0, 0);
      var body = new Ammo.btRigidBody (new Ammo.btRigidBodyConstructionInfo (0, motionState, staticPlaneShape, localInertia));
      body.type = "water";
      this.physicsWorld.addRigidBody (body, StaticFilter | RigidBodyFilter, AllFilter ^ StaticFilter ^ RigidBodyFilter);
   }

   show () {
      setCurrentScene (this);
      showMenuBar (false);
      showDivThrottle (false);
      setScore (this.score);
      this.pilotStatusBarText = "&uarr;&nbsp;walk | &larr;&nbsp;&rarr;&nbsp;turn&nbsp;left&nbsp;or&nbsp;right | SPACE&nbsp;jump | 0-9&nbsp;enter&nbsp;a&nbsp;vehicle&nbsp;nearby";
      setStatusBar (true, this.pilotStatusBarText);
      this.showStartDialog ();
   }

   _resumeAudioContext () {
      if (soundGeneratorAudioListener && soundGeneratorAudioListener.context.state!=="running") {
         soundGeneratorAudioListener.context.resume ().catch (() => {});
      }
   }

   showStartDialog () {
      let game = this;

      let updateDialogPlayers = function () {
         let players = [];
         for (let connection of game.clientConnectionArray) {
            players.push ({name: connection.username ? connection.username : "player",
                           state: connection.isConnected () ? "connected" : "disconnected"});
         }
         if (game.pendingConnection && game.pendingConnection.accepted) {
            players.push ({name: "invited player", state: "connecting"});
         }
         game.ui.setDialogPlayers (players);
      };
      this._updateDialogPlayers = updateDialogPlayers;
      // The list of the players is also updated periodically, because
      // the events which report the state of the connections are not
      // fired reliably in every browser.
      this._stopDialogPlayersInterval ();
      this._dialogPlayersInterval = window.setInterval (updateDialogPlayers, 1000);

      // Also used for creating a fresh invitation link automatically
      // when the connection of an added player has been lost in the
      // lobby, as an invitation link cannot be used twice. The
      // "statusPrefix" is shown in front of the status message, e.g.
      // the reason why a new link has been created.
      let createInvitation = function (statusPrefix) {
         statusPrefix = statusPrefix || "";
         game._resumeAudioContext ();
         game._initSignalingChannel ();
         game.server = true;
         let connection = new PeerToPeerConnection (true);
         game.pendingConnection = connection;
         connection.onOpenCallback = () => updateDialogPlayers ();
         connection.onCloseCallback = (closedConnection) => game.handleConnectionClosed (closedConnection);
         connection.onMessageCallback = (clientConnection, message) => game.handleReceiveMessageFromClient (clientConnection, message);
         connection.onMessageObjectsCallback = (clientConnection, message) => game.handleReceiveObjectFromClient (clientConnection, message);
         game.ui.setInvitation ("creating the invitation link ...");
         game.ui.setHostStatus (statusPrefix);
         connection.createInvitationCode ().then (function (code) {
            if (game.pendingConnection!==connection) {
               return;
            }
            game.ui.setInvitation (window.location.origin+window.location.pathname+"#race="+code);
            if (connection.stunAvailable) {
               game.ui.setHostStatus (statusPrefix+"<b style='color: #4caf50'>STUN server reachable.</b> "+
                                      "The answer code of the invited player is added automatically "+
                                      "when it can be transferred; otherwise use step 2.");
            }
            else {
               game.ui.setHostStatus (statusPrefix+"<b style='color: #ffb300'>The STUN server could not be reached.</b> "+
                                      "Connections might only work within the local network.");
            }
         }).catch (function (error) {
            console.error (error);
            game.ui.setInvitation ("An error occured: "+error);
         });
      };
      this._createInvitation = createInvitation;

      this.ui.showStartDialog ({
         onCreateInvitation: function () {
            createInvitation ("");
         },
         onAddPlayer: function (answerCode) {
            if (!game.pendingConnection) {
               game.ui.showInfoDialog ("Add player", "Create an invitation link first.");
               return;
            }
            answerCode = answerCode.trim ();
            if (answerCode.length===0) {
               game.ui.showInfoDialog ("Add player", "Paste the answer code of the invited player first.");
               return;
            }
            let connection = game.pendingConnection;
            game.pendingConnection = null;
            connection.acceptAnswerCode (answerCode).then (function () {
               game.clientConnectionArray.push (connection);
               game.ui.setInvitation ("");
               game.ui.textareaAnswer.value = "";
               updateDialogPlayers ();
            }).catch (function (error) {
               console.error (error);
               game.pendingConnection = connection;
               game.ui.showInfoDialog ("Add player", "The answer code could not be accepted:<br>"+error);
            });
         },
         onJoin: function (offerCode) {
            game._resumeAudioContext ();
            offerCode = offerCode.trim ();
            if (offerCode.indexOf ("#race=")>=0) {
               offerCode = offerCode.substring (offerCode.indexOf ("#race=")+"#race=".length);
            }
            if (offerCode.length===0) {
               game.ui.showInfoDialog ("Join", "Paste the invitation first.");
               return;
            }
            game.username = game.ui.getConfig ().username || "player";
            game._initSignalingChannel ();
            game.ui.setJoinButtonEnabled (false);
            game.ui.setJoinStatus ("creating the answer code ...");
            let connection = new PeerToPeerConnection (false);
            game.serverConnection = connection;
            // The connected state is polled in addition to the "open"
            // events of the data channels, because the events are not
            // fired reliably in every browser.
            let handleConnected = function () {
               if (game.serverConnection!==connection || connection.helloSent ||
                   !connection.isConnected ()) {
                  return;
               }
               connection.helloSent = true;
               game._stopHelloInterval ();
               game._stopAnswerDelivery ();
               game.ui.setManualAnswerVisible (false);
               game.ui.setJoinStatus ("<b style='color: #4caf50'>Connected.</b> Waiting for the host to start the race ...");
               connection.sendObject ({t: HELLO, username: game.username});
            };
            connection.onOpenCallback = handleConnected;
            game._stopHelloInterval ();
            game._helloInterval = window.setInterval (handleConnected, 500);
            connection.onCloseCallback = (closedConnection) => game.handleConnectionClosed (closedConnection);
            connection.onMessageCallback = (serverConnection, message) => game.handleReceiveMessageFromServer (message);
            connection.onMessageObjectsCallback = (serverConnection, message) => game.handleReceiveObjectFromServer (message);
            connection.createAnswerCode (offerCode).then (function (code) {
               game.ui.setAnswerCode (code);
               // The answer code is transferred to the host
               // automatically when possible, so that it does not
               // need to be sent back manually. Only when the
               // automatic transfer has not been confirmed, the
               // manual step is shown as a fallback.
               game._answerDelivered = false;
               game._stopAnswerDelivery ();
               let attempts = 0;
               let sendAnswer = function () {
                  if (game._answerDelivered || connection.isConnected () || attempts>=10) {
                     game._stopAnswerDelivery ();
                     return;
                  }
                  attempts++;
                  game._sendSignalingMessage ({kind: "answer", id: connection.inviteId, code: code});
               };
               game._answerRetryInterval = window.setInterval (sendAnswer, 1000);
               sendAnswer ();
               game.ui.setJoinStatus ("Trying to transfer the answer code to the host automatically ..."+
                                      (connection.stunAvailable ? ""
                                       : "<br><b style='color: #ffb300'>The STUN server could not be reached.</b> "+
                                         "The connection might only work within the local network."));
               window.setTimeout (function () {
                  if (!game._answerDelivered && !connection.isConnected () &&
                      game.serverConnection===connection && !game.started) {
                     game.ui.setManualAnswerVisible (true);
                     game.ui.setJoinStatus ("The answer code could not be transferred automatically. "+
                                            "Send it to the host, e.g. with a messenger, and wait for "+
                                            "the race to be started.");
                  }
               }, 4000);
            }).catch (function (error) {
               console.error (error);
               game.ui.setJoinButtonEnabled (true);
               game.ui.setJoinStatus ("An error occured: "+error);
            });
         },
         onStart: function (config) {
            game._resumeAudioContext ();
            game.username = config.username || "host";
            game.seed = config.seed || "0";
            game.server = true;
            game._stopDialogPlayersInterval ();
            game.ui.closeStartDialog ();

            game.players = [new Player (game.username)];
            let usernames = [game.username];
            // remove connections which have not been established
            game.clientConnectionArray = game.clientConnectionArray.filter ((connection) => connection.isConnected ());
            for (let connection of game.clientConnectionArray) {
               game.players.push (new Player (connection.username ? connection.username : "player"));
               usernames.push (connection.username ? connection.username : "player");
            }
            for (let i=0; i<game.clientConnectionArray.length; i++) {
               let connection = game.clientConnectionArray[i];
               connection.index = i;
               connection.sendObject ({t: START_RACE, pilotIndex: i+1, usernames: usernames, seed: game.seed});
            }
            game.pilotIndex = 0;
            game.startRace ();
            // The last received message of the clients dates from the
            // lobby and generating the world has taken a while: the
            // heartbeat timeout is reset and only armed again when a
            // message arrives, so that clients which are still
            // generating the world are not considered disconnected.
            for (let connection of game.clientConnectionArray) {
               connection.lastReceiveTime = window.performance.now ();
               connection.heartbeatArmed = false;
            }
            game.animate = game.animateGame;
            game.started = true;
         },
         onCancel: function () {
            game._stopDialogPlayersInterval ();
            game.ui.destroy ();
            game.closeConnections ();
            setCurrentScene (new Menu ());
            current_scene.show ();
         }
      });

      // when the page has been opened with an invitation link,
      // the join mode is selected automatically
      if (window.location.hash.startsWith ("#race=")) {
         this.ui.selectJoinMode (window.location.hash.substring ("#race=".length));
      }
   }

   handleConnectionClosed (connection) {
      if (!this.server) {
         if (!this.started) {
            // The join attempt has failed or the connection has been
            // lost while waiting in the lobby: inform the player and
            // allow a new attempt. The used invitation link cannot be
            // reused, the host has to create a new one.
            if (connection===this.serverConnection) {
               this.serverConnection = null;
               this._stopAnswerDelivery ();
               this._stopHelloInterval ();
               this.ui.setManualAnswerVisible (false);
               this.ui.setJoinButtonEnabled (true);
               this.ui.setJoinStatus ("<b style='color: #e53935'>The connection could not be established "+
                                      "or has been lost.</b> Ask the host for a new invitation link, "+
                                      "paste it above and connect again.");
            }
            return;
         }
         let game = this;
         this.ui.showInfoDialog ("Connection closed",
                                 "The connection to the host of the game has been closed.",
                                 function () {
                                    game._removeFocusListeners ();
                                    game.ui.destroy ();
                                    game.closeConnections ();
                                    setCurrentScene (new Menu ());
                                    current_scene.show ();
                                 });
      }
      else if (this.started) {
         // mark the player as disconnected and free the vehicle
         let index = connection.index+1;
         let player = this.players[index];
         if (player && player.connected) {
            player.connected = false;
            let pilot = this.pilots[index];
            if (pilot && pilot.vehicle) {
               pilot.exitVehicle ();
            }
            this.ui.toast (player.username+" disconnected");
            this.sendObjectToClients ({t: PLAYER_DISCONNECTED, i: index});
            this.updateHUD ();
         }
      }
      else if (this._updateDialogPlayers) {
         // Before the race has been started: remove the closed
         // connection, so that no dead entry stays in the list of the
         // players. The used invitation link cannot be reused, so a
         // fresh one is created automatically for the next attempt.
         let index = this.clientConnectionArray.indexOf (connection);
         if (index>=0) {
            this.clientConnectionArray.splice (index, 1);
            let statusPrefix = "<b style='color: #e53935'>The connection to "+
                               (connection.username ? connection.username : "the invited player")+
                               " could not be established or has been lost.</b> ";
            if (!this.pendingConnection && this._createInvitation) {
               this._createInvitation (statusPrefix+"A new invitation link has been created, "+
                                       "send it to the player to try again.<br>");
            }
            else {
               this.ui.setHostStatus (statusPrefix+"Create a new invitation link to add the player again.");
            }
         }
         this._updateDialogPlayers ();
      }
   }

   closeConnections () {
      this._stopAnswerDelivery ();
      this._stopHelloInterval ();
      this._stopDialogPlayersInterval ();
      if (this.signalingChannel) {
         try {
            this.signalingChannel.close ();
         }
         catch (exception) {
         }
         this.signalingChannel = null;
      }
      if (this.serverConnection) {
         this.serverConnection.close ();
      }
      if (this.pendingConnection) {
         this.pendingConnection.close ();
      }
      for (let connection of this.clientConnectionArray) {
         connection.close ();
      }
   }

   /*
    * A local signaling channel used for transferring the answer code
    * of an invited player to the host automatically, so that it does
    * not need to be sent back manually. It is based on a
    * "BroadcastChannel", which reaches the other peer when both
    * browser tabs run in the same browser. When the automatic
    * transfer does not succeed, the user interface falls back to
    * sending the answer code manually.
    */
   _initSignalingChannel () {
      if (this.signalingChannel || typeof BroadcastChannel==="undefined") {
         return;
      }
      let game = this;
      try {
         this.signalingChannel = new BroadcastChannel ("racing_js_race_signaling");
         this.signalingChannel.onmessage = (event) => game._handleSignalingMessage (event.data);
      }
      catch (exception) {
         this.signalingChannel = null;
      }
   }

   _sendSignalingMessage (message) {
      if (this.signalingChannel) {
         try {
            this.signalingChannel.postMessage (message);
         }
         catch (exception) {
         }
      }
   }

   _stopAnswerDelivery () {
      if (this._answerRetryInterval!==null) {
         window.clearInterval (this._answerRetryInterval);
         this._answerRetryInterval = null;
      }
   }

   _stopHelloInterval () {
      if (this._helloInterval!==null) {
         window.clearInterval (this._helloInterval);
         this._helloInterval = null;
      }
   }

   _stopDialogPlayersInterval () {
      if (this._dialogPlayersInterval!==null) {
         window.clearInterval (this._dialogPlayersInterval);
         this._dialogPlayersInterval = null;
      }
   }

   _handleSignalingMessage (message) {
      if (!message || this.started) {
         return;
      }
      let game = this;
      if (message.kind==="answer" && this.server) {
         // the automatically transferred answer code of an invited
         // player has been received at the host
         let connection = this.pendingConnection;
         if (!connection || connection.inviteId!==message.id) {
            // retries of an answer which has already been accepted
            // are ignored silently
            for (let clientConnection of this.clientConnectionArray) {
               if (clientConnection.inviteId===message.id) {
                  return;
               }
            }
            // The answer belongs to an old invitation link, e.g.
            // because the invited player has reloaded the page and
            // tried again with the same link, which cannot be reused.
            this.ui.setHostStatus ("<b style='color: #ffb300'>An answer code for an old invitation "+
                                   "link has been received.</b> Send the current invitation link "+
                                   "to the player, every link can only be used once.");
            return;
         }
         this.pendingConnection = null;
         connection.acceptAnswerCode (message.code).then (function () {
            game.clientConnectionArray.push (connection);
            game.ui.setInvitation ("");
            if (game.ui.textareaAnswer) {
               game.ui.textareaAnswer.value = "";
            }
            game._sendSignalingMessage ({kind: "answer_received", id: message.id});
            game.ui.setHostStatus ("The answer code of the invited player has been received automatically.");
            if (game._updateDialogPlayers) {
               game._updateDialogPlayers ();
            }
         }).catch (function (error) {
            console.warn (error);
            game.pendingConnection = connection;
         });
      }
      else if (message.kind==="answer_received" && !this.server) {
         // the host has received the automatically transferred answer
         // code, the manual step is not needed
         if (this.serverConnection && this.serverConnection.inviteId===message.id) {
            this._answerDelivered = true;
            this._stopAnswerDelivery ();
            this.ui.setManualAnswerVisible (false);
            this.ui.setJoinStatus ("The answer code has been transferred to the host automatically. "+
                                   "Waiting for the connection ...");
         }
      }
   }

   /*
    * messages sent from the host to all players
    */
   sendBytesToClients (bytes) {
      for (let connection of this.clientConnectionArray) {
         connection.sendBytesUnreliable (bytes);
      }
   }

   sendObjectToClients (object) {
      for (let connection of this.clientConnectionArray) {
         connection.sendObject (object);
      }
   }

   sendPilotTransformToClients (index, pilot) {
      this.float32Array[0] = PILOT_TRANSFORM;
      this.float32Array[1] = index;
      this.float32Array[2] = pilot.position.x;
      this.float32Array[3] = pilot.position.y;
      this.float32Array[4] = pilot.position.z;
      this.float32Array[5] = pilot.rotation.x;
      this.float32Array[6] = pilot.rotation.y;
      this.float32Array[7] = pilot.rotation.z;
      this.sendBytesToClients (this.float32Array);
   }

   sendCarTransformToClients (index, car) {
      this.float32ArrayCar[0] = CAR_TRANSFORM;
      this.float32ArrayCar[1] = index;
      this.float32ArrayCar[2] = car.position.x;
      this.float32ArrayCar[3] = car.position.y;
      this.float32ArrayCar[4] = car.position.z;
      this.float32ArrayCar[5] = car.rotation.x;
      this.float32ArrayCar[6] = car.rotation.y;
      this.float32ArrayCar[7] = car.rotation.z;
      for (let i=0; i<car.wheels.length; i++) {
         let offset = 8+i*6;
         this.float32ArrayCar[offset] = car.wheels[i].position.x;
         this.float32ArrayCar[offset+1] = car.wheels[i].position.y;
         this.float32ArrayCar[offset+2] = car.wheels[i].position.z;
         this.float32ArrayCar[offset+3] = car.wheels[i].rotation.x;
         this.float32ArrayCar[offset+4] = car.wheels[i].rotation.y;
         this.float32ArrayCar[offset+5] = car.wheels[i].rotation.z;
      }
      // the engine rpm, the speed and the steering angle are needed at
      // the clients for the engine sound, the speedometer, the
      // tachometer and the steering wheel
      this.float32ArrayCar[32] = car.engine.rpm;
      this.float32ArrayCar[33] = 0.5*(car.wheelRevsPerSecond[car.FRONT_LEFT_WHEEL]+
                                      car.wheelRevsPerSecond[car.FRONT_RIGHT_WHEEL])*
                                 2*Math.PI*car.wheelRadius*3.6;
      this.float32ArrayCar[34] = car.steering;
      this.sendBytesToClients (this.float32ArrayCar);
   }

   sendAirplaneTransformToClients (index, airplane) {
      this.float32ArrayAirplane[0] = AIRPLANE_TRANSFORM;
      this.float32ArrayAirplane[1] = index;
      this.float32ArrayAirplane[2] = airplane.position.x;
      this.float32ArrayAirplane[3] = airplane.position.y;
      this.float32ArrayAirplane[4] = airplane.position.z;
      this.float32ArrayAirplane[5] = airplane.rotation.x;
      this.float32ArrayAirplane[6] = airplane.rotation.y;
      this.float32ArrayAirplane[7] = airplane.rotation.z;
      for (let i=0; i<airplane.wheels.length; i++) {
         let offset = 8+i*6;
         this.float32ArrayAirplane[offset] = airplane.wheels[i].position.x;
         this.float32ArrayAirplane[offset+1] = airplane.wheels[i].position.y;
         this.float32ArrayAirplane[offset+2] = airplane.wheels[i].position.z;
         this.float32ArrayAirplane[offset+3] = airplane.wheels[i].rotation.x;
         this.float32ArrayAirplane[offset+4] = airplane.wheels[i].rotation.y;
         this.float32ArrayAirplane[offset+5] = airplane.wheels[i].rotation.z;
      }
      // the propeller speeds are needed at the clients for the engine
      // sound and for the rotation of the propellers
      this.float32ArrayAirplane[26] = airplane.propeller_left_speed;
      this.float32ArrayAirplane[27] = airplane.propeller_right_speed;
      this.sendBytesToClients (this.float32ArrayAirplane);

      if (!airplane.pilot || airplane.pilot.index===0 ||
          airplane.throttle===airplane.lastSentThrottle) {
         return;
      }
      airplane.lastSentThrottle = airplane.throttle;
      let connection = this.clientConnectionArray[airplane.pilot.index-1];
      if (connection) {
         connection.sendObject ({t: AIRPLANE_THROTTLE, v: airplane.throttle});
      }
   }

   sendNearbyVehicles (connection, vehiclesNearby) {
      let airplanes = [];
      let cars = [];
      for (let vehicle of vehiclesNearby) {
         if (vehicle instanceof Plane) {
            airplanes.push (vehicle.index);
         }
         else if (vehicle instanceof Car) {
            cars.push (vehicle.index);
         }
      }
      connection.sendObject ({t: VEHICLES_NEARBY, airplanes: airplanes, cars: cars});
   }

   keyToNumber (key) {
      if (key.length>1) {
         switch (key) {
            case ARROW_UP_STRING:
               return ARROW_UP;
            case ARROW_DOWN_STRING:
               return ARROW_DOWN;
            case ARROW_LEFT_STRING:
               return ARROW_LEFT;
            case ARROW_RIGHT_STRING:
               return ARROW_RIGHT;
            default:
               return -1;
         }
      }
      return key.charCodeAt (0);
   }

   numberToKey (key) {
      if (key===ARROW_UP) {
         return ARROW_UP_STRING;
      }
      else if (key===ARROW_DOWN) {
         return ARROW_DOWN_STRING;
      }
      else if (key===ARROW_LEFT) {
         return ARROW_LEFT_STRING;
      }
      else if (key===ARROW_RIGHT) {
         return ARROW_RIGHT_STRING;
      }
      return String.fromCharCode (key);
   }

   /*
    * input event handlers of the host
    */
   keyDown (event) {
      if (!this.started) {
         return;
      }
      let pilot = this.pilot;
      if (pilot) {
         if (pilot.vehicle) {
            pilot.vehicle.keyDown (event);
            return;
         }
         pilot.keyDown (event);
      }
   }

   keyUp (event) {
      if (event.type!=="keyup" || !this.started) {
         return;
      }

      let pilot = this.pilot;
      if (pilot) {
         if (pilot.vehicle) {
            if (event.key==="e") {
               pilot.exitVehicle ();
               setStatusBar (true, this.pilotStatusBarText);
               return;
            }
            pilot.vehicle.keyUp (event);
            return;
         }
         pilot.keyUp (event);
      }
   }

   mouseMove (x, y, width, height) {
      let pilot = this.pilot;
      if (this.started && pilot && pilot.vehicle) {
         pilot.vehicle.mouseMove (x, y, width, height);
      }
   }

   onMouseMoveThrottleSlider (positionY, height) {
      let pilot = this.pilot;
      if (!this.started || !pilot || !(pilot.vehicle instanceof Plane)) {
         return;
      }
      if (positionY<0) {
         positionY = 0;
      }
      else if (positionY>height) {
         positionY = height;
      }
      let throttle = (height-positionY)/height;
      pilot.vehicle.throttle = throttle;
      if (!this.server) {
         this.serverConnection.sendObject ({t: AIRPLANE_SET_THROTTLE, v: throttle});
      }
   }

   /*
    * input event handlers of the clients, the input is sent to the host
    */
   keyDownClient (event) {
      if (!this.started) {
         return;
      }
      this.float32Array[0] = KEY_DOWN_EVENT;
      this.float32Array[1] = this.keyToNumber (event.key);
      this.serverConnection.sendBytes (this.float32Array.subarray (0, 2));
   }

   keyUpClient (event) {
      if (event.type!=="keyup" || !this.started) {
         return;
      }
      if (event.key==="c") {
         // the camera can be changed locally
         if (this.pilot.vehicle) {
            this.pilot.vehicle.keyUp (event);
         }
         return;
      }
      this.float32Array[0] = KEY_UP_EVENT;
      this.float32Array[1] = this.keyToNumber (event.key);
      this.serverConnection.sendBytes (this.float32Array.subarray (0, 2));
   }

   mouseMoveClient (x, y, width, height) {
      x = (x-0.5*width)/(0.5*width);
      y = (y-0.5*height)/(0.5*height);
      let pilot = this.pilot;
      if (pilot && pilot.vehicle instanceof Plane) {
         this.float32ArrayMouse[0] = MOUSE_EVENT;
         this.float32ArrayMouse[1] = x;
         this.float32ArrayMouse[2] = y;
         this.serverConnection.sendBytesUnreliable (this.float32ArrayMouse);
         pilot.vehicle.mouseMoveCentered (x, y);
      }
   }

   mouseDown (event) {
   }

   mouseUp (event) {
   }

   click (event) {
   }

   cameraButtonOnclick () {
      if (this.pilot && this.pilot.vehicle) {
         this.pilot.vehicle.keyUpString ("c");
      }
   }

   /*
    * shows the settings overlay with the graphics and sound settings
    */
   showSettingsOverlay () {
      let game = this;
      this.ui.showSettings (this.settings, {
         onChange: (settings) => game.applySettings (settings),
         onClose: function () {
            canvas.focus ();
         },
         onMainMenu: function () {
            game._removeFocusListeners ();
            game.ui.destroy ();
            game.closeConnections ();
            setCurrentScene (new Menu ());
            current_scene.show ();
         }
      });
   }

   applySettings (settings) {
      this.settings = settings;
      try {
         window.localStorage.setItem ("race_settings", JSON.stringify (settings));
      }
      catch (exception) {
      }

      if (this.started) {
         scene.fog.near = 0.35*settings.drawDistance;
         scene.fog.far = settings.drawDistance;
         this.sceneCamera.far = settings.drawDistance;
         this.sceneCamera.updateProjectionMatrix ();
         camera.far = settings.drawDistance;
         camera.updateProjectionMatrix ();
         if (this.skySphere) {
            let scale = 0.95*settings.drawDistance/2400;
            this.skySphere.skySphere.scale.set (scale, scale, scale);
         }
         if (this.world) {
            if (this.world.quality!==settings.quality) {
               this.world.setQuality (settings.quality);
            }
            this.world.setDetailedTrees (settings.detailedTrees);
            this.world.setGrassEnabled (settings.grass);
         }
      }

      throttleFps = settings.throttleFps;
      volume = settings.volume;
      if (soundGeneratorAudioListener) {
         soundGeneratorAudioListener.setMasterVolume (settings.volume);
      }
   }

   /*
    * handles the input of the players received at the host
    */
   handleReceiveMessageFromClient (connection, message) {
      if (!this.started) {
         return;
      }
      let pilot = this.pilots[connection.index+1];
      if (!pilot) {
         return;
      }
      switch (message[0]) {
         case KEY_DOWN_EVENT: {
               let key = this.numberToKey (message[1]);
               if (pilot.vehicle) {
                  pilot.vehicle.keyDownString (key);
                  return;
               }
               pilot.keyDownString (key);
            }
            break;
         case KEY_UP_EVENT: {
               let key = this.numberToKey (message[1]);
               if (pilot.vehicle) {
                  if (key==="e") {
                     pilot.exitVehicle ();
                     return;
                  }
                  pilot.vehicle.keyUpString (key);
                  return;
               }
               pilot.keyUpString (key);
            }
            break;
         case MOUSE_EVENT: {
               if (pilot.vehicle) {
                  pilot.vehicle.mouseMoveCentered (message[1], message[2]);
               }
            }
            break;
      }
   }

   handleReceiveObjectFromClient (connection, message) {
      switch (message.t) {
         case PING: {
            // heartbeat of the clients, the receive time has already
            // been updated
         }
         break;
         case HELLO: {
            connection.username = message.username;
            if (this._updateDialogPlayers && !this.started) {
               this._updateDialogPlayers ();
            }
         }
         break;
         case AIRPLANE_SET_THROTTLE: {
            let pilot = this.pilots[connection.index+1];
            if (pilot && pilot.vehicle instanceof Plane) {
               pilot.vehicle.throttle = Math.min (Math.max (message.v, 0), 1);
            }
         }
         break;
      }
   }

   /*
    * handles the transforms of the objects received at the clients
    */
   handleReceiveMessageFromServer (message) {
      if (!this.started) {
         return;
      }
      switch (message[0]) {
         case PILOT_TRANSFORM: {
               let i = message[1];
               if (!this.pilots[i]) {
                  return;
               }
               this.pilots[i].position.set (message[2], message[3], message[4]);
               this.pilots[i].rotation.set (message[5], message[6], message[7]);
            }
            break;
         case CAR_TRANSFORM: {
               let car = this.cars[message[1]];
               if (!car || !car.wheels) {
                  return;
               }
               car.position.set (message[2], message[3], message[4]);
               car.rotation.set (message[5], message[6], message[7]);
               for (let j=0; j<car.wheels.length; j++) {
                  let offset = 8+j*6;
                  car.wheels[j].position.set (message[offset], message[offset+1], message[offset+2]);
                  car.wheels[j].rotation.set (message[offset+3], message[offset+4], message[offset+5]);
               }
               // update the engine sound, the speedometer, the tachometer
               // and the steering wheel with the values of the simulation
               let rpm = message[32];
               let speed = message[33];
               let steering = message[34];
               car.lastReceivedSpeed = speed;
               if (car.rpmParam) {
                  car.rpmParam.value = rpm;
               }
               if (car.speedometerPointer) {
                  car.speedometerPointer.rotation.z = car.speedometerPointerStartRotationZ+
                     Math.abs (Math.min (speed, 240))/35/10*2*Math.PI;
                  car.tachometerPointer.rotation.z = car.tachometerPointerStartRotationZ+
                     Math.min (rpm, 7500)*0.0001*2*Math.PI;
                  car.steeringWheel.rotation.z = -steering/car.max_steering*car.steering_wheel_rotations*2*Math.PI;
               }
            }
            break;
         case AIRPLANE_TRANSFORM: {
               let airplane = this.airplanes[message[1]];
               if (!airplane) {
                  return;
               }
               airplane.position.set (message[2], message[3], message[4]);
               airplane.rotation.set (message[5], message[6], message[7]);
               for (let j=0; j<airplane.wheels.length; j++) {
                  let offset = 8+j*6;
                  airplane.wheels[j].position.set (message[offset], message[offset+1], message[offset+2]);
                  airplane.wheels[j].rotation.set (message[offset+3], message[offset+4], message[offset+5]);
               }
               airplane.propeller_left_speed = message[26];
               airplane.propeller_right_speed = message[27];
               if (airplane.rpmParamLeft) {
                  airplane.rpmParamLeft.value = airplane.propeller_left_speed/(2*Math.PI)*60;
                  airplane.rpmParamRight.value = airplane.propeller_right_speed/(2*Math.PI)*60;
               }
            }
            break;
      }
   }

   /*
    * starts the engine sound of a vehicle used by another player
    */
   _setVehicleSoundActive (vehicle, active) {
      this._resumeAudioContext ();
      if (vehicle instanceof Car) {
         if (active) {
            vehicle.engineSoundGenerator.gain.gain.value = 0.5;
            vehicle.updateGainValues ();
            vehicle.engineSoundGenerator.play ();
         }
         else {
            vehicle.engineSoundGenerator.stop ();
         }
      }
      else if (vehicle instanceof Plane) {
         if (active) {
            vehicle.cameraIndex = 1;
            vehicle.updateGainValues ();
            // The airplane of another player should be heard from far
            // away, e.g. when it flies over the own player. A larger
            // reference distance lets the volume of the positional
            // audio decrease much slower with the distance.
            vehicle.engineLeftSoundGenerator.setRefDistance (40);
            vehicle.engineRightSoundGenerator.setRefDistance (40);
            vehicle.engineLeftSoundGenerator.gain.gain.value = 0.5;
            vehicle.engineLeftSoundGenerator.play ();
            vehicle.engineRightSoundGenerator.play ();
         }
         else {
            vehicle.engineLeftSoundGenerator.stop ();
            vehicle.engineRightSoundGenerator.stop ();
         }
      }
   }

   /*
    * The engine sounds of the vehicles of the other players are
    * attenuated while the own player sits inside of a vehicle,
    * because the body of the own vehicle dampens the noises from
    * outside. Called regularly in the animation loops of the host
    * and of the clients.
    */
   _updateVehicleSoundAttenuation (dt) {
      this._timeSinceLastSoundAttenuationUpdate = (this._timeSinceLastSoundAttenuationUpdate||0)+dt;
      if (this._timeSinceLastSoundAttenuationUpdate<0.5) {
         return;
      }
      this._timeSinceLastSoundAttenuationUpdate = 0;
      let attenuation = this.pilot && this.pilot.vehicle ? 0.15 : 1;
      for (let car of this.cars) {
         if (car.pilot && car.pilot!==this.pilot &&
             car.engineSoundGenerator && car.engineSoundGenerator.isPlaying) {
            car.engineSoundGenerator.gain.gain.value = 0.5*attenuation;
         }
      }
      for (let airplane of this.airplanes) {
         if (airplane.pilot && airplane.pilot!==this.pilot &&
             airplane.engineLeftSoundGenerator && airplane.engineLeftSoundGenerator.isPlaying) {
            airplane.engineLeftSoundGenerator.gain.gain.value = 0.5*attenuation;
            airplane.engineRightSoundGenerator.gain.gain.value = 0.5*attenuation;
         }
      }
   }

   /*
    * the title and the description of the current task shown in the
    * head-up display
    */
   getTaskInfo (task) {
      switch (task) {
         case TASK_COINS:
            return {title: "Task 1 / 3 &ndash; Collect "+COINS_REQUIRED+" coins",
                    detail: "Walk to the villages and collect the golden coins on foot. "+
                            "Follow the arrow below."};
         case TASK_CHECKPOINTS:
            return {title: "Task 2 / 3 &ndash; Checkpoint race",
                    detail: "Take a car (press 0-9 next to it) and drive through all "+
                            this.world.checkpointsCount+" checkpoints in the right order."};
         case TASK_RINGS:
            return {title: "Task 3 / 3 &ndash; Ring flight",
                    detail: "Take an airplane from the runway and fly through "+
                            RINGS_REQUIRED+" golden rings."};
         default:
            return {title: "All tasks completed!",
                    detail: "Well done! Enjoy the free ride or accompany the other players."};
      }
   }

   /*
    * advances a player to the next task
    */
   _advanceTask (pilotIndex, task) {
      let player = this.players[pilotIndex];
      player.task = task;
      if (pilotIndex===this.pilotIndex) {
         let info = this.getTaskInfo (task);
         this.ui.toast (info.title.replace ("&ndash;", "-"));
         if (task===TASK_DONE) {
            // the leaderboard is only shown when the own player has
            // completed all tasks and can be reopened with the
            // trophy button afterwards
            this.ui.setLeaderboardButtonVisible (true);
            this.showLeaderboard ();
         }
      }
      else if (task===TASK_DONE) {
         this.ui.toast (player.username+" has completed all tasks");
      }
   }

   /*
    * Shows the leaderboard with all players sorted by their scores.
    * It is shown automatically when the own player has completed all
    * tasks and can be reopened with the trophy button.
    */
   showLeaderboard () {
      let players = [];
      for (let i=0; i<this.players.length; i++) {
         let player = this.players[i];
         players.push ({name: player.username,
                        score: player.score,
                        connected: player.connected,
                        self: i===this.pilotIndex,
                        coins: Math.min (player.coins, COINS_REQUIRED),
                        coinsRequired: COINS_REQUIRED,
                        checkpoints: this.pilots[i] ? this.pilots[i].currentCheckpoint : 0,
                        checkpointsCount: this.world.checkpointsCount,
                        rings: Math.min (player.rings, RINGS_REQUIRED),
                        ringsRequired: RINGS_REQUIRED});
      }
      this.ui.showLeaderboard (players);
   }

   /*
    * Called on all peers when a player has passed a checkpoint:
    * updates the score, the ranking, the head-up display and removes
    * the curtain when it has been passed by the own player.
    */
   handleCheckpointPassed (pilotIndex, checkpointIndex, checkpointTime) {
      let pilot = this.pilots[pilotIndex];
      let player = this.players[pilotIndex];
      pilot.checkpointTimes.push (checkpointTime);
      pilot.currentCheckpoint++;
      let isFinish = checkpointIndex===this.world.checkpointsCount-1;
      let arrivalRank = this.checkpointsRanking[checkpointIndex].length;
      let points = scoreForRank (isFinish ? FINISH_SCORES : CHECKPOINT_SCORES, arrivalRank);
      player.score += points;
      if (pilotIndex===this.pilotIndex) {
         this.world.markCheckpointPassed (checkpointIndex);
         this.ui.toast (isFinish ? "Finish "+ordinalString (arrivalRank)+"! +"+points+" points"
                                 : "Checkpoint "+(checkpointIndex+1)+" as "+
                                   ordinalString (arrivalRank)+" +"+points+" points");
      }
      this.updateCheckpointsRanking (pilotIndex, checkpointIndex, checkpointTime);
      if (isFinish && player.task===TASK_CHECKPOINTS) {
         this._advanceTask (pilotIndex, TASK_RINGS);
      }
      this.updateHUD ();
   }

   handleCoinCollected (pilotIndex, coinIndex) {
      let player = this.players[pilotIndex];
      let coin = this.world.coins[coinIndex];
      let collectionRank = coin ? coin.collectedBy.size : COIN_SCORES.length;
      let points = scoreForRank (COIN_SCORES, collectionRank);
      this.world.collectCoin (coinIndex, pilotIndex, pilotIndex===this.pilotIndex);
      player.coins++;
      player.score += points;
      if (pilotIndex===this.pilotIndex) {
         this.ui.toast ("Coin collected"+(collectionRank===0 ? " first!" : "")+" +"+points+" points ("+
                        Math.min (player.coins, COINS_REQUIRED)+" / "+COINS_REQUIRED+")");
      }
      if (player.task===TASK_COINS && player.coins>=COINS_REQUIRED) {
         this._advanceTask (pilotIndex, TASK_CHECKPOINTS);
      }
      this.updateHUD ();
   }

   handleRingCollected (pilotIndex, ringIndex) {
      let player = this.players[pilotIndex];
      let ring = this.world.rings[ringIndex];
      let collectionRank = ring ? ring.collectedBy.size : RING_SCORES.length;
      let points = scoreForRank (RING_SCORES, collectionRank);
      this.world.collectRing (ringIndex, pilotIndex, pilotIndex===this.pilotIndex);
      player.rings++;
      player.score += points;
      if (pilotIndex===this.pilotIndex) {
         this.ui.toast ("Ring passed"+(collectionRank===0 ? " first!" : "")+" +"+points+" points ("+
                        Math.min (player.rings, RINGS_REQUIRED)+" / "+RINGS_REQUIRED+")");
      }
      if (player.task===TASK_RINGS && player.rings>=RINGS_REQUIRED) {
         this._advanceTask (pilotIndex, TASK_DONE);
      }
      this.updateHUD ();
   }

   handleReceiveObjectFromServer (message) {
      switch (message.t) {
         case START_RACE: {
            let pilotIndex = message.pilotIndex;
            let usernames = message.usernames;
            if (!(usernames instanceof Array) || isNaN (pilotIndex)) {
               this.ui.showInfoDialog ("Error", "An error occured while starting the race.");
               return;
            }
            this._stopDialogPlayersInterval ();
            this._stopHelloInterval ();
            this.ui.closeStartDialog ();
            this.players = [];
            for (let i=0; i<usernames.length; i++) {
               this.players.push (new Player (usernames[i]));
            }
            this.pilotIndex = pilotIndex;
            this.seed = message.seed;
            this.startRace ();
            // The host may still be generating the world and sends
            // nothing during that time: the heartbeat timeout is only
            // armed again when the first message of the host arrives.
            this.serverConnection.lastReceiveTime = window.performance.now ();
            this.serverConnection.heartbeatArmed = false;
            this.started = true;
            this.animate = this.animateGameClient;
            this.mouseMove = this.mouseMoveClient;
            this.keyDown = this.keyDownClient;
            this.keyUp = this.keyUpClient;
         }
         break;
         case CHECKPOINT: {
            if (!this.started) {
               return;
            }
            this.handleCheckpointPassed (message.p, message.c, message.s);
         }
         break;
         case COLLECT_COIN: {
            if (this.started) {
               this.handleCoinCollected (message.p, message.i);
            }
         }
         break;
         case COLLECT_RING: {
            if (this.started) {
               this.handleRingCollected (message.p, message.i);
            }
         }
         break;
         case PLAYER_DISCONNECTED: {
            let player = this.players[message.i];
            if (player && player.connected) {
               player.connected = false;
               this.ui.toast (player.username+" disconnected");
               this.updateHUD ();
            }
         }
         break;
         case VEHICLES_NEARBY: {
            if (this.pilot) {
               this.pilot.updateKeyboardMappingPanelClient (message.airplanes, message.cars);
            }
         }
         break;
         case CAR_TOGGLE_LIGHTS: {
            this.cars[message.i].toggleLights ();
         }
         break;
         case CAR_TOGGLE_BRAKING_LIGHTS: {
            this.cars[message.i].toggleBrakingLights ();
         }
         break;
         case CAR_TOGGLE_REVERSE_GEAR_LIGHTS: {
            this.cars[message.i].toggleReverseGearLight ();
         }
         break;
         case AIRPLANE_THROTTLE: {
            if (this.pilot && this.pilot.vehicle instanceof Plane) {
               this.pilot.vehicle.throttle = message.v;
            }
         }
         break;
         case PILOT_START_WALKING: {
            let pilot = this.pilots[message.i];
            if (pilot && pilot.animationMixer) {
               pilot.setWalkingAnimation ();
            }
         }
         break;
         case PILOT_STOP_WALKING: {
            let pilot = this.pilots[message.i];
            if (pilot && pilot.animationMixer) {
               pilot.stopWalkingAnimation ();
            }
         }
         break;
         case ADD_PILOT_TO_AIRPLANE: {
            let pilot = this.pilots[message.p];
            let airplane = this.airplanes[message.v];
            if (!pilot || !airplane) {
               return;
            }
            pilot.vehicle = airplane;
            airplane.pilot = pilot;
            scene.remove (pilot);
            airplane.add (pilot);
            pilot.rotation.set (0, 0, 0);
            pilot.position.copy (airplane.pilotPosition);
            if (pilot===this.pilot) {
               airplane.setActive (true);
            }
            else {
               this._setVehicleSoundActive (airplane, true);
            }
            if (pilot.animationMixer) {
               pilot.setSittingAnimation ();
            }
         }
         break;
         case ADD_PILOT_TO_CAR: {
            let pilot = this.pilots[message.p];
            let car = this.cars[message.v];
            if (!pilot || !car) {
               return;
            }
            pilot.vehicle = car;
            car.pilot = pilot;
            scene.remove (pilot);
            car.add (pilot);
            pilot.rotation.set (0, 0, 0);
            pilot.position.copy (car.pilotPosition);
            if (pilot===this.pilot) {
               car.setActive (true);
            }
            else {
               this._setVehicleSoundActive (car, true);
            }
            if (pilot.animationMixer && pilot.action) {
               pilot.stopAnimation ();
               pilot.setSittingAnimation ();
            }
         }
         break;
         case REMOVE_PILOT_FROM_VEHICLE: {
            let pilot = this.pilots[message.i];
            if (!pilot || !pilot.vehicle) {
               return;
            }
            let vehicle = pilot.vehicle;
            if (pilot.action) {
               pilot.stopAnimation ();
            }
            vehicle.remove (pilot);
            vehicle.pilot = null;
            if (pilot===this.pilot) {
               vehicle.setActive (false);
               pilot.setActive (true);
               setStatusBar (true, this.pilotStatusBarText);
            }
            else {
               this._setVehicleSoundActive (vehicle, false);
            }
            pilot.vehicle = null;
            scene.add (pilot);
         }
         break;
      }
   }

   addCar ({index, x, y, z, rotationY, vehicleName, color, setCameraCallback, statusBarText}) {
      let game = this;
      let toggleLightsCallback = null;
      let toggleBrakingLightsCallback = null;
      let toggleReverseGearLightCallback = null;
      if (this.server) {
         toggleLightsCallback = (carIndex) => game.sendObjectToClients ({t: CAR_TOGGLE_LIGHTS, i: carIndex});
         toggleBrakingLightsCallback = (carIndex) => game.sendObjectToClients ({t: CAR_TOGGLE_BRAKING_LIGHTS, i: carIndex});
         toggleReverseGearLightCallback = (carIndex) => game.sendObjectToClients ({t: CAR_TOGGLE_REVERSE_GEAR_LIGHTS, i: carIndex});
      }
      // Soft rally suspension: the damping ratios are given relative
      // to the critical damping (a ratio of 1 is critically damped),
      // so the suspension swings slightly like a real rally car.
      let car = new Car ({game: this, x: x, y: y, z: z,
                          rotationX: 0, rotationY: rotationY, rotationZ: 0, hasSpotLights: true,
                          vehicleName: vehicleName, color: color, setCameraCallback: setCameraCallback,
                          suspensionRestLength: 1.2, suspensionStiffness: 10,
                          suspensionDampingRelaxationRatio: 0.7, suspensionDampingCompressionRatio: 0.4,
                          rollInfluence: 0.03, friction: FRICTION_TARMAC,
                          statusBarText: statusBarText,
                          centerOfMass: new THREE.Vector3(0, -0.5, 0),
                          // the new behavior only affects the cars of this
                          // game: simulated wheel spin, a limited engine
                          // force and weaker brakes
                          wheelSpinSimulation: true,
                          maxEngineForce: 3000,
                          brakeTorqueFactor: 0.5,
                          // driving aids of the wheel spin simulation:
                          // the traction control keeps the driven
                          // wheels from spinning and the anti-lock
                          // braking system keeps the wheels from
                          // locking while braking
                          tractionControl: true,
                          antiLockBrakes: true});
      car.index = index;
      car.wheelFrictionCache = [FRICTION_TARMAC, FRICTION_TARMAC, FRICTION_TARMAC, FRICTION_TARMAC];
      car.wheelSurfaceNames = ["Tarmac", "Tarmac", "Tarmac", "Tarmac"];
      car.setToggleLightsCallback (toggleLightsCallback);
      car.setToggleBrakingLightsCallback (toggleBrakingLightsCallback);
      car.setToggleReverseGearLightCallback (toggleReverseGearLightCallback);
      this.cars.push (car);
      scene.add (car);
   }

   addAirplane ({index, x, y, z, rotationY, setCameraCallback, statusBarText}) {
      let plane = new Plane ({game: this, use3dPhysics: true, position: new THREE.Vector3 (x, y, z),
                              rotation: new THREE.Euler (0, rotationY, 0),
                              setCameraCallback: setCameraCallback, hasSpotLight: true, consumesFuel: false,
                              statusBarText: statusBarText});
      plane.index = index;
      plane.lastSentThrottle = undefined;
      this.airplanes.push (plane);
      scene.add (plane);
   }

   addPilot ({index, x, y, z, setCameraCallback}) {
      let player = this.players[index];
      let pilot = new Pilot ({game: this, x: x, y: y, z: z,
                              setCameraCallback: setCameraCallback, player: player});
      pilot.index = index;
      let game = this;
      if (this.server) {
         pilot.setStartWalkingCallback (() => game.sendObjectToClients ({t: PILOT_START_WALKING, i: index}));
         pilot.setStopWalkingCallback (() => game.sendObjectToClients ({t: PILOT_STOP_WALKING, i: index}));
         pilot.setEnterVehicleCallback (function (vehicle) {
            let type = vehicle instanceof Plane ? ADD_PILOT_TO_AIRPLANE : ADD_PILOT_TO_CAR;
            if (index!==0 && vehicle instanceof Plane) {
               vehicle.startEngine ();
            }
            game.sendObjectToClients ({t: type, p: index, v: vehicle.index});
         });
         pilot.setExitVehicleCallback (function () {
            game.sendObjectToClients ({t: REMOVE_PILOT_FROM_VEHICLE, i: index});
         });
         if (index!==0) {
            pilot.setUpdateNearbyVehiclesCallback (function (nearbyVehicles) {
               let connection = game.clientConnectionArray[index-1];
               if (connection) {
                  game.sendNearbyVehicles (connection, nearbyVehicles);
               }
            });
         }
      }
      if (this.pilotIndex===index) {
         this.pilot = pilot;
         this.pilot.setActive (true);
      }
      this.pilots.push (pilot);
      scene.add (pilot);
   }

   startRace () {
      let gameRace = this;
      this._resumeAudioContext ();

      let oldCamera = camera;
      oldCamera.remove (soundGeneratorAudioListener);

      let drawDistance = this.settings.drawDistance;
      scene = new THREE.Scene ();
      scene.fog = new THREE.Fog (0x9db3d8, 0.35*drawDistance, drawDistance);

      camera = new THREE.PerspectiveCamera (75, cameraAspect, 0.1, drawDistance);
      camera.rotation.y = Math.PI;
      camera.position.set (0, 100, -10);
      camera.add (soundGeneratorAudioListener);
      this.cameraStartFocalLength = camera.getFocalLength ();
      this.sceneCamera = camera;

      var skySphere = new SkySphere (2400);
      skySphere.setSunPosition (5000, 3000, 2000);
      let skySphereScale = 0.95*drawDistance/2400;
      skySphere.skySphere.scale.set (skySphereScale, skySphereScale, skySphereScale);
      this.skySphere = skySphere;
      scene.add (skySphere);

      this.initStatisticsPanel ();
      scene.add (camera);

      this.world = new RaceWorld (this, this.seed);
      this.world.generate ();
      this.world.setQuality (this.settings.quality);
      this.world.setDetailedTrees (this.settings.detailedTrees);
      this._addResetPlane (this.world.waterLevel-0.4);

      for (let i=0; i<this.world.checkpointsCount; i++) {
         this.checkpointsRanking.push ([]);
      }

      // make sure that the chunks below all spawn points have
      // rigid bodies before the objects are created
      let spawnAnchors = [];
      for (let spawn of this.world.carSpawns.concat (this.world.airplaneSpawns, this.world.pilotSpawns)) {
         spawnAnchors.push (new THREE.Vector3 (spawn.x, spawn.y, spawn.z));
      }
      this.world.update (spawnAnchors[0], spawnAnchors);

      let setCameraCallback = function (newCamera) {
         gameRace.setCamera (newCamera);
      };

      let carStatusBarText = "&uarr;&nbsp;accelerate | &darr;&nbsp;brake | &larr;&nbsp;&rarr;&nbsp;steering | R&nbsp;reverse&nbsp;gear | S&nbsp;reset&nbsp;position | C&nbsp;camera | L&nbsp;lights | E&nbsp;exit&nbsp;car";
      let planeStatusBarText = "+&nbsp;-&nbsp;throttle | B&nbsp;brake | &larr;&nbsp;&rarr;&nbsp;rudder | mouse&nbsp;elevator&nbsp;and&nbsp;ailerons | S&nbsp;reset&nbsp;position | C&nbsp;camera | E&nbsp;exit&nbsp;airplane";

      let carNames = ["red car", "green car", "blue car", "yellow car", "gray car", "orange car", "white car", "purple car"];
      let carColors = ["#aa0000", "#004000", "#000090", "#c7b010", "#303030", "#b05000", "#d0d0d0", "#500050"];

      let carsCount = Math.min (this.players.length+1, this.world.carSpawns.length);
      for (let i=0; i<carsCount; i++) {
         let spawn = this.world.carSpawns[i];
         this.addCar ({index: i, x: spawn.x, y: spawn.y, z: spawn.z, rotationY: spawn.rotationY,
                       vehicleName: carNames[i], color: new THREE.Color (carColors[i]),
                       setCameraCallback: setCameraCallback, statusBarText: carStatusBarText});
      }

      for (let i=0; i<this.world.airplaneSpawns.length; i++) {
         let spawn = this.world.airplaneSpawns[i];
         this.addAirplane ({index: i, x: spawn.x, y: spawn.y, z: spawn.z, rotationY: spawn.rotationY,
                            setCameraCallback: setCameraCallback, statusBarText: planeStatusBarText});
      }

      // the map of the airplanes shows the roads, the rings and the
      // positions of the vehicles
      this.mapBackground = this.world.renderMapBackground (250);
      for (let airplane of this.airplanes) {
         this._initAirplaneMap (airplane);
      }

      for (let i=0; i<this.players.length; i++) {
         let spawn = this.world.pilotSpawns[i%this.world.pilotSpawns.length];
         this.addPilot ({index: i, x: spawn.x, y: spawn.y, z: spawn.z,
                         setCameraCallback: setCameraCallback});
      }

      this.ui.showHUD (() => this.showSettingsOverlay (), () => this.showLeaderboard ());
      this.updateHUD ();

      // The game only receives keyboard input and can only play audio
      // when the canvas is focused, so the user is asked to click.
      // The hint is shown again whenever the game loses the focus.
      this._showClickHint ("Click anywhere to begin");
      this._initFocusListeners ();

      this.startTime = window.performance.now ();
      this.lastTimeAnimate = window.performance.now ();
   }

   _showClickHint (text) {
      let game = this;
      this.ui.showClickToContinue (text, function () {
         game._resumeAudioContext ();
         canvas.focus ();
      });
   }

   /*
    * Shows the hint for clicking whenever the game has lost the
    * focus, e.g. when the user has clicked outside of the game or has
    * switched to another window, except when one of the dialogs of
    * the game is open.
    */
   _initFocusListeners () {
      if (this._focusListenersInitialized) {
         return;
      }
      this._focusListenersInitialized = true;
      let game = this;
      this._onFocusLost = function () {
         // the check is delayed, because when the user clicks a
         // button of the user interface, the dialog of the button
         // opens shortly after the canvas has lost the focus
         window.setTimeout (function () {
            if (!game.started || current_scene!==game ||
                document.activeElement===canvas ||
                game.ui.isSettingsShown () || game.ui.isLeaderboardShown () ||
                game.ui.infoOverlay || game.ui.startDialogOverlay ||
                game.ui.isClickToContinueShown ()) {
               return;
            }
            game._showClickHint ("Click anywhere to continue");
         }, 150);
      };
      this._onFocusGained = function () {
         game.ui.hideClickToContinue ();
      };
      canvas.addEventListener ("blur", this._onFocusLost);
      canvas.addEventListener ("focus", this._onFocusGained);
      window.addEventListener ("blur", this._onFocusLost);
   }

   _removeFocusListeners () {
      if (!this._focusListenersInitialized) {
         return;
      }
      this._focusListenersInitialized = false;
      canvas.removeEventListener ("blur", this._onFocusLost);
      canvas.removeEventListener ("focus", this._onFocusGained);
      window.removeEventListener ("blur", this._onFocusLost);
   }

   /*
    * Replaces the map drawing method of the airplane, so that the map
    * shows the road network, the golden rings which the own player
    * still needs to pass and the positions of all cars and airplanes.
    */
   _initAirplaneMap (airplane) {
      let game = this;
      airplane.updateMap = function (time) {
         if (time-this.mapLastUpdateTime<500) {
            return;
         }
         this.mapLastUpdateTime = time;
         let size = this.mapSize;
         let context = this.canvasMapContext;
         let range = game.world.mapRange;
         let toMapX = (x) => 0.5*size-x/range*0.5*size;
         let toMapY = (z) => 0.5*size-z/range*0.5*size;

         context.clearRect (0, 0, size, size);
         context.fillStyle = "rgba(0, 0, 0, 0.35)";
         context.fillRect (0, 0, size, size);
         context.drawImage (game.mapBackground, 0, 0);

         context.font = "32px sans-serif";
         context.strokeStyle = "rgba(0, 0, 0, 0.75)";
         context.fillStyle = "rgba(0, 255, 0, 0.75)";
         let textHeight = 23;
         let textMetrics = context.measureText ("N");
         context.fillText ("N", 0.5*size-0.5*textMetrics.width, 5+textHeight);
         context.fillText ("S", 0.5*size-0.5*textMetrics.width, size-5);
         context.fillText ("E", size-context.measureText ("E").width-5, 0.5*size+0.5*textHeight);
         context.fillText ("W", 5, 0.5*size+0.5*textHeight);

         // Objects outside of the range of the map are drawn clamped
         // to the border of the map, so that e.g. the dot of the own
         // airplane never disappears when it is far away.
         let drawCircle = function (x, z, radius, style) {
            let mapX = Math.min (Math.max (toMapX (x), radius+1), size-radius-1);
            let mapY = Math.min (Math.max (toMapY (z), radius+1), size-radius-1);
            context.fillStyle = style;
            context.beginPath ();
            context.arc (mapX, mapY, radius, 0, 2*Math.PI);
            context.fill ();
         };

         for (let ring of game.world.rings) {
            if (!ring.collectedBy.has (game.pilotIndex)) {
               drawCircle (ring.x, ring.z, 3.5, "rgba(255, 210, 74, 0.95)");
            }
         }
         for (let car of game.cars) {
            drawCircle (car.position.x, car.position.z, 2.5, "rgba(80, 200, 255, 0.9)");
         }
         for (let otherAirplane of game.airplanes) {
            if (otherAirplane!==this) {
               drawCircle (otherAirplane.position.x, otherAirplane.position.z, 3, "rgba(255, 140, 40, 0.9)");
            }
         }
         drawCircle (this.position.x, this.position.z, 4.5, "rgba(255, 0, 0, 0.9)");

         this.mapTexture.needsUpdate = true;
      };
   }

   /*
    * Moves the camera further away from the vehicle when it
    * accelerates and closer when it decelerates.
    */
   _updateChaseCamera (vehicle, speedKmh, dt) {
      let defaultDistance;
      if (vehicle instanceof Plane) {
         defaultDistance = 20;
      }
      else {
         defaultDistance = 7.5;
      }
      let targetDistance = -(defaultDistance+Math.min (Math.abs (speedKmh), 180)*0.05);
      let currentDistance = vehicle.cameraHorizontalDistance!==undefined ? vehicle.cameraHorizontalDistance : -10;
      let factor = Math.min (1, 2*dt);
      currentDistance += (targetDistance-currentDistance)*factor;
      vehicle.cameraHorizontalDistance = currentDistance;
      vehicle.cameraVerticalDistance = 3.5+0.25*(-currentDistance-defaultDistance);
   }

   /*
    * Returns the speed of the own vehicle in km/h for the dynamic
    * camera distance.
    */
   _getOwnVehicleSpeed (vehicle) {
      if (vehicle instanceof Plane) {
         return 3.6*vehicle.speed;
      }
      if (this.server) {
         return 0.5*(vehicle.wheelRevsPerSecond[vehicle.FRONT_LEFT_WHEEL]+
                     vehicle.wheelRevsPerSecond[vehicle.FRONT_RIGHT_WHEEL])*
                2*Math.PI*vehicle.wheelRadius*3.6;
      }
      return vehicle.lastReceivedSpeed ? vehicle.lastReceivedSpeed : 0;
   }

   /*
    * Updates the arrow of the head-up display which points into the
    * direction of the target of the current task.
    */
   _updateTaskGuidance () {
      if (!this.pilot || !this.ui.hud) {
         return;
      }
      let player = this.players[this.pilotIndex];
      let position = this.pilot.vehicle ? this.pilot.vehicle.position : this.pilot.position;
      let target = null;

      if (player.task===TASK_COINS) {
         let minimumDistanceSquared = Infinity;
         for (let coin of this.world.coins) {
            if (coin.collectedBy.has (this.pilotIndex)) {
               continue;
            }
            let dx = coin.x-position.x;
            let dz = coin.z-position.z;
            let distanceSquared = dx*dx+dz*dz;
            if (distanceSquared<minimumDistanceSquared) {
               minimumDistanceSquared = distanceSquared;
               target = coin;
            }
         }
      }
      else if (player.task===TASK_CHECKPOINTS) {
         let checkpointIndex = this.pilot.currentCheckpoint;
         if (checkpointIndex<this.world.checkpointPositions.length) {
            target = this.world.checkpointPositions[checkpointIndex];
         }
      }
      else if (player.task===TASK_RINGS) {
         if (!(this.pilot.vehicle instanceof Plane)) {
            // the player needs an airplane first: the arrow points to
            // the nearest airplane which is not used by another player
            let minimumDistanceSquared = Infinity;
            for (let airplane of this.airplanes) {
               if (airplane.pilot) {
                  continue;
               }
               let dx = airplane.position.x-position.x;
               let dz = airplane.position.z-position.z;
               let distanceSquared = dx*dx+dz*dz;
               if (distanceSquared<minimumDistanceSquared) {
                  minimumDistanceSquared = distanceSquared;
                  target = airplane.position;
               }
            }
         }
         else {
            let minimumDistanceSquared = Infinity;
            for (let ring of this.world.rings) {
               if (ring.collectedBy.has (this.pilotIndex)) {
                  continue;
               }
               let dx = ring.x-position.x;
               let dz = ring.z-position.z;
               let distanceSquared = dx*dx+dz*dz;
               if (distanceSquared<minimumDistanceSquared) {
                  minimumDistanceSquared = distanceSquared;
                  target = ring;
               }
            }
         }
      }

      if (!target) {
         this.ui.setGuidance (null);
         return;
      }
      let dx = target.x-position.x;
      let dz = target.z-position.z;
      let distance = Math.sqrt (dx*dx+dz*dz);
      camera.getWorldDirection (this._cameraWorldPosition);
      let cameraYaw = Math.atan2 (this._cameraWorldPosition.x, this._cameraWorldPosition.z);
      let relativeAngle = Math.atan2 (dx, dz)-cameraYaw;
      while (relativeAngle>Math.PI) {
         relativeAngle -= 2*Math.PI;
      }
      while (relativeAngle<-Math.PI) {
         relativeAngle += 2*Math.PI;
      }
      let distanceText = distance>=1000 ? (0.001*distance).toFixed (1)+" km" : Math.round (distance)+" m";
      this.ui.setGuidance (-relativeAngle*180/Math.PI, distanceText);
   }

   /*
    * Returns the name of the surface below one wheel, estimated
    * geometrically from the world position of the wheel. Used at the
    * clients, which do not run the physics simulation.
    */
   _estimateWheelSurface (wheel) {
      wheel.getWorldPosition (this._wheelWorldPosition);
      let x = this._wheelWorldPosition.x;
      let y = this._wheelWorldPosition.y;
      let z = this._wheelWorldPosition.z;
      let surface = this.world.getRoadSurfaceAt (x, y, z);
      if (surface==="runway") {
         return "Runway";
      }
      if (surface==="tarmac") {
         return "Tarmac";
      }
      if (surface==="gravel") {
         return "Gravel";
      }
      if (surface==="shoulder") {
         return "Shoulder";
      }
      if (y-this.world.getHeight (x, z)>1.5) {
         return "In the air";
      }
      return "Grass";
   }

   /*
    * Shows the type of the surface below each of the four wheels in
    * the head-up display, only while the own player sits in a car.
    * The host uses the surfaces which are applied to the wheels by
    * the physics simulation, the clients estimate them from the
    * positions of the wheels.
    */
   _updateSurfaceHUD () {
      if (!this.pilot || !this.ui.hud) {
         return;
      }
      let car = this.pilot.vehicle;
      if (!(car instanceof Car) || !car.wheels || car.wheels.length<4) {
         this.ui.setSurface (null);
         return;
      }
      let surfaces;
      if (this.server && car.wheelSurfaceNames) {
         surfaces = car.wheelSurfaceNames;
      }
      else {
         surfaces = [this._estimateWheelSurface (car.wheels[0]),
                     this._estimateWheelSurface (car.wheels[1]),
                     this._estimateWheelSurface (car.wheels[2]),
                     this._estimateWheelSurface (car.wheels[3])];
      }
      this.ui.setSurface ("front left: <b>"+surfaces[0]+"</b> &ndash; front right: <b>"+surfaces[1]+"</b><br>"+
                          "rear left: <b>"+surfaces[2]+"</b> &ndash; rear right: <b>"+surfaces[3]+"</b>");
   }

   updateHUD () {
      let player = this.players[this.pilotIndex];
      let players = [];
      let connectedCount = 0;
      for (let i=0; i<this.players.length; i++) {
         let currentPlayer = this.players[i];
         players.push ({name: currentPlayer.username, connected: currentPlayer.connected,
                        self: i===this.pilotIndex, score: currentPlayer.score});
         if (currentPlayer.connected) {
            connectedCount++;
         }
      }
      let taskInfo = this.getTaskInfo (player ? player.task : TASK_COINS);
      this.ui.updateHUD ({score: player ? player.score : 0,
                          taskTitle: taskInfo.title,
                          taskDetail: taskInfo.detail,
                          tasks: {checkpoints: [this.pilot ? this.pilot.currentCheckpoint : 0, this.world.checkpointsCount],
                                  coins: [Math.min (player ? player.coins : 0, COINS_REQUIRED), COINS_REQUIRED],
                                  rings: [Math.min (player ? player.rings : 0, RINGS_REQUIRED), RINGS_REQUIRED]},
                          players: players,
                          connectedCount: connectedCount});
      // keep an open leaderboard up to date when the scores of the
      // other players change
      if (this.ui.isLeaderboardShown ()) {
         this.showLeaderboard ();
      }
   }

   close () {
      this._removeFocusListeners ();
      this.ui.destroy ();
      this.closeConnections ();
      for (let car of this.cars) {
         if (car.engineSoundGenerator) {
            car.engineSoundGenerator.stop ();
         }
      }
      for (let airplane of this.airplanes) {
         if (airplane.engineLeftSoundGenerator) {
            airplane.engineLeftSoundGenerator.stop ();
            airplane.engineRightSoundGenerator.stop ();
         }
      }
   }

   _drawText (context, text, x, y) {
      context.fillText (text, x, y);
      context.strokeText (text, x, y);
   }

   _drawTextWithSuperscript (context, text, superscript, x, y) {
      context.fillText (text, x, y);
      context.strokeText (text, x, y);
      let width = context.measureText (text).width;
      x += width;
      let font = context.font;
      context.font = "24px sans-serif";
      context.textBaseline = "bottom";
      context.fillText (superscript, x, y-5);
      context.strokeText (superscript, x, y-5);
      context.textBaseline = "alphabetic";
      context.font = font;
   }

   initStatisticsPanel () {
      let canvasStatisticsPanel = document.createElement ("canvas");
      this.canvasStatisticsPanel = canvasStatisticsPanel;
      let context = canvasStatisticsPanel.getContext ("2d");
      this.contextStatisticPanel = context;
      let width = 425;
      let height = 125;
      canvasStatisticsPanel.width = width;
      canvasStatisticsPanel.height = height;
      context.font = "32px sans-serif";

      this.textureStaticsPanel = new THREE.CanvasTexture (canvasStatisticsPanel);
      this.textureStaticsPanel.minFilter = THREE.LinearFilter;
      this.textureStaticsPanel.wrapS = THREE.ClampToEdgeWrapping;
      this.textureStaticsPanel.wrapT = THREE.ClampToEdgeWrapping;
      let mapGeometry = new THREE.PlaneGeometry (0.075, 0.075*height/width);
      let mapMaterial = new THREE.MeshBasicMaterial ({map: this.textureStaticsPanel, transparent: true});
      this.statisticsPanel = new THREE.Mesh (mapGeometry, mapMaterial);
      this.statisticsPanel.position.x = 0.15;
      this.statisticsPanel.position.y = 0.055;
      this.statisticsPanelStartPositionZ = -0.15;
      this.statisticsPanel.position.z = this.statisticsPanelStartPositionZ;
   }

   _getFormattedTime (timeHundredthsOfASecond) {
      let seconds = Math.floor (timeHundredthsOfASecond/100);

      let hours = Math.floor (seconds/3600).toString ();
      if (hours.length===1) {
         hours = "0"+hours;
      }

      let minutes = (Math.floor (seconds/60)%60).toString ();
      if (minutes.length===1) {
         minutes = "0"+minutes;
      }

      seconds = (seconds%60).toString ();
      if (seconds.length===1) {
         seconds = "0"+seconds;
      }

      let frac = (timeHundredthsOfASecond%100).toString ();
      while (frac.length<2) {
         frac = "0"+frac;
      }

      return hours+":"+minutes+":"+seconds+"."+frac;
   }

   updateStatisticsPanel () {
      if (!this.pilot || this.pilot.currentCheckpoint===0) {
         return;
      }
      let context = this.contextStatisticPanel;
      let texture = this.textureStaticsPanel;
      let canvasStatisticsPanel = this.canvasStatisticsPanel;
      context.clearRect (0, 0, canvasStatisticsPanel.width, canvasStatisticsPanel.height);
      context.fillStyle = "rgba(25, 25, 25, 0.25)";
      context.fillRect (0, 0, canvasStatisticsPanel.width, canvasStatisticsPanel.height);
      context.strokeStyle = "rgba(0, 0, 0, 0.75)";
      context.fillStyle = "rgba(255, 255, 255, 0.75)";
      this._drawText (context, "Last checkpoint", 5, 25);

      let checkpointRanking = this.checkpointsRanking[this.pilot.currentCheckpoint-1];
      let startIndex = Math.max (0, Math.min (this.currentCheckpointRanking-2, checkpointRanking.length-3));
      let endIndex = Math.min (checkpointRanking.length, startIndex+3);
      let line = 0;
      for (let i=startIndex; i<endIndex; i++) {
         let positionY = 55+line*30;
         line++;
         this._drawText (context, this.pilots[checkpointRanking[i].pilotIndex].player.username, 5, positionY);
         let ranking = i+1;
         let superscript = "th";
         if (ranking===1) {
            superscript = "st";
         }
         else if (ranking===2) {
            superscript = "nd";
         }
         else if (ranking===3) {
            superscript = "rd";
         }
         this._drawTextWithSuperscript (context, ranking, superscript, 205, positionY);
         this._drawText (context, this._getFormattedTime (checkpointRanking[i].time), 255, positionY);
      }

      texture.needsUpdate = true;
   }

   updateCheckpointsRanking (pilotIndex, checkpointIndex, checkpointTime) {
      this.checkpointsRanking[checkpointIndex].push ({pilotIndex: pilotIndex,
                                                      username: this.pilots[pilotIndex].player.username,
                                                      checkpointIndex: checkpointIndex, time: checkpointTime});
      if (pilotIndex===this.pilotIndex) {
         this.currentCheckpointRanking = this.checkpointsRanking[checkpointIndex].length;
      }
      if (this.pilot && checkpointIndex+1===this.pilot.currentCheckpoint) {
         this.updateStatisticsPanel ();
      }
   }

   /*
    * Sets the camera used by the renderer.
    * If this method is called without any argument,
    * "this.sceneCamera" is used by the renderer.
    */
   setCamera (newCamera) {
      camera.remove (this.statisticsPanel);
      camera.remove (soundGeneratorAudioListener);
      if (!newCamera) {
         camera = this.sceneCamera;
      }
      else {
         newCamera.aspect = camera.aspect;
         newCamera.far = camera.far;
         newCamera.updateProjectionMatrix ();
         camera = newCamera;
      }
      camera.add (soundGeneratorAudioListener);
      let focalLength = camera.getFocalLength ();
      this.statisticsPanel.position.z = this.statisticsPanelStartPositionZ*focalLength/this.cameraStartFocalLength;
      camera.add (this.statisticsPanel);
   }

   resumeAnimation () {
      this.lastTimeAnimate = window.performance.now ();
      this.clock.getDelta ();
   }

   animate () {
   }

   /*
    * Adjusts the friction of the wheels of the car depending on the
    * surface below each wheel: tarmac has the most grip, gravel and
    * grass are more slippery.
    * The surface is determined geometrically from the position of the
    * contact point of the wheel, because the raycast of a wheel
    * sometimes hits the terrain below the road instead of the road
    * itself, e.g. when a vertex of the coarse terrain mesh pokes
    * slightly through the road surface. Therefore, the type of the
    * hit rigid body is only used when the contact point is not on a
    * road, so that the low friction of the grass is never applied
    * while driving on a road or on the runway.
    */
   _updateWheelFriction (car) {
      let raycastVehicle = car.raycastVehicle;
      let maxThrottle = 1;
      for (let i=0; i<4; i++) {
         let wheelInfo = raycastVehicle.getWheelInfo (i);
         let raycastInfo = wheelInfo.get_m_raycastInfo ();
         let friction = FRICTION_GRASS;
         let surfaceName = "Grass";
         if (raycastInfo.get_m_isInContact ()) {
            // The contact point of the wheel with the ground. The
            // hard point (the point where the suspension is attached
            // to the chassis) is used as a fallback, it lies at most
            // about two meters above the contact point.
            let contactPoint = raycastInfo.get_m_contactPointWS ();
            if (!contactPoint) {
               contactPoint = raycastInfo.get_m_hardPointWS ();
            }
            let surface = this.world.getRoadSurfaceAt (contactPoint.x (), contactPoint.y (), contactPoint.z ());
            if (surface==="runway" || surface==="tarmac") {
               friction = FRICTION_TARMAC;
               surfaceName = surface==="runway" ? "Runway" : "Tarmac";
            }
            else if (surface==="gravel") {
               friction = FRICTION_GRAVEL;
               surfaceName = "Gravel";
            }
            else if (surface==="shoulder") {
               friction = FRICTION_SHOULDER;
               surfaceName = "Shoulder";
            }
            else {
               let groundObject = raycastInfo.get_m_groundObject ();
               if (groundObject) {
                  groundObject = Ammo.btRigidBody.prototype.upcast (groundObject);
                  switch (groundObject.type) {
                     case "road_tarmac":
                        friction = FRICTION_TARMAC;
                        surfaceName = "Tarmac";
                        break;
                     case "road_gravel":
                        friction = FRICTION_GRAVEL;
                        surfaceName = "Gravel";
                        break;
                     case "road_shoulder":
                     case "house":
                        friction = FRICTION_SHOULDER;
                        surfaceName = "Shoulder";
                        break;
                  }
               }
            }
         }
         else {
            surfaceName = "In the air";
         }
         if (car.wheelSurfaceNames) {
            car.wheelSurfaceNames[i] = surfaceName;
            if (surfaceName=="Grass") {
               maxThrottle = 0.5;
            }
         }
         if (car.wheelFrictionCache[i]!==friction) {
            car.wheelFrictionCache[i] = friction;
            wheelInfo.set_m_frictionSlip (friction);
         }
      }
      car.maxThrottle = maxThrottle;
   }

   /*
    * Generates the chunks of the terrain around the camera and around
    * all pilots and vehicles.
    */
   _updateWorldChunks (dt, clientMode) {
      this.timeSinceLastWorldUpdate += dt;
      if (this.timeSinceLastWorldUpdate<0.25) {
         return;
      }
      this.timeSinceLastWorldUpdate = 0;
      camera.getWorldPosition (this._cameraWorldPosition);
      let physicsAnchors;
      if (clientMode) {
         let anchorObject = this.pilot ? (this.pilot.vehicle ? this.pilot.vehicle : this.pilot) : null;
         physicsAnchors = anchorObject ? [anchorObject.position] : [];
      }
      else {
         physicsAnchors = [];
         for (let pilot of this.pilots) {
            if (!pilot.vehicle) {
               physicsAnchors.push (pilot.position);
            }
         }
         for (let car of this.cars) {
            physicsAnchors.push (car.position);
         }
         for (let airplane of this.airplanes) {
            physicsAnchors.push (airplane.position);
         }
      }
      this.world.update (this._cameraWorldPosition, physicsAnchors);
   }

   /*
    * Checks at the host whether a player has collected a coin on foot
    * or has flown through a ring with an airplane.
    */
   _updateCollectibles (dt) {
      this.timeSinceLastCollectiblesCheck += dt;
      if (this.timeSinceLastCollectiblesCheck<0.15) {
         return;
      }
      this.timeSinceLastCollectiblesCheck = 0;

      for (let pilot of this.pilots) {
         let player = this.players[pilot.index];
         if (pilot.vehicle || !player.connected || player.task!==TASK_COINS) {
            continue;
         }
         for (let i=0; i<this.world.coins.length; i++) {
            let coin = this.world.coins[i];
            if (coin.collectedBy.has (pilot.index)) {
               continue;
            }
            let dx = coin.x-pilot.position.x;
            let dy = coin.y-pilot.position.y;
            let dz = coin.z-pilot.position.z;
            if (dx*dx+dy*dy+dz*dz<2.5*2.5) {
               this.handleCoinCollected (pilot.index, i);
               this.sendObjectToClients ({t: COLLECT_COIN, p: pilot.index, i: i});
            }
         }
      }

      // A ring counts as passed also when only the wing of the
      // airplane touches it, therefore half of the wingspan is added
      // to the radius of the ring.
      let ringDistance = this.world.ringRadius+10;
      for (let airplane of this.airplanes) {
         if (!airplane.pilot) {
            continue;
         }
         let player = this.players[airplane.pilot.index];
         if (player.task!==TASK_RINGS) {
            continue;
         }
         for (let i=0; i<this.world.rings.length; i++) {
            let ring = this.world.rings[i];
            if (ring.collectedBy.has (airplane.pilot.index)) {
               continue;
            }
            let dx = ring.x-airplane.position.x;
            let dy = ring.y-airplane.position.y;
            let dz = ring.z-airplane.position.z;
            if (dx*dx+dy*dy+dz*dz<ringDistance*ringDistance) {
               this.handleRingCollected (airplane.pilot.index, i);
               this.sendObjectToClients ({t: COLLECT_RING, p: airplane.pilot.index, i: i});
            }
         }
      }
   }

   /*
    * animation loop of the clients which only applies the transforms
    * received from the host
    */
   animateGameClient () {
      let time = window.performance.now ();
      let interval = 0.001*(time-this.lastTimeAnimate);
      this.lastTimeAnimate = time;

      for (let i=0; i<this.pilots.length; i++) {
         if (this.pilots[i].animationMixer) {
            this.pilots[i].animateClient (interval);
         }
      }

      for (let airplane of this.airplanes) {
         airplane.animateClient3d (time, interval);
         // rotate the propellers with the speed received from the host
         airplane.propeller_right.rotation.y -= airplane.propeller_right_speed*interval;
         airplane.propeller_left.rotation.y += airplane.propeller_left_speed*interval;
      }

      let vehicle = this.pilot ? this.pilot.vehicle : null;
      if (vehicle) {
         if (vehicle instanceof Plane) {
            vehicle.updateMap (time);
         }
         if (vehicle.updateCameraBehindVehicle) {
            this._updateChaseCamera (vehicle, this._getOwnVehicleSpeed (vehicle), interval);
            Camera.updateCameraBehindObject (this.physicsWorld, vehicle, camera, 1.75);
         }
      }

      this.world.animateCollectibles (interval);
      this._updateWorldChunks (interval, true);
      this.world.animateVegetation (camera, interval);
      this._updateTaskGuidance ();
      this._updateSurfaceHUD ();
      this._updateVehicleSoundAttenuation (interval);
      camera.getWorldPosition (this.skySphere.position);

      // heartbeat: lets the host detect when this tab has been closed
      // and detects when the host is not reachable anymore
      this.timeSinceLastPing = (this.timeSinceLastPing||0)+interval;
      if (this.timeSinceLastPing>2) {
         this.timeSinceLastPing = 0;
         this.serverConnection.sendObject ({t: PING});
      }
      if (this.serverConnection.isConnected () && this.serverConnection.heartbeatArmed &&
          time-this.serverConnection.lastReceiveTime>CONNECTION_TIMEOUT) {
         this.serverConnection._handleConnectionLost (true);
      }
   }

   /*
    * animation loop of the host running the physics simulation
    */
   animateGame () {
      let time = window.performance.now ();
      let interval = 0.001*(time-this.lastTimeAnimate);
      this.lastTimeAnimate = time;

      var dt = this.clock.getDelta ();
      let fixedTimeStep = this.updateInterval;
      let steps = this.physicsWorld.stepSimulation (dt, 100, fixedTimeStep);

      for (var i=0; i<this.pilots.length; i++) {
         this.pilots[i].animate (dt, fixedTimeStep, steps, !this.pilots[i].vehicle, i);
      }

      for (var i=0; i<this.rigidBodies.length; i++) {
         var obj = this.rigidBodies[i];

         if (obj.rigidBody) {
            let rigidBody = obj.rigidBody;
            let motionState = rigidBody.getMotionState ();

            if (motionState) {
               motionState.getWorldTransform (this.TRANSFORM_CONST);
               var position = this.TRANSFORM_CONST.getOrigin ();
               var quaternion = this.TRANSFORM_CONST.getRotation ();
               obj.position.set (position.x (), position.y (), position.z ());
               obj.quaternion.set (quaternion.x (), quaternion.y (), quaternion.z (), quaternion.w ());
            }
         }
         else if (obj.collisionObject) {
            let collisionObject = obj.collisionObject;
            let transform = collisionObject.getWorldTransform ();
            var position = transform.getOrigin ();
            var quaternion = transform.getRotation ();
            obj.position.set (position.x (), position.y (), position.z ());
            obj.quaternion.set (quaternion.x (), quaternion.y (), quaternion.z (), quaternion.w ());
         }

         var raycastVehicle = obj.raycastVehicle;
         if (raycastVehicle) {
            obj.animate (dt, fixedTimeStep, steps, obj.pilot);
            // The friction has to be updated before "updateTransform",
            // because "updateWheelTransform" of the raycast vehicle
            // resets the contact flags of the wheels, which are only
            // set again by the next step of the simulation.
            if (obj instanceof Car) {
               this._updateWheelFriction (obj);
            }
            obj.updateTransform ();
            if (obj.pilot) {
               this.physicsWorld.contactTest (obj.rigidBody, this.contactResultCallback);
            }
            if (this.pilot.vehicle && raycastVehicle===this.pilot.vehicle.raycastVehicle &&
                obj.updateCameraBehindVehicle) {
               this._updateChaseCamera (obj, this._getOwnVehicleSpeed (obj), dt);
               Camera.updateCameraBehindObject (this.physicsWorld, obj, camera, 1.75);
            }
         }
      }

      // reset pilots which have fallen off the world
      for (let pilot of this.pilots) {
         if (!pilot.vehicle && pilot.position.y<-35 && pilot.ghostObject) {
            let spawn = this.world.pilotSpawns[pilot.index%this.world.pilotSpawns.length];
            let transform = pilot.ghostObject.getWorldTransform ();
            transform.getOrigin ().setValue (spawn.x, spawn.y, spawn.z);
            pilot.ghostObject.setWorldTransform (transform);
         }
      }

      this.world.animateCollectibles (dt);
      this._updateWorldChunks (dt, false);
      this.world.animateVegetation (camera, dt);
      this._updateCollectibles (dt);
      this._updateTaskGuidance ();
      this._updateSurfaceHUD ();
      this._updateVehicleSoundAttenuation (dt);
      camera.getWorldPosition (this.skySphere.position);

      // heartbeat: detects players whose browser tab has been closed
      this.timeSinceLastHeartbeatCheck = (this.timeSinceLastHeartbeatCheck||0)+dt;
      if (this.timeSinceLastHeartbeatCheck>2) {
         this.timeSinceLastHeartbeatCheck = 0;
         for (let connection of this.clientConnectionArray) {
            if (connection.isConnected () && connection.heartbeatArmed &&
                time-connection.lastReceiveTime>CONNECTION_TIMEOUT) {
               connection._handleConnectionLost (true);
            }
         }
      }

      // The transforms are sent with a limited rate and only for objects
      // which are moving for saving bandwidth.
      this.timeSinceLastNetworkSend += dt;
      if (this.clientConnectionArray.length===0 ||
          this.timeSinceLastNetworkSend<this.networkSendInterval) {
         return;
      }
      this.timeSinceLastNetworkSend = 0;

      for (let i=0; i<this.pilots.length; i++) {
         let pilot = this.pilots[i];
         if (pilot.vehicle) {
            if (pilot.positionInVehicleSent) {
               continue;
            }
            pilot.positionInVehicleSent = true;
         }
         this.sendPilotTransformToClients (i, pilot);
      }
      for (let i=0; i<this.cars.length; i++) {
         let car = this.cars[i];
         if (!car.lastSentPosition) {
            car.lastSentPosition = new THREE.Vector3 (Infinity, Infinity, Infinity);
         }
         if (car.pilot || car.lastSentPosition.distanceToSquared (car.position)>0.000025) {
            car.lastSentPosition.copy (car.position);
            this.sendCarTransformToClients (i, car);
         }
      }
      for (let i=0; i<this.airplanes.length; i++) {
         let airplane = this.airplanes[i];
         if (!airplane.lastSentPosition) {
            airplane.lastSentPosition = new THREE.Vector3 (Infinity, Infinity, Infinity);
         }
         if (airplane.pilot || airplane.lastSentPosition.distanceToSquared (airplane.position)>0.000025) {
            airplane.lastSentPosition.copy (airplane.position);
            this.sendAirplaneTransformToClients (i, airplane);
         }
      }
   }
}

export default GameRace;
