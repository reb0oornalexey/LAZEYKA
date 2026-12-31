"""Single backend for the packaged Zapret instance. Never start a third-party init script."""
import fcntl
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import time

BASE = Path('/opt/LAZEYKA/resources/zapret')
RUN = Path('/run/lazeyka-zapret')
LOCK, PID, STOP = RUN / 'owner', RUN / 'pid', RUN / 'stop'
UNIT = 'lazeyka-zapret.service'


def systemd():
    return Path('/run/systemd/system').is_dir() or Path('/proc/1/comm').read_text().strip() == 'systemd'


def owned():
    # A stale PID file cannot prove ownership, and is never used to send signals.
    try:
        with LOCK.open('rb') as handle:
            fcntl.flock(handle, fcntl.LOCK_SH | fcntl.LOCK_NB)
    except FileNotFoundError:
        return False
    except BlockingIOError:
        return True
    return False


def status():
    if not owned():
        return 'inactive', 0
    try:
        pid = int(PID.read_text())
    except (FileNotFoundError, ValueError):
        return 'activating', 0
    return 'active', pid


def firewall(action):
    result = subprocess.run(['/bin/sh', BASE / 'firewall.sh', action], timeout=6,
                            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if result.returncode:
        detail = result.stderr.decode(errors='replace').strip().splitlines()
        if detail:
            raise RuntimeError(detail[-1][:500])
        raise RuntimeError({
            'check': 'Не удалось проверить доступность очереди Zapret.',
            'install': 'Zapret не открыл очередь NFQUEUE или не удалось применить правила nftables.',
            'remove': 'Не удалось удалить сетевые правила Zapret.'
        }[action])


def supervise():
    os.umask(0o022)
    RUN.mkdir(mode=0o755, exist_ok=True)
    with LOCK.open('a') as owner, socket.socket(socket.AF_UNIX) as listener:
        fcntl.flock(owner, fcntl.LOCK_EX | fcntl.LOCK_NB)
        exiting = False

        def finish(*_):
            nonlocal exiting
            exiting = True

        signal.signal(signal.SIGTERM, finish)
        signal.signal(signal.SIGINT, finish)
        PID.unlink(missing_ok=True)
        STOP.unlink(missing_ok=True)
        os.umask(0o077)
        listener.bind(str(STOP))
        os.umask(0o022)
        listener.listen(1)
        listener.settimeout(0.1)
        child = None
        try:
            firewall('remove')
            firewall('check')
            child = subprocess.Popen([
                '/usr/bin/setpriv', '--no-new-privs', '--pdeathsig', 'KILL',
                '--bounding-set=-all,+net_admin,+net_raw,+setgid,+setuid',
                '/bin/sh', BASE / 'engine.sh'
            ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            firewall('install')
            if exiting or child.poll() is not None:
                raise RuntimeError('Zapret завершился во время запуска.')
            PID.write_text(str(child.pid))
            print('ready', flush=True)
            sys.stdout.close()
            while not exiting and child.poll() is None:
                try:
                    conn, _ = listener.accept()
                except socket.timeout:
                    continue
                conn.close()
                break
        finally:
            PID.unlink(missing_ok=True)
            STOP.unlink(missing_ok=True)
            try:
                if child is not None and child.poll() is None:
                    child.terminate()
                    try:
                        child.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        child.kill()
                        child.wait()
            finally:
                firewall('remove')


def start():
    # Do not inherit pkexec's pipes, the caller's environment or control.sh's lock.
    proc = subprocess.Popen(['/usr/bin/python3', '-I', __file__, 'supervise'],
                            start_new_session=True, cwd='/', close_fds=True,
                            env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin'},
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, text=True)
    with proc.stdout:
        reply = proc.stdout.readline().strip()
    if reply != 'ready':
        proc.wait(timeout=10)
        raise RuntimeError(reply or 'Не удалось запустить Zapret без systemd.')


def stop():
    if owned():
        with socket.socket(socket.AF_UNIX) as conn:
            conn.settimeout(2)
            try:
                conn.connect(str(STOP))
            except (FileNotFoundError, ConnectionRefusedError):
                pass  # The worker may already be shutting down.
        deadline = time.monotonic() + 10
        while owned():
            if time.monotonic() >= deadline:
                raise RuntimeError('Zapret не завершился вовремя.')
            time.sleep(0.05)
    firewall('remove')


def main(action):
    if action not in ('show', 'is-active', 'start', 'stop', 'restart', 'supervise'):
        return 2
    if action != 'show' and os.geteuid() != 0:
        return 1
    if systemd():
        if action == 'supervise':
            return 2
        extra = {'show': ['-p', 'ActiveState', '-p', 'MainPID'], 'is-active': ['--quiet']}
        os.execv('/usr/bin/systemctl', ['systemctl', action, UNIT, *extra.get(action, [])])
    if action == 'show':
        state, pid = status()
        print(f'ActiveState={state}\nMainPID={pid}')
    elif action == 'is-active':
        return 0 if status()[0] == 'active' else 3
    elif action == 'supervise':
        supervise()
    else:
        if action in ('stop', 'restart'):
            stop()
        if action in ('start', 'restart'):
            start()
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1]) if len(sys.argv) == 2 else 2)
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        if sys.argv[1:] == ['supervise']:
            if not sys.stdout.closed:
                print(f'Ошибка запуска Zapret: {error}', flush=True)
        else:
            print(error, file=sys.stderr, flush=True)
        sys.exit(1)
