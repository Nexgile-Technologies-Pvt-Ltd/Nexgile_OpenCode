#!/usr/bin/env bun
/**
 * The made-up places outside of a network (APP-4, #2149; port 4176), in which code and browsers of agents can run: E2B and Browserbase, each with the shape of
 * the real one. No machine and no browser of another company is used, and nothing costs money.
 *
 *   /e2b            the machines of an account at E2B, and the program in each of them
 *   GET  /healthz   { "ok": true, "name": "fake-places" }
 *   GET  /_dev      the keys, what is open now, how many were made and ended, and the last requests, never with a key
 *   POST /_dev/faults   { "place": "e2b", "fault": "busy", "times": 2 } for the next requests; "blocked": true takes the money of the account away
 *   DELETE /_dev/faults everything works again
 *
 * Usage: bun infra/dev/fake-places.ts [--port 4176] [--image <image of a machine>]
 * Without `--image` the programs run as processes of this machine, without any wall: only for the examples of this repository. With it each one runs in a
 * container that stands for a whole machine, behind the real walls (infra/agent-runtime/box/outside.py).
 */
import { type E2bAccount, type E2bFault, FakeE2b, type RunInMachine } from './fake-places/e2b.ts'
import { type AsProcesses, asProcesses, inContainers } from './fake-places/machines.ts'
import { refuseOutsideDevelopment } from './guard.ts'

export const FAKE_PLACES_PORT = 4176
const PORT_VARIABLE = 'NEXGILE_DEV_MADE_UP_PLACES_PORT'
const HOST = '127.0.0.1'

/** Two accounts, so that two areas can have one each. */
export const PLACE_KEYS = { e2b: ['e2b_made_up_key_0123456789', 'e2b_made_up_key_of_another_account'] } as const
/** With a sealed box in it, and the one that every account has. */
export const TEMPLATES = { box: 'nexgile-box', base: 'base' } as const

export interface FakePlaces {
  /** Of the made-up E2B, as its address in a setting. */
  e2bUrl: string
  url: string
  e2b: FakeE2b
  /** What runs in the machines, when they are none. */
  machines: AsProcesses
  close(): Promise<void>
}

const account = (key: string): E2bAccount => ({ key, isBlocked: false, most: 20, templates: [TEMPLATES.box, TEMPLATES.base] })

/** With `port` 0 it takes a free one. */
export function startFakePlaces({ port = 0, run }: { port?: number; run?: RunInMachine } = {}): FakePlaces {
  const machines = asProcesses([TEMPLATES.box])
  const e2b = new FakeE2b(PLACE_KEYS.e2b.map(account), run ?? machines.run)
  const dev = async (request: Request): Promise<Response> => {
    if (request.method === 'GET') return Response.json({ keys: PLACE_KEYS, templates: TEMPLATES, e2b: { open: [...e2b.machines.values()].map(({ id, template, endsAt }) => ({ id, template, endsAt: new Date(endsAt) })), made: e2b.made, ended: e2b.ended, timedOut: e2b.timedOut, seen: e2b.seen.slice(-50) } })
    const { fault, times = 1, blocked } = request.method === 'DELETE' ? { fault: null, blocked: false } : ((await request.json()) as { fault?: E2bFault; times?: number; blocked?: boolean })
    if (request.method === 'DELETE') e2b.works()
    if (blocked !== undefined) for (const one of e2b.accounts) one.isBlocked = blocked
    if (fault) e2b.fail(fault, times)
    return Response.json({ ok: true })
  }
  const server = Bun.serve({
    port, hostname: HOST, idleTimeout: 0,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      if (pathname === '/healthz') return Response.json({ ok: true, name: 'fake-places' })
      if (pathname === '/_dev' || pathname === '/_dev/faults') return dev(request)
      if (pathname.startsWith('/e2b/')) return e2b.answer(request, pathname.slice('/e2b'.length) + search)
      return Response.json({ code: 404, message: 'not here' }, { status: 404 })
    },
    // the answer of a request that is cut on purpose
    error: () => new Response(null, { status: 520 }),
  })
  const url = `http://${HOST}:${server.port}`
  return {
    url, e2bUrl: `${url}/e2b`, e2b, machines,
    async close() {
      for (const machine of e2b.machines.values()) machine.end()
      await server.stop(true)
    },
  }
}

if (import.meta.main) {
  refuseOutsideDevelopment('fake-places')
  const given = (name: string): string | undefined => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined)
  const image = given('--image')
  const places = startFakePlaces({ port: Number(given('--port') ?? process.env[PORT_VARIABLE] ?? FAKE_PLACES_PORT), ...(image && { run: inContainers(image) }) })
  console.log(`The made-up places answer at ${places.url}: ${places.e2bUrl}`)
  const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) signals.on(signal, () => void places.close().then(() => process.exit(0)))
}
