import type { MetadataRoute } from 'next';

/**
 * Lets the portal be added to a phone's Home Screen — on iPhone and iPad the
 * only way a website may show notifications.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'MTS Weather Monitoring Portal',
    short_name: 'MTS Weather',
    description: 'Weather and flood monitoring for Sydney Metro M1.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f5f7fa',
    theme_color: '#123460',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
