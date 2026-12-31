/** What a check says about an answer, without a word of what stands in it (RDY-3). */
import { describe, expect, test } from 'bun:test'
import { about } from '../round.ts'
import { apart, type Checked, copyOf, countsOf, DIFFERENCES, isKnown, joined, lacks, missing, readBack, Recorder, sayDifference, sayRecord, shapeOf, together, unlike, unlikeCopy, written } from '../index.ts'

const TASK = { id: 7, title: 'Call Kim', done: false, due: null, tags: ['a'], owner: { name: 'Mia', mail: 'mia@acme.test' }, notes: [] }

describe('the form of an answer', () => {
  test('has the names and the kinds, and nothing that stands there', () => {
    const form = written(shapeOf(TASK))
    expect(form).toEqual({ id: 'number', title: 'text', done: 'yes_no', due: 'empty', tags: ['text'], owner: { name: 'text', mail: 'text' }, notes: [] })
    expect(JSON.stringify(form)).not.toContain('Kim')
  })
  test('of several answers is what holds for all of them', () => {
    const both = joined(shapeOf(TASK), shapeOf({ ...TASK, due: '2027-01-04', owner: null, notes: [{ text: 'x' }], more: 1 }))
    expect(written(both)).toEqual({ id: 'number', title: 'text', done: 'yes_no', due: 'empty|text', tags: ['text'], owner: { '|': 'empty', '{}': { name: 'text', mail: 'text' } }, notes: [{ text: 'text' }], 'more?': 'number' })
    // what lies in the file is the same again
    expect(readBack(written(both))).toEqual(both)
  })
  test('is one for all fields that the system has given a number for a name', () => {
    const document = (...ids: string[]) => ({ headers: Object.fromEntries(ids.map((id) => [id, { headerId: id, content: [] }])), named: { price: { name: 'price' }, 'nexgile_call n1vxpji0 974cd45f-0c0d-5fed-944a-818d8c27dbb0': { name: 'x' } } })
    const form = written(shapeOf(document('kix.0ffef3bad483', 'kix.b66aabfcfd')))
    expect(form).toEqual({ headers: { '*?': { headerId: 'text', content: [] } }, named: { price: { name: 'text' }, '*?': { name: 'text' } } })
    expect(readBack(form)).toEqual(shapeOf(document('kix.1')))
    // others there, or none
    expect(apart(readBack(form), document('kix.abcdef'))).toEqual([])
    expect(apart(readBack(form), { ...document(), named: { price: { name: 'x' } } })).toEqual([])
    expect(apart(readBack(form), { ...document(), headers: { 'kix.1': { headerId: 7, content: [] } } })).toMatchObject([{ what: 'kind', at: 'headers.*.headerId', ours: 'text', theirs: 'number' }])
  })
  test('goes no deeper than twelve levels', () => {
    let deep: unknown = 'x'
    for (let at = 0; at < 30; at++) deep = { deep }
    expect(JSON.stringify(written(shapeOf(deep))).match(/deep/g)!.length).toBe(12)
  })
})

describe('where a real answer is not as the copy', () => {
  const copy = shapeOf({ data: [TASK] })
  const at = (task: object, how = {}) => apart(copy, { data: [task] }, how).map(({ what, at, ours, theirs }) => `${what} ${at}: ${ours} / ${theirs}`)
  test('nothing, when it has more than the copy', () => {
    expect(at({ ...TASK, colour: 'red' })).toEqual([])
  })
  test('a field that is not there, with the name that it could have now', () => {
    const { title: _, ...rest } = TASK
    expect(at({ ...rest, title_text: 'Call Kim', displayName: 'x', shoeSize: '43' })).toEqual(['missing data.*.title: text / title_text, displayName'])
  })
  test('something else in a field, and a field without a value', () => {
    expect(at({ ...TASK, id: '7', done: null })).toEqual(['kind data.*.id: number / text', 'empty data.*.done: yes_no / empty'])
  })
  test('nothing, where the copy never has a value: it does not know what belongs there', () => {
    const never = shapeOf({ assignee: null, due: null })
    expect(apart(never, { assignee: { name: 'x' }, due: '2027-04-01' })).toEqual([])
    expect(apart(never, { due: null })).toMatchObject([{ what: 'missing', at: 'assignee' }])
    expect(apart(joined(never, shapeOf({ assignee: 'x', due: null })), { assignee: { name: 'x' }, due: 7 })).toMatchObject([{ what: 'kind', at: 'assignee', ours: 'empty|text', theirs: 'object' }])
  })
  test('each place once, however many entries there are', () => {
    expect(apart(copy, { data: Array.from({ length: 300 }, () => ({ ...TASK, id: 'x' })) })).toHaveLength(1)
  })
  test('no name that a person can have given a field', () => {
    const { title: _, ...rest } = TASK
    expect(at({ ...rest, 'Kim Kunde, 030 12345': 'x', 'kim@kunde.test': 'x', Kunde: 'x', kim_kunde: 'x', 'mail.kunde': 'x' })).toEqual(['missing data.*.title: text / '])
  })
  test('nothing below a place whose fields a company names itself', () => {
    expect(apart(shapeOf({ properties: { Colour: 'x' } }), { properties: { Farbe: 'x' } }, { ownNames: ['properties'] })).toEqual([])
    const own = { id: 1, customfield_10051: 'x', Region__c: 'x', 'Order number': 1, new_machine: 'x', '2e9df15f-cec7-5d89': 'ok' }
    expect(apart(shapeOf(own), { id: 1 }, { ownFields: /^new_/ })).toEqual([])
    expect(apart(shapeOf(own), { id: 1 })).toMatchObject([{ what: 'missing', at: 'new_machine' }])
  })
})

describe('the record of a copy', () => {
  test('knows each request by its line and its status, and how each action can end', () => {
    const recorder = new Recorder()
    recorder.hears({ line: 'GET /tasks/{task}', status: 200, value: TASK })
    recorder.hears({ line: 'GET /tasks/{task}', status: 404, value: { error: 'none' } })
    recorder.hears({ line: 'DELETE /tasks/{task}', status: 204, value: undefined })
    recorder.ended('read-task', 'not_found')
    recorder.ended('read-task', 'done')
    const copy = copyOf(JSON.parse(sayRecord(recorder.record)))
    expect([copy.statusesOf('GET /tasks/{task}'), copy.endsOf('read-task'), copy.endsOf('other')]).toEqual([[200, 404], ['done', 'not_found'], []])
    expect([copy.shapeOf('DELETE /tasks/{task}', 204), copy.shapeOf('DELETE /tasks/{task}', 200), copy.shapeOf('GET /tasks/{task}', 200)]).toEqual([null, undefined, shapeOf(TASK)])
  })
  test('what is different in each page of a list is one difference', () => {
    const recorder = new Recorder()
    recorder.hears({ line: 'GET /tasks', status: 200, value: { tasks: [TASK] } })
    const { owner: _, ...without } = TASK
    const page = { line: 'GET /tasks', status: 200, value: { tasks: [without] } }
    const copy = copyOf(recorder.record)
    expect(unlikeCopy(copy, [page, page, { ...page, line: 'GET /others' }])).toEqual([{ what: 'missing', line: 'GET /tasks', at: 'tasks.*.owner', ours: 'object', theirs: '' }])
  })
  test('an answer that is empty now and then can be empty, whichever came first', () => {
    for (const values of [[undefined, { a: 1 }], [{ a: 1 }, undefined]]) {
      const recorder = new Recorder()
      for (const value of values) recorder.hears({ line: 'GET /x', status: 200, value })
      expect(recorder.record.lines['GET /x']!['200']).toEqual({ '|': 'empty', '{}': { a: 'number' } })
    }
  })
})

describe('something that is missing', () => {
  const none = missing({ why: 'before', about: 'make-task' })
  test('is found again in whatever was made with it, and by a question that names it', () => {
    const { task } = none
    for (const input of [{ task }, { list: [{ of: task.owner.name }] }, { link: `https://example.com/${task}` }, about(task, () => true)]) expect(lacks(input)).toEqual({ why: 'before', about: 'make-task' })
    expect([lacks({ task: 'T-1' }), lacks(null), lacks(about('T-1', () => true))]).toEqual([null, null, null])
  })
  test('can be awaited, walked over and asked like a list', async () => {
    expect([lacks(await none), [...none], none.length, lacks(none.find(() => true))]).toEqual([{ why: 'before', about: 'make-task' }, [], 0, { why: 'before', about: 'make-task' }])
  })
})

test('an output is held against what a round expects, by the names that it says', () => {
  expect(unlike(TASK, { title: 'Call Kim', owner: { name: 'Mia' }, tags: (all: string[]) => all.length === 1 })).toBeNull()
  expect([unlike(TASK, { owner: { name: 'Eddie' } }), unlike(TASK, { tags: ['b'] }), unlike(null, { a: 1 }), unlike([1], [1, 2])]).toEqual(['owner.name', 'tags.0', '', ''])
})

test('several tries of the same: a difference counts more than a no, and that more than a yes', () => {
  const one = (state: Checked['state'], more: Partial<Checked> = {}): Checked => ({ kind: 'action', name: 'read-task', state, why: null, about: null, differences: [], ms: 10, times: 1, ...more })
  const late = { what: 'late', line: null, at: null, ours: '1 s', theirs: '9 s' } as const
  expect(together(one('works'), one('differs', { differences: [late], ms: 30 }))).toMatchObject({ state: 'differs', ms: 30, times: 2, differences: [late] })
  expect(together(one('refused', { why: 'right_missing' }), one('works'))).toMatchObject({ state: 'refused', why: 'right_missing' })
  expect(together(one('works'), one('not_tried', { why: 'before', ms: null }))).toMatchObject({ state: 'works', ms: 10 })
  expect(together(one('works', { isOnlyAsked: true }), one('works')).isOnlyAsked).toBeUndefined()
  expect(countsOf([one('works'), one('works'), one('differs')])).toEqual({ works: 2, refused: 0, differs: 1, not_tried: 0 })
})

test('each kind of difference has a sentence, and a known one is told no more', () => {
  const said = DIFFERENCES.map((what) => sayDifference({ what, line: 'GET /x', at: 'data.title', ours: 'text', theirs: 'number' }))
  expect(new Set(said).size).toBe(DIFFERENCES.length)
  expect(said.filter((one) => one.length < 10)).toEqual([])
  expect(isKnown('asana', 'read-task', { what: 'missing', line: 'GET /x', at: 'a', ours: '', theirs: '' })).toBe(false)
})
