#!/bin/sh
# Variables in ssh commands are meant to expand on the Mac.
# shellcheck disable=SC2029
# Installs or upgrades the GeoContext agent on a Raspberry Pi, from the Mac.
#
#   agent/raspberry-pi/deploy/install.sh <ssh-host> <functions-url> [maxmind.env]
#   e.g. install.sh raspberrypi.local https://<ref>.supabase.co/functions/v1
#
# The optional maxmind.env (MAXMIND_ACCOUNT_ID=..., MAXMIND_LICENSE_KEY=...) is
# copied as a file, never on a command line, to /etc/geocontext/maxmind.env.
#
# Builds the armv7 binary with cargo-zigbuild, copies it and the deploy files to
# the Pi, then runs every root step in one interactive sudo session. The device
# key is generated on the Pi and never leaves it; an existing key or config is
# kept. Touches nothing outside /usr/local/{bin,lib/geocontext}, /etc/geocontext,
# /var/lib/geocontext, /var/lib/GeoIP and the geocontext-* systemd units.
set -eu
HOST=${1:?usage: install.sh <ssh-host> <functions-url>}
ENDPOINT=${2:?usage: install.sh <ssh-host> <functions-url>}
MAXMIND_ENV=${3:-}
if [ -n "$MAXMIND_ENV" ]; then
    if ! { grep -q '^MAXMIND_ACCOUNT_ID=.' "$MAXMIND_ENV" && grep -q '^MAXMIND_LICENSE_KEY=.' "$MAXMIND_ENV"; }; then
        echo "$MAXMIND_ENV must set MAXMIND_ACCOUNT_ID and MAXMIND_LICENSE_KEY" >&2
        exit 1
    fi
fi
case "$ENDPOINT" in https://*) ;; *) echo "functions URL must be https" >&2; exit 1 ;; esac

HERE=$(cd "$(dirname "$0")" && pwd)
CRATE=$(dirname "$HERE")
TARGET=armv7-unknown-linux-gnueabihf

# glibc 2.36 baseline: runs on Raspberry Pi OS bookworm and later.
(cd "$CRATE" && cargo zigbuild --release --target "$TARGET.2.36")
BIN="$CRATE/target/$TARGET/release/geocontext-agent"

STAGE=/tmp/geocontext-install
ssh "$HOST" "rm -rf $STAGE && mkdir -m 0700 $STAGE"
scp -q "$BIN" "$HERE/geocontext-agent.service" "$HERE/geocontext-geoip-update.service" \
    "$HERE/geocontext-geoip-update.timer" "$HERE/geoip-update.sh" "$HERE/config.example.toml" "$HOST:$STAGE/"
if [ -n "$MAXMIND_ENV" ]; then
    scp -q "$MAXMIND_ENV" "$HOST:$STAGE/maxmind.env"
fi

ssh -t "$HOST" "sudo sh -eu -c '
cd $STAGE
id geocontext >/dev/null 2>&1 || useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin geocontext

install -m 0755 geocontext-agent /usr/local/bin/geocontext-agent
install -d -m 0755 /usr/local/lib/geocontext
install -m 0755 geoip-update.sh /usr/local/lib/geocontext/geoip-update.sh

install -d -m 0750 -o root -g geocontext /etc/geocontext
if [ ! -f /etc/geocontext/device.key ]; then
  /usr/local/bin/geocontext-agent keygen --key /etc/geocontext/device.key >/dev/null
  chown geocontext:geocontext /etc/geocontext/device.key
  echo \"generated a new device key\"
fi
if [ ! -f /etc/geocontext/config.toml ]; then
  sed \"s|https://YOUR-PROJECT-REF.supabase.co/functions/v1|$ENDPOINT|\" config.example.toml > /etc/geocontext/config.toml
  chmod 0644 /etc/geocontext/config.toml
fi
if [ -f maxmind.env ]; then
  install -m 0600 -o root -g root maxmind.env /etc/geocontext/maxmind.env
  echo \"installed MaxMind credentials\"
elif [ ! -f /etc/geocontext/maxmind.env ]; then
  printf \"MAXMIND_ACCOUNT_ID=\\nMAXMIND_LICENSE_KEY=\\n\" > /etc/geocontext/maxmind.env
  chmod 0600 /etc/geocontext/maxmind.env
fi

install -m 0644 geocontext-agent.service geocontext-geoip-update.service geocontext-geoip-update.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now geocontext-geoip-update.timer
systemctl start geocontext-geoip-update.service || true
systemctl enable geocontext-agent.service
systemctl restart geocontext-agent.service
cd / && rm -rf $STAGE
echo
echo \"Register this device once (Supabase SQL editor or psql); choose your own alias:\"
/usr/local/bin/geocontext-agent register-print --key /etc/geocontext/device.key --name \"Raspberry Pi\" --alias pi-01
'"
