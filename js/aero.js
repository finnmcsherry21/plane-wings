import { clamp, lerp, smoothstep } from "./geom.js";

export const PHASES = [
  {
    id: "taxi",
    name: "Taxi",
    flap: 0,
    slat: 0,
    slatSlide: 0,
    krueger: 0,
    flightSpoiler: 0,
    groundSpoiler: 0,
    gear: 1,
    reverser: 0,
    aoa: 0.4,
    ktas: 18,
    altFt: 0,
    thrust: 0.22,
    ldg: 1,
    turnoff: 1,
    strobe: 0,
    logo: 1,
    inspect: 1,
  },
  {
    id: "takeoff",
    name: "Takeoff",
    flap: 12,
    slat: 14,
    slatSlide: 0.6,
    krueger: 1,
    flightSpoiler: 0,
    groundSpoiler: 0,
    gear: 1,
    reverser: 0,
    aoa: 9,
    ktas: 155,
    altFt: 0,
    thrust: 1,
    ldg: 1,
    turnoff: 1,
    strobe: 1,
    logo: 1,
    inspect: 1,
  },
  {
    id: "climb",
    name: "Climb",
    flap: 0,
    slat: 0,
    slatSlide: 0,
    krueger: 0,
    flightSpoiler: 0,
    groundSpoiler: 0,
    gear: 0,
    reverser: 0,
    aoa: 5.5,
    ktas: 280,
    altFt: 12000,
    thrust: 0.86,
    ldg: 0,
    turnoff: 0,
    strobe: 1,
    logo: 0,
    inspect: 0,
  },
  {
    id: "cruise",
    name: "Cruise",
    flap: 0,
    slat: 0,
    slatSlide: 0,
    krueger: 0,
    flightSpoiler: 0,
    groundSpoiler: 0,
    gear: 0,
    reverser: 0,
    aoa: 2.2,
    ktas: 450,
    altFt: 37000,
    thrust: 0.64,
    ldg: 0,
    turnoff: 0,
    strobe: 1,
    logo: 0,
    inspect: 0,
  },
  {
    id: "approach",
    name: "Approach",
    flap: 32,
    slat: 26,
    slatSlide: 1,
    krueger: 1,
    flightSpoiler: 6,
    groundSpoiler: 0,
    gear: 1,
    reverser: 0,
    aoa: 7.2,
    ktas: 145,
    altFt: 2000,
    thrust: 0.42,
    ldg: 1,
    turnoff: 0,
    strobe: 1,
    logo: 1,
    inspect: 1,
  },
  {
    id: "rollout",
    name: "Rollout",
    flap: 40,
    slat: 26,
    slatSlide: 1,
    krueger: 1,
    flightSpoiler: 52,
    groundSpoiler: 60,
    gear: 1,
    reverser: 1,
    aoa: 0.6,
    ktas: 75,
    altFt: 0,
    thrust: 0.18,
    ldg: 1,
    turnoff: 1,
    strobe: 1,
    logo: 1,
    inspect: 0,
  },
];

const NUMERIC = [
  "flap",
  "slat",
  "slatSlide",
  "krueger",
  "flightSpoiler",
  "groundSpoiler",
  "gear",
  "reverser",
  "aoa",
  "ktas",
  "altFt",
  "thrust",
  "ldg",
  "turnoff",
  "strobe",
  "logo",
  "inspect",
];

export function samplePhase(t) {
  const max = PHASES.length - 1;
  const x = clamp(t, 0, max);
  const i = Math.min(max - 1, Math.floor(x));
  const k = smoothstep(x - i);
  const a = PHASES[i];
  const b = PHASES[i + 1];
  const out = { from: a.id, to: b.id, blend: k };
  for (const key of NUMERIC) out[key] = lerp(a[key], b[key], k);
  const nearest = k < 0.5 ? a : b;
  out.id = nearest.id;
  out.name = nearest.name;
  return out;
}

/** International Standard Atmosphere density, pressure, and temperature. */
export function isa(altMeters) {
  const h = clamp(altMeters, 0, 20000);
  const g = 9.80665;
  const R = 287.05287;
  if (h <= 11000) {
    const T = 288.15 - 0.0065 * h;
    const p = 101325 * (T / 288.15) ** 5.2561;
    return { T, p, rho: p / (R * T) };
  }
  const T = 216.65;
  const p11 = 22632.06;
  const p = p11 * Math.exp((-g * (h - 11000)) / (R * T));
  return { T, p, rho: p / (R * T) };
}

export function soundSpeed(tempK) {
  return Math.sqrt(1.4 * 287.05287 * tempK);
}

/**
 * Teaching model, not a flight-test polar.
 * CL rises with angle of attack, jumps up when flaps and slats are out,
 * then breaks once AoA passes the stall angle.
 */
export function polar(spec, aoaDeg, flapDeg, extraDrag = 0) {
  const flap = clamp(flapDeg, 0, 40) / 40;
  const cl0 = 0.2 + flap * 0.55;
  const clAlpha = 0.11;
  const clMax = 1.42 + flap * 0.85;
  const aStall = 15.2 - flap * 4.2;
  let cl = cl0 + clAlpha * aoaDeg;
  let stalled = false;
  if (aoaDeg > aStall) {
    stalled = true;
    const over = aoaDeg - aStall;
    const peak = cl0 + clAlpha * aStall;
    const cap = Math.min(peak, clMax);
    cl = cap * (1 - clamp(over / 7.5, 0, 1) * 0.62);
  } else {
    cl = Math.min(cl, clMax);
  }
  cl = clamp(cl, -0.2, 2.4);
  const e = 0.78;
  const cd0 = 0.02 + flap * flap * 0.055 + extraDrag;
  let cd = cd0 + (cl * cl) / (Math.PI * spec.aspect * e);
  if (stalled) cd += 0.08;
  return { cl, cd, stalled, clMax, aStall, cl0 };
}

export function forces(spec, aoaDeg, ktas, altFt, flapDeg, extraDrag = 0) {
  const altM = altFt * 0.3048;
  const air = isa(altM);
  const v = Math.max(0, ktas) * 0.514444;
  const q = 0.5 * air.rho * v * v;
  const aero = polar(spec, aoaDeg, flapDeg, extraDrag);
  const lift = q * spec.area * aero.cl;
  const drag = q * spec.area * aero.cd;
  const weight = spec.mtowKg * 9.80665;
  return {
    ...aero,
    ...air,
    v,
    q,
    lift,
    drag,
    weight,
    mach: air.T ? v / soundSpeed(air.T) : 0,
    altM,
  };
}
