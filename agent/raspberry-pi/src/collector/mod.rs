//! One reporting cycle: discover the public IP, ask each provider for an
//! estimate, queue the observations, then send the queue (oldest first).

pub mod queue;
pub mod status;

use std::time::Duration;

use anyhow::{Context, Result};
use chrono::{SecondsFormat, Utc};
use serde::Serialize;

use crate::authentication::DeviceKey;
use crate::config::Config;
use crate::geolocation::{
    Observation, Provider, ip2location::Ip2Location, maxmind::MaxMind, public_ip,
};
use queue::Queue;
use status::DeviceStatus;

const FUNCTION_NAME: &str = "ingest-location";
const QUEUE_CAPACITY: usize = 1000;

pub struct Agent {
    config: Config,
    key: DeviceKey,
    client: reqwest::Client,
    providers: Vec<Provider>,
}

#[derive(Serialize)]
struct IngestBody<'a> {
    observations: &'a [Observation],
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<&'a DeviceStatus>,
}

/// What happened to one batch.
#[derive(Debug, PartialEq, Eq)]
pub enum SendOutcome {
    /// Stored (or already stored): remove from the queue.
    Accepted,
    /// The server rejected the data itself (400): remove, retrying cannot help.
    Rejected,
    /// Network error, 401, 5xx...: keep and retry next cycle.
    Retry,
}

pub fn classify(status: u16) -> SendOutcome {
    match status {
        200..=299 => SendOutcome::Accepted,
        400 | 413 => SendOutcome::Rejected,
        _ => SendOutcome::Retry,
    }
}

#[derive(Debug, Default)]
pub struct CycleReport {
    pub estimates: usize,
    pub sent: usize,
    pub rejected: usize,
    pub queued: usize,
}

impl Agent {
    pub fn new(config: Config) -> Result<Self> {
        let key = DeviceKey::load(&config.key_path)?;
        let client = reqwest::Client::builder()
            .user_agent(concat!("geocontext-agent/", env!("CARGO_PKG_VERSION")))
            .timeout(Duration::from_secs(20))
            .build()
            .context("building HTTP client")?;
        let mut providers = Vec::new();
        if let Some(m) = &config.maxmind {
            providers.push(Provider::MaxMind(MaxMind::new(m.database_path.clone())));
        }
        if let Some(i) = &config.ip2location {
            providers.push(Provider::Ip2Location(Ip2Location::new(
                i.database_path.clone(),
            )));
        }
        Ok(Self {
            config,
            key,
            client,
            providers,
        })
    }

    pub fn public_key_hex(&self) -> String {
        self.key.public_key_hex()
    }

    pub fn interval(&self) -> Duration {
        Duration::from_secs(self.config.interval_s)
    }

    pub async fn run_cycle(&self) -> Result<CycleReport> {
        let observed_at = Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true);
        let mut report = CycleReport::default();
        let mut fresh = Vec::new();

        match public_ip::discover(&self.client, &self.config.public_ip_services).await {
            Ok(ip) => {
                for provider in &self.providers {
                    match provider.locate(ip) {
                        Ok(estimate) => {
                            fresh.push(estimate.into_observation(provider.source(), &observed_at))
                        }
                        Err(e) => {
                            tracing::warn!(source = provider.source(), error = %e, "provider failed")
                        }
                    }
                }
            }
            Err(e) => tracing::warn!(error = %e, "public IP discovery failed"),
        }
        report.estimates = fresh.len();

        let mut queue = Queue::open(&self.config.queue_path, QUEUE_CAPACITY)?;
        queue.push_all(fresh)?;

        // Device status rides along with the first batch only.
        let status = status::read(&observed_at, queue.len());
        let mut status = Some(&status);
        while !queue.is_empty() {
            let batch = queue.front_batch();
            let n = batch.len();
            match self.send(batch, status).await {
                Ok(SendOutcome::Accepted) => {
                    report.sent += n;
                    queue.pop_front(n)?;
                }
                Ok(SendOutcome::Rejected) => {
                    report.rejected += n;
                    queue.pop_front(n)?;
                }
                Ok(SendOutcome::Retry) => break,
                Err(e) => {
                    tracing::warn!(error = %e, "sending failed; will retry next cycle");
                    break;
                }
            }
            status = None;
        }
        report.queued = queue.len();
        Ok(report)
    }

    async fn send(
        &self,
        observations: &[Observation],
        status: Option<&DeviceStatus>,
    ) -> Result<SendOutcome> {
        let body = serde_json::to_vec(&IngestBody {
            observations,
            status,
        })?;
        let signed = self
            .key
            .sign_request("POST", FUNCTION_NAME, &body, Utc::now().timestamp())?;
        let res = self
            .client
            .post(self.config.ingest_url())
            .header("content-type", "application/json")
            .header("x-device-key", self.key.public_key_hex())
            .header("x-timestamp", signed.timestamp)
            .header("x-nonce", signed.nonce)
            .header("x-signature", signed.signature)
            .body(body)
            .send()
            .await?;
        let code = res.status().as_u16();
        let outcome = classify(code);
        let text = res.text().await.unwrap_or_default();
        match outcome {
            SendOutcome::Accepted => {
                tracing::info!(status = code, response = %truncate(&text), "batch stored")
            }
            SendOutcome::Rejected => {
                tracing::error!(status = code, response = %truncate(&text), "batch rejected by the server; dropped")
            }
            SendOutcome::Retry => {
                tracing::warn!(status = code, response = %truncate(&text), "server not accepting; will retry")
            }
        }
        Ok(outcome)
    }
}

fn truncate(s: &str) -> &str {
    let end = s.char_indices().nth(300).map_or(s.len(), |(i, _)| i);
    &s[..end]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn response_codes_map_to_queue_actions() {
        assert_eq!(classify(200), SendOutcome::Accepted);
        assert_eq!(classify(400), SendOutcome::Rejected);
        assert_eq!(classify(413), SendOutcome::Rejected);
        // 409 cannot be a genuine replay (every attempt has a new nonce): retry.
        assert_eq!(classify(409), SendOutcome::Retry);
        assert_eq!(classify(401), SendOutcome::Retry);
        assert_eq!(classify(502), SendOutcome::Retry);
    }

    #[test]
    fn ingest_body_matches_the_server_schema() {
        let obs = vec![Observation {
            observed_at: "2026-01-01T00:00:00Z".into(),
            lat: 25.0,
            lon: 121.5,
            source: "ip:maxmind-geolite2".into(),
            accuracy_radius_m: Some(5000.0),
            meta: Default::default(),
        }];
        let json = serde_json::to_value(IngestBody {
            observations: &obs,
            status: None,
        })
        .unwrap();
        assert_eq!(
            json.as_object().unwrap().keys().collect::<Vec<_>>(),
            vec!["observations"]
        );
        assert_eq!(json["observations"][0]["source"], "ip:maxmind-geolite2");
    }
}
