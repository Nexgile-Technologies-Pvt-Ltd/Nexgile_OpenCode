/**
 * A page that a model has written, made harmless before anybody keeps it (TLK-1, docs/agents/sheets.md#pages). It has no scripts at all: what may stand in it is
 * a list (`cleanHtml`), and everything that is not on it goes. What a page wants from outside is taken out and named, so that the person and the agent know it.
 * This is the first wall. The second one is the place where it is shown: a closed frame without scripts, without an origin and without a network.
 */
import { cleanHtml, escapedText, escapedValue, type OutKind } from '@nexgile/agent-spec/html'
import { type Refused, SHEET_LIMITS } from '@nexgile/agent-spec/sheets'

export interface CleanPage {
  /** The whole page, from its first tag to its last. */
  html: string
  title: string | null
  refused: Refused[]
}

/** A page beside a chat has no pictures but its own, so one from outside is an address like every other. */
const sayRefused = (what: OutKind): Refused['what'] => (what === 'picture' ? 'address' : what)

/** The page with only what may stand in it. */
export function cleanPage(source: string): CleanPage {
  const { title, language, head, bodyTag, body, out } = cleanHtml(source)
  const html = `<!doctype html><html${language ? ` lang="${escapedValue(language)}"` : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${title === null ? '' : `<title>${escapedText(title)}</title>`}${head}</head>${bodyTag}${body}</body></html>`
  return { html, title, refused: out.map(({ what, text, times }) => ({ what: sayRefused(what), text, times })) }
}

/** Whether something of the page can be seen: text, a picture or a drawing. */
export const saysSomething = (html: string): boolean => /<(?:img|svg|hr|progress|meter)\b/.test(html) || html.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<[^>]*>/g, '').trim() !== ''

export const isTooLarge = (text: string): boolean => Buffer.byteLength(text) > SHEET_LIMITS.bytes

/** What a closed page may do, wherever it is shown: nothing but be looked at. The frame has no script, no origin of its own and no network. */
export const PAGE_POLICY =
  "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; script-src 'none'; connect-src 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'"
