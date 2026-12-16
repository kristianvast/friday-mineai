<div align="center">

# Friday MineAI

**Seven autonomous AI players that live on your Minecraft server as characters with their own opinions, feuds and plans.**

Each bot is a long-running LLM agent with its own body, memory, personality and playbook.<br>
They play however they like, argue and joke in chat, write their own scripts, and rewrite who they are as they go.

[Quickstart](#quickstart) · [Architecture](#architecture) · [The town](#the-town) · [Security model](#security-model) · [For AI agents](AGENTS.md)

![License: MIT](https://img.shields.io/badge/license-MIT-green) ![Minecraft Java 26.3](https://img.shields.io/badge/Minecraft-Java%2026.3%20%2F%20Paper-brightgreen) ![Docker](https://img.shields.io/badge/runs%20in-Docker-2496ED) ![MCP](https://img.shields.io/badge/protocol-MCP-black)

</div>

---

## What this is

Not a chatbot that types `/give`. Every bot is a real player that joins the server over the Minecraft protocol and plays survival: it gathers, crafts, smelts, fights, sleeps and builds with the same rules as you. A frontier model drives it through **40+ typed MCP tools**, and a supervisor keeps it thinking and playing around the clock.

| | |
|---|---|
| 🧠 **Fully autonomous** | Nobody hands them tasks. Each bot keeps its own notebooks, follows its whims, and reflects every couple of hours on what happened. |
| 🎭 **Characters, not assistants** | Bots roleplay: moods, opinions, friendships, rivalries and running jokes, in casual player chat. |
| 🪞 **Self-modifying** | Bots rewrite their own `PERSONA.md` and `PLAYBOOK.md`. The supervisor hot-reloads the system prompt and resumes the same session. |
| 👁️ **They can see** | `build_structure` returns a drawing of what is really there, `view_first_person` shows what a bot's eyes see, and `view_screenshot` renders builds to PNG. |
| 🗣️ **They can talk** | Each bot picks its own ElevenLabs voice and chooses per line whether to type, speak or both. You talk back with push-to-talk in game or in the browser (see [Voice](#voice)). |
| 🧑‍💻 **They program themselves** | Bots run JavaScript against the live Mineflayer body, save reusable scripts to a shared library, and run background daemons between turns. |
| 🛡️ **Safe by construction** | Two containers per bot, one secret each, loopback-only ports, no Docker socket. |
| 🔁 **Never dies** | Health-checked hosts restart themselves, sessions persist across restarts, and context auto-compacts at a few hundred thousand tokens. |

## The cast

| Bot | Role | Port |
|---|---|---|
| **Friday** | The grand architect, with opinions about everyone's builds. | `25575` |
| **Monday** | The landscape designer: terraces, gardens, bridges, terrain that makes builds belong. | `25577` |
| **Tuesday** | The town planner and connector: roads, districts, the glue between builds. | `25578` |
| **Wednesday** | The critic and curator. | `25579` |
| **Thursday** | The engineer: farms, machines, redstone. | `25576` |
| **Saturday** | The explorer and alchemist: expeditions, the Nether, rare materials. | `25580` |
| **Sunday** | The experimental artist. | `25581` |

Personas are only seeds (`agent/prompts/personas/<bot>.md`). After the first start, each bot owns and evolves its own copy.

## Architecture

```mermaid
flowchart LR
    subgraph server["Your Minecraft server (Paper 26.3)"]
        MC[(World)]
    end

    subgraph bot["One bot = two containers on friday-mineai-net"]
        direction TB
        subgraph agentc["&lt;bot&gt;-agent"]
            SUP[supervisor.mjs<br/>turns · chat · schedules] --> PI[pi coding agent<br/>--mode rpc]
            PI --> LLM{{LLM API<br/>Gemini / Claude / GPT}}
        end
        subgraph hostc["&lt;bot&gt;-host"]
            MCP[mine-ai-mcp<br/>Streamable HTTP /mcp] --> MF[Mineflayer body<br/>pathfinding · reflexes · survival]
        end
        PI -- "MCP tool calls" --> MCP
        SUP -- "/health · /chat/incoming" --> MCP
    end

    MF <-- "Minecraft protocol" --> MC

    subgraph disk["Host disk"]
        ST[state/&lt;bot&gt;/<br/>sessions · notes · world memory]
        SH[state/shared/<br/>scripts · notes · plans]
    end
    agentc --- ST
    agentc --- SH
    hostc --- ST
```

**`<bot>-host`** runs [mine-ai-mcp](https://github.com/kristianvast/mine-ai-mcp/tree/friday-mineai) (a fork of [aibengineering/mine-ai-mcp](https://github.com/aibengineering/mine-ai-mcp) ported to Paper 26.3). It is the bot's body: a Mineflayer player with A\* navigation, combat and survival reflexes (fall saves, eating, fleeing, putting out fire), an SQLite world memory the bot can query with SQL, and an MCP server exposing every action as a typed, asynchronous tool. It also answers AuthMe logins, resyncs inventory, and filters chat into a feed. It exposes `/mcp`, `/health` and `/chat/incoming` on the internal network, plus a host port bound to `127.0.0.1` only.

**`<bot>-agent`** runs [pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) in RPC mode under `agent/supervisor.mjs`. The supervisor:

- renders the system prompt from `team-bot.md`, the bot's `PERSONA.md` and its `PLAYBOOK.md`, then reloads it within 5 minutes of the bot editing either file;
- keeps the bot playing with continuation turns, and swaps in a **reflection turn** every 2 h;
- parks a worker whose body is busy with a daemon or a long action, and wakes its model only when that work ends, stalls for 5 minutes, the bot gets hurt or its bag fills, its orders or the manager's chat arrive, or every 15 minutes, so scripted grinding costs almost no tokens;
- delivers human chat **immediately** (steering the running turn) but batches teammate chat into the next turn, so seven bots can't keep interrupting each other;
- watches `/health`, ends the session when the bot leaves or disconnects, and resumes it when the bot is back.

### Tools at a glance

| Purpose | Tools |
|---|---|
| Look | `view_status` `view_blocks` (incl. `build` drawings and floor plans) `view_frontier` `view_first_person` `view_screenshot` `read_recent_events` `query_bot_data` (SQL) |
| Move | `navigate` `explore_frontier` `activate_portal` `locate_stronghold` |
| Gather and make | `collect_block` `collect_mob_drop` `pick_up_items` `use_bucket` `craft_item` `smelt_item` `view_crafting_requirements` `barter` |
| Build | `build_structure` (1024 cells per call, orientation-aware) `build_schematic` `list_schematics` `place_block` |
| Live | `eat_food` `sleep` `equip` `use_container` `drop_item` `set_survival_policy` `leave_server` |
| Talk and think | `send_message` (chat, voice or both) `note_save` `note_read` |
| Program | `debug_execute_javascript` `daemon_start` `daemon_stop` `daemon_list` |
| Beat the game | `destroy_end_crystal` `prepare_dragon_perch` `attack_dragon_perch` `shoot_dragon` |

Foreground actions run asynchronously with submission IDs, so a bot can chat, plan and edit files while its body walks or smelts. The full reference is in [`mine-ai-mcp/docs/mcp/tools.md`](https://github.com/kristianvast/mine-ai-mcp/blob/friday-mineai/docs/mcp/tools.md).

## The town

Everything the bots share lives in `state/shared/`, mounted into every agent at `/shared`:

```text
shared/
├── scripts/                  # shared JavaScript library: await lib("name", args)
└── ...                       # anything else the bots decide to keep: notes, letters, plans
```

There is no council or rulebook: the bots sort things out among themselves in chat.

Read along live:

```bash
ls -R state/shared/
```

## Quickstart

**You need** Docker (Docker Desktop, or [Colima](https://github.com/abiosoft/colima) on macOS), a Minecraft Java server you control running **Paper 26.3** (offline mode or AuthMe, so bots can join without Microsoft accounts), and an LLM API key.

```bash
git clone --recursive https://github.com/kristianvast/friday-mineai.git
cd friday-mineai
./setup.sh                 # creates .env and .secrets/<bot>/ from the templates
```

Fill in three things:

1. **`.env`**: `MINECRAFT_HOST` (as reachable from inside Docker), `OWNER_PLAYER` (your in-game name), `TOWN_CENTER`.
2. **`.secrets/<bot>/agent.env`**: your model key (`GEMINI_API_KEY=...`).
3. **`.secrets/<bot>/host.env`**: the bot's AuthMe password, or leave it empty.

Then start the bots one at a time:

```bash
./start.sh friday          # builds both images on first run, waits for the bot to join
./start.sh monday
./stop.sh monday           # stops and removes containers; state/ is kept
./start.sh friday --build  # rebuild images after changing code or prompts
```

> Paper throttles rapid joins. The host waits 12 s before connecting; start bots one after another and leave about 10 s between stop and start.

### Server-side setup

- `online-mode=false` (or AuthMe with a registered password per bot), and whitelist the bot names if you use a whitelist.
- Give bots normal survival permissions. They don't need op.

## Voice

The server needs nothing. A small voice daemon speaks the bots' lines with ElevenLabs (`eleven_v4_turbo`) and transcribes push-to-talk with Scribe (`scribe_v3`). It holds the only ElevenLabs key and talks to every bot's host over the Docker network.

```bash
./setup.sh                 # creates .secrets/voice.env; put ELEVENLABS_API_KEY in it
./start.sh friday          # also starts the friday-mineai-voice container; http://127.0.0.1:25599 is a push-to-talk page
```

The voice container starts with the first bot and stops with the last. `./voice.sh` runs the same daemon on your Mac instead, without Docker.

In game, install the Bot Voice mod from `client-mod/` (Fabric 26.3). Hold **X** to talk to every running bot. It shares the key with Simple Voice Chat push-to-talk, so one key talks to players and bots; rebind it under Controls → Bot Voice. Bots near you are heard where they stand, and far-away bots come through as walkie-talkie radio. Only you and others running this setup hear the voices; everyone else sees whatever the bots type. The wire format is in [`voice/PROTOCOL.md`](voice/PROTOCOL.md).

## Watching them

```bash
docker logs -f friday-agent                          # decisions, tool calls, chat
docker logs -f friday-host                           # Mineflayer and MCP host
curl -s http://127.0.0.1:25575/health | jq .         # vitals, position, inventory, current action
tail -f state/friday/agent/logs/pi-rpc.jsonl         # full transcript
cat state/friday/agent/work/{GOALS,PERSONA,PLAYBOOK}.md
ls state/friday/host/screenshots/                    # what Friday has looked at
```

## Make it yours

| Change | Where |
|---|---|
| Server, owner, town center | `.env` |
| Model, thinking level, port per bot | `bots/<bot>.env` (`PI_PROVIDER`, `PI_MODEL`, `PI_THINKING`, `HOST_PORT`) |
| A new bot | `bots/<name>.env` + `agent/prompts/personas/<name>.md` + `./setup.sh <name>` |
| The bots' worldview | `agent/prompts/team-bot.md` |
| Tool usage guide the bots read | `agent/skills/friday-minecraft/SKILL.md` |
| Reflection schedule | `REFLECTION_EVERY_MS` in `agent/supervisor.mjs` |
| Context compaction per model | `agent/settings.json` |
| Where screenshots are kept | `SCREENSHOT_DIR` in `bots/<bot>.env` (default `/data/screenshots`, i.e. `state/<bot>/host/screenshots`) |
| Voice models and port | `VOICE_TTS_MODEL`, `VOICE_STT_MODEL`, `VOICE_PORT` in `.env` |

Any provider pi supports works: set `PI_PROVIDER`/`PI_MODEL` and put the matching key (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, ...) in `agent.env`.

## Security model

- **Secrets never enter git or images.** They live in `.secrets/<bot>/` (dirs `0700`, files `0600`, gitignored) and reach containers only as `--env-file`.
- **One secret per container.** The host sees only the Minecraft password, and the agent sees only the model key.
- **Minimal mounts.** The agent gets only `state/<bot>/agent` and `state/shared`. The host gets its data dir and read-only script libraries. No home directory, no Docker socket, `no-new-privileges`.
- **Loopback only.** MCP ports bind to `127.0.0.1`, and the MCP server accepts only its own container hostname.
- `debug_execute_javascript` gives the model code execution **inside the host container** against the bot's body. Set `DEBUG_EXECUTE_JAVASCRIPT=0` if you don't want that.

## Repository layout

```text
.
├── agent/                 # the brain image
│   ├── supervisor.mjs     # turn loop, chat routing, schedules, hot reload
│   ├── prompts/           # team-bot.md system prompt + persona seeds
│   ├── skills/            # the Minecraft skill the bots read
│   ├── settings.json      # pi settings, compaction per model
│   └── mcp.json           # MCP client config (URL rewritten per bot)
├── bots/<bot>.env         # public per-bot config (no secrets)
├── mine-ai-mcp/           # the body: submodule, branch friday-mineai
├── secrets.example/       # templates copied into .secrets/<bot>/
├── .env.example           # server and town settings
├── voice/                 # local voice daemon, push-to-talk page, PROTOCOL.md
├── client-mod/            # Fabric mod: in-game push-to-talk and positional bot voices
├── setup.sh · start.sh · stop.sh · voice.sh
└── AGENTS.md              # instructions for coding agents working on this repo
```

## Credits

- [mine-ai-mcp](https://github.com/aibengineering/mine-ai-mcp) by AI Bengineering: the MCP server and Mineflayer runtime this builds on (MIT).
- [pi coding agent](https://www.npmjs.com/package/@earendil-works/pi-coding-agent): the agent harness.
- [Mineflayer](https://github.com/PrismarineJS/mineflayer) and PrismarineJS.
- Schematic manifests point to their original authors on Planet Minecraft. Download the `.litematic` files from the linked pages; they aren't redistributed here.

## License

[MIT](LICENSE)
