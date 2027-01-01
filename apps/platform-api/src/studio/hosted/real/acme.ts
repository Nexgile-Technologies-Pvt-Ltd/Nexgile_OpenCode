/**
 * Certificates for the own names of customers (RDY-6) from an authority that speaks ACME (RFC 8555), such as Let's Encrypt: an account, an order for one name, the proof that the name leads to us (http-01), and
 * the certificate. Nothing is kept here: domains.ts has the keys, and shows the answer to the proof.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject, sign } from 'node:crypto'
import { leave } from '../../../modules/installation/gate.ts'
import { bitString, explicit, integer, octetString, oid, pem, sequence, setOf, tlv } from '../../../modules/runners/providers/der.ts'

/** What the authority refused, by its own word for it, such as `unauthorized` or `rateLimited`. */
export class AuthorityRefused extends Error {
  override readonly name = 'AuthorityRefused'
  constructor(readonly code: string) {
    super(`The authority of certificates refused it (${code})`)
  }
}
/** It does not answer, or not as RFC 8555 says. */
export class AuthorityAway extends Error {
  override readonly name = 'AuthorityAway'
}

export interface Authority {
  directory: string
  contact: string | null
  /** The certificate of a made-up authority in a test. */
  ca: string | null
}

const ANSWER_MS = 20_000
const LOOK_MS = 1_000
/** So often a request is signed anew because its number was too old. An authority that is made of many programs says so several times in a row. */
const NONCES = 5
/** The authority looks at the name from several places. */
const PROOF_MS = 90_000
const ERRORS = 'urn:ietf:params:acme:error:'

const b64u = (value: string | Uint8Array): string => Buffer.from(value as string).toString('base64url')

/** A new key on P-256, as PEM. */
export const newCertificateKey = (): string => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string

/** What asks for a certificate of this name (RFC 2986): signed with the key that it is for. */
export function requestFor(name: string, keyPem: string): Uint8Array {
  const key = createPrivateKey(keyPem)
  const spki = new Uint8Array(createPublicKey(key).export({ type: 'spki', format: 'der' }) as Buffer)
  const names = sequence(tlv(0x82, new TextEncoder().encode(name)))
  // subjectAltName alone: the authority writes the subject itself
  const wanted = sequence(oid('1.2.840.113549.1.9.14'), setOf(sequence(sequence(oid('2.5.29.17'), octetString(names)))))
  const info = sequence(integer(0), sequence(), spki, explicit(0, wanted))
  return sequence(info, sequence(oid('1.2.840.10045.4.3.2')), bitString(new Uint8Array(sign('sha256', info, key))))
}

interface Answer {
  status: number
  headers: Headers
  body: unknown
}
interface Directory {
  newNonce: string
  newAccount: string
  newOrder: string
}
interface Order {
  status: string
  authorizations?: string[]
  finalize?: string
  certificate?: string
  error?: { type?: string }
}
interface Authorization {
  status: string
  challenges?: Array<{ type: string; url: string; token: string; status: string; error?: { type?: string } }>
}

const codeOf = (error: { type?: string } | undefined): string => (error?.type ?? 'unknown').replace(ERRORS, '').replace(/[^\w.:-]/g, '').slice(0, 80)

class Account {
  private nonce: string | null = null
  private url: string | null = null
  private directory: Directory | null = null
  private readonly key: KeyObject
  private readonly jwk: { crv: string; kty: string; x: string; y: string }

  constructor(private readonly authority: Authority, keyPem: string) {
    this.key = createPrivateKey(keyPem)
    const { crv, kty, x, y } = createPublicKey(this.key).export({ format: 'jwk' }) as { crv: string; kty: string; x: string; y: string }
    this.jwk = { crv, kty, x, y }
  }

  /** What has to stand below the name (RFC 8555, 8.1). */
  answerTo = (token: string): string => `${token}.${createHash('sha256').update(JSON.stringify(this.jwk)).digest('base64url')}`

  private async send(url: string, init: RequestInit): Promise<Response> {
    const { ca } = this.authority
    if (URL.parse(url)?.protocol !== 'https:') throw new AuthorityAway('It names an address without https')
    try {
      leave('certificates')
      return await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(ANSWER_MS), ...(ca !== null && { tls: { ca } }) } as RequestInit)
    } catch (err) {
      throw new AuthorityAway('It does not answer', { cause: err })
    }
  }

  private async addresses(): Promise<Directory> {
    if (this.directory) return this.directory
    const answer = await this.send(this.authority.directory, { headers: { accept: 'application/json' } })
    const said = answer.ok ? ((await answer.json().catch(() => null)) as Directory | null) : null
    if (!said || typeof said.newNonce !== 'string' || typeof said.newAccount !== 'string' || typeof said.newOrder !== 'string') throw new AuthorityAway('It has no directory')
    return (this.directory = said)
  }

  /** `body` null: a look (POST-as-GET). */
  private async ask(url: string, body: object | null, tries = 0): Promise<Answer> {
    if (this.nonce === null) this.nonce = (await this.send((await this.addresses()).newNonce, { method: 'HEAD' })).headers.get('replay-nonce')
    const head = b64u(JSON.stringify({ alg: 'ES256', nonce: this.nonce, url, ...(this.url ? { kid: this.url } : { jwk: this.jwk }) }))
    const payload = body === null ? '' : b64u(JSON.stringify(body))
    const signature = sign('sha256', Buffer.from(`${head}.${payload}`), { key: this.key, dsaEncoding: 'ieee-p1363' }).toString('base64url')
    const answer = await this.send(url, { method: 'POST', headers: { 'content-type': 'application/jose+json' }, body: JSON.stringify({ protected: head, payload, signature }) })
    this.nonce = answer.headers.get('replay-nonce')
    const text = await answer.text()
    let said: unknown = text
    if (/json/.test(answer.headers.get('content-type') ?? '')) {
      try {
        said = JSON.parse(text)
      } catch {
        throw new AuthorityAway('It answered with something that is no JSON')
      }
    }
    if (answer.status < 300) return { status: answer.status, headers: answer.headers, body: said }
    const code = codeOf(said as { type?: string })
    // each signature counts once, and one that is too old is no mistake (RFC 8555, 6.5)
    if (code === 'badNonce' && tries < NONCES) return this.ask(url, body, tries + 1)
    if (answer.status >= 500) throw new AuthorityAway(`It answered ${answer.status}`)
    throw new AuthorityRefused(code)
  }

  async begin(): Promise<void> {
    const { contact } = this.authority
    // the same key again is the same account
    const { headers } = await this.ask((await this.addresses()).newAccount, { termsOfServiceAgreed: true, ...(contact && { contact: [`mailto:${contact}`] }) })
    this.url = headers.get('location')
    if (!this.url) throw new AuthorityAway('It gave no account')
  }

  async order(name: string): Promise<{ url: string; order: Order }> {
    const { headers, body } = await this.ask((await this.addresses()).newOrder, { identifiers: [{ type: 'dns', value: name }] })
    const url = headers.get('location')
    if (!url) throw new AuthorityAway('It gave no order')
    return { url, order: body as Order }
  }

  look = async <T>(url: string): Promise<T> => (await this.ask(url, null)).body as T
  tell = async <T>(url: string, body: object): Promise<T> => (await this.ask(url, body)).body as T

  /** Until it says something else than "wait". */
  async until<T extends { status: string }>(url: string, isWaiting: (one: T) => boolean): Promise<T> {
    const until = performance.now() + PROOF_MS
    for (;;) {
      const one = await this.look<T>(url)
      if (!isWaiting(one)) return one
      if (performance.now() > until) throw new AuthorityAway('It does not come to an end')
      await Bun.sleep(LOOK_MS)
    }
  }
}

/** The chain of a new certificate, as PEM. `show`: puts the answer to the proof where the authority looks for it, `http://<name>/.well-known/acme-challenge/<token>`. */
export async function certificateFor(authority: Authority, name: string, keys: { account: string; certificate: string }, show: (token: string, answer: string) => Promise<void>): Promise<string> {
  const account = new Account(authority, keys.account)
  await account.begin()
  const { url, order: begun } = await account.order(name)
  for (const at of begun.authorizations ?? []) {
    const { status, challenges } = await account.look<Authorization>(at)
    if (status === 'valid') continue
    const proof = challenges?.find(({ type }) => type === 'http-01')
    if (!proof || !/^[A-Za-z0-9_-]{10,200}$/.test(proof.token)) throw new AuthorityRefused('no_http_proof')
    await show(proof.token, account.answerTo(proof.token))
    await account.tell(proof.url, {})
    const done = await account.until<Authorization>(at, (one) => one.status === 'pending' || one.status === 'processing')
    if (done.status !== 'valid') throw new AuthorityRefused(codeOf(done.challenges?.find(({ error }) => error)?.error))
  }
  let order = await account.until<Order>(url, (one) => one.status === 'pending')
  if (order.status === 'ready') {
    if (!order.finalize) throw new AuthorityAway('It gave no place for the request')
    await account.tell(order.finalize, { csr: b64u(requestFor(name, keys.certificate)) })
    order = await account.until<Order>(url, (one) => one.status === 'processing' || one.status === 'ready')
  }
  if (order.status !== 'valid' || !order.certificate) throw new AuthorityRefused(codeOf(order.error))
  const chain = await account.look<string>(order.certificate)
  if (typeof chain !== 'string' || !chain.includes('-----BEGIN CERTIFICATE-----')) throw new AuthorityAway('It gave no certificate')
  return chain
}

/** As a test makes one by hand. */
export const requestPem = (name: string, keyPem: string): string => pem('CERTIFICATE REQUEST', requestFor(name, keyPem))
