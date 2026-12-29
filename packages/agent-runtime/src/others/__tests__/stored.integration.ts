/** Runs that use a flow of another package, with the real store, record and engine: which release each run took, and what a stop of the program changes. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { fixtureWith, flow } from '../../interpreter/__tests__/made-up.ts'
import type { RunStart } from '../../interpreter/index.ts'
import { innerRunId } from '../../runs/index.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import { addRunReleases, deleteRelease, getRelease, getRun, listPackagesUsing, listReleasesToUse, listRunReleases, setReleaseState } from '../../store/index.ts'
import { MemoryGateway } from '../../testing/index.ts'

const CHECK = `id: check
title: Check
time_zone: Europe/Berlin
case: { key: "\${input.customerId}" }
open_to: [refund]
triggers: []
input: { type: object, properties: { customerId: { type: string, maxLength: 40 } }, required: [customerId] }
steps:
  - { id: ask, title: Ask, kind: ask, to: "role:finance-lead", question: "May they?", form: [{ id: may, label: "May they?", kind: choice, required: true, options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] }], deadline: 2d }
output: { may: "\${steps.ask.output.may}" }
deadline: 5d
`
const creditCheck = (version: string): AgentPackage => fixtureWith('credit-check', { 'agent-package.yaml': (text) => `${text.replace('3.2.0', version)}\n`, 'workflows/check.yaml': CHECK })
const step = (id: string, more = '') => `- { id: ${id}, title: Check, kind: workflow, package: credit-check, release: ^3.2, workflow: check, expects: { input: { type: object, properties: { customerId: { type: string, maxLength: 40 } }, required: [customerId] }, output: { type: object, properties: { may: { type: string } }, required: [may] } }, with: { customerId: "C-1" }${more} }`
const once = flow(step('check'), 'output: { may: "${steps.check.output.may}" }')

let world: RunsWorld
beforeAll(async () => {
  world = await RunsWorld.open()
  world.outside.gateway = new MemoryGateway({})
})
afterAll(() => world?.drop())

const says = async (runId: string, may = 'yes'): Promise<void> => {
  const { questionId } = await world.question(runId)
  await world.questions.answer({ areaId: 'finance', questionId, person: 'lea', answer: { may } })
}
const inArea = <T>(work: Parameters<typeof world.t.store.inArea<T>>[1]): Promise<T> => world.t.store.inArea('finance', work)

describe('the release of the other package', () => {
  test('there is none yet: the run says so at the step, and in its record', async () => {
    const run = await world.start(once)
    expect(await world.over(run)).toMatchObject({ result: 'failed', problem: { code: 'other_missing', message: 'No release of "credit-check" is active in this area.' } })
    expect(await inArea((tx) => listRunReleases(tx, run))).toEqual([{ package: 'credit-check', range: '^3.2', release: null, problem: 'No release of "credit-check" is active in this area.' }])
  })

  test('is chosen once: also after another one became active, and after stops of the program', async () => {
    const first = await world.install(creditCheck('3.2.0'))
    const twice = flow(`${step('check')}\n${step('again', ', after: [check]')}`, 'output: { may: "${steps.again.output.may}" }')
    const run = await world.start(twice)
    const inner = innerRunId(run, 'check')
    await world.question(inner)
    expect(await world.row(inner)).toMatchObject({ package: 'credit-check', releaseId: first, workflow: 'check', parentRunId: run, startedBy: { kind: 'workflow', id: 'flow' } })
    const second = await world.install(creditCheck('3.3.0'))
    expect(await inArea((tx) => listPackagesUsing(tx, first))).toEqual([{ package: 'refunds', openRuns: 1 }])
    await world.restart()
    await says(inner)
    await says(innerRunId(run, 'again'), 'no')
    expect(await world.over(run)).toMatchObject({ result: 'done', output: { may: 'no' } })
    expect((await world.row(innerRunId(run, 'again'))).releaseId).toBe(first)
    expect((await world.events(run, 'run.started'))[0]).toMatchObject({ uses: [{ package: 'credit-check', range: '^3.2', version: '3.2.0' }] })
    expect((await world.events(inner, 'run.started'))[0]).toMatchObject({ startedBy: { kind: 'workflow', id: 'flow', package: 'refund' } })
    // a new run takes the new one
    const next = await world.start(once)
    await says(innerRunId(next, 'check'))
    await world.over(next)
    expect((await world.row(innerRunId(next, 'check'))).releaseId).toBe(second)
    // nobody deletes a release that a run has chosen, also when that run is over
    expect(await inArea((tx) => deleteRelease(tx, first))).toBe(false)
  })

  test('after a new major release, the one of before is taken as long as it is not retired', async () => {
    await world.install(creditCheck('4.0.0'))
    expect((await inArea((tx) => listReleasesToUse(tx, ['credit-check']))).map(({ version, isActive }) => [version, isActive])).toEqual([['4.0.0', true], ['3.3.0', false], ['3.2.0', false]])
    // one that never was active is none that somebody has allowed
    await world.install(creditCheck('3.9.0'), { isActive: false })
    const run = await world.start(once)
    await says(innerRunId(run, 'check'))
    await world.over(run)
    expect((await inArea((tx) => listRunReleases(tx, run)))[0]!.release!.version).toBe('3.3.0')
    for (const id of ['finance-credit-check-3.3.0', 'finance-credit-check-3.2.0']) await inArea((tx) => setReleaseState(tx, id, 'retired', 'Old.'))
    expect(await world.over(await world.start(once))).toMatchObject({ result: 'failed', problem: { code: 'other_missing', message: 'This area has no release of "credit-check" that "^3.2" takes. The active one is 4.0.0.' } })
  })

  test('a run goes on with one that was retired in the middle, and not with one whose key nobody trusts any more', async () => {
    await world.activate(await world.install(creditCheck('3.4.0')))
    const slow = flow(`- { id: rest, title: Rest, kind: wait, for: 1h }\n${step('check', ', after: [rest]')}`)
    const run = await world.start(slow)
    const waits = async (): Promise<void> => world.until(async () => (await world.states(run)).rest === 'waiting')
    await waits()
    await inArea((tx) => setReleaseState(tx, 'finance-credit-check-3.4.0', 'retired', 'Old.'))
    await world.forward(3_600_001)
    await says(innerRunId(run, 'check'))
    expect(await world.over(run)).toMatchObject({ result: 'done' })

    await world.activate(await world.install(creditCheck('3.5.0')))
    const next = await world.start(slow)
    await world.until(async () => (await world.states(next)).rest === 'waiting')
    await inArea((tx) => setReleaseState(tx, 'finance-credit-check-3.5.0', 'revoked', 'The key was revoked.'))
    await world.forward(3_600_001)
    expect(await world.over(next)).toMatchObject({ result: 'failed', problem: { code: 'other_missing', message: 'Nobody trusts the key any more that signed credit-check 3.5.0.' } })
    expect(await inArea((tx) => getRun(tx, innerRunId(next, 'check')))).toBeNull()
  })
})

describe('what stands', () => {
  test('a run that begins once more has what it took, and a repeat of it takes the same, as long as people may use that', async () => {
    const [one, two] = [await world.install(creditCheck('3.6.0')), await world.install(creditCheck('3.7.0'), { isActive: false })]
    const run = await world.start(once)
    await says(innerRunId(run, 'check'))
    await world.over(run)
    await world.activate(two)
    const digestOf = async (id: string): Promise<string> => (await inArea((tx) => getRelease(tx, id)))!.digest
    const [own, elsewhere] = [await digestOf((await world.row(run)).releaseId), await digestOf(one)]
    const takes = async (runId: string, repeats?: string, releaseDigest = own): Promise<string | undefined> => {
      const begun = { scope: { areaId: 'finance', runId, releaseDigest, caseId: 'any' }, workflow: 'flow', ...(repeats !== undefined && { repeats: { runId: repeats } }) } as unknown as RunStart
      return (await world.services.others!.choose(begun))?.uses[0]!.release?.version
    }
    expect([await takes(run), await takes('new'), await takes('new', run)]).toEqual(['3.6.0', '3.7.0', '3.6.0'])
    // whatever a second beginning would say, the first one counts
    await inArea((tx) => addRunReleases(tx, run, [{ package: 'credit-check', range: '^3.2', release: { id: two, digest: 'd', version: '3.7.0' }, problem: null }]))
    expect((await inArea((tx) => listRunReleases(tx, run))).map(({ release }) => release!.version)).toEqual(['3.6.0'])
    // the package that repeats has another release itself, and may expect something else
    const next = await world.install(flow(step('check'), 'output: { it: "${steps.check.output.may}" }'))
    expect([await takes('new', run, await digestOf(next)), elsewhere === own]).toEqual(['3.7.0', false])
    await inArea((tx) => setReleaseState(tx, one, 'retired', 'Old.'))
    expect([await takes(run), await takes('new', run)]).toEqual(['3.6.0', '3.7.0'])
  })

  test('a draft that somebody tries is none that others can take', async () => {
    const names = async () => (await inArea((tx) => listReleasesToUse(tx, ['credit-check']))).map(({ version }) => version)
    expect(await names()).toEqual(['3.7.0', '4.0.0'])
    await world.sql`update releases set is_draft = true where area_id = 'finance' and id = 'finance-credit-check-3.7.0'`
    expect(await names()).toEqual(['4.0.0'])
  })

  test('nothing begins for a run that is over', async () => {
    const run = await world.start(flow('- { id: rest, title: Rest, kind: wait, for: 1h }'))
    await world.cancel(run)
    const parent = { scope: { areaId: 'finance', runId: run, caseId: (await world.row(run)).caseId, releaseDigest: 'any' }, workflow: 'flow', level: 1 } as unknown as RunStart
    await expect(world.inner.start({ parent, key: 'late', workflow: 'flow', input: {}, rests: { input: [], because: [] }, subject: null })).rejects.toThrow('The run that starts another one is over')
  })
})

describe('somebody stops something while the other flow waits for a person', () => {
  const twice = flow(`${step('check')}\n${step('again', ', after: [check]')}`, 'output: { may: "${steps.again.output.may}" }')
  const otto = { kind: 'person', id: 'otto' } as const
  type Stopped = { covers: 'area' | 'workflow' | 'run'; id: string | null }
  type Place = [what: string, of: (run: string) => Stopped]
  const area: Place = ['the area', () => ({ covers: 'area', id: null })]
  const theFlow: Place = ['the flow that calls', () => ({ covers: 'workflow', id: 'flow' })]
  const theRun: Place = ['the run that calls', (run) => ({ covers: 'run', id: run })]
  const stop = async (stopped: Stopped, form: 'pause' | 'end'): Promise<string> => {
    const set = await world.switches.set('finance', { ...stopped, form, reason: 'Look first.' }, otto)
    if (set.kind !== 'set') throw new Error(set.message)
    return set.stop.stopId
  }
  const asked = async (): Promise<{ run: string; inner: string }> => {
    const run = await world.start(twice)
    const inner = innerRunId(run, 'check')
    await world.question(inner)
    return { run, inner }
  }
  beforeAll(async () => {
    await world.activate(await world.install(creditCheck('3.9.0')))
  })

  for (const [what, stopped] of [area, theFlow, theRun]) {
    test(`a pause of ${what}: the person can answer, nothing new begins, and it goes on when the pause is over`, async () => {
      const { run, inner } = await asked()
      const stopId = await stop(stopped(run), 'pause')
      await says(inner)
      await world.until(async () => (await world.keeper.round(), (await world.row(run)).state === 'paused'), 'the pause')
      expect(await inArea((tx) => getRun(tx, innerRunId(run, 'again')))).toBeNull()
      expect(await world.switches.lift('finance', stopId, 'All is well.', otto)).toBe('lifted')
      const next = innerRunId(run, 'again')
      await world.until(async () => (await world.keeper.round(), (await inArea((tx) => getRun(tx, next))) !== null), 'the second call')
      await says(next, 'no')
      expect(await world.over(run)).toMatchObject({ result: 'done', output: { may: 'no' } })
    })
  }

  for (const [what, stopped] of [theFlow, theRun]) {
    test(`an end of ${what}: the other flow ends with it, and nobody is asked any more`, async () => {
      const { run, inner } = await asked()
      const { questionId } = await world.question(inner)
      const stopId = await stop(stopped(run), 'end')
      await world.until(async () => (await world.keeper.round(), (await world.row(run)).state === 'canceled'), 'the end')
      expect((await world.row(inner)).state).toBe('canceled')
      expect(await world.questions.answer({ areaId: 'finance', questionId, person: 'lea', answer: { may: 'yes' } })).toMatchObject({ question: { state: 'withdrawn' } })
      expect(await inArea((tx) => getRun(tx, innerRunId(run, 'again')))).toBeNull()
      await world.switches.lift('finance', stopId, 'All is well.', otto)
    })
  }
})
