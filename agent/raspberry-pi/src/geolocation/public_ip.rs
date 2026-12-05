//! Public IP discovery via two independent echo services.
//!
//! If both answer they must agree; if only one answers its answer is used.
//! The address is returned to the caller only, never logged.

use std::net::IpAddr;

use anyhow::{Result, bail};

pub async fn discover(client: &reqwest::Client, services: &[String]) -> Result<IpAddr> {
    let mut answers = Vec::new();
    for url in services {
        match fetch(client, url).await {
            Ok(ip) => answers.push(ip),
            Err(e) => tracing::warn!(service = %url, error = %e, "public IP service failed"),
        }
    }
    decide(&answers)
}

async fn fetch(client: &reqwest::Client, url: &str) -> Result<IpAddr> {
    let text = client
        .get(url)
        .send()
        .await?
        .error_for_status()?
        .text()
        .await?;
    parse(&text)
}

pub(crate) fn parse(text: &str) -> Result<IpAddr> {
    let ip: IpAddr = text
        .trim()
        .parse()
        .map_err(|_| anyhow::anyhow!("response is not an IP address"))?;
    if !is_public(&ip) {
        bail!("service returned a non-public address");
    }
    Ok(ip)
}

pub(crate) fn decide(answers: &[IpAddr]) -> Result<IpAddr> {
    match answers {
        [] => bail!("no public IP service answered"),
        [one] => Ok(*one),
        [first, rest @ ..] => {
            if rest.iter().all(|ip| ip == first) {
                Ok(*first)
            } else {
                bail!("public IP services disagree; skipping this cycle")
            }
        }
    }
}

fn is_public(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.octets()[0] == 100 && (v4.octets()[1] & 0xc0) == 64) // 100.64.0.0/10 CGNAT
        }
        IpAddr::V6(v6) => {
            !(v6.is_loopback() || v6.is_unspecified() || (v6.segments()[0] & 0xfe00) == 0xfc00)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_public_addresses_only() {
        assert!(parse("8.8.8.8\n").is_ok());
        assert!(parse("2001:4860:4860::8888").is_ok());
        assert!(parse("192.168.1.10").is_err());
        assert!(parse("100.70.1.2").is_err());
        assert!(parse("<html>").is_err());
    }

    #[test]
    fn decides_on_agreement() {
        let a: IpAddr = "8.8.8.8".parse().unwrap();
        let b: IpAddr = "1.1.1.1".parse().unwrap();
        assert_eq!(decide(&[a]).unwrap(), a);
        assert_eq!(decide(&[a, a]).unwrap(), a);
        assert!(decide(&[a, b]).is_err());
        assert!(decide(&[]).is_err());
    }
}
