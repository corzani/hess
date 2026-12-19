//! Rete: solo HTTPS, e solo verso i siti da cui il catalogo scarica.
use crate::{files::{inside, text}, App};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{atomic::{AtomicBool, Ordering}, mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{ipc::Channel, State};

const HOSTS: [&str; 4] = ["api.github.com", "github.com", "storage.lczero.org", "tablebase.lichess.ovh"];
const STALL: Duration = Duration::from_secs(30);
pub type Cancels = Mutex<HashMap<u32, Arc<AtomicBool>>>;

/// Durante i test si parla solo con questo computer: nessuna prova può uscire in rete.
pub fn allowed(url: &str, testing: bool) -> bool {
    if testing { return url.starts_with("http://127.0.0.1:"); }
    HOSTS.iter().any(|h| url.strip_prefix("https://").and_then(|u| u.strip_prefix(h)).is_some_and(|rest| rest.starts_with('/')))
}
fn agent(testing: bool) -> ureq::Agent {
    ureq::Agent::config_builder().https_only(!testing).http_status_as_error(false).user_agent("chess-gui")
        .timeout_connect(Some(Duration::from_secs(20))).timeout_recv_response(Some(STALL)).build().into()
}

#[tauri::command]
pub async fn get_json(app: State<'_, App>, url: String) -> Result<Value, String> {
    let testing = app.testing;
    if !allowed(&url, testing) { return Err("indirizzo non permesso".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let mut r = agent(testing).get(&url).header("accept", "application/vnd.github+json").config().timeout_global(Some(Duration::from_secs(20))).build().call().map_err(text)?;
        let status = r.status().as_u16();
        let body = if r.status().is_success() { Some(r.body_mut().with_config().limit(20_000_000).read_to_string().map_err(text)?) } else { None };
        Ok(json!({ "status": status, "json": body.and_then(|b| serde_json::from_str::<Value>(&b).ok()) }))
    }).await.map_err(text)?
}

#[derive(Clone, serde::Serialize)]
pub struct Progress { done: u64, total: u64 }

#[tauri::command]
pub async fn download(app: State<'_, App>, cancels: State<'_, Cancels>, id: u32, url: String, dest: PathBuf, sha256: Option<String>, on: Channel<Progress>) -> Result<(), String> {
    if !allowed(&url, app.testing) { return Err("indirizzo non permesso".into()); }
    if !inside(&app.dir, &dest, &["tmp"]) { return Err("percorso non permesso".into()); }
    let stop = Arc::new(AtomicBool::new(false));
    cancels.lock().unwrap().insert(id, stop.clone());
    let testing = app.testing;
    let r = tauri::async_runtime::spawn_blocking(move || fetch(testing, &url, &dest, sha256.as_deref(), &stop, STALL, |done, total| { let _ = on.send(Progress { done, total }); })).await.map_err(text);
    cancels.lock().unwrap().remove(&id);
    r?
}
#[tauri::command]
pub fn cancel_download(cancels: State<Cancels>, id: u32) { if let Some(c) = cancels.lock().unwrap().get(&id) { c.store(true, Ordering::Relaxed); } }

enum Step { Total(u64), Data(Vec<u8>), End }

/// La lettura sta in un altro thread: se la connessione si pianta, qui ce ne accorgiamo e si può annullare comunque.
pub fn fetch(testing: bool, url: &str, dest: &Path, sha: Option<&str>, stop: &AtomicBool, stall: Duration, progress: impl Fn(u64, u64)) -> Result<(), String> {
    let (tx, rx) = mpsc::sync_channel::<Result<Step, String>>(16);
    let from = url.to_string();
    std::thread::spawn(move || {
        let run = || -> Result<(), String> {
            let r = agent(testing).get(&from).header("accept-encoding", "identity").call().map_err(text)?;
            if !r.status().is_success() { return Err(format!("il server ha risposto {}", r.status().as_u16())); }
            let total = r.headers().get("content-length").and_then(|v| v.to_str().ok()?.parse().ok()).unwrap_or(0);
            let gone = |_| "annullato".to_string();
            tx.send(Ok(Step::Total(total))).map_err(gone)?;
            let mut body = r.into_body().into_reader();
            let mut buf = vec![0; 64 * 1024];
            loop {
                match body.read(&mut buf) {
                    Ok(0) => return tx.send(Ok(Step::End)).map_err(gone),
                    Ok(n) => tx.send(Ok(Step::Data(buf[..n].to_vec()))).map_err(gone)?,
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                    Err(_) => return Err("download incompleto".into()),
                }
            }
        };
        if let Err(e) = run() { let _ = tx.send(Err(e)); }
    });
    let mut file = std::fs::File::create(dest).map_err(text)?;
    let (mut hash, mut done, mut total) = (Sha256::new(), 0u64, 0u64);
    let (mut alive, mut shown) = (Instant::now(), None::<Instant>);
    loop {
        if stop.load(Ordering::Relaxed) { return Err("annullato".into()); }
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(Err(e)) => return Err(e),
            Ok(Ok(Step::Total(n))) => { total = n; alive = Instant::now(); }
            Ok(Ok(Step::Data(b))) => {
                alive = Instant::now();
                hash.update(&b);
                file.write_all(&b).map_err(text)?;
                done += b.len() as u64;
                if shown.is_none_or(|t| t.elapsed() > Duration::from_millis(100)) { progress(done, total); shown = Some(Instant::now()); }
            }
            Ok(Ok(Step::End)) => break,
            Err(mpsc::RecvTimeoutError::Timeout) if alive.elapsed() > stall => return Err("la connessione si è fermata".into()),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => return Err("download incompleto".into()),
        }
    }
    progress(done, total);
    file.flush().map_err(text)?;
    if total > 0 && done != total { return Err("download incompleto".into()); }
    let got: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if sha.is_some_and(|s| !s.eq_ignore_ascii_case(&got)) { return Err("il file scaricato non corrisponde alla firma SHA-256 pubblicata: scartato".into()); }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// Risponde una volta con questi byte, poi tiene aperta la connessione per `hang`.
    fn server(reply: Vec<u8>, hang: Duration) -> String {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/f", l.local_addr().unwrap());
        std::thread::spawn(move || { let (mut s, _) = l.accept().unwrap(); let _ = s.read(&mut [0; 4096]); let _ = s.write_all(&reply); std::thread::sleep(hang); });
        url
    }
    fn get(reply: &str, hang: u64, sha: Option<&str>, stop: bool) -> Result<Vec<u8>, String> {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("f");
        fetch(true, &server(reply.as_bytes().to_vec(), Duration::from_millis(hang)), &f, sha, &AtomicBool::new(stop), Duration::from_millis(400), |_, _| {})?;
        Ok(std::fs::read(f).unwrap())
    }
    #[test]
    fn solo_i_siti_del_catalogo_e_solo_https() {
        for u in ["https://github.com/a/b", "https://api.github.com/repos/x", "https://storage.lczero.org/files/x", "https://tablebase.lichess.ovh/tables/standard/3-4-5-wdl/KRvK.rtbw"] { assert!(allowed(u, false), "{u}"); assert!(!allowed(u, true), "{u}"); }
        for u in ["http://github.com/a", "https://github.com.cattivo.it/a", "https://github.com@cattivo.it/", "https://cattivo.it/github.com/", "https://tablebase.lichess.ovh.cattivo.it/x", "http://127.0.0.1:80/", "file:///etc/passwd"] { assert!(!allowed(u, false), "{u}"); }
        assert!(allowed("http://127.0.0.1:4000/x", true)); assert!(!allowed("http://127.0.0.1.cattivo.it/", true));
    }
    #[test]
    fn firma_giusta_sbagliata_e_risposte_storte() {
        let ok = "HTTP/1.1 200 OK\r\ncontent-length: 4\r\nconnection: close\r\n\r\nciao";
        assert_eq!(get(ok, 0, Some("B133A0C0E9BEE3BE20163D2AD31D6248DB292AA6DCB1EE087A2AA50E0FC75AE2"), false).unwrap(), b"ciao");
        assert!(get(ok, 0, Some(&"0".repeat(64)), false).unwrap_err().contains("SHA-256"));
        assert_eq!(get("HTTP/1.1 404 No\r\ncontent-length: 0\r\n\r\n", 0, None, false).unwrap_err(), "il server ha risposto 404");
        assert_eq!(get("HTTP/1.1 200 OK\r\ncontent-length: 99\r\n\r\nciao", 0, None, false).unwrap_err(), "download incompleto");
    }
    #[test]
    fn connessione_piantata_e_annullamento() {
        let half = "HTTP/1.1 200 OK\r\ncontent-length: 99\r\n\r\nciao";
        assert_eq!(get(half, 3000, None, false).unwrap_err(), "la connessione si è fermata");
        assert_eq!(get(half, 3000, None, true).unwrap_err(), "annullato");
    }
    /// L'unica prova che esce in rete: HTTPS vero e rinvio di GitHub. A mano: scripts/costruisci.sh cargo test -- --ignored
    #[test]
    #[ignore]
    fn rete_vera() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("maia");
        let url = "https://github.com/CSSLab/maia-chess/releases/download/v1.0/maia-1500.pb.gz";
        fetch(false, url, &f, None, &AtomicBool::new(false), STALL, |_, _| {}).unwrap();
        crate::files::net_ok(&f).unwrap();
        println!("{} byte", std::fs::metadata(&f).unwrap().len());
    }
}
