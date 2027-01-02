/**
 * What the made-up systems for customers and tickets share (CNX-8, #2016): the customers, the sign-in with OAuth, and how a list is given
 * page by page. Each vendor writes its own errors, so a service says how its refusals look.
 *
 * The people of the company (`PEOPLE`) work in these systems. The customers are made up too. Two of them have the same name, one has a quote
 * in the name, and one has signs that a search could take for a command.
 */
import { createHmac } from 'node:crypto'
import { appAddress, BadCommand, bearerOf, filesIn, formOf, isRecord, jsonOf, mediaType, numberOf, onlyFields, PEOPLE, personOf, textIn, type Answer, type AppCall, type Around, type Command, type Input, type Person, type Send, type SentAnswer } from './core.ts'
import { agreedAs, agreePage, backTo, clientOf, Grants, html, isLoopback, type Grant } from './oauth.ts'

export interface Company { key: string; name: string; domain: string }
export interface Customer { key: string; name: string; email: string; phone: string; company: string | null; language: string }

export const COMPANIES: readonly Company[] = [
  { key: 'kunde', name: 'Kunde GmbH', domain: 'kunde.test' },
  { key: 'oneill', name: "O'Neill & Söhne", domain: 'oneill.test' },
  { key: 'northwind', name: 'Northwind', domain: 'northwind.test' },
]
export const CUSTOMERS: readonly Customer[] = [
  { key: 'kim', name: 'Kim Kunde', email: 'kim@kunde.test', phone: '+49 30 0000001', company: 'kunde', language: 'de' },
  // the same name, another company
  { key: 'kim2', name: 'Kim Kunde', email: 'kim.kunde@northwind.test', phone: '+49 30 0000002', company: 'northwind', language: 'en' },
  { key: 'una', name: "Una O'Neill", email: "una.o'neill@oneill.test", phone: '+353 1 0000003', company: 'oneill', language: 'en' },
  { key: 'otto', name: 'Otto Outside', email: 'otto@northwind.test', phone: '+1 555 0000004', company: 'northwind', language: 'en' },
  // signs that a search reads as more than letters
  { key: 'percy', name: 'Percy 100%_*', email: 'percy@kunde.test', phone: '', company: null, language: 'en' },
]
export const customerOf = (value: unknown): Customer => {
  const asked = typeof value === 'string' ? value.trim().toLowerCase() : ''
  const found = CUSTOMERS.find(({ key, email, name }) => key === asked || email === asked || name.toLowerCase() === asked)
  if (!found) throw new BadCommand(`there is no customer ${JSON.stringify(String(value).slice(0, 60))}: there is ${CUSTOMERS.map(({ key }) => key).join(', ')}`)
  return found
}

/** The number of somebody or something in one system, the same after each start. */
export const deskId = (system: string, of: string): number => numberOf(`${system}/${of}`)
export const inSeconds = (at: Date): string => at.toISOString().replace(/\.\d{3}Z$/, 'Z')
/** Capitals and small letters, and accents, are the same to a search. */
export const plainText = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

export interface DeskProgram {
  /** Such as `zendesk`. */
  system: string
  title: string
  clientId: string
  clientSecret: string
  scopes: readonly string[]
  /** What stands between two scopes. */
  between: ' ' | ','
  /** Seconds, or null for a token without an end. */
  lasts: number | null
  /** Without PKCE nobody sees its page, also when the program has a secret. */
  needsChallenge?: boolean
  /** Whether a renewal ends the refresh token before. */
  replacesRefresh?: boolean
  /** The person for whom the program itself signs in (client credentials). Null: this system knows no such way. */
  itself: string | null
  /** What such a program has to say beside its name, or why it gets no token: the error and the words of the vendor. */
  asksItself?: (field: (name: string) => string | undefined) => { error: string; why: string } | null
  /** A field of the page for scopes that the account may leave out, and those that its plan does not have. */
  optional?: { as: string; lacks: () => readonly string[] }
  /** What else stands in the answer with a token. */
  more?: (grant: Grant) => Record<string, unknown>
}
/** `isProgram`: the program in its own name, for a system in which it is a user of its own. */
export type SignedIn = { person: Person; scopes: readonly string[]; isProgram?: boolean }

/** Personal access that somebody has made on a page of the system. It has no end and may do what the person may. */
export const deskToken = (system: string, person: string): string => `made-up-${system}-token-of-${person}`

/** The sign-in of such a system: the page on which somebody agrees, tokens, their renewal, and the program in its own name. */
export class DeskSignIn {
  grants: Grants
  lasts: number | null
  constructor(private readonly now: () => Date, readonly program: DeskProgram) {
    this.grants = new Grants(now)
    this.lasts = program.lasts
  }
  reset(): void {
    this.grants = new Grants(this.now)
    this.lasts = this.program.lasts
  }

  authorize(call: AppCall): Answer {
    const { query } = call
    const { clientId, scopes: known, between, title } = this.program
    const redirectUri = query.get('redirect_uri') ?? ''
    if (query.get('client_id') !== clientId) return html(400, 'Unknown app', `<h1>Unknown app</h1><p>The client_id is not one of this ${title}.</p>`)
    if (!isLoopback(redirectUri)) return html(400, 'Unknown address', '<h1>Unknown address</h1><p>The redirect_uri is not one that was entered for the app.</p>')
    const back = (fields: Record<string, string | null>) => backTo(redirectUri, { ...fields, state: query.get('state') })
    if (query.get('response_type') !== 'code') return back({ error: 'unsupported_response_type' })
    const scopes = [...new Set((query.get('scope') ?? '').split(between).filter(scope => scope !== ''))]
    const { optional } = this.program
    const lacks = optional?.lacks() ?? []
    if (scopes.length === 0 || scopes.some(scope => !known.includes(scope) || lacks.includes(scope))) return back({ error: 'invalid_scope' })
    const wished = optional ? (query.get(optional.as) ?? '').split(between).filter(scope => scope !== '') : []
    if (wished.some(scope => !known.includes(scope))) return back({ error: 'invalid_scope' })
    scopes.push(...wished.filter(scope => !lacks.includes(scope) && !scopes.includes(scope)))
    const challenge = query.get('code_challenge')
    if (challenge === null ? this.program.needsChallenge === true : (query.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9\-_]{43}$/.test(challenge))) return back({ error: 'invalid_request' })
    const as = agreedAs(call)
    if (as === null) return agreePage(call, `${title}: allow access`, 'Nexgile Agents', scopes)
    if (as === 'denied') return back({ error: 'access_denied' })
    return back({ code: this.grants.code(`made-up-${this.program.system}-code-`, this.grants.grant({ clientId, person: as, scopes, audience: this.program.system }), { redirectUri, challenge, seconds: 120 }) })
  }

  async token(call: AppCall): Promise<Answer> {
    const no = (status: number, error: string, why: string): Answer => ({ status, headers: { 'cache-control': 'no-store' }, body: { error, error_description: why } })
    const sent = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
    const form: Map<string, unknown> | null = isRecord(sent) ? new Map(Object.entries(sent)) : await formOf(call)
    if (!form) return no(400, 'invalid_request', 'The body is a form.')
    const field = (name: string) => (typeof form.get(name) === 'string' ? (form.get(name) as string) : undefined)
    const client = clientOf(call, form)
    if (client.ways > 1 || client.id !== this.program.clientId || client.secret !== this.program.clientSecret) return no(401, 'invalid_client', 'The client id or the client secret is wrong.')
    const given = (grant: Grant, refresh: boolean): Answer => ({ status: 200, headers: { 'cache-control': 'no-store' }, body: this.issued(grant, refresh) })
    switch (field('grant_type')) {
      case 'authorization_code': {
        const found = this.grants.redeem(field('code') ?? '', { clientId: client.id, redirectUri: field('redirect_uri') ?? '', verifier: field('code_verifier') })
        return typeof found === 'string' ? no(400, 'invalid_grant', 'The code is not one that can be used.') : given(found, true)
      }
      case 'refresh_token': {
        const old = this.grants.refresh.get(field('refresh_token') ?? '')
        if (!old || old.replaced || old.ended || old.grant.ended || old.until <= this.now().getTime()) return no(400, 'invalid_grant', 'The refresh token is not one that can be used.')
        if (this.program.replacesRefresh) old.replaced = true
        return given(old.grant, this.program.replacesRefresh === true)
      }
      case 'client_credentials': {
        if (this.program.itself === null) return no(400, 'unsupported_grant_type', 'This grant type is not known here.')
        const wrong = this.program.asksItself?.(field)
        if (wrong) return no(400, wrong.error, wrong.why)
        const scopes = (field('scope') ?? '').split(this.program.between).filter(scope => scope !== '')
        if (scopes.some(scope => !this.program.scopes.includes(scope))) return no(400, 'invalid_scope', 'The client may not ask for this scope.')
        return given(this.grants.grant({ clientId: client.id, person: personOf(this.program.itself), scopes: scopes.length > 0 ? scopes : this.program.scopes, audience: this.program.system, proof: 'secret' }), false)
      }
      default: return no(400, 'unsupported_grant_type', 'This grant type is not known here.')
    }
  }

  private issued(grant: Grant, refresh: boolean): Record<string, unknown> {
    // a token without an end lives for a hundred years here
    const access = this.grants.issue(null, grant, this.lasts ?? 100 * 365 * 86_400)
    return { access_token: access, token_type: 'bearer', ...(this.lasts !== null && { expires_in: this.lasts }), scope: grant.scopes.join(this.program.between), ...(refresh && { refresh_token: this.grants.issueRefresh(`made-up-${this.program.system}-refresh-`, grant) }), ...this.program.more?.(grant) }
  }

  /** Whose call this is, or why it is nobody's. */
  who({ headers }: Pick<AppCall, 'headers'>): SignedIn | 'missing' | 'unknown' | 'expired' {
    const given = bearerOf(headers.authorization)
    const owner = PEOPLE.find(({ key, outside }) => !outside && deskToken(this.program.system, key) === given)
    if (owner) return { person: owner, scopes: this.program.scopes }
    const found = this.grants.look(given)
    return typeof found === 'string' ? found : { person: found.grant.person!, scopes: found.grant.scopes, isProgram: found.grant.proof === 'secret' }
  }

  /** The token of this call ends, as if its time had run out. */
  end({ headers }: Pick<AppCall, 'headers'>): void {
    this.grants.end(bearerOf(headers.authorization))
  }

  /** The access of a person, for a test that runs for them. */
  account(person: Person): Record<string, unknown> {
    return this.issued(this.grants.grant({ clientId: this.program.clientId, person, scopes: this.program.scopes, audience: this.program.system }), true)
  }

  signIns(): Record<string, unknown> {
    return { client_id: this.program.clientId, client_secret: this.program.clientSecret, redirect_uri: 'any address of this machine', personal_tokens: Object.fromEntries(PEOPLE.filter(({ outside }) => !outside).map(({ key }) => [key, deskToken(this.program.system, key)])) }
  }
  state(): unknown[] {
    return [...this.grants.access.values()].map(({ grant, until, ended }) => ({ person: grant.person!.email, scopes: grant.scopes, ends: new Date(until).toISOString(), ended: ended || grant.ended }))
  }

  /** What a test can do with the sign-ins of every such system. */
  readonly commands: Readonly<Record<'revoke' | 'lifetime' | 'expire_tokens', Command>> = {
    revoke: {
      takes: '{ "person": "mia" }: the person takes the access of the app away',
      run: (input) => {
        onlyFields(input, 'person')
        const person = personOf(input.person)
        for (const { grant } of [...this.grants.access.values(), ...this.grants.refresh.values()]) if (grant.person === person) grant.ended = true
      },
    },
    lifetime: {
      takes: '{ "seconds": 5 } gives the tokens from now on that lifetime',
      run: (input) => {
        onlyFields(input, 'seconds')
        if (typeof input.seconds !== 'number' || !Number.isInteger(input.seconds) || input.seconds < 1 || input.seconds > 86_400) throw new BadCommand('seconds is a whole number from 1 to 86400')
        this.lasts = input.seconds
      },
    },
    expire_tokens: { takes: 'nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay', run: () => ({ ended: this.grants.endAll() }) },
  }
}

/** Where a service tells an app what happened: the address, and the message with its signature. */
export class DeskHook {
  url: string | null = null
  constructor(private readonly around: Around, private readonly make: (body: string) => Omit<Send, 'url' | 'body'>) {}
  tell(event: unknown): Promise<SentAnswer> | null {
    if (this.url === null) return null
    const body = JSON.stringify(event)
    const sent = this.around.send({ url: this.url, body, ...this.make(body) })
    void sent.catch(() => {})
    return sent
  }
  readonly command: Command = {
    takes: '{ "request_url": "http://127.0.0.1:…" } says where the events go. An empty text: nowhere',
    run: (input) => {
      onlyFields(input, 'request_url')
      this.url = input.request_url === '' ? null : appAddress(input.request_url, 'request_url')
    },
  }
}

/** The part of a list that a cursor or a number of a page stands for. */
export function pageOf<T>(all: readonly T[], from: number, size: number): { part: T[]; next: number | null } {
  return { part: all.slice(from, from + size), next: from + size < all.length ? from + size : null }
}
export const cursorOf = (from: number): string => Buffer.from(`made-up-${from}`).toString('base64url')
/** Null for a cursor that this list never gave. */
export const fromCursor = (cursor: string): number | null => {
  const found = /^made-up-(\d{1,9})$/.exec(Buffer.from(cursor, 'base64url').toString())
  return found ? Number(found[1]) : null
}
/** A size that somebody asked for. Null: it is none, or too large. */
export function sizeOf(text: string | null, usual: number, most: number): number | null {
  if (text === null) return usual
  return /^\d{1,6}$/.test(text) && Number(text) >= 1 && Number(text) <= most ? Number(text) : null
}

/** An input of a command that may be left out. */
export const maybeText = (input: Input, field: string): string | undefined => {
  const value = input[field]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new BadCommand(`${field} is a text`)
  return value
}

// ── The files at a message ─────────────────────────────────────────────────────

/**
 * `key`: the part of its address that says which one it is. `cid`: it stands in the page of the message, where somebody has pasted it. `isGone`: somebody
 * has deleted it since then. `isBad`: a program against viruses says so.
 */
export interface DeskFile { id: number; key: string; name: string; type: string; bytes: Uint8Array; cid: string | null; width: number | null; height: number | null; isGone: boolean; isBad: boolean }
/** A PNG says in its first bytes how large it is. */
function pointsOf(bytes: Uint8Array): { width: number | null; height: number | null } {
  const all = Buffer.from(bytes)
  return all.length >= 24 && all.toString('latin1', 1, 4) === 'PNG' ? { width: all.readUInt32BE(16), height: all.readUInt32BE(20) } : { width: null, height: null }
}
const inPage = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')

/** Where a system keeps the files of its messages. Each has an address that holds the right to it for a while, and nobody signs in there. */
export class DeskFiles {
  private readonly all = new Map<string, DeskFile>()
  /** `lasts`: so many seconds an address is good for. */
  constructor(private readonly around: Pick<Around, 'now' | 'next'>, private readonly lasts: number) {}
  reset(): void { this.all.clear() }

  /**
   * What a customer has written in a mail program: `text`, or the page of it as `html`, and the `files` at it. A picture stands in the page as
   * `<img src="cid:shot">`, and its file has the `cid` "shot". "eicar.com" is the name of the file with which everybody tries programs against viruses.
   */
  taken(input: Input, asPage: (text: string) => string): { html: string; files: DeskFile[] } {
    const page = maybeText(input, 'html')
    if ((page === undefined) === (input.text === undefined)) throw new BadCommand('the customer writes either "text" or "html"')
    const files = filesIn(input).map(({ name, type, bytes, cid }): DeskFile => {
      const id = 40_000 + this.around.next()
      const key = createHmac('sha256', 'made-up').update(`${id}/${name}`).digest('hex').slice(0, 32)
      return { id, key, name, type, bytes, cid: cid ?? null, ...pointsOf(bytes), isGone: false, isBad: name.startsWith('eicar.') }
    })
    for (const file of files) this.all.set(file.key, file)
    for (const [, cid] of (page ?? '').matchAll(/"cid:([^"]*)"/g)) if (!files.some(one => one.cid === cid)) throw new BadCommand(`the page shows "cid:${cid}", and no file has this cid`)
    return { html: page ?? asPage(textIn(input, 'text')), files }
  }
  /** The page with the addresses that the system writes into it, as it does with every mail that comes. */
  pageWith(html: string, files: readonly DeskFile[], addressOf: (file: DeskFile) => string): string {
    return html.replace(/"cid:([^"]*)"/g, (_, cid: string) => `"${inPage(addressOf(files.find(one => one.cid === cid)!))}"`)
  }

  file(key: string): DeskFile | undefined { return this.all.get(key) }
  private signature(key: string, until: string): string { return createHmac('sha256', 'made-up-store').update(`${key}/${until}`).digest('hex') }
  /** `before`: what stands between the host and the file. */
  addressOf({ key, name }: DeskFile, host: string, before = 'data'): string {
    const until = String(Math.floor(this.around.now().getTime() / 1000) + this.lasts)
    return `https://${host}/${before}/${key}/${encodeURIComponent(name)}?expires=${until}&signature=${this.signature(key, until)}`
  }
  /** The store itself. It refuses a sign-in beside the signature, as the stores of the large clouds do. */
  give({ method, path, query, headers }: AppCall): Answer {
    const no = (status: number, code: string, why: string): Answer => ({ status, headers: { 'content-type': 'application/xml' }, body: `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>${why}</Message></Error>` })
    if (method !== 'GET') return no(405, 'MethodNotAllowed', 'The specified method is not allowed against this resource.')
    if (headers.authorization !== undefined) return no(400, 'InvalidArgument', 'Only one auth mechanism allowed')
    const key = path.split('/').at(-2) ?? ''
    const until = query.get('expires') ?? ''
    if (query.get('signature') !== this.signature(key, until)) return no(403, 'SignatureDoesNotMatch', 'The request signature we calculated does not match the signature you provided.')
    if (Number(until) * 1000 < this.around.now().getTime()) return no(403, 'AccessDenied', 'Request has expired')
    const file = this.all.get(key)
    if (!file || file.isGone) return no(404, 'NoSuchKey', 'The specified key does not exist.')
    return { status: 200, headers: { 'content-type': file.type }, body: file.bytes }
  }

  readonly commands: Readonly<Record<'delete_file', Command>> = {
    delete_file: {
      takes: '{ "name": "invoice.pdf" }: somebody deletes the files of this name over there, and their messages stay',
      run: (input) => {
        onlyFields(input, 'name')
        const found = [...this.all.values()].filter(({ name, isGone }) => name === input.name && !isGone)
        if (found.length === 0) throw new BadCommand('there is no file of this name')
        for (const file of found) file.isGone = true
        return { deleted: found.length }
      },
    },
  }
}
