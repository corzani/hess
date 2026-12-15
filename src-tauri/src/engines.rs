//! Avvia i motori e passa righe di testo. Di scacchi qui non si sa nulla.
use crate::{files::{inside, plain, programs, saved}, App};
use std::collections::HashSet;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, ExitStatus, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{ipc::Channel, State};

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Event {
    Lines(Vec<String>),
    Exit(String),
}

type Proc = Arc<Mutex<Child>>;
#[derive(Default)]
pub struct Engines {
    next: u32,
    /// A chi si può ancora scrivere.
    live: HashMap<u32, ChildStdin>,
    /// Ogni processo, finché non è finito davvero: alla chiusura non ne deve restare nessuno.
    procs: HashMap<u32, Proc>,
    closing: bool,
}
pub type Shared = Arc<Mutex<Engines>>;

#[tauri::command(async)]
pub fn engine_start(app: State<App>, shared: State<Shared>, path: PathBuf, args: Vec<String>, on: Channel<Event>) -> Result<u32, String> {
    if !may_start(&app.dir, &app.picked.lock().unwrap(), &programs(&app.dir, &saved(&app.dir)), &path, &args) {
        return Err("motore non in elenco".into());
    }
    let mut cmd = Command::new(&path);
    cmd.args(&args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    if let Some(d) = path.parent() {
        cmd.current_dir(d);
    }
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // niente finestra nera
    start(shared.inner(), cmd, move |e| { let _ = on.send(e); })
}
/// Solo motori scaricati da noi (anche durante il collaudo) o scelti dall'utente, con gli argomenti dell'app,
/// oppure già in elenco con quegli argomenti.
fn may_start(dir: &std::path::Path, picked: &HashSet<PathBuf>, listed: &HashSet<(PathBuf, Vec<String>)>, path: &PathBuf, args: &[String]) -> bool {
    let ours = plain(args) && (inside(dir, path, &["engines", "tmp"]) || picked.contains(path));
    ours || listed.iter().any(|(p, a)| p == path && a == args)
}
fn start(shared: &Shared, mut cmd: Command, on: impl Fn(Event) + Send + 'static) -> Result<u32, String> {
    let mut s = shared.lock().unwrap(); // prima di avviare: così la chiusura o lo vede in elenco o lo impedisce
    if s.closing { return Err("chiusura in corso".into()); }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let (stdin, stdout) = (child.stdin.take().unwrap(), child.stdout.take().unwrap());
    s.next += 1;
    let (id, child) = (s.next, Arc::new(Mutex::new(child)));
    s.live.insert(id, stdin);
    s.procs.insert(id, child.clone());
    drop(s);
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || read_lines(stdout, tx));
    let shared = shared.clone();
    std::thread::spawn(move || {
        // Quello che si accumula mentre la pagina è occupata parte in un blocco solo.
        while let Ok(first) = rx.recv() {
            let mut lines = vec![first];
            lines.extend(rx.try_iter());
            on(Event::Lines(lines));
        }
        // Senza più un'uscita non serve a nulla: se non finisce da sé, lo si chiude.
        shared.lock().unwrap().live.remove(&id);
        let why = match end(&child, GRACE) {
            Ok(s) => match s.code() { Some(c) => format!("uscito con codice {c}"), None => "terminato".into() },
            Err(e) => e.to_string(),
        };
        shared.lock().unwrap().procs.remove(&id);
        on(Event::Exit(why));
    });
    Ok(id)
}

/// Non tutti i motori scrivono UTF-8 valido: una riga strana non deve chiudere il canale.
fn read_lines(out: impl Read, tx: mpsc::Sender<String>) {
    let mut r = BufReader::new(out);
    let mut buf = Vec::new();
    while matches!(r.read_until(b'\n', &mut buf), Ok(n) if n > 0) {
        if tx.send(String::from_utf8_lossy(&buf).trim_end().to_string()).is_err() { break; }
        buf.clear();
    }
}

#[tauri::command(async)]
pub fn engine_write(shared: State<Shared>, id: u32, text: String) -> Result<(), String> {
    match shared.lock().unwrap().live.get_mut(&id) {
        Some(i) => i.write_all(text.as_bytes()).and_then(|_| i.flush()).map_err(|e| e.to_string()),
        None => Err("motore chiuso".into()),
    }
}

#[tauri::command(async)]
pub fn engine_stop(shared: State<Shared>, id: u32) { stop(&shared, id); }
fn stop(shared: &Shared, id: u32) {
    let mut s = shared.lock().unwrap();
    let (stdin, child) = (s.live.remove(&id), s.procs.get(&id).cloned());
    if let (Some(i), Some(c)) = (stdin, child) { std::thread::spawn(move || { quit(i); let _ = end(&c, GRACE); }); }
}

const GRACE: Duration = Duration::from_millis(500);
fn quit(mut i: ChildStdin) { let _ = i.write_all(b"quit\n").and_then(|_| i.flush()); }
/// Aspetta che finisca da sé; scaduto il tempo lo chiude d'autorità, e torna solo quando è finito davvero.
fn end(child: &Proc, grace: Duration) -> std::io::Result<ExitStatus> {
    let limit = Instant::now() + grace;
    loop {
        let mut c = child.lock().unwrap();
        if let Some(s) = c.try_wait()? { return Ok(s); }
        if Instant::now() >= limit { c.kill()?; return c.wait(); }
        drop(c);
        std::thread::sleep(Duration::from_millis(10));
    }
}
/// `closing`: il programma sta uscendo, e da qui in poi non si avvia più nulla.
pub fn stop_all(shared: &Shared, closing: bool) {
    let (inputs, procs): (Vec<_>, Vec<_>) = {
        let mut s = shared.lock().unwrap();
        s.closing |= closing;
        (s.live.drain().map(|(_, i)| i).collect(), s.procs.values().cloned().collect())
    };
    inputs.into_iter().for_each(quit);
    let limit = Instant::now() + GRACE;
    for p in procs { let _ = end(&p, limit.saturating_duration_since(Instant::now())); }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    /// Un "motore" di shell. Restituisce id, pid e gli eventi.
    fn sh(shared: &Shared, script: &str) -> (u32, u32, mpsc::Receiver<Event>) {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", script]).stdin(Stdio::piped()).stdout(Stdio::piped());
        let (tx, rx) = mpsc::channel();
        let id = start(shared, cmd, move |e| { let _ = tx.send(e); }).unwrap();
        let pid = shared.lock().unwrap().procs[&id].lock().unwrap().id();
        (id, pid, rx)
    }
    #[test]
    fn si_avviano_solo_i_motori_permessi_e_scan_col_suo_argomento() {
        let d = std::path::Path::new("/dati");
        let picked = HashSet::from([PathBuf::from("/scelto/scan")]);
        let listed = HashSet::from([(PathBuf::from("/mio/motore"), vec!["-x".to_string()])]);
        let ok = |p: &str, a: &[&str]| may_start(d, &picked, &listed, &PathBuf::from(p), &a.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        for (p, a) in [("/scelto/scan", &[][..]), ("/scelto/scan", &["hub"][..]), ("/dati/engines/x/sf", &[][..]), ("/dati/tmp/scan", &["hub"][..]), ("/mio/motore", &["-x"][..])] { assert!(ok(p, a), "{p} {a:?}"); }
        for (p, a) in [("/bin/sh", &[][..]), ("/bin/sh", &["hub"][..]), ("/scelto/scan", &["-c", "x"][..]), ("/scelto/scan", &["hub", "x"][..]), ("/mio/motore", &[][..]), ("/dati/nets/x", &[][..])] { assert!(!ok(p, a), "{p} {a:?}"); }
    }
    fn running(pid: u32) -> bool { std::path::Path::new(&format!("/proc/{pid}")).exists() }
    fn exit(rx: &mpsc::Receiver<Event>) -> String { loop { if let Event::Exit(w) = rx.recv_timeout(Duration::from_secs(5)).unwrap() { return w; } } }
    /// Ignora "quit" e la chiusura dell'ingresso.
    const STUBBORN: &str = "echo ok; while :; do sleep 0.05; done";

    #[test]
    fn chiudendo_non_resta_nessuno_nemmeno_chi_si_stava_gia_spegnendo() {
        let s = Shared::default();
        let (a, pa, _ra) = sh(&s, STUBBORN);
        let (_, pb, _rb) = sh(&s, STUBBORN);
        stop(&s, a);
        stop_all(&s, true);
        assert!(!running(pa) && !running(pb));
        assert_eq!(start(&s, { let mut c = Command::new("sh"); c.stdin(Stdio::piped()).stdout(Stdio::piped()); c }, |_| {}).unwrap_err(), "chiusura in corso");
    }
    #[test]
    fn chi_chiude_l_uscita_ma_resta_acceso_viene_chiuso() {
        let s = Shared::default();
        let (_, pid, rx) = sh(&s, "exec >&-; while :; do sleep 0.05; done");
        assert_eq!(exit(&rx), "terminato");
        assert!(!running(pid) && s.lock().unwrap().procs.is_empty());
    }
    #[test]
    fn uscita_normale_e_crash() {
        let s = Shared::default();
        let (id, _, rx) = sh(&s, "read x; echo \"$x\"; exit 0");
        stop(&s, id);
        assert!(matches!(rx.recv().unwrap(), Event::Lines(l) if l == ["quit"]));
        assert_eq!(exit(&rx), "uscito con codice 0");
        assert_eq!(exit(&sh(&s, "exit 3").2), "uscito con codice 3");
    }
}
