import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SKINS } from '@basewar/army-sim';

/**
 * What kings and soldiers wear. Every shape is made here in code: nothing to
 * download, and one "hat" recipe dresses both a king and his whole army.
 */

export const paint = (g, hex) => {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g.index ? g.toNonIndexed() : g;
};
export const box = (w, h, d, x, y, z, c) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
export const cyl = (rt, rb, h, seg, x, y, z, c) => paint(new THREE.CylinderGeometry(rt, rb, h, seg).translate(x, y, z), c);
export const ball = (r, x, y, z, c) => paint(new THREE.IcosahedronGeometry(r, 1).translate(x, y, z), c);
const cone = (r, h, seg, x, y, z, c, tilt = 0) => paint(new THREE.ConeGeometry(r, h, seg).rotateZ(tilt).translate(x, y, z), c);

const SKIN = 0xffd9b0, GOLD = 0xffc928, STEEL = 0xb9c4cc;

/** Head centre is at y = 27, radius 7, facing +z. `top` is where a crown sits. */
const HATS = {
  royal:   { top: 31, parts: () => [] },
  viking:  { top: 34, parts: () => [ball(7.9, 0, 29, -0.6, STEEL), cyl(8, 8, 2, 10, 0, 28.5, 0, 0x8a6a2a), cone(2.2, 11, 5, -10, 34, 0, 0xfaf3df, 0.5), cone(2.2, 11, 5, 10, 34, 0, 0xfaf3df, -0.5)] },
  chef:    { top: 45, parts: () => [cyl(6.6, 6.2, 9, 10, 0, 36, 0, 0xffffff), ball(8.4, 0, 42, 0, 0xffffff)] },
  pirate:  { top: 36, parts: () => [cyl(9.5, 12, 3.4, 3, 0, 33, 0, 0x26262e), cyl(5.5, 7.5, 6, 8, 0, 35, 0, 0x26262e), ball(2.4, 0, 35, 7, 0xffffff), box(3.2, 3, 1, 3, 28, 6.6, 0x111111)] },
  wizard:  { top: 32, parts: () => [cyl(12, 12, 1.4, 12, 0, 32, 0, 0x5b2fb0), cone(7.6, 23, 9, 0, 43, 0, 0x6d3fd0), ball(1.7, 3, 40, 5, 0xffe36b), ball(1.4, -3, 46, 3.4, 0xffe36b), cone(5, 12, 6, 0, 19, 5, 0xf1f1f1, Math.PI)] },
  knight:  { top: 36, parts: () => [cyl(7.8, 8.2, 14, 10, 0, 28.5, 0, STEEL), box(12, 2.2, 3, 0, 28.5, 6.8, 0x22262b), box(2, 8, 11, 0, 38, -3, 0xe23b32)] },
  ninja:   { top: 34, parts: () => [ball(7.8, 0, 27.6, -0.7, 0x23232c), box(11, 3.6, 3, 0, 28, 6, SKIN), box(12.4, 1.6, 3.4, 0, 30.6, 6, 0xe23b32), box(2.5, 9, 1, 3, 25, -9, 0xe23b32)] },
  pumpkin: { top: 37, parts: () => [paint(new THREE.IcosahedronGeometry(10, 1).scale(1.1, 0.88, 1.1).translate(0, 28, 0), 0xf58220), cyl(1.2, 1.8, 6, 5, 3, 38, -3, 0x4b7a2b), box(2.8, 3.2, 1.6, -4, 30, 10, 0x2a1608), box(2.8, 3.2, 1.6, 4, 30, 10, 0x2a1608), box(9, 2, 1.6, 0, 25, 10, 0x2a1608)] },
  astro:   { top: 37, parts: () => [ball(10, 0, 28, 0, 0xf6f8fb), paint(new THREE.IcosahedronGeometry(7.4, 1).scale(1, 0.8, 0.6).translate(0, 28.5, 6), 0x2b6cb8), box(9, 12, 5, 0, 13, -8, 0xdfe5ec)] },
  gold:    { top: 34, parts: () => [ball(8, 0, 28.6, -0.8, GOLD), box(2, 4, 10, 0, 37, -2, 0xfff0a8), cyl(8.2, 8.2, 2, 10, 0, 28.6, 0, 0xe09a10)] },
};
const hatOf = (i) => HATS[SKINS[i]?.id] ?? HATS.royal;

export function kingShape(color, skin) {
  const cape = SKINS[skin]?.id === 'gold' ? 0xffd34d : new THREE.Color(color).multiplyScalar(0.62).getHex();
  const hat = hatOf(skin), big = skin === 0 || SKINS[skin]?.id === 'gold', y = hat.top, k = big ? 1 : 0.72;
  return mergeGeometries([
    cyl(6.5, 10, 20, 8, 0, 11, 0, color),
    box(17, 20, 2.5, 0, 12, -8.5, cape),
    ball(7, 0, 27, 0, SKIN),
    ...hat.parts(),
    // Whatever else he wears, a king wears a crown: he must stand out.
    cyl(7.4 * k, 6.6 * k, 5 * k, 10, 0, y + 2.5 * k, 0, GOLD),
    ...[0, 1, 2, 3, 4].map((i) => cone(2 * k, 6 * k, 4, Math.cos(i * 1.257) * 6 * k, y + 8 * k, Math.sin(i * 1.257) * 6 * k, GOLD)),
    box(2.2, 26, 3.6, 12, 20, 6, 0xeef3f6), box(8, 2.4, 3, 12, 9, 6, 0x8a6a2a),
  ]);
}

/** The same hat, cut down to fit a soldier. Null if they go bare-headed. */
export function soldierHat(skin) {
  const parts = hatOf(skin).parts();
  if (!parts.length) return null;
  return mergeGeometries(parts).scale(0.557, 0.557, 0.557).translate(0, 0, 0);
}

/** A little portrait of each skin for the shop, drawn once and kept as images. */
export function skinPictures(size = 200) {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.setSize(size, size, false);
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 1, 1, 500);
  cam.position.set(34, 44, 104); cam.lookAt(0, 24, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x99aabb, 2.1));
  const sun = new THREE.DirectionalLight(0xfff2d8, 2); sun.position.set(-0.5, 1, 0.9); scene.add(sun);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const out = SKINS.map((_, i) => {
    const m = new THREE.Mesh(kingShape(0x2f7bff, i), mat);
    scene.add(m); r.render(scene, cam);
    const url = r.domElement.toDataURL();
    scene.remove(m); m.geometry.dispose();
    return url;
  });
  r.dispose(); r.forceContextLoss();
  return out;
}
