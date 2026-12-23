"""Stream a test/build log and expose a bounded diagnostic tail in CI annotations.

Only use for disposable CI services/test credentials, never production logs.
This makes actual failures diagnosable when artifact/log download hosts are
restricted; success still requires the underlying command's exit status.
"""

import argparse
import os
import re
import secrets
import subprocess
from collections import deque
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("name")
parser.add_argument("command", nargs=argparse.REMAINDER)
args = parser.parse_args()
if not re.fullmatch(r"[a-z0-9-]+", args.name):
    parser.error("Use a plain CI check name, not a filesystem path.")
command = args.command[1:] if args.command[:1] == ["--"] else args.command
if not command:
    parser.error("A command is required after --.")
folder = Path("artifacts/platform")
folder.mkdir(parents=True, exist_ok=True)
tail = deque(maxlen=24)
marker = secrets.token_hex(16)
ci = os.environ.get("GITHUB_ACTIONS") == "true"
if ci:
    # Dependency/decoder output is data, not workflow control instructions.
    print(f"::stop-commands::{marker}", flush=True)
try:
    with (folder / f"{args.name}.log").open("w") as output:
        process = subprocess.Popen(
            command,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            errors="replace",
        )
        try:
            for line in process.stdout:
                output.write(line)
                print(line, end="", flush=True)
                tail.append(line[-1000:])
            status = process.wait()
        finally:
            process.stdout.close()
except OSError as error:
    tail.append(str(error))
    status = 1
finally:
    if ci:
        print(f"::{marker}::", flush=True)
if ci:
    detail = (f"Exit {status}. " + "".join(tail))[-8000:]
    escaped = detail.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
    print(
        f"::{'error' if status else 'notice'} title={args.name}::{escaped}", flush=True
    )
raise SystemExit(status)
