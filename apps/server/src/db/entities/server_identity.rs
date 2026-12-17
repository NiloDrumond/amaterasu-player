use uuid::Uuid;

/// The lifelong identity of this **Server**: one row, created by a migration
/// and never regenerated. It is known by `instance_id` rather than by its
/// address, and it holds the secret media tokens are signed with.
pub struct ServerIdentity {
    pub instance_id: Uuid,
    media_token_secret: Vec<u8>,
}

impl ServerIdentity {
    pub fn new(instance_id: Uuid, media_token_secret: Vec<u8>) -> Self {
        Self {
            instance_id,
            media_token_secret,
        }
    }

    /// The key media tokens are signed with. Internal only: it must never
    /// reach a response or a log line.
    pub fn media_token_secret(&self) -> &[u8] {
        &self.media_token_secret
    }
}

impl std::fmt::Debug for ServerIdentity {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ServerIdentity")
            .field("instance_id", &self.instance_id)
            .field("media_token_secret", &"<redacted>")
            .finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hands_out_the_media_token_secret_internally() {
        let identity = ServerIdentity::new(Uuid::nil(), b"s3cr3t-bytes".to_vec());

        assert_eq!(identity.media_token_secret(), b"s3cr3t-bytes");
    }

    #[test]
    fn debug_output_never_contains_the_media_token_secret() {
        let identity = ServerIdentity::new(Uuid::nil(), b"s3cr3t-bytes".to_vec());

        let printed = format!("{identity:?}");

        assert!(printed.contains("00000000-0000-0000-0000-000000000000"));
        assert!(!printed.contains("s3cr3t"), "{printed}");
        assert!(
            !printed.contains(&format!("{:?}", b"s3cr3t-bytes")),
            "{printed}"
        );
    }
}
