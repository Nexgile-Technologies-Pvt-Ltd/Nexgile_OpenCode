/** What Zendesk is asked: a question that stays a question, numbers, fields of the company, and macros that do no more than somebody has allowed. */
import { describe, expect, test } from 'bun:test'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppRequest } from '../../schema/index.ts'
import type { RecordKind } from '../fields.ts'
import type { PrepareParts } from '../index.ts'
import { FIELDS, PREPARE } from '../zendesk.ts'

const TICKET: RecordKind = { kind: 'ticket', title: 'Ticket', fields: [{ name: 'field_1', key: '1', title: 'Printers', type: 'integer' }, { name: 'field_2', key: '2', title: 'Contract', type: 'choice', choices: [{ value: 'gold', title: 'Gold' }] }, { name: 'field_3', key: '3', title: 'Code', type: 'text', isFixed: true }] }

function parts(input: JsonObject, { answer, run = {} }: { answer?: Json; run?: PrepareParts['run'] } = {}): PrepareParts & { asked: AppRequest[] } {
  const asked: AppRequest[] = []
  return {
    asked, input, run, now: () => new Date(), settings: {}, isProgram: false, own: [], note: () => {}, me: async () => '1', fields: async () => TICKET,
    ask: async (request) => {
      asked.push(request)
      return { value: answer, headers: new Headers() } as never
    },
  }
}
const made = async (name: string, input: JsonObject, more?: Parameters<typeof parts>[1]) => PREPARE[name]!(parts(input, more))
const refused = async (name: string, input: JsonObject, more?: Parameters<typeof parts>[1]): Promise<string> => {
  try {
    return `taken: ${JSON.stringify(await made(name, input, more))}`
  } catch (error) {
    if (error instanceof BadInput) return error.message
    throw error
  }
}

describe('a question', () => {
  test.each<[string, JsonObject, string]>([
    ['words', { words: 'late order' }, '"late" "order"'],
    ['words that would be operators', { words: '-refund status:closed OR created>2020 *' }, '"-refund" "status:closed" "OR" "created>2020" "*"'],
    ['quotes', { words: '"a" b"c "" d' }, '"a" "b" "c" "d"'],
    ['a line break and a tab', { words: 'a\n\tb' }, '"a" "b"'],
    ['other letters', { words: 'Größe 数量 🔥' }, '"Größe" "数量" "🔥"'],
    ['a company with an operator in its name', { organisation: 'Miller" status:solved "' }, 'organization:"Miller  status:solved"'],
    ['a tag', { tag: 'vip*' }, 'tags:"vip*"'],
    ['one of some statuses', { status: ['open', 'hold'] }, 'status:open status:hold'],
    ['times', { changedSince: '2027-03-01T00:00:00Z', madeSince: '2027-02-01T00:00:00+01:00' }, 'updated>=2027-03-01T00:00:00Z created>=2027-02-01T00:00:00+01:00'],
    ['an address', { customer: "o'neill+x@kunde.test", assignee: 'mia@acme.test' }, "requester:o'neill+x@kunde.test assignee:mia@acme.test"],
    ['nothing in some of the fields', { words: '  ', tag: '', customer: '', status: [], priority: 'low' }, 'priority:low'],
  ])('with %s', async (_, input, query) => {
    expect(await made('question', input)).toEqual({ query })
  })

  test('an address that is more than an address is refused, and nobody hears it again', async () => {
    for (const customer of ['a@b.test status:solved', 'a@b.test*', '*', 'a"@b.test', 'none', '@', 'a@', 'a@b@c', 'x:y@b.test', '(a@b.test)', 'a@b.test,c@d.test', 'a@b.test\nstatus:new']) {
      for (const [name, input] of [['question', { customer }], ['question', { assignee: customer }], ['person', { mail: customer }], ['new-ticket', { customer }]] as const) expect(await refused(name, input)).toBe('This is no mail address that Zendesk could look for.')
    }
  })
  test('one that narrows nothing is refused, for it would give every ticket', async () => {
    for (const input of [{}, { words: '' }, { words: ' " " ' }, { status: [] }] as JsonObject[]) expect(await refused('question', input)).toBe('Say what to look for: nothing here narrows the search.')
    for (const input of [{}, { name: '""' }, { mail: ' ' }] as JsonObject[]) expect(await refused('person', input)).toBe('Give a mail address or a name.')
  })
  test('50 words fit, and one more does not', async () => {
    const words = (count: number) => Array.from({ length: count }, (__, index) => `w${index}`).join(' ')
    expect(((await made('question', { words: words(50) })).query as string).split(' ')).toHaveLength(50)
    expect(await refused('question', { words: words(51) })).toBe('Zendesk looks for at most 50 words at once.')
  })
  test('about a person: the address, the name, or both', async () => {
    expect(await made('person', { mail: 'kim@kunde.test', name: 'Kim role:admin' })).toEqual({ query: 'email:kim@kunde.test name:"Kim role:admin"' })
  })
})

describe('a ticket', () => {
  test('its first message is public, except when it is a note', async () => {
    expect(await made('new-ticket', {})).toEqual({ isPublic: true })
    expect(await made('new-ticket', { isNote: false })).toEqual({ isPublic: true })
    expect(await made('new-ticket', { isNote: true, customer: 'kim@kunde.test', customerName: 'Kim', group: '7', assignee: '8' })).toEqual({ isPublic: false, requester: { email: 'kim@kunde.test', name: 'Kim' }, group: 7, assignee: 8 })
  })
  test('a name without an address is refused, for the ticket would belong to whoever has signed in', async () => {
    expect(await refused('new-ticket', { customerName: 'Kim' })).toBe('A name alone names no customer. Give the mail address too.')
  })
  test('a number has digits only', async () => {
    for (const group of ['7a', '-7', '1.5', ' 7', '1e3', '9'.repeat(16), '', '７']) expect(await refused('changed-ticket', { ticket: '1', group })).toBe('"group" has to be a number of Zendesk, with digits only.')
  })
  test('the fields of the company, by their numbers, and held against what they are', async () => {
    expect(await made('new-ticket', { more: { field_1: 12, field_2: 'gold' } })).toEqual({ isPublic: true, fields: [{ id: 1, value: 12 }, { id: 2, value: 'gold' }] })
    expect(await made('changed-ticket', { ticket: '1', more: { field_2: null } })).toEqual({ fields: [{ id: 2, value: null }] })
    expect(await refused('changed-ticket', { ticket: '1', more: { field_2: 'silver' } })).toContain('has to be one of "gold"')
    expect(await refused('changed-ticket', { ticket: '1', more: { field_9: 'x' } })).toContain('has no field "field_9"')
    expect(await refused('new-ticket', { more: { field_3: 'x' } })).toContain('may not write')
  })
  test('a change that changes nothing is refused', async () => {
    for (const input of [{ ticket: '1' }, { ticket: '1', more: {} }] as JsonObject[]) expect(await refused('changed-ticket', input)).toContain('Say what to change')
    // no tags are a change: they take the old ones away
    expect(await made('changed-ticket', { ticket: '1', tags: [] })).toEqual({})
  })
  test('with the time of what was read, Zendesk is asked to refuse when somebody was faster', async () => {
    expect(await made('safe', {}, { run: { version: '2027-03-30T10:38:52Z' } })).toEqual({ isSafe: true })
    for (const version of [null, undefined]) expect(await made('safe', {}, { run: { version } })).toEqual({})
    expect(await made('changed-ticket', { ticket: '1', status: 'open' }, { run: { version: 'x' } })).toEqual({ isSafe: true })
  })
})

describe('a macro', () => {
  const does = (ticket: JsonObject) => ({ answer: { result: { ticket: { id: 1, url: 'https://acme.zendesk.com/api/v2/tickets/1.json', ...ticket } } } })
  const input = { ticket: '1', macro: '25' }

  test('for colleagues only never writes to the customer, also when it was changed after somebody had allowed it', async () => {
    // without a word about it, a comment is public over there
    for (const comment of [{ body: 'Hello', public: true }, { body: 'Hello' }, { body: 'Hello', public: null }] as JsonObject[]) expect(await refused('macro-inside', input, does({ status: 'open', comment }))).toBe('This macro writes to the customer. Use "answer-with-macro" for it, or another macro.')
    expect(await made('macro-inside', input, does({ status: 'open', comment: { body: 'For us', public: false, scoped_body: [['channel:all', 'For us']] } }))).toEqual({ status: 'open', comment: { body: 'For us', public: false } })
    expect(await made('macro-inside', input, does({ status: 'open', comment: { body: ' ', public: true } }))).toEqual({ status: 'open' })
  })
  test('that is to write to the customer is refused when it does not', async () => {
    for (const ticket of [{ status: 'open' }, { comment: { body: 'For us', public: false } }, { comment: { body: '', public: true } }] as JsonObject[]) expect(await refused('macro-answer', input, does(ticket))).toBe('This macro writes nothing to the customer. Use "use-macro" for it, or another macro.')
    expect(await made('macro-answer', input, { ...does({ comment: { body: 'Hello', public: true }, fields: [{ id: 1, value: 'x' }] }), run: { version: 'v' } })).toEqual({ comment: { body: 'Hello', public: true }, custom_fields: [{ id: 1, value: 'x' }], isSafe: true })
  })
  test('with something that nobody here knows is refused whole, and not done by half', async () => {
    expect(await refused('macro-inside', input, does({ status: 'open', followers: [{ user_id: 7 }], side_conversation: {} }))).toBe('This macro also changes "followers", "side_conversation", which cannot be done from here. Somebody has to use it in Zendesk.')
  })
  test('that changes nothing, or of which Zendesk says nothing, is refused', async () => {
    expect(await refused('macro-inside', input, does({}))).toBe('This macro changes nothing in this ticket.')
    for (const answer of [undefined, null, {}, { result: null }, { result: { ticket: null } }] as Json[]) expect(await refused('macro-inside', input, { answer })).toBe('Zendesk does not say what this macro does.')
  })
  test('is asked about for this ticket', async () => {
    const one = parts(input, does({ status: 'open' }))
    await PREPARE['macro-inside']!(one)
    expect(one.asked).toEqual([{ method: 'GET', path: '/tickets/{ticket}/macros/{macro}/apply' }])
  })
})

test('what is new is asked from a time that the export takes: more than a minute ago', async () => {
  const at = async (since: string, until: string) => (await made('since', {}, { run: { since, until } })).start
  expect(await at('2027-03-30T10:00:00Z', '2027-03-30T10:05:00Z')).toBe(Date.parse('2027-03-30T10:00:00Z') / 1_000)
  expect(await at('2027-03-30T10:04:30Z', '2027-03-30T10:05:00Z')).toBe(Date.parse('2027-03-30T10:03:58Z') / 1_000)
})

describe('the fields of a ticket', () => {
  const page = (from: number, count: number, after: string | null) => ({ ticket_fields: Array.from({ length: count }, (_, index) => ({ id: from + index, type: 'text', title: `Field ${from + index}`, active: true })), meta: { has_more: after !== null, after_cursor: after } })
  const reading = (answers: Json[]) => {
    const asked: Array<AppRequest['query']> = []
    return { asked, kind: FIELDS.of('ticket', { ask: async ({ query }: AppRequest) => (asked.push(query), { value: answers[asked.length - 1] }) } as never) }
  }

  test('come from all pages, and what every ticket has is none of them', async () => {
    const { asked, kind } = reading([page(1, 100, 'c1'), { ticket_fields: [{ id: 200, type: 'status', title: 'Status', active: true }, { id: 201, type: 'custom_status', title: 'Status', active: true }, { id: 202, type: 'text', title: 'Off', active: false }, { id: 203, type: 'lookup', title: 'Order', active: true }, { id: 204, type: 'partialcreditcard', title: 'Card', active: true }], meta: { has_more: false, after_cursor: 'c2' } }])
    const { fields } = (await kind)!
    expect(asked).toEqual([{ 'page[size]': 100 }, { 'page[size]': 100, 'page[after]': 'c1' }])
    expect(fields).toHaveLength(102)
    expect(fields.slice(-2)).toEqual([{ name: 'field_203', key: '203', title: 'Order', type: 'record' }, { name: 'field_204', key: '204', title: 'Card', type: 'other' }])
  })
  test('another kind is not there', async () => {
    await expect(FIELDS.of('user', {} as never)).rejects.toThrow('Zendesk has no kind of record "user"')
  })
})
