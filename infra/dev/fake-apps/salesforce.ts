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
const QUEUES = [['Support', 'Support'], ['Reklamationen', 'Returns']] as const

interface Problem { code: string; message: string; field?: Field }
const sum = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex')

export function createSalesforce(around: Around): AppService {
  const { now } = around
  const signIn = new DeskSignIn(now, { system: 'salesforce', title: 'Salesforce', clientId: DEV_SALESFORCE.clientId, clientSecret: DEV_SALESFORCE.clientSecret, scopes: DEV_SALESFORCE.scopes, between: ' ', lasts: 7200, itself: 'adam' })
  let rows: Map<string, Map<string, Row>>
  let files: Map<string, Uint8Array>
  let mails: Array<{ to: string; cc?: string; subject: string; text: string; from: string; record: string | null }>
  let once: Map<string, { by: string; request: string; answer: Answer; until: number }>
  /** `mia/Case.Margin__c`: a field that somebody may not see. */
  let hidden: Set<string>
  /** Fields that an administrator has added since. */
  let added: Map<string, Field[]>
  let certificates: KeyObject[]
  let locators: Map<string, Array<Record<string, unknown>>>
  let day: { began: number; used: number }
  /** A key whose first request still runs, for so many more calls. */
  let running: number
  let reports: Reports
  /** The money of the company, the usual one first, and how much of it is one of the first. */
  let currencies: Record<string, number>

  const at = () => now().toISOString()
  const shownTime = (value: string): string => new Date(value).toISOString().replace('Z', '+0000')
  const kindIn = (name: string): Kind => {
    const kind = kindOf(name)
    if (!kind) throw new No(404, 'NOT_FOUND', 'The requested resource does not exist')
    return kind
  }
  const rowsOf = (kind: Kind): Map<string, Row> => rows.get(kind.name)!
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
    if (name === 'Task') row.set('IsClosed', row.get('Status') === 'Completed')
  }
  function find(id: string): { kind: Kind; row: Row } | null {
    const kind = KINDS.find(({ prefix }) => id.startsWith(prefix))
    const row = kind && rowsOf(kind).get(shortId(id))
    return row ? { kind: kind!, row } : null
  }

  function reset(): void {
    signIn.reset()
    rows = new Map(KINDS.map(({ name }) => [name, new Map<string, Row>()]))
    files = new Map()
    mails = []
    once = new Map()
    hidden = new Set(PEOPLE.filter(({ key }) => key !== 'olivia').map(({ key }) => `${key}/Case.Margin__c`))
    added = new Map()
    certificates = []
    locators = new Map()
    day = { began: now().getTime(), used: 0 }
    running = 0
    currencies = { EUR: 1 }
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
    put(kindOf('Opportunity')!, { Name: 'Zehn Drucker', AccountId: wholeId('001', 1), Amount: 12_000.5, StageName: 'Negotiation', CloseDate: '2027-06-30', Probability: 60 }, USERS[2]!)
    put(kindOf('Lead')!, { FirstName: 'Vera', LastName: 'Vogel', Company: 'Vogel & Co', Email: 'vera@vogel.test', LeadSource: 'Web' }, USERS[2]!)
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
  function wrongIn({ label, name, type, length, digits, choices, isStrict, to = [] }: Field, value: unknown): string | { value: Value } {
    if (value === null || value === '') return { value: null }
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
      const there = find(text)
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
  function needRight(person: Person, kind: Kind): void {
    if (!mayWrite(person)) throw new No(403, 'INSUFFICIENT_ACCESS_OR_READONLY', `insufficient access rights on object id`)
    if (['User', 'Group', 'RecordType'].includes(kind.name)) throw new No(403, 'INSUFFICIENT_ACCESS_OR_READONLY', `entity type cannot be changed: ${kind.label}`)
  }
  function touched(kind: Kind, row: Row, values: Record<string, Value>): void {
    fill(kind, row, values)
    for (const name of ['LastModifiedDate', 'SystemModstamp']) if (row.has(name)) row.set(name, at())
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
  const worldOf = (person: Person) => ({
    at(name: string): AskedObject | null {
      const kind = kindOf(name)
      return kind && { name: kind.name, fields: fieldsOf(kind, person), rows: [...rowsOf(kind).values()] }
    },
    row(id: string) {
      const found = find(id)
      return found && { object: found.kind.name, row: found.row }
    },
    shown,
  })
  function query(person: Person, text: string, most: number): Answer {
    if (text === '') throw new No(400, 'MALFORMED_QUERY', 'A query string has to be specified')
    // "requires a filter by a single Id on ContentDocumentId or LinkedEntityId"
    if (/\bFROM\s+ContentDocumentLink\b/i.test(text) && !/\b(?:LinkedEntityId|ContentDocumentId)\s*(?:=\s*'|IN\s*\()/i.test(text)) throw new No(400, 'MALFORMED_QUERY', 'Implementation restriction: ContentDocumentLink requires a filter by a single Id on ContentDocumentId or LinkedEntityId using the equals operator or multiple Id\'s using the IN operator.')
    try {
      const { records } = ask(text, worldOf(person), (kind, row) => ({ type: kind, url: addressOf(kind, String(row.get('Id'))) }))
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
    const kind = kindOf(apiName)
    if (!kind) throw new No(400, 'INVALID_TYPE', `Object ${apiName} is not supported in UI API`)
    if (kind.isOutsideUi) throw new No(400, 'INVALID_TYPE', `Object ${kind.name} is not supported in UI API`)
    needRight(person, kind)
    const { values, problems } = problemsOf(kind, fields, person, true)
    const mail = values.Email
    if (problems.length === 0 && allowSaveOnDuplicate !== true && ['Contact', 'Lead'].includes(kind.name) && typeof mail === 'string' && [...rowsOf(kind).values()].some((row) => String(row.get('Email') ?? '').toLowerCase() === mail.toLowerCase())) problems.push({ code: 'DUPLICATES_DETECTED', message: "You're creating a duplicate record. We recommend you use an existing record instead." })
    refuseAll(problems, true)
    const row = put(kind, values, person)
    after(kind, row, person)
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

  function sendMail(person: Person, call: AppCall): Answer {
    const { inputs } = bodyOf(call)
    if (!Array.isArray(inputs) || inputs.length !== 1 || !isRecord(inputs[0])) throw new No(400, 'INVALID_INPUT', 'inputs is a list')
    const { recipientAddresses, ccAddresses, bccAddresses, emailSubject, emailBody, senderType = 'CurrentUser', senderAddress, relatedRecordId, logEmailOnSend = false, sendRichBody = false, addThreadingTokenToSubject = false, addThreadingTokenToBody = false, ...others } = inputs[0]
    const no = (statusCode: string, message: string) => json(400, [{ actionName: 'emailSimple', errors: [{ statusCode, message, fields: [] }], isSuccess: false, outputValues: null }])
    const odd = Object.keys(others)[0]
    if (odd !== undefined) return no('INVALID_API_INPUT', `The parameter ${odd} isn't known to this action.`)
    if (!mayWrite(person)) return no('INSUFFICIENT_ACCESS_OR_READONLY', "You don't have the permission to send email.")
    if (typeof emailSubject !== 'string' || typeof emailBody !== 'string' || typeof recipientAddresses !== 'string' || recipientAddresses === '') return no('REQUIRED_FIELD_MISSING', 'Missing required input parameter: emailSubject, emailBody or recipientAddresses')
    const wrong = [recipientAddresses, ccAddresses, bccAddresses].filter((one): one is string => typeof one === 'string').flatMap((one) => one.split(',')).find((one) => !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(one.trim()))
    if (wrong !== undefined) return no('INVALID_EMAIL_ADDRESS', `Email address is invalid: ${wrong.trim()}`)
    if (senderType === 'OrgWideEmailAddress' && senderAddress !== 'support@fabrikam.test') return no('INVALID_EMAIL_ADDRESS', 'The senderAddress is not one of the organization-wide addresses.')
    const about = typeof relatedRecordId === 'string' ? find(relatedRecordId) : null
    if (relatedRecordId !== undefined && !about) return no('INVALID_CROSS_REFERENCE_KEY', 'The relatedRecordId is not the ID of a record.')
    if (logEmailOnSend === true && !about) return no('REQUIRED_FIELD_MISSING', 'To log an email, you must specify a value in recipientId or relatedRecordId.')
    const from = senderType === 'OrgWideEmailAddress' ? String(senderAddress) : person.email
    const token = about && addThreadingTokenToSubject === true ? ` [ thread::${shortId(String(about.row.get('Id'))).slice(-8)}:: ]` : ''
    const [subject, text] = [`${emailSubject}${token}`, `${emailBody}${addThreadingTokenToBody === true && about ? `\n\nthread::${shortId(String(about.row.get('Id'))).slice(-8)}::` : ''}`]
    mails.push({ to: recipientAddresses, ...(typeof ccAddresses === 'string' && { cc: ccAddresses }), subject, text, from, record: about ? String(about.row.get('Id')) : null })
    if (logEmailOnSend === true && about) {
      const id = about.row.get('Id')!
      put(kindOf('EmailMessage')!, { RelatedToId: id, ...(about.kind.name === 'Case' && { ParentId: id }), Subject: subject, ...(sendRichBody === true ? { HtmlBody: text } : { TextBody: text }), FromAddress: from, FromName: person.name, ToAddress: recipientAddresses, CcAddress: typeof ccAddresses === 'string' ? ccAddresses : null, Incoming: false, Status: '3', MessageDate: at() }, person)
    }
    return json(200, [{ actionName: 'emailSimple', errors: null, isSuccess: true, outputValues: null }])
  }

  function data(person: Person, call: AppCall): Answer {
    const { method, path, pageSize } = call
    const parts = (pattern: string) => partsOf(path, `${DATA}${pattern}`)
    // 200 to 2,000 records in one answer: a smaller number is raised (https://developer.salesforce.com/docs/platform/api-rest/guide/headers-queryoptions.html)
    const wanted = /^batchSize=(\d+)$/i.exec(call.headers['sforce-query-options'] ?? '')?.[1]
    const most = pageSize ?? Math.min(Math.max(Number(wanted ?? 2_000), 200), 2_000)
    if (method === 'GET' && path === `${DATA}/query`) return query(person, call.query.get('q') ?? '', most)
    const more = parts('/query/{locator}')
    if (method === 'GET' && more) return part(more.locator!.split('-')[0]!, Number(more.locator!.split('-')[1] ?? Number.NaN) || 0, most)
    if (method === 'GET' && path === `${DATA}/limits`) return json(200, { DailyApiRequests: { Max: DAY_CALLS, Remaining: DAY_CALLS - day.used } })
    if (method === 'GET' && path === `${DATA}/sobjects`) return json(200, { encoding: 'UTF-8', maxBatchSize: 200, sobjects: KINDS.map((kind) => ({ ...described(kind, [], mayWrite(person)), fields: undefined, recordTypeInfos: undefined, urls: { sobject: `${DATA}/sobjects/${kind.name}` } })) })
    if (path.startsWith(`${DATA}/analytics/`)) {
      const answer = reports.answer(person.key, method, path.slice(DATA.length), call.query, () => bodyOf(call))
      if (answer) return answer
    }
    // https://developer.salesforce.com/docs/atlas.en-us.chatterapi.meta/chatterapi/connect_responses_features.htm
    if (method === 'GET' && path === `${DATA}/connect/organization`) {
      const isOne = Object.keys(currencies).length === 1
      return json(200, { orgId: DEV_SALESFORCE.organization, name: 'Fabrikam', accessTimeout: 120, features: { chatter: true, multiCurrency: !isOne, defaultCurrencyIsoCode: isOne ? Object.keys(currencies)[0] : null }, userSettings: { userId: userId(person) } })
    }
    const about = parts('/sobjects/{kind}/describe')
    if (method === 'GET' && about) {
      const kind = kindIn(about.kind!)
      return json(200, described(kind, fieldsOf(kind, person), mayWrite(person)))
    }
    const bytes = parts('/sobjects/ContentVersion/{id}/VersionData')
    if (method === 'GET' && bytes) {
      needRow(kindOf('ContentVersion')!, bytes.id!)
      return { status: 200, headers: { 'content-type': 'application/octetstream' }, body: files.get(shortId(bytes.id!))! }
    }
    const kinds = parts('/sobjects/{kind}')
    if (kinds && method === 'POST') {
      const kind = kindIn(kinds.kind!)
      needRight(person, kind)
      const { values, problems } = problemsOf(kind, bodyOf(call), person, true)
      refuseFirst(problems)
      const row = put(kind, values, person)
      after(kind, row, person)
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
        return json(200, { attributes: { type: kind.name, url: addressOf(kind.name, String(row.get('Id'))) }, ...Object.fromEntries((asked ?? fields).map(({ name, type }) => [name, shown(type, row.get(name) ?? null)])) })
      }
      if (method === 'PATCH') {
        needRight(person, kind)
        unchangedSince(row, call.headers)
        const { values, problems } = problemsOf(kind, bodyOf(call), person, false, row)
        refuseFirst(problems)
        touched(kind, row, values)
        return { status: 204 }
      }
      if (method === 'DELETE') {
        needRight(person, kind)
        rowsOf(kind).delete(shortId(one.id!))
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
      ...Object.fromEntries(([['cases', 'Case'], ['contacts', 'Contact'], ['accounts', 'Account'], ['leads', 'Lead'], ['opportunities', 'Opportunity'], ['tasks', 'Task'], ['machines', 'Machine__c'], ['comments', 'CaseComment'], ['emails', 'EmailMessage'], ['files', 'ContentVersion'], ['links', 'ContentDocumentLink'], ['reports', 'Report'], ['dashboards', 'Dashboard']] as const).map(([name, kind]) => [name, [...rows.get(kind)!.values()].map((row) => Object.fromEntries([...row].filter(([, value]) => value !== null)))])),
      mails, users: Object.fromEntries(USERS.map((person) => [person.key, userId(person)])), queues: Object.fromEntries(QUEUES.map(([name]) => [name, queueId(name)])), calls_today: day.used, report_runs: reports.used(), hidden: [...hidden].filter((one) => !one.endsWith('/Case.Margin__c')), sign_ins: signIn.state(),
    }),
    signIns: () => ({ site: DEV_SALESFORCE.site, ...signIn.signIns(), 'with a certificate': `POST /_dev/salesforce/certificate gives its key; audience https://${LOGIN} or https://${HOST}, user: the mail address of a person` }),
    guide: {
      follows: [`${DOCS}/platform/api-rest/guide/errorcodes.html`, `${DOCS}/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select.htm`, `${DOCS}/platform/api-rest/guide/resources-sobject-describe.html`, `${DOCS}/platform/api-rest/guide/resources-sobject-retrieve-patch.html`, `${DOCS}/platform/user-interface/references/user-interface`, `${DOCS}/atlas.en-us.api_action.meta/api_action/actions_obj_email_simple.htm`, `${DOCS}/platform/object-reference/references/standard-objects/object-case.html`, `${DOCS}/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_get_reportmetadata.htm`, `${DOCS}/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_limits_limitations.htm`, `${DOCS}/atlas.en-us.api_analytics.meta/api_analytics/analytics_api_dashboard_get_results.htm`, `${DOCS}/atlas.en-us.chatterapi.meta/chatterapi/connect_responses_features.htm`, 'https://help.salesforce.com/s/articleView?id=sf.remoteaccess_oauth_jwt_flow.htm'],
      read: '2026-12-30',
      notPlayed: ['login.salesforce.com as the place of the data: every company has its own address', 'SOSL, functions, groups and questions inside of a question', 'who may see which record: everybody sees all of them, and a field can be hidden', 'converting a lead, approvals, knowledge, orders, campaigns', 'reports that join several blocks (their run is refused), reports of kinds that somebody made, buckets and formulas in a report', 'messages that Salesforce sends by itself: whoever wants news asks for them', 'a sandbox'],
      refusals: [
        { what: 'A session that ended, or a token without the right "api"', answer: '401 or 403 INVALID_SESSION_ID', document: `${DOCS}/platform/api-rest/guide/errorcodes.html` },
        { what: 'A field that nobody has made, or that this account may not see', answer: '400 INVALID_FIELD, with its name', document: `${DOCS}/platform/api/guide/sforce-api-calls-concepts-core-data-objects.html` },
        { what: 'A question with a quote that is not escaped, or a value of another kind', answer: '400 MALFORMED_QUERY or INVALID_FIELD', document: `${DOCS}/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select_quotedstringescapes.htm` },
        { what: 'A text that is too long, a choice that is not listed, a new record without a field that it needs', answer: '400 STRING_TOO_LONG, INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST, REQUIRED_FIELD_MISSING', document: `${DOCS}/platform/api/guide/sforce-api-calls-concepts-core-data-objects.html` },
        { what: 'A return without its serial number: a rule of the company for one form of a case', answer: '400 FIELD_CUSTOM_VALIDATION_EXCEPTION', document: `${DOCS}/platform/api/guide/sforce-api-calls-concepts-core-data-objects.html` },
        { what: 'A second contact with the same mail address', answer: '400 with DUPLICATES_DETECTED inside, unless allowSaveOnDuplicate', document: `${DOCS}/platform/user-interface/references/user-interface` },
        { what: 'A key against repeats that is used for another request', answer: '422; 409 while the first one runs', document: `${DOCS}/platform/user-interface/guide/ui-api-features-records-idempotent.html` },
        { what: 'A change of a record that somebody has changed since', answer: '412, with If-Unmodified-Since', document: `${DOCS}/platform/api-rest/guide/intro-rest-conditional-requests.html` },
        { what: 'A report that somebody deleted, a filter on a column that the report does not offer, a range of days that is none', answer: '404 NOT_FOUND, 400 BAD_REQUEST', document: `${DOCS}/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_error_responses.htm` },
        { what: 'More than 500 reports in an hour that are waited for, or 1,200 that are fetched later', answer: '403 FORBIDDEN, with "every 60 minutes"', document: `${DOCS}/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_limits_limitations.htm` },
        { what: 'The numbers of a run after 24 hours', answer: '404 NOT_FOUND', document: `${DOCS}/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_instances_summaryasync.htm` },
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
          return { id: put(kind, valuesIn(kind, input.fields, true), null).get('Id') }
        },
      },
      change: {
        takes: '{ "record": "<number, or number or subject of a case>", "fields": { "Status": "Closed" } }: a colleague changes a record in Salesforce',
        run(input) {
          onlyFields(input, 'record', 'fields')
          const found = find(textIn(input, 'record')) ?? { kind: kindOf('Case')!, row: meant({ case: input.record }) }
          if (!isRecord(input.fields)) throw new BadCommand('fields is an object such as { "Status": "Closed" }')
          touched(found.kind, found.row, valuesIn(found.kind, input.fields, false, found.row))
        },
      },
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
      add_field: {
        takes: '{ "kind": "Case", "name": "Floor__c", "label"?: "Floor" }: an administrator adds a field for a text',
        run(input) {
          onlyFields(input, 'kind', 'name', 'label')
          const kind = kindOf(textIn(input, 'kind'))
          const name = textIn(input, 'name')
          if (!kind || !/^[A-Za-z][A-Za-z0-9_]*__c$/.test(name) || fieldsOf(kind, null).some((one) => one.name === name)) throw new BadCommand('kind is a kind of record, and name a new name that ends in __c')
          added.set(kind.name, [...(added.get(kind.name) ?? []), { name, label: maybeText(input, 'label') ?? name, type: 'string', length: 255 }])
        },
      },
      report: {
        takes: '{ "name": "Won this year", "about"?: "Opportunity", "shape"?: "SUMMARY", "columns"?: ["OPPORTUNITY_NAME", "AMOUNT"], "down"?: ["STAGE_NAME", "CLOSE_DATE:Month"], "across"?: [], "sums"?: ["s!AMOUNT", "RowCount"], "filters"?: [{ "column", "operator", "value" }], "rule"?: "1 OR 2", "day"?: "CREATED_DATE", "folder"?: "Sales", "rows"?: 20000, "asks"?: 3, "fails"?: true }: somebody makes a report. "rows": over so many of its own, "asks": it takes so many questions until it is ready',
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
      if (!isRecord(start) || Object.keys(start).some((name) => name !== 'cases') || !Array.isArray(start.cases) || start.cases.some((one) => !isRecord(one))) throw new BadCommand('salesforce begins with { "cases": [{ "customer", "subject", "text"?, … }] }')
      rows.get('Case')!.clear()
      for (const one of start.cases as Input[]) beginCase(one)
    },
    reset,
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
