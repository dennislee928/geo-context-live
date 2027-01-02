//! GeoContext Live Raspberry Pi agent.
//!
//!   geocontext-agent keygen --key /etc/geocontext/device.key
//!   geocontext-agent register-print --key ... --name "Raspberry Pi 2" --alias pi-01
//!   geocontext-agent run-once --config /etc/geocontext/config.toml
//!   geocontext-agent daemon --config /etc/geocontext/config.toml

mod authentication;
mod collector;
mod config;
mod geolocation;

use std::path::PathBuf;
use std::time::Duration;

use anyhow::{Result, bail};
use clap::{Parser, Subcommand};

use authentication::DeviceKey;
use collector::Agent;
use config::Config;

#[derive(Parser)]
#[command(
    version,
    about = "Reports IP-derived location estimates to GeoContext Live"
)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Generate the device key (refuses to overwrite) and print the public key.
    Keygen {
        #[arg(long, default_value = "/etc/geocontext/device.key")]
        key: PathBuf,
    },
    /// Print the SQL that registers this device's public key.
    RegisterPrint {
        #[arg(long, default_value = "/etc/geocontext/device.key")]
        key: PathBuf,
        #[arg(long)]
        name: String,
        /// Public display alias: lowercase letters, digits and dashes.
        #[arg(long)]
        alias: String,
    },
    /// Check a downloaded IP2Location DB11 BIN file and print its build date.
    CheckIp2location {
        path: PathBuf,
        /// Fewer IPv4 rows than this is treated as a broken file.
        #[arg(long, default_value_t = 100_000)]
        min_rows: u32,
    },
    /// Run one reporting cycle and exit.
    RunOnce {
        #[arg(long, default_value = "/etc/geocontext/config.toml")]
        config: PathBuf,
    },
    /// Report every `interval_s` seconds until stopped.
    Daemon {
        #[arg(long, default_value = "/etc/geocontext/config.toml")]
        config: PathBuf,
    },
}

fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "geocontext_agent=info".into()),
        )
        .with_target(false)
        .init();

    // reqwest is built without a default crypto provider; use ring (pure Rust),
    // so the armv7 cross build needs no C crypto toolchain. Trade-off: ring has
    // no post-quantum key exchange, acceptable for signed, low-sensitivity
    // telemetry. Switch to aws-lc-rs if that changes.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();

    let cli = Cli::parse();
    match cli.command {
        Command::Keygen { key } => {
            let k = DeviceKey::generate(&key)?;
            println!("{}", k.public_key_hex());
            Ok(())
        }
        Command::RegisterPrint { key, name, alias } => {
            if !valid_alias(&alias) {
                bail!(
                    "alias must be 2-31 characters: lowercase letters, digits and dashes, starting with a letter or digit"
                );
            }
            let k = DeviceKey::load(&key)?;
            println!("{}", register_sql(&name, &alias, &k.public_key_hex()));
            Ok(())
        }
        Command::CheckIp2location { path, min_rows } => {
            let s = geolocation::ip2location::check(&path, min_rows)?;
            println!("{} {}", s.date, s.ipv4_rows);
            Ok(())
        }
        Command::RunOnce { config } => {
            let agent = Agent::new(Config::load(&config)?)?;
            runtime()?.block_on(async {
                let report = agent.run_cycle().await?;
                println!(
                    "estimates={} sent={} rejected={} queued={}",
                    report.estimates, report.sent, report.rejected, report.queued
                );
                Ok(())
            })
        }
        Command::Daemon { config } => {
            let agent = Agent::new(Config::load(&config)?)?;
            runtime()?.block_on(daemon(agent))
        }
    }
}

fn runtime() -> Result<tokio::runtime::Runtime> {
    // Single-threaded: small memory footprint on a Pi 2.
    Ok(tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?)
}

async fn daemon(agent: Agent) -> Result<()> {
    tracing::info!(interval_s = agent.interval().as_secs(), public_key = %agent.public_key_hex(), "agent started");
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    loop {
        match agent.run_cycle().await {
            Ok(r) => tracing::info!(
                estimates = r.estimates,
                sent = r.sent,
                rejected = r.rejected,
                queued = r.queued,
                "cycle done"
            ),
            Err(e) => tracing::error!(error = %e, "cycle failed"),
        }
        let wait = agent.interval() + jitter(agent.interval());
        tokio::select! {
            _ = tokio::time::sleep(wait) => {}
            _ = tokio::signal::ctrl_c() => break,
            _ = term.recv() => break,
        }
    }
    tracing::info!("agent stopped");
    Ok(())
}

/// Up to 5% random extra delay so restarts do not align with other schedules.
fn jitter(interval: Duration) -> Duration {
    let mut b = [0u8; 2];
    let _ = getrandom::fill(&mut b);
    let frac = f64::from(u16::from_le_bytes(b)) / f64::from(u16::MAX);
    interval.mul_f64(0.05 * frac)
}

fn valid_alias(alias: &str) -> bool {
    let bytes = alias.as_bytes();
    (2..=31).contains(&bytes.len())
        && bytes[0].is_ascii_alphanumeric()
        && !bytes[0].is_ascii_uppercase()
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

fn register_sql(name: &str, alias: &str, public_key_hex: &str) -> String {
    let name = name.replace('\'', "''");
    format!(
        "insert into public.devices (name, alias, public_key)\n\
         values ('{name}', '{alias}', decode('{public_key_hex}', 'hex'))\n\
         returning id;"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aliases_match_the_database_check() {
        assert!(valid_alias("pi-01"));
        assert!(!valid_alias("Pi-01"));
        assert!(!valid_alias("-pi"));
        assert!(!valid_alias("p"));
        assert!(!valid_alias("pi_01"));
    }

    #[test]
    fn register_sql_escapes_the_name() {
        let sql = register_sql("Dennis's Pi", "pi-01", "ab");
        assert!(sql.contains("'Dennis''s Pi'"));
        assert!(sql.contains("decode('ab', 'hex')"));
    }

    #[test]
    fn jitter_is_at_most_five_percent() {
        for _ in 0..100 {
            assert!(jitter(Duration::from_secs(300)) <= Duration::from_secs(15));
        }
    }
}
