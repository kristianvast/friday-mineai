#!/usr/bin/env node
// The orchestrator's console for a body-only Friday, run on the Mac beside the containers.
//   node agent/friday.mjs fleet                          every bot: position, vitals, bag, daemons, latest call
//   node agent/friday.mjs say "<text>" [chat|voice|both]  Friday speaks in game
//   node agent/friday.mjs call [bot] <tool> ['<json>']    any MCP tool on any bot's body (default friday);
//                                                         images are saved to /tmp and their paths printed
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

function botPorts() {
  const ports = {};
  for (const file of readdirSync(path.join(ROOT, "bots")).filter((name) => name.endsWith(".env"))) {
    const port = readFileSync(path.join(ROOT, "bots", file), "utf8").match(/^HOST_PORT=(\d+)/m)?.[1];
    if (port) ports[file.slice(0, -4)] = Number(port);
  }
  return ports;
}

async function health(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(3000) });
    return (await response.json()).minecraft ?? null;
  } catch {
    return null;
  }
}

/** The JSON-RPC messages in a Streamable HTTP reply, whether it came as JSON or as an event stream. */
async function rpcMessages(response) {
  const text = await response.text();
  if (!(response.headers.get("content-type") ?? "").includes("text/event-stream")) return text ? [JSON.parse(text)] : [];
  return text
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => JSON.parse(line.slice(5)));
}

async function callTool(port, name, args) {
  const url = `http://127.0.0.1:${port}/mcp`;
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  const post = (body, session) =>
    fetch(url, { method: "POST", headers: session ? { ...headers, "mcp-session-id": session } : headers, body: JSON.stringify(body) });
  const init = await post({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "friday-orchestrator", version: "1" } },
  });
  if (!init.ok) throw new Error(`initialize failed: HTTP ${init.status} ${await init.text()}`);
  const session = init.headers.get("mcp-session-id");
  await rpcMessages(init);
  await (await post({ jsonrpc: "2.0", method: "notifications/initialized" }, session)).text();
  try {
    // Foreground actions (moving, containers, building) also take a submission id and a wait; fill them in when the tool has them.
    const listing = await post({ jsonrpc: "2.0", id: 3, method: "tools/list" }, session);
    const tool = (await rpcMessages(listing)).find((message) => message.id === 3)?.result?.tools?.find((entry) => entry.name === name);
    const properties = tool?.inputSchema?.properties ?? {};
    const filled = {
      ...("submission_id" in properties ? { submission_id: randomUUID() } : {}),
      ...("wait_timeout_ms" in properties ? { wait_timeout_ms: 20000 } : {}),
      ...args,
    };
    const reply = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: filled } }, session);
    const result = (await rpcMessages(reply)).find((message) => message.id === 2);
    if (!result) throw new Error(`no reply to ${name} (HTTP ${reply.status})`);
    if (result.error) throw new Error(`${name}: ${result.error.message}`);
    return result.result;
  } finally {
    await fetch(url, { method: "DELETE", headers: { "mcp-session-id": session } }).catch(() => {});
  }
}

function printResult(result, label) {
  let image = 0;
  for (const part of result.content ?? []) {
    if (part.type === "text") console.log(part.text);
    else if (part.type === "image") {
      const file = `/tmp/friday-${label}-${Date.now()}-${++image}.${part.mimeType?.split("/")[1] ?? "png"}`;
      writeFileSync(file, Buffer.from(part.data, "base64"));
      console.log(`[image] ${file}`);
    }
  }
  if (result.isError) process.exitCode = 1;
}

function fleetLine(bot, status) {
  if (!status) return `${bot.padEnd(9)} offline`;
  const p = status.position;
  const at = p ? `${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}` : "?";
  const carried = (status.inventory ?? []).filter((stack) => stack.location === "main" || stack.location === "hotbar");
  const daemons = (status.daemons ?? []).filter((daemon) => daemon.status === "running").map((daemon) => daemon.name);
  const call = status.recentCalls?.[0];
  return [
    bot.padEnd(9),
    `${status.connected ? "up" : "DOWN"}`,
    `hp ${status.health ?? "?"} food ${status.food ?? "?"}`,
    `@ ${at}`,
    `bag ${carried.length}/36`,
    `daemons [${daemons.join(", ")}]`,
    status.activeAction ? `fg ${status.activeAction.action}` : "",
    call ? `last ${call.action}: ${call.rationale.slice(0, 60)}` : "",
  ]
    .filter(Boolean)
    .join(" | ");
}

const [command, ...rest] = process.argv.slice(2);
const ports = botPorts();

if (command === "fleet") {
  const bots = Object.keys(ports).sort();
  const statuses = await Promise.all(bots.map((bot) => health(ports[bot])));
  bots.forEach((bot, index) => console.log(fleetLine(bot, statuses[index])));
} else if (command === "say") {
  const [message, via = "chat"] = rest;
  if (!message) throw new Error('usage: say "<text>" [chat|voice|both]');
  printResult(await callTool(ports.friday, "send_message", { message, via, rationale: "Orchestrator update" }), "say");
} else if (command === "call") {
  const bot = ports[rest[0]] ? rest.shift() : "friday";
  const [tool, json = "{}"] = rest;
  if (!tool) throw new Error("usage: call [bot] <tool> ['<json>']");
  const args = { rationale: "Orchestrator inspection", ...JSON.parse(json) };
  printResult(await callTool(ports[bot], tool, args), `${bot}-${tool}`);
} else {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 6).join("\n"));
  process.exitCode = 2;
}
