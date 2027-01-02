# geocontext-agent (Raspberry Pi)

Every 5 minutes the agent:

1. finds the public IP (two echo services, which must agree);
2. asks each provider for a location estimate, both looked up in local files:
   - **MaxMind GeoLite2-City**; its accuracy radius is converted from km to m;
   - **IP2Location LITE DB11**; the file has no accuracy radius, so it is sent as `null`;
3. queues the estimates (JSONL, newest 1,000 kept);
4. sends the queue in signed batches of up to 50 to the `ingest-location` Edge Function.

The IP is held in memory only: it is never logged, stored or sent to Supabase.

## Device identity

`keygen` creates an Ed25519 key on the Pi (`/etc/geocontext/device.key`, 0600); the private key never leaves the device. Each request is signed over `METHOD\nFUNCTION\nTIMESTAMP\nNONCE\nsha256(body)` and carries the headers `X-Device-Key` (public key, hex), `X-Timestamp`, `X-Nonce` and `X-Signature`. The server checks the signature, looks up the active device registered with that key, enforces a 5-minute window and rejects reused nonces. The Pi never holds a Supabase key.

## Commands

```sh
geocontext-agent keygen --key /etc/geocontext/device.key
geocontext-agent register-print --key /etc/geocontext/device.key --name "Raspberry Pi" --alias pi-01
geocontext-agent run-once --config /etc/geocontext/config.toml
geocontext-agent daemon   --config /etc/geocontext/config.toml
```

The configuration is described in [`deploy/config.example.toml`](deploy/config.example.toml).

## Build and install

Build on the Mac with Zig as the cross linker. `cross` needs an x86_64 Linux toolchain, which Apple Silicon lacks.

```sh
brew install zig && cargo install cargo-zigbuild
cargo zigbuild --release --target armv7-unknown-linux-gnueabihf.2.36
```

To install or upgrade, run `deploy/install.sh` from the Mac. It runs `sudo` once on the Pi.

```sh
agent/raspberry-pi/deploy/install.sh raspberrypi.local https://<project-ref>.supabase.co/functions/v1
```

The installer:

- creates the system user `geocontext`;
- installs `/usr/local/bin/geocontext-agent`;
- generates the device key, unless one already exists;
- writes `/etc/geocontext/config.toml`, unless one already exists;
- installs the hardened `geocontext-agent.service` (`ProtectSystem=strict`, `PrivateDevices`, `MemoryMax=64M`, no capabilities);
- installs a weekly GeoLite2 update timer and a twice-monthly IP2Location one;
- adds `[ip2location]` to an existing config that lacks it, after saving the old binary and config as `*.pre-ip2location`.

At the end it prints the SQL that registers the device.

The installer changes nothing else on the Pi. In particular, other services and their serial devices are left alone.

To enable MaxMind, add your free GeoLite2 account ID and licence key to `/etc/geocontext/maxmind.env`, then run `sudo systemctl start geocontext-geoip-update`.

## IP2Location LITE

1. Create a free account at [lite.ip2location.com](https://lite.ip2location.com) and copy the download token.
2. On the Pi, put it in `/etc/geocontext/ip2location.env` (root only, mode 0600): `IP2LOCATION_TOKEN=...`. Do not put it anywhere else.
3. `sudo apt-get install unzip`, then `sudo systemctl start geocontext-ip2location-update`, and read `journalctl -u geocontext-ip2location-update`.

[`ip2location-update.sh`](deploy/ip2location-update.sh) runs on the 2nd and 16th (new files appear on the 1st and 15th). It downloads `DB11LITEBIN`, checks the zip and the BIN file and renames it into place; on any failure the current file stays. IP2Location publishes no checksum, and allows 5 downloads an hour. The code `DB11LITEBIN` follows IP2Location's naming but is not spelled out on their public pages: if the download is refused, compare it with the code on your account's download page and set `IP2LOCATION_CODE=` in the same file.

A configuration that still has the old `[ipapi]` section keeps working: the section is ignored with a warning.

This site or product includes IP2Location LITE data available from <https://lite.ip2location.com>, under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

Tagged releases (`agent-v*`) publish a prebuilt armv7 binary; see `.github/workflows/agent-release.yml`.
