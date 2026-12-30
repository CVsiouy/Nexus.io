import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CASTLES, CENTER, ISLAND_R, LAND_R, CASTLE_R } from '@basewar/army-sim';
import { paint, box, cyl, ball, kingShape, soldierHat } from './skins.js';

/**
 * Draws the battle. The game's x,y become x,z here, and height is y.
 *
 * Everything repeated (soldiers, recruits, trees) is an "instanced" mesh: the
 * graphics card is given one soldier shape plus a list of places to put it, and
 * draws thousands in a single request.
 */

const QUALITY = [
  { soldiers: 700,  perArmy: 60,  pixels: 1 },
  { soldiers: 1500, perArmy: 130, pixels: 1.25 },
  { soldiers: 3000, perArmy: 240, pixels: 2 },
];
const MAX_SOLDIERS = 3000, MAX_PICKUPS = 1600, MAX_PUFFS = 300;
export class View {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.level = matchMedia('(pointer: coarse)').matches ? 1 : 2;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x5cc4e8);
    this.scene.fog = new THREE.Fog(0x5cc4e8, 1500, 3400);
    this.camera = new THREE.PerspectiveCamera(50, 1, 10, 6000);
    this.cam = { x: CENTER, y: CENTER, h: 620, shake: 0 };
    this.crowds = new Map();
    this.kings = new Map();
    this.puffs = [];
    this.hats = new Map();             // skin -> all soldiers wearing that hat
    this.time = 0;
    this.frameMs = 16; this.slowFor = 0;

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x7a9a5a, 1.9));
    const sun = new THREE.DirectionalLight(0xfff2d8, 2.1);
    sun.position.set(-0.6, 1, 0.45);
    this.scene.add(sun);

    this.solid = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this._ground();
    this._castles();
    this._crowdMeshes();
    this._stormWall();
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, QUALITY[this.level].pixels));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ── The island ─────────────────────────────────────────────────────────────

  _ground() {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#7fc458'; g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#78bd52'; g.fillRect(0, 0, 128, 128); g.fillRect(128, 128, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(17, 17);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const disc = (r, y, mat, seg = 72) => {
      const m = new THREE.Mesh(new THREE.CircleGeometry(r, seg).rotateX(-Math.PI / 2), mat);
      m.position.set(CENTER, y, CENTER);
      this.scene.add(m);
    };
    disc(9000, -14, new THREE.MeshBasicMaterial({ color: 0x3fb0dc }), 40);
    disc(ISLAND_R + 190, -8, new THREE.MeshBasicMaterial({ color: 0x7fd6ee }));
    disc(ISLAND_R + 95, -4, new THREE.MeshLambertMaterial({ color: 0xf3dda0 }));
    disc(ISLAND_R + 15, 0, new THREE.MeshLambertMaterial({ map: tex }));

    const tree = mergeGeometries([
      cyl(5, 7, 26, 5, 0, 13, 0, 0x8a5a34),
      paint(new THREE.ConeGeometry(27, 46, 6).translate(0, 44, 0), 0x3f9a4a),
      paint(new THREE.ConeGeometry(20, 38, 6).translate(0, 66, 0), 0x4fb058),
    ]);
    const rock = paint(new THREE.IcosahedronGeometry(15, 0).scale(1.3, 0.8, 1), 0xa9b0b5);
    const tuft = mergeGeometries([-4, 0, 4].map((x, i) =>
      paint(new THREE.ConeGeometry(2.4, 11 + i, 3).translate(x, 5, (i % 2) * 3), 0x5faa40)));
    let s = 12345;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const scatter = (geo, count, minR, maxR, clear) => {
      const m = new THREE.InstancedMesh(geo, this.solid, count);
      const o = new THREE.Object3D();
      for (let i = 0; i < count; i++) {
        let x, z;
        do {
          const a = rnd() * 6.283, r = minR + Math.sqrt(rnd()) * (maxR - minR);
          x = CENTER + Math.cos(a) * r; z = CENTER + Math.sin(a) * r;
        } while (CASTLES.some((k) => Math.hypot(k.x - x, k.y - z) < clear));
        o.position.set(x, 0, z);
        o.rotation.y = rnd() * 6.283;
        o.scale.setScalar(0.7 + rnd() * 0.7);
        o.updateMatrix();
        m.setMatrixAt(i, o.matrix);
      }
      m.frustumCulled = false;
      this.scene.add(m);
    };
    scatter(tree, 90, ISLAND_R - 40, ISLAND_R + 45, 0);   // a green rim: "land ends here"
    scatter(tuft, 700, 0, ISLAND_R - 60, 130);
    scatter(rock, 40, 100, ISLAND_R - 60, 220);
  }

  _castles() {
    const stone = 0xd9d4c7, dark = 0xb7b0a0;
    const roofs = [];
    const parts = [box(92, 40, 92, 0, 20, 0, stone), box(48, 62, 48, 0, 58, 0, dark), box(18, 26, 4, 0, 13, 47, 0x6b4a2e)];
    for (const [x, z] of [[-46, -46], [46, -46], [-46, 46], [46, 46]]) {
      parts.push(cyl(17, 19, 66, 8, x, 33, z, stone));
      roofs.push(paint(new THREE.ConeGeometry(23, 32, 8).translate(x, 82, z), 0xffffff));
    }
    roofs.push(box(52, 7, 52, 0, 92, 0, 0xffffff));
    const geo = mergeGeometries(parts), roofGeo = mergeGeometries(roofs);
    this.castles = CASTLES.map((c) => {
      const group = new THREE.Group();
      group.position.set(c.x, 0, c.y);
      const roof = new THREE.Mesh(roofGeo, new THREE.MeshLambertMaterial({ color: 0x8d8676, flatShading: true }));
      const walls = new THREE.Mesh(geo, this.solid.clone());
      group.add(walls, roof);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(60, 90, 700, 20, 1, true).translate(0, 350, 0),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
      beam.visible = false;
      group.add(beam);
      const cloth = new THREE.Mesh(new THREE.BoxGeometry(44, 26, 2).translate(22, 0, 0), new THREE.MeshLambertMaterial({ color: 0xffffff }));
      cloth.position.y = 142;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 70, 5).translate(0, 122, 0), new THREE.MeshLambertMaterial({ color: 0x6b4a2e }));
      const flat = (r0, r1, y, op) => {
        const m = new THREE.Mesh(
          (r0 ? new THREE.RingGeometry(r0, r1, 56) : new THREE.CircleGeometry(r1, 56)).rotateX(-Math.PI / 2),
          new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: op, depthWrite: false }));
        m.position.y = y;
        return m;
      };
      const land = flat(0, LAND_R, 0.6, 0.3), edge = flat(LAND_R - 8, LAND_R, 0.8, 0.75);
      const ring = flat(CASTLE_R - 6, CASTLE_R, 1, 0.7), fill = flat(0, CASTLE_R, 0.9, 0.35);
      group.add(cloth, pole, land, edge, ring, fill);
      this.scene.add(group);
      return { cloth, land, edge, ring, fill, roof, walls, beam, glow: 0, clear: 1 };
    });
  }

  /** A castle has just been taken: light it up. */
  castleTaken(i, hex) {
    const c = CASTLES[i], k = this.castles[i];
    if (!k) return;
    k.glow = 1; k.beam.material.color.setHex(hex);
    for (let n = 0; n < 5; n++) this.puff(c.x + Math.cos(n * 1.26) * 60, 70, c.y + Math.sin(n * 1.26) * 60, n % 2 ? 0xffd34d : hex, 8, 150);
  }

  _updateCastles(world, dt) {
    this.castles.forEach((k, i) => {
      // Go see-through while the king we follow is beside it, or he is lost to sight.
      const near = Math.abs(world.focus.x - CASTLES[i].x) < 130 && Math.abs(world.focus.y - CASTLES[i].y + 40) < 150;
      k.clear += ((near ? 0.3 : 1) - k.clear) * Math.min(1, dt * 8);
      for (const m of [k.walls.material, k.roof.material]) {
        const glassy = k.clear < 0.98;
        if (m.transparent !== glassy) { m.transparent = glassy; m.depthWrite = !glassy; m.needsUpdate = true; }
        m.opacity = glassy ? k.clear : 1;
      }
      k.glow = Math.max(0, k.glow - dt * 0.7);
      k.beam.visible = k.glow > 0;
      k.beam.material.opacity = k.glow * 0.45;
      const c = world.castles[i];
      const owned = c && c.owner >= 0;
      const col = owned ? world.sideColor(c.owner) : 0xffffff;
      k.roof.material.color.setHex(owned ? col : 0x8d8676);
      k.cloth.material.color.setHex(col);
      k.cloth.rotation.y = Math.sin(this.time * 2 + i) * 0.35;
      k.land.visible = k.edge.visible = !!owned;
      k.land.material.color.setHex(col); k.edge.material.color.setHex(col);
      const taking = c && c.by >= 0 && c.prog > 0;
      k.fill.visible = !!taking;
      if (taking) {
        k.fill.material.color.setHex(world.sideColor(c.by));
        k.fill.scale.setScalar(Math.max(0.02, c.prog));
      }
    });
  }

  // ── Crowds ─────────────────────────────────────────────────────────────────

  _crowdMeshes() {
    const body = mergeGeometries([cyl(3.6, 5.4, 11, 6, 0, 6.5, 0, 0xffffff), box(3, 9, 7.5, 6, 8, 1, 0xe2e2e2)]);
    const extra = mergeGeometries([ball(3.9, 0, 15, 0, 0xffd9b0), box(0.9, 22, 0.9, -5.5, 12, 2, 0x7a5533), box(1.8, 4, 1.8, -5.5, 24, 2, 0xdfe6ea)]);
    const make = this._many = (geo, n, mat = this.solid) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.frustumCulled = false; m.count = 0;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.scene.add(m);
      return m;
    };
    const shade = new THREE.MeshBasicMaterial({ color: 0x24401a, transparent: true, opacity: 0.22, depthWrite: false });
    this.shadows = make(new THREE.CircleGeometry(7, 8).rotateX(-Math.PI / 2), MAX_SOLDIERS + MAX_PICKUPS, shade);
    this.bodies = make(body, MAX_SOLDIERS);
    this.heads = make(extra, MAX_SOLDIERS);
    this.recruits = make(mergeGeometries([cyl(3.4, 5, 10, 6, 0, 6, 0, 0xf4f1e6), ball(3.9, 0, 14, 0, 0xffd9b0)]), MAX_PICKUPS);
    this.puffMesh = make(new THREE.IcosahedronGeometry(4, 0), MAX_PUFFS, new THREE.MeshBasicMaterial());
    const white = new THREE.Color(1, 1, 1);
    for (const m of [this.bodies, this.puffMesh, this.recruits]) m.setColorAt(0, white);
  }

  /** Column-major matrix for "stand at x,z facing `dir`, this tall". */
  _put(mesh, i, x, y, z, dir, sx, sy = sx) {
    const e = mesh.instanceMatrix.array, o = i * 16;
    const s = Math.sin(dir), c = Math.cos(dir);        // facing +z when dir = 90 degrees
    e[o] = s * sx; e[o + 1] = 0; e[o + 2] = -c * sx; e[o + 3] = 0;
    e[o + 4] = 0; e[o + 5] = sy; e[o + 6] = 0; e[o + 7] = 0;
    e[o + 8] = c * sx; e[o + 9] = 0; e[o + 10] = s * sx; e[o + 11] = 0;
    e[o + 12] = x; e[o + 13] = y; e[o + 14] = z; e[o + 15] = 1;
  }

  _drawCrowds(armies, dt) {
    const q = QUALITY[this.level];
    let want = 0;
    for (const a of armies) want += Math.min(a.n, q.perArmy);
    const squeeze = Math.min(1, q.soldiers / Math.max(1, want));
    const col = new THREE.Color();
    let k = 0;
    const live = new Set(), worn = new Map();

    for (const a of armies) {
      live.add(a.id);
      const show = Math.min(q.perArmy, Math.ceil(Math.min(a.n, q.perArmy) * squeeze));
      let c = this.crowds.get(a.id);
      if (!c) this.crowds.set(a.id, (c = { x: new Float32Array(240), z: new Float32Array(240), f: new Float32Array(240), n: 0, big: a.n }));
      col.setHex(a.color);
      const hat = this._hat(a.skin);
      let h = worn.get(hat) ?? 0;
      // Newcomers run in from the edge of the crowd; the lost go up in a puff.
      for (; c.n < show; c.n++) {
        const t = c.n * 2.4;
        c.x[c.n] = a.ax + Math.cos(t) * a.r; c.z[c.n] = a.ay + Math.sin(t) * a.r; c.f[c.n] = a.dir;
      }
      while (c.n > show) { c.n--; if (a.fighting) this.puff(c.x[c.n], 8, c.z[c.n], col.getHex(), 1); }

      const R = Math.max(10, a.r - 7);
      const hurry = a.fighting ? 1.9 : 1;
      for (let i = 0; i < show && k < MAX_SOLDIERS; i++, k++) {
        const ang = i * 2.39996, rad = R * Math.sqrt((i + 0.7) / show);
        let tx = a.ax + Math.cos(ang) * rad, tz = a.ay + Math.sin(ang) * rad;
        if (a.fighting) { tx += Math.sin(this.time * 17 + i * 5) * 5; tz += Math.cos(this.time * 15 + i * 3) * 5; }
        // Leave the king some room.
        const kx = tx - a.x, kz = tz - a.y, kd = Math.hypot(kx, kz);
        if (kd < 20) { tx = a.x + (kx / (kd || 1)) * 20; tz = a.y + (kz / (kd || 1)) * 20; }
        const f = 1 - Math.exp(-dt * (8 + (i % 7)));
        const mx = (tx - c.x[i]) * f, mz = (tz - c.z[i]) * f;
        c.x[i] += mx; c.z[i] += mz;
        const v = Math.hypot(mx, mz) / Math.max(dt, 1e-3);
        const face = v > 25 ? Math.atan2(mz, mx) : a.dir;
        c.f[i] += Math.atan2(Math.sin(face - c.f[i]), Math.cos(face - c.f[i])) * Math.min(1, dt * 12);
        const hop = Math.abs(Math.sin(this.time * 11 * hurry + i * 1.7)) * Math.min(1, (v + (a.fighting ? 90 : 0)) / 120) * 4.5;
        this._put(this.bodies, k, c.x[i], hop, c.z[i], c.f[i], 1);
        this._put(this.shadows, k, c.x[i], 1.2, c.z[i], 0, 1);
        this.bodies.setColorAt(k, col);
        if (hat) { const e = this.bodies.instanceMatrix.array; hat.instanceMatrix.array.set(e.subarray(k * 16, k * 16 + 16), h++ * 16); }
      }
      if (hat) worn.set(hat, h);
    }
    for (const m of this.hats.values()) if (m) { m.count = worn.get(m) ?? 0; m.instanceMatrix.needsUpdate = true; }
    for (const id of this.crowds.keys()) if (!live.has(id)) this.crowds.delete(id);
    this.heads.instanceMatrix.array.set(this.bodies.instanceMatrix.array.subarray(0, k * 16));
    this.bodies.count = this.heads.count = k;
    this.bodies.instanceMatrix.needsUpdate = this.heads.instanceMatrix.needsUpdate = true;
    this.bodies.instanceColor.needsUpdate = true;
    return k;
  }

  /** Soldiers in the same hat are drawn together, whoever they belong to. */
  _hat(skin) {
    if (!this.hats.has(skin)) {
      const g = soldierHat(skin);
      this.hats.set(skin, g && this._many(g, MAX_SOLDIERS));
    }
    return this.hats.get(skin);
  }

  _drawPickups(world, shadowsFrom) {
    let i = 0;
    const gold = new THREE.Color(0xffd34d), plain = new THREE.Color(0xffffff);
    for (const p of world.pickups.values()) {
      if (i >= MAX_PICKUPS) break;
      const s = 0.95 + Math.min(1, Math.log2(p.v) * 0.17);
      this._put(this.recruits, i, p.x, Math.abs(Math.sin(this.time * 3 + p.id)) * 2, p.y, this.time * 0.6 + p.id, s);
      this._put(this.shadows, shadowsFrom + i, p.x, 1.2, p.y, 0, s);
      this.recruits.setColorAt(i, p.v > 1 ? gold : plain);
      i++;
    }
    this.recruits.count = i;
    this.shadows.count = shadowsFrom + i;
    this.recruits.instanceMatrix.needsUpdate = this.shadows.instanceMatrix.needsUpdate = true;
    this.recruits.instanceColor.needsUpdate = true;
  }

  // ── Kings ──────────────────────────────────────────────────────────────────

  _king(hex, skin) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(kingShape(hex, skin), this.solid));
    const flat = (r0, r1, c, op) => new THREE.Mesh(new THREE.RingGeometry(r0, r1, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: op, depthWrite: false }));
    const ring = flat(17, 21, 0xffffff, 0.95);
    ring.position.y = 1.6;
    const bubble = new THREE.Mesh(new THREE.SphereGeometry(30, 14, 10),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, depthWrite: false }));
    bubble.position.y = 16;
    g.add(ring, bubble);
    g.userData = { ring, bubble, look: `${hex}|${skin}` };
    g.scale.setScalar(1.25);
    this.scene.add(g);
    return g;
  }

  _drawKings(armies) {
    const live = new Set();
    for (const a of armies) {
      live.add(a.id);
      let g = this.kings.get(a.id);
      if (g && g.userData.look !== `${a.color}|${a.skin}`) { this._dropKing(a.id); g = null; }
      if (!g) this.kings.set(a.id, (g = this._king(a.color, a.skin)));
      const lean = a.charging ? 0.5 : 0;
      g.position.set(a.x, Math.abs(Math.sin(this.time * 10)) * Math.min(1, a.speed / 150) * 4, a.y);
      g.rotation.set(0, Math.PI / 2 - a.dir, 0);
      g.children[0].rotation.x = lean;
      g.userData.bubble.visible = a.safe;
      g.userData.ring.material.color.setHex(a.mine ? 0xffffff : a.ally ? a.color : a.hp < 0.4 ? 0xff3b30 : 0xffd34d);
      if (a.charging && Math.random() < 0.7) this.puff(a.x, 5, a.y, 0xffffff, 1);
    }
    for (const id of this.kings.keys()) if (!live.has(id)) this._dropKing(id);
  }

  _dropKing(id) {
    const g = this.kings.get(id);
    this.scene.remove(g);
    g.traverse((o) => { o.geometry?.dispose(); if (o.material && o.material !== this.solid) o.material.dispose(); });
    this.kings.delete(id);
  }

  // ── The storm (Last King Standing) ─────────────────────────────────────────

  _stormWall() {
    const mat = (opacity) => new THREE.MeshBasicMaterial({ color: 0x8a3ffc, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.wall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 170, 90, 1, true).translate(0, 85, 0), mat(0.32));
    this.outside = new THREE.Mesh(new THREE.RingGeometry(1, 1.0001, 90).rotateX(-Math.PI / 2), mat(0.38));
    for (const m of [this.wall, this.outside]) { m.frustumCulled = false; m.position.set(CENTER, 2, CENTER); m.visible = false; this.scene.add(m); }
  }

  _drawStorm(zone) {
    const on = zone < ISLAND_R - 1;
    this.wall.visible = this.outside.visible = on;
    if (!on) return;
    this.wall.scale.set(Math.max(1, zone), 1, Math.max(1, zone));
    // The ring always reaches the sea, so only its inner edge moves.
    const p = this.outside.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = Math.atan2(p.getZ(i), p.getX(i)), r = i < p.count / 2 ? Math.max(1, zone) : ISLAND_R + 60;
      p.setXYZ(i, Math.cos(a) * r, 0, Math.sin(a) * r);
    }
    p.needsUpdate = true;
  }

  // ── Small effects ──────────────────────────────────────────────────────────

  puff(x, y, z, hex, count = 6, force = 60) {
    for (let i = 0; i < count && this.puffs.length < MAX_PUFFS; i++) {
      const a = Math.random() * 6.283, s = force * (0.3 + Math.random());
      this.puffs.push({ x, y, z, vx: Math.cos(a) * s, vy: 50 + Math.random() * force, vz: Math.sin(a) * s, life: 1, hex });
    }
  }

  _drawPuffs(dt) {
    const col = new THREE.Color();
    this.puffs = this.puffs.filter((p) => (p.life -= dt * 2) > 0);
    this.puffs.forEach((p, i) => {
      p.x += p.vx * dt; p.y = Math.max(2, p.y + p.vy * dt); p.z += p.vz * dt; p.vy -= 260 * dt;
      this._put(this.puffMesh, i, p.x, p.y, p.z, p.life * 5, p.life * 1.3);
      this.puffMesh.setColorAt(i, col.setHex(p.hex));
    });
    this.puffMesh.count = this.puffs.length;
    this.puffMesh.instanceMatrix.needsUpdate = true;
    this.puffMesh.instanceColor.needsUpdate = true;
  }

  shake(v) { this.cam.shake = Math.min(1, this.cam.shake + v); }

  // ── Frame ──────────────────────────────────────────────────────────────────

  render(world, armies, dt) {
    this.time += dt;
    this._updateCastles(world, dt);
    this._drawStorm(world.round.zone);
    this._drawPickups(world, this._drawCrowds(armies, dt));
    this._drawKings(armies);
    this._drawPuffs(dt);
    this._moveCamera(world.focus, dt);
    this.renderer.render(this.scene, this.camera);
    this._autoQuality(dt);
  }

  _moveCamera(f, dt) {
    const c = this.cam;
    // Tall phone screens see less to the sides, so step back a little.
    const tall = Math.max(1, Math.min(1.55, 1.25 / this.camera.aspect));
    const h = (430 + 15 * Math.sqrt(f.n)) * tall;
    const far = Math.hypot(f.x - c.x, f.y - c.y) > 900;
    const k = far ? 1 : 1 - Math.exp(-dt * 9);
    c.x += (f.x - c.x) * k; c.y += (f.y - c.y) * k;
    c.h += (h - c.h) * (1 - Math.exp(-dt * 1.6));
    c.shake = Math.max(0, c.shake - dt * 2.6);
    const s = c.shake * c.shake * 16;
    const jx = (Math.random() - 0.5) * s, jz = (Math.random() - 0.5) * s;
    this.camera.position.set(c.x + jx, c.h, c.y + c.h * 0.72 + jz);
    this.camera.lookAt(c.x + jx, 0, c.y - 18 + jz);
    this.camera.updateMatrixWorld();
  }

  /** If this machine can't keep up, draw less. It never flips back and forth. */
  _autoQuality(dt) {
    if (document.hidden || dt > 0.2) return;
    this.frameMs += (dt * 1000 - this.frameMs) * 0.05;
    this.slowFor = this.frameMs > 25 ? this.slowFor + dt : 0;
    if (this.slowFor > 2.5 && this.level > 0) { this.level--; this.slowFor = 0; this.frameMs = 16; this.resize(); }
  }

  /** Where on the ground is this point of the screen? */
  groundAt(px, py) {
    const v = new THREE.Vector3((px / innerWidth) * 2 - 1, 1 - (py / innerHeight) * 2, 0.5).unproject(this.camera);
    const o = this.camera.position;
    const dy = v.y - o.y;
    // Pointing above the horizon: treat it as "far away in that direction".
    const t = dy < -1e-4 ? -o.y / dy : 1e5;
    return { x: o.x + (v.x - o.x) * t, y: o.z + (v.z - o.z) * t };
  }

  toScreen(x, h, y) {
    const v = new THREE.Vector3(x, h, y).project(this.camera);
    return { x: (v.x + 1) * innerWidth / 2, y: (1 - v.y) * innerHeight / 2, on: v.z < 1 && Math.abs(v.x) < 1.15 && Math.abs(v.y) < 1.2 };
  }
}
