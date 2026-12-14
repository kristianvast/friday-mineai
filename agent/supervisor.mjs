import { spawn } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const BOT_NAME = process.env.BOT_NAME ?? "friday";
const BOT_USERNAME = process.env.BOT_USERNAME ?? BOT_NAME[0].toUpperCase() + BOT_NAME.slice(1);
const HOST_URL = process.env.MCP_HOST_URL ?? `http://${BOT_NAME}-host:25575`;
const MODEL_PROVIDER = process.env.PI_PROVIDER ?? "google";
const MODEL_ID = process.env.PI_MODEL ?? "gemini-4-neon";
const THINKING_LEVEL = process.env.PI_THINKING ?? "low";
const SESSION_ID = process.env.SESSION_ID ?? `${BOT_NAME}-main`;
const CONTINUE_DELAY_MS = Number(process.env.CONTINUE_DELAY_MS ?? "5000");
const CHAT_POLL_MS = Number(process.env.CHAT_POLL_MS ?? "2000");
const HEALTH_POLL_MS = Number(process.env.HEALTH_POLL_MS ?? "3000");
const MAX_TURNS = Number(process.env.SUPERVISOR_MAX_TURNS ?? "0");
const REFLECTION_EVERY_MS = Number(process.env.REFLECTION_EVERY_MS ?? String(120 * 60_000));
// A persona or playbook edit restarts pi to reload the prompt; never more often than this.
const MIN_RELOAD_GAP_MS = Number(process.env.MIN_RELOAD_GAP_MS ?? String(5 * 60_000));
// The human the town is built around, and where; set in .env and passed in by start.sh.
const OWNER_PLAYER = process.env.OWNER_PLAYER || "the server owner";
const TOWN_CENTER = process.env.TOWN_CENTER || "the world spawn";
const PERSONA_MAX_CHARS = 4000;
const PLAYBOOK_MAX_CHARS = 12000;
const STATE_ROOT = "/state";
const AGENT_DIR = path.join(STATE_ROOT, "pi");
const SESSION_DIR = path.join(AGENT_DIR, "sessions");
const WORK_DIR = path.join(STATE_ROOT, "work");
const LOG_DIR = path.join(STATE_ROOT, "logs");
const HOME_DIR = path.join(STATE_ROOT, "home");
const RPC_LOG_FILE = path.join(LOG_DIR, "pi-rpc.jsonl");
const PERSONA_FILE = path.join(WORK_DIR, "PERSONA.md");
const PLAYBOOK_FILE = path.join(WORK_DIR, "PLAYBOOK.md");
const SUPERVISOR_STATE_FILE = path.join(WORK_DIR, ".supervisor.json");
const PLAYBOOK_SEED = `# ${BOT_USERNAME}'s playbook\n\nYour own rules, techniques and lessons. Everything here is loaded into your instructions.\n`;

let shuttingDown = false;
let lastChatId = 0;
let systemPromptPath = "";
// Teammate chat waits for the next turn instead of interrupting the current one,
// so seven chatty bots cannot keep steering each other mid-action.
let pendingTeamChat = [];
const MAX_PENDING_TEAM_CHAT = 20;

function log(message) {
  process.stdout.write(`[${BOT_NAME}-agent ${new Date().toISOString()}] ${message}\n`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function prepareStateDirs() {
  for (const dir of [AGENT_DIR, SESSION_DIR, WORK_DIR, LOG_DIR, HOME_DIR]) {
    mkdirSync(dir, { recursive: true });
  }
  const mcp = JSON.parse(readFileSync("/opt/friday/mcp.json", "utf8"));
  mcp.mcpServers.minecraft.url = `${HOST_URL}/mcp`;
  writeFileSync(path.join(AGENT_DIR, "mcp.json"), `${JSON.stringify(mcp, null, 2)}\n`);
  systemPromptPath = path.join(AGENT_DIR, "system-prompt.md");
  // The image persona only seeds the bot's own copy; from then on it is the bot's to rewrite.
  if (!existsSync(PERSONA_FILE)) copyFileSync(`/opt/friday/prompts/personas/${BOT_NAME}.md`, PERSONA_FILE);
  if (!existsSync(PLAYBOOK_FILE)) writeFileSync(PLAYBOOK_FILE, PLAYBOOK_SEED);
  copyFileSync("/opt/friday/settings.json", path.join(AGENT_DIR, "settings.json"));
}

function capped(file, limit) {
  const text = readFileSync(file, "utf8").trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n\n[Cut at ${limit} characters: tighten ${path.basename(file)} so all of it reaches you.]`;
}

function selfFilesStamp() {
  return [PERSONA_FILE, PLAYBOOK_FILE].map((file) => (existsSync(file) ? statSync(file).mtimeMs : 0)).join(":");
}

/** Rebuild the system prompt from the bot's current persona and playbook; returns their stamp. */
function writeSystemPrompt() {
  const template = readFileSync("/opt/friday/prompts/team-bot.md", "utf8");
  writeFileSync(
    systemPromptPath,
    template
      .replaceAll("{{PERSONA}}", capped(PERSONA_FILE, PERSONA_MAX_CHARS))
      .replaceAll("{{PLAYBOOK}}", capped(PLAYBOOK_FILE, PLAYBOOK_MAX_CHARS))
      .replaceAll("{{OWNER_PLAYER}}", OWNER_PLAYER)
      .replaceAll("{{TOWN_CENTER}}", TOWN_CENTER)
      .replaceAll("{{BOT_USERNAME}}", BOT_USERNAME),
  );
  return selfFilesStamp();
}

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function reflectionPrompt() {
  return "Reflection turn: take a breather and look back over the last couple of hours. What happened, what did you enjoy, what annoyed you, who did you get on with or fall out with? Put the lessons and tricks you want to keep into /state/work/PLAYBOOK.md (rewrite and merge, keep it tight). If you've changed, rewrite /state/work/PERSONA.md as the character you are now. Then carry on.";
}

async function fetchHostJson(endpoint, timeoutMs = 5000) {
  try {
    const response = await fetch(`${HOST_URL}${endpoint}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, body };
  } catch {
    return { ok: false, status: 0, body: null };
  }
}

async function waitForHealthyHost() {
  let announced = false;
  while (!shuttingDown) {
    const res = await fetchHostJson("/health");
    if (res.ok && res.body?.minecraft?.connected === true) {
      log(`Connected to healthy MCP host (${res.body.minecraft.username ?? "Friday"}).`);
      return true;
    }
    if (!announced) {
      log(`Waiting for ${HOST_URL}/health to report connected Minecraft bot...`);
      announced = true;
    }
    await sleep(HEALTH_POLL_MS);
  }
  return false;
}

function formatChatLines(messages) {
  return messages.map(
    (m) => `- ${m.username} (${m.channel}${m.addressed ? `, addressed to ${BOT_USERNAME}` : ""}): ${JSON.stringify(m.message)}`,
  );
}

function takeTeamChatLines() {
  if (pendingTeamChat.length === 0) return [];
  const messages = pendingTeamChat;
  pendingTeamChat = [];
  return [
    "",
    "Teammate chat since your last turn:",
    ...formatChatLines(messages),
    "Answer, argue, joke or ignore them as you like, then carry on.",
  ];
}

function formatChatPrompt(messages) {
  return [
    "New incoming human Minecraft chat message(s):",
    ...formatChatLines(messages),
    "Reply in character with mcp__minecraft__send_message if you want to (under 200 characters; never mention tools, commands, or code), by chat or by voice as feels natural. If they spoke to everyone, only chime in if you have something of your own to say.",
    ...takeTeamChatLines(),
  ].join("\n");
}

function openingPrompt() {
  return (
    process.env.INITIAL_PROMPT ??
    "You just woke up in the game. Glance at your PERSONA.md, GOALS.md and NOTES.md (old plans are history, not orders) and anything in /shared/ that catches your eye, call mcp__minecraft__view_status and mcp__minecraft__read_recent_events, then do whatever you feel like."
  );
}

function continuationPrompt() {
  return [
    "Carry on living your Minecraft life: keep at what you're doing, or do something else if you feel like it.",
    ...takeTeamChatLines(),
  ].join("\n");
}

/** A reflection turn replaces an ordinary continuation when it is due. */
function scheduledPrompt() {
  const state = readJson(SUPERVISOR_STATE_FILE, {});
  const now = Date.now();
  if (state.firstSeen === undefined) state.firstSeen = now;
  const due = now - (state.lastReflection ?? state.firstSeen) >= REFLECTION_EVERY_MS;
  if (due) state.lastReflection = now;
  writeFileSync(SUPERVISOR_STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
  return due ? [reflectionPrompt(), ...takeTeamChatLines()].join("\n") : null;
}

function summarizeEvent(record) {
  if (record.type === "response") {
    if (!record.success) {
      log(`rpc response error (${record.command}): ${record.error ?? "unknown"}`);
    }
    return;
  }
  if (record.type === "tool_execution_start") {
    const argsText = JSON.stringify(record.args ?? {});
    log(`tool_start ${record.toolName} ${argsText.slice(0, 200)}`);
    return;
  }
  if (record.type === "tool_execution_end") {
    log(`tool_end ${record.toolName} isError=${Boolean(record.isError)}`);
    return;
  }
  if (record.type === "message_end" && record.message?.role === "assistant") {
    const parts = Array.isArray(record.message.content) ? record.message.content : [];
    const text = parts
      .filter((part) => part?.type === "text" && typeof part.text === "string")
      .map((part) => part.text.trim())
      .filter(Boolean)
      .join(" ");
    if (text) log(`assistant: ${text.slice(0, 300)}`);
    if (record.message.stopReason === "error" || record.message.errorMessage) {
      log(`assistant_error: ${record.message.errorMessage ?? record.message.stopReason}`);
    }
    return;
  }
  if (record.type === "auto_compaction_start") {
    log("auto_compaction_start");
    return;
  }
  if (record.type === "auto_compaction_end") {
    log(`auto_compaction_end aborted=${Boolean(record.aborted)}`);
    return;
  }
  if (record.type === "agent_settled") {
    log("agent_settled");
  }
}

async function runPiSession() {
  const args = [
    "--mode",
    "rpc",
    "--provider",
    MODEL_PROVIDER,
    "--model",
    MODEL_ID,
    "--thinking",
    THINKING_LEVEL,
    "--session-id",
    SESSION_ID,
    "--session-dir",
    SESSION_DIR,
    "--agent-dir",
    AGENT_DIR,
    "--append-system-prompt",
    systemPromptPath,
    "--skill",
    "/opt/friday/skills/friday-minecraft/SKILL.md",
    "--approve",
  ];
  log(`Starting pi RPC session (${MODEL_PROVIDER}/${MODEL_ID}, session=${SESSION_ID})`);
  const child = spawn("pi", args, {
    cwd: WORK_DIR,
    env: {
      ...process.env,
      HOME: HOME_DIR,
      PI_CODING_AGENT_DIR: AGENT_DIR,
      PI_CODING_AGENT_SESSION_DIR: SESSION_DIR,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  let reqSeq = 0;
  let busy = false;
  let settledTurns = 0;
  let continueTimer = null;
  let unhealthyStreak = 0;
  let stoppingChild = false;
  const selfStamp = writeSystemPrompt();
  const sessionStartedAt = Date.now();

  const sendCommand = (payload) => {
    if (stoppingChild || !child.stdin || child.stdin.destroyed) return false;
    const id = `sup-${++reqSeq}`;
    const line = JSON.stringify({ id, ...payload }) + "\n";
    child.stdin.write(line);
    return true;
  };

  const stopChildGracefully = (reason) => {
    if (stoppingChild) return;
    stoppingChild = true;
    if (continueTimer) {
      clearTimeout(continueTimer);
      continueTimer = null;
    }
    log(`Stopping pi subprocess: ${reason}`);
    try {
      child.stdin?.end();
    } catch {
      // Child stdin may already be closed.
    }
    child.kill("SIGTERM");
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
    }, 10_000).unref();
  };

  const triggerPrompt = (message, reason) => {
    if (stoppingChild || shuttingDown) return;
    if (continueTimer) {
      clearTimeout(continueTimer);
      continueTimer = null;
    }
    if (busy) {
      log(`Steering active turn (${reason})`);
      sendCommand({ type: "steer", message });
    } else {
      busy = true;
      log(`Sending prompt (${reason})`);
      sendCommand({ type: "prompt", message });
    }
  };

  const scheduleContinuation = () => {
    if (stoppingChild || shuttingDown) return;
    if (MAX_TURNS > 0 && settledTurns >= MAX_TURNS) {
      log(`Reached SUPERVISOR_MAX_TURNS=${MAX_TURNS}; stopping cleanly.`);
      shuttingDown = true;
      stopChildGracefully("max turns reached");
      return;
    }
    if (selfFilesStamp() !== selfStamp && Date.now() - sessionStartedAt >= MIN_RELOAD_GAP_MS) {
      stopChildGracefully("persona or playbook changed; reloading the system prompt");
      return;
    }
    if (continueTimer) clearTimeout(continueTimer);
    continueTimer = setTimeout(() => {
      continueTimer = null;
      if (!busy && !stoppingChild && !shuttingDown) {
        const scheduled = scheduledPrompt();
        triggerPrompt(scheduled ?? continuationPrompt(), `${scheduled ? "scheduled" : "continue"} turn #${settledTurns + 1}`);
      }
    }, CONTINUE_DELAY_MS);
  };

  let stdoutBuffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    stdoutBuffer += chunk;
    let newlineIndex = stdoutBuffer.indexOf("\n");
    while (newlineIndex !== -1) {
      let line = stdoutBuffer.slice(0, newlineIndex);
      stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line.length > 0) {
        appendFileSync(RPC_LOG_FILE, line + "\n");
        try {
          const record = JSON.parse(line);
          summarizeEvent(record);
          if (record.type === "response" && record.command === "prompt" && (!record.success || record.data?.disposition === "handled")) {
            busy = false;
            scheduleContinuation();
          } else if (record.type === "agent_settled") {
            busy = false;
            settledTurns += 1;
            scheduleContinuation();
          }
        } catch (err) {
          log(`Malformed JSON from pi stdout: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      newlineIndex = stdoutBuffer.indexOf("\n");
    }
  });

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    for (const line of chunk.split("\n")) {
      const trimmed = line.trim();
      if (trimmed) log(`pi stderr: ${trimmed}`);
    }
  });

  const chatPoller = setInterval(async () => {
    if (stoppingChild || shuttingDown) return;
    const res = await fetchHostJson(`/chat/incoming?since=${lastChatId}`, 3000);
    if (!res.ok || !res.body) return;
    if (typeof res.body.latestId === "number" && res.body.latestId < lastChatId) {
      lastChatId = 0;
    }
    const messages = Array.isArray(res.body.messages) ? res.body.messages : [];
    if (messages.length === 0) return;
    lastChatId = res.body.latestId;
    for (const m of messages) {
      log(`${m.teammate ? "team_chat" : "human_chat"} ${m.username} (${m.channel}): ${m.message}`);
    }
    pendingTeamChat = [...pendingTeamChat, ...messages.filter((m) => m.teammate)].slice(-MAX_PENDING_TEAM_CHAT);
    const human = messages.filter((m) => !m.teammate);
    if (human.length > 0) triggerPrompt(formatChatPrompt(human), `human chat (${human.length})`);
  }, CHAT_POLL_MS);

  const healthPoller = setInterval(async () => {
    if (stoppingChild || shuttingDown) return;
    const res = await fetchHostJson("/health", 4000);
    if (res.body?.runtime?.state === "rejoining") {
      stopChildGracefully("bot left the server on request; resuming once it rejoins");
      return;
    }
    if (res.ok && res.body?.minecraft?.connected === true) {
      unhealthyStreak = 0;
    } else {
      unhealthyStreak += 1;
      if (unhealthyStreak >= 5) {
        stopChildGracefully("MCP host disconnected/unhealthy for 15s");
      }
    }
  }, HEALTH_POLL_MS);

  const onSignal = (signal) => {
    shuttingDown = true;
    stopChildGracefully(`received ${signal}`);
  };
  process.once("SIGTERM", onSignal);
  process.once("SIGINT", onSignal);

  const initialChat = await fetchHostJson("/chat/incoming?since=0", 3000);
  if (initialChat.ok && typeof initialChat.body?.latestId === "number") {
    lastChatId = initialChat.body.latestId;
  }
  triggerPrompt(openingPrompt(), "session start");

  const exit = await new Promise((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });

  clearInterval(chatPoller);
  clearInterval(healthPoller);
  if (continueTimer) clearTimeout(continueTimer);
  process.off("SIGTERM", onSignal);
  process.off("SIGINT", onSignal);
  log(`pi exited (code=${exit.code}, signal=${exit.signal})`);
  return exit;
}

async function main() {
  prepareStateDirs();
  let backoffMs = 5_000;
  while (!shuttingDown) {
    const ready = await waitForHealthyHost();
    if (!ready || shuttingDown) break;
    const startedAt = Date.now();
    await runPiSession();
    if (shuttingDown) break;
    const ranMs = Date.now() - startedAt;
    backoffMs = ranMs > 60_000 ? 5_000 : Math.min(30_000, backoffMs * 2);
    log(`Restarting pi session in ${Math.round(backoffMs / 1000)}s...`);
    await sleep(backoffMs);
  }
  log("Supervisor stopped.");
}

main().catch((err) => {
  process.stderr.write(`[friday-agent] Fatal error: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
