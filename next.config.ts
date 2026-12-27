import type { NextConfig } from 'next';

// Next.js puts small scripts into the page, so 'unsafe-inline' is needed. React escapes all text, which is the real protection.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const config: NextConfig = {
  poweredByHeader: false,
  headers: async () => [{
    source: '/:path*',
    headers: [
      { key: 'Content-Security-Policy', value: contentSecurityPolicy },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'same-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' }, // the browser call may listen
    ],
  }],
  // Loaded from node_modules at run time; bundling would break PGlite's WebAssembly files.
  serverExternalPackages: ['pg', '@electric-sql/pglite'],
  // PGlite is only for local use. Leaving it out keeps the Vercel functions small.
  outputFileTracingExcludes: process.env.VERCEL ? { '/*': ['./node_modules/@electric-sql/**'] } : {},
};

export default config;
