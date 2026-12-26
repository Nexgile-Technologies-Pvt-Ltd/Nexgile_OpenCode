/** People at the web app's address, each with a session of their own, over plain HTTP. */
import { must, short } from './scenario.ts'

export const WEB = process.env.NEXGILE_E2E_WEB_URL ?? 'http://localhost:5180'

/** The service itself, without the development server of the web app in front of it, which cuts a request that is refused early. */
export const API = process.env.NEXGILE_E2E_API_URL ?? 'http://127.0.0.1:4100'

export interface Answer<T = any> {
  status: number
  headers: Headers
  text: string
  /** The body, or null when it is no JSON. */
  body: T
  ms: number
}

export interface Ask {
  method?: string
  body?: unknown
  /** Sent as it is, instead of `body`. */
  raw?: string | Uint8Array
  headers?: Record<string, string>
  /** Leaves out what a browser sends beside the cookie. */
  withoutToken?: boolean
  withoutOrigin?: boolean
  timeoutMs?: number
}

class Jar {
  readonly #cookies = new Map<string, string>()
  take(headers: Headers): void {
    for (const line of headers.getSetCookie()) {
      const [pair = ''] = line.split(';')
      const at = pair.indexOf('=')
      const name = pair.slice(0, at).trim()
      const value = pair.slice(at + 1).trim()
      if (value === '' || /max-age=0/i.test(line)) this.#cookies.delete(name)
      else this.#cookies.set(name, value)
    }
  }
  get header(): string {
    return [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; ')
  }
}

export interface Membership { orgId: string; slug: string; name: string; role: string }

export class Person {
  readonly #jars = new Map<string, Jar>()
  #token = ''
  id = ''
  memberships: Membership[] = []
  constructor(readonly email: string) {}

  #jar(url: string): Jar {
    const { host } = new URL(url)
    let jar = this.#jars.get(host)
    if (!jar) this.#jars.set(host, (jar = new Jar()))
    return jar
  }

  get cookies(): string {
    return this.#jar(WEB).header
  }

  async #get(url: string, headers: Record<string, string> = {}): Promise<Response> {
    const jar = this.#jar(url)
    const response = await fetch(url, { redirect: 'manual', headers: { ...headers, cookie: jar.header } })
    jar.take(response.headers)
    return response
  }

  async signIn(): Promise<this> {
    let url = `${WEB}/api/v1/auth/sign-in?loginHint=${encodeURIComponent(this.email)}&returnTo=%2Faccount`
    for (let step = 0; step < 10; step++) {
      const response = await this.#get(url)
      const next = response.headers.get('location')
      await response.arrayBuffer()
      if (!next) break
      url = new URL(next, url).toString()
      if (new URL(url).origin === new URL(WEB).origin && !new URL(url).pathname.startsWith('/api/')) break
    }
    let me = await this.#get(`${WEB}/api/v1/me`)
    if (me.status === 403) {
      const legal = (await (await this.#get(`${WEB}/api/v1/legal/required`)).json()) as { required: Array<{ document: string; version: string }>; csrfToken: string }
      this.#token = legal.csrfToken
      await this.ask('/api/v1/legal/accept', { method: 'POST', body: legal.required.map(({ document, version }) => ({ document, version })) })
      me = await this.#get(`${WEB}/api/v1/me`)
    }
    must(me.status === 200, `${this.email} is not signed in: ${me.status}`)
    const body = (await me.json()) as { user: { id: string }; csrfToken: string; memberships: Membership[] }
    this.#token = body.csrfToken
    this.id = body.user.id
    this.memberships = body.memberships
    return this
  }

  org(slug: string): Membership {
    const found = this.memberships.find(m => m.slug === slug)
    must(found, `${this.email} is no member of ${slug}`)
    return found
  }

  async ask<T = any>(path: string, { method = 'GET', body, raw, headers = {}, withoutToken, withoutOrigin, timeoutMs = 60_000 }: Ask = {}): Promise<Answer<T>> {
    const isUnsafe = method !== 'GET' && method !== 'HEAD'
    const sent = raw ?? (body === undefined ? undefined : JSON.stringify(body))
    const started = performance.now()
    const response = await fetch(path.startsWith('http') ? path : `${WEB}${path}`, {
      method,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        cookie: this.cookies,
        ...(isUnsafe && !withoutOrigin ? { origin: new URL(WEB).origin } : {}),
        ...(isUnsafe && !withoutToken ? { 'x-csrf-token': this.#token } : {}),
        ...(sent === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(sent === undefined ? {} : { body: sent as BodyInit }),
    })
    const text = await response.text()
    let parsed: any = null
    try {
      parsed = JSON.parse(text)
    } catch {
      // No JSON: `text` has it
    }
    return { status: response.status, headers: response.headers, text, body: parsed, ms: performance.now() - started }
  }

  /** The body of an answer that has to be a good one. */
  async take<T = any>(path: string, ask: Ask = {}): Promise<T> {
    const answer = await this.ask<T>(path, ask)
    must(answer.status >= 200 && answer.status < 300, `${ask.method ?? 'GET'} ${path.slice(0, 160)} answered ${answer.status}: ${short(answer.text)}`)
    return answer.body
  }
}

const signedIn = new Map<string, Promise<Person>>()
/** The person with one session for the whole run. */
export function person(email: string): Promise<Person> {
  let known = signedIn.get(email)
  if (!known) signedIn.set(email, (known = new Person(email).signIn()))
  return known
}

export const owner = () => person('owner@acme.test')
export const admin = () => person('admin@acme.test')
export const editor = () => person('editor@acme.test')
export const member = () => person('member@acme.test')
export const viewer = () => person('viewer@acme.test')
export const stranger = () => person('owner@globex.test')

/** Somebody without a session. */
export const nobody = () => new Person('nobody')

export const codeOf = (answer: Answer): string => String(answer.body?.error?.code ?? '')
/** A refusal has to be one of ours: a code, a sentence, and nothing of the inside. */
export function refusal(answer: Answer, status: number | number[], what: string): string {
  const wanted = Array.isArray(status) ? status : [status]
  must(wanted.includes(answer.status), `${what}: expected ${wanted.join(' or ')}, got ${answer.status} ${short(answer.text)}`)
  must(codeOf(answer), `${what}: the refusal has no code: ${short(answer.text)}`)
  must(!/\bat .+\.ts:\d+|postgres|syntax error|node_modules/i.test(answer.text), `${what}: the refusal shows something of the inside: ${short(answer.text)}`)
  return `${answer.status} ${codeOf(answer)}`
}
