import * as THREE from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";
import { createAircraft, makeRadialTexture } from "./aircraft.js";
import { PHASES, forces, samplePhase } from "./aero.js";
import { GROUPS, MODELS, article, partName } from "./content.js";
import { foil } from "./geom.js";

const $ = (id) => document.getElementById(id);
const canvas = $("c");
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const state = {
  modelId: "b738",
  side: "right",
  phase: 1,
  night: false,
  geometry: false,
  pressure: false,
  flow: true,
  cutaway: false,
  stall: false,
  aoa: null,
  ktas: null,
  altFt: null,
  part: null,
};

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
  powerPreference: "high-performance",
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setClearColor(0x000000, 0);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.08, 800);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.rotateSpeed = 0.85;
controls.zoomSpeed = 0.85;
controls.maxPolarAngle = Math.PI * 0.94;
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

const hemi = new THREE.HemisphereLight(0xeef3f8, 0x8a8176, 1.05);
const key = new THREE.DirectionalLight(0xffffff, 2.35);
key.position.set(18, 28, 20);
const fill = new THREE.DirectionalLight(0xc5d7ea, 0.7);
fill.position.set(-16, 6, -14);
const belly = new THREE.DirectionalLight(0xf2f6fa, 0.85);
belly.position.set(4, -18, 10);
scene.add(hemi, key, fill, belly);

const floorMat = new THREE.MeshBasicMaterial({
  map: makeGrid(),
  transparent: true,
  opacity: 0.9,
  depthWrite: false,
});
const floor = new THREE.Mesh(new THREE.CircleGeometry(1, 48), floorMat);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

const flowGroup = new THREE.Group();
scene.add(flowGroup);
const flowMat = new THREE.LineBasicMaterial({
  color: 0xb7f3ff,
  transparent: true,
  opacity: 0.55,
  toneMapped: false,
});
const pointTex = makeRadialTexture();
const markerGeo = new THREE.BufferGeometry();
const markerMat = new THREE.PointsMaterial({
  size: 0.18,
  map: pointTex,
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  color: 0xd8f7ff,
  toneMapped: false,
});
const markers = new THREE.Points(markerGeo, markerMat);
flowGroup.add(markers);
const vortexGeo = new THREE.BufferGeometry();
const vortexMat = new THREE.PointsMaterial({
  size: 0.22,
  map: pointTex,
  transparent: true,
  opacity: 0.7,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  color: 0x9ad7ff,
  toneMapped: false,
});
const vortex = new THREE.Points(vortexGeo, vortexMat);
vortexGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(80 * 3), 3));
flowGroup.add(vortex);

const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 2, 0x8ee7ff, 0.5, 0.28);
scene.add(arrow);

let aircraft = null;
let flowKey = "";
let flowCurves = [];
const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();
const tmp3 = new THREE.Vector3();

function makeGrid() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const g = c.getContext("2d");
  g.fillStyle = "#0d1218";
  g.fillRect(0, 0, 512, 512);
  g.strokeStyle = "rgba(140, 176, 196, 0.16)";
  for (let i = 0; i <= 512; i += 32) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, 512);
    g.stroke();
    g.beginPath();
    g.moveTo(0, i);
    g.lineTo(512, i);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const focusTmp = new THREE.Vector3();
let focusWorld = null;

function resize() {
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  const phone = Math.min(w, h) <= 500 || w <= 932;
  const dpr = Math.min(window.devicePixelRatio || 1, phone ? 1.5 : 2);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  const landscape = w > h;
  camera.fov = w < 900 ? (landscape ? 42 : 48) : 36;
  camera.updateProjectionMatrix();
}

function visibleBand() {
  const header = document.querySelector(".top")?.getBoundingClientRect();
  const dock = $("dock")?.getBoundingClientRect();
  const sheet = [...document.querySelectorAll(".sheet")].find((el) => !el.hidden);
  const top = (header?.bottom || 0) + 4;
  const sheetTop = sheet ? sheet.getBoundingClientRect().top : Infinity;
  const dockTop = dock ? dock.top : window.innerHeight;
  const bottom = Math.min(dockTop, sheetTop) - 6;
  return { top, bottom, height: Math.max(64, bottom - top) };
}

function aimIntoBand() {
  const band = visibleBand();
  const goal = (band.top + band.bottom) / 2;
  const mid = window.innerHeight / 2;
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  camera.setViewOffset(w, h, 0, mid - goal, w, h);
  camera.updateProjectionMatrix();
}

function frameCamera(spec, side, reset) {
  const sign = side === "left" ? -1 : 1;
  const s = spec.semi;
  controls.minDistance = s * 0.35;
  controls.maxDistance = s * 4.2;
  const belly = spec.fuseY - spec.fuseR;
  const wheels = spec.rootY - spec.gearLen - 0.6;
  floor.position.y = Math.min(belly, wheels) - 0.45;
  floor.scale.setScalar(s * 2.4);
  floor.position.x = sign * s * 0.35;
  floor.position.z = -s * 0.1;
  if (!reset) {
    controls.update();
    return;
  }
  resize();
  const aspect = Math.max(0.2, camera.aspect);
  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
  const band = visibleBand();
  const span = s * 1.35;
  const distW = span / 2 / Math.tan(hFov / 2) / 0.82;
  const bandFrac = Math.max(0.28, band.height / window.innerHeight);
  const distH = (spec.rootChord * 1.1) / Math.tan(vFov / 2) / bandFrac;
  const dist = Math.max(distW, distH * 0.72, s * 0.9);
  const target = new THREE.Vector3(sign * s * 0.46, spec.rootY + 0.15, -s * 0.28);
  const landscape = window.innerWidth > window.innerHeight;
  const dir = new THREE.Vector3(sign * (landscape ? 0.15 : 0.42), landscape ? 0.22 : 0.3, 1).normalize();
  controls.target.copy(target);
  camera.position.copy(target).addScaledVector(dir, dist);
  aimIntoBand();
  controls.update();
}

function revealSelection(worldPoint) {
  if (!worldPoint || !aircraft) return;
  frameCamera(aircraft.spec, state.side, true);
  const dist = camera.position.distanceTo(controls.target);
  const sign = state.side === "left" ? -1 : 1;
  const blend = worldPoint.clone().lerp(controls.target, 0.45);
  blend.x = sign * Math.abs(blend.x);
  const offset = camera.position.clone().sub(controls.target).normalize().multiplyScalar(dist);
  controls.target.copy(blend);
  camera.position.copy(blend).add(offset);
  aimIntoBand();
  controls.update();
}

function mount(id) {
  if (aircraft) {
    scene.remove(aircraft.object);
    aircraft.dispose();
  }
  aircraft = createAircraft(MODELS[id]);
  scene.add(aircraft.object);
  aircraft.setSide(state.side);
  flowKey = "";
  renderChips();
  syncChrome();
  frameCamera(aircraft.spec, state.side, true);
  renderGeo();
  renderParts($("parts-filter").value);
  if (state.part) selectPart(state.part, false);
  else aircraft.highlight(null);
}

function snapshot() {
  const phase = samplePhase(state.phase);
  let aoa = state.aoa ?? phase.aoa;
  let ktas = state.ktas ?? phase.ktas;
  let altFt = state.altFt ?? phase.altFt;
  if (state.stall) aoa = Math.max(aoa, 18);
  const extra = (phase.groundSpoiler > 20 ? 0.08 : 0) + (phase.gear > 0.6 ? 0.02 : 0);
  const aero = forces(aircraft.spec, aoa, ktas, altFt, phase.flap, extra);
  return { phase, aoa, ktas, altFt, aero };
}

function configFrom(sample) {
  const p = sample.phase;
  return {
    flap: p.flap,
    slat: p.slat,
    slatSlide: p.slatSlide,
    krueger: p.krueger,
    flightSpoiler: p.flightSpoiler,
    groundSpoiler: p.groundSpoiler,
    gear: p.gear,
    reverser: p.reverser,
    thrust: p.thrust,
    ldg: p.ldg,
    turnoff: p.turnoff,
    strobe: p.strobe,
    logo: p.logo,
    inspect: p.inspect,
    night: state.night,
    pressure: state.pressure ? THREE.MathUtils.clamp(sample.aero.cl / 1.45, 0, 1) : 0,
    cutaway: state.cutaway,
    geometry: state.geometry,
    reduced,
  };
}

function rebuildFlow(sample) {
  for (const child of [...flowGroup.children]) {
    if (child === markers || child === vortex) continue;
    child.geometry?.dispose();
    flowGroup.remove(child);
  }
  flowCurves = [];
  if (!state.flow) return;
  const spec = aircraft.spec;
  const stations = [0.3, 0.46, 0.62, 0.78, 0.92].map((s) => Math.min(0.96, Math.max(spec.fuseR / spec.semi + 0.08, s)));
  aircraft.object.updateMatrixWorld(true);
  const stalled = sample.aero.stalled;
  const cl = Math.max(0, sample.aero.cl);
  for (const s of stations) {
    for (const band of [
      { upper: true, h: 0.05 },
      { upper: true, h: 0.16 },
      { upper: false, h: 0.08 },
    ]) {
      const le = aircraft.sampleWorld(s, 0.02, "mid", new THREE.Vector3());
      const te = aircraft.sampleWorld(s, 0.98, "mid", new THREE.Vector3());
      const aft = te.clone().sub(le);
      const chord = Math.max(0.5, aft.length());
      aft.multiplyScalar(1 / chord);
      const pts = [];
      for (let i = 0; i <= 26; i++) {
        const along = -0.35 + (i / 26) * 1.6;
        if (along < 0.04) {
          const p = le.clone().addScaledVector(aft, along * chord);
          p.y += (band.upper ? 1 : -1) * band.h * chord * (0.35 + Math.exp(along * 3) * 0.8);
          pts.push(p);
        } else if (along < 1) {
          const xc = THREE.MathUtils.clamp(along, 0.03, 0.97);
          const surf = aircraft.sampleWorld(s, xc, band.upper ? "up" : "lo", new THREE.Vector3());
          if (band.upper && stalled && xc > 0.38) {
            const k = xc - 0.38;
            surf.y += k * k * chord * 0.85;
            surf.x += Math.sin(xc * 16) * 0.04 * chord * k;
          } else {
            surf.y += (band.upper ? 1 : -1) * (0.04 + band.h * chord * 0.08);
          }
          pts.push(surf);
        } else {
          const p = te.clone().addScaledVector(aft, (along - 1) * chord);
          const wash = band.upper && stalled ? 0.35 : -0.22 * cl;
          p.y += wash * (along - 1) * chord + (band.upper ? band.h * 0.15 : -band.h * 0.1);
          pts.push(p);
        }
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(curve.getPoints(48)),
        flowMat,
      );
      flowGroup.add(line);
      flowCurves.push(curve);
    }
  }
  const count = flowCurves.length * 5;
  markerGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  markerGeo.attributes.position.needsUpdate = true;
}

function updateDynamics(sample, time) {
  flowGroup.visible = state.flow;
  const speed = 0.08 + Math.min(0.35, sample.aero.v / 900);
  if (state.flow && flowCurves.length && !reduced) {
    const pos = markerGeo.attributes.position;
    let n = 0;
    for (const curve of flowCurves) {
      for (let k = 0; k < 5; k++) {
        const u = (time * speed + k / 5) % 1;
        const p = curve.getPoint(u);
        pos.setXYZ(n++, p.x, p.y, p.z);
      }
    }
    pos.needsUpdate = true;
  }
  if (state.flow) {
    aircraft.object.updateMatrixWorld(true);
    const tip = aircraft.sampleWorld(0.98, 0.6, "mid", tmp);
    const le = aircraft.sampleWorld(0.98, 0.15, "mid", tmp2);
    const te = aircraft.sampleWorld(0.98, 0.95, "mid", tmp3);
    const aft = te.sub(le).normalize();
    const lateral = new THREE.Vector3(state.side === "left" ? -1 : 1, 0, 0);
    const up = new THREE.Vector3(0, 1, 0);
    const cl = Math.max(0, sample.aero.cl);
    const attr = vortexGeo.attributes.position;
    for (let i = 0; i < 80; i++) {
      const u = (i / 80 + time * (reduced ? 0 : 0.22)) % 1;
      const ang = u * Math.PI * 7;
      const rad = (0.05 + u * 0.9) * (0.25 + cl * 0.55);
      const p = tip.clone().addScaledVector(aft, u * (1.6 + cl * 2.2));
      p.addScaledVector(lateral, Math.cos(ang) * rad);
      p.addScaledVector(up, Math.sin(ang) * rad * 0.75);
      attr.setXYZ(i, p.x, p.y, p.z);
    }
    attr.needsUpdate = true;
    vortexMat.opacity = 0.15 + Math.min(0.75, cl * 0.4);
  }

  const origin = aircraft.sampleWorld(0.48, 0.3, "up", new THREE.Vector3());
  origin.y += 0.35;
  const cl = sample.aero.cl;
  const cd = sample.aero.cd;
  const dir = new THREE.Vector3(0, Math.max(cl, 0.05), -cd);
  if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
  dir.normalize();
  const len = THREE.MathUtils.clamp(Math.sqrt(Math.max(sample.aero.lift, 0)) / 280, 0.7, aircraft.spec.semi * 0.22);
  arrow.position.copy(origin);
  arrow.setDirection(dir);
  arrow.setLength(len, Math.min(0.8, len * 0.24), Math.min(0.45, len * 0.14));
  const col = new THREE.Color(sample.aero.stalled ? 0xff6b5a : 0x8ee7ff);
  arrow.setColor(col);
  arrow.visible = state.flow || state.pressure || state.stall || state.geometry;
}

function project(obj, el) {
  if (!obj || !el) return;
  obj.getWorldPosition(tmp);
  tmp.project(camera);
  if (tmp.z > 1) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  const x = (tmp.x * 0.5 + 0.5) * canvas.clientWidth;
  const y = (-tmp.y * 0.5 + 0.5) * canvas.clientHeight;
  el.style.transform = `translate(-50%, -130%) translate(${x}px, ${y}px)`;
}

function renderReadout(sample) {
  const a = sample.aero;
  const mach = a.mach > 0.4 ? `  ·  M${a.mach.toFixed(2)}` : "";
  $("readout").textContent = `${sample.phase.name}  ·  α ${sample.aoa.toFixed(1)}°  ·  ${Math.round(sample.ktas)} kt${mach}  ·  CL ${a.cl.toFixed(2)}  ·  L ${(a.lift / 1000).toFixed(0)} kN`;
  const phaseBtn = $("phase-toggle");
  if (phaseBtn) phaseBtn.textContent = sample.phase.name;
  $("stall-banner").hidden = !a.stalled;
  const ticks = document.querySelectorAll(".ticks button");
  ticks.forEach((btn) => {
    btn.setAttribute("aria-current", String(Number(btn.dataset.phase) === Math.round(state.phase)));
  });
}

function syncLab(sample) {
  $("lab-aoa").value = sample.aoa.toFixed(1);
  $("lab-speed").value = Math.round(sample.ktas);
  $("lab-alt").value = Math.round(sample.altFt);
  $("out-aoa").textContent = `${sample.aoa.toFixed(1)}°`;
  $("out-speed").textContent = `${Math.round(sample.ktas)} kt  ·  ${sample.aero.v.toFixed(0)} m/s`;
  $("out-alt").textContent = `${Math.round(sample.altFt).toLocaleString("en-US")} ft`;
  const a = sample.aero;
  const rho = a.rho.toFixed(3);
  const v = a.v.toFixed(1);
  const S = aircraft.spec.area.toFixed(1);
  const cl = a.cl.toFixed(2);
  const L = a.lift;
  $("lab-eq").innerHTML =
    `L = ½ ρ v² S C<sub>L</sub><br>` +
    `ρ = ${rho} kg/m³ · v = ${v} m/s · S = ${S} m² · C<sub>L</sub> = ${cl}<br>` +
    `L = ${(L / 1000).toFixed(0)} kN (${(L / 9806.65).toFixed(1)} tonnes) · D = ${(a.drag / 1000).toFixed(0)} kN · stall α ≈ ${a.aStall.toFixed(1)}°`;
  $("lab-note").textContent = a.stalled
    ? "Past the stall angle the lift coefficient falls and drag rises. The 3D streamlines detach from the upper surface."
    : "S is the full wing, both sides. This is a teaching polar: linear until stall, then a break. Flaps raise CLmax and lower the stall angle.";
  drawAirfoil($("lab-canvas"), sample.aoa, a.stalled);
  if (state.geometry) drawAirfoil($("geo-canvas"), sample.aoa, a.stalled);
}

function drawAirfoil(canvasEl, aoaDeg, stalled) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvasEl.clientWidth || canvasEl.width;
  const h = canvasEl.clientHeight || canvasEl.height;
  if (!w || !h) return;
  canvasEl.width = Math.round(w * dpr);
  canvasEl.height = Math.round(h * dpr);
  const ctx = canvasEl.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const scale = Math.min(w * 0.62, h * 1.5);
  const cx = w * 0.56;
  const cy = h * 0.58;
  const rot = (-aoaDeg * Math.PI) / 180;
  const map = (xc, yc) => {
    const x = (xc - 0.22) * scale;
    const y = yc * scale * 1.15;
    const xr = x * Math.cos(rot) - y * Math.sin(rot);
    const yr = x * Math.sin(rot) + y * Math.cos(rot);
    return [cx + xr, cy - yr];
  };
  ctx.save();
  ctx.strokeStyle = "rgba(142, 231, 255, 0.55)";
  ctx.lineWidth = 1;
  for (const yy of [-0.08, 0, 0.08]) {
    ctx.beginPath();
    const a = map(-0.25, yy);
    const b = map(1.15, yy);
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  ctx.beginPath();
  for (let i = 0; i <= 40; i++) {
    const xc = i / 40;
    const f = foil(xc, 0.12, 0.02, 0.4);
    const p = map(xc, f.yu);
    i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]);
  }
  for (let i = 40; i >= 0; i--) {
    const xc = i / 40;
    const f = foil(xc, 0.12, 0.02, 0.4);
    const p = map(xc, f.yl);
    ctx.lineTo(p[0], p[1]);
  }
  ctx.closePath();
  ctx.fillStyle = stalled ? "rgba(255, 109, 92, 0.35)" : "rgba(226, 234, 240, 0.92)";
  ctx.strokeStyle = "#9fb0be";
  ctx.lineWidth = 1.4;
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.strokeStyle = "#ff8d6b";
  ctx.setLineDash([3, 3]);
  for (let i = 0; i <= 24; i++) {
    const xc = i / 24;
    const f = foil(xc, 0.12, 0.02, 0.4);
    const p = map(xc, f.yc);
    i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  const c0 = map(0, 0);
  const c1 = map(1, 0);
  ctx.strokeStyle = "#ffc56d";
  ctx.beginPath();
  ctx.moveTo(c0[0], c0[1]);
  ctx.lineTo(c1[0], c1[1]);
  ctx.stroke();
  ctx.fillStyle = "#ffc56d";
  ctx.font = "12px IBM Plex Mono, monospace";
  ctx.fillText(`α ${aoaDeg.toFixed(1)}°`, 8, 16);
  ctx.fillStyle = "#8ee7ff";
  ctx.fillText("freestream →", 8, h - 8);
  ctx.restore();
}

function renderGeo() {
  const spec = aircraft.spec;
  const mac = (2 / 3) * spec.rootChord * ((1 + spec.taper + spec.taper ** 2) / (1 + spec.taper));
  const rows = [
    ["Span", spec.spanTips !== spec.spanRef ? `${spec.spanRef.toFixed(2)} m (${spec.spanTips.toFixed(2)} m with tips)` : `${spec.spanRef.toFixed(2)} m`],
    ["Sweep", `${spec.sweep.toFixed(1)}° at quarter chord`],
    ["Dihedral", `${spec.dihedral.toFixed(1)}°`],
    ["Root chord", `${spec.rootChord.toFixed(2)} m`],
    ["Tip chord", `${spec.tipChord.toFixed(2)} m`],
    ["Taper", spec.taper.toFixed(3)],
    ["Aspect", spec.aspect.toFixed(2)],
    ["Area", `${spec.area.toFixed(1)} m²`],
    ["Trapezoid MAC", `${mac.toFixed(2)} m`],
  ];
  if (spec.macPublished) rows.push(["Published MAC", `${spec.macPublished.toFixed(2)} m`]);
  $("geo-stats").innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  const box = $("dim-labels");
  box.innerHTML = "";
  const labels = {
    span: `span ${spec.spanTips.toFixed(1)} m`,
    sweep: `${spec.sweep.toFixed(1)}° sweep`,
    dihedral: `${spec.dihedral.toFixed(1)}° dihedral`,
    rootChord: `root ${spec.rootChord.toFixed(2)} m`,
    tipChord: `tip ${spec.tipChord.toFixed(2)} m`,
    section: "section · camber",
  };
  for (const [key, text] of Object.entries(labels)) {
    const el = document.createElement("span");
    el.dataset.k = key;
    el.textContent = text;
    box.appendChild(el);
  }
}

const SHORT = {
  wing: "Wing",
  slat: "Slats",
  krueger: "Krueger",
  "flap-in": "Inboard flap",
  "flap-out": "Outboard flap",
  flaperon: "Flaperon",
  aileron: "Aileron",
  "spoiler-flight": "Flight spoilers",
  "spoiler-ground": "Ground spoilers",
  winglet: "Wingtip",
  nacelle: "Nacelle",
  fan: "Fan",
  pylon: "Pylon",
  chevron: "Chevrons",
  reverser: "Reverser",
  fuel: "Fuel",
  "fuel-vent": "Fuel vent",
  "fuel-dump": "Fuel dump",
  "nav-light": "Nav light",
  strobe: "Strobe",
  "logo-light": "Logo light",
  "landing-light": "Landing lights",
  "turnoff-light": "Turnoff lights",
  "inspect-light": "Inspection light",
  "static-wick": "Static wicks",
  "vortex-gen": "Vortex generators",
  "antenna-vhf": "VHF antenna",
  "antenna-gps": "GPS antenna",
  pitot: "Pitot",
  canoe: "Canoes",
  "root-fairing": "Root fairing",
  "gear-bay": "Gear bay",
  beacon: "Beacon",
  fuselage: "Fuselage",
};

function renderChips() {
  const row = $("chips");
  if (!row || !aircraft) return;
  const spec = aircraft.spec;
  row.innerHTML = "";
  for (const group of GROUPS) {
    for (const id of group.ids) {
      if (!spec.has.includes(id)) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.part = id;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(state.part === id));
      btn.textContent = SHORT[id] || partName(id, spec);
      btn.addEventListener("click", () => selectPart(id));
      row.appendChild(btn);
    }
  }
}

function markChip(id) {
  const row = $("chips");
  if (!row) return;
  for (const btn of row.querySelectorAll("button")) {
    const on = btn.dataset.part === id;
    btn.setAttribute("aria-selected", String(on));
    if (on) btn.scrollIntoView({ inline: "center", block: "nearest" });
  }
}

function renderParts(filter = "") {
  const q = filter.trim().toLowerCase();
  const spec = aircraft.spec;
  const root = $("parts-list");
  root.innerHTML = "";
  for (const group of GROUPS) {
    const items = group.ids.filter((id) => {
      const name = partName(id, spec).toLowerCase();
      return !q || name.includes(q) || id.includes(q) || group.name.toLowerCase().includes(q);
    });
    if (!items.length) continue;
    const h = document.createElement("h3");
    h.textContent = group.name;
    root.appendChild(h);
    for (const id of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      const fitted = spec.has.includes(id);
      btn.innerHTML = `<span>${partName(id, spec)}</span>${fitted ? "" : "<em>Not on this type</em>"}`;
      btn.addEventListener("click", () => selectPart(id));
      root.appendChild(btn);
    }
  }
}

function selectPart(id, open = true, point = null) {
  state.part = id;
  aircraft.highlight(id);
  markChip(id);
  const info = article(id, aircraft.spec);
  if (!info) return;
  if (id === "fuel") setToggle("cutaway", true);
  aircraft.object.updateMatrixWorld(true);
  focusWorld = point || aircraft.focusOf(id);
  $("sheet-body").innerHTML = `
    <p class="kicker">${info.kicker}</p>
    ${info.fitted ? "" : `<p class="unfitted">Not installed on the ${aircraft.spec.name}</p>`}
    <h3 id="sheet-title">${info.name}</h3>
    <p class="lede">${info.lede}</p>
    <h4>What it does</h4><p>${info.does}</p>
    <h4>When it moves</h4><p>${info.when}</p>
    <h4>Approximate size</h4><p>${info.size}</p>
    <aside class="fact"><strong>Field note</strong><p>${info.fact}</p></aside>
    <p class="fine">${info.footnote}</p>`;
  $("live").textContent = `${info.name}. ${info.lede}`;
  if (open) {
    openSheet("sheet");
    requestAnimationFrame(() => revealSelection(focusWorld));
  }
}

function sheetRestHeight() {
  const chrome = $("dock")?.offsetHeight || 0;
  const cap = window.innerHeight * 0.45;
  const room = window.innerHeight - chrome - 72;
  return Math.max(160, Math.min(cap, room));
}

function openSheet(id) {
  $("hint")?.classList.add("hide");
  setDrawer(null);
  for (const el of ["sheet", "parts-sheet", "lab-sheet"]) {
    const node = $(el);
    const on = el === id;
    node.hidden = !on;
    if (on) {
      node.classList.remove("expanded");
      node.style.height = `${sheetRestHeight()}px`;
      node.style.maxHeight = "45dvh";
    }
  }
  const partsBtn = document.querySelector('[data-tool="parts"]');
  const airBtn = document.querySelector('[data-tool="airfoil"]');
  if (partsBtn) partsBtn.setAttribute("aria-pressed", String(id === "parts-sheet"));
  if (airBtn) airBtn.setAttribute("aria-pressed", String(id === "lab-sheet"));
  syncChrome();
}

function closeSheets() {
  for (const el of ["sheet", "parts-sheet", "lab-sheet"]) {
    const node = $(el);
    node.hidden = true;
    node.style.height = "";
    node.classList.remove("expanded");
  }
  document.querySelector('[data-tool="parts"]')?.setAttribute("aria-pressed", "false");
  document.querySelector('[data-tool="airfoil"]')?.setAttribute("aria-pressed", "false");
  syncChrome();
  if (aircraft) frameCamera(aircraft.spec, state.side, true);
}

function syncChrome() {
  const dock = $("dock");
  if (!dock) return;
  document.documentElement.style.setProperty("--chrome", `${dock.offsetHeight}px`);
}

function setDrawer(which) {
  const phase = $("phase-panel");
  const tools = $("tools-panel");
  if (phase) phase.hidden = which !== "phase";
  if (tools) tools.hidden = which !== "tools";
  $("phase-toggle")?.setAttribute("aria-expanded", String(which === "phase"));
  $("tools-toggle")?.setAttribute("aria-expanded", String(which === "tools"));
  syncChrome();
  const open = [...document.querySelectorAll(".sheet")].find((el) => !el.hidden);
  if (open && !open.classList.contains("expanded")) open.style.height = `${sheetRestHeight()}px`;
  if (focusWorld && $("sheet") && !$("sheet").hidden) revealSelection(focusWorld);
}

function setToggle(name, value) {
  state[name] = value;
  const btn = document.querySelector(`[data-tool="${name}"]`);
  if (btn) btn.setAttribute("aria-pressed", String(value));
  if (name === "geometry") $("geo-card").hidden = !value;
  if (name === "geometry") $("dim-labels").hidden = !value;
  if (name === "night") {
    document.body.classList.toggle("night", value);
    $("night").setAttribute("aria-pressed", String(value));
    $("night").textContent = value ? "Day" : "Night";
    hemi.intensity = value ? 0.22 : 1.05;
    key.intensity = value ? 0.45 : 2.35;
    key.color.set(value ? 0xb7c6e4 : 0xffffff);
    fill.intensity = value ? 0.16 : 0.7;
    belly.intensity = value ? 0.2 : 0.85;
    floorMat.opacity = value ? 0.35 : 0.9;
  }
  if (name === "flow" || name === "stall") flowKey = "";
}

function applyPhase(t, fromSlider) {
  state.phase = t;
  state.stall = false;
  state.aoa = null;
  state.ktas = null;
  state.altFt = null;
  $("phase").value = String(t);
  setToggle("stall", false);
  if (!fromSlider) flowKey = "";
}

function boot() {
  resize();
  mount(state.modelId);
  setToggle("flow", true);
  const loop = (now) => {
    const time = now / 1000;
    const sample = snapshot();
    const cfg = configFrom(sample);
    aircraft.update(cfg, time);
    let shakeX = 0;
    let shakeZ = 0;
    if (sample.aero.stalled && !reduced) {
      shakeX = Math.sin(time * 23) * 0.01;
      shakeZ = Math.sin(time * 17) * 0.012;
    }
    aircraft.pitch.rotation.x = -THREE.MathUtils.degToRad(sample.aoa) + shakeX;
    aircraft.pitch.rotation.z = shakeZ;
    aircraft.object.updateMatrixWorld(true);
    const key = [
      state.modelId,
      state.side,
      state.flow,
      sample.aero.stalled,
      sample.aoa.toFixed(1),
      sample.phase.flap.toFixed(0),
    ].join("|");
    if (key !== flowKey) {
      flowKey = key;
      rebuildFlow(sample);
    }
    updateDynamics(sample, time);
    controls.update();
    renderReadout(sample);
    if (!$("lab-sheet").hidden || state.geometry) syncLab(sample);
    if (state.geometry) {
      for (const el of $("dim-labels").children) {
        project(aircraft.labelAnchors[el.dataset.k], el);
      }
    }
    $("pick-tag").hidden = true;
    renderer.render(scene, camera);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  window.__atlas = {
    ready: true,
    state,
    select: (id) => selectPart(id),
    setPhase: (t) => applyPhase(t, false),
    setModel: (id) => {
      state.modelId = id;
      mount(id);
      document.querySelectorAll("[data-model]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.model === id));
      });
    },
    pose(px, py, pz, tx, ty, tz) {
      camera.position.set(px, py, pz);
      controls.target.set(tx, ty, tz);
      controls.update();
    },
    close: () => closeSheets(),
  };
}

function bindSheetDrag(sheet) {
  const handle = sheet.querySelector(".sheet-bar");
  if (!handle) return;
  let dragging = false;
  let startY = 0;
  let startH = 0;
  const maxH = () => Math.min(window.innerHeight * 0.78, window.innerHeight - 64);
  handle.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".close")) return;
    dragging = true;
    startY = e.clientY;
    startH = sheet.getBoundingClientRect().height;
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const next = Math.max(96, Math.min(maxH(), startH + (startY - e.clientY)));
    sheet.style.maxHeight = "none";
    sheet.style.height = `${next}px`;
  });
  const finish = (e) => {
    if (!dragging) return;
    dragging = false;
    const dy = e.clientY - startY;
    const h = sheet.getBoundingClientRect().height;
    if (dy > 64 || h < 120) {
      closeSheets();
      return;
    }
    if (dy < -36) {
      sheet.classList.add("expanded");
      sheet.style.height = `${maxH()}px`;
    } else {
      sheet.classList.remove("expanded");
      sheet.style.maxHeight = "45dvh";
      sheet.style.height = `${sheetRestHeight()}px`;
      if (focusWorld && sheet.id === "sheet") revealSelection(focusWorld);
    }
  };
  handle.addEventListener("pointerup", finish);
  handle.addEventListener("pointercancel", finish);
}

window.addEventListener("resize", () => {
  resize();
  syncChrome();
  if (!aircraft) return;
  frameCamera(aircraft.spec, state.side, true);
  const open = [...document.querySelectorAll(".sheet")].find((el) => !el.hidden);
  if (open && !open.classList.contains("expanded")) open.style.height = `${sheetRestHeight()}px`;
  if (focusWorld && $("sheet") && !$("sheet").hidden) revealSelection(focusWorld);
});

document.addEventListener(
  "touchmove",
  (e) => {
    if (e.target.closest(".chips, .sheet-body, .drawer, dialog, .list, #geo-card")) return;
    if (e.target.closest("input, textarea")) return;
    e.preventDefault();
  },
  { passive: false },
);
document.addEventListener("gesturestart", (e) => e.preventDefault());
const hideHint = () => $("hint").classList.add("hide");
canvas.addEventListener("pointerdown", hideHint, { once: true });
setTimeout(hideHint, 7000);

let down = null;
canvas.addEventListener("pointerdown", (e) => {
  down = { x: e.clientX, y: e.clientY, t: performance.now() };
});
canvas.addEventListener("pointerup", (e) => {
  if (!down) return;
  const dx = e.clientX - down.x;
  const dy = e.clientY - down.y;
  if (dx * dx + dy * dy < 120 && performance.now() - down.t < 450) {
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(aircraft.pickables, false);
    if (hits[0]?.object.userData.partId) selectPart(hits[0].object.userData.partId, true, hits[0].point.clone());
  }
  down = null;
});

document.querySelectorAll("[data-model]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.modelId = btn.dataset.model;
    document.querySelectorAll("[data-model]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    mount(state.modelId);
  });
});
document.querySelectorAll("[data-side]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const next = btn.dataset.side;
    if (next !== state.side) {
      camera.position.x *= -1;
      controls.target.x *= -1;
    }
    state.side = next;
    aircraft.setSide(next);
    flowKey = "";
    document.querySelectorAll("[data-side]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
  });
});
document.querySelectorAll("[data-tool]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tool = btn.dataset.tool;
    if (tool === "parts") {
      if ($("parts-sheet").hidden) openSheet("parts-sheet");
      else closeSheets();
      return;
    }
    if (tool === "airfoil") {
      if ($("lab-sheet").hidden) {
        openSheet("lab-sheet");
        syncLab(snapshot());
      } else closeSheets();
      return;
    }
    setToggle(tool, !state[tool]);
    if (tool === "stall" && state.stall) {
      state.aoa = 18;
      state.ktas = Math.min(state.ktas ?? samplePhase(state.phase).ktas, 150);
      if (state.altFt == null) state.altFt = 2000;
    }
    if (tool === "stall" && !state.stall) state.aoa = null;
  });
});
$("phase").addEventListener("input", () => applyPhase(Number($("phase").value), true));
document.querySelectorAll("[data-phase]").forEach((btn) => {
  btn.addEventListener("click", () => applyPhase(Number(btn.dataset.phase), false));
});
$("night").addEventListener("click", () => setToggle("night", !state.night));
$("phase-toggle").addEventListener("click", () => {
  setDrawer($("phase-panel").hidden ? "phase" : null);
});
$("tools-toggle").addEventListener("click", () => {
  setDrawer($("tools-panel").hidden ? "tools" : null);
});
for (const id of ["sheet", "parts-sheet", "lab-sheet"]) bindSheetDrag($(id));
syncChrome();
document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.addEventListener("click", () => {
    $(btn.dataset.close).hidden = true;
    if (btn.dataset.close === "parts-sheet") document.querySelector('[data-tool="parts"]').setAttribute("aria-pressed", "false");
    if (btn.dataset.close === "lab-sheet") document.querySelector('[data-tool="airfoil"]').setAttribute("aria-pressed", "false");
  });
});
$("parts-filter").addEventListener("input", () => renderParts($("parts-filter").value));
$("help-open").addEventListener("click", () => $("help").showModal());

for (const [id, key] of [
  ["lab-aoa", "aoa"],
  ["lab-speed", "ktas"],
  ["lab-alt", "altFt"],
]) {
  $(id).addEventListener("input", () => {
    state[key] = Number($(id).value);
    if (key === "aoa") setToggle("stall", state.aoa >= 16.5);
    syncLab(snapshot());
  });
}

window.addEventListener("keydown", (e) => {
  if (e.target.matches("input, textarea")) return;
  if (e.key === "Escape") closeSheets();
  if (e.key === "n" || e.key === "N") setToggle("night", !state.night);
  if (e.key === "g" || e.key === "G") setToggle("geometry", !state.geometry);
  if (e.key === "l" || e.key === "L") document.querySelector('[data-side="left"]').click();
  if (e.key === "r" || e.key === "R") document.querySelector('[data-side="right"]').click();
  if (e.key >= "1" && e.key <= "6") applyPhase(Number(e.key) - 1, false);
});

try {
  boot();
} catch (err) {
  console.error(err);
  const box = $("boot-error");
  box.hidden = false;
  box.textContent = `The wing could not be built: ${err.message}`;
}
