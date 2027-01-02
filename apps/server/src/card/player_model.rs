/// The named set of rules a Card follows. New players are new models, not new
/// code paths.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum PlayerModel {
    EchoNano,
}

impl PlayerModel {
    pub fn slug(self) -> &'static str {
        match self {
            Self::EchoNano => "echo-nano",
        }
    }

    pub fn from_slug(slug: &str) -> Option<Self> {
        match slug {
            "echo-nano" => Some(Self::EchoNano),
            _ => None,
        }
    }

    pub fn path_rules(self) -> PathRules {
        match self {
            // FAT32/exFAT: names up to 255 UTF-16 units. The caps are in UTF-8
            // bytes and well under that, so a whole path also stays inside
            // Windows' MAX_PATH once the card is mounted at a drive letter.
            Self::EchoNano => PathRules {
                music_root: "Music",
                max_component_bytes: 96,
                max_path_bytes: 240,
            },
        }
    }
}

/// How a Player model lays out and limits paths on its Card.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PathRules {
    /// Top-level folder of the audio tree, relative to the Card root.
    pub music_root: &'static str,
    /// Longest folder or file name, extension and suffix included.
    pub max_component_bytes: usize,
    /// Longest whole relative path, `music_root` included.
    pub max_path_bytes: usize,
}
