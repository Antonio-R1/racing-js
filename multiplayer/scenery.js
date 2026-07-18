/*
 * Copyright (c) 2021-2026 Antonio-R1
 * License: https://github.com/Antonio-R1/racing-js/blob/main/LICENSE | GNU AGPLv3
 *
 * Helper classes for the procedurally generated scenery:
 *  - houses with windows, doors, gable, hip and flat roofs and
 *    chimneys. All houses are merged into a single geometry with
 *    vertex colors, so that they can be rendered with one draw call.
 *    This is important for old computers with integrated graphics.
 *  - bushes: low poly lumps with vertex colors, instanced and grouped
 *    into cells, so that each cell is a single draw call which can be
 *    frustum culled
 *  - grass: a single instanced mesh of small blade tufts which
 *    follows the camera on a toroidal grid of tiles, so that only the
 *    tiles at the border need to be filled while moving. The blades
 *    sway in the wind and shrink smoothly with the distance to the
 *    camera in the vertex shader, so no geometry is rebuilt for the
 *    animation and no transparency is needed.
 */

import * as THREE from './three_js/build/three.module.js';
import * as BufferGeometryUtils from './three_js/examples/jsm/utils/BufferGeometryUtils.js';

/*
 * A small seedable pseudo random number generator (mulberry32),
 * used for generating the same procedurally generated world
 * on all peers of a multiplayer game.
 */
class SeededRandom {

   constructor (seed) {
      if (typeof seed === "string") {
         seed = SeededRandom.hashString (seed);
      }
      this.state = seed>>>0;
   }

   /*
    * returns a pseudo random number in the interval [0, 1)
    */
   next () {
      this.state = (this.state+0x6D2B79F5)>>>0;
      let t = this.state;
      t = Math.imul (t^(t>>>15), t|1);
      t ^= t+Math.imul (t^(t>>>7), t|61);
      return ((t^(t>>>14))>>>0)/4294967296;
   }

   nextBetween (min, max) {
      return min+(max-min)*this.next ();
   }

   static hashString (string) {
      let hash = 2166136261;
      for (let i=0; i<string.length; i++) {
         hash ^= string.charCodeAt(i);
         hash = Math.imul (hash, 16777619);
      }
      return hash>>>0;
   }
}

class Houses {

   static _setVertexColor (geometry, color) {
      let count = geometry.attributes.position.count;
      let colors = new Float32Array (3*count);
      for (let i=0; i<count; i++) {
         colors[3*i] = color.r;
         colors[3*i+1] = color.g;
         colors[3*i+2] = color.b;
      }
      geometry.setAttribute ("color", new THREE.Float32BufferAttribute (colors, 3));
   }

   /*
    * Creates a geometry from a flat array of quads. Each quad
    * consists of four corners (twelve numbers) ordered so that the
    * cross product of its edges points outward.
    */
   static _createQuadsGeometry (quads, color) {
      let quadsCount = quads.length/12;
      let positions = new Float32Array (18*quadsCount);
      for (let i=0; i<quadsCount; i++) {
         let quad = 12*i;
         let index = 18*i;
         // triangle a, b, c
         for (let j=0; j<9; j++) {
            positions[index+j] = quads[quad+j];
         }
         // triangle a, c, d
         for (let j=0; j<3; j++) {
            positions[index+9+j] = quads[quad+j];
            positions[index+12+j] = quads[quad+6+j];
            positions[index+15+j] = quads[quad+9+j];
         }
      }
      let geometry = new THREE.BufferGeometry ();
      geometry.setAttribute ("position", new THREE.Float32BufferAttribute (positions, 3));
      geometry.computeVertexNormals ();
      Houses._setVertexColor (geometry, color);
      return geometry;
   }

   /*
    * The four sides of a rectangular building. Points on a side are
    * computed as (fx+ux*u, y, fz+uz*u), where u runs along the side.
    * The directions are chosen so that quads built with increasing u
    * face away from the building. "e" is the distance of the details
    * in front of the walls.
    */
   static _facadeSides (width, depth, e) {
      let w = 0.5*width;
      let d = 0.5*depth;
      return [{fx: 0, fz: d+e, ux: 1, uz: 0, length: width},
              {fx: 0, fz: -d-e, ux: -1, uz: 0, length: width},
              {fx: w+e, fz: 0, ux: 0, uz: -1, length: depth},
              {fx: -w-e, fz: 0, ux: 0, uz: 1, length: depth}];
   }

   /*
    * Returns the geometry of the windows and the door of a building
    * as small quads slightly in front of the walls, so that
    * everything can still be merged into one vertex colored geometry.
    * The rows of windows are derived from the height of the walls
    * like in the "building.htm" generator: the windows are centered
    * on every side and on the ground floor of the front the area of
    * the door is kept free.
    */
   static _createFacadeDetailsGeometry (house) {
      let windows = house.windows;
      let door = house.door;
      if (!windows && !door) {
         return null;
      }
      let windowQuads = [];
      let doorQuads = [];
      let sides = Houses._facadeSides (house.width, house.depth, 0.03);

      if (windows) {
         let floors = Math.max (1, Math.round (house.wallHeight/windows.floorHeight));
         let floorHeight = house.wallHeight/floors;
         let halfWidth = 0.5*windows.width;
         let halfHeight = Math.min (0.5*windows.height, 0.36*floorHeight);
         for (let sideIndex=0; sideIndex<sides.length; sideIndex++) {
            let side = sides[sideIndex];
            let count = Math.floor ((side.length-windows.spacing)/(windows.width+windows.spacing));
            if (count<1) {
               continue;
            }
            let totalLength = count*windows.width+(count-1)*windows.spacing;
            let start = -0.5*totalLength+halfWidth;
            for (let floor=0; floor<floors; floor++) {
               let y = (floor+0.55)*floorHeight;
               if (y+halfHeight>house.wallHeight-0.15) {
                  continue;
               }
               for (let i=0; i<count; i++) {
                  let u = start+i*(windows.width+windows.spacing);
                  // keep the ground floor of the front free where
                  // the door is
                  if (door && floor===0 && sideIndex===0 &&
                      u+halfWidth>-0.5*door.width-0.3 && u-halfWidth<0.5*door.width+0.3) {
                     continue;
                  }
                  windowQuads.push (side.fx+side.ux*(u-halfWidth), y-halfHeight, side.fz+side.uz*(u-halfWidth),
                                    side.fx+side.ux*(u+halfWidth), y-halfHeight, side.fz+side.uz*(u+halfWidth),
                                    side.fx+side.ux*(u+halfWidth), y+halfHeight, side.fz+side.uz*(u+halfWidth),
                                    side.fx+side.ux*(u-halfWidth), y+halfHeight, side.fz+side.uz*(u-halfWidth));
               }
            }
         }
      }

      if (door) {
         let side = sides[0];
         let halfWidth = 0.5*door.width;
         let height = Math.min (door.height, house.wallHeight-0.3);
         doorQuads.push (side.fx-side.ux*halfWidth, 0.02, side.fz-side.uz*halfWidth,
                         side.fx+side.ux*halfWidth, 0.02, side.fz+side.uz*halfWidth,
                         side.fx+side.ux*halfWidth, height, side.fz+side.uz*halfWidth,
                         side.fx-side.ux*halfWidth, height, side.fz-side.uz*halfWidth);
      }

      let geometries = [];
      if (windowQuads.length>0) {
         geometries.push (Houses._createQuadsGeometry (windowQuads, windows.color));
      }
      if (doorQuads.length>0) {
         geometries.push (Houses._createQuadsGeometry (doorQuads, door.color));
      }
      if (geometries.length===0) {
         return null;
      }
      return BufferGeometryUtils.mergeGeometries (geometries);
   }

   /*
    * A brick chimney standing on a sloped roof. "house.chimney.u" is
    * the position across the roof as a fraction of the half width,
    * "house.chimney.v" along the ridge as a fraction of the half
    * depth. The chimney reaches from inside of the roof to slightly
    * above the roof surface at its position.
    */
   static _createChimneyBoxGeometry (house) {
      let chimney = house.chimney;
      let surfaceHeight = house.wallHeight+house.roofHeight*(1-Math.abs (chimney.u));
      let top = surfaceHeight+0.8;
      let bottom = house.wallHeight-0.5;
      let chimneyGeometry = new THREE.BoxGeometry (0.8, top-bottom, 0.8).toNonIndexed ();
      chimneyGeometry.deleteAttribute ("uv");
      chimneyGeometry.translate (chimney.u*0.5*house.width, 0.5*(top+bottom), chimney.v*0.5*house.depth);
      Houses._setVertexColor (chimneyGeometry, Houses.chimneyColor);
      return chimneyGeometry;
   }

   /*
    * Returns the geometry of a building with a flat roof: the walls,
    * a slightly protruding ledge around the roof like in the
    * "building.htm" generator and optionally a chimney for factories.
    * The origin is at the center of the floor.
    */
   static _createFlatRoofGeometry (house) {
      let width = house.width;
      let depth = house.depth;
      let wallHeight = house.wallHeight;
      let geometries = [];

      let wallsGeometry = new THREE.BoxGeometry (width, wallHeight, depth).toNonIndexed ();
      wallsGeometry.deleteAttribute ("uv");
      wallsGeometry.translate (0, 0.5*wallHeight, 0);
      Houses._setVertexColor (wallsGeometry, house.wallColor);
      geometries.push (wallsGeometry);

      let ledgeGeometry = new THREE.BoxGeometry (width+0.6, 0.35, depth+0.6).toNonIndexed ();
      ledgeGeometry.deleteAttribute ("uv");
      ledgeGeometry.translate (0, wallHeight+0.175, 0);
      Houses._setVertexColor (ledgeGeometry, house.roofColor);
      geometries.push (ledgeGeometry);

      if (house.type==="factory") {
         let chimneyGeometry = new THREE.CylinderGeometry (0.7, 0.9, 0.8*wallHeight, 10).toNonIndexed ();
         chimneyGeometry.deleteAttribute ("uv");
         chimneyGeometry.translate (0.3*width, wallHeight+0.4*wallHeight, 0.3*depth);
         Houses._setVertexColor (chimneyGeometry, Houses.chimneyColor);
         geometries.push (chimneyGeometry);
      }

      return BufferGeometryUtils.mergeGeometries (geometries);
   }

   /*
    * Returns the geometry of a house with a gable roof.
    * The origin is at the center of the floor.
    */
   static _createGableRoofHouseGeometry (house) {
      let width = house.width;
      let depth = house.depth;
      let wallHeight = house.wallHeight;
      let roofHeight = house.roofHeight;
      let roofOverhang = house.roofOverhang!==undefined ? house.roofOverhang : 0.35;
      let geometries = [];

      let wallsGeometry = new THREE.BoxGeometry (width, wallHeight, depth).toNonIndexed ();
      wallsGeometry.deleteAttribute ("uv");
      wallsGeometry.translate (0, 0.5*wallHeight, 0);
      Houses._setVertexColor (wallsGeometry, house.wallColor);
      geometries.push (wallsGeometry);

      let w = 0.5*width+roofOverhang;
      let d = 0.5*depth+roofOverhang;
      let base = wallHeight;
      let top = wallHeight+roofHeight;

      // gable roof with the ridge parallel to the z-axis
      let positions = [
         // roof surface on the left side
         -w, base, -d,   0, top,  d,   0, top, -d,
         -w, base, -d,  -w, base, d,   0, top,  d,
         // roof surface on the right side
          w, base, -d,   0, top,  d,   w, base, d,
          w, base, -d,   0, top, -d,   0, top,  d
      ];
      let roofGeometry = new THREE.BufferGeometry ();
      roofGeometry.setAttribute ("position", new THREE.Float32BufferAttribute (positions, 3));
      roofGeometry.computeVertexNormals ();
      Houses._setVertexColor (roofGeometry, house.roofColor);
      geometries.push (roofGeometry);

      // triangles closing the roof at the front and at the back
      let gablePositions = [
          -0.5*width, base, -0.5*depth,   0, top, -0.5*depth,    0.5*width, base, -0.5*depth,
          -0.5*width, base,  0.5*depth,   0.5*width, base, 0.5*depth,   0, top, 0.5*depth
      ];
      let gableGeometry = new THREE.BufferGeometry ();
      gableGeometry.setAttribute ("position", new THREE.Float32BufferAttribute (gablePositions, 3));
      gableGeometry.computeVertexNormals ();
      Houses._setVertexColor (gableGeometry, house.wallColor);
      geometries.push (gableGeometry);

      if (house.chimney) {
         geometries.push (Houses._createChimneyBoxGeometry (house));
      }

      return BufferGeometryUtils.mergeGeometries (geometries);
   }

   /*
    * Returns the geometry of a house with a hip roof: the roof has
    * sloped surfaces on all four sides which meet at a ridge along
    * the longer axis of the house (or at a single peak for square
    * houses). The origin is at the center of the floor.
    */
   static _createHipRoofHouseGeometry (house) {
      let width = house.width;
      let depth = house.depth;
      let wallHeight = house.wallHeight;
      let roofHeight = house.roofHeight;
      let roofOverhang = house.roofOverhang!==undefined ? house.roofOverhang : 0.35;
      let geometries = [];

      let wallsGeometry = new THREE.BoxGeometry (width, wallHeight, depth).toNonIndexed ();
      wallsGeometry.deleteAttribute ("uv");
      wallsGeometry.translate (0, 0.5*wallHeight, 0);
      Houses._setVertexColor (wallsGeometry, house.wallColor);
      geometries.push (wallsGeometry);

      // the ridge runs along the longer axis, the hip surfaces at
      // both ends rise at about 45 degrees
      let ridgeAlongZ = depth>=width;
      let w = 0.5*(ridgeAlongZ ? width : depth)+roofOverhang;
      let d = 0.5*(ridgeAlongZ ? depth : width)+roofOverhang;
      let ridgeHalf = Math.max (0, d-w);
      let base = wallHeight;
      let top = wallHeight+roofHeight;

      let positions = [
         // sloped surface on the left and on the right side (quads
         // as two triangles)
         -w, base, -d,  -w, base, d,   0, top, ridgeHalf,
         -w, base, -d,   0, top, ridgeHalf,   0, top, -ridgeHalf,
          w, base, d,   w, base, -d,   0, top, -ridgeHalf,
          w, base, d,   0, top, -ridgeHalf,   0, top, ridgeHalf,
         // hip surfaces at the two ends
         -w, base, -d,   0, top, -ridgeHalf,   w, base, -d,
          w, base, d,   0, top, ridgeHalf,  -w, base, d
      ];
      let roofGeometry = new THREE.BufferGeometry ();
      roofGeometry.setAttribute ("position", new THREE.Float32BufferAttribute (positions, 3));
      if (!ridgeAlongZ) {
         roofGeometry.rotateY (0.5*Math.PI);
      }
      roofGeometry.computeVertexNormals ();
      Houses._setVertexColor (roofGeometry, house.roofColor);
      geometries.push (roofGeometry);

      if (house.chimney) {
         geometries.push (Houses._createChimneyBoxGeometry (house));
      }

      return BufferGeometryUtils.mergeGeometries (geometries);
   }

   /*
    * Creates one mesh containing all houses passed as an array of the
    * objects returned by the "random..." methods below. Everything,
    * including the windows and the doors, is merged into a single
    * vertex colored geometry, so all houses cost only one draw call.
    */
   static createHousesMesh (houses) {
      let geometries = [];
      for (let house of houses) {
         let geometry;
         if (house.type==="flat" || house.type==="factory") {
            geometry = Houses._createFlatRoofGeometry (house);
         }
         else if (house.type==="hip") {
            geometry = Houses._createHipRoofHouseGeometry (house);
         }
         else {
            geometry = Houses._createGableRoofHouseGeometry (house);
         }
         let detailsGeometry = Houses._createFacadeDetailsGeometry (house);
         if (detailsGeometry) {
            geometry = BufferGeometryUtils.mergeGeometries ([geometry, detailsGeometry]);
         }
         geometry.rotateY (house.rotationY ? house.rotationY : 0);
         geometry.translate (house.x, house.y, house.z);
         geometries.push (geometry);
      }
      let mergedGeometry = BufferGeometryUtils.mergeGeometries (geometries);
      for (let geometry of geometries) {
         geometry.dispose ();
      }
      let material = new THREE.MeshLambertMaterial ({vertexColors: true});
      let mesh = new THREE.Mesh (mergedGeometry, material);
      return mesh;
   }

   static wallColors = [new THREE.Color(0xf5f0e1), new THREE.Color(0xe8d8c3), new THREE.Color(0xd9c9a3),
                        new THREE.Color(0xd8b28a), new THREE.Color(0xcccccc), new THREE.Color(0xefe5cf)];
   static roofColors = [new THREE.Color(0x8b3a2a), new THREE.Color(0x7a4a3a), new THREE.Color(0x555555),
                        new THREE.Color(0x9b4a30), new THREE.Color(0x6b4034)];
   static windowColors = [new THREE.Color(0x2c3e50), new THREE.Color(0x30455c), new THREE.Color(0x3a5068),
                          new THREE.Color(0x51677a)];
   static doorColors = [new THREE.Color(0x5a3a25), new THREE.Color(0x6b4a30), new THREE.Color(0x44342c),
                        new THREE.Color(0x384048)];
   static chimneyColor = new THREE.Color (0x7a5a4a);

   static _randomElement (random, array) {
      return array[Math.floor (random.next ()*array.length)];
   }

   static _randomChimney (random) {
      if (random.next ()<0.4) {
         return null;
      }
      let u = random.nextBetween (0.15, 0.45);
      return {u: random.next ()<0.5 ? -u : u,
              v: random.nextBetween (-0.4, 0.4)};
   }

   /*
    * Returns an object describing a random house at the passed
    * position: a small house with a gable or a hip roof, windows, a
    * door and often a chimney.
    */
   static randomHouse (random, x, y, z, rotationY) {
      return {type: random.next ()<0.35 ? "hip" : "gable",
              x: x, y: y, z: z, rotationY: rotationY,
              width: random.nextBetween (6, 10),
              depth: random.nextBetween (8, 14),
              wallHeight: random.nextBetween (2.75, 5.5),
              roofHeight: random.nextBetween (1.5, 2.75),
              wallColor: Houses._randomElement (random, Houses.wallColors),
              roofColor: Houses._randomElement (random, Houses.roofColors),
              chimney: Houses._randomChimney (random),
              windows: {floorHeight: 3.0, width: 1.1, height: 1.3, spacing: 1.3,
                        color: Houses._randomElement (random, Houses.windowColors)},
              door: {width: 1.3, height: 2.2,
                     color: Houses._randomElement (random, Houses.doorColors)}};
   }

   /*
    * a taller town house with a gable or a hip roof for the towns
    */
   static randomTownHouse (random, x, y, z, rotationY) {
      return {type: random.next ()<0.25 ? "hip" : "gable",
              x: x, y: y, z: z, rotationY: rotationY,
              width: random.nextBetween (7, 10),
              depth: random.nextBetween (9, 13),
              wallHeight: random.nextBetween (6, 9),
              roofHeight: random.nextBetween (2, 3),
              wallColor: Houses._randomElement (random, Houses.wallColors),
              roofColor: Houses._randomElement (random, Houses.roofColors),
              chimney: Houses._randomChimney (random),
              windows: {floorHeight: 3.0, width: 1.2, height: 1.4, spacing: 1.2,
                        color: Houses._randomElement (random, Houses.windowColors)},
              door: {width: 1.4, height: 2.3,
                     color: Houses._randomElement (random, Houses.doorColors)}};
   }

   /*
    * an apartment block with a flat roof for the towns
    */
   static randomApartmentBlock (random, x, y, z, rotationY) {
      return {type: "flat", x: x, y: y, z: z, rotationY: rotationY,
              width: random.nextBetween (10, 15),
              depth: random.nextBetween (16, 26),
              wallHeight: random.nextBetween (9, 16),
              roofHeight: 0,
              wallColor: Houses._randomElement (random, Houses.wallColors),
              roofColor: new THREE.Color (0x555a60),
              windows: {floorHeight: 3.0, width: 1.4, height: 1.5, spacing: 1.2,
                        color: Houses._randomElement (random, Houses.windowColors)},
              door: {width: 2.0, height: 2.4,
                     color: Houses._randomElement (random, Houses.doorColors)}};
   }

   /*
    * A tall office or apartment tower with a flat roof for the
    * centers of the cities. The dense grid of large windows makes
    * the facade look like glass.
    */
   static randomTower (random, x, y, z, rotationY) {
      let towerColors = [new THREE.Color (0xaebfd0), new THREE.Color (0x9fb2c8),
                         new THREE.Color (0xc0c8d8), new THREE.Color (0x8fa3b8)];
      let glassColors = [new THREE.Color (0x274357), new THREE.Color (0x33526b),
                         new THREE.Color (0x3d5a70)];
      return {type: "flat", x: x, y: y, z: z, rotationY: rotationY,
              width: random.nextBetween (12, 18),
              depth: random.nextBetween (12, 18),
              wallHeight: random.nextBetween (18, 32),
              roofHeight: 0,
              wallColor: Houses._randomElement (random, towerColors),
              roofColor: new THREE.Color (0x3f4650),
              windows: {floorHeight: 3.4, width: 1.9, height: 2.0, spacing: 0.9,
                        color: Houses._randomElement (random, glassColors)},
              door: {width: 2.4, height: 2.8,
                     color: new THREE.Color (0x2c3640)}};
   }

   /*
    * a large flat hall for the industrial areas with a chimney, a
    * band of high windows and a wide gate
    */
   static randomFactory (random, x, y, z, rotationY) {
      let factoryColors = [new THREE.Color (0xb8bcc2), new THREE.Color (0x9aa48f), new THREE.Color (0xc2b49a)];
      return {type: "factory", x: x, y: y, z: z, rotationY: rotationY,
              width: random.nextBetween (16, 24),
              depth: random.nextBetween (24, 38),
              wallHeight: random.nextBetween (6, 9),
              roofHeight: 0,
              wallColor: Houses._randomElement (random, factoryColors),
              roofColor: new THREE.Color (0x6d7178),
              windows: {floorHeight: 100, width: 3.2, height: 1.3, spacing: 1.6,
                        color: Houses._randomElement (random, Houses.windowColors)},
              door: {width: 4.5, height: 4,
                     color: new THREE.Color (0x50565e)}};
   }
}

/*
 * The grass presets of the graphics quality settings: the radius of
 * the tile window around the camera (in tiles), the number of grass
 * tufts per tile and the distance at which the blades have completely
 * shrunk into the ground. The fade distance always lies inside of the
 * tile window, so that no hard border of the grass is visible.
 */
var GRASS_QUALITY_PRESETS = {
   low:    {radiusTiles: 2, tuftsPerTile: 44, fadeDistance: 36},
   medium: {radiusTiles: 3, tuftsPerTile: 64, fadeDistance: 52},
   high:   {radiusTiles: 4, tuftsPerTile: 88, fadeDistance: 68}
};

var GRASS_TILE_SIZE = 16;

/*
 * the largest preset determines the capacity of the instance buffer,
 * so that changing the quality never needs a reallocation
 */
function _grassCapacity () {
   let capacity = 0;
   for (let name in GRASS_QUALITY_PRESETS) {
      let preset = GRASS_QUALITY_PRESETS[name];
      let windowSize = 2*preset.radiusTiles+1;
      capacity = Math.max (capacity, windowSize*windowSize*preset.tuftsPerTile);
   }
   return capacity;
}

class GrassField extends THREE.Group {

   constructor ({world, quality = "medium"}) {
      super ();
      this.world = world;
      this.tileSize = GRASS_TILE_SIZE;
      this.time = 0;
      this.tilesPerFrame = 3;

      this._matrix = new THREE.Matrix4 ();
      this._quaternion = new THREE.Quaternion ();
      this._positionVector = new THREE.Vector3 ();
      this._scaleVector = new THREE.Vector3 ();
      this._yAxis = new THREE.Vector3 (0, 1, 0);
      this._cameraPosition = new THREE.Vector3 ();
      this._zeroMatrix = new THREE.Matrix4 ().makeScale (0, 0, 0);

      let capacity = _grassCapacity ();
      this.instancedMesh = new THREE.InstancedMesh (GrassField._getTuftGeometry (),
                                                    this._createMaterial (), capacity);
      this.instancedMesh.instanceMatrix.setUsage (THREE.DynamicDrawUsage);
      // the grass always surrounds the camera, so the mesh is never
      // culled as a whole, only the blades shrink with the distance
      this.instancedMesh.frustumCulled = false;
      this.add (this.instancedMesh);

      this.setQuality (quality);
   }

   /*
    * The geometry of one grass tuft: a few single triangles as
    * blades, leaning away from the center of the tuft. The "bend"
    * attribute is zero at the base and one at the tip of a blade, it
    * controls the wind displacement and the color gradient in the
    * shaders. The same geometry is shared by all instances, variation
    * comes from the random rotation and scale of each instance.
    */
   static _getTuftGeometry () {
      if (GrassField.tuftGeometry) {
         return GrassField.tuftGeometry;
      }
      let random = new SeededRandom (20260718);
      let blades = 6;
      let positions = new Float32Array (9*blades);
      let bends = new Float32Array (3*blades);
      for (let i=0; i<blades; i++) {
         let angle = (i+0.7*random.next ())*2*Math.PI/blades;
         let cos = Math.cos (angle);
         let sin = Math.sin (angle);
         let baseRadius = random.nextBetween (0.02, 0.12);
         let baseX = cos*baseRadius;
         let baseZ = sin*baseRadius;
         let halfWidth = random.nextBetween (0.035, 0.06);
         let height = random.nextBetween (0.45, 0.8);
         let lean = random.nextBetween (0.06, 0.3);
         let index = 9*i;
         positions[index] = baseX-sin*halfWidth;
         positions[index+1] = 0;
         positions[index+2] = baseZ+cos*halfWidth;
         positions[index+3] = baseX+sin*halfWidth;
         positions[index+4] = 0;
         positions[index+5] = baseZ-cos*halfWidth;
         positions[index+6] = baseX+cos*lean;
         positions[index+7] = height;
         positions[index+8] = baseZ+sin*lean;
         bends[3*i] = 0;
         bends[3*i+1] = 0;
         bends[3*i+2] = 1;
      }
      let geometry = new THREE.BufferGeometry ();
      geometry.setAttribute ("position", new THREE.Float32BufferAttribute (positions, 3));
      geometry.setAttribute ("bend", new THREE.Float32BufferAttribute (bends, 1));
      geometry.boundingSphere = new THREE.Sphere (new THREE.Vector3 (0, 0.5, 0), 1.5);
      GrassField.tuftGeometry = geometry;
      return geometry;
   }

   /*
    * The material of the blades: the vertex shader applies the wind
    * displacement to the tips of the blades and shrinks the blades
    * into the ground with the distance to the camera. The fragment
    * shader only mixes the precomputed color with the fog, so the
    * grass is very cheap to render. The colors match the greens of
    * the terrain, so no lighting is needed.
    */
   _createMaterial () {
      this.uniforms = {
         time: {value: 0},
         fadeDistance: {value: 50},
         fogColor: {value: new THREE.Color (0x9db3d8)},
         fogNear: {value: 500},
         fogFar: {value: 1600},
         colorBase: {value: new THREE.Color (0.13, 0.27, 0.08)},
         colorTip1: {value: new THREE.Color (0.33, 0.52, 0.16)},
         colorTip2: {value: new THREE.Color (0.47, 0.56, 0.2)}
      };
      return new THREE.ShaderMaterial ({
         uniforms: this.uniforms,
         side: THREE.DoubleSide,
         vertexShader: `
            uniform float time;
            uniform float fadeDistance;
            uniform vec3 colorBase;
            uniform vec3 colorTip1;
            uniform vec3 colorTip2;
            attribute float bend;
            varying vec3 vColor;
            varying float vFogDepth;

            void main () {
               vec4 origin = modelMatrix*instanceMatrix*vec4 (0.0, 0.0, 0.0, 1.0);
               float cameraDistance = distance (origin.xyz, cameraPosition);
               float fade = 1.0-smoothstep (0.5*fadeDistance, fadeDistance, cameraDistance);
               vec4 worldPosition = modelMatrix*instanceMatrix*vec4 (position*fade, 1.0);
               // the wind: a slow gust modulates the amplitude of two
               // overlapping waves, the phase depends on the position,
               // so that the waves move over the meadows
               float phase = 0.35*origin.x+0.45*origin.z;
               float gust = 0.6+0.4*sin (0.4*time+0.03*origin.x+0.05*origin.z);
               float swayX = sin (1.7*time+phase)+0.4*sin (3.9*time+1.7*phase);
               float swayZ = 0.8*sin (1.4*time+1.3*phase+1.0);
               float amplitude = 0.13*bend*fade*gust;
               worldPosition.x += amplitude*(swayX+0.5);
               worldPosition.z += amplitude*(swayZ+0.3);
               vec4 mvPosition = viewMatrix*worldPosition;
               gl_Position = projectionMatrix*mvPosition;
               vFogDepth = -mvPosition.z;
               float hash = fract (sin (dot (origin.xz, vec2 (12.9898, 78.233)))*43758.5453);
               vec3 tipColor = mix (colorTip1, colorTip2, hash);
               vColor = mix (colorBase, tipColor, 0.25+0.75*bend);
            }`,
         fragmentShader: `
            uniform vec3 fogColor;
            uniform float fogNear;
            uniform float fogFar;
            varying vec3 vColor;
            varying float vFogDepth;

            void main () {
               float fogFactor = smoothstep (fogNear, fogFar, vFogDepth);
               gl_FragColor = vec4 (mix (vColor, fogColor, fogFactor), 1.0);
            }`
      });
   }

   /*
    * Applies a quality preset. The instance buffer is preallocated
    * for the highest preset, so only the used instance count changes
    * and all tiles are filled again.
    */
   setQuality (quality) {
      let preset = GRASS_QUALITY_PRESETS[quality];
      if (!preset) {
         preset = GRASS_QUALITY_PRESETS.medium;
      }
      this.radiusTiles = preset.radiusTiles;
      this.tuftsPerTile = preset.tuftsPerTile;
      this.windowSize = 2*preset.radiusTiles+1;
      this.uniforms.fadeDistance.value = preset.fadeDistance;
      let slots = this.windowSize*this.windowSize;
      this.instancedMesh.count = slots*this.tuftsPerTile;
      this._slotTileKeys = new Array (slots).fill (null);
      this._tileQueue = [];
      this._lastCenterX = null;
      this._lastCenterZ = null;
      for (let i=0; i<this.instancedMesh.count; i++) {
         this.instancedMesh.setMatrixAt (i, this._zeroMatrix);
      }
      this.instancedMesh.instanceMatrix.needsUpdate = true;
   }

   setEnabled (enabled) {
      this.visible = enabled;
      if (enabled) {
         // the tiles might be stale after the grass has been hidden
         this._lastCenterX = null;
      }
   }

   /*
    * Fills one tile of the toroidal grid with grass tufts. The
    * positions are derived from a random generator seeded with the
    * coordinates of the tile, so a tile always gets the same grass at
    * the same places, no matter when it is filled. Tufts on roads, on
    * the runway, in the water and on the rocks are skipped by scaling
    * them to zero.
    */
   _fillTile (tileX, tileZ, slot) {
      let world = this.world;
      let size = this.tileSize;
      let random = new SeededRandom ((world.seedNumber^Math.imul (tileX, 0x27d4eb2d)^Math.imul (tileZ, 0x9e3779b9))>>>0);
      let instancedMesh = this.instancedMesh;
      let base = slot*this.tuftsPerTile;
      for (let i=0; i<this.tuftsPerTile; i++) {
         let x = (tileX+random.next ())*size;
         let z = (tileZ+random.next ())*size;
         let rotation = 2*Math.PI*random.next ();
         let scale = random.nextBetween (0.75, 1.35);
         let nearest = world.getNearestRoadSample (x, z);
         let matrix = null;
         if (nearest.distance>world.roadHalfWidth+3 &&
             world._runwayDistance (x, z)>3) {
            let y = world.getHeight (x, z, nearest);
            if (y>world.waterLevel+0.6 && y<28) {
               this._positionVector.set (x, y-0.12, z);
               this._quaternion.setFromAxisAngle (this._yAxis, rotation);
               this._scaleVector.set (scale, scale*random.nextBetween (0.85, 1.15), scale);
               matrix = this._matrix.compose (this._positionVector, this._quaternion, this._scaleVector);
            }
         }
         instancedMesh.setMatrixAt (base+i, matrix ? matrix : this._zeroMatrix);
      }
      instancedMesh.instanceMatrix.needsUpdate = true;
   }

   /*
    * Called every frame: advances the wind, keeps the fog in sync
    * with the settings and moves the tile window with the camera.
    * Only a few tiles are filled per frame, so that no stutter occurs
    * while driving.
    */
   animate (camera, interval) {
      this.time += interval;
      this.uniforms.time.value = this.time;
      if (typeof scene!=="undefined" && scene && scene.fog) {
         this.uniforms.fogColor.value.copy (scene.fog.color);
         this.uniforms.fogNear.value = scene.fog.near;
         this.uniforms.fogFar.value = scene.fog.far;
      }
      if (!this.visible) {
         return;
      }

      camera.getWorldPosition (this._cameraPosition);
      let centerX = Math.floor (this._cameraPosition.x/this.tileSize);
      let centerZ = Math.floor (this._cameraPosition.z/this.tileSize);
      if (centerX!==this._lastCenterX || centerZ!==this._lastCenterZ) {
         this._lastCenterX = centerX;
         this._lastCenterZ = centerZ;
         let windowSize = this.windowSize;
         let radius = this.radiusTiles;
         this._tileQueue.length = 0;
         for (let tileZ=centerZ-radius; tileZ<=centerZ+radius; tileZ++) {
            for (let tileX=centerX-radius; tileX<=centerX+radius; tileX++) {
               // toroidal mapping: every tile of the window has its
               // own slot, a tile keeps its slot while it stays
               // inside of the window
               let slotX = ((tileX%windowSize)+windowSize)%windowSize;
               let slotZ = ((tileZ%windowSize)+windowSize)%windowSize;
               let slot = slotZ*windowSize+slotX;
               let key = tileX+"_"+tileZ;
               if (this._slotTileKeys[slot]!==key) {
                  let dx = tileX-centerX;
                  let dz = tileZ-centerZ;
                  this._tileQueue.push ({tileX: tileX, tileZ: tileZ, slot: slot, key: key,
                                         distanceSquared: dx*dx+dz*dz});
               }
            }
         }
         // fill the tiles near the camera first
         this._tileQueue.sort ((a, b) => a.distanceSquared-b.distanceSquared);
      }

      let budget = this.tilesPerFrame;
      while (budget>0 && this._tileQueue.length>0) {
         let tile = this._tileQueue.shift ();
         if (this._slotTileKeys[tile.slot]===tile.key) {
            continue;
         }
         this._slotTileKeys[tile.slot] = tile.key;
         this._fillTile (tile.tileX, tile.tileZ, tile.slot);
         budget--;
      }
   }
}

GrassField.tuftGeometry = null;

/*
 * The bushes: all bushes share the geometry of one low poly bush with
 * vertex colors. They are grouped into square cells and each cell is
 * one instanced mesh with its own bounding sphere, so that a cell is
 * drawn with a single draw call and skipped completely when it is
 * outside of the view.
 */
class Bushes extends THREE.Group {

   constructor ({positions, random, cellSize = 500}) {
      super ();
      let geometry = Bushes._getBushGeometry ();
      let material = Bushes._getBushMaterial ();

      let cells = new Map ();
      for (let position of positions) {
         let key = Math.floor (position.x/cellSize)+"_"+Math.floor (position.z/cellSize);
         if (!cells.has (key)) {
            cells.set (key, []);
         }
         cells.get (key).push (position);
      }

      let matrix = new THREE.Matrix4 ();
      let quaternion = new THREE.Quaternion ();
      let scaleVector = new THREE.Vector3 ();
      let yAxis = new THREE.Vector3 (0, 1, 0);
      let boundingBox = new THREE.Box3 ();

      for (let cellPositions of cells.values ()) {
         // the geometry object is shared per cell with its own
         // bounding sphere, the attribute buffers are not duplicated
         let cellGeometry = new THREE.BufferGeometry ();
         cellGeometry.setAttribute ("position", geometry.attributes.position);
         cellGeometry.setAttribute ("normal", geometry.attributes.normal);
         cellGeometry.setAttribute ("color", geometry.attributes.color);
         let instancedMesh = new THREE.InstancedMesh (cellGeometry, material, cellPositions.length);
         instancedMesh.instanceMatrix.setUsage (THREE.StaticDrawUsage);
         boundingBox.makeEmpty ();
         for (let i=0; i<cellPositions.length; i++) {
            let position = cellPositions[i];
            boundingBox.expandByPoint (position);
            let scale = random.nextBetween (0.8, 1.6);
            quaternion.setFromAxisAngle (yAxis, 2*Math.PI*random.next ());
            scaleVector.set (scale, scale*random.nextBetween (0.75, 1.1), scale);
            matrix.compose (position, quaternion, scaleVector);
            instancedMesh.setMatrixAt (i, matrix);
         }
         let boundingSphere = new THREE.Sphere ();
         boundingBox.getBoundingSphere (boundingSphere);
         // margin for the size of the bushes themselves
         boundingSphere.radius += 4;
         cellGeometry.boundingSphere = boundingSphere;
         instancedMesh.frustumCulled = true;
         this.add (instancedMesh);
      }
   }

   /*
    * a low poly bush of three flattened icosahedron lumps with a
    * random green shade for each face
    */
   static _getBushGeometry () {
      if (Bushes.bushGeometry) {
         return Bushes.bushGeometry;
      }
      let random = new SeededRandom (816471);
      let lumps = [];
      let lumpParameters = [{x: 0, z: 0, y: 0.5, radius: 0.75},
                            {x: 0.55, z: 0.25, y: 0.35, radius: 0.55},
                            {x: -0.45, z: -0.3, y: 0.4, radius: 0.6}];
      for (let parameters of lumpParameters) {
         let lump = new THREE.IcosahedronGeometry (parameters.radius, 0);
         lump.scale (1, 0.7, 1);
         lump.translate (parameters.x, parameters.y, parameters.z);
         lumps.push (lump);
      }
      let geometry = BufferGeometryUtils.mergeGeometries (lumps);
      for (let lump of lumps) {
         lump.dispose ();
      }
      if (geometry.index) {
         geometry = geometry.toNonIndexed ();
      }
      geometry.computeVertexNormals ();

      let positionAttribute = geometry.attributes.position;
      let colors = new Float32Array (3*positionAttribute.count);
      let darkGreen = new THREE.Color (0.09, 0.2, 0.05);
      let lightGreen = new THREE.Color (0.25, 0.42, 0.12);
      let faceColor = new THREE.Color ();
      for (let i=0; i<positionAttribute.count; i+=3) {
         faceColor.copy (darkGreen).lerp (lightGreen, random.next ());
         for (let j=0; j<3; j++) {
            colors[3*(i+j)] = faceColor.r;
            colors[3*(i+j)+1] = faceColor.g;
            colors[3*(i+j)+2] = faceColor.b;
         }
      }
      geometry.setAttribute ("color", new THREE.Float32BufferAttribute (colors, 3));
      Bushes.bushGeometry = geometry;
      return geometry;
   }

   static _getBushMaterial () {
      if (!Bushes.bushMaterial) {
         Bushes.bushMaterial = new THREE.MeshLambertMaterial ({vertexColors: true});
      }
      return Bushes.bushMaterial;
   }
}

Bushes.bushGeometry = null;
Bushes.bushMaterial = null;

export {SeededRandom, Houses, GrassField, Bushes};
