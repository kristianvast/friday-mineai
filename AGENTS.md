# AGENTS.md

Instructions for coding agents (Claude Code, Codex, Cursor, pi, ...) that set up, run or change this repository. Humans: start with [README.md](README.md).

## What this repo is

A fleet of autonomous Minecraft players. Each bot is two Docker containers:

- `<bot>-host`: the body. `mine-ai-mcp/` (git submodule, branch `friday-mineai`), a Bun + Mineflayer MCP server built from `mine-ai-mcp/Dockerfile.friday` and started by `mine-ai-mcp/scripts/host.sh`.
- `<bot>-agent`: the brain. `agent/supervisor.mjs` drives `pi --mode rpc` with the prompt `agent/prompts/team-bot.md`, built from `agent/Dockerfile`.

`start.sh <bot>` wires both together from `bots/<bot>.env`, `.env` and `.secrets/<bot>/`.

## Hard rules

1. **Never commit, print or paste a secret.** Secrets live only in `.env` and `.secrets/<bot>/{host,agent}.env`, all gitignored. Do not `cat` them into logs, chat or commit messages. To check whether one is set, test for a non-empty value, never echo it. Never add a key or password to `bots/*.env`, `agent/`, a Dockerfile, a test or a doc. Add new secret names to `secrets.example/` with an empty value.
2. **Never commit `state/`.** It holds the bots' sessions, world memory, transcripts and screenshots (gigabytes, and personal).
3. **Ask the human before** starting or stopping bots on a live server, wiping `state/`, changing the hard rules in `team-bot.md`, or turning off `no-new-privileges` or loopback-only port binding.
4. Keep the one-secret-per-container split: the host gets only `host.env`, and the agent gets only `agent.env`.
5. Each bot's `PERSONA.md`, `PLAYBOOK.md`, `GOALS.md` and `NOTES.md` under `state/<bot>/agent/work/` belong to the bot. Don't edit them unless the human asks.

## First-time setup (do these in order)

```bash
git submodule update --init --recursive
./setup.sh                      # creates .env and .secrets/<bot>/*.env from templates; never overwrites
docker info >/dev/null          # Docker must be reachable (macOS: `colima start`)
```

Then ask the human for, and have them write into the files themselves where possible:

| File | Key | Notes |
|---|---|---|
| `.env` | `MINECRAFT_HOST` | Must be reachable from inside Docker. `localhost` will not work: use the LAN IP or `host.docker.internal`. |
| `.env` | `OWNER_PLAYER`, `TOWN_CENTER` | The human's in-game name and their home, like `"x=0, y=70, z=0"`. |
| `.secrets/<bot>/agent.env` | `GEMINI_API_KEY` (or the provider's key) | Must match `PI_PROVIDER` in `bots/<bot>.env`. |
| `.secrets/<bot>/host.env` | `MINECRAFT_PASSWORD` | AuthMe password, max 30 chars. Empty if the server has no AuthMe. |

Check the server is up without logging in (status ping only):

```bash
MINECRAFT_HOST=... node agent/ping.mjs     # prints version, online count, player names
```

## Run, observe, stop

```bash
./start.sh friday               # first run builds friday-mineai-host:local and friday-mineai-agent:local
./start.sh friday --build       # rebuild both images after any change in agent/ or mine-ai-mcp/
./start.sh monday --agent-only  # replace only the agent (prompt, model, thinking); the body stays in the game
docker logs -f friday-agent     # tool calls, assistant text, chat
docker logs -f friday-host
docker logs -f friday-mineai-voice   # one voice container for all bots; starts with the first bot when .secrets/voice.env has a key
curl -s http://127.0.0.1:25575/health | jq .   # minecraft.connected, runtime.state, vitals, inventory
./stop.sh friday                # state/ survives
```

Start bots **one at a time**, and wait for each `start.sh` to report it is running: Paper throttles joins. Leave about 10 s between `stop.sh` and `start.sh` for the same bot.

`start.sh` succeeds only when `/health` reports `"connected":true`. If it times out, read the printed host log tail first. The usual causes are a wrong `MINECRAFT_HOST`, the server whitelist, an AuthMe password mismatch, or the connection throttle. `ECONNREFUSED` to a LAN `MINECRAFT_HOST` that the Mac itself can reach means Colima's VM has lost its LAN route: `colima restart` fixes it (check with `docker run --rm alpine nc -z -w 3 <host> 25565`).

## Where to change things

| Goal | Edit | Then |
|---|---|---|
| Add a bot | `bots/<name>.env` (`BOT_USERNAME`, unique `HOST_PORT`, `PI_PROVIDER`, `PI_MODEL`, `PI_THINKING`), `agent/prompts/personas/<name>.md` | `./setup.sh <name>`, fill its secrets, `./start.sh <name> --build` |
| Change model or provider | `bots/<bot>.env`, plus the matching key in `.secrets/<bot>/agent.env` | restart the bot |
| Change how all bots think and behave | `agent/prompts/team-bot.md` (placeholders: `{{BOT_USERNAME}}`, `{{PERSONA}}`, `{{PLAYBOOK}}`, `{{OWNER_PLAYER}}`, `{{TOWN_CENTER}}`, `{{ROLE}}`) | `--build`, restart |
| Manager and worker roles | `agent/prompts/roles/{manager,worker}.md`; the manager is `MANAGER_USERNAME` in `.env` (default `Friday`). Orders and reports live in `state/shared/orders/` | `--build`, restart all bots |
| Teach the tools better | `agent/skills/friday-minecraft/SKILL.md` | `--build`, restart |
| A bot's schematic library | `state/<bot>/agent/schematics/` (seeded from `mine-ai-mcp/schematics/` on each start; the bot adds its own with `agent/bin/schematics.mjs`) | nothing: the host re-reads it on every call |
| Turn timing and schedules (incl. worker wake-ups: `DRONE_HEARTBEAT_MS`, `DRONE_STALL_MS`) | env defaults at the top of `agent/supervisor.mjs` | `--build`, restart |
| Run a bot with no agent, driven from outside | `BODY_ONLY=1` in `bots/<bot>.env` (Friday has it: an Opus session orchestrates through `node agent/friday.mjs fleet`, `say`, `call`) | restart the bot |
| Context window and compaction | `agent/settings.json` → `compaction.modelOverrides` | `--build`, restart |
| Game actions and MCP tools | `mine-ai-mcp/src/actions/<tool>/` (contract + implementation + test) | see below |

A persona file seeds a bot only once. After the first start, the live copy is `state/<bot>/agent/work/PERSONA.md`, and the bot rewrites it.

## Working on `mine-ai-mcp/`

It is its own repo with its own conventions; read `mine-ai-mcp/README.md` and `mine-ai-mcp/docs/` before changing it.

```bash
cd mine-ai-mcp
bun install
bun run typecheck        # bun check against tsconfig.check.json
bun run test             # typecheck (src + tests), then bun test --parallel ./src ./tests
```

- `src/architecture.test.ts` enforces module layering: imports may only reach down. Run it after moving code.
- New tools need a `contract.ts` (input and output schema), an implementation, a test, an entry in `src/actions/index.ts`/`catalog.ts`, and docs in `docs/mcp/tools.md`.
- Commit inside the submodule on branch `friday-mineai`, push it, then commit the updated submodule pointer in this repo.

## Debugging a bot that misbehaves

1. `curl /health` shows whether it is connected and whether `minecraft.connected` is true and whether `runtime.state` is `rejoining` (left on request, comes back by itself) or `failed` (the container restarts itself).
2. `docker logs --tail 200 <bot>-agent | grep -E "tool_end .*isError=true|assistant_error|rpc response error"` lists failing tools and model errors. `API key not valid` means the provider key was revoked or rotated: put a new one in `.secrets/<bot>/agent.env`, then `stop.sh` and `start.sh` the bot (env is read only when the container is created).
3. `tail -n 50 state/<bot>/agent/logs/pi-rpc.jsonl` holds the exact prompts and tool results.
4. Repeated `ACTION_BUSY ... hostile_reflex` means a survival reflex owns the body, which is expected near mobs.
5. The bot can inspect its own memory with the `query_bot_data` tool (SQL over `data_dictionary`), and you can read the same SQLite under `state/<bot>/host/`.

## Style

- Shell scripts: `bash`, `set -euo pipefail`, quote every variable.
- `agent/` is dependency-free Node ESM (`node --check agent/*.mjs` must pass). Keep it that way.
- Prompts are second person, concrete and short. Every rule a bot must follow belongs in `team-bot.md`, not in the supervisor.
