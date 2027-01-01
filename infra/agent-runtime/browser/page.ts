/**
 * What the two programs share that drive the browser of a sealed box: `drive.ts` goes through the steps of one call, `computer.ts` keeps a browser
 * open for an agent. Here stands what a page is for both: which sites may be opened, how a control is found by the name that a person reads, what
 * a field is for, and what stands on the page.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, type BrowserContext, chromium, type Frame, type Locator, type Page, type Request, type Response } from 'playwright-core'

/** Of the call. The program sets them before the first page. */
export const lists: { sites: string[]; never: string[]; forms: string[] } = { sites: [], never: [], forms: [] }
/** When what is done now has to be over, by the clock of `performance`. */
export const time = { until: Infinity }
export const left = (): number => Math.max(1, time.until - performance.now())
export const within = (ms: number): number => Math.min(ms, left())

export interface Control { kind: string; name: string; value?: string }
export interface Seen { address: string; title: string; text: string; controls: Control[] }

/** The door of the box, which `inside.py` holds open. */
const DOOR = process.env.NEXGILE_BOX_DOOR ?? '127.0.0.1:8118'
/** Nobody listens there. */
const NOWHERE = '127.0.0.1:9'
const PROGRAM = process.env.NEXGILE_BOX_BROWSER ?? '/usr/bin/chromium-headless-shell'
/**
 * The browser runs elsewhere, in an account of the customer, and this is the line to it on this machine (APP-4, #2149). At its other end stands what is the
 * door and the network of a box here: packages/agent-runtime/src/outside-places/browserbase/wall.ts.
 */
export const ELSEWHERE = process.env.NEXGILE_BROWSER_LINE ?? null
const LINE_MS = 30_000

/** Until a site answers, and then until its page is there. A page without an end is taken as it stands. */
export const PAGE_MS = 20_000
const TEXT_MS = 8_000
export const STEP_MS = 8_000
/** So long a page may take until something with this name stands on it. */
const FIND_MS = 4_000
/** A page that loads nothing for so long has what it needs. */
const STILL_MS = 500
/** So long after its beginning a page may still load, and after a click. */
const REST_MS = 8_000
/** What takes longer is a line that stays open, and what the same page asks for again and again is no part of it. */
const ASKED_MS = 5_000
const MOST_TIMES = 2
/** Until a page has told what stands on it, and until a step is done. A page whose program has no end never answers. */
export const SEE_MS = 10_000
export const MOST_TEXT = 100_000
export const MOST_CONTROLS = 400
const MOST_NAME = 200
const MOST_ENTRIES = 40

export const isOf = (host: string, list: string[]): boolean => list.some((one) => host === one || (one.startsWith('*.') && host.endsWith(one.slice(1))))
export const isAllowed = (host: string): boolean => isOf(host, lists.sites) && !isOf(host, lists.never)
export const hostOf = (url: string): string => (URL.parse(url)?.hostname ?? '').replace(/\.$/, '')
export const leadsTo = (host: string): string => `It leads to ${quoted(host)}, and this site is not on the list of the sites that may be opened.`
export const notEncrypted = (host: string): string => `It leads to a page on ${quoted(host)} that is not encrypted.`
export const quoted = (words: string): string => `"${words.length > 80 ? `${words.slice(0, 80)}…` : words}"`

/** Why a step could not be done, in words for the agent. */
export class Stopped extends Error {}
export class Silent extends Stopped {
  constructor() {
    super('The page does not answer. A program on it has no end, or it has more parts than a browser can show.')
  }
}

/** Most of what a page is asked has no limit of its own. */
export async function answered<T>(answer: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([answer, new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Silent()), within(ms))))])
  } finally {
    clearTimeout(timer)
  }
}

/** A page is to be opened, and no part of one. What a page opens in a window of its own is asked for before that window has a frame. */
export function isOfPage(request: Request): boolean {
  if (!request.isNavigationRequest()) return false
  try {
    return request.frame().parentFrame() === null
  } catch {
    return true
  }
}

export function plain(url: string): string {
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

/** The browser, whose every line goes to the door of the box. `more`: what this one is started with beside that. */
export function launch(downloadsPath?: string, more: readonly string[] = []): Promise<Browser> {
  if (ELSEWHERE !== null) return chromium.connectOverCDP(ELSEWHERE, { timeout: LINE_MS })
  if (process.env.NODE_EXTRA_CA_CERTS) trust(process.env.NODE_EXTRA_CA_CERTS)
  return chromium.launch({
    executablePath: PROGRAM,
    ...(downloadsPath !== undefined && { downloadsPath }),
    args: [
      // also one to this machine. "socks" is the way of the lines that stay open (WebSocket), and it leads nowhere
      `--proxy-server=http=${DOOR};https=${DOOR};socks=${NOWHERE}`, '--proxy-bypass-list=<-loopback>',
      '--disable-blink-features=SharedWorker', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-quic', '--disable-gpu', '--no-zygote', ...more,
    ],
  })
}

/** Not a mistake of the browser, and not a page where the box would have let nobody through. */
export const isThere = (page: Page): boolean => /^https:/.test(page.url()) && isAllowed(hostOf(page.url()))
export function whyElsewhere(page: Page): string {
  const host = hostOf(page.url())
  return !/^https?:/.test(page.url()) ? 'The page behind it does not answer.' : isAllowed(host) ? notEncrypted(host) : leadsTo(host)
}
export const framesOf = (page: Page): Frame[] => page.frames().filter((frame) => frame === page.mainFrame() || (/^https:/.test(frame.url()) && isAllowed(hostOf(frame.url()))))

/** What a page writes its text with: its programs and its data. Not its pictures, and no line that stays open. */
const NEEDED = new Set(['document', 'script', 'stylesheet', 'fetch', 'xhr'])
const asked = new Map<Request, number>()
/** By address, without what stands behind "?". */
const times = new Map<string, number>()
let lastAt = -Infinity
/** Hears what every page of the browser loads, for `settle`. */
export function hear(context: BrowserContext): void {
  context.on('request', (request) => {
    if (!NEEDED.has(request.resourceType())) return
    if (isOfPage(request)) times.clear()
    const place = request.url().split('?')[0]!
    const nth = (times.get(place) ?? 0) + 1
    times.set(place, nth)
    if (nth > MOST_TIMES) return
    asked.set(request, performance.now())
    lastAt = performance.now()
  })
  const came = (request: Request) => {
    if (asked.delete(request)) lastAt = performance.now()
  }
  context.on('requestfinished', came)
  context.on('requestfailed', came)
}
const isLoading = (): boolean => {
  for (const [request, since] of asked) if (performance.now() - since > ASKED_MS) asked.delete(request)
  return asked.size > 0 || performance.now() - lastAt < STILL_MS
}

/** Whether anything stands there to read or to press. A page that does not answer has said what it can. */
async function hasAnything(page: Page): Promise<boolean> {
  const has = (frame: Frame) => frame.evaluate(() => document.body !== null && (document.body.innerText.trim() !== '' || document.body.querySelector('input, select, textarea, button') !== null)).catch(() => false)
  return answered(Promise.all(framesOf(page).map(has)), STEP_MS).then((all) => all.includes(true), () => true)
}

/**
 * Until the page has said what it has to say, or for so long as anybody waits. False: it had not come to its end. Many pages come empty, or with
 * "Loading...", and their programs ask for the text: at the beginning, and again after each click.
 */
export async function settle(page: Page): Promise<boolean> {
  const isWhole = await page.waitForLoadState('domcontentloaded', { timeout: within(TEXT_MS) }).then(() => true, () => false)
  await page.waitForLoadState('load', { timeout: within(TEXT_MS) }).catch(() => {})
  for (const until = performance.now() + within(REST_MS); performance.now() < until; await page.waitForTimeout(100).catch(() => {})) {
    // it answers when its programs have a moment, and then they may have asked for more
    if (page.isClosed() || !isThere(page) || ((await hasAnything(page)) && !isLoading())) break
  }
  return isWhole
}
export const NOT_WHOLE = 'The page had not come to its end. This is what stood there until then.'
export const EMPTY = 'The page shows no words and nothing to press. Its program may need a site that is not on the list, or it lets no program in.'

/** Why a site gives this page to people and not to a program that reads, or null. Whoever guards the site says it in a header. */
export function wantsProof(answer: Response): string | null {
  const said = answer.headers()
  const wants = said['cf-mitigated'] === 'challenge' || /^(?:challenge|captcha)$/.test(said['x-amzn-waf-action'] ?? '')
  return wants ? `The site ${quoted(hostOf(answer.url()))} wants a proof that a person sits at the browser. This browser gives none.` : null
}

const CLICKED = ['link', 'button', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'checkbox', 'radio', 'switch', 'option', 'treeitem'] as const
const FIELDS = ['textbox', 'searchbox', 'spinbutton', 'combobox'] as const
const LISTS = ['combobox', 'listbox'] as const

/** Signs of a font and strokes that a style sheet puts around a name: a person sees little pictures. */
const named = (name: string): string => name.slice(0, MOST_NAME * 4).replace(/[\s\p{Co}]+/gu, ' ').replace(/^[ |]+|[ |]+$/g, '')
/** The same name as `named` gives it, whatever signs are around it and in it. */
function asNamed(name: string): RegExp {
  const words = named(name).split(' ').filter((word) => word !== '').map((word) => word.replace(/[\\^$.*+?()[\]{}|/]/g, String.raw`\$&`))
  const signs = String.raw`[\s|\p{Co}]`
  return words.length === 0 ? /(?!)/u : new RegExp(`^${signs}*${words.join(`${signs}+`)}${signs}*$`, 'u')
}

/** What stands on the page under a name, the exact one first. `More (2)` is the second one with the name "More", as `controls` counts them. */
export async function find(page: Page, kind: 'click' | 'field' | 'list', name: string): Promise<{ found: Locator; frame: Frame }> {
  const [, short, nth] = /^(.+) \((\d{1,3})\)$/s.exec(name) ?? []
  const ways = (frame: Frame, words: string, exact: boolean): Locator[] => {
    const roles = kind === 'click' ? CLICKED : kind === 'field' ? FIELDS : LISTS
    const byRole = roles.map((role) => frame.getByRole(role, exact ? { name: asNamed(words) } : { name: words })).reduce((all, one) => all.or(one))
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
export interface Part {
  id: string
  tagName: string
  type?: string
  textContent: string | null
  form?: Part | null
  labels?: Iterable<{ textContent: string | null }> | null
  options: Iterable<{ label: string; value: string }>
  getAttribute(name: string): string | null
  closest(what: string): Part | null
  querySelectorAll(what: string): Iterable<Part>
}
declare const document: { body: { innerText: string; querySelector(what: string): unknown } | null }

/** What a field is for, and what its form asks for beside it. It runs in the page. */
export function aboutField(element: Part): { own: 'password' | 'payment' | null; form: 'password' | 'payment' | null; isButton: boolean } {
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

export async function choose(page: Page, list: Locator, frame: Frame, name: string, entry: string): Promise<void> {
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

const KINDS: Record<string, string> = {
  link: 'link', button: 'button', tab: 'button', menuitem: 'button', menuitemcheckbox: 'choice', menuitemradio: 'choice', checkbox: 'choice', radio: 'choice', switch: 'choice',
  textbox: 'field', searchbox: 'field', spinbutton: 'field', combobox: 'list', listbox: 'list',
}
/** One line of what the page says to somebody who cannot see it (https://playwright.dev/docs/aria-snapshots). */
const LINE = /^( *)- '?([a-z]+)(?: "((?:[^"\\]|\\.)*)")?((?: \[[^\]]*\])*)'?(?::(?: (.*))?)?$/

export function controlsOf(snapshot: string): Control[] {
  const controls: Array<{ kind: string; name: string; value?: string; entries?: string[] }> = []
  let list: { depth: number; of: (typeof controls)[number] } | null = null
  for (const line of snapshot.split('\n')) {
    const [, room, role, name = '', signs = '', words = ''] = LINE.exec(line) ?? []
    if (role === undefined) continue
    const said = named(name.replaceAll(/\\(.)/g, '$1')).slice(0, MOST_NAME)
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

export async function see(page: Page): Promise<Seen> {
  const texts: string[] = []
  const controls: Control[] = []
  for (const frame of framesOf(page)) {
    texts.push(await frame.evaluate(() => document.body?.innerText ?? '').catch(() => ''))
    controls.push(...controlsOf(await frame.locator('body').ariaSnapshot({ timeout: within(3_000) }).catch(() => '')))
  }
  return { address: page.url(), title: await page.title().catch(() => ''), text: texts.map((one) => one.trim()).filter((one) => one !== '').join('\n\n').slice(0, MOST_TEXT), controls: controls.slice(0, MOST_CONTROLS) }
}
