//! A tiny synthetic DB11 BIN file: documentation addresses, made-up places.
//! Also included by tests/update_script.rs.

const INDEX_BYTES: usize = 65_536 * 8;

/// One range: its first address and, unless unknown, a latitude and longitude.
type Range = (u128, Option<(f32, f32)>);

/// `year` is the two-digit build year; the date is `20<year>-01-01`.
pub fn database(year: u8) -> Vec<u8> {
    let v4: [Range; 3] = [
        (0, None),
        (0xCB00_7100, Some((1.5, 2.5))), // 203.0.113.0
        (0xCB00_7200, None),             // 203.0.114.0
    ];
    let v6: [Range; 3] = [
        (0, None),
        (0x2001_0db8 << 96, Some((-3.5, 4.5))),
        (0x2001_0db9 << 96, None),
    ];

    let mut out = vec![0u8; 64];
    // Strings: length byte, then bytes.
    let string = |out: &mut Vec<u8>, s: &str| -> u32 {
        let at = out.len() as u32;
        out.push(s.len() as u8);
        out.extend_from_slice(s.as_bytes());
        at
    };
    let unknown = string(&mut out, "-");
    let country = string(&mut out, "ZZ");
    let region = string(&mut out, "Test Region");
    let city = string(&mut out, "Synthville");

    // A table's rows plus the closing row, then its index. Addresses are 1-based.
    let table = |out: &mut Vec<u8>, rows: &[Range], width: usize| -> (u32, u32) {
        let start = out.len() as u32 + 1;
        let max = if width == 4 {
            u128::from(u32::MAX)
        } else {
            u128::MAX
        };
        for (from, place) in rows.iter().chain([&(max, None)]) {
            out.extend_from_slice(&from.to_le_bytes()[..width]);
            let (texts, lat, lon) = match place {
                Some((lat, lon)) => ([country, region, city], *lat, *lon),
                None => ([unknown; 3], 0.0, 0.0),
            };
            for t in texts {
                out.extend_from_slice(&t.to_le_bytes());
            }
            out.extend_from_slice(&lat.to_le_bytes());
            out.extend_from_slice(&lon.to_le_bytes());
            out.extend_from_slice(&unknown.to_le_bytes()); // zip code
            out.extend_from_slice(&unknown.to_le_bytes()); // time zone
        }
        let index = out.len() as u32 + 1;
        let shift = width * 8 - 16;
        out.reserve(INDEX_BYTES);
        let holding = |n: u128| rows.iter().rposition(|r| r.0 <= n).unwrap_or(0) as u32;
        for prefix in 0..65_536u128 {
            let first = prefix << shift;
            let last = first | ((1u128 << shift) - 1);
            out.extend_from_slice(&holding(first).to_le_bytes());
            out.extend_from_slice(&holding(last).to_le_bytes());
        }
        (start, index)
    };
    let (v4_start, v4_index) = table(&mut out, &v4, 4);
    let (v6_start, v6_index) = table(&mut out, &v6, 16);

    out[..5].copy_from_slice(&[11, 8, year, 1, 1]);
    for (at, value) in [
        (5, v4.len() as u32),
        (9, v4_start),
        (13, v6.len() as u32),
        (17, v6_start),
        (21, v4_index),
        (25, v6_index),
    ] {
        out[at..at + 4].copy_from_slice(&value.to_le_bytes());
    }
    out[29] = 1;
    let size = out.len() as u32;
    out[31..35].copy_from_slice(&size.to_le_bytes());
    out
}
