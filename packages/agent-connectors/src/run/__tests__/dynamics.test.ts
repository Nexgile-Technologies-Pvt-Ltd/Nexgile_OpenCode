/** What Dynamics 365 is asked: a question in which every value stays a value, whatever somebody writes, how a change is found again, and what its description of a table says. */
import { describe, expect, test } from 'bun:test'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { attemptOf } from '../../testing/index.ts'
import { FIELDS, PREPARE, quoted, RUN } from '../dynamics.ts'
import type { RecordField, RecordKind } from '../fields.ts'
import type { FunctionParts } from '../index.ts'
import { NO_FILES } from './no-files.ts'

const AT = '2027-03-30T10:00:00.123Z'
const [ID, KIM, FIRM] = ['3f2504e0-4f89-51d3-9a0c-0305e82c3301', '3f2504e0-4f89-51d3-9a0c-0305e82c3302', '3f2504e0-4f89-51d3-9a0c-0305e82c3303']
const kind = (set: string, number: string, called: string, page: string, ...all: Array<[string, RecordField['type'], Partial<RecordField>?]>): RecordKind => ({
  kind: set, title: page, number, called, page, fields: [[number, 'other'], ...all].map(([name, type, more]: any) => ({ name, title: name, type, ...more })),
})
const TIMES: Array<[string, RecordField['type'], Partial<RecordField>?]> = [['createdon', 'date-time', { isFixed: true }], ['modifiedon', 'date-time', { isFixed: true }]]
const KINDS: Record<string, RecordKind> = {
  incidents: kind('incidents', 'incidentid', 'title', 'incident', ['title', 'text'], ['description', 'text'], ['statecode', 'choice', { choices: [{ value: '0', title: 'Active' }, { value: '1', title: 'Resolved' }] }],
    ['statuscode', 'choice', { choices: [{ value: '1', title: 'In Progress', goesWith: '0' }, { value: '5', title: 'Solved', goesWith: '1' }] }], ['customerid', 'record', { to: [{ kind: 'accounts', key: 'customerid_account', says: 'account' }, { kind: 'contacts', key: 'customerid_contact', says: 'contact' }] }],
    ['new_refund', 'decimal'], ['new_parts', 'choices', { choices: [{ value: '7', title: 'Lamp' }, { value: '8', title: 'Cable' }] }], ['new_day', 'date'], ['new_visit', 'date-time'], ['new_level', 'choice', { choices: [{ value: '1', title: 'Gold' }, { value: '2', title: 'gold ' }] }],
    ['new_levelname', 'text', { wordsOf: 'new_level' }], ...TIMES),
  contacts: kind('contacts', 'contactid', 'fullname', 'contact', ['fullname', 'text'], ['emailaddress1', 'text'], ...TIMES),
  accounts: kind('accounts', 'accountid', 'name', 'account', ['name', 'text'], ['emailaddress1', 'text'], ...TIMES),
}
type Given = { answers?: Array<Json | { status: number; body?: Json }>; own?: string[] }
type Asked = { method: string; path: string; values: JsonObject }
function parts(input: JsonObject, { answers = [], own = [] }: Given = {}): FunctionParts & { asked: Asked[]; notes: string[] } {
  const asked: Asked[] = []
  const notes: string[] = []
  return {
    asked, notes, input, own, run: { key: 'run-1/a', uuid: ID, uuid4: ID, attempt: attemptOf(1, AT), since: '2027-03-30T10:00:00Z' }, now: () => new Date(AT), ...NO_FILES, note: (text) => void notes.push(text),
    fields: async (set) => KINDS[set] ?? (() => { throw new BadInput(`no ${set}`) })(),
    ask: async ({ method, path }, values = {}) => {
      asked.push({ method, path, values: values as JsonObject })
      const given = answers[asked.length - 1] as { status?: number; body?: Json } | undefined
      if (given === undefined) throw new Error(`nobody answers ${path}`)
      const isWhole = typeof given === 'object' && given !== null && typeof given.status === 'number'
      return { status: isWhole ? given.status! : 200, value: isWhole ? given.body : (given as Json), version: null, headerOf: () => null, file: null }
    },
  }
}
const rows = (...value: JsonObject[]): Json => ({ value })
const askedFor = async (input: JsonObject): Promise<JsonObject> => { const mine = parts(input, { answers: [rows()] }); await RUN['find-case']!(mine); return mine.asked[0]!.values }
const filterOf = async (input: JsonObject): Promise<string> => String((await askedFor(input)).filter)
const where = (field: string, is: string, value?: string): JsonObject => ({ conditions: [{ field, is, ...(value !== undefined && { value }) }] })

/** The texts of a question, read as OData reads them, and what stands between them. */
function read(question: string): { texts: string[]; rest: string } {
  const texts: string[] = []
  const rest = question.replace(/'((?:[^']|'')*)'/g, (_, text: string) => (texts.push(text.replaceAll("''", "'")), '?'))
  if (rest.includes("'")) throw new Error('a text without an end')
  return { texts, rest }
}

describe('a question', () => {
  test('is the same but for its texts, whatever somebody writes', async () => {
    const signs = ["'", '"', '\\', '%', '_', '[', ']', '^', '\n', '\r', '\t', '\u0000', '\u2028', 'ä', '🙂', ' or ', ')', '&', '#', '+', 'a']
    let seed = 7
    const next = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most
    const both = (one: string, two: string) => filterOf({ conditions: [{ field: 'title', is: 'same', value: one }, { field: 'title', is: 'contains', value: two }] })
    const { rest } = read(await both('a', 'b'))
    for (let round = 0; round < 2_000; round++) {
      const made = () => Array.from({ length: 1 + next(8) }, () => signs[next(signs.length)]).join('')
      const [one, two] = [made(), made()]
      const question = await both(one, two)
      const { texts, rest: between } = read(question)
      expect(between).toBe(rest)
      expect(question).not.toMatch(/[\p{Cc}]/u)
      expect(texts[0]).toBe(one.replace(/\p{Cc}/gu, ' '))
      // read as a pattern, it stands for itself alone
      expect(texts[1]!.replace(/\[([[%_])\]/g, '$1')).toBe(two.replace(/\p{Cc}/gu, ' '))
      expect(texts[1]!.replace(/\[[[%_]\]/g, '')).not.toMatch(/[[%_]/)
    }
  })
  test('has each quote twice, and in a search the signs that mean others within brackets', async () => {
    expect(quoted("O'Neill\n")).toBe("'O''Neill '")
    expect(await filterOf({ words: "100% a_b'c [1]" })).toBe("contains(title,'100[%]') and contains(title,'a[_]b''c') and contains(title,'[[]1]')")
  })
  test('has each kind of value in its own form', async () => {
    const wants: Array<[JsonObject, string]> = [
      [where('new_refund', 'at_least', '12.50'), 'new_refund ge 12.50'], [where('new_day', 'less', '2027-03-31'), 'new_day lt 2027-03-31'], [where('new_visit', 'more', '2027-03-31T10:00:00+02:00'), 'new_visit gt 2027-03-31T08:00:00Z'],
      [where('new_parts', 'same', 'lamp'), 'Microsoft.Dynamics.CRM.ContainValues(PropertyName=\'new_parts\',PropertyValues=["7"])'], [where('customerid', 'same', `accounts/${FIRM}`), `_customerid_value eq ${FIRM}`], [where('customerid', 'empty'), '_customerid_value eq null'],
      [where('statuscode', 'other', 'Solved'), '(statuscode ne 5 or statuscode eq null)'], [{ customer: KIM }, `_customerid_value eq ${KIM}`], [{ company: FIRM.toUpperCase() }, `_customerid_value eq ${FIRM}`],
    ]
    for (const [input, filter] of wants) expect(await filterOf(input)).toBe(filter)
    // two choices with the same words, and a customer who can be of two kinds
    for (const [input, says] of [[where('new_level', 'same', 'gold'), 'Give its number: 1 (Gold), 2 (gold )'], [where('customerid', 'same', KIM), '"accounts/<number>", "contacts/<number>"']] as const) await expect(askedFor(input)).rejects.toThrow(says)
  })
  test('names only columns that are there for the account, and says which are not', async () => {
    const mine = parts({ words: 'x' }, { own: ['new_refund', 'new_levelname', 'new_nope'], answers: [rows()] })
    await RUN['find-case']!(mine)
    expect(mine.asked[0]!.values).toEqual({
      set: 'incidents', filter: "contains(title,'x')", order: 'createdon desc,incidentid asc', expand: 'customerid_contact($select=contactid,emailaddress1),customerid_account($select=accountid,emailaddress1)',
      select: 'incidentid,title,description,statecode,statuscode,createdon,modifiedon,_customerid_value,new_refund,new_level',
    })
    expect(mine.notes.join()).toContain('"priority"')
    expect(mine.notes.join()).toContain('This does not mean that they are empty.')
  })
  test('for what is new begins two minutes earlier, and says how the kind is called', async () => {
    const asks = (name: string, input: JsonObject) => PREPARE[name]!(parts(input))
    expect(await asks('case-made', {})).toMatchObject({ filter: 'createdon ge 2027-03-30T09:58:00Z', order: 'createdon asc', number: 'incidentid', called: 'title', page: 'incident' })
    expect(await asks('case-changed', { status: 'solved' })).toMatchObject({ filter: 'modifiedon ge 2027-03-30T09:58:00Z and statuscode eq 5', order: 'modifiedon asc' })
    expect(await asks('record-made', { object: 'contacts' })).toMatchObject({ number: 'contactid', called: 'fullname', page: 'contact' })
    expect(await asks('mail-came', {})).toMatchObject({ filter: expect.stringContaining('createdon ge 2027-03-30T09:58:00Z') })
  })
})

describe('what is made', () => {
  test('has our number, is made only when it is not there, and is the same one the second time', async () => {
    const input = { subject: 'Hot', customer: KIM }
    const first = parts(input, { answers: [{ incidentid: ID }] })
    expect(await RUN['make-case']!(first)).toEqual({ incidentid: ID })
    expect(first.asked).toEqual([{ method: 'PATCH', path: '/{set}({id})', values: expect.objectContaining({ set: 'incidents', id: ID, values: { title: 'Hot', 'customerid_contact@odata.bind': `/contacts(${KIM})` } }) }])
    expect(await RUN['make-case']!(parts(input, { answers: [{ status: 412, body: { error: { code: '0x80060892' } } }] }))).toEqual({ incidentid: ID })
    await expect(RUN['make-case']!(parts(input, { answers: [{ status: 412, body: { error: { code: '0x80040333' } } }] }))).rejects.toThrow('looks the same')
  })
  test('has a status with its state, and a new case is open', async () => {
    const first = parts({ subject: 'Hot', customer: KIM, status: 'in progress' }, { answers: [{ incidentid: ID }] })
    await RUN['make-case']!(first)
    expect(first.asked[0]!.values.values).toMatchObject({ statuscode: 1, statecode: 0 })
    await expect(RUN['make-case']!(parts({ subject: 'Hot', customer: KIM, status: 'solved' }))).rejects.toThrow('an action of its own')
    await expect(PREPARE['change-case']!(parts({ case: ID, status: '5' }))).rejects.toThrow('"resolve-case" does that')
  })
})

describe('a change is found again', () => {
  const found = async (name: string, input: JsonObject, there: Json | { status: number; body?: Json }) => ((await RUN[name]!(parts(input, { answers: [there] }))) as { found: Json[] }).found
  test('when the record stands as it was wanted, in any of its spellings', async () => {
    const wants: Array<[JsonObject, JsonObject, boolean]> = [
      [{ _customerid_value: KIM }, { customer: KIM.toUpperCase() }, true], [{ _customerid_value: FIRM }, { customer: KIM }, false], [{ new_refund: 12.5 }, { more: { new_refund: '12.50' } }, true], [{ new_refund: 12.6 }, { more: { new_refund: '12.50' } }, false],
      [{ new_parts: '8,7' }, { more: { new_parts: ['Lamp', 'Cable'] } }, true], [{ new_parts: '7' }, { more: { new_parts: ['Lamp', 'Cable'] } }, false], [{ title: null }, { subject: null }, true], [{ title: 'old' }, { subject: 'new' }, false],
      [{ description: 'a\r\nb' }, { text: 'a\nb' }, true], [{ new_day: '2027-03-31' }, { more: { new_day: '2027-03-31' } }, true], [{ new_visit: '2027-03-31T08:00:00Z' }, { more: { new_visit: '2027-03-31T10:00:00+02:00' } }, true], [{ new_visit: null }, { more: { new_visit: '2027-03-31T10:00:00+02:00' } }, false],
    ]
    for (const [there, more, is] of wants) expect([JSON.stringify([there, more]), await found('changed-case', { case: ID, ...more }, there)]).toEqual([JSON.stringify([there, more]), is ? [{ id: ID }] : []])
    // an answer without the field says nothing
    await expect(found('changed-case', { case: ID, subject: 'new' }, {})).rejects.toThrow(TypeError)
  })
  test('a deletion when the record is away, and a closed one by its state', async () => {
    expect([await found('deleted-case', { case: ID }, { status: 404 }), await found('deleted-case', { case: ID }, { incidentid: ID })]).toEqual([[{}], []])
    expect([await found('case-resolved', { case: ID }, { statecode: 1 }), await found('case-resolved', { case: ID }, { statecode: 0 })]).toEqual([[{ id: ID }], []])
    for (const [isWon, statecode, times] of [[true, 1, 1], [true, 2, 0], [false, 2, 1], [false, 1, 0], [true, 0, 0]] as const) expect(await found('opportunity-closed', { opportunity: ID, isWon }, { statecode })).toHaveLength(times)
  })
})

test('a list is asked until its last page, by the addresses that Dynamics names', async () => {
  const mine = parts({ words: 'x' }, { answers: [{ value: [{ incidentid: ID }], '@odata.nextLink': 'https://x.crm4.dynamics.com/api/data/v9.2/incidents?$skiptoken=1' }, rows({ incidentid: KIM })] })
  expect(((await RUN['find-case']!({ ...mine, limit: 5 })) as { records: JsonObject[] }).records.map(({ incidentid }) => incidentid)).toEqual([ID, KIM])
  expect(mine.asked).toHaveLength(2)
  await expect(RUN['find-case']!(parts({ words: 'x' }, { answers: [{ values: [] }] }))).rejects.toThrow(TypeError)
})

test('a note that would be shown to customers is refused', async () => {
  for (const text of ['Hello *WEB*', '*web* Hello', 'a *Public* b']) {
    const mine = parts({ record: ID, text })
    await expect(RUN['write-note']!(mine)).rejects.toThrow(BadInput)
    expect(mine.asked).toEqual([])
  }
})

test('a number is a number, and a table a name, before anything is asked', async () => {
  for (const wrong of ['', '1', `${ID}/x`, `../${ID}`, `{${ID}}`, null, 7]) {
    const mine = parts({ case: wrong as Json })
    await expect(RUN['read-case']!(mine)).rejects.toThrow('has to be the number of a record')
    expect(mine.asked).toEqual([])
  }
  for (const object of ['incidents(', 'a/b', '', '1x', "x'", 'a?b', '$metadata']) await expect(RUN['find-record']!(parts({ object }))).rejects.toThrow('has to be the name of a table')
  for (const file of [ID, `file/${ID}`, `note/${ID}/x`, 'note/1']) await expect(RUN['read-file']!(parts({ file }))).rejects.toThrow(BadInput)
})

describe('the description of a table', () => {
  const words = (Label: string) => ({ UserLocalizedLabel: { Label }, LocalizedLabels: [] })
  const of = (LogicalName: string, type: string, more: JsonObject = {}): JsonObject => ({
    LogicalName, MetadataId: `id-${LogicalName}`, AttributeOf: null, AttributeTypeName: { Value: `${type}Type` }, DisplayName: words(`T ${LogicalName}`), Description: { UserLocalizedLabel: null }, IsSecured: false, IsValidForRead: true, IsValidForCreate: true, IsValidForUpdate: true,
    RequiredLevel: { Value: 'None' }, ...more,
  })
  const options = (...all: Array<[number, string, number?]>) => ({ OptionSet: { Options: all.map(([Value, label, State]) => ({ Value, Label: words(label), ...(State !== undefined && { State }) })) } })
  const table = (...Attributes: JsonObject[]): Json => ({ EntityMetadata: [{ LogicalName: 'new_machine', EntitySetName: 'new_machines', PrimaryIdAttribute: 'new_machineid', PrimaryNameAttribute: 'new_name', DisplayName: words('Machine'), DisplayCollectionName: words('Machines'), Attributes, ManyToOneRelationships: [] }] })
  test('gives each column its kind, its length, its choices and whether somebody can write it', async () => {
    const mine = parts({}, { answers: [table(
      of('new_machineid', 'Uniqueidentifier', { IsValidForUpdate: false }), of('new_name', 'String', { MaxLength: 80, RequiredLevel: { Value: 'ApplicationRequired' } }), of('new_text', 'Memo', { MaxLength: 2_000 }), of('new_count', 'Integer'), of('new_price', 'Money'), of('new_ok', 'Boolean'),
      of('new_day', 'DateTime', { Format: 'DateOnly', DateTimeBehavior: { Value: 'DateOnly' } }), of('new_at', 'DateTime', { Format: 'DateAndTime', DateTimeBehavior: { Value: 'UserLocal' } }), of('statuscode', 'Status', options([1, 'In use', 0], [2, 'Sold', 1])), of('new_parts', 'MultiSelectPicklist', options([7, 'Lamp'])),
      of('new_old', 'String', { IsValidForRead: false }), of('createdon', 'DateTime', { Format: 'DateAndTime', IsValidForCreate: false, IsValidForUpdate: false }),
    )] })
    const found = (await FIELDS.of('new_machines', mine))!
    expect(found).toMatchObject({ kind: 'new_machines', title: 'Machine', number: 'new_machineid', called: 'new_name', page: 'new_machine' })
    const byName = Object.fromEntries(found.fields.map(({ name, title: _, ...field }) => [name, field]))
    expect(byName).toMatchObject({
      new_name: { type: 'text', most: 80, isNeeded: true }, new_text: { type: 'text', most: 2_000 }, new_count: { type: 'integer' }, new_price: { type: 'decimal' }, new_ok: { type: 'boolean' }, new_day: { type: 'date' }, new_at: { type: 'date-time' },
      statuscode: { type: 'choice', choices: [{ value: '1', title: 'In use', goesWith: '0' }, { value: '2', title: 'Sold', goesWith: '1' }] }, new_parts: { type: 'choices', choices: [{ value: '7', title: 'Lamp' }] }, createdon: { type: 'date-time', isFixed: true },
    })
    expect(byName).not.toHaveProperty('new_old')
  })
  test('of nothing, or with a name that is none, is a refusal', async () => {
    await expect(FIELDS.of('new_nothing', parts({}, { answers: [{ EntityMetadata: [] }] }))).rejects.toThrow(BadInput)
    for (const set of ['../x', 'a b', '', '1x', "x'"]) {
      const mine = parts({})
      await expect(FIELDS.of(set, mine)).rejects.toThrow(BadInput)
      expect(mine.asked).toEqual([])
    }
  })
})
