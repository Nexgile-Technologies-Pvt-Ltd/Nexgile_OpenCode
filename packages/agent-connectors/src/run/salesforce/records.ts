/**
 * What every part of Salesforce needs: the kinds of records with our names for their fields, a question in SOQL, and what is written into a record.
 *
 * - SOQL: https://developer.salesforce.com/docs/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select.htm
 * - The fields: https://developer.salesforce.com/docs/platform/api-rest/guide/resources-sobject-describe.html
 *
 * A question is put together here and nowhere else. A name in it is one that Salesforce itself has named for this account, and a value stands in
 * quotes with every sign escaped, or has the form of its kind. So nothing of an input can become a part of the question.
 *
 * One field that the account may not see would make Salesforce refuse the whole question. So each question names only those that are there for it.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { isSameText, isText, textOrNull } from '../common.ts'
import { type FieldType, type RecordField, type RecordKind, writtenFields } from '../fields.ts'
import type { AppFunction, FunctionParts, Prepare, PrepareParts } from '../index.ts'

export interface Kind {
  /** Our name for the number of such a record in an input. */
  one: 'case' | 'contact' | 'company' | 'lead' | 'opportunity' | 'record' | 'campaign' | 'item' | 'task' | 'event'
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
  /** Its amounts have a currency, which only a company with more than one writes at the record. */
  hasMoney?: true
  /** What else an input can ask for, written as conditions: from when to when. */
  span?(input: JsonObject): string[]
}
export const TIMES = { madeAt: 'CreatedDate', changedAt: 'LastModifiedDate' }
export const OWNER = { ownerName: { by: 'OwnerId', path: 'Owner.Name' } }
export const COMPANY = { companyName: { by: 'AccountId', path: 'Account.Name', object: 'Account' } }
export const KINDS: readonly Kind[] = [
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
/** The kinds whose actions are functions, because Salesforce gives a part of what they say somewhere else. */
export const CAMPAIGN: Kind = {
  one: 'campaign', object: 'Campaign', words: 'Name', hasMoney: true, fixed: ['leads', 'converted', 'contacts', 'answers', 'opportunities', 'won', 'amount', 'amountWon', 'madeAt', 'changedAt'],
  fields: {
    name: 'Name', status: 'Status', type: 'Type', isActive: 'IsActive', startsOn: 'StartDate', endsOn: 'EndDate', budget: 'BudgetedCost', cost: 'ActualCost', expected: 'ExpectedRevenue', about: 'Description', partOf: 'ParentId', owner: 'OwnerId',
    leads: 'NumberOfLeads', converted: 'NumberOfConvertedLeads', contacts: 'NumberOfContacts', answers: 'NumberOfResponses', opportunities: 'NumberOfOpportunities', won: 'NumberOfWonOpportunities', amount: 'AmountAllOpportunities', amountWon: 'AmountWonOpportunities', ...TIMES,
  },
  linked: { partOfName: { by: 'ParentId', path: 'Parent.Name' }, ...OWNER },
}
/** A product of a deal. Which price it has over there goes by the price book, so whoever writes one says that beside it. */
export const ITEM: Kind = {
  one: 'item', object: 'OpportunityLineItem', words: 'Name', hasMoney: true, fixed: ['opportunity', 'product', 'listPrice', 'total'],
  fields: { opportunity: 'OpportunityId', product: 'Product2Id', quantity: 'Quantity', price: 'UnitPrice', listPrice: 'ListPrice', discount: 'Discount', total: 'TotalPrice', serviceOn: 'ServiceDate', about: 'Description' },
  linked: {},
}
export const CASE = KINDS[0]!
export const ANY = KINDS.at(-1)!

// ── A question ──────────────────────────────────────────────────────────────────────────────

export const NAME = /^[A-Za-z][A-Za-z0-9_]{0,79}$/
export const ID = /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/
/** The number of a record: 15 signs, and mostly three more that check them. */
export function idOf(value: Json | undefined, what: string): string {
  if (typeof value !== 'string' || !ID.test(value.trim())) throw new BadInput(`"${what}" has to be the number of a record in Salesforce, with 15 or 18 letters and digits.`)
  return value.trim()
}
export const ESCAPES: Readonly<Record<string, string>> = { '\\': '\\\\', "'": "\\'", '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' }
/** https://developer.salesforce.com/docs/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select_quotedstringescapes.htm */
export const escaped = (text: string): string => text.replace(/[\\'\n\r\t\b\f]/g, (sign) => ESCAPES[sign]!).replace(/\p{Cc}/gu, ' ')
export const quoted = (text: string): string => `'${escaped(text)}'`
/** Behind LIKE, where "%" and "_" mean any sign unless they are escaped. */
export const like = (text: string, before = '%', after = '%'): string => `'${before}${escaped(text).replace(/[%_]/g, '\\$&')}${after}'`

/** Not every reader of times refuses the 31st of February. */
export const isDay = (value: string): boolean => /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(Date.parse(value)).toISOString().startsWith(value)

export function moment(value: string, what: string): string {
  const at = Date.parse(value)
  if (Number.isNaN(at) || !isDay(value.slice(0, 10)) || !/T.*(?:Z|[+-]\d\d:?\d\d)$/.test(value)) throw new BadInput(`"${what}" has to be a time with its zone, such as "2027-03-31T08:00:00Z".`)
  return new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export const HOW = { same: '=', other: '!=', more: '>', less: '<', at_least: '>=', at_most: '<=' } as const
export interface Condition { field: string; is: keyof typeof HOW | 'contains' | 'begins_with' | 'empty' | 'not_empty'; value?: string | null }

/** One condition on a field that Salesforce has named. A value that is no such thing is refused here, and never written into a question. */
export function condition({ name, type, choices }: RecordField, { is, value = null }: Condition): string {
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
export function includes(name: string, value: string, choices: RecordField['choices'] = []): string {
  if (!choices.some((one) => one.value === value)) throw new BadInput(`"${name}" has no choice ${JSON.stringify(value.slice(0, 40))}.`)
  return `${name} INCLUDES (${quoted(value)})`
}

/** "Available only for organizations with the multicurrency feature enabled." */
export const CURRENCY = 'CurrencyIsoCode'

export const objectOf = (kind: Kind, input: JsonObject): string => {
  const object = kind.object ?? input.object
  if (typeof object !== 'string' || !NAME.test(object)) throw new BadInput('"object" has to be the name of a kind of record in Salesforce, such as "Case" or "Machine__c".')
  return object
}

/** What a question gives back: our fields and those of the company, without the ones that this account may not see. Whoever reads the answer hears of them. */
export async function columnsOf(kind: Kind, parts: PrepareParts, there: RecordKind): Promise<string[]> {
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
  return [...new Set(['Id', ...(kind.hasMoney && seen.has(CURRENCY) ? [CURRENCY] : []), ...usual.map(([, field]) => field).filter((field) => seen.has(field)), ...linked, ...parts.own.filter((name) => seen.has(name))])]
}
export async function isSeen({ fields }: PrepareParts, object: string, field: string): Promise<boolean> {
  try {
    return (await fields(object)).fields.some(({ name }) => name === field)
  } catch (error) {
    if (error instanceof BadInput) return false
    throw error
  }
}

/** The address of a question may have 16,384 signs, with what stands in front of it. */
export const MOST_SIGNS = 15_000
export function asked(columns: readonly string[], object: string, where: readonly string[], order: string): string {
  const question = `SELECT ${columns.join(', ')} FROM ${object}${where.length === 0 ? '' : ` WHERE ${where.join(' AND ')}`}${order}`
  if (encodeURIComponent(question).length > MOST_SIGNS) throw new BadInput('This question is too long for Salesforce. Ask with fewer or shorter conditions.')
  return question
}

/** A field of ours in a question. Hidden from this account, it can be no condition: "nothing found" would say something else. */
export function fieldIn(there: RecordKind, name: string, ours = name): RecordField {
  const field = there.fields.find((one) => one.name === name)
  if (!field) throw new BadInput(`"${there.title}" has no field "${ours}" in Salesforce, or the account of the connection may not see it.`)
  return field
}

export const listOf = <T>(value: Json | undefined): T[] => (Array.isArray(value) ? (value as T[]) : [])

export const question = (kind: Kind): Prepare => async (parts) => {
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
  where.push(...conditions.map((one) => condition(fieldIn(there, one.field), one)), ...(kind.span?.(input) ?? []))
  if (where.length === 0 && kind.object !== null) throw new BadInput('Say what to look for: nothing here narrows the search.')
  const sortBy = isText(input.sortBy) ? fieldIn(there, kind.fields[input.sortBy] ?? input.sortBy, input.sortBy).name : there.fields.some(({ name }) => name === TIMES.madeAt) ? TIMES.madeAt : 'Id'
  return { question: asked(await columnsOf(kind, parts, there), object, where, ` ORDER BY ${sortBy} ${input.descending === false ? 'ASC' : 'DESC'} NULLS LAST`) }
}

/** Somebody who works long on a record can finish it with an older time, so what is just before is asked for once more. What came already is known by its name. */
export const BEFORE_MS = 2 * 60_000
export const since = ({ run }: Pick<PrepareParts, 'run'>): string => moment(new Date(Date.parse(run.since!) - BEFORE_MS).toISOString(), 'since')
/** `also`: what else has to be true of a record that counts. */
export const news = (kind: Kind, isChange: boolean, also: (there: RecordKind, parts: PrepareParts) => string[] = () => []): Prepare => async (parts) => {
  const object = objectOf(kind, parts.input)
  const there = await parts.fields(object, parts.own)
  const at = isChange ? TIMES.changedAt : TIMES.madeAt
  const where = [`${at} >= ${since(parts)}`, ...also(there, parts)]
  for (const name of Object.keys(kind.fields)) {
    const value = parts.input[name]
    if (isText(value)) where.push(name === 'form' ? await formIs(parts, object, value) : condition(fieldIn(there, kind.fields[name]!, name), { field: name, is: 'same', value }))
  }
  return { question: asked(await columnsOf(kind, parts, there), object, where, ` ORDER BY ${at} ASC`) }
}

// ── A record ────────────────────────────────────────────────────────────────────────────────

/** Without it, 2,000 records come at once, and one of them can have 32,000 signs in a single field. 200 is the smallest number it takes. */
export const IN_PARTS = { 'Sforce-Query-Options': 'batchSize=200' }
const inParts = (size: number): Record<string, string> => (size === 200 ? IN_PARTS : { 'Sforce-Query-Options': `batchSize=${size}` })
/** All that a question finds. A question for more than one record says itself how many are enough. */
export async function rowsOf({ ask }: Pick<PrepareParts, 'ask'>, question: string, size = 200, path: '/query' | '/queryAll' = '/query'): Promise<JsonObject[]> {
  const found: JsonObject[] = []
  let { value } = await ask({ method: 'GET', path, query: { q: '${input.question}' }, headers: inParts(size) }, { question })
  for (;;) {
    const { records, nextRecordsUrl: next } = value as { records: JsonObject[]; nextRecordsUrl?: string }
    if (!Array.isArray(records)) throw new TypeError('no records')
    found.push(...records)
    if (!isText(next) || records.length === 0) return found
    ;({ value } = await ask({ method: 'GET', path: '/query/{part}', headers: inParts(size) }, { part: next.slice(next.lastIndexOf('/') + 1) }))
  }
}

export const read = (kind: Kind): AppFunction => async (parts) => {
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
export interface Form { id: string; name: string; title: string; isUsual: boolean }
export async function formsOf({ ask }: Pick<PrepareParts, 'ask'>, object: string): Promise<Form[]> {
  const { value } = await ask({ method: 'GET', path: '/sobjects/{object}/describe' }, { object })
  const { recordTypeInfos: all } = value as unknown as { recordTypeInfos: Array<{ recordTypeId: string; name: string; developerName: string; available: boolean; active?: boolean; master?: boolean; defaultRecordTypeMapping?: boolean }> }
  return all.filter(({ available, active, master }) => available && active !== false && master !== true).map(({ recordTypeId: id, developerName: name, name: title, defaultRecordTypeMapping: isUsual }) => ({ id, name, title, isUsual: isUsual === true }))
}
export async function formNamed(parts: Pick<PrepareParts, 'ask'>, object: string, asked: string): Promise<string> {
  const all = await formsOf(parts, object)
  const found = all.find(({ id, name }) => name === asked || id.slice(0, 15) === asked.slice(0, 15)) ?? all.find(({ title }) => title === asked)
  if (!found) throw new BadInput(`Salesforce has no form "${startOf(asked, 80)}" for "${object}" here. ${all.length === 0 ? 'It has none.' : `There is ${all.flatMap(({ name }) => (isText(name) ? [`"${name}"`] : [])).join(', ')}.`}`)
  return found.id
}
export const formIs = async (parts: PrepareParts, object: string, name: string): Promise<string> => `RecordTypeId = ${quoted(await formNamed(parts, object, name))}`

/** The fields that the input fills, and those of the company that stand in `more`. Nothing is asked for this. `given`: what the action puts beside it by itself. */
export function saidIn(kind: Kind, input: JsonObject, given: readonly string[] = []): { own: JsonObject; usual: JsonObject } {
  const { more } = input
  const own = typeof more === 'object' && more !== null && !Array.isArray(more) ? more : {}
  const usual = Object.fromEntries(Object.entries(kind.fields).flatMap(([name, field]): Array<[string, Json]> => (input[name] === undefined || kind.fixed.includes(name) ? [] : [[field, input[name]]])))
  const twice = Object.keys(own).find((name) => Object.hasOwn(usual, name) || given.includes(name) || (name === CURRENCY && kind.hasMoney && input.currency !== undefined))
  if (twice !== undefined) throw new BadInput(`"${twice}" stands in the input twice.`)
  return { own, usual }
}
/** What is to be written, by the names of Salesforce, with its values. */
export async function written(kind: Kind, parts: PrepareParts, isNew: boolean, given: readonly string[] = []): Promise<JsonObject> {
  const { input, fields } = parts
  const { own, usual } = saidIn(kind, input, given)
  const object = objectOf(kind, input)
  if (kind.hasMoney && isText(input.currency)) {
    if ((await fields(object)).fields.some(({ name }) => name === CURRENCY)) usual[CURRENCY] = input.currency
    else if ((await moneyOfCompany(parts)) !== input.currency) throw new BadInput(`This company has one currency in Salesforce, and it is not "${startOf(input.currency, 3)}". Leave "currency" out.`)
  }
  if (isText(usual.RecordTypeId)) usual.RecordTypeId = await formNamed(parts, object, usual.RecordTypeId)
  const there = await fields(object, Object.keys(own))
  // an account that may write nothing at all: Salesforce says it, with the right that is missing
  if (there.fields.every(({ isFixed }) => isFixed)) return { ...usual, ...own }
  const values = writtenFields(there, { ...usual, ...own }, { isNew, given })
  for (const { name, type } of there.fields) if (type === 'record' && isText(values[name])) values[name] = idOf(values[name], name)
  // it takes several choices as one text
  return Object.fromEntries(Object.entries(values).map(([name, value]) => [name, Array.isArray(value) ? value.join(';') : value]))
}

export const made = (kind: Kind): Prepare => async (parts) => {
  const values = await written(kind, parts, true)
  if (Object.keys(values).length === 0) throw new BadInput('Say something about the new record: the input is empty.')
  return { object: objectOf(kind, parts.input), fields: values }
}
export async function changes(kind: Kind, parts: PrepareParts): Promise<{ object: string; id: string; fields: JsonObject }> {
  const [object, id, fields] = [objectOf(kind, parts.input), idOf(parts.input[kind.one], kind.one), await written(kind, parts, false)]
  if (Object.keys(fields).length === 0) throw new BadInput('Say what to change: the input has nothing beside the number of the record.')
  return { object, id, fields }
}

/** Whether a record stands as the change wants it. Then it was made, and once more would change nothing. */
export const changed = (kind: Kind): AppFunction => async (parts) => {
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
export const deleted = (object: string | null, one: string): AppFunction => async ({ input, ask }) => {
  const { status } = await ask({ method: 'GET', path: '/sobjects/{object}/{id}', query: { fields: 'Id' } }, { object: object ?? objectOf(ANY, input), id: idOf(input[one], one) }, { takes: [404] })
  return { found: status === 404 ? [{}] : [] }
}

/** Two can be made one of these: https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_merge.htm. The number of a record begins with its kind. */
const MERGED: Readonly<Record<string, string>> = { '001': 'Account', '003': 'Contact', '00Q': 'Lead', '500': 'Case' }
/** One after the other: the one that was left can have been given up too. */
const MOST_IN_A_ROW = 10
/**
 * The record that is left. The other one lies in the recycle bin and names it there, for 15 days; after that Salesforce does not know the number any more.
 * https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/resources_queryall.htm
 */
export const leftOf: AppFunction = async ({ input, ask }) => {
  let id = idOf(input.record, 'record')
  const object = MERGED[id.slice(0, 3)]
  const passed: string[] = []
  while (object !== undefined && passed.length < MOST_IN_A_ROW) {
    const [found] = await rowsOf({ ask }, asked(['Id', 'IsDeleted', 'MasterRecordId'], object, [`Id = ${quoted(id)}`], ''), 200, '/queryAll')
    if (found?.IsDeleted !== true || !isText(found.MasterRecordId) || passed.includes(found.MasterRecordId)) break
    passed.push((id = found.MasterRecordId))
  }
  return { into: passed.at(-1) ?? null }
}
/** Two were made one since then. A merge only touches the one that is given up, so its last change says when that was. */
export const merges: AppFunction = async (parts) => {
  const object = String(parts.input.object)
  if (!Object.values(MERGED).includes(object)) throw new BadInput(`"object" is one of ${Object.values(MERGED).join(', ')}.`)
  const name = object === 'Case' ? 'MasterRecord.Subject' : 'MasterRecord.Name'
  const where = ['IsDeleted = true', 'MasterRecordId != null', `SystemModstamp >= ${since(parts)}`]
  const rows = await rowsOf(parts, asked(['Id', 'MasterRecordId', name, 'SystemModstamp'], object, where, ` ORDER BY SystemModstamp ASC LIMIT ${parts.limit + 1}`), 200, '/queryAll')
  return { merges: rows.map(({ Id: gone, MasterRecordId: record, MasterRecord: left, SystemModstamp: at }) => ({ object, gone: gone!, record: record!, name: textOrNull((left as JsonObject | null)?.[name.split('.')[1]!]), mergedAt: new Date(String(at)).toISOString() })) }
}

export const seenOf = async ({ fields }: FunctionParts, object: string, names: readonly string[]): Promise<string[]> => {
  const there = new Set((await fields(object)).fields.map(({ name }) => name))
  return names.filter((name) => there.has(name))
}

/**
 * The one currency of a company that has no other. Null: it has several, and each record says its own; or nobody may know.
 * https://developer.salesforce.com/docs/atlas.en-us.chatterapi.meta/chatterapi/connect_responses_features.htm
 */
export async function moneyOfCompany({ ask }: Pick<PrepareParts, 'ask'>): Promise<string | null> {
  const { status, value } = await ask({ method: 'GET', path: '/connect/organization' }, {}, { takes: [404] })
  const { features } = (status === 404 ? {} : value) as { features?: { multiCurrency?: boolean; defaultCurrencyIsoCode?: string | null } }
  return features?.multiCurrency === false && isText(features.defaultCurrencyIsoCode) ? features.defaultCurrencyIsoCode : null
}

/** Records with their currency, also where the company has only one and says it nowhere. */
export async function withMoney(parts: PrepareParts, kind: Kind, rows: JsonObject[]): Promise<JsonObject[]> {
  const isThere = (row: JsonObject): boolean => Object.entries(row).some(([name, value]) => typeof value === 'number' && !name.startsWith('NumberOf'))
  if (!kind.hasMoney || !rows.some((row) => !isText(row[CURRENCY]) && isThere(row))) return rows
  const currency = await moneyOfCompany(parts)
  return rows.map((row) => (isText(row[CURRENCY]) || currency === null ? row : { ...row, [CURRENCY]: currency }))
}
/** `find-…` of a kind with amounts: so many as are wanted, and one more. */
export const found = (kind: Kind): AppFunction => async (parts) => {
  const { question: asks } = (await question(kind)(parts)) as { question: string }
  return { found: await withMoney(parts, kind, await rowsOf(parts, `${asks} LIMIT ${parts.limit + 1}`)) }
}
export const readWithMoney = (kind: Kind): AppFunction => async (parts) => (await withMoney(parts, kind, [(await read(kind)(parts)) as JsonObject]))[0]!

/** Numbers of one kind in a condition. */
export const among = (field: string, ids: readonly string[]): string => `${field} IN (${ids.map(quoted).join(', ')})`
export const isSameId = (a: Json | undefined, b: Json | undefined): boolean => typeof a === 'string' && typeof b === 'string' && a.slice(0, 15) === b.slice(0, 15)
