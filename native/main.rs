//! Private worker protocol: timeout-ms, scratch flag, executable, argv…
use serde_json::{Value, json};
use std::{
    env,
    ffi::OsString,
    io::{self, Read},
    process::{Child, Command, ExitStatus, Stdio},
    sync::mpsc::{Receiver, TryRecvError, channel},
    thread,
    time::{Duration, Instant},
};

const LIMIT: u64 = 64 * 1024;
type Output = io::Result<Vec<u8>>;

fn capture(stream: impl Read + Send + 'static) -> Receiver<Output> {
    let (tx, rx) = channel();
    thread::spawn(move || {
        let mut data = Vec::new();
        let result = stream.take(LIMIT + 1).read_to_end(&mut data).map(|_| data);
        let _ = tx.send(result);
    });
    rx
}

fn receive(reader: &Receiver<Output>, buffer: &mut Option<Vec<u8>>) -> io::Result<()> {
    if buffer.is_none() {
        match reader.try_recv() {
            Ok(result) => *buffer = Some(result?),
            Err(TryRecvError::Disconnected) => {
                return Err(io::Error::other("output reader stopped"));
            }
            Err(TryRecvError::Empty) => (),
        }
    }
    Ok(())
}

#[cfg(unix)]
fn kill_group(child: &Child) {
    // Only called before reaping the process group leader; its PID cannot yet be reused.
    unsafe { libc::kill(-(child.id() as i32), libc::SIGKILL) };
}

fn terminate(child: &mut Child) {
    #[cfg(unix)]
    kill_group(child);
    let _ = child.kill();
    let _ = child.wait();
}

fn try_finish(child: &mut Child) -> io::Result<Option<ExitStatus>> {
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    {
        // Observe exit without releasing the PID, then clean up leftover group members.
        let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
        let result = unsafe {
            libc::waitid(
                libc::P_PID,
                child.id() as libc::id_t,
                &mut info,
                libc::WEXITED | libc::WNOHANG | libc::WNOWAIT,
            )
        };
        if result < 0 {
            let error = io::Error::last_os_error();
            return if error.kind() == io::ErrorKind::Interrupted {
                Ok(None)
            } else {
                Err(error)
            };
        }
        if unsafe { info.si_pid() } == 0 {
            return Ok(None);
        }
        kill_group(child);
        child.wait().map(Some)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    child.try_wait()
}

fn execute(
    timeout: Duration,
    scratch: bool,
    bin: OsString,
    args: Vec<OsString>,
) -> io::Result<Value> {
    let scratch = scratch
        .then(|| tempfile::Builder::new().prefix("strict-lint-").tempdir())
        .transpose()?;
    let mut command = Command::new(&bin);
    command.args(args.iter().map(|arg| match &scratch {
        Some(dir) if arg == "@scratch" => dir.path().as_os_str(),
        _ => arg.as_os_str(),
    }));
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Ok(json!({"error": "ENOENT"}));
        }
        Err(error) => return Err(error),
    };
    let out = capture(child.stdout.take().expect("piped stdout"));
    let err = capture(child.stderr.take().expect("piped stderr"));
    let (mut stdout, mut stderr) = (None, None);
    let start = Instant::now();
    let outcome = loop {
        if let Err(error) = receive(&out, &mut stdout).and_then(|()| receive(&err, &mut stderr)) {
            terminate(&mut child);
            break Err(error);
        }
        if start.elapsed() >= timeout
            || [&stdout, &stderr]
                .into_iter()
                .flatten()
                .any(|data| data.len() as u64 > LIMIT)
        {
            terminate(&mut child);
            break Ok((1, true));
        }
        // Do not reap a child while descendants may still hold its output pipes.
        if stdout.is_some() && stderr.is_some() {
            match try_finish(&mut child) {
                Ok(Some(status)) => {
                    break Ok((status.code().unwrap_or(1), status.code().is_none()));
                }
                Ok(None) => (),
                Err(error) => {
                    terminate(&mut child);
                    break Err(error);
                }
            }
        }
        thread::sleep(Duration::from_millis(5));
    };
    let (code, killed) = outcome?;
    if killed {
        let recover = |reader: &Receiver<Output>, buffer: &mut Option<Vec<u8>>| {
            if buffer.is_none() {
                *buffer = reader
                    .recv_timeout(Duration::from_millis(20))
                    .ok()
                    .and_then(Result::ok);
            }
        };
        recover(&out, &mut stdout);
        recover(&err, &mut stderr);
    }
    let decode = |bytes: Option<Vec<u8>>| {
        let mut bytes = bytes.unwrap_or_default();
        bytes.truncate(LIMIT as usize);
        String::from_utf8_lossy(&bytes).into_owned()
    };
    Ok(json!({"code": code, "killed": killed, "stdout": decode(stdout), "stderr": decode(stderr)}))
}

fn main() {
    let mut args = env::args_os().skip(1);
    let timeout = args
        .next()
        .and_then(|arg| arg.to_str()?.parse::<u64>().ok());
    let scratch = args.next();
    let bin = args.next();
    let reply = match (timeout, scratch.as_deref().and_then(|s| s.to_str()), bin) {
        (Some(ms @ 1..=120_000), Some(flag @ ("0" | "1")), Some(bin)) => {
            execute(Duration::from_millis(ms), flag == "1", bin, args.collect())
                .unwrap_or_else(|err| json!({"error": err.to_string()}))
        }
        _ => json!({"error": "Invalid native runner arguments"}),
    };
    println!("{reply}");
}
