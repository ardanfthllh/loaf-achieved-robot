// Loaf Achieved: A Flour-Dusted Robot's First Sourdough
// Original deterministic rasterizer. Node standard library only.
// Renders at 2x supersampling, box-downsamples to 1024x1024, encodes PNG by hand.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SIZE = 1024;
const SS = 2;
const W = SIZE * SS;
const H = SIZE * SS;

type RGBA = [number, number, number, number];
type Shade = (u: number, v: number) => RGBA;

const buf = new Uint8ClampedArray(W * H * 4);

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
function mix(c1: RGBA, c2: RGBA, t: number): RGBA {
  return [
    lerp(c1[0], c2[0], t),
    lerp(c1[1], c2[1], t),
    lerp(c1[2], c2[2], t),
    lerp(c1[3], c2[3], t),
  ];
}
function hex(s: string, a: number = 1): RGBA {
  const n = parseInt(s.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
}
function withAlpha(c: RGBA, a: number): RGBA {
  return [c[0], c[1], c[2], a];
}
// Vertical gradient shade factory: u,v in [-1,1] local space.
function vgrad(top: string, bottom: string, a: number = 1): Shade {
  const t = hex(top, a);
  const b = hex(bottom, a);
  return (_u, v) => mix(t, b, clamp((v + 1) / 2, 0, 1));
}
// Lit-from-upper-left shade: bright at (-0.5,-0.6), deep at (0.8,0.9).
function lit(light: string, mid: string, dark: string, a: number = 1): Shade {
  const L = hex(light, a);
  const M = hex(mid, a);
  const D = hex(dark, a);
  return (u, v) => {
    const d = clamp((u * 0.55 + v * 0.75 + 1.05) / 2.1, 0, 1);
    return d < 0.5 ? mix(L, M, d * 2) : mix(M, D, (d - 0.5) * 2);
  };
}
function solid(c: string, a: number = 1): Shade {
  const col = hex(c, a);
  return () => col;
}
// Primitives accept either a shade function or a flat RGBA color.
type Paint = Shade | RGBA;
function asShade(p: Paint): Shade {
  return Array.isArray(p) ? () => p : p;
}

function blend(px: number, py: number, c: RGBA): void {
  if (px < 0 || py < 0 || px >= W || py >= H) return;
  const a = clamp(c[3], 0, 1);
  if (a <= 0) return;
  const i = (py * W + px) * 4;
  const ia = 1 - a;
  buf[i] = c[0] * a + buf[i] * ia;
  buf[i + 1] = c[1] * a + buf[i + 1] * ia;
  buf[i + 2] = c[2] * a + buf[i + 2] * ia;
  buf[i + 3] = 255;
}

// Deterministic PRNG (mulberry32) so speckles are identical every run.
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- Primitives (coordinates in 1024-space, scaled by SS internally) ---

function fillEllipse(
  cx: number, cy: number, rx: number, ry: number,
  rot: number, paint: Paint,
): void {
  const shade = asShade(paint);
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const ext = Math.sqrt(rx * rx + ry * ry) + 2;
  const x0 = Math.max(0, Math.floor((cx - ext) * SS));
  const x1 = Math.min(W - 1, Math.ceil((cx + ext) * SS));
  const y0 = Math.max(0, Math.floor((cy - ext) * SS));
  const y1 = Math.min(H - 1, Math.ceil((cy + ext) * SS));
  for (let py = y0; py <= y1; py++) {
    const dy = py / SS - cy;
    for (let px = x0; px <= x1; px++) {
      const dx = px / SS - cx;
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      const u = lx / rx;
      const v = ly / ry;
      if (u * u + v * v <= 1) blend(px, py, shade(u, v));
    }
  }
}

// Soft radial puff (flour clouds, glows, shadows): alpha falls off to edge.
function softEllipse(
  cx: number, cy: number, rx: number, ry: number,
  rot: number, color: RGBA,
): void {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const ext = Math.sqrt(rx * rx + ry * ry) + 2;
  const x0 = Math.max(0, Math.floor((cx - ext) * SS));
  const x1 = Math.min(W - 1, Math.ceil((cx + ext) * SS));
  const y0 = Math.max(0, Math.floor((cy - ext) * SS));
  const y1 = Math.min(H - 1, Math.ceil((cy + ext) * SS));
  for (let py = y0; py <= y1; py++) {
    const dy = py / SS - cy;
    for (let px = x0; px <= x1; px++) {
      const dx = px / SS - cx;
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      const d2 = (lx / rx) * (lx / rx) + (ly / ry) * (ly / ry);
      if (d2 < 1) {
        const fall = Math.pow(1 - d2, 1.6);
        blend(px, py, withAlpha(color, color[3] * fall));
      }
    }
  }
}

function fillRRect(
  cx: number, cy: number, w: number, h: number, r: number,
  rot: number, paint: Paint,
): void {
  const shade = asShade(paint);
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const ext = Math.sqrt(w * w + h * h) / 2 + 2;
  const x0 = Math.max(0, Math.floor((cx - ext) * SS));
  const x1 = Math.min(W - 1, Math.ceil((cx + ext) * SS));
  const y0 = Math.max(0, Math.floor((cy - ext) * SS));
  const y1 = Math.min(H - 1, Math.ceil((cy + ext) * SS));
  const hw = w / 2;
  const hh = h / 2;
  for (let py = y0; py <= y1; py++) {
    const dy = py / SS - cy;
    for (let px = x0; px <= x1; px++) {
      const dx = px / SS - cx;
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      const qx = Math.abs(lx) - (hw - r);
      const qy = Math.abs(ly) - (hh - r);
      const sdf =
        Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
        Math.min(Math.max(qx, qy), 0) - r;
      if (sdf <= 0) blend(px, py, shade(lx / hw, ly / hh));
    }
  }
}

function capsule(
  x1: number, y1: number, x2: number, y2: number,
  r: number, paint: Paint,
): void {
  const shade = asShade(paint);
  const minx = Math.min(x1, x2) - r - 2;
  const maxx = Math.max(x1, x2) + r + 2;
  const miny = Math.min(y1, y2) - r - 2;
  const maxy = Math.max(y1, y2) + r + 2;
  const px0 = Math.max(0, Math.floor(minx * SS));
  const px1 = Math.min(W - 1, Math.ceil(maxx * SS));
  const py0 = Math.max(0, Math.floor(miny * SS));
  const py1 = Math.min(H - 1, Math.ceil(maxy * SS));
  const vx = x2 - x1;
  const vy = y2 - y1;
  const len2 = vx * vx + vy * vy || 1;
  for (let py = py0; py <= py1; py++) {
    const y = py / SS;
    for (let px = px0; px <= px1; px++) {
      const x = px / SS;
      const t = clamp(((x - x1) * vx + (y - y1) * vy) / len2, 0, 1);
      const qx = x1 + vx * t;
      const qy = y1 + vy * t;
      const d = Math.hypot(x - qx, y - qy);
      if (d <= r) {
        // u along segment, v across it (for cylindrical shading)
        const across = ((x - qx) * -vy + (y - qy) * vx) / (Math.sqrt(len2) * r);
        blend(px, py, shade(t * 2 - 1, clamp(across, -1, 1)));
      }
    }
  }
}

function polygon(points: Array<[number, number]>, paint: Paint): void {
  const shade = asShade(paint);
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
  for (const [x, y] of points) {
    minx = Math.min(minx, x); maxx = Math.max(maxx, x);
    miny = Math.min(miny, y); maxy = Math.max(maxy, y);
  }
  const cx = (minx + maxx) / 2;
  const cy = (miny + maxy) / 2;
  const hw = Math.max(1, (maxx - minx) / 2);
  const hh = Math.max(1, (maxy - miny) / 2);
  const px0 = Math.max(0, Math.floor(minx * SS));
  const px1 = Math.min(W - 1, Math.ceil(maxx * SS));
  const py0 = Math.max(0, Math.floor(miny * SS));
  const py1 = Math.min(H - 1, Math.ceil(maxy * SS));
  const n = points.length;
  // Scanline fill: edge intersections once per row, then fill spans.
  for (let py = py0; py <= py1; py++) {
    const y = py / SS;
    const hits: number[] = [];
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      if ((yi > y) !== (yj > y)) {
        hits.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
      }
    }
    hits.sort((a, b) => a - b);
    for (let k = 0; k + 1 < hits.length; k += 2) {
      const xa = Math.max(px0, Math.ceil(hits[k] * SS));
      const xb = Math.min(px1, Math.floor(hits[k + 1] * SS));
      for (let px = xa; px <= xb; px++) {
        blend(px, py, shade((px / SS - cx) / hw, (y - cy) / hh));
      }
    }
  }
}

// Smooth blob through control points (Catmull-Rom -> polygon).
function blob(
  pts: Array<[number, number]>, shade: Paint, steps: number = 14,
): void {
  const out: Array<[number, number]> = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  polygon(out, shade);
}

// Arc stroke (smile, steam, scoring) as a chain of small capsules.
function arcStroke(
  cx: number, cy: number, rx: number, ry: number,
  a0: number, a1: number, r: number, shade: Paint,
): void {
  const steps = 40;
  let prev: [number, number] | null = null;
  for (let i = 0; i <= steps; i++) {
    const a = lerp(a0, a1, i / steps);
    const p: [number, number] = [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
    if (prev) capsule(prev[0], prev[1], p[0], p[1], r, shade);
    prev = p;
  }
}

// --- Scene ---

function drawBackground(): void {
  // Warm wall gradient with a soft radial glow behind the hero.
  const top = hex("#f6cf9a");
  const mid = hex("#eaa873");
  const bot = hex("#c97a4e");
  for (let py = 0; py < H; py++) {
    const v = py / H;
    const base = v < 0.55 ? mix(top, mid, v / 0.55) : mix(mid, bot, (v - 0.55) / 0.45);
    for (let px = 0; px < W; px++) {
      const dx = px / W - 0.5;
      const dy = py / H - 0.42;
      const glow = Math.max(0, 1 - Math.hypot(dx, dy) * 1.7);
      const c = mix(base, hex("#fff0cf"), glow * glow * 0.55);
      const i = (py * W + px) * 4;
      buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = 255;
    }
  }
  // Big soft arch niche behind robot (silhouette separator).
  fillRRect(512, 500, 700, 900, 330, 0, vgrad("#f9e2b8", "#eebd8a", 0.85));
  fillRRect(512, 500, 636, 840, 300, 0, vgrad("#fcebc6", "#f3cd97", 0.9));
  // Hanging pendant lamps, left and right, out of the focal path.
  for (const lx of [128, 896]) {
    capsule(lx, -10, lx, 96, 5, solid("#7a4a30", 0.8));
    polygon(
      [[lx - 62, 168], [lx + 62, 168], [lx + 30, 96], [lx - 30, 96]],
      lit("#b85c3e", "#9c4630", "#77331f"),
    );
    fillEllipse(lx, 176, 34, 16, 0, solid("#ffd98c"));
    softEllipse(lx, 220, 130, 110, 0, hex("#ffdf9e", 0.35));
  }
  // Window left with morning panes.
  fillRRect(150, 420, 196, 300, 26, 0, solid("#8a5636"));
  fillRRect(150, 420, 168, 272, 18, 0, vgrad("#ffe9bb", "#f7c47e"));
  capsule(150, 292, 150, 548, 7, solid("#8a5636"));
  capsule(70, 420, 230, 420, 7, solid("#8a5636"));
  fillEllipse(112, 356, 34, 34, 0, hex("#fff3cf", 0.9));
  softEllipse(150, 420, 170, 210, 0, hex("#ffe2a8", 0.28));
  // Shelf right with jars and a plant.
  fillRRect(868, 452, 240, 20, 8, 0, lit("#a06a42", "#85552f", "#653f20"));
  const jarCols: Array<[number, number, string, string]> = [
    [792, 62, "#d96f4e", "#a84a30"],
    [856, 84, "#e9b44c", "#b9832e"],
    [924, 54, "#7fae8e", "#557a62"],
  ];
  for (const [jx, jh, jc, jd] of jarCols) {
    fillRRect(jx, 442 - jh / 2, 52, jh, 12, 0, lit(jc, jc, jd));
    fillRRect(jx, 442 - jh - 6, 56, 14, 6, 0, solid("#6e4526"));
    fillEllipse(jx - 12, 442 - jh / 2, 7, jh / 3, 0, hex("#ffffff", 0.28));
  }
  // Little plant on a lower shelf.
  fillRRect(880, 620, 210, 18, 8, 0, lit("#a06a42", "#85552f", "#653f20"));
  polygon([[852, 612], [908, 612], [896, 556], [864, 556]], lit("#c65f3d", "#a84a2c", "#7e3519"));
  for (const [lx, ly, lr] of [[858, 530, -0.7], [880, 512, 0], [904, 532, 0.7], [868, 548, -0.4], [894, 548, 0.4]] as Array<[number, number, number]>) {
    fillEllipse(lx, ly, 15, 34, lr, lit("#8fbf7a", "#639551", "#446e38"));
  }
  // String of bunting across the top corners for festivity.
  const buntCols = ["#d96f4e", "#e9b44c", "#7fae8e", "#e58aa5", "#6f9fc4"];
  const rand = rng(777);
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    const x = lerp(40, 984, t);
    const y = 36 + Math.sin(t * Math.PI) * 54;
    if (x > 300 && x < 724) continue; // keep the loaf's sky clear
    const sway = (rand() - 0.5) * 6;
    polygon(
      [[x - 26, y], [x + 26, y], [x + sway, y + 52]],
      lit(buntCols[i % buntCols.length], buntCols[i % buntCols.length], "#000000", 0.92),
    );
  }
  // Counter / table the robot stands on.
  polygon([[0, 884], [1024, 884], [1024, 1024], [0, 1024]], vgrad("#9c6640", "#6e4526"));
  fillRRect(512, 888, 1024, 22, 8, 0, lit("#b57e50", "#96653c", "#754b27"));
  for (const gy of [934, 972, 1006]) {
    capsule(0, gy, 1024, gy, 3, hex("#5d3a1f", 0.45));
  }
  // Checked cloth peeking at the counter edge.
  for (let i = 0; i < 8; i++) {
    const x = 96 + i * 34;
    fillRRect(x, 916, 34, 44, 4, 0, solid(i % 2 ? "#f3e3c2" : "#c65f3d", 0.95));
  }
  // Flour sack slumped left, spilling a white puddle.
  blob(
    [[86, 884], [74, 790], [96, 724], [140, 700], [186, 716], [204, 786], [196, 884]],
    lit("#e8d9b8", "#cdb488", "#a68c5e"),
  );
  fillEllipse(142, 714, 46, 20, -0.12, lit("#fffaf0", "#f3e8d2", "#d9c8a6"));
  fillRRect(142, 806, 84, 52, 10, -0.06, solid("#b85c3e", 0.9));
  fillEllipse(142, 800, 22, 15, 0, hex("#f7e8c8", 0.95));
  softEllipse(238, 892, 110, 20, 0, hex("#fff6e6", 0.75));
  // Rolling pin resting right.
  capsule(796, 872, 946, 856, 17, lit("#e3b57e", "#c49155", "#96683a"));
  capsule(772, 874, 800, 872, 9, solid("#8a5636"));
  capsule(942, 856, 972, 854, 9, solid("#8a5636"));
}

function rotPt(cx: number, cy: number, lx: number, ly: number, rot: number): [number, number] {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return [cx + lx * c - ly * s, cy + lx * s + ly * c];
}

function drawRobot(): void {
  // Grounding shadow on the counter.
  softEllipse(512, 912, 270, 34, 0, hex("#4a2c17", 0.5));
  softEllipse(512, 904, 190, 24, 0, hex("#4a2c17", 0.45));

  const teal = lit("#7fc7bd", "#4f9a92", "#2f6f6a");
  const tealDark = lit("#5aa89f", "#3d847d", "#275c58");
  const creamMetal = lit("#fdf3dd", "#f0dcb4", "#cdb083");

  // Arms first (shoulders tuck behind the torso), reaching up to the board.
  // Left arm: shoulder -> elbow out wide -> hand under board's high end.
  capsule(392, 700, 272, 512, 36, tealDark);
  capsule(272, 512, 302, 336, 32, teal);
  // Right arm: shoulder -> elbow -> hand under board's sagging end.
  capsule(632, 700, 764, 556, 36, tealDark);
  capsule(764, 556, 726, 404, 32, teal);
  // Segment rings on the forearms.
  for (const [x, y, a] of [[284, 452, 0.17], [290, 398, 0.17], [750, 500, -0.24], [738, 452, -0.24]] as Array<[number, number, number]>) {
    fillEllipse(x, y, 36, 13, a, solid("#2f6f6a", 0.55));
  }
  // Elbow joints with brass bolts.
  for (const [x, y] of [[272, 512], [764, 556]] as Array<[number, number]>) {
    fillEllipse(x, y, 40, 40, 0, lit("#f2c879", "#d9a24e", "#a9762f"));
    fillEllipse(x, y, 15, 15, 0, lit("#ffe3a1", "#e9b44c", "#b9832e"));
    fillEllipse(x - 5, y - 6, 5, 5, 0, hex("#fff6da", 0.9));
  }

  // Feet: two earnest shoes planted wide, dusted white on top.
  for (const fx of [428, 596]) {
    capsule(fx, 852, fx, 892, 24, tealDark);
    fillRRect(fx, 902, 118, 42, 20, 0, lit("#c65f3d", "#a84a2c", "#7e3519"));
    fillRRect(fx, 918, 118, 14, 7, 0, solid("#5d3a1f"));
    softEllipse(fx - 14, 884, 40, 12, 0, hex("#fffaf0", 0.8));
  }

  // Torso: round teal belly.
  fillEllipse(512, 776, 178, 150, 0, teal);
  fillEllipse(512, 776, 178, 150, 0, (u, v) =>
    v > 0.55 ? hex("#2f6f6a", (v - 0.55) * 0.5) : hex("#ffffff", 0));
  // Belly highlight.
  softEllipse(448, 712, 80, 60, -0.5, hex("#ffffff", 0.35));

  // Apron: cream, flour-dusted, with straps, pocket and a wooden spoon.
  blob(
    [[420, 672], [604, 672], [640, 790], [626, 896], [512, 912], [398, 896], [384, 790]],
    lit("#fff8ea", "#f3e3c2", "#d9bf92"),
  );
  capsule(448, 676, 470, 612, 13, solid("#e8d3a8"));
  capsule(576, 676, 554, 612, 13, solid("#e8d3a8"));
  // Apron waist tie bow at the side.
  fillEllipse(648, 748, 30, 17, -0.6, lit("#d96f4e", "#b8502f", "#8c3a20"));
  fillEllipse(652, 782, 28, 15, 0.7, lit("#d96f4e", "#b8502f", "#8c3a20"));
  fillEllipse(634, 764, 14, 14, 0, solid("#a84a2c"));
  // Pocket with spoon handle poking out.
  capsule(566, 800, 592, 736, 9, lit("#c49155", "#a9762f", "#7e5a24"));
  fillEllipse(596, 728, 16, 22, 0.4, lit("#e3b57e", "#c49155", "#96683a"));
  fillRRect(512, 838, 150, 92, 16, 0, lit("#f7ead0", "#ecd9ae", "#cdb083"));
  capsule(442, 800, 582, 800, 5, hex("#c9a86a", 0.8));
  // Flour handprint on the apron + smears (soft shadow first so the
  // white print reads against the cream apron).
  softEllipse(466, 762, 46, 54, 0.3, hex("#c9a86a", 0.45));
  softEllipse(462, 756, 44, 52, 0.3, hex("#ffffff", 0.9));
  for (let i = 0; i < 4; i++) {
    softEllipse(436 + i * 18, 700 - (i % 2) * 8, 10, 26, (i - 1.5) * 0.22, hex("#ffffff", 0.8));
  }
  softEllipse(572, 872, 58, 26, -0.2, hex("#ffffff", 0.7));
  softEllipse(430, 862, 40, 20, 0.3, hex("#ffffff", 0.65));

  // Neckerchief knot under the chin.
  polygon([[456, 678], [568, 678], [512, 752]], lit("#e0684a", "#c04e30", "#8c3a20"));
  fillEllipse(512, 684, 26, 20, 0, lit("#f0855f", "#d95f3d", "#a8431f"));
  softEllipse(492, 706, 26, 18, 0.4, hex("#ffffff", 0.55));

  // Ear knobs.
  for (const ex of [318, 706]) {
    fillEllipse(ex, 548, 34, 44, 0, lit("#f2c879", "#d9a24e", "#a9762f"));
    fillEllipse(ex, 548, 15, 22, 0, solid("#b9832e"));
  }

  // Head: big rounded cream dome.
  fillRRect(512, 536, 372, 308, 128, 0, creamMetal);
  // Lower-head shading band.
  fillRRect(512, 536, 372, 308, 128, 0, (_u, v) =>
    v > 0.62 ? hex("#b98f56", (v - 0.62) * 0.55) : hex("#ffffff", 0));
  softEllipse(420, 452, 110, 66, -0.5, hex("#ffffff", 0.5));
  // Rivets along the head seam.
  for (const rx of [380, 446, 578, 644]) {
    fillEllipse(rx, 664, 8, 8, 0, solid("#c9a86a"));
    fillEllipse(rx - 2, 661, 3, 3, 0, hex("#fff6da", 0.9));
  }

  // Face screen: deep teal glass.
  fillRRect(512, 540, 292, 228, 96, 0, lit("#2e5f63", "#1e4348", "#122e33"));
  softEllipse(440, 470, 90, 48, -0.6, hex("#bfe8dd", 0.22));

  // THE eye: one big glowing amber eye, squinting with pride,
  // pupil glancing up at the loaf.
  softEllipse(512, 522, 104, 92, 0, hex("#ffbe55", 0.4));
  fillEllipse(512, 522, 72, 66, 0, lit("#ffe9b0", "#ffc95e", "#e08e2e"));
  fillEllipse(512, 506, 34, 38, 0, lit("#5a3a22", "#3a2413", "#201206"));
  fillEllipse(498, 488, 13, 16, 0, hex("#ffffff", 0.95));
  fillEllipse(528, 522, 6, 8, 0, hex("#ffe9b0", 0.85));
  // Proud squint: upper lid presses down in a happy arc.
  blob(
    [[432, 500], [470, 452], [554, 452], [592, 500], [548, 488], [512, 496], [476, 488]],
    solid("#1e4348"),
  );
  arcStroke(512, 540, 76, 62, Math.PI * 1.08, Math.PI * 1.92, 9, solid("#0f262b"));
  // Lower lid squeeze line.
  arcStroke(512, 506, 66, 74, Math.PI * 0.18, Math.PI * 0.82, 7, hex("#0f262b", 0.85));
  // Raised, delighted eyebrow.
  arcStroke(512, 512, 92, 96, Math.PI * 1.18, Math.PI * 1.72, 11, solid("#7a4a30"));

  // Rosy cheeks.
  softEllipse(408, 592, 34, 22, 0, hex("#f28b82", 0.75));
  softEllipse(616, 592, 34, 22, 0, hex("#f28b82", 0.75));

  // Proud little open smile, chin up.
  blob(
    [[472, 606], [512, 622], [552, 606], [544, 640], [512, 652], [480, 640]],
    solid("#3a1f14"),
  );
  blob([[488, 632], [512, 640], [536, 632], [528, 648], [512, 652], [496, 648]],
    solid("#e0684a"));
  arcStroke(512, 596, 46, 34, Math.PI * 0.12, Math.PI * 0.88, 8, solid("#7a3a24"));

  // Flour dusting on the face: splotch on forehead, cheek, chin.
  softEllipse(604, 452, 52, 34, 0.5, hex("#ffffff", 0.9));
  softEllipse(636, 486, 30, 22, 0.4, hex("#ffffff", 0.8));
  softEllipse(392, 622, 40, 26, -0.4, hex("#ffffff", 0.75));
  softEllipse(560, 664, 56, 20, 0.15, hex("#ffffff", 0.8));
  softEllipse(410, 430, 44, 26, -0.5, hex("#ffffff", 0.7));

  // Tiny chef hat perched askew on the dome, also flour-dusted.
  const hatRot = -0.42;
  const [hx, hy] = [366, 430];
  for (const [ox, oy, orr] of [[-52, -34, 44], [0, -56, 54], [52, -32, 42], [0, -18, 58]] as Array<[number, number, number]>) {
    const [px, py] = rotPt(hx, hy, ox, oy, hatRot);
    fillEllipse(px, py, orr, orr * 0.92, hatRot, lit("#ffffff", "#f6ecd8", "#d9c8a6"));
  }
  const [bx, by] = rotPt(hx, hy, 0, 16, hatRot);
  fillRRect(bx, by, 148, 44, 16, hatRot, lit("#fffaf0", "#f0e2c6", "#cdb083"));
  softEllipse(hx + 30, hy - 66, 40, 24, 0.4, hex("#ffffff", 0.95));
  // Antenna nub with a star tip on the other side.
  capsule(632, 404, 664, 352, 8, solid("#b9832e"));
  fillEllipse(668, 344, 17, 17, 0, lit("#ffe3a1", "#e9b44c", "#b9832e"));
  softEllipse(668, 344, 44, 44, 0, hex("#ffd98c", 0.45));
}

function drawLoafAndHands(): void {
  const tilt = 0.24; // board + loaf lean: right side sagging down
  const bcx = 512;
  const bcy = 336;

  // Board shadow cast onto the robot's head.
  softEllipse(512, 404, 300, 40, tilt, hex("#7a4a26", 0.28));

  // Wooden board.
  fillRRect(bcx, bcy, 700, 54, 20, tilt, lit("#c49155", "#a9762f", "#7e5a24"));
  fillRRect(bcx, bcy - 12, 700, 18, 9, tilt, hex("#e3b57e", 0.55));
  for (const off of [-9, 2, 12]) {
    const [ax, ay] = rotPt(bcx, bcy, -316, off, tilt);
    const [bx, by] = rotPt(bcx, bcy, 316, off, tilt);
    capsule(ax, ay, bx, by, 2.5, hex("#7e5a24", 0.5));
  }
  // Board handle hole at the high end.
  const [holeX, holeY] = rotPt(bcx, bcy, -306, 0, tilt);
  fillEllipse(holeX, holeY, 13, 10, tilt, solid("#5d3a1f"));

  // Loaf contact shadow on the board.
  const [shX, shY] = rotPt(bcx, bcy, 6, -26, tilt);
  softEllipse(shX, shY, 272, 34, tilt, hex("#5d3a1f", 0.45));

  // The loaf: tall proud dome on the left, sagging droop on the right.
  const crust = lit("#f6c177", "#dd8f3f", "#a85a24");
  const local: Array<[number, number]> = [
    [-282, 28], [-262, -58], [-178, -122], [-64, -152], [58, -146],
    [168, -112], [244, -52], [282, 22], [258, 82], [168, 116],
    [36, 128], [-120, 124], [-228, 98],
  ];
  // Drooping lobe first, so the main body swallows its seam and only
  // the sag spilling over the board's low edge shows.
  const [dx, dy] = rotPt(bcx, bcy - 118, 246, 74, tilt);
  fillEllipse(dx, dy, 96, 86, tilt + 0.45, crust);
  const [tx, ty] = rotPt(bcx, bcy - 118, 300, 140, tilt);
  fillEllipse(tx, ty, 44, 60, tilt + 0.3, crust);
  const world = local.map(([lx, ly]) => rotPt(bcx, bcy - 118, lx, ly, tilt));
  blob(world, crust);
  // Toasted underside band.
  const under = local
    .slice(6)
    .concat([[-282, 28]])
    .map(([lx, ly]) => rotPt(bcx, bcy - 118, lx * 0.97, ly * 0.97 + 26, tilt));
  blob(under, (_u, v) => hex("#8c4a1e", clamp((v + 0.2) * 0.75, 0, 0.62)));
  // Golden top sheen.
  const [gx, gy] = rotPt(bcx, bcy - 118, -96, -104, tilt);
  softEllipse(gx, gy, 150, 58, tilt - 0.15, hex("#ffe0ae", 0.55));

  // Scoring slashes: three pale opened cuts slanting across the dome,
  // each a gently bowed diagonal (dark rim under a cream core).
  for (const [sx, sy] of [[-172, -72], [-38, -96], [98, -76]] as Array<[number, number]>) {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const lx = sx + lerp(-52, 52, t);
      const ly = sy + lerp(44, -44, t) - Math.sin(t * Math.PI) * 14;
      pts.push(rotPt(bcx, bcy - 118, lx, ly, tilt));
    }
    for (const [r, paint] of [[16, solid("#a85a24")], [10, lit("#fff3d9", "#f7dfae", "#e0bc7e")]] as Array<[number, Paint]>) {
      for (let i = 0; i + 1 < pts.length; i++) {
        const taper = Math.sin(((i + 0.5) / (pts.length - 1)) * Math.PI);
        capsule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1],
          Math.max(3, r * (0.35 + taper * 0.65)), paint);
      }
    }
  }
  // Flour dusting settled on the crust.
  const dustSpots: Array<[number, number, number, number]> = [
    [-210, -70, 66, 30], [-70, -128, 84, 34], [84, -118, 72, 30],
    [196, -66, 56, 28], [-140, -20, 52, 24], [30, -52, 60, 26],
  ];
  for (const [lx, ly, rx, ry] of dustSpots) {
    const [px, py] = rotPt(bcx, bcy - 118, lx, ly, tilt);
    softEllipse(px, py, rx, ry, tilt, hex("#fffaf0", 0.75));
  }
  // Toasted speckles.
  const rand = rng(4242);
  for (let i = 0; i < 130; i++) {
    const lx = (rand() * 2 - 1) * 258;
    const ly = (rand() * 2 - 1) * 118;
    if ((lx / 272) ** 2 + (ly / 132) ** 2 > 0.92) continue;
    const [px, py] = rotPt(bcx, bcy - 118, lx, ly, tilt);
    fillEllipse(px, py, 2 + rand() * 4, 1.6 + rand() * 3, rand() * 3,
      hex(rand() > 0.5 ? "#8c4a1e" : "#f9d194", 0.5));
  }

  // Hands gripping the board from below, fingers curling over the edge.
  const handShade = lit("#fdf3dd", "#f0dcb4", "#c2a06e");
  const grips: Array<[number, number]> = [[-218, 26], [218, 26]];
  for (const [lx, ly] of grips) {
    const [hx, hy] = rotPt(bcx, bcy, lx, ly, tilt);
    fillEllipse(hx, hy + 16, 46, 38, tilt, handShade);
    for (let f = 0; f < 4; f++) {
      const [fx, fy] = rotPt(bcx, bcy, lx - 30 + f * 20, 8, tilt);
      const [tx2, ty2] = rotPt(bcx, bcy, lx - 30 + f * 20, -22, tilt);
      capsule(fx, fy + 18, tx2, ty2, 10.5, handShade);
      fillEllipse(tx2, ty2, 10.5, 10.5, 0, handShade);
    }
    // Thumb on the near side.
    const [thx, thy] = rotPt(bcx, bcy, lx + (lx < 0 ? 44 : -44), 30, tilt);
    fillEllipse(thx, thy, 17, 24, tilt + (lx < 0 ? -0.6 : 0.6), handShade);
    // Flour on the knuckles.
    softEllipse(hx - 8, hy + 2, 34, 20, tilt, hex("#ffffff", 0.8));
  }
}

function drawFlourAndMagic(): void {
  // Flour cloud puffs bursting around the board ends and shoulders.
  const puffs: Array<[number, number, number, number, number]> = [
    [196, 300, 74, 52, 0.8], [150, 356, 56, 42, 0.65], [252, 248, 48, 36, 0.6],
    [836, 430, 70, 50, 0.8], [884, 372, 50, 38, 0.6], [788, 486, 46, 34, 0.55],
    [330, 664, 58, 40, 0.5], [700, 664, 58, 40, 0.5],
    [512, 120, 90, 40, 0.35],
  ];
  for (const [x, y, rx, ry, a] of puffs) {
    softEllipse(x, y, rx, ry, 0, hex("#fffaf0", a));
    softEllipse(x - rx * 0.3, y - ry * 0.35, rx * 0.55, ry * 0.6, 0, hex("#ffffff", a * 0.9));
  }
  // Falling flour speckles everywhere, denser near the hero.
  const rand = rng(20261214);
  for (let i = 0; i < 420; i++) {
    const x = rand() * 1024;
    const y = rand() * 900;
    const near = 1 - Math.min(1, Math.hypot(x - 512, y - 460) / 620);
    if (rand() > 0.25 + near * 0.75) continue;
    const r = 1.4 + rand() * 3.6;
    fillEllipse(x, y, r, r * 0.85, 0, hex("#ffffff", 0.35 + rand() * 0.55));
  }
  // Steam curls rising off the fresh loaf.
  for (const [sx, phase] of [[392, 0], [512, 2.1], [628, 4.0]] as Array<[number, number]>) {
    let prev: [number, number] | null = null;
    for (let i = 0; i <= 26; i++) {
      const t = i / 26;
      const x = sx + Math.sin(phase + t * 5.2) * 26 * (0.4 + t);
      const y = 96 - t * 78;
      if (prev) {
        capsule(prev[0], prev[1], x, y, 7 - t * 3.4,
          hex("#ffffff", 0.5 * (1 - t * 0.75)));
      }
      prev = [x, y];
    }
  }
  // Sparkles of triumph around the loaf.
  const sparks: Array<[number, number, number]> = [
    [212, 168, 26], [818, 210, 30], [740, 108, 20], [300, 84, 18], [880, 320, 18],
  ];
  for (const [x, y, s] of sparks) {
    const star: Array<[number, number]> = [
      [x, y - s], [x + s * 0.22, y - s * 0.22], [x + s, y], [x + s * 0.22, y + s * 0.22],
      [x, y + s], [x - s * 0.22, y + s * 0.22], [x - s, y], [x - s * 0.22, y - s * 0.22],
    ];
    polygon(star, solid("#ffd98c", 0.95));
    softEllipse(x, y, s * 1.5, s * 1.5, 0, hex("#ffd98c", 0.3));
  }
  // Warm vignette to seat the focal point.
  for (let py = 0; py < H; py += 2) {
    for (let px = 0; px < W; px += 2) {
      const dx = px / W - 0.5;
      const dy = py / H - 0.46;
      const d = Math.hypot(dx, dy);
      const a = clamp((d - 0.52) * 0.85, 0, 0.34);
      if (a > 0) {
        blend(px, py, hex("#5d2f16", a));
        blend(px + 1, py, hex("#5d2f16", a));
        blend(px, py + 1, hex("#5d2f16", a));
        blend(px + 1, py + 1, hex("#5d2f16", a));
      }
    }
  }
}

// --- PNG encoding (hand-rolled, zlib from Node stdlib) ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function downsample(): Uint8ClampedArray {
  const out = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const oi = (y * SIZE + x) * 4;
      for (let ch = 0; ch < 4; ch++) {
        let sum = 0;
        for (let dy = 0; dy < SS; dy++) {
          for (let dx = 0; dx < SS; dx++) {
            sum += buf[((y * SS + dy) * W + (x * SS + dx)) * 4 + ch];
          }
        }
        out[oi + ch] = sum / (SS * SS);
      }
    }
  }
  return out;
}

// Per-row filter choice (None/Sub/Up/Average/Paeth) by minimum sum of
// absolute signed residuals: deterministic and keeps the file small.
function filterRows(img: Uint8ClampedArray): Uint8Array {
  const stride = SIZE * 4;
  const out = new Uint8Array((stride + 1) * SIZE);
  const cand = new Uint8Array(stride);
  for (let y = 0; y < SIZE; y++) {
    const row = img.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? img.subarray((y - 1) * stride, y * stride) : null;
    let bestType = 0;
    let bestScore = Infinity;
    let best: Uint8Array | null = null;
    for (let type = 0; type < 5; type++) {
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const left = i >= 4 ? row[i - 4] : 0;
        const up = prev ? prev[i] : 0;
        const upLeft = prev && i >= 4 ? prev[i - 4] : 0;
        let pred = 0;
        if (type === 1) pred = left;
        else if (type === 2) pred = up;
        else if (type === 3) pred = (left + up) >> 1;
        else if (type === 4) {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          pred = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        }
        const v = (row[i] - pred) & 0xff;
        cand[i] = v;
        score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) {
        bestScore = score;
        bestType = type;
        best = new Uint8Array(cand);
      }
    }
    out[y * (stride + 1)] = bestType;
    out.set(best as Uint8Array, y * (stride + 1) + 1);
  }
  return out;
}

function encodePng(img: Uint8ClampedArray): Uint8Array {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, SIZE);
  view.setUint32(4, SIZE);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = deflateSync(filterRows(img), { level: 9 });
  const parts = [signature, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const png = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    png.set(p, off);
    off += p.length;
  }
  return png;
}

function main(): void {
  drawBackground();
  drawRobot();
  drawLoafAndHands();
  drawFlourAndMagic();
  const png = encodePng(downsample());
  if (png.length > 1024 * 1024) {
    throw new Error(`entry.png is ${png.length} bytes; the gate allows at most 1 MiB`);
  }
  const outDir =
    process.env.OUTPUT_DIR ?? process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  mkdirSync(outDir, { recursive: true });
  const path = join(outDir, "entry.png");
  writeFileSync(path, png);
  console.log(`wrote ${path} (${png.length} bytes, ${SIZE}x${SIZE})`);
}

main();
