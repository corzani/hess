#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! What a page cannot do by itself: files, network, processes, window.
//! Rules, UCI, analysis and engine management stay in TypeScript (../core, ../src).
#[cfg(target_os = "linux")]
mod cage;
mod engines;
mod files;
mod net;
mod update;

use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{utils::config::BackgroundThrottlingPolicy, window::Color, Manager, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

pub struct App {
    pub dir: PathBuf,
    /// Tests only (CHESS_DATA): another folder, no outside network, no system dialogs.
    pub testing: bool,
    pub picked: Mutex<HashSet<PathBuf>>,
    pub writing: Mutex<()>,
    size: Mutex<(f64, f64)>,
    /// the page has saved everything: the window may really close
    closing: AtomicBool,
}

/// The user chooses the path in the system dialog: the page cannot name one. Title and filter come translated from the page.
#[tauri::command]
async fn pick_engine(handle: tauri::AppHandle, win: WebviewWindow, app: State<'_, App>, title: String, programs: String) -> Result<Option<PathBuf>, String> {
    let path = if app.testing {
        std::fs::read_to_string(app.dir.join("picked")).ok().map(PathBuf::from)
    } else {
        let mut d = handle.dialog().file().set_parent(&win).set_title(title);
        if cfg!(windows) { d = d.add_filter(programs, &["exe"]); }
        let (tx, rx) = std::sync::mpsc::channel();
        d.pick_file(move |f| { let _ = tx.send(f); });
        tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten()).await.map_err(files::text)?.and_then(|f| f.into_path().ok())
    };
    if let Some(p) = &path { app.picked.lock().unwrap().insert(p.clone()); }
    Ok(path)
}
/// An exported picture (position or game): only the name comes from the page, the folder is chosen in the system dialog.
/// The bytes come raw (not as JSON) in the body; the name in the "name" header. In test mode it goes to `exports/` in the data folder.
#[tauri::command]
async fn save_export(handle: tauri::AppHandle, win: WebviewWindow, app: State<'_, App>, request: tauri::ipc::Request<'_>) -> Result<Option<String>, String> {
    let name = request.headers().get("name").and_then(|v| v.to_str().ok()).and_then(files::export_name).ok_or("file name not allowed")?.to_string();
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("no data".into()) };
    let bytes = bytes.clone();
    let path = if app.testing {
        let dir = app.dir.join("exports");
        std::fs::create_dir_all(&dir).map_err(files::text)?;
        Some(dir.join(&name))
    } else {
        let (tx, rx) = std::sync::mpsc::channel();
        handle.dialog().file().set_parent(&win).set_file_name(&name).save_file(move |f| { let _ = tx.send(f); });
        tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten()).await.map_err(files::text)?.and_then(|f| f.into_path().ok())
    };
    let Some(path) = path else { return Ok(None) };
    std::fs::write(&path, bytes).map_err(files::text)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}
#[tauri::command(async)]
fn open_url(app: State<App>, url: String) -> Result<(), String> {
    if !url.starts_with("https://github.com/") { return Err("address not allowed".into()); }
    if app.testing { return std::fs::write(app.dir.join("opened"), url).map_err(files::text); }
    open::that_detached(url).map_err(files::text)
}
#[tauri::command(async)]
fn fullscreen(win: WebviewWindow) -> Result<(), String> { win.set_fullscreen(!win.is_fullscreen().map_err(files::text)?).map_err(files::text) }

/// The title bar is in the page. Returns whether the window is maximized.
#[tauri::command(async)]
fn window_do(win: WebviewWindow, what: String) -> Result<bool, String> {
    let max = win.is_maximized().map_err(files::text)?;
    match what.as_str() {
        "drag" => win.start_dragging(),
        "min" => win.minimize(),
        "max" if max => win.unmaximize(),
        "max" => win.maximize(),
        "close" => win.close(),
        _ => Ok(()),
    }.map_err(files::text)?;
    Ok(max)
}
/// GTK keeps frame, shadow and resize borders; instead of the title there is an invisible box.
#[cfg(target_os = "linux")]
fn hide_titlebar(win: &WebviewWindow) -> tauri::Result<()> {
    use gtk::prelude::*;
    let none = gtk::Box::new(gtk::Orientation::Horizontal, 0);
    none.set_no_show_all(true);
    win.gtk_window()?.set_titlebar(Some(&none));
    none.hide();
    win.show()
}

/// Like the window button: saves the size and stops the engines.
#[tauri::command(async)]
fn close(win: WebviewWindow) -> Result<(), String> { win.close().map_err(files::text) }
/// The page has written its last changes (see CloseRequested below): now it closes for real.
#[tauri::command]
fn close_now(win: WebviewWindow, app: State<App>) -> Result<(), String> { app.closing.store(true, Ordering::SeqCst); win.close().map_err(files::text) }

/// Size of the content. On Linux Tauri's includes title bar and shadows: the window would grow at every reopening.
fn content_size(w: &WebviewWindow) -> Option<(f64, f64)> {
    #[cfg(target_os = "linux")]
    let s = { use gtk::prelude::GtkWindowExt; let (x, y) = w.gtk_window().ok()?.size(); (x as f64, y as f64) };
    #[cfg(not(target_os = "linux"))]
    let s = { let s = w.inner_size().ok()?.to_logical::<f64>(w.scale_factor().ok()?); (s.width, s.height) };
    (s.0 > 0. && s.1 > 0.).then_some(s)
}

fn window(handle: &tauri::AppHandle) -> tauri::Result<()> {
    let app = handle.state::<App>();
    let old: Value = std::fs::read_to_string(app.dir.join("window.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    let size = (old["width"].as_f64().unwrap_or(1600.).max(700.), old["height"].as_f64().unwrap_or(950.).max(600.));
    *app.size.lock().unwrap() = size;
    let mut b = WebviewWindowBuilder::new(handle, "main", WebviewUrl::default())
        .title("Hess").inner_size(size.0, size.1).min_inner_size(700., 600.).maximized(old["maximized"] == json!(true))
        .background_color(Color(17, 20, 18, 255))
        .background_throttling(BackgroundThrottlingPolicy::Disabled) // analysis goes on with the window hidden
        .disable_drag_drop_handler() // dropped PGNs are read by the page
        .on_navigation(|u| u.scheme() == "tauri" || u.host_str() == Some("tauri.localhost"))
        .initialization_script(files::page_script(&app.dir));
    #[cfg(target_os = "linux")] { b = b.visible(false); }
    #[cfg(windows)] { b = b.decorations(false).shadow(true); }
    #[cfg(target_os = "macos")] { b = b.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true); }
    if app.testing { b = b.data_directory(app.dir.join("webview")); }
    let win = b.build()?;
    #[cfg(target_os = "linux")] hide_titlebar(&win)?;
    let (w, h) = (win.clone(), handle.clone());
    win.on_window_event(move |e| {
        let app = h.state::<App>();
        let max = || w.is_maximized().unwrap_or(false);
        let note = || if !max() && !w.is_fullscreen().unwrap_or(false) { if let Some(s) = content_size(&w) { *app.size.lock().unwrap() = s; } };
        match e {
            WindowEvent::Resized(_) => note(),
            // WebKit writes localStorage late: first the page saves its last changes (to page.json), then it calls close_now.
            // If it does not answer within 3 seconds the window closes anyway.
            WindowEvent::CloseRequested { api, .. } if !app.closing.load(Ordering::SeqCst) => {
                api.prevent_close();
                let _ = w.eval("(window.__beforeClose || (() => window.__TAURI_INTERNALS__.invoke('close_now')))()");
                let (w, h) = (w.clone(), h.clone());
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(3));
                    h.state::<App>().closing.store(true, Ordering::SeqCst);
                    let _ = w.close();
                });
            }
            WindowEvent::CloseRequested { .. } => {
                note();
                let (width, height) = *app.size.lock().unwrap();
                let _ = files::write_whole(&app.dir.join("window.json"), &json!({ "width": width.round(), "height": height.round(), "maximized": max() }).to_string());
            }
            _ => {}
        }
    });
    Ok(())
}

fn main() {
    let testing = std::env::var_os("CHESS_DATA").map(PathBuf::from);
    let mut b = tauri::Builder::default();
    if testing.is_none() {
        b = b.plugin(tauri_plugin_single_instance::init(|h, _, _| {
            if let Some(w) = h.get_webview_window("main") { let _ = w.unminimize(); let _ = w.set_focus(); }
        }));
    }
    b.plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(engines::Shared::default())
        .manage(net::Cancels::default())
        .setup(move |app| {
            let dir = match &testing { Some(d) => d.clone(), None => app.path().config_dir()?.join("chess-gui") };
            std::fs::create_dir_all(&dir)?;
            app.manage(App { dir, testing: testing.is_some(), picked: Default::default(), writing: Default::default(), size: Default::default(), closing: AtomicBool::new(false) });
            Ok(window(app.handle())?)
        })
        .invoke_handler(tauri::generate_handler![
            files::boot, files::write_text, files::set_aside, files::exists, files::make_dir, files::move_file, files::remove, files::unpack, files::make_executable, files::check_net,
            net::get_json, net::download, update::update_install, net::cancel_download, engines::engine_start, engines::engine_write, engines::engine_stop, pick_engine, save_export, open_url, fullscreen, close, close_now, window_do
        ])
        .build(tauri::generate_context!())
        .expect("startup failed")
        .run(|h, e| if let RunEvent::Exit = e { engines::stop_all(&h.state::<engines::Shared>(), true); });
}
