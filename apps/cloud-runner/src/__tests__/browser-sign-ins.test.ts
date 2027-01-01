/** SHW-9: how the runner asks the platform for the browser's sign-ins of the organisation, what it does while nobody answers, and what a restart leaves. */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HeldSignIn } from '@nexgile/browser-host'
import { BrowserSignIns } from '../browser-sign-ins.ts'
import { createPlatformApi, PlatformApiError, type PlatformApi } from '../platform-api.ts'

const [ONE, TWO] = ['01a2ca17-0000-7000-8000-000000000001', '01a2ca17-0000-7000-8000-000000000002']
const PLACE = { environment: 'staging', address: 'https://staging.shop.test', kind: 'staging', production: [] } as const
const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

type Call = { route: string; body: any }
function runner(configDir = mkdtempSync(join(tmpdir(), 'browser-sign-ins-'))) {
  folders.push(configDir)
  const r = {
    configDir,
    calls: [] as Call[],
    /** What the platform says: an answer, or a status that it refuses with (null: it is not there). */
    says: (_: Call): unknown => ({ ended: [] }),
    open: [] as string[],
    takenOut: [] as string[][],
    clock: 1_000_000,
    waits: [] as number[],
    refuse: (status: number | null, said?: string) => { throw new PlatformApiError('x', status, undefined, 'no', said) },
    signIns: null as never as BrowserSignIns,
    hasBrowsers: true,
  }
  const api = { call: async ({ route, body, schema }: { route: string; body: unknown; schema: { parse(v: unknown): unknown } }) => { r.calls.push({ route, body }); return schema.parse(await r.says(r.calls.at(-1)!)) } } as unknown as PlatformApi
  r.signIns = new BrowserSignIns({
    configDir,
    api,
    token: () => 'session',
    browsers: () => r.hasBrowsers ? { sharedSignInIds: () => r.open, sharedSignInsEnded: async (ids) => { r.takenOut.push([...ids]); r.open = r.open.filter((id) => !ids.includes(id)) } } : null,
    now: () => r.clock,
    sleep: async (ms) => { r.waits.push(ms); r.clock += ms },
  })
  return r
}

describe('the heartbeat', () => {
  test('says whether the organisation has it, and when something changed: only then the runner asks which ones ended', async () => {
    const r = runner()
    expect(r.signIns.isOn()).toBe(false)
    r.open = [ONE, TWO]
    r.says = () => ({ ended: [TWO] })
    await r.signIns.onHeartbeat('a')
    expect([r.signIns.isOn(), r.calls, r.takenOut]).toEqual([true, [{ route: 'browser-sign-ins/held', body: { ids: [ONE, TWO] } }], [[TWO]]])
    for (let i = 0; i < 5; i++) await r.signIns.onHeartbeat('a')
    expect(r.calls).toHaveLength(1)
    r.says = () => ({ ended: [] })
    await r.signIns.onHeartbeat('b')
    expect([r.calls.length, r.takenOut.length]).toEqual([2, 1])
  })

  test('while the platform does not answer the browsers keep what they have, and the next heartbeat asks again', async () => {
    const r = runner()
    r.open = [ONE]
    for (const status of [null, 500, 503, 429]) {
      r.calls.length = 0
      r.says = () => r.refuse(status)
      await r.signIns.onHeartbeat('a')
      expect([status, r.calls.length, r.takenOut]).toEqual([status, 3, []])
    }
    r.says = () => ({ ended: [ONE] })
    await r.signIns.onHeartbeat('a')
    expect(r.takenOut).toEqual([[ONE]])
  })

  test('switched off: everything that is the organisation\'s goes out, once', async () => {
    const r = runner()
    await r.signIns.onHeartbeat(undefined)
    expect(r.takenOut).toEqual([])
    await r.signIns.onHeartbeat('a')
    r.open = [ONE, TWO]
    await r.signIns.onHeartbeat(undefined)
    await r.signIns.onHeartbeat(undefined)
    expect([r.signIns.isOn(), r.takenOut]).toEqual([false, [[ONE, TWO]]])
    // after a restart too, when only a profile on disk has one
    r.open = [ONE]
    await r.signIns.onHeartbeat(undefined)
    expect(r.takenOut).toHaveLength(2)
  })

  test('with more of them than one question may have it asks in parts, and with no browser there it asks when there is one', async () => {
    const r = runner()
    r.open = Array.from({ length: 450 }, (_, i) => `01a2ca17-0000-7000-8000-${String(i).padStart(12, '0')}`)
    r.hasBrowsers = false
    await r.signIns.onHeartbeat('a')
    expect(r.calls).toHaveLength(0)
    r.hasBrowsers = true
    await r.signIns.onHeartbeat('a')
    expect(r.calls.map((c) => c.body.ids.length)).toEqual([200, 200, 50])
  })
})

describe('a question of the browser', () => {
  test('is asked three times at most, because a person waits; a refusal is asked once', async () => {
    const r = runner()
    const asked = { ...PLACE, production: [], refused: null, renews: true }
    r.says = () => r.refuse(null)
    expect(await r.signIns.open(asked)).toBeNull()
    expect([r.calls.length, r.waits]).toEqual([3, [500, 1000]])
    r.calls.length = 0
    r.says = () => r.refuse(404)
    expect(await r.signIns.open(asked)).toBeNull()
    expect(await r.signIns.account({ ...PLACE, production: [], account: 'buyer' })).toBeNull()
    expect(r.calls.map((c) => c.route)).toEqual(['browser-sign-ins/open', 'browser-sign-ins/account'])
    r.says = () => ({ is: 'none', more: 'of a newer platform' })
    expect(await r.signIns.open(asked)).toMatchObject({ is: 'none' })
  })

  test('a platform that takes the question and never answers holds no page up', async () => {
    const asked = { ...PLACE, production: [], refused: null, renews: true }
    let calls = 0
    const configDir = mkdtempSync(join(tmpdir(), 'browser-sign-ins-'))
    folders.push(configDir)
    const server = Bun.serve({ port: 0, fetch: () => { calls++; return new Promise<Response>(() => {}) } })
    try {
      const signIns = new BrowserSignIns({ configDir, api: createPlatformApi({ baseUrl: server.url.origin, backoffMs: 1 }), token: () => 'session', browsers: () => null, answersWithinMs: 300 })
      const from = performance.now()
      expect(await signIns.open(asked)).toBeNull()
      expect(await signIns.account({ ...PLACE, production: [], account: 'buyer' })).toBeNull()
      expect(performance.now() - from).toBeLessThan(3_000)
      expect(calls).toBe(2)
    } finally {
      await server.stop(true)
    }
  })

  test('what was made is brought for as long as the turn lasts, also when the line is gone for a minute', async () => {
    const r = runner()
    const back = r.clock + 60_000
    r.says = () => (r.clock < back ? r.refuse(null) : { version: 3, endsAt: '2027-01-07T00:00:00.000Z' })
    const made = { id: ONE, turn: TWO, result: { is: 'done' as const, state: '{"cookies":[],"origins":[]}' } }
    expect(await r.signIns.renewed(made)).toEqual({ version: 3, endsAt: '2027-01-07T00:00:00.000Z' })
    const began = r.clock
    r.says = () => r.refuse(500)
    expect(await r.signIns.renewed(made)).toBeNull()
    expect(r.clock - began).toBeLessThanOrEqual(90_000)
    expect(r.clock - began).toBeGreaterThan(80_000)
  })

  test('an offer is made once, and a refusal keeps the words of the platform', async () => {
    const r = runner()
    const offer = { ...PLACE, production: [], person: ONE, sites: [], state: '{}', accounts: [], account: null }
    r.says = () => r.refuse(403, 'Only an Owner or Admin of the organisation can keep a sign-in for all of it.')
    expect(await r.signIns.offer(offer)).toEqual({ refused: 'Only an Owner or Admin of the organisation can keep a sign-in for all of it.' })
    r.says = () => r.refuse(null)
    expect(await r.signIns.offer(offer)).toEqual({ refused: 'The platform does not answer now. Try again in a moment.' })
    expect(r.calls).toHaveLength(2)
  })
})

describe('what the profiles on disk have', () => {
  const held = (id: string, profile: string | null, environment = 'staging'): HeldSignIn => ({ id, version: 1, profile, environment, url: 'https://staging.shop.test', sites: ['staging.shop.test'] })

  test('is there after a restart, by its numbers alone, and goes with the profile or the sign-in', async () => {
    const r = runner()
    r.signIns.held.put(held(ONE, 'p1'))
    r.signIns.held.put(held(TWO, 'p1', 'test'))
    r.signIns.held.put({ ...held(TWO, 'p1'), version: 2 })
    const again = runner(r.configDir)
    expect(again.signIns.held.list().map((h) => [h.id, h.environment, h.version])).toEqual([[TWO, 'test', 1], [TWO, 'staging', 2]])
    again.signIns.held.drop('p2', TWO)
    expect(again.signIns.held.list()).toHaveLength(2)
    again.signIns.held.drop('p1', TWO)
    expect(runner(r.configDir).signIns.held.list()).toEqual([])
  })

  test('a file that cannot be read, or not be written, stops nobody', () => {
    const r = runner()
    writeFileSync(join(r.configDir, 'browser-sign-ins.json'), '{"half')
    const again = runner(r.configDir)
    expect(again.signIns.held.list()).toEqual([])
    again.signIns.held.put(held(ONE, 'p1'))
    expect(JSON.parse(readFileSync(join(r.configDir, 'browser-sign-ins.json'), 'utf8'))).toHaveLength(1)
    const nowhere = runner(join(r.configDir, 'is', 'not', 'there'))
    nowhere.signIns.held.put(held(ONE, 'p1'))
    expect(nowhere.signIns.held.list()).toHaveLength(1)
  })

  test('no value of a sign-in is ever in a file of the runner', async () => {
    const r = runner()
    r.says = () => ({ is: 'there', id: ONE, version: 1, state: '{"cookies":[{"value":"a-secret-cookie"}]}', savedAt: 'x', endsAt: 'y', account: null })
    await r.signIns.open({ ...PLACE, production: [], refused: null, renews: true })
    r.signIns.held.put(held(ONE, null))
    for (const file of readdirSync(r.configDir)) expect([file, readFileSync(join(r.configDir, file), 'utf8').includes('a-secret')]).toEqual([file, false])
  })
})
