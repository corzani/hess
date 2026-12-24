//! Files: only inside the data folder, and only those the engine manager really uses.
use crate::App;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tauri::{Manager, State};

pub fn text<E: std::fmt::Display>(e: E) -> String { e.to_string() }
/// Where downloaded files go: engines, Leela nets, tablebases.
const TOP: [&str; 3] = ["engines", "nets", "tablebase"];

/// The path is in one of the given subfolders, without ".." and without being the subfolder itself.
pub fn inside(dir: &Path, path: &Path, subs: &[&str]) -> bool {
    let Ok(rel) = path.strip_prefix(dir) else { return false };
    let mut parts = rel.components();
    let first = match parts.next() { Some(Component::Normal(s)) => s, _ => return false };
    let rest: Vec<_> = parts.collect();
    subs.iter().any(|s| first == *s) && !rest.is_empty() && rest.iter().all(|c| matches!(c, Component::Normal(_)))
}
fn check(app: &App, path: &str, subs: &[&str]) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    if inside(&app.dir, &p, subs) { Ok(p) } else { Err(format!("path not allowed: {path}")) }
}

/// Programs the engine list may name: installed by us, already present, or chosen by the user in the system dialog.
pub fn programs(dir: &Path, data: &Value) -> HashSet<(PathBuf, Vec<String>)> {
    let args = |e: &Value| e["args"].as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from).collect();
    data["engines"].as_array().into_iter().flatten().chain(std::iter::once(&data["lc0"]))
        .filter_map(|e| Some((dir.join(e["path"].as_str()?), args(e)))).collect()
}
/// The engine list; until December 2026 it was called motori.json, and that name is still read if the new one is missing.
pub fn saved(dir: &Path) -> Value {
    fs::read_to_string(dir.join("engines.json")).or_else(|_| fs::read_to_string(dir.join("motori.json"))).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null)
}
/// Arguments the app itself uses to start an engine chosen by the user: none, or "hub" (Scan and the draughts engines).
pub fn plain(args: &[String]) -> bool { args.is_empty() || args == ["hub"] }
pub fn may_list(dir: &Path, old: &HashSet<(PathBuf, Vec<String>)>, picked: &HashSet<PathBuf>, new: &Value) -> Result<(), String> {
    for (path, args) in programs(dir, new) {
        let ours = plain(&args) && (inside(dir, &path, &["engines"]) || picked.contains(&path) || old.iter().any(|(p, _)| *p == path));
        if !ours && !old.contains(&(path.clone(), args)) { return Err(format!("program not allowed: {}", path.display())); }
    }
    Ok(())
}

/// Only the app's own files (engines, versions cache, the page's preferences and games). Either all the new text or all the old one: never half a file.
#[tauri::command(async)]
pub fn write_text(app: State<App>, name: String, body: String) -> Result<(), String> {
    let _turn = app.writing.lock().unwrap();
    match name.as_str() {
        "engines.json" => may_list(&app.dir, &programs(&app.dir, &saved(&app.dir)), &app.picked.lock().unwrap(), &serde_json::from_str(&body).map_err(text)?)?,
        "releases.json" => {}
        "page.json" => { page_data(&body).ok_or("invalid page data")?; }
        _ => return Err(format!("file not allowed: {name}")),
    }
    write_whole(&app.dir.join(name), &body).map_err(text)
}
/// The name of an exported picture: letters, digits, spaces, dots, dashes and underscores, ending in .png or .gif; no folders.
pub fn export_name(name: &str) -> Option<&str> {
    let ok = !name.is_empty() && name.len() <= 120 && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || " ._-".contains(c))
        && (name.ends_with(".png") || name.ends_with(".gif"));
    ok.then_some(name)
}
/// The page's preferences and games: an object of strings, nothing else.
pub fn page_data(body: &str) -> Option<serde_json::Map<String, Value>> {
    match serde_json::from_str::<Value>(body).ok()? { Value::Object(m) if m.values().all(Value::is_string) => Some(m), _ => None }
}
/// Run before any script of the page: the saved preferences and games, or null. Re-serialised, so the file can only ever be data.
pub fn page_script(dir: &Path) -> String {
    let saved = fs::read_to_string(dir.join("page.json")).ok().and_then(|t| page_data(&t)).map_or(Value::Null, Value::Object);
    format!("window.__pageFile = {saved};")
}
pub fn write_whole(file: &Path, body: &str) -> io::Result<()> {
    if let Some(d) = file.parent() { fs::create_dir_all(d)?; }
    let tmp = file.with_extension("json.tmp");
    fs::write(&tmp, body)?;
    fs::rename(tmp, file)
}
#[tauri::command(async)]
pub fn set_aside(app: State<App>) -> Result<(), String> {
    let name = if app.dir.join("engines.json").exists() { "engines.json" } else { "motori.json" };
    fs::rename(app.dir.join(name), app.dir.join(format!("{name}.broken"))).map_err(text)
}

#[tauri::command(async)]
pub fn exists(paths: Vec<PathBuf>) -> Vec<bool> { paths.iter().map(|p| p.is_file()).collect() }
#[tauri::command(async)]
pub fn make_dir(app: State<App>, path: String) -> Result<(), String> {
    // "engines", "nets" and "tablebase" themselves can be created: here it is enough not to leave the data folder.
    let p = PathBuf::from(&path);
    if !TOP.iter().any(|s| p == app.dir.join(s)) { check(&app, &path, &["tmp"])?; }
    fs::create_dir_all(p).map_err(text)
}
/// Moves start from the downloads in progress; they end in the download folders, or still in "tmp"
/// (the nets placed beside an executable that is about to be tested, and put back if it fails).
const MOVE_TO: [&str; 4] = ["engines", "nets", "tablebase", "tmp"];
#[tauri::command(async)]
pub fn move_file(app: State<App>, from: String, to: String) -> Result<(), String> {
    fs::rename(check(&app, &from, &["tmp"])?, check(&app, &to, &MOVE_TO)?).map_err(text)
}
/// Deleting happens inside the download folders; tablebases also all together, folder included.
pub fn removable(dir: &Path, p: &Path) -> bool { p == dir.join("tablebase") || inside(dir, p, &["tmp", "engines", "nets", "tablebase"]) }
/// Windows keeps an executable locked for a moment after it closes: retry.
#[tauri::command]
pub async fn remove(app: State<'_, App>, path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !removable(&app.dir, &p) { return Err(format!("path not allowed: {path}")); }
    tauri::async_runtime::spawn_blocking(move || {
        for i in 0.. {
            let r = match fs::symlink_metadata(&p) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
                Err(e) => Err(e),
                Ok(m) if m.is_dir() => fs::remove_dir_all(&p),
                Ok(_) => fs::remove_file(&p),
            };
            match r { Ok(()) => return Ok(()), Err(e) if i == 5 => return Err(text(e)), Err(_) => std::thread::sleep(Duration::from_millis(500)) }
        }
        unreachable!()
    }).await.map_err(text)?
}

/// Extracts (or copies, if it is already an executable) and returns the files, relative to the folder and with "/".
#[tauri::command]
pub async fn unpack(app: State<'_, App>, file: String, name: String, dir: String) -> Result<Vec<String>, String> {
    let (file, dir) = (check(&app, &file, &["tmp"])?, check(&app, &dir, &["tmp"])?);
    tauri::async_runtime::spawn_blocking(move || extract(&file, &name, &dir)).await.map_err(text)?
}
pub fn extract(file: &Path, name: &str, dir: &Path) -> Result<Vec<String>, String> {
    let bad = |_| "invalid archive".to_string();
    fs::create_dir_all(dir).map_err(text)?;
    if name.ends_with(".zip") {
        let mut z = zip::ZipArchive::new(fs::File::open(file).map_err(text)?).map_err(|e| bad(text(e)))?;
        for i in 0..z.len() {
            let mut e = z.by_index(i).map_err(|e| bad(text(e)))?;
            let out = dir.join(e.enclosed_name().ok_or("invalid archive")?);
            if e.is_dir() { fs::create_dir_all(&out).map_err(text)?; continue; }
            if !e.is_file() { continue; }
            if let Some(d) = out.parent() { fs::create_dir_all(d).map_err(text)?; }
            io::copy(&mut e, &mut fs::File::create(&out).map_err(text)?).map_err(|e| bad(text(e)))?;
        }
    } else if name.ends_with(".7z") {
        let mut z = sevenz_rust2::ArchiveReader::new(fs::File::open(file).map_err(text)?, sevenz_rust2::Password::empty()).map_err(|e| bad(text(e)))?;
        z.for_each_entries(|e, r| {
            // Only plain paths, always inside the folder; links become ordinary files, never followed.
            let rel = Path::new(e.name());
            if rel.components().any(|c| !matches!(c, Component::Normal(_))) { return Err(sevenz_rust2::Error::Other("path".into())); }
            let out = dir.join(rel);
            if e.is_directory() { fs::create_dir_all(&out)?; return Ok(true); }
            if let Some(d) = out.parent() { fs::create_dir_all(d)?; }
            io::copy(r, &mut fs::File::create(&out)?)?;
            Ok(true)
        }).map_err(|e| bad(text(e)))?;
    } else if name.ends_with(".tar.gz") {
        let mut t = tar::Archive::new(flate2::read::GzDecoder::new(fs::File::open(file).map_err(text)?));
        for e in t.entries().map_err(|e| bad(text(e)))? {
            let mut e = e.map_err(|e| bad(text(e)))?;
            // No links or special files; unpack_in itself rejects paths that leave the folder.
            if e.header().entry_type().is_file() || e.header().entry_type().is_dir() { e.unpack_in(dir).map_err(|e| bad(text(e)))?; }
        }
    } else {
        let mut parts = Path::new(name).components();
        if !matches!((parts.next(), parts.next()), (Some(Component::Normal(_)), None)) { return Err("invalid name".into()); }
        fs::copy(file, dir.join(name)).map_err(text)?;
    }
    let mut out = vec![];
    list(dir, "", &mut out).map_err(text)?;
    Ok(out)
}
fn list(dir: &Path, at: &str, out: &mut Vec<String>) -> io::Result<()> {
    for e in fs::read_dir(dir)? {
        let e = e?;
        let Ok(n) = e.file_name().into_string() else { continue };
        let t = e.file_type()?;
        if t.is_dir() { list(&e.path(), &format!("{at}{n}/"), out)?; } else if t.is_file() { out.push(format!("{at}{n}")); }
    }
    Ok(())
}
#[tauri::command(async)]
pub fn make_executable(app: State<App>, path: String) -> Result<(), String> {
    let p = check(&app, &path, &["tmp"])?;
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).map_err(text)?; }
    let _ = p;
    Ok(())
}

/// An lc0 net is a compressed protobuf with a magic number: both are checked all the way (CRC included).
#[tauri::command]
pub async fn check_net(app: State<'_, App>, file: String) -> Result<(), String> {
    let p = check(&app, &file, &["tmp"])?;
    tauri::async_runtime::spawn_blocking(move || net_ok(&p)).await.map_err(text)?
}
pub fn net_ok(p: &Path) -> Result<(), String> {
    let mut z = flate2::read::MultiGzDecoder::new(io::BufReader::new(fs::File::open(p).map_err(text)?));
    let mut head = Vec::new();
    let broken = |_| "the net file is damaged".to_string();
    z.by_ref().take(5).read_to_end(&mut head).map_err(broken)?;
    io::copy(&mut z, &mut io::sink()).map_err(broken)?;
    if head == [0x0d, 0xc0, 0x01, 0x00, 0x00] { Ok(()) } else { Err("the downloaded file is not a Leela net".into()) }
}

#[cfg(target_os = "linux")]
fn cage() -> Value { json!(crate::cage::level()) }
#[cfg(not(target_os = "linux"))]
fn cage() -> Value { Value::Null }
/// Everything the page must know to start. Also called on every reload: the previous engines are no longer needed.
#[tauri::command(async)]
pub fn boot(handle: tauri::AppHandle, app: State<App>) -> Value {
    crate::engines::stop_all(&handle.state::<crate::engines::Shared>(), false);
    let read = |n: &str| fs::read_to_string(app.dir.join(n)).ok();
    #[cfg(target_os = "linux")]
    let flags = fs::read_to_string("/proc/cpuinfo").ok().and_then(|t| t.lines().find(|l| l.starts_with("flags"))?.split_once(':').map(|(_, f)| f.trim().to_string()));
    #[cfg(not(target_os = "linux"))]
    let flags: Option<String> = None;
    json!({
        "dir": app.dir, "sep": std::path::MAIN_SEPARATOR_STR, "cores": std::thread::available_parallelism().map_or(1, |n| n.get()),
        // The same names as Node, because the catalogue uses those.
        "platform": match std::env::consts::OS { "windows" => "win32", "macos" => "darwin", o => o },
        "arch": match std::env::consts::ARCH { "x86_64" => "x64", "aarch64" => "arm64", a => a },
        "flags": if cfg!(target_arch = "x86_64") { flags } else { None },
        "files": { "engines.json": read("engines.json"), "motori.json": read("motori.json"), "releases.json": read("releases.json") },
        // What the engines' cage can do here (Linux only).
        "cage": if cfg!(target_os = "linux") { cage() } else { Value::Null },
        // Tests only: the fake tablebases to download from the local server.
        "tablebase": if app.testing { read("tablebase-test.json") } else { None },
        // Updating the app: its version, how it was installed, where the latest release lists its packages
        // (tests: only the address in update-test.txt, a local server; none = no check).
        "version": handle.package_info().version.to_string(),
        "update": crate::update::this_kind(),
        "updateUrl": if app.testing { read("update-test.txt").map(|t| t.trim().to_string()) } else { Some(crate::update::ENDPOINT.to_string()) },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn export_names_are_plain_files() {
        assert_eq!(export_name("Hess position.png"), Some("Hess position.png"));
        assert_eq!(export_name("game-2026_12_22.gif"), Some("game-2026_12_22.gif"));
        for bad in ["../x.png", "a/b.png", "x.exe", ".png", "", "x.png\n", "C:\\x.png", "x.gif.sh"] { assert_eq!(export_name(bad), None, "{bad}"); }
    }

    fn gz(b: &[u8]) -> Vec<u8> { let mut z = flate2::write::GzEncoder::new(vec![], flate2::Compression::fast()); z.write_all(b).unwrap(); z.finish().unwrap() }

    #[test]
    fn nothing_leaves_the_data_folder() {
        let d = Path::new("/data");
        for p in ["/data/tmp/a", "/data/engines/x/y"] { assert!(inside(d, Path::new(p), &["tmp", "engines"]), "{p}"); }
        for p in ["/data", "/data/tmp", "/data/engines.json", "/data/tmp/../../etc/passwd", "/data/engines/../engines.json", "/etc/passwd", "tmp/a", "/datax/tmp/a", "/data/nets/a"] {
            assert!(!inside(d, Path::new(p), &["tmp", "engines"]), "{p}");
        }
    }
    #[test]
    fn a_net_can_go_beside_an_executable_still_under_test() {
        let d = Path::new("/data");
        for p in ["/data/tmp/abc/x/fsf/xiangqi.nnue", "/data/tmp/abc/nets/xiangqi.nnue", "/data/engines/fairy/x", "/data/nets/n.pb.gz"] { assert!(inside(d, Path::new(p), &MOVE_TO), "{p}"); }
        for p in ["/data/engines.json", "/data/page.json", "/data/tmp", "/data/tmp/../page.json", "/etc/x"] { assert!(!inside(d, Path::new(p), &MOVE_TO), "{p}"); }
    }
    #[test]
    fn only_downloaded_files_and_the_tablebase_folder_can_be_removed() {
        let d = Path::new("/data");
        for p in ["/data/tmp/a", "/data/engines/x", "/data/nets/n.pb.gz", "/data/tablebase/KRvK.rtbw", "/data/tablebase"] { assert!(removable(d, Path::new(p)), "{p}"); }
        for p in ["/data", "/data/engines.json", "/data/engines", "/data/tablebase/../engines.json", "/data/tablebase/..", "/etc/passwd", "/datax/tablebase", "/data/webview/x"] {
            assert!(!removable(d, Path::new(p)), "{p}");
        }
    }
    #[test]
    fn the_page_cannot_list_arbitrary_programs() {
        let d = Path::new("/data");
        let old = programs(d, &json!({ "engines": [{ "path": "/my/engine", "args": ["-x"] }], "lc0": { "path": "/usr/bin/lc0" } }));
        let picked = HashSet::from([PathBuf::from("/picked")]);
        let try_one = |path: &str, args: Value| may_list(d, &old, &picked, &json!({ "engines": [{ "path": path, "args": args }] }));
        for (p, a) in [("engines/sf/stockfish", json!([])), ("/my/engine", json!(["-x"])), ("/my/engine", json!([])), ("/usr/bin/lc0", json!([])), ("/picked", Value::Null), ("/picked", json!(["hub"])), ("engines/scan/scan", json!(["hub"]))] { assert!(try_one(p, a).is_ok(), "{p}"); }
        for (p, a) in [("/bin/sh", json!([])), ("../outside", json!([])), ("/picked", json!(["-c", "x"])), ("/picked", json!(["hub", "x"])), ("/bin/sh", json!(["hub"])), ("engines/sf/stockfish", json!(["x"])), ("/my/engine", json!(["-y"])), ("tmp/x", json!([]))] { assert!(try_one(p, a).is_err(), "{p}"); }
        assert!(may_list(d, &old, &picked, &json!({ "engines": [], "lc0": { "path": "/bin/sh" } })).is_err());
    }
    #[test]
    fn good_and_bad_archives() {
        let t = tempfile::tempdir().unwrap();
        let (f, out) = (t.path().join("f"), t.path().join("x"));
        // tar: the plain file gets out, the link does not
        let mut b = tar::Builder::new(vec![]);
        let mut h = tar::Header::new_gnu(); h.set_size(5); h.set_mode(0o644); b.append_data(&mut h, "sf/stockfish", &b"hello"[..]).unwrap();
        let mut l = tar::Header::new_gnu(); l.set_entry_type(tar::EntryType::Symlink); l.set_size(0); b.append_link(&mut l, "sf/link", "/etc/passwd").unwrap();
        fs::write(&f, gz(&b.into_inner().unwrap())).unwrap();
        assert_eq!(extract(&f, "a.tar.gz", &out).unwrap(), ["sf/stockfish"]);
        assert!(!out.join("sf/link").exists());
        // zip with a path that escapes
        let mut z = zip::ZipWriter::new(io::Cursor::new(vec![]));
        z.start_file("../outside", zip::write::SimpleFileOptions::default()).unwrap(); z.write_all(b"x").unwrap();
        fs::write(&f, z.finish().unwrap().into_inner()).unwrap();
        assert_eq!(extract(&f, "a.zip", &t.path().join("y")).unwrap_err(), "invalid archive");
        assert!(!t.path().join("outside").exists());
        // 7z like Pikafish's: the net stays next to the engine; a "../" (escape.7z holds "../fuori") is rejected
        let fx = Path::new(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures");
        let mut got = extract(&fx.join("good.7z"), "Pikafish.7z", &t.path().join("p")).unwrap(); got.sort();
        assert_eq!(got, ["pf/pikafish", "pf/pikafish.nnue"]);
        assert_eq!(fs::read(t.path().join("p/pf/pikafish")).unwrap(), b"hello");
        assert_eq!(extract(&fx.join("escape.7z"), "a.7z", &t.path().join("q/r")).unwrap_err(), "invalid archive");
        assert!(!t.path().join("q/fuori").exists());
        // broken files, and odd names
        fs::write(&f, b"not an archive").unwrap();
        for n in ["a.zip", "a.tar.gz", "a.7z"] { assert_eq!(extract(&f, n, &t.path().join("z")).unwrap_err(), "invalid archive"); }
        assert!(extract(&f, "../a", &out).is_err());
        assert_eq!(extract(&f, "engine", &t.path().join("w")).unwrap(), ["engine"]);
    }
    #[test]
    fn the_old_motori_json_is_read_until_engines_json_exists() {
        let t = tempfile::tempdir().unwrap();
        assert_eq!(saved(t.path()), Value::Null);
        fs::write(t.path().join("motori.json"), r#"{"hash":1}"#).unwrap();
        assert_eq!(saved(t.path())["hash"], 1);
        fs::write(t.path().join("engines.json"), r#"{"hash":2}"#).unwrap();
        assert_eq!(saved(t.path())["hash"], 2);
    }
    #[test]
    fn page_data_is_only_an_object_of_strings_and_reaches_the_page_as_data() {
        let t = tempfile::tempdir().unwrap();
        assert_eq!(page_script(t.path()), "window.__pageFile = null;");
        fs::write(t.path().join("page.json"), r#"{"chess-gui-lang":"it","x":"</script>\u2028"}"#).unwrap();
        assert_eq!(page_script(t.path()), r#"window.__pageFile = {"chess-gui-lang":"it","x":"</script> "};"#);
        for bad in [r#"{"a":1}"#, "[]", r#""x""#, "alert(1)", "{"] {
            assert!(page_data(bad).is_none(), "{bad}");
            fs::write(t.path().join("page.json"), bad).unwrap();
            assert_eq!(page_script(t.path()), "window.__pageFile = null;");
        }
    }
    #[test]
    fn nets() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("n");
        let good = gz(&[&[0x0d, 0xc0, 1, 0, 0][..], &[7; 5000][..]].concat());
        fs::write(&f, &good).unwrap(); assert!(net_ok(&f).is_ok());
        fs::write(&f, &good[..good.len() - 6]).unwrap(); assert_eq!(net_ok(&f).unwrap_err(), "the net file is damaged");
        fs::write(&f, gz(b"<html>")).unwrap(); assert_eq!(net_ok(&f).unwrap_err(), "the downloaded file is not a Leela net");
    }
}
