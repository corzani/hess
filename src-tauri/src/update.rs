//! The app updating itself, from the signed packages of the latest GitHub release (latest.json, made by the CI).
//! Only a copy the user owns is replaced: the AppImage (a file in the user's folders) and the Windows installer
//! (installed for the user). The .deb, the .rpm and the bare program are only told (replacing a system package would
//! need the administrator's password), and the Flatpak updates from its own archive.
use crate::App;
use serde::Serialize;
use std::path::Path;
use tauri::{ipc::Channel, AppHandle, State};
use tauri::utils::{config::BundleType, platform::bundle_type};
use tauri_plugin_updater::UpdaterExt;

/// Where the release's list of packages is: the one in tauri.conf.json, kept here for the page.
pub const ENDPOINT: &str = "https://github.com/corzani/hess/releases/latest/download/latest.json";

/// How this copy was installed, as far as updating goes: "appimage", "nsis", "msi" (it updates itself), "flatpak"
/// (it has its own updates) or "none" (it can only be told). The package type is written into the program at build
/// time; an AppImage also runs with APPIMAGE set to its own file, and without it (the program taken out of the
/// AppImage, or the bare program carrying the type of the last package built from it) it is not replaced.
pub fn kind(bundle: Option<BundleType>, flatpak: bool, appimage: bool) -> &'static str {
    if flatpak { return "flatpak"; }
    match bundle {
        Some(BundleType::AppImage) if appimage => "appimage",
        Some(BundleType::Nsis) => "nsis",
        Some(BundleType::Msi) => "msi",
        _ => "none",
    }
}
pub fn this_kind() -> &'static str {
    let flatpak = std::env::var_os("FLATPAK_ID").is_some() || Path::new("/.flatpak-info").exists();
    kind(bundle_type(), flatpak, std::env::var_os("APPIMAGE").is_some_and(|f| Path::new(&f).is_file()))
}

#[derive(Clone, Serialize)]
pub struct Progress { done: u64, total: u64 }

/// Downloads the new version, checks its signature against the key in tauri.conf.json, puts it in place of this one
/// and starts it again. Only for a copy that updates itself; never in tests.
#[tauri::command]
pub async fn update_install(handle: AppHandle, app: State<'_, App>, on: Channel<Progress>) -> Result<(), String> {
    if app.testing || !matches!(this_kind(), "appimage" | "nsis" | "msi") { return Err("this copy cannot update itself".into()); }
    let up = handle.updater().map_err(crate::files::text)?.check().await.map_err(crate::files::text)?.ok_or("no new version")?;
    let mut done = 0u64;
    up.download_and_install(|n, total| { done += n as u64; let _ = on.send(Progress { done, total: total.unwrap_or(0) }); }, || {})
        .await.map_err(crate::files::text)?;
    handle.restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_copy_the_user_owns_updates_itself() {
        assert_eq!(kind(Some(BundleType::AppImage), false, true), "appimage");
        // Taken out of its AppImage, or the bare program: not replaced.
        assert_eq!(kind(Some(BundleType::AppImage), false, false), "none");
        // System packages and the bare program are only told.
        assert_eq!(kind(Some(BundleType::Deb), false, true), "none");
        assert_eq!(kind(Some(BundleType::Rpm), false, true), "none");
        assert_eq!(kind(None, false, true), "none");
        assert_eq!(kind(Some(BundleType::Nsis), false, false), "nsis");
        assert_eq!(kind(Some(BundleType::Msi), false, false), "msi");
        assert_eq!(kind(Some(BundleType::AppImage), true, true), "flatpak");
    }
    #[test]
    fn the_page_and_the_updater_ask_the_same_address() {
        assert!(include_str!("../tauri.conf.json").contains(&format!("\"endpoints\": [\"{ENDPOINT}\"]")));
    }
}
