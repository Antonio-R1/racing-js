/*
 * Copyright (c) 2021-2023 Antonio-R1
 * License: https://github.com/Antonio-R1/racing-js/blob/main/LICENSE | GNU AGPLv3
 */

import * as THREE from './three_js/build/three.module.js';
import {DRACOLoader} from './three_js/examples/jsm/loaders/DRACOLoader.js';
import {GLTFLoader} from './three_js/examples/jsm/loaders/GLTFLoader.js';
import * as BufferGeometryUtils from './three_js/examples/jsm/utils/BufferGeometryUtils.js';

class Trees extends THREE.InstancedMesh {
   constructor ({positions, size, boundingSpherePosition, boundingSphereRadius, texturePath,
                loadingManager, useGltfObject=false, gltfObjectPath}) {

      var geometry = new THREE.PlaneGeometry (0.2*size, size, 1);
      var map;
      if (texturePath) {
         map = new THREE.TextureLoader().load(texturePath);
      }
      else {
         var texture = Math.floor (3*Math.random ())*0;
         if (texture == 0) {
            map = new THREE.TextureLoader().load("images/tree1.png");
         }
      }
      var material = new THREE.MeshPhysicalMaterial({map: map, depthWrite: false, side: THREE.DoubleSide, transparent: true});
      super (geometry, material, positions.length),
      this.count = positions.length;
      this.positions = positions;
      this.map = map;
      this.instanceMatrix.setUsage (THREE.StaticDrawUsage);
      this._matrixTemplate = new THREE.Matrix4 ();

      this.frustumCulled = true;
      this.geometry.boundingSphere = new THREE.Sphere (boundingSpherePosition, boundingSphereRadius);

      for (var i=0; i<this.count; i++) {
         this._matrixTemplate.makeScale (1+Math.random (), 1+Math.random (), 1);
         this._matrixTemplate.makeRotationFromEuler (new THREE.Euler (0, 2*Math.PI*Math.random(), 0));
         this._matrixTemplate.setPosition (new THREE.Vector3 (this.positions[i].x, this.positions[i].y+0.25*size, this.positions[i].z));
         this.setMatrixAt (i, this._matrixTemplate);
      }
   }
}

class Trees3D extends THREE.Object3D {

   constructor ({loadingManager, gltfObjectPath, positions, texturesCount=2, height=1000, width=1000, nearDistance = 50}) {
      super ();
      this.texturesCount = texturesCount;
      if (loadingManager) {
         if (gltfObjectPath) {
            this.loadGltfObject (loadingManager, gltfObjectPath);
         }
         else {
            this.loadGltfObject (loadingManager, "gltf/tree.glb");
         }
      }
      else {
         this.positions = positions;
         this.rotations = new Array(positions.length);
         this.scaleArray = new Array(positions.length);
         this.nearDistance = nearDistance;
         this.nearDistanceSquared = nearDistance**2;

         for (let i=0; i<positions.length; i++) {
            this.rotations[i] = 2*Math.PI*Math.random();
            this.scaleArray[i] = 1.0+2*Math.random();
         }

         this.frustum = new THREE.Frustum();

         let minX = 0;
         let maxX = 0;
         let minY = 0;
         let maxY = 0;
         let minZ = 0;
         let maxZ = 0;
         for (let position of positions) {
            minX = Math.min(position.x, minX);
            maxX = Math.max(position.x, maxX);

            minY = Math.min(position.y, minY);
            maxY = Math.max(position.y, maxY);

            minZ = Math.min(position.z, minZ);
            maxZ = Math.max(position.z, maxZ);
         }
         this.width = width;
         this.height = height;
         let boundingSpherePosition = new THREE.Vector3 (0.5*(minX+maxX), 0.5*(minY+maxY), 0.5*(minZ+maxZ));
         let boundingSphereRadius = Math.sqrt(2)*Math.max(maxX-minX, Math.max(maxY-minY, maxZ-minZ));

         let boundingBox = new THREE.Box3().setFromObject(Trees3D.gltfTree.scene);
         this._boundingSphere = new THREE.Sphere();
         boundingBox.getBoundingSphere(this._boundingSphere);
         this.treeInstancedMesh = new THREE.InstancedMesh (Trees3D.treeGeometry, Trees3D.treeMaterial, positions.length);
//         this.treeInstancedMesh.instanceMatrix.setUsage (THREE.StaticDrawUsage);
         this.leavesInstancedMesh = new THREE.InstancedMesh (Trees3D.leavesGeometry, Trees3D.leavesMaterial, positions.length);
//         this.leavesInstancedMesh.instanceMatrix.setUsage (THREE.StaticDrawUsage);

         this._addTreeTextureInstancedMesh(positions);

         // "updateLevelOfDetail" has to be called from the animation
         // loop before the scene is rendered. It was previously
         // triggered by "onBeforeRender" of the billboard mesh, but
         // that callback runs in the transparent pass after the
         // opaque meshes with the 3d models of the trees have already
         // been drawn. A tree switching between the billboard and the
         // 3d model was then missing in one of the two meshes for one
         // frame, so that trees appeared and disappeared while moving.
         this.treeTextureInstancedMesh.frustumCulled = true;
         this.treeTextureInstancedMesh.geometry.boundingSphere = new THREE.Sphere (boundingSpherePosition, boundingSphereRadius);
         this.treeInstancedMesh.frustumCulled = true;
         this.treeInstancedMesh.geometry.boundingSphere = new THREE.Sphere (boundingSpherePosition, boundingSphereRadius);
         this.leavesInstancedMesh.frustumCulled = true;
         this.leavesInstancedMesh.geometry.boundingSphere = new THREE.Sphere (boundingSpherePosition, boundingSphereRadius);

         this._vector3 = new THREE.Vector3();
         this._position = new THREE.Vector3();
         this._quaternion = new THREE.Quaternion();
         this._scale = new THREE.Vector3();
         this._yAxis = new THREE.Vector3(0, 1, 0);
         this._matrixTemplate = new THREE.Matrix4 ();
         this._matrixCopyTemplate = new THREE.Matrix4 ();
         for (let i=0; i<positions.length; i++) {
            let position = this.positions[i];
            position.index = i;
            let rotation = this.rotations[i];
            this._scale.set(this.scaleArray[i], this.scaleArray[i], this.scaleArray[i]);
            this._matrixTemplate.compose(position, this._quaternion.setFromAxisAngle(this._yAxis, rotation), this._scale);
            this.treeTextureInstancedMesh.setMatrixAt (positions.length-i-1, this._matrixTemplate);
            this.treeInstancedMesh.setMatrixAt (i, this._matrixTemplate);
            this.leavesInstancedMesh.setMatrixAt (i, this._matrixTemplate);
         }
         this._generatePositionsSegmentsArray();

         this.add (this.treeInstancedMesh);
         this.add (this.leavesInstancedMesh);
      }
   }

   _generatePositionsSegmentsArray () {
      this.positionsSegmentsArray = [];
      let segmentsX = Math.ceil(this.nearDistance/this.width);
      let segmentsZ = Math.ceil(this.nearDistance/this.height);
      for (let position of this.positions) {
         let x = Math.floor(position.x/this.nearDistance);
         let z = Math.floor(position.z/this.nearDistance);
         if (this.positionsSegmentsArray[z] === undefined) {
            this.positionsSegmentsArray[z] = [];
         }
         if (this.positionsSegmentsArray[z][x] === undefined) {
            this.positionsSegmentsArray[z][x] = [];
         }
         let _position = position.clone();
         position.segmentsArrayVector3 = _position;
         _position.index = position.index;
         this.positionsSegmentsArray[z][x].push(_position);
      }
   }

   _addTreeTextureInstancedMesh (positions) {
      let texture = Trees3D.texture;
      let treeTextureGeometry = new THREE.PlaneGeometry(texture.imagesAttributes[0].width, texture.imagesAttributes[0].height);
      treeTextureGeometry.translate(texture.imagesAttributes[0].xOffset, 0, 0);

      let translateVector3 = new THREE.Vector3();
      let yAxis = new THREE.Vector3(0, 1, 0);

      for (let i=1; i<texture.imagesAttributes.length; i++) {
         let imageAttributes = texture.imagesAttributes[i];
         const currentTextureGeometry = new THREE.PlaneGeometry(imageAttributes.width, imageAttributes.height);
         let angle = -i*Math.PI/texture.imagesAttributes.length;
         currentTextureGeometry.rotateY(angle);
         translateVector3.set (texture.xOffset, 0, texture.yOffset);
         translateVector3.applyAxisAngle(yAxis, angle);
         currentTextureGeometry.translate(Math.cos(angle)*imageAttributes.xOffset, 0, -Math.sin(angle)*imageAttributes.xOffset);

         let temp = treeTextureGeometry;
         treeTextureGeometry = BufferGeometryUtils.mergeGeometries([treeTextureGeometry, currentTextureGeometry]);
         temp.dispose();
         currentTextureGeometry.dispose();
      }

      var uvAttributes = treeTextureGeometry.attributes.uv;

      let uvAttributePerImage = uvAttributes.count/texture.imagesAttributes.length;
      for (let i=0; i<texture.imagesAttributes.length; i++) {
         let imageAttributes = texture.imagesAttributes[i];
         for (let j=0; j<uvAttributePerImage; j++) {
            let index = i*uvAttributePerImage+j;
            var u = uvAttributes.getX(index);
            var v = uvAttributes.getY(index);
            uvAttributes.setXY(index, (imageAttributes.positionX+u*imageAttributes.width*texture.scale)/texture.width, v);
         }
      }

      treeTextureGeometry.translate(0, 0.5*texture.imagesAttributes[0].height, 0);
      const treeTextureMaterial = new THREE.MeshBasicMaterial({map: texture, side: THREE.DoubleSide, transparent: true,
                                                               alphaTest: 0.75});
      this.treeTextureInstancedMesh = new THREE.InstancedMesh (treeTextureGeometry, treeTextureMaterial, positions.length);
      this.add (this.treeTextureInstancedMesh);
   }

   _updatePositions (index, positions, camera) {
      for (let position of positions) {
         let i = position.index;
         this._position.copy(position);
         this._position.add(this.getWorldPosition(this._vector3));
         this._boundingSphere.center.copy(this._position);
         if (this.frustum.intersectsSphere(this._boundingSphere) &&
             this._position.distanceToSquared(camera.getWorldPosition(this._vector3))<this.nearDistanceSquared) {
            this._position.copy(this.positions[index]);
            this.positions[index].copy(this.positions[i]);
            this.positions[index].index = index;
            let tmp = this.positions[index].segmentsArrayVector3;
            this.positions[index].segmentsArrayVector3 = this.positions[i].segmentsArrayVector3;
            this.positions[index].segmentsArrayVector3.index = index;
            this.positions[i].copy(this._position);
            this.positions[i].index = i;
            this.positions[i].segmentsArrayVector3 = tmp;
            this.positions[i].segmentsArrayVector3.index = i;
            this.treeTextureInstancedMesh.getMatrixAt (this.positions.length-index-1, this._matrixTemplate);
            this.treeTextureInstancedMesh.getMatrixAt (this.positions.length-i-1, this._matrixCopyTemplate);
            this.treeTextureInstancedMesh.setMatrixAt (this.positions.length-index-1, this._matrixCopyTemplate);
            this.treeTextureInstancedMesh.setMatrixAt (this.positions.length-i-1, this._matrixTemplate);
//            this.treeInstancedMesh.getMatrixAt (index, this._matrixTemplate);
//            this.treeInstancedMesh.getMatrixAt (i, this._matrixCopyTemplate);
            this.treeInstancedMesh.setMatrixAt (index, this._matrixCopyTemplate);
            this.treeInstancedMesh.setMatrixAt (i, this._matrixTemplate);
//            this.leavesInstancedMesh.getMatrixAt (index, this._matrixTemplate);
//            this.leavesInstancedMesh.getMatrixAt (i, this._matrixCopyTemplate);
            this.leavesInstancedMesh.setMatrixAt (index, this._matrixCopyTemplate);
            this.leavesInstancedMesh.setMatrixAt (i, this._matrixTemplate);
            index++;
         }
      }
      return index;
   }

   updateLevelOfDetail (camera) {
      if (!camera || !this.positions) {
         return;
      }
      camera.updateMatrix();
      camera.updateMatrixWorld();
      this.frustum.setFromProjectionMatrix(this._matrixTemplate.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      let index = 0;

      camera.getWorldPosition(this._vector3)
      let startX = Math.floor(this._vector3.x/this.nearDistance);
      let startZ = Math.floor(this._vector3.z/this.nearDistance);

      for (let indexZ=startZ-2; indexZ<=startZ+2; indexZ++) {
         let positionSegment = this.positionsSegmentsArray[indexZ];
         if (!positionSegment) {
            continue;
         }
         for (let indexX=startX-2; indexX<=startX+2; indexX++) {
            let positions = positionSegment[indexX];
            if (!positions) {
               continue;
            }
            index = this._updatePositions (index, positions, camera);
         }
      }

      this.treeTextureInstancedMesh.count = this.positions.length-index;
      this.treeTextureInstancedMesh.instanceMatrix.needsUpdate = true;
      this.treeInstancedMesh.count = index;
      this.treeInstancedMesh.instanceMatrix.needsUpdate = true;
      this.leavesInstancedMesh.count = index;
      this.leavesInstancedMesh.instanceMatrix.needsUpdate = true;
   }

   _getTexture (obj) {
      let imagesAttributes = [];
      let textures = this.texturesCount;
      const scene = new THREE.Scene();
      const light = new THREE.AmbientLight(0x454545, 5);
      scene.add(light);
      const pointLight = new THREE.PointLight(0xffffff, 1);
      scene.add(pointLight);
      var renderer = new THREE.WebGLRenderer({alpha: true, preserveDrawingBuffer: true});
      renderer.autoClear = false;
      renderer.setClearColor(0x000000, 0);
      let images = [];
      pointLight.position.set(0, 0, 125);
      scene.add(obj);
      let offscreenCanvas = document.createElement("canvas");
      let offscreenCanvasContext = offscreenCanvas.getContext("2d");
      let textureWidth = 0;
      let textureHeight = 512;
      let boundingBox = new THREE.Box3().setFromObject(obj);
      let height = boundingBox.max.y-boundingBox.min.y;
      let scale = textureHeight/height;
      for (let i=0; i<textures; i++) {
         obj.position.x = 0;
         obj.rotation.y = i*Math.PI/textures;
         let boundingBox = new THREE.Box3().setFromObject(obj);
         let width = boundingBox.max.x-boundingBox.min.x;
         let height = boundingBox.max.y-boundingBox.min.y;
         obj.position.x = -boundingBox.min.x;
         var orthographicCamera = new THREE.OrthographicCamera(0.0, width, boundingBox.max.y, boundingBox.min.y, 1, 1000);
         orthographicCamera.position.z = 100;
         imagesAttributes.push ({width: width, height: height, xOffset: 0.5*(boundingBox.max.x+boundingBox.min.x),
                                 positionX: textureWidth});
         renderer.setSize(Math.ceil(width*scale), Math.ceil(height*scale));
         renderer.clear();
         renderer.render(scene, orthographicCamera);

         offscreenCanvas.width = renderer.domElement.width;
         offscreenCanvas.height = renderer.domElement.height;
         offscreenCanvasContext.drawImage(renderer.domElement, 0, 0);
         images.push(offscreenCanvasContext.getImageData(0, 0, offscreenCanvas.width, offscreenCanvas.height));
         textureWidth += offscreenCanvas.width+16;
      }

      offscreenCanvas.width = textureWidth;
      offscreenCanvas.height = textureHeight;

      for (let i=0; i<images.length; i++) {
         offscreenCanvasContext.putImageData(images[i], imagesAttributes[i].positionX, 0);
      }

//console.log(offscreenCanvas.toDataURL());
      let texture = new THREE.TextureLoader().load(offscreenCanvas.toDataURL());
      texture.width = textureWidth;
      texture.height = textureHeight;
      texture.scale = scale;
      texture.imagesAttributes = imagesAttributes;
      Trees3D.texture = texture;

      renderer.dispose();
   }

   loadGltfObject (loadingManager, gltfObjectPath) {
      var gltfLoader = new GLTFLoader(loadingManager);
      const dracoLoader = new DRACOLoader();
      dracoLoader.setDecoderPath( './three_js/examples/js/libs/draco/' );
      gltfLoader.setDRACOLoader( dracoLoader );

      gltfLoader.load(gltfObjectPath, (gltf) => {
         Trees3D.gltfTree = gltf;

         this._getTexture(gltf.scene.clone());

         Trees3D.gltfTree.scene.traverse (function (object) {
            if (object.name.startsWith("tree")) {
               Trees3D.treeGeometry = object.geometry;
               Trees3D.treeMaterial = object.material;
            }
            else if (object.name.startsWith("leaves")) {
               Trees3D.leavesGeometry = object.geometry;
               Trees3D.leavesMaterial = object.material;
            }
         });
      },
      function (xhr) {
//         console.log("object: "+( xhr.loaded / xhr.total * 100 ) + '% loaded' );
      },
      function (error) {
         console.error (error);
      });
   }
}

export {Trees3D};
export default Trees;