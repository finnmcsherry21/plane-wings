import { BufferAttribute, BufferGeometry, Float32BufferAttribute, Matrix4, Vector3 } from "three";

export function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** NACA-style section. x and y are fractions of chord. */
export function foil(xRaw, thickness, camber = 0.02, camberAt = 0.4) {
  const x = clamp(xRaw, 0.0004, 0.9996);
  const yt =
    5 *
    thickness *
    (0.2969 * Math.sqrt(x) -
      0.126 * x -
      0.3516 * x * x +
      0.2843 * x * x * x -
      0.1015 * x * x * x * x);
  let yc = 0;
  let slope = 0;
  const m = camber;
  const p = camberAt;
  if (m > 0 && p > 0.01 && p < 0.99) {
    if (x < p) {
      yc = (m / (p * p)) * (2 * p * x - x * x);
      slope = ((2 * m) / (p * p)) * (p - x);
    } else {
      const d = (1 - p) * (1 - p);
      yc = (m / d) * (1 - 2 * p + 2 * p * x - x * x);
      slope = ((2 * m) / d) * (p - x);
    }
  }
  const theta = Math.atan(slope);
  const c = Math.cos(theta);
  return { yu: yc + yt * c, yl: yc - yt * c, yc, yt };
}

/** Point on the planform. yFrac is airfoil y/c (0 = chord line). */
export function place(spec, s, xc, yFrac) {
  const x = s * spec.semi;
  const chord = lerp(spec.rootChord, spec.tipChord, s);
  const sweep = (spec.sweep * Math.PI) / 180;
  const dihedral = (spec.dihedral * Math.PI) / 180;
  const twist = ((spec.incidence - spec.washout * s) * Math.PI) / 180;
  const zQuarter = -Math.tan(sweep) * x;
  const yDihedral = Math.tan(dihedral) * x + spec.rootY;
  const ahead = (0.25 - xc) * chord;
  const rise = yFrac * chord;
  return new Vector3(
    x,
    yDihedral + ahead * Math.sin(twist) + rise * Math.cos(twist),
    zQuarter + ahead * Math.cos(twist) - rise * Math.sin(twist),
  );
}

function capEdges(indices, up, lo, ns, nc) {
  const cols = nc + 1;
  const stitchJ = (j, flip) => {
    for (let i = 0; i < ns; i++) {
      const u1 = up.base + i * cols + j;
      const u2 = u1 + cols;
      const l1 = lo.base + i * cols + j;
      const l2 = l1 + cols;
      if (flip) indices.push(u1, l1, u2, u2, l1, l2);
      else indices.push(u1, u2, l1, u2, l2, l1);
    }
  };
  const stitchI = (i, flip) => {
    for (let j = 0; j < nc; j++) {
      const u1 = up.base + i * cols + j;
      const u2 = u1 + 1;
      const l1 = lo.base + i * cols + j;
      const l2 = l1 + 1;
      if (flip) indices.push(u1, u2, l1, u2, l2, l1);
      else indices.push(u1, l1, u2, u2, l1, l2);
    }
  };
  stitchJ(nc, false);
  stitchJ(0, true);
  stitchI(0, true);
  stitchI(ns, false);
}

/**
 * Loft upper and/or lower skins.
 * range is [xc0, xc1] or null.
 * thicknessScale < 1 sinks the skin toward the camber line (fuel volume).
 */
export function loftWing(spec, s0, s1, upper, lower, ns, nc, thicknessScale = 1) {
  const positions = [];
  const uvs = [];
  const indices = [];

  const addSkin = (range, sign) => {
    if (!range) return null;
    const [xc0, xc1] = range;
    const base = positions.length / 3;
    for (let i = 0; i <= ns; i++) {
      const s = s0 + ((s1 - s0) * i) / ns;
      const thick = lerp(spec.tRoot, spec.tTip, s);
      for (let j = 0; j <= nc; j++) {
        const xc = xc0 + ((xc1 - xc0) * j) / nc;
        const f = foil(xc, thick, spec.camber, spec.camberP);
        const y = f.yc + (sign > 0 ? f.yu - f.yc : f.yl - f.yc) * thicknessScale;
        const p = place(spec, s, xc, y);
        positions.push(p.x, p.y, p.z);
        uvs.push(s * 4.0, xc * 1.6);
      }
    }
    const cols = nc + 1;
    for (let i = 0; i < ns; i++) {
      for (let j = 0; j < nc; j++) {
        const a = base + i * cols + j;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        if (sign > 0) indices.push(a, c, b, b, c, d);
        else indices.push(a, b, c, b, d, c);
      }
    }
    return { base };
  };

  const up = addSkin(upper, 1);
  const lo = addSkin(lower, -1);
  if (
    up &&
    lo &&
    upper[0] === lower[0] &&
    upper[1] === lower[1]
  ) {
    capEdges(indices, up, lo, ns, nc);
  }

  const geo = new BufferGeometry();
  geo.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const colors = new Float32Array((positions.length / 3) * 3);
  colors.fill(1);
  geo.setAttribute("color", new BufferAttribute(colors, 3));
  return geo;
}

/** Thin plate just below the lower skin. Used for Krueger flaps. */
export function loftPlate(spec, s0, s1, xc0, xc1, ns, nc, drop) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const layers = [0, -drop];
  layers.forEach((offset, layer) => {
    const base = positions.length / 3;
    for (let i = 0; i <= ns; i++) {
      const s = s0 + ((s1 - s0) * i) / ns;
      const thick = lerp(spec.tRoot, spec.tTip, s);
      for (let j = 0; j <= nc; j++) {
        const xc = xc0 + ((xc1 - xc0) * j) / nc;
        const f = foil(xc, thick, spec.camber, spec.camberP);
        const p = place(spec, s, xc, f.yl);
        positions.push(p.x, p.y + offset, p.z);
        uvs.push(s * 4, xc);
      }
    }
    const cols = nc + 1;
    const sign = layer === 0 ? -1 : 1;
    for (let i = 0; i < ns; i++) {
      for (let j = 0; j < nc; j++) {
        const a = base + i * cols + j;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        if (sign > 0) indices.push(a, c, b, b, c, d);
        else indices.push(a, b, c, b, d, c);
      }
    }
  });
  const cols = nc + 1;
  const up = { base: 0 };
  const lo = { base: (ns + 1) * cols };
  capEdges(indices, up, lo, ns, nc);
  const geo = new BufferGeometry();
  geo.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function pushOut(geo, dist) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(
      i,
      pos.getX(i) + nor.getX(i) * dist,
      pos.getY(i) + nor.getY(i) * dist,
      pos.getZ(i) + nor.getZ(i) * dist,
    );
  }
  pos.needsUpdate = true;
}

/**
 * Move a world-space loft into a hinge frame.
 * Local +X runs inboard→outboard along the hinge.
 * Local +Z points generally forward. Aft translation is local −Z.
 * Positive rotation.x drops a nose that sits forward of the hinge
 * and raises a trailing edge that sits aft of it.
 */
export function toHinge(geo, spec, s0, s1, xc) {
  const origin = place(spec, s0, xc, 0);
  const outer = place(spec, s1, xc, 0);
  const xDir = outer.clone().sub(origin).normalize();
  const yHint = new Vector3(0, 1, 0);
  const yDir = yHint.addScaledVector(xDir, -yHint.dot(xDir));
  if (yDir.lengthSq() < 1e-8) yDir.set(0, 0, 1);
  yDir.normalize();
  const zDir = new Vector3().crossVectors(xDir, yDir).normalize();
  const basis = new Matrix4().makeBasis(xDir, yDir, zDir);
  const inv = basis.clone().invert();
  const pos = geo.attributes.position;
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).sub(origin).applyMatrix4(inv);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return { origin, basis };
}

export function loftSections(sections, uSpan = 1) {
  const nS = sections.length - 1;
  const nC = sections[0].length - 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  sections.forEach((ring, i) => {
    ring.forEach((p, j) => {
      positions.push(p.x, p.y, p.z);
      uvs.push(i / nS, j / nC * uSpan);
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
  const geo = new BufferGeometry();
  geo.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
