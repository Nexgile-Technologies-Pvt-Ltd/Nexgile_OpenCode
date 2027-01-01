/** CTL-7: which sources each person signs in to themselves, what waits for a sign-in, and what a restart leaves of it. */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunnerPersonSource, RunnerPersonSources, RunnerPersonSourceStates } from '@nexgile/platform-client/internal'
import type { LoadedSource } from '@nexgile/shared/sources'
import { OwnSignInRefusal, type OwnSignInWait } from '@nexgile/shared/sources/own-sign-ins'
import type { PersonSourcesConnection } from '../connection.ts'
import { PersonSources, WAIT_MS } from '../index.ts'

const MIA = '01a2ca17-0000-7000-8000-000000000001'
const EDDIE = '01a2ca17-0000-7000-8000-000000000002'
const TICKETS = '01a2ca17-0000-7000-8000-0000000000aa'
const DESK = '01a2ca17-0000-7000-8000-0000000000bb'
const source = (slug: string, url = `https://${slug}.test/mcp`): LoadedSource => ({
  config: { id: slug, slug, name: slug.toUpperCase(), enabled: true, provider: slug, type: 'mcp', mcp: { transport: 'http', url, authType: 'oauth' } },
  guide: null, folderPath: `/w/${slug}`, workspaceRootPath: '/w', workspaceId: 'w',
}) as LoadedSource
const chosen = (slug: string, id: string, more: Partial<RunnerPersonSource> = {}): RunnerPersonSource => ({ slug, id, kind: 'mcp', address: `https://${slug}.test/mcp`, name: slug, mode: 'own', unattended: false, isKey: false, ...more })
const answer = (version: string, ...sources: RunnerPersonSource[]): RunnerPersonSources => ({ version, sources, page: 'https://app.test/account?tab=connected-apps' })
const wait = (sessionId: string, person = MIA, sourceId = TICKETS): OwnSignInWait => ({ sessionId, person, sourceId })

const open: Array<() => void> = []
afterEach(() => { for (const close of open.splice(0)) close() })

function workspace(configDir = mkdtempSync(join(tmpdir(), 'person-sources-'))) {
  const w = {
    configDir,
    sources: [source('tickets'), source('desk')],
    rules: answer('1', chosen('tickets', TICKETS)) as RunnerPersonSources | 'off' | null,
    /** Who is signed in to what: another word for each sign-in. */
    signedIn: new Map<string, string>(),
    ended: new Set<string>(),
    isAway: false,
    clock: 1_000_000,
    reports: [] as string[][],
    asked: [] as string[],
    signedOut: [] as string[],
    shared: new Set(['tickets', 'desk']),
    call: (async () => new Response('yes')) as PersonSourcesConnection['call'],
    states: null as null | (() => RunnerPersonSourceStates),
  }
  const start = () => {
    const connection: PersonSourcesConnection = {
      report: async (sources) => { w.reports.push(sources.map(({ slug, address }) => `${slug} ${address}`)); return w.isAway ? null : w.rules },
      states: async (who, ids) => {
        w.asked.push(who.kind === 'person' ? who.id : who.name)
        if (w.isAway) return null
        if (w.states) return w.states()
        if (who.kind === 'work') return { person: null, states: [] }
        return { person: who.id, states: ids.map((id) => {
          const signIn = w.signedIn.get(`${who.id} ${id}`) ?? null
          return { id, state: signIn ? 'signed_in' : w.ended.has(`${who.id} ${id}`) ? 'ended' : 'needed', signIn }
        }) }
      },
      call: (...asked) => w.call(...asked),
    }
    const sources = new PersonSources({
      connection, configDir, isDevelopment: () => false, now: () => w.clock, timeScale: 0.001,
      sources: () => w.sources,
      signOutForAll: async ({ config }) => { if (!w.shared.delete(config.slug)) return false; w.signedOut.push(config.slug); return true },
    })
    const heard: string[] = []
    const changed: string[][] = []
    sources.onThere((what, how) => heard.push(`${what.sessionId} ${how}`))
    sources.onChanged((slugs) => changed.push([...slugs].sort()))
    open.push(() => sources.stop())
    return Object.assign(sources, { heard, changed })
  }
  open.push(() => rmSync(configDir, { recursive: true, force: true }))
  return Object.assign(w, { start })
}
const until = async (what: () => boolean) => { for (let i = 0; i < 400 && !what(); i++) await Bun.sleep(5); expect(what()).toBe(true) }
const modeOf = (sources: PersonSources, of: LoadedSource) => sources.ruleOf(of)?.mode ?? null

describe('which sources each person signs in to', () => {
  test('nothing is one before the platform said so', async () => {
    const w = workspace()
    const sources = w.start()
    expect(modeOf(sources, w.sources[0]!)).toBeNull()
    await sources.begin()
    expect(sources.ruleOf(w.sources[0]!)).toEqual({ id: TICKETS, slug: 'tickets', name: 'TICKETS', mode: 'own', isKey: false, address: 'https://tickets.test/mcp' })
    expect(modeOf(sources, w.sources[1]!)).toBeNull()
    expect(sources.pageOf(sources.ruleOf(w.sources[0]!)!)).toBe(`https://app.test/account?tab=connected-apps&source=${TICKETS}`)
    expect(w.reports).toEqual([['desk https://desk.test/mcp', 'tickets https://tickets.test/mcp']])
  })

  test('who asks now hears of a choice before the next heartbeat, and nobody is asked while it is switched off', async () => {
    const w = workspace()
    w.rules = answer('1')
    const sources = w.start()
    await sources.hearNow() // nothing was heard yet: the heartbeat says whether it is on
    expect(w.reports).toHaveLength(0)
    await sources.begin()
    expect(modeOf(sources, w.sources[0]!)).toBeNull()
    w.rules = answer('2', chosen('tickets', TICKETS))
    await sources.hearNow()
    expect([modeOf(sources, w.sources[0]!), sources.changed]).toEqual(['own', [['tickets']]])
    w.isAway = true
    await sources.hearNow() // what held goes on
    expect(modeOf(sources, w.sources[0]!)).toBe('own')
    w.isAway = false
    w.rules = 'off'
    await sources.hearNow()
    const asked = w.reports.length
    await sources.hearNow()
    expect([modeOf(sources, w.sources[0]!), w.reports.length]).toEqual([null, asked])
  })

  test('a source that points elsewhere is another one, and one with another name at the same address is the same', async () => {
    const w = workspace()
    const sources = w.start()
    await sources.begin()
    expect(modeOf(sources, source('tickets', 'https://tickets.test/mcp/'))).toBe('own')
    expect(sources.ruleOf(source('renamed', 'https://TICKETS.test/mcp'))).toMatchObject({ id: TICKETS, slug: 'renamed', name: 'RENAMED' })
    for (const url of ['https://tickets.test/other', 'https://tickets.test.elsewhere.test/mcp', 'http://tickets.test/mcp']) expect(modeOf(sources, source('tickets', url))).toBeNull()
  })

  test('the platform is asked again when it says so, or when a source changed, and not otherwise', async () => {
    const w = workspace()
    const sources = w.start()
    await sources.begin()
    await sources.onHeartbeat('1')
    expect(w.reports).toHaveLength(1)
    w.rules = answer('2', chosen('tickets', TICKETS, { mode: 'both' }), chosen('desk', DESK))
    await sources.onHeartbeat('2')
    expect([w.reports.length, modeOf(sources, w.sources[0]!), modeOf(sources, w.sources[1]!), sources.changed]).toEqual([2, 'both', 'own', [['tickets'], ['desk', 'tickets']]])
    // the same with another word for it: nobody has to connect anew
    w.rules = { ...w.rules, version: '3' }
    await sources.onHeartbeat('3')
    expect(sources.changed).toHaveLength(2)
    w.sources = [...w.sources, source('new')]
    for (let i = 0; i < 5; i++) sources.sourcesChanged()
    await until(() => w.reports.length === 4)
    expect(w.reports[3]).toContain('new https://new.test/mcp')
    // a change that says nothing new to the platform
    w.sources = [...w.sources]
    sources.sourcesChanged()
    await Bun.sleep(400)
    expect(w.reports).toHaveLength(4)
  })

  test('two questions at once are one, and the second hears what is newest', async () => {
    const w = workspace()
    const sources = w.start()
    await Promise.all([sources.begin(), sources.begin(), sources.begin()])
    expect(w.reports).toHaveLength(2)
  })

  test('switched off, by the answer or by the heartbeat: everything is as it was, and a source that changes is not told', async () => {
    for (const off of ['answer', 'heartbeat']) {
      const w = workspace()
      const sources = w.start()
      await sources.begin()
      if (off === 'answer') w.rules = 'off'
      await sources.onHeartbeat(off === 'answer' ? '2' : undefined)
      expect([modeOf(sources, w.sources[0]!), sources.changed.at(-1)]).toEqual([null, ['tickets']])
      const asked = w.reports.length
      sources.sourcesChanged()
      await Bun.sleep(350)
      expect(w.reports).toHaveLength(asked)
      expect(sources.changed).toHaveLength(2)
    }
  })

  test('without a sign-in of the workspace where each has their own; with it where it may still read', async () => {
    const w = workspace()
    w.rules = answer('1', chosen('tickets', TICKETS), chosen('desk', DESK, { mode: 'both' }))
    const sources = w.start()
    await sources.begin()
    await until(() => w.signedOut.length === 1)
    expect([w.signedOut, [...w.shared]]).toEqual([['tickets'], ['desk']])
    // somebody put one back: the next heartbeat takes it out
    w.shared.add('tickets')
    w.rules = { ...w.rules, version: '2' }
    await sources.onHeartbeat('2')
    await until(() => w.signedOut.length === 2)
  })
})

describe('when the platform is away', () => {
  test('a runner that starts goes on with what held last', async () => {
    const w = workspace()
    await w.start().begin()
    w.isAway = true
    const again = w.start()
    expect(modeOf(again, w.sources[0]!)).toBe('own')
    await again.begin()
    expect(modeOf(again, w.sources[0]!)).toBe('own')
    w.isAway = false
    await again.onHeartbeat('1')
    expect(w.reports).toHaveLength(3)
  })

  test('a file that is broken is no reason not to start', async () => {
    const w = workspace()
    for (const broken of ['', '{', '{"rules":{"version":1},"waits":[]}', 'null']) {
      writeFileSync(join(w.configDir, 'person-sources.json'), broken)
      const sources = w.start()
      expect(modeOf(sources, w.sources[0]!)).toBeNull()
      await sources.begin()
      expect(modeOf(sources, w.sources[0]!)).toBe('own')
    }
  })

  test('nobody is told that they are signed out', async () => {
    const w = workspace()
    const sources = w.start()
    await sources.begin()
    w.isAway = true
    expect((await sources.signInsOf({ kind: 'person', id: MIA }, [sources.ruleOf(w.sources[0]!)!])).size).toBe(0)
  })
})

describe('who is signed in', () => {
  test('one person is never another, and one who is there is not asked for again in the same moment', async () => {
    const w = workspace()
    const sources = w.start()
    await sources.begin()
    const rule = sources.ruleOf(w.sources[0]!)!
    const of = async (id: string) => (await sources.signInsOf({ kind: 'person', id }, [rule])).get(TICKETS)
    w.signedIn.set(`${MIA} ${TICKETS}`, 'first')
    w.ended.add(`${EDDIE} ${TICKETS}`)
    expect([await of(MIA), await of(EDDIE), await of(MIA), await of(EDDIE)]).toEqual([{ state: 'signed_in', person: MIA, signIn: 'first' }, { state: 'ended', person: EDDIE }, { state: 'signed_in', person: MIA, signIn: 'first' }, { state: 'ended', person: EDDIE }])
    expect(w.asked).toEqual([MIA, EDDIE, EDDIE])
    w.signedIn.set(`${MIA} ${TICKETS}`, 'second')
    w.clock += 3_001
    expect(await of(MIA)).toMatchObject({ signIn: 'second' })
  })

  test('work that nobody waits for has nobody, unless the platform names somebody', async () => {
    const w = workspace()
    const sources = w.start()
    await sources.begin()
    const rule = sources.ruleOf(w.sources[0]!)!
    const run = async () => (await sources.signInsOf({ kind: 'work', name: 'run:1' }, [rule])).get(TICKETS)
    expect(await run()).toEqual({ state: 'nobody' })
    w.states = () => ({ person: MIA, states: [] })
    expect(await run()).toEqual({ state: 'nobody' })
    w.states = () => ({ person: MIA, states: [{ id: TICKETS, state: 'needed', signIn: null }] })
    expect(await run()).toEqual({ state: 'needed', person: MIA })
  })

  test('a call that finds nobody signed in says who it is', async () => {
    const w = workspace()
    const sources = w.start()
    await sources.begin()
    const rule = sources.ruleOf(w.sources[0]!)!
    w.call = async () => { throw new OwnSignInRefusal('sign_in_ended', 'over') }
    const call = { method: 'GET', path: '', headers: {} }
    expect(await sources.call({ kind: 'person', id: MIA }, rule, call).catch((error) => error)).toMatchObject({ why: 'sign_in_ended', person: MIA })
    expect(await sources.call({ kind: 'work', name: 'run:1' }, rule, call).catch((error) => error)).toMatchObject({ why: 'nobody' })
    w.states = () => ({ person: EDDIE, states: [] })
    expect(await sources.call({ kind: 'work', name: 'run:1' }, rule, call).catch((error) => error)).toMatchObject({ why: 'sign_in_ended', person: EDDIE })
    w.call = async () => { throw new OwnSignInRefusal('changed', 'another choice') }
    const asked = w.reports.length
    expect(await sources.call({ kind: 'person', id: MIA }, rule, call).catch((error) => error)).toMatchObject({ why: 'changed' })
    await until(() => w.reports.length === asked + 1)
  })
})

describe('what waits for a sign-in', () => {
  test('is told as soon as they are signed in, only to who waits for that person and that source, and until it went on', async () => {
    const w = workspace()
    w.rules = answer('1', chosen('tickets', TICKETS), chosen('desk', DESK))
    const sources = w.start()
    await sources.begin()
    sources.start()
    sources.waitFor(wait('mias'))
    sources.waitFor(wait('eddies', EDDIE))
    sources.waitFor(wait('mias at the desk', MIA, DESK))
    await until(() => w.asked.length > 4)
    expect(sources.heard).toEqual([])
    w.signedIn.set(`${MIA} ${TICKETS}`, 'first')
    await until(() => sources.heard.length > 2)
    expect(new Set(sources.heard)).toEqual(new Set(['mias signed_in']))
    sources.stopWaiting('mias', wait('mias'))
    const before = sources.heard.length
    await Bun.sleep(150)
    expect(sources.heard.length).toBeLessThanOrEqual(before + 1)
  })

  test('goes on after a restart, also when they signed in meanwhile, and not before the chats are there', async () => {
    const w = workspace()
    const first = w.start()
    await first.begin()
    first.start()
    first.waitFor(wait('chat'))
    first.stop()
    w.signedIn.set(`${MIA} ${TICKETS}`, 'first')
    const next = w.start()
    await next.begin()
    await Bun.sleep(100)
    expect(next.heard).toEqual([])
    next.start()
    await until(() => next.heard.length > 0)
    expect(next.heard[0]).toBe('chat signed_in')
    next.stopWaiting('chat')
    next.stop()
    expect(JSON.parse(readFileSync(join(w.configDir, 'person-sources.json'), 'utf8')).waits).toEqual([])
  })

  test('hears that nobody signs in there any more, also when it was switched off while the runner was away', async () => {
    const w = workspace()
    const sources = w.start()
    await sources.begin()
    sources.start()
    sources.waitFor(wait('chat'))
    w.rules = answer('2')
    await sources.onHeartbeat('2')
    expect(sources.heard).toEqual(['chat over'])
    sources.stop()
    w.rules = 'off'
    const next = w.start()
    await next.begin()
    next.start()
    await until(() => next.heard.length > 0)
    expect(next.heard[0]).toBe('chat over')
  })

  test('waits on while the platform is away, and not longer than a week', async () => {
    const w = workspace()
    const sources = w.start()
    await sources.begin()
    sources.start()
    sources.waitFor(wait('chat'))
    w.isAway = true
    await until(() => w.asked.length > 3)
    expect(sources.heard).toEqual([])
    w.clock += WAIT_MS + 1
    w.isAway = false
    w.signedIn.set(`${MIA} ${TICKETS}`, 'too late')
    sources.lookNow()
    await Bun.sleep(100)
    expect(sources.heard).toEqual([])
    expect(JSON.parse(readFileSync(join(w.configDir, 'person-sources.json'), 'utf8')).waits).toEqual([])
  })

  test('keeps no secret: only who, which source and which chat', async () => {
    const w = workspace()
    const sources = w.start()
    await sources.begin()
    sources.start()
    w.signedIn.set(`${MIA} ${TICKETS}`, 'the-sign-in')
    sources.waitFor(wait('chat'))
    await until(() => sources.heard.length > 0)
    const kept = readFileSync(join(w.configDir, 'person-sources.json'), 'utf8')
    expect(JSON.parse(kept).waits).toEqual([{ ...wait('chat'), since: w.clock }])
    expect(kept).not.toContain('the-sign-in')
  })
})
