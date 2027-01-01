import { describe, expect, test } from 'bun:test'
import { mayStayAt, placesFor, type PoolRule, type Work } from '../rules.ts'

const pool = (name: string, rule: { usedBy?: PoolRule['usedBy']; onlyHere?: boolean; repositories?: string[]; people?: string[] } = {}): PoolRule => ({
  id: name.toLowerCase(),
  name,
  usedBy: rule.usedBy ?? (rule.repositories || rule.people ? 'listed' : 'asked'),
  onlyHere: rule.onlyHere ?? false,
  whenFull: 'wait',
  repositoryIds: new Set(rule.repositories),
  userIds: new Set(rule.people),
})
const work = (repositoryIds: string[] = [], userId: string | null = 'eddie', system: Work['system'] = 'linux'): Work => ({ repositoryIds, userId, system })
const seen = (rules: PoolRule[], w: Work) => {
  const p = placesFor(rules, w)
  return { rule: p.rule, conflict: p.conflict?.map((x) => x.name) ?? null, cloud: p.cloud, loose: p.loose, pools: p.pools.map((x) => x.name), usual: p.usual?.name ?? null }
}
const everywhere = { rule: null, conflict: null, cloud: true, loose: true, pools: [] as string[], usual: null as string | null }

describe('where a workspace may run', () => {
  test('without a pool, and with one that somebody asks for: everywhere, and in our cloud when nobody chooses', () => {
    expect(seen([], work(['shop']))).toEqual(everywhere)
    expect(seen([pool('Windows')], work(['shop']))).toEqual({ ...everywhere, pools: ['Windows'] })
  })

  test('a pool for repositories or people is offered to them alone, and is where they go when nobody chooses', () => {
    const rules = [pool('Data centre', { repositories: ['payments'] }), pool('Cards', { people: ['mia'] })]
    expect(seen(rules, work(['shop']))).toEqual(everywhere)
    expect(seen(rules, work(['shop', 'payments']))).toEqual({ ...everywhere, pools: ['Data centre'], usual: 'Data centre' })
    expect(seen(rules, work(['shop'], 'mia'))).toEqual({ ...everywhere, pools: ['Cards'], usual: 'Cards' })
    // an agent works for nobody in particular
    expect(seen(rules, work(['shop'], null))).toEqual(everywhere)
  })

  test('only here: nowhere else, whatever else there is', () => {
    const rules = [pool('Data centre', { repositories: ['payments'], onlyHere: true }), pool('Everybody', { usedBy: 'all' }), pool('Windows')]
    expect(seen(rules, work(['payments', 'shop']))).toEqual({ rule: 'repository', conflict: null, cloud: false, loose: false, pools: ['Data centre'], usual: 'Data centre' })
    expect(seen(rules, work(['shop']))).toEqual({ ...everywhere, pools: ['Everybody', 'Windows'], usual: 'Everybody' })
    // also for an agent
    expect(seen(rules, work(['payments'], null)).pools).toEqual(['Data centre'])
  })

  test('two pools for the same repository: either is right', () => {
    const rules = [pool('B', { repositories: ['payments'], onlyHere: true }), pool('A', { repositories: ['payments', 'ledger'], onlyHere: true })]
    expect(seen(rules, work(['payments']))).toMatchObject({ cloud: false, pools: ['A', 'B'], usual: 'A' })
    expect(seen(rules, work(['payments', 'ledger']))).toMatchObject({ cloud: false, pools: ['A'], usual: 'A' })
  })

  test('repositories, or a repository and a person, of different pools: no place at all', () => {
    const rules = [pool('One', { repositories: ['payments'], onlyHere: true }), pool('Two', { repositories: ['ledger'], onlyHere: true }), pool('Three', { people: ['mia'], onlyHere: true })]
    expect(seen(rules, work(['payments', 'ledger']))).toEqual({ rule: 'repository', conflict: ['One', 'Two'], cloud: false, loose: false, pools: [], usual: null })
    expect(seen(rules, work(['payments'], 'mia'))).toMatchObject({ conflict: ['One', 'Three'], cloud: false, pools: [] })
    expect(seen(rules, work([], 'mia'))).toMatchObject({ rule: 'person', conflict: null, pools: ['Three'] })
    // the rule for people does not ask who happens to own an agent's workspace
    expect(seen(rules, work(['payments'], null))).toMatchObject({ conflict: null, pools: ['One'] })
  })

  test('only here for everybody: our cloud is closed, and each machine of the organisation is open', () => {
    const rules = [pool('House', { usedBy: 'all', onlyHere: true }), pool('Cards')]
    expect(seen(rules, work())).toEqual({ rule: 'everyone', conflict: null, cloud: false, loose: true, pools: ['Cards', 'House'], usual: 'House' })
    // a pool that names the repository goes before it
    expect(seen([...rules, pool('Pay', { repositories: ['payments'] })], work(['payments']))).toMatchObject({ rule: 'everyone', cloud: false, usual: 'Pay' })
    expect(seen([...rules, pool('Pay', { repositories: ['payments'], onlyHere: true })], work(['payments']))).toMatchObject({ rule: 'repository', loose: false, pools: ['Pay'] })
  })

  test('a list that became empty is for nobody', () => {
    const empty = { ...pool('Left', { people: [] }), usedBy: 'listed' as const, onlyHere: true }
    expect(seen([empty], work(['shop']))).toEqual(everywhere)
  })
})

describe('whether one that is there may start there', () => {
  const [cloud, loose, one, two] = ['cloud', { poolId: null }, { poolId: 'one' }, { poolId: 'two' }] as const
  const may = (rules: PoolRule[], w: Work) => [cloud, loose, one, two].map((place) => mayStayAt(rules, w, place))

  test('everywhere, as long as no pool wants it for itself: who is offered a pool today is no question', () => {
    expect(may([], work(['payments']))).toEqual([true, true, true, true])
    expect(may([pool('One', { repositories: ['payments'] })], work(['payments']))).toEqual([true, true, true, true])
    expect(may([pool('One', { people: ['mia'], onlyHere: true })], work(['payments']))).toEqual([true, true, true, true])
  })
  test('only in the pool that wants it, and nowhere when two do', () => {
    const one = pool('One', { repositories: ['payments'], onlyHere: true })
    expect(may([one], work(['payments']))).toEqual([false, false, true, false])
    expect(may([one, pool('Two', { repositories: ['payments'], onlyHere: true })], work(['payments']))).toEqual([false, false, true, true])
    expect(may([one, pool('Two', { repositories: ['ledger'], onlyHere: true })], work(['payments', 'ledger']))).toEqual([false, false, false, false])
  })
  test('for Windows or macOS: everywhere but in our cloud, also where no pool says anything', () => {
    for (const system of ['windows', 'macos'] as const) {
      expect(seen([pool('Any')], work(['shop'], 'eddie', system))).toEqual({ ...everywhere, cloud: false, pools: ['Any'] })
      expect(may([], work(['shop'], 'eddie', system))).toEqual([false, true, true, true])
      expect(may([pool('One', { repositories: ['shop'], onlyHere: true })], work(['shop'], 'eddie', system))).toEqual([false, false, true, false])
    }
  })
  test('on each machine of the organisation, when our cloud is closed for all', () => {
    expect(may([pool('One', { usedBy: 'all', onlyHere: true })], work([], null))).toEqual([false, true, true, true])
  })
})
