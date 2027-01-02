#!/bin/sh
# Downloads the IP2Location LITE DB11 BIN file, checks it and replaces the
# current one atomically. Any failure keeps the current file.
#
# Token: /etc/geocontext/ip2location.env (root only, mode 0600) with
#   IP2LOCATION_TOKEN=...
# It is handed to curl on standard input, so it is not in the process list, and
# neither it nor the download URL is ever printed.
#
# IP2Location publishes no checksum. Instead the zip's own CRCs are tested and
# the agent checks the BIN file (type, size, rows, sample records, date).
# New files appear on the 1st and 15th; at most 5 downloads an hour are allowed,
# so nothing here retries.
set -eu
set +x

DEST_DIR=${IP2LOCATION_DIR:-/var/lib/ip2location}
DEST="$DEST_DIR/IP2LOCATION-LITE-DB11.BIN"
CODE=${IP2LOCATION_CODE:-DB11LITEBIN}
AGENT=${AGENT_BIN:-/usr/local/bin/geocontext-agent}
MIN_ROWS=${IP2LOCATION_MIN_ROWS:-100000}
TOKEN=${IP2LOCATION_TOKEN:-}

fail() {
    echo "IP2Location update failed: $1; keeping the current file" >&2
    exit 1
}

if [ -z "$TOKEN" ]; then
    echo "IP2Location token not configured in /etc/geocontext/ip2location.env; skipping" >&2
    exit 0
fi
case "$TOKEN" in *[!A-Za-z0-9]*) fail "the token has characters other than letters and digits" ;; esac
case "$CODE" in *[!A-Z0-9]*) fail "the database code is not valid" ;; esac
command -v unzip >/dev/null 2>&1 || fail "unzip is not installed"

install -d -m 0755 "$DEST_DIR"
# A kill or a power cut gives no chance to clean up: remove what an earlier run
# left. A run lasts minutes, so anything over an hour old is not in use.
find "$DEST_DIR" -maxdepth 1 -type d -name '.update.*' -mmin +60 -exec rm -rf {} +
# Beside the destination, so that the final rename is atomic.
work=$(mktemp -d "$DEST_DIR/.update.XXXXXX")
trap 'rm -rf "$work"' EXIT
# Without this, dash skips the EXIT trap when a signal stops the script.
trap 'exit 1' HUP INT TERM

# curl's own messages are discarded: they can quote the URL.
status=0
http=$(printf 'url = "https://www.ip2location.com/download?token=%s&file=%s"\n' "$TOKEN" "$CODE" |
    curl -q -s -L --proto =https --max-time 900 -o "$work/db.zip" -w '%{http_code}' --config - 2>/dev/null) ||
    status=$?
[ "$status" -eq 0 ] || fail "download error (curl exit $status)"
[ "$http" = 200 ] || fail "HTTP status $http"

# Refusals arrive as short text with status 200.
if [ "$(wc -c <"$work/db.zip")" -lt 1000 ]; then
    if grep -q 'NO PERMISSION' "$work/db.zip"; then fail "the token or database code was refused"; fi
    if grep -q '5 TIMES' "$work/db.zip"; then fail "download limit reached"; fi
fi
unzip -tq "$work/db.zip" >/dev/null 2>&1 || fail "the download is not a valid zip file"
name=$(unzip -Z1 "$work/db.zip" | grep -i '\.BIN$' | head -n 1) || fail "the zip has no BIN file"
unzip -p "$work/db.zip" "$name" >"$work/db.BIN" || fail "cannot unpack the BIN file"

new=$("$AGENT" check-ip2location --min-rows "$MIN_ROWS" "$work/db.BIN") || fail "the BIN file did not pass the check"
new=${new%% *}
if [ -f "$DEST" ] && old=$("$AGENT" check-ip2location --min-rows "$MIN_ROWS" "$DEST" 2>/dev/null); then
    old=${old%% *}
    # ISO dates sort as text.
    if [ "$(printf '%s\n%s\n' "$old" "$new" | sort | tail -n 1)" != "$new" ]; then
        fail "the download ($new) is older than the current file ($old)"
    fi
fi

# The licence file travels with the data.
unzip -p "$work/db.zip" 'LICENSE*' >"$work/LICENSE" 2>/dev/null && [ -s "$work/LICENSE" ] &&
    chmod 0644 "$work/LICENSE" && mv -f "$work/LICENSE" "$DEST_DIR/LICENSE"
chmod 0644 "$work/db.BIN"
mv -f "$work/db.BIN" "$DEST"
echo "IP2Location LITE DB11 updated ($new)"
