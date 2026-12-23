"""Fetch one pinned public test video without repository-scoped CI credentials.

The SHA-256 check detects upstream changes or an HTML/API error in place of video.
The fixture is ignored by Git and is never bundled with the frontend.
"""
import argparse
import hashlib
import os
from pathlib import Path
import sys
import time
import urllib.error
import urllib.request

URL = ('https://api.github.com/repos/mediaelement/mediaelement-files/git/blobs/'
       '81d11df5f2c8ed6e33a1350d98e800d943bac7e9')
EXPECTED = '543a4ad9fef4c9e0004ec9482cb7225c2574b0f889291e8270b1c4d61dbc1ab8'
DESTINATION = Path(__file__).resolve().parents[1] / 'tests/fixtures/big-buck-bunny.mp4'


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(256 * 1024), b''):
            result.update(block)
    return result.hexdigest()


def download(force=False):
    if not force and DESTINATION.exists() and digest(DESTINATION) == EXPECTED:
        print('Independent Big Buck Bunny fixture already verified.')
        return
    DESTINATION.parent.mkdir(parents=True, exist_ok=True)
    temporary = DESTINATION.with_suffix('.download')
    for attempt in range(3):
        try:
            request = urllib.request.Request(URL, headers={
                'Accept': 'application/vnd.github.raw+json',
                'User-Agent': 'VidEdit-real-media-verification',
            })
            # Deliberately anonymous: an Actions GITHUB_TOKEN is scoped to this
            # repository and is not needed to retrieve an upstream public blob.
            with urllib.request.urlopen(request, timeout=45) as response, temporary.open('wb') as target:
                while block := response.read(256 * 1024):
                    target.write(block)
            if digest(temporary) != EXPECTED:
                raise ValueError('The independent fixture did not match its pinned checksum.')
            temporary.replace(DESTINATION)
            print(f'Independent Big Buck Bunny fixture verified: {DESTINATION.stat().st_size} bytes.')
            return
        except (OSError, urllib.error.URLError, ValueError) as error:
            temporary.unlink(missing_ok=True)
            if attempt < 2:
                print(f'Fixture download attempt {attempt + 1} failed: {error}', file=sys.stderr)
                time.sleep(2 ** attempt)
            else:
                raise


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--force', action='store_true', help='Download again even if the local fixture is valid.')
    arguments = parser.parse_args()
    try:
        download(arguments.force)
    except Exception as error:
        if os.environ.get('GITHUB_ACTIONS'):
            message = str(error).replace('%', '%25').replace('\r', '%0D').replace('\n', '%0A')
            print(f'::error title=Independent fixture download::{message}', file=sys.stderr)
        raise
