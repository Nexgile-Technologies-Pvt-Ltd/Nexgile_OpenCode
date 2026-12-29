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
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { type BrowserContext, chromium, type Frame, type Locator, type Page, type Request, type Response, type Route } from 'playwright-core'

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
  failed: { code: 'not_allowed' | 'not_found' | 'away' | 'no_page' | 'sign_in' | 'broken'; message: string } | null
  address: string
  title: string
  text: string
  controls: Array<{ kind: string; name: string; value?: string }>
  stopped: string | null
  pictures: Picture[]
  refused: string[]
  notes: string[]
}

/** The door of the box, which `inside.py` holds open. */
const DOOR = process.env.NEXGILE_BOX_DOOR ?? '127.0.0.1:8118'
/** Nobody listens there. */
const NOWHERE = '127.0.0.1:9'
const PROGRAM = process.env.NEXGILE_BOX_BROWSER ?? '/usr/bin/chromium-headless-shell'
const FOLDER = process.cwd()

/** Before the box ends: the last look at the page and the end of the browser. */
const LAST_MS = 5_000
/** Until a site answers, and then until its page is there. A page without an end is taken as it stands. */
const PAGE_MS = 20_000
const TEXT_MS = 8_000
const STEP_MS = 8_000
/** So long a page may take until something with this name stands on it. */
const FIND_MS = 4_000
const QUIET_MS = 2_500
/** Until a page has told what stands on it, and until a step is done. A page whose program has no end never answers. */
const SEE_MS = 10_000
const WORK_MS = 45_000
const MOST_TEXT = 100_000
const MOST_CONTROLS = 400
const MOST_NAME = 200
const MOST_ENTRIES = 40

const { address, steps, sites, never, forms, language, withPictures, seconds } = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as Task
const begun = performance.now()
const left = (): number => Math.max(1, seconds * 1000 - LAST_MS - (performance.now() - begun))
const within = (ms: number): number => Math.min(ms, left())

const isOf = (host: string, list: string[]): boolean => list.some((one) => host === one || (one.startsWith('*.') && host.endsWith(one.slice(1))))
const isAllowed = (host: string): boolean => isOf(host, sites) && !isOf(host, never)
const hostOf = (url: string): string => (URL.parse(url)?.hostname ?? '').replace(/\.$/, '')
const leadsTo = (host: string): string => `It leads to ${quoted(host)}, and this site is not on the list of the sites that may be opened.`
const notEncrypted = (host: string): string => `It leads to a page on ${quoted(host)} that is not encrypted.`
const quoted = (words: string): string => `"${words.length > 80 ? `${words.slice(0, 80)}…` : words}"`

/** Why a step could not be done, in words for the agent. */
class Stopped extends Error {}
class Silent extends Stopped {
  constructor() {
    super('The page does not answer. A program on it has no end, or it has more parts than a browser can show.')
  }
}

/** Most of what a page is asked has no limit of its own. */
async function answered<T>(answer: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([answer, new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Silent()), within(ms))))])
  } finally {
    clearTimeout(timer)
  }
}

const refused = new Set<string>()
const notes: string[] = []
/** What was written into a field or chosen: it goes to the sites for forms alone. */
const filled: string[] = []
/** Why the last page was not opened, or something was not sent. */
let why: string | null = null
let held = 0

/** A page is to be opened, and no part of one. What a page opens in a window of its own is asked for before that window has a frame. */
function isOfPage(request: Request): boolean {
  if (!request.isNavigationRequest()) return false
  try {
    return request.frame().parentFrame() === null
  } catch {
    return true
  }
}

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
      return stop(`It sends something to ${quoted(host)}, and this site is not on the list of the sites that get what is filled in.`)
    }
    const said = plain(url)
    if (filled.some((words) => words.length > 2 && said.includes(words))) return stop(`It takes what was filled in to ${quoted(host)}, and this site is not on the list of the sites that get it.`)
  }
  return route.continue()
}

function plain(url: string): string {
  const words = url.replaceAll('+', ' ')
  try {
    return decodeURIComponent(words)
  } catch {
    return words
  }
}

/** The certificate authorities of the company, beside the ones that every browser knows. */
function trust(file: string): void {
  const store = join(homedir(), '.pki', 'nssdb')
  mkdirSync(store, { recursive: true })
  const certutil = (...args: string[]) => execFileSync('certutil', ['-d', `sql:${store}`, ...args], { stdio: 'ignore' })
  certutil('-N', '--empty-password')
  for (const [i, one] of (readFileSync(file, 'utf8').match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) ?? []).entries()) {
    const path = join(tmpdir(), `authority-${i}.pem`)
    writeFileSync(path, `${one}\n`)
    certutil('-A', '-t', 'C,,', '-n', `own-${i}`, '-i', path)
  }
}

/** The newest page: a link can open one of its own. */
const pageOf = (context: BrowserContext): Page => context.pages().at(-1)!
/** Not a mistake of the browser, and not a page where the box would have let nobody through. */
const isThere = (page: Page): boolean => /^https:/.test(page.url()) && isAllowed(hostOf(page.url()))
function whyElsewhere(page: Page): string {
  const host = hostOf(page.url())
  return !/^https?:/.test(page.url()) ? 'The page behind it does not answer.' : isAllowed(host) ? notEncrypted(host) : leadsTo(host)
}
const framesOf = (page: Page): Frame[] => page.frames().filter((frame) => frame === page.mainFrame() || (/^https:/.test(frame.url()) && isAllowed(hostOf(frame.url()))))

/** Until the page has said what it has to say, or for so long as anybody waits. */
async function settle(page: Page): Promise<void> {
  if (!(await page.waitForLoadState('domcontentloaded', { timeout: within(TEXT_MS) }).then(() => true, () => false)) && isThere(page)) notes.push('The page had not come to its end. This is what stood there until then.')
  await page.waitForLoadState('load', { timeout: within(TEXT_MS) }).catch(() => {})
  await page.waitForLoadState('networkidle', { timeout: within(QUIET_MS) }).catch(() => {})
}

const NOT_GIVEN: Record<number, [Code, string]> = {
  401: ['sign_in', 'It asks for a sign-in, and the browser never signs in.'], 403: ['sign_in', 'It does not give this page to a visitor.'],
  404: ['not_found', 'There is no such page.'], 410: ['not_found', 'This page is gone.'], 407: ['away', 'The way to it is closed.'],
}

async function open(page: Page, to: string): Promise<void> {
  why = null
  const host = hostOf(to)
  let answer: Response | null
  try {
    answer = await page.goto(to, { waitUntil: 'commit', timeout: within(PAGE_MS) })
  } catch (error) {
    throw new NoPage(...whyNoPage(host, error as Error))
  }
  await settle(page)
  if (!isThere(page)) throw new NoPage('not_allowed', refusedNow()?.[1] ?? whyElsewhere(page))
  const status = answer?.status() ?? 200
  if (status >= 400) throw new NoPage(...(NOT_GIVEN[status] ?? ['away', `The site ${quoted(host)} answered with the number ${status}.`]))
}

type Code = NonNullable<Result['failed']>['code']
class NoPage extends Stopped {
  readonly code: Code

  constructor(code: Code, message: string) {
    super(message)
    this.code = code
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

const CLICKED = ['link', 'button', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'checkbox', 'radio', 'switch', 'option', 'treeitem'] as const
const FIELDS = ['textbox', 'searchbox', 'spinbutton', 'combobox'] as const
const LISTS = ['combobox', 'listbox'] as const

/** What stands on the page under a name, the exact one first. `More (2)` is the second one with the name "More", as `controls` counts them. */
async function find(page: Page, kind: 'click' | 'field' | 'list', name: string): Promise<{ found: Locator; frame: Frame }> {
  const [, short, nth] = /^(.+) \((\d{1,3})\)$/s.exec(name) ?? []
  const ways = (frame: Frame, words: string, exact: boolean): Locator[] => {
    const roles = kind === 'click' ? CLICKED : kind === 'field' ? FIELDS : LISTS
    const byRole = roles.map((role) => frame.getByRole(role, { name: words, exact })).reduce((all, one) => all.or(one))
    // a part of a text is no name of something that can be pressed
    return kind === 'click' ? [byRole, ...(exact ? [frame.getByText(words, { exact })] : [])] : [byRole, frame.getByLabel(words, { exact }), frame.getByPlaceholder(words, { exact })]
  }
  const until = performance.now() + within(FIND_MS)
  for (;;) {
    for (const exact of [true, false]) {
      for (const [words, at] of short === undefined ? [[name, 0] as const] : [[name, 0] as const, [short, Number(nth) - 1] as const]) {
        for (const frame of framesOf(page)) {
          for (const way of ways(frame, words, exact)) {
            const seen = way.filter({ visible: true })
            if ((await seen.count().catch(() => 0)) > at) return { found: seen.nth(at), frame }
          }
        }
      }
    }
    if (performance.now() > until) throw new Stopped(`There is no ${kind === 'click' ? 'button and no link' : kind === 'field' ? 'field' : 'list'} ${quoted(name)} on the page.`)
    await page.waitForTimeout(200)
  }
}

/** As much of a page as is looked at from inside of it. The types of a browser would hold for every program beside this one. */
interface Part {
  id: string
  tagName: string
  type?: string
  form?: Part | null
  labels?: Iterable<{ textContent: string | null }> | null
  options: Iterable<{ label: string; value: string }>
  getAttribute(name: string): string | null
  closest(what: string): Part | null
  querySelectorAll(what: string): Iterable<Part>
}
declare const document: { body: { innerText: string } | null }

/** What a field is for, and what its form asks for beside it. It runs in the page. */
function aboutField(element: Part): { own: 'password' | 'payment' | null; form: 'password' | 'payment' | null; isButton: boolean } {
  const words = (one: Part) => [one.getAttribute('name'), one.id, one.getAttribute('placeholder'), one.getAttribute('aria-label'), ...[...(one.labels ?? [])].map((label) => label.textContent)].join(' ').toLowerCase()
  const kindOf = (one: Part): 'password' | 'payment' | null => {
    const fill = (one.getAttribute('autocomplete') ?? '').toLowerCase()
    if (one.type === 'password' || /(?:^|\s)(?:current-password|new-password|one-time-code)(?:\s|$)/.test(fill)) return 'password'
    if (/(?:^|\s)cc-/.test(fill)) return 'payment'
    if (!/^(?:input|select|textarea)$/i.test(one.tagName) || /^(?:hidden|submit|button|checkbox|radio)$/.test(one.type ?? '')) return null
    return /card.?(?:number|no\b|holder)|\bcc.?(?:num|exp|csc)|\bcv[cv]2?\b|\biban\b|kartennummer|kreditkarte|prüf(?:ziffer|nummer)|numéro de (?:la )?carte|número de (?:la )?tarjeta|numero (?:della )?carta|kaartnummer/.test(words(one)) ? 'payment' : null
  }
  const form = element.form ?? element.closest('form')
  const others = form ? [...form.querySelectorAll('input, select, textarea')].map(kindOf) : []
  return {
    own: kindOf(element), form: others.find((one) => one !== null) ?? null,
    isButton: element.closest('button, input[type=submit], input[type=button], input[type=image], [role=button]') !== null,
  }
}

/** What stands on a button that costs money. A link is only read, and "How to pay duties" is a page. */
const PAYS = /(?<!\p{L})(?:pay|buy|purchase|donate|check ?out|order now|place (?:your |my |the )?order|(?:jetzt |kosten|zahlungs)pflichtig|jetzt bestellen|jetzt kaufen|kaufen|bezahlen|zur kasse|spenden|payer|acheter|commander|passer (?:la |ma )?commande|pagar|comprar|finalizar compra|realizar pedido|paga|pagare|acquista|ordina ora|betalen|kopen|afrekenen|bestelling plaatsen|zapłać|kup teraz|kupuję|zamawiam|betala|köp|betal|køb|zaplatit|koupit)(?!\p{L})/iu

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

async function choose(page: Page, list: Locator, frame: Frame, name: string, entry: string): Promise<void> {
  if ((await list.evaluate(({ tagName }: Part) => tagName)) === 'SELECT') {
    const entries = await list.evaluate(({ options }: Part) => [...options].map(({ label, value }) => ({ label: label.trim(), value })))
    const wanted = entries.find(({ label }) => label === entry) ?? entries.find(({ label, value }) => label.toLowerCase() === entry.toLowerCase() || value === entry)
    if (!wanted) throw new Stopped(`The list ${quoted(name)} has no entry ${quoted(entry)}. It has: ${entries.slice(0, MOST_ENTRIES).map(({ label }) => quoted(label)).join(', ')}.`)
    await list.selectOption({ value: wanted.value }, { timeout: within(STEP_MS) })
    return
  }
  // a list that the page has made itself opens with a click
  await list.click({ timeout: within(STEP_MS) })
  const one = frame.getByRole('option', { name: entry, exact: true }).filter({ visible: true }).first()
  await one.click({ timeout: within(FIND_MS) }).catch(() => {
    throw new Stopped(`The list ${quoted(name)} has no entry ${quoted(entry)}.`)
  })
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
  await settle(now)
  if (why !== null) throw new Stopped(why)
  if (!isThere(now)) throw new Stopped(refusedNow()?.[1] ?? whyElsewhere(now))
  if (held > 0 && (what === 'click' || what === 'enter')) notes.push(`After ${quoted(on)} the page wanted to send something to a site that is not on the list of the sites that get it. Nothing was sent.`)
}

const KINDS: Record<string, string> = {
  link: 'link', button: 'button', tab: 'button', menuitem: 'button', menuitemcheckbox: 'choice', menuitemradio: 'choice', checkbox: 'choice', radio: 'choice', switch: 'choice',
  textbox: 'field', searchbox: 'field', spinbutton: 'field', combobox: 'list', listbox: 'list',
}
/** One line of what the page says to somebody who cannot see it (https://playwright.dev/docs/aria-snapshots). */
const LINE = /^( *)- '?([a-z]+)(?: "((?:[^"\\]|\\.)*)")?((?: \[[^\]]*\])*)'?(?::(?: (.*))?)?$/

function controlsOf(snapshot: string): Result['controls'] {
  const controls: Array<{ kind: string; name: string; value?: string; entries?: string[] }> = []
  let list: { depth: number; of: (typeof controls)[number] } | null = null
  for (const line of snapshot.split('\n')) {
    const [, room, role, name = '', signs = '', words = ''] = LINE.exec(line) ?? []
    if (role === undefined) continue
    const said = name.replaceAll(/\\(.)/g, '$1').slice(0, MOST_NAME)
    if (list && room!.length <= list.depth) list = null
    if (role === 'option' && list) {
      if (signs.includes('[selected]')) list.of.value = said
      list.of.entries!.push(said)
      continue
    }
    const kind = KINDS[role]
    if (kind === undefined || said === '' || signs.includes('[disabled]')) continue
    const isOn = kind === 'choice' && !role.startsWith('menuitem') ? (signs.includes('[checked]') ? 'on' : 'off') : undefined
    const one = { kind: kind === 'list' && words !== '' ? 'field' : kind, name: said, ...((isOn ?? words) !== '' && { value: isOn ?? words.replace(/^"(.*)"$/, '$1').slice(0, MOST_NAME) }), ...(kind === 'list' && { entries: [] as string[] }) }
    if (one.value === undefined || one.value === '') delete one.value
    controls.push(one)
    if (kind === 'list') list = { depth: room!.length, of: one }
  }
  const times = new Map<string, number>()
  return controls.slice(0, MOST_CONTROLS).map(({ entries, ...one }) => {
    const key = `${KINDS[one.kind] ?? one.kind} ${one.name}`
    const nth = (times.get(key) ?? 0) + 1
    times.set(key, nth)
    const others = (entries ?? []).filter((entry) => entry !== one.value).slice(0, MOST_ENTRIES)
    return { ...one, name: nth > 1 ? `${one.name} (${nth})` : one.name, ...(others.length > 0 && { value: `${one.value ?? ''} (it can be: ${others.join(', ')})`.trim() }) }
  })
}

type Seen = Pick<Result, 'address' | 'title' | 'text' | 'controls'>
async function see(page: Page): Promise<Seen> {
  const texts: string[] = []
  const controls: Result['controls'] = []
  for (const frame of framesOf(page)) {
    texts.push(await frame.evaluate(() => document.body?.innerText ?? '').catch(() => ''))
    controls.push(...controlsOf(await frame.locator('body').ariaSnapshot({ timeout: within(3_000) }).catch(() => '')))
  }
  return { address: page.url(), title: await page.title().catch(() => ''), text: texts.map((one) => one.trim()).filter((one) => one !== '').join('\n\n').slice(0, MOST_TEXT), controls: controls.slice(0, MOST_CONTROLS) }
}

const pictures: Picture[] = []
async function picture(page: Page, step: number): Promise<void> {
  if (!withPictures || !isThere(page)) return
  const file = `${String(step).padStart(2, '0')}.png`
  await page.screenshot({ path: join(FOLDER, file), timeout: Math.max(2_000, within(STEP_MS)), animations: 'disabled' }).then(() => pictures.push({ step, file }), () => notes.push('There is no picture of one of the steps: the page did not come to rest.'))
}

async function drive(): Promise<Result> {
  if (process.env.NODE_EXTRA_CA_CERTS) trust(process.env.NODE_EXTRA_CA_CERTS)
  const browser = await chromium.launch({
    executablePath: PROGRAM,
    args: [
      // every line goes to the door of the box, also one to this machine. "socks" is the way of the lines that stay open (WebSocket), and it leads nowhere
      `--proxy-server=http=${DOOR};https=${DOOR};socks=${NOWHERE}`, '--proxy-bypass-list=<-loopback>',
      '--disable-blink-features=SharedWorker', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-quic', '--disable-gpu', '--no-zygote',
    ],
  })
  const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block', viewport: { width: 1280, height: 800 }, ...(language !== null && { locale: language }) })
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
  const answer = (seen: Seen, more: Partial<Result> = {}): Result => ({ failed: null, ...seen, stopped: null, pictures, refused: [...refused], notes: [...new Set(notes)], ...more })
  let seen = nothing
  try {
    const first = await context.newPage()
    try {
      await open(first, address)
    } catch (error) {
      if (!(error instanceof NoPage)) throw error
      return answer(nothing, { failed: { code: error.code, message: error.message } })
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
