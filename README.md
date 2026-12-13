# EmoSync

**Two devices, one rhythm.** Listen to the same music in perfect sync with someone far away, and send reactions in real time.

## Features
- Private 2-person listening rooms (6-character code)
- Synced play / pause / seek / track change, with server-stamped start times
- NTP-style clock offset estimation plus drift correction every 2 seconds
- Live emoji reactions that float across both screens
- Auto-rejoin after network drops (60 s room grace period)
- Supabase email auth

## How sync works
1. On connect, each client pings the server several times and keeps the lowest-latency sample to estimate its clock offset.
2. When someone presses Play, the server records `startAt = now + 600 ms` and broadcasts it to **both** devices.
3. Each client converts `startAt` into local time and starts audio at that moment, so both play together.
4. While playing, each client compares `audio.currentTime` against the expected position and re-seeks if drift exceeds 150 ms.

## Run locally
```bash
npm install
cp .env.example .env   # optional
npm start              # http://localhost:3000
```
Environment variables (see `.env.example`):
- `PORT`: server port (default `3000`)
- `CORS_ORIGIN`: optional allowed Socket.IO origin (unset = same-origin only)
- `SUPABASE_URL`: your Supabase project URL
- `SUPABASE_PUBLISHABLE_KEY`: your Supabase publishable (or anon) key
- `REQUIRE_AUTH`: set to `true` to require a valid Supabase access token on Socket.IO connections (defaults to `false` so local unauthenticated dev works)

Open it in two browser windows, create a room in one and join with the code in the other.

## Adding music
Edit `data/playlist.json`:
```json
[{ "id": "my-song", "title": "Title", "artist": "Artist", "url": "/audio/my-song.mp3" }]
```
Only use audio you have the rights to. `public/audio/sample.wav` is a generated placeholder tone.

## Project layout
| Path | Purpose |
|---|---|
| `server.js` | Express + Socket.IO, room state, sync logic |
| `public/app.js` | Client: rooms, synced player, reactions |
| `public/auth*.{html,js,css}` | Supabase login/signup |
| `public/admin*` | Admin track upload (Supabase Storage) |
| `data/playlist.json` | Track list |

## Roadmap
- Serve tracks from Supabase Storage via signed URLs
- Server-side verification of Supabase JWTs on socket connect
- Reaction history / shared "mood" indicator
- Tests for the sync math, and CI
