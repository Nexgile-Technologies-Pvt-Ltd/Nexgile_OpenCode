/**
 * What a page keeps of itself when a person leaves it. The app is open all day, and a person comes to the same page a hundred times: an editor that is not
 * ended, a listener on the window, a timer or a live connection that nobody takes away keeps the whole page in memory and at work, each time anew. So the
 * page is opened and left several times inside of the app, and the browser counts after it has cleaned up (Chromium only).
 */
import type { BrowserContext, CDPSession, Page } from '@playwright/test'

interface Kept {
  /** Elements and pieces of text, in the page or held by something. */
  nodes: number
  listeners: number
  /** What repeats itself: `setInterval`. */
  timers: number
  /** WebSockets and streams of events that are open or being opened. */
  connections: number
  megabytes: number
}

/** Runs in the page before its own scripts: what goes on until somebody ends it. */
function watchWhatGoesOn(): void {
  const timers = new Set<unknown>()
  const { setInterval: begin, clearInterval: end } = window
  Object.assign(window, {
    setInterval: (...of: Parameters<typeof begin>) => {
      const id = begin(...of)
      timers.add(id)
      return id
    },
    clearInterval: (id: number | undefined) => {
      timers.delete(id)
      end(id)
    },
  })
  const connections: Array<WeakRef<WebSocket | EventSource>> = []
  const watched = <C extends typeof WebSocket | typeof EventSource>(Made: C): C =>
    new Proxy(Made, {
      construct: (of, given, made) => {
        const one = Reflect.construct(of, given, made) as WebSocket | EventSource
        connections.push(new WeakRef(one))
        return one
      },
    })
  Object.assign(window, { WebSocket: watched(WebSocket), EventSource: watched(EventSource) })
  Object.assign(window, {
    // both say 0 while they open, and 1 when they are open
    __goesOn: () => ({ timers: timers.size, connections: connections.filter((one) => (one.deref()?.readyState ?? 2) < 2).length }),
  })
}

/** For a context whose pages {@link keptByAVisit} looks at, before the first of them opens. */
export const watchKept = async (context: BrowserContext): Promise<void> => void (await context.addInitScript(watchWhatGoesOn))

const sessions = new WeakMap<Page, Promise<CDPSession>>()
async function count(page: Page): Promise<Kept> {
  let session = sessions.get(page)
  if (!session) sessions.set(page, (session = page.context().newCDPSession(page)))
  const cdp = await session
  // what the first round lets go can hold things that only the second one finds
  for (let i = 0; i < 2; i++) await cdp.send('HeapProfiler.collectGarbage')
  const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters')
  const { usedSize } = await cdp.send('Runtime.getHeapUsage')
  const goesOn = await page.evaluate(() => (window as unknown as { __goesOn(): Pick<Kept, 'timers' | 'connections'> }).__goesOn())
  return { nodes, listeners: jsEventListeners, ...goesOn, megabytes: usedSize / 1024 ** 2 }
}

/** So often the page is opened before the first count: what is loaded once stays, and is no mistake. */
const FIRST = 2
/** Then it is counted so often again, each time after so many visits. */
const COUNTS = 3
const VISITS = 2

/**
 * What one visit of a page leaves behind. `open` and `leave` go there and away inside of the app. Once more or less is no mistake: React keeps what was shown
 * before, and a cache has one thing more. So what counts is the smallest of the differences from count to count.
 */
export async function keptByAVisit(page: Page, open: () => Promise<unknown>, leave: () => Promise<unknown>): Promise<Kept> {
  const visit = async (times: number) => {
    for (let i = 0; i < times; i++) {
      await open()
      await leave()
    }
    return count(page)
  }
  let before = await visit(FIRST)
  const grown: Kept[] = []
  for (let i = 0; i < COUNTS; i++) {
    const now = await visit(VISITS)
    const each = (what: keyof Kept) => Math.round(((now[what] - before[what]) / VISITS) * 100) / 100
    grown.push({ nodes: each('nodes'), listeners: each('listeners'), timers: each('timers'), connections: each('connections'), megabytes: each('megabytes') })
    before = now
  }
  const least = (what: keyof Kept) => Math.min(...grown.map((one) => one[what]))
  return { nodes: least('nodes'), listeners: least('listeners'), timers: least('timers'), connections: least('connections'), megabytes: least('megabytes') }
}

/** Whether each visit leaves something: one listener is one too many, and a few elements are a message that was read aloud. */
export const keepsSomething = (kept: Kept): boolean => kept.nodes > 5 || kept.listeners >= 1 || kept.timers > 0 || kept.connections > 0
