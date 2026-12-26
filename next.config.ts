import type { NextConfig } from 'next';

const config: NextConfig = {
  // Loaded from node_modules at run time; bundling would break PGlite's WebAssembly files.
  serverExternalPackages: ['pg', '@electric-sql/pglite'],
  // PGlite is only for local use. Leaving it out keeps the Vercel functions small.
  outputFileTracingExcludes: process.env.VERCEL ? { '/*': ['./node_modules/@electric-sql/**'] } : {},
};

export default config;
