//! File: solo dentro la cartella dati, e solo quelli che il gestore dei motori usa davvero.
use crate::App;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tauri::{Manager, State};

pub fn text<E: std::fmt::Display>(e: E) -> String { e.to_string() }
/// Dove finiscono i file scaricati: motori, reti di Leela, tablebase.
const TOP: [&str; 3] = ["engines", "nets", "tablebase"];

/// Il percorso sta in una delle sottocartelle indicate, senza ".." e senza essere la sottocartella stessa.
pub fn inside(dir: &Path, path: &Path, subs: &[&str]) -> bool {
    let Ok(rel) = path.strip_prefix(dir) else { return false };
    let mut parts = rel.components();
    let first = match parts.next() { Some(Component::Normal(s)) => s, _ => return false };
    let rest: Vec<_> = parts.collect();
    subs.iter().any(|s| first == *s) && !rest.is_empty() && rest.iter().all(|c| matches!(c, Component::Normal(_)))
}
fn check(app: &App, path: &str, subs: &[&str]) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    if inside(&app.dir, &p, subs) { Ok(p) } else { Err(format!("percorso non permesso: {path}")) }
}

/// Programmi che motori.json può nominare: installati da noi, già presenti, o scelti dall'utente nella finestra di sistema.
pub fn programs(dir: &Path, data: &Value) -> HashSet<(PathBuf, Vec<String>)> {
    let args = |e: &Value| e["args"].as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from).collect();
    data["engines"].as_array().into_iter().flatten().chain(std::iter::once(&data["lc0"]))
        .filter_map(|e| Some((dir.join(e["path"].as_str()?), args(e)))).collect()
}
pub fn saved(dir: &Path) -> Value {
    fs::read_to_string(dir.join("motori.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null)
}
/// Argomenti che l'app stessa usa per avviare un motore scelto dall'utente: nessuno, o "hub" (Scan e i motori di dama).
pub fn plain(args: &[String]) -> bool { args.is_empty() || args == ["hub"] }
pub fn may_list(dir: &Path, old: &HashSet<(PathBuf, Vec<String>)>, picked: &HashSet<PathBuf>, new: &Value) -> Result<(), String> {
    for (path, args) in programs(dir, new) {
        let ours = plain(&args) && (inside(dir, &path, &["engines"]) || picked.contains(&path) || old.iter().any(|(p, _)| *p == path));
        if !ours && !old.contains(&(path.clone(), args)) { return Err(format!("programma non permesso: {}", path.display())); }
    }
    Ok(())
}

/// Solo i due file dell'app. O tutto il testo nuovo o tutto quello vecchio: mai un file a metà.
#[tauri::command(async)]
pub fn write_text(app: State<App>, name: String, body: String) -> Result<(), String> {
    let _turn = app.writing.lock().unwrap();
    match name.as_str() {
        "motori.json" => may_list(&app.dir, &programs(&app.dir, &saved(&app.dir)), &app.picked.lock().unwrap(), &serde_json::from_str(&body).map_err(text)?)?,
        "versioni.json" => {}
        _ => return Err(format!("file non permesso: {name}")),
    }
    write_whole(&app.dir.join(name), &body).map_err(text)
}
pub fn write_whole(file: &Path, body: &str) -> io::Result<()> {
    if let Some(d) = file.parent() { fs::create_dir_all(d)?; }
    let tmp = file.with_extension("json.tmp");
    fs::write(&tmp, body)?;
    fs::rename(tmp, file)
}
#[tauri::command(async)]
pub fn set_aside(app: State<App>) -> Result<(), String> {
    fs::rename(app.dir.join("motori.json"), app.dir.join("motori.json.rotto")).map_err(text)
}

#[tauri::command(async)]
pub fn exists(paths: Vec<PathBuf>) -> Vec<bool> { paths.iter().map(|p| p.is_file()).collect() }
#[tauri::command(async)]
pub fn make_dir(app: State<App>, path: String) -> Result<(), String> {
    // "engines", "nets" e "tablebase" stesse si possono creare: qui basta non uscire dalla cartella dati.
    let p = PathBuf::from(&path);
    if !TOP.iter().any(|s| p == app.dir.join(s)) { check(&app, &path, &["tmp"])?; }
    fs::create_dir_all(p).map_err(text)
}
#[tauri::command(async)]
pub fn move_file(app: State<App>, from: String, to: String) -> Result<(), String> {
    fs::rename(check(&app, &from, &["tmp"])?, check(&app, &to, &TOP)?).map_err(text)
}
/// Si cancella dentro le cartelle dei file scaricati; le tablebase anche tutte insieme, cartella compresa.
pub fn removable(dir: &Path, p: &Path) -> bool { p == dir.join("tablebase") || inside(dir, p, &["tmp", "engines", "nets", "tablebase"]) }
/// Windows tiene bloccato un eseguibile per un attimo dopo che si è chiuso: si riprova.
#[tauri::command]
pub async fn remove(app: State<'_, App>, path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !removable(&app.dir, &p) { return Err(format!("percorso non permesso: {path}")); }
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

/// Estrae (o copia, se è già un eseguibile) e restituisce i file, relativi alla cartella e con "/".
#[tauri::command]
pub async fn unpack(app: State<'_, App>, file: String, name: String, dir: String) -> Result<Vec<String>, String> {
    let (file, dir) = (check(&app, &file, &["tmp"])?, check(&app, &dir, &["tmp"])?);
    tauri::async_runtime::spawn_blocking(move || extract(&file, &name, &dir)).await.map_err(text)?
}
pub fn extract(file: &Path, name: &str, dir: &Path) -> Result<Vec<String>, String> {
    let bad = |_| "archivio non valido".to_string();
    fs::create_dir_all(dir).map_err(text)?;
    if name.ends_with(".zip") {
        let mut z = zip::ZipArchive::new(fs::File::open(file).map_err(text)?).map_err(|e| bad(text(e)))?;
        for i in 0..z.len() {
            let mut e = z.by_index(i).map_err(|e| bad(text(e)))?;
            let out = dir.join(e.enclosed_name().ok_or("archivio non valido")?);
            if e.is_dir() { fs::create_dir_all(&out).map_err(text)?; continue; }
            if !e.is_file() { continue; }
            if let Some(d) = out.parent() { fs::create_dir_all(d).map_err(text)?; }
            io::copy(&mut e, &mut fs::File::create(&out).map_err(text)?).map_err(|e| bad(text(e)))?;
        }
    } else if name.ends_with(".7z") {
        let mut z = sevenz_rust2::ArchiveReader::new(fs::File::open(file).map_err(text)?, sevenz_rust2::Password::empty()).map_err(|e| bad(text(e)))?;
        z.for_each_entries(|e, r| {
            // Solo percorsi normali, sempre dentro la cartella; i collegamenti diventano file qualsiasi, mai seguiti.
            let rel = Path::new(e.name());
            if rel.components().any(|c| !matches!(c, Component::Normal(_))) { return Err(sevenz_rust2::Error::Other("percorso".into())); }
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
            // Niente collegamenti né file speciali; unpack_in rifiuta da sé i percorsi che escono dalla cartella.
            if e.header().entry_type().is_file() || e.header().entry_type().is_dir() { e.unpack_in(dir).map_err(|e| bad(text(e)))?; }
        }
    } else {
        let mut parts = Path::new(name).components();
        if !matches!((parts.next(), parts.next()), (Some(Component::Normal(_)), None)) { return Err("nome non valido".into()); }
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

/// Una rete lc0 è un protobuf compresso con un numero magico: si controllano entrambi fino in fondo (CRC incluso).
#[tauri::command]
pub async fn check_net(app: State<'_, App>, file: String) -> Result<(), String> {
    let p = check(&app, &file, &["tmp"])?;
    tauri::async_runtime::spawn_blocking(move || net_ok(&p)).await.map_err(text)?
}
pub fn net_ok(p: &Path) -> Result<(), String> {
    let mut z = flate2::read::MultiGzDecoder::new(io::BufReader::new(fs::File::open(p).map_err(text)?));
    let mut head = Vec::new();
    let broken = |_| "il file della rete è danneggiato".to_string();
    z.by_ref().take(5).read_to_end(&mut head).map_err(broken)?;
    io::copy(&mut z, &mut io::sink()).map_err(broken)?;
    if head == [0x0d, 0xc0, 0x01, 0x00, 0x00] { Ok(()) } else { Err("il file scaricato non è una rete Leela".into()) }
}

/// Tutto ciò che la pagina deve sapere per partire. Chiamata anche a ogni ricarica: i motori di prima non servono più.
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
        // Gli stessi nomi di Node, perché il catalogo usa quelli.
        "platform": match std::env::consts::OS { "windows" => "win32", "macos" => "darwin", o => o },
        "arch": match std::env::consts::ARCH { "x86_64" => "x64", "aarch64" => "arm64", a => a },
        "flags": if cfg!(target_arch = "x86_64") { flags } else { None },
        "files": { "motori.json": read("motori.json"), "versioni.json": read("versioni.json") },
        // Solo nelle prove: le tablebase finte da scaricare dal server locale.
        "tablebase": if app.testing { read("tablebase-prova.json") } else { None },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn gz(b: &[u8]) -> Vec<u8> { let mut z = flate2::write::GzEncoder::new(vec![], flate2::Compression::fast()); z.write_all(b).unwrap(); z.finish().unwrap() }

    #[test]
    fn non_si_esce_dalla_cartella_dati() {
        let d = Path::new("/dati");
        for p in ["/dati/tmp/a", "/dati/engines/x/y"] { assert!(inside(d, Path::new(p), &["tmp", "engines"]), "{p}"); }
        for p in ["/dati", "/dati/tmp", "/dati/motori.json", "/dati/tmp/../../etc/passwd", "/dati/engines/../motori.json", "/etc/passwd", "tmp/a", "/datix/tmp/a", "/dati/nets/a"] {
            assert!(!inside(d, Path::new(p), &["tmp", "engines"]), "{p}");
        }
    }
    #[test]
    fn si_cancellano_solo_i_file_scaricati_e_la_cartella_delle_tablebase() {
        let d = Path::new("/dati");
        for p in ["/dati/tmp/a", "/dati/engines/x", "/dati/nets/n.pb.gz", "/dati/tablebase/KRvK.rtbw", "/dati/tablebase"] { assert!(removable(d, Path::new(p)), "{p}"); }
        for p in ["/dati", "/dati/motori.json", "/dati/engines", "/dati/tablebase/../motori.json", "/dati/tablebase/..", "/etc/passwd", "/datix/tablebase", "/dati/webview/x"] {
            assert!(!removable(d, Path::new(p)), "{p}");
        }
    }
    #[test]
    fn la_pagina_non_puo_mettere_in_elenco_programmi_qualsiasi() {
        let d = Path::new("/dati");
        let old = programs(d, &json!({ "engines": [{ "path": "/mio/motore", "args": ["-x"] }], "lc0": { "path": "/usr/bin/lc0" } }));
        let picked = HashSet::from([PathBuf::from("/scelto")]);
        let try_one = |path: &str, args: Value| may_list(d, &old, &picked, &json!({ "engines": [{ "path": path, "args": args }] }));
        for (p, a) in [("engines/sf/stockfish", json!([])), ("/mio/motore", json!(["-x"])), ("/mio/motore", json!([])), ("/usr/bin/lc0", json!([])), ("/scelto", Value::Null), ("/scelto", json!(["hub"])), ("engines/scan/scan", json!(["hub"]))] { assert!(try_one(p, a).is_ok(), "{p}"); }
        for (p, a) in [("/bin/sh", json!([])), ("../fuori", json!([])), ("/scelto", json!(["-c", "x"])), ("/scelto", json!(["hub", "x"])), ("/bin/sh", json!(["hub"])), ("engines/sf/stockfish", json!(["x"])), ("/mio/motore", json!(["-y"])), ("tmp/x", json!([]))] { assert!(try_one(p, a).is_err(), "{p}"); }
        assert!(may_list(d, &old, &picked, &json!({ "engines": [], "lc0": { "path": "/bin/sh" } })).is_err());
    }
    #[test]
    fn archivi_buoni_e_cattivi() {
        let t = tempfile::tempdir().unwrap();
        let (f, out) = (t.path().join("f"), t.path().join("x"));
        // tar: il file normale esce, il collegamento no
        let mut b = tar::Builder::new(vec![]);
        let mut h = tar::Header::new_gnu(); h.set_size(4); h.set_mode(0o644); b.append_data(&mut h, "sf/stockfish", &b"ciao"[..]).unwrap();
        let mut l = tar::Header::new_gnu(); l.set_entry_type(tar::EntryType::Symlink); l.set_size(0); b.append_link(&mut l, "sf/link", "/etc/passwd").unwrap();
        fs::write(&f, gz(&b.into_inner().unwrap())).unwrap();
        assert_eq!(extract(&f, "a.tar.gz", &out).unwrap(), ["sf/stockfish"]);
        assert!(!out.join("sf/link").exists());
        // zip con un percorso che esce
        let mut z = zip::ZipWriter::new(io::Cursor::new(vec![]));
        z.start_file("../fuori", zip::write::SimpleFileOptions::default()).unwrap(); z.write_all(b"x").unwrap();
        fs::write(&f, z.finish().unwrap().into_inner()).unwrap();
        assert_eq!(extract(&f, "a.zip", &t.path().join("y")).unwrap_err(), "archivio non valido");
        assert!(!t.path().join("fuori").exists());
        // 7z come quello di Pikafish: la rete resta accanto al motore; un "../" viene rifiutato
        let fx = Path::new(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures");
        let mut got = extract(&fx.join("buono.7z"), "Pikafish.7z", &t.path().join("p")).unwrap(); got.sort();
        assert_eq!(got, ["pf/pikafish", "pf/pikafish.nnue"]);
        assert_eq!(fs::read(t.path().join("p/pf/pikafish")).unwrap(), b"ciao");
        assert_eq!(extract(&fx.join("fuori.7z"), "a.7z", &t.path().join("q/r")).unwrap_err(), "archivio non valido");
        assert!(!t.path().join("q/fuori").exists());
        // rotti, e nomi strani
        fs::write(&f, b"non un archivio").unwrap();
        for n in ["a.zip", "a.tar.gz", "a.7z"] { assert_eq!(extract(&f, n, &t.path().join("z")).unwrap_err(), "archivio non valido"); }
        assert!(extract(&f, "../a", &out).is_err());
        assert_eq!(extract(&f, "motore", &t.path().join("w")).unwrap(), ["motore"]);
    }
    #[test]
    fn reti() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("n");
        let good = gz(&[&[0x0d, 0xc0, 1, 0, 0][..], &[7; 5000][..]].concat());
        fs::write(&f, &good).unwrap(); assert!(net_ok(&f).is_ok());
        fs::write(&f, &good[..good.len() - 6]).unwrap(); assert_eq!(net_ok(&f).unwrap_err(), "il file della rete è danneggiato");
        fs::write(&f, gz(b"<html>")).unwrap(); assert_eq!(net_ok(&f).unwrap_err(), "il file scaricato non è una rete Leela");
    }
}
