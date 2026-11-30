/**
 * OPS-16 step 3 in the web app: the flags a page reads come from `flags.org` inside an organisation
 * and `flags.me` outside one, on the real client with a mocked `fetch`; they are read when a page
 * first needs them and every 60 s while one does; a key the answer lacks, an answer not received
 * yet and a failed read all count as on; the Specs area and new workspaces carry their flags.
 */
import { describe, expect, test } from 'bun:test'
import { FLAG_KEYS } from '@nexgile/platform-client'
import { FLAGS_REFRESH_MS, FlagsStore } from '../flags'
import { createWebPlatformClient } from '../platform'
import { SHELL_ROUTES } from '../routes'
import { errorAnswer, fakeFetch, IDS, type Answer } from './fake-fetch'

function allOn(): Record<string, boolean> {
  return Object.fromEntries(FLAG_KEYS.map(k => [k, true]))
}

function setup(answer: (path: string, index: number) => Answer | Promise<Answer>) {
  const { fetch, requests } = fakeFetch((request, index) => answer(request.path, index))
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = []
  const warnings: string[] = []
  const store = new FlagsStore({
    client,
    setInterval: (fn, ms) => {
      const t = { fn, ms, cleared: false }
      timers.push(t)
      return t
    },
    clearInterval: handle => {
      ;(handle as { cleared: boolean }).cleared = true
    },
    warn: message => void warnings.push(message),
  })
  const tick = async () => {
    for (const t of timers.filter(x => !x.cleared)) t.fn()
    await new Promise(r => setTimeout(r, 0))
  }
  return { store, requests, timers, warnings, tick }
}

const settle = () => new Promise(r => setTimeout(r, 0))

describe('FlagsStore', () => {
  test('inside an organisation it reads flags.org for that organisation; outside one flags.me', async () => {
    const { store, requests } = setup(path => ({ status: 200, body: { flags: { ...allOn(), 'specs.enabled': !path.includes('/orgs/') } } }))
    const stopOrg = store.watch(IDS.acme)
    const stopMe = store.watch('me')
    await settle()
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual([`GET /api/v1/orgs/${IDS.acme}/flags`, 'GET /api/v1/me/flags'])
    expect(store.isOn(IDS.acme, 'specs.enabled')).toBe(false)
    expect(store.isOn('me', 'specs.enabled')).toBe(true)
    stopOrg()
    stopMe()
  })

  test('before the answer, for a key the answer lacks, and after a failed read, a flag counts as on', async () => {
    let fail = false
    const { store, warnings, tick } = setup(() => (fail ? errorAnswer(500, 'internal') : { status: 200, body: { flags: { 'cloud.terminal': false } } }))
    expect(store.isOn(IDS.acme, 'cloud.terminal')).toBe(true)
    expect(store.hasAnswer(IDS.acme)).toBe(false)
    const stop = store.watch(IDS.acme)
    await settle()
    expect(store.isOn(IDS.acme, 'cloud.terminal')).toBe(false)
    expect(store.isOn(IDS.acme, 'specs.enabled')).toBe(true)
    // A failed refresh keeps the last answer (a kill switch that was off stays hidden)
    fail = true
    await tick()
    expect(store.isOn(IDS.acme, 'cloud.terminal')).toBe(false)
    expect(warnings).toEqual(['[flags] GET /api/v1/orgs/:orgId/flags failed; keeping the last answer'])
    // A scope that never answered stays on
    const stopBeta = store.watch(IDS.beta)
    await settle()
    expect(store.isOn(IDS.beta, 'cloud.terminal')).toBe(true)
    stop()
    stopBeta()
  })

  test('read again every 60 s while a page needs it; stops when the last one goes; listeners hear only real changes', async () => {
    let value = true
    const { store, requests, timers, tick } = setup(() => ({ status: 200, body: { flags: { 'specs.enabled': value } } }))
    let heard = 0
    store.subscribe(() => void (heard += 1))
    const a = store.watch(IDS.acme)
    const b = store.watch(IDS.acme)
    await settle()
    expect(timers).toHaveLength(1)
    expect(timers[0]!.ms).toBe(FLAGS_REFRESH_MS)
    expect(FLAGS_REFRESH_MS).toBe(60_000)
    expect(requests).toHaveLength(1)
    expect(heard).toBe(1)
    await tick()
    expect(requests).toHaveLength(2)
    expect(heard).toBe(1) // the same answer: nothing re-renders
    value = false
    await tick()
    expect(heard).toBe(2)
    expect(store.isOn(IDS.acme, 'specs.enabled')).toBe(false)
    a()
    a() // a second stop of the same watcher does nothing
    expect(timers[0]!.cleared).toBe(false)
    b()
    expect(timers[0]!.cleared).toBe(true)
  })

  test('one request at a time per scope', async () => {
    let release: (a: Answer) => void = () => {}
    const { store, requests } = setup(() => new Promise<Answer>(r => (release = r)))
    const first = store.load('me')
    const second = store.load('me')
    expect(first).toBe(second)
    await settle()
    expect(requests).toHaveLength(1)
    release({ status: 200, body: { flags: {} } })
    await first
    expect(store.hasAnswer('me')).toBe(true)
  })

  test('a 401 is the session’s: the handler runs and the flags stay on', async () => {
    const unauthorized: Array<string | null> = []
    const { fetch } = fakeFetch(() => errorAnswer(401, 'unauthenticated'))
    const store = new FlagsStore({ client: createWebPlatformClient({ onUnauthorized: u => void unauthorized.push(u), fetch }), warn: () => {} })
    await store.load(IDS.acme)
    expect(unauthorized).toEqual([null])
    expect(store.isOn(IDS.acme, 'specs.enabled')).toBe(true)
  })
})

describe('the routes a flag gates', () => {
  test('the Specs area is specs.enabled and a new workspace is cloud.workspace.create; no other page has a flag yet', () => {
    const flagged = SHELL_ROUTES.filter(r => r.flag).map(r => [r.name, r.flag])
    expect(flagged).toEqual([
      ['agentsNew', 'cloud.workspace.create'],
      ['specs', 'specs.enabled'],
    ])
    for (const r of SHELL_ROUTES) if (r.flag) expect(FLAG_KEYS as readonly string[]).toContain(r.flag)
  })
})
