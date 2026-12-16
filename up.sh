#!/bin/bash
# Start several bots one after another (default: friday and saturday).
# Usage: ./up.sh [bot ...] [--build]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
BUILD=0
BOTS=()

for arg in "$@"; do
  case "$arg" in
    --build) BUILD=1 ;;
    -*) echo "Usage: $0 [bot ...] [--build]" >&2; exit 2 ;;
    *) BOTS+=("$arg") ;;
  esac
done
[ "${#BOTS[@]}" -gt 0 ] || BOTS=(friday saturday)

first=1
for bot in "${BOTS[@]}"; do
  if [ -n "$(docker ps -q -f "name=^/${bot}-host$")" ]; then
    port="$(. "$ROOT/bots/$bot.env" && echo "$HOST_PORT")"
    if curl -fsS --max-time 2 "http://127.0.0.1:$port/health" 2>/dev/null | grep -q '"connected":true'; then
      echo "$bot is already running and connected, skipping."
    else
      echo "WARNING: $bot is running but NOT connected to Minecraft. If its host log shows ECONNREFUSED, run: colima restart" >&2
    fi
    continue
  fi
  # Paper throttles joins from the same address; give the previous bot a moment.
  [ "$first" -eq 1 ] || sleep 5
  first=0
  # Images are shared, so build them only once.
  if [ "$BUILD" -eq 1 ]; then
    "$ROOT/start.sh" "$bot" --build
    BUILD=0
  else
    "$ROOT/start.sh" "$bot"
  fi
done
