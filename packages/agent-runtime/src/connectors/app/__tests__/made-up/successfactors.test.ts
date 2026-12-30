/** SAP SuccessFactors against its made-up copy: an absence that is asked for once, who approves it, what is never asked about a person, pages, rights, and a program that signs a statement for its account. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { selfSignedClient } from '../../../../../../../infra/dev/certificates.ts'
import { DEV_SUCCESSFACTORS, SUCCESSFACTORS_RIGHTS, successfactorsPerson } from '../../../../../../../infra/dev/fake-apps/successfactors.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const { host, company, clientId, user } = DEV_SUCCESSFACTORS
const own = selfSignedClient()
const secretOf = ({ key, certificate }: { key: string; certificate: string }): string => `${key}\n${certificate}`
const world = madeUpWorld({ app: 'successfactors', service: 'successfactors', person: 'api', signIn: { certificate: { client_id: clientId, user } }, secretOf: () => secretOf(own), fields: { host, company } })
const { read, answered, done, good, notDone, notRead, state, later, entries } = world
const there = (command: string, input: JsonObject = {}): any => world.apps.do('successfactors', command, input)
const UPSERT = { method: 'POST', path: '/odata/v2/upsert' }
/** The answer of the change is lost, and not the one of the sign-in. */
const lost = (action: string, input: JsonObject) => world.lost(action, input, UPSERT)
beforeEach(async () => {
  world.apps.limits(false)
  await there('certificate', { pem: own.certificate })
})

const [MIA, EDDIE, OLIVIA, ADAM, VICTOR, NORA, SEAN, GONE] = ['mia', 'eddie', 'olivia', 'adam', 'victor', 'nora', 'sean', 'gone'].map(successfactorsPerson) as [string, string, string, string, string, string, string, string]
/** Monday to Friday. */
const WEEK = { from: '2027-04-05', to: '2027-04-09' }
const VACATION = { person: MIA, type: 'Vacation', ...WEEK }
const SPECIAL = { person: MIA, type: 'Special Leave', from: '2027-04-12', to: '2027-04-12' }
const ours = () => state().absences.filter((one: any) => one.by === user)
const daysOff = (name = 'Mia Member') => state().entries.filter((one: any) => one.person === name).map(({ date }: any) => date)

describe('an absence is asked for once', () => {
  test('a lost answer: it is found by our own code, whatever became of it since then, and one that never came is not', async () => {
    const { found, again } = await lost('ask-absence', VACATION)
    expect(found).toMatchObject({ kind: 'found', times: 1, output: { state: 'asked', stateName: 'PENDING' } })
    const { request } = (found as any).output
    expect(ours()).toMatchObject([{ request, person: 'Mia Member', status: 'PENDING' }])
    await there('decide', { request, answer: 'deny' })
    expect(await again()).toMatchObject({ kind: 'found', times: 1, output: { request, state: 'refused' } })
    expect(await world.connector.findWrite!(world.call('ask-absence', VACATION))).toEqual({ kind: 'not_found' })
  })

  test('the same call again asks for nothing twice and begins no second approval, and a request that comes twice is one', async () => {
    const wants = world.call('ask-absence', VACATION)
    const first: any = await world.connector.write(wants)
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: first.output })
    expect([ours().length, state().workflows.length]).toEqual([1, 1])
    world.apps.fault({ fault: 'twice', service: 'successfactors', ...UPSERT })
    await done('ask-absence', { ...VACATION, person: EDDIE })
    expect(ours().filter(({ person }: any) => person === 'Eddie Editor')).toHaveLength(1)
  })

  test('nobody knows after an error of the server, and when it had not been saved, the same call does it now', async () => {
    world.apps.fault({ fault: 'error_500', service: 'successfactors', ...UPSERT })
    const wants = world.call('ask-absence', VACATION)
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_known' })
    expect(await world.connector.findWrite!(wants)).toEqual({ kind: 'not_found' })
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { state: 'asked' } })
    expect(ours()).toHaveLength(1)
  })

  test('the same days again are refused there, also when a person has entered them, and it says with what they collide', async () => {
    await done('ask-absence', VACATION)
    await notDone('ask-absence', { ...VACATION, from: '2027-04-09', to: '2027-04-12' }, /^The absence collides with "Vacation" from 2027-04-05 to 2027-04-09\.$/, 'server_refused')
    await there('enter', { person: 'eddie', kind: 'SICK', ...WEEK })
    await notDone('ask-absence', { ...VACATION, person: EDDIE }, 'The absence collides with "Sick"', 'server_refused')
    expect(ours()).toHaveLength(1)
  })

  test('it can be read right away, and when that fails, nobody asks for it a second time', async () => {
    world.apps.fault({ fault: 'error_500', service: 'successfactors', method: 'GET', path: "/odata/v2/EmployeeTime('", times: 5 })
    const wants = world.call('ask-absence', VACATION)
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_known' })
    world.apps.clearFaults()
    expect(await world.connector.findWrite!(wants)).toMatchObject({ kind: 'found', output: { request: ours()[0].request } })
  }, 20_000)
})

describe('an absence is taken back', () => {
  test('before the approval and after it, once, also when the answer is lost', async () => {
    const { request } = await done('ask-absence', { ...VACATION, comment: 'Family' })
    const { found } = await lost('withdraw-absence', { request })
    expect(found).toMatchObject({ kind: 'found', times: 1, output: { request, state: 'withdrawn', stateName: 'CANCELLED' } })
    // what was said about it stays, and nobody has to approve it any more
    expect([daysOff(), ours()[0].comment, state().workflows.map(({ status }: any) => status)]).toEqual([[], 'Family', ['CANCELLED']])
    expect(await done('withdraw-absence', { request })).toEqual({ request, state: 'withdrawn', stateName: 'CANCELLED' })
    const other = await done('ask-absence', VACATION)
    await there('decide', { request: other.request, answer: 'approve' })
    expect(await done('withdraw-absence', { request: other.request })).toMatchObject({ state: 'withdrawn' })
    expect(daysOff()).toEqual([])
    const no = await done('ask-absence', VACATION)
    await there('decide', { request: no.request, answer: 'deny' })
    expect(await done('withdraw-absence', { request: no.request })).toMatchObject({ state: 'refused', stateName: 'REJECTED' })
  })

  test('where somebody has to agree to that, the absence stands until then, and nobody is asked twice', async () => {
    const { request } = await done('ask-absence', SPECIAL)
    await there('decide', { request, answer: 'approve' })
    const { output, notes } = await good('withdraw-absence', { request })
    expect(output).toEqual({ request, state: 'approved', stateName: 'PENDING_CANCELLATION' })
    expect(notes.join(' ')).toContain('Somebody has to agree in SuccessFactors that this absence is taken back.')
    expect(await world.connector.findWrite!(world.call('withdraw-absence', { request }))).toMatchObject({ kind: 'found' })
    await done('withdraw-absence', { request })
    expect(state().workflows).toHaveLength(2)
    expect(await read<any>('read-request', { request })).toMatchObject({ state: 'approved', finishedAt: null, waitsFor: [{ step: 'Employee Manager', person: ADAM, name: 'Adam Admin' }] })
    expect(daysOff()).toEqual(['2027-04-12'])
    await there('decide', { request, answer: 'approve' })
    expect(await read<any>('read-request', { request })).toMatchObject({ state: 'withdrawn', finishedAt: '2027-03-31T09:00:00Z', waitsFor: [] })
  })

  test('one that is not there, and one that somebody else has entered', async () => {
    await notDone('withdraw-absence', { request: 'no-such-one' }, 'not', 'not_found')
    await notDone('withdraw-absence', { request: ' ' }, '"request" is empty')
    const { request } = await there('enter', { person: 'eddie', ...WEEK })
    expect(await done('withdraw-absence', { request })).toMatchObject({ state: 'withdrawn' })
  })
})

describe('what is asked for', () => {
  test('days without work do not count, and on a weekend alone there is nothing to take off', async () => {
    expect(await done('ask-absence', { ...VACATION, type: 'vacation', from: '2027-04-08', to: '2027-04-13', comment: 'Family' })).toEqual({ request: ours()[0].request, state: 'asked', stateName: 'PENDING', quantity: '4', unit: 'days' })
    expect(await read<any>('find-absences', { person: MIA, from: '2027-04-13', to: '2027-04-30' })).toEqual([
      { request: ours()[0].request, kind: 'time_off', type: 'VACATION', typeName: 'Vacation', from: '2027-04-08', to: '2027-04-13', quantity: '4', unit: 'days', state: 'asked', stateName: 'PENDING', comment: 'Family' },
    ])
    expect(await read<any>('find-absences', { person: MIA, from: '2027-04-14', to: '2027-04-30' })).toEqual([])
    await notDone('ask-absence', { ...VACATION, from: '2027-04-17', to: '2027-04-18' }, 'The employee has no planned working time in this period.', 'server_refused')
  })

  test('half a day, hours, and what is left', async () => {
    const day = { person: MIA, from: '2027-04-08', to: '2027-04-08' }
    expect(await done('ask-absence', { ...day, type: 'Vacation', dayQuantity: '0.5' })).toMatchObject({ quantity: '0.5', unit: 'days' })
    expect(await done('ask-absence', { ...day, type: 'Overtime Reduction', dayQuantity: '4' })).toMatchObject({ quantity: '4', unit: 'hours' })
    expect(await read<any>('find-balances', { person: MIA, on: '2027-12-31' })).toEqual([
      { account: `${MIA}-VACATION_ACC`, name: 'Vacation Account', quantity: '29.5', unit: 'days', on: '2027-12-31' }, { account: `${MIA}-OVERTIME_ACC`, name: 'Overtime Account', quantity: '8.5', unit: 'hours', on: '2027-12-31' },
    ])
    expect((await read('find-balances', { person: MIA })).map(({ quantity, on }: any) => [quantity, on])).toEqual([['30', '2027-03-31'], ['12.5', '2027-03-31']])
    await notDone('ask-absence', { ...VACATION, dayQuantity: '0.5' }, '"dayQuantity" is a part of one day, and these are several.')
    await notDone('ask-absence', { ...SPECIAL, dayQuantity: '0.5' }, 'This fraction of a day is not allowed for the time type.', 'server_refused')
    for (const dayQuantity of ['0', '-1', '1,5', 'half']) await notDone('ask-absence', { ...SPECIAL, dayQuantity }, '"dayQuantity" has')
    await there('vacation', { person: 'victor', days: 2 })
    await notDone('ask-absence', { ...VACATION, person: VICTOR }, 'The balance of the time account is not sufficient.', 'server_refused')
  })

  test('a leave, a kind that this person cannot ask for, days that are none and people that are none are refused here', async () => {
    const kinds = await read<any>('find-absence-types', { person: MIA })
    expect(kinds.map(({ type, kind, needsApproval }: any) => `${type} ${kind} ${needsApproval}`)).toEqual(['VACATION time_off true', 'SICK time_off false', 'SPECIAL time_off true', 'OVERTIME time_off true', 'PARENTAL leave true'])
    await notDone('ask-absence', { ...VACATION, type: 'PARENTAL' }, '"Parental Leave" is a leave, which changes the job of the person too.')
    for (const type of ['Sick with Certificate', 'Training', 'Sabbatical', 'Party']) await notDone('ask-absence', { ...VACATION, type }, `There is no "${type}" among the kinds of absence of this person. There is "Vacation", "Sick"`)
    await notDone('ask-absence', { ...VACATION, from: '2027-04-09', to: '2027-04-05' }, '"to" lies before "from"')
    await notDone('ask-absence', { ...VACATION, to: '2027-02-30' }, '"to" has')
    await notDone('ask-absence', { ...VACATION, person: 'me' }, 'so there is no "me"')
    await notDone('ask-absence', { ...VACATION, person: NORA }, 'has no time type profile')
    await notDone('ask-absence', { ...VACATION, person: SEAN }, 'There are none.')
    await notDone('ask-absence', { ...VACATION, person: '4711' }, 'SuccessFactors shows no job of this person on 2027-04-05')
    await notDone('ask-absence', { ...VACATION, person: "x' or userId ne '" }, 'SuccessFactors shows no job of this person')
    await notDone('ask-absence', { ...VACATION, from: '2020-04-06', to: '2020-04-06' }, 'no job of this person on 2020-04-06')
  })

  test('an account that may change every object asks nobody, and somebody hears about it', async () => {
    const asked = await good('ask-absence', SPECIAL)
    expect([(asked.output as any).state, asked.notes]).toEqual(['asked', []])
    // nobody has to approve that somebody is sick
    const sick = await good('ask-absence', { ...SPECIAL, type: 'Sick', from: '2027-04-13', to: '2027-04-13' })
    expect([(sick.output as any).state, sick.notes]).toEqual(['approved', []])
    await there('administrator', { yes: true })
    const { output, notes } = await good('ask-absence', VACATION)
    expect(output).toMatchObject({ state: 'approved' })
    expect(notes.join(' ')).toContain('"Admin access to MDF OData API"')
  })

  test('where it stands: who has to say something, a group in which nobody is named, and who has entered it', async () => {
    const { request } = await done('ask-absence', { ...VACATION, comment: 'Family' })
    expect(await read<any>('read-request', { request })).toEqual({
      request, kind: 'time_off', type: 'VACATION', typeName: 'Vacation', ...WEEK, quantity: '5', unit: 'days', state: 'asked', stateName: 'PENDING', comment: 'Family', person: MIA, personName: 'Mia Member',
      startedBy: successfactorsPerson('api'), startedByName: 'Nexgile API', startedAt: '2027-03-31T09:00:00Z', finishedAt: null, waitsFor: [{ step: 'Employee Manager', person: ADAM, name: 'Adam Admin' }],
    })
    later(MINUTE)
    await there('decide', { request, answer: 'deny' })
    later(MINUTE)
    // a change of the calendar touches it later, and it was decided when it was decided
    await there('touch', { request })
    expect(await read<any>('read-request', { request })).toMatchObject({ state: 'refused', finishedAt: '2027-03-31T09:01:00Z', waitsFor: [] })
    const { request: hours } = await done('ask-absence', { ...SPECIAL, type: 'OVERTIME' })
    expect((await read<any>('read-request', { request: hours })).waitsFor).toEqual([{ step: 'HR Time', person: null, name: null }])
    await notRead('read-request', { request: 'none' }, 'not', 'not_found')
    // somebody who has left keeps the name
    const { request: before } = await there('enter', { person: 'gone', kind: 'SICK', from: '2027-02-01' })
    expect(await read<any>('read-request', { request: before })).toMatchObject({ person: GONE, personName: 'Mia Gone', startedByName: 'Mia Gone', state: 'approved' })
  })
})

describe('people and departments', () => {
  test('all words have to fit, signs of a search are none, and only who works there now is found', async () => {
    const names = async (input: JsonObject) => (await read('find-people', input)).map(({ name }: any) => name)
    expect(await names({ words: 'mia MEMBER' })).toEqual(['Mia Member'])
    expect(await names({ words: 'Mia' })).toEqual(['Mia Member', 'Mia Muster'])
    expect(await names({ words: 'müll' })).toEqual(['José Müller'])
    expect(await names({ words: "o'neil" })).toEqual(["Sean O'Neil"])
    expect(await names({ words: '100%', mail: 'MIA.muster@acme.test' })).toEqual([])
    expect(await names({ words: '%', mail: 'MIA.muster@acme.test' })).toEqual(['Mia Muster'])
    expect(await names({ words: "x%') or (1 eq 1" })).toEqual([])
    expect(await names({ unit: 'REP' })).toEqual(['Eddie Editor', 'Mia Member', 'José Müller'])
    expect(await names({ unit: 'REP', words: 'mia' })).toEqual(['Mia Member'])
    await notRead('find-people', { words: '%' }, 'Say whom to look for')
  })

  test('who leads somebody, somebody who has left, and nobody above the first one', async () => {
    expect(await read<any>('read-person', { person: MIA })).toMatchObject({ person: MIA, unit: 'REP', unitName: 'Repairs (REP)', manager: ADAM, managerName: 'Adam Admin', place: 'Cologne (CGN)', works: true })
    expect(await read<any>('read-person', { person: OLIVIA })).toMatchObject({ manager: null, managerName: null })
    expect(await read<any>('read-person', { person: GONE })).toMatchObject({ name: 'Mia Gone', works: false })
    expect((await read('find-team', { person: ADAM })).map(({ name }: any) => name)).toEqual(['Eddie Editor', 'Mia Member', 'José Müller'])
    await notRead('read-person', { person: '4711' }, 'not', 'not_found')
    await notRead('read-person', { person: "x'y" }, 'not', 'not_found')
    await notRead('read-person', { person: 'me' }, 'Say whom you mean, with the user ID.')
  })

  test('departments by their name or their code, and none that is closed', async () => {
    expect(await read<any>('find-units', { words: 'repairs' })).toEqual([{ unit: 'REP', name: 'Repairs', above: 'ACME', manager: ADAM, managerName: 'Adam Admin' }])
    expect((await read('find-units', { words: 'fin' })).map(({ unit }: any) => unit)).toEqual(['FIN'])
    expect(await read<any>('read-unit', { unit: 'NIGHT' })).toEqual({ unit: 'NIGHT', name: 'Night Shift', above: 'ACME', manager: null, managerName: null })
    await notRead('read-unit', { unit: 'NONE' }, 'There is no department with this code.')
  })

  test('the salary, the birth date and the private number are never asked for, whatever is read', async () => {
    const outcome = await answered('read-person', { person: MIA })
    expect(outcome.personal).toEqual({ name: 'name', mail: 'email', phone: 'phone', managerName: 'name' })
    await done('ask-absence', VACATION)
    for (const [action, input] of [['find-people', { words: 'mia' }], ['find-team', { person: ADAM }], ['find-units', {}], ['find-absences', { person: MIA, ...WEEK }], ['read-request', { request: ours()[0].request }]] as const) await answered(action, input)
    expect(state().gave_away).toBe(0)
  })

  test('small pages, more than 1,000, and only as many as somebody wants', async () => {
    await there('units', { more: 2_500 })
    const some = await answered('find-units', { words: 'shop' }, { limit: 7 })
    expect([(some.output as unknown[]).length, some.more]).toEqual([7, true])
    // one more than a page has, to know that there are more
    const all = await answered('find-units', {}, { limit: 1_000 })
    expect([(all.output as unknown[]).length, all.more]).toEqual([1_000, true])
    for (let at = 0; at < 60; at++) await there('hire', { name: `Temp Number${at}` })
    world.apps.fault({ fault: 'small_pages', service: 'successfactors', size: 9, times: 100 })
    // more people than one question can name
    expect(await read<any>('find-people', { unit: 'REP' })).toHaveLength(63)
    expect((await answered('find-people', { unit: 'REP' }, { limit: 55 })).output).toHaveLength(55)
  }, 20_000)
})

describe('who may see what', () => {
  test('each permission that the account lacks is named', async () => {
    const [people, jobs, units, times, workflows] = SUCCESSFACTORS_RIGHTS
    const { request } = await done('ask-absence', VACATION)
    for (const [right, action, input] of [[people, 'find-people', { words: 'mia' }], [jobs, 'read-person', { person: MIA }], [units, 'find-units', {}], [times, 'find-balances', { person: MIA }], [workflows, 'read-request', { request }]] as const) {
      await there('rights', { rights: SUCCESSFACTORS_RIGHTS.filter((one) => one !== right) })
      await notRead(action, input, right.slice(0, 40), 'not_allowed')
    }
    await there('rights', { rights: [people, jobs] })
    await notDone('ask-absence', VACATION, 'Time Management Object Permissions', 'not_allowed')
  })

  test('the connection is the account for which the certificate speaks, and another key or another account does not come in', async () => {
    const { areaId, connection } = world.call('read-person', {})
    expect(await world.connector.account(areaId, connection, null)).toMatchObject({ ok: true, name: user, id: user })
    for (const [who, secret] of [[user, secretOf(selfSignedClient())], ['NOBODY', secretOf(own)]] as const) {
      world.withCertificate(clientId, who, secret)
      expect(await world.connector.read(world.call('read-person', { person: MIA }))).toMatchObject({ kind: 'not_sent', code: 'sign_in_needed' })
    }
  })
})

describe('what is new', () => {
  test('every absence once when it is entered, and only of the kind and the person that somebody has chosen', async () => {
    later(60 * MINUTE)
    const { request } = await done('ask-absence', { ...VACATION, comment: 'Family' })
    later(1_000)
    const { request: moved } = await there('hire', { name: 'Nina Neu' })
    await there('enter', { person: 'eddie', kind: 'TRAINING', from: '2027-04-06' })
    later(MINUTE)
    // a training is work
    expect(await entries('request-started')).toMatchObject([{ request, typeName: 'Vacation', personName: 'Mia Member', startedByName: 'Nexgile API', state: 'asked' }, { request: moved, personName: 'Nina Neu', state: 'approved' }])
    expect(await entries('request-started', { person: MIA })).toMatchObject([{ request }])
    expect(await entries('request-started', { type: 'SICK' })).toMatchObject([{ request: moved }])
    expect(await entries('request-started', { type: 'vacation', person: EDDIE })).toEqual([])
    expect(await world.happened('request-started', { type: 'No such one' })).toMatchObject({ ok: false, message: expect.stringContaining('There is no "No such one" among the kinds of absence') })
    const outcome: any = await world.happened('request-started', { person: MIA })
    expect(outcome.entries[0].personal).toEqual([{ value: 'Mia Member', is: 'name' }, { value: 'Nexgile API', is: 'name' }])
  })

  test('what somebody has decided, when they did, and nothing that was only worked out anew', async () => {
    const [{ request: yes }, { request: no }, { request: back }] = [await done('ask-absence', VACATION), await done('ask-absence', SPECIAL), await done('ask-absence', { ...VACATION, person: EDDIE })]
    later(60 * MINUTE)
    expect(await entries('request-finished')).toEqual([])
    await there('decide', { request: yes, answer: 'approve' })
    later(1_000)
    await there('decide', { request: no, answer: 'deny' })
    later(1_000)
    await done('withdraw-absence', { request: back })
    later(MINUTE)
    expect(await entries('request-finished')).toMatchObject([{ request: yes, state: 'approved', finishedAt: '2027-03-31T10:00:00Z' }, { request: no, state: 'refused', finishedAt: '2027-03-31T10:00:01Z' }, { request: back, state: 'withdrawn' }])
    expect(await entries('request-finished', { type: 'Vacation', person: MIA })).toMatchObject([{ request: yes }])
    // days later the calendar changes, and nothing was decided
    later(48 * 60 * MINUTE)
    for (const request of [yes, no]) await there('touch', { request })
    const sick = await there('enter', { person: 'mia', kind: 'SICK', from: '2027-05-03' })
    expect(await entries('request-finished')).toMatchObject([{ request: sick.request, state: 'approved' }])
    // the same for one that nobody had to approve
    later(48 * 60 * MINUTE)
    await there('touch', { request: sick.request })
    expect(await entries('request-finished')).toEqual([])
  })

  test('taking back counts when somebody has agreed to it, and a no to it is no news about the absence', async () => {
    const { request } = await done('ask-absence', SPECIAL)
    await there('decide', { request, answer: 'approve' })
    later(60 * MINUTE)
    await done('withdraw-absence', { request })
    expect(await entries('request-finished')).toEqual([])
    await there('decide', { request, answer: 'deny' })
    expect(await entries('request-finished')).toEqual([])
    await done('withdraw-absence', { request })
    later(MINUTE)
    await there('decide', { request, answer: 'approve' })
    expect(await entries('request-finished')).toMatchObject([{ request, state: 'withdrawn', finishedAt: '2027-03-31T10:01:00Z' }])
    later(48 * 60 * MINUTE)
    await there('touch', { request })
    expect(await entries('request-finished')).toEqual([])
  })
})

test('more questions than it takes are told as that, and an access that has ended is asked for anew', async () => {
  await answered('find-units', {})
  world.apps.limits(true)
  const outcomes = await Promise.all(Array.from({ length: 14 }, () => world.connector.read(world.call('find-people', { words: 'mia' }))))
  expect(outcomes.filter(({ kind }) => kind === 'done')).toHaveLength(10)
  expect(outcomes.filter(({ kind }) => kind !== 'done')).toMatchObject(Array(4).fill({ kind: 'refused', code: 'too_many_calls' }))
  world.apps.limits(false)
  world.apps.fault({ fault: 'token_ended', service: 'successfactors', path: '/odata/' })
  expect(await world.connector.read(world.call('find-units', {}))).toMatchObject({ kind: 'done' })
  // the service says how many seconds to wait, up to ten, and the connector does wait
}, 30_000)
