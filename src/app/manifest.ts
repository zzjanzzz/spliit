import { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Spliit',
    short_name: 'Spliit',
    description:
      'A minimalist web application to share expenses with friends and family. No ads, no account, no problem.',
    start_url: '/',
    id: '/groups',
    display: 'standalone',
    background_color: '#fff',
    theme_color: '#0f7150',
    icons: [
      {
        src: '/icons/spliit-192.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        src: '/icons/spliit-512.png',
        sizes: '512x512',
        type: 'image/png',
      },
      {
        src: '/icons/spliit-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  }
}
