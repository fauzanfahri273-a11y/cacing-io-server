"use strict";
// ============================================================================
// Cacing IO — online multiplayer server (Node.js + WebSocket).
// - One public lobby + private rooms (6-char codes, auto-generated).
// - Mixed real players + bot fillers: each room holds ~30 worms total; bots
//   scale down automatically as real players join (and back up when they leave).
// - Authoritative simulation lives in game.js (Room). This file is the
//   transport: WebSocket protocol, rooms, tick loop, keepalive, cleanup.
// - The Naga skin is developer-locked: the server only grants it when the
//   client sends unlockCode "fury" (case-insensitive); otherwise the player
//   gets the default skin. See game.js validateSkin().
// ============================================================================

const http = require("http");
const { WebSocketServer } = require("ws");
const {
  Room, validateSkin, cleanName, generateRoomCode,
  WORLD, TICK, MAX_PLAYERS_PER_ROOM, MAX_PRIVATE_ROOMS,
  ROOM_EMPTY_TTL_MS, DEFAULT_SKIN_NAME,
} = require("./game");

const PORT = parseInt(process.env.PORT, 10) || 3000;
const VERSION = "1.0.0";

const startedAt = Date.now();
let clientSeq = 1;

// ------------------------------ Rooms ---------------------------------------
const rooms = new Map();
const publicRoom = new Room("public", true);
rooms.set("public", publicRoom);

function privateRoomCount() {
  let n = 0;
  for (const r of rooms.values()) if (!r.isPublic) n++;
  return n;
}

function getOrCreatePrivateRoom(code) {
  return rooms.get(code) || null;
}

// ------------------------------ HTTP (health / status) ----------------------
const server = http.createServer((req, res) => {
  if (req.url === "/health" || req.url === "/") {
    let players = 0, bots = 0;
    for (const r of rooms.values()) { players += r.playerCount(); bots += r.botCount(); }
    const body = JSON.stringify({
      ok: true, game: "cacing-io", version: VERSION,
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      rooms: rooms.size, publicRoomPlayers: publicRoom.playerCount(),
      players, bots, world: WORLD,
    });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(body);
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: false, error: "not found" }));
});

// ------------------------------ WebSocket -----------------------------------
const wss = new WebSocketServer({ server, maxPayload: 64 * 1024 });

function send(ws, obj) {
  if (ws.readyState === 1) {
    try { ws.send(JSON.stringify(obj)); } catch (e) { /* socket going away */ }
  }
}
function sendError(ws, code, message) {
  send(ws, { type: "error", code, message });
}

wss.on("connection", (ws) => {
  const client = { id: "c" + (clientSeq++), ws, room: null, worm: null, isAlive: true };
  ws.isAlive = true;
  ws.on("pong", () => { ws.isAlive = true; });

  send(ws, {
    type: "hello",
    version: VERSION,
    game: "cacing-io",
    world: WORLD,
    maxPlayersPerRoom: MAX_PLAYERS_PER_ROOM,
    message: "Kirim {type:'join', name, skin, room, unlockCode?} untuk mulai main.",
  });

  ws.on("message", (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch (e) { return sendError(ws, "BAD_JSON", "Pesan harus JSON."); }
    if (!msg || typeof msg.type !== "string") return sendError(ws, "BAD_MESSAGE", "Pesan harus punya type.");
    if (msg.type === "join") return handleJoin(client, msg);
    if (msg.type === "input") return handleInput(client, msg);
    if (msg.type === "ping") return send(ws, { type: "pong" });
    return sendError(ws, "UNKNOWN_TYPE", "type tidak dikenal: " + msg.type);
  });

  ws.on("close", () => leaveRoom(client));
  ws.on("error", () => { try { ws.terminate(); } catch (e) { /* ignore */ } });
});

function leaveRoom(client) {
  if (!client.room) return;
  const room = client.room;
  room.removePlayer(client.id);
  client.room = null;
  client.worm = null;
  // Private rooms with no players are cleaned up by the sweeper below.
}

function handleJoin(client, msg) {
  const roomReq = String(msg.room || "public").trim();
  let room = null;
  let code = null;

  if (roomReq === "public") {
    room = publicRoom;
    code = "public";
  } else if (roomReq === "create") {
    if (privateRoomCount() >= MAX_PRIVATE_ROOMS) {
      return sendError(client.ws, "TOO_MANY_ROOMS", "Room privat sedang penuh, coba lagi nanti.");
    }
    const existing = new Set([...rooms.keys()].filter((k) => k !== "public"));
    code = generateRoomCode(existing);
    room = new Room(code, false);
    rooms.set(code, room);
    log("room created: " + code);
  } else if (/^[A-Za-z0-9]{6}$/.test(roomReq)) {
    code = roomReq.toUpperCase();
    room = getOrCreatePrivateRoom(code);
    if (!room) return sendError(client.ws, "ROOM_NOT_FOUND", "Kode room " + code + " tidak ditemukan. Periksa lagi kodenya.");
  } else {
    return sendError(client.ws, "BAD_ROOM", "room harus 'public', 'create', atau kode 6 karakter.");
  }

  // A rejoining player already occupies a slot in this room — don't count
  // them against the cap.
  const alreadyHere = client.room === room;
  if (!alreadyHere && room.playerCount() >= MAX_PLAYERS_PER_ROOM) {
    return sendError(client.ws, "ROOM_FULL", "Room ini sudah penuh (" + MAX_PLAYERS_PER_ROOM + " pemain).");
  }

  // Rejoin: leave the old room first (old worm is removed, bots refill).
  if (client.room) leaveRoom(client);

  const name = cleanName(msg.name);
  const skinName = String(msg.skin || DEFAULT_SKIN_NAME);
  const { worm, skin, downgraded } = room.addPlayer(client.id, client.ws, name, skinName, msg.unlockCode);
  client.room = room;
  client.worm = worm;

  const joined = room.serializeJoin(worm);
  joined.skinApplied = skin;
  joined.skinDowngraded = downgraded; // true when Naga was requested without the code
  send(client.ws, joined);
  if (downgraded) {
    send(client.ws, { type: "event", kind: "info", text: "Skin Naga khusus developer — kamu memakai skin " + skin + "." });
  }
  log("join: " + name + " (" + skin + ") -> " + (room.isPublic ? "public" : code) + " [" + room.playerCount() + " pemain, " + room.botCount() + " bot]");
}

function handleInput(client, msg) {
  if (!client.room || !client.worm || !client.worm.alive) return;
  const angle = Number(msg.angle);
  if (Number.isFinite(angle)) {
    // Normalize to [-PI, PI].
    let a = angle % (Math.PI * 2);
    if (a > Math.PI) a -= Math.PI * 2;
    if (a < -Math.PI) a += Math.PI * 2;
    client.worm.targetAngle = a;
  }
  client.worm.boosting = msg.boost === true;
}

// ------------------------------ Tick loop (20/sec) --------------------------
const tickMs = Math.round(TICK * 1000);
let tickCount = 0;
let worstTickMs = 0;

setInterval(() => {
  const t0 = Date.now();
  tickCount++;
  for (const room of rooms.values()) {
    // Private rooms with no players don't simulate (they're swept away).
    if (!room.isPublic && room.playerCount() === 0) continue;
    room.step(TICK);
    const stateStr = JSON.stringify(room.serializeState());
    for (const rec of room.players.values()) {
      if (rec.ws.readyState === 1) {
        try { rec.ws.send(stateStr); } catch (e) { /* socket going away */ }
      }
    }
    // Death notices go to the dead player right away (their worm is gone
    // from the state, so the client needs to know why).
    for (const d of room.died) {
      const rec = [...room.players.values()].find((p) => p.worm === d.worm);
      if (rec) {
        send(rec.ws, {
          type: "died",
          score: d.score, rank: d.rank,
          killer: d.killer, reason: d.reason,
          message: d.reason === "border"
            ? "Kamu menabrak tepi arena!"
            : ("Kamu menabrak " + (d.killer || "cacing lain") + "!"),
        });
      }
    }
  }
  const took = Date.now() - t0;
  if (took > worstTickMs) worstTickMs = took;
}, tickMs);

// ------------------------------ Keepalive -----------------------------------
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { try { ws.terminate(); } catch (e) { /* ignore */ } continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) { /* ignore */ }
  }
}, 30000);

// ------------------------------ Room sweeper --------------------------------
setInterval(() => {
  const now = Date.now();
  for (const [id, room] of rooms) {
    if (room.isPublic) continue;
    if (room.playerCount() === 0 && room.emptySince && now - room.emptySince > ROOM_EMPTY_TTL_MS) {
      rooms.delete(id);
      log("room swept (empty): " + id);
    }
  }
}, 10000);

// ------------------------------ Start ---------------------------------------
function log(s) {
  const t = new Date().toISOString().slice(11, 19);
  console.log("[" + t + "] " + s);
}

server.listen(PORT, () => {
  log("Cacing IO server v" + VERSION + " listening on port " + PORT);
  log("Public lobby ready: 30 worms (bots), world " + WORLD + "x" + WORLD);
  log("Health: http://localhost:" + PORT + "/health");
});

// Status line every minute (rooms / players / bots / slowest tick).
setInterval(() => {
  let players = 0, bots = 0;
  for (const r of rooms.values()) { players += r.playerCount(); bots += r.botCount(); }
  log("status: rooms=" + rooms.size + " players=" + players + " bots=" + bots + " worstTick=" + worstTickMs + "ms");
}, 60000);

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
function shutdown() {
  log("shutting down…");
  wss.close(() => server.close(() => process.exit(0)));
  setTimeout(() => process.exit(0), 3000);
}
