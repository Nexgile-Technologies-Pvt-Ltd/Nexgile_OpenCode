/**
 * Servicely, a made-up service desk (AFD-5, #1357). It has the shape of the Table API of ServiceNow, as its
 * documentation describes it (read on 25 December 2026), so that a connector can be built and tested without an
 * instance of ServiceNow. Nothing in it is a real company, person or account, and it is not a copy of that product:
 * it has the few tables and rules that a test of an agent needs.
 *
 *   GET    /api/now/table/{table}            a list: sysparm_query, sysparm_fields, sysparm_limit, sysparm_offset, sysparm_display_value, ...
 *   POST   /api/now/table/{table}            makes a record
 *   GET    /api/now/table/{table}/{sys_id}   one record
 *   PATCH  /api/now/table/{table}/{sys_id}   changes a record (PUT does the same)
 *   DELETE /api/now/table/{table}/{sys_id}   an administrator only
 *   GET    /api/now/attachment               the files of records: sysparm_query, sysparm_limit, sysparm_offset
 *   GET    /api/now/attachment/{sys_id}      what is known of one file, and with /file behind it its bytes
 *   POST   /api/now/attachment/file          the bytes of a new one: table_name, table_sys_id and file_name stand in the address
 *   DELETE /api/now/attachment/{sys_id}      takes it away
 *   GET    /oauth_auth.do                    the page on which a user agrees that a program works in their name (OAuth 2.0)
 *   POST   /oauth_token.do                   a token for a user: grant_type=authorization_code, password, refresh_token or client_credentials
 *
 * What it does as the documentation says, and what a connector therefore has to know:
 *   - `sysparm_limit` is 10,000 when it is not given, and it is applied BEFORE the rights are checked: a page can come
 *     back with fewer rows than asked for, or with none, although later pages have rows for this user.
 *   - A part of `sysparm_query` that is not valid (a field that does not exist) is IGNORED, so the query finds more.
 *     A name in `sysparm_fields` that does not exist is ignored too. Neither is an error.
 *   - `X-Total-Count` counts what the query finds, before the rights.
 *   - To search or sort by a column is a right of its own beside the one to read it (`query_match`, `query_range`).
 *     Without it there is no error: that part of the query is ignored, or nothing comes back. `ClosedColumn` below
 *     closes a column, because every column is open in the made-up records.
 *   - There is no key against repeats: a POST that is sent twice makes two records. `correlation_id` is a field that a
 *     caller can fill and search.
 *   - A write never fails because of one field: a field that the user may not write, that does not exist or that is
 *     read-only is left out without a word. A rule can change a field back (`priority` follows `impact` and `urgency`),
 *     and a text that is too long is cut.
 *   - Nothing compares versions: of two changes of one record, the later one wins. `sys_mod_count` and
 *     `sys_updated_on` say that somebody was there.
 *   - A field that the user may not read is missing in the answer. That is not the same as an empty field.
 *   - A journal field (`comments`, `work_notes`) takes text and gives back nothing: the text is in `sys_journal_field`,
 *     or in the display value of the field.
 *   - Two files of one record can have the same name, and a POST of a file that is sent twice makes two. A name that is too long is cut without a
 *     word. Whoever may read a record may read its files, and whoever may change it may add to them and take from them.
 *   - Every value is a string. A reference is `{ link, value }`. Times are UTC, and their display value is in the time
 *     zone of the user who asks.
 *
 * `SERVICELY_RIGHTS` says who may do what. `GET /_dev/state` shows every record, and the parts of queries and writes
 * that were ignored.
 *
 * The Attachment API was read on 28 December 2026: https://www.servicenow.com/docs/r/zurich/api-reference/rest-apis/c_AttachmentAPI.html
 *
 * A world (`POST /_dev/worlds`) can name the records that its Servicely starts with, and the columns that are closed:
 * `SERVICELY_START_TABLES`, `load` and `closedIn` below.
 */
import { createHash } from 'node:crypto'
import { BadStart, basicOf, bearerOf, isRecord, jsonOf, type Answer, type Call, type MadeUpSystem } from './core.ts'
import { ownTablesIn, SERVICELY_MOST_OWN_ROWS, SERVICELY_OWN_TABLES } from './servicely-own.ts'

// ── The made-up users ───────────────────────────────────────────────────────────────────────────────────────────────

export type ServicelyRole = 'admin' | 'itil' | 'snc_read_only'

export interface ServicelyUser {
  /** A made-up password, which stands here on purpose. */
  password: string
  roles: readonly ServicelyRole[]
  name: string
  email: string
  timeZone: string
  title: string
}

/**
 * The users, by their `user_name`. Five are the test people of the area `finance` of the agent stack, so that a read
 * "in the name of the person" has somebody to find by the email address.
 */
const USERS = {
  'adam.admin': { password: 'made-up-servicely-adam-password', roles: ['admin'], name: 'Adam Admin', email: 'admin@acme.test', timeZone: 'Europe/Berlin', title: 'Administrator of the service desk' },
  'olivia.owner': { password: 'made-up-servicely-olivia-password', roles: ['itil'], name: 'Olivia Owner', email: 'owner@acme.test', timeZone: 'Europe/Berlin', title: 'Head of the service desk' },
  'eddie.editor': { password: 'made-up-servicely-eddie-password', roles: ['itil'], name: 'Eddie Editor', email: 'editor@acme.test', timeZone: 'America/Chicago', title: 'Agent of the service desk' },
  'victor.viewer': { password: 'made-up-servicely-victor-password', roles: ['itil', 'snc_read_only'], name: 'Victor Viewer', email: 'viewer@acme.test', timeZone: 'Europe/London', title: 'Auditor' },
  'mia.member': { password: 'made-up-servicely-mia-password', roles: [], name: 'Mia Member', email: 'member@acme.test', timeZone: 'Europe/Berlin', title: 'Warehouse clerk' },
  'rita.requester': { password: 'made-up-servicely-rita-password', roles: [], name: 'Rita Requester', email: 'rita@servicely.test', timeZone: 'Asia/Kolkata', title: 'Customer contact' },
  'svc.agents': { password: 'made-up-servicely-svc-password', roles: ['itil'], name: 'Agents Integration', email: 'agents@servicely.test', timeZone: 'UTC', title: 'The account of a program' },
} satisfies Record<string, ServicelyUser>

export const DEV_SERVICELY = {
  users: USERS,
  /** For `GET /oauth_auth.do` and `POST /oauth_token.do`. A token is for one user and ends after `expiresIn` seconds, a code after `codeEndsIn`. */
  oauth: { clientId: 'made-up-servicely-client', clientSecret: 'made-up-servicely-client-secret', authorizePath: '/oauth_auth.do', tokenPath: '/oauth_token.do', expiresIn: 1800, codeEndsIn: 60,
    /** "OAuth Application User" of the client: for whom it works with its own sign-in. */
    applicationUser: 'victor.viewer' },
} as const
const userOf = (userName: string): ServicelyUser | undefined => (USERS as Record<string, ServicelyUser>)[userName]

/** Who may do what, in sentences. `GET /_dev` and docs/agents/local-stack.md show it, and the tests hold the code against it. */
export const SERVICELY_RIGHTS: readonly string[] = [
  'admin: reads and writes every record, and is the only one who deletes.',
  'itil (an agent of the desk): reads every incident, request, approval and knowledge article, with the field work_notes. Makes and changes incidents, requests and articles. An incident that is closed or cancelled is changed by an administrator only.',
  'snc_read_only: writes nothing, whatever other role the user has.',
  'A user without a role (a requester): reads the incidents they called or opened and the requests that are for them or that they opened, without the field work_notes. Makes an incident or a request, which is then their own. Changes of their own records only a few fields (short_description, description, urgency, category, u_invoice_no, comments; of a request short_description, special_instructions, comments). Reads knowledge articles that are published and have no role.',
  'An approval is changed by its approver alone (state and comments), and by an administrator.',
  'Every user reads the users and the groups. A user without a role sees only active users, and not the field mobile_phone.',
  'Every user reads sys_db_object, sys_dictionary and sys_choice. Nobody writes them.',
  'sys_user_has_role: every user reads their own roles, and an administrator those of everybody.',
  'sys_journal_field: admin and itil read every entry. Others read the comments of the records that they may read, never the work notes.',
]

// ── The tables ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type FieldType = 'string' | 'integer' | 'boolean' | 'glide_date_time' | 'reference' | 'journal_input' | 'html' | 'GUID' | 'decimal' | 'float' | 'currency' | 'glide_date' | 'glide_duration' | 'glide_time' | 'glide_list' | 'password2'

export interface ServicelyField {
  name: string
  label: string
  type: FieldType
  /** The table a reference points to. */
  reference?: string
  /** The longest text. A longer one is cut without a word. */
  max?: number
  /** Such as `scale=9`: how many digits a decimal keeps behind the point, where it is not two. */
  attributes?: string
  /** The stored value of each choice and its text. */
  choices?: Readonly<Record<string, string>>
  /** Nobody writes it through the API: the system fills it. */
  readOnly?: boolean
  mandatory?: boolean
}

export interface ServicelyTable {
  name: string
  label: string
  /** The table whose fields it has as well. */
  extends?: string
  /** The field that stands for a record where a reference shows text. */
  display: string
  fields: readonly ServicelyField[]
  /** The table is put together from other things and nobody writes it. */
  virtual?: boolean
}

const text = (name: string, label: string, max = 255, more: Partial<ServicelyField> = {}): ServicelyField => ({ name, label, type: 'string', max, ...more })
const ref = (name: string, label: string, reference: string, more: Partial<ServicelyField> = {}): ServicelyField => ({ name, label, type: 'reference', reference, ...more })
const time = (name: string, label: string, more: Partial<ServicelyField> = {}): ServicelyField => ({ name, label, type: 'glide_date_time', ...more })
const choice = (name: string, label: string, choices: Record<string, string>, type: 'string' | 'integer' = 'string', more: Partial<ServicelyField> = {}): ServicelyField => ({ name, label, type, max: 40, choices, ...more })
const flag = (name: string, label: string, more: Partial<ServicelyField> = {}): ServicelyField => ({ name, label, type: 'boolean', ...more })

/** The fields that every table has. The system fills them. */
const SYS_FIELDS: readonly ServicelyField[] = [
  { name: 'sys_id', label: 'Sys ID', type: 'GUID', max: 32, readOnly: true },
  time('sys_created_on', 'Created', { readOnly: true }),
  text('sys_created_by', 'Created by', 40, { readOnly: true }),
  time('sys_updated_on', 'Updated', { readOnly: true }),
  text('sys_updated_by', 'Updated by', 40, { readOnly: true }),
  { name: 'sys_mod_count', label: 'Updates', type: 'integer', readOnly: true },
]

const ONE_TO_THREE = { '1': '1 - High', '2': '2 - Medium', '3': '3 - Low' }

export const SERVICELY_TABLES: readonly ServicelyTable[] = [
  {
    name: 'task',
    label: 'Task',
    display: 'number',
    fields: [
      text('number', 'Number', 40, { readOnly: true }),
      text('short_description', 'Short description', 160),
      text('description', 'Description', 4000),
      choice('state', 'State', { '1': 'New', '2': 'In Progress', '3': 'On Hold', '6': 'Resolved', '7': 'Closed', '8': 'Canceled' }, 'integer'),
      choice('impact', 'Impact', ONE_TO_THREE, 'integer'),
      choice('urgency', 'Urgency', ONE_TO_THREE, 'integer'),
      choice('priority', 'Priority', { '1': '1 - Critical', '2': '2 - High', '3': '3 - Moderate', '4': '4 - Low', '5': '5 - Planning' }, 'integer'),
      ref('assigned_to', 'Assigned to', 'sys_user'),
      ref('assignment_group', 'Assignment group', 'sys_user_group'),
      ref('opened_by', 'Opened by', 'sys_user', { readOnly: true }),
      time('opened_at', 'Opened', { readOnly: true }),
      time('closed_at', 'Closed', { readOnly: true }),
      flag('active', 'Active'),
      choice('approval', 'Approval', { 'not requested': 'Not Yet Requested', requested: 'Requested', approved: 'Approved', rejected: 'Rejected' }),
      { name: 'comments', label: 'Additional comments', type: 'journal_input', max: 4000 },
      { name: 'work_notes', label: 'Work notes', type: 'journal_input', max: 4000 },
      text('correlation_id', 'Correlation ID', 100),
      text('correlation_display', 'Correlation display', 100),
      text('sys_class_name', 'Task type', 80, { readOnly: true }),
    ],
  },
  {
    name: 'incident',
    label: 'Incident',
    extends: 'task',
    display: 'number',
    fields: [
      ref('caller_id', 'Caller', 'sys_user'),
      choice('category', 'Category', { inquiry: 'Inquiry / Help', software: 'Software', hardware: 'Hardware', network: 'Network', billing: 'Billing' }),
      choice('close_code', 'Resolution code', { solved: 'Solved', workaround: 'Solved with a workaround', not_solved: 'Not solved', duplicate: 'Duplicate' }),
      text('close_notes', 'Resolution notes', 4000),
      time('resolved_at', 'Resolved', { readOnly: true }),
      text('u_invoice_no', 'Invoice number', 40),
    ],
  },
  {
    name: 'sc_request',
    label: 'Request',
    extends: 'task',
    display: 'number',
    fields: [
      ref('requested_for', 'Requested for', 'sys_user'),
      choice('request_state', 'Request state', { requested: 'Pending Approval', in_process: 'Approved', closed_complete: 'Closed Complete', closed_rejected: 'Closed Rejected' }),
      text('special_instructions', 'Special instructions', 4000),
    ],
  },
  {
    name: 'sysapproval_approver',
    label: 'Approval',
    display: 'sys_id',
    fields: [
      ref('sysapproval', 'Approval for', 'task'),
      ref('approver', 'Approver', 'sys_user'),
      choice('state', 'State', { requested: 'Requested', approved: 'Approved', rejected: 'Rejected', not_required: 'No Longer Required' }),
      { name: 'comments', label: 'Comments', type: 'journal_input', max: 4000 },
      time('due_date', 'Due date'),
    ],
  },
  {
    name: 'kb_knowledge',
    label: 'Knowledge',
    display: 'number',
    fields: [
      text('number', 'Number', 40, { readOnly: true }),
      text('short_description', 'Short description', 160),
      { name: 'text', label: 'Article body', type: 'html', max: 65000 },
      choice('workflow_state', 'Workflow', { draft: 'Draft', published: 'Published', retired: 'Retired' }),
      text('kb_category', 'Category', 80),
      text('roles', 'Roles', 255),
      ref('author', 'Author', 'sys_user'),
      flag('active', 'Active'),
    ],
  },
  {
    name: 'sys_user',
    label: 'User',
    display: 'name',
    fields: [text('user_name', 'User ID', 40), text('name', 'Name', 151), text('email', 'Email', 100), text('title', 'Title', 60), text('time_zone', 'Time zone', 40), text('mobile_phone', 'Mobile phone', 40), flag('active', 'Active')],
  },
  {
    name: 'sys_user_group',
    label: 'Group',
    display: 'name',
    fields: [text('name', 'Name', 80), text('description', 'Description', 1000), ref('manager', 'Manager', 'sys_user'), flag('active', 'Active')],
  },
  { name: 'sys_db_object', label: 'Table', display: 'name', virtual: true, fields: [text('name', 'Name', 80), text('label', 'Label', 80), ref('super_class', 'Extends table', 'sys_db_object')] },
  {
    name: 'sys_dictionary',
    label: 'Dictionary Entry',
    display: 'element',
    virtual: true,
    fields: [
      text('name', 'Table', 80),
      text('element', 'Column name', 80),
      text('column_label', 'Column label', 80),
      ref('internal_type', 'Type', 'sys_glide_object'),
      ref('reference', 'Reference', 'sys_db_object'),
      { name: 'max_length', label: 'Max length', type: 'integer' },
      text('attributes', 'Attributes', 1000),
      flag('mandatory', 'Mandatory'),
      flag('read_only', 'Read only'),
      flag('choice', 'Has choices'),
      flag('active', 'Active'),
    ],
  },
  {
    name: 'sys_choice',
    label: 'Choice',
    display: 'label',
    virtual: true,
    fields: [text('name', 'Table', 80), text('element', 'Element', 80), text('value', 'Value', 40), text('label', 'Label', 80), { name: 'sequence', label: 'Sequence', type: 'integer' }, text('language', 'Language', 2), flag('inactive', 'Inactive')],
  },
  {
    name: 'sys_journal_field',
    label: 'Journal Entry',
    display: 'sys_id',
    virtual: true,
    fields: [text('name', 'Table', 80), text('element', 'Element', 80), text('element_id', 'Record', 32), text('value', 'Value', 4000)],
  },
  {
    name: 'sys_user_role',
    label: 'Role',
    display: 'name',
    virtual: true,
    fields: [text('name', 'Name', 100), text('description', 'Description', 1000)],
  },
  {
    name: 'sys_user_has_role',
    label: 'User Role',
    display: 'sys_id',
    virtual: true,
    fields: [ref('user', 'User', 'sys_user'), ref('role', 'Role', 'sys_user_role'), text('state', 'State', 40)],
  },
  {
    name: 'sys_attachment',
    label: 'Attachment',
    display: 'file_name',
    virtual: true,
    fields: [text('file_name', 'File name', 100), text('table_name', 'Table name', 80), text('table_sys_id', 'Table sys ID', 32), text('content_type', 'Content type', 100), { name: 'size_bytes', label: 'Size bytes', type: 'integer' }, text('hash', 'SHA256 hash', 64)],
  },
]

/** What follows from the definitions of the tables: those of every instance, and the ones that somebody has made in this one. */
function schemaOf(all: readonly ServicelyTable[]) {
  const TABLE_BY_NAME = new Map(all.map(table => [table.name, table]))
  /** A table with the fields of the tables that it extends and the fields that every table has. */
  const fieldsOf = (name: string): ServicelyField[] => {
    const table = TABLE_BY_NAME.get(name)
    if (!table) return []
    return [...(table.extends ? fieldsOf(table.extends).filter(field => !field.name.startsWith('sys_') || field.name === 'sys_class_name') : []), ...table.fields, ...SYS_FIELDS]
  }
  const FIELDS = new Map(all.map(table => [table.name, new Map(fieldsOf(table.name).map(field => [field.name, field]))]))
  /** The tables that hold the rows of a table: itself, or for `task` the tables that extend it. */
  const HOLDERS = new Map(all.map(table => [table.name, table.virtual ? [] : all.some(other => other.extends === table.name) ? all.filter(other => other.extends === table.name).map(other => other.name) : [table.name]]))
  return { all, TABLE_BY_NAME, FIELDS, HOLDERS }
}
const NUMBER_PREFIX: Readonly<Record<string, string>> = { incident: 'INC', sc_request: 'REQ', kb_knowledge: 'KB' }

/** `priority` follows from `impact` and `urgency`. A value that somebody writes into it does not stay. */
export const PRIORITY_OF: Readonly<Record<string, Readonly<Record<string, string>>>> = { '1': { '1': '1', '2': '2', '3': '3' }, '2': { '1': '2', '2': '3', '3': '4' }, '3': { '1': '3', '2': '4', '3': '5' } }

export const SERVICELY_DEFAULT_LIMIT = 10_000

// ── Small helpers ───────────────────────────────────────────────────────────────────────────────────────────────────

type Row = Record<string, string>

/** A `sys_id`: 32 hex digits that follow from a name, so that each start gives the same ones. */
export const sysId = (of: string): string => createHash('md5').update(`servicely:${of}`).digest('hex')
const stamp = (at: Date): string => at.toISOString().slice(0, 19).replace('T', ' ')
const TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/

/** The clock of a time zone. A user's record takes any text as its zone: one that is no zone counts as UTC. */
function clockOf(zone: string): Intl.DateTimeFormat {
  const clock = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  try {
    return clock(zone)
  } catch {
    return clock('UTC')
  }
}

/** A time of the system (UTC) as a clock in `zone` shows it, in the same form. */
export function inZone(utc: string, zone: string): string {
  if (!TIME.test(utc)) return utc
  const at = new Date(`${utc.replace(' ', 'T')}Z`)
  if (Number.isNaN(at.getTime())) return utc
  const parts = Object.fromEntries(clockOf(zone).formatToParts(at).map(part => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`
}

/** The other way round: what a clock in `zone` shows, as a time of the system. Empty when it is no time. */
export function fromZone(local: string, zone: string): string {
  if (!TIME.test(local)) return ''
  const guess = new Date(`${local.replace(' ', 'T')}Z`)
  if (Number.isNaN(guess.getTime())) return ''
  const shown = new Date(`${inZone(stamp(guess), zone).replace(' ', 'T')}Z`)
  return stamp(new Date(guess.getTime() - (shown.getTime() - guess.getTime())))
}

interface Who {
  userName: string
  sysId: string
  name: string
  roles: readonly ServicelyRole[]
  timeZone: string
}
const ROLES: ReadonlyArray<{ name: ServicelyRole; description: string }> = [
  { name: 'admin', description: 'Everything' },
  { name: 'itil', description: 'An agent of the desk' },
  { name: 'snc_read_only', description: 'Takes the right to write from a user, whatever their other roles give' },
]
const isAdmin = (who: Who) => who.roles.includes('admin')
const isAgent = (who: Who) => isAdmin(who) || who.roles.includes('itil')
const writesNothing = (who: Who) => who.roles.includes('snc_read_only')

const failure = (status: number, message: string, detail: string | null = null, headers?: Record<string, string>): Answer => ({ status, ...(headers ? { headers } : {}), body: { error: { message, detail }, status: 'failure' } })
const NOT_SIGNED_IN = () => failure(401, 'User Not Authenticated', 'Required to provide Auth information', { 'www-authenticate': 'BASIC realm="Servicely"' })
const NOT_FOUND = () => failure(404, 'No Record found', "Record doesn't exist or ACL restricts the record retrieval")
const refused = (what: 'Insert' | 'Update' | 'Delete') => failure(403, 'Operation Failed', `ACL Exception ${what} Failed due to security constraints`)

/** A part of a query or of a write that Servicely left out without a word. `GET /_dev/state` shows the last 200. */
export interface Ignored {
  at: string
  user: string
  table: string
  in: 'sysparm_query' | 'sysparm_fields' | 'body'
  part: string
  why: string
}

// ── The query language ──────────────────────────────────────────────────────────────────────────────────────────────

const OPERATORS = ['NOT LIKE', 'NOT IN', 'STARTSWITH', 'ENDSWITH', 'ISNOTEMPTY', 'ISEMPTY', 'LIKE', 'IN', '!=', '>=', '<=', '=', '>', '<'] as const
type Operator = (typeof OPERATORS)[number]
interface Condition {
  field: string
  operator: Operator
  value: string
}
export interface ParsedQuery {
  /** Any of these has to hold (`^NQ`). In each: every group has to hold (`^`). In each group: any condition (`^OR`). */
  alternatives: Condition[][][]
  order: Array<{ field: string; down: boolean }>
  /** The parts that were left out, with the reason. */
  ignored: Array<{ part: string; why: string }>
}

/** Reads an encoded query. `known` says whether a field (also `reference.field`) exists and can be searched. */
export function parseQuery(query: string, known: (field: string) => boolean): ParsedQuery {
  const parsed: ParsedQuery = { alternatives: [], order: [], ignored: [] }
  for (const alternative of query.split('^NQ')) {
    const groups: Condition[][] = []
    // A new group starts when a condition does not begin with OR. An OR without a group before it starts one too
    let open: Condition[] | null = null
    for (const term of alternative.split('^')) {
      if (term === '' || term === 'EQ') continue
      const order = /^ORDERBY(DESC)?(.*)$/.exec(term)
      if (order) {
        const field = order[2] as string
        if (field !== '' && known(field)) parsed.order.push({ field, down: order[1] !== undefined })
        else parsed.ignored.push({ part: term, why: `no field ${field || '(none)'} to order by` })
        continue
      }
      const isOr = /^OR[a-z_]/.test(term)
      const rest = isOr ? term.slice(2) : term
      const field = /^[a-z_][a-z0-9_.]*/.exec(rest)?.[0] ?? ''
      const after = rest.slice(field.length)
      const operator = OPERATORS.find(candidate => after.startsWith(candidate))
      if (!isOr) open = null
      if (field === '' || operator === undefined) {
        parsed.ignored.push({ part: term, why: 'not a condition: a field, an operator and a value' })
        continue
      }
      if (!known(field)) {
        parsed.ignored.push({ part: term, why: `no field ${field}` })
        continue
      }
      const condition: Condition = { field, operator, value: after.slice(operator.length) }
      if (open === null) {
        open = [condition]
        groups.push(open)
      } else open.push(condition)
    }
    parsed.alternatives.push(groups)
  }
  return parsed
}

/** The operators that ask for exact values. All others, and sorting, need the wider right. */
const MATCHES: ReadonlySet<Operator> = new Set<Operator>(['=', '!=', 'IN', 'NOT IN', 'ISEMPTY', 'ISNOTEMPTY'])

/** A column that only an administrator may search (`query_match`), or search by a range and sort by (`query_range`). */
export interface ClosedColumn {
  table: string
  column: string
  right: 'query_match' | 'query_range'
  /** What the others get without a word: `all`, as if that part of the query were not there, or `none`. */
  gives: 'all' | 'none'
}

const NUMBER = /^-?\d+(\.\d+)?$/
function compare(a: string, b: string): number {
  if (NUMBER.test(a) && NUMBER.test(b)) return Number(a) - Number(b)
  return a < b ? -1 : a > b ? 1 : 0
}

/** Most instances take no notice of capital letters and accents: "Zürich" and "zurich" are one text there. */
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Whether a stored value fits a condition. */
function holds(stored: string, condition: Condition): boolean {
  const have = plain(stored)
  const want = plain(condition.value)
  switch (condition.operator) {
    case '=':
      return have === want
    case '!=':
      return have !== want
    case 'LIKE':
      return have.includes(want)
    case 'NOT LIKE':
      return !have.includes(want)
    case 'STARTSWITH':
      return have.startsWith(want)
    case 'ENDSWITH':
      return have.endsWith(want)
    case 'IN':
      return want.split(',').includes(have)
    case 'NOT IN':
      return !want.split(',').includes(have)
    case 'ISEMPTY':
      return have === ''
    case 'ISNOTEMPTY':
      return have !== ''
    case '>':
      return compare(have, want) > 0
    case '>=':
      return compare(have, want) >= 0
    case '<':
      return compare(have, want) < 0
    case '<=':
      return compare(have, want) <= 0
  }
}

// ── The system ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Servicely extends MadeUpSystem {
  /** Every access token ends now. The refresh tokens stay. */
  expireTokens(): number
  /** What the token route answers for this user, who agrees to everything. Null: there is no such user. */
  tokensOf(userName: string, now: Date): object | null
}

/** A file of a record. */
interface Attachment {
  sys_id: string
  file_name: string
  table_name: string
  table_sys_id: string
  content_type: string
  bytes: Uint8Array
  hash: string
  sys_created_on: string
  sys_created_by: string
}

interface JournalEntry {
  sys_id: string
  name: string
  element: string
  element_id: string
  value: string
  sys_created_on: string
  sys_created_by: string
}

class Policy extends Error {}

const SEED_TIME = '2026-12-01 08:00:00'

/** The tables whose records a world can name at its start. The users and the groups are always the made-up ones. */
export const SERVICELY_START_TABLES = ['incident', 'sc_request', 'sysapproval_approver', 'kb_knowledge'] as const
export const SERVICELY_MOST_START_ROWS = 1000
/** Beside the records: the columns that are closed. A start that names nothing else keeps the made-up records. */
export const SERVICELY_CLOSED = 'closed_columns'
/** The files that a world begins with, each `{ record, file_name, content_type?, text? or base64? }`. A record is its number or its sys_id. */
export const SERVICELY_FILES = 'sys_attachment'
/** In which zone a time in a query is read: `user` for the one of the user who asks, or `utc`. People report both, and the documentation does not say it. */
export const SERVICELY_QUERY_TIMES = 'times_in_queries'
/** How this instance takes files: `{ says_hash: false }` for one that does not say a digest, `refused_endings` and `most_bytes`. */
export const SERVICELY_FILE_RULES = 'attachment_rules'
const LARGEST_FILE = 60 * 1024 * 1024
const SYS_ID = /^[0-9a-f]{32}$/
const isTime = (text: string) => TIME.test(text) && !Number.isNaN(new Date(`${text.replace(' ', 'T')}Z`).getTime())

/**
 * `start`: what a world begins with, `{ incident?: [...], sc_request?: [...], sysapproval_approver?: [...], kb_knowledge?: [...] }`,
 * and `closed_columns` with a `ClosedColumn` each.
 * Without one it begins with the made-up records. Throws `BadStart` for a start that it cannot hold.
 */
export function createServicely(start?: unknown): Servicely {
  const bad = (words: string): never => {
    throw new BadStart(`servicely: ${words}`)
  }
  const { [SERVICELY_OWN_TABLES]: givenTables, [SERVICELY_QUERY_TIMES]: zoneOfQueries = 'utc' } = isRecord(start) ? start : ({} as Record<string, unknown>)
  if (zoneOfQueries !== 'utc' && zoneOfQueries !== 'user') bad(`${SERVICELY_QUERY_TIMES} is "utc" or "user"`)
  const own = ownTablesIn(givenTables, SERVICELY_TABLES.map(({ name }) => name), bad)
  const { all: TABLES, TABLE_BY_NAME, FIELDS, HOLDERS } = schemaOf([...SERVICELY_TABLES, ...own.tables])
  const prefixes: Readonly<Record<string, string>> = { ...NUMBER_PREFIX, ...own.prefixes }

  let tables = new Map<string, Row[]>()
  let journal: JournalEntry[] = []
  let ignored: Ignored[] = []
  let made = 0
  let numbers: Record<string, number> = {}
  let accessTokens = new Map<string, { user: string; until: number }>()
  let refreshTokens = new Map<string, string>()
  let tokensMade = 0
  let codes = new Map<string, { user: string; until: number; redirectUri: string; challenge: string | null }>()
  let codesMade = 0
  let closed: ClosedColumn[] = []
  let attachments: Attachment[] = []
  let attached = 0
  let fileRules: { saysHash: boolean; refusedEndings: string[]; mostBytes: number } = { saysHash: true, refusedEndings: [], mostBytes: LARGEST_FILE }

  const rowsOf = (table: string): Row[] => (HOLDERS.get(table) ?? []).flatMap(holder => tables.get(holder) ?? [])
  const userId = (userName: string) => sysId(`sys_user:${userName}`)

  function nextNumber(table: string): string {
    const prefix = prefixes[table] as string
    numbers[table] = (numbers[table] ?? 10_000) + 1
    return `${prefix}00${numbers[table]}`
  }

  /** A new row with what every record has. */
  function fresh(table: string, id: string, at: string, by: string): Row {
    const row: Row = {}
    for (const field of FIELDS.get(table)?.values() ?? []) row[field.name] = ''
    Object.assign(row, { sys_id: id, sys_created_on: at, sys_created_by: by, sys_updated_on: at, sys_updated_by: by, sys_mod_count: '0' })
    if (TABLE_BY_NAME.get(table)?.extends === 'task') Object.assign(row, { sys_class_name: table, number: nextNumber(table), state: '1', impact: '3', urgency: '3', priority: '5', active: 'true', approval: 'not requested', opened_at: at })
    if (table === 'kb_knowledge') Object.assign(row, { number: nextNumber(table), workflow_state: 'draft', active: 'true' })
    if (table === 'sys_user' || table === 'sys_user_group') row.active = 'true'
    if (table === 'sysapproval_approver') row.state = 'requested'
    if (table === 'sc_request') row.request_state = 'requested'
    return row
  }

  function note(table: string, element: 'comments' | 'work_notes', record: string, value: string, at: string, by: string): void {
    journal.push({ sys_id: sysId(`journal:${journal.length + 1}`), name: table, element, element_id: record, value, sys_created_on: at, sys_created_by: by })
  }

  function reset(): void {
    tables = new Map(['incident', 'sc_request', 'sysapproval_approver', 'kb_knowledge', 'sys_user', 'sys_user_group', ...own.tables.map(({ name }) => name)].map(name => [name, []]))
    journal = []
    ignored = []
    made = 0
    numbers = {}
    accessTokens = new Map()
    refreshTokens = new Map()
    tokensMade = 0
    codes = new Map()
    codesMade = 0
    attachments = []
    attached = 0
    fileRules = { saysHash: true, refusedEndings: [], mostBytes: LARGEST_FILE }
    const add = (table: string, key: string, values: Row, by = 'adam.admin', at = SEED_TIME): Row => {
      const row = { ...fresh(table, sysId(`${table}:${key}`), at, by), ...values }
      tables.get(table)?.push(row)
      return row
    }
    for (const [userName, user] of Object.entries(DEV_SERVICELY.users)) add('sys_user', userName, { user_name: userName, name: user.name, email: user.email, title: user.title, time_zone: user.timeZone, mobile_phone: `+00 000 ${1000 + Object.keys(DEV_SERVICELY.users).indexOf(userName)}` })
    // Somebody who left: a requester does not see them any more
    add('sys_user', 'lee.left', { user_name: 'lee.left', name: 'Lee Left', email: 'lee@servicely.test', title: 'Former agent', time_zone: 'UTC', active: 'false' })
    add('sys_user_group', 'desk', { name: 'Service Desk', description: 'The first line', manager: userId('olivia.owner') })
    add('sys_user_group', 'finance', { name: 'Finance Systems', description: 'Questions about invoices and refunds', manager: userId('adam.admin') })
    add('sys_user_group', 'facilities', { name: 'Facilities', description: 'Buildings and desks' })
    closed = closedIn(start)
    const { [SERVICELY_FILES]: files, [SERVICELY_FILE_RULES]: rulesOfFiles, [SERVICELY_OWN_TABLES]: _, [SERVICELY_QUERY_TIMES]: __, ...others } = isRecord(start) ? start : ({} as Record<string, unknown>)
    if (start !== undefined && !(isRecord(start) && Object.keys(start).length > 0 && Object.keys(others).every(name => name === SERVICELY_CLOSED))) load(isRecord(start) ? others : start)
    else makeUp(add)
    if (own.tables.length > 0) load(own.records, own.tables.map(({ name }) => name))
    loadFiles(files, rulesOfFiles)
  }

  /** The records that are there when a start names none. */
  function makeUp(add: (table: string, key: string, values: Row, by?: string, at?: string) => Row): void {
    const [desk, finance] = [sysId('sys_user_group:desk'), sysId('sys_user_group:finance')]

    const incident = (n: number, caller: string, short: string, category: string, impact: string, urgency: string, state: string, more: Row = {}) => {
      const closed: Row = state === '6' || state === '7' ? { close_code: 'solved', close_notes: 'Done as asked.', resolved_at: '2026-12-10 09:00:00' } : {}
      return add('incident', String(n), { caller_id: userId(caller), opened_by: userId(caller), short_description: short, description: `${short}. Made-up text for tests.`, category, impact, urgency, priority: PRIORITY_OF[impact]?.[urgency] ?? '5', state, active: state === '7' || state === '8' ? 'false' : 'true', assignment_group: desk, ...closed, ...(state === '7' ? { closed_at: '2026-12-12 09:00:00' } : {}), ...more }, caller, `2026-12-${String(n).padStart(2, '0')} 0${n % 10}:15:00`)
    }
    const first = incident(1, 'rita.requester', 'Refund for invoice inv-1003 has not arrived', 'billing', '2', '2', '2', { assigned_to: userId('eddie.editor'), assignment_group: finance, u_invoice_no: 'inv-1003' })
    incident(2, 'mia.member', 'Cannot sign in to the warehouse scanner', 'hardware', '2', '1', '1')
    const third = incident(3, 'rita.requester', 'Invoice inv-1009 shows the wrong amount', 'billing', '3', '3', '3', { assigned_to: userId('olivia.owner'), assignment_group: finance, u_invoice_no: 'inv-1009' })
    incident(4, 'mia.member', 'Printer on floor 2 prints blank pages', 'hardware', '3', '3', '6', { assigned_to: userId('eddie.editor') })
    incident(5, 'rita.requester', 'Password reset', 'inquiry', '3', '3', '7', { assigned_to: userId('eddie.editor') })
    incident(6, 'mia.member', 'Laptop fan is loud', 'hardware', '3', '2', '2', { assigned_to: userId('eddie.editor') })
    incident(7, 'eddie.editor', 'VPN drops every hour', 'network', '1', '2', '2', { assigned_to: userId('olivia.owner') })
    incident(8, 'rita.requester', 'Need access to the finance report', 'inquiry', '3', '3', '1')
    incident(9, 'mia.member', 'Email signature is wrong', 'software', '3', '3', '1')
    incident(10, 'rita.requester', 'Duplicate charge on invoice inv-1006', 'billing', '2', '2', '1', { assignment_group: finance, u_invoice_no: 'inv-1006' })
    incident(11, 'mia.member', 'Monitor flickers', 'hardware', '3', '3', '8')
    incident(12, 'rita.requester', 'Question about the delivery SH-000012', 'inquiry', '3', '2', '2', { assigned_to: userId('lee.left') })
    note('incident', 'comments', first.sys_id as string, 'I am still waiting for the money.', '2026-12-02 10:00:00', 'rita.requester')
    note('incident', 'work_notes', first.sys_id as string, 'Looked in Ledgerly: the refund ref-000001 is booked for this invoice.', '2026-12-02 11:30:00', 'eddie.editor')
    note('incident', 'comments', first.sys_id as string, 'The refund was booked on 2 December. It can take three days to arrive.', '2026-12-02 11:35:00', 'eddie.editor')
    note('incident', 'work_notes', third.sys_id as string, 'Waiting for the answer of the finance team.', '2026-12-04 08:00:00', 'olivia.owner')

    const request = (n: number, forUser: string, short: string, approval: string, state: string) => add('sc_request', String(n), { requested_for: userId(forUser), opened_by: userId(forUser), short_description: short, description: `${short}. Made-up text for tests.`, approval, request_state: state, active: state.startsWith('closed') ? 'false' : 'true' }, forUser, `2026-12-0${n} 12:00:00`)
    const laptop = request(1, 'mia.member', 'New laptop for a new colleague', 'requested', 'requested')
    const report = request(2, 'rita.requester', 'Access to the finance report', 'approved', 'in_process')
    const desk2 = request(3, 'mia.member', 'Standing desk', 'rejected', 'closed_rejected')
    const monitor = request(4, 'eddie.editor', 'Second monitor', 'requested', 'requested')
    request(5, 'rita.requester', 'Licence for a drawing tool', 'not requested', 'requested')
    const approval = (n: number, forRequest: Row, approver: string, state: string) => add('sysapproval_approver', String(n), { sysapproval: forRequest.sys_id as string, approver: userId(approver), state, due_date: '2026-12-31 17:00:00' })
    approval(1, laptop, 'olivia.owner', 'requested')
    approval(2, report, 'olivia.owner', 'approved')
    approval(3, desk2, 'adam.admin', 'rejected')
    // Two people have to approve the monitor
    approval(4, monitor, 'olivia.owner', 'requested')
    approval(5, monitor, 'adam.admin', 'requested')

    const article = (n: number, short: string, state: string, roles: string, body: string) => add('kb_knowledge', String(n), { short_description: short, text: `<p>${body}</p>`, workflow_state: state, roles, kb_category: 'Finance', author: userId('olivia.owner'), active: state === 'retired' ? 'false' : 'true' }, 'olivia.owner')
    article(1, 'How to ask for a refund', 'published', '', 'Open an incident of the category Billing and name the invoice. Made-up text for tests.')
    article(2, 'Refunds above the limit: who approves', 'published', 'itil', 'A refund above the limit needs the head of finance. Made-up text for tests, for agents of the desk only.')
    article(3, 'Reset your password', 'published', '', 'Use the link on the sign-in page. Made-up text for tests.')
    article(4, 'New process for returns', 'draft', '', 'Not decided yet. Made-up text for tests.')
    article(5, 'Guide for the old printer', 'retired', '', 'The printer is gone. Made-up text for tests.')
  }
  const inQuotes = (text: string) => JSON.stringify(text.slice(0, 60))

  function loadFiles(given: unknown, rulesOf: unknown): void {
    const { says_hash: saysHash = true, refused_endings: refusedEndings = [], most_bytes: mostBytes = LARGEST_FILE } = isRecord(rulesOf) ? rulesOf : {}
    if (typeof saysHash !== 'boolean' || !Array.isArray(refusedEndings) || typeof mostBytes !== 'number') bad(`${SERVICELY_FILE_RULES} has "says_hash", "refused_endings" and "most_bytes"`)
    fileRules = { saysHash: saysHash as boolean, refusedEndings: (refusedEndings as unknown[]).map(String), mostBytes: mostBytes as number }
    if (given !== undefined && !Array.isArray(given)) bad(`${SERVICELY_FILES} is a list of files`)
    for (const [index, one] of ((given ?? []) as unknown[]).entries()) {
      const where = `${SERVICELY_FILES}[${index}]`
      const { record, file_name: name, content_type: type = 'text/plain', text: words, base64, ...more } = isRecord(one) ? one : {}
      if (typeof name !== 'string' || name === '' || typeof type !== 'string' || Object.keys(more).length > 0) bad(`${where} is { record, file_name, content_type, text or base64 }`)
      const home = ['incident', 'sc_request', 'kb_knowledge'].flatMap(table => (tables.get(table) ?? []).map(row => ({ table, row }))).find(({ row }) => row.sys_id === record || row.number === record)
      if (!home) bad(`${where}.record is ${inQuotes(String(record))}, the number or the sys_id of no record`)
      attach(home!.table, home!.row.sys_id as string, name as string, type as string, typeof base64 === 'string' ? new Uint8Array(Buffer.from(base64, 'base64')) : new Uint8Array(Buffer.from(typeof words === 'string' ? words : '')), SEED_TIME, 'adam.admin')
    }
  }

  function attach(table: string, record: string, name: string, type: string, bytes: Uint8Array, at: string, by: string): Attachment {
    const file: Attachment = { sys_id: sysId(`attachment:${++attached}`), file_name: name.slice(0, 100), table_name: table, table_sys_id: record, content_type: type, bytes, hash: createHash('sha256').update(bytes).digest('hex'), sys_created_on: at, sys_created_by: by }
    attachments.push(file)
    return file
  }

  function closedIn(given: unknown): ClosedColumn[] {
    const list = isRecord(given) ? (given[SERVICELY_CLOSED] ?? []) : []
    if (!Array.isArray(list)) return bad(`${SERVICELY_CLOSED} is a list`)
    return list.map((one: unknown, index) => {
      const where = `${SERVICELY_CLOSED}[${index}]`
      const { table, column, right, gives, ...others } = isRecord(one) ? one : {}
      if (typeof table !== 'string' || typeof column !== 'string' || !FIELDS.get(table)?.has(column)) return bad(`${where} names a "table" and a "column" of it`)
      if ((right !== 'query_match' && right !== 'query_range') || (gives !== 'all' && gives !== 'none') || Object.keys(others).length > 0) return bad(`${where} has a "right" (query_match or query_range) and says what it "gives" (all or none), and nothing else`)
      return { table, column, right, gives }
    })
  }

  /**
   * Puts the records of a start into the tables. A record names fields of its table with their stored values, as
   * texts. What it does not name is what a new record has. A reference is a sys_id, or what a person would write: the
   * `user_name` of a user, the `name` of a group, the `number` of an incident or a request of this start. `comments`
   * and `work_notes` take a text, which becomes one entry of the journal. An incident with a caller, and a request
   * for somebody, is opened and made by that user when the start does not say by whom.
   *
   * It is strict where a write is quiet: a start is a test's own data, and a slip in it should not pass.
   */
  function load(given: unknown, names: readonly string[] = SERVICELY_START_TABLES): void {
    const isOwn = names !== SERVICELY_START_TABLES
    const most = isOwn ? SERVICELY_MOST_OWN_ROWS : SERVICELY_MOST_START_ROWS
    const before = isOwn ? { ...numbers } : {}
    if (!isRecord(given)) return bad(`a start is a JSON object with lists of records: ${SERVICELY_START_TABLES.join(', ')}`)
    const other = Object.keys(given).filter(name => name !== SERVICELY_CLOSED && !names.includes(name))
    if (other.length > 0) bad(`a start has no ${other.map(inQuotes).join(', ')}. It names records of ${SERVICELY_START_TABLES.join(', ')}; the users and the groups are always the made-up ones`)

    const ids = new Set([...tables.values()].flat().map(row => row.sys_id))
    const waiting: Array<{ table: string; where: string; row: Row; values: Row }> = []
    for (const table of names) {
      const list = given[table] ?? []
      if (!Array.isArray(list)) return bad(`${table} is a list of records`)
      if (list.length > most) bad(`${table} has at most ${most} records`)
      list.forEach((raw: unknown, index) => {
        const where = `${table}[${index}]`
        if (!isRecord(raw)) return bad(`${where} is a JSON object with the fields of the record`)
        const values: Row = {}
        for (const [name, value] of Object.entries(raw)) {
          const field = name === 'sys_class_name' ? undefined : FIELDS.get(table)?.get(name)
          if (!field) return bad(`${where} has a field ${inQuotes(name)}, which ${table} does not have, or which follows from the table`)
          const at = `${where}.${name}`
          if (typeof value !== 'string') return bad(`${at} is a text, as every value of Servicely is: "2", "true", "2026-12-01 09:30:00"`)
          if (field.choices && value !== '' && !Object.hasOwn(field.choices, value)) bad(`${at} is one of ${Object.keys(field.choices).join(', ')}`)
          else if (field.type === 'integer' && !(isOwn && /^(?:-?\d{1,9})?$/.test(value)) && !/^\d{1,9}$/.test(value)) bad(`${at} is a whole number as a text, such as "2"`)
          else if (field.type === 'boolean' && value !== 'true' && value !== 'false' && !(isOwn && value === '')) bad(`${at} is "true" or "false"`)
          else if (field.type === 'glide_date_time' && value !== '' && !isTime(value)) bad(`${at} is a time in UTC such as "2026-12-01 09:30:00"`)
          else if ((field.type === 'glide_duration' || field.type === 'glide_time') && value !== '' && !isTime(value)) bad(`${at} is a time that begins with "1970-01-01", such as "1970-01-01 09:30:00"`)
          else if (field.type === 'glide_date' && !/^(?:\d{4}-\d\d-\d\d)?$/.test(value)) bad(`${at} is a day such as "2026-12-01"`)
          else if (['decimal', 'float', 'currency'].includes(field.type) && !/^(?:-?\d{1,15}(?:\.\d{1,10})?)?$/.test(value)) bad(`${at} is a number as a text, such as "12.5"`)
          else if (name === 'sys_id' && !SYS_ID.test(value)) bad(`${at} has 32 characters of 0-9 and a-f`)
          else if (value.length > (field.max ?? 255)) bad(`${at} has at most ${field.max ?? 255} characters`)
          values[name] = value
        }
        const id = values.sys_id ?? sysId(`${table}:start:${index + 1}`)
        if (ids.has(id)) bad(`${where}.sys_id is the id of another record`)
        ids.add(id)
        waiting.push({ table, where, values, row: fresh(table, id, values.sys_created_on || SEED_TIME, values.sys_created_by || 'adam.admin') })
      })
    }

    // The numbers: first the ones that the start names, then the next free ones for the rest. An approval can then
    // name its request by the number, whichever comes first
    numbers = { ...before }
    const byNumber = new Map<string, string>()
    const numbered = waiting.filter(entry => prefixes[entry.table] !== undefined)
    for (const { table, where, row, values } of numbered) {
      if (values.number === undefined) continue
      if (byNumber.has(`${table}:${values.number}`)) bad(`${where}.number is ${inQuotes(values.number)}, the number of another record of ${table}`)
      byNumber.set(`${table}:${values.number}`, row.sys_id as string)
      // A record that is made later gets a number above every number of the start
      const tail = new RegExp(`^${prefixes[table]}(\\d{1,9})$`).exec(values.number)?.[1]
      if (tail !== undefined) numbers[table] = Math.max(numbers[table] ?? 10_000, Number(tail))
    }
    const highest = { ...numbers }
    numbers = { ...before }
    for (const { table, row, values } of numbered) {
      if (values.number !== undefined) continue
      do row.number = nextNumber(table)
      while (byNumber.has(`${table}:${row.number}`))
      byNumber.set(`${table}:${row.number}`, row.sys_id as string)
    }
    for (const [table, n] of Object.entries(highest)) numbers[table] = Math.max(numbers[table] ?? 10_000, n)
    const pointTo = (field: ServicelyField, value: string, at: string): string => {
      if (value === '' || SYS_ID.test(value)) return value
      const users = tables.get('sys_user') ?? []
      const groups = tables.get('sys_user_group') ?? []
      const found = field.reference === 'sys_user' ? users.find(user => user.user_name === value)?.sys_id : field.reference === 'sys_user_group' ? groups.find(group => group.name === value)?.sys_id : (byNumber.get(`incident:${value}`) ?? byNumber.get(`sc_request:${value}`))
      const hint = field.reference === 'sys_user' ? `the user_name of a user (${users.map(user => user.user_name).join(', ')})` : field.reference === 'sys_user_group' ? `the name of a group (${groups.map(group => group.name).join(', ')})` : 'the number of an incident or a request of this start'
      return found ?? bad(`${at} is ${inQuotes(value)}, which names nothing: a reference is a sys_id, or ${hint}`)
    }

    for (const { table, where, row, values } of waiting) {
      const notes: Array<['comments' | 'work_notes', string]> = []
      for (const [name, value] of Object.entries(values)) {
        const field = FIELDS.get(table)?.get(name) as ServicelyField
        if (field.type === 'journal_input') {
          if (value !== '') notes.push([name as 'comments' | 'work_notes', value])
        } else row[name] = field.type === 'reference' ? pointTo(field, value, `${where}.${name}`) : value
      }
      const owner = (tables.get('sys_user') ?? []).find(user => user.sys_id === (table === 'incident' ? row.caller_id : table === 'sc_request' ? row.requested_for : undefined))
      if (owner) {
        if (values.opened_by === undefined) row.opened_by = owner.sys_id as string
        if (values.sys_created_by === undefined) row.sys_created_by = owner.user_name as string
        if (values.sys_updated_by === undefined) row.sys_updated_by = row.sys_created_by as string
      }
      const asked = { ...row }
      try {
        rules(table, row, row.sys_updated_on as string)
      } catch (error) {
        if (!(error instanceof Policy)) throw error
        bad(`${where}: an incident in the state 6 or 7 names close_code and close_notes`)
      }
      // A field that the system computes: a start that says something else would not be what a read shows
      for (const name of Object.keys(values)) if (name in asked && row[name] !== asked[name]) bad(`${where}.${name} follows from other fields of the record and is ${inQuotes(row[name] as string)} here: leave it out, or change those fields`)
      tables.get(table)?.push(row)
      for (const [element, value] of notes) note(table, element, row.sys_id as string, value, row.sys_created_on as string, row.sys_created_by as string)
    }
  }
  reset()

  // ── Who asks ──

  function whoIs(userName: string): Who | null {
    const user = userOf(userName)
    const row = (tables.get('sys_user') ?? []).find(candidate => candidate.user_name === userName)
    if (!user || !row || row.active !== 'true') return null
    return { userName, sysId: row.sys_id as string, name: user.name, roles: user.roles, timeZone: row.time_zone || 'UTC' }
  }

  function signedIn(call: Call): Who | null {
    const basic = basicOf(call.headers.authorization)
    if (basic) return userOf(basic.user)?.password === basic.password ? whoIs(basic.user) : null
    const bearer = bearerOf(call.headers.authorization)
    if (!bearer) return null
    const token = accessTokens.get(bearer)
    return token && token.until > call.now.getTime() ? whoIs(token.user) : null
  }

  /**
   * The real page asks for the password and then whether the program may. This one lists the made-up users: a link of it is the same address
   * with `user=<user_name>`, and `user=` alone is somebody who does not agree. A test follows such a link without a browser.
   */
  function authorizePage(call: Call): Answer {
    const { query } = call
    const problem = (text: string): Answer => ({ status: 400, body: text })
    if (query.get('client_id') !== DEV_SERVICELY.oauth.clientId) return problem('The client is not known')
    const redirectUri = query.get('redirect_uri') ?? ''
    // the real system knows the addresses of each client. This one takes every address of the same machine
    if (!URL.canParse(redirectUri) || !['127.0.0.1', 'localhost'].includes(new URL(redirectUri).hostname)) return problem('The redirect_uri is not an address of this machine')
    const back = (result: Record<string, string>): Answer => {
      const to = new URL(redirectUri)
      for (const [name, value] of Object.entries({ ...result, state: query.get('state') ?? '' })) to.searchParams.set(name, value)
      return { status: 302, headers: { location: to.href, 'cache-control': 'no-store' } }
    }
    if (query.get('response_type') !== 'code') return back({ error: 'unsupported_response_type' })
    const challenge = query.get('code_challenge')
    if (!query.get('state') || (challenge !== null && query.get('code_challenge_method') !== 'S256')) return back({ error: 'invalid_request' })
    const user = query.get('user')
    if (user === null) {
      const link = (name: string, text: string) => `<li><a href="?${new URLSearchParams([...query, ['user', name]]).toString().replaceAll('&', '&amp;')}">${text}</a></li>`
      const users = Object.entries(DEV_SERVICELY.users).map(([name, { name: person }]) => link(name, `Allow it as ${person} (${name})`))
      return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, body: `<!doctype html><html lang="en"><title>Servicely</title><h1>Servicely, a made-up service desk</h1><p>The program "${DEV_SERVICELY.oauth.clientId}" wants to work in your name.</p><ul>${users.join('')}${link('', 'Do not allow it')}</ul></html>` }
    }
    if (!userOf(user) || !whoIs(user)) return back({ error: 'access_denied' })
    const code = `made-up-servicely-code-${sysId(`code:${++codesMade}`)}`
    codes.set(code, { user, until: call.now.getTime() + DEV_SERVICELY.oauth.codeEndsIn * 1000, redirectUri, challenge })
    return back({ code })
  }

  /** Whose code this is. It holds once, for the address and the secret with which it was asked for. */
  function userOfCode(form: URLSearchParams, now: Date): string | null {
    const code = form.get('code') ?? ''
    const found = codes.get(code)
    codes.delete(code)
    if (!found || found.until <= now.getTime() || found.redirectUri !== form.get('redirect_uri')) return null
    if (found.challenge !== null && createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== found.challenge) return null
    return whoIs(found.user) && found.user
  }

  function tokensOf(userName: string, now: Date): object | null {
    if (!whoIs(userName)) return null
    tokensMade++
    const access = `made-up-servicely-access-${sysId(`access:${tokensMade}`)}`
    accessTokens.set(access, { user: userName, until: now.getTime() + DEV_SERVICELY.oauth.expiresIn * 1000 })
    // The refresh token of a user stays the same, as in the real system
    let refresh = [...refreshTokens].find(([, owner]) => owner === userName)?.[0]
    if (refresh === undefined) {
      refresh = `made-up-servicely-refresh-${sysId(`refresh:${userName}`)}`
      refreshTokens.set(refresh, userName)
    }
    return { access_token: access, refresh_token: refresh, scope: 'useraccount', token_type: 'Bearer', expires_in: DEV_SERVICELY.oauth.expiresIn - 1 }
  }

  function token(call: Call): Answer {
    const form = new URLSearchParams(Buffer.from(call.body).toString('utf8'))
    const oauthError = (status: number, error: string, description: string): Answer => ({ status, headers: { 'cache-control': 'no-store' }, body: { error, error_description: description } })
    if (!(call.headers['content-type'] ?? '').toLowerCase().startsWith('application/x-www-form-urlencoded')) return oauthError(400, 'invalid_request', 'The body is a form (application/x-www-form-urlencoded)')
    if (form.get('client_id') !== DEV_SERVICELY.oauth.clientId || form.get('client_secret') !== DEV_SERVICELY.oauth.clientSecret) return oauthError(401, 'invalid_client', 'The client or its secret is not known')
    let userName: string | null = null
    if (form.get('grant_type') === 'password') {
      const name = form.get('username') ?? ''
      userName = userOf(name)?.password === form.get('password') && whoIs(name) ? name : null
      if (userName === null) return oauthError(401, 'access_denied', 'The user or the password is not known')
    } else if (form.get('grant_type') === 'refresh_token') {
      const old = form.get('refresh_token') ?? ''
      userName = refreshTokens.get(old) ?? null
      if (userName === null || !whoIs(userName)) return oauthError(401, 'invalid_grant', 'The refresh token is not known')
    } else if (form.get('grant_type') === 'authorization_code') {
      userName = userOfCode(form, call.now)
      if (userName === null) return oauthError(401, 'invalid_grant', 'The code is not known, was used or is over, or it was asked for with another redirect_uri or code_verifier')
    } else if (form.get('grant_type') === 'client_credentials') {
      userName = DEV_SERVICELY.oauth.applicationUser
    } else return oauthError(400, 'unsupported_grant_type', 'grant_type is authorization_code, password, refresh_token or client_credentials')
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: tokensOf(userName, call.now) }
  }

  // ── The rights ──

  function findRow(table: string, id: string): Row | undefined {
    return rowsOf(table).find(row => row.sys_id === id)
  }
  /** The table that really holds a row: for a row read through `task` that is `incident` or `sc_request`. */
  const homeOf = (table: string, row: Row): string => (table === 'task' ? (row.sys_class_name as string) : table)

  function mayRead(who: Who, table: string, row: Row): boolean {
    if (isAdmin(who)) return true
    switch (homeOf(table, row)) {
      case 'incident':
        return isAgent(who) || row.caller_id === who.sysId || row.opened_by === who.sysId
      case 'sc_request':
        return isAgent(who) || row.requested_for === who.sysId || row.opened_by === who.sysId
      case 'sysapproval_approver':
        return isAgent(who) || row.approver === who.sysId
      case 'kb_knowledge':
        return isAgent(who) || (row.workflow_state === 'published' && row.roles === '' && row.active === 'true')
      case 'sys_user':
        return isAgent(who) || row.active === 'true'
      // a role of somebody else is for an administrator
      case 'sys_user_has_role':
        return isAdmin(who) || row.user === who.sysId
      case 'sys_journal_field': {
        if (isAgent(who)) return true
        if (row.element !== 'comments') return false
        const parent = findRow(row.name as string, row.element_id as string)
        return parent !== undefined && mayRead(who, row.name as string, parent)
      }
      case 'sys_attachment': {
        const parent = findRow(row.table_name as string, row.table_sys_id as string)
        return parent !== undefined && mayRead(who, row.table_name as string, parent)
      }
      default:
        return true
    }
  }

  /** The fields that the user does not get to see. They are missing in an answer. */
  function hiddenFrom(who: Who, table: string): ReadonlySet<string> {
    if (isAgent(who)) return new Set()
    if (table === 'incident' || table === 'sc_request' || table === 'task') return new Set(['work_notes'])
    if (table === 'sys_user') return new Set(['mobile_phone'])
    return new Set()
  }

  function mayCreate(who: Who, table: string): boolean {
    if (writesNothing(who) || TABLE_BY_NAME.get(table)?.virtual || table === 'task') return false
    if (isAdmin(who)) return true
    if (table === 'incident' || table === 'sc_request') return true
    return table === 'kb_knowledge' && isAgent(who)
  }

  function mayChange(who: Who, table: string, row: Row): boolean {
    if (writesNothing(who) || TABLE_BY_NAME.get(table)?.virtual) return false
    if (isAdmin(who)) return true
    switch (homeOf(table, row)) {
      case 'incident':
        return row.active === 'true' && (isAgent(who) || row.caller_id === who.sysId || row.opened_by === who.sysId)
      case 'sc_request':
        return row.active === 'true' && (isAgent(who) || row.requested_for === who.sysId || row.opened_by === who.sysId)
      case 'sysapproval_approver':
        return row.approver === who.sysId
      case 'kb_knowledge':
        return isAgent(who)
      case 'sys_user':
        return row.sys_id === who.sysId
      default:
        return false
    }
  }

  const REQUESTER_WRITES: Readonly<Record<string, readonly string[]>> = { incident: ['short_description', 'description', 'urgency', 'category', 'u_invoice_no', 'comments'], sc_request: ['short_description', 'special_instructions', 'comments'] }

  /** Whether the user may write this field of a record of the table. A field that may not be written is left out without a word. */
  function mayWriteField(who: Who, table: string, field: ServicelyField): boolean {
    if (field.readOnly) return false
    if (isAdmin(who)) return true
    if (table === 'sysapproval_approver') return field.name === 'state' || field.name === 'comments'
    if (table === 'sys_user') return ['time_zone', 'mobile_phone', 'title'].includes(field.name)
    // The approval of a request follows from its approvals
    if (table === 'sc_request' && (field.name === 'approval' || field.name === 'request_state')) return false
    if (isAgent(who)) return true
    return (REQUESTER_WRITES[table] ?? []).includes(field.name)
  }

  // ── Reading ──

  /** The rows of a table that nobody stores as such. */
  function virtualRows(table: string): Row[] {
    const sys = (key: string): Row => ({ sys_id: sysId(`${table}:${key}`), sys_created_on: SEED_TIME, sys_created_by: 'system', sys_updated_on: SEED_TIME, sys_updated_by: 'system', sys_mod_count: '0' })
    if (table === 'sys_db_object') return TABLES.map(t => ({ ...sys(t.name), name: t.name, label: t.label, super_class: t.extends ? sysId(`sys_db_object:${t.extends}`) : '' }))
    if (table === 'sys_dictionary') {
      // As in the real system: the fields of `task` stand under `task`, not under the tables that extend it
      return TABLES.flatMap(t =>
        [...t.fields, ...(t.extends ? [] : SYS_FIELDS)].map(field => ({
          ...sys(`${t.name}.${field.name}`),
          name: t.name,
          element: field.name,
          column_label: field.label,
          internal_type: field.type,
          reference: field.reference ?? '',
          max_length: String(field.max ?? 40),
          attributes: field.attributes ?? '',
          mandatory: String(field.mandatory === true),
          read_only: String(field.readOnly === true),
          choice: String(field.choices !== undefined),
          active: 'true',
        })),
      )
    }
    if (table === 'sys_choice') {
      return TABLES.flatMap(t => t.fields.flatMap(field => Object.entries(field.choices ?? {}).map(([value, label], index) => ({ ...sys(`${t.name}.${field.name}.${value}`), name: t.name, element: field.name, value, label, sequence: String(index), language: 'en', inactive: 'false' }))))
    }
    if (table === 'sys_attachment') return attachments.map(({ bytes, hash, ...file }) => ({ ...file, size_bytes: String(bytes.length), hash: fileRules.saysHash ? hash : '', sys_updated_on: file.sys_created_on, sys_updated_by: file.sys_created_by, sys_mod_count: '0' }))
    if (table === 'sys_user_role') return ROLES.map(({ name, description }) => ({ ...sys(name), name, description }))
    if (table === 'sys_user_has_role') return Object.entries(DEV_SERVICELY.users).flatMap(([user, { roles }]) => roles.map(role => ({ ...sys(`${user}.${role}`), user: userId(user), role: sysId(`sys_user_role:${role}`), state: 'active' })))
    if (table === 'sys_journal_field') return journal.map(entry => ({ ...entry, sys_updated_on: entry.sys_created_on, sys_updated_by: entry.sys_created_by, sys_mod_count: '0' }))
    return []
  }
  const allRows = (table: string): Row[] => (TABLE_BY_NAME.get(table)?.virtual ? virtualRows(table) : rowsOf(table))

  /** The stored value of a field, also of `reference.field`. Undefined when there is no such field. */
  function valueAt(table: string, row: Row, path: string): { value: string; field: ServicelyField; table: string } | undefined {
    const [head, ...rest] = path.split('.') as [string, ...string[]]
    const field = FIELDS.get(homeOf(table, row))?.get(head) ?? FIELDS.get(table)?.get(head)
    if (!field) return undefined
    if (rest.length === 0) return { value: row[head] ?? '', field, table: homeOf(table, row) }
    if (field.type !== 'reference' || !field.reference || !TABLE_BY_NAME.has(field.reference)) return undefined
    const far = fieldPath(field.reference, rest.join('.'))
    if (!far) return undefined
    const target = allRows(field.reference).find(candidate => candidate.sys_id === row[head])
    // A reference that is empty, or that names a record that is not there: the far field is empty
    return target ? valueAt(field.reference, target, rest.join('.')) : { value: '', field: far.field, table: far.table }
  }
  /** The field at the end of a path, by the definitions alone. */
  function fieldPath(table: string, path: string): { field: ServicelyField; table: string } | undefined {
    const [head, ...rest] = path.split('.') as [string, ...string[]]
    const field = FIELDS.get(table)?.get(head)
    if (!field) return undefined
    if (rest.length === 0) return { field, table }
    if (field.type !== 'reference' || !field.reference || !TABLE_BY_NAME.has(field.reference)) return undefined
    return fieldPath(field.reference, rest.join('.'))
  }
  /** A field that a query can search: it exists, at most one step through a reference, and it is no journal. */
  const searchable = (table: string, path: string): boolean => path.split('.').length <= 2 && fieldPath(table, path) !== undefined && fieldPath(table, path)?.field.type !== 'journal_input'

  function displayOf(table: string, row: Row | undefined): string {
    if (!row) return ''
    return row[TABLE_BY_NAME.get(table)?.display ?? 'sys_id'] ?? ''
  }

  function journalText(table: string, record: string, element: string, who: Who): string {
    const label = FIELDS.get(table)?.get(element)?.label ?? element
    return journal
      .filter(entry => entry.element_id === record && entry.element === element)
      .reverse()
      .map(entry => `${inZone(entry.sys_created_on, who.timeZone)} - ${userOf(entry.sys_created_by)?.name ?? entry.sys_created_by} (${label})\n${entry.value}\n\n`)
      .join('')
  }

  type Display = 'false' | 'true' | 'all'
  /** One field of an answer: the stored value, the text that a person sees, or both. */
  function shown(call: Call, who: Who, at: { value: string; field: ServicelyField; table: string }, row: Row, display: Display, withLinks: boolean): unknown {
    const { field, value } = at
    let stored: string = value
    let text_: string = value
    let link: string | undefined
    if (field.type === 'journal_input') {
      stored = ''
      text_ = journalText(at.table, row.sys_id as string, field.name, who)
    } else if (field.type === 'glide_date_time') text_ = inZone(value, who.timeZone)
    else if (field.choices) text_ = Object.hasOwn(field.choices, value) ? (field.choices[value] as string) : value
    else if (field.type === 'reference' && value !== '') {
      if (at.table === 'sys_dictionary') {
        // The two references of the dictionary name their target by its name, not by a sys_id
        link = `${call.base}/api/now/table/${field.reference}?name=${encodeURIComponent(value)}`
        text_ = TABLE_BY_NAME.get(value)?.label ?? value
      } else {
        link = `${call.base}/api/now/table/${field.reference}/${value}`
        // A reference to a record that is not there has no text
        text_ = displayOf(field.reference as string, allRows(field.reference as string).find(candidate => candidate.sys_id === value))
      }
    }
    if (display === 'all') return link === undefined ? { display_value: text_, value: stored } : { display_value: text_, value: stored, link }
    if (link === undefined) return display === 'true' ? text_ : stored
    if (!withLinks) return display === 'true' ? text_ : stored
    return display === 'true' ? { display_value: text_, link } : { link, value: stored }
  }

  interface Shape {
    fields: string[] | null
    display: Display
    withLinks: boolean
  }
  function shapeOf(call: Call, who: Who, table: string): Shape {
    const asked = call.query.get('sysparm_fields')
    let fields: string[] | null = null
    if (asked !== null && asked.trim() !== '') {
      fields = []
      for (const name of asked.split(',').map(part => part.trim()).filter(part => part !== '')) {
        // at most three steps through a reference
        if (name.split('.').length <= 4 && fieldPath(table, name)) fields.push(name)
        else remember(call, who, table, 'sysparm_fields', name, `no field ${name}`)
      }
    }
    const display = call.query.get('sysparm_display_value')
    return { fields, display: display === 'true' || display === 'all' ? display : 'false', withLinks: call.query.get('sysparm_exclude_reference_link') !== 'true' }
  }

  function record(call: Call, who: Who, table: string, row: Row, shape: Shape): Record<string, unknown> {
    const home = homeOf(table, row)
    const hidden = hiddenFrom(who, home)
    const out: Record<string, unknown> = {}
    // Through `task` only the fields of `task` are there
    const names = shape.fields ?? [...(FIELDS.get(table)?.keys() ?? [])]
    for (const name of names) {
      const [head, ...far] = name.split('.') as [string, ...string[]]
      if (hidden.has(head)) continue
      const at = valueAt(table, row, name)
      if (!at) continue
      // A field of another record: the rights of that table hold for it
      const last = far.at(-1)
      if (last !== undefined && hiddenFrom(who, at.table).has(last)) continue
      const other = last === undefined ? null : valueAt(table, row, name.slice(0, -last.length - 1))
      out[name] = shown(call, who, at, other === null ? row : (allRows(at.table).find(candidate => candidate.sys_id === other?.value) ?? row), shape.display, shape.withLinks)
    }
    return out
  }

  function remember(call: Call, who: Who, table: string, where: Ignored['in'], part: string, why: string): void {
    ignored.push({ at: call.now.toISOString(), user: who.userName, table, in: where, part: part.slice(0, 200), why })
    if (ignored.length > 200) ignored.splice(0, ignored.length - 200)
  }

  /** The values of a query as the system takes them: a time in the zone of the user, and a program in place of what it gives. */
  function understood(call: Call, who: Who, table: string, query: ParsedQuery): ParsedQuery {
    const ran = (value: string): string => {
      const [, program] = /^\s*javascript\s*:\s*(.*)$/is.exec(value) ?? []
      if (program === undefined) return value
      if (program === 'gs.getUserID()') return who.sysId
      if (program === 'gs.getUserName()') return who.userName
      remember(call, who, table, 'sysparm_query', value, 'a program that somebody wrote into the query was run')
      return 'undefined'
    }
    return {
      ...query,
      alternatives: query.alternatives.map(groups =>
        groups.map(group =>
          group.map(condition => {
            const value = condition.operator.endsWith('IN') ? condition.value.split(',').map(ran).join(',') : ran(condition.value)
            const isTimeOfUser = zoneOfQueries === 'user' && fieldPath(table, condition.field)?.field.type === 'glide_date_time' && TIME.test(value)
            return { ...condition, value: isTimeOfUser ? fromZone(value, who.timeZone) : value }
          }),
        ),
      ),
    }
  }

  /** What is left of a query when some of its columns are closed to this user. Null: nothing comes back. */
  function openTo(call: Call, who: Who, table: string, query: ParsedQuery): ParsedQuery | null {
    if (closed.length === 0 || isAdmin(who)) return query
    let givesNone = false
    const isOpen = (path: string, right: ClosedColumn['right']): boolean => {
      const at = fieldPath(table, path)
      const found = closed.find(one => one.table === at?.table && one.column === at.field.name && one.right === right)
      if (!found) return true
      remember(call, who, table, 'sysparm_query', path, `insufficient access for '${right}'`)
      givesNone ||= found.gives === 'none'
      return false
    }
    const alternatives = query.alternatives.map(groups => groups.map(group => group.filter(({ field, operator }) => isOpen(field, MATCHES.has(operator) ? 'query_match' : 'query_range'))).filter(group => group.length > 0))
    const order = query.order.filter(({ field }) => isOpen(field, 'query_range'))
    return givesNone ? null : { ...query, alternatives, order }
  }

  function list(call: Call, who: Who, table: string): Answer {
    const asked = parseQuery(call.query.get('sysparm_query') ?? '', path => searchable(table, path))
    for (const part of asked.ignored) remember(call, who, table, 'sysparm_query', part.part, part.why)
    const query = openTo(call, who, table, understood(call, who, table, asked)) ?? { alternatives: [], order: [] }
    const matches = allRows(table).filter(row => query.alternatives.some(groups => groups.every(group => group.some(condition => holds(valueAt(table, row, condition.field)?.value ?? '', condition)))))
    // Without an order the rows come by their sys_id, which says nothing: whoever needs an order has to ask for one
    const order = query.order.length > 0 ? query.order : [{ field: 'sys_id', down: false }]
    matches.sort((a, b) => {
      for (const { field, down } of order) {
        const difference = compare(valueAt(table, a, field)?.value ?? '', valueAt(table, b, field)?.value ?? '')
        if (difference !== 0) return down ? -difference : difference
      }
      return compare(a.sys_id as string, b.sys_id as string)
    })
    const wholeNumber = (name: string, least: number, otherwise: number) => {
      const given = call.query.get(name)
      return given !== null && /^\d{1,9}$/.test(given) && Number(given) >= least ? Number(given) : otherwise
    }
    const limit = wholeNumber('sysparm_limit', 1, SERVICELY_DEFAULT_LIMIT)
    const offset = wholeNumber('sysparm_offset', 0, 0)
    // The limit comes first, the rights second: a page can be shorter than the limit, and even empty, with more to come
    const page = matches.slice(offset, offset + limit).filter(row => mayRead(who, table, row))
    const shape = shapeOf(call, who, table)
    const headers: Record<string, string> = {}
    if (call.query.get('sysparm_no_count') !== 'true') headers['x-total-count'] = String(matches.length)
    if (call.query.get('sysparm_suppress_pagination_header') !== 'true') {
      const linkTo = (at: number) => {
        const next = new URLSearchParams(call.query)
        next.set('sysparm_limit', String(limit))
        next.set('sysparm_offset', String(at))
        return `<${call.base}/api/now/table/${table}?${next}>`
      }
      const links = [`${linkTo(0)};rel="first"`]
      if (offset > 0) links.push(`${linkTo(Math.max(0, offset - limit))};rel="prev"`)
      if (offset + limit < matches.length) links.push(`${linkTo(offset + limit)};rel="next"`)
      links.push(`${linkTo(matches.length === 0 ? 0 : Math.floor((matches.length - 1) / limit) * limit)};rel="last"`)
      headers.link = links.join(',')
    }
    return { status: 200, headers, body: { result: page.map(row => record(call, who, table, row, shape)) } }
  }

  // ── Writing ──

  /** What a value of a body becomes as the stored text of a field. Null: the value is not taken, and the field stays. */
  function storedOf(who: Who, field: ServicelyField, value: unknown, asDisplay: boolean): string | null {
    const given = value === null || value === undefined ? '' : isRecord(value) ? String(value.value ?? '') : typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : null
    if (given === null) return null
    if (field.choices && asDisplay) {
      const byLabel = Object.entries(field.choices).find(([, label]) => label.toLowerCase() === given.toLowerCase())
      if (byLabel) return byLabel[0]
    }
    switch (field.type) {
      case 'integer':
        return given === '' || /^-?\d{1,9}$/.test(given) ? given : null
      case 'boolean':
        return ['true', '1'].includes(given.toLowerCase()) ? 'true' : ['false', '0', ''].includes(given.toLowerCase()) ? 'false' : null
      case 'glide_date_time':
        return given === '' ? '' : asDisplay ? fromZone(given, who.timeZone) : TIME.test(given) && !Number.isNaN(new Date(`${given.replace(' ', 'T')}Z`).getTime()) ? given : ''
      case 'reference': {
        if (!asDisplay || given === '' || !field.reference) return given.slice(0, 32)
        const target = allRows(field.reference).find(candidate => displayOf(field.reference as string, candidate).toLowerCase() === given.toLowerCase())
        return target?.sys_id ?? ''
      }
      default:
        // A text that is too long is cut, without a word
        return given.slice(0, field.max ?? 255)
    }
  }

  /** The rules of the system, after the fields of a write are in. They can change a field back, and they can refuse the write. */
  function rules(table: string, row: Row, at: string): void {
    if (table === 'incident') {
      row.priority = PRIORITY_OF[row.impact ?? '']?.[row.urgency ?? ''] ?? '5'
      if (row.state === '6' || row.state === '7') {
        const missing = [row.close_code ? null : 'Resolution code', row.close_notes ? null : 'Resolution notes'].filter(name => name !== null)
        if (missing.length > 0) throw new Policy(`Data Policy Exception: The following fields are mandatory: ${missing.join(', ')}`)
        if (!row.resolved_at) row.resolved_at = at
      }
      if (row.state === '7' && !row.closed_at) row.closed_at = at
      row.active = String(row.state !== '7' && row.state !== '8')
    }
    if (table === 'sc_request') row.active = String(!(row.request_state ?? '').startsWith('closed'))
  }

  /** The approval of a request follows from its approvals: one refusal refuses it, and it is approved when all have approved. */
  function settleApprovals(taskId: string, at: string): void {
    const request = (tables.get('sc_request') ?? []).find(row => row.sys_id === taskId)
    if (!request) return
    const states = (tables.get('sysapproval_approver') ?? []).filter(row => row.sysapproval === taskId).map(row => row.state)
    const approval = states.includes('rejected') ? 'rejected' : states.length > 0 && states.every(state => state === 'approved' || state === 'not_required') ? 'approved' : states.length > 0 ? 'requested' : (request.approval as string)
    const requestState = approval === 'rejected' ? 'closed_rejected' : approval === 'approved' ? 'in_process' : 'requested'
    if (request.approval === approval && request.request_state === requestState) return
    Object.assign(request, { approval, request_state: requestState, active: String(approval !== 'rejected'), sys_updated_on: at, sys_updated_by: 'system', sys_mod_count: String(Number(request.sys_mod_count) + 1) })
  }

  /** Puts the fields of a body into a copy of the row. The answer says whether something changed, and holds the notes to add. */
  function write(call: Call, who: Who, table: string, row: Row, body: Record<string, unknown>): { row: Row; changed: boolean; notes: Array<{ element: 'comments' | 'work_notes'; value: string }> } {
    const next = { ...row }
    const notes: Array<{ element: 'comments' | 'work_notes'; value: string }> = []
    const asDisplay = call.query.get('sysparm_input_display_value') === 'true'
    for (const [name, value] of Object.entries(body)) {
      const field = FIELDS.get(table)?.get(name)
      if (!field) {
        remember(call, who, table, 'body', name, `no field ${name}`)
        continue
      }
      if (!mayWriteField(who, table, field)) {
        remember(call, who, table, 'body', name, field.readOnly ? 'the system fills this field' : 'this user may not write this field')
        continue
      }
      const stored = storedOf(who, field, value, asDisplay)
      if (stored === null) {
        remember(call, who, table, 'body', name, 'not a value for this field')
        continue
      }
      if (field.type === 'journal_input') {
        if (stored !== '') notes.push({ element: name as 'comments' | 'work_notes', value: stored })
        continue
      }
      next[name] = stored
    }
    rules(table, next, stamp(call.now))
    const changed = notes.length > 0 || Object.keys(next).some(key => next[key] !== row[key])
    return { row: next, changed, notes }
  }

  function bodyOf(call: Call): { fields: Record<string, unknown> } | { answer: Answer } {
    const body = jsonOf(call.body)
    if (body === undefined) return { answer: failure(400, 'Exception while reading request', 'The body is not JSON') }
    if (body !== null && !isRecord(body)) return { answer: failure(400, 'Exception while reading request', 'The body is a JSON object with the fields of the record') }
    return { fields: body ?? {} }
  }

  function create(call: Call, who: Who, table: string): Answer {
    if (!mayCreate(who, table)) return refused('Insert')
    const body = bodyOf(call)
    if ('answer' in body) return body.answer
    made++
    const at = stamp(call.now)
    const start = fresh(table, sysId(`made:${made}`), at, who.userName)
    if (TABLE_BY_NAME.get(table)?.extends === 'task') start.opened_by = who.sysId
    if (table === 'kb_knowledge') start.author = who.sysId
    let written: ReturnType<typeof write>
    try {
      written = write(call, who, table, start, body.fields)
    } catch (error) {
      if (!(error instanceof Policy)) throw error
      // The number that was taken for it stays taken, as in the real system
      return failure(403, 'Operation Failed', error.message)
    }
    const row = written.row
    // What a requester makes is their own, whatever the body said
    if (!isAgent(who) && table === 'incident') row.caller_id = who.sysId
    if (!isAgent(who) && table === 'sc_request') row.requested_for = who.sysId
    tables.get(table)?.push(row)
    for (const entry of written.notes) note(table, entry.element, row.sys_id as string, entry.value, at, who.userName)
    if (table === 'sysapproval_approver') settleApprovals(row.sysapproval as string, at)
    return { status: 201, headers: { location: `${call.base}/api/now/table/${table}/${row.sys_id}` }, body: { result: record(call, who, table, row, shapeOf(call, who, table)) } }
  }

  function change(call: Call, who: Who, table: string, row: Row): Answer {
    const home = homeOf(table, row)
    if (!mayChange(who, home, row)) return refused('Update')
    const body = bodyOf(call)
    if ('answer' in body) return body.answer
    const at = stamp(call.now)
    let written: ReturnType<typeof write>
    try {
      written = write(call, who, home, row, body.fields)
    } catch (error) {
      if (!(error instanceof Policy)) throw error
      return failure(403, 'Operation Failed', error.message)
    }
    if (written.changed) {
      // The row keeps its place in the table: other parts hold it
      for (const key of Object.keys(row)) delete row[key]
      Object.assign(row, written.row, { sys_updated_on: at, sys_updated_by: who.userName, sys_mod_count: String(Number(written.row.sys_mod_count) + 1) })
      for (const entry of written.notes) note(home, entry.element, row.sys_id as string, entry.value, at, who.userName)
      if (home === 'sysapproval_approver') settleApprovals(row.sysapproval as string, at)
    }
    return { status: 200, body: { result: record(call, who, table, row, shapeOf(call, who, table)) } }
  }

  function remove(who: Who, table: string, row: Row): Answer {
    if (!isAdmin(who) || writesNothing(who) || TABLE_BY_NAME.get(table)?.virtual) return refused('Delete')
    const home = tables.get(homeOf(table, row)) ?? []
    home.splice(home.indexOf(row), 1)
    journal = journal.filter(entry => entry.element_id !== row.sys_id)
    return { status: 204 }
  }

  // ── The files of records ──

  function filesOf(call: Call, who: Who, id: string | undefined, isContent: boolean): Answer {
    const about = (row: Row) => {
      const { sys_id, file_name, table_name, table_sys_id, content_type, size_bytes, hash, sys_created_on, sys_created_by, sys_updated_on, sys_updated_by, sys_mod_count } = row
      return { size_bytes, file_name, sys_mod_count, average_image_color: '', image_width: '', sys_updated_on, sys_tags: '', table_name, sys_id, image_height: '', sys_updated_by, download_link: `${call.base}/api/now/attachment/${sys_id}/file`, content_type, sys_created_on, size_compressed: size_bytes, compressed: 'true', state: 'available', table_sys_id, chunk_size_bytes: '700000', ...(fileRules.saysHash && { hash }), sys_created_by }
    }
    const rows = allRows('sys_attachment')
    if (id === undefined) {
      if (call.method !== 'GET') return failure(405, 'Method not Supported', 'The files take GET. A new one goes to /attachment/file', { allow: 'GET' })
      const query = parseQuery(call.query.get('sysparm_query') ?? '', path => searchable('sys_attachment', path))
      for (const part of query.ignored) remember(call, who, 'sys_attachment', 'sysparm_query', part.part, part.why)
      const found = rows.filter(row => query.alternatives.some(groups => groups.every(group => group.some(condition => holds(row[condition.field] ?? '', condition)))))
      const [first] = query.order
      if (first) found.sort((a, b) => compare(a[first.field] ?? '', b[first.field] ?? '') * (first.down ? -1 : 1))
      const limit = Math.min(Number(call.query.get('sysparm_limit') ?? 1000) || 1000, 1000)
      const offset = Number(call.query.get('sysparm_offset') ?? 0) || 0
      return { status: 200, headers: { 'x-total-count': String(found.length) }, body: { result: found.slice(offset, offset + limit).filter(row => mayRead(who, 'sys_attachment', row)).map(about) } }
    }
    if (id === 'file' && !isContent) {
      if (call.method !== 'POST') return failure(405, 'Method not Supported', 'A new file takes POST', { allow: 'POST' })
      const [table = '', record = '', name = ''] = ['table_name', 'table_sys_id', 'file_name'].map(field => call.query.get(field) ?? '')
      if (table === '' || record === '' || name === '') return failure(400, 'Exception while reading request', 'table_name, table_sys_id and file_name stand in the address')
      const type = call.headers['content-type'] ?? ''
      if (type === '' || /^multipart\//i.test(type)) return failure(415, 'Unsupported Media Type', 'Content-Type names the kind of the file')
      const row = findRow(table, record)
      if (!row || !mayRead(who, table, row)) return NOT_FOUND()
      if (!mayChange(who, table, row)) return refused('Insert')
      if (call.body.length === 0) return failure(400, 'Exception while reading request', 'The body is empty')
      if (call.body.length > fileRules.mostBytes) return failure(413, 'Request Entity Too Large', `A file has at most ${fileRules.mostBytes} bytes`)
      if (fileRules.refusedEndings.some(ending => name.toLowerCase().endsWith(ending))) return failure(403, 'Operation Failed', 'Attachment type is not allowed')
      const file = attach(table, record, name, type, new Uint8Array(call.body), stamp(call.now), who.userName)
      const made = allRows('sys_attachment').find(one => one.sys_id === file.sys_id) as Row
      return { status: 201, headers: { location: `${call.base}/api/now/attachment/${file.sys_id}` }, body: { result: about(made) } }
    }
    const row = rows.find(one => one.sys_id === id)
    if (!row || !mayRead(who, 'sys_attachment', row)) return NOT_FOUND()
    const file = attachments.find(one => one.sys_id === id) as Attachment
    if (isContent) return call.method === 'GET' ? { status: 200, headers: { 'content-type': file.content_type }, body: file.bytes } : failure(405, 'Method not Supported', 'The bytes take GET', { allow: 'GET' })
    if (call.method === 'GET') return { status: 200, body: { result: about(row) } }
    if (call.method !== 'DELETE') return failure(405, 'Method not Supported', 'A file takes GET and DELETE', { allow: 'GET, DELETE' })
    const parent = findRow(file.table_name, file.table_sys_id)
    if (!parent || !mayChange(who, file.table_name, parent)) return refused('Delete')
    attachments = attachments.filter(one => one !== file)
    return { status: 204 }
  }

  function handle(call: Call): Answer {
    if (call.path === DEV_SERVICELY.oauth.authorizePath) return call.method === 'GET' ? authorizePage(call) : failure(405, 'Method not Supported', 'The page takes GET', { allow: 'GET' })
    if (call.path === DEV_SERVICELY.oauth.tokenPath) return call.method === 'POST' ? token(call) : failure(405, 'Method not Supported', 'The token route takes POST', { allow: 'POST' })
    const ofFiles = /^\/api\/now\/(?:v1\/)?attachment(?:\/([^/]+)(\/file)?)?\/?$/.exec(call.path)
    if (ofFiles) {
      const who = signedIn(call)
      return who ? filesOf(call, who, ofFiles[1], ofFiles[2] !== undefined) : NOT_SIGNED_IN()
    }
    const route = /^\/api\/now\/(?:v[12]\/)?table\/([^/]+)(?:\/([^/]+))?\/?$/.exec(call.path)
    if (!route) return failure(404, 'Requested URI does not represent any resource', `${call.path.slice(0, 120)}: Servicely has /api/now/table/{table}, /api/now/table/{table}/{sys_id} and /api/now/attachment`)
    const who = signedIn(call)
    if (!who) return NOT_SIGNED_IN()
    const [, table, id] = route as unknown as [string, string, string | undefined]
    if (!TABLE_BY_NAME.has(table)) return failure(400, `Invalid table ${table.slice(0, 80)}`)
    if (id === undefined) {
      if (call.method === 'GET' || call.method === 'HEAD') return list(call, who, table)
      if (call.method === 'POST') return create(call, who, table)
      return failure(405, 'Method not Supported', `A table takes GET and POST, not ${call.method}`, { allow: 'GET, POST' })
    }
    if (!['GET', 'HEAD', 'PATCH', 'PUT', 'DELETE'].includes(call.method)) return failure(405, 'Method not Supported', `A record takes GET, PATCH, PUT and DELETE, not ${call.method}`, { allow: 'GET, PATCH, PUT, DELETE' })
    const row = allRows(table).find(candidate => candidate.sys_id === id)
    // A record that the user may not read looks as if it were not there
    if (!row || !mayRead(who, table, row)) return NOT_FOUND()
    if (call.method === 'GET' || call.method === 'HEAD') return { status: 200, body: { result: record(call, who, table, row, shapeOf(call, who, table)) } }
    if (call.method === 'DELETE') return remove(who, table, row)
    return change(call, who, table, row)
  }

  return {
    name: 'servicely',
    handle,
    failure: (status, message) => failure(status, message),
    state: () => ({
      users: Object.entries(DEV_SERVICELY.users).map(([userName, user]) => ({ user_name: userName, roles: user.roles, email: user.email })),
      tables: Object.fromEntries([...tables].map(([name, rows]) => [name, rows.map(row => ({ ...row }))])),
      journal: journal.map(entry => ({ ...entry })),
      // by the digest a test compares the two sides
      ...(attachments.length > 0 && { attachments: attachments.map(({ bytes, hash, ...file }) => ({ ...file, size: bytes.length, sha256: hash })) }),
      ignored: ignored.map(entry => ({ ...entry })),
      tokens: accessTokens.size,
    }),
    reset,
    expireTokens() {
      const count = accessTokens.size
      accessTokens.clear()
      return count
    },
    tokensOf,
  }
}
