import chromium from '@sparticuz/chromium';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export async function browserOptions() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)
    return {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
      args: ['--no-sandbox'],
    };
  const libs = path.resolve('.cache/chromium-libs');
  if (!existsSync(path.join(libs, 'lib/libnspr4.so'))) {
    mkdirSync(libs, { recursive: true });
    execFileSync('tar', ['-xf', '-', '-C', libs], {
      input: brotliDecompressSync(
        readFileSync('node_modules/@sparticuz/chromium/bin/al2023.tar.br'),
      ),
    });
  }
  return {
    executablePath: await chromium.executablePath(),
    args: chromium.args.filter(
      (arg) =>
        ![
          '--disable-web-security',
          '--single-process',
          '--allow-running-insecure-content',
        ].includes(arg),
    ),
    env: {
      ...process.env,
      LD_LIBRARY_PATH: `${path.join(libs, 'lib')}:${process.env.LD_LIBRARY_PATH ?? ''}`,
    },
  };
}
