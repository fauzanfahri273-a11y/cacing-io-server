"use strict";
// ============================================================================
// Cacing IO server — integration test.
// Spawns the server (node server.js, PORT=3456), connects real WebSocket
// clients, and verifies: join/public lobby, mutual visibility, movement,
// eating/growth, leaderboard updates, private rooms (create + join + bad
// code), bot scaling, the Naga developer-lock, death + food trail + rejoin,
// and disconnect cleanup.
// Run: npm test        (exit 0 = all pass, 1 = any fail)
// ============================================================================

const { spawn } = require("child_process");
const http = require("http");
const path = require("path");
const WebSocket = require("ws");

const PORT = 3456;
const URL = "ws://127.0.0.1:" + PORT;
const HEALTH = "http://127.0.0.1:" + PORT + "/health";

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log("  PASS  " + name + (detail ? " — " + detail : "")); }
  else { failed++; console.log("  FAIL  " + name + (detail ? " — " + detail : "")); }
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let d = "";
      res.on("data", (c) => { d += c; });
      res.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on("error", reject);
  });
}

// ------------------------------ Test client ---------------------------------
class TestClient {
  constructor(label) {
    this.label = label;
    this.ws = null;
    this.msgs = [];
    this.latestState = null;
    this.joined = null;
    this.died = null;
    this.errors = [];
    this.events = [];
    this.food = new Map(); // id -> {x, y}
    this.myId = null;
    this.lastHead = null; // last known head position of my worm (before death)
    this.trailPellets = []; // {x, y, t} — every trail pellet (trail=1) ever seen
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(URL);
      this.ws.on("open", () => resolve(this));
      this.ws.on("error", reject);
      this.ws.on("message", (raw) => {
        let m;
        try { m = JSON.parse(String(raw)); } catch (e) { return; }
        this.msgs.push(m);
        if (m.type === "state") {
          this.latestState = m;
          for (const f of m.foodAdd || []) {
            this.food.set(f[0], { x: f[1], y: f[2] });
            if (f[6] === 1) this.trailPellets.push({ x: f[1], y: f[2], t: Date.now() });
          }
          for (const id of m.foodDel || []) this.food.delete(id);
          const me = this.myWorm();
          if (me) this.lastHead = { x: me.x, y: me.y };
        } else if (m.type === "joined") {
          this.joined = m;
          this.myId = m.id;
          this.food.clear();
          for (const f of m.food || []) this.food.set(f[0], { x: f[1], y: f[2] });
        } else if (m.type === "died") {
          this.died = m;
        } else if (m.type === "error") {
          this.errors.push(m);
        } else if (m.type === "event") {
          this.events.push(m);
        }
      });
    });
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  join(name, skin, room, unlockCode) {
    const m = { type: "join", name, skin, room };
    if (unlockCode !== undefined) m.unlockCode = unlockCode;
    this.send(m);
  }
  input(angle, boost) { this.send({ type: "input", angle, boost: !!boost }); }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }

  async waitFor(pred, timeoutMs, desc) {
    // Only messages that arrive AFTER this call count — otherwise a rejoin
    // would match the previous 'joined' message and the wait would be vacuous.
    const startIdx = this.msgs.length;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      for (let i = startIdx; i < this.msgs.length; i++) {
        if (pred(this.msgs[i])) return this.msgs[i];
      }
      await sleep(50);
    }
    throw new Error("timeout waiting for: " + desc);
  }
  myWorm() {
    if (!this.latestState || !this.myId) return null;
    return this.latestState.worms.find((w) => w.id === this.myId) || null;
  }
  wormByName(name) {
    if (!this.latestState) return null;
    return this.latestState.worms.find((w) => w.name === name) || null;
  }
  botCount() {
    if (!this.latestState) return -1;
    return this.latestState.worms.filter((w) => w.bot).length;
  }
  nearestFood(x, y) {
    let best = null, bestD2 = Infinity;
    for (const f of this.food.values()) {
      const d2 = (f.x - x) * (f.x - x) + (f.y - y) * (f.y - y);
      if (d2 < bestD2) { bestD2 = d2; best = f; }
    }
    return best;
  }
}

// ------------------------------ Server process ------------------------------
let serverProc = null;
async function startServer() {
  serverProc = spawn("node", ["server.js"], {
    cwd: path.join(__dirname),
    env: { ...process.env, PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  serverProc.stdout.on("data", (d) => { out += d; });
  serverProc.stderr.on("data", (d) => { out += d; });
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try {
      const h = await httpGetJson(HEALTH);
      if (h && h.ok) return;
    } catch (e) { /* not up yet */ }
    await sleep(200);
  }
  console.log("server output:\n" + out);
  throw new Error("server did not come up on port " + PORT);
}
function stopServer() {
  if (serverProc) { try { serverProc.kill("SIGTERM"); } catch (e) { /* ignore */ } }
}

// ------------------------------ Tests ---------------------------------------
async function main() {
  console.log("== Cacing IO server integration test ==");
  console.log("== starting server on port " + PORT + " ==");
  await startServer();
  console.log("== server is up ==");

  const clients = [];
  const mk = async (label) => { const c = new TestClient(label); await c.connect(); clients.push(c); return c; };

  try {
    // T1 — health endpoint.
    const h = await httpGetJson(HEALTH);
    check("T1 health endpoint ok", h.ok === true && h.game === "cacing-io", JSON.stringify(h));

    // T2 — A joins the public lobby.
    const A = await mk("A");
    A.join("TesterA", "Hijau", "public");
    await A.waitFor((m) => m.type === "joined", 5000, "A joined");
    check("T2a A joined public lobby", A.joined && A.joined.room === "public", "room=" + (A.joined && A.joined.room));
    check("T2b A got full food snapshot", A.joined && Array.isArray(A.joined.food) && A.joined.food.length > 4000, "food=" + (A.joined && A.joined.food.length));
    check("T2c A got a worm id", !!A.myId, "id=" + A.myId);
    await A.waitFor((m) => m.type === "state" && m.worms.length >= 25, 5000, "A state with worms");
    const totalA = A.latestState.worms.length;
    check("T2d room filled to ~30 worms", totalA >= 29 && totalA <= 31, "worms=" + totalA);
    check("T2e leaderboard present + sorted", Array.isArray(A.latestState.lb) && A.latestState.lb.length === 10 && A.latestState.lb[0].s >= A.latestState.lb[9].s, "top=" + (A.latestState.lb[0] && A.latestState.lb[0].s));
    check("T2f A in player list", A.latestState.players.some((p) => p.name === "TesterA"), "players=" + A.latestState.players.length);

    // T3 — B joins public; A and B see each other; bots scale down.
    const botsBeforeB = A.latestState.botsTotal;
    const B = await mk("B");
    B.join("TesterB", "Merah", "public");
    await B.waitFor((m) => m.type === "joined", 5000, "B joined");
    await sleep(600); // let a few state ticks flow
    check("T3a A sees B", !!A.wormByName("TesterB"), "A worms=" + A.latestState.worms.length);
    check("T3b B sees A", !!B.wormByName("TesterA"), "B worms=" + B.latestState.worms.length);
    check("T3c bots scaled down by 1 when B joined", A.latestState.botsTotal === botsBeforeB - 1, "botsTotal " + botsBeforeB + " -> " + A.latestState.botsTotal);
    check("T3d total worms still ~30", A.latestState.worms.length >= 29 && A.latestState.worms.length <= 31, "worms=" + A.latestState.worms.length);

    // T3b — rejoin changes name + skin (same socket, new join).
    A.join("TesterA2", "Biru", "public");
    await A.waitFor((m) => m.type === "joined" && m.name === "TesterA2", 5000, "A rejoined as TesterA2");
    await sleep(600);
    check("T3e rejoin changes name+skin", !!B.wormByName("TesterA2") && !B.wormByName("TesterA"), "B sees TesterA2=" + !!B.wormByName("TesterA2"));

    // T4 — movement: B drives toward the arena center (safest direction),
    // A observes B moving. A worm can die mid-drive (wall / bot) — if so,
    // rejoin B and retry (max 3 attempts).
    let moved = -1, attempts = 0;
    while (attempts < 3 && moved <= 100) {
      attempts++;
      if (!B.myWorm()) {
        B.join("TesterB", "Merah", "public");
        await B.waitFor((m) => m.type === "joined" && m.name === "TesterB", 5000, "B rejoined");
        await sleep(500);
      }
      const b0 = B.myWorm();
      if (!b0) break;
      const angToCenter = Math.atan2(-b0.y, -b0.x);
      B.input(angToCenter, false);
      const mover = setInterval(() => B.input(angToCenter, false), 100);
      await sleep(2000);
      clearInterval(mover);
      const b1 = B.myWorm();
      moved = (b0 && b1) ? Math.hypot(b1.x - b0.x, b1.y - b0.y) : -1;
    }
    check("T4 B moves (observed by B's own state)", moved > 100, "moved=" + Math.round(moved) + "px in 2s (attempts=" + attempts + ")");
    await sleep(300);
    const bNow = B.myWorm();
    const bSeenByA = A.wormByName("TesterB");
    check("T4b A sees B at the new position", !!bSeenByA && !!bNow && Math.abs(bSeenByA.x - bNow.x) < 60, "A sees B x=" + (bSeenByA && bSeenByA.x) + ", B x=" + (bNow && bNow.x));

    // T5 — eating: A steers to the nearest food pellet until its score grows.
    let grew = false, rejoins = 0;
    const eatDeadline = Date.now() + 20000;
    const eater = setInterval(() => {
      const me = A.myWorm();
      if (!me) return;
      const f = A.nearestFood(me.x, me.y);
      if (!f) return;
      A.input(Math.atan2(f.y - me.y, f.x - me.x), false);
    }, 100);
    while (Date.now() < eatDeadline) {
      const me = A.myWorm();
      if (A.died) {
        // Died while hunting food — rejoin and keep going.
        A.died = null;
        if (++rejoins > 2) break;
        A.join("TesterA2", "Biru", "public");
        await sleep(500);
        continue;
      }
      if (me && me.s > 10) { grew = true; break; }
      await sleep(200);
    }
    clearInterval(eater);
    check("T5 A eats food and grows (score > 10)", grew, "score=" + (A.myWorm() && A.myWorm().s));

    // T6 — leaderboard updates over time (top-10 total score rises as worms eat).
    const lbSum = (lb) => lb.reduce((t, e) => t + e.s, 0);
    const lb0 = lbSum(A.latestState.lb);
    await sleep(5000);
    const lb1 = lbSum(A.latestState.lb);
    check("T6 leaderboard updates (top-10 total rises)", lb1 > lb0, "sum " + lb0 + " -> " + lb1);

    // T7 — private room: C creates, D joins with the code, E gets an error.
    const C = await mk("C");
    C.join("TesterC", "Ungu", "create");
    await C.waitFor((m) => m.type === "joined", 5000, "C created a room");
    const code = C.joined && C.joined.code;
    check("T7a private room code is 6 safe chars", typeof code === "string" && /^[A-HJ-NP-Z2-9]{6}$/.test(code), "code=" + code);
    const D = await mk("D");
    D.join("TesterD", "Kuning", code);
    await D.waitFor((m) => m.type === "joined", 5000, "D joined the room");
    await sleep(600);
    check("T7b C sees D in the private room", !!C.wormByName("TesterD"), "C room=" + (C.latestState && C.latestState.room));
    check("T7c D sees C in the private room", !!D.wormByName("TesterC"), "D room=" + (D.latestState && D.latestState.room));
    check("T7d public players do NOT see the private room", !A.wormByName("TesterC") && !A.wormByName("TesterD"), "A still in public, worms=" + A.latestState.worms.length);
    check("T7e C/D state is the private room, A is public", C.latestState.room === code && A.latestState.room === "public", "C room=" + C.latestState.room + ", A room=" + A.latestState.room);
    const E = await mk("E");
    E.join("TesterE", "Pink", "ZZZZZZ");
    await E.waitFor((m) => m.type === "error", 5000, "E gets an error");
    check("T7f unknown room code -> ROOM_NOT_FOUND", E.errors.some((e) => e.code === "ROOM_NOT_FOUND"), "errors=" + JSON.stringify(E.errors));

    // T8 — bots fill the private room and scale down as players join.
    // (C joined first: 29 bots + C. D joined: 28 bots + C + D.)
    // Use the totals (including dead bots mid-respawn) — the alive count
    // fluctuates as bots die and come back, the totals are the invariant.
    check("T8a private room bots scaled down (28 bots, 30 worms)", D.latestState.botsTotal === 28 && D.latestState.wormsTotal === 30, "botsTotal=" + D.latestState.botsTotal + " wormsTotal=" + D.latestState.wormsTotal);

    // T9 — Naga developer-lock.
    const F = await mk("F");
    F.join("TesterF", "Naga", "public"); // no code
    await F.waitFor((m) => m.type === "joined", 5000, "F joined");
    check("T9a Naga without code -> default skin (Hijau)", F.joined.skinApplied === "Hijau" && F.joined.skinDowngraded === true, "skinApplied=" + F.joined.skinApplied);
    await sleep(400);
    const fWorm = F.myWorm();
    check("T9b F's worm in state is NOT Naga", !!fWorm && fWorm.skin !== "Naga", "skin=" + (fWorm && fWorm.skin));

    const G = await mk("G");
    G.join("TesterG", "Naga", "public", "fury");
    await G.waitFor((m) => m.type === "joined", 5000, "G joined");
    check("T9c Naga with code 'fury' -> Naga granted", G.joined.skinApplied === "Naga" && G.joined.skinDowngraded === false, "skinApplied=" + G.joined.skinApplied);
    await sleep(400);
    check("T9d G's worm in state IS Naga", !!G.myWorm() && G.myWorm().skin === "Naga", "skin=" + (G.myWorm() && G.myWorm().skin));

    const H = await mk("H");
    H.join("TesterH", "Naga", "public", "FURY"); // uppercase code
    await H.waitFor((m) => m.type === "joined", 5000, "H joined");
    check("T9e Naga with code 'FURY' (uppercase) -> Naga granted", H.joined.skinApplied === "Naga", "skinApplied=" + H.joined.skinApplied);

    const I = await mk("I");
    I.join("TesterI", "Naga", "public", "naga123"); // wrong code
    await I.waitFor((m) => m.type === "joined", 5000, "I joined");
    check("T9f Naga with wrong code -> default skin", I.joined.skinApplied === "Hijau" && I.joined.skinDowngraded === true, "skinApplied=" + I.joined.skinApplied);

    // T10 — death: J drives into the nearest wall (with boost) and dies.
    const J = await mk("J");
    J.join("TesterJ", "Toska", "public");
    await J.waitFor((m) => m.type === "joined", 5000, "J joined");
    await sleep(500);
    const jm = J.myWorm();
    // Steer to the nearest wall.
    let ang = 0;
    if (jm) {
      const dx = 4500 - Math.abs(jm.x), dy = 4500 - Math.abs(jm.y);
      if (dx <= dy) ang = jm.x >= 0 ? 0 : Math.PI;
      else ang = jm.y >= 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    const driver = setInterval(() => J.input(ang, true), 100);
    let died = null;
    try {
      died = await J.waitFor((m) => m.type === "died", 45000, "J died");
    } catch (e) { /* timeout -> fail below */ }
    clearInterval(driver);
    const deathTime = Date.now();
    const deathPos = J.lastHead; // J's head position just before dying
    check("T10a J dies (wall or worm) and gets a 'died' message", !!died, died ? ("reason=" + died.reason + " score=" + died.score + " rank=" + died.rank) : "no died message");
    await sleep(800);
    check("T10b J's worm is gone from the state after death", !J.myWorm(), "myWorm=" + JSON.stringify(J.myWorm()));
    // Death trail: the trail pellets are dropped in the SAME tick as the
    // death, so they are in the one state broadcast right before the 'died'
    // message. Look for a trail pellet near J's last head position, within
    // a short window around the death time (recorded in the message handler).
    const trailOk = deathPos && J.trailPellets.some((p) =>
      Math.abs(p.t - deathTime) < 1500 &&
      Math.hypot(p.x - deathPos.x, p.y - deathPos.y) < 800);
    check("T10c dead worm leaves a glowing food trail", !!trailOk, trailOk ? ("trail near (" + Math.round(deathPos.x) + "," + Math.round(deathPos.y) + ")") : ("no trail near last head (" + (deathPos && Math.round(deathPos.x)) + "," + (deathPos && Math.round(deathPos.y)) + "); trails seen=" + J.trailPellets.length));
    // Rejoin after death.
    J.died = null;
    J.join("TesterJ", "Toska", "public");
    await J.waitFor((m) => m.type === "joined" && m.name === "TesterJ", 5000, "J rejoined");
    await sleep(500);
    // Fresh worm spawns at score 10 — it may already have eaten a pellet or
    // two in the 500ms before this check, so allow 10-13.
    check("T10d J can rejoin after death (new worm)", !!J.myWorm() && J.myWorm().s >= 10 && J.myWorm().s <= 13, "score=" + (J.myWorm() && J.myWorm().s));

    // T11 — disconnect: closing B removes B's worm (and a bot fills back in).
    // Use the totals (alive bot count fluctuates as bots die/respawn).
    const botsTotalBeforeClose = A.latestState.botsTotal;
    B.close();
    await sleep(1500);
    check("T11a B's worm disappears after disconnect", !A.wormByName("TesterB"), "A sees TesterB=" + !!A.wormByName("TesterB"));
    check("T11b a bot fills back in after B leaves", A.latestState.botsTotal === botsTotalBeforeClose + 1 && A.latestState.wormsTotal === 30, "botsTotal " + botsTotalBeforeClose + " -> " + A.latestState.botsTotal + ", wormsTotal=" + A.latestState.wormsTotal);
  } catch (err) {
    console.log("  ERROR " + err.message);
    failed++;
  } finally {
    for (const c of clients) { try { c.close(); } catch (e) { /* ignore */ } }
    stopServer();
  }

  console.log("\n== result: " + passed + " passed, " + failed + " failed ==");
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error("fatal:", e); stopServer(); process.exit(1); });
