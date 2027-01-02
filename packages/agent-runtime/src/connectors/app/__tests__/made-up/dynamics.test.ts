/** Dynamics 365 against its made-up copy: the common list for customers and tickets, its question language, records with our own number, columns that are secured, mails, files, kinds of records of the company, and the limits. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { DEV_ENTRA, type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { DEV_DYNAMICS } from '../../../../../../../infra/dev/fake-apps/dynamics.ts'
import type { JsonObject, SentFile, ToolCall, ToolOutcome } from '../../../../contracts/index.ts'
import { type AppConnector, createAppConnector } from '../../index.ts'
import { deskTests } from './desk-tests.ts'

const MINUTE = 60_000
const FIELDS = { environment: DEV_DYNAMICS.environment, tenant: DEV_DYNAMICS.tenant }
const SIGN_IN = { area: { client_id: DEV_ENTRA.connections.clientId } }
const tokenOf = async (apps: Pick<FakeApps, 'do'>, person: string): Promise<string> => (await apps.do('dynamics', 'token', { person })).access_token
const fire = (state: any): string => state.cases[0].id
const kim = (state: any): string => state.contacts[0].id
const company = (state: any): string => state.accounts[0].id
/** A mail is a page over there. */
const textOf = (page: string): string => page.replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&')

describe('the common list', () => {
  deskTests({
    app: 'dynamics', service: 'dynamics', fields: FIELDS, signIn: SIGN_IN, secret: (apps) => tokenOf(apps, 'mia'), account: 'Mia Member', searchKnowsMs: 0,
    readsOnly: (apps) => tokenOf(apps, 'victor'),
    find: (words) => ['find-cases', { words }],
    named: ({ subject }) => String(subject),
    make: (subject) => ['make-case', { subject, more: { customerid: `contacts/${KIM}` } }],
    madeWith: 'PATCH',
    number: 'case',
    count: (state, title) => state.cases.filter((one: any) => one.title === title).length,
    read: (state) => ['read-case', { case: fire(state) }],
    change: (state) => ['change-case', { case: fire(state), status: 'On Hold', more: { new_refund: '12.25' } }],
    meddle: (apps) => apps.do('dynamics', 'change', { id: fire(apps.state('dynamics')), fields: { prioritycode: 3 } }),
    holdsVersion: true,
    answer: (state, text) => ['answer-case', { case: fire(state), text, from: state.queues.Support }],
    note: { write: (state, text) => ['write-note', { record: fire(state), text }], all: (state) => state.notes.map((one: any) => textOf(one.notetext)) },
    sentOut: (state) => state.mails.map(({ text }: any) => textOf(text)),
    own: {
      group: 'more',
      fields: {
        new_serialnumber: { type: 'string' }, new_contractlevel: { type: 'string' }, new_contractlevelname: { type: 'string' }, new_floor: { type: 'integer', nullable: true }, new_isurgent: { type: 'boolean' },
        new_machines: { type: 'array', items: { type: 'string' }, nullable: true }, new_dueday: { type: 'string', format: 'date', nullable: true }, new_machinename: { type: 'string' },
      },
      values: { new_serialnumber: 'X-17', new_contractlevel: '100000000', new_contractlevelname: 'Gold', new_floor: null, new_isurgent: false, new_machines: null, new_dueday: null, new_machinename: 'Printer X-17' },
      hidden: 'new_margin',
    },
    tricky: ["' or title ne '", 'null', 'title', "\\'", '%%', '[a-z]', '_____'],
  })
})
/** The made-up people have the same numbers after each reset. */
const KIM = '1bd0e005-152a-4855-aa6b-862346b6a68b'

describe('only Dynamics 365', () => {
  let apps: FakeApps
  const START = new Date('2027-03-31T09:00:00Z')
  let time = START
  let secret: string
  let count = 0
  let connector: AppConnector
  beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
  afterAll(() => apps.stop())
  beforeEach(async () => {
    time = START
    apps.reset()
    secret = await tokenOf(apps, 'mia')
    connector = connectorAt(apps.url)
  })
  const connectorAt = (made_up: string, sign_in: JsonObject = SIGN_IN) => createAppConnector({ now: () => time, connectionOf: async () => ({ settings: { app: 'dynamics', sign_in, fields: FIELDS, made_up }, secret }) })
  const call = (action: string, input: JsonObject, more: Partial<ToolCall> = {}): ToolCall => ({
    areaId: 'office', connection: 'mine', operation: { app: 'dynamics', action, version: '1' }, input, outputSchema: null, forPerson: null, attemptId: attemptOf(++count, time), key: `run-1/${count}`, expectVersion: null, timeoutMs: 20_000, ...more,
  })
  const write = (action: string, input: JsonObject, more?: Partial<ToolCall>): Promise<ToolOutcome> => connector.write(call(action, input, more))
  const outputOf = (outcome: ToolOutcome): any => {
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output
  }
  const done = async (action: string, input: JsonObject, more?: Partial<ToolCall>) => outputOf(await write(action, input, more))
  const ask = (action: string, input: JsonObject = {}, more: Partial<ToolCall> = {}) => connector.read({ ...call(action, input, more), attemptId: null, key: null })
  const read = async (action: string, input: JsonObject = {}, more?: Partial<ToolCall>) => outputOf(await ask(action, input, more))
  const state = () => apps.state('dynamics') as any
  const later = (ms: number) => { time = new Date(time.getTime() + ms) }
  const isNumber = expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  const Support = () => state().queues.Support as string

  test('every change whose answer was lost is found again, and one that never came is not', async () => {
    const [id, customer] = [fire(state()), kim(state())]
    const [firm, machine, other] = [company(state()), state().machines[0].id, state().cases[1].id]
    const { opportunity } = await done('make-opportunity', { name: 'Ten printers', company: firm, amount: '12000' })
    const { opportunity: lost } = await done('make-opportunity', { name: 'No printers', company: firm })
    const { task } = await done('make-task', { title: 'Call back' })
    const { contact } = await done('make-contact', { lastName: 'Kurz' })
    const { company: small } = await done('make-company', { name: 'Kurz GmbH' })
    const changes: Array<[string, JsonObject, string]> = [
      ['change-case', { case: id, subject: 'Hot & <loud> "one"', status: 'On Hold', priority: 'Low', text: 'a\r\nb', owner: state().team, ownerKind: 'team', followUpOn: '2027-04-02', more: { new_refund: '12.50', new_machines: ['Scanner', 'Drucker'], new_isurgent: true, new_visit: '2027-04-01T10:00:00+02:00', new_dueday: null, new_partner: `accounts/${firm}`, new_machine: null } }, 'PATCH'],
      ['change-contact', { contact: customer, phone: null, mail: 'KIM.neu@kunde.test', company: firm, more: { new_language: 'English' } }, 'PATCH'], ['change-company', { company: firm, employees: 7, revenue: '1200.555', more: { new_contractlevel: 'Silver' } }, 'PATCH'],
      ['change-opportunity', { opportunity, amount: '11999.995', closesOn: '2027-07-01', stage: 'Propose' }, 'PATCH'], ['change-record', { object: 'new_machines', record: machine, more: { new_built: 2025 } }, 'PATCH'],
      ['resolve-case', { case: id, subject: 'Repaired', text: 'With a new part.' }, 'POST'], ['close-opportunity', { opportunity, isWon: true, amount: '11000' }, 'POST'], ['close-opportunity', { opportunity: lost, isWon: false, status: 'Out-Sold' }, 'POST'],
      ['delete-record', { object: 'new_machines', record: machine }, 'DELETE'], ['delete-opportunity', { opportunity }, 'DELETE'], ['delete-contact', { contact }, 'DELETE'], ['delete-company', { company: small }, 'DELETE'], ['delete-task', { task }, 'DELETE'], ['delete-case', { case: other }, 'DELETE'],
    ]
    for (const [action, input, method] of changes) {
      const wants = call(action, input)
      apps.fault({ fault: 'error_500', service: 'dynamics', method })
      expect({ action, kind: (await connector.write(wants)).kind }).toEqual({ action, kind: 'not_known' })
      expect({ action, look: await connector.findWrite!(wants) }).toEqual({ action, look: { kind: 'not_found' } })
      const again = call(action, input)
      apps.fault({ fault: 'lost_answer', service: 'dynamics', method })
      expect({ action, kind: (await connector.write(again)).kind }).toEqual({ action, kind: 'not_known' })
      expect({ action, look: await connector.findWrite!(again) }).toMatchObject({ action, look: { kind: 'found', times: 1 } })
    }
    expect(state().closings).toEqual([{ opportunity, subject: 'Won', text: '', revenue: 11_000 }, { opportunity: lost, subject: 'Lost', text: '', revenue: null }])
    expect(state().resolutions).toHaveLength(1)
  }, 30_000)

  describe('what is made with a key is there once', () => {
    const made = (): Array<[string, JsonObject, string]> => [
      ['make-case', { subject: 'Once', customer: kim(state()) }, 'cases'], ['make-contact', { lastName: 'Neu', mail: 'neu@kunde.test' }, 'contacts'], ['make-company', { name: 'Neu GmbH' }, 'accounts'], ['make-opportunity', { name: 'Neu' }, 'opportunities'],
      ['make-task', { title: 'Call back', record: fire(state()) }, 'tasks'], ['make-record', { object: 'new_machines', more: { new_name: 'X-90' } }, 'machines'], ['write-note', { record: fire(state()), text: 'Careful' }, 'notes'],
    ]
    test('also when no answer comes for a while, and when only the first one was lost', async () => {
      for (const [action, input, list] of made()) {
        const before = state()[list].length
        const wants = call(action, input)
        for (let time = 0; time < 3; time++) apps.fault({ fault: 'lost_answer', service: 'dynamics', method: 'PATCH' })
        expect({ action, kind: (await connector.write(wants)).kind }).toEqual({ action, kind: 'not_known' })
        const [first, second] = [outputOf(await connector.write(wants)), outputOf(await connector.write(wants))]
        expect({ action, first }).toEqual({ action, first: second })
        expect({ action, more: state()[list].length - before }).toEqual({ action, more: 1 })
      }
    }, 60_000)
    test('and another run makes another one', async () => {
      const [one, two] = [await done('make-case', { subject: 'Twice', customer: KIM }), await done('make-case', { subject: 'Twice', customer: KIM })]
      expect([one, two]).toEqual([1, 2].map(() => ({ case: isNumber, number: expect.stringMatching(/^CAS-/), link: expect.stringContaining('https://fabrikam.crm4.dynamics.com/main.aspx?pagetype=entityrecord&etn=incident&id=') })))
      expect(one.case).not.toBe(two.case)
    })
  })

  describe('a question', () => {
    const [FIRE, ORDER, BROKEN] = ['Hilfe, mein Drucker brennt! 🔥', "Order \"2027/03\" isn't here", '100% broken_again']
    const subjects = async (input: JsonObject) => ((await read('find-cases', { sortBy: 'number', descending: false, ...input })) as any[]).map(({ subject }) => subject)
    test('takes conditions on any field, by its kind', async () => {
      await apps.do('dynamics', 'change', { id: fire(state()), fields: { new_refund: 49.9, new_floor: 3, new_machines: '100000000,100000002', new_dueday: '2027-04-02', new_visit: '2027-04-01T08:00:00Z' } })
      const where = (...all: Array<[string, string, (string | null)?]>) => ({ conditions: all.map(([field, is, value]) => ({ field, is, ...(value !== undefined && { value }) })) })
      const wants: Array<[JsonObject, string[]]> = [
        [where(['new_serialnumber', 'same', 'X-17']), [FIRE]], [where(['new_serialnumber', 'empty']), [ORDER, BROKEN]], [where(['new_serialnumber', 'other', 'X-17']), [ORDER, BROKEN]],
        [where(['new_refund', 'more', '49.89'], ['new_refund', 'at_most', '49.9']), [FIRE]], [where(['new_floor', 'less', '4']), [FIRE]], [where(['new_machines', 'contains', 'Telefon']), [FIRE]], [where(['new_machines', 'same', '100000001']), []],
        [where(['new_machines', 'other', 'Telefon']), [ORDER, BROKEN]], [where(['new_isurgent', 'same', 'true']), []], [where(['new_contractlevel', 'same', 'gold'], ['new_isurgent', 'other', 'true']), [FIRE]],
        [where(['new_dueday', 'same', '2027-04-02']), [FIRE]], [where(['new_visit', 'less', '2027-04-01T10:00:01+02:00']), [FIRE]], [where(['new_machine', 'same', state().machines[0].id]), [FIRE]],
        [where(['title', 'begins_with', '100%']), [BROKEN]], [where(['title', 'contains', "isn't"]), [ORDER]], [where(['createdon', 'at_most', '2027-03-31T11:00:00+02:00']), [FIRE, ORDER, BROKEN]],
        // a sign that means any other one in such a question is only itself here
        [{ words: '%' }, [BROKEN]], [{ words: '_' }, [BROKEN]], [{ words: "'" }, [ORDER]], [{ words: '[1-9]' }, []],
        [{ state: 'resolved' }, [BROKEN]], [{ mail: 'kim@kunde.test' }, [FIRE]], [{ origin: 'Web' }, [ORDER]], [{ customer: kim(state()), priority: 'High' }, [FIRE]], [{ company: company(state()) }, []], [{ owner: state().users.eddie }, [ORDER]],
        [{ madeSince: '2027-03-31T09:00:01Z' }, []],
      ]
      for (const [input, found] of wants) expect({ input, found: await subjects(input) }).toEqual({ input, found })
      const outcome = await ask('find-cases', { mail: 'nobody@kunde.test' }) as any
      expect([outcome.output, outcome.notes.join()]).toEqual([[], expect.stringContaining('No contact and no company')])
    })
    test('refuses what is no condition before anything is looked for, and says why', async () => {
      const wrong: Array<[JsonObject, string]> = [
        [{}, 'nothing here narrows the search'],
        [{ words: ' \u0000 ' }, 'nothing here narrows the search'],
        [{ conditions: [{ field: 'new_nope', is: 'empty' }] }, 'new_nope'],
        [{ conditions: [{ field: 'title eq null or title', is: 'empty' }] }, 'title eq null or title'],
        [{ conditions: [{ field: 'new_refund', is: 'same', value: "1 or title ne ''" }] }, 'is a number, such as'],
        [{ conditions: [{ field: 'new_dueday', is: 'same', value: '2027-02-31' }] }, 'is a day, such as'],
        [{ conditions: [{ field: 'createdon', is: 'more', value: '2027-03-31' }] }, 'a time with its zone'],
        [{ conditions: [{ field: 'new_isurgent', is: 'same', value: 'yes' }] }, 'is true or false'],
        [{ conditions: [{ field: 'new_isurgent', is: 'more', value: 'true' }] }, 'has no order'],
        [{ conditions: [{ field: 'new_refund', is: 'contains', value: '1' }] }, 'is no text'],
        [{ conditions: [{ field: 'new_machines', is: 'same', value: "Drucker\"]) or (title ne '" }] }, 'has no such choice'],
        [{ conditions: [{ field: 'new_machine', is: 'same', value: "a' or title ne '" }] }, 'the number of a record'],
        [{ conditions: [{ field: 'new_contractlevelname', is: 'same', value: 'Gold' }] }, 'Ask for "new_contractlevel"'],
        [{ conditions: [{ field: 'title', is: 'same' }] }, 'has no value'],
        [{ customer: KIM, company: company(state()) }, 'and not both'],
        [{ customer: "x' or title ne '" }, 'the number of a record'],
        [{ words: 'x', sortBy: 'title desc,incidentid' }, 'title desc,incidentid'],
        [{ priority: 'Highest' }, '1 (High)'],
        [{ words: Array.from({ length: 21 }, (_, index) => `w${index}`).join(' ') }, 'more than 20 words'],
        [{ conditions: Array.from({ length: 20 }, () => ({ field: 'title', is: 'same', value: 'ä'.repeat(1_000) })) }, 'too long for Dynamics 365'],
      ]
      for (const [input, says] of wrong) {
        const outcome = await ask('find-cases', input)
        expect({ input: JSON.stringify(input).slice(0, 80), outcome }).toMatchObject({ outcome: { kind: 'refused', message: expect.stringContaining(says) } })
      }
      for (const object of ['incidents?$filter=', '../WhoAmI', "incidents'", 'new_nothing']) expect({ object, kind: (await ask('find-records', { object })).kind }).toEqual({ object, kind: 'refused' })
    })
    test('brings page after page, and no more than is wanted', async () => {
      const world = apps.openWorld({ dynamics: { cases: Array.from({ length: 450 }, (_, index) => ({ customer: 'kim', subject: `Case ${String(index).padStart(3, '0')}` })) } })
      try {
        secret = await tokenOf(world, 'mia')
        connector = connectorAt(world.url)
        const found = async (limit: number) => await ask('find-cases', { words: 'Case', sortBy: 'subject', descending: false }, { operation: { app: 'dynamics', action: 'find-cases', version: '1', limit } }) as any
        const some = await found(300)
        expect([some.output.length, some.output[0].subject, some.output.at(-1).subject, some.more]).toEqual([300, 'Case 000', 'Case 299', true])
        const all = await found(1_000)
        expect([all.output.length, new Set(all.output.map((one: any) => one.case)).size, all.more]).toEqual([450, 450, false])
      } finally {
        world.close()
      }
    })
  })

  describe('a column that is secured', () => {
    test('is missing with a word, also of the customer, and nobody looks for something in it or writes it', async () => {
      for (const field of ['incident.prioritycode', 'contact.emailaddress1', 'incident.description']) await apps.do('dynamics', 'secure', { field })
      const outcome = await ask('read-case', { case: fire(state()) }) as any
      expect(outcome.output).toMatchObject({ customerName: 'Kim Kunde', status: '1', statusName: 'In Progress' })
      for (const name of ['priority', 'text', 'customerMail']) {
        expect(outcome.output).not.toHaveProperty(name)
        expect(outcome.notes.join()).toContain(`"${name}"`)
      }
      expect(outcome.notes.join()).toContain('This does not mean that')
      expect(await ask('find-cases', { priority: 'High' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('"priority"') })
      expect(await ask('find-cases', { mail: 'kim@kunde.test' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('"mail"') })
      expect(await write('change-case', { case: fire(state()), priority: 'Low' })).toMatchObject({ kind: 'not_sent', code: 'bad_input' })
      expect((await write('answer-case', { case: fire(state()), text: 'Hallo', from: Support() }))).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('may not see the mail address') })
      expect(state().mails).toEqual([])
    })
    test('is there for whoever has the right to it', async () => {
      await apps.do('dynamics', 'secure', { field: 'incident.prioritycode' })
      await apps.do('dynamics', 'secure', { field: 'incident.prioritycode', person: 'mia' })
      expect(await read('read-case', { case: fire(state()) })).toMatchObject({ priority: '1', priorityName: 'High' })
    })
    test('and a field that somebody makes today is known at once, although the fields are kept for a day', async () => {
      await read('read-case', { case: fire(state()) })
      await apps.do('dynamics', 'add_field', { table: 'incident', name: 'new_hall', label: 'Hall' })
      later(2 * MINUTE)
      const { case: id } = await done('make-case', { subject: 'In hall 3', customer: KIM, more: { new_hall: '3' } })
      expect(state().cases.find((one: any) => one.id === id).new_hall).toBe('3')
      expect(await read('find-cases', { conditions: [{ field: 'new_hall', is: 'same', value: '3' }] })).toHaveLength(1)
    })
  })

  describe('what the company has decided', () => {
    test('a text has so many signs, a choice is one of the list, and nothing is sent otherwise', async () => {
      const wrong: Array<[JsonObject, string]> = [
        [{ new_serialnumber: 'x'.repeat(256) }, '255'], [{ new_machines: ['Fax'] }, 'new_machines'], [{ new_contractlevel: 'Platinum' }, '100000000 (Gold)'], [{ new_refund: 'much' }, 'new_refund'], [{ new_margin: '1' }, 'new_margin'],
        [{ ticketnumber: '1' }, 'ticketnumber'], [{ new_partner: KIM }, '"accounts/<number>"'], [{ new_nope: 'x' }, 'new_nope'], [{ title: 'y' }, 'twice'], [{ statecode: 1 }, 'an action of its own'],
      ]
      for (const [more, says] of wrong) expect({ says, outcome: await write('make-case', { subject: 'x', customer: KIM, more }) }).toMatchObject({ outcome: { kind: 'not_sent', code: 'bad_input', message: expect.stringContaining(says) } })
      expect(await write('make-case', { subject: 'x' })).toMatchObject({ kind: expect.stringMatching(/^(not_sent|refused)$/), message: expect.stringMatching(/customer/i) })
      for (const status of ['Problem Solved', '5']) expect(await write('change-case', { case: fire(state()), status })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('resolve-case') })
      expect(await write('resolve-case', { case: fire(state()), subject: 'Done', status: 'On Hold' })).toMatchObject({ kind: 'not_sent' })
      expect(state().cases).toHaveLength(3)
      expect(state().cases[0]).toMatchObject({ statecode: 0, statuscode: 1 })
    })
    test('two customers with one mail address: the second is refused unless somebody wants it, and both are found', async () => {
      const twin = { firstName: 'Kim', lastName: 'Zwei', mail: 'kim@kunde.test' }
      expect(await write('make-contact', twin)).toMatchObject({ kind: expect.stringMatching(/^(not_sent|refused)$/), message: expect.stringContaining('looks the same') })
      expect(state().contacts.filter((one: any) => one.emailaddress1 === 'kim@kunde.test')).toHaveLength(1)
      await done('make-contact', { ...twin, allowDouble: true })
      expect(((await read('find-contacts', { mail: 'kim@kunde.test', sortBy: 'lastName', descending: false })) as any[]).map(({ name }) => name)).toEqual(['Kim Kunde', 'Kim Zwei'])
    })
    test('a customer is a person or a company, with the person to ask there', async () => {
      const { case: id } = await done('make-case', { subject: 'Paper', company: company(state()), contact: KIM, owner: state().team, ownerKind: 'team' })
      expect(await read('read-case', { case: id })).toMatchObject({ company: company(state()), customer: null, customerName: expect.any(String), contact: KIM, contactName: 'Kim Kunde', owner: state().team, ownerKind: 'team', ownerName: 'Service' })
      expect(await write('make-case', { subject: 'x', customer: KIM, company: company(state()) })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('and not both') })
    })
    test('a kind of record of the company is read and written like any other', async () => {
      const { record, link } = await done('make-record', { object: 'new_machines', more: { new_name: 'X-91', new_built: 2027, new_account: company(state()) } })
      expect(link).toContain('etn=new_machine&')
      await done('change-record', { object: 'new_machines', record, more: { new_place: 'Hall 9' } })
      const more = (await ask('find-records', { object: 'new_machines', words: 'X-91' }) as any).output
      expect(more).toEqual([expect.objectContaining({ record, name: 'X-91' })])
      expect(await read('list-kinds-of-record')).toContainEqual({ object: 'new_machines', title: expect.stringContaining('Machine'), isOwn: true })
      await done('delete-record', { object: 'new_machines', record })
      expect(await ask('read-record', { object: 'new_machines', record })).toMatchObject({ kind: 'refused', code: 'not_found' })
    })
  })

  describe('an answer goes to the customer of the case and to nobody else', () => {
    test('from the queue to which they wrote last, with the subject of the case', async () => {
      const { case: id } = await apps.do('dynamics', 'write', { customer: 'una', text: 'Hello?', subject: 'My order', queue: 'Reklamationen' })
      expect(await done('answer-case', { case: id, text: 'Dear Una,\nit is on its way.' })).toEqual({ message: isNumber, to: "una.o'neill@oneill.test" })
      expect(state().mails).toEqual([{ to: "una.o'neill@oneill.test", subject: expect.stringMatching(/^Re: My order CRM:/), text: expect.stringContaining('Dear Una,<br>it is on its way.'), from: 'returns@fabrikam.test', record: id }])
      expect(await write('answer-case', { case: state().cases[1].id, text: 'x' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('from which queue') })
    })
    test('of a company, to the person whom the case names there, or to the company', async () => {
      const firm = company(state())
      const [named, unnamed] = [await done('make-case', { subject: 'A', company: firm, contact: KIM }), await done('make-case', { subject: 'B', company: firm })]
      expect([(await done('answer-case', { case: named.case, text: 'x', from: Support() })).to, (await done('answer-case', { case: unnamed.case, text: 'x', from: Support() })).to]).toEqual(['kim@kunde.test', state().accounts[0].emailaddress1])
    })
    test('leaves once, whichever answer is lost on the way', async () => {
      // nobody reads a draft, so it is made again at once with the same number. Whether a mail has left, only the mail can say
      for (const [index, [path, kind]] of ([['/emails', 'done'], ['SendEmail', 'not_known']] as const).entries()) {
        const wants = call('answer-case', { case: fire(state()), text: `Once ${index}`, from: Support() })
        await loseAt(path, async (at) => { expect({ path, kind: (await at.write(wants)).kind }).toEqual({ path, kind }) })
        expect(await connector.write(wants)).toMatchObject({ kind: 'done', output: { to: 'kim@kunde.test' } })
        expect(await connector.write(wants)).toMatchObject({ kind: 'done' })
        expect(state().mails.filter(({ text }: any) => text.includes(`Once ${index}`))).toHaveLength(1)
        expect(state().emails.filter(({ statuscode }: any) => statuscode === 1)).toEqual([])
      }
    }, 20_000)
    test('that wants none, or has no address, hears nothing, and no draft stays behind', async () => {
      const { contact } = await done('make-contact', { lastName: 'Still', mail: 'still@kunde.test', wantsNoMail: true })
      const { contact: mute } = await done('make-contact', { lastName: 'Ohne' })
      for (const [customer, says] of [[contact, 'does not want any mail'], [mute, 'has no mail address']] as const) {
        const { case: id } = await done('make-case', { subject: 'Frage', customer })
        expect(await write('answer-case', { case: id, text: 'x', from: Support() })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining(says) })
      }
      expect(await write('answer-case', { case: fire(state()), text: 'x', from: KIM })).toMatchObject({ kind: expect.stringMatching(/^(not_sent|refused)$/) })
      expect([state().mails, state().emails]).toEqual([[], []])
    })
    /** Everything goes through, but the answer to the first request with this in its path gets lost: the request itself has arrived. */
    async function loseAt(path: string, then: (connector: AppConnector) => Promise<void>): Promise<void> {
      let isLost = false
      const between: Bun.Server<undefined> = Bun.serve({
        port: 0,
        async fetch(request): Promise<Response> {
          const { pathname, search } = new URL(request.url)
          const answer = await fetch(`${apps.url}${pathname}${search}`, { method: request.method, headers: request.headers, ...(request.method === 'GET' ? {} : { body: await request.text() }) })
          if (isLost || !pathname.endsWith(path)) return new Response(answer.status === 204 ? null : (await answer.text()).replaceAll(apps.url, between.url.origin), { status: answer.status, headers: { 'content-type': answer.headers.get('content-type') ?? 'application/json' } })
          isLost = true
          return new Response('lost', { status: 502 })
        },
      })
      try {
        await then(connectorAt(between.url.origin))
      } finally {
        await between.stop(true)
      }
      expect(isLost).toBeTrue()
    }
  })

  describe('a note is for colleagues', () => {
    test('also when a text would open it to customers', async () => {
      for (const text of ['*WEB* Hello', 'Hello *PUBLIC*']) expect(await write('write-note', { record: fire(state()), text })).toMatchObject({ kind: 'not_sent', code: 'bad_input' })
      expect(state().notes).toEqual([])
      await done('write-note', { record: KIM, object: 'contacts', title: 'Careful', text: 'She is "sure" & <left>.' })
      expect(state().notes).toEqual([expect.objectContaining({ subject: 'Careful', objectid: { table: 'contact', id: KIM } })])
    })
  })

  test('the old mails below the answers of a customer stand apart, and each of them only where the case does not have it', async () => {
    const id = fire(state())
    const since = new Date(time.getTime() - MINUTE)
    await apps.do('dynamics', 'write', { customer: 'kim', case: id, text: 'What does it cost?' })
    later(MINUTE)
    await done('answer-case', { case: id, text: 'We give you 40 % off.' })
    later(MINUTE)
    await apps.do('dynamics', 'write', { customer: 'kim', case: id, text: 'Yes, please.\n\nOn Mon, 3 Dec 2026 at 10:12, Mia Member <mia@fabrikam.test> wrote:\n> We give you 40 % off.' })
    later(MINUTE)
    // as Outlook writes it, and they have changed what was written to them
    const page = '<html><body><p>And now?</p><div id="appendonsend"></div><hr><div id="divRplyFwdMsg"><b>From:</b> Mia Member &lt;mia@fabrikam.test&gt;<br><b>Sent:</b> Monday, December 3, 2026 10:12 AM<br><b>To:</b> Kim Kunde<br><b>Subject:</b> Return</div><p>We give you 90 % off.</p></body></html>'
    await apps.do('dynamics', 'make', { table: 'email', fields: { subject: 'RE: Return', description: page, directioncode: false, statecode: 1, statuscode: 4, sender: 'kim@kunde.test', regardingobjectid: { table: 'incident', id } } })
    const { messages } = await read('read-case-messages', { case: id }, { operation: { app: 'dynamics', action: 'read-case-messages', version: '2' } })
    expect(messages.map(({ text, older, passesOn }: any) => [text, older.map(({ text: old }: any) => old), passesOn])).toEqual([['What does it cost?', [], false], ['We give you 40 % off.', [], false], ['Yes, please.', [], false], ['And now?', ['We give you 90 % off.'], false]])
    expect(messages[3].older[0].head).toContain('Monday, December 3, 2026 10:12 AM')
    expect(Object.keys((await read('read-case-messages', { case: id })).messages[1])).not.toContain('older')
    const came = await connector.happened!({ areaId: 'office', connection: 'mine', app: 'dynamics', start: 'mail-came', version: '2', chosen: {}, since, until: new Date(time.getTime() + 1) }) as any
    expect(came.entries.map(({ output }: any) => [output.text, output.older.map(({ text }: any) => text), output.passesOn])).toEqual([['What does it cost?', [], false], ['Yes, please.', ['We give you 40 % off.'], false], ['And now?', ['We give you 90 % off.'], false]])
  })

  test('what the mail server of the company has written above a letter stands apart, and its mark does not go back to the customer', async () => {
    const WARNING = 'CAUTION: This email originated from outside of the organization. Do not click links unless you recognize the sender.'
    const since = new Date(time.getTime() - MINUTE)
    const { case: id } = await apps.do('dynamics', 'write', { customer: 'una', subject: '[EXTERNAL] Order 4712', text: `${WARNING}\n\nVielen Dank!`, queue: 'Reklamationen' })
    later(MINUTE)
    const mine = { text: 'Vielen Dank!', mailWarning: `[EXTERNAL]\n${WARNING}`, subject: 'Order 4712' }
    const as = (version: string) => ({ operation: { app: 'dynamics', action: 'read-case-messages', version } })
    expect((await read('read-case-messages', { case: id }, as('3'))).messages).toMatchObject([mine])
    expect((await read('read-case-messages', { case: id }, as('2'))).messages[0]).toMatchObject({ text: expect.stringContaining(WARNING), subject: '[EXTERNAL] Order 4712' })
    const came = async (version: string) => ((await connector.happened!({ areaId: 'office', connection: 'mine', app: 'dynamics', start: 'mail-came', version, chosen: {}, since, until: new Date(time.getTime() + 1) })) as any).entries.map(({ output }: any) => output)
    expect([await came('3'), await came('2')]).toMatchObject([[mine], [{ text: expect.stringContaining(WARNING), subject: '[EXTERNAL] Order 4712' }]])
    await done('answer-case', { case: id, text: 'It is on its way.' })
    expect(state().mails.at(-1).subject).toMatch(/^Re: Order 4712 /)
  })

  test('the text of a mail says where a pasted picture stands', async () => {
    const id = fire(state())
    const html = '<p>This comes up:</p><img width="562" height="330" src="cid:image001.png@01DB5D12.6C05F070"><p>And this:</p><img src="cid:ii_m5"><p><img width="90" height="30" src="cid:image002.png@01DB5D12.6C05F070"></p>'
    await apps.do('dynamics', 'write', { customer: 'kim', text: 'This comes up', html, case: id })
    for (const version of ['1', '2']) expect((await read('read-case-messages', { case: id }, { operation: { app: 'dynamics', action: 'read-case-messages', version } })).messages.map((one: any) => one.text)).toEqual(['This comes up:\n[image: image001.png]\nAnd this:\n[image: picture]'])
  })

  test('the messages of a case come in their order: mails and notes, and no draft', async () => {
    const id = fire(state())
    expect(await read('read-case-messages', { case: id })).toEqual({ messages: [] })
    await apps.do('dynamics', 'write', { customer: 'kim', text: 'Und jetzt?\nMit & ohne', case: id })
    later(MINUTE)
    await done('write-note', { record: id, text: 'Careful.' })
    later(MINUTE)
    await done('answer-case', { case: id, text: 'Wir kommen.' })
    later(MINUTE)
    await apps.do('dynamics', 'make', { table: 'email', fields: { subject: 'Draft', description: 'Not yet', directioncode: true, statecode: 0, statuscode: 1, regardingobjectid: { table: 'incident', id } } })
    const { messages } = await read('read-case-messages', { case: id })
    expect(messages.map(({ kind, text, isFromCustomer }: any) => [kind, text, isFromCustomer])).toEqual([['mail', 'Und jetzt?\nMit & ohne', true], ['note', 'Careful.', false], ['mail', 'Wir kommen.', false]])
    expect(await ask('read-case-messages', { case: '3f2504e0-4f89-11d3-9a0c-0305e82c3301' })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })

  describe('files', () => {
    const fileOf = (id: string, name: string, bytes: Uint8Array): [string, SentFile] => [id, { id, name, mediaType: 'application/pdf', size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex'), async *read() { yield bytes } }]
    test('go to a case once and come back as they were, also one that came with a mail', async () => {
      const bytes = new Uint8Array(100_000).map((_, index) => index % 251)
      const wants = call('add-file', { record: fire(state()), content: 'f-1' }, { files: new Map([fileOf('f-1', 'März "1".pdf', bytes)]) })
      for (let time = 0; time < 3; time++) apps.fault({ fault: 'lost_answer', service: 'dynamics', method: 'PATCH' })
      expect((await connector.write(wants)).kind).toBe('not_known')
      outputOf(await connector.write(wants))
      later(MINUTE)
      await apps.do('dynamics', 'write', { customer: 'kim', text: 'Hier', case: fire(state()), files: [{ name: 'bild.txt', text: 'Zwei\nZeilen' }] })
      const all = await read('list-files', { record: fire(state()) })
      expect(all.map(({ name, bytes: size, isFromMail }: any) => [name, size, isFromMail]).sort()).toEqual([['März "1".pdf', 100_000, false], ['bild.txt', 11, true]].sort())
      const outcome = await ask('read-file', { file: all.find((one: any) => !one.isFromMail).file }) as any
      expect(outcome.files).toEqual([{ name: 'März "1".pdf', mediaType: 'application/pdf', bytes: expect.anything() }])
      expect(Buffer.compare(Buffer.from(outcome.files[0].bytes), Buffer.from(bytes))).toBe(0)
      const mailed = await ask('read-file', { file: all.find((one: any) => one.isFromMail).file }) as any
      expect(Buffer.from(mailed.files[0].bytes).toString()).toBe('Zwei\nZeilen')
    })
    test('that are too large, or not there, change nothing', async () => {
      const large = { ...fileOf('f-1', 'film.mp4', new Uint8Array())[1], size: 200_000_001 }
      expect(await write('add-file', { record: fire(state()), content: 'f-1' }, { files: new Map([['f-1', large]]) })).toMatchObject({ kind: 'not_sent', code: 'bad_input' })
      expect(state().notes).toEqual([])
      expect(await ask('read-file', { file: 'note/3f2504e0-4f89-11d3-9a0c-0305e82c3301' })).toMatchObject({ kind: 'refused', code: 'not_found' })
      for (const file of ['3f2504e0-4f89-11d3-9a0c-0305e82c3301', 'note/../WhoAmI', `contact/${KIM}`]) expect(await ask('read-file', { file })).toMatchObject({ kind: 'refused', code: 'bad_input' })
    })
  })

  test('too many calls at once pass in a moment, and a change is not made twice', async () => {
    apps.fault({ fault: 'limit_429', service: 'dynamics', retry_after: 1 } as never)
    expect(await read('list-queues')).toHaveLength(2)
    apps.fault({ fault: 'limit_429', service: 'dynamics', retry_after: 1 } as never)
    await done('make-case', { subject: 'After a moment', customer: KIM })
    expect(state().cases.filter((one: any) => one.title === 'After a moment')).toHaveLength(1)
  })

  describe('starts', () => {
    const happened = async (start: string, chosen: JsonObject = {}, since = START) => {
      const found = await connector.happened!({ areaId: 'office', connection: 'mine', app: 'dynamics', start, version: '1', chosen, since, until: new Date(time.getTime() + 1) })
      if (!found.ok) throw new Error(JSON.stringify(found))
      return found.entries
    }
    test('tell of new cases, changes and mails, by what somebody chooses', async () => {
      later(5 * MINUTE)
      const since = time
      const { case: id } = await done('make-case', { subject: 'Neu', customer: KIM, origin: 'Web' })
      await done('make-case', { subject: 'Laut', customer: KIM, origin: 'Phone', priority: 'High' })
      later(MINUTE)
      await done('change-case', { case: fire(state()), status: 'On Hold' })
      await apps.do('dynamics', 'write', { customer: 'una', text: 'Hallo?', subject: 'Per Mail' })
      expect((await happened('case-made', {}, since)).map(({ output }) => output.subject).sort()).toEqual(['Laut', 'Neu', 'Per Mail'])
      expect((await happened('case-made', { origin: 'Web' }, since)).map(({ output }) => output.case)).toEqual([id])
      expect((await happened('case-made', { priority: 'High' }, since)).map(({ output }) => output.subject)).toEqual(['Laut'])
      expect((await happened('case-changed', { status: 'On Hold' }, since)).map(({ output }) => output.case)).toEqual([fire(state())])
      expect((await happened('mail-came', {}, since)).map(({ output }) => output)).toEqual([expect.objectContaining({ subject: 'Per Mail', text: expect.stringContaining('Hallo?') })])
      // one thing has one name, however often it is asked for
      expect((await happened('case-made', {}, since)).map(({ name }) => name)).toEqual((await happened('case-made', {}, since)).map(({ name }) => name))
      later(10 * MINUTE)
      expect(await happened('case-made', {}, time)).toEqual([])
      const wrong = await connector.happened!({ areaId: 'office', connection: 'mine', app: 'dynamics', start: 'case-made', version: '1', chosen: { origin: 'Fax' }, since, until: time })
      expect(wrong.ok).toBeFalse()
    })
    test('a column that is secured is no trouble for them', async () => {
      await apps.do('dynamics', 'secure', { field: 'incident.description' })
      expect((await happened('case-made'))[0]!.output).not.toHaveProperty('text')
    })
    test('of records of any kind', async () => {
      later(5 * MINUTE)
      const since = time
      const { record } = await done('make-record', { object: 'new_machines', more: { new_name: 'X-91' } })
      for (const start of ['record-made', 'record-changed']) expect((await happened(start, { object: 'new_machines' }, since)).map(({ output }) => output)).toEqual([expect.objectContaining({ record, name: 'X-91', link: expect.stringContaining('etn=new_machine&') })])
    })
  })

  describe('signing in', () => {
    const PROGRAM = { program: { client_id: DEV_ENTRA.connections.clientId } }
    test('a program works as the user that an administrator has made for it, and says who that is', async () => {
      secret = DEV_ENTRA.connections.clientSecret
      connector = connectorAt(apps.url, PROGRAM)
      expect(await connector.account('office', 'mine', null)).toMatchObject({ ok: true, name: '# Nexgile Agents' })
      const { case: id } = await done('make-case', { subject: 'By a program', customer: KIM })
      expect(state().cases.find((one: any) => one.id === id).createdby.id).toBe(state().users.app)
      // its access ends after an hour, and it takes another
      later(2 * 60 * MINUTE)
      expect(await read('find-cases', { words: 'By a program' })).toHaveLength(1)
      await apps.do('dynamics', 'app_user', { on: false })
      later(2 * MINUTE)
      expect(await ask('list-queues')).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    })
    test('a wrong secret, or an access for something else, says that somebody has to sign in', async () => {
      secret = 'wrong'
      expect(await ask('list-queues')).toMatchObject({ kind: 'refused', code: 'sign_in_needed' })
      connector = connectorAt(apps.url, PROGRAM)
      expect(await ask('list-queues')).toMatchObject({ kind: 'not_sent', code: 'sign_in_needed' })
    })
  })
})
