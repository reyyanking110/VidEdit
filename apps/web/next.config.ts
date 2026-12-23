import type { NextConfig } from 'next';

const backend =
  process.env.STUDIO_API_ORIGIN ||
  (process.env.NODE_ENV === 'development' ? 'http://127.0.0.1:8000' : '');
if (backend && !/^https?:\/\/[^\s]+$/.test(backend))
  throw new Error('STUDIO_API_ORIGIN must be an HTTP(S) origin.');

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: process.cwd(),
  poweredByHeader: false,
  devIndicators: false,
  agentRules: false,
  allowedDevOrigins: ['*.e2b.app', 'localhost', '127.0.0.1'],
  experimental: { proxyClientMaxBodySize: '16mb', cpus: 2, agentUpgrade: false },
  async rewrites() {
    return backend
      ? [{ source: '/api/v1/:path*', destination: `${backend.replace(/\/$/, '')}/api/v1/:path*` }]
      : [];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      { source: '/api/:path*', headers: [{ key: 'Cache-Control', value: 'private, no-store' }] },
    ];
  },
};
export default config;
