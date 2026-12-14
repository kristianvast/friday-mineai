#!/bin/bash
# Prepare a fresh clone: .env from the example, and a private secrets folder per bot.
# Usage: ./setup.sh            # every bot in bots/
#        ./setup.sh friday     # only the named bots
# Never overwrites a file that already exists.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

if [ ! -f mine-ai-mcp/package.json ]; then
  echo "Fetching the mine-ai-mcp submodule..."
  git submodule update --init --recursive
fi

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env: set MINECRAFT_HOST, OWNER_PLAYER and TOWN_CENTER."
fi

if [ "$#" -gt 0 ]; then
  BOTS=("$@")
else
  BOTS=()
  for config in bots/*.env; do BOTS+=("$(basename "$config" .env)"); done
fi

umask 077
for bot in "${BOTS[@]}"; do
  if [ ! -f "bots/$bot.env" ]; then
    echo "Unknown bot '$bot': create bots/$bot.env and agent/prompts/personas/$bot.md first." >&2
    exit 2
  fi
  mkdir -p ".secrets/$bot"
  chmod 700 .secrets ".secrets/$bot"
  for file in host.env agent.env; do
    if [ ! -f ".secrets/$bot/$file" ]; then
      cp "secrets.example/$file" ".secrets/$bot/$file"
      chmod 600 ".secrets/$bot/$file"
      echo "Created .secrets/$bot/$file: fill it in."
    fi
  done
done

if [ ! -f .secrets/voice.env ]; then
  cp secrets.example/voice.env .secrets/voice.env
  chmod 600 .secrets/voice.env
  echo "Created .secrets/voice.env: add your ElevenLabs key to give the bots a voice (optional)."
fi

echo "Done. Next: edit .env and .secrets/<bot>/*.env, then ./start.sh <bot>."
