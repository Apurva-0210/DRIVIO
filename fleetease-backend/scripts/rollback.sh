#!/usr/bin/env bash
# ============================================================================
# DRIVIO Automatic / Manual Rollback Helper
# Usage: ./scripts/rollback.sh [previous-image-tag]
# ============================================================================
set -euo pipefail

PREV_TAG="${1:-previous}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"

echo "[$(date -u)] Initiating rollback to tag: ${PREV_TAG}"

if docker compose -f "$COMPOSE_FILE" ps >/dev/null 2>&1; then
  IMAGE_TAG="$PREV_TAG" docker compose -f "$COMPOSE_FILE" up -d --no-build backend-1 backend-2 loadbalancer
  for i in $(seq 1 12); do
    if curl -fsS "http://localhost:3000/api/v1/health/ready" >/dev/null 2>&1; then
      echo "[$(date -u)] Rollback verified healthy!"
      exit 0
    fi
    sleep 3
  done
  echo "[$(date -u)] ERROR: Rollback health check failed" >&2
  exit 1
else
  echo "[$(date -u)] Fallback git rollback hint: git revert --no-edit HEAD && git push"
  exit 0
fi
