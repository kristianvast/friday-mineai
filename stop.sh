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

echo "$BOT stopped. Persistent state preserved under $(cd "$(dirname "$0")" && pwd)/state/$BOT."
