//! IP2Location LITE DB11 lookups from a local BIN file, kept current by
//! `ip2location-update.sh`. No network request: the IP never leaves the device
//! here. The file gives no uncertainty, so the accuracy radius is left empty.
//!
//! Layout as read by IP2Location's own libraries
//! (github.com/ip2location/IP2Location-C-Library, IP2Location-Python). All
//! numbers are little-endian. Header: type (offset 0), columns (1), date
//! (2..5), IPv4 rows (5) and table address (9), IPv6 rows (13) and address
//! (17), IPv4 and IPv6 index addresses (21, 25), product code (29). Table and
//! index addresses count from 1; string pointers from 0. A row is the first
//! address of a range (4 or 16 bytes) and then one 4-byte column per field.
//! DB11 columns: country 2, region 3, city 4, latitude 5, longitude 6.
//!
//! The file is read in small pieces instead of being loaded or mapped: it is
//! larger than the service's memory limit.

use std::fs::File;
use std::net::IpAddr;
use std::os::unix::fs::FileExt;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail, ensure};

use super::{Estimate, ProviderMeta, clip, country_code, valid_coordinates};

const DB_TYPE: u8 = 11;
const COLUMNS: u8 = 8;
/// 65,536 index entries of two row numbers each.
const INDEX_BYTES: u64 = 65_536 * 8;

pub struct Ip2Location {
    path: PathBuf,
}

impl Ip2Location {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn locate(&self, ip: IpAddr) -> Result<Estimate> {
        // Reopened every cycle so an updated file is picked up.
        Database::open(&self.path)?.lookup(ip)
    }
}

/// One of the two address tables.
#[derive(Clone, Copy)]
struct Table {
    rows: u32,
    /// 0-based file offsets.
    start: u64,
    index: Option<u64>,
    /// Bytes of the address that starts each row: 4 or 16.
    width: u64,
}

impl Table {
    fn stride(&self) -> u64 {
        self.width + u64::from(COLUMNS - 1) * 4
    }
}

struct Database {
    file: File,
    len: u64,
    date: String,
    v4: Table,
    v6: Table,
}

/// What `check` learnt about a file.
#[derive(Debug)]
pub struct Summary {
    /// Build date, `YYYY-MM-DD`.
    pub date: String,
    pub ipv4_rows: u32,
}

/// Sanity check for a downloaded file, before it replaces the current one:
/// right product and type, tables inside the file, enough rows, and a spread of
/// rows that decode to valid values and that the index leads to.
pub fn check(path: &Path, min_rows: u32) -> Result<Summary> {
    let db = Database::open(path)?;
    ensure!(
        db.v4.rows >= min_rows,
        "only {} IPv4 rows; expected at least {min_rows}",
        db.v4.rows
    );
    for table in [db.v4, db.v6] {
        if table.rows == 0 {
            continue;
        }
        let step = (table.rows / 64).max(1);
        for row in (0..table.rows).step_by(step as usize) {
            db.record(table, row)
                .with_context(|| format!("row {row} does not decode"))?;
            let (low, high) = db.bounds(table, db.range_start(table, row)?)?;
            ensure!(
                (low..=high).contains(&row),
                "the index does not lead to row {row}"
            );
        }
    }
    Ok(Summary {
        date: db.date,
        ipv4_rows: db.v4.rows,
    })
}

impl Database {
    fn open(path: &Path) -> Result<Self> {
        let file = File::open(path).with_context(|| format!("opening {}", path.display()))?;
        let len = file.metadata()?.len();
        let mut h = [0u8; 32];
        file.read_exact_at(&mut h, 0)
            .context("IP2Location file is too short")?;
        let u32_at = |at: usize| u32::from_le_bytes([h[at], h[at + 1], h[at + 2], h[at + 3]]);
        ensure!(
            h[29] == 1,
            "not an IP2Location BIN file (product code {})",
            h[29]
        );
        ensure!(
            h[0] == DB_TYPE && h[1] == COLUMNS,
            "expected an IP2Location DB11 file, found DB{} with {} columns",
            h[0],
            h[1]
        );
        let table = |rows_at: usize, index_at: usize, width: u64| -> Result<Table> {
            let rows = u32_at(rows_at);
            let address = u64::from(u32_at(rows_at + 4));
            let index = u64::from(u32_at(index_at));
            let t = Table {
                rows,
                start: address.saturating_sub(1),
                index: (index > 0).then(|| index - 1),
                width,
            };
            if rows > 0 {
                ensure!(address > 0, "IP2Location table has no address");
                ensure!(
                    t.start + u64::from(rows) * t.stride() <= len,
                    "IP2Location file is truncated"
                );
                ensure!(
                    t.index.is_none_or(|i| i + INDEX_BYTES <= len),
                    "IP2Location file is truncated"
                );
            }
            Ok(t)
        };
        let v4 = table(5, 21, 4)?;
        let v6 = table(13, 25, 16)?;
        ensure!(v4.rows > 0, "IP2Location file has no IPv4 rows");
        Ok(Self {
            date: format!("20{:02}-{:02}-{:02}", h[2], h[3], h[4]),
            file,
            len,
            v4,
            v6,
        })
    }

    fn read<const N: usize>(&self, at: u64) -> Result<[u8; N]> {
        let mut b = [0u8; N];
        self.file
            .read_exact_at(&mut b, at)
            .context("IP2Location file is truncated or corrupt")?;
        Ok(b)
    }

    fn u32(&self, at: u64) -> Result<u32> {
        Ok(u32::from_le_bytes(self.read(at)?))
    }

    /// The first address of a row.
    fn range_start(&self, table: Table, row: u32) -> Result<u128> {
        let at = table.start + u64::from(row) * table.stride();
        Ok(if table.width == 4 {
            u128::from(self.u32(at)?)
        } else {
            u128::from_le_bytes(self.read(at)?)
        })
    }

    /// A length byte followed by that many Latin-1 bytes.
    fn string(&self, at: u64) -> Result<String> {
        let [n] = self.read::<1>(at)?;
        ensure!(
            at + 1 + u64::from(n) <= self.len,
            "IP2Location file is truncated or corrupt"
        );
        let mut b = vec![0u8; usize::from(n)];
        self.file.read_exact_at(&mut b, at + 1)?;
        Ok(b.into_iter().map(char::from).collect())
    }

    /// None for a range the database has no location for.
    fn record(&self, table: Table, row: u32) -> Result<Option<Estimate>> {
        let fields = table.start + u64::from(row) * table.stride() + table.width;
        // Column numbers as above; column 2 is the first after the address.
        let column = |c: u64| fields + (c - 2) * 4;
        let text = |c: u64| -> Result<Option<String>> {
            let s = self.string(u64::from(self.u32(column(c))?))?;
            Ok((!s.is_empty() && s != "-").then(|| clip(&s)))
        };
        let Some(country) = text(2)? else {
            return Ok(None);
        };
        let lat = f64::from(f32::from_le_bytes(self.read(column(5))?));
        let lon = f64::from(f32::from_le_bytes(self.read(column(6))?));
        ensure!(
            valid_coordinates(lat, lon),
            "IP2Location row has invalid coordinates"
        );
        Ok(Some(Estimate {
            lat,
            lon,
            accuracy_radius_m: None,
            meta: ProviderMeta {
                city: text(4)?,
                region: text(3)?,
                country: country_code(Some(&country)),
                asn: None,
                org: None,
                provider_version: Some(format!("IP2Location LITE DB11 {}", self.date)),
            },
        }))
    }

    /// The rows to search for an address: its 16-bit prefix's entry in the
    /// index, or the whole table when there is no index.
    fn bounds(&self, table: Table, number: u128) -> Result<(u32, u32)> {
        let Some(index) = table.index else {
            return Ok((0, table.rows));
        };
        let at = index + (number >> (table.width * 8 - 16)) as u64 * 8;
        Ok((self.u32(at)?, self.u32(at + 4)?.min(table.rows)))
    }

    /// Errors never name the address.
    fn lookup(&self, ip: IpAddr) -> Result<Estimate> {
        // 6to4 and Teredo addresses carry an IPv4 address, which is what
        // IP2Location's libraries look up.
        let (table, number) = match ip.to_canonical() {
            IpAddr::V4(a) => (self.v4, u128::from(u32::from(a))),
            IpAddr::V6(a) => match (a.segments(), u128::from(a)) {
                ([0x2002, ..], n) => (self.v4, u128::from((n >> 80) as u32)),
                ([0x2001, 0, ..], n) => (self.v4, u128::from(!(n as u32))),
                (_, n) => (self.v6, n),
            },
        };
        if table.rows == 0 {
            bail!("this IP2Location file has no table for the address family");
        }
        // The highest address belongs to the last range.
        let max = if table.width == 4 {
            u128::from(u32::MAX)
        } else {
            u128::MAX
        };
        let number = number.min(max - 1);
        let (mut low, mut high) = self.bounds(table, number)?;
        while low <= high {
            let mid = low + (high - low) / 2;
            if number < self.range_start(table, mid)? {
                if mid == 0 {
                    break;
                }
                high = mid - 1;
            } else if number >= self.range_start(table, mid + 1)? {
                low = mid + 1;
            } else {
                return self
                    .record(table, mid)?
                    .context("address not found in IP2Location");
            }
        }
        bail!("address not found in IP2Location")
    }
}

#[cfg(test)]
pub(crate) mod fixture;

#[cfg(test)]
mod tests {
    use std::net::{Ipv4Addr, Ipv6Addr};

    use super::*;

    fn write(bytes: &[u8]) -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.bin");
        std::fs::write(&path, bytes).unwrap();
        (dir, path)
    }

    #[test]
    fn finds_ipv4_ipv6_and_mapped_addresses() {
        let (_dir, path) = write(&fixture::database(27));
        let db = Ip2Location::new(path);

        // 203.0.113.0/24 (TEST-NET-3), first and last address.
        for last in [0, 255] {
            let e = db.locate(Ipv4Addr::new(203, 0, 113, last).into()).unwrap();
            assert_eq!((e.lat, e.lon), (1.5, 2.5));
            assert_eq!(e.accuracy_radius_m, None);
            assert_eq!(e.meta.city.as_deref(), Some("Synthville"));
            assert_eq!(e.meta.region.as_deref(), Some("Test Region"));
            assert_eq!(e.meta.country.as_deref(), Some("ZZ"));
            assert_eq!(
                e.meta.provider_version.as_deref(),
                Some("IP2Location LITE DB11 2027-01-01")
            );
        }
        let mapped = Ipv4Addr::new(203, 0, 113, 9).to_ipv6_mapped();
        assert_eq!(db.locate(mapped.into()).unwrap().lat, 1.5);
        // 6to4 and Teredo forms of 203.0.113.9.
        let six_to_four = Ipv6Addr::new(0x2002, 0xcb00, 0x7109, 0, 0, 0, 0, 1);
        let teredo = Ipv6Addr::new(0x2001, 0, 0, 0, 0, 0, !0xcb00, !0x7109);
        for a in [six_to_four, teredo] {
            assert_eq!(db.locate(a.into()).unwrap().lat, 1.5);
        }
        // 2001:db8::/32 (documentation).
        let v6 = Ipv6Addr::new(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1);
        assert_eq!(db.locate(v6.into()).unwrap().lat, -3.5);
    }

    #[test]
    fn ranges_without_a_location_are_not_reported_as_zero_zero() {
        let (_dir, path) = write(&fixture::database(27));
        let db = Ip2Location::new(path);
        for ip in [
            Ipv4Addr::UNSPECIFIED,
            Ipv4Addr::new(192, 0, 2, 1),
            Ipv4Addr::new(203, 0, 114, 0),
            Ipv4Addr::BROADCAST,
        ] {
            let e = db.locate(ip.into()).unwrap_err().to_string();
            assert_eq!(e, "address not found in IP2Location");
        }
    }

    #[test]
    fn check_accepts_a_good_file_and_rejects_bad_ones() {
        let good = fixture::database(27);
        let (_dir, path) = write(&good);
        let s = check(&path, 3).unwrap();
        assert_eq!((s.date.as_str(), s.ipv4_rows), ("2027-01-01", 3));
        assert!(check(&path, 100_000).is_err(), "too few rows");

        // Every lookup would come back empty.
        for (at, table) in [(21, "IPv4"), (25, "IPv6")] {
            let mut no_index = good.clone();
            let index = u32::from_le_bytes(no_index[at..at + 4].try_into().unwrap()) as usize - 1;
            no_index[index..index + INDEX_BYTES as usize].fill(0);
            let (_dir, path) = write(&no_index);
            let e = format!("{:#}", check(&path, 3).unwrap_err());
            assert!(e.contains("index"), "{table}: {e}");
        }

        let mut other_type = good.clone();
        other_type[0] = 5;
        for bad in [
            &good[..good.len() / 2],
            &good[..10],
            b"NO PERMISSION".as_slice(),
            &other_type,
        ] {
            let (_dir, path) = write(bad);
            assert!(check(&path, 1).is_err());
        }
    }
}
