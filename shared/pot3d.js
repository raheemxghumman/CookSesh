// The CookSesh pot, drawn with three.js from simple shapes: no models or
// textures to download. Used by the website and by the app's start screen.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
import { Font } from 'three/examples/jsm/loaders/FontLoader.js';
import letters from './letters.json';


export const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const mix = (a, b, t) => a + (b - a) * t;
export const ease = (t) => t * t * (3 - 2 * t);
export const hasLetter = (c) => !!letters.glyphs[c];

// ---------- a little terminal, drawn on a canvas: the soup, and every screen ----------

const LINES = ['$ cooksesh', '> maya joined the sesh', '> theo joined the sesh', '\u276f make the landing page pop', '\u25cf Reading src/app.js', '\u25cf Editing 3 files', '  + added spring physics', '  + fixed the wobble', '\u2713 24 tests passed', '\u276f now make it bounce', '\u25cf Thinking about bounce', '  + bounce.js', '\u2713 it bounces', '> priya joined the sesh', '\u276f ship it'];
export function makeTerminal() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 640;
  const g = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  let chars = 160;
  const draw = () => {
    g.fillStyle = '#191a1e';
    g.fillRect(0, 0, 1024, 640);
    g.font = '600 38px ui-monospace, Consolas, Menlo, monospace';
    let left = Math.floor(chars);
    const shown = [];
    for (let i = 0; left > 0; i++) { const l = LINES[i % LINES.length]; shown.push(l.slice(0, left)); left -= l.length + 6; }
    shown.slice(-10).forEach((l, i, all) => {
      g.fillStyle = l[0] === '\u276f' ? '#ff8951' : l[0] === '\u2713' ? '#5fdc97' : l[0] === '>' ? '#8fb8ff' : l.startsWith('  +') ? '#a4e3bd' : '#e8e3da';
      g.fillText(l + (i === all.length - 1 ? '\u2588' : ''), 60, 84 + i * 54);
    });
    tex.needsUpdate = true;
  };
  draw();
  return { tex, tick(dt) { const was = Math.floor(chars); chars += dt * 16; if (Math.floor(chars) !== was) draw(); } };
}

// ---------- renderer, light and camera ----------

export function makeStage(canvas, { alpha = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, Math.min(innerWidth, innerHeight) < 600 ? 1.5 : 1.75));
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 80);
  const sun = new THREE.DirectionalLight('#fff3df', 2.1);
  sun.position.set(-4, 9, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 6;
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7 });
  scene.add(sun);
  // Returns false while the canvas has no size (hidden).
  const fit = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return false;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    return true;
  };
  return { renderer, scene, camera, sun, fit };
}

// ---------- the pot on its stove ----------

export function makePot(terminal) {
  const enamel = new THREE.MeshPhysicalMaterial({ color: '#fff1da', roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.12, side: THREE.DoubleSide });
  const dark = new THREE.MeshPhysicalMaterial({ color: '#2a0f04', roughness: 0.35, clearcoat: 0.8 });
  const candy = ['#ffc331', '#fff1da', '#8fd3a6', '#ff9ec2', '#8fb8ff'].map((color) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.15 }));

  const font = new Font(letters);
  const cache = new Map();
  function letter(text, size, material) {
    const key = text + size;
    if (!cache.has(key)) {
      const geo = new TextGeometry(text, { font, size, depth: size * 0.32, curveSegments: 7, bevelEnabled: true, bevelThickness: size * 0.07, bevelSize: size * 0.045, bevelSegments: 3 });
      geo.center();
      cache.set(key, geo);
    }
    const m = new THREE.Mesh(cache.get(key), material);
    m.castShadow = true;
    return m;
  }

  const group = new THREE.Group();
  const profile = [[0, 0], [1.55, 0], [1.8, 0.09], [1.95, 0.32], [2.0, 0.8], [2.0, 1.95], [2.04, 2.02], [1.95, 2.06], [1.87, 1.98], [1.86, 0.8], [1.7, 0.3], [0, 0.24]].map(([x, y]) => new THREE.Vector2(x, y));
  const body = new THREE.Mesh(new THREE.LatheGeometry(new THREE.SplineCurve(profile).getPoints(70), 96), enamel);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.965, 0.075, 16, 96).rotateX(Math.PI / 2).translate(0, 2.04, 0), dark);
  group.add(body, rim);
  for (const side of [-1, 1]) {
    const curve = new THREE.CatmullRomCurve3([V(1.95, 1.62, -0.55), V(2.42, 1.7, -0.46), V(2.56, 1.72, 0), V(2.42, 1.7, 0.46), V(1.95, 1.62, 0.55)]);
    const handle = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.125, 14), dark);
    if (side < 0) handle.rotation.y = Math.PI;
    group.add(handle);
  }
  const badge = letter('>_', 0.62, dark);
  badge.position.set(0, 1.02, 2.0);
  group.add(badge);

  // The soup is the terminal itself, with slow ripples.
  const time = { value: 0 };
  const splash = { value: 0 };
  const soupMat = new THREE.MeshBasicMaterial({ map: terminal.tex });
  soupMat.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.uniforms.uSplash = splash;
    s.vertexShader = `uniform float uTime, uSplash;\n${s.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
      float r = length(position.xz);
      transformed.y += (sin(position.x * 3.0 + uTime * 1.7) * 0.02 + cos(position.z * 3.6 + uTime * 1.3) * 0.02 + sin(r * 9.0 - uTime * 9.0) * 0.09 * uSplash) * smoothstep(1.85, 1.3, r);`);
  };
  const soupGeo = new THREE.RingGeometry(0.001, 1.875, 72, 26).rotateX(-Math.PI / 2);
  for (let i = 0, p = soupGeo.attributes.position, uv = soupGeo.attributes.uv; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / 4.5, 0.5 - p.getZ(i) / 2.95);
  const soup = new THREE.Mesh(soupGeo, soupMat);
  soup.position.y = 1.74;
  group.add(soup);

  const bubbleGeo = new THREE.SphereGeometry(1, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2);
  const bubbleMat = new THREE.MeshPhysicalMaterial({ color: '#33353f', roughness: 0.08, clearcoat: 1 });
  function placeBubble(m) { const a = Math.random() * 6.28; const r = 0.9 + Math.random() * 0.8; m.position.set(Math.cos(a) * r, 1.74, Math.sin(a) * r); m.userData.size = 0.06 + Math.random() * 0.12; }
  const bubbles = Array.from({ length: 12 }, () => { const m = new THREE.Mesh(bubbleGeo, bubbleMat); m.userData.t = Math.random(); placeBubble(m); group.add(m); return m; });

  // Stove: a ring, four legs, flames, and something for the shadow to land on.
  const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.2, color: '#3a0d00' }));
  shadowCatcher.position.y = -0.62;
  shadowCatcher.receiveShadow = true;
  const grate = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.07, 10, 64).rotateX(Math.PI / 2).translate(0, -0.07, 0), dark);
  group.add(shadowCatcher, grate);
  for (let i = 0; i < 4; i++) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.095, 0.55, 12), dark); const a = i * Math.PI / 2 + 0.78; leg.position.set(Math.cos(a) * 1.75, -0.34, Math.sin(a) * 1.75); group.add(leg); }
  const flameGeo = new THREE.LatheGeometry(new THREE.SplineCurve([[0, 0], [0.17, 0.08], [0.2, 0.25], [0.11, 0.55], [0, 0.95]].map(([x, y]) => new THREE.Vector2(x, y))).getPoints(20), 14);
  const flameMats = ['#ffd23f', '#fff0b8'].map((color) => new THREE.MeshBasicMaterial({ color }));
  const flames = Array.from({ length: 16 }, (_, i) => {
    const g = new THREE.Group();
    const inner = new THREE.Mesh(flameGeo, flameMats[1]);
    inner.scale.setScalar(0.55);
    inner.position.z = 0.09;
    g.add(new THREE.Mesh(flameGeo, flameMats[0]), inner);
    const a = (i + 0.5) / 16 * Math.PI * 2;
    g.position.set(Math.cos(a) * 1.93, -0.58, Math.sin(a) * 1.93);
    g.rotation.y = Math.PI / 2 - a;
    group.add(g);
    return g;
  });
  const glow = new THREE.PointLight('#ff9a3c', 0, 9);
  glow.position.set(0, -0.2, 1.8);
  group.add(glow);
  for (const m of [body, rim, grate]) { m.castShadow = true; m.receiveShadow = true; }

  // Letters: rising as steam, and thrown in.
  const steam = [...'{}<>/;$#*&=+'].map((c, i, all) => {
    const m = letter(c, 0.5, candy[i % candy.length]);
    m.userData = { t: i / all.length, a: i * 2.4, r: 0.35 + (i % 4) * 0.3, spin: 0.4 + (i % 3) * 0.3 };
    group.add(m);
    return m;
  });
  const thrown = [];
  const drops = [];
  const dropGeo = new THREE.SphereGeometry(0.07, 10, 8);
  function splashAt(p) {
    splash.value = 1;
    for (let i = 0; i < 16; i++) {
      const d = new THREE.Mesh(dropGeo, bubbleMat);
      const a = Math.random() * 6.28;
      d.position.copy(p);
      d.userData.v = V(Math.cos(a) * (0.6 + Math.random()), 3 + Math.random() * 2.4, Math.sin(a) * (0.6 + Math.random()));
      group.add(d);
      drops.push(d);
    }
  }

  let shakeLeft = 0;
  let hop = 0;
  const pot = {
    group, enamel, dark, candy, letter, body,
    now: 0,
    lift: 0, // add to the pot's height: a little jump after a poke
    // boil: 0.65 simmer to about 1.6 full heat. rising: how much steam. lean: turn, in radians.
    tick(dt, { boil = 0.65, rising = 1, lean = 0 } = {}) {
      time.value += dt;
      const now = pot.now = time.value;
      terminal.tick(dt);
      group.rotation.y = lean;
      group.rotation.z = Math.sin(now * 7) * 0.004 * boil;
      if (shakeLeft > 0) { shakeLeft -= dt; group.rotation.z += Math.sin(shakeLeft * 46) * 0.13 * shakeLeft; }
      hop = Math.max(0, hop - dt * 2.2);
      pot.lift = Math.sin((1 - hop) * Math.PI) * 0.5 * (hop > 0 ? 1 : 0);
      splash.value *= Math.exp(-dt * 1.7);
      flames.forEach((f, k) => { const s = boil * (0.82 + Math.sin(now * 9 + k * 2.1) * 0.13 + Math.sin(now * 15 + k) * 0.07); f.scale.set(0.75 + boil * 0.3, s, 0.75 + boil * 0.3); });
      glow.intensity = 9 * boil;
      for (const m of bubbles) {
        m.userData.t += dt * (0.5 + boil * 0.5);
        if (m.userData.t > 1) { m.userData.t = 0; placeBubble(m); }
        const k = m.userData.t;
        m.scale.setScalar(m.userData.size * (k < 0.85 ? ease(k / 0.85) : 1.25 - (k - 0.85) * 8));
      }
      for (const m of steam) {
        const u = m.userData;
        u.t = (u.t + dt * 0.075 * (0.7 + boil * 0.6)) % 1;
        const grow = Math.min(1, u.t * 7) * Math.min(1, (1 - u.t) * 4) * rising;
        const r = u.r + u.t * 0.9;
        m.position.set(Math.cos(u.a + now * 0.22) * r, 1.6 + u.t * 4.6, Math.sin(u.a + now * 0.22) * r);
        m.rotation.set(Math.sin(now * u.spin + u.a) * 0.5, now * u.spin + u.a, Math.cos(now * 0.6 + u.a) * 0.4);
        m.scale.setScalar(Math.max(0.001, grow));
      }
      for (let k = thrown.length - 1; k >= 0; k--) {
        const m = thrown[k];
        m.userData.t += dt * 1.35;
        const p = m.userData.t;
        if (p >= 1) { splashAt(m.position); group.remove(m); thrown.splice(k, 1); continue; }
        m.position.lerpVectors(m.userData.from, m.userData.to, p);
        m.position.y += Math.sin(p * Math.PI) * 2.1;
        m.rotation.set(p * 7, p * 5, 0);
      }
      for (let k = drops.length - 1; k >= 0; k--) {
        const d = drops[k];
        d.userData.v.y -= 12 * dt;
        d.position.addScaledVector(d.userData.v, dt);
        if (d.position.y < 1.6) { group.remove(d); drops.splice(k, 1); }
      }
    },
    // Throws a letter into the pot, from the right unless told otherwise.
    toss(c, from = V(4.6, 1.4, 3.4)) {
      if (!hasLetter(c) || thrown.length > 24) return;
      const m = letter(c, 0.85, candy[Math.floor(Math.random() * candy.length)]);
      m.userData = { t: 0, from, to: V((Math.random() - 0.5) * 1.6, 1.7, (Math.random() - 0.5) * 1.6) };
      m.position.copy(from);
      group.add(m);
      thrown.push(m);
    },
    shake() { shakeLeft = 0.7; },
    poke() { if (hop > 0) return; hop = 1; splashAt(V(0, 1.74, 0)); },
  };
  return pot;
}
