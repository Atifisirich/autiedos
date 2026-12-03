/** @type {import('next').NextConfig} */
// Security headers (docs/security-review.md SEC-14). The CSP sets only directives that cannot break the app (no script or
// connect restrictions yet: Next inlines scripts, and the portal talks to Supabase from the browser).
const CSP = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'";
const nextConfig = {
  transpilePackages: ['@autoed/shared', '@autoed/server', '@autoed/crm-server'],
  serverExternalPackages: ['pg', 'exceljs', 'docx'],
  poweredByHeader: false,
  // next/image is not used; switching the optimiser off removes the /_next/image endpoint and its advisories (SEC-13).
  images: { unoptimized: true },
  async headers() {
    return [{
      source: '/(.*)',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(self)' },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        { key: 'Content-Security-Policy', value: CSP },
      ],
    }];
  },
};
export default nextConfig;
