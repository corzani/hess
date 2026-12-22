//! Starts the engines and passes lines of text. Nothing about chess is known here.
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
    /// Who can still be written to.
    live: HashMap<u32, ChildStdin>,
    /// Every process, until it has really finished: none must be left at shutdown.
    procs: HashMap<u32, Proc>,
    closing: bool,
}
pub type Shared = Arc<Mutex<Engines>>;

#[tauri::command(async)]
pub fn engine_start(app: State<App>, shared: State<Shared>, path: PathBuf, args: Vec<String>, on: Channel<Event>) -> Result<u32, String> {
    if !may_start(&app.dir, &app.picked.lock().unwrap(), &programs(&app.dir, &saved(&app.dir)), &path, &args) {
        return Err("engine not listed".into());
    }
    let mut cmd = Command::new(&path);
    cmd.args(&args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    if let Some(d) = path.parent() {
        cmd.current_dir(d);
    }
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // no black window
    #[cfg(target_os = "linux")]
    crate::cage::enclose(&mut cmd, &cage_for(&app, &path, &args));
    start(shared.inner(), cmd, move |e| { let _ = on.send(e); })
}
/// What the engine may see. In tests the engines are scripts run by Node and write a log in the data folder:
/// CHESS_CAGE_ALLOW adds Node's folders (read only) and the data folder becomes writable; never outside test mode.
#[cfg(target_os = "linux")]
fn cage_for(app: &App, path: &std::path::Path, args: &[String]) -> crate::cage::Allowed {
    let extra: Vec<PathBuf> = if app.testing { std::env::var_os("CHESS_CAGE_ALLOW").map(|v| std::env::split_paths(&v).collect()).unwrap_or_default() } else { vec![] };
    let mut a = crate::cage::allowed(path, args, &app.dir, &extra);
    if app.testing { a.write.push(app.dir.clone()); }
    a
}
/// Only engines we downloaded (also during the test) or that the user chose, with the app's arguments,
/// or already listed with those arguments.
fn may_start(dir: &std::path::Path, picked: &HashSet<PathBuf>, listed: &HashSet<(PathBuf, Vec<String>)>, path: &PathBuf, args: &[String]) -> bool {
    let ours = plain(args) && (inside(dir, path, &["engines", "tmp"]) || picked.contains(path));
    ours || listed.iter().any(|(p, a)| p == path && a == args)
}
fn start(shared: &Shared, mut cmd: Command, on: impl Fn(Event) + Send + 'static) -> Result<u32, String> {
    let mut s = shared.lock().unwrap(); // before starting: so shutdown either sees it listed or prevents it
    if s.closing { return Err("shutting down".into()); }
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
        // What piles up while the page is busy goes out in one block.
        while let Ok(first) = rx.recv() {
            let mut lines = vec![first];
            lines.extend(rx.try_iter());
            on(Event::Lines(lines));
        }
        // With no output left it is useless: if it does not end by itself, it is closed.
        shared.lock().unwrap().live.remove(&id);
        let why = match end(&child, GRACE) {
            Ok(s) => match s.code() { Some(c) => format!("exited with code {c}"), None => "killed".into() },
            Err(e) => e.to_string(),
        };
        shared.lock().unwrap().procs.remove(&id);
        on(Event::Exit(why));
    });
    Ok(id)
}

/// Not every engine writes valid UTF-8: an odd line must not close the channel.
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
        None => Err("engine closed".into()),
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
/// Waits for it to end by itself; after the timeout it is killed, and it returns only when it has really finished.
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
/// `closing`: the program is exiting, and from here on nothing starts any more.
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

    /// A shell "engine". Returns id, pid and the events.
    fn sh(shared: &Shared, script: &str) -> (u32, u32, mpsc::Receiver<Event>) {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", script]).stdin(Stdio::piped()).stdout(Stdio::piped());
        let (tx, rx) = mpsc::channel();
        let id = start(shared, cmd, move |e| { let _ = tx.send(e); }).unwrap();
        let pid = shared.lock().unwrap().procs[&id].lock().unwrap().id();
        (id, pid, rx)
    }
    #[test]
    fn only_allowed_engines_start_and_scan_with_its_argument() {
        let d = std::path::Path::new("/data");
        let picked = HashSet::from([PathBuf::from("/picked/scan")]);
        let listed = HashSet::from([(PathBuf::from("/my/engine"), vec!["-x".to_string()])]);
        let ok = |p: &str, a: &[&str]| may_start(d, &picked, &listed, &PathBuf::from(p), &a.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        for (p, a) in [("/picked/scan", &[][..]), ("/picked/scan", &["hub"][..]), ("/data/engines/x/sf", &[][..]), ("/data/tmp/scan", &["hub"][..]), ("/my/engine", &["-x"][..])] { assert!(ok(p, a), "{p} {a:?}"); }
        for (p, a) in [("/bin/sh", &[][..]), ("/bin/sh", &["hub"][..]), ("/picked/scan", &["-c", "x"][..]), ("/picked/scan", &["hub", "x"][..]), ("/my/engine", &[][..]), ("/data/nets/x", &[][..])] { assert!(!ok(p, a), "{p} {a:?}"); }
    }
    fn running(pid: u32) -> bool { std::path::Path::new(&format!("/proc/{pid}")).exists() }
    fn exit(rx: &mpsc::Receiver<Event>) -> String { loop { if let Event::Exit(w) = rx.recv_timeout(Duration::from_secs(5)).unwrap() { return w; } } }
    /// Ignores "quit" and the closing of its input.
    const STUBBORN: &str = "echo ok; while :; do sleep 0.05; done";

    #[test]
    fn closing_leaves_nobody_not_even_one_already_shutting_down() {
        let s = Shared::default();
        let (a, pa, _ra) = sh(&s, STUBBORN);
        let (_, pb, _rb) = sh(&s, STUBBORN);
        stop(&s, a);
        stop_all(&s, true);
        assert!(!running(pa) && !running(pb));
        assert_eq!(start(&s, { let mut c = Command::new("sh"); c.stdin(Stdio::piped()).stdout(Stdio::piped()); c }, |_| {}).unwrap_err(), "shutting down");
    }
    #[test]
    fn one_that_closes_its_output_but_keeps_running_is_killed() {
        let s = Shared::default();
        let (_, pid, rx) = sh(&s, "exec >&-; while :; do sleep 0.05; done");
        assert_eq!(exit(&rx), "killed");
        assert!(!running(pid) && s.lock().unwrap().procs.is_empty());
    }
    #[test]
    fn normal_exit_and_crash() {
        let s = Shared::default();
        let (id, _, rx) = sh(&s, "read x; echo \"$x\"; exit 0");
        stop(&s, id);
        assert!(matches!(rx.recv().unwrap(), Event::Lines(l) if l == ["quit"]));
        assert_eq!(exit(&rx), "exited with code 0");
        assert_eq!(exit(&sh(&s, "exit 3").2), "exited with code 3");
    }
}
