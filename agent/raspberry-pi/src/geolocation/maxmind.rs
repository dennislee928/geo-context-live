//! MaxMind GeoLite2-City lookups from a local database file, kept current by
//! `geoipupdate`. No network request: the IP never leaves the device here.

use std::net::IpAddr;
use std::path::PathBuf;

use anyhow::{Context, Result, bail};
use maxminddb::{Reader, geoip2};

use super::{Estimate, ProviderMeta, clip, country_code, valid_coordinates};

pub struct MaxMind {
    path: PathBuf,
}

impl MaxMind {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn locate(&self, ip: IpAddr) -> Result<Estimate> {
        // Reopened every cycle so a database updated by geoipupdate is picked up.
        // SAFETY: geoipupdate replaces the file atomically (write, then rename),
        // so the mapped file is never modified in place while it is mapped.
        let reader = unsafe { Reader::open_mmap(&self.path) }
            .with_context(|| format!("opening {}", self.path.display()))?;
        let version = format!("GeoLite2-City build {}", reader.metadata().build_epoch);
        let city: geoip2::City = reader
            .lookup(ip)
            .context("GeoLite2 lookup")?
            .decode()
            .context("decoding GeoLite2 record")?
            .context("address not found in GeoLite2")?;
        estimate_from_record(&city, version)
    }
}

pub(crate) fn estimate_from_record(city: &geoip2::City, version: String) -> Result<Estimate> {
    let (Some(lat), Some(lon)) = (city.location.latitude, city.location.longitude) else {
        bail!("GeoLite2 record has no coordinates");
    };
    if !valid_coordinates(lat, lon) {
        bail!("GeoLite2 returned invalid coordinates");
    }
    Ok(Estimate {
        lat,
        lon,
        // GeoLite2 reports the radius in kilometres.
        accuracy_radius_m: city
            .location
            .accuracy_radius
            .map(|km| f64::from(km) * 1000.0),
        meta: ProviderMeta {
            city: city.city.names.english.map(clip),
            region: city
                .subdivisions
                .first()
                .and_then(|s| s.names.english)
                .map(clip),
            country: country_code(city.country.iso_code),
            asn: None,
            org: None,
            provider_version: Some(clip(&version)),
        },
    })
}
