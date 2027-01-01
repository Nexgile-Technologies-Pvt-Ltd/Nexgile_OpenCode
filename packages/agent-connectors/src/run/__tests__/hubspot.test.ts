/** What HubSpot is asked: conditions that stay values, properties as texts, the mark of an attempt, and an answer that goes to who wrote last. */
import { describe, expect, test } from 'bun:test'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppRequest } from '../../schema/index.ts'
import { attemptOf } from '../../testing/index.ts'
import type { RecordKind } from '../fields.ts'
import { type FunctionParts, NotReady } from '../index.ts'
import { FIELDS, HUBSPOT_MARK, PREPARE, RUN } from '../hubspot.ts'
import { NO_FILES } from './no-files.ts'

const AT = '2027-03-30T10:00:00.123Z'
const KIND: RecordKind = {
  kind: 'tickets', title: 'Ticket',
  fields: [
    { name: HUBSPOT_MARK, title: 'Nexgile attempt', type: 'text', isFixed: true }, { name: 'subject', title: 'Name', type: 'text' }, { name: 'hs_pipeline_stage', title: 'Status', type: 'choice', choices: [{ value: '1', title: 'New' }, { value: '2', title: 'Waiting' }] },
    { name: 'amount', title: 'Amount', type: 'decimal' }, { name: 'parts', title: 'Parts', type: 'choices', choices: [{ value: 'paper', title: 'Paper' }, { value: 'ink', title: 'Ink' }] }, { name: 'on_site', title: 'On site', type: 'boolean' }, { name: 'dealname', title: 'Name', type: 'text' }, { name: 'dealstage', title: 'Stage', type: 'text' },
  ],
}
function parts(input: JsonObject, { answers = [], run = {}, fields = KIND }: { answers?: Json[]; run?: FunctionParts['run']; fields?: RecordKind } = {}): FunctionParts & { asked: Array<AppRequest & { values?: JsonObject }> } {
  const asked: Array<AppRequest & { values?: JsonObject }> = []
  return {
    asked, input, run: { attempt: attemptOf(1, AT), ...run }, now: () => new Date(AT), own: [], ...NO_FILES, note: () => {}, fields: async () => fields,
    ask: async (request, values) => {
      asked.push({ ...request, ...(values && { values }) })
      const value = answers[asked.length - 1]
      if (value === undefined) throw new Error(`nobody answers ${request.path}`)
      return { status: 200, value, version: null, headerOf: () => null, file: null }
    },
  }
}
const made = async (name: string, input: JsonObject, more?: Parameters<typeof parts>[1]) => PREPARE[name]!(parts(input, more))
const refused = async (work: () => unknown): Promise<string> => {
  try {
    return `taken: ${JSON.stringify(await work())}`
  } catch (error) {
    if (error instanceof BadInput) return error.message
    throw error
  }
}

describe('a search', () => {
  test('is made of conditions, and nothing in a value is read as one', async () => {
    const odd = '1"} ,{"operator":"NEQ'
    expect(await made('find-tickets', { words: ' a "b" ', stage: odd, contact: '7' })).toMatchObject({ words: 'a "b"', groups: [{ filters: [{ propertyName: 'hs_pipeline_stage', operator: 'EQ', value: odd }, { propertyName: 'associations.contact', operator: 'EQ', value: '7' }] }] })
    expect(await made('find-tickets', { changedSince: AT })).toMatchObject({ groups: [{ filters: [{ propertyName: 'hs_lastmodifieddate', operator: 'GTE', value: String(Date.parse(AT)) }] }] })
    expect(await made('find-contacts', { changedSince: AT })).toMatchObject({ groups: [{ filters: [{ propertyName: 'lastmodifieddate' }] }] })
  })
  test.each<[string, JsonObject, string]>([
    ['nothing at all', {}, 'nothing here narrows the search'],
    ['empty texts', { words: '  ', stage: '' }, 'nothing here narrows the search'],
    ['no letter', { words: '🔥 "' }, 'no letter and no digit'],
    ['a number of a record that is none', { contact: '../1' }, '"contact"'],
    ['a time that is none', { changedSince: 'yesterday' }, 'yesterday'],
  ])('with %s is refused', async (_, input, says) => {
    expect(await refused(() => made('find-tickets', input))).toContain(says)
  })
})

describe('a record', () => {
  test('is written with every value as a text, and has the number of the attempt', async () => {
    const { properties, associations } = (await made('make-ticket', { subject: 'x', stage: '1', contact: '7', more: { amount: '10.50', parts: ['ink', 'paper'], on_site: false } })) as { properties: JsonObject; associations: JsonObject[] }
    expect(properties).toEqual({ subject: 'x', hs_pipeline_stage: '1', amount: '10.5', parts: 'ink;paper', on_site: 'false', [HUBSPOT_MARK]: attemptOf(1, AT) })
    expect(associations).toEqual([{ to: { id: '7' }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 16 }] }])
    // null clears
    expect(await made('change-ticket', { ticket: '1', more: { amount: null } })).toEqual({ properties: { amount: '' } })
  })
  test.each<[string, string, JsonObject, string]>([
    ['a field that is there twice', 'change-ticket', { ticket: '1', stage: '1', more: { hs_pipeline_stage: '2' } }, 'stands in the input twice'],
    ['nothing to change', 'change-ticket', { ticket: '1' }, 'Say what to change'],
    ['a choice that is none', 'change-ticket', { ticket: '1', stage: 'New' }, '"1", "2"'],
    ['our own mark', 'change-ticket', { ticket: '1', more: { [HUBSPOT_MARK]: 'x' } }, 'may not write'],
    ['a link to something that is no number', 'make-ticket', { subject: 'x', stage: '1', contact: 'kim' }, '"contact"'],
  ])('with %s is refused before anything leaves', async (_, name, input, says) => {
    expect(await refused(() => made(name, input))).toContain(says)
  })
  test('without the property for the mark is not made, and the words say who makes it', async () => {
    const fields = { ...KIND, fields: KIND.fields.filter(({ name }) => name !== HUBSPOT_MARK) }
    expect(await refused(() => made('make-ticket', { subject: 'x', stage: '1' }, { fields }))).toMatch(/no property "nexgile_attempt".*administrator/)
  })

  const stands = async (input: JsonObject, properties: JsonObject) => ((await RUN['changed-ticket']!(parts({ ticket: '1', ...input }, { answers: [{ id: '1', properties }] }))) as { found: Json[] }).found.length === 1
  test('that stands as a change wants it was changed, however HubSpot writes the values', async () => {
    const wants = { stage: '2', more: { amount: '100', parts: ['ink', 'paper'], on_site: null } }
    const there: JsonObject = { hs_pipeline_stage: '2', amount: '100.00', parts: 'paper;ink', on_site: null }
    expect(await stands(wants, there)).toBeTrue()
    for (const other of [{ hs_pipeline_stage: '1' }, { amount: '100.01' }, { amount: null }, { parts: 'paper' }, { on_site: 'true' }] as JsonObject[]) expect(await stands(wants, { ...there, ...other })).toBeFalse()
    expect(await stands({ more: { subject: '2027-03-30' } }, { subject: '2027-03-31' })).toBeFalse()
    expect(await stands({ more: { subject: '1e2' } }, { subject: '100' })).toBeFalse()
  })
})

describe('a note', () => {
  test('stays what somebody wrote', async () => {
    expect(await made('note-on-ticket', { ticket: '1', text: '<script>x</script> & "y"\r\n1 < 2' })).toMatchObject({ at: AT, html: '&lt;script&gt;x&lt;/script&gt; &amp; "y"<br>1 &lt; 2', associations: [{ to: { id: '1' }, types: [{ associationTypeId: 228 }] }] })
  })
  test('is known by the time of its attempt, and by its text when two have the same', async () => {
    const at = (id: string, when: string, html = 'Hi') => ({ id, properties: { hs_timestamp: when, hs_note_body: html } })
    const found = async (notes: Json[]) => {
      const { asked, ...rest } = parts({ ticket: '1', text: 'Hi & "you"' }, { answers: [{ id: '1', associations: { notes: { results: notes.map((one) => ({ id: (one as { id: string }).id })) } } }, { results: notes }] })
      return ((await RUN['noted-on-ticket']!(rest)) as { found: Array<{ id: string }> }).found.map(({ id }) => id)
    }
    expect(await found([])).toEqual([])
    expect(await found([at('1', '2027-03-30T10:00:00.122Z'), at('2', AT)])).toEqual(['2'])
    // HubSpot has made it nicer
    expect(await found([at('1', AT, 'Another'), at('2', AT, '<div><p>Hi &amp; &quot;you&quot;</p></div>')])).toEqual(['2'])
  })
})

describe('an answer to the customer', () => {
  const kim = { actorId: 'V-1', name: 'Kim', deliveryIdentifier: { type: 'HS_EMAIL_ADDRESS', value: 'kim@kunde.test' } }
  const message = (more: JsonObject): JsonObject => ({ id: 'm', conversationsThreadId: 't-1', type: 'MESSAGE', createdAt: AT, channelId: '1002', channelAccountId: '9', direction: 'INCOMING', senders: [kim], ...more })
  const threads = (...all: JsonObject[]): Json => ({ results: all.map((one) => ({ id: 't-1', assignedTo: 'A-5', ...one })) })
  const answer = (input: JsonObject, answers: Json[]) => {
    const all = parts({ ticket: '1', text: 'Hello', ...input }, { answers })
    return { asked: all.asked, work: () => RUN['answer-customer']!(all) }
  }
  test('goes to who wrote last, in the newest conversation, on their way', async () => {
    const una = { ...kim, name: 'Una', deliveryIdentifier: { type: 'HS_EMAIL_ADDRESS', value: 'una@oneill.test' } }
    const { asked, work } = answer({}, [threads({ id: 'old', latestMessageTimestamp: '2027-03-01T00:00:00Z' }, { id: 'new', latestMessageTimestamp: AT }, { id: 'spam', spam: true, latestMessageTimestamp: '2027-04-01T00:00:00Z' }), { results: [message({ direction: 'OUTGOING', senders: [] }), message({ senders: [una], subject: 'Order' }), message({})] }, { id: 'm-9' }])
    await work()
    expect(asked[2]).toMatchObject({ method: 'POST', values: { thread: 'new', address: 'una@oneill.test', sender: 'A-5', subject: 'Order' } })
  })
  test('in a chat has no subject', async () => {
    const { asked, work } = answer({ user: '6' }, [threads({}), { results: [message({ channelId: '1000', subject: 'x', senders: [{ ...kim, deliveryIdentifier: { type: 'CHANNEL_SPECIFIC_OPAQUE_ID', value: 'v-1' } }] })] }, { id: 'm-9' }])
    await work()
    expect(asked[2]!.values).toMatchObject({ sender: 'A-6', subject: null, kind: 'CHANNEL_SPECIFIC_OPAQUE_ID' })
    expect(JSON.stringify(asked[2]!.body)).not.toContain('recipientField')
  })
  test.each<[string, JsonObject, Json[], string]>([
    ['no conversation', {}, [threads()], 'no conversation with a customer'],
    ['a customer who has not written', {}, [threads({}), { results: [message({ direction: 'OUTGOING' }), message({ type: 'COMMENT' })] }], 'has not written'],
    ['nobody who has it', {}, [threads({ assignedTo: null }), { results: [message({})] }], 'in whose name'],
    ['a robot that has it', {}, [threads({ assignedTo: 'B-1' }), { results: [message({})] }], 'in whose name'],
    ['a user that is no number', { user: 'mia' }, [threads({}), { results: [message({})] }], '"user"'],
  ])('with %s is not sent', async (_, input, answers, says) => {
    const { asked, work } = answer(input, answers)
    expect(await refused(work)).toContain(says)
    expect(asked.every(({ method }) => method === 'GET')).toBeTrue()
  })
  test('is found by its text and its time, and not by the one of yesterday or of the customer', async () => {
    const found = async (...all: JsonObject[]) => ((await RUN.answered!(parts({ ticket: '1', text: 'Hello  you\n' }, { answers: [threads({}), { results: all }] }))) as { found: Json[] }).found.length
    const ours: JsonObject = { direction: 'OUTGOING', text: 'Hello you', createdAt: '2027-03-30T10:00:03Z' }
    expect(await found(message(ours))).toBe(1)
    for (const other of [{ direction: 'INCOMING' }, { type: 'COMMENT' }, { text: 'Hello' }, { createdAt: '2027-03-29T10:00:00Z' }] as JsonObject[]) expect(await found(message({ ...ours, ...other }))).toBe(0)
  })
})

test('the fields of the company come first, and what nobody can write is marked', async () => {
  const property = (name: string, more: JsonObject = {}): JsonObject => ({ name, label: name, type: 'string', fieldType: 'text', hubspotDefined: true, ...more })
  const results = [
    property('subject'), property('hidden', { hidden: true }), property('old', { archived: true }), property('Größe', { hubspotDefined: false, description: 'How large' }), property('sum', { type: 'number', calculated: true }), property('closed', { modificationMetadata: { readOnlyValue: true } }),
    property('level', { type: 'enumeration', fieldType: 'select', options: [{ label: 'Gold', value: 'gold' }, { label: 'Old', value: 'old', hidden: true }] }), property('parts', { type: 'enumeration', fieldType: 'checkbox', options: [{ label: 'Ink', value: 'ink' }] }), property('owner', { type: 'enumeration', fieldType: 'select' }), property('place', { type: 'object_coordinates' }),
    // one that is there more than once cannot find what was made
    property(HUBSPOT_MARK, { hubspotDefined: false, hasUniqueValue: false }),
  ]
  const { fields } = (await FIELDS.of('tickets', { ask: async () => ({ value: { results } as unknown as Json, version: null }) } as never))!
  expect(fields[0]).toMatchObject({ key: 'Größe', title: 'Größe', about: 'How large' })
  expect(fields.slice(1).map(({ name, type, isFixed }) => [name, type, isFixed === true])).toEqual([['subject', 'text', false], ['sum', 'decimal', true], ['closed', 'text', true], ['level', 'choice', false], ['parts', 'choices', false], ['owner', 'text', false], ['place', 'other', false]])
  expect(fields.find(({ name }) => name === 'level')!.choices).toEqual([{ value: 'gold', title: 'Gold' }])
  // quotes and kinds of the company have fields too. What HubSpot does not know is none, and what cannot be the name of a kind is not even asked for
  const none = async () => ({ status: 404, value: null, version: null })
  await expect(FIELDS.of('p_boats', { ask: none } as never)).rejects.toThrow('HubSpot')
  await expect(FIELDS.of('../quotes', { ask: () => { throw new Error('It was asked.') } } as never)).rejects.toThrow('HubSpot')
})

test('a search ends at the 10,000 records that HubSpot shows, and says that there are more', async () => {
  const search = async (there: number, limit: number) => {
    const [noted, sizes]: [string[], number[]] = [[], []]
    let given = 0
    const base = parts({ object: 'contacts', conditions: [{ field: 'subject', is: 'not_empty' }] })
    const found = await RUN['find-objects']!({
      ...base, limit, note: (words: string) => void noted.push(words),
      ask: async (_: AppRequest, values: JsonObject) => {
        const size = Math.min(Number(values.limit), there - given)
        sizes.push(size)
        const results = Array.from({ length: size }, () => ({ id: String(++given), properties: {}, createdAt: AT, updatedAt: AT }))
        return { status: 200, value: { total: there, results, ...(given < there && { paging: { next: { after: String(given) } } }) } as unknown as Json, version: null, headerOf: () => null, file: null }
      },
    } as unknown as FunctionParts)
    return { found: (found as { records: Json[] }).records.length, noted, asked: sizes.length }
  }
  expect(await search(12_000, 20_000)).toEqual({ found: 10_000, noted: [expect.stringContaining('at most 10,000 results of one search')], asked: 50 })
  expect(await search(9_999, 20_000)).toEqual({ found: 9_999, noted: [], asked: 50 })
  // one more than wanted says that there are more, and that is all that is asked for
  expect(await search(12_000, 300)).toMatchObject({ found: 301, noted: [], asked: 2 })
})

describe('many at once, when HubSpot takes no more calls', () => {
  const tooMany = (policyName: string): Json => ({ status: 'error', category: 'RATE_LIMITS', policyName, message: 'You have reached your limit.' })
  /** Two records are changed. `answers`: what comes to each of the requests that change something. */
  async function changed(answers: Array<[status: number, value: Json]>) {
    const waited: number[] = []
    const written: JsonObject[] = []
    let asked = 0
    const base = parts({ object: 'contacts', records: ['1', '2'].map((record) => ({ record, values: [{ field: 'subject', value: 'New' }] })) })
    const work = RUN['change-many']!({
      ...base, wait: async (ms: number) => void waited.push(ms), writeDown: async (noted: JsonObject) => void written.push(structuredClone(noted)),
      ask: async (request: AppRequest) => {
        if (!request.path.endsWith('/batch/update')) throw new Error(`nobody answers ${request.path}`)
        const [status, value] = answers[asked++]!
        return { status, value, version: null, headerOf: () => null, file: null }
      },
    } as unknown as FunctionParts)
    return { answer: await work.catch((error: unknown) => error), waited, written, asked: () => asked }
  }
  const DONE: [number, Json] = [200, { status: 'COMPLETE', results: ['1', '2'].map((id) => ({ id, properties: { subject: 'New' } })) }]

  test('for a second or for ten: it waits so long, and sends the same part once more', async () => {
    for (const [policy, ms] of [['SECONDLY', 1_000], ['TEN_SECONDLY_ROLLING', 10_000]] as const) {
      const { answer, waited, written } = await changed([[429, tooMany(policy)], DONE])
      expect(waited).toEqual([ms])
      expect(answer).toMatchObject({ changed: 2, notSent: 0, calls: 2, again: 1 })
      // before each request stands what is under way, so that a program that falls knows what to look for
      expect(written.slice(0, 2).map(({ under }) => under)).toEqual([[0, 1], [0, 1]])
    }
  })
  test('again and again: after three waits nothing was sent, and the whole step waits', async () => {
    const { answer, waited, asked } = await changed(Array.from({ length: 4 }, () => [429, tooMany('TEN_SECONDLY_ROLLING')]))
    expect([waited, asked()]).toEqual([[10_000, 10_000, 10_000], 4])
    expect(answer).toBeInstanceOf(NotReady)
  })
  test('for the day, or without a word for how long: nobody waits and nothing more goes out', async () => {
    for (const value of [tooMany('DAILY'), { status: 'error', message: 'Too many.' }]) {
      const { answer, waited, asked } = await changed([[429, value]])
      expect([waited, asked()]).toEqual([[], 1])
      expect(answer).toBeInstanceOf(NotReady)
    }
  })
})
