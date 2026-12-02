"use strict";
// ============================================================================
// Cacing IO — server-side game simulation.
// Ported from the offline client (cacing-io.html) so online play feels
// identical: same arena, same sizes, same food, same bot brains.
// No DOM, no audio, no rendering — pure simulation, authoritative.
// The server runs the world at 20 ticks/sec and broadcasts state; the
// client only renders + sends input (angle + boost).
// ============================================================================

const WORLD = 9000;
const HALF = WORLD / 2;
const FOOD_TARGET = 4590;
const BIG_FOOD_TARGET = 200;
const TOTAL_WORMS = 30; // players + bots per room
const STEP = 5; // body point spacing (px)
const TICK = 0.05; // 20 ticks / second
const MAX_PLAYERS_PER_ROOM = 10;
const MAX_PRIVATE_ROOMS = 20;
const BOOST_DRAIN_PER_SEC = 3.3; // client: 0.055 per 60fps frame
const BOOST_MULT = 1.75;
const DEAD_RESPAWN_S = 2.2;
const TRAIL_MIN_LIFE = 22;
const TRAIL_MAX_LIFE = 30;
const ROOM_CODE_LEN = 6;
// No ambiguous characters: no 0/O, 1/I, l.
const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const DEVELOPER_UNLOCK_CODE = "fury";
const DEFAULT_SKIN_NAME = "Hijau";
const MAX_NAME_LEN = 12;
const ROOM_EMPTY_TTL_MS = 60 * 1000;
const BODY_POINTS_MAX = 36; // downsampled body points sent per worm

// ------------------------------ Skins (same as client) ----------------------
const SKINS = [
  { name: "Hijau", pattern: "rings", body: "#3ecf6e", dark: "#23a24b", light: "#8df0ab" },
  { name: "Merah", pattern: "rings", body: "#ef4b4b", dark: "#c22f2f", light: "#ff9d9d" },
  { name: "Biru", pattern: "rings", body: "#3f8ef7", dark: "#2b6cc4", light: "#9cc8ff" },
  { name: "Kuning", pattern: "rings", body: "#f5c542", dark: "#cf9c1d", light: "#ffe08a" },
  { name: "Ungu", pattern: "rings", body: "#9b59f0", dark: "#7438c4", light: "#cfa6ff" },
  { name: "Oranye", pattern: "rings", body: "#f07f3f", dark: "#c85a24", light: "#ffb287" },
  { name: "Pink", pattern: "rings", body: "#f2609e", dark: "#c93d7c", light: "#ffa8cc" },
  { name: "Toska", pattern: "rings", body: "#2ec4b6", dark: "#1d968a", light: "#8ae8dd" },
  { name: "Emas", pattern: "rings", body: "#f7b731", dark: "#c47f10", light: "#ffe9a8" },
  { name: "Pelangi", pattern: "rainbow", body: "#e0568b", dark: "#b03a6b", light: "#ffd6f2" },
  { name: "Zebra", pattern: "zebra", body: "#2e2e35", dark: "#f2f2f2", light: "#ffffff" },
  { name: "Polkadot", pattern: "dots", body: "#7c4dff", dark: "#7c4dff", light: "#d9c8ff" },
  { name: "Api", pattern: "flame", body: "#ff5722", dark: "#c62828", light: "#ffb74d" },
  { name: "Es", pattern: "dots", body: "#79d4f2", dark: "#3d9bc4", light: "#e8fbff", dot: "#ffffff", dotR: 0.17 },
  { name: "Galaksi", pattern: "dots", body: "#31135e", dark: "#1d0b3a", light: "#cf9fff", dot: "#e9d5ff", dotR: 0.2 },
  { name: "Neon", pattern: "neon", body: "#17e8f5", dark: "#0aa5b5", light: "#b8fbff" },
  { name: "Permen", pattern: "candy", body: "#ff5d8f", dark: "#d63d73", light: "#ffffff" },
  { name: "Hutan", pattern: "spots", body: "#4c9a3f", dark: "#2c5e24", light: "#8fce62", dot: "#2c5e24", dotR: 0.42 },
  { name: "Laut", pattern: "gradient", body: "#2fb9f0", dark: "#0b4f8a", light: "#aee7ff" },
  { name: "Senja", pattern: "gradient", body: "#ffb74d", dark: "#8e24aa", light: "#ffe082" },
  { name: "Macan", pattern: "spots", body: "#eab543", dark: "#6d4c2f", light: "#f7d774", dot: "#4e342e", dotR: 0.4 },
  { name: "Robot", pattern: "robot", body: "#b6c2cc", dark: "#77879a", light: "#eef4f8" },
  { name: "Bunga", pattern: "dots", body: "#f78fb8", dark: "#d6538a", light: "#fff3a0", dot: "#fff3a0", dotR: 0.3 },
  { name: "Harimau", pattern: "tiger", body: "#f58a1f", dark: "#33231a", light: "#ffc46b" },
  // Premium skin, DEVELOPER-ONLY — unlocked with code "fury" (verified server-side).
  { name: "Naga", pattern: "dragon", body: "#2e74ff", dark: "#1846b2", light: "#96cdff", dev: true },
];
const SKIN_BY_NAME = {};
for (const s of SKINS) SKIN_BY_NAME[s.name.toLowerCase()] = s;
const DEFAULT_SKIN = SKIN_BY_NAME[DEFAULT_SKIN_NAME.toLowerCase()];

const BOT_NAMES = ["CacingGendut", "UlatBulu", "SiLincah", "PanjangUmur", "RajaCacing",
  "NgebutTerus", "UlatSagu", "Menggeliat", "BelutLicin", "MiePanjang", "SosisRaksasa",
  "GeliGeli", "CacingNaga", "UlatKeket", "SiGesit", "KepanJangan", "CacingKremi", "UlatJerman",
  "CacingKaleng", "UlatKaktus", "SiMolor", "KaretGelang", "CacingTanah", "UlatDaun",
  "MieInstan", "SiBongsor", "CacingPita", "UlatSutra", "SpagetiHidup", "SiKeriting",
  "CacingKaca", "UlatBintang"];

const FOOD_COLORS = ["#ff5d5d", "#ffd94d", "#57e389", "#4dc3ff", "#ff8ad8", "#ffa94d", "#b78aff", "#5df2e0"];
const DR_BLUE = { body: [43, 110, 246], light: [150, 205, 255] };
const DR_GOLD = { body: [255, 184, 38], light: [255, 240, 170] };

// ------------------------------ Helpers -------------------------------------
function rand(a, b) { return a + Math.random() * (b - a); }
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function dist2(ax, ay, bx, by) { const dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }
function angDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
function mixArr(a, b, t) {
  return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)];
}
function rgbStr(c) { return "rgb(" + c[0] + "," + c[1] + "," + c[2] + ")"; }

// ------------------------------ Sizes / speed (same as client) --------------
function radiusFor(score) {
  if (score <= 470) return clamp(9 + Math.sqrt(score) * 1.15, 9, 34);
  return Math.min(50, 34 + Math.sqrt(score - 470) * 0.075);
}
function bodyLenFor(score) {
  if (score <= 1200) return 130 + score * 3.4;
  return 4210 + Math.sqrt(score - 1200) * 22;
}
function speedFor(w) {
  const s = 175 - clamp((w.radius - 9) * 1.6, 0, 42);
  return w.boosting ? s * BOOST_MULT : s;
}

// ------------------------------ Skin validation -----------------------------
// Returns the skin object the player is allowed to use. The Naga skin is
// developer-locked: it is only granted when unlockCode === "fury"
// (case-insensitive). Anything else requesting Naga gets the default skin.
// Unknown skin names also fall back to the default skin.
function validateSkin(skinName, unlockCode) {
  const skin = SKIN_BY_NAME[String(skinName || "").toLowerCase()];
  if (!skin) return { skin: DEFAULT_SKIN, downgraded: !!skinName };
  if (skin.dev) {
    const ok = String(unlockCode || "").trim().toLowerCase() === DEVELOPER_UNLOCK_CODE;
    return ok ? { skin, downgraded: false } : { skin: DEFAULT_SKIN, downgraded: true };
  }
  return { skin, downgraded: false };
}

function cleanName(name) {
  let n = String(name == null ? "" : name).replace(/[<>&"'`]/g, "").trim();
  if (!n) n = "Pemain";
  return n.slice(0, MAX_NAME_LEN);
}

function generateRoomCode(existing) {
  for (let tries = 0; tries < 50; tries++) {
    let code = "";
    for (let i = 0; i < ROOM_CODE_LEN; i++) {
      code += ROOM_CODE_ALPHABET[(Math.random() * ROOM_CODE_ALPHABET.length) | 0];
    }
    if (!existing || !existing.has(code)) return code;
  }
  // Extremely unlikely fallback: timestamp-based code.
  return "ROOM" + String(Date.now() % 10000).padStart(4, "0");
}

// ------------------------------ Room ----------------------------------------
// One Room = one world: its own food, worms (players + bots), leaderboard.
// The public lobby is one shared Room; each private room code is its own Room.
class Room {
  constructor(id, isPublic) {
    this.id = id; // "public" or a 6-char private code
    this.isPublic = !!isPublic;
    this.foods = []; // {id,x,y,r,v,c,trail?,glow?,age?,maxLife?}
    this.worms = []; // worm objects (players + bots)
    this.players = new Map(); // socketId -> { ws, worm }
    this.foodSeq = 1;
    this.wormSeq = 1;
    this.bigCount = 0;
    this.tick = 0;
    this.createdAt = Date.now();
    this.emptySince = null; // set when the last player leaves (private rooms)
    this.foodAdded = []; // pellets spawned this tick (for the state delta)
    this.foodRemoved = []; // pellet ids removed this tick (eaten / expired)
    this.events = []; // killfeed lines this tick: {text, kind}
    this.died = []; // players who died this tick: {ws, score, rank, killer, reason}
    this.buildWorld();
  }

  // ---------- World setup ----------
  buildWorld() {
    for (let i = 0; i < BIG_FOOD_TARGET; i++) this.spawnFood(undefined, undefined, true);
    // Fill the arena synchronously at startup (not via the per-tick top-up
    // guard) so the first player who joins already sees a full world.
    while (this.foods.length < FOOD_TARGET) {
      this.spawnFood(undefined, undefined, this.bigCount < BIG_FOOD_TARGET);
    }
    // Bot score tiers (same as client): 1 giant, a few big, rest small.
    const tiers = [Math.round(rand(20000, 50000)), Math.round(rand(2500, 8000)), Math.round(rand(900, 3000))];
    if (Math.random() < 0.65) tiers.push(Math.round(rand(9000, 24000)));
    while (tiers.length < TOTAL_WORMS) tiers.push(Math.round(rand(15, 420)));
    for (let ti = tiers.length - 1; ti > 0; ti--) {
      const tj = (Math.random() * (ti + 1)) | 0;
      const tt = tiers[ti]; tiers[ti] = tiers[tj]; tiers[tj] = tt;
    }
    for (let b = 0; b < TOTAL_WORMS; b++) this.spawnBot(tiers[b]);
  }

  spawnFood(x, y, big) {
    const f = {
      id: this.foodSeq++,
      x: x !== undefined ? x : rand(-HALF + 40, HALF - 40),
      y: y !== undefined ? y : rand(-HALF + 40, HALF - 40),
      r: big ? rand(6, 8.5) : rand(2.6, 4.6),
      v: big ? 5 : 1,
      c: FOOD_COLORS[(Math.random() * FOOD_COLORS.length) | 0],
    };
    if (big) this.bigCount++;
    this.foods.push(f);
    this.foodAdded.push(f);
    return f;
  }

  topUpFood() {
    let guard = 0;
    while (this.foods.length < FOOD_TARGET && guard++ < 200) {
      this.spawnFood(undefined, undefined, this.bigCount < BIG_FOOD_TARGET);
    }
  }

  // ---------- Worms ----------
  makeWorm(name, skin, isPlayer, sx, sy, startScore) {
    const score = startScore || 10;
    const w = {
      id: (isPlayer ? "p" : "b") + (this.wormSeq++),
      name, skin, isPlayer: !!isPlayer, alive: true,
      score, homeScore: score,
      radius: radiusFor(score),
      bodyLen: bodyLenFor(score),
      angle: rand(0, Math.PI * 2),
      targetAngle: 0,
      boosting: false,
      pts: [],
      ai: null,
      deadTimer: 0,
    };
    w.targetAngle = w.angle;
    const x = sx !== undefined ? sx : rand(-HALF + 300, HALF - 300);
    const y = sy !== undefined ? sy : rand(-HALF + 300, HALF - 300);
    const n = Math.ceil(w.bodyLen / STEP);
    for (let i = 0; i < n; i++) {
      w.pts.push({ x: x - Math.cos(w.angle) * i * STEP, y: y - Math.sin(w.angle) * i * STEP });
    }
    if (!isPlayer) {
      w.ai = {
        think: rand(0, 0.3), tx: 0, ty: 0, onTrail: false, wander: rand(0, Math.PI * 2),
        // Mixed base talent on purpose: some bots are NOT smart, some medium,
        // some smart — never uniform. Effective intelligence (eff) is computed
        // each think from talent + score (see botThink).
        skill: (() => { const r = Math.random(); return r < 0.38 ? rand(0.04, 0.3) : (r < 0.72 ? rand(0.3, 0.62) : rand(0.62, 0.95)); })(),
        eff: 0.3,
        blunderT: 0, blunderCd: rand(2, 9), blunderAng: 0,
        aggr: rand(0.1, 1),
        dodgeSide: Math.random() < 0.5 ? -1 : 1,
        chaseT: 0, restT: rand(0, 6),
        // Accidental ram into a player (dumb/clumsy bots only).
        ramT: 0, ramCd: rand(8, 26), ramX: 0, ramY: 0,
      };
    }
    return w;
  }

  // Find a spawn point far from other worms' heads and bodies.
  findSpawn() {
    for (let t = 0; t < 14; t++) {
      const x = rand(-HALF + 320, HALF - 320);
      const y = rand(-HALF + 320, HALF - 320);
      let ok = true;
      for (let i = 0; i < this.worms.length; i++) {
        if (!this.worms[i].alive) continue;
        const h = this.worms[i].pts[0];
        if (dist2(x, y, h.x, h.y) < 420 * 420) { ok = false; break; }
        const rr = this.worms[i].radius + 80;
        const rr2 = rr * rr;
        for (let j = 0; j < this.worms[i].pts.length; j += 8) {
          const bp = this.worms[i].pts[j];
          if (dist2(x, y, bp.x, bp.y) < rr2) { ok = false; break; }
        }
        if (!ok) break;
      }
      if (ok) return { x, y };
    }
    return { x: rand(-HALF + 320, HALF - 320), y: rand(-HALF + 320, HALF - 320) };
  }

  // Spawn one bot. homeScore = its size tier (giants stay giants on respawn).
  spawnBot(homeScore) {
    const names = BOT_NAMES.filter((n) => !this.worms.some((w) => w.name === n));
    const name = names.length ? names[(Math.random() * names.length) | 0] : ("Bot" + this.wormSeq);
    const pool = SKINS.filter((s) => !s.dev); // bots never use the Naga skin
    const skin = pool[(Math.random() * pool.length) | 0];
    let score = homeScore;
    if (score === undefined) {
      // Replacement bot tier: mostly small, sometimes big, rarely a giant
      // (max 2 giants per room).
      const giants = this.worms.filter((w) => !w.isPlayer && w.homeScore >= 20000).length;
      const r = Math.random();
      score = r < 0.7 ? Math.round(rand(15, 420))
        : r < 0.85 ? Math.round(rand(900, 3000))
        : r < 0.95 ? Math.round(rand(2500, 8000))
        : giants < 2 ? Math.round(rand(20000, 50000)) : Math.round(rand(900, 3000));
    }
    const sp = this.findSpawn();
    const w = this.makeWorm(name, skin, false, sp.x, sp.y, score);
    this.worms.push(w);
    return w;
  }

  // Keep players + bots at TOTAL_WORMS. Players joining push bots out;
  // players leaving/dying let bots fill back in.
  maintainBots() {
    const total = this.worms.length;
    if (total < TOTAL_WORMS) {
      for (let i = total; i < TOTAL_WORMS; i++) this.spawnBot();
    } else if (total > TOTAL_WORMS) {
      let excess = total - TOTAL_WORMS;
      // Remove dead bots first, then the lowest-score alive bots.
      const bots = this.worms.filter((w) => !w.isPlayer)
        .sort((a, b) => (a.alive === b.alive ? a.score - b.score : (a.alive ? 1 : -1)));
      for (const b of bots) {
        if (excess <= 0) break;
        const idx = this.worms.indexOf(b);
        if (idx >= 0) { this.worms.splice(idx, 1); excess--; }
      }
    }
  }

  // ---------- Players ----------
  addPlayer(socketId, ws, name, skinName, unlockCode) {
    const { skin, downgraded } = validateSkin(skinName, unlockCode);
    const sp = this.findSpawn();
    const worm = this.makeWorm(cleanName(name), skin, true, sp.x, sp.y, 10);
    this.players.set(socketId, { ws, worm });
    this.worms.push(worm);
    this.emptySince = null;
    this.maintainBots();
    return { worm, skin: skin.name, downgraded };
  }

  removePlayer(socketId) {
    const rec = this.players.get(socketId);
    if (!rec) return null;
    this.players.delete(socketId);
    const idx = this.worms.indexOf(rec.worm);
    if (idx >= 0) this.worms.splice(idx, 1); // disconnect: worm vanishes, no food trail
    this.maintainBots();
    if (this.players.size === 0 && !this.isPublic) this.emptySince = Date.now();
    return rec.worm;
  }

  playerCount() { return this.players.size; }
  botCount() { return this.worms.filter((w) => !w.isPlayer).length; }

  nearestPlayer(w, maxDist) {
    let best = null, bestD2 = maxDist * maxDist;
    for (const o of this.worms) {
      if (!o.isPlayer || !o.alive || o === w) continue;
      const d2 = dist2(o.pts[0].x, o.pts[0].y, w.pts[0].x, w.pts[0].y);
      if (d2 < bestD2) { bestD2 = d2; best = o; }
    }
    return best;
  }

  leaderboard() {
    return this.worms.filter((w) => w.alive)
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)
      .map((w) => ({ id: w.id, name: w.name, s: Math.floor(w.score), skin: w.skin.name, bot: !w.isPlayer }));
  }

  // ---------- Movement / eating / boost (same as client) ----------
  moveWorm(w, dt) {
    const head = w.pts[0];
    const turn = w.isPlayer ? 4.6 : 2.7 + (w.ai ? w.ai.eff : 0.5) * 1.5; // rad/s max
    const d = angDiff(w.targetAngle, w.angle);
    const maxTurn = turn * dt;
    w.angle += clamp(d, -maxTurn, maxTurn);
    const sp = speedFor(w);
    head.x += Math.cos(w.angle) * sp * dt;
    head.y += Math.sin(w.angle) * sp * dt;
    // Body follows the head in a chain: each point keeps STEP distance.
    for (let i = 1; i < w.pts.length; i++) {
      const prev = w.pts[i - 1], p = w.pts[i];
      const dx = prev.x - p.x, dy = prev.y - p.y;
      const dd = Math.sqrt(dx * dx + dy * dy);
      if (dd > STEP && dd > 0.0001) {
        const move = (dd - STEP) / dd;
        p.x += dx * move;
        p.y += dy * move;
      }
    }
    const maxPts = Math.max(8, Math.round(w.bodyLen / STEP));
    while (w.pts.length < maxPts) {
      const tail = w.pts[w.pts.length - 1];
      w.pts.push({ x: tail.x, y: tail.y });
    }
    if (w.pts.length > maxPts) w.pts.length = maxPts;
  }

  grow(w, v) {
    w.score += v;
    w.radius = radiusFor(w.score);
    w.bodyLen = bodyLenFor(w.score);
  }

  eatFood(w) {
    const head = w.pts[0];
    const reach = w.radius + 7;
    const reach2 = reach * reach;
    for (let i = this.foods.length - 1; i >= 0; i--) {
      const f = this.foods[i];
      if (Math.abs(f.x - head.x) > reach + 8 || Math.abs(f.y - head.y) > reach + 8) continue;
      if (dist2(f.x, f.y, head.x, head.y) < reach2) {
        this.grow(w, f.v);
        if (f.v > 1 && f.r >= 6) this.bigCount = Math.max(0, this.bigCount - 1);
        this.foods.splice(i, 1);
        this.foodRemoved.push(f.id);
      }
    }
  }

  drainBoost(w, dt) {
    if (w.score > 12) {
      w.score = Math.max(12, w.score - BOOST_DRAIN_PER_SEC * dt);
      w.radius = radiusFor(w.score);
      w.bodyLen = bodyLenFor(w.score);
    } else {
      w.boosting = false;
    }
  }

  // Death food trail: the dead worm's body becomes glowing pellets along
  // its path (~62% of its score as nutrition, pellets fade if uneaten).
  dropFoodFrom(w) {
    const total = Math.max(8, w.score * 0.62);
    const stepPts = 2;
    const count = Math.max(4, Math.floor(w.pts.length / stepPts));
    const per = clamp(total / count, 1.6, 9);
    const isDragon = w.skin.pattern === "dragon";
    const t = isDragon ? clamp((w.radius - 9) / 25, 0, 1) : 0;
    const main = isDragon ? rgbStr(mixArr(DR_BLUE.body, DR_GOLD.body, t)) : w.skin.body;
    const glow = isDragon ? rgbStr(mixArr(DR_BLUE.light, DR_GOLD.light, t)) : (w.skin.light || w.skin.body);
    let n = 0;
    for (let i = 2; i < w.pts.length; i += stepPts) {
      const p = w.pts[i];
      const big = (n % 4 === 0);
      let c = main;
      if (w.skin.pattern === "rainbow") c = "hsl(" + ((n * 24) % 360) + ",85%,58%)";
      else if (n % 5 === 4) c = glow;
      const f = {
        id: this.foodSeq++,
        x: p.x + rand(-6, 6),
        y: p.y + rand(-6, 6),
        r: big ? rand(6.5, 8.5) : rand(4.2, 6),
        v: big ? per * 1.8 : per,
        c,
        trail: true,
        glow,
        age: 0,
        maxLife: rand(TRAIL_MIN_LIFE, TRAIL_MAX_LIFE),
      };
      if (big) this.bigCount++;
      this.foods.push(f);
      this.foodAdded.push(f);
      n++;
    }
  }

  // ---------- Bot AI (same priorities as client) ----------
  // 1) avoid bodies & arena edge, 2) flee much bigger hunters,
  // 3) hunt smaller worms (if brave), 4) pick the best food.
  // Mixed intelligence: base talent (skill) differs per bot; effective
  // intelligence (eff) = talent + score bonus, never perfect — even the
  // smartest bot blunders sometimes and can die.
  botThink(w, dt) {
    const ai = w.ai;
    const head = w.pts[0];
    ai.think -= dt;
    // Effective intelligence: talent + score bonus (sf ~0 at score 10, ~0.8 at 10k, 1 at 50k).
    const sf = clamp((Math.log(w.score + 1) - Math.log(11)) / (Math.log(50001) - Math.log(11)), 0, 1);
    ai.eff = clamp(ai.skill * 0.55 + sf * 0.5, 0.06, 0.96);
    const eff = ai.eff;

    // Blunder: occasionally the bot mis-steps (dumb bots often, smart rarely, never zero).
    if (ai.blunderT > 0) {
      ai.blunderT -= dt;
    } else {
      ai.blunderCd -= dt;
      if (ai.blunderCd <= 0) {
        ai.blunderT = rand(0.3, 0.75);
        ai.blunderAng = rand(-1.1, 1.1);
        ai.blunderCd = rand(2.5, 6) + eff * rand(14, 26);
      }
    }
    const blundering = ai.blunderT > 0;

    // Nearest real player (for ramming + trail-sharing). Null when no players.
    const pl = this.nearestPlayer(w, 700);

    const fx = Math.cos(w.angle), fy = Math.sin(w.angle);

    // 1. Threat sense: body points in the path of movement.
    let avoidX = 0, avoidY = 0, threat = 0;
    for (let i = 0; i < this.worms.length; i++) {
      const o = this.worms[i];
      if (!o.alive) continue;
      const self = o === w;
      const oh = o.pts[0];
      if (!self && Math.abs(oh.x - head.x) > o.bodyLen + 360 && Math.abs(oh.y - head.y) > o.bodyLen + 360) continue;
      const range = w.radius + o.radius + 16 + eff * 95;
      const startJ = self ? 20 : 1;
      const stepJ = self ? 3 : 2;
      for (let j = startJ; j < o.pts.length; j += stepJ) {
        const p = o.pts[j];
        const dx = p.x - head.x, dy = p.y - head.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > range * range || d2 < 0.01) continue;
        const d = Math.sqrt(d2);
        const ahead = (dx / d) * fx + (dy / d) * fy;
        if (ahead < -0.25) continue;
        const wgt = (1 - d / range) * (0.35 + 0.65 * Math.max(0, ahead)) * (0.5 + eff * 0.65);
        avoidX -= (dx / d) * wgt;
        avoidY -= (dy / d) * wgt;
        threat += wgt;
      }
    }

    // 2. Arena edge pressure (smart/high-score bots keep away from farther out).
    const bm = 240 + eff * 190;
    let bx = 0, by = 0;
    if (head.x < -HALF + bm) bx += 1 - (head.x + HALF) / bm;
    if (head.x > HALF - bm) bx -= 1 - (HALF - head.x) / bm;
    if (head.y < -HALF + bm) by += 1 - (head.y + HALF) / bm;
    if (head.y > HALF - bm) by -= 1 - (HALF - head.y) / bm;
    const borderDanger = bx !== 0 || by !== 0;

    // 3. Nearest hunter (much bigger) & prey (smaller).
    let hunter = null, hunterD = Infinity;
    let prey = null, preyD = Infinity;
    for (let k = 0; k < this.worms.length; k++) {
      const ow = this.worms[k];
      if (ow === w || !ow.alive) continue;
      const ohd = ow.pts[0];
      const dd = Math.sqrt(dist2(ohd.x, ohd.y, head.x, head.y));
      if (ow.radius > w.radius * 1.22 && dd < 760 && dd < hunterD) { hunter = ow; hunterD = dd; }
      if (ai.aggr > 0.35 && dd < 880 && dd < preyD) {
        if (ow.isPlayer) {
          // Players are only hunted by much bigger AND smart bots, outside rest.
          if (ai.restT <= 0 && eff > 0.45 && w.radius > ow.radius * 1.55) { prey = ow; preyD = dd; }
        } else if (w.radius > ow.radius * 1.28) { prey = ow; preyD = dd; }
      }
    }
    if (prey && prey.isPlayer) {
      ai.chaseT += dt;
      if (ai.chaseT > 3.2) { ai.chaseT = 0; ai.restT = rand(6, 13); prey = null; }
    } else if (ai.chaseT > 0) {
      ai.chaseT = Math.max(0, ai.chaseT - dt * 0.5);
    }
    ai.restT = Math.max(0, ai.restT - dt);

    // Accidental ram into a player (dumb/clumsy bots only): the bot "doesn't
    // notice" and glides straight at a point on the player's body, then dies
    // there. Not hunting — just clumsy.
    if (ai.ramT > 0) {
      ai.ramT -= dt;
    } else {
      ai.ramCd -= dt;
      if (ai.ramCd <= 0) {
        ai.ramCd = rand(16, 34);
        if (ai.skill < 0.34 && pl) {
          const rph = pl.pts[0];
          const rd = Math.sqrt(dist2(rph.x, rph.y, head.x, head.y));
          if (rd > 150 && rd < 660 && Math.random() < 0.8) {
            ai.ramT = rand(1.2, 2);
            const rbi = Math.min(pl.pts.length - 1, 12 + ((Math.random() * 26) | 0));
            ai.ramX = pl.pts[rbi].x;
            ai.ramY = pl.pts[rbi].y;
          }
        }
      }
    }
    const ramming = ai.ramT > 0;

    let desX = null, desY = null;
    w.boosting = false;

    const avoidAt = 1.02 - eff * 0.62;
    if (ramming) {
      // CLUMSY MODE: glide straight at the locked body point — no avoiding,
      // no fleeing, no boost. The head will hit the player's body and die.
      desX = ai.ramX - head.x;
      desY = ai.ramY - head.y;
    } else if (!blundering && (threat > avoidAt || (borderDanger && threat > 0.15))) {
      // AVOID MODE
      desX = avoidX * 2.2 + bx * 2.4 + fx * 0.25;
      desY = avoidY * 2.2 + by * 2.4 + fy * 0.25;
      if (threat > 1.15 && w.score > 26) w.boosting = true;
    } else if (borderDanger && !blundering) {
      desX = bx * 2 + fx * 0.4;
      desY = by * 2 + fy * 0.4;
    } else if (hunter && eff > 0.28 && !blundering) {
      // FLEE MODE: run away from the hunter's head, slightly sideways.
      const hh = hunter.pts[0];
      const dodge = Math.atan2(head.y - hh.y, head.x - hh.x) + ai.dodgeSide * 0.55;
      desX = Math.cos(dodge);
      desY = Math.sin(dodge);
      if (hunterD < 330 && w.score > 26) w.boosting = true;
    } else if (prey) {
      // HUNT MODE: intercept ahead of the prey's path.
      const ph = prey.pts[0];
      const pfx = Math.cos(prey.angle), pfy = Math.sin(prey.angle);
      if (preyD < 240 && w.radius > prey.radius * 1.6 && eff > 0.55) {
        const relX = head.x - ph.x, relY = head.y - ph.y;
        const side = (pfx * relY - pfy * relX) >= 0 ? 1 : -1;
        desX = ph.x + pfx * prey.radius * 3.2 - pfy * side * prey.radius * 2.6 - head.x;
        desY = ph.y + pfy * prey.radius * 3.2 + pfx * side * prey.radius * 2.6 - head.y;
      } else {
        desX = ph.x + pfx * preyD * 0.55 - head.x;
        desY = ph.y + pfy * preyD * 0.55 - head.y;
      }
      const aim = Math.atan2(desY, desX);
      if (Math.abs(angDiff(aim, w.angle)) < 0.35 && preyD > 200 && preyD < 620 && w.score > 40) w.boosting = true;
    } else {
      // EAT MODE: best food = nutrition minus distance; big/death-trail food
      // is worth much more, especially to smart bots.
      if (ai.think <= 0) {
        ai.think = Math.max(0.12, rand(0.34, 0.78) - eff * 0.26);
        const seeR = 430 + eff * 700;
        let bestVal = -Infinity, bf = null;
        for (let m = 0; m < this.foods.length; m++) {
          const f = this.foods[m];
          const fd2 = dist2(f.x, f.y, head.x, head.y);
          const lim = f.trail ? seeR * 1.7 : seeR;
          if (fd2 > lim * lim) continue;
          let val = f.v * (f.v > 1 ? 30 : 10) - Math.sqrt(fd2) * (1.2 - eff * 0.55);
          if (f.trail) val += 140;
          if (val > bestVal) { bestVal = val; bf = f; }
        }
        if (bf) { ai.tx = bf.x; ai.ty = bf.y; ai.onTrail = !!bf.trail; }
        else {
          ai.onTrail = false;
          ai.wander += rand(-0.9, 0.9);
          ai.tx = head.x + Math.cos(ai.wander) * 380;
          ai.ty = head.y + Math.sin(ai.wander) * 380;
        }
      }
      desX = ai.tx - head.x;
      desY = ai.ty - head.y;
      // Brains around a death trail: a bot eating a trail yields a little
      // when a player approaches (keeps eating, keeps its distance), and
      // finishes the leftovers if the player doesn't.
      if (ai.onTrail && pl) {
        const phx = pl.pts[0].x, phy = pl.pts[0].y;
        const pdx = head.x - phx, pdy = head.y - phy;
        const pd2 = pdx * pdx + pdy * pdy;
        const safeR = 300;
        if (pd2 < safeR * safeR && pd2 > 1) {
          const pd = Math.sqrt(pd2);
          const push = (1 - pd / safeR) * 340;
          desX += (pdx / pd) * push;
          desY += (pdy / pd) * push;
        }
      }
      // Hold position: smart / big bots keep a safe distance from other
      // worms' heads while eating — they don't crowd and can't be trapped
      // easily. Dumb bots don't care.
      if (eff > 0.35) {
        const keepD = 150 + eff * 190 + w.radius;
        for (let q = 0; q < this.worms.length; q++) {
          const qw = this.worms[q];
          if (qw === w || !qw.alive) continue;
          const qh = qw.pts[0];
          const qdx = head.x - qh.x, qdy = head.y - qh.y;
          const qd2 = qdx * qdx + qdy * qdy;
          if (qd2 < keepD * keepD && qd2 > 1) {
            const qd = Math.sqrt(qd2);
            const qpush = (1 - qd / keepD) * 300 * eff;
            desX += (qdx / qd) * qpush;
            desY += (qdy / qd) * qpush;
          }
        }
      }
      const fdist = Math.sqrt(desX * desX + desY * desY);
      if (eff > 0.6 && fdist > 430 && w.score > 40 && Math.random() < 0.6) w.boosting = true;
      else if (ai.onTrail && fdist > 320 && w.score > 30 && Math.random() < 0.5) w.boosting = true;
    }

    if (desX !== null && (desX !== 0 || desY !== 0)) {
      let aimA = Math.atan2(desY, desX);
      // Aiming error: dumb bots often miss (big noise), smart bots nearly straight.
      aimA += (Math.random() - 0.5) * (1 - eff) * 0.55;
      if (blundering) aimA += ai.blunderAng;
      w.targetAngle = aimA;
    }
  }

  // ---------- Collision / death ----------
  checkDeath(w) {
    const head = w.pts[0];
    if (head.x < -HALF || head.x > HALF || head.y < -HALF || head.y > HALF) {
      return { reason: "border" };
    }
    for (let i = 0; i < this.worms.length; i++) {
      const o = this.worms[i];
      if (o === w || !o.alive) continue;
      const rr = o.radius * 0.92;
      // Early-out: every body point is within bodyLen of the head, so if the
      // head is farther than bodyLen + rr in EITHER axis, no point can touch.
      if (Math.abs(o.pts[0].x - head.x) > o.bodyLen + rr || Math.abs(o.pts[0].y - head.y) > o.bodyLen + rr) continue;
      const rr2 = rr * rr;
      for (let j = 1; j < o.pts.length; j += 2) {
        const p = o.pts[j];
        if (Math.abs(p.x - head.x) > rr + 6 || Math.abs(p.y - head.y) > rr + 6) continue;
        if (dist2(p.x, p.y, head.x, head.y) < rr2) return { reason: "worm", killer: o };
      }
    }
    return null;
  }

  killWorm(w, cause) {
    w.alive = false;
    w.boosting = false;
    this.dropFoodFrom(w);
    if (cause && cause.killer) {
      this.events.push({ text: w.name + " menabrak " + cause.killer.name, kind: "kill" });
      if (cause.killer.isPlayer) {
        this.events.push({ text: cause.killer.name + " menjatuhkan " + w.name + "! Makan sisa-sisanya!", kind: "gold" });
      }
    } else {
      this.events.push({ text: w.name + " menabrak tepi arena", kind: "kill" });
    }
    if (w.isPlayer) {
      const rank = this.worms.filter((o) => o.alive || o === w).sort((a, b) => b.score - a.score).findIndex((o) => o === w) + 1;
      this.died.push({ worm: w, score: Math.floor(w.score), rank, killer: cause && cause.killer ? cause.killer.name : null, reason: cause ? cause.reason : "worm" });
    } else {
      w.deadTimer = DEAD_RESPAWN_S;
    }
  }

  respawnBot(w) {
    const sp = this.findSpawn();
    const hs = w.homeScore || 30;
    const fresh = this.makeWorm(w.name, w.skin, false, sp.x, sp.y, Math.round(clamp(rand(hs * 0.7, hs * 1.15), 10, 50000)));
    w.pts = fresh.pts; w.score = fresh.score; w.radius = fresh.radius;
    w.bodyLen = fresh.bodyLen; w.angle = fresh.angle; w.targetAngle = fresh.targetAngle;
    w.homeScore = fresh.homeScore;
    w.alive = true;
    w.deadTimer = 0;
  }

  // ---------- One simulation tick (20/sec) ----------
  step(dt) {
    this.tick++;
    this.foodAdded = [];
    this.foodRemoved = [];
    this.events = [];
    this.died = [];
    for (let i = 0; i < this.worms.length; i++) {
      const w = this.worms[i];
      if (!w.alive) {
        if (!w.isPlayer) {
          w.deadTimer -= dt;
          if (w.deadTimer <= 0) this.respawnBot(w);
        }
        continue;
      }
      if (!w.isPlayer) this.botThink(w, dt);
      this.moveWorm(w, dt);
      this.eatFood(w);
      if (w.boosting) this.drainBoost(w, dt);
    }
    // Death checks after everyone has moved.
    for (let j = 0; j < this.worms.length; j++) {
      const w2 = this.worms[j];
      if (!w2.alive) continue;
      const cause = this.checkDeath(w2);
      if (cause) this.killWorm(w2, cause);
    }
    // Death-trail pellets age out if uneaten.
    for (let fi = this.foods.length - 1; fi >= 0; fi--) {
      const ff = this.foods[fi];
      if (!ff.trail) continue;
      ff.age += dt;
      if (ff.age >= ff.maxLife) {
        if (ff.r >= 6) this.bigCount = Math.max(0, this.bigCount - 1);
        this.foods.splice(fi, 1);
        this.foodRemoved.push(ff.id);
      }
    }
    this.topUpFood();
    this.maintainBots();
  }

  // ---------- Serialization (what the client receives) ----------
  // Body points are downsampled to <= 36 points so a state message stays
  // small; the client draws a smooth tube through them.
  serializeWorm(w) {
    const pts = w.pts;
    const body = [];
    if (pts.length <= BODY_POINTS_MAX) {
      for (const p of pts) body.push(Math.round(p.x), Math.round(p.y));
    } else {
      const step = pts.length / BODY_POINTS_MAX;
      for (let i = 0; i < BODY_POINTS_MAX; i++) {
        const p = pts[Math.floor(i * step)];
        body.push(Math.round(p.x), Math.round(p.y));
      }
      const last = pts[pts.length - 1];
      body.push(Math.round(last.x), Math.round(last.y));
    }
    return {
      id: w.id, name: w.name, skin: w.skin.name, bot: !w.isPlayer,
      x: Math.round(pts[0].x), y: Math.round(pts[0].y),
      a: +w.angle.toFixed(3), r: +w.radius.toFixed(1),
      s: Math.floor(w.score), b: w.boosting ? 1 : 0, body,
    };
  }

  serializeFood(f) {
    return [f.id, Math.round(f.x), Math.round(f.y), +f.r.toFixed(1), +f.v.toFixed(1), f.c, f.trail ? 1 : 0];
  }

  serializeState() {
    return {
      type: "state",
      tick: this.tick,
      room: this.id,
      code: this.isPublic ? "public" : this.id,
      worms: this.worms.filter((w) => w.alive).map((w) => this.serializeWorm(w)),
      // Totals including dead bots waiting to respawn (stable; alive counts
      // fluctuate as bots die and come back).
      wormsTotal: this.worms.length,
      botsTotal: this.worms.filter((w) => !w.isPlayer).length,
      foodAdd: this.foodAdded.map((f) => this.serializeFood(f)),
      foodDel: this.foodRemoved,
      lb: this.leaderboard(),
      players: [...this.players.values()].map((p) => ({ id: p.worm.id, name: p.worm.name, skin: p.worm.skin.name })),
      events: this.events,
    };
  }

  serializeJoin(worm) {
    return {
      type: "joined",
      id: worm.id,
      name: worm.name,
      skin: worm.skin.name,
      room: this.id,
      code: this.isPublic ? "public" : this.id,
      world: WORLD,
      food: this.foods.map((f) => this.serializeFood(f)),
      worms: this.worms.filter((w) => w.alive).map((w) => this.serializeWorm(w)),
      lb: this.leaderboard(),
      players: [...this.players.values()].map((p) => ({ id: p.worm.id, name: p.worm.name, skin: p.worm.skin.name })),
    };
  }
}

module.exports = {
  Room, SKINS, SKIN_BY_NAME, BOT_NAMES, FOOD_COLORS,
  validateSkin, cleanName, generateRoomCode,
  WORLD, HALF, FOOD_TARGET, TOTAL_WORMS, TICK, MAX_PLAYERS_PER_ROOM,
  MAX_PRIVATE_ROOMS, ROOM_EMPTY_TTL_MS, DEVELOPER_UNLOCK_CODE, DEFAULT_SKIN_NAME,
};

