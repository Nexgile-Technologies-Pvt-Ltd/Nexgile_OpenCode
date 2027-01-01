/** What Intercom is asked: questions whose values stay values, in whose name something is said, the fields of a company, and how a change is found again. */
import { describe, expect, test } from 'bun:test'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppRequest } from '../../schema/index.ts'
import { attemptOf } from '../../testing/index.ts'
import type { RecordKind } from '../fields.ts'
import type { FunctionParts } from '../index.ts'
import { FIELDS, PREPARE, RUN } from '../intercom.ts'
import { NO_FILES } from './no-files.ts'

const AT = '2027-03-30T10:00:00.123Z'
const SECOND = Date.parse(AT.replace('.123', '')) / 1000
const HOUR = 3_600_000
const KIND: RecordKind = {
  kind: 'contact', title: 'Customer',
  fields: [{ name: 'Contract_level', key: 'Contract level', title: 'Contract level', type: 'choice', choices: [{ value: 'Gold', title: 'Gold' }] }, { name: 'last_visit', title: 'last_visit', type: 'date' }, { name: 'score', title: 'score', type: 'decimal', isFixed: true }],
}
type Answer = Json | Error
const notThere = Object.assign(new Error('no such record'), { code: 'not_found' })
/** `late`: so long after the call it is asked. */
function parts(input: JsonObject, { answers = [], fields = KIND, late = HOUR }: { answers?: Answer[]; fields?: RecordKind; late?: number } = {}): FunctionParts & { asked: Array<AppRequest & { values?: JsonObject }>; notes: string[] } {
  const asked: Array<AppRequest & { values?: JsonObject }> = []
  const notes: string[] = []
  return {
    asked, notes, input, run: { attempt: attemptOf(1, AT), since: '2027-03-30T10:00:00Z' }, now: () => new Date(Date.parse(AT) + late), own: [], ...NO_FILES, note: (text) => void notes.push(text), fields: async () => fields,
    ask: async (request, values) => {
      asked.push({ ...request, ...(values && { values }) })
      const value = answers[asked.length - 1]
      if (value === undefined) throw new Error(`nobody answers ${request.path}`)
      if (value instanceof Error) throw value
      return { status: 200, value, version: null, headerOf: () => null, file: null }
    },
  }
}
const ME = { type: 'admin', id: '7' }
const made = async (name: string, input: JsonObject, more?: Parameters<typeof parts>[1]) => (await PREPARE[name]!(parts(input, more))) as any
const ran = async (name: string, input: JsonObject, more?: Parameters<typeof parts>[1]) => (await RUN[name]!(parts(input, more))) as any
const refused = async (work: () => unknown): Promise<string> => {
  try {
    return `taken: ${JSON.stringify(await work())}`
  } catch (error) {
    if (error instanceof BadInput) return error.message
    throw error
  }
}

describe('a question', () => {
  const and = (...value: Array<[string, string, Json]>) => ({ query: { operator: 'AND', value: value.map(([field, operator, one]) => ({ field, operator, value: one })) } })
  test.each<[string, JsonObject, object]>([
    ['find-conversations', { state: 'open', words: 'Farben, "schön" Farben' }, and(['state', '=', 'open'], ['source.body', '=', 'Farben'], ['source.body', '=', 'schön'])],
    ['find-conversations', { customer: '5bc12e8a46bd47bca2fcdd5a', assignee: '12', team: '34', tag: '56' }, and(['tag_ids', '=', '56'], ['contact_ids', '=', '5bc12e8a46bd47bca2fcdd5a'], ['admin_assignee_id', '=', 12], ['team_assignee_id', '=', 34])],
    ['find-tickets', { type: '41', state: 'resolved', title: ' a" OR 1 ', changedSince: AT, madeSince: '2027-03-30T12:00:00+02:00' }, and(['ticket_type_id', '=', 41], ['state', '=', 'resolved'], ['title', '~', 'a" OR 1'], ['updated_at', '>', SECOND - 1], ['created_at', '>', SECOND - 1])],
    ['find-customers', { mail: ' a@b.test ', name: 'Kim', phone: '1', ourNumber: 'K 1' }, and(['email', '=', 'a@b.test'], ['name', '~', 'Kim'], ['phone', '=', '1'], ['external_id', '=', 'K 1'])],
    ['find-companies', { name: 'Vogel', ourNumber: 'v' }, and(['name', '~', 'Vogel'], ['company_id', '=', 'v'])],
    // ten minutes earlier, because the search may be behind
    ['made', {}, and(['created_at', '>', SECOND - 601])],
    ['changed', {}, and(['updated_at', '>', SECOND - 601])],
  ])('%s %j', async (name, input, query) => {
    expect(await made(name, input)).toEqual(query)
  })
  test.each<[string, string, JsonObject, string]>([
    ['nothing at all', 'find-conversations', {}, 'nothing here narrows the search'],
    ['empty texts', 'find-tickets', { type: ' ', title: '' }, 'nothing here narrows the search'],
    ['words without a letter', 'find-conversations', { words: ' ?! ' }, 'no letter and no digit'],
    ['too many words', 'find-conversations', { words: Array.from({ length: 16 }, (_, index) => `w${index}`).join(' ') }, 'at most 15 conditions'],
    ['a team that is a name', 'find-tickets', { team: 'Support' }, '"team" has to be a number'],
    ['a customer who is a way', 'find-tickets', { customer: '../me' }, '"customer" has to be a number'],
    ['a time that is none', 'find-tickets', { changedSince: 'yesterday' }, 'is no time'],
    ['nobody to look for', 'find-customers', {}, 'nothing here narrows the search'],
  ])('with %s is refused', async (_, name, input, says) => {
    expect(await refused(() => made(name, input))).toContain(says)
  })
})

describe('what is said', () => {
  const answered = (body: string, more: JsonObject = {}) => ({ conversation_parts: { conversation_parts: [{ id: '1', part_type: 'comment', body: 'old', created_at: 1, author: { type: 'admin', id: '7' } }, { id: '9', part_type: 'comment', body, created_at: SECOND, author: { type: 'admin', id: '7' }, ...more }] } }) as Json
  test('goes out as HTML in which every sign stays what it is, in the name of the token or of a colleague', async () => {
    const mine = parts({ conversation: '3', text: 'a & <b>\nc' }, { answers: [ME, answered('<p>a &amp; &lt;b&gt;<br>\nc</p>')] })
    expect(await RUN['answer-customer']!(mine)).toEqual({ message: '9' })
    expect(mine.asked.map(({ path }) => path)).toEqual(['/me', '/conversations/{conversation}/reply'])
    expect(mine.asked[1]).toMatchObject({ body: { message_type: 'comment', type: 'admin' }, values: { admin: '7', html: 'a &amp; &lt;b&gt;<br>c' } })
    const note = parts({ ticket: '3', text: 'x', colleague: '8' }, { answers: [{ id: '10', part_type: 'note' }] })
    expect(await RUN['write-note-to-ticket']!(note)).toEqual({ message: '10' })
    expect(note.asked[0]).toMatchObject({ path: '/tickets/{ticket}/reply', body: { message_type: 'note' }, values: { admin: '8' } })
  })
  test('does not leave when it is empty, has a gap that nobody fills, or nobody knows who says it', async () => {
    for (const [text, says] of [[' ', 'is empty'], ['Hi {{user.name|fallback:"there"}}', '{{user.name|fallback:"there"}}'], ['Hi {{ user.name }}', 'does not fill it in'], ['<attribute key="user.name"/>', '<attribute']] as const) expect(await refused(() => ran('answer-customer', { conversation: '3', text }))).toContain(says)
    // braces of a program are no gap
    expect(await ran('write-note', { conversation: '3', text: 'a {{ "x" }} b', colleague: '8' }, { answers: [answered('a {{ "x" }} b', { part_type: 'note' })] })).toEqual({ message: '9' })
    for (const me of [{}, { id: null }, { id: 7 }]) await expect(ran('answer-customer', { conversation: '3', text: 'x' }, { answers: [me as Json] })).rejects.toThrow(TypeError)
    expect(await refused(() => ran('answer-customer', { conversation: '3', text: 'x', colleague: 'Mia' }))).toContain('"colleague" has to be a number')
  })
  const said = (...all: Array<[id: string, admin: string, body: string | null, at?: number, kind?: string]>) =>
    ({ conversation_parts: { conversation_parts: all.map(([id, admin, body, at = SECOND, kind = 'comment']) => ({ id, part_type: kind, body, created_at: at, author: { type: admin === 'user' ? 'user' : 'admin', id: admin } })) } }) as Json
  test.each<[string, Json[], object | string]>([
    ['ours', [said(['1', '7', '<p>a &amp; b</p>'])], { found: [{ message: '1' }] }],
    ['twice', [said(['1', '7', 'a & b'], ['2', '8', '<p>a &amp;\n b</p>'])], { found: [{ message: '1' }, { message: '2' }] }],
    ['nothing', [said()], { found: [] }],
    ['what the customer wrote with the same words', [said(['1', 'user', 'a & b'])], { found: [] }],
    ['a note with the same words', [said(['1', '7', 'a & b', SECOND, 'note'])], { found: [] }],
    ['the same from an hour ago', [said(['1', '7', 'a & b', SECOND - 3600])], { found: [] }],
    ['something else of a colleague', [said(['1', '8', 'other']), ME], { found: [] }],
    ['something else of ours', [said(['1', '7', 'other']), ME], 'it is not the same text'],
    ['an event without a text', [said(['1', '7', null, SECOND, 'close'])], { found: [] }],
  ])('and looked for: %s', async (_, answers, wanted) => {
    const work = () => ran('answered', { conversation: '3', text: 'a & b' }, { answers })
    if (typeof wanted === 'string') expect(await refused(work)).toContain(wanted)
    else expect(await work()).toEqual(wanted)
  })
})

describe('the fields of a company', () => {
  test('go out under their names over there, a day as seconds, and what every record has under the names of Intercom', async () => {
    expect(await made('change-customer', { customer: '1', name: 'Kim', phone: null, owner: '9', language: 'de', more: { Contract_level: 'Gold', last_visit: '2027-03-30' } })).toEqual({
      changes: { name: 'Kim', phone: null, owner_id: '9', language_override: 'de', custom_attributes: { 'Contract level': 'Gold', last_visit: Date.parse('2027-03-30') / 1000 } },
    })
    expect(await made('make-customer', { mail: 'a@b.test' })).toEqual({ values: { role: 'user', email: 'a@b.test' } })
    for (const [more, says] of [[{ score: '1' }, 'score'], [{ Contract_level: 'Lead' }, 'Gold'], [{ nobody: 1 }, 'nobody']] as const) expect(await refused(() => made('change-customer', { customer: '1', more }))).toContain(says)
    expect(await refused(() => made('change-customer', { customer: '1' }))).toContain('Say what to change')
    expect(await refused(() => made('change-customer', { customer: '1', more: {} }))).toContain('Say what to change')
  })
  const attribute = (more: object) => ({ name: 'a', data_type: 'string', archived: false, custom: true, ...more })
  test('are read with their kinds: archived ones and those that every record has are left out', async () => {
    const all = [attribute({ name: 'name', custom: false }), attribute({ name: 'old', archived: true }), attribute({ name: 'Contract level', label: 'Contract', description: 'As signed', options: ['Gold', 'Silver'] }), attribute({ name: 'odd', data_type: 'geometry' }), attribute({ name: 'no', data_type: 'boolean', api_writable: false })]
    const asks = parts({}, { answers: [{ data: all } as unknown as Json] })
    expect((await FIELDS.of('contact', asks))!.fields).toEqual([
      { name: 'Contract_level', key: 'Contract level', title: 'Contract', type: 'choice', choices: [{ value: 'Gold', title: 'Gold' }, { value: 'Silver', title: 'Silver' }], about: 'As signed' },
      { name: 'odd', title: 'odd', type: 'other' }, { name: 'no', title: 'no', type: 'boolean', isFixed: true },
    ])
    expect(asks.asked).toMatchObject([{ path: '/data_attributes', values: { model: 'contact' } }])
    for (const kind of ['constructor', 'ticket', '99']) await expect(FIELDS.of(kind, parts({}, { answers: [{ data: [] }] }))).rejects.toThrow('Intercom')
  })
  const LIST = [{ id: 'u-1', name: 'Printer' }, { id: 'u-2', name: 'Scanner' }]
  const REPAIR = { id: '41', name: 'Repair', ticket_type_attributes: { data: [{ name: '_default_title_', data_type: 'string', default: true }, { name: 'Machine', data_type: 'list', input_options: { list_items: LIST }, required_to_create: true }, { name: 'Visit', data_type: 'datetime' }] } }
  test('a choice of a ticket goes out as its id, and comes back as its name, whichever of both Intercom gives', async () => {
    const fields = (await FIELDS.of('41', parts({}, { answers: [{ data: [REPAIR] } as unknown as Json] })))!
    expect(fields.fields.map(({ name, type, isNeeded }) => [name, type, isNeeded])).toEqual([['Machine', 'choice', true], ['Visit', 'date-time', undefined]])
    const types = { data: [REPAIR] } as unknown as Json
    expect(await made('make-ticket', { type: '41', title: 'x', customer: 'c1', team: '5', more: { Machine: 'Scanner', Visit: AT } }, { fields, answers: [types] })).toEqual({
      type: '41', at: SECOND, attributes: { _default_title_: 'x', Machine: 'u-2', Visit: SECOND }, contacts: [{ id: 'c1' }], to: { team_assignee_id: '5' },
    })
    for (const Machine of ['u-1', 'Printer']) expect(await ran('read-ticket', { ticket: '1', type: '41' }, { answers: [{ ticket_type: REPAIR, ticket_attributes: { Machine, Visit: 5 }, ticket_parts: { ticket_parts: [] } } as unknown as Json] })).toMatchObject({ ticket_attributes: { Machine: 'Printer', Visit: 5 }, messages: [] })
    for (const [more, says] of [[{ customer: 'c1', customerMail: 'a@b.test' }, 'Name the customer once'], [{ customerMail: 'Kim' }, 'no mail address']] as const) expect(await refused(() => made('make-ticket', { type: '41', title: 'x', ...more }, { fields }))).toContain(says)
    expect(await refused(() => made('change-ticket', { ticket: '1', type: '41', assignee: '1', team: '2' }, { fields }))).toContain('not both')
  })
})

describe('what was made is found again', () => {
  const ticket = (more: object = {}) => ({ id: '1', created_at: SECOND, ticket_attributes: { _default_title_: 'x <y>', _default_description_: 'a & b' }, contacts: { contacts: [] }, ...more })
  const looked = (tickets: object[], late?: number) => () => ran('made-ticket', { type: '41', title: 'x <y>', text: 'a & b' }, { answers: [{ tickets } as Json], ...(late !== undefined && { late }) })
  test('a ticket by its kind, its words and the second that we gave it', async () => {
    expect((await looked([ticket(), ticket({ created_at: SECOND + 1 }), ticket({ ticket_attributes: { _default_title_: 'z' } })])()).found).toHaveLength(1)
    // also when Intercom gives them back as HTML
    expect((await looked([ticket({ ticket_attributes: { _default_title_: 'x &lt;y&gt;', _default_description_: '<p>a &amp; b</p>' } })])()).found).toHaveLength(1)
  })
  test('but "not found" says nothing until the search can know it', async () => {
    expect(await refused(looked([], 60_000))).toContain('some minutes')
    expect(await looked([], 11 * 60_000)()).toEqual({ found: [] })
    expect((await looked([ticket()], 1_000)()).found).toHaveLength(1)
    expect(await refused(() => ran('made-customer', { mail: 'a@b.test' }, { late: 0, answers: [{ data: [] }] }))).toContain('some minutes')
    // a number of our own is looked up at once
    expect(await ran('made-customer', { mail: 'a@b.test', ourNumber: 'K' }, { late: 0, answers: [notThere] })).toEqual({ found: [] })
    expect(await ran('made-customer', { mail: 'a@b.test', ourNumber: 'K' }, { late: 0, answers: [{ id: 'c', created_at: SECOND - 7_200 }] })).toEqual({ found: [] })
  })
  test('what is deleted is gone, and what is still there soon after may be gone soon', async () => {
    expect(await ran('deleted-customer', { customer: 'c' }, { answers: [notThere] })).toEqual({ found: [{}] })
    expect(await refused(() => ran('deleted-customer', { customer: 'c' }, { late: 5_000, answers: [{ id: 'c' }] }))).toContain('still there')
    expect(await ran('deleted-customer', { customer: 'c' }, { answers: [{ id: 'c' }] })).toEqual({ found: [] })
    await expect(ran('deleted-customer', { customer: 'c' }, { answers: [new Error('down')] })).rejects.toThrow('down')
  })
  test('a customer of very many companies: nobody says "no" from a part of the list', async () => {
    const one = (has_more: boolean) => ({ companies: { data: [{ id: 'f1' }], has_more } }) as Json
    expect(await ran('belongs-to-company', { customer: 'c', company: 'f1' }, { answers: [one(true)] })).toEqual({ found: [{}] })
    expect(await ran('belongs-to-company', { customer: 'c', company: 'f2' }, { answers: [one(false)] })).toEqual({ found: [] })
    expect(await refused(() => ran('left-company', { customer: 'c', company: 'f2' }, { answers: [one(true)] }))).toContain('many companies')
  })
})

test('all prepared answers are read, page by page, and a page that comes again ends it', async () => {
  const macro = (id: string, name: string) => ({ id, name, body_text: `text ${id}` })
  const page = (data: object[], next?: string) => ({ data, pages: next ? { next: { starting_after: next } } : null }) as unknown as Json
  const asks = parts({ words: 'refund 2' }, { answers: [page([macro('1', 'Refund')], 'c1'), page([macro('2', 'Refund')], 'c2'), page([macro('3', 'x')])] })
  expect(((await RUN['find-prepared-answers']!(asks)) as any).answers.map(({ id }: any) => id)).toEqual(['2'])
  expect(asks.asked.map(({ values }) => values!.cursor)).toEqual([null, 'c1', 'c2'])
  expect((await ran('find-prepared-answers', {}, { answers: [page([macro('1', 'a')], 'c1'), page([macro('2', 'a')], 'c1')] })).answers).toHaveLength(2)
})
test('a search without an article is an empty list, and one with too many says so', async () => {
  expect(await ran('find-articles', { words: 'x' }, { answers: [{ data: [], total_count: 0 }] })).toEqual({ articles: [] })
  const asks = parts({ words: 'x' }, { answers: [{ data: { articles: [{ id: '1' }] }, total_count: 80 }] })
  expect(await RUN['find-articles']!(asks)).toEqual({ articles: [{ id: '1' }] })
  expect(asks.notes).toEqual(['Only the first 50 of 80 articles were read.'])
})
