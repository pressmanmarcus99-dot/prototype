// Choreography: turns a simulated game's real scoring timeline into positions of players and ball, so what you watch
// (in the arenas, the Sports Center canvases) matches the score exactly. Everything is a pure function of
// (game, milliseconds into the game): every viewer sees the same thing. The shots that are not in the timeline are
// shown missing, never going in. Coordinates: metres, x along the pitch (home attacks +x), y across, z up.
import { GAME_MS, type Game, type SportId } from './league';

export interface Actor {
  x: number;
  y: number;
  team: 0 | 1; // 0 = home, 1 = away
  i: number;
  /** Radians the body faces. */
  face: number;
  /** 0 = standing, 1 = running (for the walk cycle). */
  run: number;
  role: 'p' | 'gk' | 'bat' | 'pit' | 'cat' | 'fld' | 'runner';
}
export interface SceneState {
  sport: SportId;
  actors: Actor[];
  ball: { x: number; y: number; z: number };
  flash: string;
  /** ms since the last scoring moment (large when none). */
  flashAge: number;
  /** Which side has the ball / is batting. */
  side: 0 | 1;
}

export const FIELD: Record<SportId, { hx: number; hy: number }> = {
  basketball: { hx: 14, hy: 7.5 },
  soccer: { hx: 52, hy: 34 },
  football: { hx: 55, hy: 24.4 },
  baseball: { hx: 110, hy: 110 },
};
export const HOOP = { inset: 1.575, z: 3.05 };

const SLOTS: Record<'basketball' | 'soccer' | 'football', Array<[number, number]>> = {
  basketball: [[0.3, -0.6], [0.3, 0.6], [0.5, 0], [0.7, -0.3], [0.7, 0.3]],
  soccer: [[0, 0], [0.2, -0.7], [0.2, -0.25], [0.2, 0.25], [0.2, 0.7], [0.45, -0.6], [0.45, 0], [0.45, 0.6], [0.7, -0.5], [0.75, 0], [0.7, 0.5]],
  football: [[0.4, -0.5], [0.4, -0.25], [0.4, 0], [0.4, 0.25], [0.4, 0.5], [0.22, 0], [0.15, 0.25], [0.45, -0.95], [0.45, 0.95], [0.5, -0.75], [0.5, 0.75]],
};
const SPREAD = { basketball: 15, soccer: 42, football: 32 };
const WOBBLE = { basketball: 0.9, soccer: 1.6, football: 0.7 };
const PHASE_MS = { basketball: 2800, soccer: 7000, football: 9000 };
const SCORE_MS = { basketball: 1500, soccer: 6000, football: 8000 };
const RESET_MS = { basketball: 700, soccer: 4800, football: 4800 };
const BLEND_MS = { basketball: 500, soccer: 1500, football: 1500 };
const PASSES = { basketball: 3, soccer: 4, football: 2 };
const HAND_Z = { basketball: 1.0, soccer: 0.2, football: 1.3 };

export const teamCount = (s: SportId): number => (s === 'basketball' ? 5 : s === 'baseball' ? 9 : 11);

export function hash3(a: number, b = 0, c = 0): number {
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 2246822519) ^ Math.imul((b | 0) ^ 0x85ebca6b, 3266489917) ^ Math.imul((c | 0) ^ 0xc2b2ae35, 668265263);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const ease = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** A team colour (shirt, trim) as 0xRRGGBB. */
export function teamHex(id: number): [number, number] {
  const hue = Math.floor(hash3(id * 7 + 3) * 360);
  const c = (h: number, s: number, l: number) => {
    const f = (n: number) => {
      const k = (n + h / 30) % 12;
      const a = s * Math.min(l, 1 - l);
      return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))));
    };
    return (f(0) << 16) | (f(8) << 8) | f(4);
  };
  return [c(hue, 0.75, 0.5), c((hue + 150) % 360, 0.7, 0.8)];
}

interface Phase {
  side: 0 | 1;
  start: number;
  end: number;
  score: boolean;
  /** Football touchdown runner / kind. */
  pts: number;
  seed: number;
}
interface Pt { x: number; y: number }
const dirOf = (side: 0 | 1) => (side === 0 ? 1 : -1);

/** Ordinary team sports: where actor `i` of `team` is while `side` attacks, `c` is the middle of the action. */
function posOf(sport: 'basketball' | 'soccer' | 'football', team: 0 | 1, i: number, side: 0 | 1, c: number, t: number): Pt {
  const F = FIELD[sport];
  const dir = dirOf(side);
  const [u, v] = SLOTS[sport][i];
  const att = team === side;
  let x: number;
  if (sport === 'soccer' && i === 0) x = att ? -dir * (F.hx - 2.5) : dir * (F.hx - 2.5);
  else x = att ? c + dir * (u - 0.5) * SPREAD[sport] : c + dir * (0.55 - u) * SPREAD[sport] * 0.9;
  const w = WOBBLE[sport];
  const ph = i * 1.7 + team * 2.9;
  x += Math.sin(t / 1100 + ph) * w + Math.sin(t / 430 + i) * w * 0.25;
  const y = v * F.hy * 0.8 * (att ? 1 : 0.9) + Math.cos(t / 1300 + ph * 1.3) * w + Math.cos(t / 510 + i * 3) * w * 0.25;
  const lim = F.hx * 0.97;
  return { x: clamp(x, -lim, lim), y: clamp(y, -F.hy * 0.95, F.hy * 0.95) };
}
const centre = (sport: 'basketball' | 'soccer' | 'football', side: 0 | 1, p: number) => dirOf(side) * FIELD[sport].hx * (0.1 + 0.55 * clamp(p, 0, 1));

type TS = 'basketball' | 'soccer' | 'football';

function phasePose(sport: TS, ph: Phase, team: 0 | 1, i: number, t: number): Pt {
  const p = clamp((t - ph.start) / Math.max(1, ph.end - ph.start), 0, 1);
  const base = posOf(sport, team, i, ph.side, centre(sport, ph.side, p), t);
  // A touchdown: the carrier runs it in.
  if (sport === 'football' && ph.score && ph.pts >= 6 && team === ph.side && i === shooterOf(sport, ph)) {
    const k = ease(clamp((p - 0.5) / 0.5, 0, 1));
    return { x: lerp(base.x, dirOf(ph.side) * (FIELD.football.hx - 2.5), k), y: lerp(base.y, (hash3(ph.seed, 5) - 0.5) * 14, k) };
  }
  return base;
}

/** The actor that shoots/carries at the end of a phase, and the pass chain before it. */
function chain(sport: TS, ph: Phase, first: number): number[] {
  const K = PASSES[sport];
  const n = SLOTS[sport].length;
  const lo = sport === 'soccer' ? 1 : 0;
  const out = [first];
  for (let k = 1; k <= K; k++) {
    let a = lo + Math.floor(hash3(ph.seed, k, 11) * (n - lo));
    if (a === out[k - 1]) a = lo + ((a - lo + 1) % (n - lo));
    out.push(a);
  }
  return out;
}
const shooterOf = (sport: TS, ph: Phase): number => {
  const c = chain(sport, ph, firstOf(sport, ph));
  return c[c.length - 1];
};
function firstOf(sport: TS, ph: Phase): number {
  const n = SLOTS[sport].length;
  const lo = sport === 'soccer' ? 1 : 0;
  return lo + Math.floor(hash3(ph.seed, 99) * (n - lo));
}

function goalPoint(sport: TS, side: 0 | 1, pts: number, seed: number): { x: number; y: number; z: number } {
  const F = FIELD[sport];
  const d = dirOf(side);
  if (sport === 'basketball') return { x: d * (F.hx - HOOP.inset), y: 0, z: HOOP.z };
  if (sport === 'soccer') return { x: d * F.hx, y: (hash3(seed, 3) - 0.5) * 5.4, z: 0.4 + hash3(seed, 4) * 1.3 };
  return pts >= 6 ? { x: d * (F.hx - 2.5), y: (hash3(seed, 5) - 0.5) * 14, z: 0.2 } : { x: d * (F.hx + 0.3), y: 0, z: 6.5 };
}
/** Where the ball ends up after the scoring moment. */
function restPoint(sport: TS, side: 0 | 1, pts: number, seed: number) {
  const g = goalPoint(sport, side, pts, seed);
  if (sport === 'soccer') return { ...g, x: g.x + dirOf(side) * 1.4, z: 0.12 };
  if (sport === 'football' && pts < 6) return { x: g.x + dirOf(side) * 3, y: 0, z: 0.15 };
  return { ...g, z: 0.12 };
}

function ballOnPhase(sport: TS, ph: Phase, nextFirst: { side: 0 | 1; idx: number } | null, t: number, ctx: { state: SceneState['actors'] | null }): { x: number; y: number; z: number } {
  const K = PASSES[sport];
  const ch = chain(sport, ph, firstOf(sport, ph));
  const p = clamp((t - ph.start) / Math.max(1, ph.end - ph.start), 0, 1);
  const at = (idx: number, tt: number) => phasePose(sport, ph, ph.side, idx, tt);
  const hz = HAND_Z[sport];
  void ctx;
  if (p < 0.6) {
    const q = (p / 0.6) * K;
    const k = Math.min(K - 1, Math.floor(q));
    const f = q - k;
    const a = at(ch[k], t);
    const b = at(ch[k + 1], t);
    const arc = sport === 'football' ? 2.6 : sport === 'basketball' ? 0.5 : 0.35;
    return { x: lerp(a.x, b.x, ease(f)), y: lerp(a.y, b.y, ease(f)), z: hz + Math.sin(Math.PI * f) * arc };
  }
  const shooter = ch[K];
  const s = at(shooter, t);
  const u = (p - 0.6) / 0.4;
  const F = FIELD[sport];
  const d = dirOf(ph.side);
  if (ph.score) {
    if (sport === 'football' && ph.pts >= 6) return { x: s.x, y: s.y, z: 1.2 };
    const g = goalPoint(sport, ph.side, ph.pts, ph.seed);
    const k = sport === 'soccer' ? u : ease(u);
    const arc = sport === 'basketball' ? 2.4 : sport === 'soccer' ? 0.4 : 9;
    const st = s;
    return { x: lerp(st.x, g.x, k), y: lerp(st.y, g.y, k), z: lerp(hz + 0.8, g.z, k) + Math.sin(Math.PI * u) * arc };
  }
  // A miss: it goes to a waypoint (rim, post, ground) and then to whoever gets the ball next.
  const wp = sport === 'basketball' ? { x: d * (F.hx - HOOP.inset), y: 0, z: HOOP.z } : sport === 'soccer' ? (hash3(ph.seed, 6) < 0.5 ? { x: d * F.hx, y: (hash3(ph.seed, 7) < 0.5 ? -1 : 1) * (4.5 + hash3(ph.seed, 8) * 3), z: 0.8 } : { ...at(0 as number, t), z: 0.6 }) : { x: s.x + d * 22, y: (hash3(ph.seed, 9) - 0.5) * 20, z: 0.2 };
  if (sport === 'soccer' && hash3(ph.seed, 6) >= 0.5) {
    // saved: the keeper of the defending team
    const gk = posOf('soccer', (1 - ph.side) as 0 | 1, 0, ph.side, centre('soccer', ph.side, p), t);
    wp.x = gk.x;
    wp.y = gk.y;
  }
  const uw = 0.55;
  if (u < uw) {
    const k = u / uw;
    const arc = sport === 'basketball' ? 2.2 : sport === 'soccer' ? 0.3 : 6;
    return { x: lerp(s.x, wp.x, ease(k)), y: lerp(s.y, wp.y, ease(k)), z: lerp(hz + 0.8, wp.z, k) + Math.sin(Math.PI * k) * arc };
  }
  const k = (u - uw) / (1 - uw);
  const nf = nextFirst ? phasePose(sport, { ...ph, side: nextFirst.side }, nextFirst.side === 0 ? 0 : 1, nextFirst.idx, t) : { x: wp.x, y: wp.y };
  return { x: lerp(wp.x, nf.x, ease(k)), y: lerp(wp.y, nf.y, ease(k)), z: lerp(wp.z, hz, k) + Math.sin(Math.PI * k) * 0.8 };
}

interface Plan {
  prev: Game['events'][number] | undefined;
  next: Game['events'][number] | undefined;
  t0: number;
  t1: number;
  resetEnd: number;
  phases: Phase[];
}
const planCache = new WeakMap<Game, Map<number, Plan>>();
function planFor(g: Game, tMs: number): Plan {
  const sport = g.sport as TS;
  const evs = g.events;
  let pi = -1;
  for (let i = 0; i < evs.length; i++) if (evs[i].at * GAME_MS <= tMs) pi = i;
  let m = planCache.get(g);
  if (!m) planCache.set(g, (m = new Map()));
  const hit = m.get(pi);
  if (hit) return hit;
  const prev = evs[pi];
  const next = evs[pi + 1];
  const t0 = prev ? prev.at * GAME_MS : 0;
  const t1 = next ? next.at * GAME_MS : GAME_MS;
  const len = Math.max(1, t1 - t0);
  const R = prev ? Math.min(RESET_MS[sport], len * 0.5) : 0;
  const S = next ? Math.min(SCORE_MS[sport], len - R) : 0;
  const span = t1 - S - (t0 + R);
  const P = PHASE_MS[sport];
  const n = span > P * 0.6 ? Math.max(1, Math.round(span / P)) : 0;
  const base = g.index * 977 + g.round * 131 + pi * 17 + g.season * 7919 + (sport === 'soccer' ? 1 : sport === 'football' ? 2 : 0);
  const phases: Phase[] = [];
  const startSide: 0 | 1 = prev ? ((1 - (prev.side === 'home' ? 0 : 1)) as 0 | 1) : 0;
  for (let j = 0; j < n; j++) {
    phases.push({ side: ((startSide + j) % 2) as 0 | 1, start: t0 + R + (j * span) / n, end: t0 + R + ((j + 1) * span) / n, score: false, pts: 0, seed: base * 31 + j });
  }
  if (next) phases.push({ side: next.side === 'home' ? 0 : 1, start: t1 - S, end: t1, score: true, pts: next.pts, seed: base * 31 + n });
  const plan = { prev, next, t0, t1, resetEnd: t0 + R, phases };
  if (m.size > 64) m.clear();
  m.set(pi, plan);
  return plan;
}

function choreoTeam(g: Game, tMs: number): SceneState {
  const sport = g.sport as TS;
  const plan = planFor(g, tMs);
  const { prev, t0, resetEnd, phases } = plan;
  const N = SLOTS[sport].length;
  const actors: Actor[] = [];
  const bl = BLEND_MS[sport];
  // Which phase is running (or null in the reset window / empty segment), and the one before it.
  let cur = -1;
  for (let j = 0; j < phases.length; j++) if (tMs >= phases[j].start) cur = j;
  const prevEnd: Phase | null = cur > 0 ? phases[cur - 1] : prev ? ({ side: prev.side === 'home' ? 0 : 1, start: t0 - 6000, end: t0, score: true, pts: prev.pts, seed: 0 } as Phase) : null;
  const first = phases[0];
  const poseTeam = (team: 0 | 1, i: number): Pt => {
    if (cur < 0) {
      // Reset window: from the end of the last play to the start of the next one.
      if (!first) return prevEnd ? phasePose(sport, prevEnd, team, i, tMs) : posOf(sport, team, i, 0, 0, tMs);
      const a = prevEnd ? phasePose(sport, { ...prevEnd, start: prevEnd.end - 1 }, team, i, tMs) : posOf(sport, team, i, first.side, centre(sport, first.side, 0), tMs);
      const b = phasePose(sport, first, team, i, tMs);
      const k = ease(clamp((tMs - t0) / Math.max(1, resetEnd - t0), 0, 1));
      return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k) };
    }
    const b = phasePose(sport, phases[cur], team, i, tMs);
    const age = tMs - phases[cur].start;
    if (age >= bl || !prevEnd) return b;
    const a = phasePose(sport, { ...prevEnd, start: prevEnd.end - 1 }, team, i, tMs);
    const k = ease(age / bl);
    return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k) };
  };
  for (const team of [0, 1] as const)
    for (let i = 0; i < N; i++) {
      const p = poseTeam(team, i);
      actors.push({ x: p.x, y: p.y, team, i, face: 0, run: 1, role: sport === 'soccer' && i === 0 ? 'gk' : 'p' });
    }
  // The ball.
  let ball = { x: 0, y: 0, z: 0.2 };
  let side: 0 | 1 = 0;
  let flash = '';
  let flashAge = 1e9;
  if (prev) {
    flashAge = tMs - t0;
    if (flashAge < 4500) flash = prev.text;
  }
  const nextFirst = (j: number): { side: 0 | 1; idx: number } | null => (phases[j + 1] ? { side: phases[j + 1].side, idx: firstOf(sport, phases[j + 1]) } : null);
  if (cur >= 0) {
    side = phases[cur].side;
    ball = ballOnPhase(sport, phases[cur], nextFirst(cur), tMs, { state: null });
  } else {
    const gp = prev ? restPoint(sport, prev.side === 'home' ? 0 : 1, prev.pts, 0) : null;
    const target = first ? ((): Pt => poseTeam(first.side, firstOf(sport, first)) )() : { x: 0, y: 0 };
    side = first ? first.side : 0;
    if (!gp) ball = { x: target.x, y: target.y, z: HAND_Z[sport] };
    else {
      // The ball lies where it ended up, then is carried back to the next team.
      const τ = tMs - t0;
      const Rl = Math.max(1, resetEnd - t0);
      const tr = clamp((τ - Rl * 0.4) / (Rl * 0.6), 0, 1);
      if (τ < Rl * 0.4 && sport === 'basketball') ball = { x: gp.x, y: gp.y, z: Math.max(0.12, HOOP.z - 4.9 * (τ / 1000) ** 2) };
      else ball = { x: lerp(gp.x, target.x, ease(tr)), y: lerp(gp.y, target.y, ease(tr)), z: lerp(Math.max(0.12, gp.z), HAND_Z[sport], ease(tr)) + Math.sin(Math.PI * tr) * 0.6 };
      void tr;
    }
  }
  // Face the ball.
  for (const a of actors) a.face = Math.atan2(ball.y - a.y, ball.x - a.x);
  return { sport, actors, ball, flash, flashAge, side };
}

// ------------------------------------------------------------------ baseball
const BASES: Pt[] = [{ x: 0, y: 0 }, { x: 19.4, y: 19.4 }, { x: 0, y: 38.8 }, { x: -19.4, y: 19.4 }];
const FIELDERS: Pt[] = [{ x: 21, y: 22 }, { x: 10, y: 40 }, { x: -10, y: 40 }, { x: -22, y: 22 }, { x: -48, y: 82 }, { x: 0, y: 98 }, { x: 48, y: 82 }];
const HALF_MS = GAME_MS / 18;
const AB_SCORE_MS = 6200;

function onBases(prog: number): Pt {
  const p = clamp(prog, 0, 4);
  const k = Math.min(3, Math.floor(p));
  const f = p - k;
  const a = BASES[k];
  const b = BASES[(k + 1) % 4];
  return { x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f) };
}

function choreoBaseball(g: Game, tMs: number): SceneState {
  const t = clamp(tMs, 0, GAME_MS - 1);
  const h = Math.min(17, Math.floor(t / HALF_MS));
  const hs = h * HALF_MS;
  const bat: 0 | 1 = h % 2 === 0 ? 1 : 0; // away bats first
  const field: 0 | 1 = (1 - bat) as 0 | 1;
  const ev = g.events.find((e) => e.at * GAME_MS >= hs - 1 && e.at * GAME_MS <= hs + HALF_MS + 1 && e.side === (bat === 0 ? 'home' : 'away'));
  const tEv = ev ? ev.at * GAME_MS : -1;
  const seed = g.index * 977 + g.round * 131 + h * 17 + g.season * 7919;
  // Lay out the at-bats of this half-inning.
  const abs: Array<{ s: number; d: number; kind: 'K' | 'G' | 'F' | 'H' }> = [];
  const kindOf = (n: number): 'K' | 'G' | 'F' => (['K', 'G', 'F'] as const)[Math.floor(hash3(seed, n, 3) * 3)];
  if (ev) {
    const s = clamp(tEv - 2400, hs, hs + HALF_MS - 3000);
    if (s - hs > 900) abs.push({ s: hs, d: s - hs, kind: kindOf(0) });
    abs.push({ s, d: AB_SCORE_MS, kind: 'H' });
    const after = s + AB_SCORE_MS;
    if (hs + HALF_MS - after > 900) abs.push({ s: after, d: hs + HALF_MS - after, kind: kindOf(2) });
  } else for (let n = 0; n < 3; n++) abs.push({ s: hs + (n * HALF_MS) / 3, d: HALF_MS / 3, kind: kindOf(n) });
  let ab = abs[0];
  for (const a of abs) if (t >= a.s) ab = a;
  if (ev && t > tEv + 3500) ab = abs[abs.length - 1];
  const τ = t - ab.s;
  const actors: Actor[] = [];
  const F = FIELDERS;
  const gp = (kk: number) => hash3(seed, kk, 9);
  const fielderIdx = Math.floor(gp(ab.s | 0) * 4);
  FIELDERS.forEach((p, i) => actors.push({ x: p.x, y: p.y, team: field, i, face: Math.PI / 2, run: 0, role: 'fld' }));
  actors.push({ x: 0, y: 18.4, team: field, i: 7, face: -Math.PI / 2, run: 0, role: 'pit' });
  actors.push({ x: 0.2, y: -2.2, team: field, i: 8, face: Math.PI / 2, run: 0, role: 'cat' });
  const WIND = 700;
  const FLY = 550;
  const CONTACT = WIND + FLY;
  const fenceAng = (hash3(seed, 31) - 0.5) * 1.1;
  const fence = { x: Math.sin(fenceAng) * 112, y: Math.cos(fenceAng) * 112 };
  let ball = { x: 0, y: 18.4, z: 1.6 };
  let batter: Pt = { x: -1.1, y: 0.2 };
  let bRun = 0;
  const runners: Pt[] = [];
  const holdPitch = τ < WIND;
  if (holdPitch) ball = { x: 0, y: 18.4, z: 1.5 + Math.sin((τ / WIND) * Math.PI) * 0.8 };
  else if (τ < CONTACT) {
    const k = (τ - WIND) / FLY;
    ball = { x: lerp(0, 0.2, k), y: lerp(18.4, 0.4, k), z: lerp(1.7, 0.9, k) };
  }
  if (τ >= CONTACT) {
    const q = τ - CONTACT;
    if (ab.kind === 'K') ball = { x: 0.2, y: -1.6, z: 0.8 };
    else if (ab.kind === 'G') {
      const f = F[fielderIdx];
      const roll = clamp(q / 700, 0, 1);
      const thr = clamp((q - 900) / 500, 0, 1);
      const to1 = BASES[1];
      ball = q < 900 ? { x: lerp(0, f.x, roll), y: lerp(0.4, f.y, roll), z: 0.15 + Math.abs(Math.sin(roll * 9)) * 0.3 * (1 - roll) } : { x: lerp(f.x, to1.x, ease(thr)), y: lerp(f.y, to1.y, ease(thr)), z: 1.3 + Math.sin(Math.PI * thr) * 1.2 };
      bRun = clamp(q / 1500, 0, 1);
      actors[fielderIdx] = { ...actors[fielderIdx], x: lerp(F[fielderIdx].x, f.x + (0 - f.x) * 0.1, roll), run: 1 };
      batter = onBases(bRun * 0.97);
      if (q > 1500) batter = { x: BASES[1].x - 1.4, y: BASES[1].y - 0.6 }; // out: walks off
    } else if (ab.kind === 'F') {
      const o = F[4 + Math.floor(gp(5) * 3)];
      const k = clamp(q / 1300, 0, 1);
      ball = { x: lerp(0, o.x, k), y: lerp(0.4, o.y, k), z: Math.sin(Math.PI * k) * 24 + 1.0 * k };
      bRun = clamp(q / 1500, 0, 0.6);
      batter = onBases(bRun);
      if (q > 1500) batter = { x: -2, y: 1 };
    } else {
      // Home run: over the fence at the scoring moment, then everyone trots round.
      const flight = Math.max(900, tEv - ab.s - CONTACT);
      const k = clamp(q / flight, 0, 1);
      ball = { x: lerp(0, fence.x, k), y: lerp(0.4, fence.y, k), z: Math.sin(Math.PI * k) * 28 + 1 * (1 - k) + 2 * k };
      if (k >= 1) ball = { x: fence.x * 1.06, y: fence.y * 1.06, z: 0.2 };
      const runs = clamp(ev!.pts, 1, 4);
      for (let r = 0; r < runs; r++) {
        const prog = Math.min(4, Math.max(0, Math.min(3, r)) + q / 1250);
        runners.push(onBases(r === 0 ? Math.min(4, q / 1250) : prog));
        if (r === 0) batter = runners[0];
      }
      bRun = 1;
    }
  }
  actors.push({ x: batter.x, y: batter.y, team: bat, i: 9, face: bRun ? Math.PI / 4 : Math.PI / 2, run: bRun > 0 && bRun < 1 ? 1 : ab.kind === 'H' && τ >= CONTACT ? 1 : 0, role: 'bat' });
  runners.slice(1).forEach((p, k) => actors.push({ x: p.x, y: p.y, team: bat, i: 10 + k, face: Math.PI / 4, run: 1, role: 'runner' }));
  let flash = '';
  let flashAge = 1e9;
  if (ev) {
    flashAge = t - tEv;
    if (flashAge >= 0 && flashAge < 5000) flash = ev.text;
    else flashAge = flashAge < 0 ? 1e9 : flashAge;
  }
  return { sport: 'baseball', actors, ball, flash, flashAge, side: bat };
}

export function choreograph(g: Game, tMs: number): SceneState {
  const t = clamp(tMs, 0, GAME_MS);
  return g.sport === 'baseball' ? choreoBaseball(g, t) : choreoTeam(g, t);
}
