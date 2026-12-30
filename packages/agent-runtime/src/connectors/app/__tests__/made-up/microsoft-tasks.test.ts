/** Planner and To Do at the made-up Microsoft 365: tasks of a team with their two versions, the to-dos of a person, days that stay the same day, and everything once. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, EDDIE, INVOICES, MIA, microsoftWorld, OTTO } from './microsoft-world.ts'

const w = microsoftWorld()
const plans = (): any[] => w.state().plans
const planned = (): any[] => plans()[0].tasks
const todos = (person = 'mia', list = 0): any[] => w.state().todo[person]?.[list]?.tasks ?? []
const titles = (found: any[]): string[] => found.map((one) => one.title)
const refused = async (action: string, input: JsonObject, words: string | RegExp, more: JsonObject = {}) => {
  const asked = w.asked.length
  const outcome = await w.ask(action, input, more)
  expect(outcome).toMatchObject({ code: 'bad_input' })
  expect((outcome as { message: string }).message).toMatch(words)
  expect(w.asked.slice(asked).filter((one) => !one.startsWith('GET'))).toEqual([])
}
/** A question to Graph that is not ours: as a person in the browser, or with an older app. */
async function byHand(person: string, method: string, path: string, body?: JsonObject, headers: Record<string, string> = {}): Promise<any> {
  const answer = await w.graph.call(await w.graph.asPerson(person, 'Tasks.ReadWrite'), method, path, body, headers)
  if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
let plan = ''
let team = ''
beforeEach(() => {
  const [{ id, group }] = plans()
  ;[plan, team] = [id, group]
})

describe('plans', () => {
  test('of the account and of a team', async () => {
    const month = { plan, title: 'Month end', team, madeAt: '2026-01-01T00:00:00Z' }
    expect(await w.out('find-plans', {})).toEqual([month])
    expect(await w.out('find-plans', { team: ` ${team} ` })).toEqual([month])
    expect(await w.ask('find-plans', { team: '0b8a2c1e-0000-4000-8000-000000000000' })).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(await w.ask('find-plans', { team: '../../me' })).not.toMatchObject({ kind: 'done' })
  })
  test('a program says whose', async () => {
    await w.asProgram([INVOICES], 'Tasks.ReadWrite.All', 'User.Read.All')
    await refused('find-plans', {}, /has no plans of its own/)
    await refused('find-plan-tasks', {}, /Nobody gives a program tasks/)
    expect(titles(await w.out('find-plans', { team }))).toEqual(['Month end'])
    const { task } = await w.out('make-plan-task', { plan, title: 'From a program', people: [MIA] })
    expect(planned()).toMatchObject([{ id: task, by: 'app', assigned: ['mia'] }])
  })
  test('somebody who is not in the team is refused', async () => {
    await w.signIn('nora')
    for (const [action, input] of [['find-plan-tasks', {}], ['make-plan-task', { title: 'x' }]] as const) expect(await w.ask(action, { plan, ...input })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(await w.out('find-plans', {})).toEqual([])
    expect(planned()).toEqual([])
  })
  test('are known by the address in the browser, old and new', async () => {
    await w.tell('task', { title: 'one' })
    for (const which of [
      `https://planner.cloud.microsoft/webui/plan/${plan}/view/board?tid=dcd219dd-bc68-4b9b-bf0b-4a33a796be35`, `https://planner.cloud.microsoft/fabrikam.com/en-US/Home/Planner/#/plantaskboard?groupId=${team}&planId=${plan}`,
      `https://tasks.office.com/fabrikam.com/Home/PlanViews/${plan}?Type=PlanLink&Channel=Link`, ` ${plan} `,
    ]) expect(titles(await w.out('find-plan-tasks', { plan: which }))).toEqual(['one'])
    for (const which of ['Month end', '../me', `${plan}x`, 'https://planner.cloud.microsoft/webui/plan/', `http://planner.cloud.microsoft/webui/plan/${plan}`]) await refused('find-plan-tasks', { plan: which }, /number of a plan, or the address/)
    expect(await w.ask('find-plan-tasks', { plan: 'A'.repeat(28) })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
})

describe('tasks', () => {
  const full = { title: 'Größe & <b> 😀', bucket: 'doing', text: 'Line 1\nLine 2 <script>', startOn: '2027-03-27', dueOn: '2027-03-28', priority: 'urgent', people: [MIA, EDDIE.toUpperCase()], points: ['Second <i>', 'First'] }
  test('made with everything, and read again', async () => {
    const made = await w.out('make-plan-task', { plan, ...full })
    const same = { task: expect.stringMatching(/^[\w-]{28}$/), title: full.title, plan, bucket: 'Doing', state: 'not_started', priority: 'urgent', startOn: '2027-03-27', dueOn: '2027-03-28', people: [MIA, EDDIE], madeAt: expect.any(String), doneAt: null }
    expect(made).toEqual(same)
    const read = await w.done('read-plan-task', { task: made.task }) as any
    expect(read.output).toEqual({ ...same, text: full.text, points: [{ point: expect.any(String), title: 'Second <i>', isDone: false }, { point: expect.any(String), title: 'First', isDone: false }] })
    expect(read.version).toMatch(/^W\/"\S+" W\/"\S+"$/)
    expect(planned()).toMatchObject([{ bucket: 'Doing', assigned: ['eddie', 'mia'], by: 'mia' }])
  })
  test('with a title and nothing else, asks for no more than it needs', async () => {
    expect(await w.out('make-plan-task', { plan, title: '  x  ' })).toMatchObject({ title: 'x', bucket: null, priority: 'medium', startOn: null, dueOn: null, people: [] })
    expect(w.asked.map((one) => one.split(' ')[0])).toEqual(['GET', 'GET', 'POST'])
  })
  test('what is not there is said before anything is made', async () => {
    await refused('make-plan-task', { plan, title: 'x', bucket: 'Later' }, /no bucket "Later". There is "To do", "Doing", "Done"/)
    await refused('make-plan-task', { plan, title: 'x', people: [MIA, OTTO] }, /Nobody in the company has the mail address "otto@northwind\.test"/)
    await refused('make-plan-task', { plan, title: 'x', people: ["o'neil@fabrikam.test"] }, /o'neil@fabrikam\.test/)
    await refused('make-plan-task', { plan, title: 'x', startOn: '2027-01-02', dueOn: '2027-01-01' }, /begin after/)
    await refused('make-plan-task', { plan, title: '' }, /./)
    await refused('make-plan-task', { plan, title: 'x', dueOn: '31.12.2027' }, /./)
    await refused('make-plan-task', { plan, title: 'x', points: Array.from({ length: 21 }, () => 'p') }, /./)
    expect(planned()).toEqual([])
  })
  test('a full plan says so', async () => {
    await w.tell('task', { full: true })
    expect(await w.ask('make-plan-task', { plan, title: 'x' })).toMatchObject({ kind: 'refused', code: 'server_refused', message: expect.stringMatching(/maximum number of tasks/i) })
  })
  test('found by state, person, day and words, and the own ones without a plan', async () => {
    await w.out('make-plan-task', { plan, title: 'Pay the invoice', dueOn: '2027-01-31', people: [MIA] })
    await w.out('make-plan-task', { plan, title: 'Close the month', dueOn: '2027-02-01', people: [EDDIE, ADAM] })
    const { task } = await w.out('make-plan-task', { plan, title: 'invoice <b>', bucket: 'Done' })
    await w.done('change-plan-task', { task, state: 'done' })
    const finds = async (input: JsonObject) => titles(await w.out('find-plan-tasks', { plan, ...input }))
    expect(await finds({})).toEqual(['Pay the invoice', 'Close the month', 'invoice <b>'])
    expect(await finds({ words: 'INVOICE pay' })).toEqual(['Pay the invoice'])
    expect(await finds({ state: 'done' })).toEqual(['invoice <b>'])
    expect(await finds({ person: ADAM })).toEqual(['Close the month'])
    expect(await finds({ dueUntil: '2027-01-31' })).toEqual(['Pay the invoice'])
    expect(await finds({ dueUntil: '2027-01-30' })).toEqual([])
    expect(await w.out('find-plan-tasks', {})).toMatchObject([{ title: 'Pay the invoice', bucket: null, people: [MIA] }])
    expect((await w.out('find-plan-tasks', { plan }))[2]).toMatchObject({ state: 'done', bucket: 'Done', doneAt: expect.any(String) })
    await refused('find-plan-tasks', { plan, person: OTTO }, /Nobody in the company/)
  })
  test('nothing asks for no names, and 1,000 are found in pages and cut where they have to be', async () => {
    expect(await w.out('find-plan-tasks', { plan })).toEqual([])
    expect(w.asked).toHaveLength(1)
    for (let at = 0; at < 1000; at++) await w.tell('task', { title: `T${at}`, assign: at % 2 ? 'mia' : 'eddie' })
    const operation = { app: 'microsoft-365', action: 'find-plan-tasks', version: '1', limit: 700 }
    const begun = performance.now()
    const some = await w.done('find-plan-tasks', { plan }, { operation }) as any
    expect(performance.now() - begun).toBeLessThan(3_000)
    expect(some.output).toHaveLength(700)
    expect(some.more).toBe(true)
    expect(await w.out('find-plan-tasks', { plan, person: MIA }, { operation })).toHaveLength(500)
  }, 60_000)
  test('a day stays the same day, whoever wrote it', async () => {
    const { id } = await w.tell('task', { title: 'x' })
    // midnight in Honolulu, New York, London, Berlin, Kolkata and Auckland, and as Planner itself writes it
    for (const [dueDateTime, day] of [['2027-01-05T10:00:00Z', '2027-01-05'], ['2027-01-05T05:00:00Z', '2027-01-05'], ['2027-01-05T00:00:00Z', '2027-01-05'], ['2027-01-04T23:00:00Z', '2027-01-05'], ['2027-01-04T18:30:00Z', '2027-01-05'], ['2027-01-04T11:00:00Z', '2027-01-05'], ['2027-01-04T10:59:59Z', '2027-01-04']]) {
      const { '@odata.etag': etag } = await byHand('olivia', 'GET', `/planner/tasks/${id}`)
      await byHand('olivia', 'PATCH', `/planner/tasks/${id}`, { dueDateTime }, { 'If-Match': etag })
      expect((await w.out('read-plan-task', { task: id })).dueOn).toBe(day!)
    }
  })
})

describe('changing a task', () => {
  let task = ''
  beforeEach(async () => { ({ task } = await w.out('make-plan-task', { plan, title: 'Pay', people: [MIA], points: ['Check'], dueOn: '2027-01-31' })) })
  test('done while the system says that something broke there: nobody hears of another version, and the next try says that it is done', async () => {
    for (const change of [{ title: 'Pay now' }, { text: 'Until noon' }, { title: 'Pay later', text: 'Until six' }] as JsonObject[]) {
      const input = { task, ...change }
      w.onTheWay(async ([method], send) => { const answer = await send(); return method === 'PATCH' ? new Response('{}', { status: 500 }) : answer })
      const { call, written } = w.callOf('change-plan-task', input)
      expect(await w.connector.write(call)).toMatchObject({ kind: 'not_known', code: 'server_error' })
      w.onTheWay((_, send) => send())
      expect(await w.done('change-plan-task', input, { known: written() })).toMatchObject({ kind: 'done' })
      expect(await w.out('read-plan-task', { task })).toMatchObject(change)
    }
  })
  test('each part, and what is left out stays', async () => {
    const { points: [{ point }] } = await w.out('read-plan-task', { task })
    expect(await w.out('change-plan-task', { task, title: 'Pay now', bucket: 'Done', state: 'in_progress', priority: 'low', startOn: '2027-01-01', dueOn: null, addPeople: [EDDIE], removePeople: [MIA], text: 'Done by <b>', addPoints: ['Send', 'File'], tickPoints: [point] }))
      .toMatchObject({ title: 'Pay now', bucket: 'Done', state: 'in_progress', priority: 'low', startOn: '2027-01-01', dueOn: null, people: [EDDIE] })
    expect(await w.out('read-plan-task', { task })).toMatchObject({ people: [EDDIE], text: 'Done by <b>', points: [{ title: 'Check', isDone: true }, { title: 'Send', isDone: false }, { title: 'File', isDone: false }] })
    expect(await w.out('change-plan-task', { task, state: 'done' })).toMatchObject({ title: 'Pay now', state: 'done', people: [EDDIE], startOn: '2027-01-01', doneAt: expect.any(String) })
    expect(await w.out('change-plan-task', { task, state: 'not_started' })).toMatchObject({ state: 'not_started', doneAt: null })
    await w.done('change-plan-task', { task, text: '' })
    expect(await w.out('read-plan-task', { task })).toMatchObject({ text: '', points: { length: 3 } })
  })
  test('what is as asked already is not written again', async () => {
    const asked = w.asked.length
    expect(await w.out('change-plan-task', { task, title: 'Pay', state: 'not_started', dueOn: '2027-01-31', addPeople: [MIA], removePeople: [ADAM], text: '' })).toMatchObject({ title: 'Pay', people: [MIA] })
    expect(w.asked.slice(asked).filter((one) => !one.startsWith('GET'))).toEqual([])
  })
  test('refused before anything is sent', async () => {
    await refused('change-plan-task', { task }, /Say what to change/)
    await refused('change-plan-task', { task, addPeople: [], tickPoints: [] }, /Say what to change/)
    await refused('change-plan-task', { task, startOn: '2027-02-01' }, /begin after/)
    await refused('change-plan-task', { task, tickPoints: ['x'] }, /no point "x"/)
    await refused('change-plan-task', { task, bucket: 'Nowhere' }, /no bucket/)
    await refused('change-plan-task', { task, addPoints: Array.from({ length: 20 }, () => 'p') }, /at most 20 points, and this one has 1 already/)
    for (const which of ['', '1', '../plans', `${task}/details`]) await refused('change-plan-task', { task: which, title: 'x' }, /number/)
    expect(await w.ask('change-plan-task', { task: 'A'.repeat(28), title: 'x' })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
  test('somebody was faster: nothing is written over it', async () => {
    const { version } = await w.done('read-plan-task', { task }) as any
    await w.tell('task', { id: task, title: 'By hand', by: 'olivia' })
    expect(await w.ask('change-plan-task', { task, title: 'Mine' }, { expectVersion: version })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect(await w.ask('delete-plan-task', { task }, { expectVersion: version })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect(titles(planned())).toEqual(['By hand'])
    // a new text is another version too
    const { version: next } = await w.done('read-plan-task', { task }) as any
    const { '@odata.etag': etag } = await byHand('olivia', 'GET', `/planner/tasks/${task}/details`)
    await byHand('olivia', 'PATCH', `/planner/tasks/${task}/details`, { description: 'By hand' }, { 'If-Match': etag })
    expect(await w.ask('change-plan-task', { task, text: 'Mine' }, { expectVersion: next })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect(planned()[0].description).toBe('By hand')
  })
  test('somebody writes into the text while the task is changed: both stay', async () => {
    let times = 0
    w.onTheWay(async ([method, url], send) => {
      if (method === 'PATCH' && url.pathname.endsWith('/details') && times++ === 0) {
        const { '@odata.etag': etag } = await byHand('olivia', 'GET', `/planner/tasks/${task}/details`)
        await byHand('olivia', 'PATCH', `/planner/tasks/${task}/details`, { checklist: { '0b8a2c1e-0000-4000-8000-000000000000': { '@odata.type': 'microsoft.graph.plannerChecklistItem', title: 'By hand' } } }, { 'If-Match': etag })
      }
      return send()
    })
    const { notes } = await w.done('change-plan-task', { task, title: 'New', addPoints: ['Ours'] }) as any
    expect([times, notes]).toEqual([2, []])
    expect(titles((await w.out('read-plan-task', { task })).points).toSorted()).toEqual(['By hand', 'Check', 'Ours'])
  })
  test('the task is there and its text is refused: nobody hears that nothing has happened', async () => {
    w.onTheWay(async ([method, url], send) => (method === 'PATCH' && url.pathname.endsWith('/details') ? Response.json({ error: { code: 'MaximumChecklistItemsOnTask', message: 'Too many.' } }, { status: 403 }) : send()))
    for (const [action, input] of [['make-plan-task', { plan, title: 'With text', text: 'Why' }], ['change-plan-task', { task, title: 'New', text: 'Why' }]] as const) {
      expect(await w.done(action, input)).toMatchObject({ output: { title: input.title }, notes: ['The task is there, but Planner did not take its text and its points.'] })
    }
    // alone, the refusal is the answer
    expect(await w.ask('change-plan-task', { task, text: 'Why' })).toMatchObject({ kind: 'refused', message: expect.stringMatching(/Too many/) })
  })
  test('gone for good, and once', async () => {
    const { version } = await w.done('read-plan-task', { task }) as any
    expect(await w.out('delete-plan-task', { task }, { expectVersion: version })).toEqual({})
    expect(planned()).toEqual([])
    expect(await w.ask('delete-plan-task', { task })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
})

describe('once', () => {
  test('a task whose answer was lost is there once, with all of it', async () => {
    const input = { plan, title: 'Once', people: [MIA], text: 'Why', points: ['a', 'b'], dueOn: '2027-01-31' }
    await w.broken('make-plan-task', async () => (await w.tell('task', { title: 'Once', by: 'mia' }), input), async () => {
      const ours = planned().filter((one) => one.due !== null)
      expect(ours).toMatchObject([{ title: 'Once', description: 'Why', assigned: ['mia'] }])
      expect((await w.out('read-plan-task', { task: ours[0].id })).points).toHaveLength(2)
      expect(planned()).toHaveLength(2)
    })
  }, 120_000)
  test('a change and a deletion whose answers were lost', async () => {
    let task = ''
    const setUp = async () => { ({ id: task } = await w.tell('task', { title: 'x' })); return { task } }
    await w.broken('change-plan-task', async () => ({ ...(await setUp()), title: 'y', text: 'Why', addPoints: ['a'], state: 'done', addPeople: [MIA] }), async () => {
      expect(planned().find(({ id }) => id === task)).toMatchObject({ title: 'y', description: 'Why', done: 100, assigned: ['mia'] })
      expect((await w.out('read-plan-task', { task })).points).toHaveLength(1)
    })
    await w.broken('delete-plan-task', setUp, async () => expect(planned().some(({ id }) => id === task)).toBe(false))
  }, 120_000)
  /** Somebody else works on the only task of the plan. */
  async function changedByOlivia(change: JsonObject): Promise<void> {
    const [{ id }] = planned()
    const { '@odata.etag': etag } = await byHand('olivia', 'GET', `/planner/tasks/${id}`)
    await byHand('olivia', 'PATCH', `/planner/tasks/${id}`, change, { 'If-Match': etag })
  }
  test('a task of this account that says something else is not taken for ours', async () => {
    const later = () => changedByOlivia({ dueDateTime: '2027-02-05T10:00:00Z' })
    expect(await w.lost('make-plan-task', { plan, title: 'Twice', dueOn: '2027-01-31' }, later)).toMatchObject({ message: expect.stringMatching(/Nobody can say whether the task is there/) })
    expect(planned()).toHaveLength(1)
  })
  test('a task that never arrived is made, also when a colleague has made one that looks the same meanwhile', async () => {
    const same = () => w.tell('task', { title: 'Same', by: 'olivia' })
    expect(await w.lost('make-plan-task', { plan, title: 'Same' }, same, 'never arrives')).toMatchObject({ kind: 'done' })
    expect(planned()).toHaveLength(2)
  })
  test('a task that is known gets its text, although somebody has given it another name meanwhile', async () => {
    const { call, written } = w.callOf('make-plan-task', { plan, title: 'Named', text: 'Why' })
    w.onTheWay(async ([method], send) => { if (method === 'PATCH') throw new TypeError('The line broke.'); return send() })
    expect(await w.connector.write(call)).toMatchObject({ kind: 'not_known' })
    w.onTheWay((_, send) => send())
    await changedByOlivia({ title: 'Named otherwise' })
    expect(await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })).toMatchObject({ kind: 'done' })
    expect(planned()).toMatchObject([{ title: 'Named otherwise', description: 'Why' }])
  })
  test('a to-do whose answer was lost is there once, and one of the same name does not count', async () => {
    const title = "Müller's call"
    await w.broken('make-to-do', async () => (await w.out('make-to-do', { title }), { title, isImportant: true }), async () => expect(todos()).toHaveLength(2))
    let todo = ''
    const setUp = async () => { ({ todo } = await w.out('make-to-do', { title: 'x' })); return { todo } }
    await w.broken('change-to-do', async () => ({ ...(await setUp()), isDone: true }), async () => expect(todos().at(-1)).toMatchObject({ status: 'completed' }))
    await w.broken('delete-to-do', setUp, async () => expect(todos().some(({ id }) => todo.endsWith(id))).toBe(false))
  }, 120_000)
})

describe('to-dos', () => {
  test('made, found, changed and deleted', async () => {
    const made = await w.out('make-to-do', { title: 'Call <b> 😀', text: 'Line 1\nLine 2', dueOn: '2027-03-28', remindAt: '2027-03-28T02:30:00+01:00', isImportant: true })
    const same = { todo: expect.stringMatching(/^[^/]+\/[^/]+$/), title: 'Call <b> 😀', list: 'Tasks', text: 'Line 1\nLine 2', isDone: false, isImportant: true, dueOn: '2027-03-28', remindAt: '2027-03-28T01:30:00Z', madeAt: expect.any(String), changedAt: expect.any(String) }
    expect(made).toEqual(same)
    expect(await w.out('find-to-dos', {})).toEqual([same])
    const { todo } = made
    expect(await w.out('change-to-do', { todo, title: 'Call', isDone: true, isImportant: false, dueOn: null, remindAt: null })).toMatchObject({ title: 'Call', list: 'Tasks', text: 'Line 1\nLine 2', isDone: true, isImportant: false, dueOn: null, remindAt: null })
    expect(await w.out('change-to-do', { todo, isDone: false, dueOn: '2028-02-29', text: '' })).toMatchObject({ isDone: false, dueOn: '2028-02-29', text: '' })
    expect(await w.out('delete-to-do', { todo })).toEqual({})
    expect(await w.out('find-to-dos', {})).toEqual([])
    expect(await w.ask('delete-to-do', { todo })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
  test('deleted while the system says that something broke there: the next try says that it is gone', async () => {
    const { todo } = await w.out('make-to-do', { title: 'Call' })
    w.onTheWay(async (_, send) => (await send(), new Response('{}', { status: 500 })))
    const { call, written } = w.callOf('delete-to-do', { todo })
    expect(await w.connector.write(call)).toMatchObject({ kind: 'not_known', code: 'server_error' })
    w.onTheWay((_, send) => send())
    expect(await w.done('delete-to-do', { todo }, { known: written() })).toMatchObject({ kind: 'done' })
    expect(await w.out('find-to-dos', {})).toEqual([])
  })
  test('from one list or all, by words, day and state', async () => {
    await byHand('mia', 'POST', '/me/todo/lists', { displayName: 'Trip & 😀' })
    await w.out('make-to-do', { title: 'Pack', list: 'trip & 😀', dueOn: '2027-01-02' })
    await w.out('make-to-do', { title: 'Pay', text: 'the invoice', isImportant: true })
    const { todo } = await w.out('make-to-do', { title: 'Old' })
    await w.done('change-to-do', { todo, isDone: true })
    const finds = async (input: JsonObject) => titles(await w.out('find-to-dos', input))
    expect(await finds({})).toEqual(['Pay', 'Old', 'Pack'])
    expect(await finds({ list: 'Trip & 😀' })).toEqual(['Pack'])
    expect(await finds({ isDone: false })).toEqual(['Pay', 'Pack'])
    expect(await finds({ isDone: true })).toEqual(['Old'])
    expect(await finds({ words: 'INVOICE' })).toEqual(['Pay'])
    expect(await finds({ isImportant: true })).toEqual(['Pay'])
    expect(await finds({ dueUntil: '2027-01-02' })).toEqual(['Pack'])
    expect(await finds({ dueUntil: '2027-01-01' })).toEqual([])
    await refused('find-to-dos', { list: 'Garden' }, /no list "Garden". There is "Tasks", "Trip & 😀"/, {})
    await byHand('mia', 'POST', '/me/todo/lists', { displayName: 'Tasks' })
    expect(await w.ask('make-to-do', { title: 'x', list: 'Tasks' })).toMatchObject({ code: 'bad_input', message: expect.stringMatching(/more than one list/) })
  })
  test('wrong ones', async () => {
    for (const todo of ['', 'x', '../../messages/x', 'a/b/c', 'a?b/c']) await refused('change-to-do', { todo, isDone: true }, /number/)
    const { todo } = await w.out('make-to-do', { title: 'x' })
    await refused('change-to-do', { todo }, /Say what to change/)
    await refused('make-to-do', { title: 'x', remindAt: '2027-01-01' }, /./)
    // 200 signs, a mark and a word of the question language
    const title = `' or title ne '${'x'.repeat(180)}`
    expect((await w.out('make-to-do', { title })).title).toBe(title)
  })
  test('are those of the person who signed in, and of nobody else', async () => {
    await w.out('make-to-do', { title: 'Mine' })
    await w.signIn('eddie')
    expect(await w.out('find-to-dos', {})).toEqual([])
    await w.asProgram([INVOICES], 'Tasks.ReadWrite.All', 'User.Read.All')
    const asked = w.asked.length
    for (const [action, input] of [['find-to-dos', {}], ['make-to-do', { title: 'x' }], ['change-to-do', { todo: 'a/b', isDone: true }], ['delete-to-do', { todo: 'a/b' }]] as const) expect(await w.ask(action, input)).toMatchObject({ code: 'person_needed' })
    expect(w.asked).toHaveLength(asked)
  })
})

describe('rights', () => {
  test('whoever may only read changes nothing', async () => {
    await w.signIn('mia', [], 'Tasks.Read', 'User.ReadBasic.All')
    expect(await w.out('find-plan-tasks', { plan })).toEqual([])
    expect(await w.out('find-to-dos', {})).toEqual([])
    for (const [action, input] of [['make-plan-task', { plan, title: 'x' }], ['change-plan-task', { task: 'A'.repeat(28), title: 'x' }], ['delete-plan-task', { task: 'A'.repeat(28) }], ['make-to-do', { title: 'x' }]] as const) {
      expect(await w.ask(action, input)).toMatchObject({ code: 'right_missing', message: expect.stringMatching(/Tasks\.ReadWrite/) })
    }
  })
})
