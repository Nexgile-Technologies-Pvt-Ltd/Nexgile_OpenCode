/**
 * Dynamics 365 over the Web API of Dataverse: a question to a table, a row as the company has made it, the mails, notes and files of a case, and
 * the tables that there are.
 *
 * - A question: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/query/filter-rows
 * - The columns: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/query-schema-definitions
 * - A row with a number of ours: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/perform-conditional-operations-using-web-api
 * - A mail: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/email-activity-entities
 *
 * A question is put together here and nowhere else. A name in it is one that Dynamics itself has named for this account, and a value stands in
 * quotes with every quote doubled, or has the form of its kind. So nothing of an input can become a part of the question.
 *
 * Three traps, and what is done about them:
 *
 * - A secured column that the account may not see comes back empty, with no word about it. So those are never asked for, and the answer says so.
 * - A change of a row that is not there makes a new one. So each change says that the row has to be there, and each new row that it must not.
 * - A choice is a number here, and people know its words. Both are taken, and both are given.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { withoutMark } from '@nexgile/agent-spec/mail-text'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { BadInput } from '../calls/fill.ts'
import { asText } from '../calls/html.ts'
import type { Json, JsonObject } from '../json.ts'
import { filled, inAnswer, isSameText, isText, textOrNull } from './common.ts'
import { type FieldType, noKind, type RecordField, type RecordKind, writtenFields } from './fields.ts'
import { base64Of, bytesOfBase64, wholeOf } from './files.ts'
import { type Answered, answersOf } from './answered.ts'
import { isAddress } from './asking.ts'
import type { CameBack, CameBackThere } from './came-back.ts'
import type { AppFunction, FieldReader, FunctionParts, Prepare, PrepareParts } from './index.ts'
import { htmlWith } from './texts/below.ts'
import { htmlIn } from './texts/letter.ts'
import { apartBy, NO_LETTER, saidApart, saidIn as saidInMail } from './texts/mail.ts'
import { pictureByNumber } from './texts/mail-pictures.ts'

const [PERSON, COMPANY] = ['contacts', 'accounts'] as const
const CASES = 'incidents'

interface Kind {
  /** Our name for the number of such a record in an input. */
  one: 'case' | 'contact' | 'company' | 'opportunity' | 'record'
  /** What stands in an address. Null: the input says it. */
  set: string | null
  /** Our names, and those of the columns. */
  fields: Readonly<Record<string, string>>
  /** Those that nobody writes. */
  fixed: readonly string[]
  /** Our names for a column that names one of several kinds: the customer of a case is a person or a company. */
  ways: Readonly<Record<string, { by: string; kind: string }>>
  /** What comes along of a record behind a lookup: `customerid_contact` with its mail address. */
  along: ReadonlyArray<{ by: string; as: string; kind: string; columns: Readonly<Record<string, string>> }>
  /** Where the words of a question are looked for. */
  words: string
}
const TIMES = { madeAt: 'createdon', changedAt: 'modifiedon' }
const PLACE = { street: 'address1_line1', city: 'address1_city', postalCode: 'address1_postalcode', country: 'address1_country' }
const KINDS: readonly Kind[] = [
  {
    one: 'case', set: CASES, words: 'title', fixed: ['number', 'state', 'madeAt', 'changedAt'],
    fields: { number: 'ticketnumber', subject: 'title', text: 'description', state: 'statecode', status: 'statuscode', priority: 'prioritycode', origin: 'caseorigincode', type: 'casetypecode', contact: 'primarycontactid', followUpOn: 'followupby', isEscalated: 'isescalated', owner: 'ownerid', ...TIMES },
    ways: { customer: { by: 'customerid', kind: PERSON }, company: { by: 'customerid', kind: COMPANY } },
    along: [
      { by: 'customerid', as: 'customerid_contact', kind: PERSON, columns: { customerMail: 'emailaddress1' } },
      { by: 'customerid', as: 'customerid_account', kind: COMPANY, columns: { companyMail: 'emailaddress1' } },
      { by: 'primarycontactid', as: 'primarycontactid', kind: PERSON, columns: { contactMail: 'emailaddress1' } },
    ],
  },
  {
    one: 'contact', set: PERSON, words: 'fullname', fixed: ['name', 'state', 'madeAt', 'changedAt'],
    fields: { name: 'fullname', firstName: 'firstname', lastName: 'lastname', mail: 'emailaddress1', phone: 'telephone1', mobile: 'mobilephone', jobTitle: 'jobtitle', ...PLACE, about: 'description', wantsNoMail: 'donotemail', state: 'statecode', owner: 'ownerid', ...TIMES },
    ways: { company: { by: 'parentcustomerid', kind: COMPANY } }, along: [{ by: 'parentcustomerid', as: 'parentcustomerid_account', kind: COMPANY, columns: {} }],
  },
  {
    one: 'company', set: COMPANY, words: 'name', fixed: ['state', 'madeAt', 'changedAt'],
    fields: { name: 'name', number: 'accountnumber', type: 'customertypecode', industry: 'industrycode', mail: 'emailaddress1', phone: 'telephone1', website: 'websiteurl', employees: 'numberofemployees', revenue: 'revenue', contact: 'primarycontactid', ...PLACE, about: 'description', state: 'statecode', owner: 'ownerid', ...TIMES },
    ways: {}, along: [],
  },
  {
    one: 'opportunity', set: 'opportunities', words: 'name', fixed: ['state', 'madeAt', 'changedAt'],
    fields: { name: 'name', company: 'parentaccountid', contact: 'parentcontactid', amount: 'estimatedvalue', closesOn: 'estimatedclosedate', probability: 'closeprobability', stage: 'salesstage', rating: 'opportunityratingcode', state: 'statecode', status: 'statuscode', about: 'description', owner: 'ownerid', ...TIMES },
    ways: {}, along: [],
  },
  // any table, also one that the company has made. Which columns it has says the package
  { one: 'record', set: null, words: '', fixed: [], fields: TIMES, ways: {}, along: [] },
]
const CASE = KINDS[0]!
const ANY = KINDS.at(-1)!

// ── A question ──────────────────────────────────────────────────────────────────────────────

const GUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const SET = /^[A-Za-z][A-Za-z0-9_]{0,127}$/
/** The number of a record. */
function idOf(value: Json | undefined, what: string): string {
  if (typeof value !== 'string' || !GUID.test(value)) throw new BadInput(`"${what}" has to be the number of a record in Dynamics 365, such as "3f2504e0-4f89-11d3-9a0c-0305e82c3301".`)
  return value.toLowerCase()
}
const setOf = (kind: Kind, input: JsonObject): string => {
  const set = kind.set ?? input.object
  if (typeof set !== 'string' || !SET.test(set)) throw new BadInput('"object" has to be the name of a table as it stands in an address, such as "incidents" or "new_machines".')
  return set
}

export const quoted = (text: string): string => `'${text.replace(/\p{Cc}/gu, ' ').replaceAll("'", "''")}'`
/** "%", "_" and "[" mean more than themselves here: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/wildcard-characters */
const part = (text: string): string => quoted(text.replace(/[[%_]/g, '[$&]'))

const isDay = (value: string): boolean => /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(Date.parse(value)).toISOString().startsWith(value)
function moment(value: string, what: string): string {
  const at = Date.parse(value)
  if (Number.isNaN(at) || !isDay(value.slice(0, 10)) || !/T.*(?:Z|[+-]\d\d:?\d\d)$/.test(value)) throw new BadInput(`"${what}" has to be a time with its zone, such as "2027-03-31T08:00:00Z".`)
  return new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/** How a column is called where it is read. */
const columnOf = ({ name, type }: RecordField): string => (type === 'record' ? `_${name}_value` : name)
/** What people see of a choice, a lookup or a yes stands beside it, under the name with "name" behind it. */
const WORDS = '@OData.Community.Display.V1.FormattedValue'
const KIND_OF_ROW = '@Microsoft.Dynamics.CRM.lookuplogicalname'

/** The number of a choice that somebody names by its number or by its words. */
function choiceOf({ name, choices = [] }: RecordField, value: string): string {
  const same = (one: string) => one.trim().toLowerCase() === value.trim().toLowerCase()
  const found = choices.filter((one) => one.value === value.trim())
  const all = found.length > 0 ? found : choices.filter(({ title }) => same(title))
  if (all.length === 1) return all[0]!.value
  const some = choices.slice(0, 20).map((one) => `${one.value} (${one.title})`).join(', ')
  throw new BadInput(all.length > 1 ? `"${name}" has more than one choice with these words. Give its number: ${some}.` : `"${name}" has no such choice. There is ${some}${choices.length > 20 ? ` and ${choices.length - 20} more` : ''}.`)
}
/** `accounts/<number>`, or the number alone when a lookup leads to one kind, or when it is about a person who has the record. */
function linkOf({ name, to = [] }: RecordField, value: string, kind?: string): { kind: string; key: string; id: string } {
  const [set, id] = value.includes('/') ? (value.split('/', 2) as [string, string]) : [kind ?? (to.length === 1 || name === 'ownerid' ? to[0]?.kind : undefined), value]
  const way = to.find((one) => one.kind === set)
  if (!way) throw new BadInput(`"${name}" can lead to several kinds of records. Write the kind in front of the number: ${to.slice(0, 20).map((one) => `"${one.kind}/<number>"`).join(', ')}.`)
  return { kind: way.kind, key: way.key, id: idOf(id, name) }
}

const HOW = { same: 'eq', other: 'ne', more: 'gt', less: 'lt', at_least: 'ge', at_most: 'le' } as const
interface Condition { field: string; is: keyof typeof HOW | 'contains' | 'begins_with' | 'empty' | 'not_empty'; value?: string | null }

/** One condition on a column that Dynamics has named. A value that is no such thing is refused here, and never written into a question. */
function condition(field: RecordField, { is, value = null }: Condition, kind?: string): string {
  const { name, type } = field
  const column = columnOf(field)
  if (field.wordsOf !== undefined) throw new BadInput(`Ask for "${field.wordsOf}" in place of "${name}". For a choice, it takes the words too.`)
  if (type === 'other') throw new BadInput(`Nobody can ask for "${name}".`)
  if (is === 'empty' || is === 'not_empty') return `${column} ${is === 'empty' ? 'eq' : 'ne'} null`
  if (value === null || value === '') throw new BadInput(`The condition on "${name}" has no value. For a field without one, write "empty".`)
  const bad = (what: string) => new BadInput(`"${name}" ${what}.`)
  if (is === 'contains' || is === 'begins_with') {
    if (type === 'choices') return `Microsoft.Dynamics.CRM.ContainValues(PropertyName='${name}',PropertyValues=["${choiceOf(field, value)}"])`
    if (type !== 'text') throw bad('is no text, so nothing can be in it: ask with "same", "more" or "less"')
    return `${is === 'contains' ? 'contains' : 'startswith'}(${column},${part(value)})`
  }
  if (!['same', 'other'].includes(is) && !['integer', 'decimal', 'date', 'date-time'].includes(type)) throw bad('has no order, so nothing in it is more or less')
  if (type === 'choices') {
    const has = `Microsoft.Dynamics.CRM.ContainValues(PropertyName='${name}',PropertyValues=["${choiceOf(field, value)}"])`
    return is === 'same' ? has : `(not ${has} or ${column} eq null)`
  }
  const written = ((): string => {
    switch (type) {
      case 'text': return quoted(value)
      case 'choice': return choiceOf(field, value)
      case 'record': return linkOf(field, value, kind).id
      case 'boolean':
        if (!['true', 'false'].includes(value)) throw bad('is true or false')
        return value
      case 'integer': case 'decimal':
        if (!/^-?\d{1,18}(?:\.\d{1,18})?$/.test(value)) throw bad('is a number, such as "12.50"')
        return value
      case 'date':
        if (!isDay(value)) throw bad('is a day, such as "2027-03-31"')
        return value
      case 'date-time': return moment(value, name)
    }
  })()
  // whoever asks for the others means those without a value too
  return is === 'other' ? `(${column} ne ${written} or ${column} eq null)` : `${column} ${HOW[is]} ${written}`
}

/** A field of ours in a question. Hidden from this account, it can be no condition: "nothing found" would say something else. */
function fieldIn(there: RecordKind, name: string, ours = name): RecordField {
  const field = there.fields.find((one) => one.name === name)
  if (!field) throw new BadInput(`"${there.title}" has no field "${ours}" in Dynamics 365, or the account of the connection may not see it.`)
  return field
}
const listOf = <T>(value: Json | undefined): T[] => (Array.isArray(value) ? (value as T[]) : [])

/** The number of whoever has it, and whether that is a person or a team. */
const ownerKind = (input: JsonObject): string => (input.ownerKind === 'team' ? 'teams' : 'systemusers')

/** What a question gives back: our fields and those of the company, without the ones that this account may not see. Whoever reads the answer hears of them. */
interface Columns { select: string; expand: string | null }
async function columnsOf(kind: Kind, parts: PrepareParts, there: RecordKind): Promise<Columns> {
  const seen = new Map(there.fields.map((one) => [one.name, one]))
  const usual = [...Object.entries(kind.fields), ...Object.entries(kind.ways).map(([name, { by }]): [string, string] => [name, by])]
  const away = kind.set === null ? [] : usual.filter(([, column]) => !seen.has(column)).map(([name]) => name)
  const expand: string[] = []
  for (const { by, as, kind: other, columns } of kind.along) {
    if (!seen.has(by)) continue
    const { number, fields } = await parts.fields(other)
    const [open, hidden] = [Object.entries(columns).filter(([, column]) => fields.some(({ name }) => name === column)), Object.entries(columns).filter(([, column]) => !fields.some(({ name }) => name === column))]
    away.push(...hidden.map(([name]) => name))
    expand.push(`${as}($select=${[number!, ...open.map(([, column]) => column)].join(',')})`)
  }
  if (away.length > 0) parts.note(`${away.map((name) => `"${name}"`).join(', ')} ${away.length === 1 ? 'is' : 'are'} missing: the account of the connection may not see ${away.length === 1 ? 'it' : 'them'} in Dynamics 365. This does not mean that ${away.length === 1 ? 'it is' : 'they are'} empty.`)
  const names = [...usual.map(([, column]) => column), ...(there.called === undefined ? [] : [there.called]), ...parts.own].flatMap((name) => seen.get(name) ?? [])
  // the words of a field come along with it
  const into = seen.get(INTO)
  return { select: [...new Set([there.number!, ...names.map((one) => columnOf(one.wordsOf === undefined ? one : seen.get(one.wordsOf)!)), ...(into && MERGED.has(there.kind) ? [columnOf(into)] : [])])].join(','), expand: expand.length === 0 ? null : expand.join(',') }
}

interface Question extends Columns { set: string; filter: string | null; order: string }
/** An address may have 32,768 signs, with everything that stands in front of the question. */
const MOST_SIGNS = 30_000
function checkedQuestion(question: Question): Question {
  if (encodeURIComponent(`${question.select}${question.expand ?? ''}${question.filter ?? ''}`).length > MOST_SIGNS) throw new BadInput('This question is too long for Dynamics 365. Ask with fewer or shorter conditions.')
  return question
}
const QUESTION = { $select: '${input.select}', $expand: '${input.expand}', $filter: '${input.filter}', $orderby: '${input.order}' }

/** The rows of a question, page by page, and at least one more than is wanted when there are more. */
async function rowsOf({ ask }: Pick<FunctionParts, 'ask'>, question: Partial<Question> & { set: string }, most: number): Promise<JsonObject[]> {
  const found: JsonObject[] = []
  const values = Object.fromEntries(Object.entries(question).filter((one): one is [string, string] => typeof one[1] === 'string'))
  for (let link: string | undefined; ; ) {
    const { value } = await ask({ method: 'GET', path: '/{set}', query: QUESTION }, values, link === undefined ? {} : { link })
    const { value: rows, '@odata.nextLink': next } = value as { value: JsonObject[]; '@odata.nextLink'?: string }
    if (!Array.isArray(rows)) throw new TypeError('no rows')
    found.push(...rows)
    if (!isText(next) || rows.length === 0 || found.length > most) return found
    link = next
  }
}

/** The contacts and companies with this address. A case has no address of its own. */
async function withMail(parts: FunctionParts, mail: string): Promise<{ people: string[]; companies: string[] }> {
  const of = async (set: string): Promise<string[]> => {
    const there = await parts.fields(set)
    const filter = condition(fieldIn(there, 'emailaddress1', 'mail'), { field: 'mail', is: 'same', value: mail })
    return (await rowsOf(parts, { set, select: there.number!, filter }, MOST_WITH_ONE_MAIL)).map((row) => String(inAnswer(row[there.number!], 'the number of a customer')))
  }
  const [people, companies] = [await of(PERSON), await of(COMPANY)]
  if (people.length > MOST_WITH_ONE_MAIL || companies.length > MOST_WITH_ONE_MAIL) throw new BadInput(`More than ${MOST_WITH_ONE_MAIL} contacts or companies have this mail address. Ask with the number of the customer.`)
  return { people, companies }
}
const MOST_WITH_ONE_MAIL = 100

/** What a question asks for. Null: nothing can be there. */
async function question(kind: Kind, parts: FunctionParts): Promise<Question | null> {
  const { input, own, fields } = parts
  const set = setOf(kind, input)
  const conditions = listOf<Condition & JsonObject>(input.conditions)
  const there = await fields(set, [...own, ...conditions.map(({ field }) => field)])
  const on = (column: string, is: Condition['is'], value: string, ours: string, other?: string) => condition(fieldIn(there, column, ours), { field: ours, is, value }, other)
  const filter: string[] = []
  const words = isText(input.words) ? input.words.split(/[\s\p{Cc}]+/u).filter((word) => word !== '') : []
  if (words.length > 20) throw new BadInput('These are more than 20 words.')
  if (words.length > 0) {
    const column = kind.words || there.called
    if (column === undefined) throw new BadInput(`"${there.title}" has no name in which words could be looked for.`)
    filter.push(...words.map((word) => on(column, 'contains', word, 'words')))
  }
  for (const [name, column] of Object.entries(kind.fields)) {
    const value = input[name]
    if (value === undefined || value === null || value === '') continue
    filter.push(on(column, 'same', String(value), name, name === 'owner' ? ownerKind(input) : undefined))
  }
  const ways = Object.entries(kind.ways).filter(([name]) => isText(input[name]))
  if (ways.length > 1) throw new BadInput(`Say ${ways.map(([name]) => `"${name}"`).join(' or ')}, and not both: a case has one customer, a person or a company. The person at a company is its "contact".`)
  filter.push(...ways.map(([name, { by, kind: other }]) => on(by, 'same', String(input[name]), name, other)))
  if (kind === CASE && isText(input.mail)) {
    const { people, companies } = await withMail(parts, input.mail.trim())
    const [customer, contact] = [fieldIn(there, 'customerid', 'mail'), fieldIn(there, 'primarycontactid', 'mail')].map(columnOf)
    const all = [...[...people, ...companies].map((id) => `${customer} eq ${id}`), ...people.map((id) => `${contact} eq ${id}`)]
    if (all.length === 0) {
      parts.note('No contact and no company in Dynamics 365 has this mail address, or the account of the connection may not see them.')
      return null
    }
    filter.push(`(${all.join(' or ')})`)
  }
  if (isText(input.changedSince)) filter.push(on(TIMES.changedAt, 'at_least', input.changedSince, 'changedSince'))
  if (isText(input.madeSince)) filter.push(on(TIMES.madeAt, 'at_least', input.madeSince, 'madeSince'))
  filter.push(...conditions.map((one) => condition(fieldIn(there, one.field), one)))
  if (filter.length === 0 && kind.set !== null) throw new BadInput('Say what to look for: nothing here narrows the search.')
  const by = isText(input.sortBy) ? fieldIn(there, kind.fields[input.sortBy] ?? kind.ways[input.sortBy]?.by ?? input.sortBy, input.sortBy) : there.fields.find(({ name }) => name === TIMES.madeAt)
  const order = [...(by ? [`${columnOf(by)} ${input.descending === false ? 'asc' : 'desc'}`] : []), `${String(inAnswer(there.number, 'the name of the column with the number'))} asc`].join(',')
  return checkedQuestion({ set, ...(await columnsOf(kind, parts, there)), filter: filter.length === 0 ? null : filter.join(' and '), order })
}

const find = (kind: Kind): AppFunction => async (parts) => {
  const asked = await question(kind, parts)
  return { records: asked === null ? [] : await readable(kind, parts, asked.set, await rowsOf(parts, asked, parts.limit)) }
}

/** Beside what came: the fields of the company as a package can hold them, and for any table the number and the name of the record. */
async function readable(kind: Kind, parts: FunctionParts, set: string, rows: readonly JsonObject[]): Promise<JsonObject[]> {
  const there = await parts.fields(set, parts.own)
  const own = parts.own.flatMap((name) => there.fields.find((one) => one.name === name) ?? [])
  return rows.map((row) => ({
    ...row,
    own: Object.fromEntries(own.flatMap((field): Array<[string, Json]> => { const value = valueIn(there, field, row); return value === undefined ? [] : [[field.name, value]] })),
    ...(kind.set === null && { record: row[there.number!] ?? null, called: there.called === undefined ? null : row[there.called] ?? null, table: tableOf(there) }),
  }))
}
/** Its name in the address of a page is not the one in the address of a call. */
const tableOf = ({ kind, page }: RecordKind): string => page ?? kind
function valueIn({ fields }: RecordKind, { name, type, wordsOf, to = [] }: RecordField, row: JsonObject): Json | undefined {
  if (wordsOf !== undefined) {
    const of = fields.find((one) => one.name === wordsOf)!
    const column = columnOf(of)
    return Object.hasOwn(row, column) ? row[`${column}${WORDS}`] ?? null : undefined
  }
  const column = type === 'record' ? `_${name}_value` : name
  const value = row[column]
  if (value === undefined || value === null) return value
  if (type === 'choice') return String(value)
  if (type === 'choices') return String(value).split(',')
  if (type !== 'record' || to.length < 2) return value
  const kind = to.find(({ says }) => says === row[`${column}${KIND_OF_ROW}`])?.kind
  return kind === undefined ? value : `${kind}/${String(value)}`
}

const read = (kind: Kind): AppFunction => async (parts) => {
  const set = setOf(kind, parts.input)
  const id = idOf(parts.input[kind.one], kind.one)
  const { select, expand } = await columnsOf(kind, parts, await parts.fields(set, parts.own))
  const { value } = await parts.ask({ method: 'GET', path: '/{set}({id})', query: { $select: '${input.select}', $expand: '${input.expand}' } }, { set, id, select, ...(expand !== null && { expand }) })
  return (await readable(kind, parts, set, [value as JsonObject]))[0]!
}

/** Two can be made one of these, in the table and in the page: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/merge-entity-using-web-api */
const MERGED: ReadonlySet<string> = new Set([PERSON, COMPANY, CASE.set!, 'leads'])
const INTO = 'masterid'
const MOST_IN_A_ROW = 10
/** The record that is left. The other one stays there, turned off, and names it. */
const leftOf: AppFunction = async ({ input, ask }) => {
  const set = String(input.kind)
  let id = idOf(input.record, 'record')
  const passed: string[] = []
  while (MERGED.has(set) && passed.length < MOST_IN_A_ROW) {
    const { status, value } = await ask({ method: 'GET', path: '/{set}({id})', query: { $select: `_${INTO}_value` } }, { set, id }, { takes: [404] })
    const into = status === 404 ? null : (value as JsonObject)[`_${INTO}_value`]
    if (!isText(into) || passed.includes(into)) break
    passed.push((id = into))
  }
  return { into: passed.at(-1) ?? null }
}

/** Two were made one since then. Nothing says when that was: it is the last change of the one that was given up, and nobody works on that one any more. */
const merges: AppFunction = async (parts) => {
  const set = setOf(ANY, parts.input)
  if (!MERGED.has(set)) throw new BadInput(`"object" is one of ${[...MERGED].join(', ')}.`)
  const number = String(inAnswer((await parts.fields(set)).number, 'the name of the column with the number'))
  const into = `_${INTO}_value`
  const filter = `merged eq true and ${into} ne null and ${TIMES.changedAt} ge ${since(parts)}`
  const rows = await rowsOf(parts, { set, select: [number, into, TIMES.changedAt].join(','), filter, order: `${TIMES.changedAt} asc` }, parts.limit)
  return { merges: rows.map((row) => ({ object: set, gone: row[number]!, record: row[into]!, name: textOrNull(row[`${into}${WORDS}`]), mergedAt: new Date(String(row[TIMES.changedAt])).toISOString() })) }
}

/** Somebody who works long on a record can finish it with an older time, so what is just before is asked for once more. What came already is known by its name. */
const BEFORE_MS = 2 * 60_000
const since = ({ run }: Pick<PrepareParts, 'run'>): string => moment(new Date(Date.parse(run.since!) - BEFORE_MS).toISOString(), 'since')
const news = (kind: Kind, isChange: boolean): Prepare => async (parts) => {
  const { input } = parts
  const there = await parts.fields(setOf(kind, input))
  const at = isChange ? TIMES.changedAt : TIMES.madeAt
  const filter = [`${columnOf(fieldIn(there, at))} ge ${since(parts)}`]
  for (const [name, column] of Object.entries(kind.fields)) {
    const value = input[name]
    if (value !== undefined && value !== null && value !== '') filter.push(condition(fieldIn(there, column, name), { field: name, is: 'same', value: String(value) }, name === 'owner' ? ownerKind(input) : undefined))
  }
  const { select, expand } = await columnsOf(kind, parts, there)
  return { select, ...(expand !== null && { expand }), filter: filter.join(' and '), order: `${at} asc`, number: there.number!, called: there.called ?? '', page: tableOf(there) }
}

// ── A record ────────────────────────────────────────────────────────────────────────────────

/** What is to be written, by the names of Dynamics, with its values. */
async function written(kind: Kind, parts: PrepareParts, isNew: boolean): Promise<JsonObject> {
  const { input, fields } = parts
  const { more } = input
  const own = typeof more === 'object' && more !== null && !Array.isArray(more) ? more : {}
  const there = await fields(setOf(kind, input), Object.keys(own))
  const usual: JsonObject = {}
  for (const [name, column] of Object.entries(kind.fields)) if (input[name] !== undefined && !kind.fixed.includes(name)) usual[column] = name === 'owner' && isText(input.owner) && !input.owner.includes('/') ? `${ownerKind(input)}/${input.owner}` : input[name]!
  const ways = Object.entries(kind.ways).filter(([name]) => input[name] !== undefined)
  if (ways.length > 1) throw new BadInput(`Give ${ways.map(([name]) => `"${name}"`).join(' or ')}, and not both: a case has one customer, a person or a company. The person at a company is its "contact".`)
  for (const [name, { by, kind: other }] of ways) usual[by] = isText(input[name]) ? `${other}/${idOf(input[name], name)}` : null
  const twice = Object.keys(own).find((name) => Object.hasOwn(usual, name))
  if (twice !== undefined) throw new BadInput(`"${twice}" stands in the input twice.`)
  // an account that may write nothing at all: Dynamics says it, with the right that is missing
  const isOpen = there.fields.some(({ isFixed }) => !isFixed)
  const byName = new Map(there.fields.map((one) => [one.name, one]))
  const given = Object.fromEntries(Object.entries({ ...usual, ...own }).map(([name, value]): [string, Json] => {
    const field = byName.get(name)
    if (field?.type === 'choice' && value !== null && value !== '' && typeof value !== 'object') return [name, choiceOf(field, String(value))]
    if (field?.type === 'choices' && value !== null) return [name, (Array.isArray(value) ? value : [value]).map((one) => choiceOf(field, String(one)))]
    return [name, value === '' && field?.type !== 'text' ? null : value]
  }))
  const values = isOpen ? writtenFields(there, given, { isNew }) : given
  return Object.fromEntries(Object.entries(values).flatMap(([name, value]): Array<[string, Json]> => {
    const field = byName.get(name)
    if (field?.type === 'choice') return [[name, value === null ? null : Number(value)], ...stateOf(field, value)]
    if (field?.type === 'choices') return [[name, Array.isArray(value) ? value.join(',') : value]]
    if (field?.type !== 'record') return [[name, value]]
    // whichever kind stood there, none does then
    if (value === null) return field.to?.[0] ? [[`${field.to[0].key}@odata.bind`, null]] : []
    const { kind: set, key, id } = linkOf(field, String(value))
    return [[`${key}@odata.bind`, `/${set}(${id})`]]
  }))
}
/** A status belongs to a state, and Dynamics wants both. */
function stateOf({ name, choices = [] }: RecordField, value: Json | undefined): Array<[string, Json]> {
  const state = name === 'statuscode' ? choices.find((one) => one.value === value)?.goesWith : undefined
  return state === undefined ? [] : [['statecode', Number(state)]]
}

interface Refusal { error?: { code?: string } }
const codeIn = (value: Json | undefined): string => ((value ?? {}) as Refusal).error?.code ?? ''
const LOOKS_THE_SAME = '0x80040333'
/**
 * A new row with a number that is made from our key, so the same call twice makes one row: the second time Dynamics says that it is there. `more`: what
 * the answer has to say of it.
 */
async function madeOnce({ ask, run }: FunctionParts, set: string, values: JsonObject, { number, more = [], allowDouble = false }: { number: string; more?: readonly string[]; allowDouble?: boolean }): Promise<JsonObject> {
  const id = run.uuid!
  const select = [number, ...more].join(',')
  const { status, value } = await ask(
    { method: 'PATCH', path: '/{set}({id})', query: { $select: '${input.select}' }, headers: { 'If-None-Match': '*', 'MSCRM.SuppressDuplicateDetection': String(allowDouble), Prefer: `return=representation,${ANNOTATIONS}` }, body: '${input.values}' },
    { set, id, select, values }, { takes: [412], mayRepeat: true },
  )
  if (status !== 412) return { [number]: id, ...(value as JsonObject | undefined) }
  if (codeIn(value) === LOOKS_THE_SAME) throw new BadInput('Dynamics 365 has one that looks the same, by the rules that your company has set up there. Look for it, or make this one all the same with "allowDouble".')
  // our try before this one has made it. What else there is to say of it is nice to have
  const there = more.length === 0 ? undefined : await ask({ method: 'GET', path: '/{set}({id})', query: { $select: '${input.select}' } }, { set, id, select }).catch(() => undefined)
  return { [number]: id, ...(there?.value as JsonObject | undefined) }
}
const ANNOTATIONS = 'odata.include-annotations="OData.Community.Display.V1.FormattedValue,Microsoft.Dynamics.CRM.lookuplogicalname"'

const make = (kind: Kind): AppFunction => async (parts) => {
  const set = setOf(kind, parts.input)
  const values = await written(kind, parts, true)
  if (Object.keys(values).length === 0) throw new BadInput('Say something about the new record: the input is empty.')
  if (kind === CASE && ![undefined, 0].includes(values.statecode as number | undefined)) throw new BadInput('A new case is open. Close it with an action of its own.')
  const there = await parts.fields(set)
  const more = [...(kind === CASE ? ['ticketnumber'] : []), ...(kind.set === null && there.called !== undefined ? [there.called] : [])].filter((name) => there.fields.some((one) => one.name === name))
  const row = await madeOnce(parts, set, values, { number: there.number!, more, allowDouble: parts.input.allowDouble === true })
  return kind.set === null ? { ...row, record: row[there.number!]!, table: tableOf(there) } : row
}

/** `statecode` of a case that is resolved, and of an opportunity that is won or lost: there is an action for that, which also writes down why. */
const CLOSED: Readonly<Record<string, { states: readonly number[]; by: string }>> = { case: { states: [1], by: 'resolve-case' }, opportunity: { states: [1, 2], by: 'close-opportunity' } }
async function changes(kind: Kind, parts: PrepareParts): Promise<{ set: string; id: string; fields: JsonObject }> {
  const [set, id, fields] = [setOf(kind, parts.input), idOf(parts.input[kind.one], kind.one), await written(kind, parts, false)]
  if (Object.keys(fields).length === 0) throw new BadInput('Say what to change: the input has nothing beside the number of the record.')
  const closed = CLOSED[kind.one]
  if (closed?.states.includes(fields.statecode as number)) throw new BadInput(`This status closes it. "${closed.by}" does that, and writes down how it ended.`)
  return { set, id, fields }
}

/** Whether a record stands as the change wants it. Then it was made, and once more would change nothing. */
const changed = (kind: Kind): AppFunction => async (parts) => {
  const { set, id, fields: wanted } = await changes(kind, parts)
  const { fields } = await parts.fields(set)
  const byKey = new Map(fields.flatMap((one): Array<[string, RecordField]> => [[one.name, one], ...(one.to ?? []).map(({ key }): [string, RecordField] => [`${key}@odata.bind`, one])]))
  const asked = Object.entries(wanted).map(([key, value]) => ({ field: byKey.get(key), key, value }))
  const { value } = await parts.ask({ method: 'GET', path: '/{set}({id})', query: { $select: '${input.select}' } }, { set, id, select: [...new Set(asked.map(({ field, key }) => (field ? columnOf(field) : key)))].join(',') })
  const there = value as JsonObject
  const isThere = ({ field, key, value: one }: (typeof asked)[number]): boolean => {
    const column = field ? columnOf(field) : key
    if (!Object.hasOwn(there, column)) throw new TypeError(`no ${column}`)
    const [now, type]: [Json | undefined, FieldType] = [there[column], field?.type ?? 'text']
    // amounts are rounded over there, to the places that their field has
    if (type === 'decimal' && typeof one === 'number' && typeof now === 'number') return Math.abs(one - now) < 0.01
    if (type === 'record') return one === null ? now === null : typeof one === 'string' && one.endsWith(`(${String(now)})`)
    return isSameText(type, one === null ? '' : String(one), now, ',')
  }
  return { found: asked.every(isThere) ? [{ id }] : [] }
}

const remove = (kind: { set: string | null; one: string }): AppFunction => async ({ input, ask }) => {
  await ask({ method: 'DELETE', path: '/{set}({id})' }, { set: kind.set ?? setOf(ANY, input), id: idOf(input[kind.one], kind.one) })
  return {}
}
/** Not there any more. When it was not there before either, the deletion has said so, and nobody asks here. */
const deleted = (kind: { set: string | null; one: string }): AppFunction => async ({ input, ask, fields }) => {
  const set = kind.set ?? setOf(ANY, input)
  const { number } = await fields(set)
  const { status } = await ask({ method: 'GET', path: '/{set}({id})', query: { $select: '${input.number}' } }, { set, id: idOf(input[kind.one], kind.one), number: number! }, { takes: [404] })
  return { found: status === 404 ? [{}] : [] }
}

// ── A case and its customer ────────────────────────────────────────────────────────────────

/** The status that closes: the one that somebody names, or the first one of this state. */
async function closing(parts: PrepareParts, set: string, state: string): Promise<number> {
  const field = fieldIn(await parts.fields(set), 'statuscode', 'status')
  const all = (field.choices ?? []).filter(({ goesWith }) => goesWith === state)
  const status = isText(parts.input.status) ? choiceOf({ ...field, choices: all }, parts.input.status) : all[0]?.value
  if (status === undefined) throw new BadInput('Dynamics 365 names no status with which this can be closed.')
  return Number(status)
}
const resolve: Prepare = async (parts) => ({ record: `/${CASES}(${idOf(parts.input.case, 'case')})`, status: await closing(parts, CASES, '1') })
/** Two calls over there for one thing here. */
const closeOpportunity: AppFunction = async (parts) => {
  const { input } = parts
  const isWon = input.isWon === true
  const id = idOf(input.opportunity, 'opportunity')
  const status = await closing(parts, 'opportunities', isWon ? '1' : '2')
  await parts.ask({
    method: 'POST', path: isWon ? '/WinOpportunity' : '/LoseOpportunity',
    body: { OpportunityClose: { subject: '${input.subject}', description: '${input.text}', actualrevenue: '${input.amount}', 'opportunityid@odata.bind': '${input.record}' }, Status: '${input.status}' },
  }, { subject: isText(input.reason) ? input.reason : isWon ? 'Won' : 'Lost', ...(isText(input.text) && { text: input.text }), ...(input.amount !== undefined && { amount: Number(input.amount) }), record: `/opportunities(${id})`, status })
  return { opportunity: id }
}
/** In this state, whoever has brought it there. */
const closed = (set: string, one: string, state: (input: JsonObject) => number): AppFunction => async ({ input, ask }) => {
  const id = idOf(input[one], one)
  const { value } = await ask({ method: 'GET', path: '/{set}({id})', query: { $select: 'statecode' } }, { set, id })
  return { found: (value as JsonObject).statecode === state(input) ? [{ id }] : [] }
}

/** So many of the newest messages are read. */
const MOST_MESSAGES = 500
const REGARDING = '_regardingobjectid_value'
/** Those that somebody can see among the columns that we want. */
async function seenOf({ fields }: PrepareParts, set: string, names: readonly string[]): Promise<string[]> {
  const { number, fields: all } = await fields(set)
  return [number!, ...names.flatMap((name) => all.find((one) => one.name === name) ?? []).map(columnOf)]
}
const readMessages: AppFunction = async (parts) => {
  const id = idOf(parts.input.case, 'case')
  // what nobody has sent yet, or what was called off, has not reached the customer
  const mails = await rowsOf(parts, { set: 'emails', select: (await seenOf(parts, 'emails', ['subject', 'description', 'directioncode', 'sender', 'emailsender', 'torecipients', 'attachmentcount', 'createdon'])).join(','), filter: `${REGARDING} eq ${id} and statecode eq 1`, order: 'createdon desc' }, MOST_MESSAGES)
  const notes = await rowsOf(parts, { set: 'annotations', select: (await seenOf(parts, 'annotations', ['subject', 'notetext', 'isdocument', 'createdby', 'createdon'])).join(','), filter: `_objectid_value eq ${id}`, order: 'createdon desc' }, MOST_MESSAGES)
  // nothing was said yet, or there is no such case. Dynamics knows which
  if (mails.length + notes.length === 0) await parts.ask({ method: 'GET', path: '/incidents({id})', query: { $select: 'incidentid' } }, { id })
  if (mails.length > MOST_MESSAGES || notes.length > MOST_MESSAGES) parts.note(`This case has very many messages: only the newest ${MOST_MESSAGES} mails and notes are here.`)
  const messages = [
    ...mails.slice(0, MOST_MESSAGES).map((one) => ({ message: one.activityid!, kind: 'mail', subject: one.subject ?? null, text: isText(one.description) ? asText(one.description, { pictureOf: pictureByNumber() }) : '', given: { page: one.description, subject: one.subject, pictureOf: pictureByNumber() }, from: one[`_emailsender_value${WORDS}`] ?? one.sender ?? null, mail: one.sender ?? null, to: addressesIn(one.torecipients).join(', ') || null, isFromCustomer: one.directioncode === false, isPublic: true, hasFiles: Number(one.attachmentcount ?? 0) > 0, at: one.createdon! })),
    ...notes.slice(0, MOST_MESSAGES).map((one) => ({ message: one.annotationid!, kind: 'note', subject: one.subject ?? null, text: isText(one.notetext) ? asText(one.notetext) : '', given: { page: one.notetext }, from: one[`_createdby_value${WORDS}`] ?? null, mail: null, to: null, isFromCustomer: false, isPublic: false, hasFiles: one.isdocument === true, at: one.createdon! })),
  ]
  return { messages: saidApart(messages.sort((a, b) => String(a.at).localeCompare(String(b.at))), apartBy(parts)) }
}
const CASE_OF = 'regardingobjectid_incident_email'
/** What customers have written to their cases in this time. */
const mailsCame: AppFunction = async (parts) => {
  const all = await rowsOf(parts, {
    set: 'emails', select: 'subject,description,sender,attachmentcount,createdon', expand: `${CASE_OF}($select=incidentid,ticketnumber,title,_customerid_value,_ownerid_value)`, order: 'createdon asc',
    filter: `directioncode eq false and ${CASE_OF}/incidentid ne null and createdon ge ${since(parts)} and createdon lt ${moment(parts.run.until!, 'until')}`,
  }, parts.limit)
  // when there are more than fit, a shorter time is asked about
  const isRead = all.length <= parts.limit
  return { mails: all.map((one) => ({ ...one, letter: isRead ? saidInMail({ page: one.description, subject: one.subject, pictureOf: pictureByNumber() }, apartBy(parts)).letter : NO_LETTER })) }
}

const addressesIn = (value: Json | undefined): string[] => (isText(value) ? value.split(';').map((one) => one.trim()).filter((one) => one !== '') : [])

/** An answer goes to the customer of the case, and to nobody else: neither an input nor a model names an address. */
interface Customer { set: string; id: string; mail: string; subject: string }
async function customerOf(parts: PrepareParts, id: string): Promise<Customer> {
  const { value } = await parts.ask({ method: 'GET', path: '/incidents({id})', query: { $select: 'title,_customerid_value,_primarycontactid_value' } }, { id })
  const row = value as JsonObject
  const isCompany = row[`_customerid_value${KIND_OF_ROW}`] === 'account'
  // somebody at the company, when the case names one
  const [set, who] = isCompany && !isText(row._primarycontactid_value) ? [COMPANY, row._customerid_value] : [PERSON, isCompany ? row._primarycontactid_value : row._customerid_value]
  if (!isText(who)) throw new BadInput('This case has no customer whom the account of the connection may see, so nobody knows where an answer would go.')
  const seen = (await seenOf(parts, set, ['emailaddress1', 'donotemail']))
  if (!seen.includes('emailaddress1')) throw new BadInput('The account of the connection may not see the mail address of the customer in Dynamics 365.')
  const { value: found } = await parts.ask({ method: 'GET', path: '/{set}({id})', query: { $select: '${input.select}' } }, { set, id: who, select: seen.join(',') })
  const { emailaddress1: mail, donotemail: wantsNone } = found as JsonObject
  if (!isText(mail)) throw new BadInput('The customer of this case has no mail address in Dynamics 365, so nobody knows where an answer would go.')
  if (wantsNone === true) throw new BadInput('The customer of this case does not want any mail. Dynamics 365 would refuse to send one.')
  return { set, id: who, mail, subject: isText(row.title) ? withoutMark(row.title).subject : 'Your request' }
}
/** The queue from which an answer goes: the one that the input names, or the one to which the customer wrote last. */
async function queueFor(parts: FunctionParts, id: string): Promise<string> {
  if (isText(parts.input.from)) return idOf(parts.input.from, 'from')
  const [last] = await rowsOf(parts, { set: 'emails', select: 'activityid,torecipients', filter: `${REGARDING} eq ${id} and directioncode eq false`, order: 'createdon desc' }, 1)
  const to = addressesIn(last?.torecipients).slice(0, 20)
  const queues = to.length === 0 ? [] : await rowsOf(parts, { set: 'queues', select: 'queueid,emailaddress', filter: to.map((one) => `emailaddress eq ${quoted(one)}`).join(' or ') }, 20)
  const found = to.map((one) => queues.find(({ emailaddress: own }) => isText(own) && own.toLowerCase() === one.toLowerCase())).find((one) => one !== undefined)
  if (!found) throw new BadInput('Nobody can say from which queue this answer goes: the customer has not written to one of your queues in this case. Name it in "from". "list-queues" gives those that there are.')
  return String(inAnswer(found.queueid, 'the number of the queue'))
}
/** Mails of the case that have gone out to its customer. A note is for colleagues. */
const answeredSince: Answered = async (parts) => {
  const id = idOf(parts.input.case, 'case')
  const { mail: to } = await customerOf(parts, id)
  const select = (await seenOf(parts, 'emails', ['description', 'sender', 'emailsender', 'createdby', 'torecipients', 'senton', 'createdon'])).join(',')
  // somebody can have begun it before, and sent it since
  const mails = await rowsOf(parts, { set: 'emails', select, filter: `${REGARDING} eq ${id} and statecode eq 1 and directioncode eq true and modifiedon ge ${moment(parts.since, 'since')}`, order: 'createdon desc' }, 200)
  const reaches = ({ torecipients: all }: JsonObject): boolean => !isText(all) || addressesIn(all).some((one) => one.toLowerCase() === to.toLowerCase())
  return answersOf(id, mails.filter(reaches).map((one) => ({
    message: String(one.activityid), by: [one[`_createdby_value${WORDS}`], one[`_emailsender_value${WORDS}`], one.sender].find(isText) ?? null, text: isText(one.description) ? asText(one.description) : '', at: Date.parse(String(one.senton ?? one.createdon)),
  })), parts)
}
export const ANSWERED: Readonly<Record<string, Answered>> = { 'answered-since': answeredSince }

/** Dynamics 365 takes the mail first and sends it a little later: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/reference/entities/email#BKMK_StatusCode */
const FAILED = 8
const MAILS_AT_ONCE = 50
const cameBack: CameBack = async (parts) => {
  const ours = new Map(parts.sent.flatMap((one) => { const id = (one.output as JsonObject | null)?.mail ?? (one.output as JsonObject | null)?.message; return isText(id) ? [[id.toLowerCase(), one] as const] : [] }))
  const found: CameBackThere[] = []
  const ids = [...ours.keys()]
  for (let at = 0; at < ids.length; at += MAILS_AT_ONCE) {
    const some = ids.slice(at, at + MAILS_AT_ONCE).map((id) => `activityid eq ${idOf(id, 'message')}`).join(' or ')
    for (const row of await rowsOf(parts, { set: 'emails', select: 'activityid,torecipients,modifiedon', filter: `statuscode eq ${FAILED} and (${some})`, order: 'modifiedon' }, MAILS_AT_ONCE)) {
      const one = ours.get(String(row.activityid).toLowerCase())
      if (one) found.push({ attempt: one.attempt, at: new Date(Date.parse(String(row.modifiedon))).toISOString(), isLate: false, why: 'other', who: isText(row.torecipients) ? row.torecipients.split(';').map((to) => to.trim()).filter(isAddress) : [], said: 'Dynamics 365 could not send it.' })
    }
  }
  return found
}
export const CAME_BACK: Readonly<Record<string, CameBack>> = { 'came-back': cameBack }

const [DRAFT, CANNOT_REPEAT] = [1, ['0x80040237', '0x80060892']] as const
/**
 * The mail gets a number that is made from our key. Then it is sent. So after a try with an open end, the mail itself says whether it has left. As long as
 * it is a draft, nobody has read it.
 */
const answerCase: AppFunction = async (parts) => {
  const { input, ask, run } = parts
  const [id, mail] = [idOf(input.case, 'case'), run.uuid!]
  const { set, id: who, mail: to, subject } = await customerOf(parts, id)
  const from = await queueFor(parts, id)
  const way = set === COMPANY ? 'account' : 'contact'
  const { status, value } = await ask({
    method: 'POST', path: '/emails',
    body: {
      activityid: '${input.mail}', subject: '${input.subject}', description: '${input.html}', directioncode: true, 'regardingobjectid_incident_email@odata.bind': '${input.about}',
      email_activity_parties: [{ 'partyid_queue@odata.bind': '${input.from}', participationtypemask: 1 }, { [`partyid_${way}@odata.bind`]: '${input.to}', participationtypemask: 2 }],
    },
  }, { mail, subject: isText(input.subject) ? input.subject : /^re:/i.test(subject) ? subject : `Re: ${subject}`, html: htmlWith(htmlIn(input), parts.below), about: `/${CASES}(${id})`, from: `/queues(${from})`, to: `/${set}(${who})` }, { takes: [400, 409, 412], prepares: true, mayRepeat: true })
  if (status >= 400) {
    if (!CANNOT_REPEAT.some((code) => code === codeIn(value))) throw new BadInput(`Dynamics 365 did not take the mail: ${saidIn(value)}`)
    const { value: there } = await ask({ method: 'GET', path: '/emails({mail})', query: { $select: 'statuscode' } }, { mail })
    if ((there as JsonObject).statuscode !== DRAFT) return { mail, to }
  }
  const sent = await ask({ method: 'POST', path: '/emails({mail})/Microsoft.Dynamics.CRM.SendEmail', body: { IssueSend: true } }, { mail }, { takes: [400, 403] })
  if (sent.status < 400) return { mail, to }
  // nobody finds a draft at the case that nobody wrote
  await ask({ method: 'DELETE', path: '/emails({mail})' }, { mail }, { takes: [404], prepares: true }).catch(() => parts.note('A draft of this answer stays at the case.'))
  throw new BadInput(`Dynamics 365 did not send the mail: ${saidIn(sent.value)}`)
}
const saidIn = (value: Json | undefined): string => startOf(String(((value ?? {}) as { error?: { message?: string } }).error?.message ?? 'it did not say why.'), 500)

/** The way from a note to its record is called after the table: `objectid_incident`. */
async function aboutRecord(parts: PrepareParts, set: string, lookup: string, kind: string, id: string): Promise<[string, string]> {
  const field = fieldIn(await parts.fields(set), lookup, 'object')
  const way = field.to?.find((one) => one.kind === kind)
  if (!way) throw new BadInput(`Nothing like this can stand at a record of "${kind}" in Dynamics 365.`)
  return [`${way.key}@odata.bind`, `/${kind}(${id})`]
}
const recordOf = (input: JsonObject): { kind: string; id: string } => ({ kind: isText(input.object) ? setOf(ANY, input) : CASES, id: idOf(input.record, 'record') })
/** Pages for customers show a note with one of these in it. */
const FOR_CUSTOMERS = /\*(?:web|public)\*/i
const writeNote: AppFunction = async (parts) => {
  const { input } = parts
  if (FOR_CUSTOMERS.test(String(input.text))) throw new BadInput('"text" holds a mark such as "*WEB*", with which your pages for customers show a note. This action writes only what stays among colleagues.')
  const { kind, id } = recordOf(input)
  const [key, place] = await aboutRecord(parts, 'annotations', 'objectid', kind, id)
  return madeOnce(parts, 'annotations', { subject: isText(input.title) ? input.title : null, notetext: htmlIn(input), [key]: place }, { number: 'annotationid' })
}

const TASK = { set: 'tasks', one: 'task' }
const task: AppFunction = async (parts) => {
  const { title, text, dueAt, priority, owner } = parts.input
  const { fields: all, ...kind } = await parts.fields('tasks')
  const byName = new Map(all.map((one) => [one.name, one]))
  const values: JsonObject = { subject: title!, ...(isText(text) && { description: text }), ...(isText(dueAt) && { scheduledend: moment(dueAt, 'dueAt') }) }
  writtenFields({ ...kind, fields: all }, values, { isNew: true })
  if (isText(priority)) values.prioritycode = Number(choiceOf(fieldIn({ ...kind, fields: all }, 'prioritycode', 'priority'), priority))
  if (isText(owner)) {
    const link = linkOf(byName.get('ownerid')!, owner, ownerKind(parts.input))
    values[`${link.key}@odata.bind`] = `/${link.kind}(${link.id})`
  }
  if (isText(parts.input.record)) {
    const { kind: about, id } = recordOf(parts.input)
    const [key, place] = await aboutRecord(parts, 'tasks', 'regardingobjectid', about, id)
    values[key] = place
  }
  return madeOnce(parts, 'tasks', values, { number: 'activityid' })
}

// ── Files ────────────────────────────────────────────────────────────────────────────────────

/** So many mails of a record are looked through for files. */
const MOST_MAILS = 200
/** A file stands in a note, or came with a mail. Its name says which. */
const listFiles: AppFunction = async (parts) => {
  const { kind, id } = recordOf(parts.input)
  const notes = await rowsOf(parts, { set: 'annotations', select: 'annotationid,filename,mimetype,filesize,createdon', filter: `_objectid_value eq ${id} and isdocument eq true`, order: 'createdon desc' }, parts.limit)
  const mails = await rowsOf(parts, { set: 'emails', select: 'activityid,createdon', filter: `${REGARDING} eq ${id} and attachmentcount gt 0`, order: 'createdon desc' }, MOST_MAILS)
  if (mails.length > MOST_MAILS) parts.note(`This record has very many mails: only the files of the newest ${MOST_MAILS} with one are here.`)
  const at = new Map(mails.slice(0, MOST_MAILS).map((one) => [inAnswer(one.activityid, 'the number of a mail') as Json, one.createdon!]))
  const came = at.size === 0 ? [] : await rowsOf(parts, { set: 'activitymimeattachments', select: 'activitymimeattachmentid,filename,mimetype,filesize,_objectid_value', filter: `Microsoft.Dynamics.CRM.In(PropertyName='objectid',PropertyValues=[${[...at.keys()].map((one) => `"${String(one)}"`).join(',')}])` }, parts.limit)
  if (notes.length + came.length === 0) await parts.ask({ method: 'GET', path: '/{set}({id})', query: { $select: 'createdon' } }, { set: kind, id })
  const files = [
    ...notes.map((one) => ({ file: filled`note/${one.annotationid}`, name: one.filename ?? null, type: one.mimetype ?? null, size: one.filesize ?? null, isFromMail: false, at: one.createdon! })),
    ...came.map((one) => ({ file: filled`mail/${one.activitymimeattachmentid}`, name: one.filename ?? null, type: one.mimetype ?? null, size: one.filesize ?? null, isFromMail: true, at: at.get(one._objectid_value ?? null)! })),
  ]
  return { files: files.sort((a, b) => String(b.at).localeCompare(String(a.at))) }
}
/** Your company sets how large a file can be, from 5 MB on. As base64 one of these fits into one request of ours. */
const MOST_FILE_BYTES = 20_000_000
const PLACES = { note: { set: 'annotations', body: 'documentbody' }, mail: { set: 'activitymimeattachments', body: 'body' } } as const
const readFile: AppFunction = async (parts) => {
  const { file } = parts.input
  const [, place, number] = /^(note|mail)\/(.+)$/.exec(String(file)) ?? []
  if (place === undefined) throw new BadInput('"file" has to be the number of a file as "list-files" gives it, such as "note/3f2504e0-4f89-11d3-9a0c-0305e82c3301".')
  const { set, body } = PLACES[place as keyof typeof PLACES]
  const id = idOf(number, 'file')
  const { value } = await parts.ask({ method: 'GET', path: '/{set}({id})', query: { $select: 'filename,mimetype,filesize' } }, { set, id })
  const { filename, mimetype } = value as JsonObject
  if (!isText(filename)) throw new BadInput('This note has no file.')
  // a third more than the file has, because it comes as a text
  const { file: got } = await parts.ask({ method: 'GET', path: `/{set}({id})/${body}/$value` }, { set, id }, { asFile: Math.ceil(MOST_FILE_BYTES / 3) * 4 })
  if (!got) throw new TypeError('no file')
  return { file: file!, content: parts.keep({ name: filename, type: isText(mimetype) ? mimetype : mediaTypeOf(filename), bytes: bytesOfBase64(new TextDecoder().decode(got.bytes)) }) }
}
const addFile: AppFunction = async (parts) => {
  const { input, file } = parts
  const { kind, id } = recordOf(input)
  const given = file(input.content)
  const [key, place] = await aboutRecord(parts, 'annotations', 'objectid', kind, id)
  const { annotationid } = await madeOnce(parts, 'annotations', {
    subject: isText(input.title) ? input.title : given.name, isdocument: true, filename: given.name, mimetype: given.type ?? mediaTypeOf(given.name), documentbody: base64Of(await wholeOf(given, MOST_FILE_BYTES)), [key]: place,
  }, { number: 'annotationid' })
  return { file: filled`note/${annotationid}` }
}

// ── What there is to choose ─────────────────────────────────────────────────────────────────

const colleagues: Prepare = ({ input }) => ({
  filter: [
    // 4 is an account of a program, and 3 is one of support
    'isdisabled eq false and accessmode ne 3 and accessmode ne 4',
    ...(isText(input.words) ? input.words.trim().split(/\s+/).slice(0, 20).map((word) => `contains(fullname,${part(word)})`) : []),
    ...(isText(input.mail) ? [`internalemailaddress eq ${quoted(input.mail.trim())}`] : []),
  ].join(' and '),
})
interface Label { UserLocalizedLabel?: { Label: string } | null }
const labelOf = (label: Label | null | undefined): string | null => label?.UserLocalizedLabel?.Label ?? null
interface Column {
  LogicalName: string
  MetadataId: string
  AttributeOf: string | null
  IsCustomAttribute: boolean | null
  AttributeTypeName: { Value: string } | null
  DisplayName: Label | null
  Description: Label | null
  IsSecured: boolean | null
  IsValidForRead: boolean | null
  IsValidForCreate: boolean | null
  IsValidForUpdate: boolean | null
  RequiredLevel: { Value: string } | null
  MaxLength?: number | null
  DateTimeBehavior?: { Value: string } | null
  DefaultFormValue?: number | null
  Targets?: string[] | null
  OptionSet?: { Options?: Array<{ Value: number; Label: Label | null; State?: number | null }> | null } | null
}
interface TableThere {
  LogicalName: string
  EntitySetName: string
  DisplayName: Label | null
  DisplayCollectionName: Label | null
  IsCustomEntity: boolean | null
  PrimaryIdAttribute: string
  PrimaryNameAttribute: string | null
  Attributes: Column[] | null
  ManyToOneRelationships: Array<{ ReferencedEntity: string; ReferencingAttribute: string; ReferencingEntityNavigationPropertyName: string }> | null
}
type Criterion = [name: string, type: 'String' | 'Boolean', value: string]
const criteria = (how: 'And' | 'Or', all: readonly Criterion[]): JsonObject => ({ FilterOperator: how, Conditions: all.map(([name, type, value]) => ({ ConditionOperator: 'Equals', PropertyName: name, Value: { Type: `System.${type}`, Value: value } })) })
const properties = (names: readonly string[]): JsonObject => ({ AllProperties: false, PropertyNames: [...names] })
/** The description of tables in one call, with nothing in it that nobody has asked for: a table can have hundreds of columns, with their words in every language. */
async function tablesOf(ask: PrepareParts['ask'], query: JsonObject): Promise<TableThere[]> {
  const { value } = await ask({ method: 'GET', path: '/RetrieveMetadataChanges(Query=@p1)', query: { '@p1': '${input.query}' } }, { query: JSON.stringify(query) })
  const { EntityMetadata: all } = value as unknown as { EntityMetadata: TableThere[] }
  if (!Array.isArray(all)) throw new TypeError('no tables')
  return all
}
/** Those that people can search in, because there are hundreds beside them for the works of the system. Those of the company come first. */
async function peoplesTables(ask: PrepareParts['ask']): Promise<TableThere[]> {
  const all = await tablesOf(ask, { Criteria: criteria('And', [['IsValidForAdvancedFind', 'Boolean', 'true'], ['IsPrivate', 'Boolean', 'false']]), Properties: properties(['EntitySetName', 'DisplayName', 'DisplayCollectionName', 'IsCustomEntity']) })
  const named = all.filter(({ EntitySetName: set }) => isText(set)).sort((a, b) => titleOf(a).localeCompare(titleOf(b)))
  return [...named.filter(({ IsCustomEntity: isOwn }) => isOwn === true), ...named.filter(({ IsCustomEntity: isOwn }) => isOwn !== true)]
}
const titleOf = ({ DisplayCollectionName: all, DisplayName: one, EntitySetName: set }: TableThere): string => labelOf(all) ?? labelOf(one) ?? set
const objects: AppFunction = async ({ ask }) => ({ objects: (await peoplesTables(ask)).map((one) => ({ object: one.EntitySetName, title: titleOf(one), isOwn: one.IsCustomEntity === true })) })

const each = <T>(prefix: string, make: (kind: Kind) => T): Record<string, T> => Object.fromEntries(KINDS.map((kind) => [`${prefix}${kind.one}`, make(kind)]))

export const PREPARE: Readonly<Record<string, Prepare>> = {
  ...each('change-', (kind): Prepare => async (parts) => ({ ...(await changes(kind, parts)) })),
  'resolve-case': resolve, 'find-colleagues': colleagues,
  'mail-came': (parts) => ({ filter: `directioncode eq false and regardingobjectid_incident_email/incidentid ne null and createdon ge ${since(parts)}` }),
  ...Object.fromEntries(KINDS.flatMap((kind) => [[`${kind.one}-made`, news(kind, false)], [`${kind.one}-changed`, news(kind, true)]])),
}
export const RUN: Readonly<Record<string, AppFunction>> = {
  ...each('find-', find), ...each('read-', read), ...each('make-', make), ...each('changed-', changed), ...each('delete-', remove), ...each('deleted-', deleted), 'delete-task': remove(TASK), 'deleted-task': deleted(TASK),
  'case-resolved': closed(CASES, 'case', () => 1), 'opportunity-closed': closed('opportunities', 'opportunity', ({ isWon }) => (isWon === true ? 1 : 2)),
  'read-case-messages': readMessages, 'mails-came': mailsCame, 'merged-into': leftOf, 'records-merged': merges, 'answer-case': answerCase, 'close-opportunity': closeOpportunity, 'write-note': writeNote, 'make-task': task,
  'list-files': listFiles, 'read-file': readFile, 'add-file': addFile, 'list-objects': objects,
}

const TYPES: Readonly<Record<string, FieldType>> = {
  StringType: 'text', MemoType: 'text', IntegerType: 'integer', BigIntType: 'integer', DecimalType: 'decimal', DoubleType: 'decimal', MoneyType: 'decimal', BooleanType: 'boolean', DateTimeType: 'date-time',
  PicklistType: 'choice', StateType: 'choice', StatusType: 'choice', MultiSelectPicklistType: 'choices', LookupType: 'record', CustomerType: 'record', OwnerType: 'record', UniqueidentifierType: 'other',
}
const COLUMN = ['LogicalName', 'MetadataId', 'AttributeOf', 'AttributeTypeName', 'IsCustomAttribute', 'DisplayName', 'Description', 'IsSecured', 'IsValidForRead', 'IsValidForCreate', 'IsValidForUpdate', 'RequiredLevel', 'MaxLength', 'DateTimeBehavior', 'DefaultFormValue', 'Targets', 'OptionSet']
/** Behind the name of a field: what people see of it. */
const BESIDE = 'name'
/** "Allowed": https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/reference/attributeprivilege */
const ALLOWED = 4

export const FIELDS: FieldReader = {
  async kinds({ ask }) {
    return (await peoplesTables(ask)).map((one) => ({ kind: one.EntitySetName, title: titleOf(one) }))
  },
  async of(set, { ask }): Promise<RecordKind> {
    if (!SET.test(set)) throw noKind('Dynamics 365', set)
    const [table] = await tablesOf(ask, {
      Criteria: criteria('And', [['EntitySetName', 'String', set]]),
      Properties: properties(['LogicalName', 'EntitySetName', 'DisplayName', 'PrimaryIdAttribute', 'PrimaryNameAttribute', 'Attributes', 'ManyToOneRelationships']),
      AttributeQuery: { Properties: properties(COLUMN) },
      RelationshipQuery: { Properties: properties(['ReferencedEntity', 'ReferencingAttribute', 'ReferencingEntityNavigationPropertyName']) },
    })
    if (!table) throw noKind('Dynamics 365', set)
    const columns = (table.Attributes ?? []).filter(({ AttributeOf: of, IsValidForRead: isRead }) => !isText(of ?? undefined) && isRead === true)
    const rights = columns.some(({ IsSecured: isSecured }) => isSecured === true) ? await securedRights(ask) : new Map<string, SecuredRight>()
    const seen = columns.filter(({ IsSecured: isSecured, MetadataId: id }) => isSecured !== true || rights.get(id)?.CanRead === ALLOWED)
    const sets = await setsOf(ask, seen)
    const fields = seen.flatMap((one) => fieldOf(one, table, sets, one.IsSecured === true ? rights.get(one.MetadataId)! : null))
    // those of the company come first, and the words of a field come last. Applications of Microsoft add columns in the same way as a company does
    const ofCompany = new Set(columns.filter(({ LogicalName: name, IsCustomAttribute: isCustom }) => isCustom === true && !name.startsWith('msdyn')).map(({ LogicalName: name }) => name))
    const sorted = [...fields.filter(({ name }) => ofCompany.has(name)), ...fields.filter(({ name }) => !ofCompany.has(name))]
    const names = new Set(fields.map(({ name }) => name))
    const beside = sorted.flatMap((one): RecordField[] => (['choice', 'choices', 'record'].includes(one.type) && !names.has(`${one.name}${BESIDE}`) ? [{ name: `${one.name}${BESIDE}`, title: `${one.title}, in words`, type: 'text', wordsOf: one.name, isFixed: true }] : []))
    return {
      kind: table.EntitySetName, title: labelOf(table.DisplayName) ?? table.EntitySetName, page: table.LogicalName, number: table.PrimaryIdAttribute, ...(isText(table.PrimaryNameAttribute) && names.has(table.PrimaryNameAttribute) && { called: table.PrimaryNameAttribute }),
      fields: [...sorted, ...beside],
    }
  },
}
interface SecuredRight { AttributeId: string; CanRead: number; CanCreate: number; CanUpdate: number }
/** An empty value is all that Dynamics says of a column that it hides. So it is asked who may see which. */
async function securedRights(ask: PrepareParts['ask']): Promise<Map<string, SecuredRight>> {
  const { UserId: user } = (await ask({ method: 'GET', path: '/WhoAmI' })).value as { UserId: string }
  const { value } = await ask({ method: 'GET', path: '/systemusers({user})/Microsoft.Dynamics.CRM.RetrievePrincipalAttributePrivileges()' }, { user: inAnswer(user, 'the number of our own account') })
  return new Map((value as unknown as { AttributePrivileges: SecuredRight[] }).AttributePrivileges.map((one) => [one.AttributeId, one]))
}
/** A task can be about records of more than a hundred tables, and the address of a question has an end. */
const TABLES_AT_ONCE = 80
/** A lookup names tables, and a change needs their names in an address: `account` is `accounts`. */
async function setsOf(ask: PrepareParts['ask'], columns: readonly Column[]): Promise<Map<string, string>> {
  const names = [...new Set(columns.flatMap(({ Targets: targets }) => targets ?? []))]
  const all = new Map<string, string>()
  for (let at = 0; at < names.length; at += TABLES_AT_ONCE) {
    const some = names.slice(at, at + TABLES_AT_ONCE)
    for (const { LogicalName: name, EntitySetName: set } of await tablesOf(ask, { Criteria: criteria('Or', some.map((name): Criterion => ['LogicalName', 'String', name])), Properties: properties(['LogicalName', 'EntitySetName']) })) if (isText(set)) all.set(name, set)
  }
  return all
}
function fieldOf(column: Column, { ManyToOneRelationships: ways }: TableThere, sets: ReadonlyMap<string, string>, right: SecuredRight | null): RecordField[] {
  const { LogicalName: name, AttributeTypeName: typeName, DisplayName: title, Description: about, MaxLength: most, OptionSet: set, RequiredLevel: level, DefaultFormValue: usual } = column
  const known = TYPES[typeName?.Value ?? '']
  // the works of the system, such as a list of the people of a mail
  if (known === undefined) return []
  const type = known === 'date-time' && column.DateTimeBehavior?.Value === 'DateOnly' ? 'date' : known
  const isOwner = typeName?.Value === 'OwnerType'
  const to = (column.Targets ?? []).flatMap((target) => {
    // a person and a team stand behind one name
    const key = isOwner ? name : ways?.find((one) => one.ReferencingAttribute === name && one.ReferencedEntity === target)?.ReferencingEntityNavigationPropertyName
    return key !== undefined && sets.has(target) ? [{ kind: sets.get(target)!, key, says: target }] : []
  })
  const [canCreate, canUpdate] = [column.IsValidForCreate === true && (right === null || right.CanCreate === ALLOWED), column.IsValidForUpdate === true && (right === null || right.CanUpdate === ALLOWED)]
  const fillsItself = isOwner || ['StateType', 'StatusType', 'BooleanType', 'UniqueidentifierType'].includes(typeName!.Value) || name === 'transactioncurrencyid' || (typeof usual === 'number' && usual !== -1)
  const about_ = labelOf(about)
  return [{
    name, title: labelOf(title) ?? name, type,
    ...((type === 'choice' || type === 'choices') && { choices: (set?.Options ?? []).map(({ Value: value, Label: label, State: state }) => ({ value: String(value), title: labelOf(label) ?? String(value), ...(typeof state === 'number' && { goesWith: String(state) }) })) }),
    ...(type === 'record' && { to }),
    ...(type === 'text' && typeof most === 'number' && most > 0 && { most }),
    ...(canCreate && !fillsItself && ['SystemRequired', 'ApplicationRequired'].includes(level?.Value ?? '') && { isNeeded: true as const }),
    ...(!canCreate && !canUpdate && { isFixed: true as const }),
    ...(isText(about_ ?? undefined) && { about: about_! }),
  }]
}
