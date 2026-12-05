//! Device identity and request signing.
//!
//! The device key is an Ed25519 key whose 32-byte secret seed is generated on
//! the Pi and never leaves it. The server stores only the public key.
//!
//! Every request carries `X-Device-Key` (the public key, hex), `X-Timestamp`,
//! `X-Nonce` and `X-Signature`, where the signature covers
//! `METHOD \n FUNCTION \n TIMESTAMP \n NONCE \n hex(SHA-256(body))`
//! (see `supabase/functions/_shared/auth.ts`).

use std::fs;
use std::io::Write;
use std::path::Path;

use anyhow::{Context, Result, bail};
use base64::Engine;
use ed25519_dalek::{Signer, SigningKey};
use sha2::{Digest, Sha256};

pub struct DeviceKey {
    signing: SigningKey,
}

/// Headers that authenticate one request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignedHeaders {
    pub timestamp: String,
    pub nonce: String,
    pub signature: String,
}

pub fn canonical_string(
    method: &str,
    function: &str,
    timestamp: &str,
    nonce: &str,
    body: &[u8],
) -> String {
    let body_hash = hex::encode(Sha256::digest(body));
    format!(
        "{}\n{}\n{}\n{}\n{}",
        method.to_uppercase(),
        function,
        timestamp,
        nonce,
        body_hash
    )
}

impl DeviceKey {
    pub fn from_seed(seed: [u8; 32]) -> Self {
        Self {
            signing: SigningKey::from_bytes(&seed),
        }
    }

    /// Generates a new key and writes its seed (hex) to `path` with mode 0600.
    /// Refuses to overwrite an existing key.
    pub fn generate(path: &Path) -> Result<Self> {
        if path.exists() {
            bail!(
                "{} already exists; refusing to overwrite a device key",
                path.display()
            );
        }
        let mut seed = [0u8; 32];
        getrandom::fill(&mut seed)
            .map_err(|e| anyhow::anyhow!("random number generator failed: {e}"))?;
        write_secret(path, hex::encode(seed).as_bytes())?;
        Ok(Self::from_seed(seed))
    }

    pub fn load(path: &Path) -> Result<Self> {
        check_permissions(path)?;
        let text = fs::read_to_string(path)
            .with_context(|| format!("reading device key {}", path.display()))?;
        let bytes = hex::decode(text.trim()).context("device key must be 64 hex characters")?;
        let seed: [u8; 32] = bytes
            .try_into()
            .map_err(|_| anyhow::anyhow!("device key must be 32 bytes"))?;
        Ok(Self::from_seed(seed))
    }

    pub fn public_key_hex(&self) -> String {
        hex::encode(self.signing.verifying_key().to_bytes())
    }

    pub fn sign_message(&self, message: &str) -> String {
        base64::engine::general_purpose::STANDARD
            .encode(self.signing.sign(message.as_bytes()).to_bytes())
    }

    /// Signs a request body for `function` at `timestamp` (unix seconds) with a fresh random nonce.
    pub fn sign_request(
        &self,
        method: &str,
        function: &str,
        body: &[u8],
        timestamp: i64,
    ) -> Result<SignedHeaders> {
        let mut nonce = [0u8; 16];
        getrandom::fill(&mut nonce)
            .map_err(|e| anyhow::anyhow!("random number generator failed: {e}"))?;
        Ok(self.sign_request_with_nonce(method, function, body, timestamp, &hex::encode(nonce)))
    }

    pub fn sign_request_with_nonce(
        &self,
        method: &str,
        function: &str,
        body: &[u8],
        timestamp: i64,
        nonce: &str,
    ) -> SignedHeaders {
        let ts = timestamp.to_string();
        let canonical = canonical_string(method, function, &ts, nonce, body);
        SignedHeaders {
            timestamp: ts,
            nonce: nonce.to_string(),
            signature: self.sign_message(&canonical),
        }
    }
}

#[cfg(unix)]
fn write_secret(path: &Path, contents: &[u8]) -> Result<()> {
    use std::os::unix::fs::OpenOptionsExt;
    let mut f = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
        .with_context(|| format!("creating {}", path.display()))?;
    f.write_all(contents)?;
    f.write_all(b"\n")?;
    Ok(())
}

#[cfg(not(unix))]
fn write_secret(path: &Path, contents: &[u8]) -> Result<()> {
    let mut f = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    f.write_all(contents)?;
    Ok(())
}

#[cfg(unix)]
fn check_permissions(path: &Path) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let mode = fs::metadata(path)
        .with_context(|| format!("reading {}", path.display()))?
        .permissions()
        .mode();
    if mode & 0o077 != 0 {
        bail!(
            "{} is readable by group or others (mode {:o}); run: chmod 600 {}",
            path.display(),
            mode & 0o777,
            path.display()
        );
    }
    Ok(())
}

#[cfg(not(unix))]
fn check_permissions(_path: &Path) -> Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Shared with the Edge Functions' tests.
    const VECTOR: &str = include_str!("../../../../tests/vectors/ed25519-request.json");

    fn vector() -> serde_json::Value {
        serde_json::from_str(VECTOR).unwrap()
    }

    fn vector_key() -> DeviceKey {
        let seed: [u8; 32] = hex::decode(vector()["secret_seed_hex"].as_str().unwrap())
            .unwrap()
            .try_into()
            .unwrap();
        DeviceKey::from_seed(seed)
    }

    #[test]
    fn public_key_matches_vector() {
        assert_eq!(
            vector_key().public_key_hex(),
            vector()["public_key_hex"].as_str().unwrap()
        );
    }

    #[test]
    fn canonical_string_matches_vector() {
        let v = vector();
        let canonical = canonical_string(
            v["method"].as_str().unwrap(),
            v["function"].as_str().unwrap(),
            v["timestamp"].as_str().unwrap(),
            v["nonce"].as_str().unwrap(),
            v["body"].as_str().unwrap().as_bytes(),
        );
        assert_eq!(canonical, v["canonical"].as_str().unwrap());
    }

    #[test]
    fn signature_matches_vector() {
        // Ed25519 is deterministic: the same key and message give the same signature
        // as Node's crypto, which the Deno verifier is tested against.
        let v = vector();
        let headers = vector_key().sign_request_with_nonce(
            "POST",
            "ingest-location",
            v["body"].as_str().unwrap().as_bytes(),
            v["timestamp"].as_str().unwrap().parse().unwrap(),
            v["nonce"].as_str().unwrap(),
        );
        assert_eq!(headers.signature, v["signature_base64"].as_str().unwrap());
    }

    #[test]
    fn fresh_nonces_differ() {
        let key = vector_key();
        let a = key
            .sign_request("POST", "ingest-location", b"{}", 1)
            .unwrap();
        let b = key
            .sign_request("POST", "ingest-location", b"{}", 1)
            .unwrap();
        assert_ne!(a.nonce, b.nonce);
        assert_eq!(a.nonce.len(), 32);
    }

    #[test]
    fn generate_writes_a_private_key_and_refuses_to_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("device.key");
        let key = DeviceKey::generate(&path).unwrap();
        assert_eq!(
            DeviceKey::load(&path).unwrap().public_key_hex(),
            key.public_key_hex()
        );
        assert!(DeviceKey::generate(&path).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn loading_a_world_readable_key_fails() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("device.key");
        DeviceKey::generate(&path).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(DeviceKey::load(&path).is_err());
    }
}
