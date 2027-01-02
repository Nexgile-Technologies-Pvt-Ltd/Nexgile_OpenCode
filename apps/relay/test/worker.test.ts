/** SRC-10 (#913): the work of the relay with a made-up Nexgile: what it does when Nexgile is away, says no, or asks for too much. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RELAY_LIMITS, RELAY_VERSION, type RelayAnswerBody, type RelayOrder } from '@nexgile/platform-client/schemas/relay'
import { ConnectorError } from '@nexgile/document-systems/connector'
import type { GitWork } from '../src/git/work.ts'
import { HostNotListed } from '../src/hosts.ts'
import { newKey, type Identity } from '../src/identity.ts'
import type { LogFields } from '../src/log.ts'
import { Refused, type RelayWorkInput, type Server } from '../src/server.ts'
import type { Source } from '../src/sources.ts'
import { Worker, type WorkerSource } from '../src/worker.ts'

const RUN = '01a2a3ce-64d7-70df-9a3d-13e55f458b13'
let folder: string
let stop: AbortController
let waits: number[]
let logged: Array<[string, LogFields]>
/** What Nexgile was asked and told. */
let asked: RelayWorkInput[]
let answers: Array<[string, RelayAnswerBody]>
let files: Array<[string, string]>
/** Each answer to a request for work, in turn; then the relay is stopped. */
let turns: Array<RelayOrder[] | Refused | Error | { orders: RelayOrder[]; unknown?: string[]; endsAt: string | null }>
/** What the next requests that bring an answer or a file end with. */
let noes: Array<Refused | Error>
let identity: () => Identity | null
let worker: Worker

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'relay-worker-'))
  stop = new AbortController()
  ;[waits, logged, asked, answers, files, turns, noes] = [[], [], [], [], [], [], []]
  const me: Identity = { relayId: RUN, server: 'https://app.example.test', name: 'Plant', key: newKey().key }
  identity = () => me
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const nexgile = {
  async work(_me: Identity, body: RelayWorkInput) {
    asked.push(structuredClone(body))
    const turn = turns.shift()
    // whatever is worked on ends first, however slow the machine is
    if (turn === undefined) {
      for (const end = Date.now() + 2_000; worker['busy'].size + worker['busyGit'].size > 0 && Date.now() < end;) await Bun.sleep(5)
      await Bun.sleep(20)
      stop.abort()
      throw new Error('stopped')
    }
    if (turn instanceof Error) throw turn
    return Array.isArray(turn) ? { orders: turn, unknown: [], endsAt: null } : { unknown: [], ...turn }
  },
  async answer(_me: Identity, id: string, body: RelayAnswerBody) {
    const no = noes.shift()
    if (no) throw no
    answers.push([id, body])
  },
  async file(_me: Identity, id: string, file: { body: Blob; digest: string }) {
    const no = noes.shift()
    if (no) throw no
    files.push([id, await file.body.text()])
  },
} as unknown as Server

const source = (over: Partial<Source> = {}): Source => ({
  check: async () => ({ problem: null, readers: 'all' }),
  list: async () => ({ items: [], marker: null, more: false }),
  read: async () => ({ body: new Response('the text').body!, version: '1', modifiedAt: null }),
  readers: async () => ({ files: [], groups: [], unknownKinds: [], stopped: null }),
  ...over,
})
const WIKI = (over: Partial<Source> = {}): WorkerSource => ({ ref: 'wiki', name: 'Wiki', kind: 'confluence', source: source(over) })
async function worked(...sources: WorkerSource[]): Promise<void> {
  await workedWith(null, ...sources)
}
async function workedWith(git: GitWork | null, ...sources: WorkerSource[]): Promise<void> {
  const log = (event: string, fields: LogFields = {}) => void logged.push([event, fields])
  worker = new Worker({ server: nexgile, identity: () => identity(), sources, ...(git ? { git } : {}), temp: join(folder, 'temp'), log: { info: log, warn: log }, sleep: async (ms) => void waits.push(ms) })
  await worker.run(stop.signal)
}
const list = (id: string, of = 'wiki'): RelayOrder => ({ id, do: 'list', source: of, marker: null, runId: RUN })
const read = (id: string, over: object = {}): RelayOrder => ({ id, do: 'read', source: 'wiki', item: { externalId: '7', version: '1' }, maxBytes: 100, ...over }) as RelayOrder
const no = (status: number, code = 'unavailable', reason: string | null = null, retryAfter: number | null = null) => new Refused(status, code, reason, retryAfter)

describe('an order', () => {
  test('is done and answered; an original is sent first, and nothing of it stays here', async () => {
    turns = [[list('a'), read('b')]]
    await worked(WIKI())
    expect(answers).toEqual([['a', { listed: { items: [], marker: null, more: false } }], ['b', { read: { version: '1', modifiedAt: null } }]])
    expect(files).toEqual([['b', 'the text']])
    expect(readdirSync(join(folder, 'temp'))).toEqual([])
  })

  test('for a source that the file does not name, or whose host it does not list, is refused and nothing is called', async () => {
    let called = 0
    turns = [[list('a', 'other'), list('b', 'closed'), list('c', '../wiki'), list('d', 'http://10.0.0.1/')]]
    await worked(WIKI({ list: async () => (called++, { items: [], marker: null, more: false }) }), { ref: 'closed', name: 'Closed', kind: 'files', source: null })
    expect(answers).toEqual([['a', { failed: 'source_not_listed' }], ['b', { failed: 'host_not_listed' }], ['c', { failed: 'source_not_listed' }], ['d', { failed: 'source_not_listed' }]])
    expect(called).toBe(0)
    expect(asked[0]!.sources).toMatchObject([{ ref: 'wiki', problem: null, readers: 'all' }, { ref: 'closed', problem: 'host_not_listed', readers: 'none' }])
  })

  test.each<[string, () => Error, RelayAnswerBody]>([
    ['a redirect to a host that is not listed', () => new HostNotListed(), { failed: 'host_not_listed' }],
    ['a file that is gone', () => new ConnectorError('not_found'), { failed: 'not_found' }],
    ['a system that asks to wait', () => new ConnectorError('throttled', { retryAfter: '120' }), { failed: 'throttled', retryAfter: '120' }],
    ['a fault of the relay itself', () => new TypeError('C:\\Plans\\secret.docx'), { failed: 'unavailable' }],
  ])('that ends with %s says so', async (_, err, said) => {
    turns = [[read('a')]]
    await worked(WIKI({ read: async () => Promise.reject(err()) }))
    expect(answers).toEqual([['a', said]])
    // the text of an error can hold a name
    expect(JSON.stringify(logged)).not.toContain('secret')
  })

  test('of a kind that a later version has is answered with a no, and the others are done', async () => {
    turns = [{ orders: [list('a')], unknown: ['b'], endsAt: null }]
    await worked(WIKI())
    expect(new Map(answers)).toEqual(new Map<string, RelayAnswerBody>([['a', { listed: { items: [], marker: null, more: false } }], ['b', { failed: 'unavailable' }]]))
  })

  test('for an original that is too large, or empty, sends none', async () => {
    turns = [[read('a', { maxBytes: 7 }), read('b')]]
    let n = 0
    await worked(WIKI({ read: async () => ({ body: new Response(n++ === 0 ? 'the text' : '').body!, version: null, modifiedAt: null }) }))
    expect(new Map(answers)).toEqual(new Map([['a', { failed: 'too_large' }], ['b', { failed: 'empty_file' }]]))
    expect([files, readdirSync(join(folder, 'temp'))]).toEqual([[], []])
  })

  test('that is given twice is done once, and is named as long as it is worked on', async () => {
    let done = 0
    turns = [[list('a')], [list('a')], []]
    await worked(WIKI({ list: async () => (done++, await Bun.sleep(5), { items: [], marker: null, more: false }) }))
    expect(done).toBe(1)
    expect([asked[0]!.busy, asked[1]!.busy, asked[0]!.free, asked[1]!.free]).toEqual([[], ['a'], 8, 7])
  })

  test('eight at a time: no more are asked for until one is done', async () => {
    let open = 0
    let most = 0
    turns = [Array.from({ length: 8 }, (_, i) => list(`${i}`)), []]
    await worked(WIKI({ list: async () => { most = Math.max(most, ++open); await Bun.sleep(10); open--; return { items: [], marker: null, more: false } } }))
    expect(most).toBe(8)
    expect(asked.every((a) => a.free + a.busy.length === 8)).toBe(true)
    expect(answers).toHaveLength(8)
  })
})

describe('when Nexgile is away', () => {
  test('it is asked again, later each time and at most every minute or so, and the log says it once', async () => {
    turns = Array.from({ length: 12 }, () => new TypeError('fetch failed'))
    turns.push([list('a')])
    await worked(WIKI())
    expect(answers).toHaveLength(1)
    const found = waits.slice(0, 12)
    found.forEach((ms, i) => {
      const middle = Math.min(60_000, 1000 * 2 ** Math.min(i, 6))
      expect(ms).toBeGreaterThanOrEqual(middle * 0.75)
      expect(ms).toBeLessThanOrEqual(middle * 1.25)
    })
    expect(logged.map(([event]) => event).filter((e) => /contact/.test(e))).toEqual(['relay.no_contact', 'relay.in_contact'])
  })

  test('what was found is sent again until it is heard', async () => {
    turns = [[read('a')]]
    noes = [new TypeError('fetch failed'), no(503), no(429, 'rate_limited', null, 33), new TypeError('fetch failed')]
    await worked(WIKI())
    expect([files, answers]).toEqual([[['a', 'the text']], [['a', { read: { version: '1', modifiedAt: null } }]]])
    expect(waits).toContain(33_000)
  })

  test('and not again when nobody waits for it any more, or when it is refused', async () => {
    turns = [[list('a')], [list('b')], [list('c')]]
    noes = [no(404, 'not_found'), no(409, 'conflict'), no(400, 'validation_failed')]
    await worked(WIKI())
    expect(answers).toEqual([])
    expect(noes).toEqual([])
  })

  test('as long as it says: a switch that is off, or too many requests', async () => {
    turns = [no(403, 'feature_disabled'), no(429, 'rate_limited', null, 5)]
    await worked(WIKI())
    expect(waits.slice(0, 2)).toEqual([60_000, 5000])
  })
})

describe('who the relay is', () => {
  test('nobody before it is paired: it asks for nothing, and begins when the key is there', async () => {
    const me = identity()!
    let looks = 0
    identity = () => (++looks < 4 ? null : me)
    turns = [[list('a')]]
    await worked(WIKI())
    expect(waits.slice(0, 3)).toEqual([10_000, 10_000, 10_000])
    expect(answers).toHaveLength(1)
    expect(logged.map(([e]) => e)).toContain('relay.paired')
  })

  test('not known any more when it was removed: it stops asking for work and looks for a new key', async () => {
    const [first, second] = [identity()!, { ...identity()!, relayId: RUN.replace('0', '1') }]
    let looks = 0
    identity = () => (++looks < 3 ? first : second)
    turns = [no(401, 'unauthenticated', 'relay_unknown'), no(401, 'unauthenticated', 'relay_unknown'), [list('a')]]
    await worked(WIKI())
    expect(waits.slice(0, 2)).toEqual([30_000, 30_000])
    expect(answers).toHaveLength(1)
  })

  test('too old: it still tells what it is, seldom', async () => {
    turns = [{ orders: [], endsAt: '2026-01-01T00:00:00.000Z' }]
    await worked(WIKI())
    expect(waits[0]).toBe(600_000)
    expect(logged.map(([e]) => e)).toContain('relay.outdated')
  })

  test('paused: an answer without an order that comes at once is not asked for again at once', async () => {
    turns = [[], []]
    await worked(WIKI())
    expect(waits.slice(0, 2)).toEqual([10_000, 10_000])
  })
})

describe('its sources', () => {
  test('are looked at before the first request, and one that hangs or fails keeps nobody', async () => {
    turns = [[]]
    await worked(WIKI(), { ref: 'share', name: 'Share', kind: 'files', source: source({ check: async () => Promise.reject(new Error('x')) }) }, { ref: 'plans', name: 'Plans', kind: 'sharepoint', source: source({ check: async () => ({ problem: 'credential_refused', readers: 'none' }) }) })
    expect(asked[0]!.sources.map((s) => [s.ref, s.problem])).toEqual([['wiki', null], ['share', 'unreachable'], ['plans', 'credential_refused']])
  })
  test('are told by the name and the word of the file, and with nothing else of it', async () => {
    turns = [[]]
    await worked(WIKI())
    expect(asked[0]).toEqual({ version: RELAY_VERSION, sources: [{ ref: 'wiki', name: 'Wiki', kind: 'confluence', problem: null, readers: 'all' }], busy: [], free: 8 })
  })
  test('a Jira is told when the file names one, and the word is not sent when it names none', async () => {
    const jira = { ref: 'jira', kind: 'jira', name: 'Jira', address: 'https://jira.example.test', problem: null } as const
    const git = (told: Array<typeof jira>) => ({ hasServers: true, check: async () => {}, told: () => [], toldOfTrackers: () => told }) as unknown as GitWork
    turns = [[]]
    await workedWith(git([jira]))
    expect(asked[0]).toMatchObject({ git: [], freeGit: RELAY_LIMITS.gitAtOnce, trackers: [jira] })
    asked = []
    stop = new AbortController()
    turns = [[]]
    await workedWith(git([]))
    expect([asked[0]!.git, 'trackers' in asked[0]!]).toEqual([[], false])
  })
})

test('what a relay that was killed left behind is taken away', async () => {
  mkdirSync(join(folder, 'temp'))
  writeFileSync(join(folder, 'temp', 'old'), 'an original')
  await worked(WIKI())
  expect(existsSync(join(folder, 'temp', 'old'))).toBe(false)
})
