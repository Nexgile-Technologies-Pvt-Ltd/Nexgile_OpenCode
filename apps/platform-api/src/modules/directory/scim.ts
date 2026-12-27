/**
 * SCIM 2.0 (RFC 7643, RFC 7644) as directories speak it, without the database: what a request asks for, and how an answer looks.
 *
 * Every directory sends its own variant, so the reading is generous where the standard leaves room and strict about the result:
 * - Microsoft Entra ID writes `op` with a capital ("Replace"), switches somebody off with the text `"False"`, takes a member out of a
 *   group with a list in `value` or with `members[value eq "…"]`, puts several attributes into one operation without a `path`, and
 *   filters by `userName`, `externalId` and `displayName`;
 * - Okta reads a person, then replaces them whole (`PUT`), or switches them off with a `PATCH` whose `value` is `{ "active": false }`;
 * - both send attributes that Nexgile has no use for (a job title, a department, a manager). They are left out: not kept, and no error.
 */
import { ApiError } from '../../http/errors.ts'

export const SCIM_CONTENT_TYPE = 'application/scim+json'

const URN = 'urn:ietf:params:scim'
export const SCHEMA_USER = `${URN}:schemas:core:2.0:User`
export const SCHEMA_GROUP = `${URN}:schemas:core:2.0:Group`
const SCHEMA_ERROR = `${URN}:api:messages:2.0:Error`
const SCHEMA_LIST = `${URN}:api:messages:2.0:ListResponse`

/** RFC 7644, 3.12: why a request with status 400 or 409 was refused. */
export type ScimType = 'invalidFilter' | 'uniqueness' | 'mutability' | 'invalidSyntax' | 'invalidPath' | 'invalidValue' | 'tooMany'

/** A refusal with SCIM's own word for the reason; `scimErrorOf` writes every refusal of these routes in SCIM's form. */
const refuse = (message: string, scimType: ScimType) => new ApiError('validation_failed', message, { details: { scimType } })
export const taken = (message: string) => new ApiError('conflict', message, { details: { scimType: 'uniqueness' satisfies ScimType } })

export const SCIM_PATH = /^\/api\/v1\/orgs\/[^/]+\/scim\/v2(?:\/|$)/

/** An error of the platform as a directory reads it: the status as a text, and one sentence that its administrator sees (RFC 7644, 3.12). */
export function scimErrorOf(err: ApiError): Response {
  const details = err.details as { scimType?: ScimType } | ReadonlyArray<{ path: string; message: string }> | undefined
  const issue = Array.isArray(details) ? details[0] : undefined
  const scimType = details && 'scimType' in details ? details.scimType : undefined
  const body = { schemas: [SCHEMA_ERROR], status: String(err.status), ...(scimType ? { scimType } : {}), detail: issue ? `${err.message} ${issue.path}: ${issue.message}` : err.message }
  return new Response(JSON.stringify(body), { status: err.status, headers: { ...err.headers, 'Content-Type': `${SCIM_CONTENT_TYPE}; charset=utf-8` } })
}

// ---- values ----

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The attribute of an object whatever its capitals: SCIM's names do not tell them apart (RFC 7643, 2.1). */
function attribute(of: Json, name: string): unknown {
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(of)) if (key.toLowerCase() === wanted) return value
  return undefined
}

/** Control characters, and those that make a name read differently than it is written, are no part of a name. */
const UNSEEN = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu

/** A text of at most `max` characters; null for none. A longer one is refused by name, so that nobody is stored under half an address. */
function text(value: unknown, name: string, max: number): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw refuse(`${name} must be a text.`, 'invalidValue')
  const clean = value.toWellFormed().replace(UNSEEN, '').trim()
  if (clean.length > max) throw refuse(`${name} is longer than ${max} characters.`, 'invalidValue')
  return clean === '' ? null : clean
}

/** Entra ID sends "True" and "False" as texts unless its tenant address carries a flag. */
function bool(value: unknown, name: string): boolean {
  if (typeof value === 'boolean') return value
  const word = typeof value === 'string' ? value.trim().toLowerCase() : null
  if (word === 'true') return true
  if (word === 'false') return false
  throw refuse(`${name} must be true or false.`, 'invalidValue')
}

export const LONGEST = { userName: 320, email: 320, externalId: 256, name: 200, groupName: 256 } as const

const isAddress = (value: string) => /^[^\s@]+@[^\s@]+$/.test(value)

/** The one address that counts: the primary one, else the one for work, else the first. */
function emailOf(value: unknown): string | null {
  const all = (Array.isArray(value) ? value : [value]).flatMap((e) => {
    if (typeof e === 'string') return [{ value: e, primary: false, work: false }]
    if (!isObject(e)) return []
    const address = attribute(e, 'value')
    const type = attribute(e, 'type')
    return typeof address === 'string' ? [{ value: address, primary: attribute(e, 'primary') === true, work: typeof type === 'string' && type.toLowerCase() === 'work' }] : []
  })
  const one = all.find((e) => e.primary) ?? all.find((e) => e.work) ?? all[0]
  return one ? address(one.value) : null
}

function address(value: unknown): string | null {
  const one = text(value, 'emails', LONGEST.email)
  if (one !== null && !isAddress(one)) throw refuse(`"${one.slice(0, 80)}" is not an email address.`, 'invalidValue')
  return one
}

// ---- people ----

export interface DirectoryPerson {
  externalId: string | null
  userName: string
  email: string | null
  displayName: string | null
  givenName: string | null
  familyName: string | null
  active: boolean
}

/** What a request changes: only the attributes it names. */
export type PersonChanges = Partial<DirectoryPerson>

/** Takes one attribute of a person into `into`; one that Nexgile does not keep is left out. */
function takePerson(into: PersonChanges, name: string, value: unknown): void {
  switch (name.toLowerCase()) {
    case 'username': {
      const userName = text(value, 'userName', LONGEST.userName)
      if (!userName) throw refuse('userName must not be empty.', 'invalidValue')
      into.userName = userName
      return
    }
    case 'externalid':
      into.externalId = text(value, 'externalId', LONGEST.externalId)
      return
    case 'displayname':
      into.displayName = text(value, 'displayName', LONGEST.name)
      return
    case 'active':
      into.active = bool(value, 'active')
      return
    case 'name':
      if (!isObject(value)) return
      for (const [key, part] of Object.entries(value)) takePerson(into, `name.${key}`, part)
      return
    case 'name.givenname':
      into.givenName = text(value, 'name.givenName', LONGEST.name)
      return
    case 'name.familyname':
      into.familyName = text(value, 'name.familyName', LONGEST.name)
      return
    case 'emails':
      into.email = emailOf(value)
      return
  }
}

const withoutSchema = (name: string, schema: string) => (name.toLowerCase().startsWith(`${schema.toLowerCase()}:`) ? name.slice(schema.length + 1) : name)

/** A whole person, as `POST` and `PUT` send them: what is not named is empty, and `active` is true. */
export function readPerson(body: unknown): DirectoryPerson {
  if (!isObject(body)) throw refuse('The body must be a user.', 'invalidSyntax')
  const changes: PersonChanges = {}
  for (const [name, value] of Object.entries(body)) takePerson(changes, withoutSchema(name, SCHEMA_USER), value)
  if (!changes.userName) throw refuse('userName is missing.', 'invalidValue')
  return { externalId: null, email: null, displayName: null, givenName: null, familyName: null, active: true, ...changes, userName: changes.userName }
}

interface Operation {
  op: 'add' | 'replace' | 'remove'
  path: string | null
  value: unknown
}

const OPERATIONS_MAX = 1000

function operationsOf(body: unknown): Operation[] {
  const list = isObject(body) ? attribute(body, 'Operations') : undefined
  if (!Array.isArray(list) || list.length === 0) throw refuse('Operations is missing.', 'invalidSyntax')
  if (list.length > OPERATIONS_MAX) throw refuse(`At most ${OPERATIONS_MAX} operations fit into one request.`, 'tooMany')
  return list.map((entry) => {
    const op = isObject(entry) ? attribute(entry, 'op') : undefined
    const name = typeof op === 'string' ? op.toLowerCase() : ''
    if (name !== 'add' && name !== 'replace' && name !== 'remove') throw refuse('op must be add, replace or remove.', 'invalidSyntax')
    const path = attribute(entry as Json, 'path')
    if (path !== undefined && path !== null && typeof path !== 'string') throw refuse('path must be a text.', 'invalidPath')
    return { op: name, path: path ? path.trim() : null, value: attribute(entry as Json, 'value') }
  })
}

/** `emails[type eq "work"].value`, and `emails[primary eq true]` without the last part. */
const EMAIL_PATH = /^emails(?:\[[^\]]*\])?(\.value)?$/i

export function readPersonPatch(body: unknown): PersonChanges {
  const changes: PersonChanges = {}
  for (const { op, path, value } of operationsOf(body)) {
    if (path === null) {
      if (op === 'remove') throw refuse('A removal needs a path.', 'invalidPath')
      if (!isObject(value)) throw refuse('An operation without a path needs an object as its value.', 'invalidValue')
      for (const [name, one] of Object.entries(value)) takePerson(changes, withoutSchema(name, SCHEMA_USER), one)
      continue
    }
    const name = withoutSchema(path, SCHEMA_USER)
    if (EMAIL_PATH.test(name)) {
      changes.email = op === 'remove' ? null : /\.value$/i.test(name) && typeof value === 'string' ? address(value) : emailOf(value)
      continue
    }
    if (op !== 'remove') {
      takePerson(changes, name, value)
      continue
    }
    if (/^(?:username|active)$/i.test(name)) throw refuse(`${name} cannot be removed.`, 'mutability')
    takePerson(changes, name, name.toLowerCase() === 'name' ? { givenName: null, familyName: null } : null)
  }
  return changes
}

// ---- groups ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isId = (value: string): boolean => UUID.test(value)

/** The ids of people in a list of members. A group inside a group, or an id of somewhere else, is left out: nobody here has it. */
function membersOf(value: unknown): string[] {
  const list = value === null || value === undefined ? [] : Array.isArray(value) ? value : [value]
  const ids = list.flatMap((m) => {
    const id = typeof m === 'string' ? m : isObject(m) ? attribute(m, 'value') : undefined
    if (typeof id !== 'string') throw refuse('A member needs the id of a user as its value.', 'invalidValue')
    return isId(id) ? [id.toLowerCase()] : []
  })
  return [...new Set(ids)]
}

export interface DirectoryGroup {
  externalId: string | null
  displayName: string
  members: string[]
}

export interface GroupChanges {
  externalId?: string | null
  displayName?: string
  /** The members in the order of the operations: `set` replaces them all. */
  members: Array<{ how: 'add' | 'remove' | 'set'; ids: string[] }>
}

function groupName(value: unknown): string {
  const name = text(value, 'displayName', LONGEST.groupName)
  if (!name) throw refuse('displayName must not be empty.', 'invalidValue')
  return name
}

export function readGroup(body: unknown): DirectoryGroup {
  if (!isObject(body)) throw refuse('The body must be a group.', 'invalidSyntax')
  return { externalId: text(attribute(body, 'externalId'), 'externalId', LONGEST.externalId), displayName: groupName(attribute(body, 'displayName')), members: membersOf(attribute(body, 'members')) }
}

const MEMBER_PATH = /^members\s*\[\s*value\s+eq\s+"([^"]*)"\s*\]$/i

export function readGroupPatch(body: unknown): GroupChanges {
  const changes: GroupChanges = { members: [] }
  const take = (op: Operation['op'], name: string, value: unknown) => {
    switch (name.toLowerCase()) {
      case 'displayname':
        if (op === 'remove') throw refuse('displayName cannot be removed.', 'mutability')
        changes.displayName = groupName(value)
        return
      case 'externalid':
        changes.externalId = op === 'remove' ? null : text(value, 'externalId', LONGEST.externalId)
        return
      case 'members':
        if (op === 'remove') changes.members.push(value === undefined || value === null ? { how: 'set', ids: [] } : { how: 'remove', ids: membersOf(value) })
        else changes.members.push({ how: op === 'add' ? 'add' : 'set', ids: membersOf(value) })
        return
    }
  }
  for (const { op, path, value } of operationsOf(body)) {
    if (path === null) {
      if (op === 'remove') throw refuse('A removal needs a path.', 'invalidPath')
      if (!isObject(value)) throw refuse('An operation without a path needs an object as its value.', 'invalidValue')
      for (const [name, one] of Object.entries(value)) take(op, withoutSchema(name, SCHEMA_GROUP), one)
      continue
    }
    const name = withoutSchema(path, SCHEMA_GROUP)
    const one = MEMBER_PATH.exec(name)
    if (one) {
      if (op !== 'remove') throw refuse('A single member can only be removed by a path.', 'invalidPath')
      changes.members.push({ how: 'remove', ids: isId(one[1]!) ? [one[1]!.toLowerCase()] : [] })
    } else take(op, name, value)
  }
  return changes
}

// ---- lists ----

export type FilterName = 'id' | 'externalId' | 'userName' | 'email' | 'displayName' | 'active' | 'member'
export interface Condition {
  name: FilterName
  value: string
}

const FILTERS: Readonly<Record<'User' | 'Group', Readonly<Record<string, FilterName>>>> = {
  User: { id: 'id', externalId: 'externalId', userName: 'userName', emails: 'email', 'emails.value': 'email', displayName: 'displayName', active: 'active' },
  Group: { id: 'id', externalId: 'externalId', displayName: 'displayName', members: 'member', 'members.value': 'member' },
}

/** `name eq "value"`; the value in quotes, or one word without them, as an example of Entra ID's documentation has it. */
const CONDITION = /^\s*([A-Za-z0-9:.$_-]+(?:\[[^\]]*\])?(?:\.[A-Za-z]+)?)\s+eq\s+("(?:[^"\\]|\\.)*"|[^\s"]+)\s*/i

/** The conditions of a filter, which all have to hold. Directories ask with `eq` and `and` only; anything else is refused by name. */
export function readFilter(filter: string | undefined, of: 'User' | 'Group'): Condition[] {
  if (filter === undefined || filter.trim() === '') return []
  const conditions: Condition[] = []
  let rest = filter
  for (;;) {
    const found = CONDITION.exec(rest)
    const name = found && attribute(FILTERS[of], withoutSchema(found[1]!, of === 'User' ? SCHEMA_USER : SCHEMA_GROUP).replace(/\[[^\]]*\]/, ''))
    if (!found || !name) throw refuse(`This filter is not supported. Use: ${Object.keys(FILTERS[of]).join(', ')}, each with eq, joined with and.`, 'invalidFilter')
    conditions.push({ name: name as FilterName, value: unquoted(found[2]!) })
    rest = rest.slice(found[0].length)
    if (rest === '') return conditions
    const and = /^and\s+/i.exec(rest)
    if (!and || conditions.length >= 5) throw refuse('Conditions of a filter are joined with and, five at most.', 'invalidFilter')
    rest = rest.slice(and[0].length)
  }
}

function unquoted(value: string): string {
  if (!value.startsWith('"')) return value
  try {
    return String(JSON.parse(value))
  } catch {
    throw refuse('A value of the filter is not a text.', 'invalidFilter')
  }
}

export const PAGE_MAX = 200
const PAGE_DEFAULT = 100

/** `startIndex` counts from 1; a number below that is 1, and a `count` below 0 is 0 (RFC 7644, 3.4.2.4). */
export function readPage(query: { startIndex?: string | undefined; count?: string | undefined }): { startIndex: number; count: number } {
  const number = (value: string | undefined, name: string, otherwise: number) => {
    if (value === undefined || value === '') return otherwise
    if (!/^-?\d{1,9}$/.test(value)) throw refuse(`${name} must be a whole number.`, 'invalidValue')
    return Number(value)
  }
  return { startIndex: Math.max(1, number(query.startIndex, 'startIndex', 1)), count: Math.min(PAGE_MAX, Math.max(0, number(query.count, 'count', PAGE_DEFAULT))) }
}

/** Whether the caller wants the members of groups: they are left out with `excludedAttributes=members`, or by asking for other attributes only. */
export function wantsMembers(query: { attributes?: string | undefined; excludedAttributes?: string | undefined }): boolean {
  const names = (value: string) => value.split(',').map((n) => withoutSchema(n.trim(), SCHEMA_GROUP).toLowerCase().replace(/\..*$/, ''))
  if (query.excludedAttributes && names(query.excludedAttributes).includes('members')) return false
  return !query.attributes || names(query.attributes).includes('members')
}

export const listBody = <T>(resources: readonly T[], totalResults: number, startIndex: number) => ({ schemas: [SCHEMA_LIST], totalResults, startIndex, itemsPerPage: resources.length, Resources: resources })

// ---- answers ----

export interface StoredPerson extends DirectoryPerson {
  id: string
  createdAt: Date
  updatedAt: Date
}

const metaOf = (resourceType: 'User' | 'Group', path: string, base: string, of: { id: string; createdAt: Date; updatedAt: Date }) => ({
  resourceType,
  created: of.createdAt.toISOString(),
  lastModified: of.updatedAt.toISOString(),
  location: `${base}/${path}/${of.id}`,
})

/** A person as they were sent; what is empty is left out ("don't send null values"). */
export function userBody(p: StoredPerson, base: string) {
  const formatted = [p.givenName, p.familyName].filter(Boolean).join(' ')
  return {
    schemas: [SCHEMA_USER],
    id: p.id,
    ...(p.externalId ? { externalId: p.externalId } : {}),
    userName: p.userName,
    ...(formatted ? { name: { formatted, ...(p.givenName ? { givenName: p.givenName } : {}), ...(p.familyName ? { familyName: p.familyName } : {}) } } : {}),
    ...(p.displayName ? { displayName: p.displayName } : {}),
    ...(p.email ? { emails: [{ value: p.email, type: 'work', primary: true }] } : {}),
    active: p.active,
    meta: metaOf('User', 'Users', base, p),
  }
}

export interface StoredGroup {
  id: string
  externalId: string | null
  displayName: string
  createdAt: Date
  updatedAt: Date
}

export function groupBody(g: StoredGroup, base: string, members: ReadonlyArray<{ id: string; name: string }> | null) {
  return {
    schemas: [SCHEMA_GROUP],
    id: g.id,
    ...(g.externalId ? { externalId: g.externalId } : {}),
    displayName: g.displayName,
    ...(members ? { members: members.map((m) => ({ value: m.id, display: m.name, type: 'User', $ref: `${base}/Users/${m.id}` })) } : {}),
    meta: metaOf('Group', 'Groups', base, g),
  }
}

/** What this service can do (RFC 7643, 5): changes by `PATCH` and filters; no bulk requests, sorting, passwords or versions. */
export function serviceProviderConfig(base: string) {
  return {
    schemas: [`${URN}:schemas:core:2.0:ServiceProviderConfig`],
    patch: { supported: true },
    bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
    filter: { supported: true, maxResults: PAGE_MAX },
    changePassword: { supported: false },
    sort: { supported: false },
    etag: { supported: false },
    authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer token', description: 'The token that an owner makes under Settings, Single sign-on.', primary: true }],
    meta: { resourceType: 'ServiceProviderConfig', location: `${base}/ServiceProviderConfig` },
  }
}

export function resourceTypes(base: string) {
  const type = (id: 'User' | 'Group', schema: string) => ({
    schemas: [`${URN}:schemas:core:2.0:ResourceType`],
    id,
    name: id,
    endpoint: `/${id}s`,
    schema,
    meta: { resourceType: 'ResourceType', location: `${base}/ResourceTypes/${id}` },
  })
  return listBody([type('User', SCHEMA_USER), type('Group', SCHEMA_GROUP)], 2, 1)
}

const field = (name: string, o: { type?: string; description: string; required?: true; multiValued?: true; caseExact?: true; readOnly?: true; server?: true; subAttributes?: unknown[] }) => ({
  name,
  type: o.type ?? 'string',
  multiValued: o.multiValued ?? false,
  description: o.description,
  required: o.required ?? false,
  ...(o.type && o.type !== 'string' && o.type !== 'reference' ? {} : { caseExact: o.caseExact ?? false }),
  mutability: o.readOnly ? 'readOnly' : 'readWrite',
  returned: 'default',
  ...(o.type === 'boolean' || o.type === 'complex' ? {} : { uniqueness: o.server ? 'server' : 'none' }),
  ...(o.subAttributes ? { subAttributes: o.subAttributes } : {}),
})

/** The attributes Nexgile keeps, and no others: a directory that reads them can offer only these for its mapping. */
export function schemas(base: string) {
  const schema = (id: string, name: 'User' | 'Group', description: string, attributes: unknown[]) => ({
    schemas: [`${URN}:schemas:core:2.0:Schema`],
    id,
    name,
    description,
    attributes,
    meta: { resourceType: 'Schema', location: `${base}/Schemas/${id}` },
  })
  return listBody(
    [
      schema(SCHEMA_USER, 'User', 'A person of the directory', [
        field('externalId', { description: "The directory's own id of the person.", caseExact: true }),
        field('userName', { description: 'The name the person signs in with at the directory, usually an email address.', required: true, server: true }),
        field('name', {
          type: 'complex',
          description: "The person's name.",
          subAttributes: [field('formatted', { description: 'First and last name.', readOnly: true }), field('givenName', { description: 'First name.' }), field('familyName', { description: 'Last name.' })],
        }),
        field('displayName', { description: 'The name shown for the person.' }),
        field('emails', {
          type: 'complex',
          multiValued: true,
          description: 'The email address of the person. One is kept: the primary one, else the one for work.',
          subAttributes: [field('value', { description: 'The address.' }), field('type', { description: 'Always work.' }), field('primary', { type: 'boolean', description: 'Always true.' })],
        }),
        field('active', { type: 'boolean', description: 'False takes the person out of the organisation.' }),
      ]),
      schema(SCHEMA_GROUP, 'Group', 'A group of the directory', [
        field('externalId', { description: "The directory's own id of the group.", caseExact: true }),
        field('displayName', { description: 'The name of the group.', required: true, server: true }),
        field('members', {
          type: 'complex',
          multiValued: true,
          description: 'The people in the group.',
          subAttributes: [field('value', { description: 'The id of the user.' }), field('display', { description: 'The name of the user.', readOnly: true })],
        }),
      ]),
    ],
    2,
    1,
  )
}
