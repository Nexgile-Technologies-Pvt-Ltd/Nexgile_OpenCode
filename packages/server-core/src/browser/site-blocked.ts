/**
 * What the browser shows and says when its site rules refuse a page (issue #16, CW-54), shared by the
 * desktop's browser panel and the cloud runner's headless browser (RUN-06): the "Site blocked" page
 * written in place of a refused site, and the error `navigate` gives the agent.
 */

import type { SitePolicyDecision } from '@nexgile/shared/config/browser-site-policy'

export const BLOCKED_PAGE_TITLE = 'Site blocked'

export type RefusedDecision = Extract<SitePolicyDecision, { allowed: false }>

/** Thrown by navigate() when the site policy refuses the URL. */
export class SitePolicyBlockedError extends Error {
  readonly url: string
  readonly decision: RefusedDecision

  constructor(url: string, decision: RefusedDecision) {
    super(`Navigation to ${url} was refused: ${decision.message}`)
    this.name = 'SitePolicyBlockedError'
    this.url = url
    this.decision = decision
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[<>&"']/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[ch] || ch))
}

/** The explanation shown in place of a refused site. */
export function buildBlockedPageHtml(url: string, decision: RefusedDecision): string {
  const isFile = decision.reason === 'file'
  const heading = isFile ? 'A page may not open this file' : decision.reason === 'blocked' ? `${decision.host} is blocked` : `${decision.host} is not on the allow-list`
  const detail = isFile ? decision.message : decision.reason === 'blocked'
    ? `The built-in browser's site block-list includes "${decision.rule ?? decision.host}", so this site cannot be opened.`
    : 'The built-in browser only opens sites on its allow-list, and this site is not on it.'
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${BLOCKED_PAGE_TITLE}</title>
    <style>
      html, body { margin: 0; height: 100%; font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #fafafb; color: #1f2937; }
      @media (prefers-color-scheme: dark) { html, body { background: #2b292e; color: #e5e7eb; } }
      main { height: 100%; display: flex; align-items: center; justify-content: center; }
      .card { max-width: 560px; margin: 0 24px; }
      h1 { font-size: 20px; font-weight: 600; margin: 0 0 10px; }
      p { font-size: 14px; line-height: 1.5; margin: 0 0 10px; opacity: 0.85; }
      code { font-size: 12px; word-break: break-all; padding: 2px 4px; border-radius: 4px; background: rgba(127,127,127,0.15); }
    </style>
  </head>
  <body>
    <main aria-label="${BLOCKED_PAGE_TITLE}">
      <div class="card">
        <h1>${escapeHtml(heading)}</h1>
        <p>${escapeHtml(detail)}</p>
        <p>Address: <code>${escapeHtml(url)}</code></p>
${isFile ? '' : '        <p>To change which sites the browser can open, go to Settings &gt; Browser &gt; Sites.</p>\n'}      </div>
    </main>
  </body>
</html>`
}
