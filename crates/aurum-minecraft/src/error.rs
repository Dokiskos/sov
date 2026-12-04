use std::io;

#[derive(Debug, thiserror::Error)]
pub enum McError {
    #[error("Ağ hatası: {0}")]
    Network(String),
    #[error("Bulunamadı: {0}")]
    NotFound(String),
    #[error("Dosya doğrulanamadı (karma uyuşmuyor): {file}")]
    Hash { file: String },
    #[error("Dosya hatası: {0}")]
    Io(#[from] io::Error),
    #[error("Geçersiz veri: {0}")]
    Invalid(String),
}

impl From<reqwest::Error> for McError {
    fn from(e: reqwest::Error) -> Self {
        McError::Network(e.to_string())
    }
}
