/** @type {import('next').NextConfig} */
const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
];

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // pg uses native Node APIs; keep it out of the bundler
  serverExternalPackages: ['pg', 'exceljs'],
  outputFileTracingIncludes: {
    '/api/export/tax-certificate': ['./templates/**/*'],
    '/api/investors/[id]/tax-certificate': ['./templates/**/*'],
    '/investors/[id]': ['./templates/**/*'],
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
