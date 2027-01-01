# geocontext-agent (Raspberry Pi)

Every 5 minutes the agent:

1. finds the public IP (two echo services, which must agree);
2. asks each provider that is due for a location estimate:
   - **MaxMind GeoLite2-City**, looked up locally; its accuracy radius is converted from km to m;
   - **ipapi.co** over HTTPS, every 20 minutes (`[ipapi] interval_s`) because the free plan allows 100 lookups a day; after HTTP 429 it waits for `Retry-After`, or one hour; it gives no accuracy, so the radius is sent as `null`;
3. queues the estimates (JSONL, newest 1,000 kept);
4. sends the queue in signed batches of up to 50 to the `ingest-location` Edge Function.

The device status travels with the estimates. Without a working MaxMind database the agent therefore reports only every 20 minutes, and the dashboard (offline after 15 minutes) shows it offline for part of that time.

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
- installs a weekly GeoLite2 update timer.

At the end it prints the SQL that registers the device.

The installer changes nothing else on the Pi. In particular, other services and their serial devices are left alone.

To enable MaxMind, add your free GeoLite2 account ID and licence key to `/etc/geocontext/maxmind.env`, then run `sudo systemctl start geocontext-geoip-update`.

Tagged releases (`agent-v*`) publish a prebuilt armv7 binary; see `.github/workflows/agent-release.yml`.
