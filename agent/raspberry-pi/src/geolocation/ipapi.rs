//! ipapi.co lookups over HTTPS. The free plan allows up to 100 lookups a day
//! (https://ipapi.co/pricing/), so this agent asks every 20 minutes by default
//! (72 a day) and waits after HTTP 429. The service reports no uncertainty, so
//! the accuracy radius is left empty rather than invented.

use std::net::IpAddr;
use std::time::Duration;

use anyhow::{Result, bail};
use reqwest::{StatusCode, header};
use serde::Deserialize;

use super::{Estimate, ProviderMeta, RateLimited, clip, country_code, valid_coordinates};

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
        // The URL contains the public IP, which must never reach the log, so it
        // is removed from request errors.
        let res = client
            .get(&url)
            .send()
            .await
            .map_err(reqwest::Error::without_url)?;
        let status = res.status();
        if status == StatusCode::TOO_MANY_REQUESTS {
            let retry_after = res
                .headers()
                .get(header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.trim().parse().ok())
                .map(Duration::from_secs);
            return Err(RateLimited { retry_after }.into());
        }
        if !status.is_success() {
            bail!("ipapi returned HTTP {status}");
        }
        estimate_from_response(res.json().await.map_err(reqwest::Error::without_url)?)
    }
}

pub(crate) fn estimate_from_response(r: Response) -> Result<Estimate> {
    if r.error {
        if r.reason.as_deref() == Some("RateLimited") {
            return Err(RateLimited { retry_after: None }.into());
        }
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
    use std::io::{Read, Write};
    use std::net::{Ipv4Addr, TcpListener};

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
        assert!(estimate_from_response(r).unwrap_err().is::<RateLimited>());
    }

    /// Answers one request on localhost with `response`, then looks up a
    /// placeholder address there.
    async fn locate_against(response: &'static str) -> anyhow::Error {
        let listener = TcpListener::bind("localhost:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0u8; 1024];
            let _ = stream.read(&mut request).unwrap();
            stream.write_all(response.as_bytes()).unwrap();
        });
        #[allow(deprecated)] // As in main.rs.
        let _ = rustls::crypto::ring::default_provider().install_default();
        let error = IpApi::new(format!("http://localhost:{port}"))
            .locate(&reqwest::Client::new(), Ipv4Addr::UNSPECIFIED.into())
            .await
            .unwrap_err();
        server.join().unwrap();
        error
    }

    #[tokio::test]
    async fn http_429_is_a_rate_limit() {
        let e = locate_against(
            "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 7200\r\ncontent-length: 0\r\n\r\n",
        )
        .await;
        let limit = e.downcast_ref::<RateLimited>().unwrap();
        assert_eq!(limit.retry_after, Some(Duration::from_secs(7200)));
    }

    #[tokio::test]
    async fn request_errors_do_not_name_the_url() {
        // A closed connection without a response.
        let e = locate_against("").await;
        let text = format!("{e:?}");
        assert!(!text.contains("json"), "{text}");
    }

    #[test]
    fn missing_coordinates_are_an_error() {
        let r: Response = serde_json::from_str(r#"{"city":"Taipei"}"#).unwrap();
        assert!(estimate_from_response(r).is_err());
    }
}
