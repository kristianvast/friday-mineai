#!/bin/bash
# Run the local voice daemon (voice/daemon.mjs): bots speak through ElevenLabs and hear push-to-talk.
# Usage: ./voice.sh        then open http://127.0.0.1:25599 or use the Bot Voice mod in game.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
SECRET="$ROOT/.secrets/voice.env"

if [ ! -f "$SECRET" ]; then
  echo "Missing $SECRET. Run ./setup.sh, then put your ElevenLabs key in it." >&2
  exit 1
fi
if ! command -v bun >/dev/null 2>&1; then
  echo "The voice daemon needs Bun (https://bun.sh)." >&2
  exit 1
fi

set -a
if [ -f "$ROOT/.env" ]; then
  . "$ROOT/.env"
fi
. "$SECRET"
set +a

if [ -z "${ELEVENLABS_API_KEY:-}" ]; then
  echo "ELEVENLABS_API_KEY is empty in $SECRET." >&2
  exit 1
fi

exec bun "$ROOT/voice/daemon.mjs"
