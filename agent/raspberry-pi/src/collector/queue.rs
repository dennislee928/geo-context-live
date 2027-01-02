//! Offline queue: observations waiting to be sent, one JSON object per line.
//!
//! New observations are appended; sending takes the oldest first in batches
//! of up to 50 (the server's limit). The queue keeps at most `capacity`
//! entries, dropping the oldest, which the server would reject after 14 days
//! anyway. Writes go to a temporary file renamed into place.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};

use crate::geolocation::Observation;

pub const BATCH_SIZE: usize = 50;

pub struct Queue {
    path: PathBuf,
    capacity: usize,
    items: Vec<Observation>,
}

impl Queue {
    pub fn open(path: &Path, capacity: usize) -> Result<Self> {
        let items = match fs::read_to_string(path) {
            Ok(text) => text
                .lines()
                .filter(|l| !l.trim().is_empty())
                // A corrupt line (e.g. a crash mid-write) is skipped rather than blocking the queue.
                .filter_map(|l| serde_json::from_str(l).ok())
                .collect(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(e).with_context(|| format!("reading {}", path.display())),
        };
        let mut q = Self {
            path: path.to_path_buf(),
            capacity,
            items,
        };
        q.trim();
        Ok(q)
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    pub fn push_all(&mut self, obs: impl IntoIterator<Item = Observation>) -> Result<()> {
        self.items.extend(obs);
        self.trim();
        self.save()
    }

    /// The oldest batch, without removing it.
    pub fn front_batch(&self) -> &[Observation] {
        &self.items[..self.items.len().min(BATCH_SIZE)]
    }

    /// Removes the oldest `n` entries (after they were sent or rejected).
    pub fn pop_front(&mut self, n: usize) -> Result<()> {
        self.items.drain(..n.min(self.items.len()));
        self.save()
    }

    fn trim(&mut self) {
        if self.items.len() > self.capacity {
            let excess = self.items.len() - self.capacity;
            tracing::warn!(
                dropped = excess,
                "offline queue full; dropping the oldest observations"
            );
            self.items.drain(..excess);
        }
    }

    fn save(&self) -> Result<()> {
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
        }
        let tmp = self.path.with_extension("jsonl.tmp");
        {
            let mut f =
                fs::File::create(&tmp).with_context(|| format!("writing {}", tmp.display()))?;
            for item in &self.items {
                serde_json::to_writer(&mut f, item)?;
                f.write_all(b"\n")?;
            }
            f.sync_all()?;
        }
        fs::rename(&tmp, &self.path)
            .with_context(|| format!("replacing {}", self.path.display()))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geolocation::ProviderMeta;

    fn obs(i: usize) -> Observation {
        Observation {
            observed_at: format!("2026-01-01T00:{:02}:00Z", i % 60),
            lat: 25.0,
            lon: 121.5,
            source: "ip:ip2location-lite".into(),
            accuracy_radius_m: None,
            meta: ProviderMeta::default(),
        }
    }

    #[test]
    fn persists_and_sends_oldest_first_in_batches() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("q.jsonl");
        let mut q = Queue::open(&path, 1000).unwrap();
        q.push_all((0..120).map(obs)).unwrap();

        let reopened = Queue::open(&path, 1000).unwrap();
        assert_eq!(reopened.len(), 120);
        assert_eq!(reopened.front_batch().len(), BATCH_SIZE);
        assert_eq!(reopened.front_batch()[0], obs(0));

        q.pop_front(BATCH_SIZE).unwrap();
        assert_eq!(Queue::open(&path, 1000).unwrap().front_batch()[0], obs(50));
    }

    #[test]
    fn drops_the_oldest_beyond_capacity() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("q.jsonl");
        let mut q = Queue::open(&path, 10).unwrap();
        q.push_all((0..15).map(obs)).unwrap();
        assert_eq!(q.len(), 10);
        assert_eq!(q.front_batch()[0], obs(5));
    }

    #[test]
    fn skips_corrupt_lines() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("q.jsonl");
        let good = serde_json::to_string(&obs(1)).unwrap();
        fs::write(&path, format!("{good}\n{{\"truncated\n")).unwrap();
        assert_eq!(Queue::open(&path, 10).unwrap().len(), 1);
    }
}
