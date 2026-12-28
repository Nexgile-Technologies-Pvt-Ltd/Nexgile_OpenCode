/**
 * What the made-up Microsoft lets a person do (KDL-2, #1397): sign in with their own account, search, and read files and site pages with
 * their own rights ("delegated permissions"). `fake-graph.ts` serves it.
 *
 * - **Sign-in:** `GET /{tenant}/oauth2/v2.0/authorize` is a page with the people of the tenant, who agree or refuse there; `agree()` does the
 *   same without a browser. `POST …/token` takes the code (with PKCE) and a refresh token.
 *   https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow
 * - **Search:** `POST /search/query` for `driveItem`: "Files, folders, pages, and news". "Search requests run on behalf of the user. Search
 *   results are scoped to enforce any access control applied to the items."
 *   https://learn.microsoft.com/en-us/graph/api/resources/search-api-overview,
 *   https://learn.microsoft.com/en-us/graph/api/search-query and https://learn.microsoft.com/en-us/graph/search-concept-files.
 *   Of the query language it knows words, "phrases", `*` at the end of a word, `path:`, `isDocument:`, `AND`, `OR`, `NOT` and brackets; it
 *   refuses the rest, so that a test does not hold for a query that it did not understand.
 *   https://learn.microsoft.com/en-us/sharepoint/dev/general-development/keyword-query-language-kql-syntax-reference
 * - **Links:** a link for the organisation or for anyone gives nothing before a person has opened it (`openLink`): "Creating a People in your
 *   organization link doesn't make the associated file or folder appear in search results".
 *   https://learn.microsoft.com/en-us/sharepoint/shareable-links-anyone-specific-people-organization
 * - **An index that is late:** after `index.hold()` the search answers what was true then, as after a change that Microsoft has not indexed.
 *
 * All pages read on 25 December 2026. What they leave open is marked `Not documented` where it is decided here.
 */
import { createHash } from 'node:crypto'
import type { PageOfSite } from './fake-graph-lists.ts'
import type { FakeGraphApp, FakeGroup, FakePerson, ItemGrant } from './fake-graph.ts'
import type { SourceAnswer, SourceRequest } from './source-server.ts'

type ReadingRole = 'read' | 'write' | 'owner'

/** A file or a folder, as the search and the rights see it. */
export interface FileOfLibrary {
  id: string
  name: string
  /** Its place in the hidden list of the library. */
  number: number
  driveId: string
  listId: string
  siteId: string
  siteName: string
  /** Its address as people read it, not encoded. */
  address: string
  folder: boolean
  createdAt: number
  modifiedAt: number
  createdBy: FakePerson
  modifiedBy: FakePerson
  /** Its text: of the last published version, or of the draft when none was published. */
  text(): string
  neverPublished: boolean
  grants: ItemGrant[]
  /** Which file or folder holds these permissions: a link belongs to it. */
  holder: string
}

/** What `fake-graph.ts` answers with. */
export interface Inside {
  now(): number
  graph: string
  iso(at: number): string
  guidOf(text: string): string
  error(status: number, code: string, message: string, headers?: Record<string, string>): SourceAnswer
  tokenError(status: number, error: string, number: number, text: string): SourceAnswer
  /** An access token with these claims. */
  signed(claims: Record<string, unknown>): string
  people: ReadonlyMap<string, FakePerson>
  apps: ReadonlyMap<string, FakeGraphApp>
  /** Everybody in a group, also through other groups. */
  isIn(person: FakePerson, group: FakeGroup): boolean
  membersOf(siteId: string, siteGroup: string): ReadonlyArray<FakePerson | FakeGroup | 'everyone-except-external' | { login: string }>
  files(): Iterable<FileOfLibrary>
  file(driveId: string, id: string): FileOfLibrary | null
  /** The answer of an address below a file, for somebody who may read it. */
  ofFile(request: SourceRequest, driveId: string, id: string, rest: string): SourceAnswer
  pages(): Iterable<PageOfSite>
  ofPage(request: SourceRequest, siteId: string, path: string): SourceAnswer
  /** The answer about a site itself. */
  ofSite(siteId: string): SourceAnswer
  /** The id of the site with this path, such as `/sites/finance`, on this host. */
  siteAt(host: string, path: string): string | null
}

export interface FakeGraphPeople {
  /** Agrees (or refuses) for this person on the page at this address, and answers where their browser goes then. */
  agree(authorizeUrl: string, person: FakePerson, options?: { refuse?: boolean }): string
  /** The person takes back what they agreed to for this app. Their refresh tokens end; an access token holds until its end. */
  takeBackConsent(person: FakePerson, clientId: string): void
  /** The person opens a link that was given to them. */
  openLink(person: FakePerson, driveId: string, id: string): void
  readonly index: { hold(): void; catchUp(): void }
  /** The address of the sign-in, for a browser. */
  authorizePage(request: SourceRequest): SourceAnswer
  token(app: FakeGraphApp, form: URLSearchParams): SourceAnswer
  answer(request: SourceRequest, claims: PersonClaims): SourceAnswer
}

export interface PersonClaims {
  /** The person's id. */
  oid: string
  /** The permissions, with a space between them. */
  scp: string
}

const SEARCHES = ['Files.Read.All', 'Files.ReadWrite.All', 'Sites.Read.All', 'Sites.ReadWrite.All']
const READS_PAGES = ['Sites.Read.All', 'Sites.ReadWrite.All']
const ROLES: readonly ReadingRole[] = ['read', 'write', 'owner']
const CODE_LIFETIME_MS = 10 * 60_000
const EVERYONE = 'c:0(.s|true'

interface Entry {
  id: string
  name: string
  words: string
  address: string
  isDocument: boolean
  resource: Record<string, unknown>
  readBy(person: FakePerson): boolean
}
interface Agreement {
  person: FakePerson
  clientId: string
  scopes: string[]
}

const html = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
/** `https://graph.microsoft.com/Files.Read.All` and `Files.Read.All` are the same permission. */
const shortScope = (scope: string) => scope.replace(/^https:\/\/graph\.microsoft\.com\//, '')
/** The search answers less about a person than a file does: only the name. */
const named = (person: FakePerson) => ({ user: { displayName: person.name } })
const wordsIn = (text: string) => text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []

export function graphPeople(inside: Inside): FakeGraphPeople {
  const { now, graph, iso, guidOf, error, tokenError, people, apps } = inside
  const denied = () => error(403, 'accessDenied', 'Access denied')
  const notFound = () => error(404, 'itemNotFound', 'The resource could not be found.')

  const codes = new Map<string, Agreement & { redirectUri: string; challenge: string | null; until: number; used: boolean }>()
  const refreshTokens = new Map<string, Agreement>()
  const opened = new Set<string>()
  let held: Entry[] | null = null
  let count = 0

  // ── sign-in ──────────────────────────────────────────────────────────────

  function agree(address: string, person: FakePerson, { refuse = false } = {}): string {
    const asked = new URL(address).searchParams
    const back = new URL(asked.get('redirect_uri') ?? '')
    const answer = (fields: Record<string, string>) => {
      for (const [name, value] of Object.entries({ ...fields, state: asked.get('state') ?? '' })) if (value) back.searchParams.set(name, value)
      return back.href
    }
    if (refuse) return answer({ error: 'access_denied', error_description: 'the user canceled the authentication' })
    const code = `1.${guidOf(`code:${++count}`)}`
    codes.set(code, {
      person, clientId: (asked.get('client_id') ?? '').toLowerCase(), scopes: (asked.get('scope') ?? '').split(' ').filter(Boolean).map(shortScope), redirectUri: asked.get('redirect_uri') ?? '',
      challenge: asked.get('code_challenge_method') === 'S256' ? asked.get('code_challenge') : null, until: now() + CODE_LIFETIME_MS, used: false,
    })
    return answer({ code })
  }

  /** Microsoft shows its problem on this page and does not send the browser back, when the app or the address to go back to is not known. */
  function authorizePage(request: SourceRequest): SourceAnswer {
    const asked = request.url.searchParams
    const page = (status: number, title: string, body: string): SourceAnswer => ({ status, headers: { 'content-type': 'text/html; charset=utf-8' }, body: `<!doctype html><html lang="en"><title>${html(title)}</title><h1>${html(title)}</h1>${body}` })
    const app = apps.get((asked.get('client_id') ?? '').toLowerCase())
    if (!app) return page(400, 'Sign in', '<p>AADSTS700016: This application was not found in the directory.</p>')
    const redirectUri = asked.get('redirect_uri') ?? ''
    if (!URL.canParse(redirectUri) || (app.redirectUris && !app.redirectUris.includes(redirectUri))) return page(400, 'Sign in', '<p>AADSTS50011: The redirect URI specified in the request does not match the redirect URIs configured for the application.</p>')
    const wanted = asked.get('made_up_person')
    const person = wanted && [...people.values()].find((p) => p.email === wanted)
    if (person) return { status: 302, headers: { location: agree(request.url.href, person, { refuse: asked.get('made_up_answer') === 'refuse' }) } }
    const scopes = (asked.get('scope') ?? '').split(' ').map(shortScope).join(', ')
    const hidden = [...asked].map(([name, value]) => `<input type="hidden" name="${html(name)}" value="${html(value)}">`).join('')
    const forms = [...people.values()].filter((p) => p.enabled).map((p) =>
      `<form method="get" action="${html(request.url.pathname)}">${hidden}<input type="hidden" name="made_up_person" value="${html(p.email)}"><p>${html(p.name)} <button name="made_up_answer" value="agree">Agree as ${html(p.name)}</button> <button name="made_up_answer" value="refuse">Refuse as ${html(p.name)}</button></p></form>`)
    return page(200, 'Made-up Microsoft sign-in', `<p>${html(app.name ?? 'Test app')} asks for: ${html(scopes)}</p>${forms.join('')}`)
  }

  function token(app: FakeGraphApp, form: URLSearchParams): SourceAnswer {
    const refused = (number: number, text: string) => tokenError(400, 'invalid_grant', number, text)
    let agreement: Agreement | undefined
    if (form.get('grant_type') === 'authorization_code') {
      const code = codes.get(form.get('code') ?? '')
      if (!code || code.clientId !== app.clientId.toLowerCase() || code.until <= now()) return refused(70008, 'The provided authorization code or refresh token has expired due to inactivity. Send a new interactive authorization request for this user and resource.')
      if (code.used) return refused(54005, 'OAuth2 Authorization code was already redeemed, please retry with a new valid code or use an existing refresh token.')
      if (code.redirectUri !== form.get('redirect_uri')) return refused(50011, 'The redirect URI specified in the request does not match the redirect URI of the authorization request.')
      if (code.challenge !== null && createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== code.challenge) return refused(501481, 'The Code_Verifier does not match the code_challenge supplied in the authorization request.')
      code.used = true
      agreement = code
    } else agreement = refreshTokens.get(form.get('refresh_token') ?? '')
    if (!agreement || agreement.clientId !== app.clientId.toLowerCase()) return refused(65001, `The user or administrator has not consented to use the application with ID '${app.clientId}' named '${app.name ?? 'Test app'}'. Send an interactive authorization request for this user and resource.`)
    const { person } = agreement
    if (!person.enabled) return refused(50057, 'The user account is disabled.')
    // "The scopes must all be from a single resource, along with OIDC scopes"; a scope that was not agreed to is refused
    const asked = (form.get('scope') ?? '').split(' ').filter(Boolean).map(shortScope)
    if (asked.some((scope) => !agreement.scopes.includes(scope))) return refused(65001, 'The user or administrator has not consented to use the application for these permissions.')
    const scopes = agreement.scopes.filter((scope) => scope !== 'offline_access')
    const access = inside.signed({ appid: app.clientId, app_displayname: app.name ?? 'Test app', idtyp: 'user', oid: person.id, name: person.name, upn: person.signInName, scp: scopes.join(' ') })
    let refresh: string | null = null
    if (agreement.scopes.includes('offline_access')) {
      refresh = `1.AX${guidOf(`refresh:${++count}`).replaceAll('-', '')}`
      refreshTokens.set(refresh, { person, clientId: agreement.clientId, scopes: agreement.scopes })
    }
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: { token_type: 'Bearer', scope: scopes.map((scope) => `${graph.replace(/\/v1\.0$/, '')}/${scope}`).join(' '), expires_in: 3599, ext_expires_in: 3599, access_token: access, ...(refresh ? { refresh_token: refresh } : {}) } }
  }

  // ── rights ───────────────────────────────────────────────────────────────

  const isGroup = (x: FakePerson | FakeGroup): x is FakeGroup => 'members' in x
  const isThis = (person: FakePerson, x: FakePerson | FakeGroup) => (isGroup(x) ? inside.isIn(person, x) : x.id === person.id)

  function holds(person: FakePerson, grant: ItemGrant, siteId: string, holder: string): boolean {
    if ('unknown' in grant) return false
    if ('person' in grant) return isThis(person, grant.person)
    if ('group' in grant) return isThis(person, grant.group)
    if ('everyoneExceptExternal' in grant) return !person.guest
    if ('siteGroup' in grant) return inside.membersOf(siteId, grant.siteGroup).some((m) => (m === 'everyone-except-external' ? !person.guest : 'login' in m ? m.login === EVERYONE : isThis(person, m)))
    if (grant.link === 'users') return (grant.people ?? []).some((x) => isThis(person, x))
    if (grant.link === 'existingAccess' || !opened.has(`${holder}|${person.id}`)) return false
    // "They don't work for guests in the directory, only members."
    return grant.link === 'anonymous' || !person.guest
  }

  function roleOn(person: FakePerson, grants: readonly ItemGrant[], siteId: string, holder: string): ReadingRole | null {
    const roles = grants.filter((grant) => holds(person, grant, siteId, holder)).map((grant): ReadingRole => ('link' in grant ? (grant.type === 'edit' ? 'write' : 'read') : ((grant.role ?? 'read') as ReadingRole)))
    return ROLES.findLast((role) => roles.includes(role)) ?? null
  }
  /** Not documented for Graph: whether somebody who may only read learns of a file that was never published. In SharePoint they do not. */
  function mayReadFile(person: FakePerson, file: FileOfLibrary): boolean {
    const role = roleOn(person, file.grants, file.siteId, file.holder)
    return role !== null && (role !== 'read' || !file.neverPublished)
  }
  const mayReadPage = (person: FakePerson, page: PageOfSite) => !page.closed && roleOn(person, page.grants, page.siteId, page.id) !== null

  // ── search ───────────────────────────────────────────────────────────────

  function entries(): Entry[] {
    const times = (at: number, changed: number) => ({ createdDateTime: iso(at), lastModifiedDateTime: iso(changed) })
    const made = [...inside.files()].map((file): Entry => ({
      id: file.id, name: file.name, words: `${file.name}\n${file.folder ? '' : file.text()}`, address: file.address, isDocument: !file.folder, readBy: (person) => mayReadFile(person, file),
      resource: {
        '@odata.type': '#microsoft.graph.driveItem', ...times(file.createdAt, file.modifiedAt), name: file.name, webUrl: file.address, createdBy: named(file.createdBy), lastModifiedBy: named(file.modifiedBy),
        parentReference: { siteId: file.siteId, driveId: file.driveId, sharepointIds: { listId: file.listId, listItemId: String(file.number), listItemUniqueId: guidOf(file.id) } }, fileSystemInfo: times(file.createdAt, file.modifiedAt),
      },
    }))
    for (const page of inside.pages()) {
      made.push({
        id: `01${page.id.replaceAll('-', '').toUpperCase()}`, name: page.name, words: `${page.title}\n${page.words}`, address: page.address, isDocument: true, readBy: (person) => mayReadPage(person, page),
        resource: {
          '@odata.type': '#microsoft.graph.driveItem', ...times(page.at, page.at), name: page.name, webUrl: page.address, createdBy: named(page.by), lastModifiedBy: named(page.by),
          parentReference: { siteId: page.siteId, driveId: `b!${Buffer.from(page.listId).toString('base64url')}`, sharepointIds: { listId: page.listId, listItemId: String(page.number), listItemUniqueId: page.id } }, fileSystemInfo: times(page.at, page.at),
        },
      })
    }
    return made
  }

  function search(request: SourceRequest, person: FakePerson): SourceAnswer {
    interface Asked { entityTypes?: string[]; query?: { queryString?: string }; from?: number; size?: number }
    const wrong = (message: string) => error(400, 'BadRequest', message)
    let asked: Asked[]
    try {
      asked = (JSON.parse(Buffer.from(request.body).toString()) as { requests: Asked[] }).requests
    } catch {
      return wrong('Unable to read JSON request payload.')
    }
    // "Only one searchRequest is supported at a time"
    const one = asked.length === 1 ? asked[0]! : null
    const text = one?.query?.queryString
    if (!one || !text || one.entityTypes?.length !== 1 || one.entityTypes[0] !== 'driveItem') return wrong('The made-up Microsoft takes one request for "driveItem" with a queryString.')
    // "The maximum number of results per page is 1000 for SharePoint and OneDrive"
    const { from = 0, size = 25 } = one
    if (size > 1000 || size < 1 || from < 0) return wrong('The size of the page is not valid.')
    let query: Query
    try {
      query = queryOf(text)
    } catch (problem) {
      return wrong((problem as Error).message)
    }
    const found = (held ?? entries()).map((entry) => ({ entry, score: query.score(entry) })).filter(({ entry, score }) => score > 0 && entry.readBy(person)).sort((a, b) => b.score - a.score || a.entry.address.localeCompare(b.entry.address, 'en'))
    const hits = found.slice(from, from + size).map(({ entry }, i) => ({ hitId: entry.id, rank: from + i + 1, summary: summaryOf(entry, query.words), resource: entry.resource }))
    const container = { total: found.length, moreResultsAvailable: from + size < found.length, ...(hits.length > 0 ? { hits } : {}) }
    return { status: 200, body: { '@odata.context': `${graph}/$metadata#search`, value: [{ searchTerms: query.words, hitsContainers: [container] }] } }
  }

  // ── what a person asks for ───────────────────────────────────────────────

  function answer(request: SourceRequest, claims: PersonClaims): SourceAnswer {
    const person = people.get(claims.oid)
    if (!person?.enabled) return error(401, 'InvalidAuthenticationToken', 'Access token validation failure.', { 'www-authenticate': 'Bearer' })
    const may = (names: readonly string[]) => claims.scp.split(' ').some((scope) => names.includes(scope))
    const path = request.url.pathname.replace(/^\/v1\.0/, '')
    if (path === '/search/query' && request.method === 'POST') return may(SEARCHES) ? search(request, person) : denied()
    if (request.method !== 'GET') return error(405, 'invalidRequest', 'The HTTP method is not allowed on this resource.')
    const inDrive = /^\/drives\/([^/]+)\/items\/([^/:]+)(\/.*)?$/.exec(path)
    if (inDrive) {
      const [driveId, id] = [decodeURIComponent(inDrive[1]!), decodeURIComponent(inDrive[2]!)]
      const file = inside.file(driveId, id)
      if (!file) return notFound()
      // Not documented: 403 or 404 for a file that this person may not read. Both are seen; a test orders the other one.
      return may(SEARCHES) && mayReadFile(person, file) ? inside.ofFile(request, driveId, id, inDrive[3] ?? '') : denied()
    }
    const onSite = /^\/sites\/([^/]+)(\/pages\/([^/]+).*)$/.exec(path)
    if (onSite) {
      const siteId = decodeURIComponent(onSite[1]!).toLowerCase()
      const page = [...inside.pages()].find((p) => p.siteId.toLowerCase() === siteId && p.id === decodeURIComponent(onSite[3]!).toLowerCase())
      if (!page) return notFound()
      return may(READS_PAGES) && mayReadPage(person, page) ? inside.ofPage(request, page.siteId, onSite[2]!) : denied()
    }
    // GET /sites/{id} and GET /sites/{hostname}:/{server-relative-path}: https://learn.microsoft.com/en-us/graph/api/site-get
    const site = /^\/sites\/([^/:]+)(?::(\/[^:]+))?$/.exec(path)
    if (site) {
      const named = decodeURIComponent(site[1]!)
      const siteId = (site[2] === undefined ? named : (inside.siteAt(named, decodeURIComponent(site[2])) ?? '')).toLowerCase()
      const [pages, files] = [[...inside.pages()].filter((p) => p.siteId.toLowerCase() === siteId), [...inside.files()].filter((f) => f.siteId.toLowerCase() === siteId)]
      if (pages.length + files.length === 0) return notFound()
      // Not documented: what somebody needs who was given only one file or page of it. Here that is enough.
      const isOpen = pages.some((p) => mayReadPage(person, p)) || files.some((f) => mayReadFile(person, f))
      return may(READS_PAGES) && isOpen ? inside.ofSite((pages[0] ?? files[0])!.siteId) : denied()
    }
    return error(400, 'BadRequest', `The made-up Microsoft answers nothing to a person at '${path}'.`)
  }

  return {
    agree, authorizePage, token, answer,
    takeBackConsent(person, clientId) {
      const of = (a: Agreement) => a.person.id === person.id && a.clientId === clientId.toLowerCase()
      for (const [key, agreement] of refreshTokens) if (of(agreement)) refreshTokens.delete(key)
      for (const [key, agreement] of codes) if (of(agreement)) codes.delete(key)
    },
    openLink(person, driveId, id) {
      const file = inside.file(driveId, id)
      if (file) opened.add(`${file.holder}|${person.id}`)
    },
    index: {
      hold() {
        const all = [...people.values()]
        held = entries().map((entry) => {
          const readers = new Set(all.filter((person) => entry.readBy(person)).map((person) => person.id))
          return { ...entry, readBy: (person) => readers.has(person.id) }
        })
      },
      catchUp() {
        held = null
      },
    },
  }
}

function summaryOf(entry: Entry, words: readonly string[]): string {
  const line = entry.words.split('\n').find((text) => words.some((word) => text.toLowerCase().includes(word))) ?? ''
  const marked = line.slice(0, 200).split(/([\p{L}\p{M}\p{N}]+)/u).map((part) => (words.includes(part.toLowerCase()) ? `<c0>${part}</c0>` : part)).join('')
  return `${marked}<ddd/>`
}

// ── the query language ───────────────────────────────────────────────────────

interface Query {
  /** How often what it looks for is in the entry; 0: not found. */
  score(entry: Entry): number
  /** The words it looks for. */
  words: string[]
}
type Part = (entry: Entry) => number

/** "The length limit … created programmatically … 4,096 characters." */
const LONGEST_QUERY = 4096

function queryOf(text: string): Query {
  if (text.length > LONGEST_QUERY) throw new Error('The query is too long.')
  const tokens = text.match(/[\p{L}\p{N}]+[:=](?:"[^"]*"|[^\s()"]+)|"[^"]*"|[()]|[^\s()"]+/gu) ?? []
  const words: string[] = []
  let at = 0

  /** Whether the word is in the text. Not documented: how words are found in a script without spaces; here anywhere in it. */
  const wordPart = (word: string): Part => {
    const prefix = word.endsWith('*')
    const wanted = wordsIn(word)
    if (wanted.length === 0) throw new Error(`The query has something that is no word: ${word}`)
    words.push(...wanted)
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(word)) return (entry) => entry.words.toLowerCase().split(wanted.join(' ')).length - 1
    const spaced = (list: readonly string[]) => list.map((one) => ` ${one} `).join('')
    const phrase = prefix ? spaced(wanted).slice(0, -1) : spaced(wanted)
    return (entry) => spaced(wordsIn(entry.words)).split(phrase).length - 1
  }
  function one(): Part {
    const token = tokens[at++]
    if (token === undefined) throw new Error('The query ends too early.')
    if (token === '(') {
      const inner = either()
      if (tokens[at++] !== ')') throw new Error('A bracket of the query is not closed.')
      return inner
    }
    if (token === 'NOT') {
      const not = one()
      return (entry) => (not(entry) > 0 ? 0 : 0.001)
    }
    if (token === ')' || token === 'AND' || token === 'OR') throw new Error(`The query has ${token} at the wrong place.`)
    const property = /^([\p{L}\p{N}]+)[:=](?:"([^"]*)"|(.+))$/u.exec(token)
    if (!property) return wordPart(token.replaceAll('"', ''))
    const [name, value] = [property[1]!.toLowerCase(), (property[2] ?? property[3]!).toLowerCase()]
    if (name === 'isdocument') return (entry) => (entry.isDocument === (value === 'true' || value === '1') ? 0.001 : 0)
    // Not documented: that this is the beginning of the address, so that `…/sites/spec` also finds what is in `…/sites/specs`
    if (name === 'path') return (entry) => (entry.address.toLowerCase().startsWith(value.replace(/\/+$/, '')) ? 0.001 : 0)
    throw new Error(`The made-up Microsoft does not know the property ${name}.`)
  }
  /** "Multiple free-text expressions with no operator between them act as AND"; `OR` binds weaker here, and brackets say it clearly. */
  function all(): Part {
    const parts = [one()]
    while (at < tokens.length && tokens[at] !== ')' && tokens[at] !== 'OR') {
      if (tokens[at] === 'AND') at++
      parts.push(one())
    }
    return (entry) => {
      const scores = parts.map((part) => part(entry))
      return scores.includes(0) ? 0 : scores.reduce((sum, score) => sum + score, 0)
    }
  }
  function either(): Part {
    const parts = [all()]
    while (tokens[at] === 'OR') {
      at++
      parts.push(all())
    }
    return (entry) => parts.reduce((sum, part) => sum + part(entry), 0)
  }
  const score = either()
  if (at < tokens.length) throw new Error('The query has a bracket too many.')
  return { score, words }
}
