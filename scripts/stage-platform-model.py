"""Record provenance for an already downloaded, exact Git/LFS model checkout.

No network download, remote code, paid API or weight redistribution. This does
not certify model quality or replace the operator's license/security review.
"""

import argparse
import hashlib
import json
import subprocess
from pathlib import Path

MODELS = {
    "qwen": (
        "Qwen/Qwen2.5-VL-7B-Instruct",
        "cc594898137f460bfe9f0759e9844b3ce807cfb5",
        "Apache-2.0",
    ),
    "whisper": (
        "Systran/faster-whisper-tiny",
        "d90ca5fe260221311c53c58e660288d3deb8d356",
        "MIT",
    ),
}
parser = argparse.ArgumentParser()
parser.add_argument("model", choices=MODELS)
parser.add_argument("directory", type=Path)
parser.add_argument(
    "--reviewed-license",
    required=True,
    help="Explicitly reviewed model-card license, not merely the runtime code license.",
)
args = parser.parse_args()
model_id, revision, license_id = MODELS[args.model]
if args.reviewed_license != license_id:
    parser.error("The reviewed license must match this exact supported model.")
root = args.directory.resolve()
actual = subprocess.check_output(
    ["git", "-C", str(root), "rev-parse", "HEAD"], text=True
).strip()
if actual != revision:
    raise SystemExit("The model checkout is not at the pinned, reviewed revision.")
if subprocess.check_output(
    ["git", "-C", str(root), "status", "--porcelain", "--untracked-files=no"], text=True
).strip():
    raise SystemExit(
        "Tracked model files differ from the pinned Git/LFS checkout. Restore and verify them before staging."
    )
if any(
    path.is_symlink()
    for path in root.rglob("*")
    if ".git" not in path.relative_to(root).parts
):
    raise SystemExit(
        "Stage a complete model directory, not symlinks to mutable external files."
    )
if not (root / "README.md").is_file():
    raise SystemExit(
        "Retain the exact model card beside the weights for review and attribution."
    )
weights = (
    list(root.glob("*.safetensors"))
    if args.model == "qwen"
    else list(root.glob("model.bin"))
)
if not weights:
    raise SystemExit(
        "No supported model weights were found. Git LFS pointers are not weights."
    )
for path in weights:
    with path.open("rb") as source:
        if source.read(100).startswith(b"version https://git-lfs.github.com/spec"):
            raise SystemExit("Complete Git LFS downloads on the model host first.")
files = {}
for path in sorted(root.rglob("*")):
    if (
        not path.is_file()
        or path.is_symlink()
        or ".git" in path.relative_to(root).parts
        or path.name == "studio-model.json"
    ):
        continue
    with path.open("rb") as source:
        files[str(path.relative_to(root))] = hashlib.file_digest(
            source, "sha256"
        ).hexdigest()
manifest = {
    "model_id": model_id,
    "revision": revision,
    "license": license_id,
    "files_sha256": files,
    "review_note": "Local exact-revision provenance recorded. Successful actual inference is recorded separately per analysis.",
}
(root / "studio-model.json").write_text(json.dumps(manifest, indent=2) + "\n")
print(
    "Recorded the reviewed revision and file checksums. Run actual inference acceptance tests before enabling the provider in production."
)
