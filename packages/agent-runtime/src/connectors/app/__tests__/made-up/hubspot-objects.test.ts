/** Records of any kind in HubSpot, how they belong together, their fields and stages, what happens around a person, and what starts a run (ACT-7, #2141). */
import { describe, expect, test } from 'bun:test'
import type { AskForStart, JsonObject } from '../../../../contracts/index.ts'
import { hubspotWorld } from './hubspot-world.ts'

const { world, listed, contact, deal } = hubspotWorld()
const does = (command: string, input: Record<string, unknown> = {}): Promise<any> => world.apps.do('hubspot', command, input as never) as Promise<any>
const [MACHINE, OWN] = ['90000000001', '2-3456789']
const kim = () => contact('kim@kunde.test')
const otto = () => contact('otto@northwind.test')
const wants = (properties: JsonObject) => ({ outputSchema: { type: 'object', properties: { more: { type: 'object', properties } } } })
/** Looks again and again, as a start does: each look gets what the one before has kept. */
function looking(start: string, chosen: JsonObject): () => Promise<any[]> {
  let remembered: JsonObject | null = null
  // the Runtime begins no second run with the same entry
  const seen = new Set<string>()
  return async () => {
    const found = await world.connector.happened({ areaId: 'office', connection: 'mine', app: 'hubspot', start, version: '1', chosen, since: new Date(world.time.getTime() - 120_000), until: world.time, limit: 100, timeoutMs: 20_000, remembered } as unknown as AskForStart)
    if (!found.ok) throw new Error(JSON.stringify(found))
    remembered = found.remember ?? null
    return found.entries.filter(({ name }) => !seen.has(name) && seen.add(name)).map(({ output }) => output)
  }
}

describe('a kind of the company', () => {
  test('is listed with its number, and its records are found by their fields', async () => {
    const kinds = await world.read('list-kinds-of-object', {})
    expect(kinds[0]).toMatchObject({ object: OWN, isOwn: true, about: expect.any(String) })
    expect(kinds.map(({ object }: any) => object)).toEqual(expect.arrayContaining(['contacts', 'deals', 'quotes']))
    world.later(60_000)
    for (const [conditions, count] of [
      [[{ field: 'model', is: 'same', value: 'DR-4711' }], 1], [[{ field: 'running_hours', is: 'more', value: '1250.5' }], 0], [[{ field: 'running_hours', is: 'at_least', value: '1250.5' }], 1], [[{ field: 'place', is: 'one_of', values: ['north', 'south'] }], 1],
      [[{ field: 'place', is: 'none_of', values: ['north'] }], 0], [[{ field: 'serial', is: 'begins_with', value: 'DR-4711' }], 1], [[{ field: 'next_service', is: 'empty' }], 0], [[{ field: 'next_service', is: 'less', value: '2027-06-01' }], 1],
    ] as const) {
      expect(await world.read('find-objects', { object: OWN, conditions: conditions as never })).toHaveLength(count)
      // HubSpot takes five searches in a second
      world.later(1_000)
    }
    // by its number, by the name with the account before it, and by its name
    for (const object of [OWN, 'machines', 'p1234567_machines']) expect(await world.read('read-object', { object, record: MACHINE })).toMatchObject({ record: MACHINE })
    expect(await world.read('read-object', { object: OWN, record: 'DR-4711-0001', by: 'serial' })).toMatchObject({ record: MACHINE, name: 'DR-4711-0001' })
  })
  test('is made, changed and put away, and a value that does not fit is refused with the name of its field', async () => {
    const { record } = await world.done('make-object', { object: OWN, more: { serial: 'S-2', model: 'DR-1', running_hours: 12.5, next_service: '2027-09-01', place: 'south' } })
    await world.done('change-object', { object: OWN, record, more: { running_hours: 13, place: null } })
    expect(await world.read('read-object', { object: OWN, record }, wants({ running_hours: { type: 'string', format: 'decimal' }, place: { type: 'string', nullable: true }, next_service: { type: 'string', format: 'date' } }))).toMatchObject({ more: { running_hours: '13', place: null, next_service: '2027-09-01' } })
    for (const [more, words] of [[{ place: 'west' }, /"place".*north/s], [{ running_hours: 'many' }, /"running_hours".*number/s], [{ colour: 'red' }, /no field "colour"/], [{}, /Say at least one field/]] as const) await world.notDone('change-object', { object: OWN, record, more }, words)
    // a value that is there once only
    expect(await world.write('make-object', { object: OWN, more: { serial: 'S-2' } })).toMatchObject({ kind: 'refused', message: expect.stringContaining('Existing ID') })
    await world.done('archive-object', { object: OWN, record })
    await world.notDone('archive-object', { object: OWN, record }, /./)
    await world.notRead('read-object', { object: 'planets', record: '1' }, /planets/, 'server_refused')
    await world.notDone('change-object', { object: 'quotes', record: '1', more: { hs_title: 'x' } }, /actions of their own/)
  })
  test('one that was made while its answer was lost is found by our number, and a change by what it did', async () => {
    expect((await world.lost('make-object', { object: OWN, more: { serial: 'S-3' } }, { method: 'POST' })).found).toMatchObject({ kind: 'found' })
    expect(listed('machines')).toHaveLength(2)
    expect((await world.lost('change-object', { object: OWN, record: MACHINE, more: { running_hours: 1300 } }, { method: 'PATCH' })).found).toMatchObject({ kind: 'found' })
    expect((await world.lost('archive-object', { object: OWN, record: MACHINE }, { method: 'DELETE', times: 3 })).found).toMatchObject({ kind: 'found' })
  })
})

describe('what belongs together', () => {
  test('is joined with a name of its own beside the plain way, and taken apart again', async () => {
    const { deal: other } = await world.done('make-deal', { name: 'Papier', stage: 'contractsent' })
    const pair = { object: 'contacts', record: kim(), toObject: 'deals', toRecord: other }
    const own = (await world.read('list-kinds-of-join', { object: 'contacts', toObject: 'deals' })).filter(({ isOwn }: any) => isOwn)
    expect(own.map(({ name }: any) => name)).toEqual(['Decision maker', 'Buchhaltung'])
    expect(await world.done('join-records', pair)).toMatchObject({ isNew: true })
    // a second name beside the first one, which HubSpot forgets when nobody says it again
    for (const { kind } of own) expect(await world.done('join-records', { ...pair, kind })).toMatchObject({ isNew: true })
    expect(await world.done('join-records', { ...pair, kind: own[1].kind })).toMatchObject({ isNew: false })
    const joined = async () => (await world.read('list-joined-records', { object: 'contacts', record: kim(), toObject: 'deals' })).find(({ record }: any) => record === other)
    expect((await joined()).kinds.flatMap(({ name }: any) => name ?? []).sort()).toEqual(['Buchhaltung', 'Decision maker'])
    // only the name goes, and they still belong together
    await world.done('take-records-apart', { ...pair, kind: own[0].kind })
    expect((await joined()).kinds.flatMap(({ name }: any) => name ?? [])).toEqual(['Buchhaltung'])
    expect(await world.done('take-records-apart', pair)).toMatchObject({ wasJoined: true })
    expect(await joined()).toBeUndefined()
    await world.notDone('join-records', { ...pair, kind: '99999' }, /not valid between contacts and deals/, 'server_refused')
    await world.notDone('join-records', { ...pair, toRecord: '12345' }, /./, 'not_found')
  })
  test.each([['join-records', 'PUT'], ['take-records-apart', 'DELETE']] as const)('%s whose answer is lost is found', async (action, method) => {
    const input = { object: 'contacts', record: kim(), toObject: 'companies', toRecord: String(listed('companies')[action === 'join-records' ? 1 : 0]!.id) }
    expect((await world.lost(action, input, { method, times: 3 })).found).toMatchObject({ kind: 'found' })
  })
})

describe('fields and stages', () => {
  test('a field is made with its choices, renamed, given more, and taken away', async () => {
    const made = await world.done('make-field', { object: 'contacts', title: 'Größe der Firma', type: 'choice', choices: [{ value: 's', title: 'Klein' }, { value: 'l', title: 'Groß' }] })
    expect(made).toMatchObject({ field: 'groesse_der_firma', title: 'Größe der Firma', type: 'choice', isOwn: true, choices: [{ value: 's' }, { value: 'l' }] })
    const changed = await world.done('change-field', { object: 'contacts', field: made.field, title: 'Größe', addChoices: [{ value: 'xl', title: 'Sehr groß' }], renameChoices: [{ value: 's', title: 'Bis 10' }], hideChoices: ['l'] })
    expect(changed).toMatchObject({ title: 'Größe', choices: [{ value: 's', title: 'Bis 10', isHidden: false }, { value: 'l', isHidden: true }, { value: 'xl' }] })
    world.later(60_000)
    await world.done('change-contact', { contact: kim(), more: { [made.field]: 'xl' } })
    expect(await world.read('list-fields', { object: 'contacts', onlyOwn: true, words: 'größe' })).toMatchObject([{ field: made.field }])
    await world.notDone('make-field', { object: 'contacts', title: 'Größe der Firma' }, /./)
    await world.notDone('change-field', { object: 'contacts', field: 'email', title: 'x' }, /./)
    await world.done('delete-field', { object: 'contacts', field: made.field })
    expect(await world.read('list-fields', { object: 'contacts', words: 'größe' })).toEqual([] as never)
  })
  test('a stage is made in its place, changed, and stays while a record stands in it', async () => {
    const [sales] = await world.read('list-pipelines', { object: 'deals' })
    const [first] = sales.stages
    const made = await world.done('make-stage', { object: 'deals', pipeline: sales.pipeline, title: 'Angebot geprüft', percent: '70', after: first.stage })
    expect(made).toMatchObject({ title: 'Angebot geprüft', percent: '70', isClosed: false })
    const stages = async () => (await world.read('list-pipelines', { object: 'deals' }))[0].stages.map(({ title }: any) => title)
    expect((await stages()).slice(0, 2)).toEqual([first.title, 'Angebot geprüft'])
    const pair = { object: 'deals', pipeline: sales.pipeline, stage: made.stage }
    await world.done('change-stage', { ...pair, title: 'Geprüft', percent: '80' })
    expect(await stages()).toContain('Geprüft')
    await world.notDone('make-stage', { object: 'deals', pipeline: sales.pipeline, title: 'Geprüft', percent: '10' }, /./)
    await world.done('change-deal', { deal: deal(), stage: made.stage })
    await world.notDone('delete-stage', pair, /still in use/, 'server_refused')
    await world.done('change-deal', { deal: deal(), stage: first.stage })
    await world.done('delete-stage', pair)
    expect(await stages()).not.toContain('Geprüft')
  })
  test.each([
    ['make-field', { object: 'contacts', title: 'Neu' }, 'POST'], ['change-field', { object: 'contacts', field: 'contract_level', title: 'Vertrag' }, 'PATCH'], ['delete-field', { object: 'contacts', field: 'serial_numbers' }, 'DELETE'],
    ['make-stage', { object: 'tickets', pipeline: '0', title: 'Geprüft' }, 'POST'], ['change-stage', { object: 'tickets', pipeline: '0', stage: '1', title: 'Ganz neu' }, 'PATCH'], ['delete-stage', { object: 'tickets', pipeline: '7', stage: '72' }, 'DELETE'],
  ] as const)('%s whose answer is lost is found', async (action, input, method) => {
    expect((await world.lost(action, input as never, { method, times: 3 })).found).toMatchObject({ kind: 'found' })
  })
})

describe('around a person', () => {
  test('calls, meetings, emails and tasks are written down, found, changed and taken away', async () => {
    const at = '2027-03-30T10:00:00Z'
    const on = { contact: kim(), deal: deal() }
    const call = await world.done('write-down-call', { ...on, title: 'Rückruf', text: 'Will <zehn> Drucker & Papier', at, minutes: 12, isIncoming: true })
    const meeting = await world.done('write-down-meeting', { ...on, title: 'Vor Ort', at: '2027-04-02T08:00:00Z', endsAt: '2027-04-02T09:30:00Z', place: 'Kiel', outcome: 'planned' })
    const email = await world.done('write-down-email', { ...on, title: 'Angebot', text: 'Guten Tag,\nanbei', at, from: 'mia@acme.test', to: 'kim@kunde.test' })
    const task = await world.done('make-task', { ...on, title: 'Nachfassen', at: '2027-04-10T08:00:00Z', priority: 'high', way: 'call' })
    expect([call, meeting, email, task].map(({ kind }) => kind)).toEqual(['call', 'meeting', 'email', 'task'])
    world.later(60_000)
    const events = (await world.read('find-events', { contact: kim() })).filter(({ kind }: any) => kind !== 'note').map(({ kind, title }: any) => [kind, title])
    // the newest first
    expect(events.slice(0, 2)).toEqual([['task', 'Nachfassen'], ['meeting', 'Vor Ort']])
    expect(events.slice(2).sort()).toEqual([['call', 'Rückruf'], ['email', 'Angebot']])
    expect(await world.read('read-event', call)).toMatchObject({ title: 'Rückruf', text: 'Will <zehn> Drucker & Papier', minutes: 12, isIncoming: true, contacts: [kim()], deals: [deal()], tickets: [] })
    expect(await world.read('read-event', email)).toMatchObject({ from: 'mia@acme.test', to: 'kim@kunde.test', text: 'Guten Tag,\nanbei' })
    expect(await world.read('read-event', meeting)).toMatchObject({ at: expect.stringMatching(/^2027-04-02T08:00:00/), endsAt: '2027-04-02T09:30:00.000Z', place: 'Kiel', outcome: 'planned' })
    await world.done('change-event', { ...task, isDone: true })
    await world.done('change-event', { ...meeting, outcome: 'took_place', place: null })
    expect(await world.read('read-event', task)).toMatchObject({ isDone: true, priority: 'high', way: 'call' })
    expect(await world.read('read-event', meeting)).toMatchObject({ outcome: 'took_place', place: null })
    await world.notDone('change-event', { ...call, place: 'Kiel' }, /nothing here is something that an event of this kind has/)
    await world.notDone('write-down-call', { title: 'Nobody' }, /./)
    await world.notDone('write-down-meeting', { ...on, title: 'x', at, endsAt: at }, /ends before it begins/)
    await world.done('delete-event', call)
    world.later(60_000)
    expect((await world.read('find-events', { contact: kim(), kinds: ['call'] }))).toEqual([] as never)
  })
  test.each([
    ['write-down-call', { title: 'x' }], ['write-down-meeting', { title: 'x', at: '2027-04-02T08:00:00Z', endsAt: '2027-04-02T09:00:00Z' }], ['write-down-email', { title: 'x', text: 'y' }], ['make-task', { title: 'x', at: '2027-04-02T08:00:00Z' }],
  ] as const)('%s whose answer is lost is found, and is there once', async (action, input) => {
    const { found } = await world.lost(action, { ...input, contact: kim() }, { method: 'POST' })
    expect(found).toMatchObject({ kind: 'found' })
    world.later(60_000)
    expect(await world.read('find-events', { contact: kim(), words: 'x' })).toHaveLength(1)
  })
  test('feedback and forms can be read', async () => {
    expect(await world.read('find-feedback', { contact: kim() })).toMatchObject([{ kind: 'would_recommend', rating: '9', text: 'Schnell und freundlich' }])
    expect(await world.read('list-forms', {})).toMatchObject([{ name: 'Kontakt', fields: [{ field: 'email', isNeeded: true }, { field: 'firstname' }, { field: 'message' }] }])
  })
})

describe('forgetting a person', () => {
  test('leaves nothing that finds them, and our side keeps only that it happened', async () => {
    await world.done('write-down-call', { contact: kim(), title: 'Kim rief an' })
    await does('send_form', { values: { email: 'kim@kunde.test', message: 'Hallo, hier ist Kim' } })
    await world.done('send-marketing-email', { email: '60000000001' })
    const id = kim()
    const agreed = await world.shown('forget-person', { contact: id })
    // the approval stays with us for years, so it holds no name and no address: it says where to look
    expect(agreed).toEqual({ parts: [{ title: id, raw: { contact: id } }], people: 1, facts: [{ kind: 'stands_in', value: `https://app-eu1.hubspot.com/contacts/1234567/record/0-1/${id}` }] })
    const output = await world.done('forget-person', { contact: id }, { agreed })
    expect(output).toEqual({ contact: id, isForgotten: true })
    world.later(120_000)
    const everything = JSON.stringify(world.state())
    for (const word of ['kim@kunde.test', 'Kim rief an', 'hier ist Kim', `"${id}"`, `contacts/${id}`]) expect(everything).not.toContain(word)
    expect(await world.read('find-contacts', { mail: 'kim@kunde.test' })).toEqual([] as never)
    expect(await world.read('read-many', { object: 'contacts', records: [id] })).toMatchObject([{ isThere: false }])
    expect((await world.read('read-list', { list: '11' })).map(({ record }: any) => record)).not.toContain(id)
    // the other Kim stays
    expect(await world.read('find-contacts', { words: 'Kim Kunde' })).toMatchObject([{ mail: 'kim.kunde@northwind.test' }])
    await world.notDone('forget-person', { contact: id }, /./)
  })

  test('the made-up copy gives nobody the address of somebody who is forgotten', async () => {
    const mails = () => (world.state().contacts as Array<{ id: string; email: string }>).map(({ email }) => email).filter((email) => email.endsWith('@many.test'))
    const [first] = ((await world.apps.do('hubspot', 'people', { count: 2 })) as { contacts: [string, string] }).contacts
    const gone = (world.state().contacts as Array<{ id: string; email: string }>).find(({ id }) => id === first)!.email
    await world.done('forget-person', { contact: first }, { agreed: await world.shown('forget-person', { contact: first }) })
    await world.apps.do('hubspot', 'people', { count: 1 })
    expect([mails().length, new Set(mails()).size, mails().includes(gone)]).toEqual([2, 2, false])
  })
  test('whose answer is lost is found', async () => {
    expect((await world.lost('forget-person', { contact: kim() }, { method: 'POST', path: 'gdpr-delete', times: 3 })).found).toMatchObject({ kind: 'found' })
  })
})

describe('what starts a run', () => {
  test('a record of any kind that was made or changed, with conditions', async () => {
    expect(await world.entries('record-made', { object: OWN })).toEqual([])
    const { record } = await world.done('make-object', { object: OWN, more: { serial: 'S-9', place: 'south' } })
    await does('write_record', { object: 'machines', record: MACHINE, properties: { running_hours: '2000' } })
    world.later(61_000)
    expect(await world.entries('record-made', { object: OWN })).toMatchObject([{ object: OWN, record }])
    expect((await world.entries('record-changed', { object: OWN })).map(({ record: one }) => one).sort()).toEqual([record, MACHINE].sort())
    expect(await world.entries('record-changed', { object: OWN, conditions: [{ field: 'running_hours', is: 'more', value: '1999' }] })).toMatchObject([{ record: MACHINE }])
  })
  test('two records that were joined, and not those that were joined before', async () => {
    const look = looking('records-joined', { object: 'contacts', toObject: 'companies' })
    expect(await look()).toEqual([])
    world.later(61_000)
    const company = String(listed('companies')[1]!.id)
    await world.done('join-records', { object: 'contacts', record: kim(), toObject: 'companies', toRecord: company })
    world.later(61_000)
    expect(await look()).toMatchObject([{ record: kim(), toRecord: company }])
    world.later(61_000)
    expect(await look()).toEqual([])
    expect(otto()).toBeTruthy()
  })
  test('a form that was sent in, each once, also two in the same second', async () => {
    const [{ form }] = await world.read('list-forms', {})
    const look = looking('form-sent-in', { form })
    expect(await look()).toEqual([])
    world.later(30_000)
    for (const message of ['Eins', 'Zwei']) await does('send_form', { values: { email: 'new@kunde.test', message }, page: 'https://www.acme.test/kontakt?utm=x' })
    world.later(1_000)
    const found = await look()
    expect(found.map(({ values }) => values.find(({ field }: any) => field === 'message').value).sort()).toEqual(['Eins', 'Zwei'])
    expect(found[0]).toMatchObject({ mail: 'new@kunde.test', page: expect.stringContaining('https://www.acme.test/kontakt') })
    world.later(30_000)
    expect(await look()).toEqual([])
  })
})

describe('two people change the same record at the same moment', () => {
  const [EMAIL, CAMPAIGN] = ['60000000001', 'f0e1d2c3-b4a5-4968-8776-5a4b3c2d1e0f']
  const quote = async (): Promise<string> => (await world.done('make-quote-for-deal', { deal: deal(), title: 'Angebot', expiresOn: '2027-05-01', lines: [{ name: 'Ware', price: '10', quantity: '1' }] })).quote
  /** What is read, what the one who was faster writes, and what the second one writes. */
  const RECORDS: Record<string, () => Promise<[one: JsonObject, theirs: JsonObject, ours: JsonObject]>> = {
    contact: async () => [{ contact: kim() }, { phone: '+49 30 1' }, { phone: '+49 30 2' }],
    company: async () => [{ company: String(listed('companies')[0]!.id) }, { city: 'Kiel' }, { city: 'Köln' }],
    deal: async () => [{ deal: deal() }, { amount: '900.00' }, { amount: '100.00' }],
    ticket: async () => [{ ticket: String(listed('tickets')[0]!.id) }, { stage: '2' }, { stage: '3' }],
    product: async () => [{ product: '70000000001' }, { price: '210.00' }, { price: '190.00' }],
    'line-item': async () => [{ lineItem: (await world.done('make-line-item', { deal: deal(), name: 'Papier', price: '4', quantity: '1' })).lineItem }, { quantity: '5' }, { quantity: '7' }],
    quote: async () => [{ quote: await quote() }, { title: 'Angebot, neu' }, { title: 'Angebot für Kim' }],
    campaign: async () => [{ campaign: CAMPAIGN }, { notes: 'Wartet auf Preise' }, { notes: 'Geht los' }],
    'marketing-email': async () => [{ email: EMAIL }, { subject: 'Neue Preise' }, { subject: 'Alte Preise' }],
    event: async () => [{ kind: 'task', event: (await world.done('make-task', { contact: kim(), title: 'Anrufen' })).event }, { title: 'Kim anrufen' }, { title: 'Nicht anrufen' }],
    object: async () => [{ object: OWN, record: MACHINE }, { more: { running_hours: 1300 } }, { more: { running_hours: 1400 } }],
  }
  test.each(Object.keys(RECORDS))('the second change of a %s is told, and overwrites nothing', async (kind) => {
    const [one, theirs, ours] = await RECORDS[kind]!()
    world.later(1_000)
    const before = await world.answered(`read-${kind}`, one)
    expect(before.version).toBeString()
    world.later(1)
    // the first one has read the same, and is a thousandth of a second earlier
    await world.good(`change-${kind}`, { ...one, ...theirs }, { expectVersion: before.version! })
    await world.notDone(`change-${kind}`, { ...one, ...ours }, 'Somebody has changed this record in HubSpot since it was read. Read it again.', 'version_changed', { expectVersion: before.version! })
    const now = await world.answered(`read-${kind}`, one)
    expect(now.version).not.toBe(before.version)
    world.later(1_000)
    await world.good(`change-${kind}`, { ...one, ...ours }, { expectVersion: now.version! })
  })
  /** One after the other for each name, as the ledger does it. `seen`: who had which turn, and how it ended. */
  function turns({ isOurs = true, seen = [] as string[] } = {}) {
    const last = new Map<string, Promise<unknown>>()
    return {
      seen,
      of: async ({ name }: { name: string }) => {
        const before = last.get(name)
        let end = (): void => {}
        last.set(name, new Promise<void>((resolve) => { end = resolve }))
        await before
        seen.push(name)
        return { isOurs: () => isOurs, end: async (isSettled: boolean) => { seen.push(isSettled ? 'over' : 'nobody knows'); end() } }
      },
    }
  }
  const memory = (turn: unknown) => ({ memory: { known: null, write: async () => {}, turn } as unknown as JsonObject })
  test.each([['contact', () => ({ contact: kim() }), (n: number) => ({ jobTitle: `Number ${n}` })], ['object', () => ({ object: OWN, record: MACHINE }), (n: number) => ({ more: { running_hours: 2_000 + n } })]] as const)(
    'six of our own change a %s in the same moment: one does it, and the others are told', async (kind, one, change) => {
      const { version } = await world.answered(`read-${kind}`, one())
      const { of, seen } = turns()
      let sent = 0
      // the clock goes on with each request, as in real life
      world.onTheWay(([method], send) => { world.later(1); if (method === 'PATCH') sent++; return send() })
      const all = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => world.write(`change-${kind}`, { ...one(), ...change(n) }, { expectVersion: version!, ...memory(of) })))
      expect(all.map((outcome: any) => outcome.code ?? outcome.kind).sort()).toEqual(['done', ...Array(5).fill('version_changed')])
      expect(sent).toBe(1)
      const name = `HubSpot record ${kind === 'contact' ? `contact/"${kim()}"` : `"${OWN}"/"${MACHINE}"`}`
      expect(seen).toEqual(Array(6).fill([name, 'over']).flat())
      // who has read nothing waits for nobody
      await world.good(`change-${kind}`, { ...one(), ...change(7) }, memory(of))
      expect(seen).toHaveLength(12)
    })
  test('a change whose answer is lost holds the others off, one whose turn was lost is not sent, and while others have it all the time the case tries again', async () => {
    const { version } = await world.answered('read-contact', { contact: kim() })
    const of = (more: JsonObject) => ({ expectVersion: version!, ...more })
    const mine = turns()
    await world.lost('change-contact', { contact: kim(), phone: '+49 30 5' }, { method: 'PATCH' }, of(memory(mine.of)))
    expect(mine.seen).toEqual([`HubSpot record contact/"${kim()}"`, 'nobody knows'])
    const before = listed('contacts').find(({ id }) => String(id) === kim())
    const { version: now } = await world.answered('read-contact', { contact: kim() })
    for (const [turn, words] of [[turns({ isOurs: false }).of, 'This took so long that'], [async () => null, 'is still at work. Try it again in a moment.'], [async () => { throw new Error('no answer') }, 'could not be seen, so nothing more was asked']] as const) {
      const outcome = await world.write('change-contact', { contact: kim(), phone: '+49 30 6' }, { expectVersion: now!, ...memory(turn) })
      expect(outcome).toMatchObject({ kind: 'not_sent', message: expect.stringContaining(words) })
    }
    expect(listed('contacts').find(({ id }) => String(id) === kim())).toEqual(before!)
  })
  test('a change that rests on no read asks nothing more, and is made', async () => {
    const asked: string[] = []
    world.onTheWay(([method, { pathname, search }], send) => { asked.push(`${method} ${pathname.split('/').at(-1)}${search}`); return send() })
    await world.good('change-contact', { contact: kim(), phone: '+49 30 3' })
    await world.good('change-campaign', { campaign: CAMPAIGN, notes: 'x' })
    expect(asked.filter((one) => one.startsWith('GET') && one.includes(CAMPAIGN))).toEqual([])
    // whether the contact was joined with another one is asked in any case
    expect(asked.filter((one) => one.startsWith('GET') && one.includes(kim()))).toEqual([`GET ${kim()}?properties=hs_object_id`])
  })
  test('a record that became another one in the meantime is named, also when the change carries a version', async () => {
    const [gone, left] = [otto(), kim()]
    await does('merge', { contact: 'otto@northwind.test', into: 'kim@kunde.test' })
    world.later(1_000)
    const { version } = await world.answered('read-contact', { contact: gone })
    await world.notDone('change-contact', { contact: gone, phone: '+49 30 4' }, `was merged into "${left}"`, 'merged_into', { expectVersion: version! })
  })
})
