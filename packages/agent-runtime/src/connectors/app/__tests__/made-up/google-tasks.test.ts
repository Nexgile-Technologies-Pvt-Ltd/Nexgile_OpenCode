/** The lists of tasks of a person: https://developers.google.com/workspace/tasks/reference/rest */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, EDDIE, googleWorld, MIA } from './google-world.ts'

const w = googleWorld()
const all = () => w.state().task_lists as any[]
const titles = async (input: JsonObject = {}): Promise<string[]> => ((await w.out('find-tasks', input)) as any[]).map(({ title }) => title)
/** A list of its own, with these tasks from the first to the last. */
async function list(title: string, ...tasks: string[]): Promise<{ list: string; tasks: string[] }> {
  const { list: id } = await w.out('make-task-list', { title })
  const made: string[] = []
  for (const one of tasks) made.push((await w.out('make-task', { title: one, list: id, ...(made.length > 0 && { behind: made.at(-1)! }) })).task)
  return { list: id, tasks: made }
}

describe('a task', () => {
  test('with a title, a day and a note, in the list that everybody has', async () => {
    const made = await w.out('make-task', { title: '  Call   Kim 🎉 ', note: 'About the price:\n9,400 EUR', due: '2027-03-26' })
    expect(made).toEqual({
      task: expect.stringMatching(/^[\w=-]+\/[\w=-]+$/), title: 'Call Kim 🎉', note: 'About the price:\n9,400 EUR', due: '2027-03-26', isDone: false, doneAt: null, list: expect.any(String), below: null, from: null,
      changedAt: '2027-03-22T09:00:00.000Z', link: expect.any(String),
    })
    expect(await w.out('find-tasks', {})).toEqual([made])
    expect(await w.out('make-task', { title: 'Without a day' })).toMatchObject({ note: '', due: null })
  })
  test('is changed, and gets back what it was', async () => {
    const { task } = await w.out('make-task', { title: 'Call Kim', note: 'Soon', due: '2027-03-26' })
    const { before, ...now } = await w.out('change-task', { task, title: 'Write to Kim', due: '2027-04-01' })
    expect(now).toMatchObject({ task, title: 'Write to Kim', note: 'Soon', due: '2027-04-01' })
    expect(before).toEqual({ title: 'Call Kim', note: 'Soon', due: '2027-03-26' })
    expect(await w.out('put-task-back', { task, before })).toMatchObject({ title: 'Call Kim', note: 'Soon', due: '2027-03-26' })
    expect(await w.out('change-task', { task, withoutDay: true, note: '' })).toMatchObject({ title: 'Call Kim', note: '', due: null, before: { note: 'Soon', due: '2027-03-26' } })
    const second = await w.out('make-task', { title: 'No day' })
    const changed = await w.out('change-task', { task: second.task, due: '2027-03-30' })
    expect(await w.out('put-task-back', { task: second.task, before: changed.before })).toMatchObject({ due: null })
    await w.refused('change-task', { task }, /Say what is to be different/)
  })
  test('is finished and open again, and twice is as once', async () => {
    const { task } = await w.out('make-task', { title: 'Call Kim' })
    w.later(60_000)
    const done = await w.out('finish-task', { task })
    expect(done).toMatchObject({ isDone: true, doneAt: '2027-03-22T09:01:00.000Z' })
    w.later(60_000)
    expect(await w.out('finish-task', { task })).toMatchObject({ isDone: true })
    expect(await titles({ isDone: false })).toEqual([])
    expect(await titles({ isDone: true })).toEqual(['Call Kim'])
    expect(await w.out('open-task-again', { task })).toMatchObject({ isDone: false, doneAt: null })
    expect(await titles({ isDone: false })).toEqual(['Call Kim'])
  })
  test('is deleted and comes back with everything', async () => {
    const { tasks: [task] } = await list('Offers', 'Call Kim')
    await w.done('change-task', { task: task!, note: 'Soon', due: '2027-03-26' })
    expect(await w.out('delete-task', { task: task! })).toEqual({ task })
    expect(await titles()).toEqual([])
    await w.refused('change-task', { task: task!, title: 'x' }, /is deleted/)
    expect(await w.out('bring-task-back', { task: task! })).toMatchObject({ task, title: 'Call Kim', note: 'Soon', due: '2027-03-26', isDone: false })
    expect(await titles()).toEqual(['Call Kim'])
  })
  test('that is not there, and numbers that are none', async () => {
    const { task } = await w.out('make-task', { title: 'Call Kim' })
    const [own] = String(task).split('/')
    expect(await w.ask('finish-task', { task: `${own}/bm9ib2R5` })).toMatchObject({ code: 'not_found' })
    for (const wrong of ['x', '../lists/a', 'a/b/c', '@default']) await w.refused('finish-task', { task: wrong }, /no number of a task/)
    await w.refused('make-task', { title: '   ' }, /title/)
    await w.refused('make-task', { title: 'x', list: 'Nowhere' }, /no list "Nowhere"/)
    await w.refused('make-task', { title: 'x', due: '31.12.2027' }, /due/)
  })
})

describe('where a task stands', () => {
  test('below another one, behind another one, and back', async () => {
    const { list: id, tasks: [a, b, c] } = await list('Offers', 'A', 'B', 'C')
    expect(await titles({ list: id })).toEqual(['A', 'B', 'C'])
    const moved = await w.out('move-task', { task: c!, below: a! })
    expect(moved).toMatchObject({ task: c, below: a, before: { list: id, below: null, behind: b } })
    expect(await titles({ list: id })).toEqual(['A', 'C', 'B'])
    await w.done('move-task-back', { task: moved.task, before: moved.before })
    expect(await titles({ list: id })).toEqual(['A', 'B', 'C'])
    const up = await w.out('move-task', { task: c! })
    expect(await titles({ list: id })).toEqual(['C', 'A', 'B'])
    await w.done('move-task-back', { task: up.task, before: up.before })
    expect(await titles({ list: id })).toEqual(['A', 'B', 'C'])
    await w.done('move-task', { task: a!, behind: b! })
    expect(await titles({ list: id })).toEqual(['B', 'A', 'C'])
    await w.refused('move-task', { task: a!, behind: a! }, /beside itself/)
  })
  test('in another list, and back', async () => {
    const [from, to] = [await list('Offers', 'A', 'B', 'C'), await list('Orders 🎉', 'X')]
    const moved = await w.out('move-task', { task: from.tasks[1]!, list: 'orders 🎉', behind: to.tasks[0]! })
    expect(moved).toMatchObject({ list: 'Orders 🎉', before: { list: from.list, below: null, behind: from.tasks[0]! } })
    expect(await titles({ list: from.list })).toEqual(['A', 'C'])
    expect(await titles({ list: to.list })).toEqual(['X', 'B'])
    await w.done('move-task-back', { task: moved.task, before: moved.before })
    expect(await titles({ list: from.list })).toEqual(['A', 'B', 'C'])
    expect(await titles({ list: to.list })).toEqual(['X'])
    await w.refused('move-task', { task: from.tasks[0]!, list: to.list, below: from.tasks[1]! }, /another list/)
  })
  test('is made below or behind one', async () => {
    const { list: id, tasks: [a, b] } = await list('Offers', 'A', 'B')
    expect(await w.out('make-task', { title: 'A1', below: a! })).toMatchObject({ below: a, list: 'Offers' })
    await w.done('make-task', { title: 'A and a half', behind: a! })
    expect(await titles({ list: id })).toEqual(['A', 'A1', 'A and a half', 'B'])
    await w.refused('make-task', { title: 'x', list: (await list('Orders')).list, below: b! }, /another list/)
  })
})

describe('lists', () => {
  test('are made once, shown, and deleted only when nothing is in them', async () => {
    const { list: id } = await w.out('make-task-list', { title: 'Offers' })
    await w.refused('make-task-list', { title: ' Offers ' }, /There is a list "Offers" already/)
    const { list: other } = await w.out('make-task-list', { title: 'Offers', sameName: 'keep_both' })
    expect(other).not.toBe(id)
    await w.refused('find-tasks', { list: 'Offers' }, /more than one list "Offers"/)
    expect((await w.out('list-task-lists', {}) as any[]).map(({ title }) => title)).toEqual([expect.any(String), 'Offers', 'Offers'])
    const { task } = await w.out('make-task', { title: 'A', list: id })
    await w.refused('delete-task-list', { list: id }, /There are tasks in this list/)
    await w.done('finish-task', { task })
    await w.refused('delete-task-list', { list: id }, /There are tasks in this list/)
    await w.done('delete-task', { task })
    await w.done('delete-task-list', { list: id })
    await w.done('delete-task-list', { list: id })
    expect((await w.out('list-task-lists', {}) as any[]).map(({ list: one }) => one)).toEqual([expect.any(String), other])
  })
  test('of more than a hundred tasks, by words, by day, and by what is done', async () => {
    for (let i = 1; i <= 130; i++) await w.tell('task', { list: 'Long', title: `Task ${i}${i % 10 === 0 ? ' for Kim' : ''}`, due: `2027-03-${String((i % 28) + 1).padStart(2, '0')}`, ...(i % 2 === 0 && { done: true }), ...(i % 13 === 0 && { notes: 'About the PRICE' }) })
    const found = async (input: JsonObject) => (await w.done('find-tasks', { list: 'Long', ...input }, { operation: undefined } as never).catch(() => w.done('find-tasks', { list: 'Long', ...input }))).output as any[]
    expect(await found({ words: 'kim' })).toHaveLength(13)
    expect(await found({ words: 'price' })).toHaveLength(10)
    expect(await found({ words: 'KIM task', isDone: true })).toHaveLength(13)
    expect(await found({ words: 'kim', isDone: false })).toHaveLength(0)
    const week = await found({ dueFrom: '2027-03-10', dueUntil: '2027-03-11' })
    expect(new Set(week.map(({ due }) => due))).toEqual(new Set(['2027-03-10', '2027-03-11']))
    expect(week).toHaveLength(10)
  })
  test('show what came out of a document or a chat, and what only a person may change of it', async () => {
    await w.tell('task', { title: 'From the minutes', from: 'document' })
    await w.tell('task', { title: 'From the room', from: 'space' })
    const found = await w.out('find-tasks', {}) as any[]
    expect(found.map(({ title, from }) => [title, from]).sort()).toEqual([['From the minutes', 'document'], ['From the room', 'chat']])
    await w.done('finish-task', { task: found.find(({ from }) => from === 'document').task })
    await w.refused('change-task', { task: found.find(({ from }) => from === 'document').task, note: 'x' }, /comes from a document/)
  })
  test('belong to the person for whom the action is done', async () => {
    await w.done('make-task', { title: 'Mine' })
    await w.done('make-task', { title: 'Of Eddie', person: EDDIE })
    expect(await titles()).toEqual(['Mine'])
    expect(await titles({ person: EDDIE })).toEqual(['Of Eddie'])
    expect(all().filter(({ tasks }) => tasks.length > 0).map(({ person }) => person).sort()).toEqual([EDDIE, MIA].sort())
    const [mine] = await w.out('find-tasks', {}) as any[]
    expect(await w.ask('finish-task', { task: mine.task, person: ADAM })).toMatchObject({ code: 'not_found' })
  })
})

describe('a line that breaks', () => {
  const plain = () => { const ids = new Map<string, string>(); return JSON.parse(JSON.stringify(all().filter(({ person }) => person === MIA)).replace(/"(?:id|below|list)":"([^"]+)"/g, (whole, id) => { if (!ids.has(id)) ids.set(id, `<${ids.size}>`); return whole.replace(id, ids.get(id)!) })) }
  test.each<[string, () => Promise<JsonObject>]>([
    ['make-task', async () => { await w.done('make-task', { title: 'Call Kim' }); return { title: 'Call Kim', due: '2027-03-26' } }],
    ['change-task', async () => ({ task: (await w.out('make-task', { title: 'Call Kim' })).task, title: 'Write to Kim' })],
    ['finish-task', async () => ({ task: (await w.out('make-task', { title: 'Call Kim' })).task })],
    ['move-task', async () => { const { tasks: [a, , c] } = await list('Offers', 'A', 'B', 'C'); return { task: c!, below: a! } }],
    ['move-task', async () => { const { tasks: [a] } = await list('Offers', 'A', 'B'); await list('Orders'); return { task: a!, list: 'Orders' } }],
    ['delete-task', async () => ({ task: (await w.out('make-task', { title: 'Call Kim' })).task })],
    ['make-task-list', async () => { await w.done('make-task-list', { title: 'Offers' }); return { title: 'Offers', sameName: 'keep_both' } }],
    ['delete-task-list', async () => ({ list: (await w.out('make-task-list', { title: 'Offers' })).list })],
  ])('%s: once', async (action, setUp) => {
    const wants = await setUp()
    const looks = (output: any) => ({ names: Object.keys(output).sort(), before: output.before && Object.keys(output.before), lists: plain() })
    const right = looks(await w.out(action, wants))
    await w.broken(action, setUp, (output, where) => { expect({ where, ...looks(output) }).toEqual({ where, ...right }) })
  }, 30_000)
  for (const how of ['never arrives', 'arrives'] as const) test(`while another run makes a task with the same title, and the call ${how}: each has its own`, async () => {
    const [ours, theirs] = [{ title: 'Call Kim', note: 'About the price' }, { title: 'Call Kim', note: 'About the date', due: '2027-03-26' }]
    let other: any
    const outcome: any = await w.lost('make-task', ours, async () => { other = await w.out('make-task', theirs) }, how)
    expect(outcome).toMatchObject({ kind: 'done', output: { ...ours, due: null } })
    expect(((await w.out('find-tasks', {})) as any[]).map(({ task, note }) => [task, note]).toSorted()).toEqual([[outcome.output.task, ours.note], [other.task, theirs.note]].toSorted())
  })
})
