//! The engines' cage (Linux): an engine runs without network and sees only the files it needs
//! (the system's libraries, its own folder, the nets and the tablebases). A malicious or compromised engine
//! cannot read the user's files, write anywhere or send anything out.
//! Files: Landlock (kernel 5.13 and later). Network: a network namespace of its own, with nothing in it;
//! where namespaces are not allowed, Landlock closes TCP (kernel 6.7 and later).
//! Whatever the kernel lacks is simply not applied: `level()` says what is in force, and the interface shows it.
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

const CREATE_RULESET: libc::c_long = 444;
const ADD_RULE: libc::c_long = 445;
const RESTRICT_SELF: libc::c_long = 446;
const RULE_PATH_BENEATH: libc::c_int = 1;
const CREATE_RULESET_VERSION: u32 = 1;

const EXECUTE: u64 = 1 << 0;
const WRITE_FILE: u64 = 1 << 1;
const READ_FILE: u64 = 1 << 2;
const READ_DIR: u64 = 1 << 3;
/// Every right on files of Landlock version 1 (up to "make symlink").
const ALL_V1: u64 = (1 << 13) - 1;
const REFER: u64 = 1 << 13;
const TRUNCATE: u64 = 1 << 14;
const IOCTL_DEV: u64 = 1 << 15;
const NET_BIND_TCP: u64 = 1 << 0;
const NET_CONNECT_TCP: u64 = 1 << 1;
const SCOPE_ABSTRACT_UNIX: u64 = 1 << 0;
const SCOPE_SIGNAL: u64 = 1 << 1;

#[repr(C)]
struct RulesetAttr { fs: u64, net: u64, scoped: u64 }
#[repr(C, packed)]
struct PathBeneath { allowed: u64, parent_fd: i32 }

/// What the cage can do on this computer.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
pub struct Level { pub files: bool, pub network: bool }

fn abi() -> i64 {
    // SAFETY: the documented way to ask the version: no attribute, size 0.
    unsafe { libc::syscall(CREATE_RULESET, std::ptr::null::<RulesetAttr>(), 0usize, CREATE_RULESET_VERSION) }
}
fn fs_rights(abi: i64) -> u64 {
    ALL_V1 | if abi >= 2 { REFER } else { 0 } | if abi >= 3 { TRUNCATE } else { 0 } | if abi >= 5 { IOCTL_DEV } else { 0 }
}
/// A network namespace of its own can be made (not, for example, inside some containers).
fn own_network() -> bool {
    static OK: OnceLock<bool> = OnceLock::new();
    *OK.get_or_init(|| {
        let mut c = Command::new("/bin/sh");
        c.args(["-c", "exit 0"]);
        // SAFETY: unshare is a plain system call, allowed between fork and exec.
        unsafe { c.pre_exec(|| if libc::unshare(libc::CLONE_NEWUSER | libc::CLONE_NEWNET) == 0 { Ok(()) } else { Err(std::io::Error::last_os_error()) }); }
        c.status().is_ok_and(|s| s.success())
    })
}
pub fn level() -> Level {
    let abi = abi();
    Level { files: abi >= 1, network: own_network() || abi >= 4 }
}

/// What an engine may see: `read` (and run) and `write`. Paths that do not exist are left out.
pub struct Allowed { pub read: Vec<PathBuf>, pub write: Vec<PathBuf> }

/// The system's folders (libraries, configuration, devices and information on the processor), never the user's.
const SYSTEM: &[&str] = &["/usr", "/lib", "/lib32", "/lib64", "/bin", "/sbin", "/etc", "/opt", "/app", "/nix/store", "/gnu/store", "/proc", "/sys"];

/// For an engine: the system, its own folder, the folders of files named in its arguments, the downloaded nets and tablebases,
/// plus `extra` (tests only). The data folder itself, with the user's games and settings, is not among them.
pub fn allowed(program: &Path, args: &[String], data: &Path, extra: &[PathBuf]) -> Allowed {
    let mut read: Vec<PathBuf> = SYSTEM.iter().map(PathBuf::from).collect();
    read.extend(program.parent().map(Path::to_path_buf));
    for a in args {
        let p = Path::new(a.split_once('=').map_or(a.as_str(), |(_, v)| v));
        if p.is_absolute() && p.exists() { read.push(if p.is_dir() { p.to_path_buf() } else { p.parent().unwrap_or(p).to_path_buf() }); }
    }
    read.extend(["nets", "tablebase", "engines"].map(|d| data.join(d)));
    read.extend(extra.iter().cloned());
    Allowed { read, write: vec![PathBuf::from("/dev")] }
}

/// The rules, prepared before starting (in the child only allocation-free calls may be made). None = no Landlock.
fn ruleset(a: &Allowed, abi: i64, close_tcp: bool) -> Option<OwnedFd> {
    if abi < 1 { return None; }
    let fs = fs_rights(abi);
    let attr = RulesetAttr { fs, net: if close_tcp && abi >= 4 { NET_BIND_TCP | NET_CONNECT_TCP } else { 0 }, scoped: if abi >= 6 { SCOPE_ABSTRACT_UNIX | SCOPE_SIGNAL } else { 0 } };
    let size = if abi >= 6 { 24 } else if abi >= 4 { 16 } else { 8 };
    // SAFETY: attr lives for the call and size never exceeds it.
    let fd = unsafe { libc::syscall(CREATE_RULESET, &attr as *const RulesetAttr, size as usize, 0u32) };
    if fd < 0 { return None; }
    // SAFETY: the kernel has just given us this descriptor.
    let rules = unsafe { OwnedFd::from_raw_fd(fd as i32) };
    let add = |p: &Path, rights: u64| {
        let Ok(f) = std::fs::File::open(p) else { return };
        // Rights on folders mean nothing on a file: the kernel would refuse the rule.
        let rights = if f.metadata().is_ok_and(|m| m.is_dir()) { rights } else { rights & (EXECUTE | WRITE_FILE | READ_FILE | TRUNCATE | IOCTL_DEV) };
        let rule = PathBeneath { allowed: rights & fs, parent_fd: f.as_raw_fd() };
        // SAFETY: rule lives for the call; an error only means one rule less, that is less access.
        unsafe { libc::syscall(ADD_RULE, rules.as_raw_fd(), RULE_PATH_BENEATH, &rule as *const PathBeneath, 0u32) };
    };
    for p in &a.read { add(p, EXECUTE | READ_FILE | READ_DIR); }
    for p in &a.write { add(p, fs); }
    Some(rules)
}

/// Puts the command in the cage. The rules are applied in the child just before the program starts.
pub fn enclose(cmd: &mut Command, a: &Allowed) {
    let abi = abi();
    let net = own_network();
    let rules = ruleset(a, abi, !net);
    let fd = rules.as_ref().map(|r| r.as_raw_fd());
    // SAFETY: only system calls between fork and exec; the descriptor stays open in the parent until spawn returns,
    // because `rules` is moved into the closure, which lives as long as the command.
    unsafe {
        cmd.pre_exec(move || {
            let _keep = &rules;
            if net && libc::unshare(libc::CLONE_NEWUSER | libc::CLONE_NEWNET) != 0 { return Err(std::io::Error::last_os_error()); }
            if let Some(fd) = fd {
                if libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0 { return Err(std::io::Error::last_os_error()); }
                if libc::syscall(RESTRICT_SELF, fd, 0u32) != 0 { return Err(std::io::Error::last_os_error()); }
            }
            Ok(())
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::process::Stdio;

    fn run(script: &str, a: &Allowed) -> (bool, String) {
        let mut c = Command::new("/bin/sh");
        c.args(["-c", script]).stdout(Stdio::piped()).stderr(Stdio::piped());
        enclose(&mut c, a);
        let o = c.output().unwrap();
        (o.status.success(), String::from_utf8_lossy(&o.stdout).to_string() + &String::from_utf8_lossy(&o.stderr))
    }

    #[test]
    fn an_engine_reads_its_folder_but_not_the_users_files_and_writes_nowhere() {
        let lv = level();
        if !lv.files { eprintln!("no Landlock here: skipped"); return; }
        let t = tempfile::tempdir().unwrap();
        let (data, engine, home) = (t.path().join("data"), t.path().join("data/engines/sf"), t.path().join("home"));
        for d in [&engine, &data.join("nets"), &home] { std::fs::create_dir_all(d).unwrap(); }
        std::fs::write(engine.join("net.nnue"), "net").unwrap();
        std::fs::write(data.join("nets/maia.pb.gz"), "maia").unwrap();
        std::fs::write(data.join("page.json"), "{\"games\":1}").unwrap();
        std::fs::write(home.join("secret.txt"), "secret").unwrap();
        let a = allowed(&engine.join("sf"), &[], &data, &[]);
        let ok = |what: &str, script: String| { let (ok, out) = run(&script, &a); assert!(ok, "{what}: {out}"); };
        let no = |what: &str, script: String| { let (ok, _) = run(&script, &a); assert!(!ok, "{what} should be refused"); };
        ok("its own net", format!("cat {}/net.nnue", engine.display()));
        ok("a downloaded net", format!("cat {}/nets/maia.pb.gz", data.display()));
        ok("the system", "cat /etc/passwd /proc/cpuinfo > /dev/null && ls /usr > /dev/null".into());
        no("the user's files", format!("cat {}/secret.txt", home.display()));
        no("the user's games and settings", format!("cat {}/page.json", data.display()));
        no("listing the user's folder", format!("ls {}", home.display()));
        no("writing in its own folder", format!("echo x > {}/new", engine.display()));
        no("writing in /tmp", format!("echo x > /tmp/caged-{}", std::process::id()));
        // A file named in the arguments (the fake engine of the tests, a net given with --weights=…) is readable.
        let b = allowed(&engine.join("sf"), &[format!("--weights={}", home.join("secret.txt").display())], &data, &[]);
        assert!(run(&format!("cat {}/secret.txt", home.display()), &b).0);
    }

    #[test]
    fn an_engine_has_no_network() {
        if !level().network { eprintln!("no network cage here: skipped"); return; }
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        l.set_nonblocking(true).unwrap();
        let t = tempfile::tempdir().unwrap();
        let a = allowed(Path::new("/bin/sh"), &[], t.path(), &[]);
        // bash's /dev/tcp, or a plain connection attempt with whatever the system has.
        let script = format!("exec 3<>/dev/tcp/127.0.0.1/{port} && echo hi >&3");
        let mut c = Command::new("/bin/bash");
        c.args(["-c", &script]).stdout(Stdio::null()).stderr(Stdio::null());
        enclose(&mut c, &a);
        let ok = c.status().unwrap().success();
        std::thread::sleep(std::time::Duration::from_millis(200));
        let reached = l.accept().is_ok();
        assert!(!ok && !reached, "the caged program reached the network");
        // The same, outside the cage, does reach it: the test is not passing by accident.
        let mut free = Command::new("/bin/bash");
        free.args(["-c", &script]).stdout(Stdio::null()).stderr(Stdio::null());
        assert!(free.status().unwrap().success());
        std::thread::sleep(std::time::Duration::from_millis(100));
        let mut s = l.accept().map(|(s, _)| s).unwrap();
        s.set_nonblocking(false).unwrap();
        let mut b = [0u8; 3];
        s.read_exact(&mut b).unwrap();
        assert_eq!(&b, b"hi\n");
        let _ = s.write_all(b"");
    }

    #[test]
    fn the_cage_lets_a_program_run_and_talk_on_its_input_and_output() {
        if !level().files { return; }
        let t = tempfile::tempdir().unwrap();
        let mut c = Command::new("/bin/sh");
        c.args(["-c", "read x; echo \"got $x\""]).stdin(Stdio::piped()).stdout(Stdio::piped());
        enclose(&mut c, &allowed(Path::new("/bin/sh"), &[], t.path(), &[]));
        let mut ch = c.spawn().unwrap();
        ch.stdin.take().unwrap().write_all(b"uci\n").unwrap();
        let mut out = String::new();
        ch.stdout.take().unwrap().read_to_string(&mut out).unwrap();
        assert_eq!(out, "got uci\n");
    }
}
