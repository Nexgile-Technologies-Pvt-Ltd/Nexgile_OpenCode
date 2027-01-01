/** A thousand records of HubSpot in one step (ACT-7, #2141) against the made-up copy: what is wrong is named, and nothing is done twice. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { hubspotWorld } from './hubspot-world.ts'

const { world, listed, contact, people, requests } = hubspotWorld()
const say = (field: string, value: string | null) => ({ field, value })
const does = (command: string, input: Record<string, unknown> = {}): Promise<any> => world.apps.do('hubspot', command, input as never) as Promise<any>
const silver = (records: readonly string[]) => records.map((record) => ({ record, values: [say('contract_level', 'silver')] }))
const byId = () => new Map(listed('contacts').map((one) => [String(one.id), one]))
const REFUSES = ['each', 'whole', 'unnamed'] as const

/** As a run does it: the same attempt goes on until its end is known. */
async function toTheEnd(wants: ReturnType<typeof world.call>): Promise<any> {
  for (let tries = 0; tries < 12; tries++) {
    const outcome: any = await world.connector.write(wants)
    if (outcome.kind === 'done') return outcome.output
    expect(outcome).toMatchObject({ kind: 'not_known' })
    world.later(30_000)
  }
  throw new Error('It never ended')
}

describe('a thousand contacts', () => {
  let ids: string[]
  beforeEach(async () => {
    ids = await people()
    await requests()
  })

  test('are changed with ten requests that change something, and two that ask', async () => {
    const { output }: any = await world.good('change-many', { object: 'contacts', records: silver(ids) })
    expect(output).toMatchObject({ changed: 1_000, refused: 0, notFound: 0, notSent: 0, calls: 10, again: 0, left: [], merged: [] })
    expect(output.records).toEqual(ids)
    const { all, twice } = await requests()
    expect(all).toBeLessThanOrEqual(12)
    expect(twice).toBe(0)
    expect(listed('contacts').filter(({ contract_level: level }) => level === 'silver')).toHaveLength(1_000)
  })
  test.each([...REFUSES])('of which seven are wrong: 993 are changed, and the seven are named with their field (HubSpot answers "%s")', async (refuses) => {
    await does('batches', { refuses })
    await does('rule', { object: 'contacts', property: 'jobtitle', most: 20 })
    const records: any[] = silver(ids)
    // three are refused here, two by HubSpot for a reason that nobody knows before, and two are not there
    records[3] = { record: ids[3], values: [say('contract_level', 'platinum')] }
    records[104] = { record: ids[104], values: [say('no_such_field', 'x')] }
    records[205] = { record: ids[0], values: [say('contract_level', 'silver')] }
    records[306] = { record: ids[306], values: [say('contract_level', 'silver'), say('jobtitle', 'Leiterin des Einkaufs in Kiel')] }
    records[407] = { record: ids[407], values: [say('email', 'kim@kunde.test')] }
    records[508] = { record: '99999999998', values: [say('contract_level', 'silver')] }
    records[999] = { record: '99999999999', values: [say('contract_level', 'silver')] }
    const step = world.inOneRun()
    const { output }: any = await step('change-many', { object: 'contacts', records })
    expect(output).toMatchObject({ changed: 993, notSent: 0 })
    expect(output.refused + output.notFound).toBe(7)
    const named = output.left.map(({ place, state, field }: any) => [place, state, field])
    expect(named.slice(0, 5)).toEqual([[4, 'refused', 'contract_level'], [105, 'refused', 'no_such_field'], [206, 'refused', null], [307, 'refused', 'jobtitle'], [408, 'refused', 'email']])
    expect(named.slice(5).map(([place]: [number]) => place)).toEqual([509, 1_000])
    if (refuses !== 'unnamed') expect(output.notFound).toBe(2)
    expect(output.left[3].why).toContain('at most 20 characters')
    const { twice, all } = await requests()
    expect(twice).toBe(0)
    if (refuses === 'each') expect(all).toBeLessThanOrEqual(12)
    // somebody repairs them, and runs the same step again: only the seven go out
    for (const [place, values] of [[3, [say('contract_level', 'gold')]], [104, [say('contract_level', 'gold')]], [205, [say('contract_level', 'gold')]], [306, [say('jobtitle', 'Einkauf')]], [407, [say('email', 'person-408@kunde.test')]], [508, [say('contract_level', 'gold')]], [999, [say('contract_level', 'gold')]]] as const) records[place] = { record: place === 508 ? contact('kim@kunde.test') : place === 999 ? contact('otto@northwind.test') : ids[place], values }
    const again: any = await step('change-many', { object: 'contacts', records })
    expect(again.output).toMatchObject({ changed: 1_000, refused: 0, notFound: 0, calls: 1, left: [] })
    expect(again.notes.join(' ')).toContain('993 of them were done before in this case')
    expect((await requests()).of['POST /crm/objects/2026-09/contacts/batch/update']).toBe(1)
    const now = byId()
    expect([ids[3]!, ids[205]!, ids[4]!].map((id) => now.get(id)!.contract_level)).toEqual(['gold', 'gold', 'silver'])
  })
  test.each(Array.from({ length: 10 }, (_, part) => part + 1))('when the answer of part %i is lost, none is changed twice and none is left out', async (part) => {
    // the first of this part stands in no other
    world.apps.fault({ fault: 'lost_answer', service: 'hubspot', method: 'POST', path: '/contacts/batch/update', says: `"${ids[(part - 1) * 100]}"` })
    const answer = await toTheEnd(world.call('change-many', { object: 'contacts', records: silver(ids) }))
    expect(answer).toMatchObject({ changed: 1_000, refused: 0, notSent: 0, calls: 10, left: [] })
    expect((await requests()).twice).toBe(0)
    expect(listed('contacts').filter(({ contract_level: level }) => level === 'silver')).toHaveLength(1_000)
  })
  test('and when HubSpot breaks in the middle, it goes on where it stood', async () => {
    world.apps.fault({ fault: 'error_500', service: 'hubspot', method: 'POST', path: '/contacts/batch/update', says: `"${ids[500]}"` })
    expect(await toTheEnd(world.call('change-many', { object: 'contacts', records: silver(ids) }))).toMatchObject({ changed: 1_000, left: [] })
    expect((await requests()).twice).toBe(0)
  })
  test('while HubSpot is busy it waits, and when the day is used up it goes on the next day where it stood', async () => {
    await does('batches', { locked: 1 })
    expect((await world.good('change-many', { object: 'contacts', records: silver(ids.slice(0, 150)) })).output).toMatchObject({ changed: 150, calls: 3, again: 1 })
    await requests()
    // one to look and three parts of ten
    await does('day', { calls: 4 })
    const wants = world.call('change-many', { object: 'contacts', records: ids.map((record) => ({ record, values: [say('contract_level', 'gold')] })) })
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_known', code: 'day_used_up' })
    const before = listed('contacts').filter(({ contract_level: level }) => level === 'gold').length
    await does('day', { calls: 100_000 })
    world.later(15 * 3_600_000)
    // the Runtime asks again after a while by itself, and here it is another program that goes on
    world.as('mia')
    expect(await toTheEnd(wants)).toMatchObject({ changed: 1_000, notSent: 0, left: [] })
    expect(before % 100).toBe(0)
    expect(before).toBeGreaterThan(0)
    expect(before).toBeLessThan(1_000)
    expect((await requests()).twice).toBe(0)
  })
  test('they are read with what is there, and with what stood there before', async () => {
    const before = world.time.toISOString()
    world.later(60_000)
    await world.done('change-many', { object: 'contacts', records: ids.map((record) => ({ record, values: [say('lifecyclestage', 'customer')] })) })
    world.later(60_000)
    await requests()
    const outputSchema = { type: 'array', items: { type: 'object', properties: { record: { type: 'string', nullable: true }, isThere: { type: 'boolean' }, more: { type: 'object', properties: { lifecyclestage: { type: 'string' } } } } } }
    const now = await world.read('read-many', { object: 'contacts', records: [...ids.slice(0, 999), '1'] }, { outputSchema })
    expect([now.length, now[0], now[999].isThere]).toEqual([1_000, { record: ids[0], isThere: true, more: { lifecyclestage: 'customer' } }, false])
    expect((await requests()).all).toBeLessThanOrEqual(12)
    const then = await world.read('read-many', { object: 'contacts', records: ids.slice(0, 100), asOf: before }, { outputSchema })
    expect(new Set(then.map(({ more }: any) => more.lifecyclestage))).toEqual(new Set(['lead']))
    // so everything can be put back
    await world.done('change-many', { object: 'contacts', records: then.map(({ record, more }: any) => ({ record, values: [say('lifecyclestage', more.lifecyclestage)] })) })
    expect(byId().get(ids[0]!)).toMatchObject({ lifecyclestage: 'lead' })
    expect(await world.read('read-many', { object: 'contacts', by: 'email', records: ['PERSON-1@many.test', 'nobody@many.test'] })).toMatchObject([{ asked: 'PERSON-1@many.test', isThere: true, record: ids[0], name: 'Person 1' }, { isThere: false, record: null }])
  })
  test('they go into the archive after somebody has seen their names, and those that are gone are said', async () => {
    const records = [...ids.slice(0, 250), '99999999999']
    const agreed = await world.shown('archive-many', { object: 'contacts', records })
    expect(agreed).toMatchObject({ records: 250, leftOut: [{ name: '99999999999', why: 'not_there' }] })
    expect(agreed.parts[0]).toMatchObject({ title: `Person 1 (${ids[0]})` })
    world.apps.fault({ fault: 'lost_answer', service: 'hubspot', method: 'POST', path: '/contacts/batch/archive', times: 1 })
    expect(await world.done('archive-many', { object: 'contacts', records }, { agreed })).toMatchObject({ archived: 250, notFound: ['99999999999'], notAllowed: [] })
    expect(listed('contacts').filter(({ email }) => email?.endsWith('@many.test'))).toHaveLength(750)
    await world.notDone('archive-many', { object: 'contacts', records: ids.slice(0, 2) }, /none of these records/)
  })
})

describe('many new ones', () => {
  const rows = (count: number) => Array.from({ length: count }, (_, at) => ({ values: [say('email', `neu-${at + 1}@many.test`), say('firstname', `Neu ${at + 1}`), say('lifecyclestage', 'lead')], company: String(listed('companies')[0]!.id) }))
  const made = () => listed('contacts').filter(({ email }) => email?.startsWith('neu-'))
  test('get what they belong to, and one that is there already is named with its number', async () => {
    const records: any[] = rows(250)
    records[7] = { values: [say('email', 'KIM@kunde.test')] }
    records[8] = { values: [say('email', 'neu-7@many.test')] }
    await requests()
    const answer = await world.done('make-many', { object: 'contacts', records })
    expect(answer).toMatchObject({ made: 248, refused: 2, notSent: 0, calls: 3 })
    expect(answer.left).toMatchObject([{ place: 8, state: 'refused', field: 'email', there: contact('kim@kunde.test') }, { place: 9, field: 'email', why: expect.stringContaining('Place 7 gets it') }])
    expect((await requests()).all).toBeLessThanOrEqual(5)
    expect(made()).toHaveLength(248)
    expect(await world.read('list-joined-records', { object: 'contacts', record: answer.records[0], toObject: 'companies' })).toMatchObject([{ record: String(listed('companies')[0]!.id) }])
  })
  test.each([1, 2, 3])('when the answer of part %i is lost, each is there once', async (part) => {
    world.apps.fault({ fault: 'lost_answer', service: 'hubspot', method: 'POST', path: '/contacts/batch/create', says: `"neu-${(part - 1) * 100 + 1}@many.test"` })
    expect(await toTheEnd(world.call('make-many', { object: 'contacts', records: rows(250) }))).toMatchObject({ made: 250, left: [] })
    expect(made()).toHaveLength(250)
    expect(new Set(made().map(({ email }) => email)).size).toBe(250)
  })
  test('products, deals, tickets, companies and lines go the same way', async () => {
    const deal = String(listed('deals')[0]!.id)
    for (const [object, values, more] of [
      ['products', [say('name', 'Toner'), say('price', '9.90')], {}], ['deals', [say('dealname', 'Toner'), say('dealstage', 'contractsent'), say('amount', '9.90')], { contact: contact('kim@kunde.test') }],
      ['tickets', [say('subject', 'Toner'), say('hs_pipeline_stage', '1')], {}], ['companies', [say('name', 'Toner GmbH')], {}], ['line_items', [say('name', 'Toner'), say('price', '9.90'), say('quantity', '2')], { deal }], ['machines', [say('serial', 'S-1'), say('running_hours', '3')], {}],
    ] as const) {
      const answer = await world.done('make-many', { object, records: [{ values: [...values], ...more }] })
      expect(answer).toMatchObject({ made: 1, left: [] })
      expect(await world.read('read-many', { object, records: [answer.records[0]] })).toMatchObject([{ isThere: true }])
    }
    expect(await world.read('find-line-items', { deal })).toHaveLength(3)
  })
})

describe('what does not go in this way', () => {
  test('quotes, feedback, no record at all, and what nobody knows', async () => {
    const kim = contact('kim@kunde.test')
    await world.notDone('change-many', { object: 'quotes', records: silver([kim]) }, /actions of their own/)
    await world.notDone('make-many', { object: 'feedback_submissions', records: [{ values: [say('hs_value', '10')] }] }, /can only be read/)
    await world.notDone('change-many', { object: 'contacts', records: [] }, /./)
    await world.notDone('change-many', { object: 'contacts', records: [{ record: kim, values: [say('contract_level', 'platinum')] }] }, /None of them can be changed.*contract_level/)
    await world.notDone('change-many', { object: 'planets', records: silver([kim]) }, /planets/)
  })
  test('a line of a quote that the customer is reading stays, and the others go', async () => {
    const [one, two] = await world.read('find-line-items', { deal: String(listed('deals')[0]!.id) })
    const quote = await world.done('make-quote-for-deal', { deal: String(listed('deals')[0]!.id), expiresOn: '2027-05-01' })
    await world.done('share-quote', { quote: quote.quote })
    const records = [one.lineItem, quote.lines[0].lineItem, two.lineItem].map((record) => ({ record, values: [say('quantity', '7')] }))
    expect(await world.done('change-many', { object: 'line_items', records })).toMatchObject({ changed: 2, refused: 1, left: [{ place: 2, why: expect.stringContaining('is shared') }] })
    const agreed = await world.shown('archive-many', { object: 'line_items', records: records.map(({ record }) => record) })
    expect(agreed).toMatchObject({ records: 2, leftOut: [{ why: 'not_allowed' }] })
  })
  test('of two contacts that somebody made one, the one that is left has the values', async () => {
    const [kim, other] = [contact('kim@kunde.test'), contact('otto@northwind.test')]
    await does('merge', { contact: 'otto@northwind.test', into: 'kim@kunde.test' })
    expect(await world.read('read-many', { object: 'contacts', records: [other, kim] })).toMatchObject([{ asked: other, isThere: true, record: kim }, { asked: kim, record: kim }])
    expect(await world.done('change-many', { object: 'contacts', records: silver([other]) })).toMatchObject({ changed: 1, merged: [{ record: other, into: kim }] })
    expect(byId().get(kim)).toMatchObject({ contract_level: 'silver' })
  })
})
