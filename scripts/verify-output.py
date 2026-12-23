"""Independently decode browser exports with FFmpeg (not the editor's own demuxer)."""
import array
import json
import math
import re
import subprocess
import sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.cache/python'))
import imageio_ffmpeg
ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
files = sys.argv[1:] or ['artifacts/engine-render.webm', 'artifacts/engine-render.mp4', 'artifacts/ui-workflow.mp4', 'artifacts/mobile-workflow.webm']
results = []
for filename in files:
    path = ROOT / filename
    if not path.exists():
        raise SystemExit(f'Missing test output: {filename}')
    decoded = subprocess.run([ffmpeg, '-hide_banner', '-nostats', '-i', str(path), '-progress', 'pipe:1', '-f', 'null', '-'], capture_output=True, text=True, check=True)
    frame_counts = re.findall(r'^frame=(\d+)$', decoded.stdout, re.M)
    has_audio = 'Audio:' in decoded.stderr
    rms = None
    if has_audio:
        pcm = subprocess.run([ffmpeg, '-v', 'error', '-i', str(path), '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', 'pipe:1'], capture_output=True, check=True).stdout
        values = array.array('f'); values.frombytes(pcm)
        rms = math.sqrt(sum(float(x) ** 2 for x in values) / max(1, len(values)))
        if rms < 0.0001:
            raise SystemExit(f'Unexpected silent audio in {filename}')
    results.append({'file': filename, 'bytes': path.stat().st_size, 'decoded_frames': int(frame_counts[-1]) if frame_counts else None, 'audio': has_audio, 'audio_rms': rms, 'decoder': 'FFmpeg independent decoder', 'status': 'PASS'})
print(json.dumps(results, indent=2))
(ROOT / 'artifacts/independent-decode-evidence.json').write_text(json.dumps(results, indent=2) + '\n')
