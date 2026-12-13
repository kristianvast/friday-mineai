#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
NETWORK="friday-mineai-net"
HOST_IMAGE="friday-mineai-host:local"
AGENT_IMAGE="friday-mineai-agent:local"
BOT="friday"
BUILD=0

for arg in "$@"; do
  case "$arg" in
    --build) BUILD=1 ;;
    -*) echo "Usage: $0 [bot] [--build]" >&2; exit 2 ;;
    *) BOT="$arg" ;;
  esac
done

BOT_CONFIG="$ROOT/bots/$BOT.env"
if [ ! -f "$BOT_CONFIG" ]; then
  echo "Unknown bot '$BOT': missing $BOT_CONFIG" >&2
  exit 2
fi
. "$BOT_CONFIG"

# Server address and town settings (gitignored; copy .env.example to .env).
if [ -f "$ROOT/.env" ]; then
  set -a
  . "$ROOT/.env"
  set +a
fi
if [ -z "${MINECRAFT_HOST:-}" ]; then
  echo "MINECRAFT_HOST is not set. Copy .env.example to .env and fill it in." >&2
  exit 2
fi

HOST_NAME="$BOT-host"
AGENT_NAME="$BOT-agent"
STATE="$ROOT/state/$BOT"
SECRETS="$ROOT/.secrets/$BOT"

if ! docker info >/dev/null 2>&1; then
  echo "Docker daemon is not reachable. Start Colima first (colima start)." >&2
  exit 1
fi

for secret in "$SECRETS/host.env" "$SECRETS/agent.env"; do
  if [ ! -f "$secret" ]; then
    echo "Missing required secret file: $secret" >&2
    exit 1
  fi
done

for name in "$HOST_NAME" "$AGENT_NAME"; do
  if [ "$(docker ps -q -f "name=^/${name}$")" != "" ]; then
    echo "Container $name is already running. Run ./stop.sh $BOT first." >&2
    exit 1
  fi
  docker rm -f "$name" >/dev/null 2>&1 || true
done

mkdir -p "$STATE/host" "$STATE/agent/pi/sessions" "$STATE/agent/work/scripts" "$STATE/agent/logs" "$STATE/agent/home" "$ROOT/state/shared/board" "$ROOT/state/shared/projects" "$ROOT/state/shared/contests" "$ROOT/state/shared/scripts" "$ROOT/state/shared/builds" "$ROOT/state/shared/town/proposals" "$ROOT/state/shared/town/inspections"

docker network inspect "$NETWORK" >/dev/null 2>&1 || docker network create "$NETWORK" >/dev/null

if [ "$BUILD" -eq 1 ] || ! docker image inspect "$HOST_IMAGE" >/dev/null 2>&1; then
  echo "Building $HOST_IMAGE..."
  DOCKER_BUILDKIT=0 docker build -t "$HOST_IMAGE" -f "$ROOT/mine-ai-mcp/Dockerfile.friday" "$ROOT/mine-ai-mcp"
fi

if [ "$BUILD" -eq 1 ] || ! docker image inspect "$AGENT_IMAGE" >/dev/null 2>&1; then
  echo "Building $AGENT_IMAGE..."
  DOCKER_BUILDKIT=0 docker build -t "$AGENT_IMAGE" "$ROOT/agent"
fi

echo "Starting $HOST_NAME ($BOT_USERNAME)..."
docker run -d --init \
  --name "$HOST_NAME" \
  --network "$NETWORK" \
  --restart unless-stopped \
  --security-opt no-new-privileges:true \
  --env-file "$SECRETS/host.env" \
  -e MINECRAFT_HOST="$MINECRAFT_HOST" \
  -e MINECRAFT_PORT="${MINECRAFT_PORT:-25565}" \
  -e BOT_USERNAME="$BOT_USERNAME" \
  -e MINECRAFT_VERSION="${MINECRAFT_VERSION:-26.3}" \
  -e MCP_ALLOWED_HOSTS="$HOST_NAME" \
  -e HOST_START_DELAY_SEC="${HOST_START_DELAY_SEC:-12}" \
  -e INLINE_OUTPUT_SCHEMAS="${INLINE_OUTPUT_SCHEMAS:-0}" \
  -e DEBUG_EXECUTE_JAVASCRIPT="${DEBUG_EXECUTE_JAVASCRIPT:-1}" \
  -e SCREENSHOT_DIR="${SCREENSHOT_DIR:-}" \
  -p "127.0.0.1:$HOST_PORT:25575" \
  -v "$STATE/host:/data" \
  -v "$STATE/agent/work/scripts:/own-scripts:ro" \
  -v "$ROOT/state/shared/scripts:/shared-scripts:ro" \
  "$HOST_IMAGE" >/dev/null

echo "Waiting for $BOT_USERNAME to join Minecraft and publish /health..."
ready=0
for _ in $(seq 1 40); do
  if curl -fsS --max-time 2 "http://127.0.0.1:$HOST_PORT/health" 2>/dev/null | grep -q '"connected":true'; then
    ready=1
    break
  fi
  if [ "$(docker ps -q -f "name=^/${HOST_NAME}$")" = "" ]; then
    echo "$HOST_NAME exited before becoming ready. Recent logs:" >&2
    docker logs --tail 40 "$HOST_NAME" >&2 || true
    exit 1
  fi
  sleep 2
done

if [ "$ready" -ne 1 ]; then
  echo "Timed out waiting for $HOST_NAME to connect. Recent logs:" >&2
  docker logs --tail 40 "$HOST_NAME" >&2 || true
  exit 1
fi

echo "Starting $AGENT_NAME (pi + $PI_MODEL)..."
docker run -d --init \
  --name "$AGENT_NAME" \
  --network "$NETWORK" \
  --restart unless-stopped \
  --security-opt no-new-privileges:true \
  --env-file "$SECRETS/agent.env" \
  -e BOT_NAME="$BOT" \
  -e BOT_USERNAME="$BOT_USERNAME" \
  -e MCP_HOST_URL="http://$HOST_NAME:25575" \
  -e PI_PROVIDER="$PI_PROVIDER" \
  -e PI_MODEL="$PI_MODEL" \
  -e PI_THINKING="$PI_THINKING" \
  -e CONTINUE_DELAY_MS="${CONTINUE_DELAY_MS:-5000}" \
  -e OWNER_PLAYER="${OWNER_PLAYER:-}" \
  -e TOWN_CENTER="${TOWN_CENTER:-}" \
  -e TOWN_LEADER="${TOWN_LEADER:-Friday}" \
  -v "$STATE/agent:/state" \
  -v "$ROOT/state/shared:/shared" \
  "$AGENT_IMAGE" >/dev/null

echo "$BOT_USERNAME is running."
echo "  Health:     curl -s http://127.0.0.1:$HOST_PORT/health | jq ."
echo "  Agent logs: docker logs -f $AGENT_NAME"
echo "  Host logs:  docker logs -f $HOST_NAME"
echo "  Stop:       $ROOT/stop.sh $BOT"
