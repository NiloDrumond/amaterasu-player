//! The version this Server was built as.
//!
//! Release builds set `AMATERASU_VERSION` at compile time (the Docker image
//! takes it as a build argument from the git tag), because the Cargo package
//! version is never bumped. Local builds, and an image built without the
//! argument, fall back to the Cargo version.

/// The version `GET /api/server` reports.
pub const SERVER_VERSION: &str = pick(option_env!("AMATERASU_VERSION"), env!("CARGO_PKG_VERSION"));

/// The build's version when it was given one, else the fallback. A Docker
/// `ARG` with no value still sets the variable, to the empty string, so an
/// empty value counts as none.
const fn pick(built: Option<&'static str>, fallback: &'static str) -> &'static str {
    match built {
        Some(version) if !version.is_empty() => version,
        _ => fallback,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_the_version_the_build_was_given() {
        assert_eq!(pick(Some("1.4.2"), "0.1.0"), "1.4.2");
    }

    #[test]
    fn falls_back_when_the_build_was_given_none() {
        assert_eq!(pick(None, "0.1.0"), "0.1.0");
    }

    #[test]
    fn falls_back_when_the_build_was_given_an_empty_value() {
        assert_eq!(pick(Some(""), "0.1.0"), "0.1.0");
    }
}
