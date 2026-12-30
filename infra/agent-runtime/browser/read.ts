/**
 * What reads pages that show their text only after their scripts have run (KNW-3, #2157). `inside.py` starts it with the task as a file, and it stays
 * open: each line of its standard input is one thing to do for one page, and each has one line as its answer.
 *
 *   node read.ts task.json
 *
 * This box has no way out at all, not even to the website. Whatever a page asks for is told to the Runtime, which fetches it as it fetches every
 * page of a source: only from the hosts of the source, by the rules of its robots.txt, in its pace, and with a sign-in that this box never sees. So
 * a script of a page reaches what the Runtime gives it, and nothing else.
 *
 * A page is opened, its notice about cookies is closed, what comes while one scrolls is waited for, what is folded is opened, and what a person would
 * see now goes back as HTML (`in-page.ts`). Two pages at a time, each with a browser of its own: one that breaks takes no other with it.
 */
import { readFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import type { Browser, BrowserContext, Frame, Page, Request, Route } from 'playwright-core'
import { FRAME, type InPage, install, type Look } from './in-page.ts'
import { answered, isOfPage, launch, time } from './page.ts'

/** `packages/agent-runtime/src/box/readers.ts` writes it. */
export interface ReaderTask {
  /** What the pages are told that their reader speaks. */
  language: string | null
  /** What the browser says of itself, behind its own name. */
  agent: string
  /** Pages at the same time. */
  lanes: number
  /** So much memory a page may take, in bytes, beside the browser itself. */
  memory: number
}
export type PartKind = 'page' | 'frame' | 'script' | 'style' | 'data' | 'picture' | 'font'
export interface Wanted { number: number; kind: PartKind; address: string; method: string; headers: Record<string, string>; body: string | null }
/** `status` null: there is no answer, or it may not be fetched. `bytes`: in base64. */
export interface Given { number: number; status: number | null; headers: Record<string, string>; bytes: string }
export type Ask = { key: string; page: string } & (
  | {
      do: 'begin'
      address: string
      document: Omit<Given, 'number'>
      /** An element that has to be there before the page is read. */
      waitsFor: string | null
      /** With so many links it has enough of a page that never ends. */
      most: number
      withPicture: boolean
      /** So long the site wants to be left alone between two answers. */
      pauseMs: number
    }
  /** Until the page wants something or is read, or for so long. */
  | { do: 'next'; ms: number }
  | { do: 'give'; parts: Given[] }
  | { do: 'end' }
)
export type Seen =
  | { how: 'read'; html: string; address: string; tookMs: number; words: number; isWhole: boolean; asksToSignIn: boolean; picture: string | null }
  | { how: 'moved'; to: string }
  /** The element for which it was to wait did not come. */
  | { how: 'missing' }
  /** It needs more memory than there is for a page. */
  | { how: 'heavy' }
  | { how: 'broken' }
export interface Answer { key: string; wants: Wanted[]; end: Seen | null }

const VIEW = { width: 1280, height: 900 }
/** With nothing on its way, a page may take so long altogether. Then it is read as it stands. */
const MOST_MS = 25_000
/** And so long with everything that the site takes for its answers. */
const LONGEST_MS = 120_000
const LONGEST_PAUSES_MS = 80_000
const STILL_MS = 500
/** After something that this program has done itself. */
const SHORT_MS = 200
/** A page that says that it is loading, or that shows nothing. */
const WAITS_MS = 7_000
/** Shorter when somebody has to press something first. */
const COVERED_MS = 1_500
const AWAITED_MS = 20_000
/** An answer that takes longer is a line that stays open. */
const LINE_MS = 6_000
const MOST_TIMES = 3
const EVALUATE_MS = 12_000
const MOST_PARTS = 600
const MOST_KEPT = 64 * 1024 * 1024
const LOOK_AT_MEMORY_MS = 400
/** Longer than this, a page only repeats itself. */
const MOST_ROUNDS = 60
const NOTHING_TO_SEE = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
/** What the network of the browser itself says, and what would keep a page from being taken apart here. */
const NOT_GIVEN_ON = /^(?:content-encoding|content-length|transfer-encoding|connection|keep-alive|strict-transport-security|alt-svc|clear-site-data|refresh|link|report-to|reporting-endpoints|nel|cross-origin-\w+-policy(?:-report-only)?|content-security-policy-report-only)$/i
const NOT_ASKED_WITH = /^(?::.*|host|connection|content-length|user-agent|accept-encoding|cookie|te|upgrade.*|keep-alive|proxy-.*|sec-.*|purpose|dnt|priority)$/i

const task = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as ReaderTask
const now = (): number => performance.now()
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
const withoutPlace = (address: string): string => address.replace(/#.*$/s, '')

// --- The memory of a browser ----------------------------------------------------------------------------------------------------------------

/** The programs below this one, by the one that has started them. */
async function programs(): Promise<Map<number, number[]>> {
  const below = new Map<number, number[]>()
  await Promise.all((await readdir('/proc')).filter((name) => /^\d+$/.test(name)).map(async (name) => {
    const stat = await readFile(`/proc/${name}/stat`, 'utf8').catch(() => '')
    const parent = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
    if (parent > 0) below.set(parent, [...(below.get(parent) ?? []), Number(name)])
  }))
  return below
}
function allBelow(below: Map<number, number[]>, first: number): number[] {
  const found = [first]
  for (const one of found) found.push(...(below.get(one) ?? []))
  return found
}
/** Its own share, where the kernel says it. The others count together what they share, so only what comes on top of an empty browser counts. */
async function memoryOf(pid: number): Promise<number> {
  const share = /^Pss:\s+(\d+) kB$/m.exec(await readFile(`/proc/${pid}/smaps_rollup`, 'utf8').catch(() => ''))?.[1]
  if (share !== undefined) return Number(share) * 1024
  return Number((await readFile(`/proc/${pid}/statm`, 'utf8').catch(() => '')).split(' ')[1] ?? 0) * 4096
}

/** One browser, for one page after the other. */
class Lane {
  private browser: Promise<Browser> | null = null
  private pid = 0
  private empty = 0

  async open(): Promise<Browser> {
    this.browser ??= this.begin()
    const browser = await this.browser
    if (browser.isConnected()) return browser
    this.browser = this.begin()
    return this.browser
  }

  /** One after the other, so that each knows its own program. */
  private static last: Promise<unknown> = Promise.resolve()
  private begin(): Promise<Browser> {
    const beginning = Lane.last.then(async () => {
      const before = new Set((await programs()).get(process.pid))
      time.until = Infinity
      const browser = await launch(undefined, ['--js-flags=--max-old-space-size=512', '--mute-audio', '--disable-background-networking'])
      this.pid = (await programs()).get(process.pid)?.find((one) => !before.has(one)) ?? 0
      const page = await browser.newPage()
      this.empty = await this.uses()
      await page.close()
      return browser
    })
    Lane.last = beginning.catch(() => {})
    return beginning
  }

  private async uses(): Promise<number> {
    if (this.pid === 0) return 0
    return (await Promise.all(allBelow(await programs(), this.pid).map(memoryOf))).reduce((sum, one) => sum + one, 0)
  }
  /** What the page of now has added. */
  taken = async (): Promise<number> => (await this.uses()) - this.empty

  /** Whatever a page does in it, it is over. */
  async kill(): Promise<void> {
    this.browser = null
    for (const pid of this.pid === 0 ? [] : allBelow(await programs(), this.pid).reverse()) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // it has ended by itself
      }
    }
  }
}

/** Scripts and style sheets are the same on each page of a site. */
const kept = new Map<string, Omit<Given, 'number'>>()
let keptSize = 0
const mayBeKept = ({ kind }: Wanted, { status, headers }: Given): boolean => {
  const said = headers['cache-control'] ?? ''
  return status === 200 && !/no-store/i.test(said) && (['script', 'style', 'font'].includes(kind) || (kind === 'data' && /max-age=[1-9]/i.test(said)))
}

// --- One page -------------------------------------------------------------------------------------------------------------------------------

class Over extends Error {}

class Reading {
  private number = 0
  private readonly wants: Wanted[] = []
  private readonly waiting = new Map<number, { wanted: Wanted; since: number; take(part: Given): void }>()
  private readonly times = new Map<string, number>()
  private end: Seen | null = null
  private bell = Promise.withResolvers<void>()
  private readonly over = Promise.withResolvers<never>()
  /** Whether it still opens the page, so that a script which leads elsewhere is believed. */
  private isOpening = true
  private reloads = 0
  private cameAt = now()
  private readonly begun = now()
  /** The time in which nothing was on its way. */
  private spent = 0
  private isWhole = true
  private context: BrowserContext | null = null
  private page: Page | null = null
  private readonly ask: Extract<Ask, { do: 'begin' }>
  private readonly lane: Lane

  constructor(ask: Extract<Ask, { do: 'begin' }>, lane: Lane) {
    this.ask = ask
    this.lane = lane
    this.over.promise.catch(() => {})
  }

  // --- What the Runtime asks ---

  async next(ms: number): Promise<Omit<Answer, 'key'>> {
    if (this.wants.length === 0 && this.end === null) await Promise.race([this.bell.promise, pause(ms)])
    this.bell = Promise.withResolvers()
    return { wants: this.wants.splice(0), end: this.end }
  }

  give(parts: readonly Given[]): void {
    for (const part of parts) {
      const one = this.waiting.get(part.number)
      if (!one) continue
      this.waiting.delete(part.number)
      if (one.since > 0) this.cameAt = now()
      one.take(part)
    }
  }

  stop(): void {
    this.finish({ how: 'broken' })
  }

  private finish(end: Seen): void {
    this.end ??= end
    this.bell.resolve()
    this.over.reject(new Over())
  }

  // --- What the page asks ---

  private want(wanted: Omit<Wanted, 'number'>): Promise<Given> {
    const nothing: Given = { number: 0, status: null, headers: {}, bytes: '' }
    if (this.end !== null || this.number >= MOST_PARTS) return Promise.resolve(nothing)
    const one = { ...wanted, number: ++this.number }
    const { promise, resolve } = Promise.withResolvers<Given>()
    const place = withoutPlace(one.address).split('?')[0]!
    const nth = (this.times.get(place) ?? 0) + 1
    this.times.set(place, nth)
    // what a page asks for again and again is no part of it
    this.waiting.set(one.number, { wanted: one, since: nth > MOST_TIMES || wanted.kind === 'picture' || wanted.kind === 'font' ? -Infinity : now(), take: resolve })
    this.wants.push(one)
    this.bell.resolve()
    return promise
  }

  private async look(route: Route): Promise<void> {
    const request = route.request()
    const [address, method] = [request.url(), request.method()]
    if (!/^https?:/.test(address)) return route.abort()
    if (isOfPage(request)) return this.isOfThis(request) ? this.open(route, address, method) : route.abort()
    const kind = ({ document: 'frame', script: 'script', stylesheet: 'style', xhr: 'data', fetch: 'data', image: 'picture', font: 'font' } as Record<string, PartKind | undefined>)[request.resourceType()]
    if (kind === undefined) return route.abort()
    if (kind === 'picture' && !this.ask.withPicture) return route.fulfill({ status: 200, contentType: 'image/gif', body: NOTHING_TO_SEE })
    if (kind === 'font' && !this.ask.withPicture) return route.abort()
    const headers = Object.fromEntries(Object.entries(request.headers()).filter(([name, value]) => !NOT_ASKED_WITH.test(name) && value.length <= 8_000))
    const cookies = await this.context!.cookies(address).catch(() => [])
    if (cookies.length > 0) headers.cookie = cookies.map(({ name, value }) => `${name}=${value}`).join('; ').slice(0, 8_000)
    const key = `${headers.origin ?? ''} ${withoutPlace(address)}`
    const known = method === 'GET' ? kept.get(key) : undefined
    if (known) return fulfil(route, known)
    const wanted = { kind, address: withoutPlace(address), method, headers, body: request.postData() }
    const part = await this.want(wanted)
    const size = part.bytes.length
    if (method === 'GET' && mayBeKept({ number: 0, ...wanted }, part) && keptSize + size <= MOST_KEPT && !kept.has(key)) {
      keptSize += size
      kept.set(key, part)
    }
    return fulfil(route, part)
  }

  /** A window that the page opens beside it is closed before it has anything. */
  private isOfThis(request: Request): boolean {
    try {
      return request.frame() === this.page?.mainFrame()
    } catch {
      return false
    }
  }

  /** The page itself, or another one to which a script leads. */
  private async open(route: Route, address: string, method: string): Promise<void> {
    const isSame = withoutPlace(address) === withoutPlace(this.ask.address)
    if (isSame && this.reloads === 0) {
      this.reloads++
      return fulfil(route, this.ask.document)
    }
    // a page that has left a cookie opens itself once more
    if (isSame && method === 'GET' && this.reloads < 3) {
      this.reloads++
      const headers: Record<string, string> = { accept: 'text/html' }
      const cookies = await this.context!.cookies(address).catch(() => [])
      if (cookies.length > 0) headers.cookie = cookies.map(({ name, value }) => `${name}=${value}`).join('; ').slice(0, 8_000)
      return fulfil(route, await this.want({ kind: 'page', address: withoutPlace(address), method, headers, body: null }))
    }
    await route.abort('aborted')
    // after that, it was something that this program has pressed
    if (!isSame && method === 'GET' && this.isOpening) this.finish({ how: 'moved', to: address })
  }

  /** Whether something is on its way that the page needs for its text. */
  private isLoading(): boolean {
    const longest = LINE_MS + this.ask.pauseMs * (this.waiting.size + 1)
    return [...this.waiting.values()].some(({ since }) => now() - since < longest)
  }

  // --- How it is read ---

  async run(): Promise<Seen> {
    const watch = setInterval(() => void this.lane.taken().then((bytes) => bytes > task.memory && this.finish({ how: 'heavy' }), () => {}), LOOK_AT_MEMORY_MS)
    // a website that asks for long pauses gives its parts one after the other
    const most = LONGEST_MS + Math.min(LONGEST_PAUSES_MS, this.ask.pauseMs * 20)
    const longest = setTimeout(() => (this.isWhole = false), most)
    const last = setTimeout(() => this.finish({ how: 'broken' }), most + 30_000)
    try {
      const seen = await Promise.race([this.read(), this.over.promise])
      this.finish(seen)
    } catch (error) {
      if (!(error instanceof Over)) console.error(String((error as Error).message).slice(0, 300))
      this.finish({ how: 'broken' })
    } finally {
      clearInterval(watch)
      clearTimeout(longest)
      clearTimeout(last)
      for (const { take } of this.waiting.values()) take({ number: 0, status: null, headers: {}, bytes: '' })
      this.waiting.clear()
      const isClosed = this.end!.how !== 'broken' && this.end!.how !== 'heavy' && (await Promise.race([this.context?.close().then(() => true, () => false) ?? false, pause(3_000).then(() => false)]))
      if (!isClosed) await this.lane.kill()
    }
    return this.end!
  }

  private async read(): Promise<Seen> {
    const browser = await this.lane.open()
    const version = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/${browser.version().split('.')[0]}.0.0.0 Safari/537.36 ${task.agent}`
    const context = await browser.newContext({ viewport: VIEW, userAgent: version, serviceWorkers: 'block', reducedMotion: 'reduce', acceptDownloads: false, timezoneId: 'UTC', ...(task.language !== null && { locale: task.language }) })
    this.context = context
    await context.addInitScript(install)
    await context.routeWebSocket(/.*/, (socket) => void socket.close())
    await context.route(() => true, (route) => this.look(route).catch(() => route.abort().catch(() => {})))
    const page = await context.newPage()
    this.page = page
    context.on('page', (other) => void other.close().catch(() => {}))
    page.on('crash', () => this.finish({ how: 'heavy' }))
    const from = now()
    await page.goto(this.ask.address, { waitUntil: 'commit', timeout: LONGEST_MS })
    await this.quiet(page, STILL_MS, true)
    if (this.ask.waitsFor !== null && !(await this.comes(page, this.ask.waitsFor))) return { how: 'missing' }
    this.isOpening = false

    let notice = await this.notice(page, false)
    const picture = this.ask.withPicture ? await page.screenshot({ type: 'jpeg', quality: 80, timeout: 10_000 }).then((bytes) => bytes.toString('base64'), () => null) : null
    await this.scroll(page)
    await this.unfold(page)
    if (notice.offersYes && notice.besideWords < 30) {
      // the page shows nothing before somebody has agreed
      notice = await this.notice(page, true)
      await this.scroll(page)
      await this.unfold(page)
    }
    const { words } = await this.stand(page)
    const { asksToSignIn } = await inside(page.mainFrame(), (reader) => reader.signs())
    const html = await this.whole(page, page.mainFrame(), 0)
    return { how: 'read', html, address: page.url(), tookMs: Math.round(now() - from), words, isWhole: this.isWhole, asksToSignIn, picture }
  }

  /** How the page stands with its frames. */
  private async stand(page: Page): Promise<Look> {
    const looks = await Promise.all(page.frames().map((frame) => inside(frame, (reader) => reader.look()).catch((error: unknown) => {
      if (frame === page.mainFrame()) throw error
      return null
    })))
    return looks.reduce<Look>((sum, one, i) => (one ? { words: sum.words + one.words, fresh: sum.fresh + one.fresh, waits: sum.waits || (i === 0 && one.waits), isCovered: sum.isCovered || (i === 0 && one.isCovered) } : sum), { words: 0, fresh: 0, waits: false, isCovered: false })
  }

  /** Until no new words come, and nothing is on its way that could bring some. */
  private async quiet(page: Page, stillMs: number, isFirst = false): Promise<void> {
    let freshAt = now()
    let words = -1
    for (let before = now(); ; ) {
      const from = now()
      let look: Look | null = null
      try {
        look = await this.stand(page)
      } catch (error) {
        // while a page opens itself once more there is none
        if (now() - this.cameAt > EVALUATE_MS || !/context|navigat|frame/i.test(String((error as Error).message))) throw error
      }
      if (look && (look.fresh > Math.max(2, look.words * 0.005) || (words < 10 && look.words >= 10))) freshAt = now()
      words = look?.words ?? words
      const isLoading = this.isLoading()
      if (!isLoading) this.spent += now() - before
      before = now()
      if (this.spent > MOST_MS || !this.isWhole) return void (this.isWhole = false)
      const still = now() - Math.max(freshAt, this.cameAt)
      if (look && !isLoading && still >= (isFirst && look.waits ? (look.isCovered ? COVERED_MS : WAITS_MS) : stillMs)) return
      await pause(Math.min(400, Math.max(stillMs / 4, (now() - from) * 3)))
    }
  }

  private async comes(page: Page, what: string): Promise<boolean> {
    for (let waited = 0, before = now(); ; await pause(100)) {
      for (const frame of page.frames()) if (await inside(frame, (reader, one) => reader.has(one), what).catch(() => false)) {
        await this.quiet(page, STILL_MS)
        return true
      }
      if (!this.isLoading()) waited += now() - before
      before = now()
      if (waited > AWAITED_MS || !this.isWhole) return false
    }
  }

  private async notice(page: Page, maySayYes: boolean): Promise<{ offersYes: boolean; besideWords: number }> {
    let last = { offersYes: false, besideWords: Infinity }
    const wasCovered = (await this.stand(page)).isCovered
    // a second one, or a second step of the first
    for (let round = 0; round < 3; round++) {
      const found = await inside(page.mainFrame(), (reader, may) => reader.closeNotice(may), maySayYes)
      if (found.found) last = found
      if (!found.pressed) break
      await this.quiet(page, SHORT_MS, wasCovered)
    }
    return last
  }

  private get isLate(): boolean {
    return this.spent > MOST_MS || !this.isWhole
  }

  /** Down to the end, and once more when the page has grown meanwhile. */
  private async scroll(page: Page): Promise<void> {
    const frame = page.mainFrame()
    let known = { words: 0, links: 0 }
    for (let round = 0; round < MOST_ROUNDS && !this.isLate; round++) {
      for (let step = 0; step < 80 && !(await inside(frame, (reader) => reader.down())); step++) await pause(30)
      const pressed = await inside(frame, (reader) => reader.more())
      await this.quiet(page, pressed > 0 ? SHORT_MS * 2 : SHORT_MS)
      const { words } = await this.stand(page)
      const links = await inside(frame, (reader) => reader.links())
      const isMore = words > known.words + 2 || links > known.links
      known = { words, links }
      // the first round has only seen how much there is
      if (links >= this.ask.most || (round > 0 && !isMore)) break
    }
    for (let box = 0, all = await inside(frame, (reader) => reader.boxes()); box < all; box++) {
      for (let step = 0; step < 400 && !this.isLate && (await inside(frame, (reader, at) => reader.downIn(at), box)); step++) await this.quiet(page, 40)
    }
  }

  private async unfold(page: Page): Promise<void> {
    for (const frame of page.frames()) {
      for (let round = 0; round < 5 && !this.isLate; round++) {
        if ((await inside(frame, (reader) => reader.unfold()).catch(() => 0)) === 0) break
        await this.quiet(page, SHORT_MS)
      }
      const singles = await inside(frame, (reader) => reader.alone()).catch(() => 0)
      for (let at = 0; at < singles && !this.isLate; at++) {
        if (!(await inside(frame, (reader, one) => reader.openAlone(one), at))) continue
        await this.quiet(page, 100)
        await inside(frame, (reader, one) => reader.keepAlone(one), at)
      }
    }
  }

  /** The page with its frames in their places. */
  private async whole(page: Page, frame: Frame, depth: number): Promise<string> {
    const below = depth < 3 ? frame.childFrames() : []
    for (const [i, one] of below.entries()) {
      await one.frameElement().then((element) => element.evaluate((el, [name, at]) => (el as unknown as { setAttribute(name: string, value: string): void }).setAttribute(name!, at!), [FRAME, String(i)])).catch(() => {})
    }
    let html = await inside(frame, (reader) => reader.take())
    for (const [i, one] of below.entries()) {
      const mark = `<div ${FRAME}="${i}"></div>`
      if (!html.includes(mark)) continue
      const text = await this.whole(page, one, depth + 1).catch(() => '')
      html = html.replace(mark, () => `<section>${/<body[^>]*>([\s\S]*)<\/body>/.exec(text)?.[1] ?? ''}</section>`)
    }
    return html
  }
}

/** Asks the page. One whose program has no end never answers. */
function inside<R, A = null>(frame: Frame, ask: (reader: InPage, given: A) => R, given: A = null as A): Promise<R> {
  // the text of the question goes there, so it may name nothing from here
  return answered(frame.evaluate(`((${ask.toString()})(globalThis.nexgileReader, ${JSON.stringify(given)}))`) as Promise<R>, EVALUATE_MS)
}

async function fulfil(route: Route, { status, headers, bytes }: Omit<Given, 'number'>): Promise<void> {
  if (status === null) return route.abort('blockedbyclient')
  await route.fulfill({ status, headers: Object.fromEntries(Object.entries(headers).filter(([name]) => !NOT_GIVEN_ON.test(name))), body: Buffer.from(bytes, 'base64') })
}

// --- The lines ------------------------------------------------------------------------------------------------------------------------------

const say = (what: Answer | { key: string }): boolean => process.stdout.write(`${JSON.stringify(what)}\n`)
const lanes = Array.from({ length: task.lanes }, () => new Lane())
const free = [...lanes]
const line: Array<(lane: Lane) => void> = []
const readings = new Map<string, Promise<Reading>>()

async function work(ask: Ask): Promise<void> {
  const { key, page } = ask
  const nothing = { wants: [], end: null }
  if (ask.do === 'begin') {
    const lane = free.shift() ?? (await new Promise<Lane>((take) => line.push(take)))
    const reading = new Reading(ask, lane)
    readings.set(page, Promise.resolve(reading))
    void reading.run().finally(() => {
      const next = line.shift()
      if (next) next(lane)
      else free.push(lane)
    })
    return void say({ key, ...nothing })
  }
  const reading = await readings.get(page)
  if (!reading) return void say({ key, wants: [], end: { how: 'broken' } })
  if (ask.do === 'next') return void say({ key, ...(await reading.next(ask.ms)) })
  if (ask.do === 'give') reading.give(ask.parts)
  else {
    reading.stop()
    readings.delete(page)
  }
  say({ key, ...nothing })
}

process.on('unhandledRejection', (error) => console.error(String((error as Error)?.message).slice(0, 300)))
await Promise.all(lanes.map((lane) => lane.open()))
say({ key: 'begin' })
for await (const text of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  if (text !== '') void work(JSON.parse(text) as Ask).catch((error: unknown) => console.error(String((error as Error).message).slice(0, 300)))
}
process.exit(0)
