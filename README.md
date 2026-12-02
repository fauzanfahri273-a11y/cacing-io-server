# Cacing IO — Online Multiplayer Server

Server WebSocket (Node.js + `ws`) untuk game **Cacing IO**. Server ini **authoritative**:
ia menjalankan seluruh simulasi (gerakan, makanan, tabrakan, kematian, bot AI,
respawn, leaderboard) dengan tick 20/detik dan menyiarkan state ke semua pemain
di tiap room. Client hanya me-render + mengirim input (arah + boost).

Sama persis dengan game offline: arena 9000×9000, ~4590 pellet makanan,
30 cacing per room, bot dengan otak campuran (ada yang bodoh, ada yang pintar;
makin besar skor makin pintar jaga posisi; bot pintar pun bisa mati), cacing
mati meninggalkan jejak makanan bercahaya, dan boost.

## File

| File | Isi |
|---|---|
| `server.js` | Entry point: HTTP (health/status) + WebSocket + rooms + tick loop |
| `game.js` | Simulasi murni (Room, worm, makanan, bot AI, tabrakan) — port dari client offline |
| `test.js` | Integration test (menyalakan server lalu menguji semua perilaku) |
| `render.yaml` | Blueprint Render (deploy otomatis dari repo GitHub) |
| `package.json` | Satu-satunya dependency: `ws` |

## Menjalankan lokal

```bash
npm install
node server.js
# atau: npm start
```

Server jalan di `http://localhost:3000` (port bisa diubah lewat env `PORT`).

- Health check: `GET /health` → `{ok:true, game:"cacing-io", ...}`
- Status: `GET /` → jumlah room, pemain, dan bot yang sedang online.
- Test: `npm test` (menyalakan server di port 3456 lalu menjalankan semua skenario).

## Deploy ke Render (gratis)

> Deploy **tidak** dilakukan otomatis dari sini — butuh login GitHub Bos Fahri.
> Langkah-langkahnya (dilakukan sekali):

1. **Buat repo GitHub baru** (misalnya `cacing-io-server`), lalu push isi folder
   ini ke repo itu:
   ```bash
   cd cacing-io-server
   git init
   git add .
   git commit -m "Cacing IO online server"
   git branch -M main
   git remote add origin https://github.com/<username>/cacing-io-server.git
   git push -u origin main
   ```
2. Buka [Render Dashboard](https://dashboard.render.com) → **New +** → **Blueprint**
   (atau **New +** → **Web Service** lalu pilih repo `cacing-io-server`).
3. Render membaca `render.yaml` dan membuat service `cacing-io-server`
   (Node, plan **Free**, `npm install`, `node server.js`, health check `/health`).
   Klik **Apply** / **Create Web Service** dan tunggu sampai status **Live**.
4. Salin URL service-nya, misalnya:
   `https://cacing-io-server.onrender.com`
   WebSocket-nya di URL yang sama dengan protokol `wss://`:
   `wss://cacing-io-server.onrender.com`
5. **Masukkan URL itu ke client game** (game Cacing IO) sebagai alamat server
   online — client akan connect ke `wss://<url-render>` saat pemain memilih
   mode Online.

Catatan plan Free Render: service tidur setelah ~15 menit tidak ada trafik;
join pertama setelah tidur butuh ~30–60 detik sampai service bangun. Itu normal.
Kalau mau selalu nyala, upgrade ke plan berbayar di Render (tidak wajib).

## Cara main (2 mode)

- **Lobby Publik** — satu room bersama untuk semua pemain. Kirim
  `{type:"join", room:"public", ...}`.
- **Room Privat (kode room)** — kirim `{type:"join", room:"create", ...}` untuk
  membuat room baru; server membalas kode 6 karakter (huruf+angka tanpa yang
  membingungkan: tanpa `0`/`O`, `1`/`I`/`l`). Teman bergabung dengan
  `{type:"join", room:"<KODE>", ...}`. Kalau kodenya tidak ada, server membalas
  error `ROOM_NOT_FOUND`. Room privat yang kosong dihapus otomatis setelah
  60 detik.
- **Campuran pemain + bot**: tiap room berisi ~30 cacing total. Bot mengisi
  kekurangan; begitu pemain asli masuk, jumlah bot berkurang otomatis (dan
  bertambah lagi kalau pemain keluar). Room privat juga diisi bot dengan
  aturan yang sama.
- **Nama + skin**: tiap pemain mengatur nama dan skin sendiri saat join
  (nama tampil di atas cacing dan di leaderboard). Ganti nama/skin dengan
  join ulang (kirim `join` lagi — cacing lama diganti yang baru).
- **Skin Naga (khusus developer)**: server memverifikasi kode unlock.
  Kirim `unlockCode: "fury"` (tidak case-sensitive) saat join untuk memakai
  skin Naga. Tanpa kode yang benar, pemain yang meminta Naga otomatis
  mendapat skin default (**Hijau**) dan diberi tahu lewat event.
  Bot tidak pernah memakai skin Naga.

## Protokol (JSON lewat WebSocket)

### Client → Server

**Join / rejoin**
```json
{ "type": "join", "name": "Fahri", "skin": "Hijau",
  "room": "public", "unlockCode": "fury" }
```
- `room`: `"public"` (lobby), `"create"` (buat room privat baru), atau kode
  6 karakter (gabung room privat).
- `skin`: nama skin (`Hijau`, `Merah`, …, `Naga`, …). `unlockCode` hanya
  diperlukan untuk `Naga`.
- `name`: maks 12 karakter; kosong → `"Pemain"`.

**Input (kirim berkali-kali, mis. tiap frame)**
```json
{ "type": "input", "angle": 1.57, "boost": true }
```
- `angle`: arah gerak dalam radian (`-PI` s.d. `PI`).
- `boost`: `true` = ngebut (kecepatan ×1.75, skor berkurang pelan).

**Ping** (opsional, server juga mengirim WebSocket ping sendiri):
```json
{ "type": "ping" }
```
→ dibalas `{ "type": "pong" }`.

### Server → Client

**Salam saat connect**
```json
{ "type": "hello", "version": "1.0.0", "game": "cacing-io", "world": 9000, "maxPlayersPerRoom": 10 }
```

**Join berhasil** (sekali, sebagai jawaban `join`)
```json
{ "type": "joined", "id": "p3", "name": "Fahri", "skin": "Hijau",
  "room": "public", "code": "public", "world": 9000,
  "skinApplied": "Hijau", "skinDowngraded": false,
  "food": [[id, x, y, r, v, "warna", trail], "..."],
  "worms": ["...", "..."], "lb": ["...", "..."],
  "players": [{ "id": "p3", "name": "Fahri", "skin": "Hijau" }] }
```
- `food`: **snapshot penuh** semua pellet saat itu (format di bawah).
- `skinDowngraded: true` = skin yang diminta tidak diberikan (mis. Naga tanpa
  kode) dan diganti default; client sebaiknya menampilkan pemberitahuannya.
- Kalau join room privat baru (`"create"`), `code` berisi kode 6 karakter
  yang dibuat server — tampilkan kode itu supaya bisa dibagikan ke teman.

**State (tiap tick, ~20/detik)**
```json
{ "type": "state", "tick": 123, "room": "public", "code": "public",
  "worms": [{ "id": "p3", "name": "Fahri", "skin": "Hijau", "bot": false,
              "x": 120, "y": -340, "a": 1.57, "r": 12.6, "s": 10, "b": 0,
              "body": [x1, y1, x2, y2, "..."] }],
  "wormsTotal": 30, "botsTotal": 29,
  "foodAdd": [[id, x, y, r, v, "warna", trail], "..."],
  "foodDel": [12, 45, "..."],
  "lb": [{ "id": "p3", "name": "Fahri", "s": 10, "skin": "Hijau", "bot": false }],
  "players": [{ "id": "p3", "name": "Fahri", "skin": "Hijau" }],
  "events": [{ "text": "UlatBulu menabrak RajaCacing", "kind": "kill" }] }
```
- `worms`: cacing yang hidup. `x/y` = kepala, `a` = arah (radian),
  `r` = radius, `s` = skor, `b` = 1 saat boost, `body` = titik-titik badan
  (maks 36 titik, `[x, y, x, y, ...]`, dibulatkan ke integer) — client tinggal
  menggambar tabung halus melewati titik-titik itu.
- `wormsTotal` / `botsTotal`: jumlah cacing/bot di room termasuk yang sedang
  mati dan menunggu respawn (stabil; jumlah yang hidup berfluktuasi karena
  bot mati lalu hidup lagi).
- `foodAdd` / `foodDel`: **delta** makanan sejak tick sebelumnya. Client
  menyimpan set makanan dari snapshot `joined`, lalu menerapkan delta tiap
  state. Format pellet: `[id, x, y, r, v, warna, trail]` — `r` = radius,
  `v` = nilai gizi, `warna` = string warna (`"#ff5d5d"` / `"hsl(...)"` /
  `"rgb(...)"`), `trail` = `1` kalau pellet jejak cacing mati (bercahaya,
  hilang sendiri setelah ~22–30 detik), `0` kalau pellet biasa.
- `lb`: 10 skor teratas (terurut menurun). `players`: pemain asli di room.
- `events`: killfeed tick ini (`kind`: `"kill"` / `"gold"` / `"info"`).

**Mati**
```json
{ "type": "died", "score": 123, "rank": 5, "killer": "RajaCacing",
  "reason": "worm", "message": "Kamu menabrak RajaCacing!" }
```
`reason`: `"worm"` (menabrak cacing) atau `"border"` (menabrak tepi arena).
Cacingmu hilang dari state berikutnya; kirim `join` lagi untuk main lagi
(Main Lagi). Bot yang mati respawn otomatis setelah ~2,2 detik.

**Event (info, mis. skin diturunkan)**
```json
{ "type": "event", "kind": "info", "text": "Skin Naga khusus developer — kamu memakai skin Hijau." }
```

**Error**
```json
{ "type": "error", "code": "ROOM_NOT_FOUND", "message": "Kode room XXXXXX tidak ditemukan. Periksa lagi kodenya." }
```
Kode error: `ROOM_NOT_FOUND`, `ROOM_FULL`, `TOO_MANY_ROOMS`, `BAD_ROOM`,
`BAD_JSON`, `BAD_MESSAGE`, `UNKNOWN_TYPE`.

## Aturan permainan (sesuai game offline)

- Arena 9000×9000. Menabrak tepi arena = mati.
- Makan pellet: skor +1 (pellet biasa) / +5 (pellet besar). Makin besar skor,
  makin besar radius & panjang badan (radius maks 50).
- Boost: kecepatan ×1.75, skor berkurang ~3,3/detik (berhenti di skor 12).
- Mati karena kepala menabrak badan cacing lain (kepala vs kepala tidak mati).
  Cacing yang mati meninggalkan jejak pellet bercahaya sepanjang badannya
  (~62% skornya sebagai gizi, hilang sendiri bila tidak dimakan).
- Bot: 30 cacing per room (pemain + bot). Bot punya bakat sendiri-sendiri
  (bodoh/menengah/pintar), makin besar skor makin pintar jaga posisi, dan
  bot pintar pun sesekali blunder lalu mati. Bot bodoh sesekali menabrak
  pemain seolah tidak sengaja. Bot memburu cacing yang lebih kecil, kabur
  dari yang jauh lebih besar, dan berebut jejak cacing mati.
- Leaderboard: 10 teratas, diperbarui tiap tick.

## Performa

- Tick 20/detik per room; state di-stringify sekali per room per tick lalu
  dikirim ke semua client di room itu.
- Pemeriksaan tabrakan memakai early-out bounding box (titik badan paling
  jauh `bodyLen` dari kepala), jadi biaya per tick tetap kecil.
- Teruji lokal: 2 room × ~30 cacing berjalan mulus (lihat `npm test`).

## Batasan yang diketahui

- Room disimpan di memori (restart server = semua room hilang).
- Maks 10 pemain asli per room; maks 20 room privat aktif.
- Tidak ada auth akun — identitas pemain hanya nama + skin saat join.
- Plan Free Render tidur setelah ~15 menit idle (join pertama setelah tidur
  butuh ~30–60 detik).
