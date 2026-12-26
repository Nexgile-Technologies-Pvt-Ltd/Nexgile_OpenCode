/**
 * The answer a person sees when a link of the web app that leads straight to the API is refused: "Download" of a file that
 * a colleague deleted a moment ago, or after the session ended. The browser then leaves the app and shows this answer, so it
 * is a page with words and a way back, and not the JSON that programs read.
 *
 * Only for a page load: a GET with `Sec-Fetch-Mode: navigate` and `Sec-Fetch-Dest: document`, which every browser sends and
 * no script can set. Everything else (fetch, a frame, an image, curl, an SDK) gets the JSON as before.
 */
import type { ApiError } from './errors.ts'

const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'"

const STYLE = `:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:Canvas;color:CanvasText}main{max-width:34rem;padding:2rem}h1{font-size:1.375rem;line-height:1.3;margin:0 0 .5rem}p{margin:0 0 1rem}small{opacity:.75;overflow-wrap:anywhere}`

/** Whether the answer to this request becomes the page in the tab. */
export function isPageLoad(method: string, headers: Pick<Headers, 'get'>): boolean {
  return method === 'GET' && headers.get('sec-fetch-mode') === 'navigate' && headers.get('sec-fetch-dest') === 'document'
}

function words(status: number): { title: string; text: string; link: string; path: '/' | '/sign-in' } {
  const open = { link: 'Open Nexgile', path: '/' } as const
  if (status === 401) return { title: 'You are signed out', text: 'Sign in, then open it again.', link: 'Sign in', path: '/sign-in' }
  if (status === 403) return { title: 'You may not open this', text: 'Your role or a rule of the organisation does not allow it. Go back to the page you came from.', ...open }
  if (status === 404 || status === 410) return { title: 'This is not here any more', text: 'It was deleted or moved, or you can no longer open it. Go back to the page you came from and reload it.', ...open }
  if (status === 429) return { title: 'Too many requests', text: 'Wait a minute, then go back and try again.', ...open }
  if (status >= 500) return { title: 'This did not work', text: 'Go back and try again in a minute. If it happens again, tell support the number below.', ...open }
  return { title: 'This link does not work', text: 'Go back to the page you came from, reload it and try again.', ...open }
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escaped = (text: string): string => text.replace(/[&<>"']/g, (c) => ENTITIES[c]!)

/**
 * The page for a refused page load. Its status and the error's own headers are those of the JSON answer. Its link has no origin:
 * the app's links to the API are on the app's own origin, which passes `/api` on.
 */
export function toErrorPage(err: ApiError, requestId: string): Response {
  const w = words(err.status)
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${w.title} · Nexgile</title><style>${STYLE}</style></head>
<body><main><h1>${w.title}</h1><p>${w.text}</p><p><a href="${w.path}">${w.link}</a></p><p><small>${escaped(err.code)} · ${escaped(requestId)}</small></p></main></body>
</html>
`
  const headers = new Headers({ ...err.headers, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': PAGE_CSP })
  return new Response(html, { status: err.status, headers })
}
