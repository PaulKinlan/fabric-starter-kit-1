export const PLATFORMS = {
  buggy: {
    id: "buggy",
    name: "2WD Racing Buggy",
    short: "2WD Buggy",
    wheelbase: 285,
    track: 248,
    baseWeight: 820,
    basePrice: 289,
    internalRatio: 2.6,
    defaultDrivetrain: "2wd-rwd",
    defaultTire: "pin-spike",
    defaultWheel: "dish",
    defaultWing: "buggy-wing",
    defaultRideHeight: 24,
    defaultPinion: 22,
    defaultSpur: 78,
    aeroDrag: 0.94,
    desc: "Nimble mid-motor dirt & carpet racer with narrow front runners and high-downforce rear wing.",
  },
  touring: {
    id: "touring",
    name: "4WD Touring Car",
    short: "Touring GT",
    wheelbase: 257,
    track: 190,
    baseWeight: 940,
    basePrice: 349,
    internalRatio: 2.0,
    defaultDrivetrain: "4wd-belt",
    defaultTire: "slick",
    defaultWheel: "mesh",
    defaultWing: "gt-wing",
    defaultRideHeight: 6,
    defaultPinion: 28,
    defaultSpur: 76,
    aeroDrag: 0.98,
    desc: "Low-slung 190mm asphalt chassis with razor-sharp cornering, slick rubber, and GT aero.",
  },
  sct: {
    id: "sct",
    name: "4WD Short Course Truck",
    short: "Short Course",
    wheelbase: 324,
    track: 296,
    baseWeight: 1290,
    basePrice: 379,
    internalRatio: 2.85,
    defaultDrivetrain: "4wd-shaft",
    defaultTire: "all-terrain",
    defaultWheel: "five-spoke",
    defaultWing: "none",
    defaultRideHeight: 32,
    defaultPinion: 18,
    defaultSpur: 84,
    aeroDrag: 0.87,
    desc: "Full-fender stadium basher with long-travel suspension, wide wrap-around bumpers, and plush landings.",
  },
  crawler: {
    id: "crawler",
    name: "4WD Scale Trail Crawler",
    short: "Trail Crawler",
    wheelbase: 313,
    track: 242,
    baseWeight: 1620,
    basePrice: 419,
    internalRatio: 5.4,
    defaultDrivetrain: "4wd-shaft",
    defaultTire: "mud-crawler",
    defaultWheel: "beadlock",
    defaultWing: "roof-rack",
    defaultRideHeight: 42,
    defaultPinion: 14,
    defaultSpur: 88,
    aeroDrag: 0.82,
    desc: "High-clearance rock & trail rig with locked diffs, roof rack, and high-torque low-speed control.",
  },
};

export const CHASSIS_MATERIALS = {
  composite: { id: "composite", name: "Reinforced Composite Tub", weight: 0, price: 0, color: [0.16, 0.17, 0.19], spec: 0.25 },
  carbon: { id: "carbon", name: "2.5mm Woven Carbon Fiber", weight: -115, price: 115, color: [0.1, 0.11, 0.13], spec: 0.65 },
  aluminum: { id: "aluminum", name: "7075-T6 CNC Aluminum", weight: 65, price: 145, color: [0.56, 0.6, 0.65], spec: 0.88 },
};

export const DRIVETRAINS = {
  "2wd-rwd": { id: "2wd-rwd", name: "2WD Rear-Wheel Drive", weight: 0, price: 0, eff: 0.89, awd: false },
  "4wd-shaft": { id: "4wd-shaft", name: "4WD Shaft-Driven", weight: 140, price: 65, eff: 0.84, awd: true },
  "4wd-belt": { id: "4wd-belt", name: "4WD Dual-Belt Driven", weight: 110, price: 95, eff: 0.86, awd: true },
};

export const MOTORS = {
  brushed27t: { id: "brushed27t", name: "540 Brushed 27T", kv: 1650, maxCells: 2, watts: 190, weight: 165, price: 28, color: [0.58, 0.6, 0.62], len: 0.9 },
  bl3300: { id: "bl3300", name: "3650 Brushless 3300KV", kv: 3300, maxCells: 3, watts: 520, weight: 182, price: 89, color: [0.15, 0.42, 0.78], len: 1.0 },
  sensored135: { id: "sensored135", name: "3650 Sensored 13.5T (3000KV)", kv: 3000, maxCells: 2, watts: 460, weight: 174, price: 129, color: [0.22, 0.22, 0.25], len: 1.0 },
  bl4300: { id: "bl4300", name: "3660 Brushless 4300KV", kv: 4300, maxCells: 3, watts: 780, weight: 218, price: 119, color: [0.76, 0.16, 0.18], len: 1.15 },
  bl5400: { id: "bl5400", name: "3665 Speed-Run 5400KV", kv: 5400, maxCells: 3, watts: 1050, weight: 245, price: 159, color: [0.85, 0.62, 0.14], len: 1.25 },
};

export const BATTERIES = {
  nimh6: { id: "nimh6", name: "7.2V 3000mAh NiMH", volts: 7.2, cells: 2, mah: 3000, weight: 320, price: 29, height: 0.85 },
  lipo2s: { id: "lipo2s", name: "2S 7.4V 5000mAh 60C LiPo", volts: 7.4, cells: 2, mah: 5000, weight: 265, price: 49, height: 0.92 },
  lipo3s: { id: "lipo3s", name: "3S 11.1V 5200mAh 80C LiPo", volts: 11.1, cells: 3, mah: 5200, weight: 365, price: 74, height: 1.15 },
  lipo4s: { id: "lipo4s", name: "4S 14.8V 4500mAh 100C LiPo", volts: 14.8, cells: 4, mah: 4500, weight: 445, price: 99, height: 1.38 },
};

export const TIRES = {
  slick: { id: "slick", name: "Belted Asphalt Slicks (65mm)", diameterMm: 65, widthMm: 26, weight: 112, price: 34, grip: "Asphalt / Carpet" },
  "pin-spike": { id: "pin-spike", name: "Mini-Pin Buggy Spikes (82mm)", diameterMm: 82, widthMm: 36, weight: 148, price: 38, grip: "Clay / Astro" },
  "all-terrain": { id: "all-terrain", name: "Short Course All-Terrain (107mm)", diameterMm: 107, widthMm: 42, weight: 224, price: 48, grip: "Dirt / Gravel" },
  "mud-crawler": { id: "mud-crawler", name: "1.9\" Deep-Lug Trail (118mm)", diameterMm: 118, widthMm: 45, weight: 295, price: 58, grip: "Rock / Mud" },
};

export const WHEELS = {
  dish: { id: "dish", name: "Aero Dish Racing", price: 18 },
  "five-spoke": { id: "five-spoke", name: "5-Spoke Deep Concave", price: 24 },
  mesh: { id: "mesh", name: "10-Spoke Touring Mesh", price: 28 },
  beadlock: { id: "beadlock", name: "CNC Aluminum Beadlock", price: 64 },
};

export const WINGS = {
  none: { id: "none", name: "Wing Delete (Clean)", price: 0 },
  "gt-wing": { id: "gt-wing", name: "GT Carbon Swan-Neck", price: 36 },
  "buggy-wing": { id: "buggy-wing", name: "High-Downforce Poly Wing", price: 19 },
  "roof-rack": { id: "roof-rack", name: "Overland Steel Roof Rack", price: 44 },
};

export const SPRINGS = {
  soft: { id: "soft", name: "Soft (Plush / Trail)", stiffness: 0.72, damping: 0.34, color: [0.18, 0.56, 0.92] },
  medium: { id: "medium", name: "Medium (All-Round)", stiffness: 1.0, damping: 0.42, color: [0.95, 0.76, 0.14] },
  stiff: { id: "stiff", name: "Stiff (High-Grip Track)", stiffness: 1.38, damping: 0.5, color: [0.88, 0.2, 0.22] },
};

export const PAINT_COLORS = [
  { id: "corsa-red", name: "Corsa Red", hex: "#d62828", rgb: [0.84, 0.16, 0.16] },
  { id: "cobalt", name: "Electric Cobalt", hex: "#1d63dc", rgb: [0.11, 0.39, 0.86] },
  { id: "acid-lime", name: "Acid Lime", hex: "#84cc16", rgb: [0.52, 0.8, 0.09] },
  { id: "papaya", name: "Papaya Orange", hex: "#f97316", rgb: [0.97, 0.45, 0.09] },
  { id: "gulf-cyan", name: "Track Cyan", hex: "#06b6d4", rgb: [0.02, 0.71, 0.83] },
  { id: "solar-yellow", name: "Solar Yellow", hex: "#eab308", rgb: [0.92, 0.7, 0.03] },
  { id: "pearl-white", name: "Pearl White", hex: "#eef2f6", rgb: [0.93, 0.95, 0.96] },
  { id: "stealth", name: "Stealth Graphite", hex: "#282e38", rgb: [0.16, 0.18, 0.22] },
];

export const ANODIZED_COLORS = [
  { id: "gunmetal", name: "Gunmetal", hex: "#64748b", rgb: [0.42, 0.48, 0.56] },
  { id: "red", name: "Anodized Red", hex: "#dc2626", rgb: [0.86, 0.15, 0.15] },
  { id: "blue", name: "Factory Blue", hex: "#2563eb", rgb: [0.15, 0.39, 0.92] },
  { id: "gold", name: "Kashima Gold", hex: "#d99b26", rgb: [0.85, 0.61, 0.15] },
  { id: "emerald", name: "Emerald", hex: "#10b981", rgb: [0.06, 0.73, 0.51] },
  { id: "black", name: "Hard Black", hex: "#1f2937", rgb: [0.14, 0.16, 0.2] },
];

export const DEFAULT_CONFIG = {
  platform: "touring",
  chassis: "carbon",
  drivetrain: "4wd-belt",
  motor: "bl4300",
  battery: "lipo3s",
  pinion: 26,
  spur: 76,
  tire: "slick",
  wheel: "mesh",
  wing: "gt-wing",
  spring: "stiff",
  rideHeight: 8,
  camber: -2.0,
  paint: "papaya",
  finish: "gloss",
  livery: "stripes",
  anodized: "blue",
  leds: true,
  bodyMode: "solid",
};

export const PRESET_BUILDS = [
  {
    name: "Apex GT3 Asphalt Spec",
    config: { ...DEFAULT_CONFIG },
  },
  {
    name: "Clay Track 2WD Buggy",
    config: {
      ...DEFAULT_CONFIG,
      platform: "buggy",
      chassis: "carbon",
      drivetrain: "2wd-rwd",
      motor: "sensored135",
      battery: "lipo2s",
      pinion: 23,
      spur: 78,
      tire: "pin-spike",
      wheel: "dish",
      wing: "buggy-wing",
      spring: "medium",
      rideHeight: 22,
      camber: -1.5,
      paint: "acid-lime",
      finish: "gloss",
      livery: "two-tone",
      anodized: "gold",
      leds: false,
    },
  },
  {
    name: "Baja 4x4 Short Course",
    config: {
      ...DEFAULT_CONFIG,
      platform: "sct",
      chassis: "aluminum",
      drivetrain: "4wd-shaft",
      motor: "bl4300",
      battery: "lipo3s",
      pinion: 18,
      spur: 84,
      tire: "all-terrain",
      wheel: "five-spoke",
      wing: "none",
      spring: "medium",
      rideHeight: 34,
      camber: -1.0,
      paint: "corsa-red",
      finish: "matte",
      livery: "stripes",
      anodized: "red",
      leds: true,
    },
  },
  {
    name: "Summit 1/10 Trail Rig",
    config: {
      ...DEFAULT_CONFIG,
      platform: "crawler",
      chassis: "aluminum",
      drivetrain: "4wd-shaft",
      motor: "brushed27t",
      battery: "lipo2s",
      pinion: 14,
      spur: 88,
      tire: "mud-crawler",
      wheel: "beadlock",
      wing: "roof-rack",
      spring: "soft",
      rideHeight: 42,
      camber: 0,
      paint: "gulf-cyan",
      finish: "matte",
      livery: "two-tone",
      anodized: "gunmetal",
      leds: true,
    },
  },
];

export function sanitizeConfig(raw = {}) {
  const pick = (obj, val, fallback) => (Object.hasOwn(obj, val) ? val : fallback);
  const clamp = (n, min, max, fallback) => {
    const x = Number(n);
    return Number.isFinite(x) ? Math.max(min, Math.min(max, x)) : fallback;
  };
  return {
    platform: pick(PLATFORMS, raw.platform, DEFAULT_CONFIG.platform),
    chassis: pick(CHASSIS_MATERIALS, raw.chassis, DEFAULT_CONFIG.chassis),
    drivetrain: pick(DRIVETRAINS, raw.drivetrain, DEFAULT_CONFIG.drivetrain),
    motor: pick(MOTORS, raw.motor, DEFAULT_CONFIG.motor),
    battery: pick(BATTERIES, raw.battery, DEFAULT_CONFIG.battery),
    pinion: Math.round(clamp(raw.pinion, 12, 34, DEFAULT_CONFIG.pinion)),
    spur: Math.round(clamp(raw.spur, 70, 92, DEFAULT_CONFIG.spur)),
    tire: pick(TIRES, raw.tire, DEFAULT_CONFIG.tire),
    wheel: pick(WHEELS, raw.wheel, DEFAULT_CONFIG.wheel),
    wing: pick(WINGS, raw.wing, DEFAULT_CONFIG.wing),
    spring: pick(SPRINGS, raw.spring, DEFAULT_CONFIG.spring),
    rideHeight: Math.round(clamp(raw.rideHeight, 5, 45, DEFAULT_CONFIG.rideHeight)),
    camber: Math.round(clamp(raw.camber, -6, 2, DEFAULT_CONFIG.camber) * 2) / 2,
    paint: PAINT_COLORS.some((c) => c.id === raw.paint) ? raw.paint : DEFAULT_CONFIG.paint,
    finish: ["gloss", "matte", "metallic"].includes(raw.finish) ? raw.finish : DEFAULT_CONFIG.finish,
    livery: ["solid", "stripes", "two-tone", "hood"].includes(raw.livery) ? raw.livery : DEFAULT_CONFIG.livery,
    anodized: ANODIZED_COLORS.some((c) => c.id === raw.anodized) ? raw.anodized : DEFAULT_CONFIG.anodized,
    leds: Boolean(raw.leds ?? DEFAULT_CONFIG.leds),
    bodyMode: ["solid", "ghost", "off"].includes(raw.bodyMode) ? raw.bodyMode : DEFAULT_CONFIG.bodyMode,
  };
}

export function computeTelemetry(cfg) {
  const p = PLATFORMS[cfg.platform];
  const ch = CHASSIS_MATERIALS[cfg.chassis];
  const dr = DRIVETRAINS[cfg.drivetrain];
  const m = MOTORS[cfg.motor];
  const bat = BATTERIES[cfg.battery];
  const tire = TIRES[cfg.tire];
  const wheel = WHEELS[cfg.wheel];
  const wing = WINGS[cfg.wing];

  const gearRatio = cfg.spur / cfg.pinion;
  const fdr = gearRatio * p.internalRatio;
  const motorRpm = m.kv * bat.volts;
  const wheelRpm = motorRpm / fdr;
  const circumM = (tire.diameterMm / 1000) * Math.PI;
  const rawKmh = (wheelRpm * circumM * 60) / 1000;
  const topSpeedKmh = Math.min(138, rawKmh * dr.eff * p.aeroDrag);
  const topSpeedMph = topSpeedKmh * 0.621371;

  const weightG = p.baseWeight + ch.weight + dr.weight + m.weight + bat.weight + tire.weight + (cfg.leds ? 28 : 0);
  const effectiveWatts = m.watts * (bat.volts / 7.4) * 0.78;
  const powerToWeight = (effectiveWatts / (weightG / 1000));
  const zeroTo30 = Math.max(1.15, Math.min(9.5, 420 / Math.max(80, powerToWeight * (dr.awd ? 1.18 : 0.92))));

  const wattHours = (bat.volts * bat.mah) / 1000;
  const avgDrawW = Math.max(55, effectiveWatts * 0.28);
  const runtimeMin = Math.round((wattHours / avgDrawW) * 60);

  const totalPrice = p.basePrice + ch.price + dr.price + m.price + bat.price + tire.price + wheel.price + wing.price + (cfg.leds ? 24 : 0);

  const warnings = [];
  if (bat.cells > m.maxCells) {
    warnings.push(`${bat.name} exceeds ${m.name} max rating (${m.maxCells}S) — risk of ESC/motor thermal shutdown.`);
  }
  if (motorRpm > 56000) {
    warnings.push(`Unloaded motor RPM (${Math.round(motorRpm).toLocaleString()}) exceeds typical 50k–55k rotor limit.`);
  }
  if (fdr < 5.0 && cfg.platform !== "touring") {
    warnings.push(`Tall gearing (FDR ${fdr.toFixed(2)}) for off-road tires — watch motor temperature.`);
  }
  if (cfg.platform === "crawler" && topSpeedMph > 22) {
    warnings.push("High wheel speed for a trail crawler — consider 27T brushed or smaller pinion for slow crawl control.");
  }
  if (cfg.platform === "touring" && cfg.rideHeight > 14) {
    warnings.push("High ride height on a touring chassis will raise center of gravity and increase body roll.");
  }

  return {
    fdr: Number(fdr.toFixed(2)),
    motorRpm: Math.round(motorRpm),
    topSpeedMph: Number(topSpeedMph.toFixed(1)),
    topSpeedKmh: Number(topSpeedKmh.toFixed(1)),
    zeroTo30: Number(zeroTo30.toFixed(2)),
    runtimeMin,
    weightG,
    powerToWeight: Math.round(powerToWeight),
    clearanceMm: cfg.rideHeight,
    wheelbaseMm: p.wheelbase,
    trackMm: p.track,
    totalPrice,
    warnings,
  };
}
