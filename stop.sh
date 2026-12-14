#!/bin/bash
set -euo pipefail

BOT="${1:-friday}"

for name in "$BOT-agent" "$BOT-host"; do
  if docker ps -a --format '{{.Names}}' | grep -qx "$name"; then
    echo "Stopping $name..."
    docker stop -t 15 "$name" >/dev/null 2>&1 || true
    docker rm -f "$name" >/dev/null 2>&1 || true
  fi
done

# The shared voice container goes when the last bot does.
running_hosts="$(docker ps --format '{{.Names}}' | grep -- '-host$' || true)"
if [ -z "$running_hosts" ] && [ -n "$(docker ps -aq -f 'name=^/friday-mineai-voice$')" ]; then
  echo "Stopping friday-mineai-voice..."
  docker rm -f friday-mineai-voice >/dev/null 2>&1 || true
fi

echo "$BOT stopped. Persistent state preserved under $(cd "$(dirname "$0")" && pwd)/state/$BOT."
