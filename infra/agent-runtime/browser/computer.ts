/**
 * What keeps the browser of a computer open that an agent works on (SBX-4, #2075). `inside.py` starts it with the call as a file. From then on each
 * line of its standard input is one act, and each act has one line as its answer: what stands on the page now, a picture of it, the files that
 * came, and what is needed to begin again in another box.
 *
 *   node computer.ts task.json
 *
 * As for `drive.ts`, the walls stand outside: only a host on the list of the call gets a line. What this program adds:
 *
 * - Whatever sends, buys, deletes or accepts terms is not pressed. The answer says what it is, and the act comes again with the seal of that
 *   answer after a person has said yes. When the page has changed meanwhile, the seal is another one, and nothing is pressed.
 * - Names can deceive, so a request that would change something at a site is held back whatever its button is called, unless a person has said yes
 *   to this act, or the project has named the control as one that nobody has to be asked about.
 * - It writes no password that the agent gives. A sign-in comes by a line of its own, goes to the page of its own site alone, and is in no text and
 *   in no picture.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { BrowserContext, Download, ElementHandle, Frame, Locator, Page, Request, Route } from 'playwright-core'
import {
  aboutField, answered, choose, type Control, ELSEWHERE, EMPTY, find, framesOf, hear, hostOf, isAllowed, isOf, isOfPage, isThere, launch, leadsTo, lists, NOT_WHOLE, notEncrypted, PAGE_MS, type Part, plain, quoted, see, SEE_MS, settle, Silent, STEP_MS, Stopped,
  time, wantsProof, whyElsewhere, within,
} from './page.ts'
import { DELETES, DOES, ORDERS, PAYS, SENDS, TERMS } from './words.ts'

/** `packages/agent-runtime/src/box/computers.ts` writes it. */
export interface ComputerTask {
  sites: string[]
  never: string[]
  forms: string[]
  /** The names of controls that send something, and nobody has to be asked about it. */
  free: string[]
  language: string | null
}
/** The first line, before any act: what an earlier box had, as the answer to its last act gave it. */
export interface First { saved: Saved | null }

export interface Yes { seal: string; says: string[] }
export type Act =
  | { do: 'look' }
  | { do: 'open'; address: string; yes?: Yes }
  | { do: 'press' | 'enter'; on: string; yes?: Yes }
  | { do: 'fill' | 'choose'; on: string; with: string }
  | { do: 'attach'; on: string; name: string; type: string; bytes: string }
  | { do: 'back' }
  | { do: 'tab'; tab: number; close?: boolean }
  /** The page has a form for it. `site`: the host that it belongs to. */
  | { do: 'sign_in'; site: string; name: string; password: string }
  | { do: 'code'; code: string }
  /** A person alone: a place of the picture, a text for the field that has the focus, a key. */
  | { do: 'point'; x: number; y: number; yes?: Yes }
  | { do: 'type'; text: string }
  | { do: 'key'; name: string; yes?: Yes }
  | { do: 'scroll'; down: number }
export type Line = Act & { key: string; /** `self`: a person who may say yes to nothing here, because they have started the work. */ by: 'agent' | 'person' | 'self'; /** Only find and show what the act is about. */ aim?: boolean; ms: number }

export interface Box { x: number; y: number; w: number; h: number }
export interface Asks {
  for: 'send' | 'buy' | 'delete' | 'terms'
  on: string
  /** What the form holds, field by field. */
  fields: Array<{ name: string; value: string }>
  /** Where it would go, when the browser knows it: `POST portal.example.com/orders`. */
  to: string | null
  /** What the page asked in a window of its own: "Really delete?". */
  says: string[]
  seal: string
}
export interface Said {
  key: string
  end: 'done' | 'asks' | 'stopped' | 'code'
  why: string | null
  asks: Asks | null
  page: { address: string; title: string; text: string; controls: Control[]; tabs: Array<{ title: string; address: string }>; here: number }
  /** `isCut`: there are more words in sight than are told here. */
  sight: { png: string; width: number; height: number; mark: Box | null; words: Array<Box & { text: string }>; isCut: boolean } | null
  /** What the keyboard is at. */
  focus: { name: string; isField: boolean; isSecret: boolean } | null
  file: { name: string; bytes: string } | null
  refused: string[]
  notes: string[]
  hadUnseen: boolean
  saved: Saved | null
}
export interface Saved {
  v: 1
  state: Awaited<ReturnType<BrowserContext['storageState']>>
  tabs: Array<{ address: string; session: Record<string, string>; filled: Filled[] }>
  here: number
}
interface Filled { do: 'fill' | 'choose'; on: string; with: string }

const VIEW = { width: 1280, height: 800 }
const ACT_MS = 45_000
const FILE_MS = 30_000
const TITLE_MS = 1_000
const WINDOW_MS = 5_000
/** Of a file that comes from a site. */
const MOST_FILE = 20 * 1024 * 1024
const MOST_SAVED = 4 * 1024 * 1024
const MOST_TABS = 10
const MOST_WORDS = 6_000
const MOST_FIELDS = 40
/** Before the first act of a sign-in is over: the next page with the field for the password, or for a code. */
const NEXT_FIELD_MS = 10_000
const HIDDEN = '•••'

const { NEXGILE_BROWSER_FOLDER: FOLDER } = process.env
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })[Symbol.asyncIterator]()
/** Beside the Runtime it comes as the first line. A box has it as a file, and goes with all that is in it. */
async function given(): Promise<string> {
  if (ELSEWHERE === null) return readFileSync(process.argv[2]!, 'utf8')
  const { value, done } = await lines.next()
  // whoever began this program is gone already
  if (done) process.exit(0)
  return value
}
const task = JSON.parse(await given()) as ComputerTask
Object.assign(lists, { sites: task.sites, never: task.never, forms: task.forms })

/** What the last act may do. What a page sends until the next act belongs to it. */
interface Now { isOpening: boolean; maySend: boolean; isFree: boolean; held: string[]; why: string | null; yes: Yes | null; asked: string[]; /** How much was held back when the act had its answer. */ told: number | null }
const nothing = (): Now => ({ isOpening: false, maySend: false, isFree: false, held: [], why: null, yes: null, asked: [], told: null })
let now = nothing()
let notes: string[] = []
const refused = new Set<string>()
/** Texts that stand in no answer and in no picture. */
const secrets = new Set<string>()
const filled = new WeakMap<Page, Filled[]>()
/** What was written into any field: only a site for forms gets it. */
const written: string[] = []
const away: string[] = []
let here: Page | null = null
let coming: Download[] = []
// beside the Runtime this folder is on its disk. A Runtime that was killed takes nothing away, so this program makes the folder itself and takes it away again
if (ELSEWHERE !== null && FOLDER) {
  mkdirSync(FOLDER, { recursive: true, mode: 0o700 })
  process.on('exit', () => rmSync(FOLDER, { recursive: true, force: true }))
}
const DOWNLOADS = mkdtempSync(join(tmpdir(), 'downloads-'))

const isFree = (name: string): boolean => task.free.some((one) => one.trim().toLowerCase() === name.replace(/ \(\d{1,3}\)$/, '').trim().toLowerCase())
const hide = (text: string): string => [...secrets].reduce((said, secret) => said.replaceAll(secret, HIDDEN), text)

/** A question in the form that many sites ask with GraphQL. It changes nothing, although it is sent as a POST. */
function isQuestion(request: Request): boolean {
  let body: unknown
  try {
    body = JSON.parse(request.postData() ?? '')
  } catch {
    return false
  }
  const all = Array.isArray(body) ? body : [body]
  return all.length > 0 && all.every((one: { query?: unknown } | null) => typeof one?.query === 'string' && /^\s*(?:#[^\n]*\n\s*)*(?:query\b|fragment\b|\{)/.test(one.query) && !/(?:^|\})\s*(?:mutation|subscription)\b/.test(one.query))
}

/** Looks at every request of every page, frame and worker before it leaves the browser. */
async function look(route: Route): Promise<void> {
  const request = route.request()
  const url = request.url()
  const isPage = isOfPage(request)
  const stop = (reason: string) => {
    if (isPage) now.why = reason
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
  const asks = /^(?:GET|HEAD|OPTIONS)$/.test(request.method())
  const said = `${plain(url)}\n${asks ? '' : plain(request.postData() ?? '')}`
  if (!isOf(host, lists.forms)) {
    if (!asks) return stop(`It sends something to ${quoted(host)}, and this site is not on the list of the sites that get what is filled in.`)
    if ([...written, ...secrets].some((words) => words.length > 2 && said.includes(words))) return stop(`It takes what was filled in to ${quoted(host)}, and this site is not on the list of the sites that get it.`)
    return route.continue()
  }
  if (asks || now.maySend || isQuestion(request)) return route.continue()
  // a page fetches what it shows in this way too. As long as nobody has done anything on it, it can send nothing that comes from here
  if (now.isOpening && ![...written, ...secrets].some((words) => words.length > 2 && said.includes(words))) return route.continue()
  const to = `${request.method()} ${host}${at.pathname}`
  // what a page counts about its visitors, nobody has to decide
  if (request.resourceType() !== 'ping' && !now.held.includes(to)) now.held.push(to)
  return route.abort(isPage ? 'aborted' : 'blockedbyclient')
}

/** What a control does and what is sent with it. It runs in the page. */
function aboutPress(element: Part & { innerText?: string; value?: string; href?: string; type?: string }) {
  type Field = Part & { value?: string; checked?: boolean; files?: Iterable<{ name: string }> | null; selectedOptions?: Iterable<{ label: string }> }
  const clean = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim()
  const control = (element.closest('button, a, input, summary, [role=button], [role=link], label') ?? element) as Field & { innerText?: string; href?: string }
  const form = (control.form ?? element.closest('form')) as (Part & { getAttribute(name: string): string | null }) | null
  const nameOf = (one: Field): string => clean([...(one.labels ?? [])].map((label) => label.textContent).join(' ')) || clean(one.getAttribute('aria-label')) || clean(one.getAttribute('placeholder')) || clean(one.getAttribute('name')) || one.tagName.toLowerCase()
  const fields: Array<{ name: string; value: string }> = []
  for (const one of (form ? [...form.querySelectorAll('input, select, textarea')] : []) as Field[]) {
    const type = (one.type ?? '').toLowerCase()
    if (/^(?:hidden|submit|button|image|reset)$/.test(type) || ((type === 'checkbox' || type === 'radio') && !one.checked)) continue
    const isSecret = type === 'password' || /(?:^|\s)(?:current-password|new-password|one-time-code)(?:\s|$)/.test((one.getAttribute('autocomplete') ?? '').toLowerCase())
    const value = isSecret ? (one.value ? '•••' : '') : type === 'file' ? [...(one.files ?? [])].map(({ name }) => name).join(', ') : type === 'checkbox' || type === 'radio' ? 'on' : one.selectedOptions ? [...one.selectedOptions].map(({ label }) => clean(label)).join(', ') : (one.value ?? '')
    if (value !== '') fields.push({ name: nameOf(one).slice(0, 200), value: value.slice(0, 2_000) })
  }
  const around = (element.closest('form, dialog, [role=dialog], [role=alertdialog]') ?? element.closest('main, article, section') ?? (document.body as Part | null)) as { innerText?: string } | null
  const tag = control.tagName.toLowerCase()
  const type = (control.getAttribute('type') ?? '').toLowerCase()
  const href = control.getAttribute('href')
  const isButton = tag === 'button' || (tag === 'input' && /^(?:submit|button|image)$/.test(type)) || control.getAttribute('role') === 'button'
  const input = (tag === 'label' ? ((control as unknown as { control?: Field | null }).control ?? null) : control) as Field | null
  return {
    words: clean([control.innerText ?? '', tag === 'input' ? control.value : '', control.getAttribute('aria-label'), control.getAttribute('title'), input ? nameOf(input) : ''].join(' ')).slice(0, 2_000),
    /** As a person reads it. */
    name: (clean(control.getAttribute('aria-label')) || clean(control.innerText) || (tag === 'input' && isButton ? clean(control.value) : '') || (input ? nameOf(input) : tag)).slice(0, 200),
    isButton,
    isChoice: /^(?:checkbox|radio)$/.test((input?.type ?? '').toLowerCase()) || /^(?:checkbox|switch|radio|menuitemcheckbox)$/.test(control.getAttribute('role') ?? ''),
    // one that leads to a page is only read
    isLink: tag === 'a' && href !== null && !/^(?:#|javascript:|$)/i.test(href),
    submits: form !== null && ((tag === 'button' && type !== 'button' && type !== 'reset') || (tag === 'input' && /^(?:submit|image)$/.test(type))),
    method: (form?.getAttribute('method') ?? 'get').toLowerCase(),
    action: form?.getAttribute('action') ?? '',
    fields,
    around: clean(around?.innerText).slice(0, 20_000),
  }
}
declare const document: { body: { innerText: string } | null }

/** Whether somebody has to be asked before this is pressed. `isKey`: Enter in a field, which presses the button of its form. */
async function asksOf(found: Pick<ElementHandle<Part>, 'evaluate'>, name: string, isKey: boolean, says: string[], held: string[]): Promise<Asks | null> {
  const about = await found.evaluate(aboutPress)
  const words = isKey ? '' : `${name} ${about.words}`
  const short = about.words.length <= 60
  const counts = isKey || about.isButton || about.isChoice || !about.isLink || short
  const kind = !counts ? null
    : (PAYS.test(words) || ORDERS.test(name.trim())) && !(about.isLink && !starts(PAYS, words, name)) ? 'buy' as const
      : DELETES.test(words) && !(about.isLink && !starts(DELETES, words, name)) ? 'delete' as const
        : TERMS.test(words) && !(about.isLink && !starts(TERMS, words, name)) ? 'terms' as const
          : isFree(name) ? null
            : (about.isButton && SENDS.test(words)) || ((about.submits || isKey) && about.method === 'post') ? 'send' as const
              : null
  if (kind === null && says.length === 0 && held.length === 0) return null
  const address = here!.url().replace(/#.*$/, '')
  const to = held[0] ?? ((about.submits || isKey) && about.method === 'post' ? `POST ${hostOf(address)}${URL.parse(about.action || address, address)?.pathname ?? ''}` : null)
  const fields = about.fields.slice(0, MOST_FIELDS).map((field) => ({ name: hide(field.name), value: hide(field.value) }))
  const seal = createHash('sha256').update(JSON.stringify([address, name, isKey, kind, about.action, about.method, fields, hide(about.around), says])).digest('hex')
  return { for: kind ?? 'send', on: name, fields, to, says, seal }
}

/** A link that begins with the word does it: "Delete". One that has it somewhere is about it: "How to delete your account". */
function starts(what: RegExp, words: string, name: string): boolean {
  return (what.exec(name)?.index ?? what.exec(words)?.index ?? 99) < 3
}

class Asked extends Stopped {
  readonly asks: Asks

  constructor(asks: Asks, words = 'A person has to say yes to this first.') {
    super(words)
    this.asks = asks
  }
}
class NeedsCode extends Stopped {}

async function mayFill(found: Locator, frame: Frame, name: string, by: Line['by']): Promise<void> {
  const { own } = await found.evaluate(aboutField)
  if (by === 'agent') {
    if (own === 'password') throw new Stopped(`The field ${quoted(name)} is for a password or a code. You write none: a sign-in is done with the tool for it, or by a person.`)
    if (own === 'payment') throw new Stopped(`The field ${quoted(name)} is for a card or an account. A person has to fill it in.`)
  }
  const host = hostOf(frame.url())
  if (!isOf(host, lists.forms)) throw new Stopped(`On ${quoted(host)} nothing is filled in: this site is not on the list of the sites that get what is filled in.`)
}

async function goTo(page: Page, address: string): Promise<void> {
  const host = hostOf(address)
  if (!/^https?:\/\//i.test(address)) throw new Stopped('An address begins with https://.')
  if (!isAllowed(host)) {
    refused.add(host)
    throw new Stopped(leadsTo(host))
  }
  try {
    const answer = await page.goto(address, { waitUntil: 'commit', timeout: within(PAGE_MS) })
    await rest(page)
    const status = answer?.status() ?? 200
    const proof = answer && wantsProof(answer)
    if (proof !== null && status >= 400) notes.push(proof)
    else if (status >= 400) notes.push(status === 404 || status === 410 ? 'There is no such page.' : status === 401 || status === 403 ? 'The site does not give this page to somebody who is not signed in, or may not see it.' : `The site answered with the number ${status}.`)
  } catch (error) {
    const { message } = error as Error
    if (/Download is starting/.test(message)) {
      // the address of a file. The word that it comes may take a moment longer than the mistake
      for (const until = performance.now() + 3_000; coming.length === 0 && performance.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 50))
      return
    }
    throw new Stopped(now.why ?? (/ERR_TUNNEL_CONNECTION_FAILED/.test(message) && away.length > 0 ? leadsTo(away.pop()!) : /ERR_TOO_MANY_REDIRECTS/.test(message) ? 'The page sends in circles.' : /ERR_CERT|ERR_SSL/.test(message) ? `The certificate of the site ${quoted(host)} is not right, so nobody knows who answers there.` : /Timeout/.test(message) ? `The site ${quoted(host)} did not answer in time.` : `The site ${quoted(host)} does not answer.`))
  }
}

async function rest(page: Page): Promise<void> {
  if (!(await settle(page)) && isThere(page)) notes.push(NOT_WHOLE)
}

/** After something that can begin another page, a window of its own or a file. */
async function after(context: BrowserContext, on: string): Promise<void> {
  // what a click begins, begins a moment later
  await here!.waitForTimeout(150).catch(() => {})
  const newest = context.pages().at(-1)!
  if (here!.isClosed()) here = newest
  await rest(here!)
  if (now.why !== null) throw new Stopped(now.why)
  if (!isThere(here!) && coming.length === 0 && here!.url() !== 'about:blank') throw new Stopped(away.length > 0 ? leadsTo(away.pop()!) : whyElsewhere(here!))
  if (now.held.length > 0 && !now.maySend) notes.push(`After ${quoted(on)} the page wanted to send something. It was held back.`)
}

/** Only what is to be shown: the control in sight, and whether a person has to be asked. */
async function aimAt(line: Line): Promise<Aimed> {
  if (line.do === 'open') {
    const host = hostOf(line.address)
    if (line.by === 'agent' && isOf(host, lists.forms) && DOES.test(line.address.replace(/^https?:\/\/[^/]*/, '')) && !isFree(line.address)) {
      const asks: Asks = { for: 'send', on: line.address, fields: [], to: `GET ${host}${URL.parse(line.address)?.pathname ?? ''}`, says: line.yes?.says ?? [], seal: createHash('sha256').update(JSON.stringify([line.address, line.yes?.says ?? []])).digest('hex') }
      return { found: null, frame: null, asks }
    }
    return { found: null, frame: null, asks: null }
  }
  if (line.by === 'self' && (line.do === 'point' || (line.do === 'key' && (line.name === 'Enter' || line.name === 'Space')))) {
    const under = await controlUnder(here!, line.do === 'point' ? line : null)
    if (under === null) return { found: null, frame: null, asks: null }
    const { form, own } = await under.evaluate(aboutField)
    const { submits, name } = await under.evaluate(aboutPress)
    // with their own name and password anybody may sign in
    if (form === 'password' && (submits || line.do === 'key')) return { found: null, frame: null, asks: null, signsIn: true }
    return { found: null, frame: null, asks: await asksOf(under, name, line.do === 'key' && own !== null, [], []) }
  }
  if (!('on' in line)) return { found: null, frame: null, asks: null }
  const { found, frame } = await find(here!, line.do === 'press' || line.do === 'attach' ? 'click' : line.do === 'choose' ? 'list' : 'field', line.on)
  await found.scrollIntoViewIfNeeded({ timeout: within(STEP_MS) }).catch(() => {})
  if (line.do === 'fill' || line.do === 'choose') await mayFill(found, frame, line.on, line.by)
  if ((line.do !== 'press' && line.do !== 'enter') || line.by !== 'agent') return { found, frame, asks: null }
  const { form, own } = await found.evaluate(aboutField)
  if (form === 'password' && (own !== null || line.do === 'enter' || (await found.evaluate(aboutPress)).submits)) throw new Stopped(`${line.do === 'enter' ? 'This form' : `The button ${quoted(line.on)}`} signs in. A sign-in is done with the tool for it, or by a person.`)
  return { found, frame, asks: await asksOf(found, line.on, line.do === 'enter', line.yes?.says ?? [], []) }
}
interface Aimed { found: Locator | null; frame: Frame | null; asks: Asks | null; signsIn?: boolean }

/** What lies at a place of the picture, or has the focus. A part of a page of its own is looked into, and null is a part that nobody can look into: what it sends is held back all the same. */
async function controlUnder(page: Page, at: { x: number; y: number } | null): Promise<ElementHandle<Part> | null> {
  let frame = page.mainFrame()
  let [x, y] = [at?.x ?? 0, at?.y ?? 0]
  for (let depth = 0; depth < 5; depth++) {
    const found = (await frame.evaluateHandle(({ x, y, isPlace }) => {
      const doc = (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): unknown; activeElement: unknown } }).document
      let one = (isPlace ? doc.elementFromPoint(x, y) : doc.activeElement) as { shadowRoot?: typeof doc | null } | null
      while (one?.shadowRoot) {
        const inner = (isPlace ? one.shadowRoot.elementFromPoint(x, y) : one.shadowRoot.activeElement) as typeof one
        if (!inner || inner === one) break
        one = inner
      }
      return one
    }, { x, y, isPlace: at !== null })).asElement() as ElementHandle<Part> | null
    const inside = found && (await found.contentFrame())
    if (!inside) return found
    const place = await found.boundingBox()
    if (!isThere(page) || !framesOf(page).includes(inside) || place === null) return null
    ;[x, y] = [(at?.x ?? 0) - place.x, (at?.y ?? 0) - place.y]
    frame = inside
  }
  return null
}

async function work(context: BrowserContext, line: Line, { found, frame, asks, signsIn = false }: Aimed): Promise<void> {
  const page = here!
  const mayAll = line.by === 'person'
  const yes = 'yes' in line ? (line.yes ?? null) : null
  if (!mayAll && asks !== null && yes === null) throw new Asked(asks)
  if (!mayAll && yes !== null && asks?.seal !== yes.seal) {
    // what was held back at first is asked about by what was held, which only another press can tell
    const again = asks ?? (found && 'on' in line ? await asksOf(found, line.on, line.do === 'enter', yes.says, ['?']) : null)
    if (again?.seal !== yes.seal) throw new Asked({ ...(again ?? { for: 'send', on: 'on' in line ? line.on : '', fields: [], to: null, says: [], seal: '' }) }, 'The page is not any more as it was when a person said yes, so nothing was pressed.')
  }
  now.isFree = 'on' in line && isFree(line.on)
  now.maySend = mayAll || signsIn || yes !== null || now.isFree
  now.yes = yes
  const remember = (what: Filled) => filled.set(page, [...(filled.get(page) ?? []).filter(({ on }) => on !== what.on), what])
  switch (line.do) {
    case 'look':
      return
    case 'open':
      now.isOpening = true
      return goTo(page, line.address)
    case 'back':
      now.isOpening = true
      if ((await page.goBack({ waitUntil: 'commit', timeout: within(PAGE_MS) }).catch(() => null)) === null) throw new Stopped('There is no page before this one.')
      return after(context, 'back')
    case 'tab': {
      const wanted = context.pages()[line.tab - 1]
      if (!wanted) throw new Stopped(`There is no tab ${line.tab}.`)
      if (line.close && context.pages().length > 1) {
        await wanted.close()
        if (wanted === here) here = context.pages().at(-1)!
      } else here = wanted
      return void (await here!.bringToFront())
    }
    case 'fill': {
      const { own } = await found!.evaluate(aboutField)
      if (own === 'password') secrets.add(line.with)
      else written.push(line.with)
      await found!.fill(line.with, { timeout: within(STEP_MS) })
      if (own !== 'password') remember({ do: 'fill', on: line.on, with: line.with })
      return after(context, line.on)
    }
    case 'choose':
      written.push(line.with)
      await choose(page, found!, frame!, line.on, line.with)
      remember({ do: 'choose', on: line.on, with: line.with })
      return after(context, line.on)
    case 'attach':
      return attach(context, page, found!, line)
    case 'press':
    case 'enter': {
      // the browser says that there is a new window when its first page begins, which takes longer than a click
      const opens = await found!.evaluate((element: Part) => /^(?!$|_(?:self|parent|top)$)/.test(element.closest('a')?.getAttribute('target') ?? ''))
      const window = opens ? context.waitForEvent('page', { timeout: within(WINDOW_MS) }).catch(() => null) : null
      if (line.do === 'press') await found!.click({ timeout: within(STEP_MS) })
      else await found!.press('Enter', { timeout: within(STEP_MS) })
      await window
      await after(context, line.on)
      const says = now.asked
      if (now.held.length === 0 && says.length === 0) return
      if (mayAll) return throwAsked(yes)
      // the control as it stands there now, because that is what a person sees in the picture
      const asked = await find(here!, line.do === 'press' ? 'click' : 'field', line.on).then((one) => asksOf(one.found, line.on, line.do === 'enter', [...(yes?.says ?? []), ...says], now.held.length > 0 ? now.held : ['?']), () => null)
      if (asked === null) throw new Stopped(`After ${quoted(line.on)} the page wanted to send something, and it was held back because a person has to say yes first. ${quoted(line.on)} is not there any more, so go there again.`)
      throw new Asked({ ...asked, to: now.held[0] ?? null })
    }
    case 'point': {
      await page.mouse.click(line.x, line.y)
      await after(context, 'a place of the picture')
      return throwAsked(yes)
    }
    case 'type': {
      const focus = await focusOf(page)
      if (!focus?.isField) throw new Stopped('No field has the focus. Press on one first.')
      if (focus.isSecret && line.text.length > 0) secrets.add(line.text)
      else written.push(line.text)
      await page.keyboard.press('ControlOrMeta+a')
      if (line.text === '') await page.keyboard.press('Delete')
      else await page.keyboard.insertText(line.text)
      return after(context, focus.name)
    }
    case 'key':
      await page.keyboard.press(line.name)
      await after(context, line.name)
      return throwAsked(yes)
    case 'scroll':
      await page.mouse.wheel(0, line.down)
      return void (await page.waitForTimeout(200))
    case 'sign_in':
      return signIn(context, line)
    case 'code':
      return enterCode(context, line.code)
  }
}

/** A person who has a page under their own hands is asked only what the page itself asks. */
function throwAsked(yes: Yes | null): void {
  if (now.asked.length > 0) throw new Asked({ for: 'send', on: '', fields: [], to: null, says: [...(yes?.says ?? []), ...now.asked], seal: '' }, 'The page asks something first.')
}

async function attach(context: BrowserContext, page: Page, found: Locator, { on, name, type, bytes }: Extract<Act, { do: 'attach' }>): Promise<void> {
  if (!isOf(hostOf(page.url()), lists.forms)) throw new Stopped(`On ${quoted(hostOf(page.url()))} nothing is handed in: this site is not on the list of the sites that get what is filled in.`)
  const file = { name, mimeType: type, buffer: Buffer.from(bytes, 'base64') }
  if (await found.evaluate((element: Part) => element.tagName === 'INPUT' && element.type === 'file')) await found.setInputFiles(file, { timeout: within(STEP_MS) })
  else {
    const chosen = page.waitForEvent('filechooser', { timeout: within(4_000) }).catch(() => null)
    await found.click({ timeout: within(STEP_MS) })
    const chooser = await chosen
    if (!chooser) throw new Stopped(`${quoted(on)} takes no file.`)
    await chooser.setFiles(file)
  }
  await after(context, on)
}

const USER = 'input[autocomplete~="username"], input[type="email"], input[name*="user" i], input[name*="login" i], input[name*="mail" i], input[id*="user" i], input[id*="login" i], input[id*="mail" i]'
const PASSWORD = 'input[type="password"]'
const CODE = 'input[autocomplete~="one-time-code"], input[name*="otp" i], input[name*="code" i], input[id*="otp" i], input[id*="code" i], input[name*="token" i]:not([type="hidden"])'

async function first(page: Page, what: string, ms = 0): Promise<{ found: Locator; frame: Frame } | null> {
  const until = performance.now() + within(ms)
  for (;;) {
    for (const frame of framesOf(page)) {
      const seen = frame.locator(what).filter({ visible: true })
      if ((await seen.count().catch(() => 0)) > 0) return { found: seen.first(), frame }
    }
    if (performance.now() >= until) return null
    await page.waitForTimeout(200)
  }
}

/** Writes the sign-in into the form of the page, when it is a page of the site that it belongs to. */
async function signIn(context: BrowserContext, { site, name, password }: Extract<Act, { do: 'sign_in' }>): Promise<void> {
  const belongs = ({ frame }: { frame: Frame }): void => {
    const at = URL.parse(frame.url())
    if (at?.protocol !== 'https:' || hostOf(frame.url()) !== site) throw new Stopped(`The page that asks for a sign-in is on ${quoted(hostOf(frame.url()))}, and the sign-in belongs to ${quoted(site)}. It is given to nobody else.`)
  }
  for (const secret of [password]) if (secret !== '') secrets.add(secret)
  now.maySend = true
  let field = await first(here!, PASSWORD)
  const user = await first(here!, USER)
  if (user === null && field === null) throw new Stopped('There is no form for a sign-in on this page. Open the page that has one first.')
  if (user !== null) {
    belongs(user)
    await user.found.fill(name, { timeout: within(STEP_MS) })
  }
  if (field === null) {
    // many a site asks for the name first, and for the password on its next page
    await user!.found.press('Enter', { timeout: within(STEP_MS) })
    await after(context, 'the sign-in')
    field = await first(here!, PASSWORD, NEXT_FIELD_MS)
    if (field === null) throw new Stopped('The site asked for no password after the name.')
  }
  belongs(field)
  await field.found.fill(password, { timeout: within(STEP_MS) })
  await field.found.press('Enter', { timeout: within(STEP_MS) })
  await after(context, 'the sign-in')
  await isIn(context)
}

async function enterCode(context: BrowserContext, code: string): Promise<void> {
  secrets.add(code)
  now.maySend = true
  const field = await first(here!, CODE, 1_000)
  if (field === null) throw new Stopped('The page asks for no code any more.')
  await field.found.fill(code, { timeout: within(STEP_MS) })
  await field.found.press('Enter', { timeout: within(STEP_MS) }).catch(() => {})
  await after(context, 'the code')
  await isIn(context)
}

async function isIn(context: BrowserContext): Promise<void> {
  const until = performance.now() + within(3_000)
  for (;;) {
    if ((await first(here!, PASSWORD)) === null) break
    if (performance.now() > until) throw new Stopped('The site did not take the sign-in. It is not tried again by itself, because many a site locks who tries too often.')
    await here!.waitForTimeout(200)
  }
  await rest(here!)
  if ((await first(here!, CODE)) !== null) throw new NeedsCode('The site asks for a code that only a person has.')
  void context
}

/** The words that stand in sight, where they stand, and what a person cannot see although it stands there. It runs in the page. */
function inSight({ most, view }: { most: number; view: { width: number; height: number } }): { words: Array<{ text: string; x: number; y: number; w: number; h: number }>; isCut: boolean; unseen: string[] } {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const { document: doc, getComputedStyle, NodeFilter } = globalThis as any
  const words: Array<{ text: string; x: number; y: number; w: number; h: number }> = []
  const unseen: string[] = []
  let isCut = false
  const isIn = (r: any): boolean => r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < view.height && r.left < view.width
  const rgb = (text: string): number[] | null => { const all = /^rgba?\(([^)]+)\)$/.exec(text)?.[1]?.split(/[ ,/]+/).map(Number); return all ? [all[0]!, all[1]!, all[2]!, all[3] ?? 1] : null }
  const behind = (element: any): number[] | null => {
    for (let one = element; one; one = one.parentElement ?? one.getRootNode()?.host ?? null) {
      const { backgroundColor, backgroundImage } = getComputedStyle(one)
      if (backgroundImage !== 'none') return null
      const color = rgb(backgroundColor)
      if (color === null || (color[3]! > 0 && color[3]! < 1)) return null
      if (color[3] === 1) return color
    }
    return [255, 255, 255, 1]
  }
  const cannotBeSeen = (element: any): boolean => {
    const { color, fontSize, opacity } = getComputedStyle(element)
    if (parseFloat(fontSize) < 3 || Number(opacity) < 0.05) return true
    const [front, back] = [rgb(color), behind(element)]
    if (front === null) return false
    if (front[3]! < 0.05) return true
    return back !== null && Math.max(...[0, 1, 2].map((i) => Math.abs(front[i]! - back[i]!))) < 12
  }
  const add = (text: string, r: any): void => {
    if (words.length >= most) isCut = true
    else words.push({ text, x: r.left, y: r.top, w: r.width, h: r.height })
  }
  const through = (root: any): void => {
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === 1) {
        if (node.shadowRoot) through(node.shadowRoot)
        if (/^(?:INPUT|TEXTAREA|SELECT)$/.test(node.tagName) && !/^(?:hidden|password|checkbox|radio|file)$/.test(node.type)) {
          const r = node.getBoundingClientRect()
          const text = node.tagName === 'SELECT' ? (node.selectedOptions?.[0]?.label ?? '') : node.value || node.placeholder || ''
          if (text && isIn(r)) for (const word of text.split(/\s+/)) if (word) add(word, r)
        }
        continue
      }
      const parent = node.parentElement
      const text = node.nodeValue ?? ''
      if (!parent || !text.trim() || /^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(parent.tagName)) continue
      if (typeof parent.checkVisibility === 'function' && !parent.checkVisibility()) continue
      if (cannotBeSeen(parent)) {
        if (unseen.length < 200) unseen.push(text.replace(/\s+/g, ' ').trim())
        continue
      }
      const range = doc.createRange()
      range.selectNodeContents(node)
      if (![...range.getClientRects()].some(isIn)) continue
      for (const { 0: word, index } of text.matchAll(/\S+/g)) {
        range.setStart(node, index)
        range.setEnd(node, index + word.length)
        for (const r of range.getClientRects()) if (isIn(r)) add(word, r)
      }
    }
  }
  if (doc.body) through(doc.body)
  return { words, isCut, unseen }
  /* eslint-enable @typescript-eslint/no-explicit-any */
}

async function wordsOf(page: Page): Promise<{ words: Array<Box & { text: string }>; isCut: boolean; unseen: string[] }> {
  const all: { words: Array<Box & { text: string }>; isCut: boolean; unseen: string[] } = { words: [], isCut: false, unseen: [] }
  for (const frame of framesOf(page)) {
    let [left, top] = [0, 0]
    if (frame !== page.mainFrame()) {
      const at = await frame.frameElement().then((element) => element.boundingBox()).catch(() => null)
      if (at === null) continue
      ;[left, top] = [at.x, at.y]
    }
    const seen = await frame.evaluate(inSight, { most: MOST_WORDS - all.words.length, view: VIEW })
    all.words.push(...seen.words.map((word) => ({ ...word, text: word.text, x: Math.round(word.x + left), y: Math.round(word.y + top), w: Math.ceil(word.w), h: Math.ceil(word.h) })))
    all.isCut ||= seen.isCut
    all.unseen.push(...seen.unseen)
  }
  return all
}

/** What is black in the picture before it leaves the box: fields for passwords, and whatever shows a secret that this program knows. */
async function masksOf(page: Page): Promise<Locator[]> {
  const masks: Locator[] = []
  for (const frame of framesOf(page)) {
    masks.push(frame.locator(PASSWORD), frame.locator('input[autocomplete~="one-time-code"]'))
    for (const secret of secrets) {
      if (secret.trim() === '') continue
      masks.push(frame.getByText(secret))
      const holds = await frame.locator('input, textarea').evaluateAll((all, words) => all.flatMap((one, index) => ((one as unknown as { value?: string }).value?.includes(words) ? [index] : [])), secret).catch(() => [])
      masks.push(...holds.map((index) => frame.locator('input, textarea').nth(index)))
    }
  }
  return masks
}

async function sightOf(page: Page, marked: Locator | null): Promise<{ sight: Said['sight']; unseen: string[] }> {
  if (!isThere(page)) return { sight: null, unseen: [] }
  for (let times = 0; times < 3; times++) {
    const before = await wordsOf(page)
    const png = await page.screenshot({ timeout: Math.max(2_000, within(STEP_MS)), animations: 'disabled', caret: 'initial', mask: await masksOf(page), maskColor: '#000000' })
    const after = await wordsOf(page)
    // the words have to stand where the picture shows them, because what is hidden is covered by its place
    if (times < 2 && JSON.stringify(before.words) !== JSON.stringify(after.words)) continue
    if (JSON.stringify(before.words) !== JSON.stringify(after.words)) {
      notes.push('There is no picture of the page: it did not come to rest.')
      return { sight: null, unseen: after.unseen }
    }
    const at = marked ? await marked.boundingBox({ timeout: 1_000 }).catch(() => null) : null
    const mark = at ? { x: Math.round(at.x), y: Math.round(at.y), w: Math.ceil(at.width), h: Math.ceil(at.height) } : null
    return { sight: { png: png.toString('base64'), ...VIEW, mark, words: before.words.map((word) => ({ ...word, text: hide(word.text) })), isCut: before.isCut }, unseen: before.unseen }
  }
  return { sight: null, unseen: [] }
}

/** What the keyboard is at. A person who works without a mouse hears it, also when it is a link or a button. */
const focusOf = async (page: Page): Promise<Said['focus']> => {
  for (const isField of [true, false]) {
    for (const frame of framesOf(page)) {
      const focused = frame.locator(isField ? `input:focus:not(${NO_TEXT}), textarea:focus, [contenteditable]:focus` : ':focus:not(html, body, iframe)').last()
      if ((await focused.count().catch(() => 0)) === 0) continue
      const own = isField ? (await focused.evaluate(aboutField)).own : null
      const name = await focused.evaluate((element: Part) => ([...(element.labels ?? [])].map(({ textContent }) => textContent).join(' ') || element.getAttribute('aria-label') || element.getAttribute('placeholder') || (/^(?:button|submit|reset)$/.test(element.type ?? '') && element.getAttribute('value')) || (/^(?:input|select|textarea)$/i.test(element.tagName) ? '' : element.textContent) || element.getAttribute('title') || element.getAttribute('name') || '').replace(/\s+/g, ' ').trim())
      return { name: hide(name).slice(0, 200), isField, isSecret: own === 'password' }
    }
  }
  return null
}
const NO_TEXT = ['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'range', 'color'].map((type) => `[type="${type}" i]`).join(', ')

/** The file that has just come. One without an end, or a larger one than anybody can use here, is broken off. */
async function fileOf(download: Download): Promise<Said['file']> {
  const name = download.suggestedFilename()
  const until = performance.now() + within(FILE_MS)
  let path: string | null = null
  let isOver = false
  const done = download.path().then((at) => (path = at), () => null).finally(() => (isOver = true))
  while (!isOver && performance.now() < until) await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 200))])
  if (!isOver) {
    await download.cancel().catch(() => {})
    notes.push(`The file ${quoted(name)} had not come to its end after ${FILE_MS / 1000} seconds, so nothing of it was kept.`)
    return null
  }
  if (path === null) {
    notes.push(`The file ${quoted(name)} did not come: ${(await download.failure().catch(() => null)) ?? 'the site broke off'}.`)
    return null
  }
  const bytes = ELSEWHERE === null ? (statSync(path).size > MOST_FILE ? 'large' : readFileSync(path)) : await fetched(ELSEWHERE, name)
  if (bytes === 'large') notes.push(`The file ${quoted(name)} is larger than ${MOST_FILE / 1024 / 1024} MB, so it was not kept.`)
  else if (bytes === null) notes.push(`The file ${quoted(name)} came to the browser, and it could not be fetched from there.`)
  else return { name, bytes: bytes.toString('base64') }
  return null
}
/** A file that came to a browser elsewhere lies there, and not on this machine. */
async function fetched(line: string, name: string): Promise<Buffer | 'large' | null> {
  const answer = await fetch(`${line.replace(/^ws/, 'http')}/file?name=${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(within(FILE_MS)) }).catch(() => null)
  return answer?.status === 200 ? Buffer.from(await answer.arrayBuffer()) : answer?.status === 413 ? 'large' : null
}

async function savedOf(context: BrowserContext): Promise<Saved | null> {
  const pages = context.pages()
  const tabs = await Promise.all(pages.map(async (page) => {
    const session = await page.evaluate(() => ({ ...(globalThis as unknown as { sessionStorage: Record<string, string> }).sessionStorage })).catch(() => ({}))
    return { address: page.url(), session, filled: filled.get(page) ?? [] }
  }))
  const saved: Saved = { v: 1, state: await context.storageState({ indexedDB: true }).catch(() => context.storageState()), tabs, here: Math.max(0, pages.indexOf(here!)) }
  if (JSON.stringify(saved).length <= MOST_SAVED) return saved
  const small: Saved = { ...saved, state: { cookies: saved.state.cookies, origins: [] }, tabs: tabs.map((tab) => ({ ...tab, session: {} })) }
  return JSON.stringify(small).length <= MOST_SAVED ? small : null
}

/** One act from its line to its answer. */
async function answer(context: BrowserContext, line: Line): Promise<Said> {
  time.until = performance.now() + line.ms
  const late = now.told !== null && now.held.length > now.told ? [`The page wanted to send something by itself (${now.held.at(-1)}). It was held back.`] : []
  now = nothing()
  notes = late
  coming = []
  let end: Said['end'] = 'done'
  let why: string | null = null
  let asks: Asks | null = null
  let marked: Locator | null = null
  try {
    const aimed = await answered(aimAt(line), ACT_MS)
    marked = aimed.found
    if (!line.aim) {
      marked = null
      await answered(work(context, line, aimed), ACT_MS)
    } else if (aimed.asks) ({ asks, end } = { asks: aimed.asks, end: 'asks' })
  } catch (error) {
    const { message } = error as Error
    if (error instanceof Asked) {
      ;({ asks } = error)
      end = 'asks'
      marked = await find(here!, line.do === 'enter' ? 'field' : 'click', asks.on).then(({ found }) => found, () => null)
      await marked?.scrollIntoViewIfNeeded({ timeout: 2_000 }).catch(() => {})
    } else if (error instanceof NeedsCode) end = 'code'
    else end = 'stopped'
    if (error instanceof Silent) return silent(context, line, message)
    if (error instanceof Stopped) why = message
    else if (/Timeout \d+ms exceeded/.test(message)) why = `${quoted('on' in line ? line.on : 'The page')} did not answer in time. Something on the page may lie in front of it.`
    else if (/Target .*closed|has been closed/.test(message)) why = 'The page is gone.'
    else throw error
  }
  let file: Said['file'] = null
  for (const download of coming.splice(0)) file = (await fileOf(download)) ?? file
  if (context.pages().length === 0) await context.newPage()
  if (here!.isClosed()) here = context.pages().at(-1)!
  const page = here!
  const nowhere = { address: page.url(), title: '', text: '', controls: [] as Control[] }
  const seen = line.aim || !isThere(page) ? nowhere : await answered(see(page), SEE_MS).catch((error: unknown) => (error instanceof Silent ? null : nowhere))
  if (seen === null) return silent(context, line, why ?? new Silent().message)
  if (!line.aim && isThere(page) && seen.text === '' && seen.controls.length === 0) notes.push(EMPTY)
  const { sight, unseen } = await answered(sightOf(page, marked), SEE_MS).catch(() => {
    notes.push('There is no picture of the page.')
    return { sight: null, unseen: [] as string[] }
  })
  let text = seen.text
  const invisible = unseen.filter((words) => words.length > 1 && text.replace(/\s+/g, ' ').includes(words))
  if (invisible.length > 0) {
    for (const words of invisible) text = without(text, words)
    notes.push('The page has a text that nobody can see. It was left out.')
  }
  const saved = line.aim ? null : await answered(savedOf(context), SEE_MS).catch(() => null)
  const tabs = await tabsOf(context)
  const focus = await answered(focusOf(page), TITLE_MS).catch(() => null)
  now.told = now.held.length
  return {
    key: line.key, end, why: why === null ? null : hide(why), asks,
    page: {
      address: hide(seen.address), title: hide(seen.title), text: hide(text), controls: seen.controls.map((one) => ({ ...one, name: hide(one.name), ...(one.value !== undefined && { value: hide(one.value) }) })),
      tabs, here: context.pages().indexOf(page) + 1,
    },
    sight, focus, file, refused: [...refused], notes: [...new Set(notes)].map(hide), hadUnseen: invisible.length > 0, saved,
  }
}

const tabsOf = (context: BrowserContext): Promise<Said['page']['tabs']> =>
  Promise.all(context.pages().map(async (one) => ({ title: hide(await answered(one.title(), TITLE_MS).catch(() => '')), address: hide(one.url()) })))

/** A page whose program has no end cannot even be asked for its title. It is closed, and an empty one takes its place. */
async function silent(context: BrowserContext, { key }: Line, why: string): Promise<Said> {
  const page = here!
  here = await context.newPage()
  page.close().catch(() => {})
  now.told = now.held.length
  return {
    key, end: 'stopped', why: `${hide(why)} It was closed.`, asks: null, page: { address: here.url(), title: '', text: '', controls: [], tabs: await tabsOf(context), here: context.pages().indexOf(here) + 1 },
    sight: null, focus: null, file: null, refused: [...refused], notes: [...new Set(notes)].map(hide), hadUnseen: false, saved: null,
  }
}

/** The words may stand there with other room between them. */
function without(text: string, words: string): string {
  const parts = words.split(' ').map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return text.replace(new RegExp(parts.join('\\s+'), 'g'), '')
}

async function begin(saved: Saved | null): Promise<BrowserContext> {
  const browser = await launch(DOWNLOADS)
  const { language } = task
  const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block', viewport: VIEW, ...(language !== null && { locale: language }), ...(saved && { storageState: saved.state }) })
  // whoever reads a page that is broken learns nothing: another box begins again with what was saved
  browser.on('disconnected', () => process.exit(3))
  hear(context)
  context.on('page', (page) => {
    page.on('crash', () => process.exit(3))
    page.on('dialog', (dialog) => {
      if (dialog.type() === 'beforeunload') return void dialog.accept().catch(() => {})
      if (dialog.type() === 'alert') notes.push(`The page said ${quoted(hide(dialog.message()))}.`)
      // it asks once more before it does it. A person who said yes has seen this question, or is asked again with it
      else if (dialog.type() === 'confirm' && (now.yes?.says.includes(dialog.message()) || (now.isFree && ![PAYS, DELETES, TERMS].some((what) => what.test(dialog.message()))))) return void dialog.accept().catch(() => {})
      else if (dialog.type() === 'confirm') now.asked.push(dialog.message())
      else notes.push(`The page asked ${quoted(hide(dialog.message()))}, and got no answer.`)
      dialog.dismiss().catch(() => {})
    })
    page.on('download', (download) => coming.push(download))
    // a link can open a page of its own, and then this is the one to work on
    here = page
    if (context.pages().length > MOST_TABS) void context.pages()[0]!.close().catch(() => {})
  })
  // the site itself has sent the browser on: no question of the page, so nobody was asked before
  context.on('requestfailed', (request) => {
    const host = hostOf(request.url())
    if (request.redirectedFrom() === null || isAllowed(host) || host === '') return
    refused.add(host)
    if (isOfPage(request)) away.push(host)
  })
  if (ELSEWHERE !== null) await withoutCalls(context)
  // whatever could not be looked at stays here
  await context.route(() => true, (route) => look(route).catch(() => route.abort().catch(() => {})))
  if (saved) await again(context, saved)
  if (context.pages().length === 0) await context.newPage()
  return context
}

/** What speaks past a proxy is taken out of every page of a browser elsewhere, at the other end of its line. This program does not begin when it is still there. */
async function withoutCalls(context: BrowserContext): Promise<void> {
  const page = await context.newPage()
  if (await page.evaluate(() => ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport', 'SharedWorker'].some((name) => name in globalThis))) process.exit(3)
  await page.close()
  here = null
}

/** The pages of an earlier box, and what was filled in on them. */
async function again(context: BrowserContext, { tabs, here: at }: Saved): Promise<void> {
  time.until = performance.now() + 60_000
  now = { ...nothing(), isOpening: true }
  const sessions: Record<string, Record<string, string>> = {}
  for (const { address, session } of tabs) if (/^https:/.test(address)) sessions[new URL(address).origin] = session
  await context.addInitScript((all) => {
    const { location, sessionStorage } = globalThis as unknown as { location: { origin: string }; sessionStorage: { length: number; setItem(name: string, value: string): void } }
    try {
      if (sessionStorage.length === 0) for (const [name, value] of Object.entries(all[location.origin] ?? {})) sessionStorage.setItem(name, value)
    } catch {}
  }, sessions)
  for (const { address, filled: fields } of tabs) {
    const page = await context.newPage()
    if (!/^https:/.test(address)) continue
    await goTo(page, address).catch(() => {})
    for (const field of fields) {
      const { found, frame } = await find(page, field.do === 'choose' ? 'list' : 'field', field.on).catch(() => ({ found: null, frame: null }))
      if (!found) continue
      written.push(field.with)
      await (field.do === 'fill' ? found.fill(field.with, { timeout: 2_000 }) : choose(page, found, frame, field.on, field.with)).catch(() => {})
      filled.set(page, [...(filled.get(page) ?? []), field])
    }
  }
  here = context.pages()[at] ?? context.pages().at(-1) ?? null
}

const say = (what: object): boolean => process.stdout.write(`${JSON.stringify(what)}\n`)

// a window that a page closes at once must not end the work in the others
process.on('unhandledRejection', (error) => console.error(error))
let context: BrowserContext | null = null
for await (const text of { [Symbol.asyncIterator]: () => lines }) {
  if (text === '') continue
  if (context === null) {
    context = await begin((JSON.parse(text) as First).saved)
    here ??= context.pages().at(-1)!
    say({ key: 'begin' })
    continue
  }
  const line = JSON.parse(text) as Line
  try {
    say(await answer(context, line))
  } catch (error) {
    console.error(String((error as Error).message).slice(0, 2_000))
    // nobody knows what stands on the page, so another box begins again
    process.exit(3)
  }
}
process.exit(0)
