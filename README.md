# EmoSync

**Two devices, one rhythm.** Listen to the same music in perfect sync with someone far away, and send reactions in real time.

## Features
- Private 2-person listening rooms (6-character code)
- Synced play / pause / seek / track change, with server-stamped start times
- NTP-style clock offset estimation plus drift correction every 2 seconds
- Live emoji reactions that float across both screens
- Auto-rejoin after network drops (60 s room grace period)
- Free in-app music search (Jamendo), plus your own local files
- No accounts: share the room code and listen

## How sync works
1. On connect, each client pings the server several times and keeps the lowest-latency sample to estimate its clock offset.
2. When someone presses Play, the server records `startAt = now + 600 ms` and broadcasts it to **both** devices.
3. Each client converts `startAt` into local time and starts audio at that moment, so both play together.
4. While playing, each client compares `audio.currentTime` against the expected position and re-seeks if drift exceeds 150 ms.

## Run locally
```bash
npm install
cp .env.example .env   # add JAMENDO_CLIENT_ID for music search
npm start              # http://localhost:3000
```
Environment variables (see `.env.example`):
- `PORT`: server port (default `3000`)
- `CORS_ORIGIN`: optional allowed Socket.IO origin (unset = same-origin only)
- `JAMENDO_CLIENT_ID`: optional free Jamendo client ID for in-app search

Open it in two browser windows, create a room in one and join with the code in the other.

## Music sources
**Search (Jamendo):** get a free client ID at https://devportal.jamendo.com, set `JAMENDO_CLIENT_ID` in `.env`, and restart. Search appears inside the room; "Play together" loads the song on both devices. Jamendo offers royalty-free indie music for personal use and demos—check their terms before any commercial use.

**Local files:** add tracks to `data/playlist.json` as shown below.

## Adding music
Edit `data/playlist.json`:
```json
[{ "id": "my-song", "title": "Title", "artist": "Artist", "url": "/audio/my-song.mp3" }]
```
Only use audio you have the rights to. `public/audio/sample.wav` is a generated placeholder tone.

## Project layout
| Path | Purpose |
|---|---|
| `server.js` | Express + Socket.IO, room state, sync logic, Jamendo search proxy |
| `public/app.js` | Client: rooms, music search, synced player, reactions |
| `data/playlist.json` | Local track list |

## Tests
```bash
npm test
```

## Roadmap
- Optional YouTube mode (paste a link, looser sync)
- Deploy a live demo
- Reaction history / shared "mood" indicator
- Tests for the sync math, and CI
