/**
 * Salesforce: a question in SOQL, the fields of a record as the company has made them, mails and comments of a case, and the kinds of records.
 *
 * - SOQL: https://developer.salesforce.com/docs/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select.htm
 * - The fields: https://developer.salesforce.com/docs/platform/api-rest/guide/resources-sobject-describe.html
 * - A record for a key: https://developer.salesforce.com/docs/platform/user-interface/guide/ui-api-features-records-idempotent.html
 * - A mail: https://developer.salesforce.com/docs/atlas.en-us.api_action.meta/api_action/actions_obj_email_simple.htm
 *
 * A question is put together here and nowhere else. A name in it is one that Salesforce itself has named for this account, and a value stands in
 * quotes with every sign escaped, or has the form of its kind. So nothing of an input can become a part of the question.
 *
 * One field that the account may not see would make Salesforce refuse the whole question. So each question names only those that are there for it.
 */
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { BadInput } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { asText } from '../calls/html.ts'
import { attemptAt, CLOCKS_MS, isSameText, isText, isTooEarly, squeezed } from './common.ts'
import { type FieldType, noKind, type RecordField, type RecordKind, writtenFields } from './fields.ts'
import { base64Of, wholeOf } from './files.ts'
import type { AppFunction, FieldReader, FunctionParts, Prepare, PrepareParts } from './index.ts'

interface Kind {
  /** Our name for the number of such a record in an input. */
  one: 'case' | 'contact' | 'company' | 'lead' | 'opportunity' | 'record'
  /** As Salesforce calls it. Null: the input says it. */
  object: string | null
  /** Our names, and those of the fields. */
  fields: Readonly<Record<string, string>>
  /** Those that nobody writes. */
  fixed: readonly string[]
  /** What comes from a record that is linked, beside the field that links it. */
  linked: Readonly<Record<string, { by: string; path: string; object?: string }>>
  /** Where the words of a question are looked for. */
  words: string
}
const TIMES = { madeAt: 'CreatedDate', changedAt: 'LastModifiedDate' }
const OWNER = { ownerName: { by: 'OwnerId', path: 'Owner.Name' } }
const COMPANY = { companyName: { by: 'AccountId', path: 'Account.Name', object: 'Account' } }
const KINDS: readonly Kind[] = [
  {
    one: 'case', object: 'Case', words: 'Subject', fixed: ['number', 'isClosed', 'closedAt', 'madeAt', 'changedAt'],
    fields: { number: 'CaseNumber', subject: 'Subject', text: 'Description', status: 'Status', priority: 'Priority', origin: 'Origin', reason: 'Reason', type: 'Type', isClosed: 'IsClosed', customer: 'ContactId', company: 'AccountId', owner: 'OwnerId', form: 'RecordTypeId', mail: 'SuppliedEmail', name: 'SuppliedName', closedAt: 'ClosedDate', ...TIMES },
    linked: { customerName: { by: 'ContactId', path: 'Contact.Name', object: 'Contact' }, customerMail: { by: 'ContactId', path: 'Contact.Email', object: 'Contact' }, ...COMPANY, ...OWNER, formName: { by: 'RecordTypeId', path: 'RecordType.DeveloperName' } },
  },
  {
    one: 'contact', object: 'Contact', words: 'Name', fixed: ['name', 'madeAt', 'changedAt'],
    fields: { name: 'Name', firstName: 'FirstName', lastName: 'LastName', mail: 'Email', phone: 'Phone', mobile: 'MobilePhone', jobTitle: 'Title', company: 'AccountId', street: 'MailingStreet', city: 'MailingCity', postalCode: 'MailingPostalCode', country: 'MailingCountry', about: 'Description', owner: 'OwnerId', ...TIMES },
    linked: { ...COMPANY, ...OWNER },
  },
  {
    one: 'company', object: 'Account', words: 'Name', fixed: ['madeAt', 'changedAt'],
    fields: { name: 'Name', number: 'AccountNumber', type: 'Type', industry: 'Industry', phone: 'Phone', website: 'Website', employees: 'NumberOfEmployees', street: 'BillingStreet', city: 'BillingCity', postalCode: 'BillingPostalCode', country: 'BillingCountry', about: 'Description', owner: 'OwnerId', ...TIMES },
    linked: OWNER,
  },
  {
    one: 'lead', object: 'Lead', words: 'Name', fixed: ['name', 'isConverted', 'madeAt', 'changedAt'],
    fields: { name: 'Name', firstName: 'FirstName', lastName: 'LastName', companyName: 'Company', mail: 'Email', phone: 'Phone', jobTitle: 'Title', status: 'Status', source: 'LeadSource', isConverted: 'IsConverted', about: 'Description', owner: 'OwnerId', ...TIMES },
    linked: OWNER,
  },
  {
    one: 'opportunity', object: 'Opportunity', words: 'Name', fixed: ['isClosed', 'isWon', 'madeAt', 'changedAt'],
    fields: { name: 'Name', company: 'AccountId', amount: 'Amount', stage: 'StageName', closesOn: 'CloseDate', probability: 'Probability', isClosed: 'IsClosed', isWon: 'IsWon', about: 'Description', owner: 'OwnerId', ...TIMES },
    linked: { ...COMPANY, ...OWNER },
  },
  // any kind, also one that the company has made. Which fields it has says the package
  { one: 'record', object: null, words: 'Name', fixed: [], fields: { name: 'Name', ...TIMES }, linked: {} },
]
const CASE = KINDS[0]!
const ANY = KINDS.at(-1)!

// ── A question ──────────────────────────────────────────────────────────────────────────────

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,79}$/
const ID = /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/
/** The number of a record: 15 signs, and mostly three more that check them. */
function idOf(value: Json | undefined, what: string): string {
  if (typeof value !== 'string' || !ID.test(value.trim())) throw new BadInput(`"${what}" has to be the number of a record in Salesforce, with 15 or 18 letters and digits.`)
  return value.trim()
}
const ESCAPES: Readonly<Record<string, string>> = { '\\': '\\\\', "'": "\\'", '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' }
/** https://developer.salesforce.com/docs/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select_quotedstringescapes.htm */
const escaped = (text: string): string => text.replace(/[\\'\n\r\t\b\f]/g, (sign) => ESCAPES[sign]!).replace(/\p{Cc}/gu, ' ')
export const quoted = (text: string): string => `'${escaped(text)}'`
/** Behind LIKE, where "%" and "_" mean any sign unless they are escaped. */
const like = (text: string, before = '%', after = '%'): string => `'${before}${escaped(text).replace(/[%_]/g, '\\$&')}${after}'`

/** Not every reader of times refuses the 31st of February. */
const isDay = (value: string): boolean => /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(Date.parse(value)).toISOString().startsWith(value)

function moment(value: string, what: string): string {
  const at = Date.parse(value)
  if (Number.isNaN(at) || !isDay(value.slice(0, 10)) || !/T.*(?:Z|[+-]\d\d:?\d\d)$/.test(value)) throw new BadInput(`"${what}" has to be a time with its zone, such as "2027-03-31T08:00:00Z".`)
  return new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

const HOW = { same: '=', other: '!=', more: '>', less: '<', at_least: '>=', at_most: '<=' } as const
interface Condition { field: string; is: keyof typeof HOW | 'contains' | 'begins_with' | 'empty' | 'not_empty'; value?: string | null }

/** One condition on a field that Salesforce has named. A value that is no such thing is refused here, and never written into a question. */
function condition({ name, type, choices }: RecordField, { is, value = null }: Condition): string {
  if (is === 'empty' || is === 'not_empty') {
    if (type === 'other') throw new BadInput(`Nobody can ask for "${name}".`)
    return `${name} ${is === 'empty' ? '=' : '!='} null`
  }
  if (value === null || value === '') throw new BadInput(`The condition on "${name}" has no value. For a field without one, write "empty".`)
  const bad = (what: string) => new BadInput(`"${name}" ${what}.`)
  const isText = type === 'text' || type === 'choice'
  if (is === 'contains' || is === 'begins_with') {
    if (type === 'choices') return includes(name, value, choices)
    if (!isText) throw bad(`is no text, so nothing can be in it: ask with "same", "more" or "less"`)
    return `${name} LIKE ${like(value, is === 'contains' ? '%' : '')}`
  }
  const isOrdered = type === 'integer' || type === 'decimal' || type === 'date' || type === 'date-time'
  if (!['same', 'other'].includes(is) && !isOrdered) throw bad('has no order, so nothing in it is more or less')
  switch (type) {
    case 'text': case 'choice': return `${name} ${HOW[is]} ${quoted(value)}`
    case 'choices': return is === 'same' ? includes(name, value, choices) : `(NOT ${includes(name, value, choices)})`
    case 'record': return `${name} ${HOW[is]} ${quoted(idOf(value, name))}`
    case 'boolean':
      if (!['true', 'false'].includes(value)) throw bad('is true or false')
      return `${name} ${HOW[is]} ${value}`
    case 'integer': case 'decimal':
      if (!/^-?\d{1,18}(?:\.\d{1,18})?$/.test(value)) throw bad('is a number, such as "12.50"')
      return `${name} ${HOW[is]} ${value}`
    case 'date':
      if (!isDay(value)) throw bad('is a day, such as "2027-03-31"')
      return `${name} ${HOW[is]} ${value}`
    case 'date-time': return `${name} ${HOW[is]} ${moment(value, name)}`
    case 'other': throw new BadInput(`Nobody can ask for "${name}".`)
  }
}
function includes(name: string, value: string, choices: RecordField['choices'] = []): string {
  if (!choices.some((one) => one.value === value)) throw new BadInput(`"${name}" has no choice ${JSON.stringify(value.slice(0, 40))}.`)
  return `${name} INCLUDES (${quoted(value)})`
}

const objectOf = (kind: Kind, input: JsonObject): string => {
  const object = kind.object ?? input.object
  if (typeof object !== 'string' || !NAME.test(object)) throw new BadInput('"object" has to be the name of a kind of record in Salesforce, such as "Case" or "Machine__c".')
  return object
}

/** What a question gives back: our fields and those of the company, without the ones that this account may not see. Whoever reads the answer hears of them. */
async function columnsOf(kind: Kind, parts: PrepareParts, there: RecordKind): Promise<string[]> {
  const seen = new Set(there.fields.map(({ name }) => name))
  const usual = Object.entries(kind.fields)
  // not every kind has a name, and one of the company need not have what the others have
  const away = kind.object === null ? [] : usual.filter(([, field]) => !seen.has(field)).map(([name]) => name)
  const linked: string[] = []
  for (const [name, { by, path, object }] of Object.entries(kind.linked)) {
    if (!seen.has(by)) continue
    if (object === undefined || (await isSeen(parts, object, path.split('.')[1]!))) linked.push(path)
    else away.push(name)
  }
  if (away.length > 0) parts.note(`${away.map((name) => `"${name}"`).join(', ')} ${away.length === 1 ? 'is' : 'are'} missing: the account of the connection may not see ${away.length === 1 ? 'it' : 'them'} in Salesforce. This does not mean that ${away.length === 1 ? 'it is' : 'they are'} empty.`)
  return [...new Set(['Id', ...usual.map(([, field]) => field).filter((field) => seen.has(field)), ...linked, ...parts.own.filter((name) => seen.has(name))])]
}
async function isSeen({ fields }: PrepareParts, object: string, field: string): Promise<boolean> {
  try {
    return (await fields(object)).fields.some(({ name }) => name === field)
  } catch (error) {
    if (error instanceof BadInput) return false
    throw error
  }
}

/** The address of a question may have 16,384 signs, with what stands in front of it. */
const MOST_SIGNS = 15_000
function asked(columns: readonly string[], object: string, where: readonly string[], order: string): string {
  const question = `SELECT ${columns.join(', ')} FROM ${object}${where.length === 0 ? '' : ` WHERE ${where.join(' AND ')}`}${order}`
  if (encodeURIComponent(question).length > MOST_SIGNS) throw new BadInput('This question is too long for Salesforce. Ask with fewer or shorter conditions.')
  return question
}

/** A field of ours in a question. Hidden from this account, it can be no condition: "nothing found" would say something else. */
function fieldIn(there: RecordKind, name: string, ours = name): RecordField {
  const field = there.fields.find((one) => one.name === name)
  if (!field) throw new BadInput(`"${there.title}" has no field "${ours}" in Salesforce, or the account of the connection may not see it.`)
  return field
}

const listOf = <T>(value: Json | undefined): T[] => (Array.isArray(value) ? (value as T[]) : [])

const question = (kind: Kind): Prepare => async (parts) => {
  const { input, own, fields } = parts
  const object = objectOf(kind, input)
  const conditions = listOf<Condition & JsonObject>(input.conditions)
  const there = await fields(object, [...own, ...conditions.map(({ field }) => field)])
  const on = (name: string, is: Condition['is'], value: string) => condition(fieldIn(there, kind.fields[name] ?? name, name), { field: name, is, value })
  const where: string[] = []
  const words = isText(input.words) ? input.words.split(/[\s\p{Cc}]+/u).filter((word) => word !== '') : []
  if (words.length > 0) {
    if (words.length > 20) throw new BadInput('These are more than 20 words.')
    where.push(...words.map((word) => condition(fieldIn(there, kind.words, 'words'), { field: kind.words, is: 'contains', value: word })))
  }
  // the one who wrote may be in the list of contacts, or only in the case that the mail made
  if (kind === CASE && isText(input.mail)) {
    const ways = [...((await isSeen(parts, 'Contact', 'Email')) && there.fields.some(({ name }) => name === 'ContactId') ? ['Contact.Email'] : []), ...there.fields.filter(({ name }) => name === 'SuppliedEmail').map(({ name }) => name)]
    if (ways.length === 0) fieldIn(there, 'SuppliedEmail', 'mail')
    where.push(`(${ways.map((way) => `${way} = ${quoted((input.mail as string).trim())}`).join(' OR ')})`)
  }
  for (const name of Object.keys(kind.fields)) {
    const value = input[name]
    if (value === undefined || value === null || value === '' || (kind === CASE && name === 'mail')) continue
    where.push(name === 'form' ? await formIs(parts, object, String(value)) : on(name, 'same', String(value)))
  }
  if (isText(input.changedSince)) where.push(on('changedAt', 'at_least', input.changedSince))
  if (isText(input.madeSince)) where.push(on('madeAt', 'at_least', input.madeSince))
  where.push(...conditions.map((one) => condition(fieldIn(there, one.field), one)))
  if (where.length === 0 && kind.object !== null) throw new BadInput('Say what to look for: nothing here narrows the search.')
  const sortBy = isText(input.sortBy) ? fieldIn(there, kind.fields[input.sortBy] ?? input.sortBy, input.sortBy).name : there.fields.some(({ name }) => name === TIMES.madeAt) ? TIMES.madeAt : 'Id'
  return { question: asked(await columnsOf(kind, parts, there), object, where, ` ORDER BY ${sortBy} ${input.descending === false ? 'ASC' : 'DESC'} NULLS LAST`) }
}

/** Somebody who works long on a record can finish it with an older time, so what is just before is asked for once more. What came already is known by its name. */
const BEFORE_MS = 2 * 60_000
const since = ({ run }: Pick<PrepareParts, 'run'>): string => moment(new Date(Date.parse(run.since!) - BEFORE_MS).toISOString(), 'since')
const news = (kind: Kind, isChange: boolean): Prepare => async (parts) => {
  const object = objectOf(kind, parts.input)
  const there = await parts.fields(object, parts.own)
  const at = isChange ? TIMES.changedAt : TIMES.madeAt
  const where = [`${at} >= ${since(parts)}`]
  for (const name of Object.keys(kind.fields)) {
    const value = parts.input[name]
    if (isText(value)) where.push(name === 'form' ? await formIs(parts, object, value) : condition(fieldIn(there, kind.fields[name]!, name), { field: name, is: 'same', value }))
  }
  return { question: asked(await columnsOf(kind, parts, there), object, where, ` ORDER BY ${at} ASC`) }
}

// ── A record ────────────────────────────────────────────────────────────────────────────────

/** Without it, 2,000 records come at once, and one of them can have 32,000 signs in a single field. 200 is the smallest number it takes. */
const IN_PARTS = { 'Sforce-Query-Options': 'batchSize=200' }
/** All that a question finds. A question for more than one record says itself how many are enough. */
async function rowsOf({ ask }: Pick<PrepareParts, 'ask'>, question: string): Promise<JsonObject[]> {
  const found: JsonObject[] = []
  let { value } = await ask({ method: 'GET', path: '/query', query: { q: '${input.question}' }, headers: IN_PARTS }, { question })
  for (;;) {
    const { records, nextRecordsUrl: next } = value as { records: JsonObject[]; nextRecordsUrl?: string }
    if (!Array.isArray(records)) throw new TypeError('no records')
    found.push(...records)
    if (!isText(next) || records.length === 0) return found
    ;({ value } = await ask({ method: 'GET', path: '/query/{part}', headers: IN_PARTS }, { part: next.slice(next.lastIndexOf('/') + 1) }))
  }
}

const read = (kind: Kind): AppFunction => async (parts) => {
  const object = objectOf(kind, parts.input)
  const id = idOf(parts.input[kind.one], kind.one)
  const there = await parts.fields(object, parts.own)
  const [found] = await rowsOf(parts, asked(await columnsOf(kind, parts, there), object, [`Id = ${quoted(id)}`], ''))
  if (found) return found
  // Salesforce says it itself: there is no such record, or the account may not see it
  await parts.ask({ method: 'GET', path: '/sobjects/{object}/{id}', query: { fields: 'Id' } }, { object, id })
  throw new TypeError('a record that is there and cannot be found')
}

/** The form of a record that somebody calls by its name: "Return". Each has rules of its own over there. */
interface Form { id: string; name: string; title: string; isUsual: boolean }
async function formsOf({ ask }: Pick<PrepareParts, 'ask'>, object: string): Promise<Form[]> {
  const { value } = await ask({ method: 'GET', path: '/sobjects/{object}/describe' }, { object })
  const { recordTypeInfos: all } = value as unknown as { recordTypeInfos: Array<{ recordTypeId: string; name: string; developerName: string; available: boolean; active?: boolean; master?: boolean; defaultRecordTypeMapping?: boolean }> }
  return all.filter(({ available, active, master }) => available && active !== false && master !== true).map(({ recordTypeId: id, developerName: name, name: title, defaultRecordTypeMapping: isUsual }) => ({ id, name, title, isUsual: isUsual === true }))
}
async function formNamed(parts: Pick<PrepareParts, 'ask'>, object: string, asked: string): Promise<string> {
  const all = await formsOf(parts, object)
  const found = all.find(({ id, name }) => name === asked || id.slice(0, 15) === asked.slice(0, 15)) ?? all.find(({ title }) => title === asked)
  if (!found) throw new BadInput(`Salesforce has no form "${asked.slice(0, 80)}" for "${object}" here. ${all.length === 0 ? 'It has none.' : `There is ${all.map(({ name }) => `"${name}"`).join(', ')}.`}`)
  return found.id
}
const formIs = async (parts: PrepareParts, object: string, name: string): Promise<string> => `RecordTypeId = ${quoted(await formNamed(parts, object, name))}`

/** What is to be written, by the names of Salesforce, with its values. */
async function written(kind: Kind, parts: PrepareParts, isNew: boolean): Promise<JsonObject> {
  const { input, fields } = parts
  const { more } = input
  const own = typeof more === 'object' && more !== null && !Array.isArray(more) ? more : {}
  const usual = Object.fromEntries(Object.entries(kind.fields).flatMap(([name, field]): Array<[string, Json]> => (input[name] === undefined || kind.fixed.includes(name) ? [] : [[field, input[name]]])))
  const twice = Object.keys(own).find((name) => Object.hasOwn(usual, name))
  if (twice !== undefined) throw new BadInput(`"${twice}" stands in the input twice.`)
  const object = objectOf(kind, input)
  if (isText(usual.RecordTypeId)) usual.RecordTypeId = await formNamed(parts, object, usual.RecordTypeId)
  const there = await fields(object, Object.keys(own))
  // an account that may write nothing at all: Salesforce says it, with the right that is missing
  if (there.fields.every(({ isFixed }) => isFixed)) return { ...usual, ...own }
  const values = writtenFields(there, { ...usual, ...own }, { isNew })
  for (const { name, type } of there.fields) if (type === 'record' && isText(values[name])) values[name] = idOf(values[name], name)
  // it takes several choices as one text
  return Object.fromEntries(Object.entries(values).map(([name, value]) => [name, Array.isArray(value) ? value.join(';') : value]))
}

const made = (kind: Kind): Prepare => async (parts) => {
  const values = await written(kind, parts, true)
  if (Object.keys(values).length === 0) throw new BadInput('Say something about the new record: the input is empty.')
  return { object: objectOf(kind, parts.input), fields: values }
}
async function changes(kind: Kind, parts: PrepareParts): Promise<{ object: string; id: string; fields: JsonObject }> {
  const [object, id, fields] = [objectOf(kind, parts.input), idOf(parts.input[kind.one], kind.one), await written(kind, parts, false)]
  if (Object.keys(fields).length === 0) throw new BadInput('Say what to change: the input has nothing beside the number of the record.')
  return { object, id, fields }
}

/** Whether a record stands as the change wants it. Then it was made, and once more would change nothing. */
const changed = (kind: Kind): AppFunction => async (parts) => {
  const { object, id, fields: wanted } = await changes(kind, parts)
  const { value } = await parts.ask({ method: 'GET', path: '/sobjects/{object}/{id}', query: { fields: '${input.names}' } }, { object, id, names: Object.keys(wanted).join(',') })
  const there = value as JsonObject
  const types = new Map((await parts.fields(object)).fields.map(({ name, type }): [string, FieldType] => [name, type]))
  const isThere = ([name, one]: [string, Json]): boolean => {
    if (!Object.hasOwn(there, name)) throw new TypeError(`no ${name}`)
    const [now, type] = [there[name], types.get(name) ?? 'text']
    // amounts are rounded over there, to the places that their field has
    if (type === 'decimal' && typeof one === 'number' && typeof now === 'number') return Math.abs(one - now) < 0.01
    return type === 'record' ? String(one ?? '').slice(0, 15) === String(now ?? '').slice(0, 15) : isSameText(type, one === null ? '' : String(one), now)
  }
  return { found: Object.entries(wanted).every(isThere) ? [{ Id: id }] : [] }
}

/** Not there any more. When it was not there before either, the deletion has said so, and nobody asks here. */
const deleted = (object: string | null, one: string): AppFunction => async ({ input, ask }) => {
  const { status } = await ask({ method: 'GET', path: '/sobjects/{object}/{id}', query: { fields: 'Id' } }, { object: object ?? objectOf(ANY, input), id: idOf(input[one], one) }, { takes: [404] })
  return { found: status === 404 ? [{}] : [] }
}

// ── A case and its customer ────────────────────────────────────────────────────────────────

const MAIL_FIELDS = ['Id', 'Subject', 'TextBody', 'FromAddress', 'FromName', 'ToAddress', 'CcAddress', 'Incoming', 'HasAttachment', 'MessageDate', 'CreatedDate']
const COMMENT_FIELDS = ['Id', 'CommentBody', 'IsPublished', 'CreatedDate']
const seenOf = async ({ fields }: FunctionParts, object: string, names: readonly string[]): Promise<string[]> => {
  const there = new Set((await fields(object)).fields.map(({ name }) => name))
  return names.filter((name) => there.has(name))
}
/** So many of the newest messages are read. */
const MOST_MESSAGES = 500
/** The mails of a case, the newest first. One that was sent from somewhere else in Salesforce is only related to it. */
async function mailsOf(parts: FunctionParts, id: string, more: readonly string[] = [], most = MOST_MESSAGES): Promise<JsonObject[]> {
  const columns = await seenOf(parts, 'EmailMessage', MAIL_FIELDS)
  const all = await rowsOf(parts, asked(columns, 'EmailMessage', [`(ParentId = ${quoted(id)} OR RelatedToId = ${quoted(id)})`, ...more], ` ORDER BY CreatedDate DESC LIMIT ${most}`))
  // the HTML of a mail is long, and nobody needs it when the text stands beside it
  const bare = all.filter(({ TextBody: text }) => !isText(text)).slice(0, 100)
  if (bare.length === 0) return all
  const pages = new Map((await rowsOf(parts, `SELECT Id, HtmlBody FROM EmailMessage WHERE Id IN (${bare.map((one) => quoted(String(one.Id))).join(', ')}) LIMIT 100`)).map(({ Id: mail, HtmlBody: html }) => [mail, html]))
  return all.map((one) => (pages.has(one.Id) ? { ...one, HtmlBody: pages.get(one.Id) ?? null } : one))
}
async function commentsOf(parts: FunctionParts, id: string, more: readonly string[] = [], most = MOST_MESSAGES): Promise<JsonObject[]> {
  const columns = await seenOf(parts, 'CaseComment', COMMENT_FIELDS)
  return rowsOf(parts, asked([...columns, 'CreatedBy.Name'], 'CaseComment', [`ParentId = ${quoted(id)}`, ...more], ` ORDER BY CreatedDate DESC LIMIT ${most}`))
}
const textOf = ({ TextBody: text, HtmlBody: html }: JsonObject): string => (isText(text) ? text : isText(html) ? asText(html) : '')

const readMessages: AppFunction = async (parts) => {
  const id = idOf(parts.input.case, 'case')
  let mails: JsonObject[] = []
  try {
    mails = await mailsOf(parts, id)
  } catch (error) {
    // a company without mails for its cases has no such kind of record
    if (!(error instanceof BadInput)) throw error
  }
  const comments = await commentsOf(parts, id)
  // nothing was said yet, or there is no such case. Salesforce knows which
  if (mails.length + comments.length === 0) await parts.ask({ method: 'GET', path: '/sobjects/Case/{id}', query: { fields: 'Id' } }, { id })
  if (mails.length === MOST_MESSAGES || comments.length === MOST_MESSAGES) parts.note(`This case has very many messages: only the newest ${MOST_MESSAGES} mails and comments are here.`)
  const messages = [
    ...mails.map((one) => ({ message: one.Id!, kind: 'mail', subject: one.Subject ?? null, text: textOf(one), from: one.FromName ?? null, mail: one.FromAddress ?? null, to: one.ToAddress ?? null, isFromCustomer: one.Incoming === true, isPublic: true, hasFiles: one.HasAttachment === true, at: one.CreatedDate! })),
    ...comments.map((one) => ({ message: one.Id!, kind: 'comment', subject: null, text: one.CommentBody ?? '', from: (one.CreatedBy as JsonObject | null)?.Name ?? null, mail: null, to: null, isFromCustomer: false, isPublic: one.IsPublished === true, hasFiles: false, at: one.CreatedDate! })),
  ]
  return { messages: messages.sort((a, b) => String(a.at).localeCompare(String(b.at))) }
}

/** An answer goes to the customer of the case, and to nobody else: neither an input nor a model names an address. */
async function customerOf(parts: FunctionParts, id: string): Promise<{ to: string; subject: string }> {
  const there = new Set((await parts.fields('Case')).fields.map(({ name }) => name))
  const hasContact = there.has('ContactId') && (await isSeen(parts, 'Contact', 'Email'))
  const columns = ['Id', ...['Subject', 'SuppliedEmail'].filter((name) => there.has(name)), ...(hasContact ? ['Contact.Email'] : [])]
  const [found] = await rowsOf(parts, `SELECT ${columns.join(', ')} FROM Case WHERE Id = ${quoted(id)}`)
  if (!found) {
    await parts.ask({ method: 'GET', path: '/sobjects/Case/{id}', query: { fields: 'Id' } }, { id })
    throw new TypeError('a case that is there and cannot be found')
  }
  const to = [(found.Contact as JsonObject | null | undefined)?.Email, found.SuppliedEmail].find(isText)
  if (to === undefined) throw new BadInput('This case has no customer with a mail address that the account of the connection may see, so nobody knows where an answer would go.')
  return { to, subject: isText(found.Subject) ? found.Subject : 'Your request' }
}
const answerCase: AppFunction = async (parts) => {
  const { input } = parts
  const id = idOf(input.case, 'case')
  const { to, subject } = await customerOf(parts, id)
  const isOurs = isText(input.from)
  const { value } = await parts.ask({
    method: 'POST', path: '/actions/standard/emailSimple',
    body: { inputs: [{ recipientAddresses: '${input.to}', emailSubject: '${input.subject}', emailBody: '${input.text}', relatedRecordId: '${input.id}', logEmailOnSend: true, addThreadingTokenToSubject: true, ...(isOurs && { senderType: 'OrgWideEmailAddress', senderAddress: '${input.from}' }) }] },
  }, { to, id, text: input.text!, subject: isText(input.subject) ? input.subject : /^re:/i.test(subject) ? subject : `Re: ${subject}`, ...(isOurs && { from: input.from! }) })
  const [first] = value as unknown as Array<{ isSuccess?: boolean }>
  if (first?.isSuccess !== true) throw new TypeError('no word that it was sent')
  return { to }
}
/** What our attempt wrote: the same text, and not older than the attempt. The clock over there may be a little behind. */
async function writtenSince(parts: FunctionParts, all: (more: string) => Promise<JsonObject[]>, isOurs: (one: JsonObject) => boolean): Promise<JsonObject> {
  const from = moment(new Date(Date.parse(attemptAt(parts.run)) - CLOCKS_MS).toISOString(), 'attempt')
  const [found] = (await all(`CreatedDate >= ${from}`)).filter(isOurs)
  if (!found && isTooEarly(parts, CLOCKS_MS)) throw new BadInput('It may stand there in a moment. Nobody can say yet that it was not done.')
  return { found: found ? [found] : [] }
}
const answered: AppFunction = async (parts) => {
  const text = squeezed(String(parts.input.text))
  const id = idOf(parts.input.case, 'case')
  const { found } = await writtenSince(parts, (more) => mailsOf(parts, id, ['Incoming = false', more], 200), (one) => squeezed(textOf(one)).startsWith(text)) as { found: JsonObject[] }
  return { found: found.map(({ ToAddress: to }) => ({ to: to ?? null })) }
}
const commented = (isPublic: boolean): AppFunction => async (parts) => {
  const text = squeezed(String(parts.input.text))
  const id = idOf(parts.input.case, 'case')
  return writtenSince(parts, (more) => commentsOf(parts, id, [`IsPublished = ${isPublic}`, more], 200), (one) => squeezed(String(one.CommentBody ?? '')) === text)
}
/** The limit counts bytes, so a letter with an accent counts as two. */
const MOST_COMMENT_BYTES = 4_000
const comment: Prepare = ({ input }) => {
  if (new TextEncoder().encode(String(input.text)).length > MOST_COMMENT_BYTES) throw new BadInput(`"text" is too long: a comment in Salesforce has room for ${MOST_COMMENT_BYTES} bytes.`)
  return { case: idOf(input.case, 'case') }
}

const caseFiles: Prepare = ({ input }) => {
  const id = idOf(input.record, 'record')
  return { question: `SELECT ContentDocumentId, ContentDocument.Title, ContentDocument.FileExtension, ContentDocument.ContentSize, ContentDocument.LatestPublishedVersionId, ContentDocument.CreatedDate FROM ContentDocumentLink WHERE LinkedEntityId = ${quoted(id)} ORDER BY SystemModstamp DESC` }
}

/** 37 MB fit into one field as base64, and one request of ours holds 32 MB. */
const MOST_FILE_BYTES = 20_000_000
/** A file is there in versions. The number of the file, or of one version, and the newest one is read. */
const readFile: AppFunction = async (parts) => {
  const id = idOf(parts.input.file, 'file')
  const isVersion = id.startsWith('068')
  const [found] = await rowsOf(parts, `SELECT Id, ContentDocumentId, Title, PathOnClient, FileExtension, ContentSize FROM ContentVersion WHERE ${isVersion ? `Id = ${quoted(id)}` : `ContentDocumentId = ${quoted(id)} AND IsLatest = true`}`)
  if (!found) {
    await parts.ask({ method: 'GET', path: `/sobjects/${isVersion ? 'ContentVersion' : 'ContentDocument'}/{id}`, query: { fields: 'Id' } }, { id })
    throw new TypeError('a file that is there and cannot be found')
  }
  const { file } = await parts.ask({ method: 'GET', path: '/sobjects/ContentVersion/{version}/VersionData' }, { version: found.Id! }, { asFile: MOST_FILE_BYTES })
  if (!file) throw new TypeError('no file')
  // it calls every file a row of bytes
  const name = nameOfFile(found)
  return { file: found.ContentDocumentId!, content: parts.keep({ ...file, name, type: mediaTypeOf(name) }) }
}
function nameOfFile({ Title: title, PathOnClient: path, FileExtension: end }: JsonObject): string {
  if (isText(path)) return path.slice(path.lastIndexOf('/') + 1)
  const name = isText(title) ? title : 'file'
  return isText(end) && !name.toLowerCase().endsWith(`.${end.toLowerCase()}`) ? `${name}.${end}` : name
}
/** The file and its place at the record are made in one step, and once for one key. */
const addFile: AppFunction = async ({ input, ask, file }) => {
  const [record, given] = [idOf(input.record, 'record'), file(input.content)]
  const data = base64Of(await wholeOf(given, MOST_FILE_BYTES))
  const title = isText(input.title) ? input.title.trim() : given.name.replace(/\.[^.]{1,10}$/, '')
  const { value } = await ask(
    { method: 'POST', path: '/ui-api/records', headers: { 'Idempotency-Key': '${run.uuid4}' }, body: { apiName: 'ContentVersion', fields: { Title: '${input.title}', PathOnClient: '${input.name}', VersionData: '${input.data}', FirstPublishLocationId: '${input.record}' } } },
    { record, title: title.slice(0, 255), name: given.name, data },
  )
  return value as JsonObject
}

const task: Prepare = async (parts) => {
  const { title, text, dueOn, person, about, owner, priority } = parts.input
  const given = { Subject: title, Description: text, ActivityDate: dueOn, WhoId: person, WhatId: about, OwnerId: owner, Priority: priority }
  const there = await parts.fields('Task')
  const values = writtenFields({ ...there, fields: there.fields.map((one) => (one.name === 'Subject' ? { ...one, type: 'text' as const } : one)) }, Object.fromEntries(Object.entries(given).filter((one): one is [string, Json] => one[1] !== undefined)), { isNew: true })
  for (const name of ['WhoId', 'WhatId', 'OwnerId']) if (isText(values[name])) values[name] = idOf(values[name], name)
  return { fields: values }
}

// ── What there is to choose ─────────────────────────────────────────────────────────────────

const colleagues: Prepare = ({ input }) => ({
  question: `SELECT Id, Name, Username, Email, Title FROM User WHERE ${[
    "IsActive = true AND UserType = 'Standard'",
    ...(isText(input.words) ? input.words.trim().split(/\s+/).slice(0, 20).map((word) => `Name LIKE ${like(word)}`) : []),
    ...(isText(input.mail) ? [`Email = ${quoted(input.mail.trim())}`] : []),
  ].join(' AND ')} ORDER BY Name ASC`,
})
const forms: AppFunction = async (parts) => ({ forms: (await formsOf(parts, objectOf(ANY, parts.input))).map(({ name, title, isUsual }) => ({ form: name, title, isUsual })) })

interface ObjectName { name: string; label: string; queryable?: boolean; createable?: boolean; layoutable?: boolean; deprecatedAndHidden?: boolean; custom?: boolean }
async function objectsOf(ask: PrepareParts['ask']): Promise<ObjectName[]> {
  const { value } = await ask({ method: 'GET', path: '/sobjects' })
  // beside those that people work with, there are hundreds for the history, the shares and the feeds of each
  const all = (value as unknown as { sobjects: ObjectName[] }).sobjects.filter(({ queryable, layoutable, deprecatedAndHidden }) => queryable === true && layoutable === true && deprecatedAndHidden !== true)
  return [...all.filter(({ custom }) => custom), ...all.filter(({ custom }) => !custom)]
}
const objects: AppFunction = async ({ ask }) => ({ objects: (await objectsOf(ask)).map(({ name, label, custom }) => ({ object: name, title: label, isOwn: custom === true })) })

const each = <T>(prefix: string, make: (kind: Kind) => T): Record<string, T> => Object.fromEntries(KINDS.map((kind) => [`${prefix}${kind.one}`, make(kind)]))

export const PREPARE: Readonly<Record<string, Prepare>> = {
  ...each('find-', question), ...each('make-', made),
  ...each('change-', (kind): Prepare => async (parts) => ({ ...(await changes(kind, parts)) })),
  comment, 'list-files': caseFiles, 'make-task': task, 'find-colleagues': colleagues,
  'mail-came': (parts) => ({ question: `SELECT Id, ParentId, Parent.CaseNumber, Parent.Subject, Parent.ContactId, Parent.OwnerId, Subject, TextBody, FromAddress, FromName, HasAttachment, CreatedDate FROM EmailMessage WHERE Incoming = true AND ParentId != null AND CreatedDate >= ${since(parts)} ORDER BY CreatedDate ASC` }),
  ...Object.fromEntries(KINDS.flatMap((kind) => [[`${kind.one}-made`, news(kind, false)], [`${kind.one}-changed`, news(kind, true)]])),
}
export const RUN: Readonly<Record<string, AppFunction>> = {
  ...each('read-', read), ...each('changed-', changed), ...each('deleted-', ({ object, one }) => deleted(object, one)), 'deleted-task': deleted('Task', 'task'),
  'read-case-messages': readMessages, 'answer-case': answerCase, answered, noted: commented(false), 'commented-publicly': commented(true),
  'read-file': readFile, 'add-file': addFile, 'list-forms': forms, 'list-objects': objects,
}

interface Described {
  name: string
  label: string
  type: string
  length?: number
  nillable?: boolean
  createable?: boolean
  updateable?: boolean
  defaultedOnCreate?: boolean
  deprecatedAndHidden?: boolean
  picklistValues?: Array<{ value: string; label: string | null; active: boolean }>
  /** The kinds of records that it may name. */
  referenceTo?: string[]
  inlineHelpText?: string | null
}
const TYPES: Readonly<Record<string, FieldType>> = {
  id: 'record', string: 'text', textarea: 'text', email: 'text', phone: 'text', url: 'text', combobox: 'text', encryptedstring: 'text', int: 'integer', long: 'integer', double: 'decimal', currency: 'decimal', percent: 'decimal',
  boolean: 'boolean', date: 'date', datetime: 'date-time', picklist: 'choice', multipicklist: 'choices', reference: 'record',
}

export const FIELDS: FieldReader = {
  async kinds({ ask }) {
    return (await objectsOf(ask)).map(({ name, label }) => ({ kind: name, title: label }))
  },
  async of(kind, { ask }): Promise<RecordKind> {
    if (!NAME.test(kind)) throw noKind('Salesforce', kind)
    const { value } = await ask({ method: 'GET', path: '/sobjects/{kind}/describe' }, { kind })
    const { label, fields } = value as unknown as { label: string; fields: Described[] }
    const all = fields.filter(({ deprecatedAndHidden }) => deprecatedAndHidden !== true)
    // those of the company come first
    const isOwn = ({ name }: Described) => name.endsWith('__c')
    return { kind, title: label, fields: [...all.filter(isOwn), ...all.filter((one) => !isOwn(one))].map(fieldOf) }
  },
}
function fieldOf({ name, label, type, length = 0, nillable, createable, updateable, defaultedOnCreate, picklistValues = [], referenceTo = [], inlineHelpText }: Described): RecordField {
  const choices = picklistValues.filter(({ active }) => active).map(({ value, label: title }) => ({ value, title: title ?? value }))
  const known = TYPES[type] ?? 'other'
  // a field for choices without any takes every text
  const kind = known === 'choice' && choices.length === 0 ? 'text' : known
  return {
    name, title: label, type: kind,
    ...((kind === 'choice' || kind === 'choices') && { choices }),
    ...(kind === 'record' && referenceTo.length > 0 && { to: referenceTo.map((one) => ({ kind: one, key: one })) }),
    ...(kind === 'text' && length > 0 && { most: length }),
    ...(createable === true && nillable === false && defaultedOnCreate !== true && type !== 'boolean' && { isNeeded: true as const }),
    ...(createable !== true && updateable !== true && { isFixed: true as const }),
    ...(typeof inlineHelpText === 'string' && inlineHelpText !== '' && { about: inlineHelpText }),
  }
}
