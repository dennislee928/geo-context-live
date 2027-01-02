//! Agent configuration (TOML). See deploy/config.example.toml.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    /// Edge Functions base URL, e.g. https://<ref>.supabase.co/functions/v1
    pub endpoint: String,
    /// Device Ed25519 seed (hex), mode 0600. Its public key identifies the
    /// device to the server, so no device id is configured here.
    pub key_path: PathBuf,
    /// Offline queue file (JSON lines).
    #[serde(default = "default_queue_path")]
    pub queue_path: PathBuf,
    /// Reporting interval in seconds.
    #[serde(default = "default_interval")]
    pub interval_s: u64,
    #[serde(default)]
    pub maxmind: Option<MaxMindConfig>,
    #[serde(default)]
    pub ip2location: Option<Ip2LocationConfig>,
    /// Public IP echo services (two independent ones recommended).
    #[serde(default = "default_ip_services")]
    pub public_ip_services: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MaxMindConfig {
    pub database_path: PathBuf,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Ip2LocationConfig {
    /// IP2Location LITE DB11 BIN file.
    pub database_path: PathBuf,
}

/// Shown when the file still has the `[ipapi]` section of earlier versions.
const IPAPI_REMOVED: &str = "the [ipapi] section is ignored: ipapi.co is no longer used. \
Delete it and add [ip2location] with database_path (see config.example.toml)";

fn default_queue_path() -> PathBuf {
    PathBuf::from("/var/lib/geocontext/queue.jsonl")
}
fn default_interval() -> u64 {
    300
}
fn default_ip_services() -> Vec<String> {
    vec![
        "https://api.ipify.org".into(),
        "https://icanhazip.com".into(),
    ]
}

impl Config {
    pub fn load(path: &Path) -> Result<Self> {
        let text =
            std::fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))?;
        let (cfg, old_ipapi) =
            Self::parse(&text).with_context(|| format!("parsing {}", path.display()))?;
        if old_ipapi {
            tracing::warn!("{}: {IPAPI_REMOVED}", path.display());
        }
        cfg.validate().with_context(|| match old_ipapi {
            true => format!("{}: {IPAPI_REMOVED}", path.display()),
            false => format!("checking {}", path.display()),
        })?;
        Ok(cfg)
    }

    /// Parses the file; an old `[ipapi]` section is dropped and reported.
    fn parse(text: &str) -> Result<(Self, bool)> {
        let mut table: toml::Table = toml::from_str(text)?;
        let old_ipapi = table.remove("ipapi").is_some();
        Ok((table.try_into()?, old_ipapi))
    }

    fn validate(&self) -> Result<()> {
        if !self.endpoint.starts_with("https://")
            && !self.endpoint.starts_with("http://127.0.0.1")
            && !self.endpoint.starts_with("http://localhost")
        {
            bail!("endpoint must use https (plain http is only allowed for localhost)");
        }
        if !(60..=3600).contains(&self.interval_s) {
            bail!("interval_s must be between 60 and 3600");
        }
        if self.maxmind.is_none() && self.ip2location.is_none() {
            bail!("configure at least one provider ([maxmind] and/or [ip2location])");
        }
        if self.public_ip_services.is_empty() {
            bail!("public_ip_services must not be empty");
        }
        Ok(())
    }

    pub fn ingest_url(&self) -> String {
        format!("{}/ingest-location", self.endpoint.trim_end_matches('/'))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(s: &str) -> Result<Config> {
        let (cfg, _) = Config::parse(s)?;
        cfg.validate()?;
        Ok(cfg)
    }

    const BASE: &str = r#"
endpoint = "https://example.supabase.co/functions/v1/"
key_path = "/etc/geocontext/device.key"
[maxmind]
database_path = "/var/lib/GeoIP/GeoLite2-City.mmdb"
[ip2location]
database_path = "/var/lib/ip2location/IP2LOCATION-LITE-DB11.BIN"
"#;

    #[test]
    fn example_config_parses_with_defaults() {
        let cfg = parse(BASE).unwrap();
        assert_eq!(cfg.interval_s, 300);
        assert!(cfg.ip2location.is_some());
        assert_eq!(cfg.public_ip_services.len(), 2);
        assert_eq!(
            parse(BASE).unwrap().ingest_url(),
            "https://example.supabase.co/functions/v1/ingest-location"
        );
    }

    #[test]
    fn an_old_ipapi_section_is_reported_not_fatal() {
        let old = BASE.replace(
            "[ip2location]\ndatabase_path = \"/var/lib/ip2location/IP2LOCATION-LITE-DB11.BIN\"",
            "[ipapi]\nbase_url = \"https://ipapi.co\"\ninterval_s = 1200",
        );
        let (cfg, old_ipapi) = Config::parse(&old).unwrap();
        assert!(old_ipapi);
        cfg.validate().unwrap();

        // Nothing else configured: the error says what to do.
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        std::fs::write(
            &path,
            "endpoint = \"https://example.supabase.co\"\nkey_path = \"k\"\n[ipapi]\n",
        )
        .unwrap();
        let error = format!("{:#}", Config::load(&path).unwrap_err());
        assert!(error.contains("ipapi.co is no longer used"), "{error}");
        assert!(error.contains("at least one provider"), "{error}");
    }

    #[test]
    fn the_shipped_example_parses() {
        let text = include_str!("../deploy/config.example.toml");
        assert!(parse(text).is_ok());
    }

    #[test]
    fn rejects_plain_http_unknown_keys_and_no_providers() {
        assert!(parse(&BASE.replace("https://example", "http://example")).is_err());
        assert!(parse(&format!("{BASE}\nextra = 1")).is_err());
        let no_providers = BASE.split("[maxmind]").next().unwrap();
        assert!(parse(no_providers).is_err());
    }
}
