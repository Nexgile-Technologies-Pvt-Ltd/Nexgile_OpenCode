/** The few pages that the Runtime itself shows: when a sign-in does not work, and when a person connects their account of a business system. The console is an app of its own. */
import { createHash } from 'node:crypto'
import { readCookie } from './session.ts'

export const STYLE = 'body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:CanvasText;background:Canvas;color-scheme:light dark}h1{font-size:1.375rem}a{color:LinkText;padding-block:.3rem}button{font:inherit;font-weight:600;min-height:2.75rem;padding:.5rem 1rem;border:1px solid transparent;border-radius:.5rem;background:light-dark(#00857a,#03d6c6);color:light-dark(#fff,#0d0e10);cursor:pointer}button:hover{filter:brightness(.95)}button:focus-visible{outline:2px solid CanvasText;outline-offset:2px}@media(forced-colors:active){button{border-color:ButtonText}}dt{font-size:.875rem}dd{margin:0 0 .75rem;overflow-wrap:anywhere}.code{font-size:2rem;font-weight:600;letter-spacing:.08em}'
const POLICY = `default-src 'none'; style-src 'sha256-${createHash('sha256').update(STYLE).digest('base64')}'; frame-ancestors 'none'; base-uri 'none'; form-action`

const TEXTS = {
  en: {
    down: ['The sign-in service does not answer', 'Nobody can sign in at the moment. Whoever is signed in already can go on working. Try again in a few minutes, or tell the people who run your sign-in service.'],
    denied: ['You were not signed in', 'The sign-in was canceled, or your company’s sign-in service does not let you use this program.'],
    ended: ['This sign-in is over', 'It took too long, was used already, or was begun in another browser. If you see this each time, your browser keeps no cookies for this address: allow them in its settings, and sign in again.'],
    wrong: ['The sign-in is not set up correctly', 'Your company’s sign-in service and this program do not fit together. Give the people who run this program the number below: their log has more under it.'],
    off: ['Your access was turned off', 'You cannot use this program any more. If that is a mistake, ask the people who run it.'],
    full: ['There is no place for another person', 'As many people as this program has places for have used it within the last 30 days. Tell the people who look after it: they can order more places.'],
    again: 'Sign in again',
    number: 'Number',
  },
  de: {
    down: ['Der Anmeldedienst antwortet nicht', 'Im Moment kann sich niemand anmelden. Wer schon angemeldet ist, kann weiterarbeiten. Versuchen Sie es in ein paar Minuten noch einmal, oder sagen Sie es den Leuten, die Ihren Anmeldedienst betreiben.'],
    denied: ['Sie wurden nicht angemeldet', 'Die Anmeldung wurde abgebrochen, oder der Anmeldedienst Ihrer Firma lässt Sie dieses Programm nicht benutzen.'],
    ended: ['Diese Anmeldung ist vorbei', 'Sie hat zu lange gedauert, wurde schon benutzt oder in einem anderen Browser begonnen. Wenn Sie das jedes Mal sehen, behält Ihr Browser keine Cookies für diese Adresse: Erlauben Sie sie in seinen Einstellungen, und melden Sie sich noch einmal an.'],
    wrong: ['Die Anmeldung ist nicht richtig eingerichtet', 'Der Anmeldedienst Ihrer Firma und dieses Programm passen nicht zusammen. Geben Sie den Leuten, die dieses Programm betreiben, die Nummer unten: Ihr Protokoll sagt dazu mehr.'],
    off: ['Ihr Zugang wurde abgeschaltet', 'Sie können dieses Programm nicht mehr benutzen. Wenn das ein Fehler ist, fragen Sie die Leute, die es betreiben.'],
    full: ['Für eine weitere Person ist kein Platz', 'So viele Leute, wie in diesem Programm Platz haben, haben es in den letzten 30 Tagen benutzt. Sagen Sie es den Leuten, die sich darum kümmern: Sie können mehr Plätze bestellen.'],
    again: 'Noch einmal anmelden',
    number: 'Nummer',
  },
} as const
export type PageKind = 'down' | 'denied' | 'ended' | 'wrong' | 'off' | 'full'

const STATUS: Record<PageKind, number> = { down: 503, denied: 403, ended: 400, wrong: 502, off: 403, full: 403 }

export const escape = (text: string): string => text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`)

/** German for a browser that asks for it before English. */
export function languageOf(header: string | null): 'en' | 'de' {
  const wanted = (header ?? '')
    .split(',')
    .map((part) => {
      const [tag = '', ...rest] = part.trim().toLowerCase().split(';')
      const q = Number(/^\s*q=([\d.]+)$/.exec(rest[0] ?? '')?.[1] ?? 1)
      return { language: tag.split('-')[0], q: Number.isFinite(q) ? q : 0 }
    })
    .filter(({ language, q }) => q > 0 && (language === 'en' || language === 'de'))
    .sort((a, b) => b.q - a.q)
  return wanted[0]?.language === 'de' ? 'de' : 'en'
}

/** The Console writes it when somebody chooses a language there (`tellLanguage` in its `src/state/storage.ts`). */
export const LANGUAGE_COOKIE = 'nexgile_console_language'

/** The language of a page that the Runtime shows itself: the one that the person has chosen in the Console, else that of the browser. */
export function languageFor(request: Request): 'en' | 'de' {
  const chosen = readCookie(request, LANGUAGE_COOKIE)
  return chosen === 'en' || chosen === 'de' ? chosen : languageOf(request.headers.get('accept-language'))
}

/** A small page. `body` is HTML, with everything escaped that came from elsewhere. `formsTo`: where a form of it leads, also after a redirect. */
export function smallPage(options: { request: Request; title: string; body: string; status: number; headers?: Headers; formsTo?: readonly string[] }): Response {
  const language = languageFor(options.request)
  const title = escape(options.title)
  const headers = new Headers(options.headers)
  headers.set('content-type', 'text/html; charset=utf-8')
  headers.set('content-security-policy', `${POLICY} ${options.formsTo?.join(' ') ?? "'none'"}`)
  return new Response(`<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>${STYLE}</style></head><body><main><h1>${title}</h1>${options.body}</main></body></html>`, { status: options.status, headers })
}

export function signInPage(kind: PageKind, options: { request: Request; requestId: string; again: string; headers?: Headers }): Response {
  const texts = TEXTS[languageFor(options.request)]
  const [title, text] = texts[kind]
  const headers = new Headers(options.headers)
  if (kind === 'down') headers.set('retry-after', '60')
  const body = `<p>${escape(text)}</p>${kind === 'off' ? '' : `<p><a href="${escape(options.again)}">${escape(texts.again)}</a></p>`}<p><small>${escape(texts.number)}: ${escape(options.requestId)}</small></p>`
  return smallPage({ request: options.request, title, body, status: STATUS[kind], headers })
}
