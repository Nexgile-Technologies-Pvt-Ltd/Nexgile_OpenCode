/**
 * What the Runtime does by itself, again and again, goes on after its database was away, or took no changes (END-5). A round that ends in silence is seen by nobody: no page
 * is red, and a week later somebody finds that no secret was renewed. So nobody names the rounds here. With every part on, and a clock that goes three
 * hundred times as fast, each question that the program asks its database again and again before is asked again afterwards. Some rounds wait by the
 * machine and not by the clock of the program: these come twelve times as often.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Socket } from 'node:net'
import { AREA_FEATURES } from '../features.ts'
import type { Program } from '../program.ts'
import { type Cable, cable } from './cable.ts'
import { call, NOBODY } from './callers.ts'
import { madeUpChannels } from './made-up-channels.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

/** An hour is over in twelve seconds. */
const TIMES = 300

/** `now()` of the machine at the beginning, and from there on everything comes sooner. */
function quickClock(): Clock {
  const [at, from] = [Date.now(), performance.now()]
  const now = (): number => at + (performance.now() - from) * TIMES
  return {
    now: () => new Date(now()),
    async waitUntil(time, signal) {
      signal?.throwIfAborted()
      for (let left = time.getTime() - now(); left > 0; left = time.getTime() - now())
        await new Promise<void>((resolve, reject) => {
          const end = (): void => (clearTimeout(timer), reject(signal!.reason))
          const timer = later(() => (signal?.removeEventListener('abort', end), resolve()), Math.min(left / TIMES, 2 ** 31 - 1))
          signal?.addEventListener('abort', end, { once: true })
        })
    },
  }
}

const { setTimeout: later } = globalThis
/** What waits for some seconds or longer by the machine waits for a twelfth of it. */
function shorterWaits(): void {
  const shorter = (what: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => later(what, ms >= 3_000 && ms <= 3_600_000 ? ms / 12 : ms, ...args)
  globalThis.setTimeout = Object.assign(shorter, later) as unknown as typeof setTimeout
}

/** How often each statement was asked, out of the messages of PostgreSQL (https://www.postgresql.org/docs/current/protocol-message-formats.html). */
class Questions {
  asked = new Map<string, number>()
  private readonly lines = new WeakMap<Socket, { rest: Buffer; isOpen: boolean; named: Map<string, string> }>()

  readonly hear = (connection: Socket, said: Buffer): void => {
    const line = this.lines.get(connection) ?? { rest: Buffer.alloc(0), isOpen: false, named: new Map<string, string>() }
    this.lines.set(connection, line)
    line.rest = Buffer.concat([line.rest, said])
    for (;;) {
      // the first messages of a connection have no letter in front
      const head = line.isOpen ? 1 : 0
      if (line.rest.length < head + 4) return
      const length = head + line.rest.readInt32BE(head)
      if (line.rest.length < length) return
      const message = line.rest.subarray(0, length)
      line.rest = line.rest.subarray(length)
      if (!line.isOpen) line.isOpen = message.readInt32BE(4) >> 16 === 3
      else this.take(String.fromCharCode(message[0]!), message.subarray(5), line.named)
    }
  }

  private take(kind: string, body: Buffer, named: Map<string, string>): void {
    const [first = '', second = ''] = body.toString('utf8').split('\0', 2)
    if (kind === 'P') named.set(first, second)
    const text = kind === 'Q' ? first : kind === 'B' ? named.get(second) : undefined
    if (text) this.asked.set(text, (this.asked.get(text) ?? 0) + 1)
  }

  /** What is asked from now on. */
  since(): Map<string, number> {
    return (this.asked = new Map())
  }
}

let t: TestInstallation
let way: Cable
let program: Program
const questions = new Questions()

beforeAll(async () => {
  shorterWaits()
  t = await createInstallation(withFeatures(...AREA_FEATURES))
  way = await cable(t.env.DB_URL!, questions.hear)
  t.env.DB_URL = way.through(t.env.DB_URL!)
  program = await t.start({ clock: quickClock(), connectionsIn: 'database', channels: madeUpChannels() })
}, 60_000)
afterAll(async () => {
  globalThis.setTimeout = later
  way.mend()
  await t.drop()
  way.close()
})

/** The database is away for some seconds, or it answers and refuses each change, as a copy does and as some providers let it when its disk is nearly full. */
const TROUBLES: Record<string, { begin(): Promise<unknown>; end(): Promise<unknown> }> = {
  'the database was away': { begin: async () => way.cut(), end: async () => way.mend() },
  'the database took no changes': { begin: () => takesChanges(false), end: () => takesChanges(true) },
}
async function takesChanges(takes: boolean): Promise<void> {
  const [{ name }] = (await t.owner`select current_database() as name`) as [{ name: string }]
  await t.owner.unsafe(`alter database "${name}" ${takes ? 'reset default_transaction_read_only' : 'set default_transaction_read_only = on'}`)
  // the connections that are there keep what they began with
  way.cut()
  way.mend()
}

test.each(Object.keys(TROUBLES))('each question that comes again and again before %s comes again afterwards', async (trouble) => {
  // what only belongs to the start, or to the trouble before, is over then
  await Bun.sleep(15_000)
  const first = questions.since()
  await Bun.sleep(13_000)
  const second = questions.since()
  await Bun.sleep(13_000)
  const rounds = [...first.keys()].filter((text) => second.has(text))
  expect(rounds.length).toBeGreaterThan(100)

  await TROUBLES[trouble]!.begin()
  await Bun.sleep(6_000)
  await TROUBLES[trouble]!.end()
  const after = questions.since()
  const left = (): string[] => rounds.filter((text) => !after.has(text)).map((text) => text.replace(/\s+/g, ' ').trim().slice(0, 200))
  for (const until = Date.now() + 75_000; left().length > 0 && Date.now() < until; ) await Bun.sleep(250)
  expect(left()).toEqual([])
  expect((await call(program, NOBODY, 'GET', '/health/ready')).status).toBe(200)
}, 180_000)
