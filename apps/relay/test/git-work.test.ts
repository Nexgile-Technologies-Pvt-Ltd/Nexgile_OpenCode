/** RPO-9 (#983): how an answer of a Git server gets to Nexgile: short ones whole, long ones in parts, and what happens when either side breaks off. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RELAY_LIMITS, type RelayAnswerBody, type RelayEndBody } from '@nexgile/platform-client/schemas/relay'
import { SecretSearch } from '../src/git/credential.ts'
import { GitFailure } from '../src/git/failure.ts'
import type { GitAnswer, GitOrder, GitServer } from '../src/git/server.ts'
import { GitWork, type TrackerWorkServer } from '../src/git/work.ts'
import { newKey, type Identity } from '../src/identity.ts'
import type { JiraServer } from '../src/jira/server.ts'
import type { LogFields } from '../src/log.ts'
import { Refused, type Server } from '../src/server.ts'

const PART = RELAY_LIMITS.gitPartBytes
const SECRET = 'glpat-made-up-0001'
const me: Identity = { relayId: '01a2a3ce-64d7-70df-9a3d-13e55f458b13', server: 'https://app.example.test', name: 'Plant', key: newKey().key }
let folder: string
let stop: AbortController
let logged: Array<[string, LogFields]>
let answers: RelayAnswerBody[]
let ends: RelayEndBody[]
let parts: Map<number, Uint8Array>
/** What the server is asked with; it answers with `serve`. */
let given: Array<Uint8Array | null>
let serve: (order: GitOrder, signal: AbortSignal) => Promise<Omit<GitAnswer, 'search'>>
/** What Nexgile says of a part before it takes it. */
let ofPart: (part: number, bytes: Uint8Array) => Promise<'taken' | 'full'>
let ofAnswer: () => void
let bodies: Array<() => ReadableStream<Uint8Array>>

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'relay-git-'))
  stop = new AbortController()
  ;[logged, answers, ends, parts, given, bodies] = [[], [], [], new Map(), [], []]
  ofPart = async () => 'taken'
  ofAnswer = () => undefined
})
afterEach(() => {
  stop.abort()
  rmSync(folder, { recursive: true, force: true })
})

const nexgile = {
  async answer(_: Identity, __: string, body: RelayAnswerBody) {
    ofAnswer()
    answers.push(body)
  },
  async gitPart(_: Identity, __: string, part: number, bytes: Uint8Array) {
    const state = await ofPart(part, bytes)
    if (state === 'taken') parts.set(part, Uint8Array.from(bytes))
    return state
  },
  async gitEnd(_: Identity, __: string, body: RelayEndBody) {
    ends.push(body)
  },
  async gitBody() {
    return bodies.shift()!()
  },
} as unknown as Server

function work(jira: readonly TrackerWorkServer[] = []): GitWork {
  const log = (event: string, fields: LogFields = {}) => void logged.push([event, fields])
  const server = {
    ref: 'plant',
    told: { ref: 'plant', name: 'Git of the plant', kind: 'gitlab', address: 'https://git.example.test', webhooks: false, list: 'a'.repeat(16) },
    check: async () => null,
    lists: () => true,
    notFound: () => [],
    repositories: async () => ({ repositories: [], more: false, account: 'relay-bot' }),
    request: async (order: GitOrder, body: Uint8Array | Blob | null, signal: AbortSignal) => {
      given.push(body instanceof Blob ? await body.bytes() : body)
      return { ...(await serve(order, signal)), search: new SecretSearch([SECRET]) }
    },
  } satisfies GitServer
  // like the worker's, without its waits
  const send = async (once: () => Promise<void>) => {
    for (let tries = 1; ; tries++) {
      try {
        return await once()
      } catch (err) {
        if (tries >= 5 || (err instanceof Refused && err.status < 500)) throw err
      }
    }
  }
  return new GitWork({ server: nexgile, servers: [{ ref: 'plant', told: server.told, server }, { ref: 'closed', told: { ...server.told, ref: 'closed' }, server: null }], trackers: jira, temp: folder, log: { info: log, warn: log }, send })
}
const order = (over: Partial<GitOrder> = {}): GitOrder => ({ do: 'git', id: '01a2a3ce-64d7-70df-9a3d-13e55f458b14', source: 'plant', method: 'POST', path: '/plant/control.git/git-upload-pack', headers: {}, body: null, ...over })
const answered = (body: ReadableStream<Uint8Array>, maxBytes: number | null = null) => ({ status: 200, headers: { 'content-type': 'application/x-git-upload-pack-result' }, body, maxBytes })
const pieces = (...chunks: Array<Uint8Array | Error | number>) => {
  const left = [...chunks]
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      const next = left.shift()
      if (next === undefined) c.close()
      else if (next instanceof Error) c.error(next)
      else if (typeof next === 'number') await Bun.sleep(next).then(() => c.enqueue(new Uint8Array()))
      else c.enqueue(next)
    },
  }, { highWaterMark: 0 })
}
const noise = (bytes: number) => {
  const all = new Uint8Array(bytes)
  for (let at = 0; at < bytes; at += 65_536) crypto.getRandomValues(all.subarray(at, Math.min(bytes, at + 65_536)))
  return all
}
const whole = () => Buffer.concat([...parts.entries()].sort(([a], [b]) => a - b).map(([, bytes]) => bytes))
const no = (status: number) => new Refused(status, status === 404 ? 'not_found' : 'unavailable', null, null)

describe('an answer', () => {
  test('that is short goes along whole', async () => {
    serve = async () => answered(pieces(new TextEncoder().encode('00'), new TextEncoder().encode('00')))
    expect(await work().work(me, order(), stop.signal)).toBe(false)
    expect(answers).toEqual([{ git: { status: 200, headers: { 'content-type': 'application/x-git-upload-pack-result' }, body: Buffer.from('0000').toString('base64') } }])
    expect([parts.size, ends]).toEqual([0, []])
  })

  test('of exactly the short length, and one byte more', async () => {
    const exact = noise(RELAY_LIMITS.gitInlineBytes)
    serve = async () => answered(pieces(exact))
    await work().work(me, order(), stop.signal)
    expect(answers).toEqual([{ git: expect.objectContaining({ body: Buffer.from(exact).toString('base64') }) }])
    const more = noise(RELAY_LIMITS.gitInlineBytes + 1)
    serve = async () => answered(pieces(more))
    await work().work(me, order(), stop.signal)
    expect(answers[1]).toEqual({ git: expect.objectContaining({ body: null }) })
    expect(whole().equals(more)).toBe(true)
    expect(ends).toEqual([{ parts: 1, failed: null }])
  })

  test('that is long comes in parts of the largest size, a few at a time, and is the same at the other end', async () => {
    const all = noise(PART * 7 + 12_345)
    let open = 0
    let most = 0
    ofPart = async (part) => {
      most = Math.max(most, ++open)
      // later ones may arrive first
      await Bun.sleep(part % 2 === 0 ? 12 : 1)
      open--
      return 'taken'
    }
    serve = async () => answered(new Blob([all]).stream())
    await work().work(me, order(), stop.signal)
    expect(whole().equals(all)).toBe(true)
    expect(ends).toEqual([{ parts: 8, failed: null }])
    expect(most).toBe(RELAY_LIMITS.gitPartsAhead)
    expect([...parts.values()].every((p) => p.byteLength <= PART)).toBe(true)
  })

  test('what a server says while it counts is passed on at once, not when a part is full', async () => {
    const first = noise(RELAY_LIMITS.gitInlineBytes + 10)
    const came: number[] = []
    const began = Date.now()
    ofPart = async () => (came.push(Date.now() - began), 'taken')
    serve = async () => answered(pieces(first, new TextEncoder().encode('counting'), 900, new TextEncoder().encode('done')))
    await work().work(me, order(), stop.signal)
    expect(came.length).toBeGreaterThanOrEqual(2)
    expect(came[0]!).toBeLessThan(700)
    expect(whole().subarray(first.byteLength).toString()).toBe('countingdone')
  })

  test('waits while whoever reads is behind, and nothing is lost', async () => {
    const all = noise(PART * 3)
    let full = 6
    ofPart = async (part) => (part === 1 && full-- > 0 ? 'full' : 'taken')
    serve = async () => answered(new Blob([all]).stream())
    await work().work(me, order(), stop.signal)
    expect(whole().equals(all)).toBe(true)
  })

  test('a part that is lost on the way is sent again', async () => {
    const all = noise(PART * 2 + 5)
    const lost = new Set([0, 2])
    ofPart = async (part) => {
      if (!lost.delete(part)) return 'taken'
      throw new TypeError('fetch failed')
    }
    serve = async () => answered(new Blob([all]).stream())
    await work().work(me, order(), stop.signal)
    expect(whole().equals(all)).toBe(true)
    expect(ends).toEqual([{ parts: 3, failed: null }])
  })
})

describe('when it breaks off', () => {
  test('in the middle at the server: what came is sent, and then that it is not the whole', async () => {
    const all = noise(PART + 100)
    // an end that may begin the credential waits for what follows, and here nothing follows: see the next test
    all[all.byteLength - 1] = 0
    serve = async () => answered(pieces(all, new TypeError('The socket connection was closed unexpectedly')))
    await work().work(me, order(), stop.signal)
    expect(whole().equals(all)).toBe(true)
    expect(ends).toEqual([{ parts: 2, failed: 'cut' }])
    // the message of an error can hold an address
    expect(JSON.stringify(logged)).not.toContain('closed unexpectedly')
  })

  test('in the middle of the credential: its beginning is not sent', async () => {
    const before = noise(PART + 100)
    before[before.byteLength - 1] = 0
    serve = async () => answered(pieces(before, Buffer.from(SECRET.slice(0, -1)), new TypeError('closed')))
    await work().work(me, order(), stop.signal)
    expect(whole().equals(before)).toBe(true)
    expect(ends).toEqual([{ parts: 2, failed: 'cut' }])
  })

  test('before the answer was long enough to begin with: a failure, and no part', async () => {
    serve = async () => answered(pieces(noise(100), new TypeError('closed')))
    await work().work(me, order(), stop.signal)
    expect(answers).toEqual([{ failed: 'cut' }])
    expect([parts.size, ends]).toEqual([0, []])
  })

  test('the credential in a long answer: nothing after it is sent, and no part has it', async () => {
    const before = noise(PART + 7)
    serve = async () => answered(pieces(before, new TextEncoder().encode(`...${SECRET}...`), noise(PART)))
    await work().work(me, order(), stop.signal)
    expect(ends).toEqual([{ parts: 2, failed: 'wrong_answer' }])
    expect(whole().includes(SECRET)).toBe(false)
    expect(whole().byteLength).toBeLessThanOrEqual(before.byteLength)
    expect(logged).toContainEqual(['git.cut', expect.objectContaining({ why: 'credential_in_answer' })])
    expect(JSON.stringify(logged)).not.toContain(SECRET)
  })

  test('that is no pack ends where it is longer than anybody can keep in memory', async () => {
    const [short, long] = [noise(1000), noise(PART * 2)]
    serve = async () => answered(pieces(short, noise(1)), 1000)
    await work().work(me, order(), stop.signal)
    expect([answers.pop(), parts.size]).toEqual([{ failed: 'too_long' }, 0])
    serve = async () => answered(pieces(short), 1000)
    await work().work(me, order(), stop.signal)
    expect(answers.pop()).toMatchObject({ git: { status: 200 } })
    let ended = false
    const endless = () => new ReadableStream<Uint8Array>({ pull: (c) => c.enqueue(noise(65_536)), cancel: () => void (ended = true) }, { highWaterMark: 0 })
    serve = async (_, signal) => {
      const body = endless()
      signal.addEventListener('abort', () => (ended = true))
      return answered(body, long.byteLength)
    }
    await work().work(me, order(), stop.signal)
    expect(ends).toEqual([{ parts: expect.any(Number), failed: 'too_long' }])
    expect(whole().byteLength).toBeLessThanOrEqual(long.byteLength)
    expect(ended).toBe(true)
  })

  test('nobody waits any more: the request to the server ends, and nothing more is said', async () => {
    let ended = false
    let sent = 0
    ofPart = async () => {
      if (sent++ === 1) throw no(404)
      return 'taken'
    }
    serve = async (_, signal) => {
      signal.addEventListener('abort', () => (ended = true))
      return answered(new ReadableStream({ async pull(c) { await Bun.sleep(1); c.enqueue(noise(500_000)) } }, { highWaterMark: 0 }))
    }
    expect(await work().work(me, order(), stop.signal)).toBe(false)
    expect(ended).toBe(true)
    expect(ends).toEqual([])
    expect(logged.map(([event]) => event)).toContain('git.left')
  })

  test('nobody waited for the beginning of it either', async () => {
    ofAnswer = () => { throw no(404) }
    serve = async () => answered(new Blob([noise(PART)]).stream())
    await work().work(me, order(), stop.signal)
    expect([answers, parts.size, ends]).toEqual([[], 0, []])
  })

  test('the relay stops in the middle: no end is said that is none', async () => {
    serve = async () => answered(new ReadableStream({ async pull(c) { await Bun.sleep(1); c.enqueue(noise(500_000)); if (parts.size >= 2) stop.abort() } }, { highWaterMark: 0 }))
    await work().work(me, order(), stop.signal)
    expect(ends).toEqual([])
  })
})

describe('what is sent along', () => {
  const long = noise(300_000)
  const push = () => order({ path: '/plant/control.git/git-receive-pack', body: { bytes: long.byteLength } })
  beforeEach(() => {
    serve = async () => answered(pieces(new TextEncoder().encode('ok')))
  })

  test('is there whole before the server is called, and nothing of it stays here', async () => {
    bodies = [() => new Blob([long]).stream()]
    await work().work(me, push(), stop.signal)
    expect(Buffer.from(given[0]!).equals(long)).toBe(true)
    expect(answers).toHaveLength(1)
    expect(readdirSync(folder)).toEqual([])
  })

  test('that breaks off on the way is fetched again, and the server hears it once', async () => {
    bodies = [() => pieces(long.subarray(0, 1000), new TypeError('closed')), () => pieces(long.subarray(0, 299_999)), () => new Blob([long]).stream()]
    await work().work(me, push(), stop.signal)
    expect(given).toHaveLength(1)
    expect(Buffer.from(given[0]!).equals(long)).toBe(true)
  })

  test('that never comes whole: the server is not called, and whoever pushed hears that it was cut', async () => {
    bodies = Array.from({ length: 5 }, () => () => pieces(long.subarray(0, 10)))
    await work().work(me, push(), stop.signal)
    expect([given, answers]).toEqual([[], [{ failed: 'cut' }]])
    expect(existsSync(join(folder, push().id))).toBe(false)
  })

  test('that is short comes with the order', async () => {
    await work().work(me, order({ body: { inline: Buffer.from('0014command=ls-refs').toString('base64') } }), stop.signal)
    expect(Buffer.from(given[0]!).toString()).toBe('0014command=ls-refs')
  })
})

describe('a no', () => {
  test('of the file: nothing is called, and nothing is fetched', async () => {
    serve = async () => { throw new Error('called') }
    await work().work(me, order({ source: 'other', body: { bytes: 10 } }), stop.signal)
    await work().work(me, order({ source: 'closed', body: { bytes: 10 } }), stop.signal)
    expect(answers).toEqual([{ failed: 'source_not_listed' }, { failed: 'host_not_listed' }])
    expect(given).toEqual([])
  })

  test('of the server is a reason to look at it again, one of the file is none', async () => {
    serve = async () => { throw new GitFailure('unreachable', 'status_502') }
    expect(await work().work(me, order(), stop.signal)).toBe(true)
    serve = async () => { throw new GitFailure('push_not_allowed') }
    expect(await work().work(me, order(), stop.signal)).toBe(false)
    expect(answers).toEqual([{ failed: 'unreachable' }, { failed: 'push_not_allowed' }])
    // whoever reads the relay's log sees why, and no name of a repository
    expect(logged[0]).toEqual(['order.done', expect.objectContaining({ failed: 'unreachable', why: 'status_502' })])
    expect(JSON.stringify(logged)).not.toContain('control')
  })

  test('the list of the repositories, and how each server is', async () => {
    const one = work()
    await one.work(me, { do: 'git_repositories', id: order().id, source: 'plant' }, stop.signal)
    expect(answers).toEqual([{ repositories: { repositories: [], more: false, account: 'relay-bot' } }])
    await one.check(stop.signal)
    expect(one.told().map((s) => [s.ref, s.problem])).toEqual([['plant', null], ['closed', 'host_not_listed']])
    expect(one.toldOfTrackers()).toEqual([])
  })

  test('a Jira is told beside them, gets the orders that name it, and has no repositories', async () => {
    const told = { ref: 'jira', kind: 'jira', name: 'Jira of the plant', address: 'https://jira.example.test' } as const
    const asked: string[] = []
    const server: JiraServer = {
      ref: 'jira',
      told,
      check: async () => 'not_jira',
      projects: async () => [],
      writes: async () => null,
      request: async (order) => (asked.push(order.path), { status: 200, headers: {}, body: pieces(new TextEncoder().encode('[]')), search: new SecretSearch([SECRET]), maxBytes: null }),
    }
    const one = work([{ ref: 'jira', told, server }, { ref: 'old-jira', told: { ...told, ref: 'old-jira' }, server: null }])
    await one.check(stop.signal)
    expect(one.toldOfTrackers()).toEqual([{ ...told, problem: 'not_jira' }, { ...told, ref: 'old-jira', problem: 'host_not_listed' }])
    expect(one.told().map((s) => s.ref)).toEqual(['plant', 'closed'])
    await one.work(me, order({ source: 'jira', method: 'GET', path: '/rest/api/2/project' }), stop.signal)
    await one.work(me, order({ source: 'old-jira', method: 'GET', path: '/rest/api/2/project' }), stop.signal)
    await one.work(me, { do: 'git_repositories', id: order().id, source: 'jira' }, stop.signal)
    expect(asked).toEqual(['/rest/api/2/project'])
    expect(answers).toEqual([{ git: { status: 200, headers: {}, body: Buffer.from('[]').toString('base64') } }, { failed: 'host_not_listed' }, { failed: 'source_not_listed' }])
  })
})
