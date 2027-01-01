/** Which parts an area has at a moment, what they need, and what works in the background with them (RDY-1). The rest is in new-parts.integration.ts. */
import { AREA_PARTS, partsOver, partsUnder } from '@nexgile/agent-spec/parts'
import type { ServiceState } from '@nexgile/agent-runtime/contracts'
import { whyNotAcross } from '@nexgile/agent-runtime/connectors'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import { describe, expect, test } from 'bun:test'
import { AREA_FEATURES, type AreaFeature } from '../features.ts'
import type { Log } from '../log.ts'
import { needsNow } from '../new-parts/needs.ts'
import { partsNow, withOwnParts } from '../new-parts/now.ts'
import { sayStopping, stopCode, type StopKind } from '../new-parts/stops.ts'
import { AfterParts, onParts, workWhereOn } from '../new-parts/where-on.ts'
import { until } from './test-runs.ts'

const none: ReadonlySet<string> = new Set()
const settingsWith = (...features: AreaFeature[]) => ({ areas: [{ id: 'finance', features }, { id: 'legal', features: ['web' as const] as AreaFeature[] }] })
/** What hears when a setting of an area changed, and how a test says so. */
function changes() {
  const all = new Set<(change: { areaId: string; names: string[] }) => void>()
  const areaSettings = { onChange: (hear: never) => (all.add(hear), () => void all.delete(hear)) } as unknown as Parameters<typeof onParts>[0]
  return { areaSettings, all, tell: (areaId: string, ...names: string[]) => all.forEach((hear) => hear({ areaId, names })) }
}
const logOf = (warned: unknown[]): Log => ({ info: () => {}, error: () => {}, warn: (event: string, more: unknown) => void warned.push([event, more]) }) as unknown as Log

describe('the parts of an area now', () => {
  test('those of the settings file stay, whatever the page says, and those of the page come and go in the same list', () => {
    const given = settingsWith('chat', 'web')
    const settings = withOwnParts(given)
    const now = partsNow(settings)
    const list = settings.areas[0]!.features
    now.take('finance', { files: true, web: false }, new Set(['files', 'web']))
    expect(list).toEqual(['chat', 'files', 'web'])
    expect(now.inFile('finance')).toEqual(['chat', 'web'])
    now.take('finance', { files: false }, new Set(['files', 'web']))
    expect(list).toEqual(['chat', 'web'])
    // the list that the caller had, and the other area, are as they were
    expect([given.areas[0]!.features, settings.areas[1]!.features]).toEqual([['chat', 'web'], ['web']])
    // an area that is not there any more
    now.take('gone', { files: true }, none)
    expect(now.inFile('gone')).toEqual([])
  })

  test('one that stands on another goes off and on with it, over more than one step, and "rests" meanwhile', () => {
    const settings = settingsWith()
    const now = partsNow(settings)
    const list = settings.areas[0]!.features
    const all = new Set(['chat', 'channels', 'knowledge', 'knowledge_facts'])
    now.take('finance', { channels: true }, new Set(['channels']))
    expect([list, now.rests('finance', 'channels')]).toEqual([[], true])
    now.take('finance', { channels: true, chat: true, knowledge: true, knowledge_facts: true }, all)
    expect(list).toEqual(['channels', 'chat', 'knowledge', 'knowledge_facts'])
    now.take('finance', { channels: true, chat: true, knowledge: false, knowledge_facts: true }, all)
    expect(list).toEqual(['channels', 'chat'])
    expect((['knowledge', 'knowledge_facts', 'chat', 'web'] as const).map((name) => now.rests('finance', name))).toEqual([true, true, false, false])
    now.take('finance', { channels: true, chat: true, knowledge: true, knowledge_facts: true }, all)
    expect(list).toEqual(['channels', 'chat', 'knowledge', 'knowledge_facts'])
    expect(now.rests('nowhere', 'chat')).toBe(false)
  })

  test('each of the 31 parts goes on alone when those under it are on, and takes with it those that stand on it', () => {
    for (const name of AREA_FEATURES) {
      const settings = settingsWith()
      const now = partsNow(settings)
      const list = settings.areas[0]!.features
      now.take('finance', { [name]: true }, none)
      expect([name, list]).toEqual([name, partsUnder(name).length === 0 ? [name] : []])
      const everything = Object.fromEntries(AREA_FEATURES.map((one) => [one, true]))
      now.take('finance', everything, none)
      expect(list).toEqual([...AREA_FEATURES].sort())
      now.take('finance', { ...everything, [name]: false }, none)
      expect([name, AREA_FEATURES.filter((one) => !list.includes(one))]).toEqual([name, AREA_FEATURES.filter((one) => one === name || partsOver(name).includes(one))])
    }
  })
})

describe('what works in the background', () => {
  test('begins with its part in each area, ends with it, and nothing of it outlives the program', async () => {
    const { areaSettings, all, tell } = changes()
    const on = new Set(['finance'])
    const working: string[] = []
    const ended: string[] = []
    const part = workWhereOn({
      areas: [{ id: 'finance' }, { id: 'legal' }], isOn: (area) => on.has(area), areaSettings,
      work: async (area, signal) => {
        working.push(area)
        await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }))
        await Bun.sleep(5)
        ended.push(area)
      },
    })
    part.start()
    expect(working).toEqual(['finance'])
    on.add('legal')
    // another setting changed: nobody looks
    tell('legal', 'budgets.day')
    expect(working).toEqual(['finance'])
    tell('legal', 'budgets.day', 'parts.watch')
    tell('legal', 'parts.web')
    expect(working).toEqual(['finance', 'legal'])
    on.delete('finance')
    tell('finance', 'parts.watch')
    // on again before the old one has ended: a new one begins, and the old one ends all the same
    on.add('finance')
    tell('finance', 'parts.watch')
    expect(working).toEqual(['finance', 'legal', 'finance'])
    await part.stop()
    expect([ended.toSorted(), all.size]).toEqual([['finance', 'finance', 'legal'], 0])
    on.delete('legal')
    tell('legal', 'parts.watch')
    expect(working).toHaveLength(3)
  })

  test('what the database has to know is done again until it worked, and only the newest of what waits', async () => {
    const clock = new ManualClock()
    const warned: unknown[] = []
    const ending = new AbortController()
    const after = new AfterParts({ clock, log: logOf(warned), signal: ending.signal })
    const done: string[] = []
    let isAway = true
    const write = (words: string) => async () => {
      if (isAway) throw new Error('the database is away')
      done.push(words)
    }
    after.do('channels', write('first'))
    after.do('tries', async () => void done.push('of another name'))
    await until('it failed', () => warned.length === 1)
    after.do('channels', write('second'))
    after.do('channels', write('third'))
    expect(done).toEqual(['of another name'])
    isAway = false
    await until('it was done', async () => (await clock.advance(5_000), done.length === 2))
    await after.idle()
    expect(done).toEqual(['of another name', 'third'])
    // the log says what, and never the text of an error
    expect(warned).toEqual([['part_not_followed', expect.objectContaining({ what: 'channels' })]])
    expect(JSON.stringify(warned)).not.toContain('is away')
    // the program ends while it waits for the next time
    isAway = true
    after.do('channels', write('never'))
    await until('it failed again', () => warned.length === 2)
    ending.abort()
    await after.idle()
    expect(done).toHaveLength(2)
  })
})

describe('what a part needs', () => {
  const READY: ServiceState = { way: 'gvisor', why: null, browser: { way: null, why: 'This machine has no way to seal a browser.' }, computers: null, workbenches: null } as unknown as ServiceState
  const ask = (parts: AreaFeature[], { boxes = null, models = {}, services = {}, closed = null, outside }: { boxes?: ServiceState | null | 'none'; models?: object; services?: object; closed?: string | null; outside?: 'connected' | 'possible' | null } = {}) => {
    let asked = 0
    const needs = needsNow({
      settings: { boxes: boxes === 'none' ? null : {}, mail: null, office: null, studio: null, ...services } as never,
      areaSettings: () => ({ of: () => models }) as never,
      boxes: async () => (asked++, boxes === 'none' ? null : boxes),
      closed: async () => closed,
      ...(outside !== undefined && { outside: () => outside }),
    })
    return needs('finance', parts).then((found) => ({ found, asked }))
  }

  test('one question to the service of the boxes for all of them, and its own words when something is missing', async () => {
    const { found, asked } = await ask([...AREA_FEATURES], { boxes: READY })
    expect(asked).toBe(1)
    const boxNeeds = [...found].flatMap(([, needs]) => needs).filter(({ kind }) => kind.endsWith('box'))
    expect(new Set(boxNeeds.map(({ kind, isThere, why }) => `${kind} ${isThere} ${why}`))).toEqual(new Set([
      'box true null', 'browser_box false This machine has no way to seal a browser.', 'computer_box false The service of the sealed boxes makes none of this kind.', 'workbench_box false The service of the sealed boxes makes none of this kind.',
    ].filter((line) => boxNeeds.some(({ kind }) => line.startsWith(`${kind} `)))))
    expect((await ask(['sealed_box'], { boxes: null })).found.get('sealed_box')![0]).toMatchObject({ isThere: false, why: 'The service of the sealed boxes does not answer.' })
    // the installation has none: it is not asked, and the page says where one is set up
    const without = await ask(['sealed_box'], { boxes: 'none' })
    expect([without.asked, without.found.get('sealed_box')![0]]).toEqual([0, expect.objectContaining({ isThere: false, why: null })])
    expect((await ask(['chat'], { boxes: READY })).asked).toBe(0)
  })

  test('an account at another company does the work of a box: it can be connected after the part is on, unless somebody forbids it', async () => {
    const boxNeed = async (options: Parameters<typeof ask>[1]) => (await ask(['sealed_box'], options)).found.get('sealed_box')![0]
    expect(await boxNeed({ boxes: 'none', outside: null })).toMatchObject({ must: true, isThere: false })
    expect(await boxNeed({ boxes: 'none', outside: 'possible' })).toMatchObject({ must: false, isThere: false, why: null })
    expect(await boxNeed({ boxes: null, outside: 'possible' })).toMatchObject({ must: false, isThere: false, why: 'The service of the sealed boxes does not answer.' })
    expect(await boxNeed({ boxes: 'none', outside: 'connected' })).toMatchObject({ isThere: true })
    expect(await boxNeed({ boxes: READY, outside: 'possible' })).toMatchObject({ must: true, isThere: true })
    // a shell runs in the own network alone
    expect((await ask(['workbench'], { boxes: 'none', outside: 'connected' })).found.get('workbench')![0]).toMatchObject({ must: true, isThere: false })
  })

  test('a machine on which the closed process does not start cannot have questions across sources, and the page says why', async () => {
    const why = 'The program that puts the parts of several sources together does not start on this machine.'
    expect((await ask(['across'])).found.get('across')).toEqual([{ kind: 'closed_process', must: true, roles: [], isThere: true, why: null }])
    expect((await ask(['across'], { closed: why })).found.get('across')).toEqual([{ kind: 'closed_process', must: true, roles: [], isThere: false, why }])
    // on this one it does, and then nobody asks it again
    expect(await whyNotAcross()).toBeNull()
    const began = performance.now()
    expect([await whyNotAcross(), performance.now() - began < 20]).toEqual([null, true])
  })

  test('one of the roles of a model is enough', async () => {
    const need = AREA_FEATURES.flatMap((name) => ('needs' in AREA_PARTS[name] ? (AREA_PARTS[name].needs as unknown as Array<{ kind: string; roles: string[] }>).filter(({ kind, roles }) => kind === 'model' && roles.length > 0).map(({ roles }) => ({ name, roles })) : []))[0]!
    expect((await ask([need.name])).found.get(need.name)!.find(({ kind }) => kind === 'model')!.isThere).toBe(false)
    expect((await ask([need.name], { models: { [need.roles.at(-1)!]: 'a model' } })).found.get(need.name)!.find(({ kind }) => kind === 'model')!.isThere).toBe(true)
  })
})

test('what stands still has words for one and for many, and a code that a person sends back', () => {
  expect(sayStopping({ what: 'conversations', count: 1, names: [] })).toBe('1 conversation is open.')
  expect(sayStopping({ what: 'conversations', count: 2, names: [] })).toBe('2 conversations are open.')
  expect(sayStopping({ what: 'releases', count: 7, names: ['a', 'b', 'c', 'd', 'e'] })).toBe('7 packages use it (a, b, c, d, e, …).')
  expect(sayStopping({ what: 'settings', count: 1, names: ['budgets.day'] })).toBe('1 setting of the Console holds only with it (budgets.day).')
  expect((['parts', 'tasksOfOthers', 'basesWithFacts', 'memoryServices'] satisfies StopKind[]).map((what) => stopCode({ what }))).toEqual(['stops_parts', 'stops_tasks_of_others', 'stops_bases_with_facts', 'stops_memory_services'])
})
