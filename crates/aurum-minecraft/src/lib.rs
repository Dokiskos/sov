pub mod paths;
pub mod profile;

pub use paths::McPaths;
pub use profile::{new_profile_id, Loader, McProfile, ProfileKind, ProfileStore};
