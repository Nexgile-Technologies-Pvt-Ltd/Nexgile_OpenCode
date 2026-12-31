/** What stands above and around the tasks of Asana, against its made-up copy: portfolios, goals, periods, plans, fields, tags, teams and what happened to a task (ACT-10, #2144). */
import { APPS } from '@nexgile/agent-connectors/all'
import { describe, expect, test } from 'bun:test'
import { asanaToken, DEV_ASANA } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const NO_PLAN = /need another plan of Asana. It says: "Payment Required: [^"]+ are only available from the plan (Starter|Advanced|Enterprise) on. This workspace has (Personal|Starter|Advanced)."/

function asanaWorld(projects?: string) {
  const world = madeUpWorld({ app: 'asana', service: 'asana', secretOf: asanaToken, person: 'olivia', fields: { workspace: DEV_ASANA.workspace, ...(projects !== undefined && { projects }) } })
  const { state } = world
  const does = (command: string, input: JsonObject = {}): any => world.apps.do('asana', command, input)
  const task = (name: string): any => state().tasks.find((one: any) => one.name === name)
  return { ...world, get connector() { return world.connector }, does, task }
}

describe('portfolios', () => {
  const { read, answered, done, notDone, notRead, lost, does, state, as } = asanaWorld()
  test('those that the account sees, and what is in one with how each project stands', async () => {
    expect((await read('find-portfolios', {})).map((one: any) => one.name)).toEqual(['Openings 2027'])
    expect(await read<JsonObject[]>('find-portfolios', { words: 'board' })).toEqual([])
    expect(await read<JsonObject>('read-portfolio', { portfolio: 'openings 2027' })).toMatchObject({ name: 'Openings 2027', ownerName: 'Olivia Owner', due: '2027-12-31', items: [{ kind: 'project', name: 'Office move', state: null }, { kind: 'project', name: 'Website', state: 'on_track', stateTitle: 'The first pages are there' }] })
    await notRead('read-portfolio', { portfolio: 'Board only' }, /shows no portfolio "Board only"/)
    as('mia')
    // Asana lists only those that the account owns, and she only works in this one
    expect((await read('find-portfolios', {})).map((one: any) => one.name)).toEqual(['Openings 2027'])
    as('adam')
    expect((await read('find-portfolios', {})).map((one: any) => one.name)).toEqual(['Openings 2027', 'Board only'])
    as('eddie')
    expect(await read<JsonObject[]>('find-portfolios', {})).toEqual([])
  })
  test('Asana shows a hundred at once, and the answer says so', async () => {
    expect((await answered('find-portfolios', {})).notes ?? []).toEqual([])
    await does('portfolios', { count: 120 })
    expect((await answered('find-portfolios', {})).notes).toEqual(['Asana shows a hundred portfolios at once. Name a part of the name to find others.'])
    expect(await read<JsonObject[]>('find-portfolios', { words: 'Portfolio 120' })).toMatchObject([{ name: 'Portfolio 120' }])
  })
  test('a project goes in at its place and out again, and doing it twice changes nothing', async () => {
    const items = () => state().portfolios[0].items
    const { portfolio, project } = await done('add-to-portfolio', { portfolio: 'Openings 2027', project: 'Salaries' })
    expect(items()).toEqual(['Office move', 'Website', 'Salaries'])
    await done('add-to-portfolio', { portfolio, project })
    expect(items()).toHaveLength(3)
    await done('take-out-of-portfolio', { portfolio, project })
    expect(items()).toEqual(['Office move', 'Website'])
    expect((await lost('add-to-portfolio', { portfolio, project }, { method: 'POST' })).found.kind).toBe('found')
    expect((await lost('take-out-of-portfolio', { portfolio, project }, { method: 'POST' })).found.kind).toBe('found')
    expect(items()).toEqual(['Office move', 'Website'])
  })
  test('a smaller plan keeps them closed, and the answer names the plan as Asana does', async () => {
    await does('plan', { plan: 'starter' })
    await notRead('find-portfolios', {}, NO_PLAN, 'not_allowed')
    await notRead('find-goals', {}, NO_PLAN, 'not_allowed')
    await notDone('add-to-portfolio', { portfolio: 'Openings 2027', project: 'Salaries' }, /another plan|shows no portfolio/, 'bad_input')
  })
})

describe('goals and periods', () => {
  const { read, done, notDone, notRead, lost, shown, does, state } = asanaWorld()
  const goal = (name: string): any => state().goals.find((one: any) => one.name === name)
  test('the periods of the company, with their days', async () => {
    expect((await read('list-periods', { from: '2027-04-01', until: '2027-06-30' })).map((one: any) => [one.name, one.start, one.end])).toEqual([['Q2 FY27', '2027-04-01', '2027-06-30'], ['H1 FY27', '2027-01-01', '2027-06-30'], ['FY27', '2027-01-01', '2027-12-31']])
    expect(await read<JsonObject[]>('list-periods', {})).toHaveLength(7)
  })
  test('all goals, those of a team, of a person or of a period', async () => {
    expect((await read('find-goals', {})).map((one: any) => [one.name, one.reached, one.target, one.unit])).toEqual([['Be in every larger city', null, null, null], ['Open five shops', '2', '5', null], ['Turnover of the new shops', '120000', '500000', 'EUR'], ['Finish the website', '0.5', '1', '%']])
    expect((await read('find-goals', { team: 'Website' })).map((one: any) => one.name)).toEqual(['Finish the website'])
    const periods: any[] = await read('list-periods', {})
    const number = (name: string): string => periods.find((one) => one.name === name).period
    expect(await read<JsonObject[]>('find-goals', { periods: [number('Q1 FY27')] })).toEqual([])
    expect(await read<JsonObject[]>('find-goals', { periods: [number('Q1 FY27'), number('FY27')], ofCompany: true })).toHaveLength(2)
    expect((await read('find-goals', { project: 'Website', words: 'FINISH', status: 'green' })).map((one: any) => one.name)).toEqual(['Finish the website'])
    expect((await read('find-goals', { portfolio: 'Openings 2027' })).map((one: any) => one.name)).toEqual(['Open five shops', 'Finish the website'])
    await notRead('find-goals', { periods: ['FY29'] }, /A period is named by its number/)
    await notRead('find-goals', { team: 'Shops', project: 'Website' }, /only one of them/)
  })
  test('one with what it serves and what serves it', async () => {
    expect(await read<JsonObject>('read-goal', { goal: 'open five shops' })).toMatchObject({ name: 'Open five shops', isOfCompany: true, isByHand: true, about: null, above: [{ name: 'Be in every larger city' }], supportedBy: [{ kind: 'project', name: 'Office move', weight: '1' }] })
    expect(await read<JsonObject>('read-goal', { goal: 'be in every larger city' })).toMatchObject({ about: 'By the end of the year.', isByHand: null, above: [] })
  })
  test('what is reached waits for a person, who sees the number of before and after', async () => {
    expect(APPS.asana!.actions['change-goal']!.asks_first).toEqual([{ because: 'public' }])
    expect(await shown('change-goal', { goal: 'Open five shops', reached: '3', status: 'yellow' })).toMatchObject({ parts: [{ title: 'Open five shops', text: '2 → 3 / 5\ngreen → yellow' }], records: 1 })
    expect(await done('change-goal', { goal: 'Open five shops', reached: '3', status: 'yellow' })).toEqual({ goal: goal('Open five shops').gid, before: { reached: '2', status: 'green', name: 'Open five shops', due: '2027-12-31' } })
    expect(goal('Open five shops')).toMatchObject({ reached: 3, status: 'yellow' })
    await done('change-goal', { goal: 'Turnover of the new shops', reached: '130000.50' })
    expect(goal('Turnover of the new shops').reached).toBe(130_000.5)
  })
  test('one that Asana works out itself, one without a number, and nothing to change', async () => {
    await notDone('change-goal', { goal: 'Finish the website', reached: '1' }, /works out the number of this goal itself/)
    await notDone('change-goal', { goal: 'Be in every larger city', reached: '1' }, /has no number/)
    await notDone('change-goal', { goal: 'Open five shops' }, /Say what should change/)
    await notDone('change-goal', { goal: 'Open five shops', due: 'the end of May' }, /"due" has to be a date/)
    await notDone('change-goal', { goal: 'Open six shops', reached: '1' }, /shows no goal "Open six shops"/)
  })
  test('a lost answer, also when the goal has another name afterwards', async () => {
    expect((await lost('change-goal', { goal: 'Open five shops', reached: '4', name: 'Open shops' }, { method: 'PUT', times: 3 })).found).toMatchObject({ kind: 'found', output: { before: { reached: '2', name: 'Open five shops' } } })
    expect((await lost('change-goal', { goal: 'Open shops', reached: '5' }, { fault: 'error_500', method: 'POST', times: 3 })).found.kind).toBe('not_found')
    expect(goal('Open shops')).toMatchObject({ reached: 4 })
  })
  test('on a smaller plan', async () => {
    await does('plan', { plan: 'starter' })
    await notRead('list-periods', {}, NO_PLAN, 'not_allowed')
  })
})

describe('a connection that holds to projects', () => {
  const WEBSITE = '1209000000000666'
  const { read, state } = asanaWorld(WEBSITE)
  test('names of what serves a goal only the goals and its own projects', async () => {
    expect(state().projects[0]).toMatchObject({ gid: WEBSITE, name: 'Website' })
    expect((await read<JsonObject>('read-goal', { goal: 'Finish the website' })).supportedBy).toMatchObject([{ kind: 'project', name: 'Website' }])
    expect((await read<JsonObject>('read-goal', { goal: 'Open five shops' })).supportedBy).toEqual([])
    expect(((await read<JsonObject>('read-goal', { goal: 'Be in every larger city' })).supportedBy as JsonObject[]).map(({ kind }) => kind)).toEqual(['goal', 'goal'])
  })
})

describe('who works how much', () => {
  const { read, done, notDone, notRead, lost, shown, does, state } = asanaWorld()
  test('the plans of a project or a person in a span', async () => {
    expect(await read<JsonObject[]>('find-allocations', { project: 'Website' })).toEqual([expect.objectContaining({ personName: 'Mia Member', projectName: 'Website', start: '2027-04-01', end: '2027-04-30', effort: '50', effortIn: 'percent' })])
    expect(await read<JsonObject[]>('find-allocations', { person: 'mia member', from: '2027-05-01' })).toEqual([])
    expect(await read<JsonObject[]>('find-allocations', { person: 'mia member', until: '2027-03-31' })).toEqual([])
    expect(await read<JsonObject[]>('find-allocations', { person: 'mia member', from: '2027-04-30', until: '2027-06-01' })).toHaveLength(1)
    await notRead('find-allocations', {}, /Name a project or a person/)
  })
  test('one is made, changed and deleted, and is there once after a lost answer', async () => {
    const { allocation } = await done('make-allocation', { project: 'Office move', person: 'Eddie Editor', start: '2027-05-01', end: '2027-05-31', effort: '4', effortIn: 'hoursPerDay' })
    expect(state().allocations.at(-1)).toMatchObject({ gid: allocation, person: 'eddie', effort: { type: 'hours', value: 4 } })
    expect(await done('change-allocation', { allocation, end: '2027-06-15', effort: null, person: 'mia member' })).toMatchObject({ before: { start: '2027-05-01', end: '2027-05-31', effort: '4', effortIn: 'hoursPerDay' } })
    expect(state().allocations.at(-1)).toMatchObject({ person: 'mia', end: '2027-06-15', effort: null })
    expect((await lost('change-allocation', { allocation, effort: '30' }, { method: 'PUT', times: 3 })).found).toMatchObject({ kind: 'found', output: { before: { effort: null } } })
    expect(await shown('delete-allocation', { allocation })).toEqual({ parts: [{ title: 'Mia Member', to: 'Office move', text: '2027-05-01 – 2027-06-15' }] })
    await done('delete-allocation', { allocation })
    expect(state().allocations).toHaveLength(1)
    // a second plan with the same days is another plan
    const same = { project: 'Office move', person: 'Eddie Editor', start: '2027-05-01', end: '2027-05-31' }
    await done('make-allocation', same)
    const { found } = await lost('make-allocation', same, { method: 'POST' })
    expect(found).toMatchObject({ kind: 'found', output: { allocation: state().allocations.at(-1).gid } })
    // whatever else he does there in other days, or by somebody else's plan, is not taken for it
    await done('make-allocation', { ...same, end: '2027-06-30' })
    expect((await lost('make-allocation', same, { fault: 'error_500', method: 'POST' })).found.kind).toBe('not_found')
    await done('delete-allocation', { allocation: state().allocations.at(-1).gid })
    expect((await lost('delete-allocation', { allocation: state().allocations.at(-1).gid }, { method: 'DELETE' })).found.kind).toBe('found')
    expect(state().allocations).toHaveLength(2)
  })
  test('an end before its beginning, more hours than a day has, and a smaller plan', async () => {
    const plan = { project: 'Website', person: 'mia member', start: '2027-05-01', end: '2027-05-31' }
    await notDone('make-allocation', { ...plan, end: '2027-04-01' }, /The end is before the beginning/)
    await notDone('make-allocation', { ...plan, start: 'in May' }, /"start" has to be a date/)
    await notDone('make-allocation', { ...plan, end: '2027-02-30' }, /"end" has to be a date/)
    await notDone('make-allocation', { ...plan, effort: '25', effortIn: 'hoursPerDay' }, /A day has 24 hours/)
    await notDone('change-allocation', { allocation: state().allocations[0].gid }, /Say what should change/)
    await does('plan', { plan: 'advanced' })
    await notDone('make-allocation', plan, NO_PLAN, 'not_allowed')
    await notRead('find-allocations', { project: 'Website' }, NO_PLAN, 'not_allowed')
  })
})

describe('around a task', () => {
  const { read, done, good, notDone, lost, does, task, state, as, later } = asanaWorld()
  test('it goes below another one and out again, and the answer says where it was', async () => {
    const [menu, page, phone] = ['The menu is broken on phones', 'Write the page about prices', 'Try it on Phone B'].map((name) => task(name).gid)
    expect(await done('put-below-task', { task: page, parent: menu, after: phone })).toEqual({ task: page, parentBefore: null })
    expect((await read('read-task', { task: page })).parent).toBe(menu)
    expect(await good('put-below-task', { task: page, parent: null })).toMatchObject({ output: { task: page, parentBefore: menu }, notes: [] })
    expect((await lost('put-below-task', { task: page, parent: menu }, { method: 'POST', times: 3 })).found).toMatchObject({ kind: 'found', output: { parentBefore: null } })
    // one that is in no project is hard to find again, and the answer says so
    expect(await good('put-below-task', { task: phone, parent: null })).toMatchObject({ output: { parentBefore: menu }, notes: [expect.stringMatching(/it is in no project either/)] })
    await notDone('put-below-task', { task: menu, parent: menu }, /cannot stand below itself/)
    await notDone('put-below-task', { task: menu, parent: null, after: phone }, /needs the task above it/)
  })
  test('people follow it, and only who came in by this goes out again when it is taken back', async () => {
    const { gid } = task('Write the page about prices')
    const before = task('Write the page about prices').followers
    const added = await done('add-followers', { task: gid, people: ['adam admin', 'eddie editor', 'mia member'] })
    expect(added.people).toHaveLength(['adam', 'eddie', 'mia'].filter((one) => !before.includes(one)).length)
    expect(await done('remove-followers', { task: gid, people: added.people })).toEqual({ task: gid, people: added.people })
    expect(task('Write the page about prices').followers.toSorted()).toEqual(before.toSorted())
    expect((await lost('add-followers', { task: gid, people: ['eddie editor'] }, { method: 'POST', times: 3 })).found).toMatchObject({ kind: 'found', output: { people: [expect.any(String)] } })
    expect((await lost('remove-followers', { task: gid, people: ['eddie editor'] }, { method: 'POST', times: 3 })).found.kind).toBe('found')
    await notDone('add-followers', { task: gid, people: ['grace'] }, /grace/)
    await notDone('add-followers', { task: gid, people: ['  '] }, /Name at least one person in "people"/)
  })
  test('a copy takes with it what was named', async () => {
    const { gid } = task('The menu is broken on phones')
    const copy = await done('copy-task', { task: gid, name: 'The menu is broken on tablets' })
    expect(copy).toEqual({ task: task('The menu is broken on tablets').gid, link: expect.stringContaining('/task/') })
    expect(task('The menu is broken on tablets')).toMatchObject({ assignee: 'eddie', due: task('The menu is broken on phones').due, files: [], comments: [] })
    await done('copy-task', { task: gid, name: 'Bare', takes: ['projects', 'files'] })
    expect(task('Bare')).toMatchObject({ assignee: null, due: null, html: '<body></body>', files: [expect.anything()] })
    await notDone('copy-task', { task: gid, name: 'Lost', takes: ['text'] }, /nobody would find it/)
    await does('jobs', { seconds: 20 })
    const { found, again } = await lost('copy-task', { task: gid, name: 'Slow' }, { method: 'POST' })
    expect(found).toMatchObject({ kind: 'not_known' })
    later(MINUTE)
    expect(['found', 'not_found']).toContain((await again()).kind)
    expect(state().tasks.filter((one: any) => one.name === 'Slow')).toHaveLength(1)
  })
  test('what happened to it, from the beginning or the newest first', async () => {
    const { gid } = task('Write the page about prices')
    const since = '2027-01-01T00:00:00Z'
    as('mia')
    await done('change-task', { task: gid, title: 'Write about prices', due: '2027-05-03' })
    later(MINUTE)
    await done('move-task', { task: gid, project: 'Website', section: 'Done' })
    later(MINUTE)
    await done('write-comment', { task: gid, text: 'It is there' })
    later(MINUTE)
    await done('add-followers', { task: gid, people: ['eddie editor'] })
    const all = await read('read-history-of-task', { task: gid, since })
    expect(all.map((one: any) => [one.field, one.from, one.to])).toEqual(expect.arrayContaining([['title', 'Write the page about prices', 'Write about prices'], ['due', null, '2027-05-03'], ['section', 'To do', 'Done'], ['comment', null, null], ['followers', null, 'Eddie Editor']]))
    expect(all.every((one: any) => one.at && one.change)).toBe(true)
    const newest = await read('read-history-of-task', { task: gid, newestFirst: true }, { limit: 1 })
    expect(newest.map((one: any) => one.field)).toEqual(['followers'])
  })
})

describe('tags, fields and teams of the company', () => {
  const { read, answered, done, notDone, notRead, lost, shown, does, state } = asanaWorld()
  const fields = async (): Promise<any[]> => read('list-fields', {})
  test('a tag is made once and deleted', async () => {
    const { tag } = await done('make-tag', { name: 'Vienna', color: 'dark-red' })
    expect((await read('find-tags', { words: 'vie' }))[0]).toMatchObject({ tag, name: 'Vienna', color: 'dark-red' })
    await notDone('make-tag', { name: 'vienna' }, /There is a tag "vienna" already/)
    expect((await lost('make-tag', { name: 'Graz' }, { method: 'POST' })).found.kind).toBe('found')
    expect((await lost('make-tag', { name: 'Linz' }, { fault: 'error_500', method: 'POST' })).found.kind).toBe('not_found')
    expect(await shown('delete-tag', { tag: 'graz' })).toEqual({ parts: [{ title: 'Graz' }] })
    expect((await lost('delete-tag', { tag: 'Graz' }, { method: 'DELETE' })).found.kind).toBe('found')
    await done('delete-tag', { tag })
    expect((await read('find-tags', {})).some((one: any) => ['Vienna', 'Graz'].includes(one.name))).toBe(false)
    await notDone('delete-tag', { tag: 'Paris' }, /Paris/)
    // Asana suggests "urgent" for it, and that is another tag
    expect(await done('make-tag', { name: 'urg' })).toMatchObject({ tag: expect.any(String) })
    await notDone('make-tag', { name: '  ' }, /"name" needs between 1 and 1024 characters/)
  })
  test('a field with choices is made, stands in a project, gets another choice, and goes', async () => {
    const made = await done('make-field', { name: 'City', kind: 'choice', choices: ['Vienna', 'Graz'], about: 'Where it is' })
    expect(made.choices.map((one: any) => one.name)).toEqual(['Vienna', 'Graz'])
    await done('add-field-to-project', { project: 'Website', field: 'city', isShown: true })
    expect((await read('read-project', { project: 'Website' })).fields.map((one: any) => one.name)).toContain('City')
    const { choice } = await done('add-choice-to-field', { field: 'City', name: 'Linz', after: 'Vienna', color: 'blue' })
    expect((await fields()).find((one) => one.name === 'City')).toMatchObject({ kind: 'choice', about: 'Where it is', choices: [{ name: 'Vienna', isOffered: true }, { choice, name: 'Linz' }, { name: 'Graz' }] })
    await notDone('add-choice-to-field', { field: 'City', name: 'linz' }, /has the choice "linz" already/)
    await notDone('change-choice-of-field', { field: 'City', choice: 'Paris', isOffered: false }, /has no choice "Paris". There is "Vienna", "Linz"/)
    await notDone('change-choice-of-field', { field: 'City', choice: 'Linz' }, /Say what should change/)
    expect(await done('change-choice-of-field', { field: 'City', choice: 'Linz', name: 'Linz an der Donau', isOffered: false })).toMatchObject({ choice, before: { name: 'Linz', isOffered: true } })
    // one that is not offered any more can be made again
    expect((await lost('add-choice-to-field', { field: 'City', name: 'Linz an der Donau' }, { method: 'POST' })).found).toMatchObject({ kind: 'found', output: { isOffered: false } })
    expect((await lost('change-choice-of-field', { field: 'City', choice: 'Graz', name: 'Graz West' }, { method: 'PUT', times: 3 })).found).toMatchObject({ kind: 'found', output: { before: { name: 'Graz' } } })
    await done('take-field-from-project', { project: 'Website', field: 'City' })
    expect((await read('read-project', { project: 'Website' })).fields.map((one: any) => one.name)).not.toContain('City')
    expect((await lost('add-field-to-project', { project: 'Website', field: 'City' }, { method: 'POST' })).found.kind).toBe('found')
    expect((await lost('take-field-from-project', { project: 'Website', field: 'City' }, { method: 'POST' })).found.kind).toBe('found')
    expect(await shown('delete-field', { field: 'City' })).toEqual({ parts: [{ title: 'City', text: '- Vienna\n- Graz West\n- Linz an der Donau' }] })
    expect((await lost('delete-field', { field: 'City' }, { method: 'DELETE' })).found.kind).toBe('found')
    expect((await fields()).some((one) => one.name === 'City')).toBe(false)
  })
  test('a field with a hundred choices, a number with decimals, and what does not fit', async () => {
    const hundred = Array.from({ length: 100 }, (_, index) => `Shop ${index + 1}`)
    expect((await done('make-field', { name: 'Shop', kind: 'choices', choices: hundred })).choices).toHaveLength(100)
    await done('make-field', { name: 'Rent', kind: 'number', decimals: 2 })
    expect((await lost('make-field', { name: 'Handed over', kind: 'date' }, { method: 'POST' })).found.kind).toBe('found')
    expect((await lost('make-field', { name: 'Text', kind: 'text' }, { fault: 'error_500', method: 'POST' })).found.kind).toBe('not_found')
    await notDone('make-field', { name: 'shop', kind: 'text' }, /There is a field "shop" already/)
    await notDone('make-field', { name: 'A', kind: 'choice' }, /needs at least one in "choices"/)
    await notDone('make-field', { name: 'A', kind: 'text', choices: ['B'] }, /belong to a field of the kind/)
    await notDone('make-field', { name: 'A', kind: 'choice', choices: ['B', 'b'] }, /stands twice/)
    await notDone('make-field', { name: 'A', kind: 'text', decimals: 2 }, /"decimals" belong/)
    await notDone('add-choice-to-field', { field: 'Rent', name: 'B' }, /has no choices/)
    await does('plan', { plan: 'free' })
    await notRead('list-fields', {}, NO_PLAN, 'not_allowed')
    await notDone('make-field', { name: 'B', kind: 'text' }, NO_PLAN, 'not_allowed')
  })
  test('the teams, and who is in one', async () => {
    expect((await read('list-teams', {})).map((one: any) => [one.name, one.about])).toEqual([['Shops', 'Who opens and runs the shops'], ['Website', null]])
    expect((await read('list-people-of-team', { team: 'shops' })).map((one: any) => [one.name, one.isGuest, one.leads])).toEqual([['Olivia Owner', false, true], ['Mia Member', false, false], ['Eddie Editor', false, false], ['Victor Viewer', true, false]])
    await does('organization', { is: false })
    await notRead('list-people-of-team', { team: 'Shops' }, /Shops/)
    expect(state().teams).toHaveLength(2)
  })
  test('anything by its name, of every kind', async () => {
    const { output, notes } = await answered('find-anything', { words: 'shop' })
    const found = output as any
    expect(notes).toEqual([expect.stringMatching(/It does not look into texts and comments/)])
    await notRead('find-anything', { words: '  ' }, /"words" needs at least one letter/)
    expect(found.map((one: any) => [one.kind, one.name])).toEqual(expect.arrayContaining([['template', 'Shop opening'], ['goal', 'Open five shops'], ['team', 'Shops']]))
    expect((await read('find-anything', { words: 'mia', kinds: ['person'] })).map((one: any) => one.name)).toEqual(['Mia Member'])
    expect(await read('find-anything', { words: 'Salaries', kinds: ['project'] })).toHaveLength(1)
  })
})
