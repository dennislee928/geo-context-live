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
    /// Reporting interval in seconds; MaxMind is asked every time.
    #[serde(default = "default_interval")]
    pub interval_s: u64,
    #[serde(default)]
    pub maxmind: Option<MaxMindConfig>,
    #[serde(default)]
    pub ipapi: Option<IpApiConfig>,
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
pub struct IpApiConfig {
    #[serde(default = "default_ipapi_url")]
    pub base_url: String,
    /// Seconds between ipapi.co lookups, kept apart from the reporting interval
    /// because the free plan allows only 100 a day.
    #[serde(default = "default_ipapi_interval")]
    pub interval_s: u64,
}

fn default_queue_path() -> PathBuf {
    PathBuf::from("/var/lib/geocontext/queue.jsonl")
}
fn default_interval() -> u64 {
    300
}
fn default_ipapi_url() -> String {
    "https://ipapi.co".into()
}
fn default_ipapi_interval() -> u64 {
    1200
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
        let cfg: Config =
            toml::from_str(&text).with_context(|| format!("parsing {}", path.display()))?;
        cfg.validate()?;
        Ok(cfg)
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
        if let Some(i) = &self.ipapi
            && !(60..=86_400).contains(&i.interval_s)
        {
            bail!("ipapi.interval_s must be between 60 and 86400");
        }
        if self.maxmind.is_none() && self.ipapi.is_none() {
            bail!("configure at least one provider ([maxmind] and/or [ipapi])");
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
        let cfg: Config = toml::from_str(s)?;
        cfg.validate()?;
        Ok(cfg)
    }

    const BASE: &str = r#"
endpoint = "https://example.supabase.co/functions/v1/"
key_path = "/etc/geocontext/device.key"
[maxmind]
database_path = "/var/lib/GeoIP/GeoLite2-City.mmdb"
[ipapi]
"#;

    #[test]
    fn example_config_parses_with_defaults() {
        let cfg = parse(BASE).unwrap();
        assert_eq!(cfg.interval_s, 300);
        assert_eq!(cfg.ipapi.unwrap().base_url, "https://ipapi.co");
        assert_eq!(cfg.public_ip_services.len(), 2);
        assert_eq!(
            parse(BASE).unwrap().ingest_url(),
            "https://example.supabase.co/functions/v1/ingest-location"
        );
    }

    #[test]
    fn each_source_has_its_own_interval() {
        let cfg = parse(BASE).unwrap();
        assert_eq!(cfg.interval_s, 300);
        assert_eq!(cfg.ipapi.unwrap().interval_s, 1200);

        let cfg = parse(&format!("{BASE}interval_s = 1800\n")).unwrap();
        assert_eq!(cfg.interval_s, 300);
        assert_eq!(cfg.ipapi.unwrap().interval_s, 1800);

        assert!(parse(&format!("{BASE}interval_s = 10\n")).is_err());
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
