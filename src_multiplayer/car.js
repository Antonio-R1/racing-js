/*
 * Copyright (c) 2021-2026 Antonio-R1
 * License: https://github.com/Antonio-R1/racing-js/blob/main/LICENSE | GNU AGPLv3
 */

import * as THREE from './three_js/build/three.module.js';
import {DRACOLoader} from './three_js/examples/jsm/loaders/DRACOLoader.js';
import {GLTFLoader} from './three_js/examples/jsm/loaders/GLTFLoader.js';
import {EngineSoundGenerator} from './sound/sound_generator_worklet_wasm.js';
import Engine from './engine.js';
import Vehicle from './vehicle.js';

var DISABLE_DEACTIVATION = 4;

var DefaultFilter = 1;
var StaticFilter = 2;
var AllFilter = -1;
var RigidBodyFilter = 64;

class Car extends Vehicle {

   constructor ({game, x, y, z, rotationX = 0, rotationY = 0, rotationZ = 0, loadingManager, setCameraCallback, hasSpotLights = false, vehicleName = "car",
                 suspensionRestLength = 1.25, suspensionStiffness = 100, suspensionDampingRelaxationRatio = 50, suspensionDampingCompressionRatio = 5, rollInfluence = 0.01, friction = 100,
                 centerOfMass, color, statusBarText, wheelSpinSimulation = false, maxEngineForce = 10000,
                 brakeTorqueFactor = 1, tractionControl = false, antiLockBrakes = false}) {
      super ();
      this.wheelSpinSimulation = wheelSpinSimulation;
      this.brakeTorqueFactor = brakeTorqueFactor;
      // driving aids, only used by the wheel spin simulation
      this.tractionControl = tractionControl;
      this.antiLockBrakes = antiLockBrakes;
      this.vehicleName = vehicleName;
      this.color = color;
      this.setCameraCallback = setCameraCallback;
      this.hasSpotLights = hasSpotLights;
      this.game = game;
      this.maxEngineForce = maxEngineForce;
      this.maxBrakeTorque = 50;
      if (!centerOfMass) {
         centerOfMass = new THREE.Vector3(0, -1.25, 0);
      }
      this.centerOfMass = centerOfMass;
      this.pilotPosition = new THREE.Vector3 (0.530666, -this.centerOfMass.y-0.05, -0.097812);
      this.startPosition = new THREE.Vector3 (x, y, z);
      this.startRotation = new THREE.Euler (rotationX, rotationY, rotationZ);
      this.lastPositionOnGround.copy(this.startPosition);
      this.lastRotationOnGround.copy(this.startRotation);
      this._position = new THREE.Vector3();
      this._localVelocity = new THREE.Vector3();
      this._matrix4d = new THREE.Matrix4();
      this.velocity = new THREE.Vector3();
      this.angularVelocity = new THREE.Vector3();
      this.cameraIndex = 0;
      this.updateCameraBehindVehicle = true;
      this.toggleLightsCallback = null;
      this.toggleBrakingLightsCallback = null;
      this.toggleReverseGearLightCallback = null;
      this.areLightsOn = false;
      this.areBrakingLightsOn = false;
      this.isReverseGearLightOn = false;
      this.cameras = [];
      this.suspensionRestLength = suspensionRestLength;
      this.suspensionStiffness = suspensionStiffness;
      this.suspensionDampingRelaxation = 2.0*suspensionDampingRelaxationRatio*Math.sqrt(suspensionStiffness);
      this.suspensionDampingCompression = 2.0*suspensionDampingCompressionRatio*Math.sqrt(suspensionStiffness);
      this.rollInfluence = rollInfluence;
      this.friction = friction;
      this.statusBarText = statusBarText;

      let carObject = this;

      this.engine = new Engine ();
      if (!loadingManager) {
         this.engineSoundGenerator = new EngineSoundGenerator({listener: soundGeneratorAudioListener, parameters: {cylinders: 4,

                                    intakeWaveguideLength: 100,
                                    exhaustWaveguideLength: 100,
                                    extractorWaveguideLength: 100,

                                    intakeOpenReflectionFactor: 0.01,
                                    intakeClosedReflectionFactor: 0.95,

                                    exhaustOpenReflectionFactor: 0.01,
                                    exhaustClosedReflectionFactor: 0.95,
                                    ignitionTime: 0.016,

                                    straightPipeWaveguideLength: 128,
                                    straightPipeReflectionFactor: 0.01,

                                    mufflerElementsLength: [10, 15, 20, 25],
                                    action: 0.1,

                                    outletWaveguideLength: 5,
                                    outletReflectionFactor: 0.01}});
         this.add (this.engineSoundGenerator);
         this.gainIntake = this.engineSoundGenerator.gainIntake.gain;
         this.gainEngineBlockVibrations = this.engineSoundGenerator.gainEngineBlockVibrations.gain;
         this.gainOutlet = this.engineSoundGenerator.gainOutlet.gain;
         this.rpmParam = this.engineSoundGenerator.worklet.parameters.get('rpm');
      }

      if (Car.gltfCar !== null) {
         this.clone ();
      }
      else if (loadingManager) {
         var gltfLoader = new GLTFLoader(loadingManager);
         const dracoLoader = new DRACOLoader();
         dracoLoader.setDecoderPath( './three_js/examples/js/libs/draco/' );
         gltfLoader.setDRACOLoader( dracoLoader );

         gltfLoader.load("gltf/car.gltf", function(gltf) {
            Car.gltfCar = gltf;
         },
         function (xhr) {
//            console.log("object: "+( xhr.loaded / xhr.total * 100 ) + '% loaded' );
         },
         function (error) {
            console.error (error);
         });
         return;
      }
      else {
         throw new Error ("A THREE.LoadingManager needs to be passed as argument to load the object.");
      }

      let boundingBox = this.boundingBoxes[0].geometry.boundingBox;
      var width = boundingBox.max.x-boundingBox.min.x;
      var height = boundingBox.max.y-boundingBox.min.y;
      var length = boundingBox.max.z-boundingBox.min.z;
      this.mass = 1000;
      this.wheelRadius = 0.375;
      this.wheelRevsPerSecond = [0, 0, 0, 0];
      // state of the optional simulation of the rotation of the
      // wheels with the moment of inertia of each wheel
      this.wheelAngularVelocity = [0, 0, 0, 0];
      this.wheelRotationAngle = [0, 0, 0, 0];
      // force transmitted to the chassis by the contact of each
      // tire with the ground, only used by the wheel spin simulation
      this.wheelGroundForce = [0, 0, 0, 0];
      // moment of inertia of a wheel approximated as a solid
      // cylinder: I = 0.5*m*r^2
      this.wheelInertia = 0.5*20*this.wheelRadius*this.wheelRadius;
      var wheelWidth = 0.15;

      this.FRONT_LEFT_WHEEL = 0;
      this.FRONT_RIGHT_WHEEL = 1;
      this.BACK_LEFT_WHEEL = 2;
      this.BACK_RIGHT_WHEEL = 3;
      this.max_steering = 0.35*Math.PI;
      this.steering_wheel_rotations = 1.5;

      y += 0.5*height+0.5;

      this.position.set (x, y, z);
      this.rotation.set (rotationX, rotationY, rotationZ);

      var compoundShape = new Ammo.btCompoundShape();
      let addBoxShape = function (geometry, x, y, z) {
         let transform = new Ammo.btTransform ();
         transform.setIdentity ();
         let centerOfMass = carObject.centerOfMass;
         transform.setOrigin (new Ammo.btVector3 (x, -centerOfMass.y+y, z));
         compoundShape.addChildShape(transform, geometry);
      }

      var geometry1 = new Ammo.btBoxShape (new Ammo.btVector3(0.5*width, 0.01, 0.5*length));
      var geometry2 = new Ammo.btBoxShape (new Ammo.btVector3(0.25*width, 0.01, 0.5*length));
      var geometry3 = new Ammo.btBoxShape (new Ammo.btVector3(0.01, 0.5*height-0.01, 0.5*length-0.01));
      var geometry4 = new Ammo.btBoxShape (new Ammo.btVector3(0.01, 0.5*height-0.01, 0.5*length-0.01));
      var geometry5 = new Ammo.btBoxShape (new Ammo.btVector3(0.5*width-0.01, 0.5*height-0.01, 0.01));
      var geometry6 = new Ammo.btBoxShape (new Ammo.btVector3(0.5*width-0.01, 0.5*height-0.01, 0.01));

      addBoxShape(geometry1, 0.0,  0.5*height, 0.0);
      addBoxShape(geometry2, 0.0, -0.5*height, 0.0)
      addBoxShape(geometry3, -0.5*width,  0.0, 0.0);
      addBoxShape(geometry4,  0.5*width,  0.0, 0.0);
      addBoxShape(geometry5,  0.0,  0.0, -0.5*length);
      addBoxShape(geometry6,  0.0,  0.0,  0.5*length);

      let transform = new Ammo.btTransform ();
      transform.setIdentity ();
      transform.setOrigin (new Ammo.btVector3 (x, y, z));
      transform.setRotation (new Ammo.btQuaternion (this.quaternion.x,
                                                    this.quaternion.y,
                                                    this.quaternion.z,
                                                    this.quaternion.w));

      var motionState = new Ammo.btDefaultMotionState (transform);
      var localInertia = new Ammo.btVector3 (0, 0, 0);
      compoundShape.calculateLocalInertia (this.mass, localInertia);
      var body = new Ammo.btRigidBody (new Ammo.btRigidBodyConstructionInfo (this.mass, motionState, compoundShape, localInertia));
      body.type = "car";
      body.object3d = this;
      body.setActivationState (DISABLE_DEACTIVATION);
      game.physicsWorld.addRigidBody (body, DefaultFilter | RigidBodyFilter, AllFilter);

      let radius = 5;
      this._createGhostObjectSphere (radius);

      var tuning = new Ammo.btVehicleTuning ();
      var vehicleRaycaster = new Ammo.btDefaultVehicleRaycaster (game.physicsWorld);
      var vehicle = new Ammo.btRaycastVehicle (tuning, body, vehicleRaycaster);
      vehicle.setCoordinateSystem(0, 1, 2);

      this.addWheel (this, vehicle, tuning,
                     this.frontWheelLeft.position.x, 0.3-centerOfMass.y, this.frontWheelLeft.position.z,
                     this.wheelRadius, wheelWidth, this.FRONT_LEFT_WHEEL, true, this.frontWheelLeft);
      this.addWheel (this, vehicle, tuning,
                     this.frontWheelRight.position.x, 0.3-centerOfMass.y, this.frontWheelRight.position.z,
                     this.wheelRadius, wheelWidth, this.FRONT_RIGHT_WHEEL, true, this.frontWheelRight);
      this.addWheel (this, vehicle, tuning,
                     this.rearWheelLeft.position.x, 0.3-centerOfMass.y, this.rearWheelLeft.position.z,
                     this.wheelRadius, wheelWidth, this.REAR_LEFT_WHEEL, false, this.rearWheelLeft);
      this.addWheel (this, vehicle, tuning,
                     this.rearWheelRight.position.x, 0.3-centerOfMass.y, this.rearWheelRight.position.z,
                     this.wheelRadius, wheelWidth, this.REAR_RIGHT_WHEEL, false, this.rearWheelRight);

      game.physicsWorld.addAction (vehicle);

      this.rigidBody = body;
      this.raycastVehicle = vehicle;
      game.rigidBodies.push (this);

      this.steering = 0;
      this.throttle = 0;
      this.maxThrottle = 1;
      this.reverseGear = false;
      this.brakesTorque = 0;
      this.arrowUp = false;
      this.arrowDown = false;
      this.arrowLeft = false;
      this.arrowRight = false;

      this.raycastVehicle.setBrake(50, this.BACK_LEFT_WHEEL);
      this.raycastVehicle.setBrake(50, this.BACK_RIGHT_WHEEL);
   }

   clone () {
      let obj = Car.gltfCar.scene.clone ();
      let carObject = this;
      var carObjects3d = [];
      this.boundingBoxes = [];

      obj.traverse (function (object) {
//         console.log (object.name);
         if (object.material) {
            if (object.material.name === "car_material") {
               if (!carObject.carMaterial) {
                  carObject.carMaterial = object.material.clone ();
                  if (carObject.color) {
                     carObject.carMaterial.color = carObject.color;
                  }
               }
               object.material = carObject.carMaterial;
            }
            else if (object.material.name === "front_lights_material") {
               if (!carObject.frontLightsMaterial) {
                  carObject.frontLightsMaterial = object.material.clone ();
                  carObject.frontLightsMaterial.emissiveIntensity = 0;
               }
               object.material = carObject.frontLightsMaterial;
            }
            else if (object.material.name === "braking_light_material") {
               if (!carObject.brakingLightMaterial) {
                  carObject.brakingLightMaterial = object.material.clone ();
                  carObject.brakingLightMaterial.emissiveIntensity = 0;
               }
               object.material = carObject.brakingLightMaterial;
            }
            else if (object.material.name === "tail_light_material") {
               if (!carObject.tailLightMaterial) {
                  carObject.tailLightMaterial = object.material.clone ();
                  carObject.tailLightMaterial.emissiveIntensity = 0;
               }
               object.material = carObject.tailLightMaterial;
            }
            else if (object.material.name === "reversing_light_material") {
               if (!carObject.reversingLightMaterial) {
                  carObject.reversingLightMaterial = object.material.clone ();
                  carObject.reversingLightMaterial.emissiveIntensity = 0;
               }
               object.material = carObject.reversingLightMaterial;
            }
         }

         let setReceiveShadow = (object) => {
            if (object instanceof THREE.Mesh) {
               object.receiveShadow = true;
            }
            else {
               for (let i=0; i<object.children.length; i++) {
                  object.children[i].receiveShadow = true;
               }
            }
         };

         switch (object.name) {
            case "car":
               for (let i=0; i<object.children.length; i++) {
                  object.children[i].castShadow = true;
               }
               setReceiveShadow(object);
               break;
            case "bottom_side":
               object.castShadow = true;
               setReceiveShadow(object);
               break;
            case "front_light_left":
               if (carObject.hasSpotLights) {
                  const spotLight = new THREE.SpotLight (0xffffff, 3, 250, 0.75, 0.5, 2);
                  carObject.spotLightLeft = spotLight;
                  spotLight.target = new THREE.Object3D();
                  spotLight.target.position.set (0, 0, 75);
                  spotLight.target.updateMatrixWorld();
                  spotLight.visible = false;
                  object.add (spotLight.target);
                  object.add (spotLight);
               }
               object.receiveShadow = true;
               break;
            case "front_light_right":
               if (carObject.hasSpotLights) {
                  const spotLight = new THREE.SpotLight (0xffffff, 3, 250, 0.75, 0.5, 2);
                  carObject.spotLightRight = spotLight;
                  spotLight.target = new THREE.Object3D();
                  spotLight.target.position.set (0, 0, 75);
                  spotLight.target.updateMatrixWorld();
                  spotLight.visible = false;
                  object.add (spotLight.target);
                  object.add (spotLight);
               }
               object.receiveShadow = true;
               break;
            case "front_wheel_left":
               carObject.frontWheelLeft = object;
               object.castShadow = true;
               object.receiveShadow = true;
               break;
            case "front_wheel_right":
               carObject.frontWheelRight = object;
               object.castShadow = true;
               object.receiveShadow = true;
               break;
            case "rear_wheel_left":
               carObject.rearWheelLeft = object;
               object.castShadow = true;
               object.receiveShadow = true;
               break;
            case "rear_wheel_right":
               carObject.rearWheelRight = object;
               object.castShadow = true;
               object.receiveShadow = true;
               break;
            case "speedometer_pointer":
               carObject.speedometerPointer = object;
               carObject.speedometerPointerStartRotationZ = object.rotation.z;
               break;
            case "tachometer_pointer":
               carObject.tachometerPointer = object;
               carObject.tachometerPointerStartRotationZ = object.rotation.z;
               break;
            case "steering_wheel":
               carObject.steeringWheel = object;
               break;
            case "door_left":
            case "door_right":
               for (let i=0; i<object.children.length; i++) {
                  object.children[i].castShadow = true;
               }
            case "rear_lights_left":
            case "rear_lights_right":
            case "front_seat_left":
            case "front_seat_right":
            case "rear_seat":
               setReceiveShadow(object);
               break;
            default:
               carObjects3d.push (object);
         }

         if (object.name.startsWith ("Camera") && object.name.endsWith ("Orientation")) {
            object.far = 4500;
            object.updateProjectionMatrix();
            carObject.cameras.push (object);
         }
         else if (object.name.startsWith ("boundingbox")) {
            carObject.boundingBoxes.push (object);
         }
      });

      this.tailLightMaterial.emissiveIntensity = 0;
      this.brakingLightMaterial.emissiveIntensity = 0;
      this.reversingLightMaterial.emissiveIntensity = 0;

      obj.position.y = 0.485-1.25-this.centerOfMass.y;
      obj.remove (...carObject.boundingBoxes);
      this.add (obj);
   }

   disposeObjects () {
      this.engineSoundGenerator.stop ();
   }

   /*
    * Sets whether the car is controlled by the user.
    * The second parameter is used to specify
    * whether the camera needs to be updated
    * when setting to active.
    * When the "active" paramater is false,
    * the handbrake is also set.
    */
   setActive (active, updateCamera=true) {
      if (active) {
         if (updateCamera) {
            this.updateCameraBehindVehicle = true;
            this.cameraIndex = 0;
            this.setCameraCallback ();
            if (this.statusBarText) {
               setStatusBar (true, this.statusBarText);
            }
         }

         let gainNode = this.engineSoundGenerator.gain;
         gainNode.gain.value = 0.5;
         this.updateGainValues ();
         this.engineSoundGenerator.play();
         this.engine.start ();
      }
      else {
         this.throttle = 0;
         this.arrowUp = false;
         this.arrowDown = false;
         this.arrowLeft = false;
         this.arrowRight = false;
         this.reverseGear = false;
         if (this.hasSpotLights) {
            this.spotLightLeft.visible = false;
            this.spotLightRight.visible = false;
            this.frontLightsMaterial.emissiveIntensity = 0;
         }
         this.brakingLightMaterial.emissiveIntensity = 0;
         this.tailLightMaterial.emissiveIntensity = 0;
         this.reversingLightMaterial.emissiveIntensity = 0;
         this.raycastVehicle.applyEngineForce (0.0, this.FRONT_LEFT_WHEEL);
         this.raycastVehicle.applyEngineForce (0.0, this.FRONT_RIGHT_WHEEL);
         this.raycastVehicle.setBrake(50, this.BACK_LEFT_WHEEL);
         this.raycastVehicle.setBrake(50, this.BACK_RIGHT_WHEEL);
         if (this.wheelSpinSimulation) {
            // The wheel spin simulation applies the forces transmitted
            // by the tires to all four wheels as engine forces and
            // disables the brakes of the raycast vehicle while the car
            // is driven. Without clearing them here, the forces of the
            // last frame would keep pushing the parked car, so that
            // the handbrake could not hold it.
            for (let i=0; i<4; i++) {
               this.raycastVehicle.applyEngineForce (0.0, i);
               this.raycastVehicle.setBrake (50, i);
               this.wheelAngularVelocity[i] = 0;
               this.wheelRevsPerSecond[i] = 0;
               this.wheelGroundForce[i] = 0;
            }
         }
         this.brakesTorque = 0;

         this.areLightsOn = false;
         this.areBrakingLightsOn = false;
         this.isReverseGearLightOn = false;
         this.tailLightMaterial.emissiveIntensity = 0;
         this.brakingLightMaterial.emissiveIntensity = 0;
         this.reversingLightMaterial.emissiveIntensity = 0;

         this.engineSoundGenerator.stop ();
         this.engine.starting = false;
         this.engine.started = false;
      }
   }

   setToggleLightsCallback (toggleLightsCallback) {
      this.toggleLightsCallback = toggleLightsCallback;
   }

   setToggleBrakingLightsCallback (toggleBrakingLightsCallback) {
      this.toggleBrakingLightsCallback = toggleBrakingLightsCallback;
   }

   setToggleReverseGearLightCallback (toggleReverseGearLightCallback) {
      this.toggleReverseGearLightCallback = toggleReverseGearLightCallback;
   }

   keyDown (event) {
      this.keyDownString(event.key);
   }

   keyDownString (key) {
      switch (key) {
         case "ArrowUp":
            this.arrowUp = true;
            break;
         case "ArrowDown":
            if (!this.arrowDown) {
               this.toggleBrakingLights();
            }
            this.arrowDown = true;
            break;
         case "ArrowLeft":
            this.arrowLeft = true;
            break;
         case "ArrowRight":
            this.arrowRight = true;
            break;
         case "r":
            if (!this.reverseGear) {
               this.throttle = 0;
               this.reverseGear = true;
               this.toggleReverseGearLight ();
            }
            break;
      }
   }

   keyUp (event) {
      this.keyUpString(event.key);
   }

   keyUpString (key) {
      switch (key) {
         case "ArrowUp":
            this.arrowUp = false;
            break;
         case "ArrowDown":
            this.toggleBrakingLights();
            this.arrowDown = false;
            break;
         case "ArrowLeft":
            this.arrowLeft = false;
            break;
         case "ArrowRight":
            this.arrowRight = false;
            break;
         case "c":
            this.cameraIndex++;
            if (this.cameraIndex > this.cameras.length) {
               this.cameraIndex = 0;
            }
            this.updateGainValues ();
            if (this.cameraIndex == 0) {
               this.updateCameraBehindVehicle = true;
               this.setCameraCallback ();
            }
            else {
               this.updateCameraBehindVehicle = false;
               this.cameras[0].position.y = -0.1;
               this.setCameraCallback (this.cameras[this.cameraIndex-1]);
            }
            break;
         case "l":
            this.toggleLights ();
            break;
         case "r":
            this.throttle = 0;
            this.toggleReverseGearLight ();
            this.reverseGear = false;
            break;
         case "s":
            this.resetTransform ();
            break;
      }
   }

   /*
    * Updates the gain values of the engine sound generator depending
    * on the current camera.
    */
   updateGainValues () {
      if (this.cameraIndex === 0) {
               this.gainIntake.value = 1.0;
               this.gainEngineBlockVibrations.value = 1.0;
               this.gainOutlet.value = 1.0;
      }
      else {
               this.gainIntake.value = 0.1;
               this.gainEngineBlockVibrations.value = 1.0;
               this.gainOutlet.value = 0.05;
      }
   }

   toggleLights () {

      if (this.toggleLightsCallback) {
         this.toggleLightsCallback(this.index);
      }

      if (!this.areLightsOn) {
         this.tailLightMaterial.emissiveIntensity = 0.5;
         this.brakingLightMaterial.emissiveIntensity += 0.5;
      }
      else {
         this.tailLightMaterial.emissiveIntensity = 0;
         this.brakingLightMaterial.emissiveIntensity -= 0.5;
      }
      this.areLightsOn = !this.areLightsOn;

      if (this.hasSpotLights) {
         this.spotLightLeft.visible = this.areLightsOn;
         this.spotLightRight.visible = this.areLightsOn;
         this.frontLightsMaterial.emissiveIntensity = this.areLightsOn ? 1 : 0;
      }
   }

   toggleBrakingLights () {

      if (this.toggleBrakingLightsCallback) {
         this.toggleBrakingLightsCallback(this.index);
      }

      if (!this.areBrakingLightsOn) {
         this.brakingLightMaterial.emissiveIntensity += 0.5;
      }
      else {
         this.brakingLightMaterial.emissiveIntensity -= 0.5;
      }
      this.areBrakingLightsOn = !this.areBrakingLightsOn;
   }

   toggleReverseGearLight () {

      if (this.toggleReverseGearLightCallback) {
         this.toggleReverseGearLightCallback(this.index);
      }

      if (!this.isReverseGearLightOn) {
         this.reversingLightMaterial.emissiveIntensity = 1;
      }
      else {
         this.reversingLightMaterial.emissiveIntensity = 0;
      }
      this.isReverseGearLightOn = !this.isReverseGearLightOn;
   }

   addWheel (vehicleScene, vehicle, tuning, x, y, z, radius, width, index, isFrontWheel, wheel) {
      var connectionPointCS0 = new Ammo.btVector3 (x, y, z);
      var wheelDirectionCS0 = new Ammo.btVector3 (0, -1, 0);
      var wheelAxleCS = new Ammo.btVector3 (-1, 0, 0);
      var wheelInfo = vehicle.addWheel (connectionPointCS0,
                                        wheelDirectionCS0,
                                        wheelAxleCS,
                                        this.suspensionRestLength,
                                        radius,
                                        tuning,
                                        isFrontWheel);

      if (!wheel) {
         var wheelGeometry = new THREE.CylinderBufferGeometry (radius, radius, width, 32);
         wheelGeometry.rotateZ (Math.PI/2);
         wheel = new THREE.Mesh (wheelGeometry, new THREE.MeshPhongMaterial({color: 0x000000}));
         wheel.position.x = x;
         wheel.position.y = y;
         wheel.position.z = z;
      }

      wheelInfo.set_m_maxSuspensionForce(this.mass*9.81);
      wheelInfo.set_m_maxSuspensionTravelCm(75);
      wheelInfo.set_m_suspensionStiffness(this.suspensionStiffness);
      wheelInfo.set_m_wheelsDampingCompression(this.suspensionDampingCompression);
      wheelInfo.set_m_wheelsDampingRelaxation(this.suspensionDampingRelaxation);
      wheelInfo.set_m_frictionSlip(this.friction);
      wheelInfo.set_m_rollInfluence(this.rollInfluence);

      this.wheels.push (wheel);
      scene.add (wheel);
   }

   resetTransform () {
      this.game.physicsWorld.removeAction (this.raycastVehicle);
      this.game.physicsWorld.removeRigidBody (this.rigidBody);
      let transform = this.rigidBody.getWorldTransform()
      transform.getOrigin().setValue(this.lastPositionOnGround.x, this.lastPositionOnGround.y+1, this.lastPositionOnGround.z);
      this.rotation.copy (this.lastRotationOnGround);
      let quaternion = this.quaternion;
      Ammo.destroy (transform.getRotation());
      transform.setRotation(new Ammo.btQuaternion (quaternion.x, quaternion.y, quaternion.z, quaternion.w));
      this.rigidBody.getLinearVelocity().setValue (0, 0, 0);
      this.rigidBody.getAngularVelocity().setValue (0, 0, 0);
      this.rigidBody.setWorldTransform (transform);
      this.game.physicsWorld.addRigidBody (this.rigidBody, DefaultFilter | RigidBodyFilter, AllFilter);
      this.game.physicsWorld.addAction (this.raycastVehicle);
      for (let i=0; i<4; i++) {
         this.wheelAngularVelocity[i] = 0;
         this.wheelRevsPerSecond[i] = 0;
         this.wheelGroundForce[i] = 0;
      }
      this.engineSoundGenerator.reset();
   }

   /*
    * Resets the car's position the last position
    * where all four wheels were on the ground
    * when some wheels are on the water.
    */
   handleWheelTouchObject (type) {
      if (type==="water") {
         this.resetTransform ();
         return true;
      }
      return false;
   }

   /*
    * Returns the velocity of the point "position" (given in world space)
    * of the rigid body in the local coordinate system of the car.
    * The velocity of a point of a rigid body is the sum of the
    * linear velocity and the tangential velocity caused by the rotation:
    * v = v_linear+omega x r
    */
   getLocalVelocity (velocity, angularVelocity, position) {
      this._position.copy (position);
      this._position.sub (this.position);
      let localVelocity = this._localVelocity;
      localVelocity.copy (angularVelocity)
                   .cross (this._position)
                   .add (velocity);
      let length = localVelocity.length ();
      localVelocity.transformDirection (this._matrix4d.copy(this.matrixWorld).invert());
      localVelocity.multiplyScalar (length);
      return localVelocity;
   }

   /*
    * Returns the speed of the ground below the wheel in the rolling
    * direction of the wheel in m/s.
    * The speed is the component of the velocity of the wheel's
    * hard point in the direction in which the wheel is rolling. When
    * the car is steering, the direction of the front wheels is
    * rotated by the steering angle around the y-axis of the car.
    */
   _getWheelGroundSpeed (wheelIndex) {
      let raycastInfo = this.raycastVehicle.getWheelInfo(wheelIndex)
                                           .get_m_raycastInfo();
      let wheelPosition = raycastInfo.get_m_hardPointWS();
      let linearVelocity = this.rigidBody.getLinearVelocity ();
      this.velocity.set (linearVelocity.x(), linearVelocity.y(), linearVelocity.z());
      let angularVelocity = this.rigidBody.getAngularVelocity ();
      this.angularVelocity.set (angularVelocity.x(), angularVelocity.y(), angularVelocity.z());
      this._position.set (wheelPosition.x(), wheelPosition.y(), wheelPosition.z());

      let steering = this.raycastVehicle.getWheelInfo(wheelIndex).get_m_steering();

      let localVelocity = this.getLocalVelocity (this.velocity, this.angularVelocity, this._position);
      return Math.cos(steering)*localVelocity.z+
             Math.sin(steering)*localVelocity.x;
   }

   /*
    * Simulates the rotation of each wheel with its moment of inertia:
    * the engine and the brakes apply torques to the wheels and the
    * contact with the ground pulls the speed of the wheel towards the
    * speed of the ground depending on the friction of the surface.
    * Therefore, the wheels can spin freely in the air, they can be
    * stopped by the brakes and they slip on slippery surfaces like
    * grass. The rotation of the wheel meshes follows the simulated
    * angular velocities.
    */
   _updateWheelSpin (interval) {
      if (interval<=0) {
         return;
      }
      let maximumAngularVelocity = 300/3.6/this.wheelRadius;
      // "axleTorque" is only set by the engine after its first
      // update, so it is replaced by zero as long as it is not
      // available. Otherwise the angular velocities of the wheels
      // would become NaN, which would spread to the engine sound
      // and to the rigid body of the car.
      let axleTorque = this.engine.axleTorque;
      if (!isFinite (axleTorque)) {
         axleTorque = 0;
      }
      // normal load of each wheel, approximated as a quarter of
      // the weight of the car
      let wheelLoad = 0.25*this.mass*9.81;
      // slip speed in m/s at which a tire reaches its maximum force
      let saturationSlipSpeed = 2.0;
      // Converts the "frictionSlip" value of a wheel into a friction
      // coefficient: the value 5 of the tarmac corresponds to
      // mu = 1.4, so that a gripping tire on tarmac can transmit
      // slightly more force than the maximum force of the engine
      // while the more slippery surfaces let the wheels spin.
      let frictionCoefficientFactor = 0.28;
      // the traction control and the anti-lock braking system keep
      // the slip of the wheels inside this band around the speed of
      // the ground, where the tires transmit their maximum force
      let slipLimitOmega = saturationSlipSpeed/this.wheelRadius;
      for (let i=0; i<4; i++) {
         let isFrontWheel = i===this.FRONT_LEFT_WHEEL || i===this.FRONT_RIGHT_WHEEL;
         let omega = this.wheelAngularVelocity[i];
         if (!isFinite (omega)) {
            omega = 0;
         }

         let wheelInfo = this.raycastVehicle.getWheelInfo (i);
         let isInContact = wheelInfo.get_m_raycastInfo ().get_m_isInContact ();
         let groundOmega = 0;
         let maximumForce = 0;
         let stiffness = 0;
         let b = 0;
         if (isInContact) {
            groundOmega = this._getWheelGroundSpeed (i)/this.wheelRadius;
            let friction = wheelInfo.get_m_frictionSlip ();
            maximumForce = frictionCoefficientFactor*friction*wheelLoad;
            stiffness = maximumForce/saturationSlipSpeed;
            b = stiffness*this.wheelRadius*interval/this.wheelInertia;
         }
         // The tire model below relaxes the rotation of the wheel
         // towards the speed of the ground by the factor 1+b*r, so
         // the traction control and the anti-lock braking system
         // have to allow this factor more slip for the wheel to end
         // up at the saturation slip, where the tire transmits its
         // maximum force, after the relaxation.
         let allowedSlipOmega = slipLimitOmega*(1+b*this.wheelRadius);

         // The engine drives the front wheels. The torque is limited
         // consistently with the force applied to the car, which can
         // be limited with the parameter "maxEngineForce".
         if (isFrontWheel) {
            let driveTorque = 0.5*axleTorque;
            let maximumDriveTorque = this.maxEngineForce*this.wheelRadius;
            if (driveTorque>maximumDriveTorque) {
               driveTorque = maximumDriveTorque;
            }
            else if (driveTorque<-maximumDriveTorque) {
               driveTorque = -maximumDriveTorque;
            }
            omega += driveTorque/this.wheelInertia*interval;

            // Traction control: the driven wheels are not allowed
            // to spin faster than the speed at which the tire
            // reaches its maximum force, so the engine cannot waste
            // its power by spinning the wheels on slippery surfaces.
            if (this.tractionControl && isInContact) {
               if (driveTorque>0 && omega>groundOmega+allowedSlipOmega) {
                  omega = groundOmega+allowedSlipOmega;
               }
               else if (driveTorque<0 && omega<groundOmega-allowedSlipOmega) {
                  omega = groundOmega-allowedSlipOmega;
               }
            }
         }

         // the brakes decelerate the rotation of the wheels and can
         // lock them completely, also in the air
         let brakeTorque = (isFrontWheel ? 20 : 5)*this.brakeTorqueFactor*this.brakesTorque;
         let brakeDeltaOmega = brakeTorque/this.wheelInertia*interval;
         if (Math.abs (omega)<=brakeDeltaOmega) {
            omega = 0;
         }
         else {
            omega -= Math.sign (omega)*brakeDeltaOmega;
         }

         // Anti-lock braking system: while the car is faster than
         // the saturation slip speed, the brakes cannot slow a
         // wheel down further than the slip at which the tire
         // brakes with its maximum force, so the wheels keep
         // rotating. Below that speed the system releases and the
         // wheels can lock, so that the car can come to a full stop.
         if (this.antiLockBrakes && isInContact && this.brakesTorque>0) {
            if (groundOmega>slipLimitOmega && omega<groundOmega-allowedSlipOmega) {
               omega = groundOmega-allowedSlipOmega;
            }
            else if (groundOmega<-slipLimitOmega && omega>groundOmega+allowedSlipOmega) {
               omega = groundOmega+allowedSlipOmega;
            }
         }

         // Tire model: below the saturation slip speed the force
         // transmitted between the tire and the ground grows
         // linearly with the slip speed, above it the tire slides
         // and the force is limited by the grip of the surface. A
         // wheel spinning faster than the ground pushes the car
         // forwards, a braked wheel slows the car down. The torque
         // of the same force acts back on the rotation of the
         // wheel, therefore a gripping wheel follows the speed of
         // the ground almost immediately while it can spin or lock
         // on slippery surfaces.
         let groundForce = 0;
         if (isInContact) {
            let groundSpeed = groundOmega*this.wheelRadius;
            // The linear region is solved implicitly, because the
            // stiffness of a gripping tire is much too high for an
            // explicit integration of the rotation of the wheel.
            let omegaImplicit = (omega+b*groundSpeed)/(1+b*this.wheelRadius);
            groundForce = stiffness*(omegaImplicit*this.wheelRadius-groundSpeed);
            if (Math.abs (groundForce)<=maximumForce) {
               omega = omegaImplicit;
            }
            else {
               // The tire slides with a constant friction force,
               // which must not push the rotation of the wheel past
               // the speed of the ground within one step.
               groundForce = Math.sign (groundForce)*maximumForce;
               let slipSpeed = omega*this.wheelRadius-groundSpeed;
               omega -= groundForce*this.wheelRadius/this.wheelInertia*interval;
               if ((omega*this.wheelRadius-groundSpeed)*slipSpeed<0) {
                  omega = groundSpeed/this.wheelRadius;
               }
            }
         }
         this.wheelGroundForce[i] = groundForce;

         if (!isFinite (omega)) {
            omega = 0;
         }
         if (omega>maximumAngularVelocity) {
            omega = maximumAngularVelocity;
         }
         else if (omega<-maximumAngularVelocity) {
            omega = -maximumAngularVelocity;
         }

         this.wheelAngularVelocity[i] = omega;
         this.wheelRevsPerSecond[i] = omega/(2*Math.PI);

         // the meshes of the wheels rotate with the simulated
         // angular velocity
         if (!isFinite (this.wheelRotationAngle[i])) {
            this.wheelRotationAngle[i] = 0;
         }
         this.wheelRotationAngle[i] += omega*interval;
         wheelInfo.set_m_rotation (this.wheelRotationAngle[i]);
         wheelInfo.set_m_deltaRotation (0);
      }
   }

   /*
    * returns revs_per_second*radius*2*pi of the corresponding wheel
    */
   getWheelSpeed(wheelIndex) {
      let raycastInfo = this.raycastVehicle.getWheelInfo(wheelIndex)
                                           .get_m_raycastInfo();
      if (!raycastInfo.get_m_isInContact()) {
         return this.wheelRevsPerSecond[wheelIndex]*2*Math.PI*this.wheelRadius;
      }

      // The speed of the car in its local z-direction, computed like
      // in the original car without the wheel spin simulation:
      // "getLocalVelocity" cannot be used here anymore, because it
      // now also includes the tangential velocity of the passed point
      // for the wheel spin simulation.
      let linearVelocity = this.rigidBody.getLinearVelocity ();
      this.velocity.set (linearVelocity.x(), linearVelocity.y(), linearVelocity.z());
      let localVelocity = this._localVelocity;
      localVelocity.copy (this.velocity);
      let length = this.velocity.length ();
      localVelocity.transformDirection (this._matrix4d.copy(this.matrixWorld).invert());
      localVelocity.multiplyScalar (length);
      let speed = localVelocity.z;
      this.wheelRevsPerSecond[wheelIndex]= speed/(2*Math.PI*this.wheelRadius);
      return speed;
   }

   /*
    * Updates the ghost object used for detecting,
    * when a car is next to a pilot.
    * The position of the car is reset, when
    * the angular velocity is too high.
    * When the "active" parameter is true
    * also the value of the steering wheel,
    * the throttle and the brakes are updated
    * depending on the user input.
    */
   animate (interval, fixedTimeStep, steps, active) {

      let angularVelocity = this.rigidBody.getAngularVelocity();
      if (Math.abs(angularVelocity.x())>10 ||
          Math.abs(angularVelocity.z())>10) {
         this.resetTransform ();
      }

      this._updateGhostObjectSphere ();
      if (!active) {
         return;
      }
      this.steeringWheel.rotation.z = -this.steering/this.max_steering*this.steering_wheel_rotations*2*Math.PI;
      let currentInterval = steps*fixedTimeStep;
      let leftWheelSpeed, rightWheelSpeed;
      if (this.wheelSpinSimulation) {
         this._updateWheelSpin (currentInterval);
         leftWheelSpeed = this.wheelRevsPerSecond[this.FRONT_LEFT_WHEEL]*2*Math.PI*this.wheelRadius;
         rightWheelSpeed = this.wheelRevsPerSecond[this.FRONT_RIGHT_WHEEL]*2*Math.PI*this.wheelRadius;
      }
      else {
         leftWheelSpeed = this.getWheelSpeed(this.FRONT_LEFT_WHEEL);
         rightWheelSpeed = this.getWheelSpeed(this.FRONT_RIGHT_WHEEL);
      }
      let speedMetersPerSecond = 0.5*(leftWheelSpeed+rightWheelSpeed);
      let speed = speedMetersPerSecond*3.6;
      this.speedometerPointer.rotation.z = this.speedometerPointerStartRotationZ+Math.abs(Math.min(speed, 240))/35/10*2*Math.PI;

      let wheelsRevPerSecond = 0.5*(this.wheelRevsPerSecond[this.FRONT_LEFT_WHEEL]+this.wheelRevsPerSecond[this.FRONT_RIGHT_WHEEL]);

      if (this.arrowUp) {
         this.brakesTorque = 0;
         this.throttle += 0.2*interval;
         this.throttle = this.maxThrottle;
      }
      else {
         this.throttle -= 0.2*interval;
         if (this.throttle < 0)  {
            this.throttle = 0;
         }
      }

      if (this.throttle > this.maxThrottle)  {
         this.throttle = this.maxThrottle;
      }

      if (speed>230) {
         this.throttle = 0;
      }

      this.engine.throttle = this.throttle;
      this.engine.update (interval, 60*wheelsRevPerSecond, this.arrowUp, this.reverseGear);
      let rpm = this.engine.rpm;
      this.rpmParam.value = rpm;
      this.tachometerPointer.rotation.z = this.tachometerPointerStartRotationZ+Math.min(rpm, 7500)*0.0001*2*Math.PI;

      if (this.arrowDown) {
         this.throttle = 0;
         this.brakesTorque += 1000*interval;
         // Only the wheel spin simulation works with the unclamped
         // brakes torque, whose anti-lock braking system limits the
         // braking force. The simple model applies the torque
         // directly to the chassis, so it needs the clamped torque,
         // otherwise the car brakes too much.
         if (!this.wheelSpinSimulation && this.brakesTorque > this.maxBrakeTorque)  {
            this.brakesTorque = this.maxBrakeTorque;
         }
      }
      else {
         this.brakesTorque -= 2000*interval;
         if (this.brakesTorque < 0)  {
            this.brakesTorque = 0;
         }
      }

      if (this.wheelSpinSimulation) {
         // The engine and the brakes act on the rotation of the
         // wheels in "_updateWheelSpin". Only the force transmitted
         // by the contact of each tire with the ground is applied
         // to the chassis, applying the engine force and the brake
         // torques here as well would apply them a second time.
         // The force of the tire model is proportional to the slip
         // speed, so it alone can only slow the car down
         // asymptotically and the braking car would creep instead of
         // coming to a standstill. Therefore, while the brakes hold a
         // wheel locked, the brake of the raycast vehicle is set as
         // well, which stops the chassis completely and holds the
         // car on slopes. At higher speeds the anti-lock braking
         // system keeps the wheels turning, so the braking force
         // is not applied twice.
         for (let i=0; i<4; i++) {
            this.raycastVehicle.applyEngineForce (this.wheelGroundForce[i], i);
            let wheelLockedByBrakes = this.brakesTorque>0 && this.wheelAngularVelocity[i]===0;
            this.raycastVehicle.setBrake (wheelLockedByBrakes ? 50 : 0, i);
         }
      }
      else {
         let engineTorqueWheel = 0.5*this.engine.axleTorque;
         if (!isFinite (engineTorqueWheel)) {
            // the axle torque is only available after the first update
            // of the engine
            engineTorqueWheel = 0;
         }
         let brakesTorque;
         if (speed >= 0) {
            brakesTorque = this.brakeTorqueFactor*20*this.brakesTorque;
         }
         else {
            brakesTorque = -this.brakeTorqueFactor*20*this.brakesTorque;
         }
         let engineForceWheel = (engineTorqueWheel-brakesTorque)/this.wheelRadius;
         // the force of the engine can be limited with the parameter
         // "maxEngineForce" of the constructor
         if (engineForceWheel>this.maxEngineForce) {
            engineForceWheel = this.maxEngineForce;
         }
         else if (engineForceWheel<-this.maxEngineForce) {
            engineForceWheel = -this.maxEngineForce;
         }
         this.raycastVehicle.applyEngineForce (engineForceWheel, this.FRONT_LEFT_WHEEL);
         this.raycastVehicle.applyEngineForce (engineForceWheel, this.FRONT_RIGHT_WHEEL);

//         this.raycastVehicle.setBrake(this.brakesTorque, this.FRONT_LEFT_WHEEL);
//         this.raycastVehicle.setBrake(this.brakesTorque, this.FRONT_RIGHT_WHEEL);
         this.raycastVehicle.setBrake(0.25*this.brakeTorqueFactor*this.brakesTorque, this.BACK_LEFT_WHEEL);
         this.raycastVehicle.setBrake(0.25*this.brakeTorqueFactor*this.brakesTorque, this.BACK_RIGHT_WHEEL);
      }

      if (this.arrowLeft) {
         this.steering += (0.1+Math.abs(this.steering))*interval;
         if (this.steering > this.max_steering) {
            this.steering = this.max_steering;
         }
      }
      if (this.arrowRight) {
         this.steering -= (0.1+Math.abs(this.steering))*interval;
         if (this.steering < -this.max_steering) {
            this.steering = -this.max_steering;
         }
      }
      if (!this.arrowRight && !this.arrowLeft) {
         if (this.steering < 0) {
            this.steering += (0.1+Math.abs(this.steering))*interval;
            if (this.steering>0) {
               this.steering = 0;
            }
         }
         else if (this.steering > 0) {
            this.steering -= (0.1+Math.abs(this.steering))*interval;
            if (this.steering<0) {
               this.steering = 0;
            }
         }
      }

      this.raycastVehicle.setSteeringValue(this.steering, this.FRONT_LEFT_WHEEL);
      this.raycastVehicle.setSteeringValue(this.steering, this.FRONT_RIGHT_WHEEL);
   }
}

Car.gltfCar = null;

export default Car;