#!/bin/sh
# Downloads MaxMind GeoLite2-City, checks its SHA-256 and replaces the database
# atomically (the agent memory-maps it, so it must never be modified in place).
# Credentials: /etc/geocontext/maxmind.env (mode 0600) with
#   MAXMIND_ACCOUNT_ID=...
#   MAXMIND_LICENSE_KEY=...
# Run by geocontext-geoip-update.timer (weekly). Debian armhf has no geoipupdate package.
set -eu

DEST_DIR=/var/lib/GeoIP
DEST="$DEST_DIR/GeoLite2-City.mmdb"
URL="https://download.maxmind.com/geoip/databases/GeoLite2-City/download?suffix=tar.gz"

if [ -z "${MAXMIND_ACCOUNT_ID:-}" ] || [ -z "${MAXMIND_LICENSE_KEY:-}" ]; then
    echo "MaxMind credentials not configured in /etc/geocontext/maxmind.env; skipping" >&2
    exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
auth="$MAXMIND_ACCOUNT_ID:$MAXMIND_LICENSE_KEY"

curl -fsSL --proto =https --retry 3 -u "$auth" -o "$work/db.tar.gz" "$URL"
curl -fsSL --proto =https --retry 3 -u "$auth" -o "$work/db.tar.gz.sha256" "$URL.sha256"

expected=$(cut -d' ' -f1 "$work/db.tar.gz.sha256")
actual=$(sha256sum "$work/db.tar.gz" | cut -d' ' -f1)
if [ "$expected" != "$actual" ]; then
    echo "checksum mismatch; keeping the current database" >&2
    exit 1
fi

tar -xzf "$work/db.tar.gz" -C "$work"
mmdb=$(find "$work" -name GeoLite2-City.mmdb | head -1)
[ -n "$mmdb" ] || { echo "archive has no GeoLite2-City.mmdb" >&2; exit 1; }

install -d -m 0755 "$DEST_DIR"
install -m 0644 "$mmdb" "$DEST.new"
mv -f "$DEST.new" "$DEST"
echo "GeoLite2-City updated"
