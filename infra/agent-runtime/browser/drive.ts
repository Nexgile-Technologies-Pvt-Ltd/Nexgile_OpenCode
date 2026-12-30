/**
 * What drives the browser of a sealed box (CNX-10, #2018): it opens one page, does the steps of one call there, and writes down what stands on
 * the page then. `inside.py` starts it with the call as a file, and it leaves `result.json` and one picture for each step in the folder of the box.
 *
 *   node drive.ts task.json
 *
 * The walls stand outside: the box has no network, and the service of the boxes opens a line only to a host on the list of the call. So a page
 * on another site is not reached, however somebody asks for it. What this program adds is what a line cannot show, because it is encrypted: it
 * sends nothing but questions to a site where nobody may fill in a form, it writes into no field for a password or a card, and it presses
 * nothing that signs in or pays. And it says in words why it stopped.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Frame, Locator, Page, Response, Route } from 'playwright-core'
import {
  aboutField, answered, type Control, choose, EMPTY, find, hear, hostOf, isAllowed, isOf, isOfPage, isThere, launch, leadsTo, left, lists, NOT_WHOLE, notEncrypted, PAGE_MS, plain, quoted, see, SEE_MS, type Seen, settle, Silent, STEP_MS, Stopped, time,
  wantsProof, whyElsewhere, within,
} from './page.ts'
import { PAYS } from './words.ts'

/** `packages/agent-runtime/src/connectors/web/box-browser.ts` writes it. */
export interface Task {
  address: string
  steps: Array<{ do: 'open' | 'click' | 'fill' | 'choose' | 'enter'; on?: string; with?: string }>
  sites: string[]
  never: string[]
  forms: string[]
  language: string | null
  withPictures: boolean
  /** Until the box is ended from outside. */
  seconds: number
}
/** Step 0 is the page with which it began. */
export interface Picture { step: number; file: string }
export interface Result {
  /** Why there is no page at all. Null: there is one. */
  failed: { code: 'not_allowed' | 'not_found' | 'away' | 'no_page' | 'sign_in' | 'broken'; message: string; status?: number } | null
  address: string
  title: string
  text: string
  controls: Control[]
  stopped: string | null
  pictures: Picture[]
  refused: string[]
  notes: string[]
}

const { address, steps, sites, never, forms, language, withPictures, seconds } = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as Task
const FOLDER = process.cwd()
/** Before the box ends: the last look at the page and the end of the browser. */
const LAST_MS = 5_000
/** Until a step is done. */
const WORK_MS = 45_000
Object.assign(lists, { sites, never, forms })
time.until = performance.now() + seconds * 1000 - LAST_MS

const refused = new Set<string>()
const notes: string[] = []
/** What was written into a field or chosen: it goes to the sites for forms alone. */
const filled: string[] = []
/** Why the last page was not opened, or something was not sent. */
let why: string | null = null
let held = 0
/** Sites whose own pages asked them for something in the way in which others send something. */
const notSent = new Set<string>()

/** A line of a page that still waits. Many a page sends numbers about its visitors to itself, and nothing is missing on it. */
const WAITS = /^\s*(?:loading|please wait|one moment|lädt|wird geladen|bitte warten|einen moment|chargement|cargando|caricamento|carregando|laden|ładowanie|laddar|načítání)(?!\p{L})[^\n]{0,20}$/imu
const partMissing = (host: string): string => `The page wanted to send something to ${quoted(host)}, which is not on the list of the sites that get something. Nothing was sent, so it still waits for a part of what it shows.`

/** Looks at every request of every page, frame and worker before it leaves the browser. */
async function look(route: Route): Promise<void> {
  const request = route.request()
  const url = request.url()
  const isPage = isOfPage(request)
  const stop = (reason: string) => {
    if (isPage) why = reason
    // the page that is there stays, and shows no mistake of the browser
    return route.abort(isPage ? 'aborted' : 'blockedbyclient')
  }
  const at = URL.parse(url)
  if (!at || !/^https?:$/.test(at.protocol)) return route.continue()
  const host = hostOf(url)
  if (!isAllowed(host)) {
    refused.add(host)
    return stop(leadsTo(host))
  }
  if (at.protocol === 'http:') {
    if (isPage && request.method() === 'GET') return route.fulfill({ status: 307, headers: { location: url.replace(/^http:/, 'https:') } })
    return stop(notEncrypted(host))
  }
  if (!isOf(host, forms)) {
    if (!/^(?:GET|HEAD|OPTIONS)$/.test(request.method())) {
      held++
      if (/^(?:fetch|xhr)$/.test(request.resourceType()) && host === hostOf(request.frame().url())) notSent.add(host)
      return stop(`It sends something to ${quoted(host)}, and this site is not on the list of the sites that get what is filled in.`)
    }
    const said = plain(url)
    if (filled.some((words) => words.length > 2 && said.includes(words))) return stop(`It takes what was filled in to ${quoted(host)}, and this site is not on the list of the sites that get it.`)
  }
  return route.continue()
}

/** The newest page: a link can open one of its own. */
const pageOf = (context: BrowserContext): Page => context.pages().at(-1)!
async function rest(page: Page): Promise<void> {
  if (!(await settle(page)) && isThere(page)) notes.push(NOT_WHOLE)
}

/** The newest answer to the question for a whole page. */
let newest: Response | null = null
const NOT_GIVEN: Record<number, [Code, string]> = {
  401: ['sign_in', 'It asks for a sign-in, and the browser never signs in.'], 403: ['sign_in', 'It does not give this page out (403). Many sites answer a program in this way.'],
  404: ['not_found', 'There is no such page.'], 410: ['not_found', 'This page is gone.'], 407: ['away', 'The way to it is closed.'],
}

async function open(page: Page, to: string): Promise<void> {
  why = null
  const host = hostOf(to)
  newest = null
  try {
    await page.goto(to, { waitUntil: 'commit', timeout: within(PAGE_MS) })
  } catch (error) {
    throw new NoPage(...whyNoPage(host, error as Error))
  }
  await rest(page)
  if (!isThere(page)) throw new NoPage('not_allowed', refusedNow()?.[1] ?? whyElsewhere(page))
  // the last one: a page that has got its proof loads itself again
  const answer = newest as Response | null
  const status = answer?.status() ?? 200
  const proof = answer && wantsProof(answer)
  if (proof !== null && (status >= 400 || (await answered(see(page), SEE_MS).then(({ text }) => text === '', () => true)))) throw new NoPage('sign_in', proof, 403)
  if (status >= 400) throw new NoPage(...(NOT_GIVEN[status] ?? (['away', `The site ${quoted(host)} answered with the number ${status}.`] as const)), status)
}

type Code = NonNullable<Result['failed']>['code']
class NoPage extends Stopped {
  readonly code: Code
  readonly status: number | undefined

  constructor(code: Code, message: string, status?: number) {
    super(message)
    this.code = code
    this.status = status
  }
}

function whyNoPage(host: string, { message }: Error): [Code, string] {
  if (why !== null) return ['not_allowed', why]
  if (/Download is starting/.test(message)) return ['no_page', 'At this address is a file, and no page. A file is read by its address.']
  // the service of the boxes gave no line, so the page has sent the browser somewhere else
  if (/ERR_TUNNEL_CONNECTION_FAILED/.test(message)) return refusedNow() ?? ['away', `The site ${quoted(host)} does not answer.`]
  if (/ERR_TOO_MANY_REDIRECTS/.test(message)) return ['not_found', 'The page sends in circles.']
  if (/ERR_CERT|ERR_SSL/.test(message)) return ['away', `The certificate of the site ${quoted(host)} is not right, so nobody knows who answers there.`]
  if (/Timeout/.test(message)) return ['away', `The site ${quoted(host)} did not answer in time.`]
  return ['away', `The site ${quoted(host)} does not answer.`]
}

/** A page has ended the program that shows it. */
let isBroken = false
const BROKEN = 'The page broke in the browser. It may need more memory than there is here.'

/** Hosts to which a site has sent the browser, and to which no line was opened. */
const away: string[] = []
function refusedNow(): [Code, string] | null {
  const host = away.pop()
  return host === undefined ? null : ['not_allowed', leadsTo(host)]
}

async function mayPress(found: Locator, name: string, isKey: boolean): Promise<void> {
  const { form, isButton } = await found.evaluate(aboutField)
  if (!isKey && !isButton) return
  const says = isKey ? '' : `${name} ${(await found.textContent().catch(() => '')) ?? ''} ${(await found.getAttribute('value').catch(() => '')) ?? ''}`
  if (form === 'payment' || PAYS.test(says)) throw new Stopped(`${isKey ? 'This form' : `The button ${quoted(name)}`} pays for something. The browser never pays: a person has to do that.`)
  if (form === 'password') throw new Stopped(`${isKey ? 'This form' : `The button ${quoted(name)}`} signs in. The browser never signs in anywhere.`)
}

async function mayFill(found: Locator, frame: Frame, name: string): Promise<void> {
  const { own } = await found.evaluate(aboutField)
  if (own === 'password') throw new Stopped(`The field ${quoted(name)} is for a password. The browser writes none, anywhere.`)
  if (own === 'payment') throw new Stopped(`The field ${quoted(name)} is for a card or an account. The browser never pays: a person has to do that.`)
  const host = hostOf(frame.url())
  if (!isOf(host, forms)) throw new Stopped(`On ${quoted(host)} nothing is filled in: this site is not on the list of the sites that get what is filled in.`)
}

async function work(context: BrowserContext, { do: what, on = '', with: words = '' }: Task['steps'][number]): Promise<void> {
  const page = pageOf(context)
  if (what === 'open') return open(page, words)
  why = null
  held = 0
  const { found, frame } = await find(page, what === 'click' ? 'click' : what === 'choose' ? 'list' : 'field', on)
  if (what === 'click') {
    await mayPress(found, on, false)
    await found.click({ timeout: within(STEP_MS) })
  } else {
    await mayFill(found, frame, on)
    if (what === 'enter') {
      await mayPress(found, on, true)
      await found.press('Enter', { timeout: within(STEP_MS) })
    } else {
      filled.push(words)
      if (what === 'fill') await found.fill(words, { timeout: within(STEP_MS) })
      else await choose(page, found, frame, on, words)
    }
  }
  // what a click begins, begins a moment later
  await page.waitForTimeout(150)
  const now = pageOf(context)
  await rest(now)
  if (why !== null) throw new Stopped(why)
  if (!isThere(now)) throw new Stopped(refusedNow()?.[1] ?? whyElsewhere(now))
  if (held === 0 || (what !== 'click' && what !== 'enter')) return
  notSent.clear()
  notes.push(`After ${quoted(on)} the page wanted to send something to a site that is not on the list of the sites that get it. Nothing was sent.`)
}

const pictures: Picture[] = []
async function picture(page: Page, step: number): Promise<void> {
  if (!withPictures || !isThere(page)) return
  const file = `${String(step).padStart(2, '0')}.png`
  await page.screenshot({ path: join(FOLDER, file), timeout: Math.max(2_000, within(STEP_MS)), animations: 'disabled' }).then(() => pictures.push({ step, file }), () => notes.push('There is no picture of one of the steps: the page did not come to rest.'))
}

async function drive(): Promise<Result> {
  const browser = await launch()
  const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block', viewport: { width: 1280, height: 800 }, ...(language !== null && { locale: language }) })
  hear(context)
  context.on('response', (response) => {
    if (isOfPage(response.request())) newest = response
  })
  context.on('page', (page) => {
    page.on('crash', () => (isBroken = true))
    page.on('dialog', (dialog) => {
      // it asks whether to leave the page, and the step that leaves it was meant so
      if (dialog.type() === 'beforeunload') return void dialog.accept().catch(() => {})
      notes.push(`The page said ${quoted(dialog.message())}${dialog.type() === 'alert' ? '' : ', and the answer was no'}.`)
      dialog.dismiss().catch(() => {})
    })
    page.on('download', (download) => {
      why = `It leads to the file ${quoted(download.suggestedFilename())}, and no page. A file is read by its address: ${download.url()}`
    })
  })
  // the site itself has sent the browser on: no question of the page, so nobody was asked before
  context.on('requestfailed', (request) => {
    const host = hostOf(request.url())
    if (request.redirectedFrom() === null || isAllowed(host) || host === '') return
    refused.add(host)
    if (isOfPage(request)) away.push(host)
  })
  // whatever could not be looked at stays here
  await context.route(() => true, (route) => look(route).catch(() => route.abort().catch(() => {})))
  const nothing: Seen = { address, title: '', text: '', controls: [] }
  const answer = (seen: Seen, more: Partial<Result> = {}): Result => {
    const isEmpty = more.failed === undefined && seen.text === '' && seen.controls.length === 0
    return { failed: null, ...seen, stopped: null, pictures, refused: [...refused], notes: [...new Set([...notes, ...(isEmpty ? [EMPTY] : []), ...(isEmpty || WAITS.test(seen.text) ? [...notSent].map(partMissing) : [])])], ...more }
  }
  let seen = nothing
  try {
    const first = await context.newPage()
    try {
      await open(first, address)
    } catch (error) {
      if (!(error instanceof NoPage)) throw error
      return answer(nothing, { failed: { code: error.code, message: error.message, ...(error.status !== undefined && { status: error.status }) } })
    }
    try {
      seen = await answered(see(first), SEE_MS)
    } catch (error) {
      if (!(error instanceof Silent)) throw error
      return answer(nothing, { failed: { code: 'no_page', message: isBroken ? BROKEN : error.message } })
    }
    await picture(first, 0)
    if (isBroken) return answer(nothing, { failed: { code: 'no_page', message: BROKEN } })
    for (const [i, step] of steps.entries()) {
      let stopped: string | null = null
      if (left() <= 1) stopped = `Its time of ${seconds} seconds was over.`
      else {
        await answered(work(context, step), WORK_MS).catch((error: unknown) => {
          if (error instanceof Stopped) stopped = error.message
          else if (/Timeout \d+ms exceeded|Target .*closed/.test((error as Error).message)) stopped = left() <= 1 ? `Its time of ${seconds} seconds was over.` : `${quoted(step.on ?? step.with ?? '')} did not answer in time. Something on the page may lie in front of it.`
          else throw error
        })
      }
      const page = pageOf(context)
      if (isThere(page)) {
        const gone = await answered(see(page), SEE_MS).then((now) => (seen = now) && null, (error: unknown) => (error instanceof Silent ? error.message : 'The page is gone.'))
        await picture(page, i + 1)
        if (isBroken) return answer(seen, { stopped: `After step ${i + 1} ("${step.do}") nobody knows what stands on the page. ${BROKEN}` })
        if (gone !== null && stopped === null) return answer(seen, { stopped: `After step ${i + 1} ("${step.do}") nobody knows what stands on the page. ${gone}` })
      }
      if (stopped !== null) return answer(seen, { stopped: `Step ${i + 1} ("${step.do}") was not done. ${stopped}` })
    }
    return answer(seen)
  } finally {
    await answered(browser.close(), SEE_MS).catch(() => {})
  }
}

// a window that a page closes at once must not end the work in the others
process.on('unhandledRejection', (error) => console.error(error))
const result = await drive().catch((error: unknown): Result => {
  console.error(error)
  return { failed: { code: 'broken', message: 'The browser broke.' }, address, title: '', text: '', controls: [], stopped: null, pictures: [], refused: [...refused], notes: [] }
})
writeFileSync(join(FOLDER, 'result.json'), JSON.stringify(result))
// a page that does not answer would hold this program
process.exit(0)
