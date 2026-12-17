use argon2::password_hash;

#[derive(Debug, Clone, thiserror::Error)]
pub enum AuthError {
    #[error("Email already in use")]
    EmailAlreadyTaken,

    #[error("Argon2 error: {0}")]
    Argon2Error(password_hash::Error),

    #[error("User not found")]
    UserNotFound,

    #[error("Password doesn't match")]
    PasswordDoesntMatch,

    #[error("Missing session credential on protected route")]
    MissingSession,

    #[error("Session not found: {0}")]
    SessionNotFound(String),

    /// Carries nothing of the token, so it never reaches a log line.
    #[error("Media token is malformed, expired or matches no live session")]
    InvalidMediaToken,

    #[error("Session is no longer valid")]
    ExpiredSession,

    #[error("User not found for session: {0}")]
    UserNotFoundForSession(String),

    #[error("Admin access required")]
    Forbidden,
}

pub type AuthResult<T> = Result<T, AuthError>;
