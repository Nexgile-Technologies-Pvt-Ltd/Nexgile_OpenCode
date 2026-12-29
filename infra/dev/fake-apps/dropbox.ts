/**
 * A made-up Dropbox (CNX-9, #2017): the files of one company with a team space, who may open them, links, and what was deleted.
 *
 * Each person has a folder of their own. In a team space it lies beside the folders of the whole team, and an app sees those only when it asks from
 * the root of the team (`Dropbox-API-Path-Root`). So one file has another path for each person and for each root, and only its id stays.
 *
 * Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { createHash, randomBytes } from 'node:crypto'
import { BadCommand, idOf, isRecord, jsonOf, mediaType, numberOf, onlyFields, PEOPLE, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person } from './core.ts'
import { cursorOf, deskToken, DeskSignIn, fromCursor, inSeconds, maybeText, plainText } from './desk.ts'

export const DEV_DROPBOX = { clientId: 'made-up-dropbox-key', clientSecret: 'made-up-dropbox-secret' } as const
export const dropboxToken = (person: string): string => deskToken('dropbox', person)

const DOCS = 'https://docs.dropboxapi.com/dropbox-api'
const [REFERENCE, FORMATS, ERRORS] = [`${DOCS}/api-reference/user-endpoints`, `${DOCS}/docs/technical-reference/request-response-formats`, `${DOCS}/docs/error-handling`]
const [API, CONTENT, SITE] = ['api.dropboxapi.com', 'content.dropboxapi.com', 'www.dropbox.com']
const SCOPES = ['account_info.read', 'files.metadata.read', 'files.content.read', 'files.content.write', 'sharing.read', 'sharing.write'] as const
type Scope = (typeof SCOPES)[number]
const MB = 1024 * 1024
const DAY = 86_400_000

interface User { id: string; person: Person; email: string; home: Item; space: string }
interface Version { rev: string; id: string; bytes: Uint8Array; hash: string; at: number; by: User; clientAt: number }
type Level = 'owner' | 'editor' | 'viewer'
/** `user` null: somebody was invited who has no account, or a group of the team. */
interface Member { user: User | null; invited: string; group: string | null; level: Level }
interface Item {
  id: string
  type: 'file' | 'folder'
  name: string
  parent: Item | null
  versions: Version[]
  /** Null: this folder is not shared by itself. */
  shared: { id: string; members: Member[]; isTeams: boolean } | null
  /** Who was given this one file. */
  members: Member[]
  /** Such as `md` and `html`: it is no file, and leaves Dropbox only in one of these forms. */
  exports: readonly string[] | null
  lockedBy: User | null
}
interface Link { url: string; item: Item; by: User; audience: Audience; access: string; hasPassword: boolean }
const AUDIENCES = ['public', 'team', 'no_one', 'members'] as const
type Audience = (typeof AUDIENCES)[number]
/** What was deleted at a path, with what it was. */
interface Gone { path: string; name: string; at: number; versions: Version[] }

/** A union, as the reference writes it: `["path", ["not_found"]]` is `{ ".tag": "path", "path": { ".tag": "not_found" } }`. */
class No extends Error {
  constructor(readonly tags: readonly string[], readonly status = 409, readonly error?: unknown, readonly headers: Record<string, string> = {}) {
    super(tags.join('/'))
  }
}
/** What is wrong with the form of a request comes as a line of text and no JSON. */
class BadRequest extends Error {}

const unionOf = ([tag, ...rest]: readonly string[]): Record<string, unknown> => ({ '.tag': tag!, ...(rest.length > 0 && { [tag!]: unionOf(rest) }) })
/** "A hash of the file content": SHA-256 over the SHA-256 of each 4 MB. */
export function contentHash(bytes: Uint8Array): string {
  const all = createHash('sha256')
  for (let at = 0; at < bytes.byteLength; at += 4 * MB) all.update(createHash('sha256').update(bytes.subarray(at, at + 4 * MB)).digest())
  return all.digest('hex')
}
/** Such as `/Invoices (1).pdf` */
const renamed = (name: string, count: number | string): string => {
  const [, stem = name, ending = ''] = /^(.+?)(\.[^.]+)?$/.exec(name) ?? []
  return `${stem} (${count})${ending}`
}
/** "the character 0x7F and all non-ASCII characters" are escaped in a header. */
const inHeader = (value: unknown): string => JSON.stringify(value).replace(/[\u007f-\uffff]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)
const RANK: Readonly<Record<Level, number>> = { viewer: 1, editor: 2, owner: 3 }

type Shape = Readonly<Record<string, 'text' | 'yes' | 'number' | 'any' | 'text?' | 'yes?' | 'number?' | 'any?'>>

export function createDropbox({ now, limits, at }: Around): AppService {
  const signIn = new DeskSignIn(now, {
    system: 'dropbox', title: 'Dropbox', clientId: DEV_DROPBOX.clientId, clientSecret: DEV_DROPBOX.clientSecret, scopes: SCOPES, between: ' ', lasts: 14_400, replacesRefresh: false, itself: null,
    more: ({ person }) => ({ uid: String(numberOf(`dropbox/${person!.key}`)), account_id: accountId(person!), team_id: idOf('dbtid:', 'dropbox/acme', 32) }),
  })
  /** The codes of those who agreed to an access that goes on without them. */
  let offline = new Set<string>()
  const accountId = (person: Person): string => idOf('dbid:', `dropbox/${person.key}`, 32)
  let items: Item[] = []
  let users: User[] = []
  let links: Link[] = []
  let gone: Gone[] = []
  let mails: Array<{ to: string; about: string; may: string }> = []
  let jobs = new Map<string, { left: number; answer: unknown }>()
  let hidden = new Set<Item>()
  let [count, isFull, isSlow, isBehind, busy] = [0, false, false, false, 0]
  /** What the administrators of the team let nobody do. */
  let forbidden: Array<'outside' | 'team_links'> = []
  const SPACE = String(numberOf('dropbox/space/acme'))

  const byEmail = (email: string): User | null => users.find((one) => one.email === email.toLowerCase()) ?? null
  const userOf = (person: Person): User => byEmail(person.email)!
  const nextId = (): string => idOf('id:', `dropbox/made/${++count}`, 22)
  /** "A unique identifier for the current revision": hexadecimal digits. */
  const nextRev = (): string => `01${(0x5f0000000 + ++count * 7919).toString(16).padStart(10, '0')}00000002`
  const versionOf = (item: string, bytes: Uint8Array, by: User, clientAt = now().getTime()): Version => ({ rev: nextRev(), id: item, bytes, hash: contentHash(bytes), at: now().getTime(), by, clientAt })
  function make(type: Item['type'], name: string, parent: Item | null, by?: User, bytes?: Uint8Array, id = nextId()): Item {
    const item: Item = { id, type, name, parent, versions: [], shared: null, members: [], exports: null, lockedBy: null }
    if (type === 'file') item.versions.push(versionOf(id, bytes ?? new Uint8Array(), by!))
    items.push(item)
    if (isBehind) hidden.add(item)
    return item
  }
  const sharedAs = (item: Item): NonNullable<Item['shared']> => {
    const owner = ownerOf(item)
    return (item.shared ??= { id: String(numberOf(`dropbox/shared/${item.id}`)), members: owner ? [{ ...memberOf(owner), level: 'owner' }] : [], isTeams: false })
  }
  const memberOf = (user: User): Omit<Member, 'level'> => ({ user, invited: user.email, group: null })

  function reset(): void {
    signIn.reset()
    ;[items, users, links, gone, mails, jobs, hidden, offline, count, isFull, isSlow, isBehind, busy, forbidden] = [[], [], [], [], [], new Map(), new Set(), new Set(), 0, false, false, false, 0, []]
    const seedId = (of: string): string => idOf('id:', `dropbox/${of}`, 22)
    for (const person of PEOPLE) {
      const home = make('folder', person.name, null, undefined, undefined, seedId(`home/${person.key}`))
      users.push({ id: accountId(person), person, email: person.email, home, space: person.email.endsWith('@acme.test') ? SPACE : String(numberOf(`dropbox/home/${person.key}`)) })
    }
    const [olivia, mia, eddie] = ['olivia', 'mia', 'eddie'].map((key) => userOf(personOf(key))) as [User, User, User]
    const seed = (type: Item['type'], name: string, parent: Item, by: User, text?: string): Item => make(type, name, parent, by, text === undefined ? undefined : Buffer.from(text), seedId(`${parent.name}/${name}`))
    // the folder of the whole team lies beside those of its people
    const finance = make('folder', 'Finance', null, undefined, undefined, seedId('Finance'))
    finance.shared = { id: String(numberOf('dropbox/shared/finance')), isTeams: true, members: [{ user: null, invited: '', group: 'Everyone at Acme', level: 'editor' }] }
    const invoices = seed('folder', 'Invoices', finance, olivia)
    const year = seed('folder', '2026', invoices, olivia)
    seed('file', '4711.pdf', year, olivia, '%PDF-1.7 Invoice 4711 of Kunde GmbH, 240.00 EUR')
    seed('file', '4712.pdf', year, mia, '%PDF-1.7 Invoice 4712 of Northwind, 80.00 EUR')
    seed('file', 'How we file invoices.txt', invoices, olivia, 'One folder for each year. The number of the invoice is the name of the file.')
    const contracts = seed('folder', 'Contracts', mia.home, mia)
    const contract = seed('file', 'Kunde GmbH.txt', contracts, mia, 'Repairs within 24 hours')
    sharedAs(contracts).members.push({ ...memberOf(eddie), level: 'viewer' })
    links.push({ url: `https://${SITE}/scl/fi/madeupcontract/Kunde-GmbH.txt?rlkey=madeup1&dl=0`, item: contract, by: mia, audience: 'team', access: 'viewer', hasPassword: false })
    seed('file', 'Notes.txt', mia.home, mia, 'Call Kim about the contract')
    seed('file', 'Meeting.paper', mia.home, mia, '# Meeting\n\nKim wants the contract by Friday.').exports = ['markdown', 'html']
    seed('folder', 'Salaries', olivia.home, olivia)
  }

  // ── Who may what, and where it lies for whom ────────────────────────────────────────

  const above = (item: Item): Item[] => (item.parent ? [...above(item.parent), item.parent] : [])
  const wayOf = (item: Item): Item[] => [...above(item), item]
  const ownerOf = (item: Item): User | null => users.find(({ home }) => home === wayOf(item)[0]) ?? null
  const isOf = (member: Member, user: User): boolean => member.user === user || (member.group !== null && user.space === SPACE)
  function levelOf(item: Item, user: User): Level | null {
    if (ownerOf(item) === user) return 'owner'
    const all = [...item.members, ...wayOf(item).flatMap(({ shared }) => shared?.members ?? [])].filter((one) => isOf(one, user)).map(({ level }) => level)
    return all.sort((one, other) => RANK[other] - RANK[one])[0] ?? null
  }
  const mayWrite = (item: Item, user: User): boolean => RANK[levelOf(item, user) ?? 'viewer'] > 1
  /** The folder in which it stands for this person: the one in which it lies, or their own when somebody has shared it with them. */
  function placeOf(item: Item, user: User): Item | null {
    if (item.parent && levelOf(item.parent, user) !== null) return item.parent
    return item.shared?.members.some((one) => isOf(one, user)) ? user.home : null
  }
  /** From the root of the team, or from the folder of the person. Null: it has no path for them, only an id. */
  function namesOf(item: Item, user: User, fromTeam: boolean): string[] | null {
    if (item === user.home) return fromTeam ? [item.name] : []
    if (item.shared?.isTeams) return fromTeam && levelOf(item, user) ? [item.name] : null
    const place = placeOf(item, user)
    const names = place && namesOf(place, user, fromTeam)
    return names && [...names, item.name]
  }
  const pathOf = (item: Item, user: User, fromTeam: boolean): string | null => {
    const names = namesOf(item, user, fromTeam)
    return names && `/${names.join('/')}`
  }
  /** `null` in place of a folder: the root of the team, in which only the folders of the person and of the team stand. */
  const inside = (folder: Item | null, user: User): Item[] => items.filter((one) => (folder === null ? one === user.home || (one.shared?.isTeams === true && levelOf(one, user) !== null) : one.parent !== null && placeOf(one, user) === folder))
  const sameName = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase()

  const lookup = (user: User, fromTeam: boolean) => {
    /** `lost`: how far the path went, when it leads nowhere. */
    function follow(path: string, start: Item | null): { item: Item | null; lost: string[] } {
      let item = start
      const names = path.split('/').filter((one) => one !== '')
      for (const [index, name] of names.entries()) {
        const next = item?.type === 'file' ? undefined : inside(item, user).find((one) => sameName(one.name, name))
        if (!next) return { item, lost: names.slice(index) }
        item = next
      }
      return { item, lost: [] }
    }
    const root = fromTeam ? null : user.home
    return {
      at: (path: string) => {
        if (!path.startsWith('id:')) return follow(path, root)
        const [id, ...rest] = path.split('/')
        const item = items.find((one) => one.id === id && levelOf(one, user) !== null)
        return item ? follow(rest.join('/'), item) : { item: null, lost: [path] }
      },
      root,
    }
  }

  // ── How it looks ────────────────────────────────────────────────────────────────────

  function shown(item: Item, user: User, fromTeam: boolean, { tag = true, members = false, version = item.versions.at(-1) }: { tag?: boolean; members?: boolean; version?: Version } = {}): Record<string, unknown> {
    const path = pathOf(item, user, fromTeam)
    const way = wayOf(item)
    const [own, parent] = [item.shared, [...way.slice(0, -1)].reverse().find(({ shared }) => shared !== null)?.shared ?? null]
    const isTeams = user.space === SPACE && fromTeam
    // everything in the space of a team lies in what Dropbox calls a shared folder
    const holder = parent?.id ?? (isTeams && item.parent !== null ? user.space : null)
    return {
      ...(tag && { '.tag': item.type }), name: item.name, ...(path !== null && { path_lower: path.toLowerCase(), path_display: path }), id: item.id,
      ...(version
        ? {
            client_modified: inSeconds(new Date(version.clientAt)), server_modified: inSeconds(new Date(version.at)), rev: version.rev, size: version.bytes.byteLength, ...(holder !== null && { sharing_info: { read_only: !mayWrite(item, user), parent_shared_folder_id: holder, modified_by: version.by.id } }),
            is_downloadable: item.exports === null, ...(item.exports !== null && { export_info: { export_as: item.exports[0], export_options: item.exports } }), ...(members && { has_explicit_shared_members: item.members.length > 0 }), content_hash: version.hash, ...(item.lockedBy && { file_lock_info: { is_lockholder: item.lockedBy === user, lockholder_name: item.lockedBy.person.name, created: inSeconds(now()) } }),
          }
        : (own !== null || holder !== null) && { sharing_info: { read_only: !mayWrite(item, user), ...(holder !== null && { parent_shared_folder_id: holder }), ...(own && { shared_folder_id: own.id }), traverse_only: false, no_access: false } }),
    }
  }
  const userShown = (user: User, viewer: User) => ({ account_id: user.id, email: user.email, display_name: user.person.name, same_team: user.space === viewer.space, ...(user.space === viewer.space && user.space === SPACE && { team_member_id: idOf('dbmid:', `dropbox/${user.person.key}`, 32) }) })
  function membersShown(all: ReadonlyArray<Member & { isInherited: boolean }>, viewer: User): Record<string, unknown[]> {
    const about = ({ level, isInherited }: Member & { isInherited: boolean }) => ({ access_type: { '.tag': level }, permissions: [], is_inherited: isInherited })
    return {
      users: all.filter(({ user }) => user).map((one) => ({ ...about(one), user: userShown(one.user!, viewer) })),
      groups: all.filter(({ group }) => group !== null).map((one) => ({ ...about(one), group: { group_name: one.group!, group_id: idOf('g:', `dropbox/${one.group}`, 32), member_count: users.filter(({ space }) => space === SPACE).length, group_management_type: { '.tag': 'system_managed' }, group_type: { '.tag': 'team' }, is_member: isOf(one, viewer), is_owner: false, same_team: viewer.space === SPACE } })),
      invitees: all.filter(({ user, group }) => !user && group === null).map((one) => ({ ...about(one), invitee: { '.tag': 'email', email: one.invited } })),
    }
  }
  const reachOf = ({ audience }: Link): Audience => (audience === 'team' && forbidden.includes('team_links') ? 'no_one' : audience)
  const VISIBLE: Readonly<Record<Audience, string>> = { public: 'public', team: 'team_only', no_one: 'no_one', members: 'shared_folder_only' }
  function linkShown(link: Link, user: User, fromTeam: boolean): Record<string, unknown> {
    const { name, path_lower, id, client_modified, server_modified, rev, size } = shown(link.item, user, fromTeam)
    return {
      '.tag': link.item.type, url: link.url, id, name, ...(path_lower !== undefined && { path_lower }), ...(link.item.type === 'file' && { client_modified, server_modified, rev, size }),
      link_permissions: {
        resolved_visibility: { '.tag': link.hasPassword ? 'password' : VISIBLE[reachOf(link)] }, requested_visibility: { '.tag': link.hasPassword ? 'password' : link.audience === 'team' ? 'team_only' : 'public' }, can_revoke: link.by === user, effective_audience: { '.tag': reachOf(link) },
        link_access_level: { '.tag': link.access }, visibility_policies: [], can_set_expiry: true, can_remove_expiry: true, allow_download: true, can_allow_download: true, can_disallow_download: true, allow_comments: true, team_restricts_comments: false, require_password: link.hasPassword,
      },
    }
  }
  function folderShown(item: Item, user: User, fromTeam: boolean): Record<string, unknown> {
    const path = pathOf(item, user, fromTeam)
    return {
      access_type: { '.tag': levelOf(item, user) ?? 'viewer' }, is_inside_team_folder: false, is_team_folder: item.shared!.isTeams, ...(path !== null && { path_lower: path.toLowerCase(), path_display: path }), name: item.name, policy: { acl_update_policy: { '.tag': 'editors' }, shared_link_policy: { '.tag': 'anyone' }, member_policy: { '.tag': 'anyone' }, resolved_member_policy: { '.tag': forbidden.includes('outside') ? 'team' : 'anyone' } },
      preview_url: `https://${SITE}/scl/fo/${item.shared!.id}`, shared_folder_id: item.shared!.id, time_invited: inSeconds(now()), access_inheritance: { '.tag': 'inherit' }, permissions: [], folder_id: item.id,
    }
  }

  // ── The requests ────────────────────────────────────────────────────────────────────

  /** One route takes these fields and no others: "clients should avoid passing undocumented parameters". Not documented as a refusal of all of them: the stricter way. */
  function fieldsOf(route: string, given: unknown, shape: Shape, where = ''): Record<string, unknown> {
    const wrong = (why: string) => new BadRequest(`Error in call to API function "${route}": request body: ${where}${why}`)
    if (!isRecord(given)) throw wrong('expected object, got null')
    for (const name of Object.keys(given)) if (!Object.hasOwn(shape, name) && name !== '.tag') throw wrong(`unknown field '${name.slice(0, 40)}'`)
    for (const [name, kind] of Object.entries(shape)) {
      const value = given[name]
      if (value === undefined || value === null) {
        if (!kind.endsWith('?')) throw wrong(`missing required field '${name}'`)
        continue
      }
      const wanted = kind.replace('?', '')
      if (wanted === 'text' ? typeof value !== 'string' : wanted === 'yes' ? typeof value !== 'boolean' : wanted === 'number' ? !Number.isInteger(value) || (value as number) < 0 : false) throw wrong(`${name}: expected ${wanted === 'text' ? 'string' : wanted === 'yes' ? 'boolean' : 'integer'}, got ${JSON.stringify(value).slice(0, 40)}`)
    }
    return given
  }
  /** `"add"` or `{ ".tag": "add" }`. A member with something in it only in the long form. */
  function tagOf(route: string, name: string, value: unknown, all: readonly string[], usual: string): string {
    const tag = value === undefined || value === null ? usual : typeof value === 'string' ? value : isRecord(value) ? value['.tag'] : undefined
    if (typeof tag !== 'string' || !all.includes(tag)) throw new BadRequest(`Error in call to API function "${route}": request body: ${name}: invalid tag ${JSON.stringify(tag ?? null).slice(0, 40)}`)
    return tag
  }
  type PathKind = 'read' | 'write' | 'write or id' | 'root too'
  const PATHS: Readonly<Record<PathKind, RegExp>> = { read: /^(\/[^]*|id:.+|rev:[0-9a-f]{9,}|ns:\d+(\/[^]*)?)$/, write: /^(\/[^]*|ns:\d+(\/[^]*)?)$/, 'write or id': /^(\/[^]*|id:.+|ns:\d+(\/[^]*)?)$/, 'root too': /^((\/[^]*)?|id:.+|ns:\d+(\/[^]*)?)$/ }
  function pathIn(route: string, path: unknown, kind: PathKind, tag = 'path'): string {
    const wrong = path === '/' ? 'Specify the root folder as an empty string rather than as "/".' : path === '' && kind !== 'root too' ? 'The root folder is unsupported.' : typeof path !== 'string' || !PATHS[kind].test(path) ? `'${String(path).slice(0, 60)}' did not match pattern` : null
    if (typeof path !== 'string' || wrong !== null) throw new BadRequest(`Error in call to API function "${route}": request body: path: ${wrong}`)
    // "Paths may not end with a slash or whitespace"
    if (/[\s/]$/.test(path) || path.includes('//') || path.split('/').some((one) => one === '.' || one === '..' || one.length > 255)) throw new No([tag, 'malformed_path'])
    return path
  }

  interface Asked { route: string; arg: unknown; user: User; fromTeam: boolean; call: AppCall; needs(scope: Scope): void }
  function answer(call: AppCall): Answer {
    const route = /^\/2\/([a-z_0-9/]+)$/.exec(call.path)?.[1] ?? ''
    const isContent = ['files/upload', 'files/download', 'files/export'].includes(route)
    if (!Object.hasOwn(ROUTES, route) || (call.host === CONTENT) !== isContent) return { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: 'Unknown API function' }
    // "These endpoints also support HTTP GET", and only those that give a file
    if (call.method !== 'POST' && !(call.method === 'GET' && (route === 'files/download' || route === 'files/export'))) return { status: 405, headers: { allow: 'POST' }, body: 'Method Not Allowed' }
    const found = signIn.who(call)
    if (found === 'missing') throw new BadRequest(`Error in call to API function "${route}": Must provide HTTP header "Authorization" or URL parameter "authorization".`)
    if (typeof found === 'string') throw new No([found === 'expired' ? 'expired_access_token' : 'invalid_access_token'], 401)
    const user = userOf(found.person)
    const wait = limits.take(`dropbox/${user.id}`, 600, 10)
    if (wait !== null) throw limited(wait)
    const needs = (scope: Scope): void => {
      if (!found.scopes.includes(scope)) throw new No(['missing_scope'], 401, { '.tag': 'missing_scope', required_scope: scope })
    }
    const type = mediaType(call.headers)
    let arg: unknown
    if (isContent) {
      const text = call.headers['dropbox-api-arg'] ?? call.query.get('arg')
      if (text === undefined || text === null) throw new BadRequest(`Error in call to API function "${route}": Must provide HTTP header "Dropbox-API-Arg" or URL parameter "arg".`)
      arg = /^[\x20-\x7e]*$/.test(text) || call.headers['dropbox-api-arg'] === undefined ? jsonOf(Buffer.from(text)) : undefined
      if (arg === undefined) throw new BadRequest(`Error in call to API function "${route}": HTTP header "Dropbox-API-Arg": could not decode input as JSON`)
      if (route === 'files/upload' && type !== 'application/octet-stream') throw new BadRequest(`Error in call to API function "${route}": Bad HTTP "Content-Type" header: "${type}". Expecting one of "application/octet-stream", "text/plain; charset=dropbox-cors-hack".`)
      if (route !== 'files/upload' && type !== '' && !['application/octet-stream', 'text/plain'].includes(type)) throw new BadRequest(`Error in call to API function "${route}": Bad HTTP "Content-Type" header: "${type}".`)
    } else {
      const isEmpty = call.body.byteLength === 0
      if (type !== 'application/json' && !(isEmpty && type === '')) throw new BadRequest(`Error in call to API function "${route}": Bad HTTP "Content-Type" header: "${type}". Expecting one of "application/json", "application/json; charset=utf-8", "text/plain; charset=dropbox-cors-hack".`)
      arg = isEmpty && type === '' ? null : jsonOf(call.body)
      if (arg === undefined) throw new BadRequest(`Error in call to API function "${route}": request body: could not decode input as JSON`)
    }
    return ROUTES[route]!({ route, arg, user, fromTeam: rootOf(call, user), call, needs })
  }
  /** Whether the paths begin at the root of the team: https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/path-root-header-modes */
  function rootOf(call: AppCall, user: User): boolean {
    const text = call.headers['dropbox-api-path-root']
    if (text === undefined) return false
    const root = jsonOf(Buffer.from(text))
    if (!isRecord(root)) throw new BadRequest('Error in call to API: HTTP header "Dropbox-API-Path-Root": could not decode input as JSON')
    const wrong = () => new No(['invalid_root'], 422, { '.tag': 'invalid_root', invalid_root: { '.tag': user.space === SPACE ? 'team' : 'user', root_namespace_id: user.space, home_namespace_id: homeOf(user), ...(user.space === SPACE && { home_path: `/${user.home.name}` }) } })
    switch (root['.tag']) {
      case 'home': return false
      case 'root':
        if (root.root !== user.space) throw wrong()
        return user.space === SPACE
      case 'namespace_id':
        if (root.namespace_id !== user.space && root.namespace_id !== homeOf(user)) throw new No(['no_permission'], 422)
        return root.namespace_id === SPACE
      default: throw new BadRequest('Error in call to API: HTTP header "Dropbox-API-Path-Root": invalid tag')
    }
  }
  const homeOf = (user: User): string => (user.space === SPACE ? String(numberOf(`dropbox/home/${user.person.key}`)) : user.space)

  /** What is there, or why not. `tag`: what the union of this route calls it. */
  function itemAt({ route, user, fromTeam }: Asked, path: unknown, { kind = 'read', tag = 'path' }: { kind?: PathKind; tag?: string } = {}): Item {
    const wanted = pathIn(route, path, kind, tag)
    if (wanted.startsWith('rev:')) {
      const one = items.find((each) => each.versions.some(({ rev }) => `rev:${rev}` === wanted) && levelOf(each, user) !== null)
      if (!one) throw new No([tag, 'not_found'])
      return one
    }
    const { item, lost } = lookup(user, fromTeam).at(wanted)
    if (lost.length > 0 || item === null) throw new No([tag, 'not_found'])
    return item
  }
  /** Where something new goes: "If the parent folders do not exist, they are made too". */
  function placeFor(asked: Asked, path: string): { parent: Item; missing: string[]; name: string; there: Item | null } {
    const { user, fromTeam } = asked
    const { item, lost } = lookup(user, fromTeam).at(path)
    if (lost.length === 0) return { parent: item!, missing: [], name: item!.name, there: item }
    if (path.startsWith('id:') && lost[0] === path) throw new No(['path', 'not_found'])
    if (item?.type === 'file') throw new No(['path', 'conflict', 'file_ancestor'])
    // the first level of a team holds only folders that an administrator has made
    if (item === null) throw new No(['path', 'no_write_permission'])
    if (!mayWrite(item, user)) throw new No(['path', 'no_write_permission'])
    if (lost.some((one) => one.includes('\\'))) throw new No(['path', 'disallowed_name'])
    return { parent: item, missing: lost.slice(0, -1), name: lost.at(-1)!, there: null }
  }
  const withFolders = (parent: Item, missing: readonly string[]): Item => missing.reduce((folder, name) => make('folder', name, folder), parent)
  function writes(): void {
    if (busy > 0) {
      busy--
      throw new No(['too_many_write_operations'], 429, { reason: { '.tag': 'too_many_write_operations' }, retry_after: 1 }, { 'retry-after': '1' })
    }
  }
  const ok = (body: unknown): Answer => ({ status: 200, body })

  function page<T>(call: AppCall, all: readonly T[], from: number, size: number): { part: T[]; next: string | null } {
    const most = Math.min(size, call.pageSize ?? size)
    return { part: all.slice(from, from + most), next: from + most < all.length ? cursorOf(from + most) : null }
  }
  /** A cursor holds what was asked, so the next page asks nothing else. */
  let questions = new Map<string, { route: string; all: () => unknown[]; size: number }>()
  function first(asked: Asked, all: () => unknown[], size: number): { part: unknown[]; cursor: string; more: boolean } {
    const id = randomBytes(9).toString('base64url')
    questions.set(id, { route: asked.route, all, size })
    const { part, next } = page(asked.call, all(), 0, size)
    return { part, cursor: `${id}.${next ?? cursorOf(all().length)}`, more: next !== null }
  }
  function further(asked: Asked, of: string, no: readonly string[]): { part: unknown[]; cursor: string; more: boolean } {
    const { cursor } = fieldsOf(asked.route, asked.arg, { cursor: 'text' })
    const [id = '', place = ''] = String(cursor).split('.')
    const [known, from] = [questions.get(id), fromCursor(place)]
    if (!known || known.route !== of || from === null) throw new No(no)
    const { part, next } = page(asked.call, known.all(), from, known.size)
    return { part, cursor: `${id}.${next ?? cursorOf(known.all().length)}`, more: next !== null }
  }

  const listed = (asked: Asked, folder: Item | null, isDeep: boolean): Item[] => inside(folder, asked.user).sort((one, other) => (one.type === other.type ? one.name.localeCompare(other.name) : one.type === 'folder' ? -1 : 1)).flatMap((one) => [one, ...(isDeep && one.type === 'folder' ? listed(asked, one, true) : [])])
  const allOf = (asked: Asked): Item[] => listed(asked, lookup(asked.user, asked.fromTeam).root, true)
  /** "The string is split on spaces into multiple tokens. For file name searching, the last token is used for prefix matching". */
  function isFound(item: Item, query: string, onlyNames: boolean): boolean {
    const text = plainText(`${item.name} ${onlyNames || !item.versions[0] ? '' : Buffer.from(item.versions.at(-1)!.bytes).toString()}`)
    const words = text.split(/[^\p{L}\p{N}]+/u)
    const wanted = plainText(query).split(/[^\p{L}\p{N}]+/u).filter((one) => one !== '')
    return wanted.length > 0 && wanted.every((one, index) => words.some((word) => (index === wanted.length - 1 ? word.startsWith(one) : word === one)))
  }

  /** "What constitutes a conflict": https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/upload */
  function upload(asked: Asked): Answer {
    const { route, arg, user, fromTeam, call } = asked
    asked.needs('files.content.write')
    const given = fieldsOf(route, arg, { path: 'text', mode: 'any?', autorename: 'yes?', client_modified: 'text?', mute: 'yes?', property_groups: 'any?', strict_conflict: 'yes?', content_hash: 'text?' })
    const mode = tagOf(route, 'mode', given.mode, ['add', 'overwrite', 'update'], 'add')
    const rev = mode === 'update' && isRecord(given.mode) ? given.mode.update : null
    if (mode === 'update' && (typeof rev !== 'string' || !/^[0-9a-f]{9,}$/.test(rev))) throw new BadRequest(`Error in call to API function "${route}": request body: mode: missing required field 'update'`)
    const fail = (...tags: string[]) => new No(['path', ...tags], 409, { '.tag': 'path', reason: unionOf(tags), upload_session_id: `pid_upload_session:${randomBytes(12).toString('base64url')}` })
    if (call.body.byteLength > 150 * MB) throw new No(['payload_too_large'], 409)
    const hash = contentHash(call.body)
    if (given.content_hash !== undefined && given.content_hash !== null && given.content_hash !== hash) throw new No(['content_hash_mismatch'])
    writes()
    const path = pathIn(route, given.path, 'write or id')
    let place: ReturnType<typeof placeFor>
    try {
      place = placeFor(asked, path)
    } catch (error) {
      throw error instanceof No && error.tags[0] === 'path' ? fail(...error.tags.slice(1)) : error
    }
    const { there } = place
    const isStrict = given.strict_conflict === true
    const clientAt = typeof given.client_modified === 'string' ? Date.parse(given.client_modified) : undefined
    const added = (parent: Item, name: string): Answer => {
      if (isFull) throw fail('insufficient_space')
      return ok(shown(make('file', name, withFolders(parent, place.missing), user, call.body), user, fromTeam, { tag: false }))
    }
    if (!there) {
      // "even if the existing file has been deleted"
      if (mode === 'update' && isStrict) throw fail('conflict', 'file')
      return added(place.parent, place.name)
    }
    const isSame = there.type === 'file' && there.versions.at(-1)!.hash === hash
    if (isSame && !isStrict) return ok(shown(there, user, fromTeam, { tag: false }))
    if (!mayWrite(there, user)) throw fail('no_write_permission')
    const isFree = there.type === 'file' && !isSame && (mode === 'overwrite' || (mode === 'update' && there.versions.at(-1)!.rev === rev))
    if (isFree) {
      if (there.lockedBy && there.lockedBy !== user) throw fail('access_restricted')
      if (isFull) throw fail('insufficient_space')
      there.versions.push(versionOf(there.id, call.body, user, clientAt))
      return ok(shown(there, user, fromTeam, { tag: false }))
    }
    if (given.autorename !== true || !there.parent) throw fail('conflict', there.type)
    const taken = (name: string): boolean => items.some((one) => one.parent === there.parent && sameName(one.name, name))
    let name = mode === 'update' ? renamed(there.name, `${user.person.name}'s conflicted copy`) : renamed(there.name, 1)
    for (let number = 2; taken(name); number++) name = renamed(there.name, number)
    return added(there.parent, name)
  }

  /** The members of a file with those of the folders above, or of a folder. */
  function membersOf(item: Item): Array<Member & { isInherited: boolean }> {
    const owner = ownerOf(item)
    const given = item.type === 'file' ? item.members : (item.shared?.members ?? [])
    const [own, higher] = [given.map((one) => ({ ...one, isInherited: false })), above(item).reverse().flatMap(({ shared }) => (shared?.members ?? []).map((one) => ({ ...one, isInherited: true })))]
    const all = [...own, ...higher, ...(owner ? [{ ...memberOf(owner), level: 'owner' as const, isInherited: false }] : [])]
    // each stands there once, with the most that they may
    const names = [...new Set(all.map((one) => one.group ?? one.invited))]
    return names.map((name) => {
      const theirs = all.filter((one) => (one.group ?? one.invited) === name)
      const best = theirs.reduce((one, other) => (RANK[other.level] > RANK[one.level] ? other : one))
      return { ...best, isInherited: !theirs.some((one) => !one.isInherited) }
    })
  }
  /** `{ ".tag": "email", "email": … }` or `{ ".tag": "dropbox_id", "dropbox_id": … }` */
  function whoIn(route: string, value: unknown): { user: User | null; invited: string } | null {
    const tag = tagOf(route, 'member', value, ['email', 'dropbox_id'], '')
    const text = (value as Record<string, unknown>)[tag]
    if (typeof text !== 'string') throw new BadRequest(`Error in call to API function "${route}": request body: member: missing required field '${tag}'`)
    if (tag === 'dropbox_id') {
      const user = users.find(({ id }) => id === text) ?? null
      return user && { user, invited: user.email }
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return null
    return { user: byEmail(text), invited: text.toLowerCase() }
  }
  const isOutside = ({ user, invited }: { user: User | null; invited: string }): boolean => (user ? user.space !== SPACE : !invited.endsWith('@acme.test'))
  const same = (one: Member, who: { user: User | null; invited: string }): boolean => (who.user ? one.user === who.user : one.invited === who.invited)
  /** Given a second time, somebody keeps what they have, or gets more. */
  function give(members: Member[], who: { user: User | null; invited: string }, level: Level, about: string): void {
    const had = members.find((one) => same(one, who))
    if (had) {
      if (RANK[level] > RANK[had.level]) had.level = level
      return
    }
    members.push({ ...who, group: null, level })
    mails.push({ to: who.invited, about, may: level })
  }
  const fileOf = (asked: Asked, file: unknown): Item => {
    if (typeof file !== 'string' || !/^(\/[^]*|id:.+|ns:\d+(\/[^]*)?)$/.test(file)) throw new BadRequest(`Error in call to API function "${asked.route}": request body: file: '${String(file).slice(0, 60)}' did not match pattern`)
    const { item, lost } = lookup(asked.user, asked.fromTeam).at(file)
    if (!item || lost.length > 0) throw new No(['access_error', 'invalid_file'])
    if (item.type === 'folder') throw new No(['access_error', 'is_folder'])
    return item
  }
  const folderOf = (asked: Asked, id: unknown): Item => {
    const item = items.find((one) => one.shared?.id === id)
    if (!item) throw new No(['access_error', 'invalid_id'])
    if (levelOf(item, asked.user) === null) throw new No(['access_error', 'not_a_member'])
    return item
  }
  const started = (answer_: unknown, isLong: boolean): string => {
    const id = randomBytes(12).toString('base64url')
    jobs.set(id, { left: isLong ? 2 : 0, answer: answer_ })
    return id
  }
  const jobOf = ({ route, arg }: Asked): Answer => {
    const job = jobs.get(String(fieldsOf(route, arg, { async_job_id: 'text' }).async_job_id))
    if (!job) throw new No(['invalid_async_job_id'])
    if (job.left > 0) {
      job.left--
      return ok({ '.tag': 'in_progress' })
    }
    return ok(job.answer)
  }
  const LINK_SETTINGS: Shape = { require_password: 'yes?', link_password: 'text?', expires: 'text?', audience: 'any?', access: 'any?', requested_visibility: 'any?', allow_download: 'yes?' }
  const linkAt = ({ user }: Asked, url: unknown): Link => {
    const link = links.find((one) => one.url === url)
    if (!link) throw new No(['shared_link_not_found'])
    if (link.by !== user) throw new No(['shared_link_access_denied'])
    return link
  }

  const ROUTES: Readonly<Record<string, (asked: Asked) => Answer>> = {
    'users/get_current_account': (asked) => {
      asked.needs('account_info.read')
      if (asked.arg !== null) throw new BadRequest(`Error in call to API function "${asked.route}": request body: expected null, got value`)
      const { id, email, home, space, person } = asked.user
      const [given_name = '', ...rest] = person.name.split(' ')
      const isInTeam = space === SPACE
      return ok({
        account_id: id, name: { given_name, surname: rest.join(' '), familiar_name: given_name, display_name: person.name, abbreviated_name: person.name.split(' ').map((one) => one[0]).join('') }, email, email_verified: true, disabled: false, country: 'DE', locale: 'en', referral_link: `https://${SITE}/referrals/made-up`, is_paired: false,
        account_type: { '.tag': isInTeam ? 'business' : 'basic' }, root_info: { '.tag': isInTeam ? 'team' : 'user', root_namespace_id: space, home_namespace_id: homeOf(asked.user), ...(isInTeam && { home_path: `/${home.name}` }) },
        ...(isInTeam && { team: { id: idOf('dbtid:', 'dropbox/acme', 32), name: 'Acme', sharing_policies: {}, office_addin_policy: { '.tag': 'disabled' }, top_level_content_policy: { '.tag': 'admin_only' } }, team_member_id: idOf('dbmid:', `dropbox/${person.key}`, 32) }),
      })
    },
    'files/get_metadata': (asked) => {
      asked.needs('files.metadata.read')
      const given = fieldsOf(asked.route, asked.arg, { path: 'text', include_media_info: 'yes?', include_deleted: 'yes?', include_has_explicit_shared_members: 'yes?', include_property_groups: 'any?' })
      return ok(shown(itemAt(asked, given.path), asked.user, asked.fromTeam, { members: given.include_has_explicit_shared_members === true }))
    },
    'files/list_folder': (asked) => {
      asked.needs('files.metadata.read')
      const given = fieldsOf(asked.route, asked.arg, { path: 'text', recursive: 'yes?', include_media_info: 'yes?', include_deleted: 'yes?', include_has_explicit_shared_members: 'yes?', include_mounted_folders: 'yes?', limit: 'number?', shared_link: 'any?', include_property_groups: 'any?', include_non_downloadable_files: 'yes?', include_restorable_info: 'yes?' })
      const size = (given.limit as number | undefined) ?? 2_000
      if (size < 1 || size > 2_000) throw new BadRequest(`Error in call to API function "${asked.route}": request body: limit: ${size} is not between 1 and 2000`)
      const folder = given.path === '' ? lookup(asked.user, asked.fromTeam).root : itemAt(asked, given.path, { kind: 'root too' })
      if (folder?.type === 'file') throw new No(['path', 'not_folder'])
      const { part, cursor, more } = first(asked, () => listed(asked, folder, given.recursive === true).map((one) => shown(one, asked.user, asked.fromTeam)), size)
      return ok({ entries: part, cursor, has_more: more })
    },
    'files/list_folder/continue': (asked) => {
      asked.needs('files.metadata.read')
      const { part, cursor, more } = further(asked, 'files/list_folder', ['reset'])
      return ok({ entries: part, cursor, has_more: more })
    },
    'files/search_v2': (asked) => {
      asked.needs('files.metadata.read')
      const given = fieldsOf(asked.route, asked.arg, { query: 'text', options: 'any?', match_field_options: 'any?', include_highlights: 'yes?' })
      const options = given.options === undefined || given.options === null ? {} : fieldsOf(asked.route, given.options, { path: 'text?', max_results: 'number?', order_by: 'any?', file_status: 'any?', filename_only: 'yes?', file_extensions: 'any?', file_categories: 'any?', account_id: 'text?' }, 'options: ')
      const query = String(given.query)
      if (query.length > 1_000) throw new BadRequest(`Error in call to API function "${asked.route}": request body: query: string is longer than 1000`)
      if (query.trim() === '') throw new No(['invalid_argument'])
      const size = (options.max_results as number | undefined) ?? 100
      if (size < 1 || size > 1_000) throw new BadRequest(`Error in call to API function "${asked.route}": request body: options: max_results: ${size} is not between 1 and 1000`)
      const order = tagOf(asked.route, 'order_by', options.order_by, ['relevance', 'last_modified_time'], 'relevance')
      const folder = isRecord(options) && typeof options.path === 'string' && options.path !== '' ? itemAt(asked, options.path, { kind: 'root too' }) : null
      if (folder?.type === 'file') throw new No(['path', 'not_folder'])
      const matches = (): unknown[] => {
        const all = (folder ? listed(asked, folder, true) : allOf(asked)).filter((one) => !hidden.has(one) && isFound(one, query, options.filename_only === true))
        if (order === 'last_modified_time') all.sort((one, other) => (other.versions.at(-1)?.at ?? 0) - (one.versions.at(-1)?.at ?? 0))
        return all.map((one) => ({ metadata: { '.tag': 'metadata', metadata: shown(one, asked.user, asked.fromTeam) }, match_type: { '.tag': isFound(one, query, true) ? 'filename' : 'file_content' }, highlight_spans: [] }))
      }
      const { part, cursor, more } = first(asked, matches, size)
      return ok({ matches: part, has_more: more, ...(more && { cursor }) })
    },
    'files/search/continue_v2': (asked) => {
      asked.needs('files.metadata.read')
      const { part, cursor, more } = further(asked, 'files/search_v2', ['reset'])
      return ok({ matches: part, has_more: more, ...(more && { cursor }) })
    },
    'files/create_folder_v2': (asked) => {
      asked.needs('files.content.write')
      const given = fieldsOf(asked.route, asked.arg, { path: 'text', autorename: 'yes?' })
      const path = pathIn(asked.route, given.path, 'write')
      writes()
      const { parent, missing, name, there } = placeFor(asked, path)
      if (there && given.autorename !== true) throw new No(['path', 'conflict', there.type])
      if (there && !there.parent) throw new No(['path', 'no_write_permission'])
      let own = name
      for (let number = 1; there && inside(there.parent, asked.user).some((one) => sameName(one.name, own)); number++) own = renamed(name, number)
      return ok({ metadata: shown(make('folder', own, there ? there.parent! : withFolders(parent, missing)), asked.user, asked.fromTeam, { tag: false }) })
    },
    'files/upload': upload,
    'files/download': (asked) => {
      asked.needs('files.content.read')
      const given = fieldsOf(asked.route, asked.arg, { path: 'text', rev: 'text?' })
      const item = itemAt(asked, given.path)
      if (item.type === 'folder') throw new No(['path', 'not_file'])
      if (item.exports) throw new No(['unsupported_file'])
      const version = item.versions.find(({ rev }) => `rev:${rev}` === given.path) ?? item.versions.at(-1)!
      return { status: 200, headers: { 'content-type': 'application/octet-stream', etag: `W/"${version.rev}"`, 'dropbox-api-result': inHeader(shown(item, asked.user, asked.fromTeam, { tag: false, version })) }, body: version.bytes }
    },
    'files/export': (asked) => {
      asked.needs('files.content.read')
      const given = fieldsOf(asked.route, asked.arg, { path: 'text', export_format: 'text?' })
      const item = itemAt(asked, given.path)
      if (!item.exports) throw new No(['non_exportable'])
      const form = given.export_format ?? item.exports[0]!
      if (!item.exports.includes(form as string)) throw new No(['invalid_export_format'])
      const text = Buffer.from(item.versions.at(-1)!.bytes).toString()
      const bytes = Buffer.from(form === 'html' ? `<html><body>${text}</body></html>` : text)
      const name = item.name.replace(/\.paper$/, form === 'html' ? '.html' : '.md')
      return { status: 200, headers: { 'content-type': 'application/octet-stream', 'dropbox-api-result': inHeader({ export_metadata: { name, size: bytes.byteLength, export_hash: contentHash(bytes), paper_revision: item.versions.length }, file_metadata: shown(item, asked.user, asked.fromTeam, { tag: false }) }) }, body: bytes }
    },
    'files/delete_v2': (asked) => {
      asked.needs('files.content.write')
      const given = fieldsOf(asked.route, asked.arg, { path: 'text', parent_rev: 'text?' })
      const item = itemAt(asked, given.path, { kind: 'write or id', tag: 'path_lookup' })
      writes()
      if (given.parent_rev !== undefined && given.parent_rev !== null) {
        // "This field does not support deleting a folder"
        if (item.type === 'folder') throw new No(['path_write', 'conflict', 'folder'])
        if (item.versions.at(-1)!.rev !== given.parent_rev) throw new No(['path_write', 'conflict', 'file'])
      }
      if (!mayWrite(item, asked.user) || !item.parent) throw new No(['path_write', item.shared?.isTeams ? 'team_folder' : 'no_write_permission'])
      if (item.lockedBy && item.lockedBy !== asked.user) throw new No(['path_lookup', 'locked'])
      const metadata = shown(item, asked.user, asked.fromTeam)
      remove(item)
      return ok({ metadata })
    },
    'files/list_revisions': (asked) => {
      asked.needs('files.metadata.read')
      const given = fieldsOf(asked.route, asked.arg, { path: 'text', mode: 'any?', limit: 'number?', before_rev: 'text?', include_restorable_info: 'yes?' })
      const mode = tagOf(asked.route, 'mode', given.mode, ['path', 'id'], 'path')
      const size = (given.limit as number | undefined) ?? 10
      if (size < 1 || size > 100) throw new BadRequest(`Error in call to API function "${asked.route}": request body: limit: ${size} is not between 1 and 100`)
      const path = pathIn(asked.route, given.path, 'read')
      const { item, lost } = lookup(asked.user, asked.fromTeam).at(path)
      const there = lost.length === 0 ? item : null
      if (there?.type === 'folder') throw new No(['path', 'not_file'])
      // the id of what was deleted leads nowhere. Not documented: the stricter way
      const old = path.startsWith('id:') ? [] : goneAt(asked, path).reverse()
      if (!there && old.length === 0) throw new No(['path', 'not_found'])
      const all = [...(there ? [...there.versions].reverse() : []), ...(mode === 'path' ? old.flatMap(({ versions }) => [...versions].reverse()) : [])]
      const shownAt = (version: Version) => ({ ...(there ? shown(there, asked.user, asked.fromTeam, { tag: false, version }) : { name: old[0]!.name, path_lower: path.toLowerCase(), path_display: path, client_modified: inSeconds(new Date(version.clientAt)), server_modified: inSeconds(new Date(version.at)), rev: version.rev, size: version.bytes.byteLength, is_downloadable: true, content_hash: version.hash }), id: version.id })
      return ok({ is_deleted: there === null, ...(there === null && { server_deleted: inSeconds(new Date(old[0]!.at)) }), entries: all.slice(0, size).map(shownAt), has_more: all.length > size })
    },
    'files/restore': (asked) => {
      asked.needs('files.content.write')
      const given = fieldsOf(asked.route, asked.arg, { path: 'text', rev: 'text' })
      const path = pathIn(asked.route, given.path, 'write', 'path_write')
      writes()
      const { item, lost } = lookup(asked.user, asked.fromTeam).at(path)
      const there = lost.length === 0 ? item : null
      const version = [...(there?.versions ?? []), ...goneAt(asked, path).flatMap(({ versions }) => versions)].find(({ rev }) => rev === given.rev)
      if (!version) throw new No(['invalid_revision'])
      // "you can recover any files deleted in the past 180 days"
      const deleted = gone.findLast(({ versions }) => versions.includes(version))
      if (deleted && now().getTime() - deleted.at > 180 * DAY) throw new No(['invalid_revision'])
      if (there?.type === 'folder') throw new No(['path_write', 'conflict', 'folder'])
      if (there) {
        if (!mayWrite(there, asked.user)) throw new No(['path_write', 'no_write_permission'])
        there.versions.push(versionOf(there.id, version.bytes, asked.user, version.clientAt))
        return ok(shown(there, asked.user, asked.fromTeam, { tag: false }))
      }
      let place: ReturnType<typeof placeFor>
      try {
        place = placeFor(asked, path)
      } catch (error) {
        throw error instanceof No && error.tags[0] === 'path' ? new No(['path_write', ...error.tags.slice(1)]) : error
      }
      const made = make('file', place.name, withFolders(place.parent, place.missing), asked.user, version.bytes, version.id)
      return ok(shown(made, asked.user, asked.fromTeam, { tag: false }))
    },

    'sharing/list_file_members': (asked) => {
      asked.needs('sharing.read')
      const given = fieldsOf(asked.route, asked.arg, { file: 'text', actions: 'any?', include_inherited: 'yes?', limit: 'number?' })
      const item = fileOf(asked, given.file)
      const size = (given.limit as number | undefined) ?? 100
      if (size < 1 || size > 300) throw new BadRequest(`Error in call to API function "${asked.route}": request body: limit: ${size} is not between 1 and 300`)
      return membersPage(asked, first(asked, () => membersOf(item).filter((one) => given.include_inherited !== false || !one.isInherited), size))
    },
    'sharing/list_file_members/continue': (asked) => {
      asked.needs('sharing.read')
      return membersPage(asked, further(asked, 'sharing/list_file_members', ['invalid_cursor']))
    },
    'sharing/list_folder_members': (asked) => {
      asked.needs('sharing.read')
      const given = fieldsOf(asked.route, asked.arg, { shared_folder_id: 'text', path: 'text?', actions: 'any?', limit: 'number?' })
      const item = folderOf(asked, given.shared_folder_id)
      const size = (given.limit as number | undefined) ?? 1_000
      if (size < 1 || size > 1_000) throw new BadRequest(`Error in call to API function "${asked.route}": request body: limit: ${size} is not between 1 and 1000`)
      return membersPage(asked, first(asked, () => membersOf(item), size))
    },
    'sharing/list_folder_members/continue': (asked) => {
      asked.needs('sharing.read')
      return membersPage(asked, further(asked, 'sharing/list_folder_members', ['invalid_cursor']))
    },
    'sharing/add_file_member': (asked) => {
      asked.needs('sharing.write')
      const given = fieldsOf(asked.route, asked.arg, { file: 'text', members: 'any', custom_message: 'text?', quiet: 'yes?', access_level: 'any?', add_message_as_comment: 'yes?' })
      const level = tagOf(asked.route, 'access_level', given.access_level, ['viewer', 'viewer_no_comment', 'editor'], 'viewer') === 'editor' ? 'editor' : 'viewer'
      if (!Array.isArray(given.members) || given.members.length === 0) throw new BadRequest(`Error in call to API function "${asked.route}": request body: members: expected list`)
      const item = fileOf(asked, given.file)
      if (!mayWrite(item, asked.user)) throw new No(['access_error', 'no_permission'])
      return ok(given.members.map((member: unknown) => {
        const who = whoIn(asked.route, member)
        const no = (...tags: string[]) => ({ member, result: { '.tag': 'member_error', member_error: unionOf(tags) } })
        if (!who) return no('invalid_member')
        if (forbidden.includes('outside') && isOutside(who)) return no('no_permission')
        give(item.members, who, level, item.name)
        return { member, result: { '.tag': 'success', success: { '.tag': level } } }
      }))
    },
    'sharing/remove_file_member_2': (asked) => {
      asked.needs('sharing.write')
      const given = fieldsOf(asked.route, asked.arg, { file: 'text', member: 'any' })
      const who = whoIn(asked.route, given.member)
      const item = fileOf(asked, given.file)
      if (!mayWrite(item, asked.user)) throw new No(['access_error', 'no_permission'])
      const had = who && item.members.find((one) => same(one, who))
      // "This member does not have explicit access to the file and therefore cannot be removed. The return value is the access that a user might have to the file from a parent folder"
      if (!had) throw new No(['no_explicit_access'], 409, { '.tag': 'no_explicit_access', no_explicit_access: {} })
      item.members = item.members.filter((one) => one !== had)
      return ok({ '.tag': 'success', success: {} })
    },
    'sharing/share_folder': (asked) => {
      asked.needs('sharing.write')
      const given = fieldsOf(asked.route, asked.arg, { path: 'text', acl_update_policy: 'any?', force_async: 'yes?', member_policy: 'any?', shared_link_policy: 'any?', viewer_info_policy: 'any?', access_inheritance: 'any?', actions: 'any?', link_settings: 'any?' })
      const path = pathIn(asked.route, given.path, 'write or id')
      const { item, lost } = lookup(asked.user, asked.fromTeam).at(path)
      // "If it does not exist, then a new one is created"
      if (path.startsWith('id:') && lost.length > 0) throw new No(['bad_path', 'invalid_path'])
      const folder = lost.length === 0 ? item! : withFolders(placeFor(asked, path).parent, lost)
      if (folder.type === 'file') throw new No(['bad_path', 'is_file'])
      if (folder.shared) throw new No(['bad_path', 'already_shared'], 409, { '.tag': 'bad_path', bad_path: { '.tag': 'already_shared', ...folderShown(folder, asked.user, asked.fromTeam) } })
      if (!mayWrite(folder, asked.user)) throw new No(['no_permission'])
      sharedAs(folder)
      const metadata = folderShown(folder, asked.user, asked.fromTeam)
      return ok(given.force_async === true || isSlow ? { '.tag': 'async_job_id', async_job_id: started({ '.tag': 'complete', ...metadata }, true) } : { '.tag': 'complete', ...metadata })
    },
    'sharing/check_share_job_status': (asked) => (asked.needs('sharing.write'), jobOf(asked)),
    'sharing/check_remove_member_job_status': (asked) => (asked.needs('sharing.write'), jobOf(asked)),
    'sharing/add_folder_member': (asked) => {
      asked.needs('sharing.write')
      const given = fieldsOf(asked.route, asked.arg, { shared_folder_id: 'text', members: 'any', quiet: 'yes?', custom_message: 'text?' })
      const item = folderOf(asked, given.shared_folder_id)
      if (!Array.isArray(given.members) || given.members.length === 0) throw new BadRequest(`Error in call to API function "${asked.route}": request body: members: expected list`)
      if (item.shared!.isTeams) throw new No(['team_folder'])
      if (!mayWrite(item, asked.user)) throw new No(['no_permission'])
      const all = given.members.map((one: unknown) => {
        const { member, access_level: level } = fieldsOf(asked.route, one, { member: 'any', access_level: 'any?' }, 'members: ')
        const who = whoIn(asked.route, member)
        if (!who) throw new No(['bad_member', 'invalid_dropbox_id'])
        if (forbidden.includes('outside') && isOutside(who)) throw new No(['cant_share_outside_team'])
        return { who, level: tagOf(asked.route, 'access_level', level, ['viewer', 'viewer_no_comment', 'editor'], 'viewer') === 'editor' ? ('editor' as const) : ('viewer' as const) }
      })
      for (const { who, level } of all) give(item.shared!.members, who, level, item.name)
      return ok(null)
    },
    'sharing/remove_folder_member': (asked) => {
      asked.needs('sharing.write')
      const given = fieldsOf(asked.route, asked.arg, { shared_folder_id: 'text', member: 'any', leave_a_copy: 'yes' })
      const item = folderOf(asked, given.shared_folder_id)
      const who = whoIn(asked.route, given.member)
      if (!mayWrite(item, asked.user)) throw new No(['no_permission'])
      const had = who && item.shared!.members.find((one) => same(one, who))
      if (!had) throw new No(['member_error', who ? 'not_a_member' : 'invalid_dropbox_id'])
      if (had.level === 'owner') throw new No(['folder_owner'])
      item.shared!.members = item.shared!.members.filter((one) => one !== had)
      return ok({ '.tag': 'async_job_id', async_job_id: started({ '.tag': 'complete' }, isSlow) })
    },
    'sharing/create_shared_link_with_settings': (asked) => {
      asked.needs('sharing.write')
      const given = fieldsOf(asked.route, asked.arg, { path: 'text', settings: 'any?' })
      const settings = given.settings === undefined || given.settings === null ? {} : fieldsOf(asked.route, given.settings, LINK_SETTINGS, 'settings: ')
      const item = itemAt(asked, given.path)
      const audience = tagOf(asked.route, 'audience', settings.audience, AUDIENCES, settings.requested_visibility === undefined ? 'public' : tagOf(asked.route, 'requested_visibility', settings.requested_visibility, ['public', 'team_only', 'password'], 'public') === 'team_only' ? 'team' : 'public') as Audience
      if (audience === 'team' && asked.user.space !== SPACE) throw new No(['settings_error', 'not_authorized'])
      const there = links.find((one) => one.item === item && one.by === asked.user)
      if (there) {
        // "Existing link metadata will not be returned if custom settings were specified in the request that could make the existing link incompatible"
        const isThis = there.audience === audience && !there.hasPassword
        throw new No(['shared_link_already_exists', ...(isThis ? ['metadata'] : [])], 409, { '.tag': 'shared_link_already_exists', ...(isThis && { shared_link_already_exists: { '.tag': 'metadata', metadata: linkShown(there, asked.user, asked.fromTeam) } }) })
      }
      const id = randomBytes(9).toString('base64url')
      const link: Link = { url: `https://${SITE}/scl/${item.type === 'file' ? 'fi' : 'fo'}/${id}/${encodeURIComponent(item.name.replaceAll(' ', '-'))}?rlkey=${randomBytes(9).toString('hex')}&dl=0`, item, by: asked.user, audience, access: tagOf(asked.route, 'access', settings.access, ['viewer', 'editor', 'max', 'default'], 'viewer'), hasPassword: settings.require_password === true }
      links.push(link)
      return ok(linkShown(link, asked.user, asked.fromTeam))
    },
    'sharing/list_shared_links': (asked) => {
      asked.needs('sharing.read')
      const given = fieldsOf(asked.route, asked.arg, { path: 'text?', cursor: 'text?', direct_only: 'yes?' })
      const item = given.path === undefined || given.path === null || given.path === '' ? null : itemAt(asked, given.path)
      // "List shared links of this user"
      const all = links.filter((one) => one.by === asked.user && (item === null || one.item === item || (given.direct_only !== true && above(item).includes(one.item))))
      return ok({ links: all.map((one) => linkShown(one, asked.user, asked.fromTeam)), has_more: false })
    },
    'sharing/modify_shared_link_settings': (asked) => {
      asked.needs('sharing.write')
      const given = fieldsOf(asked.route, asked.arg, { url: 'text', settings: 'any', remove_expiration: 'yes?' })
      const settings = fieldsOf(asked.route, given.settings, LINK_SETTINGS, 'settings: ')
      const link = linkAt(asked, given.url)
      if (settings.access !== undefined) throw new No(['settings_error', 'invalid_settings'])
      link.audience = tagOf(asked.route, 'audience', settings.audience, AUDIENCES, link.audience) as Audience
      return ok(linkShown(link, asked.user, asked.fromTeam))
    },
    'sharing/revoke_shared_link': (asked) => {
      asked.needs('sharing.write')
      const { url } = fieldsOf(asked.route, asked.arg, { url: 'text' })
      if (!/^https:\/\/www\.dropbox\.com\/(scl|s|sh)\//.test(String(url))) throw new No(['shared_link_malformed'])
      const link = linkAt(asked, url)
      links = links.filter((one) => one !== link)
      return ok(null)
    },
  }
  function membersPage({ user }: Asked, { part, cursor, more }: { part: unknown[]; cursor: string; more: boolean }): Answer {
    return ok({ ...membersShown(part as Array<Member & { isInherited: boolean }>, user), ...(more && { cursor }) })
  }

  /** What was deleted at a path. It is written down as it lay in the team, whoever asks from where. */
  function goneAt({ user, fromTeam }: Asked, path: string): Gone[] {
    const { item, lost } = lookup(user, fromTeam).at(path)
    const whole = `${item ? placeName(item) : ''}${lost.map((one) => `/${one}`).join('')}`
    return gone.filter((one) => sameName(one.path, whole))
  }
  const placeName = (item: Item): string => `/${wayOf(item).map(({ name }) => name).join('/')}`
  /** What lies in it goes too. */
  function remove(item: Item): void {
    for (const one of items.filter((each) => each === item || above(each).includes(item))) {
      if (one.type === 'file') gone.push({ path: placeName(one), name: one.name, at: now().getTime(), versions: one.versions })
      links = links.filter((link) => link.item !== one)
    }
    items = items.filter((one) => one !== item && !above(one).includes(item))
  }

  // "Rate limit responses may include a Retry-After header"
  const limited = (wait: number) => new No(['too_many_requests'], 429, { reason: { '.tag': 'too_many_requests' }, retry_after: wait }, { 'retry-after': String(wait) })
  /** "We append a random number of . characters at the end of the string" */
  const refused = ({ tags, status, error, headers }: No): Answer => ({ status, headers, body: { error_summary: `${tags.join('/')}/${'.'.repeat(randomBytes(1)[0]! % 4)}`, error: error ?? unionOf(tags) } })
  const inRequest = (given: Answer): Answer => ({ ...given, headers: { date: now().toUTCString(), 'x-dropbox-request-id': randomBytes(16).toString('hex'), ...given.headers } })

  /** By its id, or by its path from the root of the team: "/Finance/Invoices/2026/4711.pdf". */
  const itemIn = (input: Input): Item => {
    const id = textIn(input, 'item')
    const one = items.find((each) => each.id === id) ?? items.find((each) => sameName(placeName(each), id))
    if (!one) throw new BadCommand(`there is nothing ${JSON.stringify(id)}: a path begins at the root of the team, such as /Finance/Invoices`)
    return one
  }
  const personIn = (value: unknown): User => userOf(personOf(value))

  reset()
  return {
    name: 'dropbox',
    label: 'Dropbox: the files of a team, who may open them, and links',
    hosts: [API, CONTENT, SITE],
    async handle(call) {
      if (call.host === SITE) {
        if (call.path !== '/oauth2/authorize') return { status: 404, body: 'Not Found' }
        const given = signIn.authorize(call)
        const code = given.headers?.location === undefined ? null : new URL(given.headers.location).searchParams.get('code')
        // "If this parameter is set to offline, then the access token payload will contain a refresh_token"
        if (code && call.query.get('token_access_type') === 'offline') offline.add(code)
        return given
      }
      if (call.host === API && call.path === '/oauth2/token' && call.method === 'POST') {
        const given = await signIn.token(call)
        const form = new URLSearchParams(Buffer.from(call.body).toString())
        if (given.status === 200 && form.get('grant_type') === 'authorization_code' && !offline.has(form.get('code') ?? '')) delete (given.body as Record<string, unknown>).refresh_token
        return given
      }
      try {
        return inRequest(answer(call))
      } catch (error) {
        if (error instanceof BadRequest) return inRequest({ status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: error.message })
        if (error instanceof No) return inRequest(refused(error))
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'limit_429') return inRequest(refused(limited(retryAfter)))
      if (kind === 'error_500') return inRequest({ status: 500, headers: { 'content-type': 'text/html' }, body: '<html><title>Dropbox - 500</title><h1>Error (500)</h1></html>' })
      signIn.end(call)
      return inRequest(refused(new No(['expired_access_token'], 401)))
    },
    state: () => ({
      items: items.map((one) => ({ type: one.type, id: one.id, name: one.name, path: placeName(one), rev: one.versions.at(-1)?.rev ?? null, versions: one.versions.length, size: one.versions.at(-1)?.bytes.byteLength ?? null, hash: one.versions.at(-1)?.hash ?? null, by: one.versions.at(-1)?.by.email ?? null, shared: one.shared?.id ?? null, members: (one.shared?.members ?? one.members).map(({ invited, group, level }) => ({ who: group ?? invited, may: level })) })),
      links: links.map(({ url, item, by, audience }) => ({ url, item: placeName(item), by: by.email, audience })), deleted: gone.map(({ path, versions }) => ({ path, rev: versions.at(-1)!.rev, id: versions.at(-1)!.id })), mails, sign_ins: signIn.state(),
    }),
    signIns: () => ({ ...signIn.signIns(), api: `${at(API)}/2`, authorize: `${at(SITE)}/oauth2/authorize`, team_space: SPACE, people: Object.fromEntries(users.map(({ email, id }) => [email, id])) }),
    guide: {
      follows: [REFERENCE, FORMATS, `${DOCS}/docs/technical-reference/json-encoding`, `${DOCS}/docs/technical-reference/path-root-header-modes`, `${DOCS}/docs/technical-reference/content-hash`, ERRORS, `${DOCS}/docs/sharing`, `${DOCS}/docs/get-started/authorization`],
      read: '2026-12-29',
      notPlayed: ['files of more than 150 MB, which go in parts', 'what Dropbox tells by itself (webhooks), and asking for changes with a cursor', 'apps that see only a folder of their own', 'a program of the whole team that works in the name of its members', 'file requests, tags, templates of properties, and thumbnails'],
      refusals: [
        { what: 'A field that the reference does not name, or a value of another kind', answer: '400 with a line of text: Error in call to API function "files/get_metadata": request body: …', document: ERRORS },
        { what: 'An argument in a header with a sign that is not ASCII', answer: '400 with a line of text', document: `${DOCS}/docs/technical-reference/json-encoding` },
        { what: 'A token whose time is over', answer: '401 "expired_access_token"', document: ERRORS },
        { what: 'A call that needs a right which nobody agreed to', answer: '401 "missing_scope" with "required_scope"', document: `${REFERENCE}/files/upload` },
        { what: 'A renewal after a sign-in without "token_access_type=offline"', answer: 'no "refresh_token" comes with the token', document: `${DOCS}/docs/get-started/authorization` },
        { what: 'A path that begins at a root which is no longer the one of the account', answer: '422 "invalid_root" with the right one', document: `${DOCS}/docs/technical-reference/path-root-header-modes` },
        { what: 'A path or an id that leads nowhere for this account', answer: '409 "path/not_found"', document: `${REFERENCE}/files/get-metadata` },
        { what: 'A path that ends with a slash or a space', answer: '409 "path/malformed_path"', document: FORMATS },
        { what: 'A folder with a name that something there has', answer: '409 "path/conflict/folder" or "path/conflict/file"', document: `${REFERENCE}/files/create-folder-v-2` },
        { what: 'An upload over a file that has another version by now', answer: '409 "path/conflict/file"', document: `${REFERENCE}/files/upload` },
        { what: 'An upload of the same content with "strict_conflict"', answer: '409 "path/conflict/file"', document: `${REFERENCE}/files/upload` },
        { what: 'An upload whose sum is another one', answer: '409 "content_hash_mismatch"', document: `${REFERENCE}/files/upload` },
        { what: 'An upload when no room is left', answer: '409 "path/insufficient_space"', document: `${REFERENCE}/files/upload` },
        { what: 'A change by somebody who may only look at it', answer: '409 "path/no_write_permission"', document: `${REFERENCE}/files/upload` },
        { what: 'A deletion of a file that has another version by now', answer: '409 "path_write/conflict/file"', document: `${REFERENCE}/files/delete-v-2` },
        { what: 'The download of what is no file, such as a Paper document', answer: '409 "unsupported_file"', document: `${REFERENCE}/files/download` },
        { what: 'A version that is not one of this path, or is older than 180 days', answer: '409 "invalid_revision"', document: `${REFERENCE}/files/restore` },
        { what: 'A second link of the same person to the same file', answer: '409 "shared_link_already_exists"', document: `${REFERENCE}/sharing/create-shared-link-with-settings` },
        { what: 'A link for the team by somebody who is in none', answer: '409 "settings_error/not_authorized"', document: `${REFERENCE}/sharing/create-shared-link-with-settings` },
        { what: 'A folder that is shared already', answer: '409 "bad_path/already_shared" with its number', document: `${REFERENCE}/sharing/share-folder` },
        { what: 'Somebody outside when the team does not allow it', answer: '409 "cant_share_outside_team" for a folder, and "no_permission" beside the address for a file', document: `${REFERENCE}/sharing/add-folder-member` },
        { what: 'Another person in a folder of the team', answer: '409 "team_folder"', document: `${REFERENCE}/sharing/add-folder-member` },
        { what: 'Taking back from a file what somebody has through a folder', answer: '409 "no_explicit_access"', document: `${REFERENCE}/sharing/remove-file-member-2` },
        { what: 'More than 10 requests a second for a while (the documents give no number)', answer: '429 "too_many_requests" with Retry-After', document: ERRORS },
      ],
    },
    commands: {
      put: {
        takes: '{ person, path, text } a person puts a file there, or a new version of the one that is there: { "person": "olivia", "path": "/Finance/Invoices/4713.pdf", "text": "Invoice" }',
        run(input: Input) {
          onlyFields(input, 'person', 'path', 'text')
          const [by, path, bytes] = [personIn(input.person), textIn(input, 'path'), Buffer.from(textIn(input, 'text', ''))]
          const there = items.find((one) => sameName(placeName(one), path))
          if (there) return there.versions.push(versionOf(there.id, bytes, by)), { id: there.id, rev: there.versions.at(-1)!.rev }
          const made = make('file', path.split('/').at(-1)!, itemIn({ item: path.split('/').slice(0, -1).join('/') }), by, bytes)
          return { id: made.id, rev: made.versions[0]!.rev }
        },
      },
      folder: {
        takes: '{ path } somebody makes a folder: { "path": "/Finance/Invoices/2027" }',
        run(input: Input) {
          onlyFields(input, 'path')
          const path = textIn(input, 'path')
          return { id: make('folder', path.split('/').at(-1)!, itemIn({ item: path.split('/').slice(0, -1).join('/') })).id }
        },
      },
      move: {
        takes: '{ item, to } a person moves something, or gives it another name: { "item": "/Finance/Invoices", "to": "/Finance/Bills" }',
        run(input: Input) {
          onlyFields(input, 'item', 'to')
          const [item, to] = [itemIn(input), textIn(input, 'to')]
          Object.assign(item, { parent: itemIn({ item: to.split('/').slice(0, -1).join('/') }), name: to.split('/').at(-1)! })
        },
      },
      delete: {
        takes: '{ item } a person deletes something, with all that is in it',
        run(input: Input) {
          onlyFields(input, 'item')
          remove(itemIn(input))
        },
      },
      share: {
        takes: '{ item, person, may } somebody gets a right: { "item": "/Mia Member/Contracts", "person": "olivia", "may": "viewer" }',
        run(input: Input) {
          onlyFields(input, 'item', 'person', 'may')
          const [item, may] = [itemIn(input), textIn(input, 'may')]
          if (may !== 'viewer' && may !== 'editor') throw new BadCommand('may is viewer or editor')
          const user = personIn(input.person)
          const members = item.type === 'folder' ? sharedAs(item).members : item.members
          members.push({ ...memberOf(user), level: may })
        },
      },
      link: {
        takes: '{ item, person, audience, password? } a person makes a link: "public", "team", "no_one" or "members"',
        run(input: Input) {
          onlyFields(input, 'item', 'person', 'audience', 'password')
          const [item, audience] = [itemIn(input), textIn(input, 'audience')]
          if (!AUDIENCES.includes(audience as Audience)) throw new BadCommand(`audience is one of ${AUDIENCES.join(', ')}`)
          const url = `https://${SITE}/scl/fi/${randomBytes(9).toString('base64url')}/file?rlkey=${randomBytes(6).toString('hex')}&dl=0`
          links.push({ url, item, by: personIn(input.person), audience: audience as Audience, access: 'viewer', hasPassword: input.password === true })
          return { url }
        },
      },
      lock: {
        takes: '{ item, person? } a person locks a file. Without a person, nobody has it locked any more',
        run(input: Input) {
          onlyFields(input, 'item', 'person')
          itemIn(input).lockedBy = maybeText(input, 'person') === undefined ? null : personIn(input.person)
        },
      },
      busy: {
        takes: '{ times } so many changes are refused, because others write there at the same time (429)',
        run(input: Input) {
          onlyFields(input, 'times')
          busy = Number(input.times ?? 1)
        },
      },
      behind: {
        takes: '{ on } the search does not know what is new from now on. With false it knows everything',
        run(input: Input) {
          onlyFields(input, 'on')
          isBehind = input.on === true
          if (!isBehind) hidden = new Set()
        },
      },
      team: {
        takes: '{ full?, slow?, outside?, team_links? } no room left, folders that take their time to be shared, whether somebody outside gets a right, and whether a link can be for the whole team',
        run(input: Input) {
          onlyFields(input, 'full', 'slow', 'outside', 'team_links')
          if (typeof input.full === 'boolean') isFull = input.full
          if (typeof input.slow === 'boolean') isSlow = input.slow
          for (const one of ['outside', 'team_links'] as const) if (typeof input[one] === 'boolean') forbidden = [...forbidden.filter((other) => other !== one), ...(input[one] ? [] : [one])]
        },
      },
      ...signIn.commands,
    },
    reset() {
      questions = new Map()
      reset()
    },
  }
}
