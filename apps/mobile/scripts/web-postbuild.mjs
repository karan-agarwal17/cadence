// Makes the exported web app installable and iPhone-ready:
// home-screen meta tags, manifest, safe-area viewport, no white flash, and
// service-worker registration. Runs after `expo export --platform web`.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = join(import.meta.dirname, '..', 'dist');
const indexPath = join(dist, 'index.html');
let html = readFileSync(indexPath, 'utf8');

html = html.replace(
  /<meta name="viewport"[^>]*>/,
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />',
);
html = html.replace(/<meta httpEquiv="X-UA-Compatible"[^>]*>\s*/, '');

const head = `
    <meta name="description" content="Your Runna training plans, kept and followed on your terms." />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="Cadence" />
    <meta name="format-detection" content="telephone=no" />
    <meta name="color-scheme" content="dark light" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
    <style id="cadence-web">
      html, body { background: #000; }
      @media (prefers-color-scheme: light) { html, body { background: #fff; } }
      body { -webkit-tap-highlight-color: transparent; -webkit-text-size-adjust: 100%; overscroll-behavior: none; }
      input, textarea { font-size: 16px; } /* stops iOS zooming into fields */
    </style>`;
html = html.replace('</head>', `${head}\n</head>`);

const register = `
  <script>
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });
    }
  </script>`;
html = html.replace('</body>', `${register}\n</body>`);
writeFileSync(indexPath, html);

// Version the service worker by build so clients pick up new releases.
const buildId = createHash('sha256').update(html).digest('hex').slice(0, 12);
const swPath = join(dist, 'sw.js');
writeFileSync(swPath, readFileSync(swPath, 'utf8').replace('__BUILD_ID__', buildId));
console.log(`web-postbuild: index.html patched, service worker ${buildId}`);
