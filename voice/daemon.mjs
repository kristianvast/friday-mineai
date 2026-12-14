// Local voice for the bots: speaks what they say with ElevenLabs and hears you through push-to-talk.
// Contract: voice/PROTOCOL.md. Run with ./voice.sh (Bun).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");
const API_KEY = process.env.ELEVENLABS_API_KEY ?? "";
const PORT = Number(process.env.VOICE_PORT ?? "25599");
const BIND = process.env.VOICE_BIND ?? "127.0.0.1";
// Where a bot's host answers: {name} is the bots/<name>.env file name, {port} its HOST_PORT.
const BOT_URL = process.env.VOICE_BOT_URL ?? "http://127.0.0.1:{port}";
const TTS_MODEL = process.env.VOICE_TTS_MODEL ?? "eleven_v4_turbo";
const STT_MODEL = process.env.VOICE_STT_MODEL ?? "scribe_v3";
const OWNER = process.env.OWNER_PLAYER || "Player";
const POLL_MS = Number(process.env.VOICE_POLL_MS ?? "800");
const TTS_SAMPLE_RATE = 24_000;
const ELEVEN = "https://api.elevenlabs.io";

if (!API_KEY) {
  console.error("ELEVENLABS_API_KEY is empty. Put it in .secrets/voice.env.");
  process.exit(2);
}

const log = (line) => console.log(`${new Date().toISOString()} ${line}`);

function readEnvFile(file) {
  const values = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Z0-9_]+)=(.*)$/);
    if (match) values[match[1]] = match[2].trim().replace(/^"(.*)"$/, "$1");
  }
  return values;
}

const bots = readdirSync(path.join(ROOT, "bots"))
  .filter((file) => file.endsWith(".env"))
  .map((file) => {
    const env = readEnvFile(path.join(ROOT, "bots", file));
    return {
      name: path.basename(file, ".env"),
      username: env.BOT_USERNAME,
      url: env.HOST_PORT ? BOT_URL.replace("{name}", path.basename(file, ".env")).replace("{port}", env.HOST_PORT) : undefined,
      online: false,
      cursor: null,
      queue: Promise.resolve(),
    };
  })
  .filter((bot) => bot.username && bot.url);

// --- Clients -------------------------------------------------------------

const clients = new Set();

function onlineBots() {
  return bots.filter((bot) => bot.online).map((bot) => bot.username);
}

function counts() {
  const tally = { mod: 0, page: 0 };
  for (const ws of clients) if (ws.data.kind in tally) tally[ws.data.kind] += 1;
  return tally;
}

function broadcast(message) {
  const text = JSON.stringify(message);
  for (const ws of clients) ws.send(text);
}

function broadcastAudio(id, pcm) {
  const idBytes = Buffer.from(id, "utf8");
  const frame = Buffer.concat([Buffer.from([idBytes.length]), idBytes, pcm]);
  for (const ws of clients) ws.send(frame);
}

const announce = () => broadcast({ type: "hello", bots: onlineBots(), clients: counts() });

// --- ElevenLabs ----------------------------------------------------------

const elevenHeaders = { "xi-api-key": API_KEY };
const voiceIds = new Map();
let accountVoices = null;

async function listAccountVoices() {
  if (accountVoices) return accountVoices;
  const response = await fetch(`${ELEVEN}/v2/voices?page_size=100`, { headers: elevenHeaders });
  if (!response.ok) throw new Error(`voice list failed: HTTP ${response.status} ${await response.text()}`);
  // Cloned voices are real people's; a bot never speaks as one.
  accountVoices = ((await response.json()).voices ?? []).filter((voice) => voice.category !== "cloned");
  return accountVoices;
}

function hash(text) {
  let value = 0;
  for (const char of text) value = (value * 31 + char.charCodeAt(0)) >>> 0;
  return value;
}

/** A bot's chosen voice by name or id; without a choice, a stable pick from the account's voices. */
async function resolveVoice(bot, chosen) {
  const key = chosen ?? `default:${bot.username}`;
  if (voiceIds.has(key)) return voiceIds.get(key);
  const voices = await listAccountVoices();
  let voice = null;
  if (chosen) {
    const wanted = chosen.toLowerCase();
    voice =
      voices.find((v) => v.voice_id === chosen) ??
      voices.find((v) => v.name.toLowerCase() === wanted) ??
      voices.find((v) => v.name.toLowerCase().startsWith(wanted));
    if (!voice) {
      const response = await fetch(`${ELEVEN}/v2/voices?search=${encodeURIComponent(chosen)}&page_size=5`, {
        headers: elevenHeaders,
      });
      if (response.ok) voice = (await response.json()).voices?.find((v) => v.category !== "cloned") ?? null;
    }
    if (!voice) log(`${bot.username} asked for unknown voice "${chosen}"; using its default`);
  }
  voice ??= voices[hash(bot.username) % voices.length];
  if (!voice) throw new Error("this ElevenLabs account has no voices");
  voiceIds.set(key, voice.voice_id);
  return voice.voice_id;
}

async function speak(bot, utterance) {
  const tally = counts();
  if (tally.mod + tally.page === 0) {
    log(`${bot.username} said "${utterance.text}" with no listener connected; not synthesized`);
    return;
  }
  const voiceId = await resolveVoice(bot, utterance.voice);
  const id = `${bot.name}-${utterance.id}-${Date.now().toString(36)}`;
  const response = await fetch(
    `${ELEVEN}/v1/text-to-speech/${voiceId}/stream?output_format=pcm_${TTS_SAMPLE_RATE}`,
    {
      method: "POST",
      headers: { ...elevenHeaders, "content-type": "application/json" },
      body: JSON.stringify({ text: utterance.text, model_id: TTS_MODEL }),
    },
  );
  if (!response.ok || !response.body) {
    throw new Error(`TTS failed for ${bot.username}: HTTP ${response.status} ${await response.text()}`);
  }
  log(`${bot.username} speaks: ${utterance.text}`);
  broadcast({ type: "speech_start", id, bot: bot.username, text: utterance.text, sampleRate: TTS_SAMPLE_RATE });
  let carry = Buffer.alloc(0);
  try {
    for await (const chunk of response.body) {
      const bytes = Buffer.concat([carry, Buffer.from(chunk)]);
      const even = bytes.length - (bytes.length % 2);
      carry = bytes.subarray(even);
      if (even > 0) broadcastAudio(id, bytes.subarray(0, even));
    }
  } finally {
    broadcast({ type: "speech_end", id });
  }
}

function wav(pcm, sampleRate) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function transcribe(pcm, sampleRate) {
  const form = new FormData();
  form.append("model_id", STT_MODEL);
  form.append("file", new Blob([wav(pcm, sampleRate)], { type: "audio/wav" }), "ptt.wav");
  const response = await fetch(`${ELEVEN}/v1/speech-to-text`, { method: "POST", headers: elevenHeaders, body: form });
  if (!response.ok) throw new Error(`STT failed: HTTP ${response.status} ${await response.text()}`);
  return ((await response.json()).text ?? "").trim();
}

// --- Bot hosts -----------------------------------------------------------

async function pollBot(bot) {
  let body;
  try {
    const response = await fetch(`${bot.url}/voice/outgoing?since=${bot.cursor ?? 0}`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    body = await response.json();
    // A host that is restarting or has lost the server can answer without an outbox.
    if (typeof body?.latestId !== "number" || !Array.isArray(body.utterances)) throw new Error("no voice outbox");
  } catch {
    if (bot.online) {
      bot.online = false;
      log(`${bot.username} went offline`);
      announce();
    }
    return;
  }
  if (!bot.online) {
    bot.online = true;
    log(`${bot.username} is online at ${bot.url}`);
    announce();
  }
  // First contact or a restarted host: start from now instead of replaying old lines.
  if (bot.cursor === null || body.latestId < bot.cursor) {
    bot.cursor = body.latestId;
    return;
  }
  bot.cursor = body.latestId;
  for (const utterance of body.utterances) {
    bot.queue = bot.queue
      .then(() => speak(bot, utterance))
      .catch((error) => {
        log(String(error.message ?? error));
        broadcast({ type: "error", message: String(error.message ?? error) });
      });
  }
}

async function deliverHeard(speaker, text) {
  const heardBy = [];
  await Promise.all(
    bots
      .filter((bot) => bot.online)
      .map(async (bot) => {
        try {
          const response = await fetch(`${bot.url}/voice/incoming`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ speaker, text }),
            signal: AbortSignal.timeout(2_000),
          });
          if (response.ok) heardBy.push(bot.username);
        } catch (error) {
          log(`could not deliver to ${bot.username}: ${error.message}`);
        }
      }),
  );
  return heardBy;
}

// --- Push-to-talk ----------------------------------------------------------

async function finishTalk(ws) {
  const talk = ws.data.talk;
  ws.data.talk = null;
  broadcast({ type: "ptt", active: false });
  if (!talk) return;
  const pcm = Buffer.concat(talk.chunks);
  if (pcm.length < talk.sampleRate * 2 * 0.3) return;
  try {
    const text = await transcribe(pcm, talk.sampleRate);
    if (!text) return;
    const speaker = ws.data.player || OWNER;
    const heardBy = await deliverHeard(speaker, text);
    log(`${speaker} said: ${text} (heard by ${heardBy.join(", ") || "nobody"})`);
    broadcast({ type: "transcript", speaker, text, bots: heardBy });
  } catch (error) {
    log(error.message);
    broadcast({ type: "error", message: error.message });
  }
}

// --- Server ---------------------------------------------------------------

const page = Bun.file(path.join(import.meta.dir, "page.html"));

Bun.serve({
  hostname: BIND,
  port: PORT,
  fetch(request, server) {
    const url = new URL(request.url);
    if (url.pathname === "/ws") {
      return server.upgrade(request, { data: { kind: "page", player: null, talk: null } })
        ? undefined
        : new Response("WebSocket upgrade required", { status: 426 });
    }
    if (url.pathname === "/") return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
    if (url.pathname === "/health") return Response.json({ bots: onlineBots(), clients: counts() });
    return new Response("Not found", { status: 404 });
  },
  websocket: {
    maxPayloadLength: 1 << 20,
    open(ws) {
      clients.add(ws);
      ws.send(JSON.stringify({ type: "hello", bots: onlineBots(), clients: counts() }));
    },
    message(ws, message) {
      if (typeof message !== "string") {
        ws.data.talk?.chunks.push(Buffer.from(message));
        return;
      }
      let frame;
      try {
        frame = JSON.parse(message);
      } catch {
        return;
      }
      switch (frame.type) {
        case "hello":
          ws.data.kind = frame.client === "mod" ? "mod" : "page";
          ws.data.player = typeof frame.player === "string" && frame.player ? frame.player : null;
          log(`${ws.data.kind} connected${ws.data.player ? ` for ${ws.data.player}` : ""}`);
          announce();
          break;
        case "ptt_start":
          ws.data.talk = { sampleRate: Number(frame.sampleRate) || 16_000, chunks: [] };
          broadcast({ type: "ptt", active: true });
          break;
        case "ptt_stop":
          void finishTalk(ws);
          break;
      }
    },
    close(ws) {
      clients.delete(ws);
      if (ws.data.talk) void finishTalk(ws);
      announce();
    },
  },
});

log(`voice daemon on http://127.0.0.1:${PORT} (TTS ${TTS_MODEL}, STT ${STT_MODEL}); bots: ${bots.map((b) => b.username).join(", ")}`);
setInterval(() => bots.forEach((bot) => void pollBot(bot)), POLL_MS);
