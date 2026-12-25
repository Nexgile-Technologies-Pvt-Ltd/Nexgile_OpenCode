/** The page on which somebody picks who they are, when the Runtime runs in development and has no sign-in service (`src/routes/development.ts`). */
import { createHash } from 'node:crypto'
import type { DevelopmentSettings } from '../settings.ts'
import { escape, languageOf, STYLE } from './pages.ts'

const OWN_STYLE = `${STYLE}ul{list-style:none;padding:0}li{margin:.5rem 0}button{font:inherit;width:100%;text-align:start;padding:.625rem .875rem;border:1px solid GrayText;border-radius:.5rem;background:ButtonFace;color:ButtonText;cursor:pointer}small{color:GrayText}code{font-size:.9375rem}`
const POLICY = `default-src 'none'; style-src 'sha256-${createHash('sha256').update(OWN_STYLE).digest('base64')}'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`

const TEXTS = {
  en: {
    who: 'Who are you?',
    why: 'This Runtime runs in development: on this machine alone, with made-up people, and every run is a test. Whoever starts a run may not approve what it does. Pick another person for that.',
    noKey: 'Open the link of the command',
    noKeyWhy: 'This Runtime runs in development. The command <code>nexgile-agents dev</code> shows a link that lets you in, and this browser has not opened it yet.',
    number: 'Number',
  },
  de: {
    who: 'Wer sind Sie?',
    why: 'Diese Runtime läuft in der Entwicklung: nur auf diesem Rechner, mit ausgedachten Personen, und jeder Lauf ist ein Test. Wer einen Lauf startet, darf nicht genehmigen, was er tut. Wählen Sie dafür eine andere Person.',
    noKey: 'Öffnen Sie den Link des Befehls',
    noKeyWhy: 'Diese Runtime läuft in der Entwicklung. Der Befehl <code>nexgile-agents dev</code> zeigt einen Link, der Sie hereinlässt, und dieser Browser hat ihn noch nicht geöffnet.',
    number: 'Nummer',
  },
} as const

interface Page {
  request: Request
  requestId: string
  /** Where the form goes. */
  action: string
}

function page({ request, requestId }: Page, status: number, make: (texts: (typeof TEXTS)['en' | 'de']) => { title: string; body: string }): Response {
  const language = languageOf(request.headers.get('accept-language'))
  const texts = TEXTS[language]
  const { title, body } = make(texts)
  const html = `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(title)}</title><style>${OWN_STYLE}</style></head><body><main><h1>${escape(title)}</h1>${body}<p><small>${escape(texts.number)}: ${escape(requestId)}</small></p></main></body></html>`
  // "same-origin": with the usual "no-referrer" a browser sends the form without saying which page it comes from
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': POLICY, 'referrer-policy': 'same-origin' } })
}

export const keyMissingPage = (about: Page): Response => page(about, 403, (texts) => ({ title: texts.noKey, body: `<p>${texts.noKeyWhy}</p>` }))

export const peoplePage = (about: Page, people: DevelopmentSettings['people'], to: string): Response =>
  page(about, 200, (texts) => ({
    title: texts.who,
    body: `<p>${escape(texts.why)}</p><form method="post" action="${escape(about.action)}"><input type="hidden" name="to" value="${escape(to)}"><ul>${people.map(({ email, name }) => `<li><button name="person" value="${escape(email)}">${escape(name)}<br><small>${escape(email)}</small></button></li>`).join('')}</ul></form>`,
  }))
