/**
 * How HTMLPreviewOverlay frames a page.
 *
 * By default the page runs no scripts, and `allow-same-origin` lets the overlay read its size.
 * A page whose script is the point (UI Designer's previews: "plain JavaScript for interactions",
 * which also fills its tables and filter pills) runs with `allow-scripts` and WITHOUT
 * `allow-same-origin`: its own opaque origin, so its script cannot reach the app window. The app
 * then cannot read its size, so a small script inside reports it with `postMessage`, and a
 * no-network policy goes first in `<head>` (policies only add up, so the page's own can only
 * tighten it). Forms do not submit and dialogs do not open: neither is allowed by the sandbox.
 *
 * Where the kit has an origin of its own (the web app's frames origin, WEB-13:
 * `setArtifactFrameKitOrigin`), the page's `kit:` URLs and the policy name `<origin>/kit/` instead.
 */
import { artifactFrameKitOrigin, rewriteKitUrls } from '@nexgile/shared/artifacts/frame-policy'

/** The message the page's size report sends to the overlay. */
export const HTML_PREVIEW_SIZE_MESSAGE = 'nexgile-html-preview-size'

/**
 * Nothing from the network: inline styles and scripts, data: images, and the app's bundled artifact kit
 * (`kit:chart.js`, `kit:fonts/fraunces.css`; ART-09), which the desktop app serves offline.
 */
export const HTML_PREVIEW_SCRIPTED_CSP =
  "default-src 'none'; style-src 'unsafe-inline' kit:; script-src 'unsafe-inline' kit:; font-src kit: data:; img-src data:"

/**
 * ART-05 (#238): the read-only, folder-scoped scheme a preview's relative files (stylesheets, images,
 * scripts, fonts next to the page) load from: `nexgile-preview://<grant>/<path in the page's folder>`.
 * The desktop app's main process answers it only inside the folder it granted, never above it.
 */
export const HTML_PREVIEW_ASSET_SCHEME = 'nexgile-preview'

/**
 * The scripted policy, with the page's own folder (through its grant) added for its files, and the
 * kit at its origin when it has one (WEB-13). A page whose files were put inside it
 * (`inlinePreviewAssets`, WEB-09) also plays its `data:` video and audio.
 */
export function htmlPreviewCsp(withAssets: boolean, inlinedAssets = false): string {
  const kit = artifactFrameKitOrigin()
  const withKit = (policy: string) => (kit ? policy.replace(/(^|\s)kit:(?=;|\s|$)/g, `$1${kit}/kit/`) : policy)
  if (!withAssets) return withKit(inlinedAssets ? `${HTML_PREVIEW_SCRIPTED_CSP}; media-src data:` : HTML_PREVIEW_SCRIPTED_CSP)
  const own = `${HTML_PREVIEW_ASSET_SCHEME}:`
  return withKit(`default-src 'none'; style-src 'unsafe-inline' kit: ${own}; script-src 'unsafe-inline' kit: ${own}; font-src kit: data: ${own}; img-src data: ${own}; media-src ${own}`)
}

/** A grant's base address, `nexgile-preview://<grant>/`, or undefined for anything else. */
export function htmlPreviewAssetBase(grant: string | undefined | null): string | undefined {
  return grant && /^[a-f0-9]{16,64}$/.test(grant) ? `${HTML_PREVIEW_ASSET_SCHEME}://${grant}/` : undefined
}

const SIZE_REPORTER = `(function () {
  var width = 0;
  function report() {
    var body = document.body;
    if (!body) return;
    document.documentElement.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    if (!width) {
      var original = body.style.width;
      body.style.width = 'fit-content';
      width = body.scrollWidth;
      body.style.width = original;
    }
    parent.postMessage({ type: '${HTML_PREVIEW_SIZE_MESSAGE}', width: width, height: body.scrollHeight }, '*');
  }
  addEventListener('load', function () {
    report();
    if (window.ResizeObserver) new ResizeObserver(report).observe(document.body);
  });
})();`

/** The iframe sandbox: scripts only in their own origin, never together with the app's. */
export function htmlPreviewSandbox(allowScripts: boolean): string {
  return allowScripts
    ? 'allow-scripts allow-top-navigation-by-user-activation'
    : 'allow-same-origin allow-top-navigation-by-user-activation'
}

/** Put `markup` first in `<head>`, creating the head when the page has none. */
function prependToHead(html: string, markup: string): string {
  if (/<head[^>]*>/i.test(html)) return html.replace(/(<head[^>]*>)/i, `$1${markup}`)
  if (/<html[^>]*>/i.test(html)) return html.replace(/(<html[^>]*>)/i, `$1<head>${markup}</head>`)
  return `<head>${markup}</head>${html}`
}

/**
 * The page as the iframe gets it. Links get `<base target="_top">`, so a click navigates the top
 * frame, which Electron's will-navigate handler sends to the system browser. A scripted page also
 * gets the no-network policy and the size report, ahead of everything of its own. With
 * `assetBase` (ART-05, a scripted page only) the base also points relative files at the page's
 * folder grant, and the policy lets those load (still nothing from the network).
 *
 * The size report turns the page's own scrolling off (the overlay grows the frame to the page
 * instead). A frame that keeps one size and lets the page scroll itself, the way a browser window
 * does, passes `reportSize: false`.
 *
 * With a kit origin (WEB-13), the page's `kit:` URLs point at `<origin>/kit/` first. A page whose
 * files `inlinePreviewAssets` put inside it (WEB-09, the web app) passes `inlinedAssets`, so the
 * policy also lets its `data:` media play.
 */
export function prepareHtmlPreview(
  html: string,
  allowScripts = false,
  options: { assetBase?: string; reportSize?: boolean; inlinedAssets?: boolean } = {},
): string {
  const kit = artifactFrameKitOrigin()
  if (kit) html = rewriteKitUrls(html, `${kit}/kit/`)
  const assets = allowScripts && options.assetBase?.startsWith(`${HTML_PREVIEW_ASSET_SCHEME}://`) ? options.assetBase : undefined
  // ART-05: a page's relative files resolve against its own folder (a page's own <base> wins).
  let markup = /<base\s/i.test(html) ? '' : assets ? `<base href="${assets}" target="_top">` : '<base target="_top">'
  if (allowScripts) {
    const sizeReport = options.reportSize === false ? '' : `<script>${SIZE_REPORTER}</script>`
    markup = `<meta http-equiv="Content-Security-Policy" content="${htmlPreviewCsp(!!assets, !assets && options.inlinedAssets === true)}">${markup}${sizeReport}`
  }
  return markup ? prependToHead(html, markup) : html
}

/** A size report from the page, or null when `data` is not one. */
export function readHtmlPreviewSize(data: unknown): { width: number; height: number } | null {
  if (!data || typeof data !== 'object') return null
  const { type, width, height } = data as Record<string, unknown>
  if (type !== HTML_PREVIEW_SIZE_MESSAGE || typeof width !== 'number' || typeof height !== 'number') return null
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height <= 0) return null
  return { width: Math.min(width, 10000), height: Math.min(height, 20000) }
}
