/**
 * The sites both CDN equivalence tests answer like `web:serve` (scripts/__tests__/cdn-functions.test.ts
 * for CloudFront, cdn-frontdoor.test.ts for Front Door): each bucket's documents, its build's
 * `_headers.json` table and files, and the paths asked.
 */
import { webHeadersTable } from '../../../apps/web/build/security-headers.ts'
import { framesSecurityHeaders, kitFileHeaders } from '../../../apps/web/frames/headers.ts'

export const SITES = {
  'web-static': {
    root: '/index.html',
    fallback: '/index.html' as string | null,
    table: webHeadersTable({ framesOrigin: 'https://frames.staging.example-frames.com', inlineScriptHashes: [`sha256-${'A'.repeat(43)}=`], production: true }),
    files: { 'index.html': '<!doctype html>app', 'assets/app-1a2b.js': 'js', 'assets/app-1a2b.js.map': 'map', 'button/feedback-1.0.0.js': 'button', 'favicon.ico': 'ico', 'bundle-report.json': '{}', '.vite/manifest.json': '{}', '.well-known/security.txt': 'Contact: x' } as Record<string, string>,
    paths: ['/', '/index.html', '/o/acme/agents', '/o/acme/specs/a/b', '/o/acme.v2/', '/o/acme/specs/SHOP.', '/o/acme/specs/SHOP.)', '/o/acme/specs/a.b.', '/o/acme/specs/SHOP.%E2%80%9D', '/o/acme/specs/a.b)c',
      // names that people gave, which look like files (#2545), and what is none under any name
      '/o/acme/specs/SHOP/design/components/Basket.Service', '/o/acme/specs/SHOP/design/components/Basket.js', '/o/acme/specs/SHOP/design/components/Basket.map', '/o/acme/specs/SHOP/design/components/a%5Cb.js', '/o/acme/.hidden.js', '/ox/Basket.js', '/x/o/Basket.js',
      '/assets/app-1a2b.js.', '/.env.', '/assets/app-1a2b.js', '/assets/missing', '/assets/app-1a2b.js.map', '/button/feedback-1.0.0.js', '/button/feedback-0.0.1.js', '/button/', '/button', '/button/feedback-1.0.0', '/buttons/x', '/favicon.ico', '/missing.png', '/_headers.json', '/bundle-report.json', '/.vite/manifest.json', '/%2Evite/manifest.json', '/.well-known/security.txt', '/a%5Cb', '/o/%E0%A4%A'],
  },
  'web-frames': {
    root: '/frame.html',
    fallback: null as string | null,
    table: {
      '/frame.html': framesSecurityHeaders('https://frames.staging.example-frames.com', ['https://app.staging.example.com']),
      '/kit/*': kitFileHeaders(),
      '/kit/artifact-kit.js': { 'Content-Type': 'text/javascript; charset=utf-8' },
    } as Record<string, Record<string, string>>,
    files: { 'frame.html': '<!doctype html>frame', 'kit/artifact-kit.js': 'kit', 'kit/kit.css': 'css' } as Record<string, string>,
    paths: ['/frame.html', '/kit/artifact-kit.js', '/kit/kit.css', '/kit/missing.js', '/nope', '/o/acme/agents', '/_headers.json', '/.env'],
  },
}
