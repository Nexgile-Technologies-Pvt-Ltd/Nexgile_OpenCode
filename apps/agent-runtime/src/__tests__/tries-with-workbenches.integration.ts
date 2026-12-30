/**
 * Trying a draft whose agent works on a workbench (TOL-4): Studio hears the commands and their last lines while it works, a person allows a package from
 * Studio, and a connection that is not for tests gives no workbench. The running program with a made-up Studio and commands of this machine.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { packPackage } from '@nexgile/agent-spec/release'
import { loadOf, TryProgress, TryResult, type TryStep } from '@nexgile/agent-spec/studio-link'
import { dataTeam, isCounter } from '../../../../infra/dev/made-up-data-clerk.ts'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { DeliveryDesk, deliveryFilesWith, hasOwnBenches, MIRROR, uses } from './delivery-desk.ts'
import type { Says } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

describe.skipIf(!hasOwnBenches)('a try with a workbench', () => {
  let desk: DeliveryDesk
  let t: TestInstallation
  let studio: MadeUpStudio
  let server: ReturnType<MadeUpStudio['serve']>
  let program: Program

  beforeAll(async () => {
    desk = DeliveryDesk.open()
    studio = new MadeUpStudio(systemClock)
    server = studio.serve()
    const area = (id: string, test: string) => `  ${id}:
    name: ${id}
    timeZone: Europe/Berlin
    forTests: true
    features: [files, sealed_box, web, workbench]
    connections: { computers: { kind: web, settings: { sites: [files.example.test], programs: true, packages: { pypi: { address: "${MIRROR}" } } }${test} } }
    roles: { administrator: { people: [owner@acme.test] } }
`
    t = await createInstallation((text) => desk.settings()(text).replace('https://studio.example.com', `${server.url}\n  orders: [releases, try]`)
      .replace(/^models:$/m, `${area('try-out', ', test: true')}${area('half', '')}$&`)
      .replace(/^ {4}finance: (\{ main: .*)$/m, '$&\n    try-out: $1\n    half: $1'))
    program = await t.start({ fetch: desk.world.fetch, env: t.env, benches: desk.benches.keeper })
    studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
    expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => console.error(text) }, t.env)).toBe(0)
    await until('it is connected', () => studio.open === 1)
  })
  afterAll(async () => {
    await t?.drop()
    await server?.stop()
    await desk?.stop()
  })

  type Order = Extract<Parameters<MadeUpStudio['order']>[0], { do: 'try' }>
  const drafted = (): Uint8Array => {
    const packed = packPackage(deliveryFilesWith())
    if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
    return packed.archive
  }
  const archive = { path: ['archive'], name: 'delivery.zip', files: [{ name: 'north.csv', text: 'article,place,price\nA-1,North,12.50\n' }, { name: 'south.csv', text: 'article;place;price\nA-1;South;12.50\n' }] }
  const order = (more: Partial<Order> = {}): string => studio.order({ do: 'try', id: Bun.randomUUIDv7(), link: 11, area: 'try-out', start: { workflow: 'check-delivery' }, input: { number: 'T-1' }, files: [archive], ...more }, drafted())
  /** What Studio heard of the step, one after the other. */
  const heard = (id: string): TryStep[] => (studio.progress.get(id) ?? []).flatMap((said) => TryProgress.parse(said).steps).filter(({ key }) => key === 'repair')
  async function over(id: string): Promise<TryResult> {
    await until('the order is answered', () => studio.answers.has(id), 60_000)
    const answer = studio.answers.get(id)![0]!
    if ('failed' in answer) throw new Error(`${answer.failed}: ${answer.message}`)
    return TryResult.parse(answer.result)
  }

  test('Studio hears the commands, their last lines, how many there may be, the time at work and the files that go out', async () => {
    let isHeld = true
    desk.world.script = async (talk) => {
      while (isHeld && !isCounter(talk) && talk.answers.length === 2) await Bun.sleep(20)
      return dataTeam(talk) as Says
    }
    const id = order()
    await until('Studio sees two commands', () => heard(id).at(-1)?.workbench?.acts.length === 2, 30_000)
    const { workbench } = heard(id).at(-1)!
    expect(workbench).toMatchObject({ state: 'works', since: expect.any(String), commands: 2, most: 200, files: [] })
    expect(workbench!.acts.map(({ does, end, code }) => [does, end, code])).toEqual([['run', 'done', 0], ['run', 'done', 0]])
    expect(workbench!.acts[0]!.on).toContain('zipfile -e')
    expect(workbench!.acts[0]!.lines.at(-1)).toBe('2')
    isHeld = false
    const result = await over(id)
    expect(result).toMatchObject({ state: 'done', problem: null })
    expect((result.output as { value: { repaired: number } }).value.repaired).toBe(1)
    const last = heard(id).at(-1)!
    expect(last).toMatchObject({ kind: 'workbench', state: 'done', workbench: { state: 'over', since: null, files: [{ name: 'table.csv' }, { name: 'repair.py' }] } })
    expect(last.workbench!.workedMs).toBeGreaterThan(0)
    expect(desk.benches.count()).toBe(0)
  })

  test('a package that nobody named is asked for in Studio: a yes allows it, and a no tells the agent why', async () => {
    desk.world.script = (talk) => {
      if (isCounter(talk)) return dataTeam(talk) as Says
      return talk.answers.length === 0 ? uses('ask_for_package', { from: 'pypi', name: 'tabulate', why: 'The table looks better with it.' }) : (dataTeam({ ...talk, answers: talk.answers.slice(1) }) as Says)
    }
    const openAsk = (id: string) => heard(id).at(-1)?.asks.find(({ state }) => state === 'open')
    const [first, second] = [order(), order()]
    await until('both ask', () => openAsk(first) !== undefined && openAsk(second) !== undefined, 60_000)
    const ask = openAsk(first)!
    expect(ask).toMatchObject({ role: 'data-team', about: { kind: 'approval', action: 'workbench:repair', effect: 'final', amount: null } })
    expect(loadOf(ask)).toEqual({ from: 'pypi', name: 'tabulate', why: 'The table looks better with it.' })
    expect(heard(first).at(-1)!.workbench!.state).toBe('asks')
    studio.say(first, { do: 'decide', ask: ask.id, answer: 'yes', reason: null })
    studio.say(second, { do: 'decide', ask: openAsk(second)!.id, answer: 'no', reason: 'Not this one' })
    const [done, refused] = [await over(first), await over(second)]
    expect([done.state, refused.state]).toEqual(['done', 'done'])
    expect([heard(first), heard(second)].map((steps) => steps.at(-1)!.asks.map(({ state }) => state))).toEqual([['given'], ['refused']])
    // only the newest acts are told each time
    const ends = (id: string) => new Set(heard(id).flatMap(({ workbench }) => workbench?.acts ?? []).filter(({ does }) => does === 'ask_for_package').map(({ end }) => end))
    expect([ends(first), ends(second)]).toEqual([new Set(['asks', 'done']), new Set(['asks', 'refused'])])
  })

  test('a connection that is not for tests gives no workbench, and the try says why', async () => {
    desk.world.script = (talk) => dataTeam(talk) as Says
    const before = desk.world.heard.length
    const result = await over(order({ area: 'half' }))
    expect(result).toMatchObject({ state: 'failed', problem: { code: 'no_workbench', step: 'repair' } })
    expect(result.problem!.message).toContain('computers')
    expect(desk.world.heard).toHaveLength(before)
  })
})
