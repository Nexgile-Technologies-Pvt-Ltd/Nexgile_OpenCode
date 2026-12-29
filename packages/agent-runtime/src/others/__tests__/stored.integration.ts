/** Runs that use a flow of another package, with the real store, record and engine: which release each run took, and what a stop of the program changes. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { fixtureWith, flow } from '../../interpreter/__tests__/made-up.ts'
import { innerRunId } from '../../runs/index.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import { deleteRelease, getRun, listPackagesUsing, listReleasesToUse, listRunReleases, setReleaseState } from '../../store/index.ts'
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
