/** What Freshdesk is asked: questions whose values stay values, the field with the number of an attempt, and how a change is found again. */
import { describe, expect, test } from 'bun:test'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppRequest } from '../../schema/index.ts'
import { attemptOf } from '../../testing/index.ts'
import type { RecordKind } from '../fields.ts'
import type { FunctionParts } from '../index.ts'
import { FIELDS, FRESHDESK_MARK, PREPARE, RUN } from '../freshdesk.ts'
import { NO_FILES } from './no-files.ts'

const AT = '2027-03-30T10:00:00.123Z'
const OURS = attemptOf(1, AT)
const KIND: RecordKind = {
  kind: 'ticket', title: 'Ticket',
  fields: [
    { name: FRESHDESK_MARK, title: 'nexgile_attempt', type: 'text', isFixed: true }, { name: 'cf_contract', title: 'Contract', type: 'choice', choices: [{ value: 'Gold', title: 'Gold' }, { value: 'None', title: 'None' }] },
    { name: 'cf_printers', title: 'Printers', type: 'integer' }, { name: 'cf_visit', title: 'Visit', type: 'date' }, { name: 'cf_on_site', title: 'On site', type: 'boolean' },
  ],
}
/** An answer is a value, or a refusal of the system with its code. */
type Answer = Json | Error
const notThere = Object.assign(new Error('no such record'), { code: 'not_found' })
function parts(input: JsonObject, { answers = [], fields = KIND }: { answers?: Answer[]; fields?: RecordKind } = {}): FunctionParts & { asked: Array<AppRequest & { values?: JsonObject }>; notes: string[] } {
  const asked: Array<AppRequest & { values?: JsonObject }> = []
  const notes: string[] = []
  return {
    asked, notes, input, run: { attempt: OURS }, now: () => new Date(), own: [], ...NO_FILES, note: (text) => void notes.push(text), fields: async () => fields,
    ask: async (request, values) => {
      asked.push({ ...request, ...(values && { values }) })
      const value = answers[asked.length - 1]
      if (value === undefined) throw new Error(`nobody answers ${request.path}`)
      if (value instanceof Error) throw value
      return { status: 200, value, version: null, headerOf: () => null, file: null }
    },
  }
}
const made = async (name: string, input: JsonObject, more?: Parameters<typeof parts>[1]) => (await PREPARE[name]!(parts(input, more))) as JsonObject
const refused = async (work: () => unknown): Promise<string> => {
  try {
    return `taken: ${JSON.stringify(await work())}`
  } catch (error) {
    if (error instanceof BadInput) return error.message
    throw error
  }
}

describe('a question', () => {
  test.each<[JsonObject, string]>([
    [{ status: ['open'] }, 'status:2'],
    [{ status: ['open', 'closed', '7'], priority: 3 }, '(status:2 OR status:5 OR status:7) AND priority:3'],
    [{ kind: 'Feature Request', tag: ' a OR status:2) ' }, "type:'Feature Request' AND tag:'a OR status:2)'"],
    [{ assignee: '12', group: '34', changedSince: '2027-03-01', madeSince: '2027-02-28' }, "agent_id:12 AND group_id:34 AND updated_at:>'2027-03-01' AND created_at:>'2027-02-28'"],
  ])('%j', async (input, query) => {
    expect(await made('find-tickets', input)).toEqual({ query: `"${query}"` })
  })
  test.each<[string, string, JsonObject, string]>([
    ['nothing at all', 'find-tickets', {}, 'nothing here narrows the search'],
    ['empty texts', 'find-tickets', { status: [], kind: ' ', tag: '' }, 'nothing here narrows the search'],
    ['a quote', 'find-tickets', { tag: "x' OR status:2 OR tag:'y" }, 'a quote or a backslash'],
    ['a double quote', 'find-tickets', { kind: 'x"' }, 'a quote or a backslash'],
    ['a status that is a word', 'find-tickets', { status: ['constructor'] }, 'the number of a status'],
    ['a colleague who is a name', 'find-tickets', { assignee: '1 OR 2' }, '"assignee" has to be a number'],
    ['a day that is none', 'find-tickets', { changedSince: '2027-02-31x' }, 'has to be a day'],
    ['too much at once', 'find-tickets', { kind: 'x'.repeat(200), tag: 'y'.repeat(200), status: Array.from({ length: 10 }, () => '123456789') }, 'at most 512'],
    ['no customer', 'find-tickets-of-customer', { changedSince: AT }, 'Give a mail address'],
    ['a time that is none', 'find-tickets-of-customer', { mail: 'a@b.test', changedSince: 'yesterday' }, 'is no time'],
    ['no address', 'find-customers', { mail: ' ' }, 'Say what to look for'],
    ['a name without a letter', 'by-name', { name: ' * ' }, 'no letter and no digit'],
  ])('with %s is refused', async (_, name, input, says) => {
    expect(await refused(() => made(name, input))).toContain(says)
  })
  test('for a customer always has a time, because Freshdesk leaves out what is older than 30 days without a word', async () => {
    expect(await made('find-tickets-of-customer', { customer: '7' })).toEqual({ customer: 7, since: '2000-01-01T00:00:00Z' })
    expect(await made('find-tickets-of-customer', { mail: ' a@b.test ', changedSince: '2027-03-01T01:00:00.5+01:00' })).toEqual({ mail: 'a@b.test', since: '2027-03-01T00:00:00Z' })
  })
})

describe('a ticket', () => {
  const FIRST = { customer: 'kim@kunde.test', subject: 'x', text: 'Hi' }
  test('has the number of the attempt in the field of the company, and stays what somebody wrote', async () => {
    expect(await made('make-ticket', { ...FIRST, text: '<b>1 < 2</b> & "y"\r\nz', status: '6', priority: 4, group: '34', assignee: '12', more: { cf_contract: 'Gold', cf_printers: 2, cf_visit: '2027-04-01', cf_on_site: false } })).toEqual({
      customer: 'kim@kunde.test', html: '&lt;b&gt;1 &lt; 2&lt;/b&gt; &amp; "y"<br>z', status: 6, priority: 4, group: 34, assignee: 12,
      fields: { cf_contract: 'Gold', cf_printers: 2, cf_visit: '2027-04-01', cf_on_site: false, [FRESHDESK_MARK]: OURS },
    })
    // Freshdesk makes none without these two
    expect(await made('make-ticket', FIRST)).toMatchObject({ status: 2, priority: 1 })
  })
  test.each<[string, string, JsonObject, string]>([
    ['a customer who is no address', 'make-ticket', { ...FIRST, customer: 'Kim <kim@kunde.test>' }, 'no mail address'],
    ['a word that nobody fills in', 'make-ticket', { ...FIRST, text: 'Hallo {{ticket.requester.name}}' }, '"{{ticket.requester.name}}"'],
    ['the same in an answer', 'message', { ticket: '1', text: 'x {{ agent.name | capitalize }}' }, 'does not fill it in here'],
    ['an empty text', 'message', { ticket: '1', text: ' \n' }, 'The text is empty'],
    ['a choice that is none', 'make-ticket', { ...FIRST, more: { cf_contract: 'gold' } }, '"Gold", "None"'],
    ['our own number', 'change-ticket', { ticket: '1', more: { [FRESHDESK_MARK]: 'x' } }, 'may not write'],
    ['a status that is a word', 'change-ticket', { ticket: '1', status: 'done' }, 'the number of a status'],
    ['a group that is a name', 'change-ticket', { ticket: '1', group: 'Support' }, '"group" has to be a number'],
    ['nothing to change', 'change-ticket', { ticket: '1' }, 'Say what to change'],
  ])('with %s is refused before anything leaves', async (_, name, input, says) => {
    expect(await refused(() => made(name, input))).toContain(says)
  })
  test('braces that mean nothing to Freshdesk stay', async () => {
    expect(await made('message', { ticket: '1', text: 'body { color: red } {{x}} {{tickets}}' })).toEqual({ html: 'body { color: red } {{x}} {{tickets}}' })
  })
  test('is not made without the field for our number, and the words say who makes it', async () => {
    expect(await refused(() => made('make-ticket', FIRST, { fields: { ...KIND, fields: KIND.fields.slice(1) } }))).toMatch(/no ticket field "nexgile_attempt".*administrator/i)
  })
  test('a change of the usual fields asks for no list of the others, and null clears', async () => {
    const asks = { ...parts({ ticket: '1', kind: null, assignee: null, tags: [] }), fields: () => Promise.reject(new Error('nobody should ask')) }
    expect(await PREPARE['change-ticket']!(asks)).toEqual({ changes: { type: null, tags: [], responder_id: null } })
  })

  const found = async (name: string, input: JsonObject, answers: Answer[]) => ((await RUN[name]!(parts(input, { answers }))) as { found: Json[] }).found.length
  const ticket = (id: number, mark: string | null, at = '2027-03-30T10:00:01Z'): JsonObject => ({ id, created_at: at, custom_fields: { [FRESHDESK_MARK]: mark } })
  test('is found by our number: by the search, or by the list when the search does not know it yet', async () => {
    const known = parts({}, { answers: [{ total: 1, results: [ticket(1, OURS)] }] })
    expect(await RUN['made-ticket']!(known)).toMatchObject({ found: [{ id: 1 }] })
    expect(known.asked).toMatchObject([{ path: '/search/tickets', values: { query: `"${FRESHDESK_MARK}:'${OURS}'"` } }])
    const listed = parts({}, { answers: [{ total: 1, results: [ticket(9, 'another')] }, [ticket(3, null), ticket(2, OURS), ticket(1, 'another')]] })
    expect(await RUN['made-ticket']!(listed)).toMatchObject({ found: [{ id: 2 }] })
    // a minute before the attempt, because clocks differ
    expect(listed.asked[1]).toMatchObject({ path: '/tickets', query: { updated_since: '2027-03-30T09:59:00Z', order_by: 'created_at', order_type: 'desc', per_page: 100, page: 1 } })
    expect(await found('made-ticket', {}, [{ total: 0, results: [] }, []])).toBe(0)
  })
  test('is looked for no longer than there can be one, and when there are too many new ones nobody says that it is not there', async () => {
    const page = (at: string) => Array.from({ length: 100 }, (_, index) => ticket(index, null, at))
    const old = parts({}, { answers: [{ results: [] }, page('2027-03-30T09:00:00Z')] })
    expect(await RUN['made-ticket']!(old)).toEqual({ found: [] })
    expect(old.asked).toHaveLength(2)
    const busy = Array.from({ length: 10 }, () => page('2027-03-30T12:00:00Z'))
    expect(await refused(() => found('made-ticket', {}, [{ results: [] }, ...busy]))).toContain('nobody can say')
    // by then the search knows all that is older than an hour
    expect(await found('made-ticket', {}, [{ results: [] }, ...Array.from({ length: 10 }, () => page('2027-03-30T10:30:00Z'))])).toBe(0)
  })

  const stands = async (input: JsonObject, there: JsonObject) => (await found('changed-ticket', { ticket: '1', ...input }, [{ id: 1, ...there }])) === 1
  test('that stands as a change wants it was changed, however Freshdesk writes the values', async () => {
    const wants = { status: '4', priority: 1, tags: ['b', 'a'], group: '34', more: { cf_printers: 3, cf_visit: '2027-04-01', cf_contract: null } }
    const there: JsonObject = { status: 4, priority: 1, tags: ['a', 'b'], group_id: 34, custom_fields: { cf_printers: 3, cf_visit: '2027-04-01T00:00:00Z', cf_contract: null, cf_on_site: true } }
    expect(await stands(wants, there)).toBeTrue()
    for (const other of [{ status: 5 }, { tags: ['a'] }, { group_id: null }, { custom_fields: { ...(there.custom_fields as JsonObject), cf_printers: null } }, { custom_fields: { ...(there.custom_fields as JsonObject), cf_contract: 'Gold' } }] as JsonObject[]) expect(await stands(wants, { ...there, ...other })).toBeFalse()
    expect(await stands({ subject: '10' }, { subject: '1e1' })).toBeFalse()
  })
  test('that was deleted lies among the deleted ones or is gone, and one that failed to answer says nothing', async () => {
    expect(await found('deleted-ticket', { ticket: '1' }, [{ id: 1, deleted: true }])).toBe(1)
    expect(await found('deleted-ticket', { ticket: '1' }, [notThere])).toBe(1)
    expect(await found('deleted-ticket', { ticket: '1' }, [{ id: 1 }])).toBe(0)
    expect(await found('restored-ticket', { ticket: '1' }, [{ id: 1 }])).toBe(1)
    expect(await found('restored-ticket', { ticket: '1' }, [{ id: 1, deleted: true }])).toBe(0)
    await expect(found('deleted-ticket', { ticket: '1' }, [new Error('503')])).rejects.toThrow('503')
  })
})

describe('an answer and a note', () => {
  const message = (more: JsonObject = {}): JsonObject => ({ id: 1, body_text: 'Hello you', private: false, incoming: false, user_id: 5, created_at: '2027-03-30T10:00:01Z', ...more })
  const found = async (name: string, messages: JsonObject[], ...answers: Answer[]) => ((await RUN[name]!(parts({ ticket: '1', text: ' Hello\nyou ' }, { answers: [messages, ...answers] }))) as { found: Array<{ id: number }> }).found.map(({ id }) => id)
  test('are found by their text and their time, and never taken for each other', async () => {
    expect(await found('answered', [message({ id: 7 })])).toEqual([7])
    expect(await found('noted', [message({ id: 7, private: true })])).toEqual([7])
    for (const other of [{ private: true }, { incoming: true }, { created_at: '2027-03-30T09:58:59Z' }] as JsonObject[]) expect(await found('answered', [message(other)])).toEqual([])
  })
  test('with another text of the same account since then, nobody says that it is not there', async () => {
    expect(await refused(() => found('answered', [message({ body_text: 'Hello you. Your team' })], { id: 5 }))).toContain('Somebody has to look there')
    // a colleague wrote it
    expect(await found('answered', [message({ body_text: 'Hi', user_id: 6 })], { id: 5 })).toEqual([])
  })
  test('in a ticket with too many messages are not declared missing', async () => {
    const full = Array.from({ length: 100 }, () => message({ created_at: '2027-01-01T00:00:00Z' })) as unknown as Json
    expect(await refused(() => RUN.answered!(parts({ ticket: '1', text: 'x' }, { answers: Array.from({ length: 20 }, () => full) })))).toContain('too many messages')
  })
})

test('a customer and a company that were there before are none of ours', async () => {
  const at = (when: string, name = 'Vogel AG'): JsonObject => ({ id: 3, name, created_at: when })
  const customers = async (all: JsonObject[]) => ((await RUN['made-customer']!(parts({ mail: 'v@k.test' }, { answers: [all as never] }))) as { found: Json[] }).found.length
  expect([await customers([at('2027-03-30T10:00:01Z')]), await customers([at('2026-01-01T00:00:00Z')]), await customers([])]).toEqual([1, 0, 0])
  const companies = async (...answers: Answer[]) => ((await RUN['made-company']!(parts({ name: 'vogel  ag' }, { answers }))) as { found: Json[] }).found.length
  expect(await companies({ companies: [{ id: 2, name: 'Vogel AG Nord' }, { id: 3, name: 'Vogel AG' }] }, at('2027-03-30T10:00:01Z'))).toBe(1)
  expect(await companies({ companies: [{ id: 3, name: 'Vogel AG' }] }, at('2026-01-01T00:00:00Z'))).toBe(0)
  expect(await companies({ companies: [{ id: 2, name: 'Vogel AG Nord' }] })).toBe(0)
})

test('prepared answers are looked through folder by folder, and somebody hears when that is not all', async () => {
  const folder = (id: number, count = 1): JsonObject => ({ id, name: `F${id}`, responses_count: count })
  const answer = (title: string, content: string): JsonObject => ({ id: 1, title, content })
  const some = parts({ words: 'refund  DAYS' }, { answers: [[folder(1), folder(2, 0), folder(3)], [answer('Refund', 'in 14 days'), answer('Refund', 'soon')], [answer('Days', 'of a refund')]] })
  expect(await RUN['find-prepared-answers']!(some)).toMatchObject({ answers: [{ title: 'Refund', folder: 'F1' }, { title: 'Days', folder: 'F3' }] })
  expect(some.asked).toHaveLength(3)
  const many = parts({}, { answers: [Array.from({ length: 41 }, (_, index) => folder(index)), ...Array.from({ length: 40 }, () => [])] as Answer[] })
  await RUN['find-prepared-answers']!(many)
  expect(many.notes.join()).toContain('first 40 of 41')
})

describe('the fields of the company', () => {
  const field = (name: string, type: string, more: JsonObject = {}): JsonObject => ({ name, label: name.replace('cf_', ''), type, default: false, ...more })
  const read = async (all: JsonObject[]): Promise<RecordKind> => (await FIELDS.of('ticket', { ask: async () => ({ value: all as never, version: null }) } as never))!
  test('leave out what every ticket has, and have the names of their choices however these are written', async () => {
    const { fields } = await read([
      field('status', 'default_status', { default: true }), field('cf_a', 'custom_dropdown', { choices: ['x', 'y'], required_for_agents: true, description: 'Which' }), field('cf_b', 'custom_dropdown', { choices: [{ id: 1, label: 'X', value: 'x' }] }),
      field('cf_country', 'nested_field', { choices: { India: { Kerala: ['Kochin'], Goa: [] }, Chile: {} }, nested_ticket_fields: [{ name: 'cf_state', label: 'State' }, { name: 'cf_city', label: 'City' }] }),
      field('cf_list', 'nested_field', { choices: [{ usa: [{ texas: ['austin'] }] }], nested_ticket_fields: [{ name: 'cf_inner', label: 'Inner' }] }),
      field('cf_größe', 'custom_decimal'), field('cf_new', 'custom_of_tomorrow'), field(FRESHDESK_MARK, 'custom_text'), field('cf_fixed', 'custom_checkbox', { agents_can_edit: false }),
    ])
    expect(fields.map(({ name, type, choices }) => [name, type, choices?.map(({ value }) => value)])).toEqual([
      ['cf_a', 'choice', ['x', 'y']], ['cf_b', 'choice', ['x']], ['cf_country', 'choice', ['India', 'Chile']], ['cf_state', 'choice', ['Kerala', 'Goa']], ['cf_city', 'choice', ['Kochin']], ['cf_list', 'choice', ['usa']], ['cf_inner', 'choice', ['texas']],
      [expect.stringMatching(/^[a-zA-Z][\w-]*$/), 'decimal', undefined], ['cf_new', 'other', undefined], [FRESHDESK_MARK, 'text', undefined], ['cf_fixed', 'boolean', undefined],
    ] as never)
    expect(fields[0]).toMatchObject({ isNeeded: true, about: 'Which' })
    expect(fields.find(({ key }) => key === 'cf_größe')).toBeDefined()
    expect(fields.filter(({ isFixed }) => isFixed).map(({ name }) => name)).toEqual([FRESHDESK_MARK, 'cf_fixed'])
  })
  test('a list without the usual ones is no answer', async () => {
    await expect(read([])).rejects.toThrow()
    await expect(FIELDS.of('deal', {} as never)).rejects.toThrow('Freshdesk')
  })
})
