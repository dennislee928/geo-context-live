//! deploy/ip2location-update.sh with a fake `curl`: a good download replaces
//! the file, every kind of bad one keeps it, and the token is never printed.

#[path = "../src/geolocation/ip2location/fixture.rs"]
mod fixture;

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::{Command, Output};

const TOKEN: &str = "SECRETTOKEN123";

/// Runs the script. The fake curl serves `response` (with `exit` as its status)
/// and records its arguments and standard input.
fn run(root: &Path, response: &[u8], exit: i32) -> Output {
    let bin = root.join("bin");
    fs::create_dir_all(&bin).unwrap();
    fs::write(root.join("response"), response).unwrap();
    let curl = format!(
        "#!/bin/sh\necho \"$@\" > '{r}/args'\ncat > '{r}/stdin'\n\
         while [ $# -gt 0 ]; do [ \"$1\" = -o ] && out=$2; shift; done\n\
         cp '{r}/response' \"$out\"\nprintf 200\n\
         echo 'curl: error near token={TOKEN}' >&2\nexit {exit}\n",
        r = root.display()
    );
    fs::write(bin.join("curl"), curl).unwrap();
    fs::set_permissions(bin.join("curl"), fs::Permissions::from_mode(0o755)).unwrap();
    let path = format!("{}:{}", bin.display(), std::env::var("PATH").unwrap());
    Command::new("sh")
        .arg(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/deploy/ip2location-update.sh"
        ))
        .env("PATH", path)
        .env("IP2LOCATION_TOKEN", TOKEN)
        .env("IP2LOCATION_DIR", root.join("db"))
        .env("IP2LOCATION_MIN_ROWS", "3")
        .env("AGENT_BIN", env!("CARGO_BIN_EXE_geocontext-agent"))
        .output()
        .unwrap()
}

/// A zip as the site serves it, made with the system `zip`.
fn zipped(root: &Path, bin: &[u8]) -> Vec<u8> {
    let dir = root.join("zip");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("IP2LOCATION-LITE-DB11.BIN"), bin).unwrap();
    fs::write(dir.join("LICENSE_LITE.TXT"), "CC BY-SA 4.0").unwrap();
    let status = Command::new("zip")
        .current_dir(&dir)
        .args([
            "-q",
            "db.zip",
            "IP2LOCATION-LITE-DB11.BIN",
            "LICENSE_LITE.TXT",
        ])
        .status()
        .unwrap();
    assert!(status.success());
    fs::read(dir.join("db.zip")).unwrap()
}

#[test]
fn replaces_the_file_only_with_a_good_download() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let dest = root.join("db/IP2LOCATION-LITE-DB11.BIN");

    let current = fixture::database(27);
    let good = zipped(root, &current);
    let out = run(root, &good, 0);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(fs::read(&dest).unwrap(), current);
    assert_eq!(
        fs::metadata(&dest).unwrap().permissions().mode() & 0o777,
        0o644
    );
    assert!(root.join("db/LICENSE").exists());
    // The token reaches curl on standard input only.
    assert!(
        fs::read_to_string(root.join("stdin"))
            .unwrap()
            .contains(TOKEN)
    );
    assert!(
        !fs::read_to_string(root.join("args"))
            .unwrap()
            .contains(TOKEN)
    );

    let older = zipped(root, &fixture::database(26));
    let not_a_database = zipped(root, b"not a database");
    let bad: [(&[u8], i32, &str); 6] = [
        (&good, 22, "curl exit 22"),
        (b"NO PERMISSION", 0, "refused"),
        (
            b"THIS FILE CAN ONLY BE DOWNLOADED 5 TIMES PER HOUR",
            0,
            "limit",
        ),
        (&good[..good.len() / 2], 0, "not a valid zip"),
        (&not_a_database, 0, "did not pass"),
        (&older, 0, "older"),
    ];
    for (response, exit, message) in bad {
        let out = run(root, response, exit);
        let text = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        assert!(!out.status.success(), "{message}");
        assert!(text.contains(message), "{message}: {text}");
        assert!(!text.contains(TOKEN), "{text}");
        assert_eq!(fs::read(&dest).unwrap(), current, "{message}");
        // No temporary files left behind.
        assert_eq!(fs::read_dir(root.join("db")).unwrap().count(), 2);
    }
}
