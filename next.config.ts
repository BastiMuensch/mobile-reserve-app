import type { NextConfig } from "next";

// Sicherheits-Header für alle Routen.
// Content-Security-Policy (CSP) wird dynamisch in src/proxy.ts mit Nonce generiert
// und verzichtet in Produktion vollständig auf 'unsafe-inline' in script-src.
const nextConfig: NextConfig = {
  // Nicht bündeln: exceljs lädt über unzipper ein optionales AWS-Paket, das hier weder
  // installiert ist noch benutzt wird. Zur Laufzeit kommt exceljs aus node_modules.
  serverExternalPackages: ['exceljs'],
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-XSS-Protection', value: '1; mode=block' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
