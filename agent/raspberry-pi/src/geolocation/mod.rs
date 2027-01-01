//! Location estimation from the device's public IP address.
//!
//! The public IP is only held in memory for the lookups: it is never logged,
//! stored or sent to the GeoContext backend.

pub mod ipapi;
pub mod maxmind;
pub mod public_ip;

use std::fmt;
use std::net::IpAddr;
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// Provider context sent alongside an estimate. Deliberately has no IP field;
/// the server also rejects unknown keys.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ProviderMeta {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub city: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub country: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asn: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub org: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_version: Option<String>,
}

/// One location estimate, in the shape the ingest endpoint expects.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Observation {
    pub observed_at: String,
    pub lat: f64,
    pub lon: f64,
    pub source: String,
    /// None when the provider gives no uncertainty; never invented.
    pub accuracy_radius_m: Option<f64>,
    pub meta: ProviderMeta,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Estimate {
    pub lat: f64,
    pub lon: f64,
    pub accuracy_radius_m: Option<f64>,
    pub meta: ProviderMeta,
}

impl Estimate {
    pub fn into_observation(self, source: &str, observed_at: &str) -> Observation {
        Observation {
            observed_at: observed_at.to_string(),
            lat: self.lat,
            lon: self.lon,
            source: source.to_string(),
            accuracy_radius_m: self.accuracy_radius_m,
            meta: self.meta,
        }
    }
}

/// The provider refused a lookup because its quota is used up.
#[derive(Debug)]
pub struct RateLimited {
    /// From `Retry-After`, when the provider sends it in seconds.
    pub retry_after: Option<Duration>,
}

impl fmt::Display for RateLimited {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RateLimited")
    }
}

impl std::error::Error for RateLimited {}

/// A configured location provider.
pub enum Provider {
    MaxMind(maxmind::MaxMind),
    IpApi(ipapi::IpApi),
}

impl Provider {
    /// The `location_source` value stored by the server.
    pub fn source(&self) -> &'static str {
        match self {
            Provider::MaxMind(_) => "ip:maxmind-geolite2",
            Provider::IpApi(_) => "ip:ipapi",
        }
    }

    pub async fn locate(&self, client: &reqwest::Client, ip: IpAddr) -> anyhow::Result<Estimate> {
        match self {
            Provider::MaxMind(p) => p.locate(ip),
            Provider::IpApi(p) => p.locate(client, ip).await,
        }
    }
}

/// Keeps a short free-text field within the server's 100-character limit.
pub(crate) fn clip(s: &str) -> String {
    s.chars().take(100).collect()
}

/// Two-letter uppercase country code, or None.
pub(crate) fn country_code(s: Option<&str>) -> Option<String> {
    s.filter(|c| c.len() == 2 && c.chars().all(|ch| ch.is_ascii_uppercase()))
        .map(str::to_string)
}

/// Coordinates the server accepts.
pub(crate) fn valid_coordinates(lat: f64, lon: f64) -> bool {
    lat.is_finite()
        && lon.is_finite()
        && (-90.0..=90.0).contains(&lat)
        && (-180.0..=180.0).contains(&lon)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn observation_json_has_no_ip_and_keeps_null_accuracy() {
        let obs = Estimate {
            lat: 25.05,
            lon: 121.54,
            accuracy_radius_m: None,
            meta: ProviderMeta::default(),
        }
        .into_observation("ip:ipapi", "2026-01-01T00:00:00Z");
        let json = serde_json::to_value(&obs).unwrap();
        assert!(json.get("ip").is_none());
        assert!(json["accuracy_radius_m"].is_null());
        assert_eq!(json["meta"], serde_json::json!({}));
    }

    #[test]
    fn helpers() {
        assert_eq!(country_code(Some("TW")).as_deref(), Some("TW"));
        assert_eq!(country_code(Some("Taiwan")), None);
        assert_eq!(clip(&"x".repeat(150)).len(), 100);
        assert!(valid_coordinates(25.0, 121.5));
        assert!(!valid_coordinates(95.0, 0.0));
        assert!(!valid_coordinates(f64::NAN, 0.0));
    }
}
