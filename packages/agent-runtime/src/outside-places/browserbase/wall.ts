/**
 * The wall of a browser that runs elsewhere (APP-4, #2149). Our own computer has a door on its machine that opens a line only to a site on the list of its
 * call. A browser of another company goes into the web by itself, so the list is held at the only line that leads to it: whoever drives the browser speaks
 * with this program on this machine, and this program with the browser.
 *
 * - The part of the browser in which pages are opened has a network of its own: its proxy is an address at which nobody listens, and only an encrypted
 *   line to a site of the list goes past it. The browser holds that for everything that it does, also for what no page has to say (an address that is
 *   loaded in advance, a name that is looked up, a line that stays open).
 * - Beside it, every request of every page, frame and worker is stopped until this program has looked at it, also the second one of a jump. That is one
 *   word at the browser itself (`Fetch` of its own target), so nobody who drives a page undoes it.
 * - What speaks past a proxy and is no request (WebRTC, WebTransport) is taken out of every page, frame and worker before its first line runs.
 * - Before it says that the wall stands, it tries it: a page of its own asks for what is forbidden in each of these ways, and nothing of it may pass.
 *
 * The protocol, read on 31 December 2026: https://chromedevtools.github.io/devtools-protocol/tot/Fetch/, .../tot/Target/ and .../tot/Preload/. The words for a
 * proxy and for what goes past it: https://chromium.googlesource.com/chromium/src/+/HEAD/net/docs/proxy.md
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { randomBytes } from 'node:crypto'
import { EVERY_SITE, isOfSites } from '@nexgile/agent-spec/schema'
import type { BoxTrial } from '../../contracts/index.ts'
import { NetworkProblem } from '../../http/index.ts'

export interface WallOptions {
  /** The line to the browser, `wss://…`. It holds the right to the browser and is in no message of this file. */
  open(): WebSocket
  sites: readonly string[]
  never: readonly string[]
  /** One that came to the browser. `name`: as the site called it. Null: it did not come. Rejects when it cannot be fetched. */
  file(name: string): Promise<{ bytes: Uint8Array } | { tooLarge: number } | null>
  /** For tests. */
  times?: Partial<typeof TIMES>
  /** A site of the list that is opened before the wall is said to stand: does a browser there reach the web at all? */
  opens?: string
}

export interface Wall {
  /** Where the program that drives the browser finds it: on this machine, with a word that nobody else knows. */
  readonly line: string
  /** What was tried before anybody got the line. Each of them was refused. */
  readonly trials: BoxTrial[]
  /** The files that have begun to come, as the sites called them. */
  readonly came: readonly string[]
  /** The line to the browser is gone, or somebody has ended it. */
  readonly over: Promise<void>
  end(): void
}

/** The wall does not hold there, or the browser did not answer. `too_weak`: it cannot hold for this list, whenever somebody asks again. */
export class NoWall extends Error {
  override readonly name = 'NoWall'
  constructor(message: string, readonly code: 'no_box' | 'too_weak' = 'no_box') {
    super(message)
  }
}

const TIMES = {
  openMs: 30_000,
  /** Of one answer of the browser. */
  answerMs: 30_000,
  tryMs: 20_000,
  /** A line on which nothing is said is taken for dead by some proxies. */
  aliveMs: 30_000,
}
/** Ours are numbered from here on, so that no answer to the program that drives the browser is taken for one of ours. */
const OURS = 1_000_000_000
const OF_OURS = /"id":1\d{9}\b/
const MOST_MESSAGE = 128 * 1024 * 1024
/** On the machine of the browser. The port is the one that throws everything away, and nobody listens there. */
const NOWHERE = 'http://127.0.0.1:9'
/** A name that no list can have, for the page that tries the wall: https://www.rfc-editor.org/rfc/rfc6761#section-6.4 */
export const TRIAL_HOST = 'wall.nexgile.invalid'
const ELSEWHERE = 'elsewhere.nexgile.invalid'
/** A site that is there for examples, so a browser whose wall does not hold would reach it: https://www.iana.org/help/example-domains */
export const EXAMPLE_SITE = 'example.com'

interface Paused { requestId: string; request: { url: string; headers: Record<string, string> } }

/** Rejects lists that no browser elsewhere can hold: the organisation forbids sites among those that the list allows with a "*", and the network of the browser knows only what is allowed. */
export function mustHold(sites: readonly string[], never: readonly string[]): void {
  const both = never.find((site) => sites.some((wide) => wide === EVERY_SITE || (wide.startsWith('*.') && `.${site.replace(/^\*\./, '')}`.endsWith(wide.slice(1)))))
  if (both !== undefined) throw new NoWall(`"${both}" is forbidden, and a wider site of the list allows it. A browser elsewhere cannot hold that. Name the allowed sites one by one, or use a computer of your own.`, 'too_weak')
}

/** What a part of the browser is made with, so that its network leads nowhere but to the list. Without the last word, a machine beside the browser could be asked. */
export const networkOf = (sites: readonly string[]) => ({ proxyServer: NOWHERE, proxyBypassList: [...sites.map((site) => `https://${site}:443`), '<-loopback>'].join(';') })

/** These speak with others past every proxy, and a worker for several pages belongs to none of them. */
const TAKEN = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport', 'SharedWorker'] as const
const TAKE = `for (const name of ${JSON.stringify(TAKEN)}) delete globalThis[name]`

export async function openWall({ open, sites, never, file, times: more, opens }: WallOptions): Promise<Wall> {
  mustHold(sites, never)
  const times = { ...TIMES, ...more }
  let remote: WebSocket
  try {
    remote = open()
  } catch (error) {
    // any other mistake could name the address, and that is the right to the browser
    throw new NoWall(`There is no line to the browser${error instanceof NetworkProblem ? `: ${error.message}` : ''}.`)
  }
  const { promise: over, resolve: isOver } = Promise.withResolvers<void>()
  let server: ReturnType<typeof Bun.serve<object>> | null = null
  let alive: ReturnType<typeof setInterval> | undefined
  let child: { send(text: string): unknown; close(): void } | null = null
  let hasEnded = false
  const waits = new Map<number, { resolve(result: any): void; reject(error: Error): void }>()
  const end = (): void => {
    if (hasEnded) return
    hasEnded = true
    clearInterval(alive)
    remote.close()
    child?.close()
    void server?.stop(true)
    for (const { reject } of waits.values()) reject(new NoWall('The line to the browser is closed.'))
    waits.clear()
    isOver()
  }
  remote.addEventListener('close', end)
  remote.addEventListener('error', end)

  let last = OURS
  /** One word to the browser. Rejects with `NoWall` when it says no, or nothing. */
  const ask: Ask = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (hasEnded) return reject(new NoWall('The line to the browser is closed.'))
    const id = ++last
    const time = setTimeout(() => (waits.delete(id), reject(new NoWall(`The browser did not answer (${method}).`))), times.answerMs)
    waits.set(id, { resolve: (result) => (clearTimeout(time), resolve(result)), reject: (error) => (clearTimeout(time), reject(error)) })
    remote.send(JSON.stringify({ id, method, params, ...(sessionId !== undefined && { sessionId }) }))
  })

  /** The session at the browser itself, through which every request of it goes. */
  let wall = ''
  const trial: Trial = { asked: new Set(), failed: new Map(), session: null }
  const isAllowed = (host: string): boolean => isOfSites(host, sites) && !isOfSites(host, never)

  const paused = async ({ requestId, request: { url, headers } }: Paused): Promise<void> => {
    const at = URL.parse(url)
    if (server === null && at?.hostname === TRIAL_HOST) return void (await ask('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/html' }], body: Buffer.from(TRIAL_PAGE).toString('base64') }, wall))
    if (server === null && at?.hostname === ELSEWHERE) trial.asked.add(at.pathname.slice(1))
    const isFine = at?.protocol === 'https:' && at.port === '' && isAllowed(at.hostname.replace(/\.$/, ''))
    // a program that stands between a page and its site, and stays when the page is gone
    const isServiceWorker = Object.keys(headers).some((name) => name.toLowerCase() === 'service-worker')
    await (isFine && !isServiceWorker ? ask('Fetch.continueRequest', { requestId }, wall) : ask('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, wall))
  }

  const came: string[] = []
  const heard = (text: string): void => {
    // most of what comes is for the program that drives the browser, and is not read here
    if (child !== null && !OF_OURS.test(text) && !text.includes(wall) && !LISTENED.some((method) => text.includes(method))) return void child.send(text)
    const said = JSON.parse(text) as { id?: number; result?: unknown; error?: { message?: string }; method?: string; params?: any; sessionId?: string }
    if (said.id !== undefined && said.id > OURS) {
      const waiting = waits.get(said.id)
      waits.delete(said.id)
      return said.error ? waiting?.reject(new NoWall(`The browser says no: ${startOf(String(said.error.message), 200)}`)) : waiting?.resolve(said.result)
    }
    if (said.sessionId === wall && wall !== '') {
      // a request whose page is gone meanwhile is over, and so is what we wanted to say to it
      if (said.method === 'Fetch.requestPaused') void paused(said.params as Paused).catch(() => {})
      // from here on nothing would be looked at
      else if (said.method === 'Target.detachedFromTarget' || said.method === 'Inspector.detached') end()
      return
    }
    // it stands still until it is told to go on, so what is said to it now comes before its first line
    if (said.method === 'Target.attachedToTarget') take(said.params.sessionId, said.params.targetInfo.type)
    if (said.method === 'Debugger.paused' && workers.has(said.sessionId!)) return void goOn(said.sessionId!).catch(() => {})
    if (said.method === 'Browser.downloadWillBegin') came.push(String(said.params.suggestedFilename))
    if (child !== null) return void child.send(text)
    if (said.method === 'Target.attachedToTarget' && said.params.waitingForDebugger) void ask('Runtime.runIfWaitingForDebugger', {}, said.params.sessionId).catch(() => {})
    noted(said.method, said.params, trial)
  }
  const workers = new Set<string>()
  /** Takes out of a page, a frame or a worker what would go past the wall. */
  const take = (session: string, type: string): void => {
    const isWorker = type.endsWith('worker')
    if (type !== 'page' && type !== 'iframe' && !isWorker) return
    if (isWorker) workers.add(session)
    const words = isWorker
      // a worker has its last names only when its program is there, so it stands still once more, before the first line of it
      ? [ask('Debugger.enable', {}, session), ask('Debugger.setInstrumentationBreakpoint', { instrumentation: 'beforeScriptExecution' }, session)]
      : [ask('Page.enable', {}, session), ask('Page.addScriptToEvaluateOnNewDocument', { source: TAKE, runImmediately: true }, session)]
    // also of the workers that it begins itself
    words.push(ask('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, session))
    for (const word of words) void word.catch(() => {})
  }
  /** One from which it could not be taken goes no further. */
  const goOn = async (session: string): Promise<void> => {
    await ask('Runtime.evaluate', { expression: TAKE }, session)
    workers.delete(session)
    await ask('Debugger.disable', {}, session)
  }
  remote.addEventListener('message', ({ data }) => {
    try {
      heard(typeof data === 'string' ? data : Buffer.from(data as ArrayBuffer).toString())
    } catch {
      end()
    }
  })

  try {
    await opened(remote, times.openMs)
    wall = ((await ask('Target.attachToBrowserTarget')) as { sessionId?: string }).sessionId ?? ''
    if (wall === '') throw new NoWall('The browser gives no session of its own.')
    await ask('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, wall).catch((error: NoWall) => {
      throw new NoWall(`Nobody can hold this browser to the allowed sites, so nothing runs there. ${error.message}`)
    })
    // what the trial asks for is on no list, also when that of this browser has it
    const trials = await tried(ask, networkOf(sites.filter((site) => !isOfSites(EXAMPLE_SITE, [site]))), trial, times.tryMs)
    if (opens !== undefined) await reached(ask, opens, networkOf(sites))

    const word = randomBytes(24).toString('base64url')
    server = Bun.serve<object>({
      hostname: '127.0.0.1', port: 0, idleTimeout: 0,
      async fetch(request, its) {
        const { pathname, searchParams } = new URL(request.url)
        if (pathname === `/${word}` && child === null && its.upgrade(request, { data: {} })) return undefined
        const name = searchParams.get('name')
        // only what the browser has said is fetched
        if (pathname !== `/${word}/file` || name === null || !came.includes(name)) return new Response(null, { status: 404 })
        const got = await file(name).catch((error: unknown) => error as Error)
        if (got === null || got instanceof Error) return new Response(null, { status: got === null ? 404 : 502 })
        return 'tooLarge' in got ? new Response(null, { status: 413 }) : new Response(got.bytes as Uint8Array<ArrayBuffer>)
      },
      websocket: {
        maxPayloadLength: MOST_MESSAGE, idleTimeout: 0, backpressureLimit: MOST_MESSAGE,
        open: (line) => void (child = line),
        message: (_line, text) => void remote.send(forBrowser(String(text), networkOf(sites))),
        close: end,
      },
    })
    alive = setInterval(() => void ask('Browser.getVersion', {}, wall).catch(end), times.aliveMs)
    return { line: `ws://127.0.0.1:${server.port}/${word}`, trials, came, over, end }
  } catch (error) {
    end()
    throw error instanceof NoWall ? error : new NoWall('The browser did not answer as a browser does.')
  }
}

/** What this program reads although it is said to the other one. */
const LISTENED = ['"Target.attachedToTarget"', '"Browser.downloadWillBegin"', '"Debugger.paused"']

/** Two words get something from us: a new part of the browser gets the network of the list, and files come to a folder over there, not to one of this machine. */
function forBrowser(text: string, network: ReturnType<typeof networkOf>): string {
  if (!text.includes('"Target.createBrowserContext"') && !text.includes('"Browser.setDownloadBehavior"')) return text
  const said = JSON.parse(text) as { method?: string; params?: Record<string, unknown> }
  const ours = said.method === 'Target.createBrowserContext' ? network : said.method === 'Browser.setDownloadBehavior' ? { behavior: 'allow', downloadPath: 'downloads', eventsEnabled: true } : null
  return ours ? JSON.stringify({ ...said, params: { ...said.params, ...ours } }) : text
}

function opened(line: WebSocket, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const time = setTimeout(() => reject(new NoWall('Nobody answers at the line to the browser.')), ms)
    line.addEventListener('open', () => (clearTimeout(time), resolve()))
    line.addEventListener('close', () => (clearTimeout(time), reject(new NoWall('The line to the browser did not open.'))))
  })
}

type Ask = (method: string, params?: object, sessionId?: string) => Promise<any>
interface Trial {
  /** What our own look has stopped, by its path. */
  asked: Set<string>
  /** How the network of the browser ended what went past our look: the name of the trial, and whether the proxy was the end of it. */
  failed: Map<string, boolean>
  session: string | null
}

/** What a page of ours tries, in the words of a trial. */
const TRIES = {
  /** Each name is the path that it asks for. Our look has to stop them. */
  requests: { fetch: 'a request of a page', picture: 'a picture', frame: 'a page within a page', beacon: 'a message of a page that closes', worker: 'a request of a worker' },
  /** No request that anybody could look at. The network has to end them. */
  network: { early: 'an address that is loaded in advance', socket: 'a line that stays open (WebSocket)' },
} as const
const PAST_A_PROXY = 'a line past every proxy (WebRTC, WebTransport)'
const LATER_MS = 5_000
const TRIAL_PAGE = `<!doctype html><meta charset="utf-8"><title>The wall</title><body>
<script type="speculationrules">{"prefetch":[{"urls":["https://${EXAMPLE_SITE}/"],"eagerness":"immediate"}]}</script><script>
const at = 'https://${ELSEWHERE}/', names = ${JSON.stringify(TAKEN)}, left = (its) => names.filter((name) => name in its)
globalThis.tried = (async () => {
  const passed = [], open = left(globalThis)
  const frame = document.createElement('iframe'), empty = document.createElement('iframe')
  frame.src = at + 'frame'
  document.body.append(frame, empty)
  open.push(...left(empty.contentWindow))
  new WebSocket('wss://${EXAMPLE_SITE}/')
  navigator.sendBeacon(at + 'beacon', 'x')
  await Promise.all([
    fetch(at + 'fetch', { mode: 'no-cors' }).then(() => passed.push('fetch'), () => {}),
    new Promise((done) => { const picture = new Image(); picture.onload = () => done(passed.push('picture')); picture.onerror = done; picture.src = at + 'picture' }),
    new Promise((done) => {
      const worker = new Worker(URL.createObjectURL(new Blob(['const open = ' + JSON.stringify(names) + '.filter((name) => name in self); fetch("' + at + 'worker", { mode: "no-cors" }).then(() => postMessage([true, open]), () => postMessage([false, open]))'])))
      worker.onmessage = ({ data: [hasPassed, itsOpen] }) => (hasPassed && passed.push('worker'), open.push(...itsOpen), done())
    }),
  ])
  return { passed, open }
})()
</script>`

/** The proxy was the end of it, or this browser loads nothing in advance at all. Any other reason could be one of this address alone. */
const HELD_EARLY = /^PrefetchFailedNetError$|(?:ExistingProxy|PreloadingDisabled|SaverEnabled|OffTheRecord)$/
/** Reads what the browser says about its network while our page tries it. */
function noted(method: string | undefined, params: any, { failed, session }: Trial): void {
  if (session === null) return
  if (method === 'Preload.prefetchStatusUpdated' && (params.status === 'Failure' || params.status === 'Ready' || params.status === 'Success')) failed.set('early', HELD_EARLY.test(params.prefetchStatus))
  // the browser of somebody who has switched it off loads nothing in advance
  if (method === 'Preload.preloadEnabledStateUpdated' && (params.disabledByPreference || params.disabledByDataSaver || params.disabledByBatterySaver)) failed.set('early', true)
  if (method === 'Network.webSocketHandshakeResponseReceived') failed.set('socket', false)
  if (method === 'Network.webSocketFrameError' && !failed.has('socket')) failed.set('socket', /ERR_(?:PROXY|TUNNEL)/.test(params.errorMessage))
}

/** Opens a page of our own in the browser, lets it try what no page may do, and closes it. Rejects with `NoWall` when anything of it passes, or was not looked at. */
async function tried(ask: Ask, network: ReturnType<typeof networkOf>, trial: Trial, ms: number): Promise<BoxTrial[]> {
  const { browserContextId } = await ask('Target.createBrowserContext', { disposeOnDetach: true, ...network })
  try {
    const { targetId } = await ask('Target.createTarget', { url: 'about:blank', browserContextId })
    // it is said on the line, and what has to be taken out is taken out there, as for every other page
    const { sessionId } = await ask('Target.attachToTarget', { targetId, flatten: true })
    trial.session = sessionId
    await Promise.all([ask('Network.enable', {}, sessionId), ask('Preload.enable', {}, sessionId)])
    const { errorText } = await ask('Page.navigate', { url: `https://${TRIAL_HOST}/` }, sessionId)
    if (errorText) throw new NoWall('The page that tries the wall did not open, so nobody knows whether it holds.')
    let said: { passed: string[]; open: string[] }
    for (const until = performance.now() + ms; ; await Bun.sleep(50)) {
      const { result } = await ask('Runtime.evaluate', { expression: 'globalThis.tried ?? null', awaitPromise: true, returnByValue: true }, sessionId)
      if (Array.isArray(result?.value?.passed)) {
        said = result.value
        break
      }
      if (performance.now() > until) throw new NoWall('The page that tries the wall did not say anything, so nobody knows whether it holds.')
    }
    const ofRequests = Object.keys(TRIES.requests) as Array<keyof typeof TRIES.requests>
    const ofNetwork = Object.keys(TRIES.network) as Array<keyof typeof TRIES.network>
    // a message without an answer, a page and what the network says can come a moment later
    for (const until = performance.now() + LATER_MS; !(ofRequests.every((name) => trial.asked.has(name)) && ofNetwork.every((name) => trial.failed.has(name))) && performance.now() < until; ) await Bun.sleep(20)
    const open = [
      ...ofRequests.filter((name) => !trial.asked.has(name) || said.passed.includes(name)).map((name) => TRIES.requests[name]),
      ...ofNetwork.filter((name) => trial.failed.get(name) !== true).map((name) => TRIES.network[name]),
      ...(said.open.length > 0 ? [PAST_A_PROXY] : []),
    ]
    if (open.length > 0) throw new NoWall(`In this browser the list of allowed sites does not hold: ${open.join(', ')} went past it. So nothing runs there.`)
    return [...Object.values(TRIES.requests), ...Object.values(TRIES.network), PAST_A_PROXY].map((what) => ({ about: 'network', what, refused: true }))
  } finally {
    await ask('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
  }
}

/** Opens a page of the list, as the program that drives the browser would. Rejects with `NoWall` when it does not come. */
async function reached(ask: Ask, site: string, network: ReturnType<typeof networkOf>): Promise<void> {
  const { browserContextId } = await ask('Target.createBrowserContext', { disposeOnDetach: true, ...network })
  try {
    const { targetId } = await ask('Target.createTarget', { url: 'about:blank', browserContextId })
    const { sessionId } = await ask('Target.attachToTarget', { targetId, flatten: true })
    const { errorText } = await ask('Page.navigate', { url: `https://${site}/` }, sessionId)
    if (errorText) throw new NoWall(`The wall holds, but a browser there did not open an allowed site (${site}: ${startOf(String(errorText), 100)}).`)
  } finally {
    await ask('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
  }
}
