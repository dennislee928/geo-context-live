//! Device health from /proc and /sys (Linux). Missing readings are omitted.

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DeviceStatus {
    pub observed_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uptime_s: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu_temp_c: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub load1: Option<f64>,
    pub queue_depth: u64,
    pub agent_version: String,
}

pub fn read(observed_at: &str, queue_depth: usize) -> DeviceStatus {
    DeviceStatus {
        observed_at: observed_at.to_string(),
        uptime_s: std::fs::read_to_string("/proc/uptime")
            .ok()
            .and_then(|s| parse_uptime(&s)),
        cpu_temp_c: std::fs::read_to_string("/sys/class/thermal/thermal_zone0/temp")
            .ok()
            .and_then(|s| parse_temp(&s)),
        load1: std::fs::read_to_string("/proc/loadavg")
            .ok()
            .and_then(|s| parse_load(&s)),
        queue_depth: queue_depth as u64,
        agent_version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

fn parse_uptime(s: &str) -> Option<u64> {
    s.split_whitespace()
        .next()?
        .parse::<f64>()
        .ok()
        .map(|v| v as u64)
}

/// Millidegrees Celsius -> degrees, rounded to 0.1.
fn parse_temp(s: &str) -> Option<f64> {
    let milli: f64 = s.trim().parse().ok()?;
    let c = (milli / 100.0).round() / 10.0;
    (-50.0..=150.0).contains(&c).then_some(c)
}

fn parse_load(s: &str) -> Option<f64> {
    s.split_whitespace().next()?.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_proc_and_sys_formats() {
        assert_eq!(parse_uptime("350735.47 234388.90\n"), Some(350735));
        assert_eq!(parse_temp("48312\n"), Some(48.3));
        assert_eq!(parse_temp("999999"), None);
        assert_eq!(parse_load("0.20 0.18 0.12 1/80 11206\n"), Some(0.2));
        assert_eq!(parse_load(""), None);
    }
}
