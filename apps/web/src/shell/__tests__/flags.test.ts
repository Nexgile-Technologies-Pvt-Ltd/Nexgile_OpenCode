/**
 * OPS-16 step 3 in the web app: the flags a page reads come from `flags.org` inside an organisation
 * and `flags.me` outside one, on the real client with a mocked `fetch`; they are read when a page
 * first needs them and every 60 s while one does; a key the answer lacks, an answer not received
 * yet and a failed read all count as on; the Specs area and new workspaces carry their flags. A flag that is off by default
 * (STU-1's Studio) is waited for instead, and a key that the answer lacks is off. Nothing is taken away from somebody who writes.
 */
import { describe, expect, test } from 'bun:test'
import { FLAG_KEYS } from '@nexgile/platform-client'
import { FLAGS_REFRESH_MS, flagsRetryMs, FlagsStore } from '../flags'
import { createWebPlatformClient } from '../platform'
import { SHELL_ROUTES } from '../routes'
import { ACME, BETA, errorAnswer, fakeFetch, IDS, meBody, type Answer } from './fake-fetch'
import { SessionStore } from '../session'

function allOn(): Record<string, boolean> {
  return Object.fromEntries(FLAG_KEYS.map(k => [k, true]))
}

function setup(answer: (path: string, index: number) => Answer | Promise<Answer>, isWriting?: () => boolean) {
  const { fetch, requests } = fakeFetch((request, index) => answer(request.path, index))
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = []
  const warnings: string[] = []
  const soon: Array<{ fn: () => void; ms: number; isOff: boolean }> = []
  const store = new FlagsStore({
    client,
    after: (fn, ms) => {
      const one = { fn, ms, isOff: false }
      soon.push(one)
      return () => void (one.isOff = true)
    },
    ...(isWriting ? { isWriting } : {}),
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
  return { store, requests, timers, warnings, tick, soon }
}

const settle = () => new Promise(r => setTimeout(r, 0))

describe('FlagsStore', () => {
  test('the first signed-in render knows both products per organisation, then live flags take over', async () => {
    const { store, requests } = setup(() => ({ status: 200, body: { flags: { 'studio.enabled': false, 'cloud.terminal': false } } }))
    const productFlags = {
      [IDS.acme]: { 'specs.enabled': true, 'studio.enabled': true },
      [IDS.beta]: { 'specs.enabled': false, 'studio.enabled': false },
    }
    const { fetch } = fakeFetch(() => ({ status: 200, body: meBody({ productFlags }) }))
    const session = new SessionStore({
      client: createWebPlatformClient({ onUnauthorized: () => {}, fetch }),
      flags: store,
    })
    const rendered: boolean[] = []
    session.subscribe(() => {
      if (session.snapshot().state === 'signed-in') rendered.push(store.isSetOn(IDS.acme, 'studio.enabled'))
    })
    await session.ensureLoaded()
    expect(rendered).toEqual([true])
    expect(store.readOffByDefault(IDS.beta, 'studio.enabled')).toBe('off')
    expect(store.isOn(IDS.beta, 'specs.enabled')).toBe(false)
    expect(requests).toHaveLength(0)
    // what came with the session is not all of it
    expect(store.isWaiting(IDS.acme)).toBe(true)
    const stop = store.watch(IDS.acme)
    await settle()
    expect(store.isWaiting(IDS.acme)).toBe(false)
    expect(store.isSetOn(IDS.acme, 'studio.enabled')).toBe(false)
    expect(store.isOn(IDS.acme, 'cloud.terminal')).toBe(false)
    stop()
    session.unauthorized(null)
    expect(store.hasAnswer(IDS.acme)).toBe(false)
    expect(store.hasAnswer(IDS.beta)).toBe(false)
  })

  test('nobody waits for the answer of an organisation that could not be asked', async () => {
    const { store } = setup(() => ({ status: 503, body: {} }))
    expect(store.isWaiting(IDS.acme)).toBe(true)
    await store.load(IDS.acme)
    expect([store.isWaiting(IDS.acme), store.hasAnswer(IDS.acme)]).toEqual([false, false])
  })

  test('a late refresh from a previous session cannot enable Studio in the next one', async () => {
    let release!: (answer: Answer) => void
    const { store } = setup(() => new Promise<Answer>(resolve => { release = resolve }))
    const enabled = { 'specs.enabled': true, 'studio.enabled': true }
    store.setSession({
      ...meBody(), memberships: [ACME, { ...BETA, suspended: true }],
      productFlags: { [IDS.acme]: enabled, [IDS.beta]: enabled, [IDS.created]: enabled },
    })
    expect(store.hasAnswer(IDS.beta)).toBe(false)
    expect(store.hasAnswer(IDS.created)).toBe(false)
    const previous = store.load(IDS.acme)
    await settle()
    store.setSession({ ...meBody(), session: { ...meBody().session, id: IDS.otherSession } })
    release({ status: 200, body: { flags: enabled } })
    await previous
    expect(store.readOffByDefault(IDS.acme, 'studio.enabled')).toBe('wait')
  })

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

describe('readOffByDefault (STU-1)', () => {
  test('waits for the first answer, then says what the platform said; a key the answer lacks is off', async () => {
    let flags: Record<string, boolean> = { 'studio.enabled': true }
    const { store, tick } = setup(() => ({ status: 200, body: { flags } }))
    let changes = 0
    store.subscribe(() => changes++)
    expect(store.readOffByDefault(IDS.acme, 'studio.enabled')).toBe('wait')
    const stop = store.watch(IDS.acme)
    expect(store.readOffByDefault(IDS.acme, 'studio.enabled')).toBe('wait')
    await settle()
    expect([store.readOffByDefault(IDS.acme, 'studio.enabled'), changes]).toEqual(['on', 1])
    flags = { 'studio.enabled': false }
    await tick()
    expect([store.readOffByDefault(IDS.acme, 'studio.enabled'), changes]).toEqual(['off', 2])
    // an older platform-api does not know the flag
    flags = { 'specs.enabled': true }
    await tick()
    expect(store.readOffByDefault(IDS.acme, 'studio.enabled')).toBe('off')
    // another organisation was not asked yet
    expect(store.readOffByDefault(IDS.beta, 'studio.enabled')).toBe('wait')
    stop()
  })

  test('what came with the session says nothing about the other flags: their pages wait, and are not called "turned off" meanwhile', async () => {
    const products = { 'specs.enabled': true, 'studio.enabled': true }
    for (const [answer, then] of [
      [{ status: 200, body: { flags: { ...products, 'studio.gaps.opn': true } } }, 'on'],
      [{ status: 200, body: { flags: products } }, 'off'],
      [errorAnswer(500, 'internal'), 'on'],
    ] as const) {
      const { store } = setup(() => answer)
      let changes = 0
      store.setSession({ ...meBody(), productFlags: { [IDS.acme]: products } })
      store.subscribe(() => changes++)
      expect(store.readOffByDefault(IDS.acme, 'studio.enabled')).toBe('on')
      expect(store.readOffByDefault(IDS.acme, 'studio.gaps.opn')).toBe('wait')
      const stop = store.watch(IDS.acme)
      expect(store.readOffByDefault(IDS.acme, 'studio.gaps.opn')).toBe('wait')
      await settle()
      // whoever waits hears of it, also when the answer holds nothing new
      expect([store.readOffByDefault(IDS.acme, 'studio.gaps.opn'), changes]).toEqual([then, 1])
      stop()
    }
  })

  test('what is switched off while somebody writes stays until their words are sent; what comes on, comes at once', async () => {
    let [writes, off] = [true, false]
    const answer = () => ({ status: 200, body: { flags: { ...allOn(), 'specs.feedback_form': !off, 'specs.goals': off, 'specs.enabled': true, 'studio.enabled': false } } })
    const { store, tick } = setup(answer, () => writes)
    const stop = store.watch(IDS.acme)
    await settle()
    // the first answer is taken as it is: nothing was there to write in
    expect([store.isOn(IDS.acme, 'specs.goals'), store.isOn(IDS.acme, 'studio.enabled')]).toEqual([false, false])
    off = true
    await tick()
    expect([store.isOn(IDS.acme, 'specs.feedback_form'), store.isOn(IDS.acme, 'specs.goals')]).toEqual([true, true])
    store.setSession({ ...meBody(), productFlags: { [IDS.acme]: { 'specs.enabled': false, 'studio.enabled': false } } })
    expect(store.isOn(IDS.acme, 'specs.enabled')).toBe(true)
    writes = false
    await tick()
    expect([store.isOn(IDS.acme, 'specs.feedback_form'), store.isOn(IDS.acme, 'specs.enabled')]).toEqual([false, true])
    store.setSession({ ...meBody(), productFlags: { [IDS.acme]: { 'specs.enabled': false, 'studio.enabled': false } } })
    expect(store.isOn(IDS.acme, 'specs.enabled')).toBe(false)
    stop()
  })

  test('a first read that fails does not leave the page waiting; the next answer counts', async () => {
    let fail = true
    const { store, tick } = setup(() => (fail ? errorAnswer(500, 'internal') : { status: 200, body: { flags: { 'studio.enabled': false } } }))
    let changes = 0
    store.subscribe(() => changes++)
    const stop = store.watch(IDS.acme)
    await settle()
    expect([store.readOffByDefault(IDS.acme, 'studio.enabled'), changes]).toEqual(['on', 1])
    // the product switch shows nothing it was not told
    expect(store.isSetOn(IDS.acme, 'studio.enabled')).toBe(false)
    await tick()
    expect(changes).toBe(1)
    fail = false
    await tick()
    expect(store.readOffByDefault(IDS.acme, 'studio.enabled')).toBe('off')
    fail = true
    await tick()
    expect(store.readOffByDefault(IDS.acme, 'studio.enabled')).toBe('off')
    stop()
  })

  test('a first read that fails is made again within seconds, longer apart each time, for the menu is too short until then', async () => {
    let fail = true
    const { store, requests, soon } = setup(() => (fail ? errorAnswer(500, 'internal') : { status: 200, body: { flags: { 'cloud.voice_talk': true } } }))
    const run = async () => {
      soon.at(-1)!.fn()
      await settle()
    }
    const stop = store.watch(IDS.acme)
    await settle()
    expect(soon).toHaveLength(1)
    await run()
    await run()
    expect(soon).toHaveLength(3)
    for (const [misses, { ms }] of soon.entries()) {
      expect(ms).toBeGreaterThanOrEqual(flagsRetryMs(misses, 0))
      expect(ms).toBeLessThanOrEqual(flagsRetryMs(misses, 1))
    }
    fail = false
    await run()
    expect(store.hasAnswer(IDS.acme)).toBe(true)
    expect([requests.length, soon.length]).toEqual([4, 3])
    // what is known may be a minute old: a refresh that fails waits for the next one
    fail = true
    await store.load(IDS.acme)
    expect(soon).toHaveLength(3)
    stop()
  })

  test('nobody asks again for a page that is gone, nor after a "no"', async () => {
    let status = 500
    const { store, soon } = setup(() => errorAnswer(status, status === 500 ? 'internal' : 'forbidden'))
    const stop = store.watch(IDS.acme)
    await settle()
    stop()
    expect(soon.map(({ isOff }) => isOff)).toEqual([true])
    status = 403
    const stopBeta = store.watch(IDS.beta)
    await settle()
    expect(soon).toHaveLength(1)
    stopBeta()
  })

  test('the wait for the next question grows to a minute and no further', () => {
    expect([0, 1, 2, 5, 6, 40].map((misses) => flagsRetryMs(misses, 0))).toEqual([1_000, 2_000, 4_000, 32_000, FLAGS_REFRESH_MS, FLAGS_REFRESH_MS])
  })
})

describe('the routes a flag gates', () => {
  test('a new workspace is cloud.workspace.create, Security cloud.findings, the searches cloud.weakness_search, the attack tests cloud.attack_tests, the incidents cloud.incident_agent, the wikis cloud.repository_wiki, the kept answers cloud.data_agent, the pull requests cloud.pull_request_page, all work cloud.handoff, the published pages cloud.published_creations, the shared chats cloud.shared_chats, a link of a chat program cloud.chat_programs, the Specs area specs.enabled, Studio studio.enabled and the company map cloud.company_map; no other page has a flag yet', () => {
    const flagged = SHELL_ROUTES.filter(r => r.flag).map(r => [r.name, r.flag])
    expect(flagged).toEqual([
      ['agentsNew', 'cloud.workspace.create'],
      ['security', 'cloud.findings'],
      ['searches', 'cloud.weakness_search'],
      ['attackTests', 'cloud.attack_tests'],
      ['incidents', 'cloud.incident_agent'],
      ['wiki', 'cloud.repository_wiki'],
      ['dataAnswers', 'cloud.data_agent'],
      ['pullRequests', 'cloud.pull_request_page'],
      ['allWork', 'cloud.handoff'],
      ['talk', 'cloud.voice_talk'],
      ['published', 'cloud.published_creations'],
      ['sharedChats', 'cloud.shared_chats'],
      ['ownComputers', 'cloud.local_folder'],
      ['connectChat', 'cloud.chat_programs'],
      ['specs', 'specs.enabled'],
      ['studio', 'studio.enabled'],
      ['companyMap', 'cloud.company_map'],
    ])
    // Security, the searches, the attack tests, the incidents, the wikis, the kept answers, the pull requests, all work, the published pages, the shared chats, the link of a chat program, Studio and the company map are off by default, so their pages wait for the answer
    expect(SHELL_ROUTES.filter(r => r.flagOffByDefault).map(r => r.name)).toEqual(['security', 'searches', 'attackTests', 'incidents', 'wiki', 'dataAnswers', 'pullRequests', 'allWork', 'talk', 'published', 'sharedChats', 'ownComputers', 'connectChat', 'studio', 'companyMap'])
    for (const r of SHELL_ROUTES) if (r.flag) expect(FLAG_KEYS as readonly string[]).toContain(r.flag)
  })
})
