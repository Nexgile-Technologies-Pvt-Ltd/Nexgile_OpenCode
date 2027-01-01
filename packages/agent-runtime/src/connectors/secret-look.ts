/**
 * A secret that somebody gives on a page, looked at before it is kept. Everything counts that can be known without asking anybody: each part is
 * there, a key can be read and does what the settings say, it belongs to its certificate, and the certificate has not ended. What the system
 * says about it, only the system can say.
 */
import { mayOverlap, partsOfKind, type SecretPart, sitesWithSignIn } from '@nexgile/agent-connectors/secrets'
import type { ConnectionRow } from '../store/index.ts'
import { SystemProblem } from '../knowledge-sources/document-system.ts'
import { usableSecret } from './access.ts'
import { openApp } from './app/settings.ts'
import { shownCertificate, type ShownCertificate } from './certificates.ts'
import { type CompanyIndexSettings, settingsOfSecret } from './company-index/index.ts'
import { checkSecret, type DocumentSystemSettings } from './document-systems/index.ts'
import { CallFailure } from './failure.ts'
import { gitWayOf, type GitSettings } from './git/settings.ts'
import { SignIns } from './http/sign-ins/index.ts'
import { partsIn, signingKey } from './http/sign-ins/secret.ts'
import type { SignedTokenSettings, StatementSettings } from './http/sign-ins/settings.ts'
import { signedStatement } from './http/sign-ins/saml.ts'
import { signedToken } from './http/sign-ins/token.ts'
import type { HttpSettings } from './http/settings.ts'
import { signInOf } from './sftp/session.ts'
import type { SftpSettings } from './sftp/settings.ts'
import { SqlFailure } from './sql/failure.ts'
import { secretOf as databaseSecret } from './sql/secret.ts'
import type { SqlSettings } from './sql/settings.ts'

type Connection = Pick<ConnectionRow, 'kind' | 'name' | 'settings'>
/** `message`: a whole sentence. It never holds what was given. */
export type SecretLook = { ok: true; certificate: ShownCertificate | null } | { ok: false; message: string }

/** As the way over HTTP sees them. Of a ready connection, the address and the way to sign in come from its description. */
const settingsOnTheWay = ({ kind, settings }: Pick<Connection, 'kind' | 'settings'>): Readonly<Record<string, unknown>> => (kind === 'app' ? { ...openApp(settings) } : settings)
/** Where and how the secret of a Git server is sent, as its programming interface wants it. */
const settingsForLook = (connection: Connection): HttpSettings => (connection.kind === 'git' ? gitWayOf(connection.settings as unknown as GitSettings) : settingsOnTheWay(connection)) as unknown as HttpSettings

/** What a person gives for it. None: it needs no secret. Of a worker, each one is a secret of its own. The bot of a channel has its key there. */
export const partsOf = (connection: Pick<Connection, 'kind' | 'settings'>): SecretPart[] => (connection.settings.sign_in === 'channel' ? [] : partsOfKind(connection.kind, settingsOnTheWay(connection)))

/** Those with which it signs in itself. The passwords of sites on the web are secrets beside them, each with its own name. */
export function ownParts(connection: Pick<Connection, 'kind' | 'settings'>): SecretPart[] {
  const beside = connection.kind === 'web' ? sitesWithSignIn(connection.settings) : []
  return partsOf(connection).filter(({ name }) => !beside.includes(name))
}

/** Whether the secret of before may go on beside a new one. */
export const mayGoOn = (connection: Pick<Connection, 'kind' | 'settings'>): boolean => mayOverlap(connection.kind, settingsOnTheWay(connection))

/** The parts as one text, in which the secret is kept. Of a worker, which has several secrets, ask for each. */
export function secretText(connection: Pick<Connection, 'kind' | 'settings'>, given: Readonly<Record<string, string>>): { text: string } | { part: string; message: string } {
  const parts = ownParts(connection)
  const strange = Object.keys(given).find((name) => !parts.some((part) => part.name === name))
  if (strange !== undefined) return { part: strange, message: 'is nothing that this way to sign in needs' }
  const filled = Object.entries(given).filter(([, value]) => value.trim() !== '')
  const missing = parts.find(({ name, isRequired }) => isRequired && !filled.some(([one]) => one === name))
  if (missing) return { part: missing.name, message: 'is missing' }
  return { text: parts.length === 1 ? filled[0]![1] : JSON.stringify(Object.fromEntries(filled)) }
}

const isOfSecret = (error: unknown): error is Error => error instanceof CallFailure || error instanceof SqlFailure || error instanceof SystemProblem

/** With which certificate it signs in, also one that has ended. Null: with none. `problem`: why nobody can say. */
export function certificateIn(connection: Connection, text: string): { certificate: ShownCertificate | null; problem: string | null } {
  try {
    return { certificate: shownCertificate(connection, text), problem: null }
  } catch (error) {
    if (isOfSecret(error)) return { certificate: null, problem: error.message }
    throw error
  }
}

export async function lookAtSecret(connection: Connection, text: string, now: Date): Promise<SecretLook> {
  try {
    const certificate = shownCertificate(connection, text)
    if (certificate && certificate.until <= now) return { ok: false, message: `The certificate ended on ${day(certificate.until)}. Give one that still holds.` }
    if (certificate && certificate.from > now) return { ok: false, message: `The certificate holds from ${day(certificate.from)} on, and until then every call would be refused. Give it then.` }
    if (connection.kind === 'sql') databaseSecret(connection.settings as unknown as SqlSettings, text)
    else if (connection.kind === 'sftp') signInOf(connection.settings as unknown as SftpSettings, text, `the system "${connection.name}"`)
    else if (connection.kind === 'index') {
      const ofService = settingsOfSecret(connection.settings as unknown as CompanyIndexSettings, text)
      if (ofService) await checkHttp(connection.name, ofService.http, ofService.text, now)
    }
    // the key of the search, which goes into a header
    else if (connection.kind === 'web') usableSecret(text, connection.name)
    else if (connection.kind === 'document_system') checkSecret(connection.settings as unknown as DocumentSystemSettings, text)
    // what a function gets is a matter between it and its system, and so is the password of a graph
    else if (connection.kind !== 'worker' && connection.kind !== 'graph') await checkHttp(connection.name, settingsForLook(connection), text, now)
    return { ok: true, certificate }
  } catch (error) {
    if (isOfSecret(error)) return { ok: false, message: error.message }
    throw error
  }
}

const day = (at: Date): string => at.toISOString().slice(0, 10)
const NOBODY = (): Promise<never> => Promise.reject(new CallFailure('not_sent', 'not_asked', 'Nobody is asked here.'))
const NOTHING = (): void => {}
const isStatement = (signed: SignedTokenSettings | StatementSettings): signed is StatementSettings => 'as' in signed && signed.as === 'saml'
/** These ask a service for a token first. */
const ASKS_FIRST = ['oauth', 'person', 'area', 'aws']

async function checkHttp(name: string, settings: HttpSettings, text: string, now: Date): Promise<void> {
  const { sign_in: signIn } = settings
  const parts = partsIn(settings, text, name)
  const way = typeof signIn === 'string' ? signIn : Object.keys(signIn)[0]!
  // the secret of a client goes into a header or into a form
  for (const part of ['token', 'secret', 'access_key_id', 'secret_access_key', 'session_token'] as const) if (parts[part] !== undefined) usableSecret(parts[part], name)
  const signed: SignedTokenSettings | StatementSettings | undefined = typeof signIn === 'object' && 'oauth' in signIn ? signIn.oauth.signed : undefined
  const key = signed && signingKey(parts, signed.certificate_as !== undefined, name)
  if (signed && isStatement(signed)) signedStatement(signed, key!, { recipient: '', now, system: name })
  else if (signed) signedToken(signed, key!, { usual: {}, now, system: name })
  const access = new SignIns(NOBODY, () => now).of({ settings, secret: text, own: text }, { connection: name, forPerson: way === 'person' ? name : null }, name, NOTHING)
  if (ASKS_FIRST.includes(way)) return
  const signing = await access()
  // a call goes to something below the address, and a key that is a part of the address looks for that
  signing?.signed({ method: 'POST', url: `${settings.url.replace(/\/+$/, '')}/`, headers: new Headers(), body: '', soap: { version: '1.1', header: '', body: '' } }, now, NOTHING)
}
