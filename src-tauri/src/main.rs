#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Quello che una pagina non può fare da sola: file, rete, processi, finestra.
//! Regole, UCI, analisi e gestione dei motori restano in TypeScript (../core, ../src).
mod engines;
mod files;
mod net;

use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{utils::config::BackgroundThrottlingPolicy, window::Color, Manager, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

pub struct App {
    pub dir: PathBuf,
    /// Solo nei test (CHESS_DATA): altra cartella, niente rete esterna, niente finestre di sistema.
    pub testing: bool,
    pub picked: Mutex<HashSet<PathBuf>>,
    pub writing: Mutex<()>,
    size: Mutex<(f64, f64)>,
}

/// Il percorso lo sceglie l'utente nella finestra di sistema: la pagina non può indicarne uno.
#[tauri::command]
async fn pick_engine(handle: tauri::AppHandle, win: WebviewWindow, app: State<'_, App>) -> Result<Option<PathBuf>, String> {
    let path = if app.testing {
        std::fs::read_to_string(app.dir.join("scelta")).ok().map(PathBuf::from)
    } else {
        let mut d = handle.dialog().file().set_parent(&win).set_title("Scegli l'eseguibile di un motore UCI");
        if cfg!(windows) { d = d.add_filter("Programmi", &["exe"]); }
        let (tx, rx) = std::sync::mpsc::channel();
        d.pick_file(move |f| { let _ = tx.send(f); });
        tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten()).await.map_err(files::text)?.and_then(|f| f.into_path().ok())
    };
    if let Some(p) = &path { app.picked.lock().unwrap().insert(p.clone()); }
    Ok(path)
}
#[tauri::command(async)]
fn open_url(app: State<App>, url: String) -> Result<(), String> {
    if !url.starts_with("https://github.com/") { return Err("indirizzo non permesso".into()); }
    if app.testing { return std::fs::write(app.dir.join("aperto"), url).map_err(files::text); }
    open::that_detached(url).map_err(files::text)
}
#[tauri::command(async)]
fn fullscreen(win: WebviewWindow) -> Result<(), String> { win.set_fullscreen(!win.is_fullscreen().map_err(files::text)?).map_err(files::text) }

/// La barra del titolo è nella pagina. Restituisce se la finestra è ingrandita.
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
/// GTK tiene cornice, ombra e bordi per ridimensionare; al posto del titolo c'è un riquadro che non si vede.
#[cfg(target_os = "linux")]
fn hide_titlebar(win: &WebviewWindow) -> tauri::Result<()> {
    use gtk::prelude::*;
    let none = gtk::Box::new(gtk::Orientation::Horizontal, 0);
    none.set_no_show_all(true);
    win.gtk_window()?.set_titlebar(Some(&none));
    none.hide();
    win.show()
}

/// Come il pulsante della finestra: salva la dimensione e spegne i motori.
#[tauri::command(async)]
fn close(win: WebviewWindow) -> Result<(), String> { win.close().map_err(files::text) }

/// Dimensione del contenuto. Su Linux quella di Tauri comprende barra del titolo e ombre: la finestra crescerebbe a ogni riapertura.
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
        .title("Scacchiera di analisi").inner_size(size.0, size.1).min_inner_size(700., 600.).maximized(old["maximized"] == json!(true))
        .background_color(Color(17, 20, 18, 255))
        .background_throttling(BackgroundThrottlingPolicy::Disabled) // l'analisi continua anche a finestra nascosta
        .disable_drag_drop_handler() // i PGN trascinati li legge la pagina
        .on_navigation(|u| u.scheme() == "tauri" || u.host_str() == Some("tauri.localhost"));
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
        .manage(engines::Shared::default())
        .manage(net::Cancels::default())
        .setup(move |app| {
            let dir = match &testing { Some(d) => d.clone(), None => app.path().config_dir()?.join("chess-gui") };
            std::fs::create_dir_all(&dir)?;
            app.manage(App { dir, testing: testing.is_some(), picked: Default::default(), writing: Default::default(), size: Default::default() });
            Ok(window(app.handle())?)
        })
        .invoke_handler(tauri::generate_handler![
            files::boot, files::write_text, files::set_aside, files::exists, files::make_dir, files::move_file, files::remove, files::unpack, files::make_executable, files::check_net,
            net::get_json, net::download, net::cancel_download, engines::engine_start, engines::engine_write, engines::engine_stop, pick_engine, open_url, fullscreen, close, window_do
        ])
        .build(tauri::generate_context!())
        .expect("avvio non riuscito")
        .run(|h, e| if let RunEvent::Exit = e { engines::stop_all(&h.state::<engines::Shared>(), true); });
}
