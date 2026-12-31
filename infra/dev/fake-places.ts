#!/usr/bin/env bun
/**
 * The made-up places outside of a network (APP-4, #2149; port 4179), in which code and browsers of agents can run: E2B and Browserbase, each with the shape of
 * the real one. No machine and no browser of another company is used, and nothing costs money.
 *
 *   /e2b            the machines of an account at E2B, and the program in each of them
 *   /browserbase    the browsers of an account at Browserbase, and the line to each of them
 *   GET  /healthz   { "ok": true, "name": "fake-places" }
 *   GET  /_dev      the keys, what is open now, how many were made and ended, and the last requests, never with a key
 *   POST /_dev/faults   { "place": "e2b", "fault": "busy", "times": 2 } for the next requests; "blocked": true takes the money of the account away. "place" is "e2b" or "browserbase"
 *   DELETE /_dev/faults everything works again
 *
 * Usage: bun infra/dev/fake-places.ts [--port 4179] [--image <image of a machine>]
 * Without `--image` the programs run as processes of this machine, without any wall: only for the examples of this repository. With it each one runs in a
 * container that stands for a whole machine, behind the real walls (infra/agent-runtime/box/outside.py).
 * A browser of the made-up Browserbase is the one of this machine, and all that it opens comes from the made-up web:
 * `--browser <program of the browser> --web <address of the made-up web, http://127.0.0.1:4158>`.
 */
import { type BrowserbaseAccount, type BrowserbaseFault, FakeBrowserbase, type WebOfBrowsers } from './fake-places/browserbase.ts'
import { type E2bAccount, type E2bFault, FakeE2b, type RunInMachine } from './fake-places/e2b.ts'
import { type AsProcesses, asProcesses, inContainers } from './fake-places/machines.ts'
import { refuseOutsideDevelopment } from './guard.ts'

export const FAKE_PLACES_PORT = 4179
const PORT_VARIABLE = 'NEXGILE_DEV_MADE_UP_PLACES_PORT'
const HOST = '127.0.0.1'

/** Two accounts, so that two areas can have one each. */
export const PLACE_KEYS = { e2b: ['e2b_made_up_key_0123456789', 'e2b_made_up_key_of_another_account'], browserbase: ['bb_live_made_up_key_0123456789', 'bb_live_made_up_key_of_another_account'] } as const
/** With a sealed box in it, and the one that every account has. */
export const TEMPLATES = { box: 'nexgile-box', base: 'base' } as const

/** One project of each account at Browserbase. */
export const PROJECTS = ['0d6b9f1e-1111-4a51-9a53-7f6d6a1c0001', '0d6b9f1e-2222-4a51-9a53-7f6d6a1c0002'] as const

export interface FakePlaces {
  /** Of the made-up E2B, as its address in a setting. */
  e2bUrl: string
  url: string
  e2b: FakeE2b
  /** Of the made-up Browserbase, as its address in a setting. */
  browserbaseUrl: string
  browserbase: FakeBrowserbase
  /** What runs in the machines, when they are none. */
  machines: AsProcesses
  close(): Promise<void>
}

const account = (key: string): E2bAccount => ({ key, isBlocked: false, most: 20, templates: [TEMPLATES.box, TEMPLATES.base] })
const browsersOf = (key: string, at: number): BrowserbaseAccount => ({ key, project: PROJECTS[at]!, isOnHold: false, most: 25, longestSeconds: 21_600 })

interface LineData { path: string; heard?: (text: string) => void; closed?: () => void; early: string[] }

/** With `port` 0 it takes a free one. Without `web` the browsers cannot be opened: only their keys can be tried. */
export function startFakePlaces({ port = 0, run, web = null }: { port?: number; run?: RunInMachine; web?: WebOfBrowsers | null } = {}): FakePlaces {
  const machines = asProcesses([TEMPLATES.box])
  const e2b = new FakeE2b(PLACE_KEYS.e2b.map(account), run ?? machines.run)
  const browserbase = new FakeBrowserbase(PLACE_KEYS.browserbase.map(browsersOf), web)
  const dev = async (request: Request): Promise<Response> => {
    if (request.method === 'GET') return Response.json({
      keys: PLACE_KEYS, templates: TEMPLATES, projects: PROJECTS,
      e2b: { open: [...e2b.machines.values()].map(({ id, template, endsAt }) => ({ id, template, endsAt: new Date(endsAt) })), made: e2b.made, ended: e2b.ended, timedOut: e2b.timedOut, seen: e2b.seen.slice(-50) },
      browserbase: { open: browserbase.open.map(({ id, asked, endsAt }) => ({ id, sites: asked.browserSettings?.allowedDomains ?? [], endsAt: new Date(endsAt) })), made: browserbase.made, ended: browserbase.ended, timedOut: browserbase.timedOut, seen: browserbase.seen.slice(-50) },
    })
    if (request.method === 'DELETE') {
      e2b.works()
      browserbase.works()
    }
    const { place = 'e2b', fault, times = 1, blocked }: { place?: string; fault?: string; times?: number; blocked?: boolean } = request.method === 'DELETE' ? { blocked: false } : ((await request.json()) as object)
    if (blocked !== undefined && (place === 'e2b' || request.method === 'DELETE')) for (const one of e2b.accounts) one.isBlocked = blocked
    if (blocked !== undefined && (place === 'browserbase' || request.method === 'DELETE')) for (const one of browserbase.accounts) one.isOnHold = blocked
    if (fault && place === 'e2b') e2b.fail(fault as E2bFault, times)
    if (fault && place === 'browserbase') browserbase.fail(fault as BrowserbaseFault, times)
    return Response.json({ ok: true })
  }
  const server = Bun.serve({
    port, hostname: HOST, idleTimeout: 0,
    async fetch(request, server) {
      const { pathname, search } = new URL(request.url)
      if (pathname === '/healthz') return Response.json({ ok: true, name: 'fake-places' })
      if (pathname === '/_dev' || pathname === '/_dev/faults') return dev(request)
      if (pathname.startsWith('/e2b/')) return e2b.answer(request, pathname.slice('/e2b'.length) + search)
      if (pathname.startsWith('/browserbase/connect/')) {
        const path = pathname.slice('/browserbase'.length) + search
        if (!browserbase.isLine(path)) return new Response('not here', { status: 404 })
        return server.upgrade(request, { data: { path, early: [] } satisfies LineData }) ? undefined : new Response(null, { status: 426 })
      }
      if (pathname.startsWith('/browserbase/')) return browserbase.answer(request, pathname.slice('/browserbase'.length) + search)
      return Response.json({ code: 404, message: 'not here' }, { status: 404 })
    },
    // the line to a browser: what comes before the browser has begun is kept for it
    websocket: {
      data: {} as LineData, idleTimeout: 0, maxPayloadLength: 256 * 1024 * 1024, backpressureLimit: 256 * 1024 * 1024,
      async open(line) {
        const ends = await browserbase.lineOf(line.data.path, { send: (text) => line.send(text), close: () => line.close() }).catch((error) => void console.error(error))
        if (!ends) return line.close()
        Object.assign(line.data, ends)
        for (const text of line.data.early.splice(0)) ends.heard(text)
        if (line.readyState !== WebSocket.OPEN) ends.closed()
      },
      message: (line, text) => (line.data.heard ? line.data.heard(String(text)) : void line.data.early.push(String(text))),
      close: (line) => line.data.closed?.(),
    },
    // the answer of a request that is cut on purpose
    error: () => new Response(null, { status: 520 }),
  })
  const url = `http://${HOST}:${server.port}`
  browserbase.address = `${url}/browserbase`
  return {
    url, e2bUrl: `${url}/e2b`, e2b, browserbaseUrl: browserbase.address, browserbase, machines,
    async close() {
      for (const session of browserbase.open) session.end()
      for (const machine of e2b.machines.values()) machine.end()
      await server.stop(true)
    },
  }
}

if (import.meta.main) {
  refuseOutsideDevelopment('fake-places')
  const given = (name: string): string | undefined => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined)
  const [image, webAt, program] = [given('--image'), given('--web') ?? 'http://127.0.0.1:4158', given('--browser')]
  const web = program ? { program, proxy: webAt, authority: await (await fetch(`${webAt}/_dev/authority`)).text() } : null
  const places = startFakePlaces({ port: Number(given('--port') ?? process.env[PORT_VARIABLE] ?? FAKE_PLACES_PORT), web, ...(image && { run: inContainers(image) }) })
  console.log(`The made-up places answer at ${places.url}: ${places.e2bUrl} and ${places.browserbaseUrl}`)
  const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) signals.on(signal, () => void places.close().then(() => process.exit(0)))
}
