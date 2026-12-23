"""Small encoded fixtures, never product examples or fabricated AI evidence.

The face fixture is a motion/noise-transformed public-domain NASA photograph,
not a camera recording. Independent Big Buck Bunny footage is downloaded by
scripts/download-independent-fixture.py. All derived media stays ignored.
"""

import base64
import hashlib
import json
import subprocess
import sys
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services/api"))
from studio.media import run_ffmpeg

DEST = ROOT / ".cache/platform-fixtures"
DEST.mkdir(parents=True, exist_ok=True)
image = DEST / "astronaut.png"
expected = "88431cd9653ccd539741b555fb0a46b61558b301d4110412b5bc28b5e3ea6cb5"
if not image.exists() or hashlib.sha256(image.read_bytes()).hexdigest() != expected:
    request = Request(
        "https://api.github.com/repos/scikit-image/scikit-image/git/blobs/834cda0012478c5edc8d43bade96d315dedeaab4",
        headers={"User-Agent": "VideoStudio-fixture-verification"},
    )
    with urlopen(request, timeout=45) as response:
        image.write_bytes(base64.b64decode(json.load(response)["content"]))
    assert hashlib.sha256(image.read_bytes()).hexdigest() == expected

independent = ROOT / "tests/fixtures/big-buck-bunny.mp4"
if not independent.exists():
    subprocess.run(
        [sys.executable, ROOT / "scripts/download-independent-fixture.py"], check=True
    )


def encode(name, args, duration=6):
    target = DEST / (name + ".mp4")
    run_ffmpeg(
        [
            *args,
            "-t",
            str(duration),
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-movflags",
            "+faststart",
            target,
        ],
        duration,
    )
    print(name, target.stat().st_size)


encode(
    "stable",
    [
        "-loop",
        "1",
        "-framerate",
        "24",
        "-i",
        image,
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000",
        "-vf",
        "scale=512:512",
    ],
)
source = DEST / "stable.mp4"
encode(
    "shaky",
    ["-i", source, "-vf", "crop=448:448:x=32+20*sin(n*0.87):y=32+16*cos(n*0.71)"],
)
encode(
    "dark", ["-ss", "4", "-i", independent, "-vf", "scale=640:-2,eq=brightness=-0.6"]
)
encode(
    "overexposed",
    ["-ss", "4", "-i", independent, "-vf", "scale=640:-2,eq=brightness=0.6"],
)
encode("noisy", ["-i", source, "-vf", "noise=alls=22:allf=t+u:all_seed=42"])
encode("blurred", ["-i", source, "-vf", "gblur=sigma=2"])
encode("tinted", ["-i", source, "-vf", "colorbalance=rs=0.10:gs=-0.02:bs=-0.06"])
encode(
    "noisy-audio",
    [
        "-i",
        source,
        "-f",
        "lavfi",
        "-i",
        "anoisesrc=color=white:amplitude=0.03:seed=17:sample_rate=48000",
        "-filter_complex",
        "[0:a]volume=0.25[voice];[voice][1:a]amix=inputs=2:duration=first:normalize=0[a]",
        "-map",
        "0:v:0",
        "-map",
        "[a]",
    ],
)
encode("silence", ["-i", source, "-af", "volume=enable='between(t,1,3)':volume=0"])
encode(
    "long",
    ["-stream_loop", "-1", "-i", source, "-vf", "scale=128:128,fps=12"],
    duration=120,
)
metadata = {
    "astronaut": {
        "sha256": expected,
        "git_blob": "834cda0012478c5edc8d43bade96d315dedeaab4",
        "source_revision": "a160f384523ac70173d069954b7084bee79fb68e",
        "license_evidence": "scikit-image v0.24.0 skimage/data/_fetchers.py astronaut(): NASA photograph; no known restrictions, public domain.",
        "kind": "photo-derived motion/quality fixtures, not filmed camera/speech validation",
    },
    "speech": "No speech-model weights are staged. No synthetic transcript is used as inference evidence.",
}
(DEST / "provenance.json").write_text(json.dumps(metadata, indent=2))
