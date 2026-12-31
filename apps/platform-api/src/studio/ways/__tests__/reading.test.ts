import { describe, expect, test } from 'bun:test'
import { keepSingles, putSingle, readSingles, settingsOf } from '../reading.ts'

const RULE = (limit: string, model = 'small', more = '') => `# What we grant\nid: refund\nlimit: ${limit}   # in EUR\nagent:\n  model: ${model}\n  to: [{ id: desk, address: a@example.test }]\n${more}`

describe('the values of a step stay when something comes', () => {
  const keep = (theirs: string, mine: string, base: string | null, places = [['limit'], ['agent', 'model']]) => keepSingles({ files: [{ path: 'rules/refund.yaml', places, theirs, mine, base }] })[0]!

  test('what comes and what both began with say it as the step does', () => {
    const { mine, base, differ } = keep(RULE('100'), RULE('5000', 'large', 'title: New\n'), RULE('5000', 'large'))
    expect(mine).toBe(RULE('100', 'small', 'title: New\n'))
    expect(base).toBe(RULE('100', 'small'))
    expect(differ).toEqual([['limit'], ['agent', 'model']])
  })
  test('a value that is the same in both is none that stays', () => {
    expect(keep(RULE('100'), RULE('100', 'large'), null)).toEqual({ path: 'rules/refund.yaml', mine: RULE('100'), base: null, differ: [['agent', 'model']] })
  })
  test('a place that one of the two does not have is a change like every other', () => {
    const without = 'id: refund\nagent: { model: large }\n'
    expect(keep(RULE('100'), without, RULE('100'))).toMatchObject({ mine: 'id: refund\nagent: { model: small }\n', differ: [['agent', 'model']] })
    expect(keep(without, RULE('7', 'large'), without)).toMatchObject({ mine: RULE('7', 'large'), differ: [] })
  })
  test('the item of a list is found by its id, wherever it stands', () => {
    const list = (...items: string[]) => `to:\n${items.map((one) => `  - ${one}\n`).join('')}`
    const [a, b] = ['{ id: desk, address: "live@example.test" }', '{ id: head, address: head@example.test }']
    expect(keep(list(a), list(b, '{ id: desk, address: test@example.test }'), null, [['to', 'desk', 'address']])).toMatchObject({ mine: list(b, a), differ: [['to', 'desk', 'address']] })
  })
  test('a file that cannot be read stays as it comes', () => {
    expect(keep(RULE('100'), 'limit: [', RULE('1'))).toMatchObject({ mine: 'limit: [', differ: [] })
    expect(keep('limit: [', RULE('5'), null)).toMatchObject({ mine: RULE('5'), differ: [] })
  })
  test('an empty value, a number as a word and a switch are values of their own', () => {
    const say = (value: string) => `limit: ${value}\n`
    for (const [theirs, mine] of [['null', '5'], ['"5"', '5'], ['true', 'false'], ['""', 'x'], ['0', 'null'], ['1.50', '2.5']]) expect(keep(say(theirs!), say(mine!), null, [['limit']])).toMatchObject({ mine: say(theirs!).replace('1.50', '1.5'), differ: [['limit']] })
  })
})

test('the values at places of a file, and none where a part of the file stands or nothing', () => {
  expect(readSingles({ files: [{ path: 'a.yaml', content: RULE('100'), places: [['limit'], ['agent'], ['agent', 'to', 'desk', 'address'], ['nothing']] }, { path: 'b.yaml', content: 'a: [', places: [['a']] }] })).toEqual([[{ value: 100 }, null, { value: 'a@example.test' }, null], [null]])
})

test('another value changes this value alone', () => {
  expect(putSingle({ content: RULE('100'), place: ['limit'], value: 250 })).toBe(RULE('250'))
  expect(putSingle({ content: RULE('100'), place: ['agent', 'model'], value: 'yes: no' })).toBe(RULE('100', '"yes: no"'))
  expect(putSingle({ content: RULE('100'), place: ['agent'], value: 'x' })).toBeNull()
})

describe('what can be a value of the step', () => {
  const look = (search = '', named: Array<{ file: string; path: string[] }> = [], limit = 100) => settingsOf({
    files: [['workflows/refund.yaml', RULE('100')], ['texts/letter.md', 'Hello'], ['tests/a.yaml', 'limit: 1'], ['notes/x.md', 'x'], ['connections/bank.yaml', `id: bank\npassword: ${['sk', 'live', '4eC39HqLyjWDarjtT1zdp7dc'].join('_')}\n`]], search, named, limit,
  })
  const said = ({ settings }: ReturnType<typeof look>) => settings.map(({ file, path }) => [file, ...path].join(' '))

  test('what most often differs comes first, whole files last; no tests, no notes, no key and no id', () => {
    expect(said(look())).toEqual([
      'workflows/refund.yaml limit', 'workflows/refund.yaml agent model', 'workflows/refund.yaml agent to desk address',
      'workflows/refund.yaml', 'texts/letter.md', 'connections/bank.yaml',
    ])
  })
  test('every word has to stand in the file, the place or the value', () => {
    expect(said(look('REFUND limit'))).toEqual(['workflows/refund.yaml limit'])
    expect(said(look('example.test'))).toEqual(['workflows/refund.yaml agent to desk address'])
    expect(look('nothing like that')).toEqual({ settings: [], total: 0 })
  })
  test('one that is named already is not there again, and nothing of a whole file that is', () => {
    expect(said(look('refund', [{ file: 'workflows/refund.yaml', path: ['limit'] }]))).not.toContain('workflows/refund.yaml limit')
    expect(said(look('refund', [{ file: 'workflows/refund.yaml', path: [] }]))).toEqual([])
  })
  test('the count is of all that fit', () => expect(look('', [], 2)).toMatchObject({ settings: [{ path: ['limit'] }, { path: ['agent', 'model'] }], total: 6 }))
})
