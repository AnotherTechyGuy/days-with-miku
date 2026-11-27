import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';

const canvas = document.querySelector('canvas');
const status = document.querySelector('[role=status]');
const play = document.querySelector('#play');
const size = document.querySelector('#size');
const reset = document.querySelector('#reset');
const time = document.querySelector('#time');
const readout = document.querySelector('output');

async function start() {
  const renderer = new T.WebGLRenderer({canvas, antialias:true, alpha:true});
  renderer.setClearColor(0, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, .001, 4);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minZoom = .35;
  controls.maxZoom = 4;
  const asset = await new GLTFLoader().loadAsync('/assets/fufu-idle.glb');
  const rig = asset.scene.getObjectByName('Fufu_Idle');
  const surface = asset.scene.getObjectByName('Fufu_Surface');
  const [clip] = asset.animations;
  if (!rig || !surface?.isSkinnedMesh || !clip) throw new Error('玩偶蒙皮或待机动作缺失');
  surface.castShadow = true;
  scene.add(asset.scene);
  asset.scene.updateMatrixWorld(true);
  const bounds = new T.Box3().setFromObject(surface, true);
  const center = bounds.getCenter(new T.Vector3());
  const extent = bounds.getSize(new T.Vector3());
  const roomView = new T.Vector3().fromArray(rig.userData.roomView).normalize();
  const roomUp = new T.Vector3(0,1,0).addScaledVector(roomView,-roomView.y).normalize();
  let low = Infinity, high = -Infinity;
  const pos = new T.Vector3();
  for (let i=0; i<surface.geometry.attributes.position.count; i++) {
    surface.getVertexPosition(i, pos).applyMatrix4(surface.matrixWorld);
    const y = pos.dot(roomUp);
    low = Math.min(low,y); high = Math.max(high,y);
  }
  const silhouetteHeight = high - low;
  const floor = new T.Mesh(new T.PlaneGeometry(3,3), new T.ShadowMaterial({opacity:.24, depthWrite:false}));
  floor.rotation.x = -Math.PI/2;
  floor.position.y = bounds.min.y-.0002;
  floor.receiveShadow = true;
  const lamp = new T.DirectionalLight(0xffffff,1);
  lamp.position.copy(center).add(new T.Vector3(-.15,.48,.18));
  lamp.target.position.copy(center);
  lamp.castShadow = true;
  Object.assign(lamp.shadow.camera,{left:-.21,right:.21,top:.19,bottom:-.19,near:.08,far:.95});
  lamp.shadow.camera.updateProjectionMatrix();
  lamp.shadow.mapSize.set(512,512);
  lamp.shadow.bias = -.00015;
  scene.add(floor,lamp,lamp.target);

  const mixer = new T.AnimationMixer(asset.scene);
  mixer.clipAction(clip).play();
  time.max = clip.duration;
  let playing = true, roomSize = false, dirty = true, previous;
  controls.addEventListener('change',()=>{dirty=true;});
  function frameView() {
    const width=canvas.clientWidth, height=canvas.clientHeight;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));
    renderer.setSize(width,height,false);
    const aspect = width/height;
    const roomPixels = rig.userData.roomHeightFraction*Math.min(innerHeight,innerWidth*9/16);
    const span = roomSize ? silhouetteHeight*height/roomPixels
      : Math.max(silhouetteHeight/.67,extent.x/(aspect*.8));
    camera.top=span/2; camera.bottom=-span/2;
    camera.right=span*aspect/2; camera.left=-camera.right;
    camera.updateProjectionMatrix(); dirty=true;
  }
  function home() {
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(roomView,.68);
    camera.zoom=1; frameView(); controls.update();
  }
  home();
  new ResizeObserver(frameView).observe(canvas.parentElement);
  function displayTime(seconds) {
    time.value=seconds;
    readout.textContent=seconds.toFixed(1)+' / '+clip.duration.toFixed(1)+' s';
  }
  function setPlaying(value) {
    playing=value; previous=undefined; play.textContent=playing?'暂停':'继续';
  }
  play.onclick=()=>setPlaying(!playing);
  reset.onclick=home;
  size.onclick=()=>{
    roomSize=!roomSize;
    size.setAttribute('aria-pressed',String(roomSize));
    home();
  };
  time.oninput=()=>{
    setPlaying(false);
    const seconds=Number(time.value);
    mixer.setTime(seconds);
    displayTime(seconds); dirty=true;
  };
  document.addEventListener('visibilitychange',()=>{previous=undefined; dirty=true;});
  for(const control of [time,play,size,reset]) control.disabled=false;
  status.hidden=true;
  renderer.setAnimationLoop(now=>{
    if(document.hidden) return;
    if(playing && previous!==undefined) {
      mixer.update((now-previous)/1000);
      displayTime(mixer.time%clip.duration);
      dirty=true;
    }
    previous=now;
    if(dirty) {renderer.render(scene,camera); dirty=false;}
  });
}
start().catch(error=>{
  status.hidden=false; status.textContent='玩偶载入失败 · '+error.message;
  console.error(error);
});
