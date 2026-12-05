//! ipapi.co lookups over HTTPS (free tier: 1,000 requests per day; this agent
//! makes 288). The service reports no uncertainty, so the accuracy radius is
//! left empty rather than invented.

use std::net::IpAddr;

use anyhow::{Result, bail};
use serde::Deserialize;

use super::{Estimate, ProviderMeta, clip, country_code, valid_coordinates};

pub struct IpApi {
    base_url: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct Response {
    #[serde(default)]
    error: bool,
    #[serde(default)]
    reason: Option<String>,
    latitude: Option<f64>,
    longitude: Option<f64>,
    city: Option<String>,
    region: Option<String>,
    country_code: Option<String>,
    asn: Option<String>,
    org: Option<String>,
}

impl IpApi {
    pub fn new(base_url: String) -> Self {
        Self {
            base_url: base_url.trim_end_matches('/').to_string(),
        }
    }

    pub async fn locate(&self, client: &reqwest::Client, ip: IpAddr) -> Result<Estimate> {
        let url = format!("{}/{}/json/", self.base_url, ip);
        let res = client.get(&url).send().await?;
        let status = res.status();
        if !status.is_success() {
            bail!("ipapi returned HTTP {status}");
        }
        estimate_from_response(res.json().await?)
    }
}

pub(crate) fn estimate_from_response(r: Response) -> Result<Estimate> {
    if r.error {
        bail!(
            "ipapi error: {}",
            r.reason.unwrap_or_else(|| "unknown".into())
        );
    }
    let (Some(lat), Some(lon)) = (r.latitude, r.longitude) else {
        bail!("ipapi response has no coordinates");
    };
    if !valid_coordinates(lat, lon) {
        bail!("ipapi returned invalid coordinates");
    }
    Ok(Estimate {
        lat,
        lon,
        accuracy_radius_m: None,
        meta: ProviderMeta {
            city: r.city.as_deref().map(clip),
            region: r.region.as_deref().map(clip),
            country: country_code(r.country_code.as_deref()),
            asn: r.asn.as_deref().map(clip),
            org: r.org.as_deref().map(clip),
            provider_version: Some("ipapi.co".into()),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_successful_response_and_drops_the_ip() {
        // Shape of a real ipapi.co response, with a documentation address.
        let r: Response = serde_json::from_str(
            r#"{"ip":"203.0.113.9","network":"203.0.113.0/24","version":"IPv4","city":"Taipei","region":"Taipei City",
                "country_code":"TW","latitude":25.0478,"longitude":121.5318,"asn":"AS3462","org":"Chunghwa Telecom"}"#,
        )
        .unwrap();
        let e = estimate_from_response(r).unwrap();
        assert_eq!((e.lat, e.lon), (25.0478, 121.5318));
        assert_eq!(e.accuracy_radius_m, None);
        assert_eq!(e.meta.country.as_deref(), Some("TW"));
        assert!(
            !serde_json::to_string(&e.meta)
                .unwrap()
                .contains("203.0.113")
        );
    }

    #[test]
    fn rate_limit_errors_are_reported() {
        let r: Response = serde_json::from_str(r#"{"error":true,"reason":"RateLimited"}"#).unwrap();
        assert!(
            estimate_from_response(r)
                .unwrap_err()
                .to_string()
                .contains("RateLimited")
        );
    }

    #[test]
    fn missing_coordinates_are_an_error() {
        let r: Response = serde_json::from_str(r#"{"city":"Taipei"}"#).unwrap();
        assert!(estimate_from_response(r).is_err());
    }
}
