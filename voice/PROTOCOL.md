# Voice protocol

Bots speak and listen through one local process on the Mac, the voice daemon (`voice/daemon.mjs`, run with `./voice.sh`). It owns the only ElevenLabs key. Nothing in Docker talks to it: the daemon polls the bot hosts over their loopback ports, the same way `agent/supervisor.mjs` polls `/chat/incoming`.

```
bot host (Docker)  <--poll/POST 127.0.0.1:HOST_PORT--  voice daemon  <--WebSocket 127.0.0.1:25599-->  Fabric mod (in game)
                                                         |                                         \-> web page (browser)
                                                         \--HTTPS--> ElevenLabs (eleven_v4_turbo TTS, scribe_v3 STT)
```

## Bot host routes (mine-ai-mcp)

`GET /voice/outgoing?since=<id>` returns lines the bot chose to say out loud:

```json
{ "latestId": 7, "utterances": [ { "id": 7, "observedAt": "2026-12-14T18:00:00.000Z", "text": "Over here!", "voice": "Rachel" } ] }
```

`voice` is the name or ElevenLabs voice id the bot picked; `null` means it never picked one and the daemon uses a stable default for that bot. If `latestId` is lower than the daemon's cursor, the host restarted: reset the cursor to 0.

`POST /voice/incoming` with `{ "speaker": "Vastbyte", "text": "come to the farm" }` records a heard line in the bot's chat feed with `channel: "voice"`, so the supervisor prompts the bot like any human chat.

## Daemon WebSocket: `ws://127.0.0.1:25599/ws`

Text frames are JSON. Binary frames carry audio.

### Daemon to client

| Message | Meaning |
|---|---|
| `{"type":"hello","bots":["Friday","Saturday"],"clients":{"mod":1,"page":0}}` | Sent on connect and whenever bots or clients change. |
| `{"type":"speech_start","id":"<id>","bot":"Friday","text":"...","sampleRate":24000}` | A bot starts speaking. `bot` is its in-game username. |
| binary: `[1 byte id length][id as UTF-8][PCM s16le mono at sampleRate]` | Audio for that speech, in order. |
| `{"type":"speech_end","id":"<id>"}` | No more audio for that id. |
| `{"type":"ptt","active":true}` | Someone is talking (push-to-talk is held). |
| `{"type":"transcript","speaker":"Vastbyte","text":"...","bots":["Friday","Saturday"]}` | What was heard and which bots got it. |
| `{"type":"error","message":"..."}` | A failed TTS or STT request, for display. |

### Client to daemon

| Message | Meaning |
|---|---|
| `{"type":"hello","client":"mod","player":"Vastbyte"}` | First frame. `client` is `mod` or `page`. |
| `{"type":"ptt_start","sampleRate":16000}` | Push-to-talk pressed. |
| binary: PCM s16le mono at that sample rate | Microphone audio while held. |
| `{"type":"ptt_stop"}` | Released. The daemon transcribes the clip and sends the text to every running bot. |

## Playback rules

- Clients lift the speech about +8 dB with a soft limiter (`tanh(2.5 x)`), because TTS audio sits well below game sounds.
- The mod plays each speech at the speaking bot's entity: full volume up to 16 blocks, easing to 40% at 48, panned by direction, scaled by the Master and Voice/Speech sliders.
- When the bot is farther than 48 blocks or not loaded, the mod plays it non-positionally at full volume through a walkie-talkie filter (band-pass about 300 to 3400 Hz, light clipping, a little static, a squelch click at the start and end).
- The page plays audio only when no mod client is connected, or when its "play here" toggle is on.
- Each bot speaks one line at a time; lines from different bots may overlap.
