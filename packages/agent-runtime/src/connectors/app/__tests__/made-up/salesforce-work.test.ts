/** Notes, tasks, events, contacts of several companies and the search against the made-up Salesforce: nothing is there twice, and what was there can come back. */
import { describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { asksFirstOf } from '@nexgile/agent-connectors/calls'
import { wholeId } from '../../../../../../../infra/dev/fake-apps/salesforce/objects.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { MINUTE, outputOf, salesforceWorld } from './salesforce-world.ts'

const world = salesforceWorld()
const make = async (kind: string, fields: JsonObject): Promise<string> => ((await world.apps.do('salesforce', 'make', { kind, fields })) as { id: string }).id
const lost = (method: string, more: object = {}) => world.apps.fault({ fault: 'lost_answer', service: 'salesforce', method, ...more })
const user = (key: string): string => world.state().users[key]
const [kim, kunde, deal] = [() => world.state().contacts[0], () => world.state().accounts[0], () => world.state().opportunities[0]] as Array<() => any>
const find = (kind: string, id: string): any => world.state()[kind].find((one: any) => one.Id === id)
const names = (found: any[]): string[] => found.map(({ title }) => title).sort()
const pageOf = (id: string): string => Buffer.from(find('notes', id).Content, 'base64').toString('utf8')

describe('tasks', () => {
  const task = (more: JsonObject = {}) => make('Task', { Subject: 'Call back', Status: 'Not Started', OwnerId: user('mia'), ...more })
  test('are found by day, person, record and whether they are done, and the days at both ends count', async () => {
    for (const [Subject, ActivityDate] of [['First', '2027-04-01'], ['Second', '2027-04-02'], ['Third', '2027-04-03'], ['Some day', null]] as const) await task({ Subject, ActivityDate, WhoId: kim().Id, WhatId: deal().Id })
    await task({ Subject: 'Done one', ActivityDate: '2027-04-02', Status: 'Completed' })
    expect(names(await world.read('find-tasks', { dueFrom: '2027-04-01', dueUntil: '2027-04-02' }))).toEqual(['Done one', 'First', 'Second'])
    expect(names(await world.read('find-tasks', { dueUntil: '2027-04-02', isDone: false }))).toEqual(['First', 'Second'])
    const mine = await world.read('find-tasks', { person: kim().Id, about: deal().Id, owner: user('mia'), sortBy: 'dueOn', descending: false })
    expect(mine.map(({ title }: any) => title)).toEqual(['First', 'Second', 'Third', 'Some day'])
    expect(mine[0]).toMatchObject({ isDone: false, personName: 'Kim Kunde', aboutName: 'Zehn Drucker', ownerName: 'Mia Member', dueOn: '2027-04-01', type: 'Task' })
    for (const input of [{}, { dueFrom: '2027-02-30' }, { dueUntil: 'tomorrow' }] as JsonObject[]) expect(await world.ask('find-tasks', input)).toMatchObject({ code: 'bad_input' })
  })
  test('of a case say its number, because a case has no name', async () => {
    const [one] = world.state().cases
    await task({ WhatId: one.Id })
    expect(await world.read('find-tasks', { about: one.Id })).toMatchObject([{ aboutName: one.CaseNumber }])
  })
  test('change only in what somebody names, and never over what somebody else has changed since', async () => {
    const id = await task({ Description: 'Ask for the number', Priority: 'High' })
    const [read] = [await world.ask('read-task', { task: id })]
    expect(await world.done('change-task', { task: id, dueOn: '2027-04-09', text: null }, { expectVersion: (read as any).version })).toEqual({})
    expect(find('tasks', id)).toMatchObject({ Subject: 'Call back', Priority: 'High', ActivityDate: '2027-04-09' })
    expect(find('tasks', id).Description).toBeUndefined()
    world.later(MINUTE)
    await world.apps.do('salesforce', 'change', { record: id, fields: { Priority: 'Low' } })
    expect(await world.write('change-task', { task: id, priority: 'Normal' }, { expectVersion: (read as any).version })).toMatchObject({ kind: 'refused' })
    expect(find('tasks', id).Priority).toBe('Low')
    expect(await world.write('change-task', { task: id })).toMatchObject({ code: 'bad_input', message: expect.stringContaining('Say what to change') })
  })
  test('take no other record beside a lead, and the words say what to do', async () => {
    const id = await task()
    const [vera] = world.state().leads
    for (const [action, input] of [['change-task', { task: id, person: vera.Id, about: deal().Id }], ['make-event', { title: 'Visit', startsOn: '2027-04-05', person: vera.Id, about: deal().Id }]] as const) {
      expect(await world.write(action, input)).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('With a lead there can be no other record') })
    }
    await world.done('change-task', { task: id, person: vera.Id })
    expect(find('tasks', id).WhoId).toBe(vera.Id)
  })
  test('are finished once, and can be opened again with the state that they had', async () => {
    const id = await task({ Status: 'In Progress' })
    const tries = world.tries('finish-task', { task: id })
    lost('PATCH')
    const all = [await tries(), await tries(), await tries()]
    for (const one of all.slice(1)) expect(outputOf(one)).toEqual({ task: id, status: 'In Progress', wasDone: false })
    expect(find('tasks', id)).toMatchObject({ Status: 'Completed', IsClosed: true, CompletedDateTime: expect.any(String) })
    expect(await world.done('finish-task', { task: id })).toEqual({ task: id, status: 'Completed', wasDone: true })
    const { task: which, status } = outputOf(all[1]!)
    await world.done(APPS.salesforce!.actions['finish-task']!.undo!, { task: which, status })
    expect(find('tasks', id)).toMatchObject({ Status: 'In Progress', IsClosed: false })
    expect(await world.write('finish-task', { task: id, status: 'In Progress' })).toMatchObject({ code: 'bad_input', message: expect.stringContaining('"Completed"') })
    expect(await world.write('finish-task', { task: wholeId('00T', 9_999) })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
})

describe('events', () => {
  test('are found when they are on in a span of time, also those that began before it, and whole days by the day of the one who asks', async () => {
    const event = (Subject: string, fields: JsonObject) => make('Event', { Subject, OwnerId: user('mia'), ...fields })
    await event('Before', { StartDateTime: '2027-05-03T06:00:00Z', EndDateTime: '2027-05-03T08:00:00Z' })
    await event('Over the edge', { StartDateTime: '2027-05-03T07:30:00Z', EndDateTime: '2027-05-03T08:30:00Z' })
    await event('Inside', { StartDateTime: '2027-05-03T09:00:00Z', EndDateTime: '2027-05-03T10:00:00Z' })
    await event('A moment at the start', { StartDateTime: '2027-05-03T08:00:00Z', EndDateTime: '2027-05-03T08:00:00Z' })
    await event('After', { StartDateTime: '2027-05-03T12:00:00Z', EndDateTime: '2027-05-03T13:00:00Z' })
    await event('Fair', { IsAllDayEvent: true, StartDateTime: '2027-05-01T00:00:00Z', DurationInMinutes: 3 * 1_440 })
    await event('Day after', { IsAllDayEvent: true, StartDateTime: '2027-05-04T00:00:00Z' })
    expect(names(await world.read('find-events', { from: '2027-05-03T08:00:00Z', until: '2027-05-03T12:00:00Z' }))).toEqual(['A moment at the start', 'Fair', 'Inside', 'Over the edge'])
    // midnight in Berlin is still the day before in UTC
    expect(names(await world.read('find-events', { from: '2027-05-04T00:00:00+02:00', until: '2027-05-05T00:00:00+02:00' }))).toEqual(['Day after'])
    expect(names(await world.read('find-events', { from: '2027-05-03T00:00:00+02:00', until: '2027-05-04T00:00:00+02:00' }))).not.toContain('Day after')
    expect(await world.read('find-events', { words: 'Fair' })).toMatchObject([{ isAllDay: true, startsAt: null, endsAt: null, startsOn: '2027-05-01', endsOn: '2027-05-03', minutes: 4_320 }])
    expect(await world.ask('find-events', { from: '2027-05-04T00:00:00Z', until: '2027-05-04T00:00:00Z' })).toMatchObject({ code: 'bad_input', message: expect.stringContaining('"until" has to be after "from"') })
  })
  test('are made once, with times or with whole days, and taken back', async () => {
    const before = world.state().events.length
    const tries = world.tries('make-event', { title: 'Visit', startsAt: '2027-04-05T09:00:00+02:00', endsAt: '2027-04-05T11:00:00+02:00', about: deal().Id })
    lost('POST')
    const all = [await tries(), await tries()]
    const { event } = outputOf(all[1]!)
    expect(world.state().events.length).toBe(before + 1)
    expect(find('events', event)).toMatchObject({ StartDateTime: '2027-04-05T07:00:00.000Z', EndDateTime: '2027-04-05T09:00:00.000Z', IsAllDayEvent: false, ShowAs: 'Busy', WhatId: deal().Id })
    const one = await world.done('make-event', { title: 'Leave', startsOn: '2027-04-06' })
    expect(await world.read('read-event', one.event ? { event: one.event } : {})).toMatchObject({ startsOn: '2027-04-06', endsOn: '2027-04-06', startsAt: null, minutes: 1_440 })
    for (const { event: id } of [{ event }, one]) await world.done(APPS.salesforce!.actions['make-event']!.undo!, { event: id })
    expect(world.state().events.length).toBe(before)
  })
  test('without a time, with both kinds of time, or that end before they begin are not sent', async () => {
    const before = JSON.stringify(world.state().events)
    for (const [input, words] of [
      [{}, 'Say when it is'], [{ startsAt: '2027-04-05T09:00:00Z' }, 'Say in "endsAt"'], [{ endsOn: '2027-04-05' }, 'Say in "startsOn"'],
      [{ startsAt: '2027-04-05T09:00:00Z', endsAt: '2027-04-05T08:00:00Z' }, 'ends before it begins'], [{ startsOn: '2027-04-05', endsOn: '2027-04-04' }, 'ends before it begins'],
      [{ startsAt: '2027-04-05T09:00:00Z', endsOn: '2027-04-05' }, 'either times'], [{ startsOn: '2027-04-05', endsOn: '2027-04-19' }, '14 days'], [{ startsOn: '2027-04-31' }, '"startsOn" has to be a date'],
    ] as const) expect(await world.write('make-event', { title: 'Visit', ...input })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining(words) })
    expect(JSON.stringify(world.state().events)).toBe(before)
  })
  test('keep their length when only the beginning moves, and become whole days and back', async () => {
    const [meeting] = world.state().events
    const move = (input: JsonObject) => world.done('change-event', { event: meeting.Id, ...input })
    const read = () => world.read('read-event', { event: meeting.Id })
    await move({ startsAt: '2027-04-07T15:00:00+02:00' })
    expect(await read()).toMatchObject({ startsAt: '2027-04-07T13:00:00.000Z', endsAt: '2027-04-07T14:30:00.000Z', minutes: 90, title: 'Meeting', place: 'Hall 3' })
    await move({ endsAt: '2027-04-07T16:00:00+02:00' })
    expect(await read()).toMatchObject({ startsAt: '2027-04-07T13:00:00.000Z', minutes: 60 })
    await move({ startsOn: '2027-04-08', endsOn: '2027-04-09' })
    expect(await read()).toMatchObject({ isAllDay: true, startsAt: null, startsOn: '2027-04-08', endsOn: '2027-04-09' })
    await move({ startsOn: '2027-04-12' })
    expect(await read()).toMatchObject({ startsOn: '2027-04-12', endsOn: '2027-04-13' })
    expect(await world.write('change-event', { event: meeting.Id, startsAt: '2027-04-12T09:00:00Z' })).toMatchObject({ code: 'bad_input', message: expect.stringContaining('"endsAt"') })
    await move({ startsAt: '2027-04-12T09:00:00Z', endsAt: '2027-04-12T09:30:00Z' })
    expect(await read()).toMatchObject({ isAllDay: false, startsOn: null, startsAt: '2027-04-12T09:00:00.000Z', minutes: 30 })
    await move({ place: null })
    expect(await read()).toMatchObject({ place: null, startsAt: '2027-04-12T09:00:00.000Z', minutes: 30 })
    expect(await world.write('change-event', { event: wholeId('00U', 9_999), startsAt: '2027-04-12T09:00:00Z', endsAt: '2027-04-12T09:30:00Z' })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
  test('whose change is lost on the way are found as changed, and not as changed when they are not', async () => {
    const [meeting] = world.state().events
    const wants = world.call('change-event', { event: meeting.Id, startsAt: '2027-04-07T15:00:00+02:00' })
    lost('PATCH')
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_known' })
    expect(await world.connector.findWrite!(wants)).toMatchObject({ kind: 'found' })
    expect(await world.connector.findWrite!(world.call('change-event', { event: meeting.Id, startsAt: '2027-04-08T15:00:00+02:00' }))).toMatchObject({ kind: 'not_found' })
  })
})

describe('notes', () => {
  const text = 'They want <ten> printers & "more".\n\nCall again in May.'
  test('are found at their record and by their words, and read with the records at which they stand', async () => {
    const [first] = world.state().notes
    expect(await world.read('find-notes', { about: kunde().Id })).toMatchObject([{ note: first.Id, title: 'First talk', beginning: 'Wants ten printers & a contract.' }])
    expect(await world.read('find-notes', { about: kunde().Id, words: 'contract ten' })).toHaveLength(1)
    expect(await world.read('find-notes', { about: kunde().Id, words: '%' })).toEqual([])
    expect(await world.read('find-notes', { about: deal().Id })).toEqual([])
    expect(await world.read('read-note', { note: first.Id })).toMatchObject({ text: 'Wants ten printers & a contract.', about: [{ record: kunde().Id, name: 'Kunde GmbH', kind: 'Account' }] })
    expect(await world.ask('find-notes', {})).toMatchObject({ code: 'bad_input' })
    // a record that is not there has no notes, and that is something else than none
    expect(await world.ask('find-notes', { about: wholeId('001', 9_999) })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
  test('are written once and stand at the record, whatever answer is lost, with each line and sign as it was given', async () => {
    const [before, links] = [world.state().notes.length, world.state().links.length]
    for (const [at, path] of [[1, '/ui-api/records'], [2, '/sobjects/ContentDocumentLink']] as const) {
      const tries = world.tries('make-note', { about: deal().Id, title: `Visit ${at}`, text })
      lost('POST', { path })
      const all = [await tries(), await tries(), await tries()]
      const { note } = outputOf(all[1]!)
      expect(outputOf(all[2]!)).toEqual(outputOf(all[1]!))
      expect(world.state().notes.length).toBe(before + at)
      // beside the one of its writer
      expect(world.state().links.length).toBe(links + at * 2)
      expect(await world.read('read-note', { note })).toMatchObject({ title: `Visit ${at}`, text, about: [{ record: deal().Id }] })
      expect(world.state().links.find((one: any) => one.ContentDocumentId === note && one.LinkedEntityId === deal().Id)).toMatchObject({ ShareType: 'I', Visibility: 'InternalUsers' })
      expect(pageOf(note)).toBe('<p>They want &lt;ten&gt; printers &amp; &quot;more&quot;.</p><p><br></p><p>Call again in May.</p>')
    }
  })
  test('that cannot stand at the record are gone again, and nobody finds half of it', async () => {
    const before = JSON.stringify(world.state().notes)
    // somebody else has taken this record away while the note was written
    const record = await make('Opportunity', { Name: 'Gone soon', StageName: 'Prospecting', CloseDate: '2027-06-01' })
    const wants = world.call('make-note', { about: record, title: 'Visit', text })
    await world.done('delete-opportunity', { opportunity: record })
    expect(await world.connector.write({ ...wants, memory: { known: { isBegun: true }, write: async () => {} } })).toMatchObject({ kind: 'refused', code: 'server_refused', message: expect.stringContaining('does not let this note stand at the record') })
    expect(JSON.stringify(world.state().notes)).toBe(before)
    expect(await world.write('make-note', { about: wholeId('006', 9_999), title: 'Visit', text })).toMatchObject({ code: 'not_found' })
    expect(JSON.stringify(world.state().notes)).toBe(before)
  })
  test('change in what somebody names, and come back with their looks', async () => {
    const [first] = world.state().notes
    const was = pageOf(first.Id)
    const tries = world.tries('change-note', { note: first.Id, text: 'Wants twelve printers.' })
    lost('PATCH')
    const all = [await tries(), await tries(), await tries()]
    const changed = outputOf(all[1]!)
    expect(changed).toEqual({ note: first.Id, text: 'Wants ten printers & a contract.', page: was })
    expect(outputOf(all[2]!)).toEqual(changed)
    expect(await world.read('read-note', { note: first.Id })).toMatchObject({ title: 'First talk', text: 'Wants twelve printers.' })
    await world.done('change-note', { note: first.Id, title: 'Second talk' })
    expect(await world.read('read-note', { note: first.Id })).toMatchObject({ title: 'Second talk', text: 'Wants twelve printers.' })
    const { note, page } = changed
    await world.done(APPS.salesforce!.actions['change-note']!.undo!, { note, page })
    expect(pageOf(first.Id)).toBe(was)
    expect(was).toContain('<b>ten</b>')
    expect(find('notes', first.Id).Title).toBe('Second talk')
    expect(await world.write('change-note', { note: first.Id })).toMatchObject({ code: 'bad_input' })
  })
  test('are changed with no request when they say it already', async () => {
    const [first] = world.state().notes
    const was = JSON.stringify(first)
    expect(await world.done('change-note', { note: first.Id, title: 'First talk', text: 'Wants ten printers & a contract.' })).toMatchObject({ title: 'First talk' })
    expect(JSON.stringify(world.state().notes[0])).toBe(was)
  })
  test('that are turned off say who can turn them on', async () => {
    await world.apps.do('salesforce', 'turn_off', { kind: 'ContentNote' })
    for (const outcome of [await world.ask('find-notes', { words: 'ten' }), await world.write('make-note', { about: kunde().Id, title: 'Visit', text })]) expect(outcome).toMatchObject({ code: 'bad_input', message: expect.stringContaining('"Enable Notes"') })
  })
})

describe('a contact and its companies', () => {
  test('are joined once, listed with what the contact does there, and separated', async () => {
    const other = await make('Account', { Name: 'Advisers Ltd' })
    const tries = world.tries('join-contact-and-company', { contact: kim().Id, company: other, roles: ['Influencer', 'Evaluator'], startsOn: '2027-04-01' })
    lost('POST')
    const all = [await tries(), await tries(), await tries()]
    const { relation } = outputOf(all[1]!)
    expect(outputOf(all[2]!)).toEqual({ relation })
    expect(await world.read('list-relations', { contact: kim().Id })).toMatchObject([
      { company: kunde().Id, companyName: 'Kunde GmbH', isOwn: true, roles: ['Decision Maker'] }, { relation, company: other, companyName: 'Advisers Ltd', contactName: 'Kim Kunde', isOwn: false, isActive: true, roles: ['Influencer', 'Evaluator'], startsOn: '2027-04-01', endsOn: null },
    ])
    expect(await world.write('join-contact-and-company', { contact: kim().Id, company: other })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('They belong together already') })
    await world.done(APPS.salesforce!.actions['join-contact-and-company']!.undo!, { relation })
    expect(await world.read('list-relations', { company: other })).toEqual([])
    expect(kim().AccountId).toBe(kunde().Id)
  })
  test('are not joined with their own one, and not separated from it', async () => {
    const before = JSON.stringify(world.state().relations)
    expect(await world.write('join-contact-and-company', { contact: kim().Id, company: kunde().Id })).toMatchObject({ code: 'bad_input', message: expect.stringContaining('belongs to anyway') })
    expect(await world.write('separate-contact-and-company', { relation: world.state().relations[0].Id })).toMatchObject({ code: 'bad_input', message: expect.stringContaining('"change-contact"') })
    expect(await world.write('join-contact-and-company', { contact: kim().Id, company: kunde().Id, startsOn: '2027-04-02', endsOn: '2027-04-01' })).toMatchObject({ code: 'bad_input', message: expect.stringContaining('"endsOn" is before') })
    expect(await world.ask('list-relations', {})).toMatchObject({ code: 'bad_input' })
    expect(await world.ask('list-relations', { contact: wholeId('003', 9_999) })).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(JSON.stringify(world.state().relations)).toBe(before)
  })
  test('say who can turn it on where a contact has one company only', async () => {
    await world.apps.do('salesforce', 'turn_off', { kind: 'AccountContactRelation' })
    for (const outcome of [await world.ask('list-relations', { contact: kim().Id }), await world.write('join-contact-and-company', { contact: kim().Id, company: kunde().Id })]) expect(outcome).toMatchObject({ code: 'bad_input', message: expect.stringContaining('"Contacts to Multiple Accounts"') })
  })
})

describe('the search by words', () => {
  test('goes through all usual kinds at once, needs every word, and takes a star at the end of one', async () => {
    const found = await world.read('find-by-words', { words: 'Kunde' })
    expect(new Set(found.map(({ kind }: any) => kind))).toEqual(new Set(['Account', 'Contact']))
    expect(found).toContainEqual({ record: kunde().Id, kind: 'Account', kindTitle: 'Account', name: 'Kunde GmbH', link: `https://fabrikam.lightning.force.com/lightning/r/Account/${kunde().Id}/view` })
    expect((await world.read('find-by-words', { words: 'zehn drucker' })).map(({ record }: any) => record)).toEqual([deal().Id])
    expect(await world.read('find-by-words', { words: 'Kund' })).toEqual([])
    expect((await world.read('find-by-words', { words: 'Kund*' })).length).toBe(found.length)
    expect((await world.read('find-by-words', { words: kim().Email })).map(({ record }: any) => record)).toContain(kim().Id)
    expect(await world.read('find-by-words', { words: kim().Email, onlyInNames: true })).toEqual([])
  })
  test('takes every sign as somebody writes it, and "and", "or" and "not" as words', async () => {
    const id = await make('Account', { Name: 'Müller-Lüdenscheidt & Not (Bau) "AG" or so' })
    world.later(20 * MINUTE)
    for (const words of ['Müller-Lüdenscheidt', 'müller & not', '(Bau) "AG"', 'or so', `Bau? {!} [^] ~ * : \\ ' + -`, 'NOT Bau']) expect((await world.read('find-by-words', { words })).map(({ record }: any) => record), words).toEqual([id])
    for (const words of ['**', '? !', 'a b', '- -']) expect(await world.ask('find-by-words', { words }), words).toMatchObject({ code: 'bad_input' })
  })
  test('looks through own kinds by their names, and says when there is no such kind', async () => {
    expect(await world.read('find-by-words', { words: 'printer', kinds: ['Machine__c'] })).toMatchObject([{ kind: 'Machine__c', kindTitle: 'Machine', name: 'Printer X-17' }])
    for (const kind of ['Nothing__c', "Account'--"]) expect(await world.ask('find-by-words', { words: 'printer', kinds: ['Account', kind] })).toMatchObject({ kind: 'refused', code: 'bad_input' })
  })
  test('says that there is more than was wanted', async () => {
    for (let count = 0; count < 4; count++) await make('Account', { Name: `Branch ${count}` })
    world.later(20 * MINUTE)
    const outcome = await world.ask('find-by-words', { words: 'Branch' }, { operation: { app: 'salesforce', action: 'find-by-words', version: '1', limit: 3 } } as never)
    expect(outcome).toMatchObject({ kind: 'done', more: true })
    expect(outputOf(outcome)).toHaveLength(3)
  })
})

test('what deletes for good asks a person first, and nothing else of these does', () => {
  const asks = Object.entries(APPS.salesforce!.actions).filter(([, action]) => ['work', 'people'].includes(action.part!) && asksFirstOf(action, {}).length > 0).map(([id]) => id)
  expect(asks.sort()).toEqual(['delete-event', 'delete-note', 'separate-contact-and-company'])
})
