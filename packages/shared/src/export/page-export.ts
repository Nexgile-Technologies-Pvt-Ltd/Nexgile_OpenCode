/**
 * Export a Page as one offline HTML file (issue #4, CW-21).
 *
 * In the app a Page runs in a sandboxed frame and gets its data snapshot from
 * the host over the `craft-pages/v1` postMessage bridge. The exported file has
 * no host, so a small inline script stands in for it: it answers the page's
 * `ready` with `init` (the snapshot saved at export time), and refuses source
 * actions and grant requests, because an exported copy must never reach the
 * user's sources. Static pages get no script at all, as in the app.
 *
 * Every export carries a Content-Security-Policy with no network access, so
 * the file opens offline and cannot load or send anything.
 */

import type { PageDataSnapshot, PageKind } from '@nexgile/core';
import { EXPORT_CSP_INLINE_SCRIPTS, EXPORT_CSP_NO_SCRIPTS, escapeHtml, exportBaseName } from './html-document.ts';

export const PAGE_BRIDGE_PROTOCOL = 'craft-pages/v1';

/** Shown to a page that asks for a source action in an exported copy. */
export const EXPORTED_PAGE_ACTION_ERROR = 'This is an exported copy of the page. Open it in Nexgile Code to run actions.';

export interface PageExportInput {
  slug: string;
  title: string;
  kind: PageKind;
  /** The page's index.html */
  content: string;
  /** Data snapshot at export time (null when the page has no data) */
  snapshot: PageDataSnapshot | null;
}

export interface PageExport {
  html: string;
  /** Suggested file name, e.g. "sales-dashboard.html" */
  fileName: string;
}

/** JSON that is safe inside an inline <script> (no "</script>", no line separators). */
function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** The stand-in host for an exported interactive page. */
function bridgeScript(input: PageExportInput): string {
  const init = {
    protocol: PAGE_BRIDGE_PROTOCOL,
    type: 'init',
    payload: { page: { slug: input.slug, kind: input.kind }, nonce: 'exported-copy', snapshot: input.snapshot, grants: [] },
  };
  return `(function () {
  var P = ${scriptJson(PAGE_BRIDGE_PROTOCOL)};
  var INIT = ${scriptJson(init)};
  var ACTION_ERROR = ${scriptJson(EXPORTED_PAGE_ACTION_ERROR)};
  function post(message) { window.postMessage(message, '*'); }
  window.addEventListener('message', function (event) {
    var m = event.data;
    if (event.source !== window || !m || m.protocol !== P) return;
    if (m.type === 'ready') post(INIT);
    else if (m.type === 'action') post({ protocol: P, type: 'action-result', payload: { result: { requestId: String(m.requestId), ok: false, error: ACTION_ERROR, durationMs: 0 } } });
    else if (m.type === 'grant-request') post({ protocol: P, type: 'grants', payload: { grants: [] } });
    else if (m.type === 'open-url' && typeof m.url === 'string' && /^https?:\\/\\//i.test(m.url)) window.open(m.url, '_blank', 'noopener');
  });
  window.addEventListener('load', function () { post(INIT); });
})();`;
}

/** Build the exported HTML for a page. */
export function buildPageExportHtml(input: PageExportInput): PageExport {
  const interactive = input.kind !== 'static';
  const csp = interactive ? EXPORT_CSP_INLINE_SCRIPTS : EXPORT_CSP_NO_SCRIPTS;
  const head = [
    `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    `<meta name="generator" content="Nexgile Code page export">`,
    ...(interactive ? [`<script>${bridgeScript(input)}</script>`] : []),
  ].join('\n');

  const content = input.content;
  let html: string;
  const headTag = /<head(?:\s[^>]*)?>/i.exec(content);
  if (headTag) {
    const at = headTag.index + headTag[0].length;
    html = `${content.slice(0, at)}\n${head}\n${content.slice(at)}`;
  } else {
    const htmlTag = /<html(?:\s[^>]*)?>/i.exec(content);
    if (htmlTag) {
      const at = htmlTag.index + htmlTag[0].length;
      html = `${content.slice(0, at)}\n<head>\n${head}\n</head>\n${content.slice(at)}`;
    } else {
      const doctype = /^\s*<!doctype[^>]*>/i.exec(content);
      const at = doctype ? doctype[0].length : 0;
      html = `${content.slice(0, at)}${doctype ? '\n' : '<!doctype html>\n'}<html>\n<head>\n<meta charset="utf-8">\n<title>${escapeHtml(input.title)}</title>\n${head}\n</head>\n<body>\n${content.slice(at)}\n</body>\n</html>\n`;
    }
  }
  return { html, fileName: `${exportBaseName(input.title || input.slug, 'page')}.html` };
}
