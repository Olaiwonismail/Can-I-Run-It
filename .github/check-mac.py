"""Runs the installed command and checks what it says about this computer.

Usage: python3 check-mac.py path/to/can-i-run-it
"""
import fcntl, json, os, platform, pty, re, select, signal, struct, subprocess, sys, termios, time

CMD = os.path.abspath(sys.argv[1])
failed = []


def check(what, ok, detail=''):
    print(f"{'ok  ' if ok else 'FAIL'} {what}{f': {detail}' if detail else ''}", flush=True)
    if not ok:
        failed.append(what)


def interactive():
    """Opens the full-screen view in a real terminal, opens the details and quits."""
    pid, fd = pty.fork()
    if pid == 0:
        os.environ.update(TERM='xterm-256color', TERM_PROGRAM='Apple_Terminal', LANG='en_US.UTF-8')
        os.environ.pop('CI', None)                # Ink draws only the last frame when it sees CI
        fcntl.ioctl(1, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 120, 0, 0))
        os.execv(CMD, [CMD, '--offline'])
    text, start, keys = b'', time.time(), [b'\x1b[C', b'q']
    due = None
    while time.time() - start < 40:
        if select.select([fd], [], [], 0.2)[0]:
            try:
                data = os.read(fd, 65536)
            except OSError:                       # Linux reports the end this way
                break
            if not data:
                break
            text += data
        if due is None and b'Speed source' in text:
            due = time.time() + 1
        if due and keys and time.time() > due:
            os.write(fd, keys.pop(0))
            due = time.time() + 1.5
    else:
        os.kill(pid, signal.SIGKILL)
    status = os.waitpid(pid, 0)[1]
    return os.waitstatus_to_exitcode(status), re.sub(r'\x1b\[[0-9;?]*[a-zA-Z]', '', text.decode('utf8', 'replace'))


report = subprocess.run([CMD, '--plain'], capture_output=True, text=True, timeout=120)
print(report.stdout, report.stderr)
check('printed report', report.returncode == 0 and 'MODELS THAT FIT YOUR PC' in report.stdout, f'exit {report.returncode}')

data = json.loads(subprocess.run([CMD, '--json', '--offline'], capture_output=True, text=True, timeout=60, check=True).stdout)
hw, fits = data['hardware'], [m for m in data['models'] if m['best']['fits']]
ram = hw['ram']
memory = os.sysconf('SC_PAGE_SIZE') * os.sysconf('SC_PHYS_PAGES') / 1e9
source = 'assumed' if ram['assumed'] else 'timed' if ram.get('timed') else 'known'
check('processor', hw['cpu']['name'] not in ('', 'Unknown CPU') and bool(hw['cpu']['cores']), f"{hw['cpu']['name']}, {hw['cpu']['cores']} cores")
check('RAM size', abs(ram['total'] - memory) < 0.5, f"{ram['total']:.1f} GB, system says {memory:.1f}")
check('RAM speed', ram['bandwidth'] > 3 and source != 'assumed', f"{ram['bandwidth']} GB/s ({source})")
check('disk space', (hw['diskFree'] or 0) > 0, f"{hw['diskFree']:.0f} GB")
check('some models fit', len(fits) > 0, f"{len(fits)} of {len(data['models'])}")
if platform.system() == 'Darwin':
    apple = platform.machine() == 'arm64'
    check('system name', hw['os'].startswith('macOS '), hw['os'])
    check('Apple chip or Intel', hw['unified'] == apple, 'Apple' if hw['unified'] else 'Intel')
    check('models run on the right part', all(m['best']['where'] == ('GPU' if apple else 'CPU') for m in fits))

code, text = interactive()
check('interactive view', code == 0 and 'YOUR PC' in text and 'Speed source' in text, f'exit {code}')
if code or 'YOUR PC' not in text:
    print(text[-3000:])
sys.exit(f"{len(failed)} failed: {', '.join(failed)}" if failed else 0)
