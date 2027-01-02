/**
 * The key in the customer's own cloud account (CTL-9, docs/cloud/customer-keys.md): how the platform signs in there, and what it does with the key.
 *
 * It has no account at any cloud and no password. It signs a token with a subject that only this organisation gets (`customerKeySubject`), the customer's cloud
 * trusts that subject for one role, and the role may wrap and unwrap with one key. Every one of these calls stands in the customer's own record.
 *
 * The providers themselves are those of the platform's own key (modules/keys), each with the customer's sign-in.
 */
import { type CustomerKeySettings, customerKeySubject, IDENTITY_TOKEN_TYPE, type KeyCheck, type KeyCheckFault, type KeyCheckStep, signInOfKey, usualAudience } from '@nexgile/platform-client'
import { randomBytes } from 'node:crypto'
import type { AppDeps } from '../../http/deps.ts'
import { askWith, type AskDeps, type Asked, type CloudPass, exchange } from '../cloud-sign-ins/exchange.ts'
import { isPublicIssuer } from '../cloud-sign-ins/check.ts'
import { identityIssuer } from '../cloud-sign-ins/tokens.ts'
import { leave } from '../installation/gate.ts'
import { awsKmsClient, AwsKmsKey } from '../keys/aws-kms.ts'
import { AzureKeyVaultKey, azureKeyVaultScope } from '../keys/azure-key-vault.ts'
import { GcpKmsKey } from '../keys/gcp-kms.ts'
import type { CloudKeys } from '../keys/signing.ts'
import { isKeyUnavailable, type KeyProvider, type WrappedKey } from '../keys/provider.ts'

/** Each answer of the key service has to come within this time; it is asked up to three times. */
export const KEY_CALL_MS = 5_000
/** A sign-in is used until so long before its end, and never longer than `PASS_MOST_MS`: a cloud lets one go on that was given before the right was taken away. */
const PASS_SLACK_MS = 60_000
const PASS_MOST_MS = 5 * 60_000
const TOKEN_SECONDS = 900
/** As the tokens of a workspace: clouds refuse one from the future. */
const CLOCK_SLACK_SECONDS = 180
/** Nobody has this name: `~` stands in no name of an organisation. */
const NOBODY = 'org:~nobody:customer-key'

export interface CloudDeps extends AskDeps {
  now: () => number
  config: Pick<AppDeps['config'], 'publicUrl' | 'identityIssuer' | 'cloudsFakeUrl'>
  identity: Pick<CloudKeys, 'ready' | 'sign'>
}

export interface KeyPlace {
  orgId: string
  /** The name of the organisation in tokens (`fixIdentityName`). */
  organization: string
  settings: CustomerKeySettings
}

/**
 * The customer's key did not do what it was asked. `isRefusal`: the customer's cloud said no, so that is how they want it; else nobody answered, or it had too much
 * to do, and it may work in a moment.
 */
export class CustomerKeyError extends Error {
  override readonly name = 'CustomerKeyError'
  constructor(readonly fault: KeyCheckFault, readonly said: string | null) {
    super(`The organisation's own key cannot be used (${fault})`)
  }
  get isRefusal(): boolean {
    return !WAITS.has(this.fault)
  }
}
const WAITS: ReadonlySet<KeyCheckFault> = new Set(['no_answer', 'too_many_calls', 'not_public', 'other'])

/** What the codes of the three key services mean. What is not here says nothing certain, so nobody is shut out for it at once. */
const FAULTS: ReadonlyArray<[RegExp, KeyCheckFault]> = [
  [/Throttl|TooManyRequests|LimitExceeded|RESOURCE_EXHAUSTED|status_429/i, 'too_many_calls'],
  // a key that waits for its deletion answers as one that is switched off
  [/Disabled|FAILED_PRECONDITION|InvalidState|key_disabled/i, 'switched_off'],
  [/NotFound|NOT_FOUND|status_404/i, 'not_there'],
  [/AccessDenied|PERMISSION_DENIED|Forbidden|Unauthorized|UNAUTHENTICATED|UnrecognizedClient|InvalidClientToken|ExpiredToken|InvalidSignature|status_40[13]/i, 'no_right'],
  [/timeout|status_5\d\d|unreachable|refused|reset|dns|network|Internal|UNAVAILABLE|DependencyTimeout|error/i, 'no_answer'],
]
export const faultOf = (code: string): KeyCheckFault => FAULTS.find(([pattern]) => pattern.test(code))?.[1] ?? 'other'

function errorOf(err: unknown): CustomerKeyError {
  if (err instanceof CustomerKeyError) return err
  if (!isKeyUnavailable(err)) throw err
  // what was wrapped does not open any more: the version that wrapped it is gone for good
  if (err.reason === 'decrypt_failed') return new CustomerKeyError('not_there', null)
  return new CustomerKeyError(faultOf(err.code ?? ''), err.code ?? null)
}

/** One key of one organisation: signs in when it has to, and keeps the sign-in as long as the cloud lets it. */
export class CustomerKeyAt {
  private pass: CloudPass | null = null
  private passUntil = 0
  private signingIn: Promise<CloudPass> | null = null
  private provider: KeyProvider | null = null

  constructor(private readonly deps: CloudDeps, readonly place: KeyPlace) {}

  private async token(subject: string): Promise<string> {
    const now = Math.floor(this.deps.now() / 1000)
    const iat = now - CLOCK_SLACK_SECONDS
    await this.deps.identity.ready()
    return this.deps.identity.sign(
      {
        iss: identityIssuer(this.deps.config), sub: subject, aud: usualAudience(signInOfKey(this.place.settings))!,
        iat, nbf: iat, exp: now + TOKEN_SECONDS, jti: Bun.randomUUIDv7(),
        ...(subject !== NOBODY && { organization: this.place.organization, organization_id: this.place.orgId }),
        purpose: 'customer_key',
      },
      { typ: IDENTITY_TOKEN_TYPE, maxLifetimeSeconds: TOKEN_SECONDS + CLOCK_SLACK_SECONDS },
    )
  }

  private async show(subject: string): Promise<{ asked: Asked; pass: CloudPass | null }> {
    const { deps, place: { settings } } = this
    if (!deps.config.cloudsFakeUrl && !isPublicIssuer(identityIssuer(deps.config))) throw new CustomerKeyError('not_public', null)
    const token = await this.token(subject)
    try {
      return await exchange(askWith(deps, 'key'), signInOfKey(settings), token, { as: 'nexgile-customer-key', now: deps.now(), ...(settings.cloud === 'azure' && { scope: azureKeyVaultScope(settings.key) }) })
    } catch {
      throw new CustomerKeyError('no_answer', null)
    }
  }

  /** Signs in again, whatever there is: only so the platform learns that the customer's cloud does not let it in any more. */
  async signIn(): Promise<void> {
    this.pass = null
    await this.signedIn()
  }

  private async signedIn(): Promise<CloudPass> {
    if (this.pass && this.passUntil > this.deps.now()) return this.pass
    this.signingIn ??= (async () => {
      const { asked, pass } = await this.show(customerKeySubject(this.place.organization))
      if (!pass) throw new CustomerKeyError(asked.result === 'away' ? 'no_answer' : 'sign_in_refused', asked.said)
      this.provider = null
      this.passUntil = Math.min(pass.until - PASS_SLACK_MS, this.deps.now() + PASS_MOST_MS)
      return (this.pass = pass)
    })().finally(() => { this.signingIn = null })
    return this.signingIn
  }

  private async key(): Promise<KeyProvider> {
    const pass = await this.signedIn()
    return (this.provider ??= providerOf(this.deps, this.place.settings, pass, async () => {
      const now = await this.signedIn()
      return now.cloud === 'aws' ? '' : now.token
    }))
  }

  /** Whether somebody who is not this organisation gets as far as its key. Google lets many sign in, and asks at the key who it is. */
  private async takesAnybody(): Promise<boolean> {
    const { pass } = await this.show(NOBODY)
    if (!pass) return false
    try {
      await providerOf(this.deps, this.place.settings, pass, async () => (pass.cloud === 'aws' ? '' : pass.token)).wrap(new Uint8Array(randomBytes(32)), checkAad(this.place.orgId))
      return true
    } catch (err) {
      const said = errorOf(err)
      if (said.isRefusal) return false
      throw said
    }
  }

  async wrap(dek: Uint8Array, aad: string): Promise<WrappedKey> {
    try {
      return await (await this.key()).wrap(dek, aad)
    } catch (err) {
      throw errorOf(err)
    }
  }

  async unwrap(wrapped: WrappedKey, aad: string): Promise<Uint8Array> {
    try {
      return await (await this.key()).unwrap(wrapped, aad)
    } catch (err) {
      throw errorOf(err)
    }
  }

  /** Wraps something and unwraps it, for an organisation that has no data key yet. */
  async tryOut(): Promise<void> {
    const aad = checkAad(this.place.orgId)
    await this.unwrap(await this.wrap(new Uint8Array(randomBytes(32)), aad), aad)
  }

  /** **Check** on the page. Never throws for what the cloud says. */
  async check(): Promise<KeyCheck> {
    const began = performance.now()
    const at = new Date(this.deps.now()).toISOString()
    const did: KeyCheckStep[] = []
    let step: KeyCheckStep = 'sign_in'
    const answer = (failed: KeyCheck['failed']): KeyCheck => ({ at, did, failed, ms: Math.round(performance.now() - began) })
    try {
      await this.signIn()
      did.push(step)
      step = 'only_you'
      // a rule that says `org:*` lets in every organisation at Nexgile, so somebody else could name this key as theirs
      if (await this.takesAnybody()) throw new CustomerKeyError('lets_in_others', null)
      did.push(step)
      step = 'wrap'
      const tried = new Uint8Array(randomBytes(32))
      const aad = checkAad(this.place.orgId)
      const wrapped = await this.wrap(tried, aad)
      did.push(step)
      step = 'unwrap'
      const back = await this.unwrap(wrapped, aad)
      if (Buffer.compare(back, tried) !== 0) throw new CustomerKeyError('other', null)
      did.push(step)
      step = 'bound'
      if (await opensElsewhere(this, wrapped, this.place.orgId)) throw new CustomerKeyError('other', null)
      did.push(step)
      return answer(null)
    } catch (err) {
      if (!(err instanceof CustomerKeyError)) throw err
      return answer({ step, fault: err.fault, said: err.said })
    }
  }
}

/** As the data keys of the organisation are named (`orgKeyAad`), with a version that none has: so a rule for the one holds for the other. */
const checkAad = (orgId: string): string => `org-key:${orgId}:0`

async function opensElsewhere(key: CustomerKeyAt, wrapped: WrappedKey, orgId: string): Promise<boolean> {
  try {
    await key.unwrap(wrapped, `org-key:${orgId}:other`)
    return true
  } catch (err) {
    if (err instanceof CustomerKeyError && err.isRefusal) return false
    throw err
  }
}

function providerOf(deps: CloudDeps, settings: CustomerKeySettings, pass: CloudPass, token: () => Promise<string>): KeyProvider {
  leave('own_cloud')
  const fake = deps.config.cloudsFakeUrl?.replace(/\/+$/, '')
  // a developer's machine: the made-up clouds answer under the name of the real host (infra/dev/fake-clouds.ts)
  const at = (host: string): string | null => (fake ? `${fake}/${host}` : null)
  switch (settings.cloud) {
    case 'aws': {
      if (pass.cloud !== 'aws') throw new TypeError('a sign-in of another cloud')
      const [, partition, , region] = settings.key.split(':') as [string, string, string, string]
      const { accessKeyId, secretAccessKey, sessionToken } = pass
      return new AwsKmsKey(settings.key, awsKmsClient(region, { endpoint: at(`kms.${region}.amazonaws.com${partition === 'aws-cn' ? '.cn' : ''}`), timeoutMs: KEY_CALL_MS, credentials: { accessKeyId, secretAccessKey, sessionToken } }), KEY_CALL_MS)
    }
    case 'google':
      return new GcpKmsKey(settings.key, { endpoint: at('cloudkms.googleapis.com'), tokens: { token }, timeoutMs: KEY_CALL_MS })
    case 'azure':
      return new AzureKeyVaultKey(settings.key, {
        credentials: { token },
        timeoutMs: KEY_CALL_MS,
        now: deps.now,
        ...(fake && { fetch: ((url: string, init?: RequestInit) => fetch(`${fake}/${url.replace(/^https:\/\//, '')}`, init)) as typeof fetch }),
      })
  }
}
