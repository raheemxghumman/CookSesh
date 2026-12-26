// The pot on the start screen. Bundled with three.js into web/vendor/home3d.js
// by scripts/prepare.js, and loaded as the global Home3D.
import * as THREE from 'three';
import { V, mix, hasLetter, makeTerminal, makeStage, makePot } from '../../shared/pot3d.js';

export function create(canvas, { calm = false } = {}) {
  const { renderer, scene, camera, fit } = makeStage(canvas, { alpha: true });
  renderer.setClearColor(0x000000, 0);
  const pot = makePot(makeTerminal());
  scene.add(pot.group);

  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
  const onMove = (e) => {
    const r = canvas.getBoundingClientRect();
    if (!r.width) return;
    pointer.x = Math.max(-1.5, Math.min(1.5, (e.clientX - r.left) / r.width * 2 - 1));
    pointer.y = Math.max(-1.5, Math.min(1.5, (e.clientY - r.top) / r.height * 2 - 1));
  };
  addEventListener('pointermove', onMove, { passive: true });

  let heat = 0; // 0 simmer, 1 full flame
  let heatNow = 0;
  let drop = 1; // the pot lands when the screen opens
  let running = false;
  let last = 0;
  const cam = V(0, 4.9, 9.7);
  const at = V(0, 1.55, 0);

  function frame(dt) {
    pointer.sx = mix(pointer.sx, pointer.x, 1 - Math.exp(-dt * 4));
    pointer.sy = mix(pointer.sy, pointer.y, 1 - Math.exp(-dt * 4));
    heatNow = mix(heatNow, heat, 1 - Math.exp(-dt * 5));
    pot.tick(dt, { boil: 0.7 + heatNow * 0.75, rising: drop > 0 ? 0 : 1, lean: pointer.sx * 0.22 - 0.12 });
    if (drop > 0) {
      const before = drop;
      drop = Math.max(0, drop - dt / 0.9);
      if (before > 0 && drop === 0) { pot.shake(); pot.poke(); }
    }
    pot.group.position.y = drop * drop * 8 + pot.lift;
    camera.position.set(cam.x + pointer.sx * 0.5, cam.y - pointer.sy * 0.35, cam.z);
    camera.lookAt(at);
    renderer.render(scene, camera);
  }
  function loop(now) {
    if (!running) return;
    requestAnimationFrame(loop);
    if (document.hidden || !fit()) { last = now; return; }
    frame(Math.min(0.05, (now - last) / 1000));
    last = now;
  }

  const ray = new THREE.Raycaster();
  canvas.addEventListener('pointerdown', (e) => {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    if (ray.intersectObject(pot.body).length) { pot.poke(); for (const c of '{/>}') pot.toss(c, V((Math.random() - 0.5) * 3, 5.5, 2)); }
  });
  canvas.addEventListener('webglcontextlost', () => { running = false; canvas.dispatchEvent(new Event('lost3d')); });

  return {
    // Runs only while the start screen is showing.
    start() {
      if (running) return;
      if (calm) { drop = 0; if (fit()) { pot.tick(1.2, { rising: 1, lean: -0.12 }); frame(0); } return; }
      running = true;
      requestAnimationFrame((n) => { last = n; loop(n); });
    },
    stop() { running = false; },
    land() { drop = 1; },
    // Up to ten letters of a name go into the soup.
    toss(text) {
      if (calm) return;
      [...String(text).toUpperCase()].filter(hasLetter).slice(0, 10).forEach((c, i) => setTimeout(() => pot.toss(c, V(-4.4 + Math.random() * 1.5, 2.2, 3.2)), i * 90));
    },
    heat(n) { heat = n; if (calm && fit()) frame(0); },
    poke() { if (!calm) pot.poke(); },
    shake() { if (!calm) pot.shake(); },
  };
}
