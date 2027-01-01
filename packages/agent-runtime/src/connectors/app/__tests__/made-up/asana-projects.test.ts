/** Asana's projects as a whole, against its made-up copy: made from a template, copied, archived, how they stand and who works in them (ACT-10, #2144). */
import { describe, expect, test } from 'bun:test'
import { asanaToken, DEV_ASANA } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const SECOND = 1_000
const OPENING = { name: 'Shop Vienna', template: 'Shop opening', start: '2027-04-12', dates: [{ name: 'Opening day', day: '2027-05-10' }] }

function asanaWorld(projects?: string) {
  const world = madeUpWorld({ app: 'asana', service: 'asana', secretOf: asanaToken, person: 'olivia', fields: { workspace: DEV_ASANA.workspace, ...(projects !== undefined && { projects }) } })
  const { state } = world
  const does = (command: string, input: JsonObject = {}): any => world.apps.do('asana', command, input)
  const fault = (input: JsonObject) => world.apps.fault({ service: 'asana', ...input } as never)
  const project = (name: string): any => state().projects.find((one: any) => one.name === name && !one.archived)
  const task = (name: string, of?: string): any => state().tasks.find((one: any) => one.name === name && (of === undefined || one.places.some((place: any) => place.project === of)))
  const tasksOf = (name: string): any[] => state().tasks.filter((one: any) => one.places.some((place: any) => place.project === name))
  const sectionsOf = async (name: string): Promise<string[]> => (await world.read('read-project', { project: name })).sections.map((one: any) => one.name)
  const inSection = (name: string, section: string): string[] => tasksOf(name).filter((one) => one.places.some((place: any) => place.section === section)).map((one) => one.name)
  return { ...world, get apps() { return world.apps }, get connector() { return world.connector }, get time() { return world.time }, does, fault, project, task, tasksOf, sectionsOf, inSection }
}

describe('a project from a template', () => {
  const world = asanaWorld()
  const { read, done, notDone, notRead, does, task, tasksOf, inSection, project, fault, untilDone, later, state } = world
  test('the templates, with the dates and the roles that each one asks for', async () => {
    expect((await read('find-templates', {})).map((one: any) => [one.name, one.teamName])).toEqual([['Shop opening', 'Shops'], ['Team meeting', 'Website'], ['Handover', 'Shops']])
    expect((await read('find-templates', { team: 'website' })).map((one: any) => one.name)).toEqual(['Team meeting'])
    expect((await read('find-templates', { words: 'OPEN' })).map((one: any) => one.name)).toEqual(['Shop opening'])
    expect(await read('read-template', { template: 'shop opening' })).toMatchObject({ about: 'Everything from the contract to the first day.', dates: [{ date: '1', name: 'Project Start Date' }, { name: 'Opening day', about: 'The day on which the shop opens' }], roles: [{ name: 'Shop lead' }, { name: 'Builder' }] })
  })
  test('its dates are moved to the new beginning, and whatever falls on a public holiday goes on to the next day of work', async () => {
    const made = await done('make-project', { ...OPENING, roles: [{ role: 'shop lead', person: 'Mia Member' }, { role: 'Builder', person: 'editor@acme.test' }], about: 'The shop in **Vienna**.', sections: ['Contract', 'After'], layout: 'board', isPrivate: true, freeDays: ['2027-04-26', '2027-04-30', '2027-05-04'] })
    expect(made).toEqual({ project: project('Shop Vienna').gid, name: 'Shop Vienna', link: expect.stringContaining(`/project/${project('Shop Vienna').gid}`), sections: ['Contract', 'Building', 'Furnishing', 'Opening', 'After'].map((name) => ({ section: expect.stringMatching(/^\d+$/), name })), movedTasks: 2 })
    // 26 April and 30 April are free: the painting begins a day later and ends on the Monday after the weekend, and the task below it moves too
    expect(tasksOf('Shop Vienna').map((one) => [one.name, one.start, one.due, one.assignee])).toEqual([
      ['Sign the rent contract', '2027-04-12', '2027-04-14', 'mia'], ['Ask three painters', null, '2027-04-19', 'eddie'], ['Paint the walls', '2027-04-27', '2027-05-03', 'eddie'], ['Order the lamps', null, '2027-05-03', null], ['Sign for the door', null, '2027-05-07', null], ['Open the doors', null, '2027-05-10', 'mia'],
    ])
    expect(task('Buy the paint').due).toBe('2027-04-27')
    expect(project('Shop Vienna')).toMatchObject({ private: true })
    expect((await read('read-project', { project: 'Shop Vienna' })).about).toContain('Vienna')
  })
  test('a day that is missing, a date or a role that the template does not have, and a template that is gone are said before anything is made', async () => {
    await notDone('make-project', { name: 'A', template: 'Shop opening', start: '2027-04-12' }, /needs a day for "Opening day"/)
    await notDone('make-project', { ...OPENING, dates: [{ name: 'Last day', day: '2027-05-10' }] }, /asks for no date "Last day". It has "Project Start Date \(1\)", "Opening day/)
    await notDone('make-project', { ...OPENING, due: '2027-06-01' }, /has no date for the end of the project/)
    await notDone('make-project', { name: 'A', template: 'Team meeting', start: '2027-04-12' }, /It has no dates at all/)
    await notDone('make-project', { ...OPENING, roles: [{ role: 'Cook', person: 'mia' }] }, /has no role "Cook". It has "Shop lead", "Builder"/)
    await notDone('make-project', { ...OPENING, template: 'Shop closing' }, /shows no template "Shop closing"/)
    await notDone('make-project', { ...OPENING, freeDays: ['tomorrow'] }, /has to be a date/)
    await notDone('make-project', { ...OPENING, sections: ['After', 'after'] }, /stands twice in "sections"/)
    const { gid } = state().templates.find((one: any) => one.name === 'Shop opening')
    await does('template', { name: 'Shop opening', gone: true })
    await notDone('make-project', { ...OPENING, template: gid }, /no template \d+ any more/)
    await notRead('read-template', { template: gid }, /no template \d+ any more/)
  })
  test('on a free plan nothing is made, and the answer names the plan as Asana does', async () => {
    await does('plan', { plan: 'free' })
    await notRead('find-templates', {}, /need another plan of Asana. It says: "Payment Required: Project templates are only available from the plan Starter on. This workspace has Personal."/, 'not_allowed')
    await notDone('make-project', { ...OPENING, team: 'Shops' }, /There is|shows no template|another plan/, 'bad_input')
  })
  test('a copy that takes a minute: the run waits, and the project is there once and complete', async () => {
    await does('jobs', { seconds: 70 })
    const { outcome, sent, looks } = await untilDone(world.call('make-project', { ...OPENING, freeDays: ['2027-04-19'] }))
    expect(outcome.output).toMatchObject({ name: 'Shop Vienna', movedTasks: 1 })
    expect(looks.length).toBeGreaterThanOrEqual(3)
    expect(sent).toBeLessThanOrEqual(3)
    expect(state().projects.filter((one: any) => one.name === 'Shop Vienna')).toHaveLength(1)
    expect(task('Ask three painters').due).toBe('2027-04-20')
  })
  test('the answer with the number of the job is lost: a new project of this name shows that Asana has heard it, and an older one is not taken for it', async () => {
    const first = await done('make-project', OPENING)
    later(3 * MINUTE)
    fault({ fault: 'lost_answer', method: 'POST', path: '/instantiateProject', times: 1 })
    const { outcome } = await untilDone(world.call('make-project', { ...OPENING, sections: ['After'] }))
    const all = state().projects.filter((one: any) => one.name === 'Shop Vienna')
    expect(all).toHaveLength(2)
    expect(outcome.output.project).toBe(all[1].gid)
    expect(outcome.output.project).not.toBe(first.project)
    expect(outcome.output.sections.at(-1).name).toBe('After')
    expect(outcome.notes).toEqual([expect.stringMatching(/first answer of Asana was lost/)])
  })
  test('another new project whose name only begins the same is not taken for it', async () => {
    fault({ fault: 'error_500', method: 'POST', path: '/instantiateProject', times: 1 })
    const wants = world.call('make-project', OPENING)
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    await done('make-project', { ...OPENING, name: 'Shop Vienna North' })
    const { outcome } = await untilDone(wants)
    expect(outcome.output.project).toBe(project('Shop Vienna').gid)
  })
  test('a request that never arrived goes out again after a minute, and the project is there once', async () => {
    fault({ fault: 'error_500', method: 'POST', path: '/instantiateProject', times: 1 })
    await untilDone(world.call('make-project', OPENING))
    expect(state().projects.filter((one: any) => one.name === 'Shop Vienna')).toHaveLength(1)
  })
  test('every answer after it is lost: each section and each moved task is there once', async () => {
    for (const [method, path] of [['POST', '/sections'], ['PUT', '/tasks/']] as const) fault({ fault: 'lost_answer', method, path, times: 1 })
    const { outcome } = await untilDone(world.call('make-project', { ...OPENING, sections: ['After', 'Later'], freeDays: ['2027-04-19', '2027-05-03'] }))
    expect(outcome.output.sections.map((one: any) => one.name)).toEqual(['Contract', 'Building', 'Furnishing', 'Opening', 'After', 'Later'])
    expect([task('Ask three painters').due, task('Order the lamps').due]).toEqual(['2027-04-20', '2027-05-04'])
  })
  test('Asana breaks it off in the middle: that is told, and what is there of it can be looked at', async () => {
    await does('jobs', { break: 1 })
    expect(await world.connector.write(world.call('make-project', OPENING))).toMatchObject({ kind: 'not_known', code: 'server_refused', message: expect.stringMatching(/could not finish it. Look there for a part of it/) })
  })
  test('a job that never ends is looked after for a quarter of an hour', async () => {
    await does('jobs', { seconds: 3_600 })
    const wants = world.call('make-project', OPENING)
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_known' })
    expect(await world.connector.findWrite!(wants)).toMatchObject({ kind: 'not_known', cannotTell: true, message: expect.stringMatching(/still making the project/) })
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_known', message: expect.stringMatching(/still making the project/) })
    later(16 * MINUTE)
    expect(await world.connector.findWrite!(wants)).toMatchObject({ kind: 'not_known', message: expect.stringMatching(/for more than 15 minutes. Look there/) })
    expect(world.apps.log.filter(({ what }) => what.includes('/instantiateProject'))).toHaveLength(1)
  }, 20_000)
  test('the same call once more sends nothing while an answer can still come, and gives the same project when it is made', async () => {
    fault({ fault: 'lost_answer', method: 'POST', path: '/instantiateProject', times: 1 })
    const wants = world.call('make-project', OPENING)
    const orders = (): number => world.apps.log.filter(({ what }) => !what.startsWith('GET')).length
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_known', message: expect.stringMatching(/nobody knows yet whether it makes the project/) })
    expect(orders()).toBe(1)
    later(2 * MINUTE)
    const made = await world.connector.write(wants)
    expect(made).toMatchObject({ kind: 'done', output: { name: 'Shop Vienna' } })
    const [sent, asked] = [orders(), world.apps.log.length]
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: (made as unknown as { output: JsonObject }).output })
    expect(orders()).toBe(sent)
    // it does not even look at the project again
    expect(world.apps.log.slice(asked).filter(({ what }) => /\/(projects|jobs)\//.test(what))).toEqual([])
  })
  test('is made once in a hundred lost answers, also when the line breaks while its sections are made', async () => {
    for (let count = 0; count < 100; count++) {
      fault({ fault: 'lost_answer', method: 'POST', path: count % 3 === 0 ? '/sections' : '/instantiateProject', times: 1 })
      await untilDone(world.call('make-project', { name: `Meeting ${count}`, template: 'Team meeting', sections: ['Only'] }), 40_000)
      later(20 * SECOND)
    }
    const names = state().projects.map((one: any) => one.name).filter((name: string) => name.startsWith('Meeting '))
    expect([names.length, new Set(names).size]).toEqual([100, 100])
    expect(state().sections.filter((one: any) => one.name === 'Only')).toHaveLength(100)
  }, 60_000)
  test('forty tasks need fewer than sixty requests and seconds', async () => {
    await does('template', { name: 'Fair', tasks: 40, sections: ['Before', 'At the fair', 'After'] })
    const [begun, before] = [Date.now(), world.apps.log.length]
    const made = await done('make-project', { name: 'Fair in Graz', template: 'Fair', start: '2027-04-12', freeDays: ['2027-05-06', '2027-05-17'], sections: ['Bills'] })
    expect(tasksOf('Fair in Graz')).toHaveLength(40)
    expect(made.movedTasks).toBeGreaterThanOrEqual(2)
    expect(world.apps.log.length - before).toBeLessThan(60)
    expect(Date.now() - begun).toBeLessThan(60 * SECOND)
    expect(inSection('Fair in Graz', 'Bills')).toEqual([])
  })
})

describe('a new project without a template', () => {
  const world = asanaWorld()
  const { done, notDone, does, project, sectionsOf, state, fault, untilDone } = world
  test('its first section takes the place of the empty one, and the others follow in their order', async () => {
    const made = await done('make-project', { name: 'Fair', team: 'shops', sections: ['Before', 'At the fair', 'After'], start: '2027-04-01', due: '2027-04-30', about: 'All about it' })
    expect(made.sections.map((one: any) => one.name)).toEqual(['Before', 'At the fair', 'After'])
    expect(await sectionsOf('Fair')).toEqual(['Before', 'At the fair', 'After'])
    const before = world.apps.log.length
    expect(await done('make-project', { name: 'Bare', team: 'Shops' })).toMatchObject({ sections: [{ name: 'Untitled section' }], movedTasks: 0 })
    // nobody named a free day, so nobody has to look at the tasks
    expect(world.apps.log.slice(before).filter(({ what }) => what.includes('/tasks'))).toEqual([])
    await notDone('make-project', { name: '   ', team: 'Shops' }, /"name" needs between 1 and 1024 characters/)
  })
  test('an organisation wants a team, and a workspace knows none', async () => {
    await notDone('make-project', { name: 'Fair' }, /every project belongs to a team/)
    await notDone('make-project', { name: 'Fair', team: 'Website' }, /not a member of this team/, 'not_allowed')
    await does('organization', { is: false })
    await done('make-project', { name: 'Fair', sections: ['Before'] })
    expect(project('Fair')).toMatchObject({ private: false })
  })
  test('what belongs to a template, a beginning without an end, and dates on a free plan', async () => {
    await notDone('make-project', { name: 'Fair', team: 'Shops', roles: [{ role: 'Shop lead', person: 'mia' }] }, /belong to a template/)
    await notDone('make-project', { name: 'Fair', team: 'Shops', start: '2027-04-01' }, /needs an end too/)
    await does('plan', { plan: 'free' })
    await notDone('make-project', { name: 'Fair', team: 'Shops', due: '2027-04-01' }, /from the plan Starter on/, 'not_allowed')
    await done('make-project', { name: 'Fair', team: 'Shops' })
  })
  test('the answer is lost: it is there once', async () => {
    fault({ fault: 'lost_answer', method: 'POST', path: '/projects', times: 1 })
    const { outcome } = await untilDone(world.call('make-project', { name: 'Fair', team: 'Shops', sections: ['Before', 'After'] }))
    expect(state().projects.filter((one: any) => one.name === 'Fair')).toEqual([expect.objectContaining({ gid: outcome.output.project })])
    expect(await sectionsOf('Fair')).toEqual(['Before', 'After'])
  })
})

describe('a copy of a project', () => {
  const world = asanaWorld()
  const { done, notDone, task, tasksOf, project, state, fault, untilDone, does, read } = world
  test('has the tasks with what was named, and every date moves by the same number of days', async () => {
    await does('change', { task: 'Write the page about prices', due: '2027-04-07' })
    const made = await done('copy-project', { project: 'Website', name: 'Website 2028', due: '2027-05-05', freeDays: ['2027-04-28'] })
    // the last task is due on 14 April, and on 5 May in the copy: three weeks later
    expect(tasksOf('Website 2028').map((one) => [one.name, one.due, one.assignee])).toEqual([['The menu is broken on phones', '2027-05-05', 'eddie'], ['Write the page about prices', '2027-04-29', 'mia'], ['Choose a colour', null, null]])
    expect(made.movedTasks).toBe(1)
    expect(state().tasks.filter((one: any) => one.name === 'Try it on Phone B')).toHaveLength(2)
    // nobody is told and nobody gets in unless somebody says so
    expect(project('Website 2028').members).toEqual(['olivia'])
    expect(tasksOf('Website 2028')[1].followers.toSorted()).toEqual(['mia', 'olivia'])
    expect(tasksOf('Website 2028')[0].files).toEqual([])
  })
  test('with people and files when they are named, and without the texts when they are not', async () => {
    await done('copy-project', { project: 'Website', name: 'B', takes: ['people', 'files'], isPrivate: true })
    expect(project('B').members.toSorted()).toEqual(['adam', 'eddie', 'mia', 'olivia', 'victor'])
    expect(project('B').private).toBe(true)
    const [menu] = tasksOf('B')
    expect([menu.files.length, menu.html, menu.assignee, menu.due]).toEqual([1, '<body></body>', null, null])
  })
  test('a day at the weekend goes on to Monday, unless people work then', async () => {
    await done('copy-project', { project: 'Website', name: 'C', due: '2027-04-17' })
    await done('copy-project', { project: 'Website', name: 'D', due: '2027-04-17', alsoWeekends: true })
    expect([task('The menu is broken on phones', 'C').due, task('The menu is broken on phones', 'D').due]).toEqual(['2027-04-19', '2027-04-17'])
  })
  test('a beginning and an end together, and a project that others keep for themselves', async () => {
    await notDone('copy-project', { project: 'Website', name: 'E', start: '2027-05-01', due: '2027-06-01' }, /and not both/)
    const { gid } = project('Salaries')
    world.as('mia')
    await notDone('copy-project', { project: gid, name: 'E' }, /do not have access/, 'not_allowed')
    await notDone('copy-project', { project: 'Salaries', name: 'E' }, /shows no project "Salaries"/)
  })
  test('a task with a time keeps it by the clock of the place, also over the night in which the clocks change, and its day is the day there', async () => {
    for (const [title, dueAt] of [['Before Easter', '2027-03-26T10:00:00+01:00'], ['At midnight', '2027-03-30T00:30:00+02:00']]) await done('make-task', { project: 'Website', title: title!, dueAt: dueAt! })
    const freeDays = ['2027-03-26', '2027-03-29', '2027-03-30']
    const due = (project: string): string[] => ['Before Easter', 'At midnight'].map((title) => new Date(task(title, project).due).toISOString())
    await done('copy-project', { project: 'Website', name: 'By our clock', takes: ['dates'], freeDays, zone: 'Europe/Vienna' })
    expect(due('By our clock')).toEqual(['2027-03-31T08:00:00.000Z', '2027-03-30T22:30:00.000Z'])
    // without a zone it is the clock of UTC, by which "At midnight" is on the 29th
    await done('copy-project', { project: 'Website', name: 'By UTC', takes: ['dates'], freeDays })
    expect(due('By UTC')).toEqual(['2027-03-31T09:00:00.000Z', '2027-03-31T22:30:00.000Z'])
    await notDone('copy-project', { project: 'Website', name: 'Nowhere', freeDays, zone: 'Vienna' }, /"Vienna" is no time zone/)
  })
  test('an answer that is lost, and a copy that takes its time', async () => {
    await does('jobs', { seconds: 45 })
    fault({ fault: 'lost_answer', method: 'POST', path: '/duplicate', times: 1 })
    await untilDone(world.call('copy-project', { project: 'Website', name: 'F' }))
    expect(state().projects.filter((one: any) => one.name === 'F')).toHaveLength(1)
    expect(await read('find-tasks', { project: 'F' })).toHaveLength(3)
  })
})

describe('a project itself', () => {
  const world = asanaWorld()
  const { read, done, notDone, lost, project, state } = world
  test('gets another name, text, dates and owner, and the answer says what stood there before', async () => {
    const changed = await done('change-project', { project: 'Office move', name: 'Move to Graz', about: 'We go.', start: '2027-05-01', due: '2027-06-30', owner: 'mia member', color: 'light-green', layout: 'timeline' })
    expect(changed).toEqual({ project: project('Move to Graz').gid, link: expect.any(String), before: { name: 'Office move', about: null, start: null, due: null, owner: expect.stringMatching(/^\d+$/), isPrivate: false } })
    expect(await done('change-project', { project: 'Move to Graz', start: null })).toMatchObject({ before: { name: 'Move to Graz', about: 'We go.', start: '2027-05-01', due: '2027-06-30' } })
    expect(await done('change-project', { project: 'Move to Graz', about: null })).toMatchObject({ before: { start: null, due: '2027-06-30' } })
  })
  test('no end below a beginning, nothing to change, and somebody who may not', async () => {
    await notDone('change-project', { project: 'Office move', start: '2027-05-01' }, /needs an end too/)
    await notDone('change-project', { project: 'Office move' }, /Say what should change/)
    await notDone('change-project', { project: 'Office move', due: '2027-02-30' }, /has to be a date/)
  })
  test('a lost answer is found again, with what stood there before', async () => {
    const { found } = await lost('change-project', { project: 'Office move', name: 'Move', isPrivate: true }, { method: 'PUT', times: 3 })
    expect(found).toMatchObject({ kind: 'found', output: { before: { name: 'Office move', isPrivate: false } } })
    expect((await lost('change-project', { project: 'Move', about: 'x' }, { fault: 'error_500', method: 'PUT', times: 3 })).found.kind).toBe('not_found')
  })
  test('is archived and opened again, and doing it twice changes nothing', async () => {
    const { gid } = project('Office move')
    expect(await done('archive-project', { project: 'Office move' })).toMatchObject({ project: gid })
    expect(state().projects.find((one: any) => one.gid === gid).archived).toBe(true)
    await done('archive-project', { project: gid })
    expect(await done('open-project-again', { project: gid })).toMatchObject({ project: gid })
    expect((await lost('archive-project', { project: gid }, { method: 'PUT', times: 3 })).found.kind).toBe('found')
    expect((await lost('open-project-again', { project: gid }, { method: 'PUT', times: 3 })).found.kind).toBe('found')
    expect(project('Office move').archived).toBe(false)
  })
  test('its brief, and a project without one', async () => {
    expect(await read<JsonObject>('read-brief', { project: project('Website').gid })).toEqual({ project: project('Website').gid, title: 'What the website is for', text: '# Goal\n\nSell lamps, *and only lamps*.', link: expect.any(String) })
    expect(await read('read-brief', { project: 'Office move' })).toMatchObject({ title: null, text: null })
  })
})

describe('sections', () => {
  const world = asanaWorld()
  const { done, notDone, lost, shown, does, project, sectionsOf, inSection, state, fault, untilDone } = world
  const twice = async (): Promise<string[]> => {
    await does('project', { name: 'Twice', person: 'olivia', sections: ['Open', 'Open', 'Done'] })
    return (await world.read('read-project', { project: 'Twice' })).sections.map((one: any) => one.section)
  }
  test('a new one stands where it was asked for', async () => {
    expect(await done('make-section', { project: 'Website', name: 'Checked', after: 'Doing' })).toEqual({ project: project('Website').gid, section: expect.stringMatching(/^\d+$/) })
    await done('make-section', { project: 'Website', name: 'Ideas', before: 'To do' })
    await done('make-section', { project: 'Website', name: 'Old' })
    expect(await sectionsOf('Website')).toEqual(['Ideas', 'To do', 'Doing', 'Checked', 'Done', 'Old'])
    await notDone('make-section', { project: 'Website', name: 'X', before: 'Done', after: 'Done' }, /and not both/)
    await notDone('make-section', { project: 'Website', name: 'X', after: 'Nowhere' }, /no section "Nowhere"/)
  })
  test('is renamed and moved in one go, and says how it was called', async () => {
    expect(await done('change-section', { project: 'Website', section: 'done', name: 'Finished', before: 'To do' })).toMatchObject({ nameBefore: 'Done' })
    expect(await sectionsOf('Website')).toEqual(['Finished', 'To do', 'Doing'])
    await notDone('change-section', { project: 'Website', section: 'Doing' }, /Say what should change/)
    await notDone('change-section', { project: 'Website', section: 'Doing', after: 'Doing' }, /beside itself/)
  })
  test('of two with one name somebody says which one is meant', async () => {
    const [first, second] = (await twice()) as [string, string]
    await notDone('change-section', { project: 'Twice', section: 'Open', name: 'New' }, new RegExp(`has 2 sections "Open". Give the number of one: ${first}, ${second}`))
    await done('change-section', { project: 'Twice', section: second, name: 'New' })
    expect(await sectionsOf('Twice')).toEqual(['Open', 'New', 'Done'])
  })
  test('an empty one can be deleted, one with tasks and the last one cannot', async () => {
    await notDone('delete-section', { project: 'Website', section: 'Doing' }, /There is a task in the section "Doing"/)
    await does('project', { name: 'Small', person: 'olivia', sections: ['Only'] })
    await notDone('delete-section', { project: 'Small', section: 'Only' }, /last remaining section/, 'server_refused')
    await done('make-section', { project: 'Small', name: 'More' })
    expect(await shown('delete-section', { project: 'Small', section: 'more' })).toEqual({ parts: [{ title: 'More', to: 'Small' }] })
    expect(await done('delete-section', { project: 'Small', section: 'More' })).toEqual({ project: project('Small').gid, name: 'More' })
  })
  test('lost answers: each is there once, or gone', async () => {
    expect((await lost('make-section', { project: 'Website', name: 'New' }, { method: 'POST' })).found.kind).toBe('found')
    expect((await lost('make-section', { project: 'Website', name: 'New' }, { fault: 'error_500', method: 'POST' })).found.kind).toBe('not_found')
    expect(await sectionsOf('Website')).toEqual(['To do', 'Doing', 'Done', 'New'])
    // its first half was done: the old name is not there any more, and the second half still comes
    fault({ fault: 'lost_answer', method: 'PUT', path: '/sections/', times: 3 })
    const wants = world.call('change-section', { project: 'Website', section: 'New', name: 'Newer', before: 'To do' })
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    expect((await world.connector.findWrite!(wants))!.kind).toBe('not_found')
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { nameBefore: 'New' } })
    expect(await sectionsOf('Website')).toEqual(['Newer', 'To do', 'Doing', 'Done'])
    expect((await lost('delete-section', { project: 'Website', section: 'Newer' }, { method: 'DELETE' })).found.kind).toBe('found')
  })
  test('all tasks of one go below those of another one, in their order', async () => {
    for (const name of ['One', 'Two', 'Three']) await does('task', { name, project: 'Website', section: 'To do', person: 'olivia' })
    expect(await done('move-to-section', { project: 'Website', from: 'To do', section: 'Doing' })).toEqual({ project: project('Website').gid, section: expect.any(String), moved: 4, areMore: false })
    expect(inSection('Website', 'Doing')).toEqual(['The menu is broken on phones', 'Write the page about prices', 'One', 'Two', 'Three'])
    expect(inSection('Website', 'To do')).toEqual([])
  })
  test('named tasks go, and one of another project does not slip in', async () => {
    await does('task', { name: 'One', project: 'Website', section: 'To do', person: 'olivia' })
    const number = (name: string): string => state().tasks.find((one: any) => one.name === name).gid
    await notDone('move-to-section', { project: 'Website', tasks: [number('One'), number('Order boxes')], section: 'Done' }, /is not in this project/)
    expect(await done('move-to-section', { project: 'Website', tasks: [number('One'), number('Choose a colour')], section: 'Done' })).toMatchObject({ moved: 1 })
    expect(inSection('Website', 'Done')).toEqual(['Choose a colour', 'One'])
    await notDone('move-to-section', { project: 'Website', section: 'Done' }, /Name the tasks/)
    await notDone('move-to-section', { project: 'Website', from: 'Done', section: 'Done' }, /in this section already/)
  })
  test('a hundred at once, and the answer says that others are left; a break in the middle moves none twice', async () => {
    for (let count = 1; count <= 130; count++) await does('task', { name: `Task ${count}`, project: 'Office move', section: 'Before', person: 'olivia' })
    expect(await done('move-to-section', { project: 'Office move', from: 'Before', section: 'After' })).toMatchObject({ moved: 100, areMore: true })
    const wants = world.call('move-to-section', { project: 'Office move', from: 'Before', section: 'After' })
    fault({ fault: 'lost_answer', method: 'POST', path: '/addTask', times: 6 })
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    // most of them are not there yet, so it is not done
    expect((await world.connector.findWrite!(wants))!.kind).toBe('not_found')
    const { outcome } = await untilDone(wants)
    expect(outcome.output).toMatchObject({ moved: 31, areMore: false })
    expect(inSection('Office move', 'After').slice(-2)).toEqual(['Task 129', 'Task 130'])
  }, 60_000)
})

describe('how a project stands, and who works in it', () => {
  const world = asanaWorld()
  const { read, done, notDone, lost, does, project, state, shown, entries, later, as } = world
  test('a state is written, is there once, and can be taken back', async () => {
    const wrote = await done('write-state-of-project', { project: 'Website', state: 'at_risk', title: 'Late by a week', text: 'The lamps **do not come**.' })
    expect((await read('read-states-of-project', { project: 'Website' }))[0]).toEqual({ update: wrote.update, state: 'at_risk', title: 'Late by a week', text: 'The lamps **do not come**.', by: expect.any(String), byName: 'Olivia Owner', at: expect.any(String) })
    await done('write-state-of-project', { project: 'Website', state: 'on_hold' })
    expect(state().updates.at(-1)).toMatchObject({ title: 'On hold', by: 'olivia' })
    const { found } = await lost('write-state-of-project', { project: 'Website', state: 'on_track', title: 'Good again' }, { method: 'POST' })
    expect(found.kind).toBe('found')
    // the same words once more are a second state
    expect((await lost('write-state-of-project', { project: 'Website', state: 'on_track', title: 'Good again' }, { fault: 'error_500', method: 'POST' })).found.kind).toBe('not_found')
    expect(await shown('delete-state-of-project', { update: wrote.update })).toEqual({ parts: [{ title: 'Late by a week', to: 'Website' }] })
    await done('delete-state-of-project', { update: wrote.update })
    expect(state().updates.some((one: any) => one.gid === wrote.update)).toBe(false)
    expect((await lost('delete-state-of-project', { update: state().updates.at(-1).gid }, { method: 'DELETE' })).found.kind).toBe('found')
    await notDone('delete-state-of-project', { update: wrote.update }, /Unknown object/, 'not_found')
  })
  test('those since a moment, the newest first', async () => {
    const since = world.time.toISOString()
    later(MINUTE)
    for (const title of ['One', 'Two']) { await does('state', { state: 'on_track', title }); later(MINUTE) }
    expect((await read('read-states-of-project', { project: 'Website', since })).map((one: any) => one.title)).toEqual(['Two', 'One'])
  })
  test('starts: a new state of a project, only this one, and not our own', async () => {
    later(20 * MINUTE)
    await does('state', { project: 'Office move', state: 'at_risk', title: 'No boxes' })
    await does('state', { state: 'on_track', title: 'All good' })
    await done('write-state-of-project', { project: 'Website', state: 'complete' })
    later(MINUTE)
    expect((await entries('project-state-changed')).map((one) => [one.projectName, one.state, one.title, one.byName])).toEqual([['Office move', 'at_risk', 'No boxes', 'Adam Admin'], ['Website', 'on_track', 'All good', 'Adam Admin']])
    expect((await entries('project-state-changed', { project: 'Website', alsoOwn: true })).map((one) => one.title)).toEqual(['All good', 'Complete'])
    expect(await entries('project-state-changed', { state: 'off_track' })).toEqual([])
  })
  test('starts: a new project of somebody else that the account sees', async () => {
    later(20 * MINUTE)
    await does('project', { name: 'Fair', person: 'mia' })
    await does('project', { name: 'Secret', person: 'mia', private: true })
    await does('project', { name: 'Mine', person: 'olivia' })
    later(MINUTE)
    expect((await entries('project-made')).map((one) => [one.name, one.ownerName, one.teamName])).toEqual([['Fair', 'Mia Member', 'Shops']])
    expect((await entries('project-made', { alsoOwn: true })).map((one) => one.name)).toEqual(['Fair', 'Mine'])
  })
  test('people come in with what they may do, and the person who says yes sees it before', async () => {
    const input = { project: 'Salaries', people: ['Mia Member', 'editor@acme.test'], may: 'comment' }
    const { rights, people, parts } = await shown('add-people-to-project', input)
    expect([parts[0].title, people]).toEqual(['Salaries', 2])
    expect(rights).toEqual([{ who: 'Mia Member', before: null, after: 'comment' }, { who: 'editor@acme.test', before: null, after: 'comment' }, { who: 'Olivia Owner', before: 'own', after: 'own' }, { who: 'Adam Admin', before: 'change', after: 'change' }])
    const added = await done('add-people-to-project', input)
    expect(project('Salaries').members).toEqual(['olivia', 'adam', 'mia', 'eddie'])
    expect((await read<JsonObject[]>('read-people-of-project', { project: 'Salaries' })).map(({ name, isTeam, may }) => [name, isTeam, may])).toEqual([['Olivia Owner', false, 'own'], ['Adam Admin', false, 'change'], ['Mia Member', false, 'comment'], ['Eddie Editor', false, 'comment']])
    expect((await read<JsonObject[]>('read-people-of-project', { project: 'Salaries', may: 'comment' })).map(({ person }) => person)).toEqual(added.people)
    // whoever was there before stays when it is taken back
    const again = await done('add-people-to-project', { project: 'Salaries', people: ['mia member', 'adam admin'], may: 'read' })
    expect(again).toMatchObject({ people: [], changed: [{ before: 'comment' }, { before: 'change' }] })
    expect((await shown('remove-people-from-project', { project: 'Salaries', people: added.people })).rights.slice(0, 2)).toMatchObject([{ before: 'read', after: null }, { before: 'comment', after: null }])
    expect(await done('remove-people-from-project', { project: 'Salaries', people: added.people })).toMatchObject({ people: added.people })
    expect(project('Salaries').members).toEqual(['olivia', 'adam'])
    // who was not in it stands not in the answer, and everybody else stays as they are
    const both = { project: 'Salaries', people: ['mia member', 'adam admin'] }
    expect((await shown('remove-people-from-project', both)).rights).toEqual([{ who: 'mia member', before: null, after: null }, { who: 'Adam Admin', before: 'read', after: null }, { who: 'Olivia Owner', before: 'own', after: 'own' }])
    expect((await done('remove-people-from-project', both)).people).toHaveLength(1)
    await notDone('add-people-to-project', { project: 'Salaries', people: ['  '] }, /Name at least one person in "people"/)
  })
  test('a break between two people brings nobody in twice and forgets nobody', async () => {
    world.fault({ fault: 'lost_answer', method: 'POST', path: '/memberships', times: 1 })
    const wants = world.call('add-people-to-project', { project: 'Salaries', people: ['mia member', 'eddie editor'] })
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    expect((await world.connector.findWrite!(wants))!.kind).toBe('not_found')
    const outcome: any = await world.connector.write(wants)
    expect(outcome.output.people).toHaveLength(2)
    expect((await world.connector.findWrite!(wants))).toMatchObject({ kind: 'found' })
    expect((await lost('remove-people-from-project', { project: 'Salaries', people: ['mia member'] }, { method: 'DELETE', times: 3 })).found.kind).toBe('found')
  })
  test('the owner stays, and whoever only reads brings nobody in', async () => {
    await notDone('remove-people-from-project', { project: 'Salaries', people: ['me'] }, /owner of a project cannot be removed/, 'server_refused')
    await done('add-people-to-project', { project: 'Salaries', people: ['victor viewer'], may: 'read' })
    as('victor')
    await notDone('add-people-to-project', { project: 'Salaries', people: ['mia member'] }, /do not have the necessary permissions/, 'not_allowed')
  })
})

describe('a connection that is kept to some projects', () => {
  const own = asanaWorld('own')
  test('with "own" it works in those that belong to the account, also in new ones, and says so for the others', async () => {
    const { done, notDone, notRead, read, does, project, task } = own
    own.as('mia')
    await does('project', { name: 'Mine', person: 'mia', sections: ['Open', 'Done'] })
    await does('project', { name: 'Theirs', person: 'adam', sections: ['Open'] })
    const mine = await done('make-task', { project: 'Mine', section: 'Open', title: 'First' })
    await done('make-project', { name: 'New one', team: 'Shops', sections: ['Open'] })
    await done('make-task', { project: 'New one', title: 'Second' })
    for (const [action, input] of [
      ['make-task', { project: 'Theirs', title: 'No' }], ['make-section', { project: 'Theirs', name: 'No' }], ['write-state-of-project', { project: 'Theirs', state: 'on_track' }], ['archive-project', { project: 'Theirs' }], ['copy-project', { project: 'Theirs', name: 'No' }], ['add-people-to-project', { project: 'Theirs', people: ['me'] }],
      // a task is not carried out of the allowed projects either, nor out of others into them
      ['move-task', { task: mine.task, project: 'Theirs' }], ['move-task', { task: task('Order boxes').gid, project: 'Mine' }], ['change-task', { task: task('Order boxes').gid, title: 'No' }], ['write-comment', { task: task('Order boxes').gid, text: 'No' }], ['delete-task', { task: task('Order boxes').gid }],
      ['add-followers', { task: task('Order boxes').gid, people: ['me'] }], ['put-below-task', { task: mine.task, parent: task('Order boxes').gid }], ['copy-task', { task: task('Order boxes').gid, name: 'No' }], ['make-task', { assignee: 'me', title: 'No' }], ['make-task', { parent: task('Order boxes').gid, title: 'No' }],
      // what belongs to the whole company
      ['make-field', { name: 'No', kind: 'text' }], ['make-tag', { name: 'No' }], ['delete-tag', { tag: 'urgent' }], ['add-choice-to-field', { field: 'Priority', name: 'No' }],
    ] as Array<[string, JsonObject]>) await notDone(action, input, /works only in the projects that its setting "projects" names/, 'not_allowed')
    for (const [action, input] of [['read-project', { project: 'Theirs' }], ['read-people-of-project', { project: 'Theirs' }], ['find-tasks', { project: 'Theirs' }], ['read-task', { task: task('Order boxes').gid }], ['read-comments', { task: task('Order boxes').gid }], ['read-history-of-task', { task: task('Order boxes').gid }], ['read-brief', { project: 'Website' }]] as Array<[string, JsonObject]>) await notRead(action, input, /works only in the projects/, 'not_allowed')
    expect((await read('find-projects', {})).map((one: any) => one.name).toSorted()).toEqual(['Mine', 'New one'])
    await does('change', { task: 'Order boxes', assignee: 'mia' })
    await does('change', { task: 'First', assignee: 'mia' })
    expect((await read('find-tasks', { assignee: 'me' })).map((one: any) => one.title)).toEqual(['First'])
    expect((await read('find-anything', { words: 'e' })).filter((one: any) => ['task', 'project'].includes(one.kind)).map((one: any) => one.name).toSorted()).toEqual(['Mine', 'New one', 'Second'])
    expect(project('Theirs')).toBeDefined()
  })
  const numbers = asanaWorld('1209000000000000001')
  test('with numbers only those, and a new project is none of them', async () => {
    await numbers.notDone('make-project', { name: 'A', team: 'Shops' }, /a new project is none of them. Add "own" to it/, 'not_allowed')
    await numbers.notDone('change-goal', { goal: 'Open five shops', reached: 3 }, /a goal belongs to the whole company/, 'not_allowed')
    await numbers.notRead('read-project', { project: 'Website' }, /works only in the projects/, 'not_allowed')
    expect(await numbers.read<JsonObject[]>('find-projects', {})).toEqual([])
  })
  test('a comment and a file are looked up by their task, and a task below another one by the one above it', async () => {
    const { done, notDone, does, task } = own
    own.as('mia')
    await does('project', { name: 'Mine', person: 'mia', sections: ['Open'] })
    const first = await done('make-task', { project: 'Mine', title: 'First' })
    const below = await done('make-task', { parent: first.task, title: 'Below' })
    const { comment } = await done('write-comment', { task: below.task, text: 'Yes' })
    await done('delete-comment', { comment })
    const menu = task('The menu is broken on phones')
    await notDone('delete-comment', { comment: menu.comments[0].gid }, /works only in the projects/, 'not_allowed')
    await notDone('remove-file', { file: menu.files[0].gid }, /works only in the projects/, 'not_allowed')
  })
})

describe('names as people type them', () => {
  const { read, done, project } = asanaWorld()
  test('with 200 letters, umlauts, emoji, letters from right to left and signs of a page: they stand there as they were typed', async () => {
    for (const name of ['Ä'.repeat(200), 'Eröffnung 🏪👩‍👩‍👧 Käsegasse', 'متجر جديد في فيينا', '<b>Shop</b> & "Co" \'x\'', 'null', '0', '2027']) {
      const { project: number } = await done('make-project', { name, sections: [`In ${name}`.slice(0, 200)], team: 'Shops' })
      await done('make-section', { project: number, name })
      await done('make-task', { project: number, section: name, title: name })
      await done('make-tag', { name })
      expect(project(name).gid).toBe(number)
      expect((await read('read-project', { project: name })).sections.map((one: any) => one.name)).toEqual([`In ${name}`.slice(0, 200), name])
      expect(await read('find-tasks', { project: name })).toMatchObject([{ title: name, places: [{ name }] }])
      expect((await read('find-tags', { words: name })).map((one: any) => one.name)).toContain(name)
    }
  })
})
