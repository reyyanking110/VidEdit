"""Generate real encoded test media. Test fixtures are ignored, not production dependencies.
Prerequisites: pip install imageio-ffmpeg pillow (or use .cache/python).
"""
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.cache/python'))
import imageio_ffmpeg
from PIL import Image

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
FIX = ROOT / 'tests/fixtures'
FIX.mkdir(parents=True, exist_ok=True)

def run(*args):
    subprocess.run([FFMPEG, '-hide_banner', '-loglevel', 'error', '-y', *map(str, args)], check=True)

# Three seconds: one second red, green, blue, with a 440 Hz soundtrack.
run('-f', 'lavfi', '-i', 'color=c=red:s=640x360:r=24:d=1',
    '-f', 'lavfi', '-i', 'color=c=lime:s=640x360:r=24:d=1',
    '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=24:d=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]',
    '-map', '[v]', '-map', '3:a', '-c:v', 'libx264', '-preset', 'ultrafast',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', FIX / 'colors.mp4')
run('-i', FIX / 'colors.mp4', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8',
    '-c:a', 'libopus', FIX / 'colors.webm')
run('-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=5',
    '-c:a', 'pcm_s16le', FIX / 'tone.wav')
run('-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=24:duration=2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', FIX / 'portrait.mp4')
# Asymmetric quadrants make rotation, mirroring and fit behavior objectively testable.
run('-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=24:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
    '-vf', 'drawbox=x=0:y=0:w=320:h=180:color=red:t=fill,drawbox=x=320:y=0:w=320:h=180:color=lime:t=fill,drawbox=x=0:y=180:w=320:h=180:color=blue:t=fill,drawbox=x=320:y=180:w=320:h=180:color=yellow:t=fill',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', FIX / 'quadrants.mp4')
run('-i', FIX / 'colors.mp4', '-c', 'copy', FIX / 'colors.mov')
run('-display_rotation', '90', '-i', FIX / 'quadrants.mp4', '-c', 'copy', FIX / 'rotated.mp4')
run('-f', 'lavfi', '-i', 'anullsrc=channel_layout=5.1:sample_rate=48000', '-t', '1', '-c:a', 'pcm_s16le', FIX / 'surround.wav')
(FIX / 'captions.srt').write_text('1\n00:00:00,100 --> 00:00:01,000\nA local-first story\n\n2\n00:00:01,100 --> 00:00:02,900\nMade entirely on this device.\n')
(FIX / 'invalid.mp4').write_text('not a video')
Image.new('RGB', (480, 320), (245, 185, 80)).save(FIX / 'still.jpg')
Image.new('RGB', (480, 320), (245, 185, 80)).save(FIX / 'still.png')
Image.new('RGB', (480, 320), (245, 185, 80)).save(FIX / 'still.webp')

# A real MP4 made from the AI-generated demo photograph; explicitly not camera footage.
photo = ROOT / 'public/demo/alpine-lake.jpg'
if photo.exists():
    run('-loop', '1', '-i', photo, '-f', 'lavfi', '-i',
        'sine=frequency=174.61:sample_rate=48000:duration=12',
        '-vf', "scale=1440:810,zoompan=z='1+0.00018*on':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=288:s=1280x720:fps=24",
        '-t', '12', '-c:v', 'libx264', '-preset', 'fast', '-crf', '24', '-pix_fmt', 'yuv420p',
        '-af', 'volume=0.13,afade=t=in:d=1,afade=t=out:st=10:d=2',
        '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', ROOT / 'public/demo/alpine-lake.mp4')
print('Fixtures generated using', FFMPEG)
