#!/usr/bin/env bash
# ============================================================================
# DRIVIO Automated PostgreSQL Backup Script with Retention Rotation
# Usage: ./scripts/backup-db.sh
# Schedule via cron: 0 2 * * * /app/scripts/backup-db.sh >> /var/log/drivio-backup.log 2>&1
# ============================================================================
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-$(dirname "$0")/../backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_FILE="${BACKUP_DIR}/drivio_${TIMESTAMP}.sql.gz"

mkdir -p "$BACKUP_DIR"

if [[ -n "${DATABASE_URL:-}" ]]; then
  echo "[$(date -u)] Starting pg_dump from DATABASE_URL -> ${BACKUP_FILE}"
  pg_dump --no-owner --no-privileges "$DATABASE_URL" | gzip -9 > "$BACKUP_FILE"
else
  PGHOST="${DB_HOST:-localhost}"
  PGPORT="${DB_PORT:-5432}"
  PGUSER="${DB_USER:-postgres}"
  PGDATABASE="${DB_NAME:-fleetease}"
  export PGPASSWORD="${DB_PASS:-postgres}"
  echo "[$(date -u)] Starting pg_dump ${PGUSER}@${PGHOST}:${PGPORT}/${PGDATABASE} -> ${BACKUP_FILE}"
  pg_dump --no-owner --no-privileges -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" "$PGDATABASE" | gzip -9 > "$BACKUP_FILE"
fi

# Verify backup archive integrity
gzip -t "$BACKUP_FILE"
SIZE="$(du -h "$BACKUP_FILE" | awk '{print $1}')"
echo "[$(date -u)] Backup verified OK: ${BACKUP_FILE} (${SIZE})"

# Optional S3/object storage upload when BACKUP_S3_BUCKET is set
if [[ -n "${BACKUP_S3_BUCKET:-}" ]] && command -v aws >/dev/null 2>&1; then
  aws s3 cp "$BACKUP_FILE" "s3://${BACKUP_S3_BUCKET}/drivio/$(basename "$BACKUP_FILE")" --sse AES256
  echo "[$(date -u)] Uploaded backup to S3 bucket ${BACKUP_S3_BUCKET}"
fi

# Retention cleanup
find "$BACKUP_DIR" -name "drivio_*.sql.gz" -type f -mtime "+${RETENTION_DAYS}" -delete
echo "[$(date -u)] Pruned backups older than ${RETENTION_DAYS} days"
