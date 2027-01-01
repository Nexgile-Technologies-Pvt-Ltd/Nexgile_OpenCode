/** Decisions of a person about single places that both changed (BLD-9), and single values that are put in the place of others. */
import { describe, expect, test } from 'bun:test'
import { parse } from 'yaml'
import { joinPackages, piecesOf, singleAt, singlesOf, withSingle, type Conflict, type Decision, type Side } from '../index.ts'

const TABLE = (one: string, two: string, three = '20') => `# What we grant
id: refund
title: Refunds
table:
  inputs: [days]
  rows:
    - { id: early, if: { days: "<= 14" }, then: { percent: ${one} } }   # by law
    - { id: later, if: { days: "<= 30" }, then: { percent: ${two} } }
    - { id: last, if: { days: "> 30" }, then: { percent: ${three} } }
`
const TEXT = (a: string, b: string, c: string) => `---\nname: letters\n---\n# Letters\n\n${a}\n\n${b}\n\n${c}\n`
const files = (all: Record<string, string>) => new Map(Object.entries(all))
const take = (conflicts: readonly Conflict[], side: (conflict: Conflict, at: number) => Side): Decision[] => conflicts.map((one, at) => ({ file: one.file, path: one.path, what: one.what, ...(one.nth !== undefined && { nth: one.nth }), take: side(one, at) }))
const conflictsOf = (result: ReturnType<typeof joinPackages>): Conflict[] => (result.kind === 'conflict' ? result.conflicts : [])

describe('decided one by one', () => {
  const base = files({ 'ontology/rules/refund.yaml': TABLE('100', '50'), 'skills/letters/SKILL.md': TEXT('Dear', 'Text', 'Bye'), 'agents/gone.yaml': 'id: gone\ntitle: Gone\n', 'documents/a.txt': 'one' })
  const theirs = files({ 'ontology/rules/refund.yaml': TABLE('90', '40', '10'), 'skills/letters/SKILL.md': TEXT('Hello', 'Text', 'Yours'), 'agents/new.yaml': 'id: new\ntitle: Theirs\n', 'documents/a.txt': 'two' })
  const mine = files({ 'ontology/rules/refund.yaml': TABLE('80', '30'), 'skills/letters/SKILL.md': TEXT('Good day', 'Text', 'Bye'), 'agents/gone.yaml': 'id: gone\ntitle: Kept\n', 'agents/new.yaml': 'id: new\ntitle: Mine\n', 'documents/a.txt': 'three' })
  const conflicts = conflictsOf(joinPackages(base, theirs, mine))

  test('each place is one conflict, and a row of a table is the whole row with both values', () => {
    expect(conflicts.map(({ file, path, what }) => [file, path.join('.'), what])).toEqual([
      ['agents/gone.yaml', '', 'deleted_by_them'], ['agents/new.yaml', '', 'file'], ['documents/a.txt', '', 'file'],
      ['ontology/rules/refund.yaml', 'table.rows.early', 'value'], ['ontology/rules/refund.yaml', 'table.rows.later', 'value'], ['skills/letters/SKILL.md', 'Dear', 'value'],
    ])
    expect(conflicts[3]).toMatchObject({ base: { then: { percent: 100 } }, theirs: { then: { percent: 90 } }, mine: { then: { percent: 80 } } })
  })

  test('some of them: the others are still asked, and nothing is joined in silence', () => {
    const decisions = take(conflicts, () => 'mine')
    for (let known = 0; known < decisions.length; known++) expect(conflictsOf(joinPackages(base, theirs, mine, decisions.slice(0, known)))).toEqual(conflicts.slice(known))
  })

  test('each place gets its own words, and what only one of them changed stays', () => {
    for (let sides = 0; sides < 1 << conflicts.length; sides++) {
      const side = (at: number): Side => (sides & (1 << at) ? 'mine' : 'theirs')
      const joined = joinPackages(base, theirs, mine, take(conflicts, (_, at) => side(at)))
      if (joined.kind !== 'joined') throw new Error('a conflict was left')
      const of = (file: string, at: number) => (side(at) === 'mine' ? mine : theirs).get(file)
      for (const [at, file] of ['agents/gone.yaml', 'agents/new.yaml', 'documents/a.txt'].entries()) expect(joined.files.get(file)).toBe(of(file, at))
      expect(joined.files.get('ontology/rules/refund.yaml')).toBe(TABLE(side(3) === 'mine' ? '80' : '90', side(4) === 'mine' ? '30' : '40', '10'))
      expect(joined.files.get('skills/letters/SKILL.md')).toBe(TEXT(side(5) === 'mine' ? 'Good day' : 'Hello', 'Text', 'Yours'))
    }
  })

  test('two places with one name are two, and a decision about another place or file decides nothing', () => {
    const three = (one: string, two: string) => `Same line\n${one}\n\nBetween\n\nSame line\n${two}\n`
    const both = [files({ 'skills/a/x.md': three('a', 'b') }), files({ 'skills/a/x.md': three('t1', 't2') }), files({ 'skills/a/x.md': three('m1', 'm2') })] as const
    const twice = conflictsOf(joinPackages(...both))
    expect(twice.map(({ path, nth }) => [path, nth])).toEqual([[['Same line'], undefined], [['Same line'], 1]])
    expect(joinPackages(...both, take(twice, (_, at) => (at === 0 ? 'mine' : 'theirs')))).toMatchObject({ kind: 'joined', files: files({ 'skills/a/x.md': three('m1', 't2') }) })
    const elsewhere = take(twice, () => 'mine').map((one) => ({ ...one, file: 'skills/b/x.md' }))
    expect(conflictsOf(joinPackages(...both, elsewhere))).toHaveLength(2)
    expect(conflictsOf(joinPackages(...both, take(twice, () => 'mine').map((one) => ({ ...one, what: 'order' as const }))))).toHaveLength(2)
  })

  test('two orders of the steps, and a file that nobody can take apart', () => {
    const flow = (...ids: string[]) => `id: w\nsteps:\n${ids.map((id) => `  - id: ${id}\n    title: ${id}\n`).join('')}`
    const order = [files({ 'workflows/w.yaml': flow('a', 'b', 'c') }), files({ 'workflows/w.yaml': flow('b', 'a', 'c') }), files({ 'workflows/w.yaml': flow('a', 'c', 'b') })] as const
    const [asked] = conflictsOf(joinPackages(...order))
    expect(asked).toMatchObject({ what: 'order', path: ['steps'], theirs: ['b', 'a', 'c'], mine: ['a', 'c', 'b'] })
    for (const side of ['theirs', 'mine'] as const) expect(joinPackages(...order, take([asked!], () => side))).toMatchObject({ files: side === 'mine' ? order[2] : order[1] })
    const odd = ['{ id: w, a: 1 }\n', '{ id: w, a: 2 }\n', '{ id: w, a: 3 }\n'].map((text) => files({ 'workflows/w.yaml': text })) as [Map<string, string>, Map<string, string>, Map<string, string>]
    const whole = conflictsOf(joinPackages(...odd))
    expect(whole).toEqual([{ file: 'workflows/w.yaml', path: [], what: 'file' }])
    for (const side of ['theirs', 'mine'] as const) expect(joinPackages(...odd, take(whole, () => side))).toMatchObject({ files: side === 'mine' ? odd[2] : odd[1] })
  })
})

describe('one value of a file', () => {
  const AGENT = `# The clerk
id: clerk
title: "Refund clerk"   # as the letter says it
limits:
  usd: 2.50   # a run
  steps: 20
connection: erp-test
text: |
  Dear customer,

  thank you.
after:
steps:
  - id: pay
    limit: { amount: 100, currency: EUR }
  - id: book
    limit: { amount: 5, currency: EUR }
plain: [a, b]
`
  test('is read by the fields and ids that lead there', () => {
    const read = (...path: string[]) => singleAt(AGENT, path)
    expect([read('title'), read('limits', 'usd'), read('steps', 'pay', 'limit', 'amount'), read('after'), read('plain', '1'), read('text')]).toEqual(['Refund clerk', 2.5, 100, null, 'b', 'Dear customer,\n\nthank you.\n'])
    expect([read('limits'), read('steps', 'none', 'limit'), read('nothing'), read('title', 'more'), singleAt('a: [', ['a']), singleAt('- x\n', ['0'])]).toEqual([undefined, undefined, undefined, undefined, undefined, 'x'])
  })

  test('gets another one, and every other letter of the file stays', () => {
    const cases: Array<[string[], string | number | boolean | null, string, string]> = [
      [['limits', 'usd'], 40, 'usd: 2.50   # a run', 'usd: 40   # a run'],
      [['connection'], 'erp-live', 'connection: erp-test', 'connection: erp-live'],
      [['title'], 'Clerk: "live", # 1', 'title: "Refund clerk"   # as', 'title: "Clerk: \\"live\\", # 1"   # as'],
      [['steps', 'pay', 'limit', 'amount'], 2000, 'amount: 100,', 'amount: 2000,'],
      [['steps', 'book', 'limit', 'currency'], 'a, b', 'amount: 5, currency: EUR', 'amount: 5, currency: "a, b"'],
      [['after'], 'pay', 'after:\n', 'after: pay\n'],
      [['connection'], 'yes', 'erp-test', 'yes'],
      [['connection'], '12', 'erp-test', '"12"'],
      [['connection'], '', 'erp-test', '""'],
      [['connection'], null, 'erp-test', 'null'],
      [['connection'], true, 'erp-test', 'true'],
      [['connection'], 'Zürich 发票', 'erp-test', 'Zürich 发票'],
    ]
    for (const [path, value, before, after] of cases) {
      const changed = withSingle(AGENT, path, value)
      expect(changed).toBe(AGENT.replace(before, after))
      expect(singleAt(changed!, path)).toBe(value)
    }
  })

  test('a text of several lines, both ways', () => {
    const short = withSingle(AGENT, ['text'], 'Hello')!
    expect([parse(short).text, parse(short).after]).toEqual(['Hello', null])
    const long = withSingle(short, ['connection'], 'one\ntwo: 3\n')!
    expect({ ...parse(long) }).toEqual({ ...parse(short), connection: 'one\ntwo: 3\n' })
    expect(withSingle(AGENT.replaceAll('\n', '\r\n'), ['text'], 'Hello')).toContain('text: Hello\r\nafter:')
  })

  test('nothing is changed where no single value stands', () => {
    expect([withSingle(AGENT, ['limits'], 1), withSingle(AGENT, ['nothing'], 1), withSingle('a: &x 1\nb: *x\n', ['a'], 2), withSingle('a: &x 1\nb: *x\n', ['b'], 2), withSingle('a: 1\na: 2\n', ['a'], 3)]).toEqual([null, null, null, null, null])
    expect(withSingle(AGENT, ['limits', 'steps'], 20)).toBe(AGENT)
  })

  test('all of them, without the ids', () => {
    expect(singlesOf(AGENT).map(({ path }) => path.join('.'))).toEqual(['title', 'limits.usd', 'limits.steps', 'connection', 'text', 'after', 'steps.pay.limit.amount', 'steps.pay.limit.currency', 'steps.book.limit.amount', 'steps.book.limit.currency', 'plain.0', 'plain.1'])
    for (const { path, value } of singlesOf(AGENT)) expect(singleAt(AGENT, path)).toBe(value)
    expect(singlesOf('[')).toEqual([])
    // what stands in a list without ids has no name of its own
    expect(singlesOf(AGENT, { named: true }).map(({ path }) => path.join('.'))).toEqual(singlesOf(AGENT).map(({ path }) => path.join('.')).filter((path) => !path.startsWith('plain.')))
  })
})

test('the pieces of a text are those that a join puts together', () => {
  expect(piecesOf('a.md', '---\nid: a\n---\nOne.\n\nTwo\nlines.\n')).toEqual(['---\nid: a\n---\n', 'One.\n', '\nTwo\nlines.\n'])
  expect(piecesOf('a.md', 'One.\n\nTwo.')).toEqual(['One.\n', '\nTwo.'])
  expect(piecesOf('a.py', 'a = 1\nb = 2')).toEqual(['a = 1\n', 'b = 2'])
  expect(piecesOf('a.cedar', 'permit(principal, action, resource);\nforbid(principal, action, resource);\n')).toHaveLength(2)
  expect(piecesOf('a.csv', 'a,b\n1,2\n')).toEqual(['a,b\n1,2\n'])
  expect(piecesOf('a.md', '')).toEqual([])
})
