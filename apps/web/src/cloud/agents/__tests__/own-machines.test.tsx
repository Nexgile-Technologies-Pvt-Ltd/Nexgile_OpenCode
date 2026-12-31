/**
 * MCH-9: a workspace on a machine of the organisation, as the pages of workspaces say it: where a new one runs, on which machine one is, that this is away or was
 * removed, and why a start was refused. Pressing is in `apps/web/e2e/machines.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { PLACE_PROBLEMS, PlatformApiError, WORKSPACE_PLACES, type Workspace } from '@nexgile/platform-client'
import { render, textOf } from '../../../specs/__tests__/fixtures'
import { agentsProblem, MACHINE_REFUSAL_KEYS } from '../agents-errors'
import { workspaceActions } from '../agents-model'
import { RunsOn, runsOnWords } from '../RunsOn'
import { PLACE_PROBLEM_KEYS } from '../state-labels'
import { isChoice, PLACE_HINT_KEYS, PLACE_KEYS, placeOf } from '../workspace-places'
import { workspace } from './fixtures'

const words = en as Record<string, string>
const platformApi = join(import.meta.dir, '../../../../../platform-api/src/modules')
const NOW = Date.parse('2026-12-31T10:00:00.000Z')
type RunsOnPlace = NonNullable<Workspace['runsOn']>
const on = (over: Partial<RunsOnPlace> = {}): RunsOnPlace => ({ kind: 'own_machines', state: 'works', since: null, machine: { id: '0198a000-0000-7000-8000-000000000001', name: 'build-01' }, ...over })
const said = (runsOn?: RunsOnPlace) => textOf(render(createElement(RunsOn, { ws: runsOn ? { runsOn } : {} }))).replace(/\s+/g, ' ').trim()

describe('where a new workspace runs', () => {
  const both = (problem: (typeof PLACE_PROBLEMS)[number] | null) => [{ kind: 'cloud' as const, problem: null }, { kind: 'own_machines' as const, problem }]

  test('there is a choice only where there are machines; what was taken stays while it is there', () => {
    expect([isChoice([]), isChoice([{ kind: 'cloud', problem: null }]), isChoice(both(null)), isChoice([{ kind: 'own_machines', problem: 'away' }])]).toEqual([false, false, true, true])
    expect(placeOf([], null)).toBeNull()
    expect(placeOf(both(null), null)?.kind).toBe('cloud')
    expect(placeOf(both('full'), 'own_machines')).toEqual({ kind: 'own_machines', problem: 'full' })
    // the last machine was removed while the form was open
    expect(placeOf([], 'own_machines')).toBeNull()
    // an installation without a cloud
    expect(placeOf([{ kind: 'own_machines', problem: null }], null)?.kind).toBe('own_machines')
  })

  test('every place and every problem has words', () => {
    for (const kind of WORKSPACE_PLACES) for (const keys of [PLACE_KEYS, PLACE_HINT_KEYS]) expect(words[keys[kind]], kind).toBeTruthy()
    for (const problem of PLACE_PROBLEMS) expect(words[PLACE_PROBLEM_KEYS[problem]], problem).toBeTruthy()
  })
})

describe('the line about its machine', () => {
  test('owners and admins read which one, others that it is one of their own; one in our cloud has no line', () => {
    expect(said()).toBe('')
    expect(said(on())).toBe('Runs on build-01')
    expect(said(on({ machine: undefined }))).toBe('Runs on a machine in your own network')
  })

  test('a machine that is away or was removed is said with the time', () => {
    const at = new Date(Date.now() - 12 * 60_000).toISOString()
    expect(said(on({ state: 'away', since: at }))).toBe('Its machine build-01 is away. Last heard of 12 minutes ago.')
    expect(said(on({ state: 'away', since: at, machine: undefined }))).toBe('Its machine is away. Last heard of 12 minutes ago.')
    expect(said(on({ state: 'removed', since: at }))).toBe('Its machine build-01 was removed 12 minutes ago.')
    expect(said(on({ state: 'removed', since: at, machine: undefined }))).toBe('Its machine was removed 12 minutes ago.')
    expect(render(createElement(RunsOn, { ws: { runsOn: on({ state: 'away', since: at }) } }))).toContain('data-runs-on="away"')
  })

  test('in the first minute it says that it just happened, not "of now"', () => {
    const at = new Date(Date.now() - 20_000).toISOString()
    expect(said(on({ state: 'away', since: at }))).toBe('Its machine build-01 just lost its connection.')
    expect(said(on({ state: 'away', since: at, machine: undefined }))).toBe('Its machine just lost its connection.')
    expect(said(on({ state: 'removed', since: at }))).toBe('Its machine build-01 was just removed.')
    expect(said(on({ state: 'removed', since: at, machine: undefined }))).toBe('Its machine was just removed.')
  })

  test('a name that is written from right to left does not turn the sentence around', () => {
    expect(runsOnWords(on({ machine: { id: 'x', name: 'מכונה' } }), NOW, 'en').values.name).toBe('\u2068מכונה\u2069')
  })
})

describe('what can be done', () => {
  test('one whose machine is away can be started (the platform says why not); one whose machine is gone only opened and deleted', () => {
    expect(workspaceActions(workspace({ runsOn: on({ state: 'away' }) }))).toContain('start')
    const gone = workspaceActions(workspace({ runsOn: on({ state: 'removed' }) }))
    expect(gone).not.toContain('start')
    expect(gone).toContain('delete')
    expect(workspaceActions(workspace())).toContain('start')
  })

  test('every reason for which the platform refuses a start has words here', () => {
    const source = readFileSync(join(platformApi, 'own-machines/store.ts'), 'utf8')
    const reasons = [.../export type RunProblem = ([^\n]+)/.exec(source)![1]!.matchAll(/'(\w+)'/g)].map((m) => `machine_${m[1]}`)
    expect(reasons.length).toBeGreaterThan(5)
    expect(Object.keys(MACHINE_REFUSAL_KEYS).sort()).toEqual(reasons.sort())
    for (const reason of reasons) {
      const problem = agentsProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'English for a log', details: { reason }, routeId: 'workspaces.start' }), { onWorkspace: true })
      expect(words[problem.key], reason).toBeTruthy()
      expect(problem.key).toBe(MACHINE_REFUSAL_KEYS[reason]!)
    }
  })

  test('no machine for a new one: why, and something to say for a reason that this build does not know', () => {
    const refused = (details: unknown) => agentsProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'English for a log', details, routeId: 'workspaces.create' })).key
    for (const problem of PLACE_PROBLEMS) expect(refused({ reason: 'no_machine', problem })).toBe(PLACE_PROBLEM_KEYS[problem])
    expect(refused({ reason: 'no_machine', problem: 'toString' })).toBe(PLACE_PROBLEM_KEYS.none)
    expect(refused({ reason: 'workspace_changed' })).toBe('web.common.unexpected')
  })
})
