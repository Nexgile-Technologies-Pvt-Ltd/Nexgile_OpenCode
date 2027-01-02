/**
 * A made-up Salesforce (CNX-8, #2016): cases with mails, comments and files, contacts, accounts, leads, opportunities, tasks and a kind of record
 * that the company has made, questions in SOQL, rights for single fields, the limit of a day, records that are made once for one key, and the
 * sign-in of a person, of a program and with a certificate.
 *
 * An action can send a mail to a customer. So the state has a list of `mails`: a comment that stands there would be a mistake that nobody can take
 * back. Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { createHash, createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { BadCommand, bearerOf, filesIn, formOf, isRecord, jsonOf, onlyFields, partsOf, PEOPLE, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person } from './core.ts'
import { COMPANIES, customerOf, CUSTOMERS, DeskSignIn, maybeText, type SignedIn } from './desk.ts'
import { html, readJwt, signedBy } from './oauth.ts'
import { described, type Field, type Kind, kindOf, KINDS, wholeId } from './salesforce/objects.ts'
import { DOCS, json, No, type Row } from './salesforce/no.ts'
import { Reports } from './salesforce/reports.ts'
import { Sales, type Wrong } from './salesforce/sales.ts'
import { isKnown, searched } from './salesforce/search.ts'
import { called, callIn, fault } from './salesforce/soap.ts'
import { begun } from './salesforce/seeds.ts'
import { ask, type AskedObject, shortId, SoqlError, type Value } from './salesforce/soql.ts'

export const DEV_SALESFORCE = {
  /** `https://fabrikam.my.salesforce.com`: every company has its own address. */
  site: 'fabrikam',
  clientId: '3MVG9made_up_salesforce_client',
  clientSecret: 'made-up-salesforce-client-secret',
  scopes: ['api', 'refresh_token', 'offline_access', 'openid', 'id', 'full'],
  organization: '00D000000000001EAA',
} as const
const HOST = `${DEV_SALESFORCE.site}.my.salesforce.com`
const LOGIN = 'login.salesforce.com'
const VERSION = 'v69.0'
const DATA = `/services/data/${VERSION}`
const DAY_CALLS = 100_000
const DAY_MS = 86_400_000
/** "auto-expires after 30 days" */
const KEYS_MS = 30 * DAY_MS
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const JWT_GRANT = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
/** Those who work in this Salesforce. A viewer reads and writes nothing. */
const USERS = PEOPLE.filter(({ outside, email }) => !outside && email.endsWith('@acme.test'))
const READS_ONLY = 'victor'
const ADMINISTRATOR = 'adam'
/** Everybody else has the right "Marketing User", which whoever changes a campaign needs. */
const NO_MARKETING = 'eddie'
/** "The search index is updated a little later" */
const SEARCH_BEHIND_MS = 60_000
const MOST_AT_ONCE = 200
/** So long the recycle bin keeps a record: https://help.salesforce.com/s/articleView?id=xcloud.home_delete.htm */
const BIN_MS = 15 * DAY_MS
/** Mails to addresses outside, in one day. */
const DAY_MAILS = 5_000
const ADDED = ['string', 'currency', 'double', 'date', 'datetime', 'boolean', 'int', 'reference'] as const
const QUEUES = [['Support', 'Support'], ['Reklamationen', 'Returns']] as const

interface Problem { code: string; message: string; field?: Field }
const sum = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex')

/** The last day of the quarter, as a new deal from a lead gets it. */
const endOfQuarter = (now: Date): string => new Date(Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3 + 3, 0)).toISOString().slice(0, 10)

export function createSalesforce(around: Around): AppService {
  const { now } = around
  const signIn = new DeskSignIn(now, { system: 'salesforce', title: 'Salesforce', clientId: DEV_SALESFORCE.clientId, clientSecret: DEV_SALESFORCE.clientSecret, scopes: DEV_SALESFORCE.scopes, between: ' ', lasts: 7200, itself: ADMINISTRATOR })
  let rows: Map<string, Map<string, Row>>
  /** What was deleted, and what was given up when two records were made one. Only a question to "queryAll" sees it. */
  let bin: Map<string, { kind: Kind; row: Row; at: number }>
  let files: Map<string, Uint8Array>
  let mails: Array<{ to: string; cc?: string; subject: string; text: string; from: string; record: string | null; html?: true; files?: string[] }>
  let once: Map<string, { by: string; request: string; answer: Answer; until: number }>
  /** `mia/Case.Margin__c`: a field that somebody may not see. */
  let hidden: Set<string>
  /** What an administrator has not turned on: for everybody who asks, there is no such kind. */
  let off: Set<string>
  /** Of these kinds, somebody sees only the records that they own ("Private" under the sharing settings). An administrator sees all. */
  let owned: Set<string>
  /** Fields that an administrator has added since. */
  let added: Map<string, Field[]>
  let certificates: KeyObject[]
  let locators: Map<string, Array<Record<string, unknown>>>
  let day: { began: number; used: number }
  /** A key whose first request still runs, for so many more calls. */
  let running: number
  let reports: Reports
  let sales: Sales
  /** Records that an approval over there holds. */
  let locked: Set<string>
  /** Somebody else writes these at the moment: so many tries still meet them. */
  let busy: Map<string, number>
  /** What the search knew from the beginning. */
  let searchable: Set<string>
  let mailsLeft: number
  /** The money of the company, the usual one first, and how much of it is one of the first. */
  let currencies: Record<string, number>

  const at = () => now().toISOString()
  const shownTime = (value: string): string => new Date(value).toISOString().replace('Z', '+0000')
  const kindSeen = (name: string): Kind | null => { const kind = kindOf(name); return kind && !off.has(kind.name) ? kind : null }
  const kindIn = (name: string): Kind => {
    const kind = kindSeen(name)
    if (!kind) throw new No(404, 'NOT_FOUND', 'The requested resource does not exist')
    return kind
  }
  const rowsOf = (kind: Kind): Map<string, Row> => rows.get(kind.name)!
  const named = (name: string): Kind => kindOf(name)!
  /** "Available only for organizations with the multicurrency feature enabled." */
  const moneyOf = ({ fields }: Kind): Field[] => (Object.keys(currencies).length > 1 && fields.some(({ type }) => type === 'currency') ? [{ name: 'CurrencyIsoCode', label: 'Currency', type: 'picklist', length: 3, choices: Object.keys(currencies).map((one) => [one, one] as const), isStrict: true, usual: Object.keys(currencies)[0]! }] : [])
  const fieldsOf = (kind: Kind, person: Person | null): Field[] => [...kind.fields, ...moneyOf(kind), ...(added.get(kind.name) ?? [])].filter(({ name }) => person === null || !hidden.has(`${person.key}/${kind.name}.${name}`))
  const userId = ({ key }: Person): string => wholeId('005', USERS.findIndex((one) => one.key === key) + 1)
  const queueId = (name: string): string => wholeId('00G', QUEUES.findIndex(([label]) => label === name) + 1)
  const addressOf = (kind: string, id: string): string => `${DATA}/sobjects/${kind}/${id}`

  function put(kind: Kind, values: Readonly<Record<string, Value>>, by: Person | null, id = wholeId(kind.prefix, 1000 + around.next())): Row {
    const row: Row = new Map([...kind.fields, ...moneyOf(kind)].map(({ name, usual }) => [name, usual ?? null]))
    row.set('Id', id)
    if (kind.fields.some(({ name }) => name === 'OwnerId')) row.set('OwnerId', userId(by ?? USERS[0]!))
    const time = at()
    for (const name of ['CreatedDate', 'LastModifiedDate', 'SystemModstamp']) if (row.has(name)) row.set(name, time)
    if (row.has('CreatedById')) row.set('CreatedById', userId(by ?? USERS[0]!))
    if (kind.name === 'Case') row.set('CaseNumber', String(1000 + rowsOf(kind).size + 1).padStart(8, '0'))
    if (kind.forms) row.set('RecordTypeId', kind.forms[0]!.id)
    rowsOf(kind).set(shortId(id), row)
    fill(kind, row, values)
    return row
  }
  /** What follows from the values that somebody has written. */
  function fill({ name }: Kind, row: Row, values: Readonly<Record<string, Value>>): void {
    for (const [field, value] of Object.entries(values)) row.set(field, value === '' ? null : value)
    if (name === 'Contact' || name === 'Lead') row.set('Name', [row.get('FirstName'), row.get('LastName')].filter(Boolean).join(' '))
    if (name === 'Case') {
      const isClosed = row.get('Status') === 'Closed'
      if (isClosed !== row.get('IsClosed')) row.set('ClosedDate', isClosed ? at() : null)
      row.set('IsClosed', isClosed)
      // "If AccountId isn't specified, the account of the contact is taken"
      if (values.ContactId && values.AccountId === undefined) row.set('AccountId', find(String(values.ContactId))?.row.get('AccountId') ?? null)
    }
    if (name === 'Opportunity') {
      row.set('IsClosed', String(row.get('StageName')).startsWith('Closed'))
      row.set('IsWon', row.get('StageName') === 'Closed Won')
    }
    if (name === 'Task') {
      const isClosed = row.get('Status') === 'Completed'
      if (isClosed !== row.get('IsClosed')) row.set('CompletedDateTime', isClosed ? at() : null)
      row.set('IsClosed', isClosed)
    }
  }
  function find(id: string, to?: readonly string[]): { kind: Kind; row: Row } | null {
    // a note and its file have the same number, and `to` says which of the two is meant
    for (const kind of KINDS) if (id.startsWith(kind.prefix) && (to?.includes(kind.name) ?? true) && rowsOf(kind).has(shortId(id))) return { kind, row: rowsOf(kind).get(shortId(id))! }
    return null
  }

  function reset(): void {
    signIn.reset()
    rows = new Map(KINDS.map(({ name }) => [name, new Map<string, Row>()]))
    bin = new Map()
    files = new Map()
    mails = []
    once = new Map()
    hidden = new Set(PEOPLE.filter(({ key }) => key !== 'olivia').map(({ key }) => `${key}/Case.Margin__c`))
    off = new Set()
    owned = new Set()
    signIn.program.itself = ADMINISTRATOR
    added = new Map()
    certificates = []
    locators = new Map()
    day = { began: now().getTime(), used: 0 }
    running = 0
    currencies = { EUR: 1 }
    locked = new Set()
    busy = new Map()
    mailsLeft = DAY_MAILS
    sales = new Sales({
      now, rows: (kind) => rowsOf(named(kind)), row: (id) => find(String(id ?? ''))?.row ?? null, kindOf: (id) => find(String(id ?? ''))?.kind.name ?? null, currencies: () => Object.keys(currencies),
      put: (kind, values, by, id) => put(named(kind), values, by === null ? null : personOf(by), id),
    })
    reports = new Reports({
      now, rows: (kind) => [...rowsOf(kindOf(kind)!).values()], row: (id) => find(id)?.row ?? null, sees: (key, kind, field) => !hidden.has(`${key}/${kind}.${field}`), rates: () => currencies,
      put: (kind, values) => String(put(kindOf(kind)!, values, null).get('Id')), drop: (id) => { const there = find(id); if (there) rowsOf(there.kind).delete(shortId(id)) },
    })
    for (const person of USERS) put(kindOf('User')!, { Name: person.name, Username: person.email, Email: person.email, IsActive: true, UserType: 'Standard' }, null, userId(person))
    for (const [name, developer] of QUEUES) put(kindOf('Group')!, { Name: name, DeveloperName: developer, Type: 'Queue' }, null, queueId(name))
    for (const { name, forms = [] } of KINDS) for (const form of forms) put(kindOf('RecordType')!, { Name: form.label, DeveloperName: form.name, SobjectType: name, IsActive: true }, null, form.id)
    COMPANIES.forEach(({ key, name, domain }, index) => put(kindOf('Account')!, { Name: name, Website: `https://${domain}`, Type: 'Customer', BillingCity: 'Berlin', BillingCountry: 'Germany', Contract_Level__c: key === 'kunde' ? 'Gold' : null }, null, wholeId('001', index + 1)))
    CUSTOMERS.forEach(({ name, email, phone, company, language }, index) => {
      const [first, ...last] = name.split(' ')
      put(kindOf('Contact')!, { FirstName: first!, LastName: last.join(' '), Email: email, Phone: phone || null, AccountId: company === null ? null : wholeId('001', COMPANIES.findIndex(({ key }) => key === company) + 1), Language__c: language }, null, wholeId('003', index + 1))
    })
    const machine = put(kindOf('Machine__c')!, { Name: 'Printer X-17', Place__c: 'Hall 3', Built__c: 2024, Account__c: wholeId('001', 1) }, null, wholeId('a01', 1))
    beginCase({ customer: 'kim', subject: 'Hilfe, mein Drucker brennt! 🔥', text: 'Die Farben sind sehr schön.\nWas soll ich tun?', origin: 'Email', priority: 'High', fields: { Contract_Level__c: 'Gold', Serial_Number__c: 'X-17', Refund__c: 49.9, Machines__c: 'Printer;Phone', Machine__c: String(machine.get('Id')), Margin__c: 12.5 } })
    beginCase({ customer: 'una', subject: "Order \"2027/03\" isn't here", text: "Where is my order? It's been two weeks.", origin: 'Web', owner: 'eddie' })
    beginCase({ customer: 'otto', subject: '100% broken_again', text: 'I would like my money back.', status: 'Closed' })
    create(named('Opportunity'), { Name: 'Zehn Drucker', AccountId: wholeId('001', 1), Amount: 12_000.5, StageName: 'Negotiation', CloseDate: '2027-06-30', Probability: 60 }, USERS[2]!)
    put(kindOf('Lead')!, { FirstName: 'Vera', LastName: 'Vogel', Company: 'Vogel & Co', Email: 'vera@vogel.test', LeadSource: 'Web' }, USERS[2]!)
    begun({ put: (kind, values, id) => create(named(kind), values, USERS[2]!, id), fixed: (kind, values) => String(put(named(kind), values, null).get('Id')) })
    searchable = new Set(KINDS.flatMap((kind) => [...rowsOf(kind).keys()]))
    const stages = reports.add({ name: 'Pipeline by stage', about: 'Opportunity', sums: ['s!AMOUNT', 'RowCount'] })
    reports.board({ name: 'Sales at a glance', reports: [stages] })
  }
  const contactIn = (input: Input): Row => {
    const { email } = customerOf(input.customer ?? 'kim')
    return [...rowsOf(kindOf('Contact')!).values()].find((row) => row.get('Email') === email)!
  }
  function beginCase(input: Input): Row {
    onlyFields(input, 'customer', 'subject', 'text', 'status', 'priority', 'origin', 'owner', 'type', 'fields')
    const kind = kindOf('Case')!
    const contact = contactIn(input)
    const own = input.fields ?? {}
    if (!isRecord(own)) throw new BadCommand('fields is an object such as { "Contract_Level__c": "Gold" }')
    const form = kind.forms!.find(({ name }) => name === (maybeText(input, 'type') ?? 'Question'))
    if (!form) throw new BadCommand(`type is one of ${kind.forms!.map(({ name }) => name).join(', ')}`)
    const values = {
      Subject: textIn(input, 'subject'), Description: maybeText(input, 'text') ?? null, Status: maybeText(input, 'status') ?? 'New', Priority: maybeText(input, 'priority') ?? 'Medium', Origin: maybeText(input, 'origin') ?? 'Email',
      ContactId: contact.get('Id')!, RecordTypeId: form.id, ...(input.owner !== undefined && { OwnerId: userId(personOf(input.owner)) }), ...own,
    } as Record<string, Value>
    const [problem] = problemsOf(kind, values, null, true).problems
    if (problem) throw new BadCommand(problem.message)
    return put(kind, values, null)
  }

  // ── What can be written ──────────────────────────────────────────────────────────────

  /** `person` null: from inside, where nobody looks at the rights. */
  function problemsOf(kind: Kind, given: Readonly<Record<string, unknown>>, person: Person | null, isNew: boolean, row: Row | null = null): { values: Record<string, Value>; problems: Problem[] } {
    const fields = fieldsOf(kind, person)
    const values: Record<string, Value> = {}
    const problems: Problem[] = []
    for (const [name, value] of Object.entries(given)) {
      const field = fields.find((one) => one.name.toLowerCase() === name.toLowerCase())
      if (!field) throw new No(400, 'INVALID_FIELD', `No such column '${name}' on sobject of type ${kind.name}`)
      if (person && (field.written === 'fixed' || (field.written === 'once' && !isNew))) throw new No(400, 'INVALID_FIELD_FOR_INSERT_UPDATE', `Unable to create/update fields: ${field.name}. Please check the security settings of this field and verify that it is read/write for your profile or permission set.`, { fields: [field.name] })
      const wrong = wrongIn(field, value)
      if (typeof wrong === 'string') problems.push({ field, ...split(wrong) })
      else values[field.name] = wrong.value
    }
    if (isNew) {
      const missing = fields.filter(({ name, isNeeded }) => isNeeded === true && (values[name] ?? null) === null && !problems.some(({ field }) => field?.name === name))
      for (const field of missing) problems.push({ code: 'REQUIRED_FIELD_MISSING', message: `Required fields are missing: [${field.name}]`, field })
    }
    const form = kind.forms?.find(({ id }) => shortId(id) === shortId(String(values.RecordTypeId ?? row?.get('RecordTypeId') ?? kind.forms![0]!.id)))
    if (kind.forms && !form) problems.push({ code: 'INVALID_CROSS_REFERENCE_KEY', message: 'Record Type ID: this ID value isn\'t valid for the user', field: fields.find(({ name }) => name === 'RecordTypeId')! })
    const needs = form?.needs
    if (needs && ((Object.hasOwn(values, needs.field) ? values[needs.field] : row?.get(needs.field)) ?? null) === null) problems.push({ code: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: needs.says })
    return { values, problems }
  }
  const split = (text: string): { code: string; message: string } => ({ code: text.slice(0, text.indexOf(' ')), message: text.slice(text.indexOf(' ') + 1) })
  function wrongIn({ label, name, type, length, digits, choices, isStrict, to = [], isList }: Field, value: unknown): string | { value: Value } {
    if (value === null || value === '') return { value: null }
    if (isList) return Array.isArray(value) && value.every((one) => typeof one === 'string' && ['Contact', 'Lead', 'User'].includes(find(one)?.kind.name ?? '')) ? { value: value.join(';') } : `INVALID_CROSS_REFERENCE_KEY ${label}: invalid cross reference id`
    const text = String(value)
    const malformed = () => `JSON_PARSER_ERROR Cannot deserialize instance of ${type} from ${typeof value === 'string' ? 'VALUE_STRING' : typeof value === 'boolean' ? 'VALUE_FALSE' : 'START_OBJECT'} value ${text.slice(0, 40)}`
    if (typeof value === 'object') return malformed()
    if (type === 'boolean') return typeof value === 'boolean' ? { value } : malformed()
    if (type === 'int' || type === 'double' || type === 'currency' || type === 'percent') {
      const number = typeof value === 'number' ? value : /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : Number.NaN
      if (Number.isNaN(number) || (type === 'int' && !Number.isInteger(number))) return malformed()
      if (digits && Math.abs(number) >= 10 ** digits[0]) return `NUMBER_OUTSIDE_VALID_RANGE ${label}: value outside of valid range on numeric field: ${text}`
      // the last places are rounded, and nobody hears of it
      return { value: digits ? Number(number.toFixed(digits[1])) : number }
    }
    if (type === 'date') return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(text)) ? { value: text } : malformed()
    if (type === 'datetime') return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)$/.test(text) ? { value: new Date(text.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')).toISOString() } : malformed()
    if (type === 'reference') {
      if (!/^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/.test(text)) return `MALFORMED_ID ${label}: id value of incorrect type: ${text.slice(0, 40)}`
      const there = find(text, to) ?? find(text)
      if (!there || (name !== 'RecordTypeId' && !to.includes(there.kind.name))) return `${there ? 'FIELD_INTEGRITY_EXCEPTION' : 'INVALID_CROSS_REFERENCE_KEY'} ${label}: ${there ? 'id value of incorrect type' : 'invalid cross reference id'}: ${text}`
      return { value: String(there.row.get('Id')) }
    }
    if (typeof value !== 'string') return type === 'base64' || type === 'picklist' ? malformed() : { value: text }
    if (type === 'email' && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(text)) return `INVALID_EMAIL_ADDRESS ${label}: invalid email address: ${text}`
    if (isStrict) for (const one of type === 'multipicklist' ? text.split(';') : [text]) if (!choices!.some(([known]) => known === one)) return `INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST ${label}: bad value for restricted picklist field: ${one}`
    if (length !== undefined && type !== 'base64' && [...text].length > length) return `STRING_TOO_LONG ${label}: data value too large: ${text.slice(0, 40)}… (max length=${length})`
    return { value: text }
  }
  /** As the first interface says it: the first thing that is wrong. */
  const refuseFirst = ([problem]: Problem[]): void => {
    if (problem) throw new No(400, problem.code, problem.message, { fields: problem.field ? [problem.field.name] : [] })
  }
  /** As the interface for people says it: one sentence that says little, and then what is wrong, field by field. */
  function refuseAll(problems: Problem[], isNew: boolean): void {
    if (problems.length === 0) return
    const one = ({ code, message, field }: Problem) => ({ constituentField: null, duplicateRecordError: null, errorCode: code, field: field?.name ?? null, fieldLabel: field?.label ?? null, message: code === 'REQUIRED_FIELD_MISSING' ? 'Complete this field.' : message })
    const fieldErrors: Record<string, unknown[]> = {}
    for (const problem of problems) if (problem.field) (fieldErrors[problem.field.name] ??= []).push(one(problem))
    throw new No(400, 'INVALID_INPUT', `An error occurred while trying to ${isNew ? 'create' : 'update'} the record. Please try again.`, { output: { errors: problems.filter(({ field }) => !field).map(one), fieldErrors } })
  }
  const mayWrite = ({ key }: Person): boolean => key !== READS_ONLY
  const mayChange = (person: Person, { isFixed, forMarketing }: Kind): boolean => mayWrite(person) && !isFixed && !(forMarketing && person.key === NO_MARKETING)
  function needRight(person: Person, kind: Kind): void {
    if (!mayWrite(person)) throw new No(403, 'INSUFFICIENT_ACCESS_OR_READONLY', `insufficient access rights on object id`)
    if (kind.forMarketing && person.key === NO_MARKETING) throw new No(403, 'INSUFFICIENT_ACCESS_OR_READONLY', 'insufficient access rights on object id: you need the "Marketing User" right')
    if (kind.isFixed || ['User', 'Group', 'RecordType'].includes(kind.name)) throw new No(403, 'INSUFFICIENT_ACCESS_OR_READONLY', `entity type cannot be changed: ${kind.label}`)
  }
  function touched(kind: Kind, row: Row, values: Record<string, Value>): void {
    fill(kind, row, values)
    for (const name of ['LastModifiedDate', 'SystemModstamp']) if (row.has(name)) row.set(name, at())
  }
  const problemOf = ({ code, message }: Wrong): Problem => ({ code, message })
  /** One new record, as every interface makes it. Not from inside: then nobody looks at the rules. */
  function create(kind: Kind, values: Record<string, Value>, person: Person | null, id?: string): Row {
    const row = put(kind, values, person, id)
    after(kind, row, person)
    sales.after(kind.name, row, null, person?.key ?? null)
    return row
  }
  function change(kind: Kind, row: Row, values: Record<string, Value>, person: Person | null): void {
    const before = new Map(row)
    // "Amount" of a deal with products is their sum, and what somebody writes there is ignored
    const { Amount: _, ...others } = values
    touched(kind, row, kind.name === 'Opportunity' && row.get('HasOpportunityLineItem') === true ? others : sales.meant(kind.name, values, row))
    sales.after(kind.name, row, before, person?.key ?? null)
  }
  function remove(kind: Kind, row: Row, person: Person | null): void {
    const id = shortId(String(row.get('Id')))
    rowsOf(kind).delete(id)
    throwAway(id, kind, row, null)
    sales.gone(kind.name, row, person?.key ?? null)
  }
  function throwAway(id: string, kind: Kind, row: Row, into: string | null): void {
    if (!row.has('MasterRecordId')) return
    bin.set(id, { kind, row: new Map([...row, ['IsDeleted', true], ['MasterRecordId', into], ['SystemModstamp', at()]]), at: now().getTime() })
  }
  /** "The recycle bin keeps deleted records for 15 days" */
  const binned = (kind: Kind | null): Row[] => [...bin.values()].filter((one) => one.kind.name === kind?.name && now().getTime() - one.at < BIN_MS).map(({ row }) => row)
  /** "related records are reparented to the master record": https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_merge.htm */
  function merge(kind: Kind, gone: Row, left: Row): void {
    const [id, into] = [shortId(String(gone.get('Id'))), String(left.get('Id'))]
    rowsOf(kind).delete(id)
    throwAway(id, kind, gone, into)
    for (const other of KINDS) {
      const ways = other.fields.filter(({ type, name }) => type === 'reference' && name !== 'MasterRecordId').map(({ name }) => name)
      for (const row of rowsOf(other).values()) for (const way of ways) if (shortId(String(row.get(way) ?? '')) === id) row.set(way, into)
    }
    touched(kind, left, {})
  }
  const notLocked = (row: Row): Problem[] => (locked.has(shortId(String(row.get('Id')))) ? [{ code: 'ENTITY_IS_LOCKED', message: 'the entity is locked for editing' }] : [])
  /** Whoever puts somebody into a campaign, or takes them out, writes the campaign too. */
  function notBusy(row: Row, values: Readonly<Record<string, unknown>> = {}): Problem[] {
    for (const id of [row.get('Id'), row.get('CampaignId'), values.CampaignId]) {
      const left = busy.get(shortId(String(id ?? ''))) ?? 0
      if (left === 0) continue
      busy.set(shortId(String(id)), left - 1)
      return [{ code: 'UNABLE_TO_LOCK_ROW', message: 'unable to obtain exclusive access to this record' }]
    }
    return []
  }
  /** Everything that is wrong with one record before it is written. */
  function checked(kind: Kind, given: Readonly<Record<string, unknown>>, person: Person, row: Row | null): { values: Record<string, Value>; problems: Problem[] } {
    needRight(person, kind)
    const { values, problems } = problemsOf(kind, given, person, row === null, row)
    return { values, problems: [...(row ? notLocked(row) : []), ...notBusy(row ?? new Map(), values), ...problems, ...(problems.length === 0 ? sales.wrong(kind.name, values, row).map(problemOf) : [])] }
  }
  /** What else a new record brings with it. */
  function after(kind: Kind, row: Row, person: Person | null): void {
    if (kind.name !== 'ContentVersion') return
    const bytes = Buffer.from(String(row.get('VersionData') ?? ''), 'base64')
    const name = String(row.get('PathOnClient') ?? row.get('Title'))
    const ending = /\.([^.]+)$/.exec(name)?.[1] ?? ''
    row.set('VersionData', `${addressOf(kind.name, String(row.get('Id')))}/VersionData`)
    files.set(shortId(String(row.get('Id'))), bytes)
    const about = { Title: row.get('Title') ?? name, FileExtension: ending, ContentSize: bytes.length }
    fill(kind, row, about)
    const known = row.get('ContentDocumentId')
    // a newer version of a file that is there
    for (const other of rowsOf(kind).values()) if (known && other !== row && other.get('ContentDocumentId') === known) other.set('IsLatest', false)
    const document = known ? find(String(known))!.row : put(kindOf('ContentDocument')!, { ...about, FileType: ending.toUpperCase() }, person)
    fill(kindOf('ContentDocument')!, document, { ...about, LatestPublishedVersionId: row.get('Id')! })
    fill(kind, row, { IsLatest: true, ContentDocumentId: document.get('Id')! })
    const place = row.get('FirstPublishLocationId')
    if (place) put(kindOf('ContentDocumentLink')!, { ContentDocumentId: document.get('Id')!, LinkedEntityId: place, ShareType: 'V' }, person)
  }

  // ── The interface of data ────────────────────────────────────────────────────────────

  const shown = (type: Field['type'], value: Value): Value => (type === 'datetime' && typeof value === 'string' ? shownTime(value) : value)
  const worldOf = (person: Person, withDeleted = false) => ({
    now, rates: () => currencies,
    at(name: string): AskedObject | null {
      // "This object is for multicurrency organizations only", and only questions find it
      if (name.toLowerCase() === 'currencytype') return Object.keys(currencies).length < 2 ? null : { name: 'CurrencyType', fields: [{ name: 'Id', type: 'id' }, { name: 'IsoCode', type: 'picklist' }, { name: 'ConversionRate', type: 'double' }, { name: 'IsActive', type: 'boolean' }, { name: 'IsCorporate', type: 'boolean' }], rows: Object.entries(currencies).map(([code, rate], index) => new Map<string, Value>([['Id', wholeId('01L', index + 1)], ['IsoCode', code], ['ConversionRate', rate], ['IsActive', true], ['IsCorporate', index === 0]])) }
      const kind = kindSeen(name)
      const isMine = (row: Row): boolean => !owned.has(name.toLowerCase()) || person.key === ADMINISTRATOR || row.get('OwnerId') === userId(person)
      return kind && { name: kind.name, fields: fieldsOf(kind, person), rows: [...rowsOf(kind).values(), ...(withDeleted ? binned(kind) : [])].filter(isMine) }
    },
    row(id: string) {
      const found = find(id)
      return found && { object: found.kind.name, row: found.row }
    },
    shown,
  })
  function query(person: Person, text: string, most: number, withDeleted = false): Answer {
    if (text === '') throw new No(400, 'MALFORMED_QUERY', 'A query string has to be specified')
    // "requires a filter by a single Id on ContentDocumentId or LinkedEntityId"
    if (/\bFROM\s+ContentDocumentLink\b/i.test(text) && !/\b(?:LinkedEntityId|ContentDocumentId)\s*(?:=\s*'|IN\s*\()/i.test(text)) throw new No(400, 'MALFORMED_QUERY', 'Implementation restriction: ContentDocumentLink requires a filter by a single Id on ContentDocumentId or LinkedEntityId using the equals operator or multiple Id\'s using the IN operator.')
    // "You can only filter on ContentDocument fields if you're filtering by LinkedEntityId"
    if (/\bFROM\s+ContentDocumentLink\b.*\bWHERE\b.*\bContentDocument\./is.test(text) && !/\bLinkedEntityId\s*(?:=\s*'|IN\s*\()/i.test(text)) throw new No(400, 'MALFORMED_QUERY', "Implementation restriction: ContentDocumentLink can't be filtered by fields of ContentDocument without LinkedEntityId.")
    try {
      const { records, count, isGrouped } = ask(text, worldOf(person, withDeleted), (kind, row) => ({ type: kind, url: addressOf(kind, String(row.get('Id'))) }))
      if (count !== null) return json(200, { totalSize: count, done: true, records: [] })
      if (isGrouped && records.length > most) throw new SoqlError('EXCEEDED_ID_LIMIT', 'Aggregate query does not support queryMore(), use LIMIT to restrict the results to a single batch')
      const locator = `01g${sum(`${text}/${around.next()}`).slice(0, 15).toUpperCase()}`
      locators.set(locator, records)
      return part(locator, 0, most)
    } catch (error) {
      if (error instanceof SoqlError) throw new No(400, error.code, error.message)
      throw error
    }
  }
  function part(locator: string, from: number, most: number): Answer {
    const records = locators.get(locator)
    if (!records) throw new No(400, 'INVALID_QUERY_LOCATOR', 'invalid query locator')
    const next = from + most
    const done = next >= records.length
    return json(200, { totalSize: records.length, done, ...(!done && { nextRecordsUrl: `${DATA}/query/${locator}-${next}` }), records: records.slice(from, next) })
  }
  /** "Weak validation": to the second. A date that is none is a mistake of the caller. */
  function unchangedSince(row: Row, headers: Record<string, string>): void {
    const given = headers['if-unmodified-since']
    if (given === undefined) return
    const since = Date.parse(given)
    if (Number.isNaN(since) || !/GMT$|[A-Z]{3}$/.test(given)) throw new No(400, 'INVALID_HEADER', 'The If-Unmodified-Since header has no valid date.')
    if (Math.floor(Date.parse(String(row.get('LastModifiedDate'))) / 1000) * 1000 > since) throw new No(412, 'PRECONDITION_FAILED', 'The record has been modified since the date in If-Unmodified-Since.')
  }
  function needRow(kind: Kind, id: string): Row {
    if (!/^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/.test(id)) throw new No(400, 'MALFORMED_ID', `malformed id ${id.slice(0, 40)}`)
    const row = rowsOf(kind).get(shortId(id))
    if (!row && binned(kind).some((one) => shortId(String(one.get('Id'))) === shortId(id))) throw new No(404, 'ENTITY_IS_DELETED', 'entity is deleted')
    if (!row) throw new No(404, 'NOT_FOUND', 'Provided external ID field does not exist or is not accessible: The requested resource does not exist')
    return row
  }
  function bodyOf({ body }: AppCall): Record<string, unknown> {
    const value = jsonOf(body)
    if (!isRecord(value)) throw new No(400, 'JSON_PARSER_ERROR', 'The HTTP entity body is required, but this request has no entity body.')
    return value
  }

  // ── The interface for people ───────────────────────────────────────────────────────────

  function uiRecord(kind: Kind, row: Row, names: readonly string[]): Record<string, unknown> {
    const fields = Object.fromEntries(names.map((name) => [name, { displayValue: null, value: shown(kind.fields.find((one) => one.name === name)?.type ?? 'string', row.get(name) ?? null) }]))
    return { apiName: kind.name, childRelationships: {}, eTag: sum([...row.values()].join('|')).slice(0, 32), fields, id: row.get('Id'), lastModifiedById: null, lastModifiedDate: row.get('LastModifiedDate') ?? null, recordTypeId: row.get('RecordTypeId') ?? null, recordTypeInfo: null, systemModstamp: row.get('SystemModstamp') ?? null, weakEtag: 1 }
  }
  function makeForPeople(person: Person, call: AppCall): Answer {
    const input = bodyOf(call)
    const { apiName, fields, allowSaveOnDuplicate = call.query.get('allowSaveOnDuplicate') === 'true', useDefaultRule = call.query.get('useDefaultRule') === 'true', ...others } = input
    const odd = Object.keys(others)[0]
    if (odd !== undefined) throw new No(400, 'JSON_PARSER_ERROR', `Unrecognized field "${odd}" (Class RecordInput), not marked as ignorable`)
    if (typeof apiName !== 'string' || !isRecord(fields)) throw new No(400, 'INVALID_INPUT', 'apiName and fields are needed')
    const kind = kindSeen(apiName)
    if (!kind) throw new No(400, 'INVALID_TYPE', `Object ${apiName} is not supported in UI API`)
    if (kind.isOutsideUi) throw new No(400, 'INVALID_TYPE', `Object ${kind.name} is not supported in UI API`)
    const { values, problems } = checked(kind, fields, person, null)
    const mail = values.Email
    if (problems.length === 0 && allowSaveOnDuplicate !== true && ['Contact', 'Lead'].includes(kind.name) && typeof mail === 'string' && [...rowsOf(kind).values()].some((row) => String(row.get('Email') ?? '').toLowerCase() === mail.toLowerCase())) problems.push({ code: 'DUPLICATES_DETECTED', message: "You're creating a duplicate record. We recommend you use an existing record instead." })
    refuseAll(problems, true)
    const row = create(kind, values, person)
    // the rule of this company gives what comes from the web to the support
    if (useDefaultRule === true && kind.name === 'Case') row.set('OwnerId', queueId(row.get('Origin') === 'Web' ? 'Support' : 'Reklamationen'))
    return json(201, uiRecord(kind, row, ['CaseNumber', 'Name'].filter((name) => row.has(name))))
  }
  /** "the cached response is returned instead of performing a server data mutation operation" */
  function onlyOnce(person: Person, call: AppCall, run: () => Answer): Answer {
    const key = call.headers['idempotency-key']
    if (key === undefined) return run()
    if (!UUID4.test(key)) throw new No(400, 'INVALID_INPUT', 'Idempotency-Key is not in valid format')
    const request = sum(Buffer.concat([Buffer.from(`${call.method} ${call.path}?${call.query}\n`), call.body]))
    const known = once.get(key)
    if (known && known.until > now().getTime()) {
      if (known.by !== person.key || running > 0) {
        running = Math.max(0, running - 1)
        throw new No(409, 'CONFLICT', 'A request with this Idempotency-Key is running', { headers: { 'retry-after': '1' } })
      }
      if (known.request !== request) throw new No(422, 'INVALID_INPUT', 'The Idempotency-Key header value is already used by the same user for a different request.')
      return known.answer
    }
    const answer = run()
    once.set(key, { by: person.key, request, answer, until: now().getTime() + KEYS_MS })
    return answer
  }

  /** https://developer.salesforce.com/docs/atlas.en-us.api_action.meta/api_action/actions_obj_email_simple.htm */
  function sendMail(person: Person, call: AppCall): Answer {
    const { inputs } = bodyOf(call)
    // Not documented how many it takes at once. Apex sends ten times in one transaction, so here ten are the most
    if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > 10 || !inputs.every(isRecord)) throw new No(400, 'INVALID_INPUT', 'inputs is a list of 1 to 10')
    const all = inputs.map((input) => sendOne(person, input))
    return json(all.every(({ isSuccess }) => isSuccess) ? 200 : 400, all)
  }
  function sendOne(person: Person, input: Record<string, unknown>): { actionName: string; errors: unknown[] | null; isSuccess: boolean; outputValues: null } {
    const { recipientAddresses, recipientId, ccAddresses, bccAddresses, emailSubject, emailBody, emailTemplateId, attachmentIdCollection = [], senderType = 'CurrentUser', senderAddress, relatedRecordId, logEmailOnSend = false, sendRichBody = false, useLineBreaks, addThreadingTokenToSubject = false, addThreadingTokenToBody = false, ...others } = input
    void useLineBreaks
    const no = (statusCode: string, message: string) => ({ actionName: 'emailSimple', errors: [{ statusCode, message, fields: [] }], isSuccess: false, outputValues: null })
    const odd = Object.keys(others)[0]
    if (odd !== undefined) return no('INVALID_API_INPUT', `The parameter ${odd} isn't known to this action.`)
    if (emailTemplateId !== undefined) return no('NOT_IMPLEMENTED', 'This made-up service takes finished texts only.')
    if (!mayWrite(person)) return no('INSUFFICIENT_ACCESS_OR_READONLY', "You don't have the permission to send email.")
    const who = typeof recipientId === 'string' ? find(recipientId) : null
    if (recipientId !== undefined && !['Contact', 'Lead'].includes(who?.kind.name ?? '')) return no('INVALID_ID_FIELD', 'The recipientId is not the ID of a contact or a lead.')
    if (who && !who.row.get('Email')) return no('INVALID_EMAIL_ADDRESS', 'The recipient has no email address.')
    if (typeof emailSubject !== 'string' || typeof emailBody !== 'string' || (!who && (typeof recipientAddresses !== 'string' || recipientAddresses === ''))) return no('REQUIRED_FIELD_MISSING', 'Missing required input parameter: emailSubject, emailBody or recipientAddresses')
    const wrong = [recipientAddresses, ccAddresses, bccAddresses].filter((one): one is string => typeof one === 'string').flatMap((one) => one.split(',')).find((one) => !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(one.trim()))
    if (wrong !== undefined) return no('INVALID_EMAIL_ADDRESS', `Email address is invalid: ${wrong.trim()}`)
    if (senderType === 'OrgWideEmailAddress' && senderAddress !== 'support@fabrikam.test') return no('INVALID_EMAIL_ADDRESS', 'The senderAddress is not one of the organization-wide addresses.')
    const about = typeof relatedRecordId === 'string' ? find(relatedRecordId) : null
    if (relatedRecordId !== undefined && !about) return no('INVALID_CROSS_REFERENCE_KEY', 'The relatedRecordId is not the ID of a record.')
    if (logEmailOnSend === true && !about && !who) return no('REQUIRED_FIELD_MISSING', 'To log an email, you must specify a value in recipientId or relatedRecordId.')
    // "relatedRecordId can't be used to log an email if recipientId is a lead record"
    if (logEmailOnSend === true && about && who?.kind.name === 'Lead') return no('FIELD_INTEGRITY_EXCEPTION', "relatedRecordId can't be used to log an email if recipientId is a lead record.")
    if (!Array.isArray(attachmentIdCollection)) return no('INVALID_API_INPUT', 'attachmentIdCollection is a collection')
    const attached = attachmentIdCollection.map((id) => find(String(id)))
    if (attached.some((one) => !['ContentVersion', 'Attachment'].includes(one?.kind.name ?? ''))) return no('INVALID_ID_FIELD', 'An attachment is not the ID of a document, a content version or an attachment.')
    if (mailsLeft <= 0) return no('SINGLE_EMAIL_LIMIT_EXCEEDED', 'Failed to send email: the daily limit for single emails is reached.')
    mailsLeft--
    const from = senderType === 'OrgWideEmailAddress' ? String(senderAddress) : person.email
    const token = about && addThreadingTokenToSubject === true ? ` [ thread::${shortId(String(about.row.get('Id'))).slice(-8)}:: ]` : ''
    const [subject, text] = [`${emailSubject}${token}`, `${emailBody}${addThreadingTokenToBody === true && about ? `\n\nthread::${shortId(String(about.row.get('Id'))).slice(-8)}::` : ''}`]
    const to = [...(who ? [String(who.row.get('Email'))] : []), ...(typeof recipientAddresses === 'string' && recipientAddresses !== '' ? [recipientAddresses] : [])].join(',')
    const names = attached.map((one) => String(one!.row.get('PathOnClient') ?? one!.row.get('Name')))
    mails.push({ to, ...(typeof ccAddresses === 'string' && { cc: ccAddresses }), subject, text, from, record: about ? String(about.row.get('Id')) : who ? String(who.row.get('Id')) : null, ...(sendRichBody === true && { html: true as const }), ...(names.length > 0 && { files: names }) })
    if (logEmailOnSend === true) {
      const id = about?.row.get('Id') ?? null
      const mail = put(named('EmailMessage'), { RelatedToId: id, ...(about?.kind.name === 'Case' && { ParentId: id }), Subject: subject, ...(sendRichBody === true ? { HtmlBody: text } : { TextBody: text }), FromAddress: from, FromName: person.name, ToAddress: to, CcAddress: typeof ccAddresses === 'string' ? ccAddresses : null, Incoming: false, Status: '3', MessageDate: at(), HasAttachment: attached.length > 0 }, person)
      if (who) put(named('EmailMessageRelation'), { EmailMessageId: mail.get('Id')!, RelationId: who.row.get('Id')!, RelationType: 'ToAddress', RelationAddress: who.row.get('Email')! }, person)
    }
    return { actionName: 'emailSimple', errors: null, isSuccess: true, outputValues: null }
  }

  // ── Many records at once ───────────────────────────────────────────────────────────────

  /** https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/resources_composite_sobjects_collections.htm */
  function many(person: Person, call: AppCall): Answer {
    const { method } = call
    const tooMany = (count: number) => { if (count > MOST_AT_ONCE) throw new No(400, 'EXCEEDED_ID_LIMIT', `record limit reached. cannot submit more than ${MOST_AT_ONCE} records into this call`) }
    const each = <T>(all: T[], isWhole: boolean, run: (one: T) => string): Answer => {
      if (isWhole) throw new No(400, 'NOT_IMPLEMENTED', 'This made-up service does not play allOrNone')
      return json(200, all.map((one) => {
        try {
          return { id: run(one), success: true, errors: [] }
        } catch (error) {
          if (!(error instanceof No)) throw error
          return { success: false, errors: [{ statusCode: error.code, message: error.message, fields: error.more.fields ?? [] }] }
        }
      }))
    }
    if (method === 'DELETE') {
      const ids = (call.query.get('ids') ?? '').split(',').filter(Boolean)
      if (ids.length === 0) throw new No(400, 'MISSING_ARGUMENT', 'ids is missing')
      tooMany(ids.length)
      return each(ids, call.query.get('allOrNone') === 'true', (id) => {
        if (!/^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/.test(id)) throw new No(400, 'MALFORMED_ID', `malformed id ${id.slice(0, 40)}`)
        const found = find(id)
        if (!found) throw new No(404, 'ENTITY_IS_DELETED', 'entity is deleted')
        needRight(person, found.kind)
        const wrong = sales.keeps(found.kind.name, found.row)
        refuseFirst([...notLocked(found.row), ...notBusy(found.row), ...(wrong ? [problemOf(wrong)] : [])])
        remove(found.kind, found.row, person)
        return String(found.row.get('Id'))
      })
    }
    if (method !== 'POST' && method !== 'PATCH') throw new No(405, 'METHOD_NOT_ALLOWED', `HTTP Method '${method}' not allowed.`)
    const { records, allOrNone = false, ...others } = bodyOf(call)
    const odd = Object.keys(others)[0]
    if (odd !== undefined) throw new No(400, 'JSON_PARSER_ERROR', `Unrecognized field "${odd}"`)
    if (!Array.isArray(records) || records.some((one) => !isRecord(one) || !isRecord(one.attributes) || typeof one.attributes.type !== 'string')) throw new No(400, 'JSON_PARSER_ERROR', 'each of records needs attributes with a type')
    tooMany(records.length)
    const chunks = records.filter((one, at) => at === 0 || one.attributes.type !== records[at - 1].attributes.type).length
    if (chunks > 10) throw new No(400, 'EXCEEDED_MAX_TYPES_LIMIT', 'cannot have more than 10 chunks in a single operation. Please rearrange the data to reduce chunking.')
    return each(records as Array<Record<string, unknown> & { attributes: { type: string } }>, allOrNone === true, ({ attributes, ...given }) => {
      const kind = kindSeen(attributes.type)
      if (!kind) throw new No(400, 'INVALID_TYPE', `sObject type '${attributes.type}' is not supported.`)
      const { id, Id = id, ...fields } = given
      if (method === 'POST') {
        if (Id !== undefined) throw new No(400, 'INVALID_FIELD_FOR_INSERT_UPDATE', 'cannot specify Id in an insert call')
        const { values, problems } = checked(kind, fields, person, null)
        refuseFirst(problems)
        return String(create(kind, values, person).get('Id'))
      }
      if (typeof Id !== 'string') throw new No(400, 'MISSING_ARGUMENT', 'Id not specified in an update call')
      const row = rowsOf(kind).get(shortId(Id))
      if (!row) throw new No(404, 'INVALID_CROSS_REFERENCE_KEY', 'invalid cross reference id')
      const { values, problems } = checked(kind, fields, person, row)
      refuseFirst(problems)
      change(kind, row, values, person)
      return String(row.get('Id'))
    })
  }

  // ── What only actions and the older interface do ───────────────────────────────────────

  /** "can process up to 20 lead records at a time". The rule of this company: what comes from the web goes to the support, everything else to Adam. */
  function assign(person: Person, call: AppCall): Answer {
    const { inputs } = bodyOf(call)
    const no = (statusCode: string, message: string) => json(400, [{ actionName: 'invocableApplyLeadAssignmentRules', errors: [{ statusCode, message, fields: [] }], isSuccess: false, outputValues: null }])
    const all = Array.isArray(inputs) ? inputs.map((one) => (isRecord(one) ? find(String(one.leadId ?? '')) : null)) : []
    if (all.length === 0 || all.length > 20 || all.some((one) => one?.kind.name !== 'Lead')) return no('UNKNOWN_EXCEPTION', "Something's not right with one or more the specified LeadIds. Check the IDs and try again.")
    if (!mayWrite(person) || all.some((one) => notLocked(one!.row).length > 0)) return no('INSUFFICIENT_ACCESS_OR_READONLY', "Looks like you don't have access to this record. Your Salesforce admin can help with that.")
    if (![...rowsOf(named('AssignmentRule')).values()].some((rule) => rule.get('Active') === true && rule.get('SobjectType') === 'Lead')) return no('UNKNOWN_EXCEPTION', 'There is no active assignment rule for leads.')
    for (const one of all) change(one!.kind, one!.row, { OwnerId: one!.row.get('LeadSource') === 'Web' ? queueId('Support') : userId(personOf('adam')) }, person)
    return json(200, all.map(() => ({ actionName: 'invocableApplyLeadAssignmentRules', errors: null, isSuccess: true, outputValues: null })))
  }
  /** https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_convertlead.htm */
  function convertLead(person: Person, asked: Readonly<Record<string, string>>): { accountId: string; contactId: string; opportunityId: string | null } {
    const no = (code: string, message: string) => new No(400, code, message)
    const of = (name: string, kind: string): Row | null => {
      const id = asked[name] ?? ''
      if (id === '') return null
      const row = rowsOf(named(kind)).get(shortId(id))
      if (!row) throw no('INVALID_CROSS_REFERENCE_KEY', `invalid cross reference id: ${name}`)
      return row
    }
    const [isWithout, status] = [asked.doNotCreateOpportunity === 'true', asked.convertedStatus ?? '']
    const [lead, company, contact, deal] = [of('leadId', 'Lead'), of('accountId', 'Account'), of('contactId', 'Contact'), of('opportunityId', 'Opportunity')]
    if (!lead) throw no('REQUIRED_FIELD_MISSING', 'leadId is missing')
    if (!mayWrite(person)) throw no('INSUFFICIENT_ACCESS', 'insufficient access rights on object id: you need the "Convert Leads" right')
    if (notLocked(lead).length > 0) throw no('ENTITY_IS_LOCKED', 'the entity is locked for editing')
    if (lead.get('IsConverted') === true) throw no('CANNOT_UPDATE_CONVERTED_LEAD', 'lead already converted')
    if (![...rowsOf(named('LeadStatus')).values()].some((one) => one.get('IsConverted') === true && one.get('MasterLabel') === status)) throw no('INVALID_STATUS', `invalid convertedStatus: ${status}`)
    if (contact && !company) throw no('REQUIRED_FIELD_MISSING', 'accountId is needed when contactId is given')
    if (contact && shortId(String(contact.get('AccountId') ?? '')) !== shortId(String(company!.get('Id')))) throw no('INVALID_CROSS_REFERENCE_KEY', 'contact does not belong to the account')
    if ((deal || asked.opportunityName) && isWithout) throw no('INVALID_FIELD', 'opportunityId and opportunityName have to be blank with doNotCreateOpportunity')
    if (deal && asked.opportunityName) throw no('INVALID_FIELD', 'opportunityId and opportunityName are mutually exclusive')
    const owner = asked.ownerId || String(lead.get('OwnerId'))
    if (!owner.startsWith('005')) throw no('INVALID_CROSS_REFERENCE_KEY', 'the lead is owned by a queue, so ownerId is needed')
    const by = { OwnerId: owner }
    const filled = (row: Row, kind: Kind, values: Record<string, Value>): Row => { change(kind, row, Object.fromEntries(Object.entries(values).filter(([name]) => (row.get(name) ?? null) === null)), person); return row }
    // the doubles that the rule of this company looks for
    const mail = lead.get('Email')
    if (!contact && mail && [...rowsOf(named('Contact')).values()].some((one) => String(one.get('Email')).toLowerCase() === String(mail).toLowerCase())) throw no('DUPLICATES_DETECTED', 'Use one of these records?')
    const account = company ? filled(company, named('Account'), { Phone: lead.get('Phone') ?? null }) : create(named('Account'), { Name: lead.get('Company')!, Phone: lead.get('Phone') ?? null, ...by }, person)
    const facts = { Email: mail ?? null, Phone: lead.get('Phone') ?? null, MobilePhone: lead.get('MobilePhone') ?? null, Title: lead.get('Title') ?? null, Description: lead.get('Description') ?? null, LeadSource: lead.get('LeadSource') ?? null }
    const human = contact ? filled(contact, named('Contact'), facts) : create(named('Contact'), { FirstName: lead.get('FirstName') ?? null, LastName: lead.get('LastName')!, AccountId: account.get('Id')!, ...facts, ...by }, person)
    const chance = isWithout ? null : (deal ?? create(named('Opportunity'), { Name: asked.opportunityName || String(lead.get('Company')), AccountId: account.get('Id')!, StageName: 'Prospecting', CloseDate: endOfQuarter(now()), LeadSource: lead.get('LeadSource') ?? null, ...by }, person))
    // what the lead was in goes over to the contact
    for (const member of rowsOf(named('CampaignMember')).values()) if (shortId(String(member.get('LeadId') ?? '')) === shortId(String(lead.get('Id')))) member.set('ContactId', human.get('Id')!)
    change(named('Lead'), lead, { Status: status, IsConverted: true, ConvertedDate: at().slice(0, 10), ConvertedAccountId: account.get('Id')!, ConvertedContactId: human.get('Id')!, ConvertedOpportunityId: chance?.get('Id') ?? null }, person)
    return { accountId: String(account.get('Id')), contactId: String(human.get('Id')), opportunityId: chance === null ? null : String(chance.get('Id')) }
  }
  const valueInMail = (type: Field['type'], value: Value): string => (value === null ? '' : type === 'currency' ? `${Object.keys(currencies)[0]} ${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2 })}` : type === 'date' ? new Date(String(value)).toLocaleDateString('en-US', { timeZone: 'UTC' }) : String(value))
  function older(call: AppCall): Answer {
    const read = callIn(call)
    if (!('call' in read)) return read
    let person: Person
    try {
      person = personIn({ ...call, headers: { ...call.headers, authorization: `Bearer ${read.session}` } })
    } catch (error) {
      if (error instanceof No) return fault(error.code, error.message)
      throw error
    }
    if (day.used >= DAY_CALLS) return fault('REQUEST_LIMIT_EXCEEDED', 'TotalRequests Limit exceeded.')
    day.used++
    return called(read.call, {
      row: (id) => find(String(id ?? ''))?.row ?? null, kindOf: (id) => find(String(id ?? ''))?.kind.name ?? null, convert: (asked) => convertLead(person, asked), company: 'Fabrikam',
      valueOf(row, kind, name) {
        const field = fieldsOf(named(kind), person).find((one) => one.name.toLowerCase() === name.toLowerCase())
        return field && valueInMail(field.type, row.get(field.name) ?? null)
      },
    })
  }

  function data(person: Person, call: AppCall): Answer {
    const { method, path, pageSize } = call
    const parts = (pattern: string) => partsOf(path, `${DATA}${pattern}`)
    // 200 to 2,000 records in one answer: a smaller number is raised (https://developer.salesforce.com/docs/platform/api-rest/guide/headers-queryoptions.html)
    const wanted = /^batchSize=(\d+)$/i.exec(call.headers['sforce-query-options'] ?? '')?.[1]
    const most = pageSize ?? Math.min(Math.max(Number(wanted ?? 2_000), 200), 2_000)
    if (method === 'GET' && path === `${DATA}/query`) return query(person, call.query.get('q') ?? '', most)
    // https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/resources_queryall.htm
    if (method === 'GET' && path === `${DATA}/queryAll`) return query(person, call.query.get('q') ?? '', most, true)
    const more = parts('/query/{locator}')
    if (method === 'GET' && more) return part(more.locator!.split('-')[0]!, Number(more.locator!.split('-')[1] ?? Number.NaN) || 0, most)
    if (method === 'GET' && path === `${DATA}/limits`) return json(200, { DailyApiRequests: { Max: DAY_CALLS, Remaining: DAY_CALLS - day.used }, SingleEmail: { Max: DAY_MAILS, Remaining: mailsLeft } })
    if (method === 'GET' && (path === `${DATA}/sobjects` || path === `${DATA}/sobjects/`)) return json(200, { encoding: 'UTF-8', maxBatchSize: 200, sobjects: KINDS.filter(({ name }) => !off.has(name)).map((kind) => ({ ...described(kind, [], mayChange(person, kind)), fields: undefined, recordTypeInfos: undefined, urls: { sobject: `${DATA}/sobjects/${kind.name}` } })) })
    if (path.startsWith(`${DATA}/analytics/`)) {
      const answer = reports.answer(person.key, method, path.slice(DATA.length), call.query, () => bodyOf(call))
      if (answer) return answer
    }
    // https://developer.salesforce.com/docs/atlas.en-us.chatterapi.meta/chatterapi/connect_responses_features.htm
    if (method === 'GET' && path === `${DATA}/connect/organization`) {
      const isOne = Object.keys(currencies).length === 1
      return json(200, { orgId: DEV_SALESFORCE.organization, name: 'Fabrikam', accessTimeout: 120, features: { chatter: true, multiCurrency: !isOne, defaultCurrencyIsoCode: isOne ? Object.keys(currencies)[0] : null }, userSettings: { userId: userId(person) } })
    }
    if (path === `${DATA}/composite/sobjects` || path === `${DATA}/composite/sobjects/`) return many(person, call)
    if (method === 'POST' && (path === `${DATA}/parameterizedSearch` || path === `${DATA}/parameterizedSearch/`)) {
      return json(200, searched(bodyOf(call), {
        kind: (name) => { const kind = kindSeen(name); return kind && { name: kind.name, fields: fieldsOf(kind, person), rows: [...rowsOf(kind).values()], address: (id) => addressOf(kind.name, id) } },
        knows: (row) => isKnown(searchable, row, now(), SEARCH_BEHIND_MS), shown,
      }))
    }
    if (method === 'POST' && path === `${DATA}/actions/standard/invocableApplyLeadAssignmentRules`) return assign(person, call)
    const about = parts('/sobjects/{kind}/describe')
    if (method === 'GET' && about) {
      const kind = kindIn(about.kind!)
      return json(200, described(kind, fieldsOf(kind, person), mayChange(person, kind)))
    }
    // "sObject Blob Retrieve": what stands in the record itself is only the address of the bytes
    const note = parts('/sobjects/ContentNote/{id}/Content')
    if (method === 'GET' && note) return { status: 200, headers: { 'content-type': 'application/octetstream' }, body: Buffer.from(String(needRow(kindOf('ContentNote')!, note.id!).get('Content') ?? ''), 'base64') }
    const bytes = parts('/sobjects/ContentVersion/{id}/VersionData')
    if (method === 'GET' && bytes) {
      needRow(kindOf('ContentVersion')!, bytes.id!)
      return { status: 200, headers: { 'content-type': 'application/octetstream' }, body: files.get(shortId(bytes.id!))! }
    }
    const kinds = parts('/sobjects/{kind}')
    if (kinds && method === 'POST') {
      const kind = kindIn(kinds.kind!)
      const { values, problems } = checked(kind, bodyOf(call), person, null)
      refuseFirst(problems)
      const row = create(kind, values, person)
      return json(201, { id: row.get('Id'), success: true, errors: [] })
    }
    const one = parts('/sobjects/{kind}/{id}')
    if (one) {
      const kind = kindIn(one.kind!)
      const row = needRow(kind, one.id!)
      if (method === 'GET') {
        const fields = fieldsOf(kind, person)
        const asked = call.query.get('fields')?.split(',').map((name) => {
          const found = fields.find((field) => field.name.toLowerCase() === name.trim().toLowerCase())
          if (!found) throw new No(400, 'INVALID_FIELD', `No such column '${name}' on sobject of type ${kind.name}`)
          return found
        })
        return json(200, { attributes: { type: kind.name, url: addressOf(kind.name, String(row.get('Id'))) }, ...Object.fromEntries((asked ?? fields).map(({ name, type }) => [name, kind.name === 'ContentNote' && name === 'Content' ? `${addressOf(kind.name, String(row.get('Id')))}/Content` : shown(type, row.get(name) ?? null)])) })
      }
      if (method === 'PATCH') {
        unchangedSince(row, call.headers)
        const { values, problems } = checked(kind, bodyOf(call), person, row)
        refuseFirst(problems)
        change(kind, row, values, person)
        return { status: 204 }
      }
      if (method === 'DELETE') {
        needRight(person, kind)
        const wrong = sales.keeps(kind.name, row)
        refuseFirst([...notLocked(row), ...(wrong ? [problemOf(wrong)] : [])])
        remove(kind, row, person)
        return { status: 204 }
      }
    }
    if (method === 'POST' && path === `${DATA}/ui-api/records`) return onlyOnce(person, call, () => makeForPeople(person, call))
    if (method === 'POST' && path === `${DATA}/actions/standard/emailSimple`) return sendMail(person, call)
    throw kinds || one || path === `${DATA}/ui-api/records` ? new No(405, 'METHOD_NOT_ALLOWED', `HTTP Method '${method}' not allowed.`) : new No(404, 'NOT_FOUND', 'The requested resource does not exist')
  }

  // ── Signing in ──────────────────────────────────────────────────────────────────────

  /** The access of a sign-in has no word about its end: it holds as long as the company lets a session live. */
  function withoutEnd({ status, headers, body }: Answer): Answer {
    if (status !== 200 || !isRecord(body)) return { status: status === 401 ? 400 : status, headers: headers ?? {}, body }
    const { expires_in: _, ...others } = body
    const who = signIn.who({ headers: { authorization: `Bearer ${String(body.access_token)}` } }) as SignedIn
    return { status, headers: headers ?? {}, body: { ...others, token_type: 'Bearer', instance_url: around.at(HOST), id: `https://${LOGIN}/id/${DEV_SALESFORCE.organization}/${userId(who.person)}`, issued_at: String(now().getTime()) } }
  }
  /** RFC 7523, 2.1: a statement that the app has signed stands for the sign-in of a person who has agreed before. */
  function withCertificate(assertion: string): Answer {
    const no = (error: string, why: string) => json(400, { error, error_description: why }, { 'cache-control': 'no-store' })
    const jwt = readJwt(assertion)
    if (!jwt) return no('invalid_grant', 'invalid assertion')
    if (jwt.claims.iss !== DEV_SALESFORCE.clientId) return no('invalid_client_id', 'client identifier invalid')
    if (jwt.header.alg !== 'RS256' || !certificates.some((key) => signedBy(jwt, key))) return no('invalid_grant', 'invalid assertion')
    if (jwt.claims.aud !== `https://${LOGIN}` && jwt.claims.aud !== `https://${HOST}`) return no('invalid_grant', 'audience is invalid')
    const [ends, seconds] = [Number(jwt.claims.exp), now().getTime() / 1000]
    if (!(ends > seconds - 180) || ends > seconds + 360) return no('invalid_grant', 'assertion has expired, or its end is too far away')
    const person = USERS.find(({ email }) => email === jwt.claims.sub)
    if (!person) return no('invalid_grant', "user hasn't approved this consumer")
    const { refresh_token: _, ...given } = signIn.account(person)
    return withoutEnd(json(200, given, { 'cache-control': 'no-store' }))
  }

  const refusal = ({ status, code, message, more: { fields, output, headers = {} } }: No): Answer => json(status, [{ message, errorCode: code, ...(fields && { fields }), ...(output !== undefined && { enhancedErrorType: 'RecordError', output }) }], headers)
  function personIn(call: AppCall): Person {
    const who = signIn.who(call)
    if (typeof who === 'string' || !USERS.includes(who.person)) throw new No(401, 'INVALID_SESSION_ID', 'Session expired or invalid')
    if (!who.scopes.includes('api') && !who.scopes.includes('full')) throw new No(403, 'INVALID_SESSION_ID', 'This session is not valid for use with the REST API')
    return who.person
  }

  reset()
  return {
    name: 'salesforce',
    label: 'Salesforce: the interface of data (REST), the one for people (UI API), and its sign-in',
    hosts: [HOST, LOGIN],
    async handle(call) {
      const { method, path } = call
      if (path === '/services/oauth2/authorize') return method === 'GET' ? signIn.authorize(call) : json(405, { error: 'invalid_request' })
      if (path === '/services/oauth2/token') {
        if (method !== 'POST') return json(400, { error: 'invalid_request', error_description: 'must use HTTP POST' })
        const form = await formOf(call)
        return form?.get('grant_type') === JWT_GRANT ? withCertificate(String(form.get('assertion') ?? '')) : withoutEnd(await signIn.token(call))
      }
      if (path === '/services/oauth2/userinfo' && method === 'GET') {
        const who = signIn.who(call)
        // it does not count among the calls of the day
        return typeof who === 'string' ? { status: 403, body: 'Bad_OAuth_Token' } : json(200, { sub: `https://${LOGIN}/id/${DEV_SALESFORCE.organization}/${userId(who.person)}`, user_id: userId(who.person), organization_id: DEV_SALESFORCE.organization, preferred_username: who.person.email, name: who.person.name, email: who.person.email, active: true })
      }
      if (path === '/services/Soap/u/69.0') return older(call)
      if (!path.startsWith('/services/')) return html(200, 'Salesforce', '<h1>Salesforce</h1><p>A made-up page: people work here.</p>')
      try {
        const person = personIn(call)
        if (now().getTime() - day.began >= DAY_MS) day = { began: now().getTime(), used: 0 }
        if (day.used >= DAY_CALLS) throw new No(403, 'REQUEST_LIMIT_EXCEEDED', 'TotalRequests Limit exceeded.')
        day.used++
        if (path.length + call.query.toString().length > 16_384) throw new No(414, 'URI_TOO_LONG', 'The length of the URI exceeds the limit.')
        const answer = data(person, call)
        return { ...answer, headers: { 'sforce-limit-info': `api-usage=${day.used}/${DAY_CALLS}`, ...answer.headers } }
      } catch (error) {
        if (error instanceof No) return refusal(error)
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'token_ended') {
        signIn.end(call)
        return refusal(new No(401, 'INVALID_SESSION_ID', 'Session expired or invalid'))
      }
      if (kind === 'error_500') return refusal(new No(500, 'UNKNOWN_EXCEPTION', 'An unexpected error occurred (ordered)'))
      // Not documented for a short time: too many long requests at once are refused with the code of the day
      return refusal(new No(403, 'REQUEST_LIMIT_EXCEEDED', 'ConcurrentRequests (Concurrent API Requests) Limit exceeded.', { headers: { 'retry-after': String(retryAfter) } }))
    },
    state: () => ({
      ...Object.fromEntries(([['cases', 'Case'], ['contacts', 'Contact'], ['accounts', 'Account'], ['leads', 'Lead'], ['opportunities', 'Opportunity'], ['tasks', 'Task'], ['machines', 'Machine__c'], ['comments', 'CaseComment'], ['campaigns', 'Campaign'], ['members', 'CampaignMember'], ['templates', 'EmailTemplate'], ['price_books', 'Pricebook2'], ['products', 'Product2'], ['prices', 'PricebookEntry'], ['items', 'OpportunityLineItem'], ['history', 'OpportunityHistory'], ['events', 'Event'], ['rules', 'AssignmentRule'], ['notes', 'ContentNote'], ['relations', 'AccountContactRelation'], ['mail_people', 'EmailMessageRelation'], ['emails', 'EmailMessage'], ['files', 'ContentVersion'], ['links', 'ContentDocumentLink'], ['reports', 'Report'], ['dashboards', 'Dashboard']] as const).map(([name, kind]) => [name, [...rows.get(kind)!.values()].map((row) => Object.fromEntries([...row].filter(([, value]) => value !== null)))])),
      mails, users: Object.fromEntries(USERS.map((person) => [person.key, userId(person)])), queues: Object.fromEntries(QUEUES.map(([name]) => [name, queueId(name)])), calls_today: day.used, report_runs: reports.used(), hidden: [...hidden].filter((one) => !one.endsWith('/Case.Margin__c')), sign_ins: signIn.state(),
    }),
    signIns: () => ({ site: DEV_SALESFORCE.site, ...signIn.signIns(), 'with a certificate': `POST /_dev/salesforce/certificate gives its key; audience https://${LOGIN} or https://${HOST}, user: the mail address of a person` }),
    guide: {
      follows: [`${DOCS}/platform/api-rest/guide/errorcodes.html`, `${DOCS}/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select.htm`, `${DOCS}/platform/api-rest/guide/resources-sobject-describe.html`, `${DOCS}/platform/api-rest/guide/resources-sobject-retrieve-patch.html`, `${DOCS}/platform/user-interface/references/user-interface`, `${DOCS}/atlas.en-us.api_action.meta/api_action/actions_obj_email_simple.htm`, `${DOCS}/platform/object-reference/references/standard-objects/object-case.html`, `${DOCS}/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_get_reportmetadata.htm`, `${DOCS}/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_limits_limitations.htm`, `${DOCS}/atlas.en-us.api_analytics.meta/api_analytics/analytics_api_dashboard_get_results.htm`, `${DOCS}/atlas.en-us.chatterapi.meta/chatterapi/connect_responses_features.htm`, 'https://help.salesforce.com/s/articleView?id=sf.remoteaccess_oauth_jwt_flow.htm'],
      read: '2026-12-30',
      notPlayed: ['login.salesforce.com as the place of the data: every company has its own address', 'SOSL as a language; of SOQL questions in the list of columns, TYPEOF, FIELDS(), distances, WITH and FOR; its days go by UTC, and its years begin in January', 'who may see which record by roles and rules: everybody sees all of them, or of a kind that is private only their own, and a field can be hidden', 'approvals themselves (a record can be locked by one), knowledge, orders, quotes', 'reports that join several blocks (their run is refused), reports of kinds that somebody made, buckets and formulas in a report', 'messages that Salesforce sends by itself: whoever wants news asks for them', 'a sandbox'],
      refusals: [
        { what: 'A session that ended, or a token without the right "api"', answer: '401 or 403 INVALID_SESSION_ID', document: `${DOCS}/platform/api-rest/guide/errorcodes.html` },
        { what: 'A field that nobody has made, or that this account may not see', answer: '400 INVALID_FIELD, with its name', document: `${DOCS}/platform/api/guide/sforce-api-calls-concepts-core-data-objects.html` },
        { what: 'A question with a quote that is not escaped, or a value of another kind', answer: '400 MALFORMED_QUERY or INVALID_FIELD', document: `${DOCS}/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select_quotedstringescapes.htm` },
        { what: 'A text that is too long, a choice that is not listed, a new record without a field that it needs', answer: '400 STRING_TOO_LONG, INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST, REQUIRED_FIELD_MISSING', document: `${DOCS}/platform/api/guide/sforce-api-calls-concepts-core-data-objects.html` },
        { what: 'A return without its serial number: a rule of the company for one form of a case', answer: '400 FIELD_CUSTOM_VALIDATION_EXCEPTION', document: `${DOCS}/platform/api/guide/sforce-api-calls-concepts-core-data-objects.html` },
        { what: 'A second contact with the same mail address', answer: '400 with DUPLICATES_DETECTED inside, unless allowSaveOnDuplicate', document: `${DOCS}/platform/user-interface/references/user-interface` },
        { what: 'A record that was deleted or merged into another one, for 15 days', answer: '404 ENTITY_IS_DELETED, and "queryAll" names the one that is left in MasterRecordId', document: `${DOCS}/atlas.en-us.api.meta/api/sforce_api_calls_merge.htm` },
        { what: 'A key against repeats that is used for another request', answer: '422; 409 while the first one runs', document: `${DOCS}/platform/user-interface/guide/ui-api-features-records-idempotent.html` },
        { what: 'A change of a record that somebody has changed since', answer: '412, with If-Unmodified-Since', document: `${DOCS}/platform/api-rest/guide/intro-rest-conditional-requests.html` },
        { what: 'A report that somebody deleted, a filter on a column that the report does not offer, a range of days that is none', answer: '404 NOT_FOUND, 400 BAD_REQUEST', document: `${DOCS}/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_error_responses.htm` },
        { what: 'More than 500 reports in an hour that are waited for, or 1,200 that are fetched later', answer: '403 FORBIDDEN, with "every 60 minutes"', document: `${DOCS}/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_limits_limitations.htm` },
        { what: 'The numbers of a run after 24 hours', answer: '404 NOT_FOUND', document: `${DOCS}/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_instances_summaryasync.htm` },
        { what: 'Many records at once: one that is refused, among others', answer: '200, and at its place success false with DUPLICATE_VALUE, UNABLE_TO_LOCK_ROW, ENTITY_IS_LOCKED and others', document: `${DOCS}/atlas.en-us.api_rest.meta/api_rest/resources_composite_sobjects_collections.htm` },
        { what: 'More than 200 records at once, or more than ten changes of the kind between them', answer: '400 EXCEEDED_ID_LIMIT, EXCEEDED_MAX_TYPES_LIMIT', document: `${DOCS}/atlas.en-us.api_rest.meta/api_rest/resources_composite_sobjects_collections.htm` },
        { what: 'Somebody who is no "Marketing User" changes a campaign or who is in it', answer: '403 INSUFFICIENT_ACCESS_OR_READONLY', document: `${DOCS}/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_campaign.htm` },
        { what: 'A person who is in the campaign already, or a lead that has become a customer', answer: 'DUPLICATE_VALUE, CANNOT_UPDATE_CONVERTED_LEAD', document: `${DOCS}/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_campaignmember.htm` },
        { what: 'A product from another price book than that of the deal, one that is not sold any more, or one without a price', answer: '400 FIELD_INTEGRITY_EXCEPTION, REQUIRED_FIELD_MISSING', document: `${DOCS}/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_opportunitylineitem.htm` },
        { what: 'An event without an end and a length, or one of more than 14 days', answer: '400 REQUIRED_FIELD_MISSING, FIELD_INTEGRITY_EXCEPTION', document: `${DOCS}/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_event.htm` },
        { what: 'A contact that belongs to the company already, or the way from a contact to its own company', answer: '400 DUPLICATE_VALUE, FIELD_INTEGRITY_EXCEPTION', document: `${DOCS}/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_accountcontactrelation.htm` },
        { what: 'A record that is given to somebody who has left', answer: '400 INACTIVE_OWNER_OR_USER', document: `${DOCS}/platform/api/guide/sforce-api-calls-concepts-core-data-objects.html` },
        { what: 'A mail to a person without an address, one more than the day has, or one of a lead that is to be written down at another record', answer: '400, and at its place INVALID_EMAIL_ADDRESS, SINGLE_EMAIL_LIMIT_EXCEEDED, FIELD_INTEGRITY_EXCEPTION', document: `${DOCS}/atlas.en-us.api_action.meta/api_action/actions_obj_email_simple.htm` },
        { what: 'A template with a value that no record has', answer: '200, and beside the body EMAIL_TEMPLATE_MERGEFIELD_ERROR', document: `${DOCS}/atlas.en-us.api.meta/api/sforce_api_calls_renderemailtemplate.htm` },
        { what: 'A lead that becomes a customer without its company, twice, or while a queue has it', answer: '200, and inside success false with REQUIRED_FIELD_MISSING, CANNOT_UPDATE_CONVERTED_LEAD, INVALID_CROSS_REFERENCE_KEY', document: `${DOCS}/atlas.en-us.api.meta/api/sforce_api_calls_convertlead.htm` },
        { what: 'More than 20 leads for the rules that give them away', answer: '400 UNKNOWN_EXCEPTION', document: `${DOCS}/atlas.en-us.api_action.meta/api_action/actions_obj_lead.htm` },
        { what: 'A search with a sign of its language, or for one letter', answer: '400 MALFORMED_SEARCH', document: `${DOCS}/atlas.en-us.api_rest.meta/api_rest/resources_search_parameterized_post.htm` },
        { what: 'A message to the older interface that is no message, without its session, or for a call that is not played', answer: '500 with a fault: INVALID_SOAP, INVALID_SESSION_ID, INVALID_OPERATION', document: `${DOCS}/atlas.en-us.api.meta/api/sforce_api_calls_concepts_core_data_objects.htm` },
        { what: 'A call when those of the day are used up', answer: '403 REQUEST_LIMIT_EXCEEDED', document: `${DOCS}/platform/salesforce-app-limits-cheatsheet/guide/salesforce-app-limits-platform-api.html` },
        { what: 'A signed statement for another audience, that ended, or for somebody who has not agreed', answer: '400 invalid_grant', document: 'https://help.salesforce.com/s/articleView?id=sf.remoteaccess_oauth_jwt_flow.htm' },
      ],
    },
    commands: {
      write: {
        takes: '{ "customer": "kim", "text": "It is hot", "subject"?: "My printer", "case"?: "<number or subject>", "files"?: [{ "name", "text" }] }: the customer sends a mail, for a new case or once more for one',
        run(input) {
          onlyFields(input, 'customer', 'text', 'subject', 'case', 'files')
          const text = textIn(input, 'text')
          const contact = contactIn(input)
          const row = input.case === undefined ? beginCase({ customer: input.customer ?? 'kim', subject: maybeText(input, 'subject') ?? text.slice(0, 40), text, origin: 'Email' }) : meant(input)
          const id = row.get('Id')!
          const mail = put(kindOf('EmailMessage')!, { ParentId: id, RelatedToId: id, Subject: maybeText(input, 'subject') ?? String(row.get('Subject')), TextBody: text, FromAddress: contact.get('Email')!, FromName: contact.get('Name')!, ToAddress: 'support@fabrikam.test', Incoming: true, Status: '0', MessageDate: at() }, null)
          for (const { name, bytes } of filesIn(input)) {
            const version = put(kindOf('ContentVersion')!, { Title: name.replace(/\.[^.]+$/, ''), PathOnClient: name, VersionData: Buffer.from(bytes).toString('base64'), FirstPublishLocationId: id }, null)
            after(kindOf('ContentVersion')!, version, null)
            mail.set('HasAttachment', true)
          }
          touched(kindOf('Case')!, row, {})
          return { case: id, number: row.get('CaseNumber'), mail: mail.get('Id') }
        },
      },
      make: {
        takes: '{ "kind": "Machine__c", "fields": { "Name": "X-18" } }: an administrator makes a record, without a look at duplicates',
        run(input) {
          onlyFields(input, 'kind', 'fields')
          const kind = kindOf(textIn(input, 'kind'))
          if (!kind || !isRecord(input.fields)) throw new BadCommand(`kind is one of ${KINDS.map(({ name }) => name).join(', ')}, and fields an object`)
          return { id: create(kind, valuesIn(kind, input.fields, true), null).get('Id') }
        },
      },
      change: {
        takes: '{ "record": "<number, or number or subject of a case>", "fields": { "Status": "Closed" } }: a colleague changes a record in Salesforce',
        run(input) {
          onlyFields(input, 'record', 'fields')
          const found = find(textIn(input, 'record')) ?? { kind: kindOf('Case')!, row: meant({ case: input.record }) }
          if (!isRecord(input.fields)) throw new BadCommand('fields is an object such as { "Status": "Closed" }')
          change(found.kind, found.row, valuesIn(found.kind, input.fields, false, found.row), null)
        },
      },
      merge: {
        takes: '{ "gone": "<number>", "into": "<number>" }: a colleague makes one record out of two contacts, accounts, leads or cases, and the first one goes into the recycle bin',
        run(input) {
          onlyFields(input, 'gone', 'into')
          const [gone, left] = [find(textIn(input, 'gone')), find(textIn(input, 'into'))]
          if (!gone || !left || gone.row === left.row || gone.kind !== left.kind || !gone.row.has('MasterRecordId')) throw new BadCommand('gone and into are the numbers of two contacts, accounts, leads or cases')
          merge(gone.kind, gone.row, left.row)
        },
      },
      empty_bin: { takes: '{}: an administrator empties the recycle bin, and nobody knows what was in it', run(input) { onlyFields(input); bin = new Map() } },
      hide: {
        takes: '{ "person": "mia", "field": "Case.Priority", "back"?: true }: an administrator takes the right to see this field away from somebody, or gives it back',
        run(input) {
          onlyFields(input, 'person', 'field', 'back')
          const [name = '', own = ''] = textIn(input, 'field').split('.')
          const kind = kindOf(name)
          if (!kind || !fieldsOf(kind, null).some((one) => one.name === own)) throw new BadCommand('field is a kind and a field such as Case.Priority')
          const entry = `${personOf(input.person).key}/${kind.name}.${own}`
          if (input.back === true) hidden.delete(entry)
          else hidden.add(entry)
        },
      },
      turn_off: {
        takes: '{ "kind": "ContentNote" | "AccountContactRelation", "back"?: true }: an administrator turns notes off, or contacts with several companies',
        run(input) {
          onlyFields(input, 'kind', 'back')
          const kind = textIn(input, 'kind')
          if (kind !== 'ContentNote' && kind !== 'AccountContactRelation') throw new BadCommand('kind is ContentNote or AccountContactRelation')
          if (input.back === true) off.delete(kind)
          else off.add(kind)
        },
      },
      program: {
        takes: '{ "person": "victor" }: with its own sign-in, the app works as this person ("Run As" of its client credentials flow). Victor only reads',
        run(input) {
          onlyFields(input, 'person')
          signIn.program.itself = personOf(input.person).key
        },
      },
      private: {
        takes: '{ "kind": "Opportunity", "back"?: true }: an administrator lets each person see only the records of this kind that they own',
        run(input) {
          onlyFields(input, 'kind', 'back')
          const kind = kindOf(textIn(input, 'kind'))
          if (!kind?.fields.some(({ name }) => name === 'OwnerId')) throw new BadCommand('kind is a kind of record that somebody owns')
          if (input.back === true) owned.delete(kind.name.toLowerCase())
          else owned.add(kind.name.toLowerCase())
        },
      },
      add_field: {
        takes: '{ "kind": "Case", "name": "Floor__c", "label"?: "Floor", "type"?: "string" | "currency" | "double" | "int" | "date" | "datetime" | "boolean" | "reference", "digits"?: 9, "to"?: "Account" }: an administrator adds a field, for a text when nothing else is said. digits: so many behind the point, where it is not two',
        run: addField,
      },
      lock: {
        takes: '{ "record": "<number>", "back"?: true }: an approval over there holds the record, so nobody changes it until it is back',
        run(input) {
          onlyFields(input, 'record', 'back')
          const found = find(textIn(input, 'record'))
          if (!found) throw new BadCommand('there is no such record')
          if (input.back === true) locked.delete(shortId(String(found.row.get('Id'))))
          else locked.add(shortId(String(found.row.get('Id'))))
        },
      },
      busy: {
        takes: '{ "record": "<number>", "times"?: 1 }: somebody else writes this record at the moment, and so many changes of it, or of who is in this campaign, are refused',
        run(input) {
          onlyFields(input, 'record', 'times')
          if (!find(textIn(input, 'record'))) throw new BadCommand('there is no such record')
          busy.set(shortId(textIn(input, 'record')), Number(input.times ?? 1))
        },
      },
      leaves: { takes: '{ "person": "eddie" }: somebody leaves the company, and nothing can be given to them any more', run(input) { onlyFields(input, 'person'); find(userId(personOf(input.person)))!.row.set('IsActive', false) } },
      mails_left: { takes: '{ "mails": 1 }: so many mails can still go out today', run(input) { onlyFields(input, 'mails'); mailsLeft = Number(input.mails) } },
      report: {
        takes: '{ "name": "Won this year", "about"?: "Opportunity", "shape"?: "SUMMARY", "columns"?: ["OPPORTUNITY_NAME", "AMOUNT"], "down"?: ["STAGE_NAME", "CLOSE_DATE:Month"], "across"?: [], "sums"?: ["s!AMOUNT", "RowCount"], "filters"?: [{ "column", "operator", "value" }], "rule"?: "1 OR 2", "day"?: "CREATED_DATE", "sort"?: ["Lead.Score__c:Desc"], "folder"?: "Sales", "rows"?: 20000, "asks"?: 3, "fails"?: true }: somebody makes a report. "rows": over so many of its own, "asks": it takes so many questions until it is ready',
        run: (input) => ({ id: reports.add(input) }),
      },
      dashboard: { takes: '{ "name": "Sales", "reports": ["<number>"], "problem"?: "why one part has no numbers" }: somebody makes a dashboard', run: (input) => ({ id: reports.board(input) }) },
      report_rows: { takes: '{ "report": "<number>" }: all the rows that it counts, before its filters', run(input) { onlyFields(input, 'report'); return { rows: reports.counted(textIn(input, 'report')) } } },
      delete_report: { takes: '{ "report": "<number>" }: somebody deletes a report', run(input) { onlyFields(input, 'report'); reports.drop(textIn(input, 'report')) } },
      reports_left: { takes: '{ "runs": 0 }: so many reports can be run in this hour', run(input) { onlyFields(input, 'runs'); reports.use(1_200 - Number(input.runs)) } },
      currency: {
        takes: '{ "code": "USD", "rate": 1.25 }: the company gets another currency beside the euro, and one euro is so much of it',
        run(input) {
          onlyFields(input, 'code', 'rate')
          const code = textIn(input, 'code')
          if (!/^[A-Z]{3}$/.test(code) || typeof input.rate !== 'number' || !(input.rate > 0)) throw new BadCommand('code is three capitals such as USD, and rate a number above 0')
          currencies[code] = input.rate
          for (const kind of KINDS) for (const { name, usual = null } of moneyOf(kind)) for (const row of rowsOf(kind).values()) if (!row.has(name)) row.set(name, usual)
        },
      },
      certificate: {
        takes: 'nothing: an administrator enters a certificate for the app, and the answer has its private key',
        run() {
          const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
          certificates.push(createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })))
          return { client_id: DEV_SALESFORCE.clientId, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), audience: `https://${LOGIN}` }
        },
      },
      day: {
        takes: '{ "calls": 0 }: so many calls are left for today',
        run(input) {
          onlyFields(input, 'calls')
          if (typeof input.calls !== 'number' || !Number.isInteger(input.calls) || input.calls < 0 || input.calls > DAY_CALLS) throw new BadCommand(`calls is a whole number from 0 to ${DAY_CALLS}`)
          day.used = DAY_CALLS - input.calls
        },
      },
      still_running: {
        takes: '{ "times": 1 }: so many times, a key that was used before is answered with "the first request is still running"',
        run(input) {
          onlyFields(input, 'times')
          if (typeof input.times !== 'number' || !Number.isInteger(input.times) || input.times < 1 || input.times > 100) throw new BadCommand('times is a whole number from 1 to 100')
          running = input.times
        },
      },
      ...signIn.commands,
    },
    messages: () => [...rows.get('EmailMessage')!.values()].map((row) => ({ at: String(row.get('CreatedDate')), from: String(row.get('FromName') ?? row.get('FromAddress')), place: String(row.get('Subject')), text: String(row.get('TextBody') ?? row.get('HtmlBody') ?? '') })),
    account: (person) => signIn.account(person),
    begin(start) {
      const isList = (list: unknown): list is Input[] => Array.isArray(list) && list.every(isRecord)
      if (!isRecord(start) || Object.keys(start).some((name) => !['cases', 'fields', 'records'].includes(name)) || (start.cases === undefined && start.records === undefined) || !(start.cases === undefined || isList(start.cases)) || [start.fields, start.records].some((all) => all !== undefined && !(isRecord(all) && Object.values(all).every(isList)))) {
        throw new BadCommand('salesforce begins with { "cases"?: [{ "customer", "subject", "text"?, … }], "fields"?: { "Account": [{ "name": "Region__c", "type"?: "string" }, { "name": "Partner__c", "type": "reference", "to": "Account" }] }, "records"?: { "Account": [{ "key"?: "C-1001", "Name": "Lumina" }], "Opportunity": [{ "AccountId": "@C-1001", "CreatedDate": "2026-12-31T23:00:00Z", … }] } }')
      }
      if (start.cases) {
        rows.get('Case')!.clear()
        for (const one of start.cases as Input[]) beginCase(one)
      }
      // a company of its own: of each kind that it names there is nothing else, and "@C-1001" stands for the record with this key
      const keys = new Map<string, string>()
      for (const [name, all] of Object.entries((start.fields ?? {}) as Record<string, Input[]>)) for (const one of all) addField({ kind: name, ...one })
      for (const [name, all] of Object.entries((start.records ?? {}) as Record<string, Input[]>)) {
        const kind = kindOf(name)
        if (!kind) throw new BadCommand(`there is no kind ${JSON.stringify(name.slice(0, 40))}`)
        rowsOf(kind).clear()
        const fields = new Set(fieldsOf(kind, null).map((field) => field.name))
        all.forEach(({ key, ...given }, index) => {
          const unknown = Object.keys(given).find((field) => !fields.has(field))
          if (unknown !== undefined) throw new BadCommand(`${kind.name} has no field ${unknown.slice(0, 40)}`)
          const values = Object.fromEntries(Object.entries(given).map(([field, value]) => {
            if (typeof value !== 'string' || !value.startsWith('@')) return [field, value as Value]
            const id = keys.get(value.slice(1))
            if (id === undefined) throw new BadCommand(`no record before this one has the key ${value.slice(1, 60)}`)
            return [field, id]
          }))
          const row = put(kind, {}, null, wholeId(kind.prefix, 100_000 + index))
          // what is there has been written long ago, also what nobody can write
          for (const [field, value] of Object.entries(values)) row.set(field, value === '' ? null : value)
          if (typeof key === 'string') keys.set(key, String(row.get('Id')))
        })
      }
    },
    reset,
  }

  function addField(input: Input): void {
    onlyFields(input, 'kind', 'name', 'label', 'type', 'to', 'digits')
    const kind = kindOf(textIn(input, 'kind'))
    const name = textIn(input, 'name')
    if (!kind || !/^[A-Za-z][A-Za-z0-9_]*__c$/.test(name) || fieldsOf(kind, null).some((one) => one.name === name)) throw new BadCommand('kind is a kind of record, and name a new name that ends in __c')
    const type = ADDED.find((one) => one === (maybeText(input, 'type') ?? 'string'))
    const to = type === 'reference' ? kindOf(textIn(input, 'to')) : null
    if (type === undefined || (type === 'reference' && !to)) throw new BadCommand(`type is one of ${ADDED.join(', ')}, and a reference has "to" with a kind of record`)
    const { digits = 2 } = input
    if (typeof digits !== 'number' || !Number.isInteger(digits) || digits < 0 || digits > 17) throw new BadCommand('digits is how many stand behind the point, from 0 to 17')
    added.set(kind.name, [...(added.get(kind.name) ?? []), {
      name, label: maybeText(input, 'label') ?? name, type, ...(type === 'string' && { length: 255 }), ...(['currency', 'double'].includes(type) && { digits: [Math.min(16, 18 - digits), digits] as const }), ...(to && { to: [to.name], way: name.replace(/__c$/, '__r') }),
    }])
  }
  function valuesIn(kind: Kind, fields: Record<string, unknown>, isNew: boolean, row: Row | null = null): Record<string, Value> {
    try {
      const { values, problems } = problemsOf(kind, fields, null, isNew, row)
      if (problems[0]) throw new BadCommand(problems[0].message)
      return values
    } catch (error) {
      throw error instanceof No ? new BadCommand(error.message) : error
    }
  }
  function meant(input: Input): Row {
    const asked = textIn(input, 'case')
    const found = [...rows.get('Case')!.values()].find((row) => [row.get('Id'), row.get('CaseNumber'), row.get('Subject')].includes(asked))
    if (!found) throw new BadCommand(`there is no case ${JSON.stringify(asked.slice(0, 60))}`)
    return found
  }
}
