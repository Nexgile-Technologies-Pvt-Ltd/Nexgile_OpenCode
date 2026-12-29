/** Which releases of other packages a run takes, and what no run may begin with. */
import { describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ReleaseToUse, OtherUse } from '../../store/index.ts'
import { asIfActive, chooseOthers, consequencesFor, needsOf, pickRelease, without } from '../index.ts'

const NOTHING = { type: 'object', properties: {} } as const

/** `credit-check@3.2.0`: a package. Its flows and agents name what they use, as `flow credit-check ^3.2 check`. Everybody may use all of it. */
function pack(called: string, { flows = {}, agents = {}, openTo = ['a', 'b', 'c', 'd'] }: { flows?: Record<string, string[]>; agents?: Record<string, string[]>; openTo?: string[] } = {}): AgentPackage {
  const [name, version] = called.split('@') as [string, string]
  const steps = (uses: string[]) =>
    uses.map((use, index) => {
      const [kind, first, release, id] = use.split(' ') as [string, string, string?, string?]
      if (kind === 'agent') return { id: `s${index}`, kind: 'agent', agent: first, with: {} }
      return { id: `s${index}`, kind: 'workflow', ...(id === undefined ? { workflow: first } : { package: first, release, workflow: id, expects: { input: NOTHING } }), with: {} }
    })
  const helpers = (uses: string[]) =>
    uses.map((use) => {
      const [agent, other, release] = use.split(' ') as [string, string?, string?]
      return other === undefined ? { agent } : { agent, package: other, release, expects: { input: NOTHING, output: NOTHING } }
    })
  return {
    manifest: { name, version },
    workflows: Object.fromEntries(Object.entries(flows).map(([id, uses]) => [id, { id, title: id, input: NOTHING, open_to: openTo, steps: steps(uses) }])),
    agents: Object.fromEntries(Object.entries(agents).map(([id, uses]) => [id, { id, title: id, mode: 'read', input: NOTHING, output: NOTHING, open_to: openTo, ...(uses.length > 0 && { team: { helpers: helpers(uses) } }) }])),
    actions: {},
  } as unknown as AgentPackage
}

/** The first release of each package is the active one. */
const area = (...packages: AgentPackage[]) => {
  const asked: string[][] = []
  const all = packages.map(({ manifest: { name, version } }): ReleaseToUse => ({ package: name, version, id: `${name}-${version}`, digest: `${name}@${version}`, isActive: packages.find((one) => one.manifest.name === name)!.manifest.version === version }))
  return {
    asked,
    releasesOf: async (names: readonly string[]) => {
      asked.push([...names])
      return all.filter((one) => names.includes(one.package))
    },
    open: async (digest: string) => packages.find(({ manifest: { name, version } }) => `${name}@${version}` === digest) ?? null,
  }
}
const from = (pkg: AgentPackage, id: string) => ({ pkg, kind: 'workflow' as const, id })
const inWords = (uses: readonly OtherUse[]) => uses.map(({ package: name, range, release, problem }) => `${name} ${range} ${release?.version ?? problem}`)

describe('the release of one package', () => {
  const there = (...versions: string[]): ReleaseToUse[] => versions.map((version, index) => ({ package: 'c', version, id: version, digest: version, isActive: index === 0 }))
  const picked = (versions: string[], range: string) => pickRelease(there(...versions), 'c', range).release?.version ?? null

  test('the active one, also when one that was active before is newer', () => {
    expect(picked(['3.2.0', '3.4.0'], '^3.2')).toBe('3.2.0')
  })
  test('the one that was active last, when the package has gone on to a new major release', () => {
    expect(picked(['4.0.0', '3.3.0', '3.4.0'], '^3.2')).toBe('3.3.0')
  })
  test('a draft only by its own name', () => {
    expect(picked(['3.3.0-draft.1', '3.2.0'], '^3.2')).toBe('3.2.0')
    expect(picked(['3.3.0-draft.1'], '3.3.0-draft.1')).toBe('3.3.0-draft.1')
  })
  test('none: the reason names the active one, or says that there is none', () => {
    expect(pickRelease(there('4.0.0'), 'c', '^3.2')).toEqual({ release: null, isActive: true, problem: 'This area has no release of "c" that "^3.2" takes. The active one is 4.0.0.' })
    expect(pickRelease([], 'c', '^3.2')).toEqual({ release: null, isActive: false, problem: 'No release of "c" is active in this area.' })
  })
})

describe('all that a run can come to', () => {
  test('also what the other packages use, and each package is asked for once', async () => {
    const b = pack('b@1.0.0', { flows: { check: ['flow c ^2 look', 'agent reader'] }, agents: { reader: ['expert c ^2'] } })
    const c = pack('c@2.1.0', { flows: { look: [] }, agents: { expert: [] } })
    const here = area(b, c)
    const found = await chooseOthers(from(pack('a@1.0.0', { flows: { all: ['flow inside', 'flow b ^1 check', 'flow b ^1 check'], inside: ['flow b ~1.0 check'], unused: ['flow d ^1 x'] } }), 'all'), here)
    expect(inWords(found.uses)).toEqual(['b ^1 1.0.0', 'b ~1.0 1.0.0', 'c ^2 2.1.0'])
    expect(found.problem).toBeNull()
    expect(here.asked).toEqual([['b'], ['c']])
  })

  test('what is missing is told, and the rest is chosen all the same', async () => {
    const a = pack('a@1.0.0', { flows: { all: ['flow b ^1 check', 'flow c ^2 look', 'flow c ^1 look'] } })
    const { uses, problem } = await chooseOthers(from(a, 'all'), area(pack('c@2.1.0', { flows: { look: [] } })))
    expect(inWords(uses)).toEqual(['b ^1 No release of "b" is active in this area.', 'c ^2 2.1.0', 'c ^1 This area has no release of "c" that "^1" takes. The active one is 2.1.0.'])
    expect(problem).toBeNull()
  })

  test('one that cannot be read any more is as if it were not there', async () => {
    const here = { ...area(pack('b@1.0.0', { flows: { check: [] } })), open: async () => null }
    expect(inWords((await chooseOthers(from(pack('a@1.0.0', { flows: { all: ['flow b ^1 check'] } }), 'all'), here)).uses)).toEqual(['b ^1 b 1.0.0 cannot be read any more.'])
  })

  test('a flow that is not open to the caller is not gone into', async () => {
    const b = pack('b@1.0.0', { flows: { check: ['flow c ^2 look'] }, openTo: ['d'] })
    expect(inWords((await chooseOthers(from(pack('a@1.0.0', { flows: { all: ['flow b ^1 check'] } }), 'all'), area(b))).uses)).toEqual(['b ^1 1.0.0'])
  })

  test('a repeat takes what the run before took, and nothing else changes', async () => {
    const a = pack('a@1.0.0', { flows: { all: ['flow b ^1 check', 'flow c ^2 look'] } })
    const older = pack('b@1.0.0', { flows: { check: [] } })
    const here = area(pack('b@1.1.0', { flows: { check: [] } }), older, pack('c@2.1.0', { flows: { look: [] } }))
    const before: OtherUse[] = [
      { package: 'b', range: '^1', release: { id: 'b-1.0.0', digest: 'b@1.0.0', version: '1.0.0' }, problem: null },
      { package: 'c', range: '^2', release: null, problem: 'No release of "c" is active in this area.' },
    ]
    expect(inWords((await chooseOthers(from(a, 'all'), { ...here, before })).uses)).toEqual(['b ^1 1.0.0', 'c ^2 2.1.0'])
    expect(inWords((await chooseOthers(from(a, 'all'), here)).uses)).toEqual(['b ^1 1.1.0', 'c ^2 2.1.0'])
  })
})

describe('what no run may begin with', () => {
  const problemOf = async (begin: AgentPackage, ...others: AgentPackage[]) => (await chooseOthers(from(begin, 'all'), area(...others))).problem?.message ?? null

  test('two packages that use each other in a circle, also through a third one and an agent', async () => {
    const a = pack('a@1.0.0', { flows: { all: ['flow b ^1 check'] } })
    expect(await problemOf(a, pack('b@1.0.0', { flows: { check: ['flow a ^1 all'] } }), a)).toBe('"a/workflow/all" → "b/workflow/check" → "a/workflow/all": these packages use each other in a circle, so a run of them would never end.')
    const withAgent = pack('a@1.0.0', { flows: { all: ['agent writer'] }, agents: { writer: ['expert b ^1'], reader: ['expert b ^1'] } })
    expect(await problemOf(withAgent, pack('b@1.0.0', { agents: { expert: ['reader c ^1'] } }), pack('c@1.0.0', { agents: { reader: ['expert b ^1'] } }))).toStartWith('"b/agent/expert" → "c/agent/reader" → "b/agent/expert": ')
  })

  test('a circle over two releases of one package is one too', async () => {
    const a = pack('a@2.0.0', { flows: { all: ['flow b ^1 check'] } })
    expect(await problemOf(a, pack('b@1.0.0', { flows: { check: ['flow a ^1 all'] } }), a, pack('a@1.0.0', { flows: { all: ['flow b ^1 check'] } }))).toContain('in a circle')
  })

  test('the same flow at two places, and packages that use other flows of each other, are none', async () => {
    const a = pack('a@1.0.0', { flows: { all: ['flow b ^1 check', 'flow b ^1 check', 'flow c ^1 look'], price: [] } })
    expect(await problemOf(a, pack('b@1.0.0', { flows: { check: ['flow c ^1 look', 'flow a ^1 price'] } }), pack('c@1.0.0', { flows: { look: [] } }), a)).toBeNull()
  })

  test('three levels of a team are taken, one more is not, wherever the packages lie', async () => {
    const a = pack('a@1.0.0', { flows: { all: ['agent writer'] }, agents: { writer: ['expert b ^1'] } })
    const two = pack('b@1.0.0', { agents: { expert: ['reader'], reader: [] } })
    expect(await problemOf(a, two)).toBeNull()
    expect(await problemOf(a, pack('b@1.0.0', { agents: { expert: ['reader'], reader: ['last c ^1'] } }), pack('c@1.0.0', { agents: { last: [] } }))).toBe('The team of the agent "writer" of "a" has 4 levels with the helpers of other packages, and 3 are the most.')
    // in a flow of another package, too
    const calls = pack('a@1.0.0', { flows: { all: ['flow b ^1 check'] } })
    expect(await problemOf(calls, pack('b@1.0.0', { flows: { check: ['agent one'] }, agents: { one: ['two'], two: ['three c ^1'] } }), pack('c@1.0.0', { agents: { three: ['four'], four: [] } }))).toContain('has 4 levels')
  })
})

describe('what a package needs before anybody activates it', () => {
  const caller = pack('a@1.0.0', { flows: { all: ['flow b ^1 check', 'flow b ^1 price', 'flow c ^2 look'], other: ['flow d ^1 x'] }, agents: { writer: ['expert b ^2'] } })

  test('each place that gets nothing, with the reason', async () => {
    const here = area(pack('b@1.4.0', { flows: { check: [], price: [] }, openTo: ['c'] }), pack('b@2.0.0', { agents: { expert: [] } }), pack('c@1.0.0'))
    expect((await needsOf(caller, here)).needs).toEqual([
      { package: 'b', range: '^1', called: { kind: 'workflow', id: 'check' }, why: 'not_open', message: 'The owner of the workflow "check" of b 1.4.0 does not let "a" use it: "open_to" does not name it.' },
      { package: 'b', range: '^1', called: { kind: 'workflow', id: 'price' }, why: 'not_open', message: 'The owner of the workflow "price" of b 1.4.0 does not let "a" use it: "open_to" does not name it.' },
      { package: 'c', range: '^2', why: 'no_release', message: 'This area has no release of "c" that "^2" takes. The active one is 1.0.0.' },
      { package: 'd', range: '^1', why: 'not_active', message: 'No release of "d" is active in this area.' },
    ])
  })

  test('a circle through its own new release', async () => {
    const a = pack('a@1.0.0', { flows: { all: ['flow b ^1 check'] } })
    const b = area(pack('b@1.0.0', { flows: { check: ['flow a ^1 all'] } }))
    expect((await needsOf(a, b)).needs).toEqual([])
    expect((await needsOf(a, asIfActive(b, a))).needs).toMatchObject([{ why: 'circle' }])
  })
})

describe('what a change does to those who use the package', () => {
  const user = pack('a@1.0.0', { flows: { all: ['flow b ^1 check'] } })
  const now = area(pack('b@1.0.0', { flows: { check: [] } }), pack('b@0.9.0', { flows: { check: [] } }))

  test('a new release that fits breaks nobody, one that lacks the flow does', async () => {
    expect(await consequencesFor([user], now, asIfActive(now, pack('b@1.1.0', { flows: { check: [] } })), 'b')).toEqual({ breaks: [], stay: [] })
    expect(await consequencesFor([user], now, asIfActive(now, pack('b@1.1.0', { flows: { look: [] } })), 'b')).toEqual({ breaks: [{ package: 'a', version: '1.0.0', messages: ['b 1.1.0 has no workflow "check".'] }], stay: [] })
  })

  test('a new major release leaves them with the one of before', async () => {
    expect(await consequencesFor([user], now, asIfActive(now, pack('b@2.0.0', { flows: { look: [] } })), 'b')).toEqual({ breaks: [], stay: [{ package: 'a', used: 'b', range: '^1', version: '1.0.0' }] })
  })

  test('without the active one nobody can use the package, without an older one only who is written for it', async () => {
    expect((await consequencesFor([user], now, without(now, 'b-1.0.0'), 'b')).breaks).toEqual([{ package: 'a', version: '1.0.0', messages: ['No release of "b" is active in this area.'] }])
    expect((await consequencesFor([user], now, without(now, 'b-0.9.0'), 'b')).breaks).toEqual([])
    const old = pack('d@1.0.0', { flows: { all: ['flow b ~0.9 check'] } })
    expect((await consequencesFor([user, old], now, without(now, 'b-0.9.0'), 'b')).breaks).toMatchObject([{ package: 'd' }])
  })

  test('what was broken before is not counted, and nor is a package that uses itself', async () => {
    const broken = pack('c@1.0.0', { flows: { all: ['flow b ^1 nothing'] } })
    expect(await consequencesFor([broken, pack('b@1.0.0', { flows: { all: ['flow b ^1 check'] } })], now, asIfActive(now, pack('b@1.1.0', { flows: { look: [] } })), 'b')).toEqual({ breaks: [], stay: [] })
  })

  test('a fourth level of a team that comes with the new release', async () => {
    const team = pack('a@1.0.0', { agents: { writer: ['expert b ^1'] } })
    const small = area(pack('b@1.0.0', { agents: { expert: ['one'], one: [] } }))
    const deep = pack('b@1.1.0', { agents: { expert: ['one'], one: ['two'], two: [] } })
    expect((await consequencesFor([team], small, asIfActive(small, deep), 'b')).breaks).toMatchObject([{ package: 'a', messages: [expect.stringContaining('4 levels')] }])
  })
})
