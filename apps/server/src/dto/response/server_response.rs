use amaterasu_macros::api_type;
use serde::Serialize;
use uuid::Uuid;

use crate::{db::entities::ServerIdentity, version::SERVER_VERSION};

/// What `GET /api/server` answers before anyone signs in: whether an address
/// is an Amaterasu Server, which one, and what version it runs.
#[api_type("response/server")]
#[derive(Debug, Serialize)]
pub struct ServerResponse {
    product: String,
    instance_id: Uuid,
    version: String,
}

impl From<&ServerIdentity> for ServerResponse {
    fn from(identity: &ServerIdentity) -> Self {
        Self {
            product: "amaterasu".to_owned(),
            instance_id: identity.instance_id,
            version: SERVER_VERSION.to_owned(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn says_amaterasu_with_the_instance_id_and_the_built_version_only() {
        let instance_id = Uuid::parse_str("7d1c6f0e-2b7a-4c39-9a51-3f0f2c1d9e88").unwrap();
        let identity = ServerIdentity::new(instance_id, b"s3cr3t-bytes".to_vec());

        let json = serde_json::to_value(ServerResponse::from(&identity)).unwrap();

        assert_eq!(
            json,
            json!({
                "product": "amaterasu",
                "instanceId": "7d1c6f0e-2b7a-4c39-9a51-3f0f2c1d9e88",
                "version": SERVER_VERSION,
            })
        );
    }
}
