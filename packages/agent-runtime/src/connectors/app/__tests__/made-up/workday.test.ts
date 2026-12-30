/** Workday against its made-up copy: an absence that is asked for once, days off, warnings, whoever may not see something, pages, reports of a company, and a program that works as an integration system user. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { DEV_WORKDAY, wid, workdayPerson } from '../../../../../../../infra/dev/fake-apps/workday.ts'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const world = madeUpWorld({
  app: 'workday', service: 'workday', person: 'olivia', signIn: { area: { client_id: DEV_WORKDAY.clientId } }, secretOf: (person) => deskToken('workday', person),
  fields: { host: DEV_WORKDAY.host, pages: DEV_WORKDAY.pages, tenant: DEV_WORKDAY.tenant },
})
const { read, answered, done, notDone, notRead, state, later, as, entries } = world
const workday = (command: string, input: JsonObject = {}): any => world.apps.do('workday', command, input)
/** The answer of the change is lost, and not the one of a question before it. */
const lost = (action: string, input: JsonObject, fault: JsonObject = {}) => world.lost(action, input, { method: 'POST', ...fault })
beforeEach(() => void world.apps.limits(false))

const [MIA, EDDIE, OLIVIA, ADAM, VICTOR, NORA, JOSE] = ['mia', 'eddie', 'olivia', 'adam', 'victor', 'nora', 'jose'].map(workdayPerson) as [string, string, string, string, string, string, string]
/** Monday to Friday. */
const WEEK = { from: '2027-04-05', to: '2027-04-09' }
const VACATION = { person: MIA, type: 'Vacation', ...WEEK }
/** Nobody can say what became of it, so a person looks. */
const UNTOLD = { kind: 'not_known', cannotTell: true }
const asked = () => state().requests.filter((one: any) => one.type === 'Request Time Off')
const daysOff = (name = 'Mia Member') => state().entries.filter((one: any) => one.person === name)

describe('an absence is asked for once', () => {
  test('a lost answer: the request is found by its person, its kind and its days, and one that never came is not', async () => {
    const { found, again } = await lost('ask-absence', VACATION)
    expect(found).toMatchObject({ kind: 'found', times: 1, output: { state: 'asked' } })
    const { request } = (found as any).output
    expect(asked()).toMatchObject([{ request, person: 'Mia Member', status: 'In Progress' }])
    // whoever leads the person has decided meanwhile
    await workday('decide', { request, answer: 'approve' })
    expect(await again()).toMatchObject({ kind: 'found', times: 1, output: { request, state: 'approved' } })
    expect(await world.connector.findWrite!(world.call('ask-absence', { ...VACATION, person: EDDIE }))).toEqual({ kind: 'not_found' })
    // something was begun for Mia, and nothing says that it is not this one
    expect(await world.connector.findWrite!(world.call('ask-absence', { ...VACATION, type: 'Sick' }))).toMatchObject(UNTOLD)
  })

  test('the same call again asks for nothing twice, and the same days are refused before anything leaves', async () => {
    const wants = world.call('ask-absence', VACATION)
    expect((await world.connector.write(wants)).kind).toBe('done')
    // what the engine does after a lost answer, when nobody has looked before
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('For 2027-04-05 there is an entry of the kind "Vacation" already (Submitted).') })
    await notDone('ask-absence', { ...VACATION, from: '2027-04-09', to: '2027-04-12' }, 'For 2027-04-09 there is an entry')
    // half a day off and half a day at the doctor are two things
    expect(asked()).toHaveLength(1)
    expect(daysOff()).toHaveLength(5)
  })

  test('Workday has made it and says that it took too long (S38): it counts as an answer that never came', async () => {
    await workday('late', { times: 1 })
    const wants = world.call('ask-absence', VACATION)
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_known' })
    expect(await world.connector.findWrite!(wants)).toMatchObject({ kind: 'found', times: 1, output: { request: asked()[0].request } })
  })

  test('one that somebody entered there themselves before is not taken for ours, and one of a program neither', async () => {
    await workday('enter', { person: 'mia', ...WEEK })
    later(10 * MINUTE)
    await notDone('ask-absence', VACATION, 'an entry of the kind "Vacation" already (Approved)')
    const { private_key } = await workday('certificate')
    world.withCertificate(DEV_WORKDAY.clientId, DEV_WORKDAY.account, private_key)
    world.apps.fault({ fault: 'error_500', service: 'workday', method: 'POST', path: `/ccx/api/absenceManagement/v5/${DEV_WORKDAY.tenant}/workers/${EDDIE}/requestTimeOff` })
    const wants = world.call('ask-absence', { ...VACATION, person: EDDIE })
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    // Eddie enters the same days in Workday, while nobody knows yet what became of ours
    await workday('enter', { person: 'eddie', ...WEEK })
    later(5 * MINUTE)
    expect(await world.connector.findWrite!(wants)).toEqual({ kind: 'not_found' })
  })

  test('two requests for the same person at the same time are told apart by what they say, and else nobody guesses', async () => {
    const one = await lost('ask-absence', { ...VACATION, comment: 'The first week' })
    const two = await lost('ask-absence', { ...VACATION, from: '2027-04-12', to: '2027-04-13', comment: 'And two days more' })
    const [first, second] = asked()
    expect(one.found).toMatchObject({ kind: 'found', output: { request: first.request } })
    expect(two.found).toMatchObject({ kind: 'found', output: { request: second.request } })
    expect(await one.again()).toMatchObject({ kind: 'found', output: { request: first.request } })
    // without a word there are two that could be it
    const third = await lost('ask-absence', { ...VACATION, from: '2027-04-19', to: '2027-04-19' })
    expect(third.found).toMatchObject(UNTOLD)
  })

  test('one that was refused before anybody looked is found when it says what for, and without a word nobody claims it', async () => {
    const said = { ...VACATION, comment: 'Moving house' }
    const { again } = await lost('ask-absence', said)
    await workday('decide', { request: 'mia', answer: 'deny' })
    expect(await again()).toMatchObject({ kind: 'found', output: { state: 'refused' } })
    const silent = await lost('ask-absence', { ...VACATION, person: EDDIE })
    await workday('decide', { request: 'eddie', answer: 'deny' })
    expect(await silent.again()).toMatchObject(UNTOLD)
  })

  test('taking back is looked for by where the request stands, and twice is once', async () => {
    const { request } = await done('ask-absence', VACATION)
    const { found } = await lost('withdraw-absence', { request, comment: 'We stay here.' })
    expect(found).toMatchObject({ kind: 'found', times: 1, output: { request, state: 'withdrawn', stateName: 'Canceled' } })
    expect(daysOff()).toEqual([])
    expect(await done('withdraw-absence', { request })).toEqual({ request, state: 'withdrawn', stateName: 'Canceled' })
    expect(asked()[0].comments).toEqual(['We stay here.'])
    // and an approved one is rescinded
    const other = await done('ask-absence', VACATION)
    await workday('decide', { request: other.request, answer: 'approve' })
    expect(await done('withdraw-absence', other)).toMatchObject({ state: 'withdrawn', stateName: 'Rescinded' })
    expect(daysOff()).toEqual([])
    // one that was refused counts for nothing, and nobody writes anything about it
    const no = await done('ask-absence', VACATION)
    await workday('decide', { request: no.request, answer: 'deny' })
    expect(await done('withdraw-absence', no)).toMatchObject({ state: 'refused', stateName: 'Denied' })
    expect(asked().at(-1)).toMatchObject({ status: 'Denied', comments: [] })
  }, 20_000)
})

describe('what is asked for', () => {
  test('only days on which the person works count, and a weekend between them does not make two absences', async () => {
    const made = await done('ask-absence', { ...VACATION, type: 'vacation', from: '2027-04-08', to: '2027-04-13' })
    expect(made).toEqual({ request: asked()[0].request, state: 'asked', stateName: 'In Progress', days: 4, quantity: '4', unit: 'days' })
    expect(daysOff().map(({ date }: any) => date)).toEqual(['2027-04-08', '2027-04-09', '2027-04-12', '2027-04-13'])
    expect(await read<any>('find-absences', { person: MIA, from: '2027-04-01', to: '2027-04-30' })).toEqual([
      { absence: null, kind: 'time_off', type: state().kinds.vacation, typeName: 'Vacation', from: '2027-04-08', to: '2027-04-13', quantity: '4', unit: 'days', state: 'asked', stateName: 'Submitted', comment: null },
    ])
    await notDone('ask-absence', { ...VACATION, from: '2027-04-10', to: '2027-04-11' }, 'works on none of these days')
  })

  test('half days, hours and what is left', async () => {
    expect(await done('ask-absence', { ...VACATION, to: '2027-04-06', dayQuantity: '0.5' })).toMatchObject({ days: 2, quantity: '1' })
    expect(await read<any>('find-balances', { person: MIA })).toEqual([
      { account: wid('plan/vacation'), name: 'Vacation Plan', quantity: '29', unit: 'days', on: '2027-03-31' }, { account: wid('plan/overtime'), name: 'Overtime Account', quantity: '12.5', unit: 'hours', on: '2027-03-31' },
    ])
    expect(await done('ask-absence', { person: EDDIE, type: 'Overtime Reduction', from: '2027-04-08', to: '2027-04-08', dayQuantity: '4.25' })).toMatchObject({ quantity: '4.25', unit: 'hours' })
    await workday('vacation', { person: 'victor', days: 2 })
    await notDone('ask-absence', { ...VACATION, person: VICTOR }, 'The balance of Vacation Plan is not enough.', 'server_refused')
    for (const dayQuantity of ['0', '-1', '1,5', 'half']) await notDone('ask-absence', { ...VACATION, person: ADAM, dayQuantity }, '"dayQuantity" has')
  })

  test('a kind that needs a reason says which there are, and a person with two jobs says from which', async () => {
    const special = { ...VACATION, type: 'Special Leave', to: '2027-04-05' }
    await notDone('ask-absence', special, '"Special Leave" needs a reason. There is "Wedding", "Moving house".')
    await notDone('ask-absence', { ...special, reason: 'Party' }, 'There is no "Party" among the reasons for "Special Leave". There is "Wedding", "Moving house".')
    await done('ask-absence', { ...special, reason: 'moving HOUSE' })
    await notDone('ask-absence', { ...VACATION, person: NORA }, /2 positions\. Say in "position" which one: [0-9a-f]{32} \(Assistant\), [0-9a-f]{32} \(Night Porter\)/)
    await done('ask-absence', { ...VACATION, person: NORA, position: wid('position/nora/2') })
  })

  test('a leave, a kind that is not there, days that are none and a year at once are refused here', async () => {
    await notDone('ask-absence', { ...VACATION, type: 'Parental Leave' }, 'is a leave, and Workday takes a leave only on its own pages')
    await notDone('ask-absence', { ...VACATION, type: 'Sabbatical' }, 'There is no "Sabbatical" among the kinds of absence of this person. There is "Vacation", "Sick"')
    await notDone('ask-absence', { ...VACATION, from: '2027-04-09', to: '2027-04-05' }, '"to" lies before "from"')
    await notDone('ask-absence', { ...VACATION, to: '2027-02-30' }, '"to" has')
    await notDone('ask-absence', { ...VACATION, to: '2028-04-05' }, 'more than 100 days')
    await notDone('ask-absence', { ...VACATION, person: 'mia' }, '"person" has to be a number of Workday')
    await notDone('ask-absence', { ...VACATION, person: '0'.repeat(32) }, 'not found', 'not_found')
  })

  test('what the company warns of is said, and only somebody who knows it can go on', async () => {
    const soon = { person: MIA, type: 'Overtime Reduction', from: '2027-04-01', to: '2027-04-01' }
    await notDone('ask-absence', soon, 'Warning: Overtime is taken off with three days of notice.', 'server_refused')
    expect(await done('ask-absence', { ...soon, despiteWarnings: true })).toMatchObject({ state: 'asked', quantity: '8', unit: 'hours' })
  })

  test('where a request stands: who has to say something, what it says, and who said no', async () => {
    const { request } = await done('ask-absence', { ...VACATION, comment: 'Family' })
    expect(await read<any>('read-request', { request })).toMatchObject({
      title: 'Request Time Off', state: 'asked', person: MIA, personName: 'Mia Member', startedBy: OLIVIA, startedByName: 'Olivia Owner', startedAt: '2027-03-31T09:00:00Z', finishedAt: null, countsFrom: '2027-04-05',
      waitsFor: [{ step: 'Approval by Manager', person: ADAM, name: 'Adam Admin' }],
    })
    await workday('decide', { request, answer: 'send_back' })
    expect(await read<any>('read-request', { request })).toMatchObject({ state: 'asked', stateName: 'Sent Back' })
    await workday('decide', { request, answer: 'deny' })
    expect(await read<any>('read-request', { request })).toMatchObject({ state: 'refused', stateName: 'Denied', waitsFor: [] })
    // Adam leads Mia, so nobody has to say anything any more
    as('adam')
    expect(await done('ask-absence', VACATION)).toMatchObject({ state: 'approved', stateName: 'Successfully Completed' })
  })
})

describe('people and units', () => {
  test('all words have to fit, marks and capitals do not matter, and a mail address finds the one person', async () => {
    expect((await read('find-people', { words: 'mia MEMBER' })).map(({ name }: any) => name)).toEqual(['Mia Member'])
    expect((await read('find-people', { words: 'mia' })).map(({ name }: any) => name)).toEqual(['Mia Member', 'Mia Muster'])
    expect((await read('find-people', { words: 'jose muller' })).map(({ person }: any) => person)).toEqual([JOSE])
    expect(await read<any>('find-people', { mail: 'MIA.muster@acme.test' })).toMatchObject([{ name: 'Mia Muster', mail: 'mia.muster@acme.test' }])
    expect(await read<any>('find-people', { mail: 'nobody@acme.test' })).toEqual([])
    expect((await read('find-people', { unit: state().units.repairs })).map(({ name }: any) => name)).toEqual(['Eddie Editor', 'Mia Member', 'José Müller (On Leave)'])
    await notRead('find-people', {}, 'Say whom to look for')
  })

  test('who leads somebody, "me", and nobody above the first one', async () => {
    expect(await read<any>('read-person', { person: 'me' })).toMatchObject({ person: OLIVIA, name: 'Olivia Owner', isManager: true, manager: null, managerName: null })
    as('mia')
    expect(await read<any>('read-person', { person: 'me' })).toMatchObject({ person: MIA, unitName: 'Repairs', manager: ADAM, managerName: 'Adam Admin', place: 'Cologne' })
    expect((await read('find-team', { person: ADAM })).map(({ name }: any) => name)).toEqual(['Eddie Editor', 'Mia Member', 'José Müller (On Leave)'])
    // a unit that nobody leads
    expect(await read<any>('find-units', { words: 'night' })).toEqual([{ unit: state().units.night, name: 'Night Shift', code: 'SUP-4', manager: null, managerName: null }])
  })

  test('the birth date comes along, and nobody here gets it', async () => {
    const outcome = await answered('read-person', { person: MIA })
    expect(JSON.stringify(outcome)).not.toContain('1988')
    expect(outcome.personal).toEqual({ name: 'name', mail: 'email', phone: 'phone', address: 'address', managerName: 'name' })
  })

  test('without the area for units the person is read all the same, and a note says what is missing', async () => {
    await workday('areas', { areas: ['Staffing', 'Time Off and Leave', 'System'] })
    const { output, notes } = await answered('read-person', { person: MIA })
    expect(output).toMatchObject({ name: 'Mia Member' })
    expect(output).not.toHaveProperty('manager')
    expect(notes.join(' ')).toContain('This does not mean that there is none.')
    await notRead('find-units', {}, /Organizations and Roles/, 'not_allowed')
  })

  test('small pages, and more than one page of 100', async () => {
    for (let at = 0; at < 120; at++) await workday('hire', { name: `Temp Number ${at}` })
    expect(await read<any>('find-people', { words: 'temp' })).toHaveLength(120)
    const some = await answered('find-people', { words: 'temp' }, { limit: 7 })
    expect([(some.output as unknown[]).length, some.more]).toEqual([7, true])
    world.apps.fault({ fault: 'small_pages', service: 'workday', size: 3, times: 100 })
    expect(await read<any>('find-people', { unit: state().units.repairs })).toHaveLength(123)
  }, 20_000)
})

describe('who may see what', () => {
  test('a colleague sees no absences of others, and can ask for none for them', async () => {
    as('mia')
    await notRead('find-absences', { person: VICTOR, ...WEEK }, 'permission denied', 'not_allowed')
    await notDone('ask-absence', { ...VACATION, person: VICTOR }, 'permission denied', 'not_allowed')
    expect(await done('ask-absence', { ...VACATION, person: 'me' })).toMatchObject({ state: 'asked' })
    const { request } = asked()[0]
    as('eddie')
    await notRead('read-request', { request }, 'not found', 'not_found')
    await notDone('withdraw-absence', { request }, 'not found', 'not_found')
  })

  test('each area that the program lacks is named, and nothing else is asked instead', async () => {
    for (const [area, action, input] of [['Staffing', 'find-people', { words: 'mia' }], ['Time Off and Leave', 'find-balances', { person: MIA }], ['System', 'read-report', { report: 'oowner/Headcount_by_Unit' }]] as const) {
      await workday('areas', { areas: ['Staffing', 'Organizations and Roles', 'Time Off and Leave', 'System'].filter((one) => one !== area) })
      await notRead(action, input, new RegExp(area), 'not_allowed')
    }
  })

  test('a program with a certificate works as the integration system user, which is nobody that works there', async () => {
    const { private_key } = await workday('certificate')
    world.withCertificate(DEV_WORKDAY.clientId, DEV_WORKDAY.account, private_key)
    // the account is the user for whom the certificate speaks, and not the program
    const { areaId, connection } = world.call('read-person', {})
    expect(await world.connector.account(areaId, connection, null)).toMatchObject({ ok: true, name: DEV_WORKDAY.account })
    expect(await read<any>('read-person', { person: MIA })).toMatchObject({ name: 'Mia Member' })
    await notRead('read-person', { person: 'me' }, 'This connection works as a program, so there is no "me".')
    const { found } = await lost('ask-absence', VACATION)
    expect(found).toMatchObject({ kind: 'found', output: { request: asked()[0].request } })
    expect(asked()[0].by).toBe(DEV_WORKDAY.account)
    world.withCertificate(DEV_WORKDAY.clientId, 'ISU_Somebody_Else', private_key)
    expect(await world.connector.read(world.call('read-person', { person: MIA }))).toMatchObject({ kind: 'not_sent', code: 'sign_in_needed' })
  })
})

describe('reports', () => {
  const REPORT = 'oowner/Headcount_by_Unit'
  const wants = (...columns: string[]) => ({ outputSchema: { type: 'array', items: { type: 'object', properties: { row: { type: 'integer' }, columns: { type: 'object', properties: Object.fromEntries(columns.map((name) => [name, { type: 'string', nullable: true }])) } } } } })

  test('the columns that a package has named, an empty one as nothing, and one that is not there with a note', async () => {
    const { output, notes } = await answered('read-report', { report: REPORT }, { ...wants('Worker', 'Unit', 'Cost_Center', 'Salary', 'Positions_group'), limit: 3 })
    expect(output).toEqual([
      { row: 1, columns: { Worker: 'Olivia Owner', Unit: 'Acme', Cost_Center: null } }, { row: 2, columns: { Worker: 'Adam Admin', Unit: 'Acme', Cost_Center: null } }, { row: 3, columns: { Worker: 'Eddie Editor', Unit: 'Repairs', Cost_Center: 'CC-200' } },
    ])
    expect(notes.join(' ')).toMatch(/Positions_group.*Salary|Salary.*Positions_group/s)
  })

  test('what it asks for, the whole address of it, and one that nobody has shared', async () => {
    const ofUnit = { report: `https://${DEV_WORKDAY.host}/ccx/service/customreport2/${DEV_WORKDAY.tenant}/oowner/People_of_a_Unit?format=json`, prompts: [{ name: 'Unit!WID', value: state().units.repairs }] }
    expect((await read('read-report', ofUnit, wants('Worker'))).map(({ columns }: any) => columns.Worker)).toEqual(['Eddie Editor', 'Mia Member', 'José Müller (On Leave)'])
    expect(await read<any>('read-report', { ...ofUnit, prompts: [{ name: 'Unit!WID', value: state().units.night }] }, wants('Worker'))).toEqual([])
    await notRead('read-report', { report: 'oowner/People_of_a_Unit' }, 'The prompt Unit is required.', 'server_refused')
    await notRead('read-report', { report: 'oowner/Salaries_by_Unit' }, /System/, 'not_allowed')
    await notRead('read-report', { report: 'oowner/Nothing' }, 'not found', 'not_found')
    for (const report of ['Headcount', 'a/b/c', '../x', 'oowner/Headcount_by_Unit?Unit!WID=1']) await notRead('read-report', { report }, '"report"')
    for (const prompts of [[{ name: 'format', value: 'csv' }], [{ name: '', value: 'x' }], [{ name: 'A', value: '1' }, { name: 'A', value: '2' }]]) await notRead('read-report', { report: REPORT, prompts }, 'Each prompt has a name of its own')
  })

  test('a long one comes whole, and only as much of it goes on as somebody wants', async () => {
    await workday('long_report', { rows: 5_000 })
    const outcome = await answered('read-report', { report: REPORT }, { ...wants('Employee_ID'), limit: 1_000 })
    expect([(outcome.output as unknown[]).length, outcome.more, (outcome.output as any[]).at(-1)]).toEqual([1_000, true, { row: 1_000, columns: { Employee_ID: '100999' } }])
  }, 20_000)
})

describe('what is new', () => {
  test('every request once, with where it stands, and only of the person or the process that somebody has chosen', async () => {
    later(60 * MINUTE)
    const { request } = await done('ask-absence', { ...VACATION, comment: 'Family' })
    later(1_000)
    const { request: hired } = await workday('hire', { name: 'Nina Neu' })
    later(MINUTE)
    // the pay that belongs to somebody new is a part of the same thing
    expect(await entries('request-started')).toMatchObject([{ request, title: 'Request Time Off', personName: 'Mia Member', state: 'asked' }, { request: hired, title: 'Hire', personName: 'Nina Neu', state: 'approved' }])
    expect(await entries('request-started', { person: MIA })).toMatchObject([{ request }])
    expect(await entries('request-started', { process: 'hire' })).toMatchObject([{ request: hired }])
    expect(await entries('request-started', { process: 'propose compensation change' })).toMatchObject([{ personName: 'Nina Neu' }])
    expect((await entries('request-finished')).map(({ request: one }: any) => one)).toEqual([hired])
    await workday('decide', { request, answer: 'approve' })
    later(MINUTE)
    expect(await entries('request-finished', { person: MIA })).toMatchObject([{ request, state: 'approved', finishedAt: '2027-03-31T10:01:01Z' }])
    const outcome = await world.happened('request-started', { process: 'No such one' })
    expect(outcome).toMatchObject({ ok: false, message: expect.stringContaining('There is no "No such one" among the business processes') })
  })

  test('just after midnight, while it is still yesterday where the company lives', async () => {
    later(16 * 60 * MINUTE)
    expect(world.time.toISOString()).toBe('2027-04-01T01:00:00.000Z')
    const { request } = await done('ask-absence', VACATION)
    later(MINUTE)
    expect(await entries('request-started')).toMatchObject([{ request }])
    const { found } = await lost('ask-absence', { ...VACATION, person: VICTOR })
    expect(found).toMatchObject({ kind: 'found' })
  })

  test('the names in it are said to be names, for the rules about what goes to a model', async () => {
    later(60 * MINUTE)
    await done('ask-absence', VACATION)
    const outcome: any = await world.happened('request-started', {})
    expect(outcome.entries[0].personal).toEqual([{ value: 'Mia Member', is: 'name' }, { value: 'Olivia Owner', is: 'name' }])
  })
})

test('more questions than Workday takes are told as that, and an access that has ended too', async () => {
  world.apps.limits(true)
  const outcomes = await Promise.all(Array.from({ length: 14 }, () => world.connector.read(world.call('find-units', {}))))
  expect(outcomes.filter(({ kind }) => kind === 'done')).toHaveLength(10)
  expect(outcomes.filter(({ kind }) => kind !== 'done')).toMatchObject(Array(4).fill({ kind: 'refused', code: 'too_many_calls' }))
  world.apps.limits(false)
  world.apps.fault({ fault: 'token_ended', service: 'workday' })
  expect(await world.connector.read(world.call('find-units', {}))).toMatchObject({ code: 'sign_in_needed' })
  // the service says how many seconds to wait, up to ten, and the connector does wait
}, 30_000)
