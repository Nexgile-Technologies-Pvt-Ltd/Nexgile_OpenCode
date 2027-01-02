/**
 * A made-up Dynamics 365 (CNX-8, #2016): cases with mails, notes and files, contacts, accounts, opportunities, tasks, and a table that the company
 * has made, over the Web API of Dataverse. The sign-in is the one of the made-up Microsoft Entra ID (`microsoft/entra.ts`).
 *
 * `SendEmail` sends a mail to a customer. So the state has a list of `mails`: a note that stands there would be a mistake that nobody can take
 * back. Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { BadCommand, filesIn, isRecord, jsonOf, onlyFields, PEOPLE, personOf, textIn, typeOf, uuidOf, type Answer, type AppCall, type AppService, type Around, type Input, type Person } from './core.ts'
import { COMPANIES, customerOf, CUSTOMERS, maybeText } from './desk.ts'
import { addUp, appliedIn, MOST_ADDED, type Plain } from './dynamics/apply.ts'
import { ownTablesIn } from './dynamics/own-tables.ts'
import { type Column, columnId, type ColumnType, describedTable, RIGHTS, rightId, shownAs, type Table, TABLES } from './dynamics/tables.ts'
import type { MicrosoftService } from './microsoft.ts'
import { DEV_ENTRA, DYNAMICS_HOST, DYNAMICS_RIGHT, tokenOf } from './microsoft/entra.ts'
import { BadQuery, fieldsIn, filterOf, type Like, ordersOf, sorted, tokensOf } from './microsoft/odata.ts'
import { html } from './oauth.ts'

export const DEV_DYNAMICS = { environment: 'fabrikam.crm4', tenant: DEV_ENTRA.domain, organization: uuidOf('dynamics/organization') } as const
const DOCS = 'https://learn.microsoft.com/en-us/power-apps/developer/data-platform'
const BASE = '/api/data/v9.2'
const RESOURCE = `https://${DYNAMICS_HOST}`
/** Those who work in this Dynamics. A viewer reads and writes nothing. */
const USERS = PEOPLE.filter(({ outside, email }) => !outside && email.endsWith('@acme.test'))
const READS_ONLY = 'victor'
/** The program in its own name: an administrator has made a user for it. */
const APP_USER = 'nexgile-agents'
const QUEUES = [['Support', 'support@fabrikam.test'], ['Reklamationen', 'returns@fabrikam.test']] as const
/** As a base64 text: the usual size of a file. */
const MOST_FILE = 5_242_880
/** An answer has so many rows at the most, a question so many conditions, and an address so many letters. */
const [MOST_ROWS, MOST_CONDITIONS, MOST_LETTERS] = [5_000, 500, 32_768]
const WORDS = 'OData.Community.Display.V1.FormattedValue'
const TABLE = 'Microsoft.Dynamics.CRM.lookuplogicalname'
const GUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'

interface Link { table: string; id: string }
type Value = string | number | boolean | null | Link | Party[]
interface Party { table: string | null; id: string | null; address: string; kind: 1 | 2 | 3 }
interface Row { id: string; version: number; values: Map<string, Value> }
class No extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly headers: Record<string, string> = {}) {
    super(message)
  }
}
const isLink = (value: Value | undefined): value is Link => typeof value === 'object' && value !== null && !Array.isArray(value)

export function createDynamics(around: Around): AppService {
  const { now } = around
  let rows: Map<string, Map<string, Row>>
  /** `mia/incident.new_margin`: a secured column that this user may read and write. */
  let profiles: Set<string>
  /** `incident.prioritycode`: a column that an administrator has secured since. */
  let secured: Set<string>
  let added: Map<string, Column[]>
  let mails: Array<{ to: string; subject: string; text: string; from: string; record: string | null }>
  let closings: Array<{ opportunity: string; subject: string; text: string; revenue: number | null }>
  let hasAppUser: boolean
  /** What the company has made beside the tables that come with the system. */
  let own: Table[]
  /** Those whose roles only read: a person by their key, or the program. */
  let readers: Set<string>
  /** `mia/new_deal`: this user reads only the rows that they own, or none of them. */
  let reads: Map<string, 'own' | 'none'>
  let mostAdded: number

  const allTables = (): Table[] => [...TABLES, ...own]
  const tableOf = (name: string): Table | null => allTables().find((one) => one.name === name) ?? null
  const tableIn = (set: string): Table | null => allTables().find((one) => one.set === set) ?? null
  const entra = () => around.service<MicrosoftService>('microsoft').entra
  const at = () => now().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const columnsOf = ({ name, columns }: Table): Column[] => [...columns, ...(added.get(name) ?? [])].map((column) => (secured.has(`${name}.${column.name}`) ? { ...column, isSecured: true as const } : column))
  const rowsOf = (table: string): Map<string, Row> => rows.get(table)!
  const userId = (key: string): string => uuidOf(`dynamics/systemuser/${key}`)
  const queueId = (name: string): string => uuidOf(`dynamics/queue/${name}`)
  const customerId = (key: string): string => uuidOf(`dynamics/contact/${key}`)
  const companyId = (key: string): string => uuidOf(`dynamics/account/${key}`)
  const wordOf = (value: Value | undefined): string => (typeof value === 'string' ? value : '')
  const find = (table: string, id: string): Row | undefined => rowsOf(table).get(id.toLowerCase())
  const titleOf = ({ table, id }: Link): string => wordOf(find(table, id)?.values.get(tableOf(table)!.title))
  const nextId = (): string => uuidOf(`dynamics/row/${around.next()}`)

  function put(table: Table, values: Readonly<Record<string, Value>>, by: string, id: string = nextId()): Row {
    const row: Row = { id, version: 0, values: new Map(columnsOf(table).map(({ name, usual }) => [name, usual ?? null])) }
    row.values.set(table.id, id)
    for (const name of ['createdon', 'modifiedon']) row.values.set(name, at())
    for (const name of ['createdby', 'modifiedby', 'ownerid']) if (row.values.has(name)) row.values.set(name, { table: 'systemuser', id: userId(by) })
    const first = table.columns.find(({ type }) => type === 'Status')?.choices?.[0]
    if (first) row.values.set('statecode', first.state!).set('statuscode', first.value)
    if (table.name === 'incident') row.values.set('ticketnumber', `CAS-${String(1_001 + rowsOf('incident').size).padStart(5, '0')}-${id.slice(0, 6).toUpperCase()}`)
    rowsOf(table.name).set(id, row)
    fill(table, row, values, by)
    return row
  }
  /** What follows from the values that somebody has written. */
  function fill({ name }: Table, row: Row, values: Readonly<Record<string, Value>>, by: string): void {
    for (const [column, value] of Object.entries(values)) row.values.set(column, value === '' ? null : value)
    const { values: all } = row
    if (name === 'contact' || name === 'lead' || name === 'systemuser') if (all.has('lastname')) all.set('fullname', [all.get('firstname'), all.get('lastname')].filter(Boolean).join(' '))
    if (name === 'opportunity') all.set('customerid', all.get('parentaccountid') ?? all.get('parentcontactid') ?? null)
    if (name === 'annotation') all.set('filesize', wordOf(all.get('documentbody')) === '' ? null : Buffer.from(wordOf(all.get('documentbody')), 'base64').length).set('isdocument', wordOf(all.get('documentbody')) !== '')
    if (name === 'activitymimeattachment') all.set('filesize', Buffer.from(wordOf(all.get('body')), 'base64').length)
    if (name === 'email') {
      const [from] = parties(row, 1)
      all.set('sender', from?.address ?? null).set('emailsender', from?.table ? { table: from.table, id: from.id! } : null).set('torecipients', parties(row, 2).map(({ address }) => `${address};`).join('') || null)
    }
    row.version = 1_000 + around.next()
    all.set('modifiedon', at())
    if (all.has('modifiedby')) all.set('modifiedby', { table: 'systemuser', id: userId(by) })
  }
  const parties = ({ values }: Row, kind: Party['kind']): Party[] => [values.get('from'), values.get('to')].flatMap((one) => (Array.isArray(one) ? one : [])).filter((one) => one.kind === kind)

  function reset(): void {
    rows = new Map(TABLES.map(({ name }) => [name, new Map<string, Row>()]))
    profiles = new Set(['olivia/incident.new_margin'])
    secured = new Set()
    added = new Map()
    mails = []
    closings = []
    hasAppUser = true
    own = []
    readers = new Set([READS_ONLY])
    reads = new Map()
    mostAdded = MOST_ADDED
    const start = (table: string, id: string, values: Record<string, Value>): Row => put(tableOf(table)!, values, 'olivia', id)
    for (const { key, name, email } of USERS) start('systemuser', userId(key), { fullname: name, domainname: email, internalemailaddress: email })
    start('systemuser', userId(APP_USER), { fullname: '# Nexgile Agents', internalemailaddress: 'agents@fabrikam.test', applicationid: DEV_ENTRA.connections.clientId, accessmode: 4 })
    start('transactioncurrency', uuidOf('dynamics/transactioncurrency/EUR'), { currencyname: 'Euro', isocurrencycode: 'EUR', currencysymbol: '€', exchangerate: 1, currencyprecision: 2 })
    for (const [name, emailaddress] of QUEUES) start('queue', queueId(name), { name, emailaddress })
    start('team', uuidOf('dynamics/team/Service'), { name: 'Service' })
    COMPANIES.forEach(({ key, name, domain }) => start('account', companyId(key), { name, websiteurl: `https://${domain}`, emailaddress1: `info@${domain}`, customertypecode: 3, address1_city: 'Berlin', address1_country: 'Germany', new_contractlevel: key === 'kunde' ? 100_000_000 : null }))
    for (const { key, name, email, phone, company, language } of CUSTOMERS) {
      const [first, ...last] = name.split(' ')
      start('contact', customerId(key), { firstname: first!, lastname: last.join(' '), emailaddress1: email, telephone1: phone || null, parentcustomerid: company === null ? null : { table: 'account', id: companyId(company) }, new_language: language === 'de' ? 100_000_000 : 100_000_001 })
    }
    const machine = start('new_machine', uuidOf('dynamics/new_machine/X-17'), { new_name: 'Printer X-17', new_place: 'Hall 3', new_built: 2024, new_account: { table: 'account', id: companyId('kunde') } })
    beginCase({ customer: 'kim', subject: 'Hilfe, mein Drucker brennt! 🔥', text: 'Die Farben sind sehr schön.\nWas soll ich tun?', origin: 2, priority: 1, fields: { new_contractlevel: 100_000_000, new_serialnumber: 'X-17', new_machine: { table: 'new_machine', id: machine.id }, new_margin: 12.5 } })
    beginCase({ customer: 'una', subject: "Order \"2027/03\" isn't here", text: "Where is my order? It's been two weeks.", origin: 3, owner: 'eddie' })
    beginCase({ customer: 'otto', subject: '100% broken_again', text: 'I would like my money back.', status: 5 })
    start('opportunity', uuidOf('dynamics/opportunity/printers'), { name: 'Zehn Drucker', parentaccountid: { table: 'account', id: companyId('kunde') }, estimatedvalue: 12_000.5, estimatedclosedate: '2027-06-30', closeprobability: 60, salesstage: 1 })
  }
  function beginCase(input: Input): Row {
    onlyFields(input, 'customer', 'subject', 'text', 'status', 'priority', 'origin', 'owner', 'fields')
    const { key } = customerOf(input.customer ?? 'kim')
    const own = input.fields ?? {}
    if (!isRecord(own)) throw new BadCommand('fields is an object such as { "new_floor": 3 }')
    const table = tableOf('incident')!
    const odd = Object.keys(own).find((name) => !columnsOf(table).some((column) => column.name === name))
    if (odd !== undefined) throw new BadCommand(`a case has no column ${odd}`)
    const status = columnsOf(table).find(({ name }) => name === 'statuscode')!.choices!.find(({ value }) => value === (input.status ?? 1))
    if (!status) throw new BadCommand('status is the number of a status reason, such as 5 for a solved problem')
    return put(table, {
      title: textIn(input, 'subject'), description: maybeText(input, 'text') ?? null, customerid: { table: 'contact', id: customerId(key) }, statecode: status.state!, statuscode: status.value, prioritycode: Number(input.priority ?? 2), caseorigincode: Number(input.origin ?? 2),
      ...(input.owner !== undefined && { ownerid: { table: 'systemuser', id: userId(personOf(input.owner).key) } }), ...(own as Record<string, Value>),
    }, 'olivia')
  }

  // ── Who asks, and what they may do ──────────────────────────────────────────────────────────

  /** The key of the user behind a token: a person, or the program in its own name. */
  function userIn(call: AppCall): string {
    const found = entra().grants.look(tokenOf(call))
    const no = (why: string) => new No(401, '', why, { 'www-authenticate': `Bearer authorization_uri=https://login.microsoftonline.com/${DEV_ENTRA.tenantId}/oauth2/authorize, resource_id=${RESOURCE}/` })
    if (typeof found === 'string') throw no(found === 'expired' ? 'The token has expired.' : 'HTTP Error 401 - Unauthorized: Access is denied')
    const { audience, person, scopes } = found.grant
    if (audience !== RESOURCE) throw no('The audience of the token is another one.')
    if (person === null) {
      if (!hasAppUser) throw new No(403, '0x80072560', 'The user is not a member of the organization.')
      return APP_USER
    }
    if (!scopes.includes(DYNAMICS_RIGHT)) throw no('The token has no right for this.')
    if (!USERS.includes(person)) throw new No(403, '0x80072560', 'The user is not a member of the organization.')
    return person.key
  }
  const maySee = (user: string, { name }: Table, column: Column): boolean => column.isSecured !== true || profiles.has(`${user}/${name}.${column.name}`)
  function needRight(user: string, { name, label }: Table, right: 'Create' | 'Write' | 'Delete'): void {
    if (readers.has(user) || own.some((one) => one.name === name)) throw new No(403, '0x80040220', `Principal user (Id=${userId(user)}, type=8, roleCount=1, privilegeCount=120, accessMode=0) is missing prv${right}${label.replace(/\W/g, '')} privilege (Id=${rightId(right, name)}) on OTC=112 for entity '${name}' (LocalizedName='${label}').`)
  }

  /** A role gives the right to read a table, and can say that it is only for the rows that somebody owns. Those of others are in no list, and nothing says so. */
  function readable(user: string, { name, label }: Table): (row: Row) => boolean {
    const how = reads.get(`${user}/${name}`)
    if (how === 'none') throw new No(403, '0x80040220', `Principal user (Id=${userId(user)}, type=8, roleCount=1, privilegeCount=120, accessMode=0) is missing prvRead${label.replace(/\W/g, '')} privilege (Id=${rightId('Read', name)}) on OTC=1 for entity '${name}'.`)
    if (how === undefined) return () => true
    return ({ values }) => { const owner = values.get('ownerid'); return isLink(owner) && owner.id === userId(user) }
  }

  // ── What is written ──────────────────────────────────────────────────────────────────

  function bodyOf({ body }: AppCall): Record<string, unknown> {
    const value = jsonOf(body)
    if (!isRecord(value)) throw new No(400, '0x80048d19', 'Error identified in Payload provided by the user, for Entity: An error occurred while validating input parameters.')
    return value
  }
  const payload = (table: Table, why: string) => new No(400, '0x80048d19', `Error identified in Payload provided by the user for Entity :'${table.set}', For more information on this error please follow this help link https://go.microsoft.com/fwlink/?linkid=2195293  ----> InnerException : Microsoft.OData.ODataException: ${why}`)
  /** `/contacts(1111…)`, or the whole address. */
  function linkFrom(table: Table, value: unknown, as: string, targets: readonly string[]): Link {
    const found = typeof value === 'string' ? new RegExp(`^(?:.*/)?([a-z_]+)\\((${GUID})\\)$`).exec(value) : null
    const target = found && tableIn(found[1]!)
    if (!found || !target) throw payload(table, `The value of '${as}@odata.bind' is no address of a row.`)
    if (!targets.includes(target.name)) throw new No(400, '0x80048d19', `Error identified in Payload: the navigation property '${as}' does not lead to '${target.name}'.`)
    if (!find(target.name, found[2]!)) throw new No(404, '0x80040217', `Entity '${target.label}' With Id = ${found[2]!.toLowerCase()} Does Not Exist`)
    return { table: target.name, id: found[2]!.toLowerCase() }
  }
  function valuesIn(table: Table, given: Readonly<Record<string, unknown>>, user: string | null, isNew: boolean): Record<string, Value> {
    const columns = columnsOf(table)
    const values: Record<string, Value> = {}
    const has = (name: string): string => (name.startsWith('email_activity_parties') ? name : name.replace(/@odata\.bind$/, ''))
    for (const [name, value] of Object.entries(given)) {
      if (table.name === 'email' && name === 'email_activity_parties') {
        Object.assign(values, partiesFrom(table, value))
        continue
      }
      const way = name.endsWith('@odata.bind') ? columns.find(({ to }) => to?.some(({ as }) => as === has(name))) : undefined
      const column = way ?? columns.find((one) => one.name === name && one.to === undefined)
      if (!column) {
        if (columns.some((one) => one.to !== undefined && (one.name === name || shownAs(one) === name))) throw new No(400, '0x80048d19', 'CRM do not support direct update of Entity Reference properties, Use Navigation properties instead.')
        throw payload(table, `${name.endsWith('@odata.bind') ? 'An undeclared property' : 'The property'} '${has(name)}' ${name.endsWith('@odata.bind') ? 'which only has property annotations in the payload but no property value was found in the payload.' : `does not exist on type 'Microsoft.Dynamics.CRM.${table.name}'. Make sure to only use property names that are defined by the type.`}`)
      }
      if (user !== null && !maySee(user, table, column)) throw new No(403, '0x8004f507', `The user with id ${userId(user)} does not have ${isNew ? 'Create' : 'Update'} permissions for the '${column.name}' attribute in the '${table.name}' entity. The '${table.set}' entity's column is secured.`)
      // it takes the value of a column that nobody writes, and leaves it as it is
      if (user !== null && (column.written === 'fixed' || (column.written === 'once' && !isNew))) continue
      const as = has(name)
      const link = way && value !== null ? linkFrom(table, value, as, column.to!.filter((one) => one.as === as).map((one) => one.table)) : null
      if (way && value === null && isLink(values[column.name])) continue
      values[column.name] = way ? link : valueIn(table, column, value)
    }
    return values
  }
  function valueIn(table: Table, { name, type, choices, most, format }: Column, value: unknown): Value {
    if (value === null) return null
    const literal = (kind: string) => payload(table, `Cannot convert the literal '${String(value).slice(0, 60)}' to the expected type '${kind}'.`)
    const wrong = (code: string, why: string) => new No(400, code, `A validation error occurred.  ${why}`)
    if (type === 'Boolean') {
      if (typeof value !== 'boolean') throw literal('Edm.Boolean')
      return value
    }
    if (type === 'Integer' || type === 'Picklist' || type === 'State' || type === 'Status') {
      if (typeof value !== 'number' || !Number.isInteger(value)) throw literal('Edm.Int32')
      if (choices && !choices.some((one) => one.value === value)) throw wrong('0x8004431a', `The value ${value} of '${name}' on record of type '${table.name}' is outside the valid range. Accepted Values: ${choices.map((one) => one.value).join(',')}`)
      return value
    }
    if (type === 'Money') {
      if (typeof value !== 'number') throw literal('Edm.Decimal')
      return Number(value.toFixed(2))
    }
    if (typeof value !== 'string') throw literal('Edm.String')
    if (type === 'MultiSelectPicklist') {
      const all = value.split(',').filter((one) => one !== '').map(Number)
      const odd = all.find((one) => !choices!.some((choice) => choice.value === one))
      if (odd !== undefined) throw wrong('0x8004431a', `The value ${odd} of '${name}' on record of type '${table.name}' is outside the valid range. Accepted Values: ${choices!.map((one) => one.value).join(',')}`)
      return all.sort((a, b) => a - b).join(',')
    }
    if (type === 'DateTime') {
      if (format === 'DateOnly') {
        if (!/^\d{4}-\d\d-\d\d$/.test(value) || Number.isNaN(Date.parse(value))) throw literal('Edm.Date')
        return value
      }
      if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) || Number.isNaN(Date.parse(value))) throw literal('Edm.DateTimeOffset')
      return new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z')
    }
    if (type === 'Uniqueidentifier') {
      if (!new RegExp(`^${GUID}$`).test(value)) throw literal('Edm.Guid')
      return value.toLowerCase()
    }
    if (name === 'documentbody' && value.length > MOST_FILE) throw new No(400, '0x80044a02', 'Attachment file size is too big.')
    if (most !== undefined && value.length > most) throw wrong('0x80044331', `The length of the '${name}' attribute of the '${table.name}' entity exceeded the maximum allowed length of '${most}'.`)
    return value
  }
  /** Who a mail is from, and to whom it goes. */
  function partiesFrom(table: Table, value: unknown): Record<string, Value> {
    if (!Array.isArray(value)) throw payload(table, 'A collection is expected for email_activity_parties.')
    const all = value.map((one): Party => {
      const { participationtypemask: kind, addressused, ...ways } = isRecord(one) ? one : {}
      if (kind !== 1 && kind !== 2 && kind !== 3) throw payload(table, `participationtypemask ${String(kind)} is not known here.`)
      const [way] = Object.entries(ways)
      if (!way) return { table: null, id: null, address: String(addressused ?? ''), kind }
      const as = way[0].replace(/@odata\.bind$/, '')
      const name = as.replace(/^partyid_/, '')
      if (!['account', 'contact', 'queue', 'systemuser'].includes(name)) throw payload(table, `An undeclared property '${as}'.`)
      const link = linkFrom(table, way[1], as, [name])
      const { values } = find(link.table, link.id)!
      return { ...link, address: wordOf(values.get(({ account: 'emailaddress1', contact: 'emailaddress1', queue: 'emailaddress', systemuser: 'internalemailaddress' } as Record<string, string>)[name]!)), kind }
    })
    return { from: all.filter(({ kind }) => kind === 1), to: all.filter(({ kind }) => kind !== 1) }
  }
  /** Only the forms for people know that a business needs a column. This interface asks for what the system itself needs. */
  function needed(table: Table, values: Readonly<Record<string, Value>>): void {
    if (table.name === 'incident' && !isLink(values.customerid)) throw new No(400, '0x80040203', 'You should specify a parent contact or account.')
  }
  /** A rule of this company, and one of the system. */
  function follows(table: Table, row: Row | null, values: Record<string, Value>): void {
    const stands = (name: string): Value | undefined => (Object.hasOwn(values, name) ? values[name] : row?.values.get(name))
    if (table.name === 'incident' && values.statecode === 1 && row?.values.get('statecode') !== 1) throw new No(400, '0x80040203', 'This message can not be used to set the state of incident to Resolved. In order to set state of incident to Resolved, use the CloseIncidentRequest message instead.')
    const statuses = columnsOf(table).find(({ type }) => type === 'Status')?.choices
    const state = Object.hasOwn(values, 'statecode') ? values.statecode : row?.values.get('statecode') ?? 0
    if (statuses && Object.hasOwn(values, 'statecode') && !Object.hasOwn(values, 'statuscode')) values.statuscode = statuses.find((one) => one.state === state)!.value
    if (statuses && Object.hasOwn(values, 'statuscode') && !statuses.some((one) => one.value === values.statuscode && one.state === state)) throw new No(400, '0x80048408', `${String(values.statuscode)} is not a valid status code for state code ${table.label}State.${String(state)} on ${table.name}${row ? ` with Id ${row.id}` : ''}.`)
    // the business rule that an administrator has made here
    if (table.name === 'incident' && stands('casetypecode') === 3 && !stands('new_serialnumber')) throw new No(400, '0x80040265', 'A request needs the serial number.')
  }
  function noDouble(table: Table, values: Readonly<Record<string, Value>>, headers: Record<string, string>, own: string | null): void {
    if (headers['mscrm.suppressduplicatedetection'] !== 'false') return
    const mail = values.emailaddress1
    if (!['contact', 'account'].includes(table.name) || typeof mail !== 'string') return
    if ([...rowsOf(table.name).values()].some(({ id, values: other }) => id !== own && wordOf(other.get('emailaddress1')).toLowerCase() === mail.toLowerCase())) throw new No(412, '0x80040333', 'A record was not created or updated because a duplicate of the current record already exists.')
  }

  // ── What is read ───────────────────────────────────────────────────────────────────

  const labelOf = ({ choices }: Column, value: Value): string => choices?.find((one) => one.value === value)?.label ?? ''
  const wordsFor = (column: Column, value: Value): string | null => {
    if (value === null) return null
    if (isLink(value)) return titleOf(value)
    if (column.type === 'MultiSelectPicklist') return String(value).split(',').map((one) => labelOf(column, Number(one))).join('; ')
    if (column.choices) return labelOf(column, value)
    if (typeof value === 'boolean') return value ? 'Yes' : 'No'
    if (column.type === 'Money') return `€${(value as number).toFixed(2)}`
    return column.type === 'DateTime' || column.type === 'Integer' ? String(value) : null
  }
  /** A secured column comes back empty, and nothing says that there is something in it. */
  const seenValue = (user: string, table: Table, column: Column, row: Row): Value => (maySee(user, table, column) ? row.values.get(column.name) ?? null : null)
  /** The columns that `$select` names. Without it, all of them. */
  function chosen(table: Table, select: string | null): Column[] {
    const columns = columnsOf(table).filter(({ type }) => type !== 'PartyList')
    if (select === null) return columns
    return select.split(',').map((name) => {
      const found = columns.find((one) => shownAs(one) === name.trim())
      if (!found) throw new No(400, '0x80060888', `Could not find a property named '${name.trim()}' on type 'Microsoft.Dynamics.CRM.${table.name}'.`)
      return found
    })
  }
  /** `$expand=primarycontactid($select=fullname),customerid_contact($select=emailaddress1)`: rows behind a lookup. */
  interface Expanded { as: string; from: Column; table: Table; columns: Column[] }
  function wayOf(table: Table, as: string): Omit<Expanded, 'columns'> {
    const from = columnsOf(table).find(({ type, to }) => type !== 'PartyList' && type !== 'Owner' && to?.some((one) => one.as === as))
    if (!from) throw new No(400, '0x80060888', `Could not find a property named '${as}' on type 'Microsoft.Dynamics.CRM.${table.name}'.`)
    return { as, from, table: tableOf(from.to!.find((one) => one.as === as)!.table)! }
  }
  function expandedIn(table: Table, expand: string | null): Expanded[] {
    if (expand === null) return []
    const all = expand.split(/,(?![^(]*\))/)
    if (all.length > 15) throw new No(400, '0x80060888', 'The number of $expand options is limited to 15.')
    return all.map((one) => {
      const [, as, select] = /^(\w+)(?:\(\$select=([\w,]+)\))?$/.exec(one.trim()) ?? []
      if (as === undefined) throw new No(400, '0x80060888', `The expand ${one} is not one that this made-up service plays.`)
      const way = wayOf(table, as)
      return { ...way, columns: chosen(way.table, select ?? null) }
    })
  }
  function behind(row: Row, { from, table }: Pick<Expanded, 'from' | 'table'>): Row | null {
    const link = row.values.get(from.name)
    return isLink(link) && link.table === table.name ? (find(link.table, link.id) ?? null) : null
  }
  function shown(user: string, table: Table, row: Row, columns: readonly Column[], prefer: string, expanded: readonly Expanded[] = []): Record<string, unknown> {
    const asked = /odata\.include-annotations="([^"]*)"/.exec(prefer)?.[1]?.split(',') ?? []
    const wants = (name: string) => asked.includes('*') || asked.includes(name)
    const out: Record<string, unknown> = { '@odata.etag': `W/"${row.version}"`, [table.id]: row.id }
    for (const column of columns) {
      const value = asSaid(column, seenValue(user, table, column, row))
      const name = shownAs(column)
      const words = wordsFor(column, value)
      if (words !== null && wants(WORDS)) out[`${name}@${WORDS}`] = words
      if (isLink(value) && wants(TABLE)) out[`${name}@${TABLE}`] = value.table
      out[name] = isLink(value) ? value.id : value
    }
    for (const one of expanded) {
      const there = maySee(user, table, one.from) ? behind(row, one) : null
      out[one.as] = there && shown(user, one.table, there, one.columns, prefer)
    }
    return out
  }
  /** For its database "Müller" and "MULLER" are one word. */
  const same = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ß', 'ss').toLowerCase()
  const sameWhole = (text: string): string => same(text).trimEnd()
  /** "%", "_" and "[…]" mean more than themselves, unless they stand in brackets. */
  const like: Like = (value, part, how) => {
    if (how !== 'contains' && /^%/.test(part)) throw new No(400, '0x80048570', 'This query uses a leading wildcard value in a filter condition.')
    const pattern = same(part).replace(/\[\^?[^\]]*\]|[%_]|[\\^$.*+?()[\]{}|/]/g, (one) => (one === '%' ? '[^]*' : one === '_' ? '[^]' : one.length > 1 ? `[${one.slice(1, -1).replace(/[\\\]]/g, '\\$&')}]` : `\\${one}`))
    return new RegExp(`${how === 'endswith' ? '' : how === 'startswith' ? '^' : ''}${pattern}${how === 'endswith' ? '$' : ''}`, 'iu').test(same(value))
  }
  /** What a filter compares has to be of the kind of its column. */
  const FITS: Readonly<Record<string, readonly string[]>> = { String: ['text'], Memo: ['text'], Integer: ['number'], BigInt: ['number'], Decimal: ['number'], Double: ['number'], Money: ['number'], Picklist: ['number'], State: ['number'], Status: ['number'], DateTime: ['date'], Boolean: ['name'], Lookup: ['id'], Customer: ['id'], Owner: ['id'], Uniqueidentifier: ['id'], MultiSelectPicklist: ['text'] }
  const FUNCTION = /'(?:[^']|'')*'|Microsoft\.Dynamics\.CRM\.(\w+)\(PropertyName='([^']+)'(?:,PropertyValues=(\[[^\]]*\]))?\)/g
  function matching(user: string, table: Table, filter: string | null): (row: Row) => boolean {
    if (filter === null) return () => true
    const tests: Array<{ name: string; how: string; values: string[] }> = []
    const text = filter.replace(FUNCTION, (whole, how?: string, name?: string, values?: string) => {
      if (how === undefined) return whole
      if (how === 'EqualUserId') return `f${tests.push({ name: name!, how: 'In', values: [userId(user)] }) - 1} eq true`
      if (!['ContainValues', 'In'].includes(how) || values === undefined) throw new No(400, '0x80060888', `The function ${how} is not one that this made-up service plays.`)
      return `f${tests.push({ name: name!, how, values: (JSON.parse(values!) as unknown[]).map(String) }) - 1} eq true`
    })
    const columns = columnsOf(table)
    const ways = new Map<string, Omit<Expanded, 'columns'>>()
    const named = (name: string): Column => {
      const [as = '', inner] = name.split('/')
      if (inner !== undefined) {
        const way = wayOf(table, as)
        ways.set(as, way)
        return inner === way.table.id ? { ...way.table.columns.find((one) => one.name === inner)! } : chosen(way.table, inner)[0]!
      }
      const found = columns.find((one) => shownAs(one) === name || (one.to !== undefined && one.name === name))
      if (!found) throw new No(400, '0x80060888', `Could not find a property named '${name}' on type 'Microsoft.Dynamics.CRM.${table.name}'.`)
      return found
    }
    const names = fieldsIn(text)
    if (names.length > MOST_CONDITIONS) throw new No(400, '0x8004430C', 'Number of conditions in query exceeded maximum limit.')
    for (const name of names) if (!/^f\d+$/.test(name)) named(name)
    const used = columns.filter((column) => names.includes(shownAs(column)) || names.includes(column.name))
    const tokens = tokensOf(text)
    for (const [index, { kind, text: name }] of tokens.entries()) {
      const [operator, value] = [tokens[index + 1], tokens[index + 2]]
      if (kind !== 'name' || /^f\d+$/.test(name) || operator?.kind !== 'name' || !['eq', 'ne', 'gt', 'ge', 'lt', 'le'].includes(operator.text) || !value || value.text === 'null') continue
      const { type, format } = named(name)
      if (!FITS[type]!.includes(value.kind) || (format === 'DateOnly' && value.text.includes('T'))) throw new No(400, '0x80060888', `A binary operator with incompatible types was detected. Found operand types '${type}' and '${value.kind}' for operator kind '${operator.text}'.`)
    }
    const test = filterOf(text, like, sameWhole)
    return (row) => {
      const value = (column: Column): unknown => {
        const found = seenValue(user, table, column, row)
        return isLink(found) ? found.id : found
      }
      const item: Record<string, unknown> = Object.fromEntries(used.flatMap((column) => [[shownAs(column), value(column)], [column.name, value(column)]]))
      for (const [as, way] of ways) {
        const there = behind(row, way)
        item[as] = there && Object.fromEntries(columnsOf(way.table).map((column) => [shownAs(column), column.name === way.table.id ? there.id : seenValue(user, way.table, column, there)]))
      }
      tests.forEach(({ name, how, values }, index) => {
        const there = value(named(name))
        item[`f${index}`] = how === 'In' ? values.some((one) => String(there).toLowerCase() === one.toLowerCase()) : typeof there === 'string' && values.some((one) => there.split(',').includes(one))
      })
      return test(item)
    }
  }
  /** What its database has beside what it says: a time has thousandths, and nobody sees them. */
  const plainOf = (user: string, table: Table, column: Column, row: Row): Plain => {
    const value = seenValue(user, table, column, row)
    return isLink(value) ? value.id : (value as Plain)
  }
  const asSaid = ({ type, format }: Column, value: Value): Value => (type === 'DateTime' && format !== 'DateOnly' && typeof value === 'string' ? value.replace(/\.\d+Z$/, 'Z') : value)
  const context = ({ set }: Table, more = '') => ({ '@odata.context': `${RESOURCE}${BASE}/$metadata#${set}${more}` })
  function addedUp(user: string, table: Table, query: URLSearchParams): Answer {
    if ([...query.keys()].some((name) => name !== '$apply')) throw new No(400, '0x80060888', 'This made-up service plays $apply alone.')
    if (table.kind !== undefined) throw new No(400, '0x80060888', `The table ${table.name} cannot be added up.`)
    const asked = appliedIn(query.get('$apply')!)
    const columns = new Map([...asked.by, ...asked.parts.flatMap(({ name }) => name ?? [])].map((name) => [name, chosen(table, name)[0]!]))
    for (const name of asked.by) if (columns.get(name)!.type === 'DateTime') throw new No(400, '0x80060888', `The column ${name} cannot be used in groupby, because it is a time.`)
    for (const { how, name } of asked.parts) {
      const type = name === null ? null : columns.get(name)!.type
      if (type !== null && !['Integer', 'BigInt', 'Decimal', 'Double', 'Money', ...(how === 'min' || how === 'max' ? ['DateTime'] : [])].includes(type)) throw new No(400, '0x80060888', `The column ${name!} of the type ${type} cannot be used with ${how}.`)
    }
    const rows = [...rowsOf(table.name).values()].filter(readable(user, table)).filter(matching(user, table, asked.filter))
    if (rows.length > mostAdded) throw new No(400, '0x8004E023', 'AggregateQueryRecordLimit exceeded. Cannot perform this operation.')
    const out = addUp(rows, asked, (row, name) => plainOf(user, table, columns.get(name)!, row), (name) => columns.get(name)!.type as ColumnType, sameWhole)
    for (const one of out) for (const { how, name, as } of asked.parts) if (how !== 'count' && Object.hasOwn(one, as)) one[as] = asSaid(columns.get(name!)!, one[as]!) as Plain
    return { status: 200, body: { ...context(table), value: out.slice(0, MOST_ROWS), ...(out.length > MOST_ROWS && { '@odata.nextLink': `${RESOURCE}${BASE}/${table.set}?${query.toString()}&$skiptoken=more` }) } }
  }
  function list(user: string, table: Table, call: AppCall): Answer {
    const { query, headers, pageSize } = call
    if (call.path.length + call.search.length > MOST_LETTERS) throw new No(414, '0x80060888', 'The request URI is too long.')
    if (query.has('$apply')) return addedUp(user, table, query)
    const odd = [...query.keys()].find((name) => !['$select', '$filter', '$orderby', '$top', '$expand', '$skiptoken', '$count'].includes(name))
    if (odd !== undefined) throw new No(400, '0x80060888', `The query parameter ${odd} is not supported.`)
    const prefer = headers.prefer ?? ''
    const columns = chosen(table, query.get('$select'))
    const expanded = expandedIn(table, query.get('$expand'))
    const orders = query.get('$orderby') === null ? [] : ordersOf(query.get('$orderby')!)
    const sortedBy = orders.map(({ field }) => {
      const column = columnsOf(table).find((one) => shownAs(one) === field)
      if (!column) throw new No(400, '0x80060888', `Could not find a property named '${field}' on type 'Microsoft.Dynamics.CRM.${table.name}'.`)
      return column
    })
    const all = [...rowsOf(table.name).values()].filter(readable(user, table)).filter(matching(user, table, query.get('$filter')))
    // a lookup stands where the name of its row does
    const items = sorted(all.map((row) => ({ row, [table.id]: row.id, ...Object.fromEntries(sortedBy.map((column) => { const value = row.values.get(column.name); return [shownAs(column), isLink(value) ? titleOf(value) : value] })) })), [...orders, { field: table.id, down: false }]).map(({ row }) => row)
    const most = table.kind === 'Elastic' ? 500 : MOST_ROWS
    const counted = query.get('$count') === 'true' ? { '@odata.count': Math.min(all.length, most), ...(/totalrecordcountlimitexceeded|annotations="\*"|CRM\.\*/.test(prefer) && { '@Microsoft.Dynamics.CRM.totalrecordcount': Math.min(all.length, most), '@Microsoft.Dynamics.CRM.totalrecordcountlimitexceeded': all.length > most }) } : {}
    const top = query.get('$top')
    if (top !== null) return { status: 200, body: { ...context(table), ...counted, value: items.slice(0, Math.min(Number(top), most)).map((row) => shown(user, table, row, columns, prefer, expanded)) } }
    const asked = Number(/odata\.maxpagesize=(\d+)/.exec(prefer)?.[1] ?? most)
    const size = Math.min(asked, pageSize ?? asked, most)
    const token = query.get('$skiptoken')
    const last = token === null ? null : (new RegExp(`last="(${GUID})"`).exec(decodeURIComponent(/pagingcookie="([^"]*)"/.exec(token)?.[1] ?? ''))?.[1] ?? null)
    if (token !== null && last === null) throw new No(400, '0x80060888', 'Malformed paging cookie')
    // behind the last one that was given, whatever has come or gone since
    const there = last === null ? -1 : items.findIndex(({ id }) => id === last)
    const from = last === null ? 0 : there >= 0 ? there + 1 : Math.max(0, items.findIndex(({ id }) => id > last))
    const next = [...query].filter(([name]) => name !== '$skiptoken').map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    const behindIt = items[from + size - 1]
    next.push(`$skiptoken=${encodeURIComponent(`<cookie pagenumber="2" pagingcookie="${encodeURIComponent(`<cookie page="1" last="${behindIt?.id ?? ''}" />`)}" istracking="False" />`)}`)
    return {
      status: 200,
      headers: { ...(prefer !== '' && { 'preference-applied': prefer }) },
      body: { ...context(table), ...counted, value: items.slice(from, from + size).map((row) => shown(user, table, row, columns, prefer, expanded)), ...(from + size < items.length && { '@odata.nextLink': `${RESOURCE}${BASE}/${table.set}?${next.join('&')}` }) },
    }
  }

  // ── One row ───────────────────────────────────────────────────────────────────────

  /**
   * "Delete: Cascade": what was written about a row goes with it, and the files of a mail with the mail.
   * https://learn.microsoft.com/en-us/dynamics365/developer/reference/entities/email#BKMK_Incident_Emails, and so for notes, tasks and the resolutions of a case.
   */
  function remove(table: string, id: string): void {
    rowsOf(table).delete(id)
    for (const { name } of TABLES) {
      for (const row of [...rowsOf(name).values()]) {
        const isAbout = ['regardingobjectid', 'objectid', ...(name === 'incidentresolution' ? ['incidentid'] : [])].some((column) => {
          const to = row.values.get(column) as { table: string; id: string } | null | undefined
          return to?.table === table && to.id === id
        })
        if (isAbout) remove(name, row.id)
      }
    }
  }
  function seenRow(user: string, table: Table, id: string): Row {
    const row = needRow(table, id)
    if (!readable(user, table)(row)) throw new No(403, '0x80040220', `SecLib::AccessCheckEx failed. Entity Name: ${table.name}, OwnershipType: UserOwned, requiredAccess: ReadAccess`)
    return row
  }
  function needRow(table: Table, id: string): Row {
    const row = find(table.name, id)
    if (!row) throw new No(404, '0x80040217', `Entity '${table.label}' With Id = ${id.toLowerCase()} Does Not Exist`)
    return row
  }
  const entityAt = (table: Table, { id }: Row) => ({ 'odata-entityid': `${RESOURCE}${BASE}/${table.set}(${id})` })
  function make(user: string, table: Table, call: AppCall, id: string | null): Answer {
    needRight(user, table, 'Create')
    if (table.name === 'incidentresolution' || table.name === 'systemuser') throw new No(400, '0x80040800', `The 'Create' method does not support entities of type '${table.name}'.`)
    const given = bodyOf(call)
    const values = valuesIn(table, given, user, true)
    const own = id ?? (typeof values[table.id] === 'string' ? (values[table.id] as string) : null)
    if (own !== null && find(table.name, own)) throw new No(412, id === null ? '0x80040237' : '0x80060892', id === null ? 'Cannot insert duplicate key.' : 'A record with matching key values already exists.')
    needed(table, values)
    follows(table, null, values)
    noDouble(table, values, call.headers, null)
    const row = put(table, values, user, (own ?? nextId()).toLowerCase())
    if (!/return=representation/.test(call.headers.prefer ?? '')) return { status: 204, headers: entityAt(table, row) }
    return { status: 201, headers: entityAt(table, row), body: { '@odata.context': `${RESOURCE}${BASE}/$metadata#${table.set}/$entity`, ...shown(user, table, row, chosen(table, call.query.get('$select')), call.headers.prefer ?? '') } }
  }
  function change(user: string, table: Table, call: AppCall, id: string): Answer {
    const { 'if-match': expected, 'if-none-match': none } = call.headers
    const there = find(table.name, id)
    if (none === '*' && there) throw new No(412, '0x80060892', 'A record with matching key values already exists.')
    if (!there) {
      if (expected !== undefined) needRow(table, id)
      return make(user, table, call, id.toLowerCase())
    }
    needRight(user, table, 'Write')
    if (expected !== undefined && expected !== '*' && expected !== `W/"${there.version}"`) throw new No(412, '0x80060882', 'The version of the existing record doesn\'t match the RowVersion property provided.')
    const values = valuesIn(table, bodyOf(call), user, false)
    follows(table, there, values)
    noDouble(table, values, call.headers, there.id)
    fill(table, there, values, user)
    return { status: 204, headers: entityAt(table, there) }
  }
  function closeCase(user: string, call: AppCall): Answer {
    const { IncidentResolution: about, Status: status } = bodyOf(call)
    const table = tableOf('incident')!
    needRight(user, table, 'Write')
    if (!isRecord(about) || typeof status !== 'number') throw new No(400, '0x80048d19', 'IncidentResolution and Status are needed.')
    const resolution = tableOf('incidentresolution')!
    const values = valuesIn(resolution, Object.fromEntries(Object.entries(about).filter(([name]) => name !== '@odata.type')), user, true)
    if (!isLink(values.incidentid)) throw new No(400, '0x80040203', 'The case of the resolution is needed.')
    const row = find('incident', values.incidentid.id)!
    if (row.values.get('statecode') !== 0) throw new No(400, '0x800404cf', 'The case has already been resolved. Close and reopen the case record to see the updates.')
    const found = columnsOf(table).find(({ name }) => name === 'statuscode')!.choices!.find((one) => one.value === status)
    // "-1": the usual one
    const known = status === -1 ? { value: 5, state: 1 } : found
    if (known?.state !== 1) throw new No(400, '0x80048408', `${status} is not a valid status code for state code CaseState.Resolved on incident with Id ${row.id}.`)
    put(resolution, values, user)
    fill(table, row, { statecode: 1, statuscode: known.value }, user)
    return { status: 204 }
  }
  /** Won or lost: with an activity that says why. */
  function closeOpportunity(user: string, call: AppCall, state: 1 | 2): Answer {
    const { OpportunityClose: about, Status: status } = bodyOf(call)
    const table = tableOf('opportunity')!
    needRight(user, table, 'Write')
    if (!isRecord(about) || typeof status !== 'number') throw new No(400, '0x80048d19', 'OpportunityClose and Status are needed.')
    const { 'opportunityid@odata.bind': which, '@odata.type': _, ...others } = about
    const odd = Object.keys(others).find((name) => !['subject', 'description', 'actualrevenue', 'actualend'].includes(name))
    if (odd !== undefined) throw payload(table, `The property '${odd}' does not exist on type 'Microsoft.Dynamics.CRM.opportunityclose'.`)
    const row = needRow(table, linkFrom(table, which, 'opportunityid', ['opportunity']).id)
    if (row.values.get('statecode') !== 0) throw new No(400, '0x80040203', 'The opportunity has already been closed.')
    const known = columnsOf(table).find(({ name }) => name === 'statuscode')!.choices!.find((one) => one.value === status)
    if (known?.state !== state) throw new No(400, '0x80048408', `${status} is not a valid status code for state code OpportunityState.${state === 1 ? 'Won' : 'Lost'} on opportunity with Id ${row.id}.`)
    closings.push({ opportunity: row.id, subject: String(others.subject ?? ''), text: String(others.description ?? ''), revenue: typeof others.actualrevenue === 'number' ? others.actualrevenue : null })
    fill(table, row, { statecode: state, statuscode: known.value }, user)
    return { status: 204 }
  }
  function sendEmail(user: string, call: AppCall, id: string): Answer {
    const table = tableOf('email')!
    needRight(user, table, 'Write')
    const row = needRow(table, id)
    const { IssueSend: isSent } = bodyOf(call)
    if (isSent !== true) throw new No(400, '0x80048d19', 'IssueSend is true or false.')
    if (row.values.get('statuscode') !== 1) throw new No(400, '0x80040203', 'The email is not in a state in which it can be sent.')
    const [from] = parties(row, 1)
    const to = [...parties(row, 2), ...parties(row, 3)]
    if (!from) throw new No(400, '0x80040b06', 'The email must have a sender.')
    if (to.length === 0) throw new No(400, '0x80040b07', 'The e-mail must have at least one recipient before it can be sent')
    if (from.table === 'systemuser' && from.id !== userId(user)) throw new No(403, '0x80040b11', 'User does not have send-as privilege')
    if (from.address === '' || to.some(({ address }) => address === '')) throw new No(400, '0x80040b0b', 'The recipient or the sender has no e-mail address.')
    const refuses = to.find(({ table: kind, id: who }) => (kind === 'contact' || kind === 'account') && find(kind, who!)?.values.get('donotemail') === true)
    if (refuses) throw new No(400, '0x80040b0a', 'The recipient does not allow e-mail.')
    const subject = `${wordOf(row.values.get('subject'))} CRM:${String(row.version).padStart(7, '0')}`
    fill(table, row, { subject, statecode: 1, statuscode: 6 }, user)
    const record = row.values.get('regardingobjectid')
    mails.push({ to: to.map(({ address }) => address).join(','), subject, text: wordOf(row.values.get('description')), from: from.address, record: isLink(record) ? record.id : null })
    // by the clock of the one who asked: a test can have set it on before the timer comes
    const senton = at()
    around.later(() => fill(table, row, { statuscode: 3, senton }, user), 1_000)
    return { status: 200, body: { '@odata.context': `${RESOURCE}${BASE}/$metadata#Microsoft.Dynamics.CRM.SendEmailResponse`, Subject: subject } }
  }

  // ── The description of the tables ─────────────────────────────────────────────────────────

  function metadata({ query }: AppCall): Answer {
    const asked = jsonOf(Buffer.from(query.get('@p1') ?? '')) as { Properties?: { PropertyNames?: string[] }; Criteria?: Criteria; AttributeQuery?: { Properties?: { PropertyNames?: string[] }; Criteria?: Criteria } } | undefined
    if (!isRecord(asked)) throw new No(400, '0x80060888', 'The query is no EntityQueryExpression.')
    const names = asked.Properties?.PropertyNames ?? []
    const all = allTables().map((table) => describedTable(table, columnsOf(table))).filter((one) => holds(asked.Criteria, one)).map((table) => {
      const attributes = (table.Attributes as Array<Record<string, unknown>>).filter((one) => holds(asked.AttributeQuery?.Criteria, one)).map((one) => only(one, asked.AttributeQuery?.Properties?.PropertyNames ?? []))
      return { ...only(table, names), Attributes: names.includes('Attributes') ? attributes : null }
    })
    return { status: 200, body: { '@odata.context': `${RESOURCE}${BASE}/$metadata#Microsoft.Dynamics.CRM.RetrieveMetadataChangesResponse`, ServerVersionStamp: `${around.next()}!12/28/2026 08:00:00`, DeletedMetadata: { Count: 0, IsReadOnly: false, Keys: [], Values: [] }, EntityMetadata: all } }
  }
  interface Criteria { FilterOperator?: string; Conditions?: Array<{ ConditionOperator: string; PropertyName: string; Value: { Type: string; Value: string } }>; Filters?: Criteria[] }
  function holds({ FilterOperator: how = 'And', Conditions: conditions = [], Filters: filters = [] }: Criteria = {}, one: Record<string, unknown>): boolean {
    const each = conditions.map(({ ConditionOperator: operator, PropertyName: name, Value: { Type: type, Value: value } }) => {
      if (!(name in one)) throw new No(400, '0x80044351', `The property ${name} does not exist.`)
      if (type !== (typeof one[name] === 'boolean' || isRecord(one[name]) ? 'System.Boolean' : 'System.String')) throw new No(400, '0x80044352', `The value of ${name} has another type.`)
      const there = String(isRecord(one[name]) ? (one[name] as { Value: unknown }).Value : one[name]).toLowerCase()
      return operator === 'Equals' ? there === value.toLowerCase() : there !== value.toLowerCase()
    })
    each.push(...filters.map((filter) => holds(filter, one)))
    return each.length === 0 || (how === 'Or' ? each.some(Boolean) : each.every(Boolean))
  }
  /** What nobody has asked for comes as null. */
  const only = (one: Record<string, unknown>, names: readonly string[]): Record<string, unknown> => Object.fromEntries(Object.entries(one).map(([name, value]) => [name, ['@odata.type', 'LogicalName', 'SchemaName', 'MetadataId', 'HasChanged', ...names].includes(name) ? value : null]))
  const privileges = (key: string): unknown[] => allTables().flatMap((table) => columnsOf(table).filter(({ isSecured, name }) => isSecured === true && profiles.has(`${key}/${table.name}.${name}`)).map(({ name }) => ({ AttributeId: columnId(table.name, name), CanCreate: 4, CanRead: 4, CanReadUnmasked: 4, CanUpdate: 4 })))
  const rolesOf = (key: string): unknown[] => allTables().flatMap((table) => {
    const depth = { own: 'Basic', none: null, all: 'Global' }[reads.get(`${key}/${table.name}`) ?? 'all']
    return RIGHTS.filter((right) => (right === 'Read' ? depth !== null : !readers.has(key))).map((right) => ({ Depth: right === 'Read' ? depth : 'Global', PrivilegeId: rightId(right, table.name), BusinessUnitId: uuidOf('dynamics/unit'), PrivilegeName: `prv${right}${table.schema ?? table.name}`, RecordFilterId: '00000000-0000-0000-0000-000000000000', RecordFilterUniqueName: '' }))
  })

  function data(user: string, call: AppCall): Answer {
    const { method } = call
    const path = decodeURIComponent(call.path.slice(BASE.length + 1))
    if (method === 'GET' && (path === 'WhoAmI' || path === 'WhoAmI()')) return { status: 200, body: { '@odata.context': `${RESOURCE}${BASE}/$metadata#Microsoft.Dynamics.CRM.WhoAmIResponse`, BusinessUnitId: uuidOf('dynamics/unit'), UserId: userId(user), OrganizationId: DEV_DYNAMICS.organization } }
    if (method === 'GET' && path === 'RetrieveMetadataChanges(Query=@p1)') return metadata(call)
    if (method === 'GET' && path === 'RetrieveTotalRecordCount(EntityNames=@p1)') {
      const names = jsonOf(Buffer.from(call.query.get('@p1') ?? ''))
      const asked = (Array.isArray(names) ? names : []).map((name) => tableOf(String(name)))
      if (asked.length === 0 || asked.some((one) => one === null)) throw new No(400, '0x80060888', 'EntityNames is a list with the logical names of tables.')
      return { status: 200, body: { '@odata.context': `${RESOURCE}${BASE}/$metadata#Microsoft.Dynamics.CRM.RetrieveTotalRecordCountResponse`, EntityRecordCountCollection: { Count: asked.length, IsReadOnly: false, Keys: asked.map((one) => one!.name), Values: asked.map((one) => rowsOf(one!.name).size) } } }
    }
    if (method === 'POST' && path === 'CloseIncident') return closeCase(user, call)
    if (method === 'POST' && (path === 'WinOpportunity' || path === 'LoseOpportunity')) return closeOpportunity(user, call, path === 'WinOpportunity' ? 1 : 2)
    const [, set = '', id, rest] = new RegExp(`^([a-z_]+)(?:\\((${GUID})\\)(?:/(.+))?)?$`).exec(path) ?? []
    const table = tableIn(set)
    if (!table) throw new No(404, '0x80060888', `Resource not found for the segment '${path.split(/[(/]/)[0]!.slice(0, 80)}'.`)
    if (id === undefined) {
      if (method === 'GET') return list(user, table, call)
      if (method === 'POST') return make(user, table, call, null)
      throw new No(405, '0x80060888', `The requested resource does not support http method '${method}'.`)
    }
    if (rest === 'Microsoft.Dynamics.CRM.RetrievePrincipalAttributePrivileges()' && table.name === 'systemuser' && method === 'GET') {
      const { id: whose } = needRow(table, id)
      return { status: 200, body: { '@odata.context': `${RESOURCE}${BASE}/$metadata#Microsoft.Dynamics.CRM.RetrievePrincipalAttributePrivilegesResponse`, AttributePrivileges: privileges([...USERS.map(({ key }) => key), APP_USER].find((key) => userId(key) === whose)!) } }
    }
    if (rest === 'Microsoft.Dynamics.CRM.RetrieveUserPrivileges()' && table.name === 'systemuser' && method === 'GET') {
      const { id: whose } = needRow(table, id)
      return { status: 200, body: { '@odata.context': `${RESOURCE}${BASE}/$metadata#Microsoft.Dynamics.CRM.RetrieveUserPrivilegesResponse`, RolePrivileges: rolesOf([...USERS.map(({ key }) => key), APP_USER].find((key) => userId(key) === whose)!) } }
    }
    if (rest === 'Microsoft.Dynamics.CRM.SendEmail' && table.name === 'email' && method === 'POST') return sendEmail(user, call, id)
    const raw = /^(\w+)\/\$value$/.exec(rest ?? '')
    if (raw && method === 'GET') {
      const value = needRow(table, id).values.get(chosen(table, raw[1]!)[0]!.name) ?? null
      return value === null ? { status: 204 } : { status: 200, headers: { 'content-type': 'text/plain' }, body: String(value) }
    }
    if (rest !== undefined) throw new No(404, '0x80060888', `Resource not found for the segment '${rest.slice(0, 80)}'.`)
    if (method === 'GET') {
      const row = seenRow(user, table, id)
      return { status: 200, headers: { etag: `W/"${row.version}"` }, body: { '@odata.context': `${RESOURCE}${BASE}/$metadata#${table.set}/$entity`, ...shown(user, table, row, chosen(table, call.query.get('$select')), call.headers.prefer ?? '', expandedIn(table, call.query.get('$expand'))) } }
    }
    if (method === 'PATCH') return change(user, table, call, id)
    if (method === 'DELETE') {
      needRight(user, table, 'Delete')
      const row = needRow(table, id)
      const { 'if-match': expected } = call.headers
      if (expected !== undefined && expected !== '*' && expected !== `W/"${row.version}"`) throw new No(412, '0x80060882', 'The version of the existing record doesn\'t match the RowVersion property provided.')
      remove(table.name, row.id)
      return { status: 204 }
    }
    throw new No(405, '0x80060888', `The requested resource does not support http method '${method}'.`)
  }
  const refusal = ({ status, code, message, headers }: No): Answer => ({ status, headers, body: { error: { code, message } } })

  // ── For tests ─────────────────────────────────────────────────────────────────────

  function meant(input: Input): Row {
    const asked = textIn(input, 'case')
    const found = [...rowsOf('incident').values()].find(({ id, values }) => id === asked || values.get('ticketnumber') === asked || values.get('title') === asked)
    if (!found) throw new BadCommand(`there is no case ${JSON.stringify(asked.slice(0, 80))}`)
    return found
  }
  const plain = (table: string) => [...rowsOf(table).values()].map(({ id, version, values }) => ({ id, version, ...Object.fromEntries([...values].filter(([name, value]) => value !== null && !['documentbody', 'body'].includes(name))) }))
  /** What an administrator writes: by the names of the columns, a lookup as `{ table, id }`. */
  function written(table: Table, fields: unknown): Record<string, Value> {
    if (!isRecord(fields)) throw new BadCommand('fields is an object such as { "prioritycode": 1 }')
    const odd = Object.keys(fields).find((name) => !columnsOf(table).some((column) => column.name === name))
    if (odd !== undefined) throw new BadCommand(`${table.label} has no column ${odd}`)
    return fields as Record<string, Value>
  }
  const columnNamed = (text: string): string => {
    const [name = '', own = ''] = text.split('.')
    const table = tableOf(name)
    if (!table || !columnsOf(table).some((one) => one.name === own)) throw new BadCommand('field is a table and a column such as incident.prioritycode')
    return `${name}.${own}`
  }

  reset()
  return {
    name: 'dynamics',
    label: 'Dynamics 365: the Web API of Dataverse. The sign-in is the one of the made-up Microsoft',
    hosts: [DYNAMICS_HOST],
    handle(call) {
      if (!call.path.startsWith(`${BASE}/`)) return html(200, 'Dynamics 365', '<h1>Dynamics 365</h1><p>A made-up page: people work here.</p>')
      const headers = { 'odata-version': '4.0', 'x-ms-ratelimit-burst-remaining-xrm-requests': '5999' }
      try {
        const answer = data(userIn(call), call)
        return { ...answer, headers: { ...headers, ...answer.headers } }
      } catch (error) {
        const no = error instanceof BadQuery ? new No(400, '0x80060888', error.message) : error
        if (no instanceof No) return refusal(no)
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'token_ended') {
        entra().grants.end(tokenOf(call))
        return refusal(new No(401, '', 'The token has expired.', { 'www-authenticate': 'Bearer error="invalid_token"' }))
      }
      if (kind === 'error_500') return refusal(new No(500, '0x80040216', 'An unexpected error occurred (ordered)'))
      return refusal(new No(429, '0x80072322', 'Number of requests exceeded the limit of 6000 over time window of 300 seconds.', { 'retry-after': String(retryAfter) }))
    },
    state: () => ({
      cases: plain('incident'), contacts: plain('contact'), accounts: plain('account'), opportunities: plain('opportunity'), tasks: plain('task'), machines: plain('new_machine'), leads: plain('lead'), emails: plain('email'), notes: plain('annotation'), attachments: plain('activitymimeattachment'), resolutions: plain('incidentresolution'),
      mails, closings, users: Object.fromEntries([...USERS.map(({ key }) => [key, userId(key)]), ['app', userId(APP_USER)]]), queues: Object.fromEntries(QUEUES.map(([name]) => [name, queueId(name)])), team: uuidOf('dynamics/team/Service'), secured: [...secured], profiles: [...profiles],
    }),
    signIns: () => ({ environment: DEV_DYNAMICS.environment, tenant: DEV_DYNAMICS.tenant, scope: `${RESOURCE}/${DYNAMICS_RIGHT} offline_access`, 'for a program': `${RESOURCE}/.default`, ...DEV_ENTRA.connections, 'without a sign-in': 'POST /_dev/dynamics/token { "person": "mia" } gives an access' }),
    guide: {
      follows: [`${DOCS}/webapi/overview`, `${DOCS}/webapi/create-entity-web-api`, `${DOCS}/webapi/update-delete-entities-using-web-api`, `${DOCS}/webapi/perform-conditional-operations-using-web-api`, `${DOCS}/webapi/query/overview`, `${DOCS}/query-schema-definitions`, `${DOCS}/column-level-security`, `${DOCS}/attachment-annotation-files`, `${DOCS}/api-limits`, 'https://learn.microsoft.com/en-us/dynamics365/developer/reference/entities/incident'],
      read: '2026-12-28',
      notPlayed: ['$expand of a list of rows, $batch, and of $apply more than one filter with one group and its sums', 'FetchXML, questions in SQL and the search of Dataverse', 'who may see which row by business units, teams and shared rows: everybody sees all of them, or by a command only their own, and a column can be secured', 'masks for secured columns', 'a sum over amounts in several currencies: no document says what Dataverse does', 'files in parts of 4 MB', 'webhooks: an administrator enters them with a program of Microsoft, and an app cannot'],
      refusals: [
        { what: 'A call without a token, with one that ran out, or with one for something else', answer: '401', document: `${DOCS}/webapi/authenticate-web-api` },
        { what: 'Somebody who has no user in this environment', answer: '403 with 0x80072560', document: `${DOCS}/reference/web-service-error-codes` },
        { what: 'A change without the right for this table', answer: '403 with 0x80040220', document: `${DOCS}/webapi/compose-http-requests-handle-errors` },
        { what: 'A column that somebody may not write', answer: '403 with 0x8004f507. To a reader it is empty', document: `${DOCS}/column-level-security` },
        { what: 'A column that nobody has made', answer: '400 with 0x80060888 in a question, and with 0x80048d19 in a change', document: `${DOCS}/webapi/compose-http-requests-handle-errors` },
        { what: 'A text that is too long, and a choice that is not there', answer: '400 with 0x80044331 and 0x8004431a', document: `${DOCS}/reference/web-service-error-codes` },
        { what: 'A second row with the same number', answer: '412', document: `${DOCS}/webapi/perform-conditional-operations-using-web-api` },
        { what: 'A change of a row that somebody has changed since', answer: '412 with 0x80060882', document: `${DOCS}/webapi/perform-conditional-operations-using-web-api` },
        { what: 'A second contact with the same mail address, when the call asks for this check', answer: '412 with 0x80040333', document: `${DOCS}/webapi/manage-duplicate-detection-create-update` },
        { what: 'A case that is set to "Resolved" with a plain change', answer: '400: CloseIncident does it', document: 'https://learn.microsoft.com/en-us/dynamics365/customer-service/develop/case-entities' },
        { what: 'A mail to somebody who wants none, or without an address', answer: '400', document: `${DOCS}/email-activity-entities` },
        { what: 'A sum over more than 50,000 rows', answer: '400 with 0x8004E023', document: `${DOCS}/webapi/query/aggregate-data` },
        { what: 'A group by a time, and a sum of something that is no number', answer: '400', document: `${DOCS}/webapi/query/aggregate-data` },
        { what: 'A question with more than 500 conditions', answer: '400 with 0x8004430C', document: `${DOCS}/webapi/query/filter-rows` },
        { what: 'An address with more than 32,768 letters', answer: '414', document: `${DOCS}/webapi/compose-http-requests-handle-errors` },
        { what: 'A row that somebody may not read', answer: '403 with 0x80040220 when it is asked for. A list leaves it out and says nothing', document: `${DOCS}/webapi/query/filter-rows` },
        { what: 'More than 6,000 calls in five minutes', answer: '429 with Retry-After', document: `${DOCS}/api-limits` },
      ],
    },
    commands: {
      token: {
        takes: '{ "person": "mia" }: an access as the sign-in gives it. Without a person, that of the program in its own name',
        run(input) {
          onlyFields(input, 'person')
          return { access_token: entra().tokenFor(input.person === undefined ? null : personOf(input.person), RESOURCE, input.person === undefined ? [] : [DYNAMICS_RIGHT]) }
        },
      },
      write: {
        takes: '{ "customer": "kim", "text": "It is hot", "html"?: "<p>It is hot</p>", "subject"?: "My printer", "case"?: "<number or subject>", "queue"?: "Support", "files"?: [{ "name", "text" }] }: the customer sends a mail, for a new case or once more for one',
        run(input) {
          onlyFields(input, 'customer', 'text', 'html', 'subject', 'case', 'queue', 'files')
          const text = textIn(input, 'text')
          const { key, email } = customerOf(input.customer ?? 'kim')
          const queue = QUEUES.find(([name]) => name === (maybeText(input, 'queue') ?? 'Support'))
          if (!queue) throw new BadCommand(`queue is one of ${QUEUES.map(([name]) => name).join(', ')}`)
          const row = input.case === undefined ? beginCase({ customer: key, subject: maybeText(input, 'subject') ?? text.slice(0, 40), text }) : meant(input)
          const subject = maybeText(input, 'subject') ?? wordOf(row.values.get('title'))
          const mail = put(tableOf('email')!, {
            subject, description: maybeText(input, 'html') ?? `<div>${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('\n', '<br>')}</div>`, directioncode: false, statecode: 1, statuscode: 4, regardingobjectid: { table: 'incident', id: row.id }, senton: at(),
            from: [{ table: 'contact', id: customerId(key), address: email, kind: 1 }], to: [{ table: 'queue', id: queueId(queue[0]), address: queue[1], kind: 2 }], attachmentcount: filesIn(input).length,
          }, APP_USER)
          for (const { name, bytes } of filesIn(input)) put(tableOf('activitymimeattachment')!, { filename: name, mimetype: typeOf(name), body: Buffer.from(bytes).toString('base64'), objectid: { table: 'email', id: mail.id } }, APP_USER)
          return { case: row.id, number: row.values.get('ticketnumber'), mail: mail.id }
        },
      },
      make: {
        takes: '{ "table": "new_machine", "fields": { "new_name": "X-18" } }: an administrator makes a row. A lookup is { "table", "id" }',
        run(input) {
          onlyFields(input, 'table', 'fields')
          const table = tableOf(textIn(input, 'table'))
          if (!table) throw new BadCommand(`table is one of ${TABLES.map(({ name }) => name).join(', ')}`)
          return { id: put(table, written(table, input.fields), 'olivia').id }
        },
      },
      change: {
        takes: '{ "table"?: "incident", "id"?: "…", "case"?: "<number or subject>", "fields": { "prioritycode": 1 } }: a colleague changes a row in Dynamics',
        run(input) {
          onlyFields(input, 'table', 'id', 'case', 'fields')
          const table = tableOf(maybeText(input, 'table') ?? 'incident')
          const row = input.case !== undefined ? meant(input) : table && find(table.name, textIn(input, 'id'))
          if (!table || !row) throw new BadCommand('there is no such row')
          fill(table, row, written(table, input.fields), 'olivia')
        },
      },
      merge: {
        takes: '{ "table"?: "contact", "gone": "<number>", "into": "<number>" }: a colleague makes one row out of two contacts, accounts, leads or cases. The first one is turned off and names the other',
        run(input) {
          onlyFields(input, 'table', 'gone', 'into')
          const table = tableOf(maybeText(input, 'table') ?? 'contact')
          const [gone, left] = [table && find(table.name, textIn(input, 'gone')), table && find(table.name, textIn(input, 'into'))]
          if (!table || !gone || !left || gone === left || !gone.values.has('masterid')) throw new BadCommand('gone and into are the numbers of two contacts, accounts, leads or cases')
          // https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/merge-entity-using-web-api
          for (const other of TABLES) for (const row of rowsOf(other.name).values()) for (const [name, value] of row.values) if (isLink(value) && value.table === table.name && value.id === gone.id && name !== 'masterid') row.values.set(name, { table: table.name, id: left.id })
          fill(table, gone, { merged: true, masterid: { table: table.name, id: left.id }, ...(table.name === 'incident' ? { statecode: 2, statuscode: 2000 } : { statecode: 1, statuscode: 2 }) }, 'olivia')
          fill(table, left, {}, 'olivia')
        },
      },
      secure: {
        takes: '{ "field": "incident.prioritycode", "person"?: "mia" }: an administrator secures a column, or gives this person the right to a secured one ("app" for the program)',
        run(input) {
          onlyFields(input, 'field', 'person')
          const name = columnNamed(textIn(input, 'field'))
          if (input.person === undefined) secured.add(name)
          else profiles.add(`${input.person === 'app' ? APP_USER : personOf(input.person).key}/${name}`)
        },
      },
      add_field: {
        takes: '{ "table": "incident", "name": "new_hall", "label"?: "Hall" }: an administrator adds a column for a text',
        run(input) {
          onlyFields(input, 'table', 'name', 'label')
          const table = tableOf(textIn(input, 'table'))
          const name = textIn(input, 'name')
          if (!table || !/^new_[a-z0-9_]+$/.test(name) || columnsOf(table).some((one) => one.name === name)) throw new BadCommand('table is a table, and name a new name that begins with new_')
          added.set(table.name, [...(added.get(table.name) ?? []), { name, schema: name, label: maybeText(input, 'label') ?? name, type: 'String', most: 100 }])
        },
      },
      role: {
        takes: '{ "person": "mia", "writes"?: false, "table"?: "account", "reads"?: "own" }: an administrator gives this person ("app" for the program) a role that only reads, or that reads all, their own or none of the rows of a table',
        run(input) {
          onlyFields(input, 'person', 'writes', 'table', 'reads')
          const key = input.person === 'app' ? APP_USER : personOf(input.person).key
          if (typeof input.writes === 'boolean') readers[input.writes ? 'delete' : 'add'](key)
          if (input.table === undefined) return
          const table = tableOf(textIn(input, 'table'))
          if (!table || !['all', 'own', 'none'].includes(input.reads as string)) throw new BadCommand('table is a table, and reads is all, own or none')
          reads.delete(`${key}/${table.name}`)
          if (input.reads !== 'all') reads.set(`${key}/${table.name}`, input.reads as 'own' | 'none')
        },
      },
      app_user: {
        takes: '{ "on": false }: an administrator takes the user of the program away, or makes it again',
        run(input) {
          onlyFields(input, 'on')
          if (typeof input.on !== 'boolean') throw new BadCommand('on is true or false')
          hasAppUser = input.on
        },
      },
    },
    account: (person) => ({ access_token: entra().tokenFor(person, RESOURCE, [DYNAMICS_RIGHT]), token_type: 'Bearer', expires_in: 3_599 }),
    begin(start) {
      if (!isRecord(start) || Object.keys(start).some((name) => !['cases', 'tables', 'currencies', 'most_added'].includes(name)) || (start.cases !== undefined && (!Array.isArray(start.cases) || start.cases.some((one) => !isRecord(one))))) throw new BadCommand('dynamics begins with { "cases"?: [{ "customer", "subject", "text"?, … }], "tables"?: { "new_customer": { "columns": { "new_name": { "type": "String" } }, "rows": [{ "new_name": "Lumina" }] } }, "currencies"?: ["USD", { "code": "XAU", "digits": 6 }], "most_added"?: 50000 }')
      if (start.cases !== undefined) rowsOf('incident').clear()
      for (const one of (start.cases ?? []) as Input[]) beginCase(one)
      if (typeof start.most_added === 'number') mostAdded = start.most_added
      for (const one of Array.isArray(start.currencies) ? start.currencies : []) {
        const { code, digits } = isRecord(one) ? { code: String(one.code), digits: Number(one.digits ?? 2) } : { code: String(one), digits: 2 }
        put(tableOf('transactioncurrency')!, { currencyname: code, isocurrencycode: code, currencysymbol: code, exchangerate: 2, currencyprecision: digits }, 'olivia', uuidOf(`dynamics/transactioncurrency/${code}`))
      }
      const made = ownTablesIn(start.tables, TABLES.map(({ name }) => name))
      own = made.map(({ table }) => table)
      for (const { table, rows: given } of made) {
        rows.set(table.name, new Map())
        for (const row of given) {
          const { ownerid, createdon, modifiedon } = row
          const one = put(table, row, 'olivia', String(row[table.id] ?? nextId()))
          // an import keeps the times and the owner of a row
          for (const [name, value] of Object.entries({ ownerid, createdon, modifiedon })) if (value !== undefined) one.values.set(name, value)
        }
      }
    },
    messages: () => mails.map(({ from, to, subject, text }) => ({ at: at(), from, place: to, text: `${subject}\n${text}` })),
    reset,
  }
}
