use amaterasu_macros::api_type;
use chrono::{DateTime, Duration, Utc};
use garde::Validate;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::AppError;

/// How far ahead of the server clock a client's `playedAt` may be.
const MAX_PLAYED_AT_AHEAD: Duration = Duration::minutes(5);
/// How far behind the server clock a client's `playedAt` may be.
const MAX_PLAYED_AT_BEHIND: Duration = Duration::days(90);

#[api_type("request/track")]
#[derive(Serialize, Deserialize, Validate, Default)]
pub struct ScrobbleParams {
    #[garde(skip)]
    #[serde(default)]
    pub context_album_id: Option<Uuid>,
    #[garde(skip)]
    #[serde(default)]
    pub context_playlist_id: Option<Uuid>,
    /// Client-generated id for this play. A repeat for the same user is
    /// accepted and ignored, so a replayed scrobble counts once.
    #[garde(skip)]
    #[serde(default)]
    #[ts(optional)]
    pub client_play_id: Option<Uuid>,
    /// When the play happened. Absent means now, by the server's clock.
    #[garde(skip)]
    #[serde(default)]
    #[ts(optional)]
    pub played_at: Option<DateTime<Utc>>,
}

impl ScrobbleParams {
    /// Rejects a `playedAt` that a wrong device clock could have produced:
    /// more than 5 minutes ahead of `now` or more than 90 days behind it.
    pub fn check_played_at(&self, now: DateTime<Utc>) -> Result<(), AppError> {
        match self.played_at {
            Some(t) if t > now + MAX_PLAYED_AT_AHEAD => Err(AppError::BadRequest(
                "playedAt is too far in the future".into(),
            )),
            Some(t) if t < now - MAX_PLAYED_AT_BEHIND => Err(AppError::BadRequest(
                "playedAt is too far in the past".into(),
            )),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{DateTime, Duration, Utc};

    fn now() -> DateTime<Utc> {
        "2026-12-04T12:00:00Z".parse().unwrap()
    }

    fn at(played_at: Option<&str>) -> ScrobbleParams {
        ScrobbleParams {
            played_at: played_at.map(|s| s.parse().unwrap()),
            ..Default::default()
        }
    }

    #[test]
    fn absent_played_at_is_accepted() {
        assert!(at(None).check_played_at(now()).is_ok());
    }

    #[test]
    fn played_at_exactly_five_minutes_ahead_is_accepted() {
        assert!(at(Some("2026-12-04T12:05:00Z"))
            .check_played_at(now())
            .is_ok());
    }

    #[test]
    fn played_at_just_over_five_minutes_ahead_is_a_bad_request() {
        let result = at(Some("2026-12-04T12:05:01Z")).check_played_at(now());
        assert!(matches!(result, Err(AppError::BadRequest(_))));
    }

    #[test]
    fn played_at_exactly_ninety_days_behind_is_accepted() {
        assert!(at(Some("2026-09-05T12:00:00Z"))
            .check_played_at(now())
            .is_ok());
    }

    #[test]
    fn played_at_just_over_ninety_days_behind_is_a_bad_request() {
        let result = at(Some("2026-09-05T11:59:59Z")).check_played_at(now());
        assert!(matches!(result, Err(AppError::BadRequest(_))));
    }

    #[test]
    fn played_at_in_the_recent_past_is_accepted() {
        let played_at = now() - Duration::hours(3);
        let params = ScrobbleParams {
            played_at: Some(played_at),
            ..Default::default()
        };
        assert!(params.check_played_at(now()).is_ok());
    }
}
