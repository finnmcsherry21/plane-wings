import * as THREE from "three";
import { foil, loftPlate, loftWing, place, pushOut, toHinge } from "./geom.js";

export function makeRadialTexture() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grd.addColorStop(0, "rgba(255,255,255,0.95)");
  grd.addColorStop(0.28, "rgba(255,255,255,0.4)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function panelTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const g = c.getContext("2d");
  g.fillStyle = "#d5dee6";
  g.fillRect(0, 0, 512, 512);
  g.strokeStyle = "rgba(30, 48, 64, 0.42)";
  g.lineWidth = 2;
  for (let x = 0; x <= 512; x += 128) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, 512);
    g.stroke();
  }
  for (let y = 0; y <= 512; y += 86) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(512, y);
    g.stroke();
  }
  g.fillStyle = "rgba(255,255,255,0.5)";
  for (let x = 18; x < 512; x += 32) {
    for (let y = 14; y < 512; y += 22) {
      g.beginPath();
      g.arc(x, y, 1.15, 0, Math.PI * 2);
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function tube(a, b, radius, color) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 1e-4) return new THREE.Object3D();
  const geo = new THREE.CylinderGeometry(radius, radius, len, 5, 1, false);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, toneMapped: false }));
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  return mesh;
}

function arcStrip(center, axisA, axisB, radius, a0, a1, color, thick) {
  const g = new THREE.Group();
  const steps = 16;
  let prev = null;
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    const p = center
      .clone()
      .addScaledVector(axisA, Math.cos(a) * radius)
      .addScaledVector(axisB, Math.sin(a) * radius);
    if (prev) g.add(tube(prev, p, thick, color));
    prev = p;
  }
  return g;
}

function orientNormals(geo, wantUp) {
  const n = geo.attributes.normal;
  if (!n || !geo.index) return;
  let sum = 0;
  for (let i = 0; i < n.count; i++) sum += n.getY(i);
  if ((sum >= 0) === wantUp) return;
  const idx = geo.index;
  for (let i = 0; i < idx.count; i += 3) {
    const t = idx.getX(i);
    idx.setX(i, idx.getX(i + 1));
    idx.setX(i + 1, t);
  }
  idx.needsUpdate = true;
  geo.computeVertexNormals();
}

function ensureColor(geo) {
  if (!geo.attributes.color) {
    const colors = new Float32Array(geo.attributes.position.count * 3);
    colors.fill(1);
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  }
}

function beamCone(length, radius, color) {
  const geo = new THREE.ConeGeometry(radius, length, 18, 1, true);
  geo.translate(0, -length / 2, 0);
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
  );
  return mesh;
}

export function createAircraft(spec) {
  const root = new THREE.Group();
  const pitch = new THREE.Group();
  root.add(pitch);
  const side = new THREE.Group();
  pitch.add(side);

  const glow = makeRadialTexture();
  const panels = panelTexture();
  const pickables = [];
  const materials = [];
  const pressureMeshes = [];
  const upperSkins = [];
  const lamps = [];
  const labelAnchors = {};
  let selected = null;
  let navMat = null;
  let navSprite = null;
  let fanPivot = null;
  let gearApi = null;
  let reverserApi = null;
  let overlay = null;

  const mat = (color, opts = {}) => {
    const m = new THREE.MeshStandardMaterial({
      color,
      metalness: opts.metal ?? 0.28,
      roughness: opts.rough ?? 0.42,
      side: THREE.DoubleSide,
      map: opts.map === false ? null : panels,
      vertexColors: !!opts.colors,
      emissive: new THREE.Color(opts.emissive || 0x000000),
      emissiveIntensity: opts.eInt || 0,
      transparent: !!opts.transparent,
      opacity: opts.opacity ?? 1,
      depthWrite: opts.depthWrite ?? true,
    });
    if (opts.offset) {
      m.polygonOffset = true;
      m.polygonOffsetFactor = -2;
      m.polygonOffsetUnits = -2;
    }
    m.userData.baseEmissive = m.emissive.clone();
    m.userData.baseIntensity = m.emissiveIntensity || 0;
    m.userData.lamp = !!opts.lamp;
    materials.push(m);
    return m;
  };

  const mats = {
    wing: mat(0xd5dee6, { colors: true, emissive: 0x2a3844, eInt: 0.22 }),
    wingUpper: mat(0xd8e2ea, { colors: true, emissive: 0x2a3844, eInt: 0.16 }),
    cove: mat(0x8b979f, { metal: 0.12, rough: 0.62, map: false }),
    slat: mat(0xd5dee5, { colors: true, offset: true }),
    flap: mat(0xd8e1e8, { colors: true, offset: true }),
    spoiler: mat(0xb5c2cb, { offset: true, metal: 0.34 }),
    krueger: mat(0xd0d9e0, { offset: true }),
    nacelle: mat(0xe8eef3, { metal: 0.42, rough: 0.32 }),
    metal: mat(0xc5ced6, { metal: 0.55, rough: 0.28 }),
    dark: mat(0x14181d, { metal: 0.35, rough: 0.55, map: false }),
    blade: mat(0x9aa4ad, { metal: 0.62, rough: 0.3, map: false }),
    fuse: mat(0xf4f7f8, { metal: 0.06, rough: 0.5 }),
    stripe: mat(0x1b6c84, { metal: 0.18, rough: 0.42, map: false }),
    band: mat(0x2c333a, { metal: 0.12, rough: 0.55, map: false }),
    gear: mat(0xb0b8bf, { metal: 0.62, rough: 0.34, map: false }),
    tire: mat(0x17191b, { metal: 0.04, rough: 0.72, map: false }),
    fuel: mat(0x178a62, {
      map: false,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      metal: 0.04,
      rough: 0.22,
      emissive: 0x0b3a2c,
      eInt: 0.4,
    }),
    canoe: mat(0xe1e7ec, { metal: 0.18, rough: 0.4 }),
    fairing: mat(0xe7ecef, { metal: 0.1, rough: 0.46 }),
    wick: mat(0x23272b, { map: false, metal: 0.15, rough: 0.6 }),
    vg: mat(0x909aa2, { map: false, metal: 0.4, rough: 0.38 }),
  };

  const idMats = new Map();
  const remember = (id, material) => {
    if (!idMats.has(id)) idMats.set(id, []);
    const list = idMats.get(id);
    for (const m of [].concat(material)) if (m && !list.includes(m)) list.push(m);
  };

  function tag(mesh, id, proxy = 0) {
    const shared =
      mesh.material === mats.wing ||
      mesh.material === mats.wingUpper ||
      mesh.material === mats.fuel ||
      mesh.material?.userData?.lamp;
    if (mesh.material && !shared && !mesh.material.userData.owned) {
      const m = mesh.material.clone();
      m.userData.owned = true;
      m.userData.baseEmissive = mesh.material.userData.baseEmissive.clone();
      m.userData.baseIntensity = mesh.material.userData.baseIntensity || 0;
      m.userData.lamp = false;
      mesh.material = m;
      materials.push(m);
    }
    mesh.userData.partId = id;
    remember(id, mesh.material);
    pickables.push(mesh);
    if (mesh.geometry) {
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      const radius = mesh.geometry.boundingSphere?.radius || 0;
      const minHot = Math.max(0.85, spec.semi * 0.045);
      if (radius > 0 && radius < minHot) proxy = Math.max(proxy, minHot);
      if (!labelAnchors[id] && !mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (!labelAnchors[id] && mesh.geometry.boundingBox) {
        const mark = new THREE.Object3D();
        mesh.geometry.boundingBox.getCenter(mark.position);
        mesh.add(mark);
        labelAnchors[id] = mark;
      }
    }
    if (proxy > 0) {
      const hit = new THREE.Mesh(
        new THREE.SphereGeometry(proxy, 10, 8),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
      );
      hit.userData.partId = id;
      mesh.add(hit);
      pickables.push(hit);
    }
    return mesh;
  }

  function anchor(name, s, xc, lift = 0.4) {
    const o = new THREE.Object3D();
    const p = place(spec, s, xc, 0);
    o.position.set(p.x, p.y + lift, p.z);
    side.add(o);
    labelAnchors[name] = o;
  }

  const chordAt = (s) => spec.rootChord + (spec.tipChord - spec.rootChord) * s;
  const yFrac = (s, xc, which) => {
    const t = spec.tRoot + (spec.tTip - spec.tRoot) * s;
    const f = foil(xc, t, spec.camber, spec.camberP);
    if (which === "up") return f.yu;
    if (which === "lo") return f.yl;
    return 0;
  };

  function addChunk(s0, s1) {
    const mid = (s0 + s1) / 2;
    const span = s1 - s0;
    if (span < 0.004) return;
    const ns = Math.max(1, Math.round(span * 20));
    let te = 0.992;
    const flapSpans = [spec.flaps.inboard, spec.flaps.outboard];
    if (flapSpans.some((sp) => sp && mid >= sp[0] && mid <= sp[1])) te = 0.63;
    if (spec.flaperon && mid >= spec.flaperon[0] && mid <= spec.flaperon[1]) te = 0.74;
    if (spec.aileron && mid >= spec.aileron[0] && mid <= spec.aileron[1]) te = 0.75;
    let le = 0;
    let leLo = 0;
    if (spec.slats.some((sp) => mid >= sp[0] && mid <= sp[1])) {
      le = 0.15;
      leLo = 0.15;
    }
    if (spec.kruegers.some((sp) => mid >= sp[0] && mid <= sp[1])) {
      le = 0;
      leLo = 0.16;
    }
    const up = loftWing(spec, s0, s1, [le, te], null, ns, 11);
    orientNormals(up, true);
    ensureColor(up);
    const upMesh = tag(new THREE.Mesh(up, mats.wingUpper), "wing");
    side.add(upMesh);
    upperSkins.push(upMesh);
    pressureMeshes.push(upMesh);

    const lo = loftWing(spec, s0, s1, null, [leLo, te], ns, 11);
    orientNormals(lo, false);
    ensureColor(lo);
    const loMesh = tag(new THREE.Mesh(lo, mats.wing), "wing");
    side.add(loMesh);
    pressureMeshes.push(loMesh);

    if (le > 0.04) {
      side.add(tag(new THREE.Mesh(loftWing(spec, s0, s1, [le - 0.01, le + 0.012], [le - 0.01, le + 0.012], ns, 1), mats.cove), "wing"));
    }
    if (te < 0.9) {
      side.add(tag(new THREE.Mesh(loftWing(spec, s0, s1, [te - 0.02, te], [te - 0.02, te], ns, 1), mats.cove), "wing"));
    }
  }

  function hingeMesh(geo, id, material, s0, s1, xc, offset = 0) {
    if (offset) {
      geo.computeVertexNormals();
      pushOut(geo, offset);
    }
    const frame = toHinge(geo, spec, s0, s1, xc);
    ensureColor(geo);
    const pivot = new THREE.Group();
    pivot.position.copy(frame.origin);
    pivot.quaternion.setFromRotationMatrix(frame.basis);
    const slide = new THREE.Group();
    pivot.add(slide);
    const mesh = new THREE.Mesh(geo, material);
    slide.add(mesh);
    tag(mesh, id);
    side.add(pivot);
    return { pivot, slide, mesh, chord: chordAt((s0 + s1) / 2), s0, s1 };
  }

  const cuts = new Set([0.08, 0.99]);
  for (const sp of [...spec.slats, ...spec.kruegers, spec.flaps.inboard, spec.flaps.outboard, spec.flaperon, spec.aileron]) {
    if (!sp) continue;
    cuts.add(Math.max(0.08, sp[0]));
    cuts.add(Math.min(0.99, sp[1]));
  }
  const pts = [...cuts].sort((a, b) => a - b);
  for (let i = 0; i < pts.length - 1; i++) addChunk(pts[i], pts[i + 1]);

  const slatUnits = spec.slats.map(([s0, s1]) => {
    const geo = loftWing(spec, s0, s1, [0, 0.162], [0, 0.162], 4, 7);
    const unit = hingeMesh(geo, "slat", mats.slat, s0, s1, 0.155, 0.018);
    pressureMeshes.push(unit.mesh);
    return unit;
  });

  const kruegerUnits = spec.kruegers.map(([s0, s1]) =>
    hingeMesh(loftPlate(spec, s0, s1, 0, 0.16, 3, 5, 0.065), "krueger", mats.krueger, s0, s1, 0.16, 0),
  );

  function addFlap(span, id) {
    if (!span) return null;
    const [s0, s1] = span;
    const unit = hingeMesh(loftWing(spec, s0, s1, [0.645, 0.995], [0.645, 0.995], 5, 7), id, mats.flap, s0, s1, 0.645, 0.01);
    pressureMeshes.push(unit.mesh);
    return unit;
  }
  const flapIn = addFlap(spec.flaps.inboard, "flap-in");
  const flapOut = addFlap(spec.flaps.outboard, "flap-out");

  let flaperon = null;
  if (spec.flaperon) {
    const [s0, s1] = spec.flaperon;
    flaperon = hingeMesh(loftWing(spec, s0, s1, [0.75, 0.995], [0.75, 0.995], 3, 5), "flaperon", mats.flap, s0, s1, 0.75, 0.01);
  }
  let aileron = null;
  if (spec.aileron) {
    const [s0, s1] = spec.aileron;
    aileron = hingeMesh(loftWing(spec, s0, s1, [0.76, 0.998], [0.76, 0.998], 4, 5), "aileron", mats.flap, s0, s1, 0.76, 0.01);
  }

  const spoilerUnits = [];
  const addSpoilers = (list, id) => {
    for (const [s0, s1] of list) {
      const geo = loftWing(spec, s0, s1, [0.56, 0.74], null, 2, 4);
      orientNormals(geo, true);
      spoilerUnits.push({ ...hingeMesh(geo, id, mats.spoiler, s0, s1, 0.56, 0.04), id });
    }
  };
  addSpoilers(spec.spoilers.ground, "spoiler-ground");
  addSpoilers(spec.spoilers.flight, "spoiler-flight");

  function addCanoe(host, s) {
    if (!host) return;
    const p = place(spec, s, 0.84, yFrac(s, 0.84, "lo"));
    const inv = new THREE.Matrix4().makeRotationFromQuaternion(host.pivot.quaternion).invert();
    const local = p.clone().sub(host.pivot.position).applyMatrix4(inv);
    const canoe = new THREE.Mesh(new THREE.SphereGeometry(0.38, 12, 10), mats.canoe);
    canoe.scale.set(0.62, 0.42, 1.85);
    canoe.position.copy(local);
    canoe.position.y -= 0.26;
    host.slide.add(canoe);
    tag(canoe, "canoe");
  }
  for (const s of spec.canoes) {
    const inboard = spec.flaps.inboard && s >= spec.flaps.inboard[0] && s <= spec.flaps.inboard[1];
    addCanoe(inboard ? flapIn : flapOut, s);
  }

  buildTip();
  buildEngine();
  buildGear();
  buildFuel();
  buildDetails();
  buildFuselage();
  buildGuides();

  function buildTip() {
    const le = place(spec, 1, 0, 0);
    const te = place(spec, 1, 1, 0);
    const chord = te.clone().sub(le);
    const group = new THREE.Group();
    if (spec.tip === "rake") {
      const sections = [];
      const nS = 7;
      const nC = 10;
      for (let i = 0; i <= nS; i++) {
        const t = i / nS;
        const span = t * spec.rakeSpan;
        const ch = chord.length() * (1 - t * 0.62);
        const x = le.x + span;
        const y = le.y + Math.tan((spec.dihedral * Math.PI) / 180) * span;
        const zLe = le.z - Math.tan((spec.rakeSweep * Math.PI) / 180) * span;
        const ring = [];
        for (let j = 0; j <= nC; j++) {
          const xc = j / nC;
          const f = foil(xc, 0.09, 0.015, 0.4);
          ring.push(new THREE.Vector3(x, y + f.yu * ch, zLe - xc * ch));
        }
        for (let j = nC; j >= 0; j--) {
          const xc = j / nC;
          const f = foil(xc, 0.09, 0.015, 0.4);
          ring.push(new THREE.Vector3(x, y + f.yl * ch, zLe - xc * ch));
        }
        sections.push(ring);
      }
      const geo = loftClosed(sections);
      group.add(tag(new THREE.Mesh(geo, mats.wing), "winglet"));
    } else {
      group.add(scimitar(1, spec.wingletH, 0.55, 0.42));
      group.add(scimitar(-1, spec.wingletV, 0.35, 0.7));
    }
    side.add(group);

    function scimitar(dir, height, sweep, shrink) {
      const sections = [];
      const nS = 8;
      const nC = 8;
      for (let i = 0; i <= nS; i++) {
        const t = i / nS;
        const ch = chord.length() * (1 - t * shrink);
        const rise = dir * (1 - Math.cos(t * Math.PI * 0.5)) * height;
        const x = le.x + t * 0.35;
        const y = le.y + rise;
        const zLe = le.z - t * height * sweep;
        const ring = [];
        for (let pass = 0; pass < 2; pass++) {
          const sign = pass === 0 ? 1 : -1;
          const js = pass === 0 ? [...Array(nC + 1).keys()] : [...Array(nC + 1).keys()].reverse();
          for (const j of js) {
            const xc = j / nC;
            const f = foil(xc, 0.12, 0.02, 0.4);
            const thick = (sign > 0 ? f.yu : f.yl) * ch;
            ring.push(new THREE.Vector3(x + thick, y, zLe - xc * ch));
          }
        }
        sections.push(ring);
      }
      return tag(new THREE.Mesh(loftClosed(sections), mats.wing), "winglet");
    }
  }

  function loftClosed(sections) {
    const nS = sections.length - 1;
    const nC = sections[0].length - 1;
    const positions = [];
    const uvs = [];
    const indices = [];
    sections.forEach((ring, i) => {
      ring.forEach((p, j) => {
        positions.push(p.x, p.y, p.z);
        uvs.push(i / Math.max(1, nS), j / Math.max(1, nC));
      });
    });
    const cols = nC + 1;
    for (let i = 0; i < nS; i++) {
      for (let j = 0; j < nC; j++) {
        const a = i * cols + j;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  function buildEngine() {
    const s = spec.engineS;
    const mount = place(spec, s, 0.36, yFrac(s, 0.36, "lo"));
    const engine = new THREE.Group();
    engine.position.copy(mount);
    side.add(engine);

    const pylon = tag(
      new THREE.Mesh(new THREE.BoxGeometry(0.46, spec.pylonDrop, spec.nacelleLen * 0.42), mats.metal),
      "pylon",
    );
    pylon.position.set(0, -spec.pylonDrop / 2, -0.15);
    engine.add(pylon);

    const nacelle = new THREE.Group();
    nacelle.position.y = -spec.pylonDrop;
    engine.add(nacelle);

    const len = spec.nacelleLen;
    const R = spec.nacelleR;
    const cowlGeo = new THREE.CylinderGeometry(R, R * 0.94, len * 0.62, 28, 1, true);
    cowlGeo.rotateX(Math.PI / 2);
    const cowl = tag(new THREE.Mesh(cowlGeo, mats.nacelle), "nacelle");
    cowl.position.z = len * 0.12;
    if (spec.flatBottom) cowl.scale.y = 0.9;
    nacelle.add(cowl);

    const lipGeo = new THREE.TorusGeometry(R * 0.92, R * 0.14, 10, 28);
    const lip = tag(new THREE.Mesh(lipGeo, mats.metal), "nacelle");
    lip.position.z = len * 0.12 + len * 0.31;
    nacelle.add(lip);

    const inlet = new THREE.Mesh(new THREE.CircleGeometry(R * 0.78, 24), mats.dark);
    inlet.position.z = lip.position.z - 0.08;
    nacelle.add(inlet);

    fanPivot = new THREE.Group();
    fanPivot.position.z = lip.position.z - 0.28;
    nacelle.add(fanPivot);
    const spinnerGeo = new THREE.ConeGeometry(spec.fanRadius * 0.2, spec.fanRadius * 0.62, 16);
    spinnerGeo.rotateX(Math.PI / 2);
    spinnerGeo.translate(0, 0, spec.fanRadius * 0.2);
    fanPivot.add(tag(new THREE.Mesh(spinnerGeo, mats.metal), "fan"));
    const bladeGeo = new THREE.BoxGeometry(spec.fanRadius * 0.07, spec.fanRadius * 0.78, spec.fanRadius * 0.12);
    bladeGeo.translate(0, spec.fanRadius * 0.52, 0);
    const blades = new THREE.InstancedMesh(bladeGeo, mats.blade, spec.fanBlades);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < spec.fanBlades; i++) {
      dummy.rotation.set(0, 0, (i / spec.fanBlades) * Math.PI * 2);
      dummy.updateMatrix();
      blades.setMatrixAt(i, dummy.matrix);
    }
    fanPivot.add(blades);
    tag(blades, "fan");

    const nozzle = new THREE.Mesh(new THREE.ConeGeometry(R * 0.28, len * 0.28, 16), mats.dark);
    nozzle.rotation.x = -Math.PI / 2;
    nozzle.position.z = -len * 0.28;
    nacelle.add(nozzle);

    if (spec.chevrons) {
      const chev = chevronMesh(R * 0.98, 14, R * 0.28);
      chev.position.z = len * 0.12 - len * 0.28;
      nacelle.add(tag(chev, "chevron"));
    }

    const sleeveGeo = new THREE.CylinderGeometry(R * 1.01, R * 0.96, len * 0.28, 28, 1, true);
    sleeveGeo.rotateX(Math.PI / 2);
    const sleeve = new THREE.Group();
    sleeve.position.z = len * 0.12 - len * 0.22;
    nacelle.add(sleeve);
    const sleeveMesh = tag(new THREE.Mesh(sleeveGeo, mats.nacelle), "reverser");
    if (spec.flatBottom) sleeveMesh.scale.y = 0.9;
    sleeve.add(sleeveMesh);
    const doors = [];
    for (let i = 0; i < 4; i++) {
      const door = new THREE.Mesh(new THREE.BoxGeometry(R * 0.7, 0.06, R * 0.36), mats.metal);
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      door.position.set(Math.cos(ang) * R * 0.45, Math.sin(ang) * R * 0.45, 0.02);
      door.rotation.z = ang;
      sleeve.add(door);
      tag(door, "reverser");
      doors.push(door);
    }
    reverserApi = (k) => {
      sleeve.position.z = len * 0.12 - len * 0.22 - k * Math.min(1.05, len * 0.16);
      doors.forEach((door, i) => {
        door.rotation.z = (i % 2 === 0 ? 1 : -1) * k * 0.9;
      });
    };
  }

  function chevronMesh(radius, count, amp) {
    const verts = [];
    const idx = [];
    const push = (a, z, r) => {
      verts.push(Math.cos(a) * r, Math.sin(a) * r, z);
      return verts.length / 3 - 1;
    };
    for (let i = 0; i < count; i++) {
      const a0 = (i / count) * Math.PI * 2;
      const a1 = ((i + 0.5) / count) * Math.PI * 2;
      const a2 = ((i + 1) / count) * Math.PI * 2;
      for (const r of [radius, radius * 0.86]) {
        const b0 = push(a0, 0, r);
        const tip = push(a1, -amp, r);
        const b2 = push(a2, 0, r);
        idx.push(b0, tip, b2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, mats.metal);
  }

  function buildGear() {
    const s = spec.gearS;
    const mount = place(spec, s, 0.5, yFrac(s, 0.5, "lo"));
    const pivot = new THREE.Group();
    pivot.position.copy(mount);
    side.add(pivot);
    const leg = new THREE.Group();
    pivot.add(leg);
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, spec.gearLen, 10), mats.gear);
    strut.position.y = -spec.gearLen / 2;
    leg.add(strut);
    tag(strut, "gear-bay");
    const wheelGeo = new THREE.CylinderGeometry(0.48, 0.48, 0.26, 18);
    wheelGeo.rotateZ(Math.PI / 2);
    for (const x of [-0.34, 0.34]) {
      const w = new THREE.Mesh(wheelGeo, mats.tire);
      w.position.set(x, -spec.gearLen, 0.05);
      leg.add(w);
      tag(w, "gear-bay");
    }
    const bay = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.28, 2.1), mats.dark);
    bay.position.copy(mount);
    bay.position.y += 0.05;
    side.add(tag(bay, "gear-bay"));

    const doors = [];
    for (const sign of [-1, 1]) {
      const hinge = new THREE.Group();
      hinge.position.set(mount.x + sign * 0.48, mount.y - 0.02, mount.z);
      side.add(hinge);
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 1.7), mats.fairing);
      door.position.x = sign * 0.25;
      hinge.add(door);
      tag(door, "gear-bay");
      doors.push({ hinge, sign });
    }
    gearApi = (g) => {
      pivot.rotation.z = (1 - g) * -1.2;
      const open = g > 0.15 ? 1 : 0;
      for (const d of doors) d.hinge.rotation.z = d.sign * open * 1.15;
    };
  }

  function buildFuel() {
    const geo = loftWing(spec, 0.16, 0.88, [0.22, 0.56], [0.22, 0.56], 14, 6, 0.55);
    const fuel = new THREE.Mesh(geo, mats.fuel);
    fuel.renderOrder = 2;
    side.add(tag(fuel, "fuel"));

    const s = 0.97;
    const ventPos = place(spec, s, 0.35, yFrac(s, 0.35, "up"));
    const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.28, 8), mats.metal);
    vent.position.copy(ventPos);
    vent.position.y += 0.16;
    side.add(tag(vent, "fuel-vent", 0.34));

    if (spec.has.includes("fuel-dump")) {
      const d = place(spec, 0.8, 0.96, yFrac(0.8, 0.96, "lo"));
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.45, 8), mats.metal);
      nozzle.rotation.x = Math.PI / 2;
      nozzle.position.copy(d);
      nozzle.position.z -= 0.22;
      side.add(tag(nozzle, "fuel-dump", 0.36));
    }
  }

  function buildDetails() {
    const wickGeo = new THREE.CylinderGeometry(0.012, 0.004, 0.2, 5);
    wickGeo.rotateX(Math.PI / 2);
    wickGeo.translate(0, 0, -0.1);
    const wickSpots = [0.74, 0.8, 0.86, 0.92, 0.97];
    for (const s of wickSpots) {
      const p = place(spec, s, 0.99, 0);
      const w = new THREE.Mesh(wickGeo, mats.wick);
      w.position.copy(p);
      side.add(tag(w, "static-wick", 0.28));
    }

    const vgGeo = new THREE.BoxGeometry(0.06, 0.12, 0.16);
    for (let i = 0; i < 9; i++) {
      const s = 0.7 + i * 0.025;
      const p = place(spec, s, 0.5, yFrac(s, 0.5, "up"));
      const vg = new THREE.Mesh(vgGeo, mats.vg);
      vg.position.copy(p);
      vg.position.y += 0.06;
      vg.rotation.y = 0.35;
      side.add(tag(vg, "vortex-gen", 0.22));
    }

    addLamp(side, place(spec, 0.985, 0.08, yFrac(0.985, 0.08, "up")), 0x3dff88, "nav-light", "nav", 0.12, 1.1);
    addLamp(side, place(spec, 0.99, 0.2, 0.02), 0xf4fbff, "strobe", "strobe", 0.1, 1.4);
    const logoPos = place(spec, 0.22, 0.42, yFrac(0.22, 0.42, "up"));
    const logo = addLamp(side, logoPos, 0xfff1cc, "logo-light", "logo", 0.1, 0.8);
    const logoBeam = beamCone(spec.semi * 0.55, 1.1, 0xffe7b0);
    logoBeam.rotation.x = Math.PI / 2 + 0.55;
    logoBeam.rotation.y = 0.45;
    logo.add(logoBeam);
    lamps[lamps.length - 1].beam = logoBeam;

    addLamp(side, place(spec, 0.16, 0.02, yFrac(0.16, 0.02, "up")), 0xfff6e8, "landing-light", "ldg", 0.16, 1.3);
    const turn = addLamp(side, place(spec, 0.2, 0.04, yFrac(0.2, 0.04, "up")), 0xfff6e8, "turnoff-light", "turnoff", 0.13, 1.1);
    const turnBeam = beamCone(4.5, 0.7, 0xfff4d2);
    turnBeam.rotation.x = Math.PI / 2;
    turnBeam.rotation.y = -0.7;
    turn.add(turnBeam);
    lamps[lamps.length - 1].beam = turnBeam;
  }

  function addLamp(parent, pos, color, id, key, radius, glowScale) {
    const m = mat(color, {
      map: false,
      metal: 0.05,
      rough: 0.25,
      emissive: color,
      eInt: 0.7,
      lamp: true,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 10), m);
    mesh.position.copy(pos);
    parent.add(mesh);
    tag(mesh, id, 0.32);
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glow,
        color,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    sprite.scale.setScalar(glowScale);
    mesh.add(sprite);
    const lamp = { mat: m, sprite, key, id, glow: glowScale, beam: null };
    lamps.push(lamp);
    if (id === "nav-light") {
      navMat = m;
      navSprite = sprite;
    }
    return mesh;
  }

  function buildFuselage() {
    const fuse = new THREE.Group();
    fuse.position.set(0, spec.fuseY, spec.fuseLen * 0.08);
    pitch.add(fuse);
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(spec.fuseR, spec.fuseR, spec.fuseLen, 36, 1, false),
      mats.fuse,
    );
    barrel.rotation.x = Math.PI / 2;
    fuse.add(tag(barrel, "fuselage"));
    const nose = new THREE.Mesh(new THREE.SphereGeometry(spec.fuseR, 28, 18), mats.fuse);
    nose.scale.set(1, 1, 1.35);
    nose.position.z = spec.fuseLen / 2;
    fuse.add(tag(nose, "fuselage"));
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(spec.fuseR + 0.02, spec.fuseR + 0.02, 0.42, 36, 1, true),
      mats.band,
    );
    band.rotation.x = Math.PI / 2;
    band.position.y = spec.fuseR * 0.18;
    fuse.add(band);
    const stripe = new THREE.Mesh(
      new THREE.CylinderGeometry(spec.fuseR + 0.025, spec.fuseR + 0.025, 0.1, 36, 1, true),
      mats.stripe,
    );
    stripe.rotation.x = Math.PI / 2;
    stripe.position.y = spec.fuseR * 0.18 - 0.28;
    fuse.add(stripe);

    const fair = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), mats.fairing);
    fair.scale.set(spec.fuseR * 0.55, spec.fuseR * 0.38, spec.fuseR * 0.95);
    fair.position.set(spec.fuseR * 0.72, spec.rootY + 0.15, -0.2);
    side.add(tag(fair, "root-fairing"));

    const noseZ = fuse.position.z + spec.fuseLen / 2 + spec.fuseR * 1.5;
    for (const sign of [-1, 1]) {
      const pitot = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.55, 8), mats.metal);
      pitot.rotation.x = Math.PI / 2;
      pitot.position.set(sign * spec.fuseR * 0.45, spec.fuseY - spec.fuseR * 0.15, noseZ);
      pitch.add(tag(pitot, "pitot", 0.28));
    }

    const vhf = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.28, 0.16), mats.band);
    vhf.position.set(0, spec.fuseY + spec.fuseR + 0.12, fuse.position.z + 1.2);
    pitch.add(tag(vhf, "antenna-vhf", 0.3));
    const gps = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8), mats.metal);
    gps.scale.set(1.4, 0.35, 1.4);
    gps.position.set(-0.4, spec.fuseY + spec.fuseR + 0.03, fuse.position.z - 0.6);
    pitch.add(tag(gps, "antenna-gps", 0.28));

    const inspectPos = new THREE.Vector3(spec.fuseR - 0.02, spec.fuseY + spec.fuseR * 0.35, fuse.position.z + 2.4);
    const inspect = addLamp(side, inspectPos, 0xfff4d8, "inspect-light", "inspect", 0.1, 0.7);
    const inspectBeam = beamCone(spec.semi * 0.45, 0.85, 0xfff1cc);
    inspectBeam.rotation.z = Math.PI / 2;
    inspectBeam.rotation.y = -0.35;
    inspect.add(inspectBeam);
    lamps[lamps.length - 1].beam = inspectBeam;

    addLamp(
      pitch,
      new THREE.Vector3(0, spec.fuseY + spec.fuseR + 0.05, fuse.position.z - 1.5),
      0xff2a3c,
      "beacon",
      "beacon",
      0.1,
      0.9,
    );
  }

  function buildGuides() {
    overlay = new THREE.Group();
    side.add(overlay);
    overlay.visible = false;
    const cyan = 0x8ee7ff;
    const amber = 0xffc56d;
    const rootS = Math.max(0.12, spec.fuseR / spec.semi + 0.01);
    const qcRoot = place(spec, rootS, 0.25, 0);
    const qcTip = place(spec, 1, 0.25, 0);
    overlay.add(tube(qcRoot.clone().setY(qcRoot.y + 0.15), qcTip.clone().setY(qcTip.y + 0.15), 0.035, cyan));
    anchor("span", 0.55, 0.25, 0.8);

    const sweep = (spec.sweep * Math.PI) / 180;
    const arcR = Math.min(3.2, spec.semi * 0.22);
    const center = qcRoot.clone();
    center.y += 0.05;
    overlay.add(arcStrip(center, new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), arcR, 0, sweep, amber, 0.03));
    const midA = sweep * 0.5;
    const sweepAnchor = new THREE.Object3D();
    sweepAnchor.position.copy(center).add(new THREE.Vector3(Math.cos(midA) * (arcR + 0.35), 0.2, -Math.sin(midA) * (arcR + 0.35)));
    side.add(sweepAnchor);
    labelAnchors.sweep = sweepAnchor;

    const dih = (spec.dihedral * Math.PI) / 180;
    overlay.add(arcStrip(center, new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), arcR * 0.72, 0, dih, 0x9dffc8, 0.03));
    labelAnchors.dihedral = anchorObject(center.clone().add(new THREE.Vector3(Math.cos(dih / 2) * arcR, Math.sin(dih / 2) * arcR + 0.25, 0)));

    const rootLe = place(spec, rootS, 0, 0);
    const rootTe = place(spec, rootS, 1, 0);
    const tipLe = place(spec, 1, 0, 0);
    const tipTe = place(spec, 1, 1, 0);
    overlay.add(tube(rootLe, rootTe, 0.03, amber));
    overlay.add(tube(tipLe, tipTe, 0.028, amber));
    labelAnchors.rootChord = anchorObject(rootLe.clone().lerp(rootTe, 0.5).setY(rootLe.y + 0.45));
    labelAnchors.tipChord = anchorObject(tipLe.clone().lerp(tipTe, 0.5).setY(tipLe.y + 0.4));

    const section = [];
    const s = 0.58;
    for (let i = 0; i <= 28; i++) {
      const xc = i / 28;
      section.push(place(spec, s, xc, yFrac(s, xc, "up")));
    }
    for (let i = 28; i >= 0; i--) {
      const xc = i / 28;
      section.push(place(spec, s, xc, yFrac(s, xc, "lo")));
    }
    const secGeo = new THREE.BufferGeometry().setFromPoints(section);
    overlay.add(new THREE.Line(secGeo, new THREE.LineBasicMaterial({ color: 0xfff2c6, toneMapped: false })));
    const camber = [];
    for (let i = 0; i <= 20; i++) {
      const xc = i / 20;
      const t = spec.tRoot + (spec.tTip - spec.tRoot) * s;
      const f = foil(xc, t, spec.camber, spec.camberP);
      camber.push(place(spec, s, xc, f.yc));
    }
    overlay.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(camber), new THREE.LineBasicMaterial({ color: 0xff8d6b, toneMapped: false })));
    anchor("section", s, 0.3, 0.7);
  }

  function anchorObject(pos) {
    const o = new THREE.Object3D();
    o.position.copy(pos);
    side.add(o);
    return o;
  }

  function setSide(which) {
    const left = which === "left";
    side.scale.x = left ? -1 : 1;
    const color = new THREE.Color(left ? 0xff3355 : 0x3dff88);
    if (navMat) {
      navMat.color.copy(color);
      navMat.emissive.copy(color);
    }
    if (navSprite) navSprite.material.color.copy(color);
  }

  function highlight(id) {
    selected = id;
    for (const [pid, list] of idMats) {
      const on = pid === id;
      for (const m of list) {
        if (m.userData.lamp) continue;
        m.emissive.set(on ? 0x19d0ff : m.userData.baseEmissive);
        m.emissiveIntensity = on ? 0.62 : m.userData.baseIntensity;
      }
    }
  }

  let pressureApplied = -1;
  function paintPressure(amount) {
    if (Math.abs(amount - pressureApplied) < 0.02) return;
    pressureApplied = amount;
    for (const mesh of pressureMeshes) {
      const col = mesh.geometry.attributes.color;
      const nor = mesh.geometry.attributes.normal;
      if (!col || !nor) continue;
      for (let i = 0; i < nor.count; i++) {
        const up = THREE.MathUtils.clamp(nor.getY(i) * 1.35, -1, 1) * 0.5 + 0.5;
        const sr = THREE.MathUtils.lerp(1, 0.48, up);
        const sg = THREE.MathUtils.lerp(0.68, 0.84, up);
        const sb = THREE.MathUtils.lerp(0.52, 1, up);
        col.setXYZ(
          i,
          THREE.MathUtils.lerp(1, sr, amount),
          THREE.MathUtils.lerp(1, sg, amount),
          THREE.MathUtils.lerp(1, sb, amount),
        );
      }
      col.needsUpdate = true;
    }
  }

  const tmp = new THREE.Vector3();
  function sampleWorld(s, xc, which, target = tmp) {
    target.copy(place(spec, s, xc, yFrac(s, xc, which === "mid" ? "mid" : which)));
    side.localToWorld(target);
    return target;
  }

  function update(config, time) {
    const rad = THREE.MathUtils.degToRad;
    const ail = config.reduced ? 0 : Math.sin(time * 0.75) * 7;
    for (const unit of slatUnits) {
      unit.pivot.rotation.x = rad(config.slat);
      unit.slide.position.z = config.slatSlide * unit.chord * 0.15;
    }
    for (const unit of kruegerUnits) unit.pivot.rotation.x = rad(config.krueger * 78);
    const fowler = (unit, deg) => {
      if (!unit) return;
      unit.pivot.rotation.x = -rad(deg);
      unit.slide.position.z = -(deg / 40) * unit.chord * 0.16;
    };
    fowler(flapIn, config.flap);
    fowler(flapOut, config.flap);
    if (flaperon) {
      flaperon.pivot.rotation.x = -rad(config.flap * 0.42 + ail);
      flaperon.slide.position.z = -(config.flap / 40) * flaperon.chord * 0.05;
    }
    if (aileron) aileron.pivot.rotation.x = -rad(ail);
    for (const unit of spoilerUnits) {
      const deg = unit.id === "spoiler-ground" ? config.groundSpoiler : config.flightSpoiler;
      unit.pivot.rotation.x = rad(deg);
    }
    if (gearApi) gearApi(config.gear);
    if (reverserApi) reverserApi(config.reverser);
    if (fanPivot) fanPivot.rotation.z = time * (6 + config.thrust * 36);

    const night = !!config.night;
    const strobePhase = time % 1.25;
    const strobeOn = strobePhase < 0.055 || (strobePhase > 0.14 && strobePhase < 0.2);
    const beaconOn = time % 1.05 < 0.09;
    for (const lamp of lamps) {
      let on = true;
      if (lamp.key === "ldg") on = config.ldg > 0.45;
      else if (lamp.key === "turnoff") on = config.turnoff > 0.45;
      else if (lamp.key === "strobe") on = config.strobe > 0.45 && strobeOn;
      else if (lamp.key === "logo") on = config.logo > 0.4;
      else if (lamp.key === "inspect") on = config.inspect > 0.4;
      else if (lamp.key === "beacon") on = beaconOn;
      const bright = on ? (night ? 2.5 : 0.8) : 0.035;
      lamp.mat.emissiveIntensity = bright * (lamp.id === selected ? 1.4 : 1);
      if (lamp.sprite) {
        const sc = on ? (night ? 1.2 : 0.5) * lamp.glow * (lamp.id === selected ? 1.55 : 1) : 0.02;
        lamp.sprite.scale.setScalar(sc);
        lamp.sprite.material.opacity = on ? 0.95 : 0;
      }
      if (lamp.beam) lamp.beam.visible = on && night;
    }

    paintPressure(config.pressure);
    mats.wingUpper.transparent = config.cutaway;
    mats.wingUpper.opacity = config.cutaway ? 0.12 : 1;
    mats.wingUpper.depthWrite = !config.cutaway;
    mats.wingUpper.needsUpdate = true;
    const ray = config.cutaway ? () => {} : THREE.Mesh.prototype.raycast;
    for (const mesh of upperSkins) mesh.raycast = ray;
    if (overlay) overlay.visible = !!config.geometry;
    mats.fuel.opacity = config.cutaway ? 0.52 : 0.14;
  }

  function dispose() {
    const geos = new Set();
    root.traverse((obj) => {
      if (obj.geometry && !geos.has(obj.geometry)) {
        geos.add(obj.geometry);
        obj.geometry.dispose();
      }
    });
    const seen = new Set();
    for (const m of materials) {
      if (seen.has(m)) continue;
      seen.add(m);
      m.dispose();
    }
    glow.dispose();
    panels.dispose();
  }

  function focusOf(id) {
    const mark = labelAnchors[id];
    if (!mark) return null;
    root.updateMatrixWorld(true);
    return mark.getWorldPosition(new THREE.Vector3());
  }

  return {
    object: root,
    pitch,
    side,
    pickables,
    labelAnchors,
    setSide,
    highlight,
    update,
    sampleWorld,
    focusOf,
    spec,
    dispose,
  };
}
