import './style.css';
import '@phosphor-icons/web/regular';

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Emulator } from './emulator.js';
import { saveROM, loadSavedROM } from './rom-store.js';

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// --- Scene ------------------------------------------------------------------

const canvas = document.querySelector('#three-canvas');
const stage = document.querySelector('#stage-canvas');
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 1000);
camera.position.set(0, 0, 60);

// Transparent so the page's own paper colour shows through in both themes.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

scene.add(new THREE.AmbientLight(0xffffff, 1.15));

const keyLight = new THREE.DirectionalLight(0xffffff, 1.6);
keyLight.position.set(-8, 14, 18);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xffffff, 0.55);
fillLight.position.set(14, -6, 10);
scene.add(fillLight);

// The rig carries the resting tilt and the parallax; the model stays untouched.
const rig = new THREE.Group();
rig.rotation.set(0.06, -0.05, -0.09);
scene.add(rig);

// --- Emulator screen --------------------------------------------------------

const emulator = new Emulator();
const screenTexture = new THREE.CanvasTexture(emulator.getCanvas());
screenTexture.minFilter = THREE.NearestFilter;
screenTexture.magFilter = THREE.NearestFilter;
screenTexture.flipY = false;

// --- Model ------------------------------------------------------------------

// Mesh name in the GLB -> the pad button it drives.
const BUTTON_MESHES = {
  'A-Button': 'a',
  'B-Button': 'b',
  'Start-Button': 'start',
  'Select-Button': 'select',
  'Cross': 'dpad'
};

let gameboy = null;
const pressables = [];        // { mesh, button, base }
const modelBox = new THREE.Box3(
  new THREE.Vector3(-10, -10, -10),
  new THREE.Vector3(10, 10, 10)
);
const RESTING_POSE = new THREE.Euler(0.06, -0.05, -0.09);
const stageVoid = document.querySelector('.stage__void');

new GLTFLoader().load('gameboy.glb', (gltf) => {
  gameboy = gltf.scene;
  rig.add(gameboy);

  let screenMeshes = 0;
  const meshNames = [];

  gameboy.traverse((child) => {
    if (!child.isMesh) return;
    meshNames.push(child.name);
    const name = child.name.toLowerCase();

    if (name.includes('screen') || name.includes('display') || name.includes('lcd')) {
      screenMeshes++;
      child.material = new THREE.MeshBasicMaterial({
        map: screenTexture,
        toneMapped: false,
        side: THREE.DoubleSide
      });
      return;
    }

    if (!child.material) return;
    child.material = child.material.clone();
    child.material.roughness = 0.52;
    child.material.metalness = 0.06;

    if (name.includes('glass') || name.includes('cover')) {
      child.material.transparent = true;
      child.material.opacity = 0.35;
    }

    if (child.name in BUTTON_MESHES) {
      pressables.push({
        mesh: child,
        button: BUTTON_MESHES[child.name],
        base: child.position.clone()
      });
    }
  });

  if (screenMeshes === 0) {
    console.warn('No mesh matched screen/display/lcd. Mesh names:', meshNames);
  }

  // Centre the model on the rig origin so rotation pivots through its middle.
  const box = new THREE.Box3().setFromObject(gameboy);
  const centre = box.getCenter(new THREE.Vector3());
  gameboy.position.sub(centre);
  modelBox.copy(box).translate(centre.negate());

  frameObject();
});

// Measure the console's actual silhouette in its resting pose and fit that.
// A bounding sphere is far too generous for an open clamshell: it covers the
// lid-to-base diagonal, which no viewing angle ever shows.
function silhouette() {
  const m = new THREE.Matrix4().makeRotationFromEuler(RESTING_POSE);
  const v = new THREE.Vector3();
  let halfW = 0;
  let halfH = 0;

  for (let i = 0; i < 8; i++) {
    v.set(
      i & 1 ? modelBox.max.x : modelBox.min.x,
      i & 2 ? modelBox.max.y : modelBox.min.y,
      i & 4 ? modelBox.max.z : modelBox.min.z
    ).applyMatrix4(m);
    halfW = Math.max(halfW, Math.abs(v.x));
    halfH = Math.max(halfH, Math.abs(v.y));
  }
  return { halfW, halfH };
}

// Horizontally the console only gets the middle column, so that it never
// crowds the copy; vertically it gets the whole stage.
function frameObject() {
  const narrow = stage.clientWidth < 1024;
  const { halfW, halfH } = silhouette();
  const tanY = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);

  const columnFraction = narrow || !stageVoid.clientWidth
    ? 1
    : stageVoid.clientWidth / stage.clientWidth;

  // Parallax swings the pose a little past its rest, so leave headroom.
  const distance = Math.max(
    halfH / (tanY * (narrow ? 0.76 : 0.86)),
    halfW / (tanY * camera.aspect * columnFraction * 0.90)
  );

  camera.position.z = distance;
  camera.lookAt(0, 0, 0);

  // Sit the console on the middle column's centre line, not the viewport's,
  // so the gaps either side of it read as even.
  if (narrow || !stageVoid.clientWidth) {
    rig.position.x = 0;
    return;
  }
  const voidRect = stageVoid.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  const columnCentre =
    (voidRect.left + voidRect.width / 2 - stageRect.left) / stageRect.width;
  const visibleWidth = 2 * distance * tanY * camera.aspect;
  rig.position.x = (columnCentre - 0.5) * visibleWidth;
}

// --- Sizing -----------------------------------------------------------------

function resize() {
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  if (!w || !h) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  frameObject();
}

new ResizeObserver(resize).observe(stage);
resize();

// --- Parallax ---------------------------------------------------------------

const pointer = new THREE.Vector2();     // -0.5..0.5 across the viewport
const rayPointer = new THREE.Vector2();  // -1..1 within the stage, for raycasting

window.addEventListener('pointermove', (e) => {
  pointer.x = e.clientX / window.innerWidth - 0.5;
  pointer.y = e.clientY / window.innerHeight - 0.5;

  const r = stage.getBoundingClientRect();
  rayPointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
  rayPointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
});

// --- Clickable hardware -----------------------------------------------------

const raycaster = new THREE.Raycaster();
let heldButton = null;

function pickButton() {
  if (!pressables.length) return null;
  raycaster.setFromCamera(rayPointer, camera);
  const hits = raycaster.intersectObjects(pressables.map((p) => p.mesh), false);
  if (!hits.length) return null;

  const hit = hits[0];
  const entry = pressables.find((p) => p.mesh === hit.object);
  if (entry.button !== 'dpad') return entry.button;

  // The d-pad is one mesh, so the direction comes from where it was hit.
  const local = entry.mesh.worldToLocal(hit.point.clone());
  if (Math.abs(local.x) > Math.abs(local.y)) return local.x > 0 ? 'right' : 'left';
  return local.y > 0 ? 'up' : 'down';
}

function releaseHeld() {
  if (!heldButton) return;
  emulator.controls.setVirtual(heldButton, false);
  heldButton = null;
}

stage.addEventListener('pointerdown', (e) => {
  const button = pickButton();
  if (!button) return;
  e.preventDefault();
  heldButton = button;
  emulator.controls.setVirtual(button, true);
  emulator.start();          // a click on the hardware counts as the start gesture
});

window.addEventListener('pointerup', releaseHeld);
window.addEventListener('blur', releaseHeld);

// Sink the physical button that matches whatever the pad currently reads.
const PRESS_DEPTH = 0.22;

function updateButtonMeshes() {
  const keys = emulator.controls.keys;
  for (const { mesh, button, base } of pressables) {
    const down = button === 'dpad'
      ? (keys.up || keys.down || keys.left || keys.right)
      : keys[button];
    const target = down ? base.z - PRESS_DEPTH : base.z;
    mesh.position.z += (target - mesh.position.z) * 0.35;
  }
}

// --- Legend feedback --------------------------------------------------------

// Each legend row lights up while its key is held, so the mapping is provable.
const legendRows = [...document.querySelectorAll('.keys li')];
const LEGEND_KEYS = [['up', 'down', 'left', 'right'], ['a'], ['b'], ['start']];

function updateLegend() {
  const keys = emulator.controls.keys;
  legendRows.forEach((row, i) => {
    const live = LEGEND_KEYS[i].some((k) => keys[k]);
    row.classList.toggle('is-live', live);
  });
}

// --- Cartridge --------------------------------------------------------------

const playBtn = document.querySelector('#play-btn');
const statusEl = document.querySelector('#status');
const fileInput = document.querySelector('#rom-input');

const setStatus = (t) => { statusEl.textContent = t || ''; };

function syncPlayButton() {
  if (emulator.state === 'NO_ROM') playBtn.textContent = 'Insert cartridge';
  else if (emulator.state === 'RUNNING') playBtn.textContent = 'Restart';
  else playBtn.textContent = 'Press start';
}

async function acceptROMFile(file) {
  if (!file) return;
  if (!/\.nes$/i.test(file.name)) {
    setStatus('Not a .nes file');
    return;
  }
  const name = file.name.replace(/\.nes$/i, '');
  const bytes = new Uint8Array(await file.arrayBuffer());

  if (emulator.loadROM(bytes, name)) {
    await saveROM(name, bytes);
    setStatus(`${name} inserted`);
  } else {
    setStatus('Could not read that cartridge');
  }
  syncPlayButton();
}

fileInput.addEventListener('change', (e) => acceptROMFile(e.target.files[0]));

playBtn.addEventListener('click', () => {
  if (emulator.state === 'NO_ROM') { fileInput.click(); return; }
  if (emulator.state === 'RUNNING') { emulator.reset(); setStatus('Restarted'); return; }
  emulator.start();
  setStatus('');
  syncPlayButton();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && emulator.state === 'READY') {
    emulator.start();
    setStatus('');
    syncPlayButton();
  }
});

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  document.body.classList.add('dragging');
});
window.addEventListener('dragleave', (e) => {
  if (e.relatedTarget === null) document.body.classList.remove('dragging');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('dragging');
  acceptROMFile(e.dataTransfer.files[0]);
});

loadSavedROM().then((saved) => {
  if (!saved || emulator.state !== 'NO_ROM') return;
  emulator.loadROM(saved.bytes, saved.name);
  setStatus(`${saved.name} still in the slot`);
  syncPlayButton();
});

// --- Sign in ----------------------------------------------------------------

const signinBtn = document.querySelector('#signin-btn');
let signedIn = false;

signinBtn.addEventListener('click', () => {
  signedIn = !signedIn;
  signinBtn.querySelector('span').textContent = signedIn ? 'Karman Singh' : 'Sign in';
});

// --- Loop -------------------------------------------------------------------

if (import.meta.env.DEV) {
  Object.assign(window, { emulator, scene, camera, rig, pressables });
}

let lastTime = performance.now();

function animate(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.1);
  lastTime = now;

  emulator.update(dt);
  emulator.draw();
  screenTexture.needsUpdate = true;

  if (gameboy) {
    if (!reduceMotion) {
      // Damped so the console leans toward the cursor instead of snapping.
      rig.rotation.y += (-0.05 + pointer.x * 0.42 - rig.rotation.y) * 0.045;
      rig.rotation.x += (0.06 + pointer.y * 0.26 - rig.rotation.x) * 0.045;
      rig.position.y = Math.sin(now * 0.0009) * 0.6;
    }
    updateButtonMeshes();
  }

  updateLegend();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

requestAnimationFrame(animate);
