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
 */

/** The message the page's size report sends to the overlay. */
export const HTML_PREVIEW_SIZE_MESSAGE = 'nexgile-html-preview-size'

/**
 * Nothing from the network: inline styles and scripts, data: images, and the app's bundled artifact kit
 * (`kit:chart.js`, `kit:fonts/fraunces.css`; ART-09), which the desktop app serves offline.
 */
export const HTML_PREVIEW_SCRIPTED_CSP =
  "default-src 'none'; style-src 'unsafe-inline' kit:; script-src 'unsafe-inline' kit:; font-src kit: data:; img-src data:"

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
 * gets the no-network policy and the size report, ahead of everything of its own.
 */
export function prepareHtmlPreview(html: string, allowScripts = false): string {
  let markup = /<base\s/i.test(html) ? '' : '<base target="_top">'
  if (allowScripts) {
    markup = `<meta http-equiv="Content-Security-Policy" content="${HTML_PREVIEW_SCRIPTED_CSP}">${markup}<script>${SIZE_REPORTER}</script>`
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
