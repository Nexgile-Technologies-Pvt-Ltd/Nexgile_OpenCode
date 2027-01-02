/**
 * MCH-9, MCH-10: a workspace on a machine of the organisation, as the pages of workspaces say it: where a new one runs, on which machine one is, that this is away or was
 * removed, what the rule of a pool says, and why a start was refused. Pressing is in `apps/web/e2e/machines.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { PLACE_PROBLEMS, PLACE_RULES, PlatformApiError, WORKSPACE_PLACES, type PlaceProblem, type Workspace } from '@nexgile/platform-client'
import { render, textOf } from '../../../specs/__tests__/fixtures'
import { agentsProblem, MACHINE_REFUSAL_KEYS, POOL_REFUSAL_KEYS } from '../agents-errors'
import { workspaceActions } from '../agents-model'
import { isAboutItsEnd, MachineEndsNotice } from '../MachineEndsNotice'
import { RunsOn, runsOnWords } from '../RunsOn'
import { PLACE_PROBLEM_KEYS, POOL_PROBLEM_KEYS, waitsForAStart, workspaceReasonKey } from '../state-labels'
import { askedPlace, cardsAt, isChoice, NO_PLACES, PLACE_HINT_KEYS, PLACE_KEYS, PLACE_RULE_KEYS, placeName, placeOf, placeSays, placeValue, type PlaceChoice } from '../workspace-places'
import { workspace } from './fixtures'

const words = en as Record<string, string>
const platformApi = join(import.meta.dir, '../../../../../platform-api/src/modules')
const NOW = Date.parse('2026-12-31T10:00:00.000Z')
type RunsOnPlace = NonNullable<Workspace['runsOn']>
const on = (over: Partial<RunsOnPlace> = {}): RunsOnPlace => ({ kind: 'own_machines', state: 'works', since: null, machine: { id: '0198a000-0000-7000-8000-000000000001', name: 'build-01' }, ...over })
const said = (runsOn?: RunsOnPlace, line?: Workspace['line']) => textOf(render(createElement(RunsOn, { ws: { ...(runsOn ? { runsOn } : {}), ...(line ? { line } : {}) } }))).replace(/\s+/g, ' ').trim()

describe('where a new workspace runs', () => {
  const place = (kind: PlaceChoice['kind'], problem: PlaceProblem | null = null, isUsual = false, cards: PlaceChoice['cards'] = []): PlaceChoice => ({ kind, problem, isUsual, cards })
  const pool = (problem: PlaceProblem | null = null, over: Partial<NonNullable<PlaceChoice['pool']>> = {}, isUsual = false): PlaceChoice => ({ ...place('pool', problem, isUsual), pool: { id: 'p1', name: 'Data centre', whenFull: 'wait', ...over } })
  const both = (problem: PlaceProblem | null) => [place('cloud', null, true), place('own_machines', problem)]
  const under = (one: PlaceChoice, rule: (typeof PLACE_RULES)[number] | null = null) => {
    const { hints, error } = placeSays(one, rule)
    return { hint: hints.map((h) => words[h.key]).join(' '), error: error && words[error.key] }
  }

  test('there is a choice only where there are machines or a rule; what was taken stays while it is there', () => {
    const offered = (items: PlaceChoice[]) => isChoice({ ...NO_PLACES, items })
    expect([offered([]), offered([place('cloud')]), offered(both(null)), offered([place('own_machines', 'away')]), offered([pool()])]).toEqual([false, false, true, true, true])
    expect(isChoice({ ...NO_PLACES, conflict: ['A', 'B'] })).toBe(true)
    expect(placeOf([], null)).toBeNull()
    expect(placeOf(both(null), null)?.kind).toBe('cloud')
    expect(placeOf(both('full'), 'own_machines')?.problem).toBe('full')
    // the last machine was removed while the form was open
    expect(placeOf([], 'own_machines')).toBeNull()
    // an installation without a cloud
    expect(placeOf([place('own_machines', null, true)], null)?.kind).toBe('own_machines')
  })

  test('the usual place is chosen until the person takes another one, and one that a rule took away is let go', () => {
    const items = [place('cloud'), pool(null, {}, true), pool(null, { id: 'p2', name: 'Windows' })]
    expect([placeOf(items, null), placeOf(items, 'cloud'), placeOf(items, 'pool:p2'), placeOf(items.slice(1), 'cloud')].map((p) => placeValue(p!))).toEqual(['pool:p1', 'cloud', 'pool:p2', 'pool:p1'])
    expect(items.map(askedPlace)).toEqual([{ runsOn: 'cloud' }, { poolId: 'p1' }, { poolId: 'p2' }])
    expect(placeName(items[2]!)).toEqual({ key: PLACE_KEYS.pool, values: { name: 'Windows' } })
  })

  test('a pool without room: the workspace waits, goes to our cloud, or is refused where waiting does not help', () => {
    expect(under(pool('full'))).toEqual({ hint: 'Its code and its disk stay on a machine of this pool, in your network. This cannot be changed later. The machines of this pool are full now. The workspace waits for one and starts by itself.', error: null })
    expect(under(pool('away', { whenFull: 'cloud' }))).toEqual({ hint: 'The machines of this pool are away now. The workspace runs in our cloud instead.', error: null })
    expect(under(pool(null, { whenFull: 'cloud' })).hint).toEndWith('When the pool is full, it runs in our cloud instead.')
    expect(under(pool('too_small')).error).toBe('The machines of this pool are too small for this size. Choose a smaller one.')
    expect(under(pool('not_trusted')).error).toContain('trusted people only')
    // a disk may get room again, so it is waited for as well
    expect(under(pool('disk'))).toEqual({ hint: 'Its code and its disk stay on a machine of this pool, in your network. This cannot be changed later. The machines of this pool have too little free disk for a workspace of this size. The workspace waits for one and starts by itself.', error: null })
    expect(under(place('own_machines', 'disk')).error).toStartWith('Your machines have too little free disk for a workspace of this size.')
    // the machines without a pool let nobody wait
    expect(under(place('own_machines', 'full')).error).toBe(words[PLACE_PROBLEM_KEYS.full]!)
    expect(under(pool(), 'repository').hint).toStartWith('A repository of this workspace is worked on only here.')
  })

  test('a size with a graphics card where there is none is refused at once, and says to go elsewhere', () => {
    expect(under(place('cloud', 'no_card')).error).toBe('No graphics card is ready here. Choose another size or another place.')
    expect(under(pool('no_card'))).toMatchObject({ error: 'No machine of this pool has a graphics card that is ready. Choose another size or another place.' })
    // a card that somebody has now is waited for
    expect(under(pool('full')).error).toBeNull()
  })

  test('the cards to choose are those of the place, or of every place while this one has none', () => {
    const [a, b] = [{ name: 'A', memoryMiB: 1_024 }, { name: 'B', memoryMiB: 2_048 }]
    const places = (items: PlaceChoice[]) => ({ ...NO_PLACES, items })
    const items = [place('cloud', null, true), place('own_machines', null, false, [a]), { ...pool(), cards: [b, a] }]
    expect(cardsAt(places(items), items[1]!)).toEqual([a])
    expect(cardsAt(places(items), items[0]!)).toEqual([b, a])
    expect([cardsAt(NO_PLACES, null), cardsAt(places([place('cloud')]), null)]).toEqual([[], []])
    // our cloud alone: there is nothing to choose, and its card is known all the same
    expect([isChoice(places([place('cloud', null, true, [a])])), cardsAt(places([place('cloud', null, true, [a])]), null)]).toEqual([false, [a]])
  })

  test('every place, every rule and every problem has words', () => {
    for (const kind of WORKSPACE_PLACES) for (const keys of [PLACE_KEYS, PLACE_HINT_KEYS]) expect(words[keys[kind]], kind).toBeTruthy()
    for (const rule of PLACE_RULES) expect(words[PLACE_RULE_KEYS[rule]], rule).toBeTruthy()
    for (const problem of PLACE_PROBLEMS) for (const keys of [PLACE_PROBLEM_KEYS, POOL_PROBLEM_KEYS]) expect(words[keys[problem]], problem).toBeTruthy()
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

  test('everybody reads which pool, and one without a machine says whether it waits', () => {
    const line = { id: 'x', place: 1, waiting: 1, aboutSeconds: null }
    const plain = (text: string) => text.replace(/[\u2068\u2069]/g, '')
    expect(plain(said(on({ pool: 'Data centre' })))).toBe('Runs on build-01, in the pool Data centre')
    expect(plain(said(on({ pool: 'Data centre', machine: undefined })))).toBe('Runs on a machine in your own network, in the pool Data centre')
    expect(plain(said(on({ state: 'waits', pool: 'Windows', machine: undefined }), line))).toBe('Waits for a machine of the pool Windows')
    expect(plain(said(on({ state: 'waits', pool: 'Windows', machine: undefined })))).toBe('Runs on a machine of the pool Windows once it starts')
    expect(plain(said(on({ state: 'no_pool', pool: 'Windows', machine: undefined })))).toBe('Its pool Windows was removed before it got a machine')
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
    const noPool = workspaceActions(workspace({ runsOn: on({ state: 'no_pool', machine: undefined }) }))
    expect([noPool.includes('start'), noPool.includes('delete')]).toEqual([false, true])
  })

  test('one whose machine an admin emptied says so, and an open page does not start it again by itself', () => {
    expect(words[workspaceReasonKey('stopped', 'machine_emptied')!]).toBe('An administrator emptied its machine')
    expect(waitsForAStart({ state: 'stopped', stateReason: 'machine_emptied' })).toBe(true)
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

  test('a rule of a pool is said with its kind and the names of the pools', () => {
    const refused = (details: unknown) => {
      const { key, values } = agentsProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'English for a log', details, routeId: 'workspaces.create' }))
      return words[key]!.replace('{{pools}}', String(values?.pools)).replace(/[\u2068\u2069]/g, '')
    }
    expect(refused({ reason: 'only_on_machines', rule: 'repository', pools: ['Vault'] })).toBe('A repository of this workspace is worked on only on your own machines, in the pool Vault.')
    expect(refused({ reason: 'only_on_machines', rule: 'everyone', pools: [] })).toBe('Workspaces of this organisation run only on its own machines.')
    expect(refused({ reason: 'only_on_machines', pools: ['Vault'] })).toBe('This workspace runs only on your own machines, in the pool Vault.')
    expect(refused({ reason: 'pools_conflict', pools: ['Bank', 'Archive'] })).toStartWith('The rules of the pools Bank and Archive each want this workspace')
    for (const reason of Object.keys(POOL_REFUSAL_KEYS)) expect(refused({ reason })).toBeTruthy()
  })

  test('no machine for a new one: why, and something to say for a reason that this build does not know', () => {
    const refused = (details: unknown) => agentsProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'English for a log', details, routeId: 'workspaces.create' })).key
    for (const problem of PLACE_PROBLEMS) expect(refused({ reason: 'no_machine', problem })).toBe(PLACE_PROBLEM_KEYS[problem])
    for (const problem of PLACE_PROBLEMS) expect(refused({ reason: 'no_machine', problem, pool: 'Vault' })).toBe(POOL_PROBLEM_KEYS[problem])
    expect(refused({ reason: 'no_machine', problem: 'toString' })).toBe(PLACE_PROBLEM_KEYS.none)
    expect(refused({ reason: 'workspace_changed' })).toBe('web.common.unexpected')
  })
})

/** MCH-11 (#2336): an administrator gives whoever works there time to push. */
describe('a machine that is emptied in some minutes', () => {
  const endsAt = '2026-12-31T10:10:00.000Z'
  const notice = (runsOn?: RunsOnPlace) => {
    const ws = workspace({ id: '0198a000-0000-7000-8000-000000000009' })
    return render(createElement(MachineEndsNotice, { workspace: { id: ws.id, ...(runsOn ? { runsOn } : {}) }, orgId: 'org', client: { call: () => new Promise<never>(() => {}) } as never, center: { subscribe: () => () => {} } }))
  }

  test('the line of the workspace says when, wherever the machine is, and for whoever does not read its name too', () => {
    expect(said(on({ endsAt }))).toMatch(/^Runs on \u2068?build-01\u2069? · it is emptied at .*2026.*$/)
    expect(said(on({ endsAt, machine: undefined }))).toMatch(/^Runs on a machine in your own network · it is emptied at /)
    expect(said(on())).not.toContain('emptied')
  })

  test('above the open workspace: until when, and what becomes of the rest; in our cloud and while nobody planned it nothing', () => {
    const text = textOf(notice(on({ endsAt })))
    expect(text).toContain('This workspace stops at')
    expect(text).toContain('Push what you need before. What is not pushed stays on its disk')
    expect(notice(on({ endsAt }))).toContain('role="status"')
    expect(textOf(notice(on())).trim()).toBe('')
    expect(notice()).toBe('')
  })

  test('only the message about this workspace makes it look again at once', () => {
    const event = (type: string, workspaceId: string) => ({ kind: 'notification', fresh: true, item: { id: 'n', orgId: 'o', type, createdAt: endsAt, readAt: null, payload: { workspaceId } } }) as unknown as Parameters<typeof isAboutItsEnd>[0]
    expect([event('workspace.machine_ending', 'a'), event('workspace.machine_ending', 'b'), event('workspace.failed', 'a'), { kind: 'resync' } as const].map((e) => isAboutItsEnd(e, 'a'))).toEqual([true, false, false, false])
  })
})
