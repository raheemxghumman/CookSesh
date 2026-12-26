// The website's 3D scene: the pot from shared/pot3d.js, plus what each section
// shows next to it. One stop per section; scrolling moves between stops.
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import * as THREE from 'three';
import { V, mix, ease, hasLetter, makeTerminal, makeStage, makePot } from '../../shared/pot3d.js';

// Background, camera, what it looks at, where the pot sits, and what else is on.
const STOPS = [
  { bg: '#ff5a1f', cam: V(0, 5.6, 9.2), at: V(0, 0.9, 0), pot: V(0.75, 0, 0), size: 0.8, steam: 1, phone: 1.5 },
  { bg: '#ffc331', cam: V(0, 3.2, 11), at: V(0, 1.6, 0), pot: V(3.2, -5.5, -3), size: 0.8, steam: 1, screens: 1 },
  { bg: '#ff7a66', cam: V(0, 3.4, 9.4), at: V(0, 1.1, 0), pot: V(-2.7, 0.1, 0), size: 0.88, steam: 1, phone: 0.9 },
  { bg: '#8fd3a6', cam: V(0, 4.4, 11), at: V(0, 1.5, 0), pot: V(3.6, -0.6, 0), size: 1, steam: 0.55, phone: -1.1 },
  { bg: '#241640', cam: V(0, 2.8, 11), at: V(0, 1.6, 0), pot: V(-7.5, -6, -4), size: 1, steam: 0, show: 1 },
  { bg: '#8fb8ff', cam: V(0, 2.8, 11), at: V(0, 1.6, 0), pot: V(7.5, -6, -4), size: 1, steam: 0, lock: 1 },
  { bg: '#fff4e2', cam: V(0, 3.6, 11), at: V(0, 1.6, 0), pot: V(0, -7.5, -2), size: 1, steam: 0 },
  { bg: '#ff5a1f', cam: V(0, 5.2, 10.5), at: V(0, 2.5, 0), pot: V(0, -0.75, 0), size: 0.95, steam: 0, phone: -2.4 },
].map((s) => ({ screens: 0, show: 0, lock: 0, phone: 0, ...s, bg: new THREE.Color(s.bg) }));

export function createScene(canvas, { calm }) {
  const { renderer, scene, camera, fit } = makeStage(canvas);
  scene.background = STOPS[0].bg.clone();
  const terminal = makeTerminal();
  const pot = makePot(terminal);
  scene.add(pot.group);
  const { enamel, dark, candy } = pot;
  const box = (w, h, d, r, material) => new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 5, r), material);
  const tinted = (color) => { const m = candy[0].clone(); m.color.set(color); return m; };

  // ---------- three screens, one terminal ----------
  const screens = new THREE.Group();
  scene.add(screens);
  function device(w, h, x, y, z, turn, kind) {
    const g = new THREE.Group();
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: terminal.tex }));
    face.position.z = 0.085;
    if (kind === 'phone') { const uv = face.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 0.36); }
    g.add(box(w + 0.22, h + 0.22, 0.16, 0.08, kind === 'phone' ? tinted('#ff5a1f') : enamel), face);
    if (kind === 'laptop') {
      const deck = box(w + 0.3, 0.12, h * 0.8, 0.06, enamel);
      deck.position.set(0, -h / 2 - 0.14, h * 0.4);
      const keys = box(w * 0.86, 0.03, h * 0.38, 0.012, dark);
      keys.position.set(0, -h / 2 - 0.075, h * 0.3);
      g.add(deck, keys);
    } else if (kind === 'monitor') {
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.8, 16), dark);
      neck.position.set(0, -h / 2 - 0.42, -0.05);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.75, 0.1, 40), dark);
      foot.position.set(0, -h / 2 - 0.82, 0);
      g.add(neck, foot);
    }
    g.position.set(x, y, z);
    g.rotation.y = turn;
    g.userData = { y, turn };
    g.traverse((m) => { m.castShadow = m.isMesh; });
    return g;
  }
  screens.add(device(3.5, 2.19, 0.9, 2.35, -1.6, 0.12, 'monitor'), device(2.7, 1.69, 3.3, 0.75, 0.4, -0.32, 'laptop'), device(0.86, 1.7, -0.35, 0.65, 1.0, 0.36, 'phone'));

  // ---------- the "shared screen": a little project window that bounces, as promised ----------
  const show = new THREE.Group();
  scene.add(show);
  const bar = box(4.3, 0.42, 0.2, 0.09, tinted('#ff5a1f'));
  bar.position.set(0, 1.21, 0.01);
  show.add(box(4.3, 2.8, 0.18, 0.09, enamel), bar);
  [0, 1, 2].forEach((i) => { const b = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), candy[1]); b.position.set(-1.9 + i * 0.24, 1.21, 0.12); show.add(b); });
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.42, 40, 30), candy[3]);
  const floor = box(3.4, 0.16, 0.5, 0.07, candy[2]);
  floor.position.set(0, -1.05, 0.3);
  show.add(ball, floor);

  // ---------- a padlock that clicks shut, and its key ----------
  const lock = new THREE.Group();
  scene.add(lock);
  const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.12, 28).rotateX(Math.PI / 2), dark);
  hole.position.set(0, 0.2, 0.52);
  const slot = box(0.2, 0.66, 0.12, 0.05, dark);
  slot.position.set(0, -0.2, 0.52);
  const shackle = new THREE.Group();
  const arc = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.17, 18, 48, Math.PI), dark);
  arc.position.set(-0.8, 0.5, 0);
  shackle.add(arc);
  for (const x of [-1.6, 0]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 1, 20), dark); leg.position.x = x; shackle.add(leg); }
  shackle.position.x = 0.8;
  const key = new THREE.Group();
  const bow = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.12, 14, 36), candy[3]);
  const shaft = box(1.25, 0.2, 0.2, 0.08, candy[3]);
  shaft.position.x = 0.95;
  key.add(bow, shaft);
  for (const [x, h] of [[1.2, 0.34], [1.48, 0.24]]) { const tooth = box(0.16, h, 0.18, 0.05, candy[3]); tooth.position.set(x, -h / 2, 0); key.add(tooth); }
  lock.add(box(2.7, 2.2, 1.0, 0.32, candy[0]), hole, slot, shackle, key);
  lock.traverse((m) => { m.castShadow = m.isMesh; });

  // ---------- movement ----------
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
  addEventListener('pointermove', (e) => { pointer.x = e.clientX / innerWidth * 2 - 1; pointer.y = e.clientY / innerHeight * 2 - 1; }, { passive: true });
  const sections = [...document.querySelectorAll('[data-scene]')];
  let where = 0;
  let heat = 0;
  let heatNow = 0;
  let diveT = -1;
  let intro = calm ? 1 : 0;
  let alive = true;

  function target() {
    const mid = scrollY + innerHeight / 2;
    let at = 0;
    for (let i = 0; i < sections.length - 1; i++) {
      const a = sections[i].offsetTop + sections[i].offsetHeight / 2;
      const b = sections[i + 1].offsetTop + sections[i + 1].offsetHeight / 2;
      if (mid > a) at = i + ease(Math.min(1, (mid - a) / (b - a)));
    }
    return at;
  }

  const cam = V(0, 0, 0);
  const at = V(0, 0, 0);
  function frame(dt) {
    where = calm || !dt ? target() : mix(where, target(), 1 - Math.exp(-dt * 7));
    const i = Math.min(STOPS.length - 2, Math.floor(where));
    const t = where - i;
    const [a, b] = [STOPS[i], STOPS[i + 1]];
    const tall = camera.aspect < 0.9;
    scene.background.lerpColors(a.bg, b.bg, t);
    document.documentElement.style.setProperty('--bg', `#${scene.background.getHexString()}`);
    cam.lerpVectors(a.cam, b.cam, t);
    at.lerpVectors(a.at, b.at, t);
    const p = pot.group;
    p.position.lerpVectors(a.pot, b.pot, t);
    p.scale.setScalar(mix(a.size, b.size, t));
    const devices = mix(a.screens, b.screens, t);
    const shown = mix(a.show, b.show, t);
    const locked = mix(a.lock, b.lock, t);
    if (tall) { // phones: things sit above the words instead of beside them
      cam.multiplyScalar(1.42);
      p.position.x *= 0.12;
      p.position.y += mix(a.phone, b.phone, t);
      p.scale.multiplyScalar(0.78);
      at.y -= mix(1.6, 2.1, Math.min(1, where));
    } else if (camera.aspect < 1.5) {
      cam.multiplyScalar(1 + (1.5 - camera.aspect) * 0.6);
      p.position.x *= 0.85;
    }
    pointer.sx = mix(pointer.sx, pointer.x, 1 - Math.exp(-dt * 4));
    pointer.sy = mix(pointer.sy, pointer.y, 1 - Math.exp(-dt * 4));
    cam.x += pointer.sx * 0.7;
    cam.y -= pointer.sy * 0.4;

    heatNow = mix(heatNow, heat, 1 - Math.exp(-dt * 5));
    pot.tick(dt, { boil: 0.65 + heatNow * 0.24, rising: mix(a.steam, b.steam, t) * (intro > 0.9 ? 1 : 0), lean: pointer.sx * 0.14 });
    const now = pot.now;
    // The pot drops in when the page opens.
    if (intro < 1) {
      const was = intro;
      intro = Math.min(1, intro + dt / 1.1);
      const fall = 1 - intro;
      p.position.y += fall * fall * 9;
      if (was < 1 && intro === 1) { pot.shake(); pot.poke(); }
    }
    p.position.y += pot.lift;
    p.visible = p.position.y > -5;

    screens.visible = devices > 0.01;
    screens.position.set(tall ? -0.95 : 0.65, mix(-7, tall ? 0.4 : 0, ease(devices)), 0);
    screens.scale.setScalar(tall ? 0.62 : 1);
    screens.children.forEach((g, k) => { g.position.y = g.userData.y + Math.sin(now * 1.3 + k * 1.9) * 0.07; g.rotation.y = g.userData.turn + pointer.sx * 0.18 + (1 - devices) * 2.4; });

    show.visible = shown > 0.01;
    show.position.set(tall ? 0 : -2.7, mix(8, tall ? -2.2 : 2.95, ease(shown)), 0);
    show.scale.setScalar(tall ? 0.5 : 0.76);
    show.rotation.set(-pointer.sy * 0.1, 0.24 + pointer.sx * 0.22 + (1 - shown) * 1.6, 0);
    const hop = Math.abs(Math.sin(now * 3.1));
    const squash = 1 - Math.max(0, 0.22 - hop) * 1.3;
    ball.position.set(Math.sin(now * 0.9) * 1.1, -0.57 + hop * 1.2 - (1 - squash) * 0.4, 0.42);
    ball.scale.set(2 - squash, squash, 2 - squash);

    lock.visible = locked > 0.01;
    lock.position.set(tall ? 0.1 : 3.1, mix(-8, tall ? 0.9 : 1.35, ease(locked)) + Math.sin(now * 1.2) * 0.08, 0);
    lock.scale.setScalar(tall ? 0.5 : 0.86);
    lock.rotation.set(-pointer.sy * 0.08, -0.38 + pointer.sx * 0.25 + (1 - locked) * 1.8, 0);
    const shut = ease(Math.min(1, Math.max(0, (locked - 0.62) / 0.3))); // snaps closed as the section arrives
    shackle.position.y = 0.85 + (1 - shut) * 0.62;
    shackle.rotation.y = (1 - shut) * 0.95;
    key.position.set(-2.9 + shut * 0.25, 0.9 + Math.sin(now * 1.7) * 0.16, 1.1);
    key.rotation.set(Math.sin(now * 0.9) * 0.3, now * 0.8, -0.5);

    camera.position.copy(cam);
    if (diveT >= 0) {
      diveT = Math.min(1, diveT + dt / 1.5);
      const k = diveT * diveT * diveT * diveT;
      const lift = Math.sin(Math.min(1, diveT * 1.6) * Math.PI) * 0.8;
      camera.position.lerp(V(p.position.x, 1.95, 0.02), k);
      camera.position.y += lift;
      at.lerp(V(p.position.x, 1.74, 0), Math.min(1, diveT * 2));
    }
    camera.lookAt(at);
    renderer.render(scene, camera);
  }

  let last = 0;
  function loop(now) {
    if (!alive) return;
    requestAnimationFrame(loop);
    if (document.hidden) { last = now; return; }
    frame(Math.min(0.05, (now - last) / 1000));
    last = now;
  }
  const resize = () => { fit(); if (calm) frame(0); };
  addEventListener('resize', resize);
  fit();
  where = target();
  if (calm) { frame(0); addEventListener('scroll', () => frame(0), { passive: true }); } else requestAnimationFrame((n) => { last = n; loop(n); });
  canvas.addEventListener('webglcontextlost', () => { alive = false; document.body.classList.add('no3d'); });

  // Poke the pot.
  const ray = new THREE.Raycaster();
  canvas.addEventListener('pointerdown', (e) => {
    ray.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera);
    if (pot.group.visible && ray.intersectObject(pot.body).length) { pot.poke(); for (const c of '{/>}') pot.toss(c, V((Math.random() - 0.5) * 3, 5, 2)); }
  });

  return {
    toss(c) { if (!calm && hasLetter(c)) pot.toss(c); },
    shake() { if (!calm) pot.shake(); },
    heat(n) { heat = n; if (calm) { heatNow = n; frame(0); } },
    dive() { diveT = 0; },
  };
}
