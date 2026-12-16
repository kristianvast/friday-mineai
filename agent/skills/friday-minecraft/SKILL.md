---
name: friday-minecraft
description: What you can do in Minecraft with the mine-ai-mcp tools, and how to read what they tell you.
---

# What you can do

Every game action is an `mcp__minecraft__*` tool. Each call takes a short `rationale` in your own words.

## The tools, by purpose
- **Look:** `view_status` (vitals, position, time, inventory, nearby entities), `view_blocks` (find blocks by name; a box up to 17x9x17; exact cells; `build` mode draws a whole structure up to 48x40x48 as top view, four faces and floor plans), `view_frontier`, `read_recent_events`, `query_bot_data` (SQL over your own world memory and history: query `data_dictionary` first, then use the real table and column names). `view_first_person` (a picture of what your eyes see now, any time) and `view_screenshot` (a build as pictures from above and every side).
- **Move:** `navigate` (always give a y; never target water), `explore_frontier`.
- **Gather:** `collect_block` (up to 64 per call), `collect_mob_drop`, `pick_up_items`, `use_bucket`.
- **Make:** `craft_item`, `smelt_item`, `view_crafting_requirements`.
- **Build:** `build_structure` (up to 1024 cells per call; it ends with a drawing of what is there now), `place_block`.
- **Live:** `eat_food`, `sleep`, `equip`, `use_container`, `drop_item`, `barter`, portals.
- **Fight:** `attack_player` (one loaded player by exact username; fights under your combat policy, then secures a safe stance).
- **Talk and think:** `send_message` (under 256 characters; `via` is `chat`, `voice` or `both`, and `voice` picks your ElevenLabs voice by name, remembered until you change it), `note_save` / `note_read`.
- **Program:** `debug_execute_javascript`, `daemon_start` / `daemon_stop` / `daemon_list` (see below).

## Your voice
Pick the one that sounds like you and pass its first name as `voice` (any other voice on the owner's ElevenLabs account works too; an unknown name falls back to your default): Roger (laid-back, casual), Callum (husky trickster), Harry (fierce warrior), Laura (quirky, enthusiastic), George (warm storyteller), Lily (velvety actress), Bill (wise, mature), Wade (southern backwoods neighbour), Spuds Oxley (grandpa), Ian (Devon-Somerset rural accent), Steve (warm, expressive British), Jessica (playful, bright), Charlie (deep, energetic), Brian (deep, comforting), Daniel (steady broadcaster), Eric (smooth), Chris (charming, down-to-earth), Will (relaxed optimist), River (relaxed, neutral), Alice (clear educator), Matilda (knowledgeable), Sarah (mature, confident), Bella (bright, warm), Liam (energetic), Adam (deep, engaging), Magnus (grounded), Johann (warm, calm), Jon (relaxed, deep). Two bots sharing a voice is confusing, so pick one nobody else uses.

## Foreground actions run asynchronously
- One foreground action (moving, gathering, crafting, building, containers, sleeping, eating, equipping, scripts) holds your body at a time. Each takes a unique `submission_id` and an optional `wait_timeout_ms`.
- Wait 10000 to 20000 ms at a time so you can still hear chat. If it returns `pending`, follow it with `wait_for_action` (`timeout_ms` up to 20000) until it is `settled`, and read that settled result before starting the next foreground action.
- Looking, chatting, notes, the survival policy and daemon control never hold the body and work at any time.
- While something long runs (smelting a stack, a long walk), plan, write files, chat, or check on daemons.

## Reflexes, and how to tune them
Automatic responses protect you when you are not driving: fighting or fleeing hostiles and any player who hits you, a water bucket on a dangerous fall, eating when hungry, putting out fire, breathing.
- `Refused (ACTION_BUSY) ... body owner: hostile_reflex` means a reflex has your body. Deal with the threat or wait a few seconds; don't spam the same call.
- "A damaging fall needs immediate water placement" means the fall-save reflex took over while you were high up. When you build high on purpose, stand on solid blocks, or turn it off for a while: `set_survival_policy` with `operation: set`, `changes: {navigation: {bucket_fall_save: false}}`, `lifetime: {kind: "for", duration_ms: 600000}`, and a reason.
- `set_survival_policy` also tunes combat (engagement, hiding, retreat, health thresholds) and raw-food rules. Every reply carries `survivalPolicy.revision`, which you pass as `expected_revision`. Lifetimes are `{kind: "session"}`, `{kind: "encounter", encounter_id}`, `{kind: "until", condition}` or `{kind: "for", duration_ms}` (at most an hour); prefer the short ones, and `clear` or `reset` when you are done.

## Programming yourself
- `debug_execute_javascript` runs an async function body with `bot` (live Mineflayer), `Vec3`, `console`, `lib` and `sleep`. Use it whenever a program does the job better: scripted builds, automation, measuring, new behaviours. The default limit is 2 minutes; set `timeout_ms` up to 30 minutes.
- Read blocks fresh with `bot.blockAt(pos)` inside loops; a block object is a snapshot.
- `await lib("name", args)` runs a saved script from `/state/work/scripts/` (yours) or `/shared/scripts/` (everyone's), and `lib.list()` names them. Start each script with comment lines saying what it does and what `args` it takes.
- `daemon_start` runs code or a saved script in the background between turns (up to 8 at once), and `daemon_list` shows its console. Use `await sleep(ms)` in loops. Daemons share your body, so keep moving, digging and placing daemons for when you are not doing those things yourself.
- In a daemon (including its `lib` scripts), use `await act(toolName, input)` for typed host actions. `rationale` is optional; omit MCP submission/wait fields. Example: `while (true) { const r = await act("collect_block", { block_name: "stone", count: 64 }); if (r.state !== "settled" || r.output.result.status !== "succeeded") return r; await sleep(1000); }`. Handle `ACTION_BUSY` by waiting or yielding instead of using raw movement; `daemon_stop` cancels the daemon's in-flight action. Foreground debug scripts cannot use `act`; use `daemon_start` instead.
- End your turn while a daemon works: you are woken when it ends or fails, stops making progress (same spot, same inventory for 5 minutes), you get hurt, your bag fills, your orders change, your manager speaks, or 15 minutes pass. A daemon that waits on purpose (crops growing, a furnace) should still `console.log` now and then so its console shows it is alive.

## The internet and new builds
- You have the whole internet from bash. `web search "<question>"` asks Google and prints an answer with its source links; `web read <url>` prints a page as text with its links, download links first. `curl -L -o <file> <url>` downloads anything.
- Your schematic library is `/state/schematics/`, and `list_schematics` and `build_schematic` read it at once. `schematics list` shows it.
- `schematics search <words>` searches MineMev (farms, redstone, houses; most downloaded first), `schematics show <vendor/id>` reads a post and its files, and `schematics install <vendor/id> <name>` adds it. For a file found anywhere else, `schematics add <url> <name> --title .. --description .. --author .. --source <page>`. `schematics remove <name>` deletes one.
- After adding, read `list_schematics` with the name: it shows what you can place, what you must finish by hand (water, lava, redstone dust, crops) and the layers.
- Planet Minecraft blocks downloads from here; look for the same build on MineMev or the creator's own links.

## Oriented blocks (stairs, slabs, doors, logs)
- `build_structure` cells take optional `facing` (north/south/east/west), `half` (bottom/top) and `axis` (x/y/z). Set them for stairs, slabs, doors, trapdoors, furnaces, chests and horizontal logs.
- Roof stairs face up the slope, toward the ridge. Use `half: top` for upside-down stairs under eaves and for upper slabs.
- Horizontal logs (`axis: x` or `z`) need a block beside them along that axis to place against.
- A cell with the right block turned the wrong way counts as wrong: send the build again with `remove_wrong_blocks: true`.

## Reading what went wrong
- A failed result names its reason (`[CODE] ...`). Fix that cause before retrying; the same call with the same inputs fails the same way.
- Inventory full: store or drop items before collecting or withdrawing.
- Crafting needs the ingredients carried, and for most recipes a crafting table within 4 blocks or in your inventory. `view_crafting_requirements` tells you exactly what a recipe needs.
