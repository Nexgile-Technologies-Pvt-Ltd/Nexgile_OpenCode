/** With what a check that changes nothing asks: with what lies in the account already (RDY-3). */
import { describe, expect, test } from 'bun:test'
import { Around, type Wanted } from '../around.ts'
import type { There } from '../round.ts'

const TODAY = Date.parse('2027-01-04T09:00:00Z')
const TEXT = { type: 'string' as const }
const wanted = (required: string[], more: Wanted['input']['properties'] = {}, choices: Record<string, string> = {}): Wanted => ({ input: { type: 'object', properties: { ...Object.fromEntries(required.map((name) => [name, TEXT])), ...more }, required }, choices })
const around = (given: Record<string, string> = {}): Around => new Around(given, { name: 'Mia', id: 'u1' }, TODAY)

describe('what an answer has shown', () => {
  test('fits another action by the names of its fields', () => {
    const it = around()
    expect(it.inputsFor(wanted(['task']))).toEqual([])
    it.sees([{ task: 't1', title: 'Call Kim' }, { task: 't2', title: 'Order a part' }], {})
    expect(it.inputsFor(wanted(['task']))).toEqual([{ task: 't1' }, { task: 't2' }])
    expect(it.inputsFor(wanted(['message']))).toEqual([])
  })
  test('stays with what somebody had to say to see it: an issue is one of its repository', () => {
    const it = around()
    it.sees([{ issue: 7 }], { repo: 'acme/a' })
    it.sees([{ issue: 9 }], { repo: 'acme/b' })
    expect(it.inputsFor(wanted(['repo', 'issue']))).toEqual([{ repo: 'acme/a', issue: '7' }, { repo: 'acme/b', issue: '9' }])
  })
  test('also lies deeper: the file of a comment of a task', () => {
    const it = around()
    it.sees({ task: 't1', comments: [{ comment: 'c1', files: [{ file: 'f1', name: 'a.pdf' }] }] }, {})
    expect(it.inputsFor(wanted(['task', 'file']))).toEqual([{ task: 't1', file: 'f1' }])
  })
  test('is used with what else belongs there, such as the library of a file, after the plain question', () => {
    const it = around()
    it.sees([{ file: 'f1' }], { library: 'l1' })
    expect(it.inputsFor(wanted(['file'], { library: TEXT }))).toEqual([{ file: 'f1' }, { file: 'f1', library: 'l1' }])
  })
  test('goes from the smallest file to the largest, and a folder comes last', () => {
    const it = around()
    it.sees([{ file: 'folder', kind: 'folder' }, { file: 'large', size: 9_000_000 }, { file: 'small', size: 10 }], {})
    expect(it.inputsFor(wanted(['file'])).map(({ file }) => file)).toEqual(['small', 'large', 'folder'])
  })
  test('has the kind that the field takes: a number, a list, and never a whole thing', () => {
    const it = around()
    it.sees([{ number: '12', people: { a: 1 }, label: 'red' }], {})
    expect(it.inputsFor(wanted(['number'], { number: { type: 'integer' } }))).toEqual([{ number: 12 }])
    expect(it.inputsFor(wanted(['label'], { label: { type: 'array', items: TEXT } }))).toEqual([{ label: ['red'] }])
    expect(it.inputsFor(wanted(['people']))).toEqual([])
  })
  test('is at most 300 things, so a large account needs no more memory than a small one', () => {
    const it = around()
    it.sees(Array.from({ length: 100_000 }, (_, index) => ({ task: `t${index}` })), {})
    expect(it.inputsFor(wanted(['task']))).toHaveLength(300)
  })
})

describe('what nobody has to know', () => {
  test('is a day of the last week, a day until tomorrow, the first of some choices, and a word that stands there', () => {
    const it = around()
    it.sees([{ title: 'Ab 12 Order a part' }], {})
    const input = it.inputsFor(wanted(['from', 'until', 'kind', 'words'], { from: { type: 'string', format: 'date' }, until: { type: 'string', format: 'date-time' }, kind: { type: 'string', enum: ['open', 'closed'] } }))
    expect(input).toEqual([{ from: '2026-12-28', until: '2027-01-05T09:00:00.000Z', kind: 'open', words: 'Order' }])
  })
  test('goes behind what somebody has named for the check', () => {
    const it = around({ channel: 'C1', words: 'invoice' })
    it.sees([{ channel: 'C2' }], {})
    expect(it.inputsFor(wanted(['channel', 'words']))).toEqual([{ channel: 'C1', words: 'invoice' }, { channel: 'C2', words: 'invoice' }])
  })
  test('is tried one after the other, when an action has to hear what to look for', () => {
    const it = around()
    it.sees([{ mail: 'mia@acme.test' }], {})
    const action = wanted([], { words: TEXT, since: { type: 'string', format: 'date' }, mail: TEXT })
    expect(it.narrower(action, {}, {})).toEqual([{ words: 'test' }, { since: '2026-12-28' }, { mail: 'mia@acme.test' }])
  })
})

describe('the choices of a system', () => {
  const PROJECT = { project: 'needed' } as const
  test('come from the one before: the states of a project, once a project is known', () => {
    const it = around()
    expect([it.withinFor({}), it.withinFor(PROJECT)]).toEqual([[{}], []])
    it.seesChoices('project', {}, [{ value: 'p1' }, { value: 'p2' }, { title: 'no value' }])
    expect(it.withinFor(PROJECT)).toEqual([{ project: 'p1' }, { project: 'p2' }])
    it.seesChoices('state', { project: 'p2' }, [{ value: 's1' }])
    expect(it.withinFor({ project: 'needed', state: 'needed' })).toEqual([{ project: 'p2', state: 's1' }])
  })
  test('fill a field that takes one of them, and fit the thing', () => {
    const it = around()
    it.seesChoices('list', { board: 'b1' }, [{ value: 'l1' }])
    it.seesChoices('list', { board: 'b2' }, [{ value: 'l2' }])
    it.sees([{ board: 'b2' }], {})
    expect(it.inputsFor(wanted(['board', 'to'], {}, { to: 'list' }))).toEqual([{ board: 'b2', to: 'l2' }])
  })
})

describe('what a round says for itself', () => {
  const asks = (there: There, required: string[] = []) => {
    const it = around({ channel: 'C1' })
    it.sees([{ file: 'f1', name: 'a.txt' }, { file: 'f2', name: 'costs.xlsx' }], {})
    return it.inputsFor(wanted(required, { filter: TEXT }), there)
  }
  test('goes before everything else', () => {
    expect(asks({ filter: 'all' })).toEqual([{ filter: 'all' }])
  })
  test('is asked for each thing, and may say no', () => {
    expect(asks(({ name, file }) => (/xlsx$/.test(name ?? '') ? { file } : null), ['file'])).toEqual([{ file: 'f2' }])
    expect(asks(({ never }) => ({ file: never }), ['file'])).toEqual([])
  })
  test('knows the account, the day, and one of what is known', () => {
    expect(asks((_, { account, day, any }) => ({ filter: `${account.name} ${account.id} ${day(2)} ${any('file')} ${any('no')}` }))).toEqual([{ filter: 'Mia u1 2027-01-06T09:00:00.000Z f1 undefined' }])
  })
  test('can be several, in their order', () => {
    expect(asks([{ filter: 'xlsx' }, {}])).toEqual([{ filter: 'xlsx' }, {}])
  })
})
