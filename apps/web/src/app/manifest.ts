import type { MetadataRoute } from 'next';
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Video Studio',
    short_name: 'Studio',
    description: 'Private, automatic video post-production',
    start_url: '/',
    display: 'standalone',
    background_color: '#101211',
    theme_color: '#101211',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  };
}
