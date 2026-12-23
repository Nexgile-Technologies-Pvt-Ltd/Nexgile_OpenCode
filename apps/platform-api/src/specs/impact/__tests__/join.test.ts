/** The answers of a report's repositories as one (IMP-1.1): starts, doubles, order, what is over a group's limit, and which files are touched. */
import { describe, expect, test } from 'bun:test'
import { reachAnswer, type Reach, type ReachedCode } from '../answer.ts'
import { filesTouched, joinCode, nearness, type AskedRepository } from '../join.ts'
import type { PlannedStart } from '../starts.ts'

const SHOP = '00000000-0000-4000-8000-000000000001'
const PAY = '00000000-0000-4000-8000-000000000002'
const commit = 'c0de'.repeat(10)

const code = (over: Partial<ReachedCode> = {}): ReachedCode => ({ name: 'x', what: 'function', file: 'src/a.ts', line: 3, how: 'calls', steps: 1, through: null, in: null, test: false, print: 'p', from: [0], ...over })
const start = (over: Partial<Reach['starts'][number]> = {}): Reach['starts'][number] => ({ state: 'found', things: [], column: null, matches: [], direct: 1, total: 1, tests: null, risk: 'low', ...over })
const thing = (file: string, line: number, end = line) => ({ match: `${file}:${line}`, name: 'employees', what: 'table', file, line, end, in: null })
const reach = (over: Partial<Omit<Reach, 'groups'>> & { groups?: Partial<Reach['groups']> } = {}): Reach => {
  const none = { total: 0, entries: [] }
  return { state: 'answered', graph: { commit, builtAt: 1_000, newer: false }, starts: [start()], places: [], more: false, ...over, groups: { code: none, routes: none, jobs: none, tests: none, ...over.groups } }
}
const repo = (id: string, fullName: string, asked: number[], answer: Reach | null): AskedRepository => ({ gitRepositoryId: id, fullName, asked, reach: answer, url: (file, line, at) => `${fullName}/${at?.slice(0, 4)}/${file}#${line}` })
const name = (symbol: string): PlannedStart => ({ origin: 'name', name: symbol, gitRepositoryId: null, repository: null, rule: null, lines: null, ask: { symbol } })
const file = (path: string, repository: string | null = SHOP): PlannedStart => ({ origin: 'file', name: path, gitRepositoryId: repository, repository: 'acme/shop', rule: null, lines: null, ask: { file: path } })
const rule = (path: string, from: number, to: number): PlannedStart => ({ origin: 'rule', name: path, gitRepositoryId: SHOP, repository: 'acme/shop', rule: { id: 'r', ref: 'REQ-1', text: 'Pay.', feature: 'Pay', changed: true }, lines: { from, to }, ask: { file: path, from, to } })

describe('the starts of a report', () => {
  test('a name is what the repositories that have it say; the best answer wins', () => {
    const joined = joinCode(
      [name('employees'), name('odd'), name('twice'), name('later')],
      [
        repo(SHOP, 'acme/shop', [0, 1, 2, 3], reach({ starts: [start({ state: 'not_found', direct: 0, total: 0, risk: 'unknown' }), start({ state: 'not_found' }), start({ things: [thing('a.sql', 1)], direct: 2, total: 5, risk: 'medium' }), start({ state: 'late' })] })),
        repo(PAY, 'acme/pay', [0, 1, 2, 3], reach({ starts: [start({ state: 'choose', matches: [thing('b.sql', 9), thing('c.sql', 2)] }), start({ state: 'not_found' }), start({ things: [thing('b.sql', 9)], direct: 1, total: 1, risk: 'high' }), start({ state: 'not_found' })] })),
      ],
    )
    expect(joined.starts.map((s) => [s.state, s.repository, s.things.map((t) => t.match), s.direct, s.total, s.risk])).toEqual([
      ['choose', 'acme/pay', ['b.sql:9', 'c.sql:2'], 1, 1, 'low'],
      ['not_found', null, [], 2, 2, 'low'],
      ['found', null, ['a.sql:1', 'b.sql:9'], 3, 6, 'high'],
      // one repository was not looked at to the end: nobody can say that the name is nowhere
      ['not_asked', null, [], 0, 0, 'unknown'],
    ])
    expect(joined.starts[2]!.things.map((t) => t.url)).toEqual(['acme/shop/c0de/a.sql#1', 'acme/pay/c0de/b.sql#9'])
    expect(joined.missing).toEqual([{ reason: 'late', repository: 'acme/shop' }])
  })

  test('without an answer the starts are not asked, and the files they name are touched all the same', () => {
    const planned = [name('employees'), rule('src/pay.ts', 4, 9), file('src/new.ts'), file('x.ts', null)]
    const none = joinCode(planned, [repo(SHOP, 'acme/shop', [0, 1, 2], null)])
    expect(none.starts.map((s) => s.state)).toEqual(['not_asked', 'not_asked', 'not_asked', 'not_asked'])
    expect([...none.touched.get(SHOP)!.keys()]).toEqual(['src/pay.ts', 'src/new.ts'])
    expect(none.groups.code).toEqual({ total: 0, by: {}, entries: [] })
    // a file that the code does not have yet touches nothing
    const answered = joinCode(planned, [repo(SHOP, 'acme/shop', [0, 1, 2], reach({ starts: [start({ state: 'not_found' }), start(), start({ state: 'not_found' })] }))])
    expect([...answered.touched.get(SHOP)!.keys()]).toEqual(['src/pay.ts'])
  })
})

describe('the code of a report', () => {
  const planned = [name('employees'), file('src/a.ts')]

  test('goes by steps, kind and place, over all repositories, and says which start each comes from', () => {
    const joined = joinCode(planned, [
      repo(SHOP, 'acme/shop', [0, 1], reach({ starts: [start(), start()], groups: { code: { total: 2, entries: [code({ name: 'far', steps: 2 }), code({ name: 'near', from: [1] })] } } })),
      repo(PAY, 'acme/pay', [0], reach({ groups: { code: { total: 2, entries: [code({ name: 'reads', how: 'reads' }), code({ name: 'writes', how: 'writes', file: 'z.sql' })] }, jobs: { total: 1, entries: [code({ name: 'NIGHT', what: 'job' })] } } })),
    ])
    expect(joined.groups.code.entries.map((e) => [e.name, e.repository, e.from])).toEqual([['writes', 'acme/pay', [0]], ['reads', 'acme/pay', [0]], ['near', 'acme/shop', [1]], ['far', 'acme/shop', [0]]])
    expect(joined.groups.code).toMatchObject({ total: 4, by: { [SHOP]: 2, [PAY]: 2 } })
    expect(joined.groups.jobs).toMatchObject({ total: 1, entries: [{ name: 'NIGHT', url: `acme/pay/c0de/src/a.ts#3` }] })
  })

  test('the same code has the same key when its lines move, and two of one name in a file have different ones', () => {
    const keys = (rows: ReachedCode[]) => Object.fromEntries(joinCode(planned, [repo(SHOP, 'acme/shop', [0, 1], reach({ starts: [start(), start()], groups: { code: { total: rows.length, entries: rows } } }))]).groups.code.entries.map((e) => [e.line, e.key]))
    const before = keys([code({ line: 3 }), code({ line: 20 }), code({ line: 5, name: 'y' })])
    const after = keys([code({ line: 25, steps: 1 }), code({ line: 8, steps: 2 }), code({ line: 10, name: 'y' })])
    expect(new Set(Object.values(before)).size).toBe(3)
    expect([after[8], after[25], after[10]]).toEqual([before[3], before[20], before[5]])
    expect(Object.values(keys([code({ file: 'src/b.ts' })]))[0]).not.toBe(before[3])
  })

  test('a group lists 200 and counts all, also what the runner had cut', () => {
    const rows = (n: number, at: string) => Array.from({ length: n }, (_, i) => code({ name: `${at}${i}`, line: i + 1, file: `${at}.ts` }))
    const joined = joinCode(planned, [repo(SHOP, 'acme/shop', [0, 1], reach({ starts: [start(), start()], more: true, groups: { code: { total: 900, entries: rows(200, 'a') } } })), repo(PAY, 'acme/pay', [0], reach({ groups: { code: { total: 30, entries: rows(30, 'b') } } }))])
    expect(joined.groups.code.entries).toHaveLength(200)
    expect(joined.groups.code).toMatchObject({ total: 930, by: { [SHOP]: 900, [PAY]: 30 } })
    expect(joined.missing).toEqual([{ reason: 'more', repository: 'acme/shop' }])
  })
})

describe('the files of a report', () => {
  const joined = joinCode([rule('db/pay.pkb', 4, 9), name('employees')], [
    repo(SHOP, 'acme/shop', [0, 1], reach({
      starts: [start({ things: [thing('db/pay.pkb', 2, 12)] }), start({ things: [thing('db/tables.sql', 1, 6)] })],
      places: [{ file: 'db/pay.pkb', start: 20, end: 30, steps: 1 }, { file: 'web/pay.ts', start: 5, end: 8, steps: 2 }, { file: 'web/pay.ts', start: 40, end: 44, steps: 3 }],
    })),
  ])

  test('each once, with their folders', () => {
    expect(filesTouched(joined.touched)).toEqual({ files: 3, modules: 2 })
  })

  test('lines are in touched code, beside it, or in no touched file; the nearest counts', () => {
    const near = (path: string, from: number, to = from) => nearness(joined.touched, SHOP, path, { from, to })
    expect(near('db/pay.pkb', 5)).toEqual({ steps: 0, inside: true })
    expect(near('db/pay.pkb', 28, 33)).toEqual({ steps: 1, inside: true })
    expect(near('db/pay.pkb', 15)).toEqual({ steps: 0, inside: false })
    expect(near('web/pay.ts', 41)).toEqual({ steps: 3, inside: true })
    expect(near('web/pay.ts', 100)).toEqual({ steps: 2, inside: false })
    expect(near('web/other.ts', 1)).toBeNull()
    expect(nearness(joined.touched, PAY, 'db/pay.pkb', { from: 5, to: 5 })).toBeNull()
  })
})

describe('the answer of a runner', () => {
  test('what does not read is left out; an answer about other starts, or of another form, is none', () => {
    const good = { state: 'answered', graph: { commit: 'odd', builtAt: 5, files: 3, newer: false }, starts: [{ ...start(), risk: 'huge' }], groups: { code: { total: 2, entries: [code(), { ...code(), file: '../../etc/passwd' }] }, routes: { total: 0, entries: [] }, jobs: { total: 0, entries: [] }, tests: { total: 0, entries: [] } }, places: [{ file: '/etc/passwd', start: 1, end: 2, steps: 1 }, { file: 'a.ts', start: 1, end: 2, steps: 1 }], more: false }
    expect(reachAnswer(good, 1)).toMatchObject({ graph: { commit: null }, starts: [{ risk: 'unknown' }], groups: { code: { total: 2, entries: [{ name: 'x' }] } }, places: [{ file: 'a.ts' }] })
    expect(reachAnswer(good, 2)).toBeNull()
    for (const bad of [null, 'x', {}, { state: 'answered' }, { ...good, groups: {} }]) expect(reachAnswer(bad, 1)).toBeNull()
    expect(reachAnswer({ state: 'failed', code: 'something_new' }, 1)).toEqual({ state: 'failed', code: 'engine_error' })
  })
})
