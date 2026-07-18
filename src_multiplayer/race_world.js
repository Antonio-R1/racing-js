/*
 * Copyright (c) 2021-2026 Antonio-R1
 * License: https://github.com/Antonio-R1/racing-js/blob/main/LICENSE | GNU AGPLv3
 *
 * The procedurally generated world of the rally game:
 *  - a road network with a long main loop and gravel shortcut roads
 *    with junctions, embankments and bridges over valleys and rivers
 *  - endless terrain with rivers and seas, generated in chunks when
 *    the players move away from the track
 *  - checkpoints held by posts on both sides of the road with a
 *    semi-transparent curtain which disappears when it has been passed
 *  - villages, towns and industrial areas with different types of
 *    buildings, trees with a 3d model and billboards as level of detail
 *  - collectable coins and rings for the tasks on foot and with the
 *    airplane
 */

import * as THREE from './three_js/build/three.module.js';
import {Water} from './three_js/examples/jsm/objects/Water.js';
import Trees, {Trees3D} from './tree.js';
import {SeededRandom, Houses, GrassField, Bushes} from './scenery.js';

class TerrainChunks {

   constructor (world, game) {
      this.world = world;
      this.game = game;
      this.chunkSize = 400;
      this.segments = 32;
      this.visualRadius = 3;
      this.chunks = new Map ();
      this._color = new THREE.Color ();
   }

   _key (chunkX, chunkZ) {
      return chunkX+"_"+chunkZ;
   }

   /*
    * generates the chunks along the corridor of all roads at the start
    * of the race, they are never removed
    */
   generateCore (roads) {
      for (let road of roads) {
         for (let i=0; i<road.samples.length; i+=5) {
            let sample = road.samples[i];
            let chunkX = Math.floor (sample.x/this.chunkSize);
            let chunkZ = Math.floor (sample.z/this.chunkSize);
            for (let z=chunkZ-1; z<=chunkZ+1; z++) {
               for (let x=chunkX-1; x<=chunkX+1; x++) {
                  let chunk = this._ensureChunk (x, z);
                  chunk.persistent = true;
               }
            }
         }
      }
   }

   _ensureChunk (chunkX, chunkZ) {
      let key = this._key (chunkX, chunkZ);
      let chunk = this.chunks.get (key);
      if (chunk) {
         return chunk;
      }

      let size = this.chunkSize;
      let geometry = new THREE.PlaneGeometry (size, size, this.segments, this.segments);
      geometry.rotateX (-0.5*Math.PI);
      geometry.translate ((chunkX+0.5)*size, 0, (chunkZ+0.5)*size);
      let positions = geometry.attributes.position;
      let colors = new Float32Array (3*positions.count);
      for (let i=0; i<positions.count; i++) {
         let x = positions.getX (i);
         let z = positions.getZ (i);
         let height = this.world.sampleTerrain (x, z, this._color);
         positions.setY (i, height);
         colors[3*i] = this._color.r;
         colors[3*i+1] = this._color.g;
         colors[3*i+2] = this._color.b;
      }
      geometry.setAttribute ("color", new THREE.Float32BufferAttribute (colors, 3));
      geometry.computeVertexNormals ();

      let mesh = new THREE.Mesh (geometry, this.world.terrainMaterial);
      scene.add (mesh);

      chunk = {chunkX: chunkX, chunkZ: chunkZ, mesh: mesh, body: null, persistent: false, trees: null};

      // billboard trees on the chunks away from the track
      let centerX = (chunkX+0.5)*size;
      let centerZ = (chunkZ+0.5)*size;
      let random = new SeededRandom ((this.world.seedNumber^(chunkX*73856093)^(chunkZ*19349663))>>>0);
      let treesCount = Math.floor (random.next ()*10);
      if (treesCount>2 && this.world.getNearestRoadSample (centerX, centerZ).sample===null) {
         let treePositions = [];
         for (let i=0; i<treesCount; i++) {
            let x = centerX+size*(random.next ()-0.5);
            let z = centerZ+size*(random.next ()-0.5);
            let height = this.world.getHeight (x, z);
            // The center of the chunk is far away from the roads, but
            // the chunk is large, so a road, the runway or a building
            // can still cross it: every tree is checked individually.
            if (height<this.world.waterLevel+0.5 ||
                this.world.getNearestRoadSample (x, z).distance<this.world.roadHalfWidth+8 ||
                this.world._runwayDistance (x, z)<15 ||
                !this.world.isOutsideOfAllHouses (x, z, 2)) {
               continue;
            }
            treePositions.push (new THREE.Vector3 (x, height, z));
         }
         if (treePositions.length>0) {
            chunk.trees = new Trees ({positions: treePositions, size: 13,
                                      boundingSpherePosition: new THREE.Vector3 (centerX, 0, centerZ),
                                      boundingSphereRadius: size});
            scene.add (chunk.trees);
         }
      }

      this.chunks.set (key, chunk);
      return chunk;
   }

   _ensureBody (chunk) {
      if (chunk.body) {
         return;
      }
      chunk.body = this.game.addStaticTriangleMeshBody (chunk.mesh.geometry, "terrain");
   }

   _removeBody (chunk) {
      if (chunk.body) {
         this.game.physicsWorld.removeRigidBody (chunk.body);
         chunk.body = null;
      }
   }

   _removeChunk (key, chunk) {
      this._removeBody (chunk);
      scene.remove (chunk.mesh);
      chunk.mesh.geometry.dispose ();
      if (chunk.trees) {
         scene.remove (chunk.trees);
         chunk.trees.geometry.dispose ();
      }
      this.chunks.delete (key);
   }

   /*
    * Creates the chunks around the passed anchors.
    * "visualAnchor" is the position of the camera, around which the
    * chunks are shown. Around each position of "physicsAnchors" (all
    * pilots and vehicles) rigid bodies are created, so that the
    * objects never fall through the ground.
    */
   update (visualAnchor, physicsAnchors) {
      let size = this.chunkSize;
      let neededVisual = new Set ();
      // Chunks are removed one chunk further away than they are
      // created (hysteresis), so that the chunks and their trees do
      // not appear and disappear repeatedly when moving along the
      // border of the created area.
      let keepVisual = new Set ();
      let centerChunkX = Math.floor (visualAnchor.x/size);
      let centerChunkZ = Math.floor (visualAnchor.z/size);
      for (let chunkZ=centerChunkZ-this.visualRadius-1; chunkZ<=centerChunkZ+this.visualRadius+1; chunkZ++) {
         for (let chunkX=centerChunkX-this.visualRadius-1; chunkX<=centerChunkX+this.visualRadius+1; chunkX++) {
            keepVisual.add (this._key (chunkX, chunkZ));
            if (chunkZ>=centerChunkZ-this.visualRadius && chunkZ<=centerChunkZ+this.visualRadius &&
                chunkX>=centerChunkX-this.visualRadius && chunkX<=centerChunkX+this.visualRadius) {
               neededVisual.add (this._key (chunkX, chunkZ));
            }
         }
      }

      let neededPhysics = new Set ();
      for (let anchor of physicsAnchors) {
         let anchorChunkX = Math.floor (anchor.x/size);
         let anchorChunkZ = Math.floor (anchor.z/size);
         for (let chunkZ=anchorChunkZ-1; chunkZ<=anchorChunkZ+1; chunkZ++) {
            for (let chunkX=anchorChunkX-1; chunkX<=anchorChunkX+1; chunkX++) {
               neededPhysics.add (this._key (chunkX, chunkZ));
            }
         }
      }

      // create the needed chunks with a limited budget per call for
      // avoiding stutters, chunks below the players are always created
      let createBudget = 3;
      for (let key of neededPhysics) {
         let parts = key.split ("_");
         let chunk = this._ensureChunk (parseInt (parts[0]), parseInt (parts[1]));
         this._ensureBody (chunk);
      }
      for (let key of neededVisual) {
         if (!this.chunks.has (key)) {
            if (createBudget<=0) {
               continue;
            }
            createBudget--;
            let parts = key.split ("_");
            this._ensureChunk (parseInt (parts[0]), parseInt (parts[1]));
         }
      }

      // remove the chunks and rigid bodies which are not needed anymore
      for (let [key, chunk] of this.chunks) {
         if (chunk.body && !neededPhysics.has (key)) {
            this._removeBody (chunk);
         }
         if (!chunk.persistent && !keepVisual.has (key) && !neededPhysics.has (key)) {
            this._removeChunk (key, chunk);
         }
      }
   }
}

class RaceWorld {

   constructor (game, seed) {
      this.game = game;
      this.seedNumber = SeededRandom.hashString (seed.toString ());
      this.random = new SeededRandom (seed);
      this.roadHalfWidth = 5;
      this.mainSamplesCount = 900;
      this.checkpointsCount = 9;
      this.waterLevel = 1.5;
      this.roads = [];
      this.checkpointCurtains = [];
      this.checkpointPositions = [];
      this.carSpawns = [];
      this.airplaneSpawns = [];
      this.pilotSpawns = [];
      this.coins = [];
      this.rings = [];
      this.ringRadius = 16;
      this.trees3d = null;
      this.detailedTrees = true;
      this.mapRange = 1000;

      this.TARMAC = 0;
      this.GRAVEL = 1;

      this.terrainMaterial = new THREE.MeshLambertMaterial ({vertexColors: true});
      this._grassColorLow = new THREE.Color (0.21, 0.42, 0.13);
      this._grassColorHigh = new THREE.Color (0.35, 0.53, 0.19);
      this._meadowColor = new THREE.Color (0.45, 0.52, 0.18);
      this._dirtColor = new THREE.Color (0.44, 0.35, 0.21);
      this._rockColor = new THREE.Color (0.52, 0.50, 0.46);
      this._sandColor = new THREE.Color (0.72, 0.67, 0.48);

      this._initNoise ();
      this.chunks = new TerrainChunks (this, game);
   }

   _initNoise () {
      this.permutation = new Uint8Array (256);
      for (let i=0; i<256; i++) {
         this.permutation[i] = i;
      }
      for (let i=255; i>0; i--) {
         let j = Math.floor (this.random.next ()*(i+1));
         let tmp = this.permutation[i];
         this.permutation[i] = this.permutation[j];
         this.permutation[j] = tmp;
      }
   }

   _hash (ix, iz) {
      let p = this.permutation;
      return p[(p[ix&255]+iz)&255]/255;
   }

   _valueNoise (x, z) {
      let ix = Math.floor (x);
      let iz = Math.floor (z);
      let fx = x-ix;
      let fz = z-iz;
      fx = fx*fx*(3-2*fx);
      fz = fz*fz*(3-2*fz);
      let topLeft = this._hash (ix, iz);
      let topRight = this._hash (ix+1, iz);
      let bottomLeft = this._hash (ix, iz+1);
      let bottomRight = this._hash (ix+1, iz+1);
      let top = topLeft+(topRight-topLeft)*fx;
      let bottom = bottomLeft+(bottomRight-bottomLeft)*fx;
      return top+(bottom-top)*fz;
   }

   /*
    * The height of the hills without the flattened road and runway.
    * Large scale noise forms seas and smaller noise bands carve
    * rivers into the terrain.
    */
   _hillHeight (x, z) {
      let height = 26*this._valueNoise (x/300+7.3, z/300+3.1)+
                    8*this._valueNoise (x/75+13.7, z/75+29.2)+
                  1.5*this._valueNoise (x/20+31.1, z/20+17.9);
      let sea = this._valueNoise (x/900+3.7, z/900+9.1);
      if (sea>0.72) {
         height -= 40*RaceWorld._smoothstep (0.72, 0.85, sea);
      }
      let river = Math.abs (this._valueNoise (x/500+23.7, z/500+42.3)-0.5);
      if (river<0.05) {
         height -= 18*(1-RaceWorld._smoothstep (0.012, 0.05, river));
      }
      return height;
   }

   static _smoothstep (edge0, edge1, x) {
      let t = (x-edge0)/(edge1-edge0);
      if (t<0) {
         t = 0;
      }
      if (t>1) {
         t = 1;
      }
      return t*t*(3-2*t);
   }

   generate () {
      this._generateRoadNetwork ();
      this._generateRunway ();
      this._generateFarPlane ();
      this._generateWater ();
      for (let road of this.roads) {
         this._generateRoadObject3d (road);
         this._generateBridges (road);
      }
      this._generateRunwayObject3d ();
      this._generateCheckpoints ();
      this._generateSettlements ();
      // the chunks are generated after the settlements, so that the
      // billboard trees on the chunks can avoid the buildings
      this.chunks.generateCore (this.roads);
      this._generateTrees ();
      this._generateBushes ();
      this._generateGrass ();
      this._generateCollectibles ();
      this._computeSpawnPoints ();
   }

   _sampleCurve (curve, count, closed) {
      let samples = new Array (count);
      let point = new THREE.Vector3 ();
      let tangent = new THREE.Vector3 ();
      let divisions = closed ? count : count-1;
      for (let i=0; i<count; i++) {
         let t = closed ? i/divisions : Math.min (i/divisions, 1);
         curve.getPoint (t, point);
         curve.getTangent (t, tangent);
         let tangentLength = Math.sqrt (tangent.x*tangent.x+tangent.z*tangent.z);
         let tx = tangent.x/tangentLength;
         let tz = tangent.z/tangentLength;
         samples[i] = {x: point.x, z: point.z, y: 0,
                       tx: tx, tz: tz,
                       nx: -tz, nz: tx,
                       bridge: false, surface: this.TARMAC};
      }
      return samples;
   }

   /*
    * Computes the heights of the road: the heights of the hills are
    * smoothed, dips are spanned with straight sections (bridges) and
    * the road is kept above the water.
    * For open roads the heights of the two ends can be fixed, so that
    * the junctions with other roads fit.
    */
   _computeRoadHeights (samples, closed, startHeight, endHeight) {
      let n = samples.length;
      let clampIndex = (i) => closed ? (i+n)%n : Math.min (Math.max (i, 0), n-1);
      let heights = new Array (n);
      for (let i=0; i<n; i++) {
         heights[i] = this._hillHeight (samples[i].x, samples[i].z);
      }
      let windowRadius = 7;
      for (let pass=0; pass<3; pass++) {
         let smoothedHeights = new Array (n);
         for (let i=0; i<n; i++) {
            let sum = 0;
            for (let j=-windowRadius; j<=windowRadius; j++) {
               sum += heights[clampIndex (i+j)];
            }
            smoothedHeights[i] = sum/(2*windowRadius+1);
         }
         heights = smoothedHeights;
      }
      // span the dips of the road with straight sections like a real
      // road, so that bridges are built over the valleys and rivers
      let spanRadius = 20;
      for (let pass=0; pass<3; pass++) {
         let raisedHeights = new Array (n);
         for (let i=0; i<n; i++) {
            let chord = 0.5*(heights[clampIndex (i-spanRadius)]+heights[clampIndex (i+spanRadius)]);
            raisedHeights[i] = Math.max (heights[i], chord-0.5);
         }
         heights = raisedHeights;
      }
      // the road always stays above the water
      for (let i=0; i<n; i++) {
         heights[i] = Math.max (heights[i], this.waterLevel+1.2);
      }
      // blend the ends of open roads to the heights of the junctions,
      // dead end roads only have a junction at the start
      if (!closed) {
         let blend = Math.min (15, Math.floor (n/3));
         for (let i=0; i<blend; i++) {
            let weight = i/blend;
            heights[i] = startHeight+(heights[i]-startHeight)*weight;
            if (endHeight!==undefined) {
               heights[n-1-i] = endHeight+(heights[n-1-i]-endHeight)*weight;
            }
         }
      }
      for (let i=0; i<n; i++) {
         samples[i].y = heights[i];
      }
      // where the road is much higher than the hills, a bridge is
      // built instead of piling up the terrain
      for (let i=0; i<n; i++) {
         if (samples[i].y-this._hillHeight (samples[i].x, samples[i].z)>5) {
            samples[i].bridge = true;
         }
      }
      for (let i=0; i<n; i++) {
         if (!samples[i].bridge &&
             samples[clampIndex (i-1)].bridge && samples[clampIndex (i+1)].bridge) {
            samples[i].bridge = true;
         }
      }
      // The samples near the junctions of open roads must never be
      // bridges: the bridge decision above uses the raw height of the
      // hills, but at a junction the terrain is pulled up to the road
      // of the junction anyway. A bridge at a junction would place
      // its railings as impassable walls across the other road.
      if (!closed) {
         let junctionGuard = Math.min (17, n);
         for (let i=0; i<junctionGuard; i++) {
            samples[i].bridge = false;
            if (endHeight!==undefined) {
               samples[n-1-i].bridge = false;
            }
         }
      }
   }

   _setRandomSurfaces (samples) {
      let index = 0;
      while (index<samples.length) {
         let length = 30+Math.floor (this.random.next ()*55);
         let type = this.random.next ()<0.55 ? this.TARMAC : this.GRAVEL;
         for (let i=0; i<length && index<samples.length; i++) {
            samples[index].surface = type;
            index++;
         }
      }
   }

   /*
    * Returns true when the closed loop of samples comes close to
    * itself, i.e. when two samples which are far away from each other
    * along the road are close to each other in the plane. Such loops
    * would create impassable crossings and are regenerated.
    */
   _loopSelfIntersects (samples, minimumDistance, minimumIndexDistance) {
      let n = samples.length;
      let minimumDistanceSquared = minimumDistance*minimumDistance;
      for (let i=0; i<n; i++) {
         for (let j=i+minimumIndexDistance; j<n; j++) {
            if (n-(j-i)<minimumIndexDistance) {
               continue;
            }
            let dx = samples[j].x-samples[i].x;
            let dz = samples[j].z-samples[i].z;
            if (dx*dx+dz*dz<minimumDistanceSquared) {
               return true;
            }
         }
      }
      return false;
   }

   /*
    * Returns true when the samples of a new road (excluding the
    * samples near its junctions) keep the passed minimum distance to
    * all samples of the already existing roads. Roads which would
    * cross another road or run too close alongside it are rejected,
    * because a crossing at different heights would create a wall
    * across the other road.
    */
   _roadClearOfOtherRoads (samples, startSkip, endSkip, minimumDistance) {
      let minimumDistanceSquared = minimumDistance*minimumDistance;
      for (let i=startSkip; i<samples.length-endSkip; i++) {
         let sample = samples[i];
         for (let road of this.roads) {
            for (let other of road.samples) {
               let dx = other.x-sample.x;
               let dz = other.z-sample.z;
               if (dx*dx+dz*dz<minimumDistanceSquared) {
                  return false;
               }
            }
         }
      }
      return true;
   }

   /*
    * Generates the road network: a long main loop, some gravel
    * shortcut roads which cut across the bays of the loop, so that
    * the network contains junctions, and dead end spur roads leading
    * to small hamlets.
    * All roads are checked against each other, so that no road
    * crosses another road outside of the junctions.
    */
   _generateRoadNetwork () {
      let mainSamples = null;
      // regenerate the main loop until it does not intersect itself
      for (let attempt=0; attempt<10; attempt++) {
         let controlPointsCount = 12;
         let controlPoints = [];
         for (let i=0; i<controlPointsCount; i++) {
            let angle = i/controlPointsCount*2*Math.PI+this.random.nextBetween (-0.12, 0.12);
            // prefer control points on land, so that the road only
            // crosses the water with shorter bridges
            let bestRadius = 600;
            let bestHeight = -Infinity;
            for (let heightAttempt=0; heightAttempt<6; heightAttempt++) {
               let radius = this.random.nextBetween (500, 700);
               let height = this._hillHeight (Math.cos (angle)*radius, Math.sin (angle)*radius);
               if (height>bestHeight) {
                  bestHeight = height;
                  bestRadius = radius;
               }
               if (height>this.waterLevel+3) {
                  break;
               }
            }
            controlPoints.push (new THREE.Vector3 (Math.cos (angle)*bestRadius, 0, Math.sin (angle)*bestRadius));
         }
         let mainCurve = new THREE.CatmullRomCurve3 (controlPoints, true, "catmullrom", 0.5);
         mainSamples = this._sampleCurve (mainCurve, this.mainSamplesCount, true);
         if (!this._loopSelfIntersects (mainSamples, 26, 40)) {
            break;
         }
      }
      this._computeRoadHeights (mainSamples, true);
      this._setRandomSurfaces (mainSamples);
      let mainRoad = {samples: mainSamples, closed: true, surfaceY: 0.12, index: 0};
      this.roads.push (mainRoad);
      this.mainRoad = mainRoad;

      // shortcut roads across the bays of the main loop, rejected and
      // retried when they would cross the main road or another shortcut
      let n = this.mainSamplesCount;
      let shortcutsCount = 4;
      for (let k=0; k<shortcutsCount; k++) {
         let regionStart = Math.floor (n*k/shortcutsCount);
         for (let attempt=0; attempt<12; attempt++) {
            let startIndex = regionStart+Math.floor (n*(0.03+0.05*this.random.next ()));
            let arc = Math.floor (n*(0.11+0.08*this.random.next ()));
            let endIndex = startIndex+arc;
            let startSample = mainSamples[startIndex%n];
            let endSample = mainSamples[endIndex%n];
            // junctions must not lie on bridges of the main road,
            // the railings of the bridge would block the junction
            if (startSample.bridge || endSample.bridge) {
               continue;
            }
            let midX = 0.5*(startSample.x+endSample.x);
            let midZ = 0.5*(startSample.z+endSample.z);
            let pull = this.random.nextBetween (0.55, 0.75);
            let points = [new THREE.Vector3 (startSample.x, 0, startSample.z),
                          new THREE.Vector3 (midX*pull, 0, midZ*pull),
                          new THREE.Vector3 (endSample.x, 0, endSample.z)];
            let curve = new THREE.CatmullRomCurve3 (points, false, "catmullrom", 0.5);
            let count = Math.max (40, Math.round (curve.getLength ()/4.5));
            let samples = this._sampleCurve (curve, count, false);
            // the shortcut has to leave and to reach the main road at
            // a reasonable angle, so that it does not run along the
            // middle of the main road near the junctions
            let startAngleSine = Math.abs (samples[0].tx*startSample.tz-samples[0].tz*startSample.tx);
            let endAngleSine = Math.abs (samples[count-1].tx*endSample.tz-samples[count-1].tz*endSample.tx);
            if (startAngleSine<0.42 || endAngleSine<0.42) {
               continue;
            }
            // the samples near the two junctions are allowed to be
            // close to the main road
            let junctionSkip = 16;
            if (!this._roadClearOfOtherRoads (samples, junctionSkip, junctionSkip, 30)) {
               continue;
            }
            this._computeRoadHeights (samples, false, startSample.y, endSample.y);
            for (let sample of samples) {
               sample.surface = this.GRAVEL;
            }
            this.roads.push ({samples: samples, closed: false, surfaceY: 0.09, index: this.roads.length});
            break;
         }
      }

      // dead end spur roads leading away from the main road to the
      // small hamlets, also checked against all other roads
      this.spurEnds = [];
      let spursCount = 3;
      for (let k=0; k<spursCount; k++) {
         let regionStart = Math.floor (n*(k+0.5)/spursCount);
         for (let attempt=0; attempt<10; attempt++) {
            let startIndex = (regionStart+Math.floor (n*0.08*this.random.next ()))%n;
            let startSample = mainSamples[startIndex];
            if (startSample.bridge) {
               continue;
            }
            let side = this.random.next ()<0.5 ? -1 : 1;
            let length = this.random.nextBetween (150, 280);
            let alongOffset = this.random.nextBetween (-60, 60);
            let endX = startSample.x+side*startSample.nx*length+startSample.tx*alongOffset;
            let endZ = startSample.z+side*startSample.nz*length+startSample.tz*alongOffset;
            if (this._hillHeight (endX, endZ)<this.waterLevel+2) {
               continue;
            }
            let midX = startSample.x+side*startSample.nx*0.5*length+startSample.tx*this.random.nextBetween (-25, 25);
            let midZ = startSample.z+side*startSample.nz*0.5*length+startSample.tz*this.random.nextBetween (-25, 25);
            let points = [new THREE.Vector3 (startSample.x, 0, startSample.z),
                          new THREE.Vector3 (midX, 0, midZ),
                          new THREE.Vector3 (endX, 0, endZ)];
            let curve = new THREE.CatmullRomCurve3 (points, false, "catmullrom", 0.5);
            let count = Math.max (30, Math.round (curve.getLength ()/4.5));
            let samples = this._sampleCurve (curve, count, false);
            if (!this._roadClearOfOtherRoads (samples, 16, 0, 30)) {
               continue;
            }
            this._computeRoadHeights (samples, false, startSample.y, undefined);
            for (let sample of samples) {
               sample.surface = this.GRAVEL;
            }
            this.roads.push ({samples: samples, closed: false, surfaceY: 0.09, index: this.roads.length});
            this.spurEnds.push ({x: endX, z: endZ});
            break;
         }
      }

      // spatial hash of the samples of all roads for finding the
      // distance of a point to the nearest road efficiently
      this.samplesHashCellSize = 20;
      this.samplesHash = new Map ();
      let maxRadius = 0;
      for (let road of this.roads) {
         for (let sample of road.samples) {
            let key = Math.floor (sample.x/this.samplesHashCellSize)+"_"+
                      Math.floor (sample.z/this.samplesHashCellSize);
            if (!this.samplesHash.has (key)) {
               this.samplesHash.set (key, []);
            }
            this.samplesHash.get (key).push (sample);
            maxRadius = Math.max (maxRadius, Math.sqrt (sample.x*sample.x+sample.z*sample.z));
         }
      }
      this.mapRange = Math.ceil (maxRadius+150);
   }

   /*
    * Returns the nearest road sample of the passed point when the
    * distance is less than about 60 m.
    */
   getNearestRoadSample (x, z) {
      let cellSize = this.samplesHashCellSize;
      let cellX = Math.floor (x/cellSize);
      let cellZ = Math.floor (z/cellSize);
      let minimumDistanceSquared = Infinity;
      let nearestSample = null;
      for (let iz=cellZ-3; iz<=cellZ+3; iz++) {
         for (let ix=cellX-3; ix<=cellX+3; ix++) {
            let cellSamples = this.samplesHash.get (ix+"_"+iz);
            if (!cellSamples) {
               continue;
            }
            for (let sample of cellSamples) {
               let dx = sample.x-x;
               let dz = sample.z-z;
               let distanceSquared = dx*dx+dz*dz;
               if (distanceSquared<minimumDistanceSquared) {
                  minimumDistanceSquared = distanceSquared;
                  nearestSample = sample;
               }
            }
         }
      }
      return {distance: Math.sqrt (minimumDistanceSquared), sample: nearestSample};
   }

   _generateRunway () {
      // find a place for the runway next to the road which does not
      // cross the road and which is not in the water
      let samples = this.mainRoad.samples;
      let n = samples.length;
      this.runway = null;
      let clearance = 55+12;
      for (let attempt=0; attempt<n/25; attempt++) {
         let sample = samples[(30+attempt*25)%n];
         if (sample.y<this.waterLevel+2 || sample.bridge) {
            continue;
         }
         for (let offset of [clearance+12, clearance+30]) {
            for (let side=1; side>=-1; side-=2) {
               let centerX = sample.x+side*sample.nx*offset;
               let centerZ = sample.z+side*sample.nz*offset;
               let fits = true;
               for (let u=-130; u<=130; u+=15) {
                  let x = centerX+sample.tx*u;
                  let z = centerZ+sample.tz*u;
                  if (this.getNearestRoadSample (x, z).distance<clearance ||
                      this._hillHeight (x, z)<this.waterLevel+1) {
                     fits = false;
                     break;
                  }
               }
               if (fits) {
                  this.runway = {cx: centerX, cz: centerZ, dx: sample.tx, dz: sample.tz,
                                 length: 240, width: 20,
                                 y: sample.y};
                  return;
               }
            }
         }
      }
      // fallback when no place has been found
      let sample = samples[30];
      this.runway = {cx: sample.x+sample.nx*75, cz: sample.z+sample.nz*75,
                     dx: sample.tx, dz: sample.tz, length: 240, width: 20,
                     y: Math.max (sample.y, this.waterLevel+1.5)};
   }

   /*
    * signed distance of a point to the rectangle of the runway,
    * negative when the point is inside of the rectangle
    */
   _runwayDistance (x, z) {
      let runway = this.runway;
      let relativeX = x-runway.cx;
      let relativeZ = z-runway.cz;
      let u = relativeX*runway.dx+relativeZ*runway.dz;
      let v = -relativeX*runway.dz+relativeZ*runway.dx;
      let du = Math.abs (u)-0.5*runway.length;
      let dv = Math.abs (v)-0.5*runway.width;
      return Math.max (du, dv);
   }

   /*
    * The final height of the terrain: the hills with the flattened
    * runway, the road bed which lies slightly below the road surface
    * and the valleys below the bridges.
    * The result of "getNearestRoadSample" can be passed as an
    * optional parameter when the caller has already looked it up,
    * so that the search does not run twice, e.g. for the many grass
    * tufts.
    */
   getHeight (x, z, nearestRoadSample) {
      let height = this._hillHeight (x, z);
      let runwayDistance = this._runwayDistance (x, z);
      if (runwayDistance<35) {
         let weight = 1-RaceWorld._smoothstep (0, 35, Math.max (runwayDistance, 0));
         height = height+(this.runway.y-height)*weight;
      }
      let nearest = nearestRoadSample ? nearestRoadSample : this.getNearestRoadSample (x, z);
      if (nearest.sample && nearest.distance<60) {
         let sample = nearest.sample;
         let weight = 1-RaceWorld._smoothstep (this.roadHalfWidth+6, 58, nearest.distance);
         if (sample.bridge) {
            // keep the valley, only make sure that the terrain stays
            // below the bridge
            let clearance = sample.y-3;
            if (height>clearance) {
               height = height+(clearance-height)*weight;
            }
         }
         else {
            height = height+(sample.y-1.0-height)*weight;
         }
      }
      return height;
   }

   /*
    * Returns the height of the terrain at the passed point and stores
    * the color of the terrain in "colorTarget".
    */
   sampleTerrain (x, z, colorTarget) {
      let height = this._hillHeight (x, z);
      let hillHeight = height;

      let runwayDistance = this._runwayDistance (x, z);
      if (runwayDistance<35) {
         let weight = 1-RaceWorld._smoothstep (0, 35, Math.max (runwayDistance, 0));
         height = height+(this.runway.y-height)*weight;
      }

      let nearest = this.getNearestRoadSample (x, z);
      if (nearest.sample && nearest.distance<60) {
         let sample = nearest.sample;
         let weight = 1-RaceWorld._smoothstep (this.roadHalfWidth+6, 58, nearest.distance);
         if (sample.bridge) {
            let clearance = sample.y-3;
            if (height>clearance) {
               height = height+(clearance-height)*weight;
            }
         }
         else {
            height = height+(sample.y-1.0-height)*weight;
         }
      }

      // color of the terrain: grass with brighter meadows, dirt next
      // to the road, sand at the water and rock at high altitudes
      let grassNoise = this._valueNoise (x/40+51.7, z/40+87.3);
      colorTarget.copy (this._grassColorLow).lerp (this._grassColorHigh, grassNoise);
      let meadowNoise = this._valueNoise (x/140+11.3, z/140+71.9);
      if (meadowNoise>0.62) {
         colorTarget.lerp (this._meadowColor, Math.min ((meadowNoise-0.62)/0.2, 1)*0.7);
      }
      if (hillHeight>26) {
         colorTarget.lerp (this._rockColor, Math.min ((hillHeight-26)/8, 1));
      }
      if (height<this.waterLevel+1.5) {
         colorTarget.lerp (this._sandColor, 1-RaceWorld._smoothstep (this.waterLevel-1, this.waterLevel+1.5, height));
      }
      if (nearest.sample && nearest.distance<this.roadHalfWidth+8) {
         let weight = 1-RaceWorld._smoothstep (this.roadHalfWidth+1, this.roadHalfWidth+8, nearest.distance);
         colorTarget.lerp (this._dirtColor, weight);
      }
      return height;
   }

   /*
    * A large simple plane below the fog which fills the horizon,
    * so that no holes are visible where no chunks exist.
    * The plane lies below the water surface, so that it does not
    * cover the rivers and the seas.
    */
   _generateFarPlane () {
      let geometry = new THREE.PlaneGeometry (30000, 30000, 1, 1);
      geometry.rotateX (-0.5*Math.PI);
      let material = new THREE.MeshLambertMaterial ({color: new THREE.Color (0.26, 0.45, 0.15)});
      this.farPlane = new THREE.Mesh (geometry, material);
      this.farPlane.position.y = this.waterLevel-2;
      scene.add (this.farPlane);
   }

   /*
    * the animated surface of the rivers and seas, rendered with the
    * "Water" object of three.js like in the island game
    */
   _generateWater () {
      let geometry = new THREE.PlaneGeometry (6000, 6000, 1, 1);
      this.waterMesh = new Water (geometry,
                                  {textureWidth: 512, textureHeight: 512,
                                   waterNormals: new THREE.TextureLoader ().load ("three_js/textures/waternormals.jpg",
                                      function (texture) {
                                         texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
                                      }),
                                   waterColor: 0x001e0f,
                                   alpha: 1.0,
                                   sunDirection: new THREE.Vector3 (5000, 3000, 2000).normalize (),
                                   sunColor: 0xffffff,
                                   distortionScale: 3.7,
                                   fog: scene.fog!==undefined});
      this.waterMesh.rotation.x = -0.5*Math.PI;
      this.waterMesh.position.y = this.waterLevel;
      scene.add (this.waterMesh);
   }

   _generateRoadObject3d (road) {
      let samples = road.samples;
      let n = samples.length;
      let halfWidth = this.roadHalfWidth;
      let sectionsCount = road.closed ? n+1 : n;
      // Each cross section of the road consists of four vertices:
      // the left embankment, the left and the right side of the road
      // and the right embankment. On bridges the outer vertices form
      // the girders of the bridge.
      let verticesPerSection = 4;
      let positions = new Float32Array (3*verticesPerSection*sectionsCount);
      let uvs = new Float32Array (2*verticesPerSection*sectionsCount);
      for (let i=0; i<sectionsCount; i++) {
         let sample = samples[i%n];
         let index = 3*verticesPerSection*i;
         let shoulderWidth, shoulderY;
         if (sample.bridge) {
            shoulderWidth = halfWidth+0.5;
            shoulderY = sample.y-1.4;
         }
         else {
            shoulderWidth = halfWidth+2.5;
            shoulderY = sample.y-1.0;
         }
         positions[index] = sample.x+sample.nx*shoulderWidth;
         positions[index+1] = shoulderY;
         positions[index+2] = sample.z+sample.nz*shoulderWidth;
         positions[index+3] = sample.x+sample.nx*halfWidth;
         positions[index+4] = sample.y+road.surfaceY;
         positions[index+5] = sample.z+sample.nz*halfWidth;
         positions[index+6] = sample.x-sample.nx*halfWidth;
         positions[index+7] = sample.y+road.surfaceY;
         positions[index+8] = sample.z-sample.nz*halfWidth;
         positions[index+9] = sample.x-sample.nx*shoulderWidth;
         positions[index+10] = shoulderY;
         positions[index+11] = sample.z-sample.nz*shoulderWidth;
         let uvIndex = 2*verticesPerSection*i;
         uvs[uvIndex] = -0.25;
         uvs[uvIndex+1] = 0.5*i;
         uvs[uvIndex+2] = 0;
         uvs[uvIndex+3] = 0.5*i;
         uvs[uvIndex+4] = 1;
         uvs[uvIndex+5] = 0.5*i;
         uvs[uvIndex+6] = 1.25;
         uvs[uvIndex+7] = 0.5*i;
      }

      let tarmacIndices = [];
      let gravelIndices = [];
      let shoulderIndices = [];
      for (let i=0; i<sectionsCount-1; i++) {
         let a = verticesPerSection*i;
         let b = verticesPerSection*(i+1);
         // left embankment
         shoulderIndices.push (a, b, a+1,
                               a+1, b, b+1);
         // surface of the road
         let indices = samples[i%n].surface===this.TARMAC ? tarmacIndices : gravelIndices;
         indices.push (a+1, b+1, a+2,
                       a+2, b+1, b+2);
         // right embankment
         shoulderIndices.push (a+2, b+2, a+3,
                               a+3, b+2, b+3);
      }

      let geometry = new THREE.BufferGeometry ();
      geometry.setAttribute ("position", new THREE.Float32BufferAttribute (positions, 3));
      geometry.setAttribute ("uv", new THREE.Float32BufferAttribute (uvs, 2));
      geometry.setIndex (tarmacIndices.concat (gravelIndices, shoulderIndices));
      geometry.addGroup (0, tarmacIndices.length, 0);
      geometry.addGroup (tarmacIndices.length, gravelIndices.length, 1);
      geometry.addGroup (tarmacIndices.length+gravelIndices.length, shoulderIndices.length, 2);
      geometry.computeVertexNormals ();

      if (!this.tarmacMaterial) {
         let tarmacTexture = new THREE.TextureLoader ().load ("images/tarmac_texture.png");
         tarmacTexture.wrapS = THREE.RepeatWrapping;
         tarmacTexture.wrapT = THREE.RepeatWrapping;
         // the materials are double sided, so that the bridges are
         // not transparent when they are seen from below
         this.tarmacMaterial = new THREE.MeshLambertMaterial ({map: tarmacTexture, side: THREE.DoubleSide});
         this.gravelMaterial = new THREE.MeshLambertMaterial ({color: 0x8a6f4d, side: THREE.DoubleSide});
         this.shoulderMaterial = new THREE.MeshLambertMaterial ({color: 0x6a5d4a, side: THREE.DoubleSide});
      }

      scene.add (new THREE.Mesh (geometry, [this.tarmacMaterial, this.gravelMaterial, this.shoulderMaterial]));

      // separate rigid bodies for the different surfaces, so that the
      // friction of the wheels can be adjusted depending on the surface
      if (tarmacIndices.length>0) {
         this.game.addStaticTriangleMeshBodyFromArrays (positions, tarmacIndices, "road_tarmac");
      }
      if (gravelIndices.length>0) {
         this.game.addStaticTriangleMeshBodyFromArrays (positions, gravelIndices, "road_gravel");
      }
      this.game.addStaticTriangleMeshBodyFromArrays (positions, shoulderIndices, "road_shoulder");
   }

   /*
    * railings and pillars for the sections of the road which
    * form bridges
    */
   _generateBridges (road) {
      let samples = road.samples;
      let n = samples.length;
      let halfWidth = this.roadHalfWidth;
      let railingPositions = [];
      let railingIndices = [];
      let pillarGeometries = [];

      let addRailingSection = function (x1, z1, x2, z2, y1, y2) {
         let base = railingPositions.length/3;
         railingPositions.push (x1, y1+0.1, z1,
                                x2, y2+0.1, z2,
                                x2, y2+1.1, z2,
                                x1, y1+1.1, z1);
         railingIndices.push (base, base+1, base+2,
                              base, base+2, base+3);
      };

      let sectionsCount = road.closed ? n : n-1;
      for (let i=0; i<sectionsCount; i++) {
         let sample = samples[i];
         let next = samples[(i+1)%n];
         if (!sample.bridge || !next.bridge) {
            continue;
         }
         for (let side=-1; side<=1; side+=2) {
            addRailingSection (sample.x+side*sample.nx*(halfWidth+0.3), sample.z+side*sample.nz*(halfWidth+0.3),
                               next.x+side*next.nx*(halfWidth+0.3), next.z+side*next.nz*(halfWidth+0.3),
                               sample.y, next.y);
         }
         if (i%8===0) {
            let groundHeight = this._hillHeight (sample.x, sample.z);
            let pillarHeight = sample.y-0.5-(groundHeight-1.5);
            if (pillarHeight>1) {
               let pillar = new THREE.CylinderGeometry (0.9, 1.3, pillarHeight, 10);
               pillar.translate (sample.x, groundHeight-1.5+0.5*pillarHeight, sample.z);
               pillarGeometries.push (pillar);
               // the rigid body of the pillar, so that nobody can
               // walk or drive through it
               this.game.addStaticCylinderBody (sample.x, groundHeight-1.5, sample.z, 1.1, pillarHeight);
            }
         }
      }

      if (railingPositions.length===0) {
         return;
      }

      let railingGeometry = new THREE.BufferGeometry ();
      railingGeometry.setAttribute ("position", new THREE.Float32BufferAttribute (railingPositions, 3));
      railingGeometry.setIndex (railingIndices);
      railingGeometry.computeVertexNormals ();
      let railingMaterial = new THREE.MeshLambertMaterial ({color: 0x9a9da5, side: THREE.DoubleSide});
      scene.add (new THREE.Mesh (railingGeometry, railingMaterial));
      // the railings keep the cars on the bridge
      this.game.addStaticTriangleMeshBodyFromArrays (railingPositions, railingIndices, "railing");

      if (pillarGeometries.length>0) {
         let mergedPositions = [];
         let mergedNormals = [];
         for (let geometry of pillarGeometries) {
            geometry = geometry.toNonIndexed ();
            let positionArray = geometry.attributes.position.array;
            let normalArray = geometry.attributes.normal.array;
            for (let i=0; i<positionArray.length; i++) {
               mergedPositions.push (positionArray[i]);
               mergedNormals.push (normalArray[i]);
            }
         }
         let pillarsGeometry = new THREE.BufferGeometry ();
         pillarsGeometry.setAttribute ("position", new THREE.Float32BufferAttribute (mergedPositions, 3));
         pillarsGeometry.setAttribute ("normal", new THREE.Float32BufferAttribute (mergedNormals, 3));
         let pillarsMaterial = new THREE.MeshLambertMaterial ({color: 0x8d8d8d});
         scene.add (new THREE.Mesh (pillarsGeometry, pillarsMaterial));
      }
   }

   _generateRunwayObject3d () {
      let runway = this.runway;
      let geometry = new THREE.PlaneGeometry (runway.width, runway.length);
      geometry.rotateX (-0.5*Math.PI);
      geometry.rotateY (Math.atan2 (runway.dx, runway.dz));
      geometry.translate (runway.cx, runway.y+0.06, runway.cz);
      let texture = new THREE.TextureLoader ().load ("images/runway.png");
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set (1, 10);
      let material = new THREE.MeshLambertMaterial ({map: texture});
      this.runwayMesh = new THREE.Mesh (geometry, material);
      scene.add (this.runwayMesh);
      // the rigid body of the runway, so that the wheels roll on
      // tarmac and not on the terrain below the runway
      this.game.addStaticTriangleMeshBody (geometry, "road_tarmac");
   }

   /*
    * Returns the type of the road surface at the passed point:
    * "runway", "tarmac", "gravel" or "shoulder", or "null" when the
    * point is not on a road. Used for the friction of the wheels and
    * for the surface type shown in the head-up display.
    */
   getRoadSurfaceAt (x, y, z) {
      if (this._runwayDistance (x, z)<=1 && Math.abs (y-this.runway.y)<4) {
         return "runway";
      }
      let nearest = this.getNearestRoadSample (x, z);
      if (!nearest.sample || Math.abs (y-nearest.sample.y)>4) {
         return null;
      }
      if (nearest.distance<=this.roadHalfWidth+0.5) {
         return nearest.sample.surface===this.TARMAC ? "tarmac" : "gravel";
      }
      if (nearest.distance<=this.roadHalfWidth+3) {
         return "shoulder";
      }
      return null;
   }

   _generateCheckpoints () {
      let samples = this.mainRoad.samples;
      let n = samples.length;
      let halfWidth = this.roadHalfWidth;
      let postGeometries = [];
      let textureLoader = new THREE.TextureLoader ();
      let checkpointTexture = textureLoader.load ("images/checkpoint.png");
      let finishTexture = textureLoader.load ("images/finish.png");
      let bannerHeight = 2.2;
      let postHeight = 7;
      let curtainMaterial = new THREE.MeshLambertMaterial ({color: 0x7fd4ff, transparent: true,
                                                            opacity: 0.3, side: THREE.DoubleSide,
                                                            depthWrite: false});

      for (let i=0; i<this.checkpointsCount; i++) {
         let sampleIndex = Math.round ((i+1)*n/this.checkpointsCount)%n;
         let sample = samples[sampleIndex];
         let isFinish = i===this.checkpointsCount-1;
         let heading = Math.atan2 (sample.tx, sample.tz);
         this.checkpointPositions.push ({x: sample.x, y: sample.y, z: sample.z});

         // the two brown sticks on the left and on the right of the road
         for (let side=-1; side<=1; side+=2) {
            let postGeometry = new THREE.CylinderGeometry (0.15, 0.15, postHeight, 8);
            postGeometry.translate (sample.x+side*sample.nx*(halfWidth+1.2),
                                    sample.y+0.5*postHeight,
                                    sample.z+side*sample.nz*(halfWidth+1.2));
            postGeometries.push (postGeometry);
         }

         // The banner with the checkpoint or finish image held by the
         // sticks. Two single sided planes are used, so that the image
         // is not mirrored on any of the two sides.
         let bannerGeometry = new THREE.PlaneGeometry (2*(halfWidth+1.2), bannerHeight);
         let bannerMaterial = new THREE.MeshLambertMaterial ({map: isFinish ? finishTexture : checkpointTexture,
                                                              side: THREE.FrontSide, transparent: true});
         let bannerY = sample.y+postHeight-0.5*bannerHeight;
         let bannerFront = new THREE.Mesh (bannerGeometry, bannerMaterial);
         bannerFront.position.set (sample.x-0.02*sample.tx, bannerY, sample.z-0.02*sample.tz);
         bannerFront.rotation.y = heading+Math.PI;
         scene.add (bannerFront);
         let bannerBack = new THREE.Mesh (bannerGeometry, bannerMaterial);
         bannerBack.position.set (sample.x+0.02*sample.tx, bannerY, sample.z+0.02*sample.tz);
         bannerBack.rotation.y = heading;
         scene.add (bannerBack);

         // the semi-transparent curtain below the banner which is
         // removed when the checkpoint has been passed
         let curtainHeight = postHeight-bannerHeight-0.4;
         let curtainGeometry = new THREE.PlaneGeometry (2*(halfWidth+1.2), curtainHeight);
         let curtain = new THREE.Mesh (curtainGeometry, curtainMaterial);
         curtain.position.set (sample.x, sample.y+0.3+0.5*curtainHeight, sample.z);
         curtain.rotation.y = heading;
         scene.add (curtain);
         this.checkpointCurtains.push (curtain);

         this.game.addCheckpointGhostObject (sample.x, sample.y+4.5, sample.z, heading,
                                             halfWidth+1.4, 4.5, 1.0, i);
      }

      // merge the geometries of all posts into one mesh
      let mergedPositions = [];
      let mergedNormals = [];
      for (let geometry of postGeometries) {
         geometry = geometry.toNonIndexed ();
         let positionArray = geometry.attributes.position.array;
         let normalArray = geometry.attributes.normal.array;
         for (let i=0; i<positionArray.length; i++) {
            mergedPositions.push (positionArray[i]);
            mergedNormals.push (normalArray[i]);
         }
      }
      let mergedGeometry = new THREE.BufferGeometry ();
      mergedGeometry.setAttribute ("position", new THREE.Float32BufferAttribute (mergedPositions, 3));
      mergedGeometry.setAttribute ("normal", new THREE.Float32BufferAttribute (mergedNormals, 3));
      let postsMaterial = new THREE.MeshLambertMaterial ({color: 0x6b4a26});
      scene.add (new THREE.Mesh (mergedGeometry, postsMaterial));
   }

   /*
    * When the own player has passed a checkpoint, its curtain is
    * removed. The banner with the image stays unchanged.
    */
   markCheckpointPassed (index) {
      let curtain = this.checkpointCurtains[index];
      if (curtain) {
         scene.remove (curtain);
      }
   }

   /*
    * Creates a building at the passed place when it is not on a road,
    * on the runway or in the water.
    * The terrain height is sampled at the center and at the four
    * corners of the footprint and the base of the building is placed
    * at the lowest point, so that no corner of the building floats
    * above the ground on slopes.
    */
   _createBuildingAt (x, z, rotationY, createBuilding) {
      if (this.getNearestRoadSample (x, z).distance<this.roadHalfWidth+9 ||
          this._runwayDistance (x, z)<18) {
         return null;
      }
      let building = createBuilding (this.random, x, 0, z, rotationY);
      let cos = Math.cos (rotationY);
      let sin = Math.sin (rotationY);
      let halfWidth = 0.5*building.width;
      let halfDepth = 0.5*building.depth;
      let minimumHeight = this.getHeight (x, z);
      let maximumHeight = minimumHeight;
      for (let cornerX=-1; cornerX<=1; cornerX+=2) {
         for (let cornerZ=-1; cornerZ<=1; cornerZ+=2) {
            let localX = cornerX*halfWidth;
            let localZ = cornerZ*halfDepth;
            let cornerWorldX = x+localX*cos+localZ*sin;
            let cornerWorldZ = z-localX*sin+localZ*cos;
            // The distance check of the center above is not enough
            // for large buildings like factories: no corner of the
            // footprint may reach onto a road or the runway.
            if (this.getNearestRoadSample (cornerWorldX, cornerWorldZ).distance<this.roadHalfWidth+2 ||
                this._runwayDistance (cornerWorldX, cornerWorldZ)<10) {
               return null;
            }
            let height = this.getHeight (cornerWorldX, cornerWorldZ);
            minimumHeight = Math.min (minimumHeight, height);
            maximumHeight = Math.max (maximumHeight, height);
         }
      }
      // no buildings in the water or on very steep slopes
      if (minimumHeight<this.waterLevel+0.8 || maximumHeight-minimumHeight>5) {
         return null;
      }
      if (this._overlapsExistingBuilding (building)) {
         return null;
      }
      building.y = minimumHeight-0.25;
      this.houses.push (building);
      this.game.addStaticBoxBody (x, building.y, z, rotationY,
                                  building.width, building.wallHeight+building.roofHeight, building.depth);
      return building;
   }

   /*
    * Returns true when the footprint of the passed building overlaps
    * the footprint of an already placed building. A circle test with
    * the half diagonals sorts out the distant buildings cheaply, only
    * the near ones are tested exactly with the separating axis
    * theorem.
    */
   _overlapsExistingBuilding (building) {
      let margin = 1.5;
      let halfDiagonal = 0.5*Math.sqrt (building.width*building.width+building.depth*building.depth);
      for (let other of this.houses) {
         let otherHalfDiagonal = 0.5*Math.sqrt (other.width*other.width+other.depth*other.depth);
         let dx = other.x-building.x;
         let dz = other.z-building.z;
         let maximumDistance = halfDiagonal+otherHalfDiagonal+margin;
         if (dx*dx+dz*dz>maximumDistance*maximumDistance) {
            continue;
         }
         if (RaceWorld._rotatedRectanglesOverlap (building, other, margin)) {
            return true;
         }
      }
      return false;
   }

   /*
    * Tests whether the footprints of the two buildings (rectangles in
    * the xz-plane rotated by "rotationY") overlap with the separating
    * axis theorem: the rectangles are disjoint exactly when there is
    * a separating axis among the four edge normals. The margin keeps
    * a minimum gap between the walls of neighbouring buildings.
    */
   static _rotatedRectanglesOverlap (a, b, margin) {
      let rectangles = [a, b];
      let unitAxes = [];
      for (let rectangle of rectangles) {
         let cos = Math.cos (rectangle.rotationY);
         let sin = Math.sin (rectangle.rotationY);
         // the local width axis and the local depth axis in world
         // coordinates, like the corner transformation in
         // "_createBuildingAt"
         unitAxes.push ([{x: cos, z: -sin}, {x: sin, z: cos}]);
      }
      let dx = b.x-a.x;
      let dz = b.z-a.z;
      for (let rectangleIndex=0; rectangleIndex<2; rectangleIndex++) {
         for (let axis of unitAxes[rectangleIndex]) {
            let distance = Math.abs (axis.x*dx+axis.z*dz);
            let radiusA = 0.5*a.width*Math.abs (axis.x*unitAxes[0][0].x+axis.z*unitAxes[0][0].z)+
                          0.5*a.depth*Math.abs (axis.x*unitAxes[0][1].x+axis.z*unitAxes[0][1].z);
            let radiusB = 0.5*b.width*Math.abs (axis.x*unitAxes[1][0].x+axis.z*unitAxes[1][0].z)+
                          0.5*b.depth*Math.abs (axis.x*unitAxes[1][1].x+axis.z*unitAxes[1][1].z);
            if (distance>radiusA+radiusB+margin) {
               return false;
            }
         }
      }
      return true;
   }

   /*
    * Returns true when the passed point keeps at least "margin"
    * meters distance to the bounding circles of all buildings, used
    * to keep the trees and the coins out of the buildings.
    */
   isOutsideOfAllHouses (x, z, margin) {
      for (let house of this.houses) {
         let halfDiagonal = 0.5*Math.sqrt (house.width*house.width+house.depth*house.depth);
         let dx = house.x-x;
         let dz = house.z-z;
         let clearance = halfDiagonal+margin;
         if (dx*dx+dz*dz<clearance*clearance) {
            return false;
         }
      }
      return true;
   }

   /*
    * places a building next to the main road near the passed sample
    */
   _placeBuilding (anchorIndex, createBuilding, minimumOffset, maximumOffset) {
      let samples = this.mainRoad.samples;
      let n = samples.length;
      // several attempts, because a place can be rejected when it
      // overlaps a road, the water or an already placed building
      for (let attempt=0; attempt<8; attempt++) {
         let sampleIndex = (anchorIndex+Math.floor (this.random.nextBetween (-25, 25))+n)%n;
         let sample = samples[sampleIndex];
         let side = this.random.next ()<0.5 ? -1 : 1;
         let offset = this.roadHalfWidth+minimumOffset+this.random.next ()*(maximumOffset-minimumOffset);
         let x = sample.x+side*sample.nx*offset;
         let z = sample.z+side*sample.nz*offset;
         if (sample.bridge) {
            continue;
         }
         let rotationY = Math.atan2 (sample.tx, sample.tz)+(side>0 ? -0.5 : 0.5)*Math.PI+
                         this.random.nextBetween (-0.15, 0.15);
         let building = this._createBuildingAt (x, z, rotationY, createBuilding);
         if (building) {
            return building;
         }
      }
      return null;
   }

   /*
    * Generates the villages, the towns and the cities with different
    * types of buildings, an industrial area with factories along the
    * main road and small hamlets at the ends of the spur roads.
    */
   _generateSettlements () {
      this.houses = [];
      let n = this.mainRoad.samples.length;
      // the types of the settlements along the main road: villages,
      // towns, cities with tall buildings and one industrial area
      let settlementTypes = ["village", "town", "city", "village", "industry", "town", "city", "village"];
      for (let settlement=0; settlement<settlementTypes.length; settlement++) {
         let anchorIndex = Math.round (n*(settlement+0.5)/settlementTypes.length);
         let type = settlementTypes[settlement];
         if (type==="village") {
            let housesCount = 5+Math.floor (this.random.next ()*4);
            for (let i=0; i<housesCount; i++) {
               this._placeBuilding (anchorIndex, Houses.randomHouse, 12, 45);
            }
         }
         else if (type==="town") {
            let buildingsCount = 12+Math.floor (this.random.next ()*7);
            for (let i=0; i<buildingsCount; i++) {
               let value = this.random.next ();
               let createBuilding = value<0.4 ? Houses.randomTownHouse
                                  : value<0.7 ? Houses.randomApartmentBlock
                                  : Houses.randomHouse;
               this._placeBuilding (anchorIndex, createBuilding, 12, 70);
            }
         }
         else if (type==="city") {
            // cities have more buildings including tall towers in the
            // center and smaller houses at the edge
            let buildingsCount = 18+Math.floor (this.random.next ()*8);
            for (let i=0; i<buildingsCount; i++) {
               let value = this.random.next ();
               let createBuilding = value<0.3 ? Houses.randomTower
                                  : value<0.6 ? Houses.randomApartmentBlock
                                  : value<0.85 ? Houses.randomTownHouse
                                  : Houses.randomHouse;
               let maximumOffset = createBuilding===Houses.randomTower ? 50 : 85;
               this._placeBuilding (anchorIndex, createBuilding, 12, maximumOffset);
            }
         }
         else {
            let factoriesCount = 3+Math.floor (this.random.next ()*2);
            for (let i=0; i<factoriesCount; i++) {
               this._placeBuilding (anchorIndex, Houses.randomFactory, 20, 65);
            }
         }
      }

      // small hamlets at the dead ends of the spur roads
      for (let spurEnd of this.spurEnds) {
         let housesCount = 4+Math.floor (this.random.next ()*3);
         for (let i=0; i<housesCount; i++) {
            for (let attempt=0; attempt<8; attempt++) {
               let angle = this.random.nextBetween (0, 2*Math.PI);
               let distance = this.random.nextBetween (14, 40);
               if (this._createBuildingAt (spurEnd.x+Math.cos (angle)*distance,
                                           spurEnd.z+Math.sin (angle)*distance,
                                           this.random.nextBetween (0, 2*Math.PI),
                                           Houses.randomHouse)) {
                  break;
               }
            }
         }
      }

      if (this.houses.length>0) {
         scene.add (Houses.createHousesMesh (this.houses));
      }
   }

   /*
    * The trees near the track use the 3d model of a tree with
    * billboards as level of detail for the distant trees. The 3d model
    * is loaded when it is used the first time.
    */
   _generateTrees () {
      let positions = [];
      let range = this.mapRange;
      let world = this;

      let tryAddTree = function (x, z) {
         if (world.getNearestRoadSample (x, z).distance<world.roadHalfWidth+8 ||
             world._runwayDistance (x, z)<15) {
            return;
         }
         let y = world.getHeight (x, z);
         if (y<world.waterLevel+0.5) {
            return;
         }
         if (!world.isOutsideOfAllHouses (x, z, 2)) {
            return;
         }
         positions.push (new THREE.Vector3 (x, y, z));
      };

      // single trees spread over the whole map
      for (let i=0; i<700; i++) {
         tryAddTree (this.random.nextBetween (-range, range),
                     this.random.nextBetween (-range, range));
      }

      // dense forests at places away from the roads
      let forestsCount = 10;
      for (let forest=0; forest<forestsCount; forest++) {
         let centerX = this.random.nextBetween (-range, range);
         let centerZ = this.random.nextBetween (-range, range);
         if (this.getNearestRoadSample (centerX, centerZ).distance<50 ||
             this._runwayDistance (centerX, centerZ)<60 ||
             this.getHeight (centerX, centerZ)<this.waterLevel+1) {
            continue;
         }
         let radius = this.random.nextBetween (35, 70);
         let treesCount = Math.floor (this.random.nextBetween (30, 55));
         for (let i=0; i<treesCount; i++) {
            let angle = this.random.nextBetween (0, 2*Math.PI);
            let distance = radius*Math.sqrt (this.random.next ());
            tryAddTree (centerX+Math.cos (angle)*distance,
                        centerZ+Math.sin (angle)*distance);
         }
      }

      let createTrees3d = function () {
         if (!Trees3D.gltfTree || !Trees3D.texture) {
            return;
         }
         world.trees3d = new Trees3D ({positions: positions, nearDistance: 150});
         // The sphere used for culling the detailed trees is computed
         // from the unscaled tree model, but the trees are scaled with
         // factors of up to three. Without enlarging the sphere, the
         // large trees at the border of the screen would switch to the
         // billboards while they are still visible, so that trees
         // appear and disappear while moving.
         if (world.trees3d._boundingSphere) {
            world.trees3d._boundingSphere.radius *= 3.5;
         }
         world.setDetailedTrees (world.detailedTrees);
         scene.add (world.trees3d);
      };

      if (Trees3D.gltfTree && Trees3D.texture) {
         createTrees3d ();
      }
      else {
         let loadingManager = new THREE.LoadingManager ();
         loadingManager.onLoad = createTrees3d;
         new Trees3D ({loadingManager: loadingManager});
      }
   }

   /*
    * The bushes along the roads and spread over the map. A separate
    * seeded random generator is used, so that the random number
    * stream of the rest of the world generation stays unchanged.
    */
   _generateBushes () {
      let random = new SeededRandom ((this.seedNumber^0x9e3779b9)>>>0);
      let range = this.mapRange;
      let positions = [];
      let world = this;

      let tryAddBush = function (x, z) {
         let nearest = world.getNearestRoadSample (x, z);
         if (nearest.distance<world.roadHalfWidth+3.5 ||
             world._runwayDistance (x, z)<12) {
            return;
         }
         let y = world.getHeight (x, z, nearest);
         if (y<world.waterLevel+0.5 || y>28) {
            return;
         }
         for (let house of world.houses) {
            let dx = house.x-x;
            let dz = house.z-z;
            if (dx*dx+dz*dz<36) {
               return;
            }
         }
         positions.push (new THREE.Vector3 (x, y-0.15, z));
      };

      // bushes along the sides of all roads
      for (let road of this.roads) {
         let samples = road.samples;
         for (let i=0; i<samples.length; i+=3) {
            if (random.next ()<0.55) {
               continue;
            }
            let sample = samples[i];
            if (sample.bridge) {
               continue;
            }
            let side = random.next ()<0.5 ? -1 : 1;
            let offset = this.roadHalfWidth+random.nextBetween (4, 20);
            tryAddBush (sample.x+side*sample.nx*offset, sample.z+side*sample.nz*offset);
         }
      }

      // single bushes spread over the whole map
      for (let i=0; i<300; i++) {
         tryAddBush (random.nextBetween (-range, range),
                     random.nextBetween (-range, range));
      }

      if (positions.length>0) {
         this.bushes = new Bushes ({positions: positions, random: random});
         scene.add (this.bushes);
      }
   }

   /*
    * The grass around the camera. It is purely visual and generated
    * locally on every peer, so it has no influence on the physics
    * simulation or the network messages.
    */
   _generateGrass () {
      let settings = this.game && this.game.settings ? this.game.settings : {};
      this.grass = new GrassField ({world: this, quality: settings.quality ? settings.quality : "medium"});
      this.grass.setEnabled (settings.grass!==false);
      scene.add (this.grass);
   }

   /*
    * Enables or disables the detailed 3d models of the trees near the
    * camera. When disabled, all trees are shown as billboards.
    */
   setDetailedTrees (enabled) {
      this.detailedTrees = enabled;
      if (this.trees3d) {
         let nearDistance = this.treeNearDistance ? this.treeNearDistance : 150;
         this.trees3d.nearDistanceSquared = enabled ? nearDistance*nearDistance : -1;
      }
   }

   /*
    * Applies the graphics quality preset: the density and the radius
    * of the grass and the distance up to which the trees are shown
    * with their detailed 3d models.
    * The distance must stay below 300 m, because the trees are
    * looked up in segments of about 150 m around the camera.
    */
   setQuality (quality) {
      this.quality = quality;
      this.treeNearDistance = quality==="low" ? 90 : quality==="high" ? 220 : 150;
      this.setDetailedTrees (this.detailedTrees);
      if (this.grass) {
         this.grass.setQuality (quality);
      }
   }

   setGrassEnabled (enabled) {
      if (this.grass) {
         this.grass.setEnabled (enabled);
      }
   }

   /*
    * The collectable coins for the task on foot and the rings for the
    * task with the airplane. Every player needs to collect them, so
    * they are only hidden for players who have collected them.
    */
   _generateCollectibles () {
      let coinGeometry = new THREE.CylinderGeometry (0.6, 0.6, 0.1, 20);
      coinGeometry.rotateX (0.5*Math.PI);
      let coinMaterial = new THREE.MeshLambertMaterial ({color: 0xffd24a, emissive: 0x93700a});

      // The coins are spread around the whole main loop. They can lie
      // anywhere next to the road, but never too far away from it, so
      // that they stay reachable on foot, and never inside of a
      // building, on a road or in the water.
      let mainRoadSamples = this.mainRoad.samples;
      let mainRoadSamplesCount = mainRoadSamples.length;
      let coinsCount = 14;
      for (let i=0; i<coinsCount; i++) {
         for (let attempt=0; attempt<10; attempt++) {
            let sampleIndex = (Math.round ((i+0.5)*mainRoadSamplesCount/coinsCount)+
                               Math.floor (this.random.nextBetween (-15, 15))+
                               mainRoadSamplesCount)%mainRoadSamplesCount;
            let sample = mainRoadSamples[sampleIndex];
            let side = this.random.next ()<0.5 ? -1 : 1;
            let offset = this.roadHalfWidth+this.random.nextBetween (3, 45);
            let x = sample.x+side*sample.nx*offset;
            let z = sample.z+side*sample.nz*offset;
            let nearest = this.getNearestRoadSample (x, z);
            if (nearest.distance<this.roadHalfWidth+1.5 || nearest.distance>this.roadHalfWidth+50 ||
                !this.isOutsideOfAllHouses (x, z, 1) ||
                this._runwayDistance (x, z)<3) {
               continue;
            }
            let y = this.getHeight (x, z);
            if (y<this.waterLevel+0.5) {
               continue;
            }
            y += 1.1;
            let coin = new THREE.Mesh (coinGeometry, coinMaterial);
            coin.position.set (x, y, z);
            scene.add (coin);
            this.coins.push ({x: x, y: y, z: z, collectedBy: new Set (), object3d: coin});
            break;
         }
      }

      let samples = this.mainRoad.samples;
      let n = samples.length;
      let ringGeometry = new THREE.TorusGeometry (this.ringRadius, 1.2, 8, 28);
      let ringMaterial = new THREE.MeshLambertMaterial ({color: 0xffd24a, emissive: 0xa88010});
      for (let i=0; i<10; i++) {
         let sample = samples[Math.round ((i+0.5)*n/10)%n];
         let y = sample.y+55+this.random.nextBetween (0, 55);
         let ring = new THREE.Mesh (ringGeometry, ringMaterial);
         ring.position.set (sample.x, y, sample.z);
         ring.rotation.y = Math.atan2 (sample.tx, sample.tz);
         scene.add (ring);
         this.rings.push ({x: sample.x, y: y, z: sample.z, collectedBy: new Set (), object3d: ring});
      }
   }

   collectCoin (index, pilotIndex, isOwnPlayer) {
      let coin = this.coins[index];
      if (coin) {
         coin.collectedBy.add (pilotIndex);
         if (isOwnPlayer) {
            coin.object3d.visible = false;
         }
      }
   }

   collectRing (index, pilotIndex, isOwnPlayer) {
      let ring = this.rings[index];
      if (ring) {
         ring.collectedBy.add (pilotIndex);
         if (isOwnPlayer) {
            ring.object3d.visible = false;
         }
      }
   }

   /*
    * lets the coins rotate slowly and animates the water surface
    */
   animateCollectibles (interval) {
      for (let coin of this.coins) {
         if (coin.object3d.visible) {
            coin.object3d.rotation.y += 1.5*interval;
         }
      }
      if (this.waterMesh) {
         this.waterMesh.material.uniforms["time"].value += interval;
      }
   }

   /*
    * Renders the road network onto a canvas which is used as the
    * background of the map of the airplanes.
    */
   renderMapBackground (size) {
      let canvas = document.createElement ("canvas");
      canvas.width = size;
      canvas.height = size;
      let context = canvas.getContext ("2d");
      let range = this.mapRange;
      let toMapX = (x) => 0.5*size-x/range*0.5*size;
      let toMapY = (z) => 0.5*size-z/range*0.5*size;
      for (let road of this.roads) {
         context.strokeStyle = road===this.mainRoad ? "rgba(255, 255, 255, 0.8)" : "rgba(200, 200, 200, 0.55)";
         context.lineWidth = road===this.mainRoad ? 2.5 : 1.5;
         context.beginPath ();
         let samples = road.samples;
         context.moveTo (toMapX (samples[0].x), toMapY (samples[0].z));
         for (let i=1; i<samples.length; i++) {
            context.lineTo (toMapX (samples[i].x), toMapY (samples[i].z));
         }
         if (road.closed) {
            context.closePath ();
         }
         context.stroke ();
      }
      return canvas;
   }

   /*
    * Called regularly: generates the chunks of the terrain around the
    * camera and around all pilots and vehicles, moves the plane of the
    * horizon and the water with the camera.
    */
   update (visualAnchor, physicsAnchors) {
      this.chunks.update (visualAnchor, physicsAnchors);
      this.farPlane.position.x = visualAnchor.x;
      this.farPlane.position.z = visualAnchor.z;
      this.waterMesh.position.x = visualAnchor.x;
      this.waterMesh.position.z = visualAnchor.z;
   }

   /*
    * Called every frame before the scene is rendered: switches the
    * trees between the billboards and the 3d models and animates the
    * grass. Both need the camera of the current frame, so this must
    * run after the camera has been updated.
    */
   animateVegetation (camera, interval) {
      if (this.trees3d) {
         this.trees3d.updateLevelOfDetail (camera);
      }
      if (this.grass) {
         this.grass.animate (camera, interval);
      }
   }

   _computeSpawnPoints () {
      let samples = this.mainRoad.samples;
      let n = samples.length;
      // the cars start in two rows behind the start line
      for (let i=0; i<8; i++) {
         let sample = samples[(6+4*Math.floor (i/2))%n];
         let lateral = i%2===0 ? 2.4 : -2.4;
         this.carSpawns.push ({x: sample.x+sample.nx*lateral,
                               y: sample.y+0.3,
                               z: sample.z+sample.nz*lateral,
                               rotationY: Math.atan2 (sample.tx, sample.tz)});
      }
      // The pilots start on the road behind the cars: the cars stand
      // at the samples 6 to 18 facing into the direction of the
      // increasing sample indices, so the pilots are placed in rows
      // of two at the samples behind the last row of the cars.
      for (let i=0; i<8; i++) {
         let sample = samples[(n+2-2*Math.floor (i/2))%n];
         let lateral = i%2===0 ? 2 : -2;
         this.pilotSpawns.push ({x: sample.x+sample.nx*lateral,
                                 y: sample.y+1.5,
                                 z: sample.z+sample.nz*lateral});
      }
      // The airplanes start in a row at the beginning of the runway,
      // one airplane for each player. When many players have joined,
      // the spacing is reduced, so that all airplanes stay on the
      // runway.
      let runway = this.runway;
      let runwayHeading = Math.atan2 (runway.dx, runway.dz);
      let airplanesCount = Math.max (2, this.game.players.length);
      let firstOffset = -0.5*runway.length+18;
      let spacing = 25;
      let availableLength = runway.length-2*18;
      if (airplanesCount>1 && (airplanesCount-1)*spacing>availableLength) {
         spacing = availableLength/(airplanesCount-1);
      }
      for (let i=0; i<airplanesCount; i++) {
         let u = firstOffset+i*spacing;
         this.airplaneSpawns.push ({x: runway.cx+runway.dx*u,
                                    y: runway.y+2,
                                    z: runway.cz+runway.dz*u,
                                    rotationY: runwayHeading});
      }
   }
}

export default RaceWorld;
