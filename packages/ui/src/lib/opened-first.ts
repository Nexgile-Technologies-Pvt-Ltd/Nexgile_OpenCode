/**
 * For browser tests: a program that opens every link of an email before the person does. The mail systems of companies look at a page before they let
 * anybody go there, and chat programs fetch it for a preview: they ask for the address, and some open it in a real browser, where the scripts of the page
 * run and send what they send, a `POST` too. Nobody is signed in there, and no button is pressed. What a page does by itself has then happened without
 * the person, and a link that works once is used up. With `NEXGILE_E2E_OPENED_FIRST=<file>` each link of an email is opened in this way before a test reads
 * the email, so that the test itself says whether the person still gets there, and a line of the file says what each page sent by itself
 * (`apps/web/e2e/README.md`, "Whoever opens the links first").
 */
import { appendFileSync } from 'node:fs'

/** What is needed of Playwright's `Browser`, which this package does not depend on. */
interface Response { status(): number }
interface Request { method(): string; url(): string; response(): Promise<Response | null> }
interface Page {
  on(event: 'request', listener: (request: Request) => void): unknown
  goto(url: string, options: { timeout: number }): Promise<Response | null>
  waitForLoadState(state: 'networkidle', options: { timeout: number }): Promise<void>
  evaluate<T>(read: () => T): Promise<T>
  url(): string
}
interface OpensContexts { newContext(...options: never[]): Promise<{ newPage(): Promise<Page>; close(): Promise<void> }> }

export interface OpenedFirst {
  /** The address without what stands after `#` or `?`: a secret of the link belongs into no file. */
  link: string
  /** What the program is answered when it asks for the address, without its scripts. */
  head: number
  get: number
  /** What the page sent by itself and what it was answered: `POST /api/v1/… 200`. */
  sent: string[]
  /** Where the browser was in the end, and what stood there. */
  at: string
  shows: string
  /** The links that lead on from there, each asked for too. */
  further: string[]
}

const FURTHER = 20
const plain = (url: string): string => {
  const { origin, pathname, search, hash } = new URL(url)
  return `${origin}${pathname}${search && '?…'}${hash && '#…'}`
}

/** Each link of a message to one of our pages, once: as it stands in the text, and as it stands in the HTML. */
export function linksIn(message: string, ours: readonly string[]): string[] {
  const all = message.match(/https?:\/\/[^\s"'<>\\]+/g) ?? []
  return [...new Set(all.map((link) => link.replaceAll('&amp;', '&').replace(/[).,;:]+$/, '')))].filter((link) => ours.some((origin) => link === origin || link.startsWith(`${origin}/`)))
}

const statusOf = async (url: string, method: 'HEAD' | 'GET'): Promise<number> => {
  const response = await fetch(url, { method, redirect: 'manual' })
  await response.body?.cancel()
  return response.status
}

export async function openFirst(browser: OpensContexts, links: readonly string[], log = process.env.NEXGILE_E2E_OPENED_FIRST): Promise<OpenedFirst[]> {
  const opened: OpenedFirst[] = []
  for (const link of links) {
    const [head, get] = [await statusOf(link, 'HEAD'), await statusOf(link, 'GET')]
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      const sent: Array<Promise<string>> = []
      page.on('request', (request) => {
        if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return
        sent.push(request.response().catch(() => null).then((response) => `${request.method()} ${new URL(request.url()).pathname} ${response?.status() ?? 'no answer'}`))
      })
      await page.goto(link, { timeout: 30_000 })
      // a page that holds a line open is never quiet
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
      const { shows, leads } = await page.evaluate(() => ({
        shows: document.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 300),
        leads: [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].map(({ href }) => href),
      }))
      const ours = [...new Set(leads)].filter((href) => href.startsWith(`${new URL(link).origin}/`)).slice(0, FURTHER)
      const further = await Promise.all(ours.map(async (href) => `${plain(href)} ${await statusOf(href, 'GET')}`))
      opened.push({ link: plain(link), head, get, sent: await Promise.all(sent), at: plain(page.url()), shows, further })
    } finally {
      await context.close()
    }
  }
  if (log) for (const one of opened) appendFileSync(log, `${JSON.stringify(one)}\n`)
  return opened
}
