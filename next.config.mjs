import createNextIntlPlugin from 'next-intl/plugin'

const withNextIntl = createNextIntlPlugin()
const testBuildDir = process.env.SPLIIT_TEST_BUILD_DIR

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Emit a standalone Node.js server with its traced runtime dependencies.
  output: 'standalone',
  ...(testBuildDir && {
    distDir: testBuildDir,
    typescript: { tsconfigPath: `${testBuildDir}/../tsconfig.json` },
  }),
  images: {
    unoptimized: true,
  },
  reactCompiler: true,
  // Required to run in a codespace (see https://github.com/vercel/next.js/issues/58019)
  experimental: {
    serverActions: {
      // localhost:3000 covers local development. The configured base URL
      // allows server actions through the deployment's public origin.
      // An unparseable value is ignored here rather than thrown: this file is
      // evaluated before the env schema runs, and its `Invalid URL` is far less
      // useful than the validation error the schema is about to produce.
      allowedOrigins: (() => {
        const base = process.env.BASE_URL || process.env.NEXT_PUBLIC_BASE_URL
        try {
          return ['localhost:3000', ...(base ? [new URL(base).host] : [])]
        } catch {
          return ['localhost:3000']
        }
      })(),
    },
  },
  async headers() {
    const privateHeaders = [
      { key: 'Cache-Control', value: 'private, no-store' },
      { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
    ]
    return [
      {
        source: '/',
        headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
      },
      {
        source: '/groups/:groupId/:path*',
        headers: privateHeaders,
      },
      {
        source: '/account/:path*',
        headers: privateHeaders,
      },
      {
        source: '/admin/:path*',
        headers: privateHeaders,
      },
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), microphone=(), geolocation=()',
          },
          {
            key: 'Content-Security-Policy',
            value: `default-src 'self'; script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
          },
        ],
      },
    ]
  },
}

export default withNextIntl(nextConfig)
