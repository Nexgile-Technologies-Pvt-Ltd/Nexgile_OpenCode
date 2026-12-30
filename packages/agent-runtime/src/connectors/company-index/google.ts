/**
 * The sign-in to a store at Google: with the role of this machine, with the key of a service account, or with that key in the name of the person who
 * asks. Read on 30 December 2026:
 * - the key of a service account, and "sub" for a person: https://developers.google.com/identity/protocols/oauth2/service-account
 * - a machine outside of Google, without a key: https://google.aip.dev/auth/4117
 */
import { CallFailure, networkFailure, SIGN_IN_NEEDED } from '../failure.ts'
import { encryptionProblem } from '../settings.ts'
import { type GoogleAccess, googleAccess, GoogleAccessProblem } from '../../models/google-access.ts'
import { isKeyFileOfGoogle } from '../sql/secret.ts'
import type { LineParts, OpenConnection } from './line.ts'
import { aboutStore, type CompanyIndexSettings, wayOf } from './settings.ts'

const SIGN_IN_MS = 10_000

export const isAtGoogle = ({ store }: Pick<CompanyIndexSettings, 'store'>): boolean => aboutStore(store).google !== undefined

/** The key file as Google makes it, or a sentence without anything of it. Where its token comes from stands in the file, and what is signed goes there. */
export function keyFileOf({ url, tls, store }: CompanyIndexSettings, secret: string | null): string {
  const { title } = aboutStore(store)
  if (secret === null) throw new CallFailure('not_sent', 'no_secret', `The connection to ${title} needs the key of a service account, and none is stored.`)
  if (!isKeyFileOfGoogle(secret, { host: url === undefined ? undefined : new URL(url).hostname, isHidden: (address) => encryptionProblem(address, tls) === null })) {
    throw new CallFailure('not_sent', 'bad_secret', 'The secret of this connection has to be the key file of a service account, as Google gives it: JSON with "client_email", "private_key" and a "token_uri" of Google.')
  }
  return secret
}

/** Tokens of all areas, kept while they hold. */
export class GoogleTokens {
  private access: GoogleAccess | null = null
  /** The last one of each account and person, and whether it was refused. */
  private readonly given = new Map<string, { token: string; isRefused: boolean }>()
  /** Why nobody answered, which the sign-in does not tell apart. */
  private lost: CallFailure | null = null

  constructor(private readonly parts: LineParts) {}

  /** With `old`, the key of before is used as long as Google does not know the new one. */
  async of({ settings, secret, old = null }: OpenConnection, as: string | null = null): Promise<string> {
    const account = wayOf(settings.sign_in) === 'machine' ? null : keyFileOf(settings, secret)
    try {
      return await this.token(settings, account, as)
    } catch (error) {
      if (!(error instanceof CallFailure) || error.code !== SIGN_IN_NEEDED || !old || account === null) throw error
      return this.token(settings, keyFileOf(settings, old.value), as)
    }
  }

  private async token(settings: CompanyIndexSettings, account: string | null, as: string | null): Promise<string> {
    const { fetch = globalThis.fetch, now = () => new Date(), env } = this.parts
    this.access ??= googleAccess({
      clock: { now }, ...(env && { env }),
      fetch: async (input, init) => {
        try {
          this.lost = null
          return await fetch(input, init)
        } catch (error) {
          if (!init?.signal?.aborted) this.lost = networkFailure(error, 'The sign-in of Google')
          throw error
        }
      },
    })
    const key = JSON.stringify([account, as])
    const before = this.given.get(key)
    try {
      const token = await this.access.token(account, AbortSignal.timeout(SIGN_IN_MS), { as, refused: before?.isRefused ? before.token : null })
      this.given.set(key, { token, isRefused: false })
      return token
    } catch (error) {
      if (!(error instanceof GoogleAccessProblem)) throw new CallFailure('not_sent', 'timeout', 'The sign-in of Google does not answer.', true)
      const isMachine = account === null
      if (error.status === 401 || error.status === 403 || (isMachine && error.status === 404)) throw new CallFailure('refused', SIGN_IN_NEEDED, `${error.message} ${helpFor(settings, isMachine, as)}`)
      if (this.lost !== null) throw this.lost
      throw new CallFailure('not_known', 'system_away', error.message, true)
    }
  }

  /** The one that was given last was not accepted. False: none was given. */
  refused({ settings, secret }: OpenConnection, as: string | null = null): boolean {
    const account = wayOf(settings.sign_in) === 'machine' ? null : secret
    const one = this.given.get(JSON.stringify([account, as]))
    if (!one || one.isRefused) return false
    one.isRefused = true
    return true
  }
}

const helpFor = ({ project }: CompanyIndexSettings, isMachine: boolean, as: string | null): string =>
  as !== null
    ? 'An administrator of the company has to allow this service account to act in the name of people (domain-wide delegation), with the scope https://www.googleapis.com/auth/cloud-platform.'
    : isMachine
    ? `Give the machine of the Runtime a service account that may use the project "${project}", name its file for workload identity federation in GOOGLE_APPLICATION_CREDENTIALS, or sign in with the key of a service account.`
    : 'Look at the service account in the console of Google: its key can have ended or been deleted.'
