/**
 * An access to which somebody has agreed on a page of a business system's service (OAuth 2.0 with PKCE): a person for their own account
 * (`person/`), or an administrator for the account of the whole area (`area/`). Both begin, are renewed and end in the same way, and lie in
 * different tables.
 *
 * The tokens lie encrypted in the database, bound to the area, the connection and whose access it is. They leave only to the address for which
 * somebody agreed: after a change of the address or the client in the settings, somebody has to agree again.
 */
import { createHash } from 'node:crypto'
import type { Clock } from '../contracts/index.ts'
import type { Fetch } from '../http/index.ts'
import { isKeyAway } from '../keys/not-here.ts'
import { untilItAnswers } from '../ledger/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { openSecret, type SealedPlace, sealSecret, type SecretsToTry, SecretUnreadable } from '../secrets/index.ts'
import { type AccessRow, type AreaTx, type ConnectionRow, getConnection, isAway, type Store } from '../store/index.ts'
import { CallFailure, SETTINGS_AWAY, whyNoSettings } from './failure.ts'
import { Gate } from './http/gate.ts'
import type { HttpSettings } from './http/settings.ts'
import { breaksLine, showing, trusting } from './http/sign-ins/certificate.ts'
import { clientCertificate, partsIn } from './http/sign-ins/secret.ts'
import { issuerProblem } from './mcp/sign-in/answer.ts'
import { mayGoOn } from './secret-look.ts'
import { type ConsentSignIn, needsNoSecret } from './settings.ts'
import { addressOf } from './sign-in.ts'
import { askForTokens, type GivenTokens, lifeOf, type Signer, TokenRefused, UNTIL_REFUSED } from './token-service.ts'
import { ifUsable, WhichFirst } from './which-first.ts'

/** A renewal keeps a connection to the database while the service is asked. A slow service must not take them all. */
const RENEWALS = { atOnce: 2, perSecond: null }
const RENEW_WITHIN_MS = 30_000
/** Another program that waits for the same row is told by the database after 15 seconds that this takes too long. */
const SERVICE_WITHIN_MS = 10_000

export interface ConsentDeps {
  store: Store
  keys: RuntimeKeys
  /** `AreaSecrets.toTry`: the secret of the client at the service, with the one before while that one goes on. */
  secretOf(areaId: string, name: string): Promise<SecretsToTry>
  fetch: Fetch
  clock: Clock
  /** Where the service sends the browser back to. It has to be registered there. */
  redirectUri: string
  /** For a service that knows this program by its client document. */
  sign?: Signer
}

/** What a browser brought back from the page. `issuer`: who says that the code is from it. */
export interface Came {
  code: string
  verifier: string
  issuer?: string | null
}

/** `none`: nobody has agreed yet. `over`: it ended by itself, and somebody has to agree again. */
export type AccessState = AccessRow['state'] | 'none'

/** What a place for tests gives for one of its made-up accounts. Without `seconds`, it holds until the test is over. */
export interface GivenAccount {
  access: string
  refresh: string | null
  seconds: number | null
}

/** Nothing can leave with this access, and only somebody who agrees (again) can change that. */
export class NoAccess extends CallFailure {
  constructor(
    readonly state: Exclude<AccessState, 'ready'>,
    code: string,
    message: string,
  ) {
    super('not_sent', code, message)
  }
}

/** What is encrypted. */
export interface Kept extends GivenTokens {
  /** For which address and client somebody agreed. */
  of: string
  /** What it may do, in the words of the service, or what was asked for when it says nothing. Missing in what was kept before #2011. */
  scope?: string | null
}

/** What the service gave for the token `before`. */
interface Renewed {
  before: string
  now: Kept
}

interface Asking {
  secret: string | null
  fetch: Fetch
  /** The same with the other one of two secrets, when the service does not take this one. */
  other?: () => Asking
}

/** A connection on which somebody agrees, with the service where they do it. */
export interface Found {
  row: ConnectionRow
  signIn: ConsentSignIn
}

/** Whose access it is, and where it lies. */
export interface Holder {
  connection: string
  /** For the names of the transactions. */
  label: string
  /** What is encrypted is bound to these words. */
  boundTo(areaId: string): SealedPlace
  signInOf(settings: ConnectionRow['settings']): ConsentSignIn | null
  /** Nobody can agree to anything on this connection. */
  noSuch: string
  read(tx: AreaTx, options: { hold: boolean }): Promise<Pick<AccessRow, 'state' | 'sealed'> | null>
  /** Only of one that is ready. False: it is not. */
  change(tx: AreaTx, change: { sealed: NonNullable<AccessRow['sealed']> } | { end: 'over' | 'taken_back' }, at: Date): Promise<boolean>
  /** Whether this still is all that the settings need. Without it, too few rights are no reason to stop: the system says no itself. */
  isEnough?(settings: ConnectionRow['settings'], scope: string | null): boolean
  nothing(state: Exclude<AccessState, 'ready'>): NoAccess
}

export type Exchanged = { kind: 'given'; kept: Kept } | { kind: 'ended' | 'down' | 'wrong'; message: string }

export class Consents {
  private readonly renewing = new Map<string, Promise<Kept>>()
  private readonly exchanging = new Map<string, Promise<Exchanged>>()
  private readonly renewals = new Gate('the sign-in of people')
  private readonly whichFirst: WhichFirst

  constructor(private readonly deps: ConsentDeps) {
    this.whichFirst = new WhichFirst(() => deps.clock.now())
  }

  async find(tx: AreaTx, { connection, signInOf }: Pick<Holder, 'connection' | 'signInOf'>): Promise<Found | null> {
    const row = await getConnection(tx, connection)
    const signIn = row && signInOf(row.settings)
    return row && signIn && { row, signIn }
  }

  /** Where the browser goes, so that somebody agrees. The challenge is of PKCE (S256). */
  urlOf({ signIn: { authorize_url, client_id, scope, audience, resource, extra, knowsNoPkce } }: Found, { state, challenge }: { state: string; challenge: string }): string {
    const url = new URL(authorize_url)
    const asks = { ...extra, response_type: 'code', client_id, redirect_uri: this.deps.redirectUri, scope, ...(audience !== undefined && { audience }), resource, state, ...(!knowsNoPkce && { code_challenge: challenge, code_challenge_method: 'S256' }) }
    for (const [name, value] of Object.entries(asks)) if (value !== undefined) url.searchParams.set(name, value)
    return url.href
  }

  /** Why what a browser brought back is not from the service of this connection, or null. Then nobody uses anything of it, also not its error. */
  problemOfAnswer({ signIn: { issuer, tells_issuer } }: Found, said: string | null): string | null {
    return issuerProblem({ expected: issuer ?? null, tellsIssuer: tells_issuer === true, said })
  }

  /**
   * What the service gives for the code that the browser brought back. A page that somebody loads again while it is still coming brings the code a
   * second time. Both get the one answer: a service may end everything that it gave for a code that comes twice (RFC 6749, 4.1.2).
   */
  async exchange(areaId: string, found: Found, came: Came): Promise<Exchanged> {
    const foreign = this.problemOfAnswer(found, came.issuer ?? null)
    if (foreign !== null) return { kind: 'wrong', message: foreign }
    const key = createHash('sha256').update(JSON.stringify([areaId, found.row.name, came.code, came.verifier])).digest('hex')
    let exchanging = this.exchanging.get(key)
    if (!exchanging) {
      exchanging = this.exchanged(areaId, found, came).finally(() => this.exchanging.delete(key))
      this.exchanging.set(key, exchanging)
    }
    return exchanging
  }

  private async exchanged(areaId: string, found: Found, { code, verifier }: Came): Promise<Exchanged> {
    try {
      const given = await this.asked(found, await this.clientOf(areaId, found.row), { grant_type: 'authorization_code', code, redirect_uri: this.deps.redirectUri, ...(!found.signIn.knowsNoPkce && { code_verifier: verifier }) })
      const { isEndGuessed, ...tokens } = given
      // nobody has to agree again after a guess: ClickUp and an OAuth app of GitHub give tokens without an end, and nothing to renew them with
      return { kind: 'given', kept: { ...tokens, ...(isEndGuessed && tokens.refresh === null && UNTIL_REFUSED), of: fingerprint(found), scope: scopeOf(found, given, found.signIn.scope ?? null) } }
    } catch (error) {
      if (!(error instanceof CallFailure)) throw error
      return { kind: error instanceof TokenRefused && error.isOver ? 'ended' : error.mayPass ? 'down' : 'wrong', message: error.message }
    }
  }

  /** For a test of a package, where a made-up service has given it without a page. */
  keptOf(found: Found, { access, refresh, seconds }: GivenAccount): Kept {
    const life = seconds === null ? UNTIL_REFUSED : lifeOf(seconds, this.deps.clock.now())
    return { access, refresh, ...life, of: fingerprint(found), scope: null }
  }

  sealed(areaId: string, holder: Pick<Holder, 'boundTo'>, kept: Kept): NonNullable<AccessRow['sealed']> {
    return sealSecret(this.deps.keys, holder.boundTo(areaId), JSON.stringify(kept))
  }

  /** What a call signs in with. `refused`: the system did not accept this token. Rejects with a `CallFailure`. */
  async accessOf(areaId: string, holder: Holder, refused: string | null = null): Promise<Kept> {
    const kept = await this.deps.store.inArea(areaId, (tx) => this.keptIn(tx, holder), `${holder.label}.read`)
    if (this.holds(kept, refused)) return kept
    const key = JSON.stringify([areaId, ...holder.boundTo(areaId)])
    let renewing = this.renewing.get(key)
    if (!renewing) {
      renewing = this.renew(areaId, holder, refused, kept.found).finally(() => this.renewing.delete(key))
      this.renewing.set(key, renewing)
    }
    return renewing
  }

  /** How it stands and what it may do, without a question to the service. */
  async stateOf(tx: AreaTx, holder: Holder): Promise<{ state: AccessState; scope: string | null }> {
    try {
      const { scope = null } = await this.keptIn(tx, holder)
      return { state: 'ready', scope }
    } catch (error) {
      if (error instanceof NoAccess) return { state: error.state, scope: null }
      // only this program lacks the key at the moment
      if (isKeyAway(error)) return { state: 'ready', scope: null }
      throw error
    }
  }

  /** What is kept, or the reason why there is nothing to use. */
  private async keptIn(tx: AreaTx, holder: Holder, { hold = false } = {}): Promise<Kept & { found: Found }> {
    const found = await this.find(tx, holder)
    if (!found) throw new CallFailure('not_sent', 'bad_connection', holder.noSuch)
    const access = await holder.read(tx, { hold })
    if (!access) throw holder.nothing('none')
    if (access.state !== 'ready' || !access.sealed) throw holder.nothing(access.state === 'taken_back' ? 'taken_back' : 'over')
    try {
      const kept = JSON.parse(openSecret(this.deps.keys, holder.boundTo(tx.area), access.sealed)) as Kept
      if (kept.of === fingerprint(found) && holder.isEnough?.(found.row.settings, kept.scope ?? null) !== false) return { ...kept, found }
    } catch (error) {
      if (!(error instanceof SecretUnreadable)) throw error
      // nobody has to connect their account again for that
      if (isKeyAway(error)) throw error
    }
    // nobody has the key any more, or the address is another one than somebody agreed to, or more is needed by now
    throw holder.nothing('over')
  }

  private holds({ access, renewAt }: Kept, refused: string | null): boolean {
    return access !== refused && this.deps.clock.now().getTime() < renewAt
  }

  /**
   * The row is held until the answer is written: with a refresh token that holds only once, two questions at the same time would end the access.
   * The secret of the client is read before that, because it takes a connection to the database too: whoever waits for a second one while
   * holding the first can wait for others who do the same.
   *
   * When the database breaks before the answer is written, the service may have forgotten the old refresh token already. So the answer is
   * kept here and written when the database is back.
   */
  private async renew(areaId: string, holder: Holder, refused: string | null, { row }: Found): Promise<Kept> {
    const { store, clock } = this.deps
    const { connection, label } = holder
    const leave = await this.renewals.enter(RENEWALS, AbortSignal.timeout(RENEW_WITHIN_MS)).catch(() => {
      throw new CallFailure('not_sent', 'sign_in_not_possible', `The service that signs in to "${connection}" is too slow at the moment.`, true)
    })
    // a secret that cannot be read is no hindrance as long as the old token holds
    const client = await this.clientOf(areaId, row).then((value) => () => value, (error: unknown) => () => { throw error })
    let asking: Promise<Renewed> | null = null
    const renewed = await store.inArea(areaId, async (tx): Promise<Kept | null> => {
      const { found, ...kept } = await this.keptIn(tx, holder, { hold: true })
      if (this.holds(kept, refused)) return kept
      const stillHolds = kept.access !== refused && clock.now().getTime() < kept.endsAt
      let news: Renewed | null = null
      try {
        if (kept.refresh !== null) {
          if (found.row.secret !== row.secret) throw new CallFailure('not_sent', SETTINGS_AWAY, `The settings of the connection "${connection}" have just changed.`, true)
          asking = this.asked(found, client(), { grant_type: 'refresh_token', refresh_token: kept.refresh })
            .then(({ isEndGuessed: _, ...given }) => ({ before: kept.access, now: { ...given, refresh: given.refresh ?? kept.refresh, of: kept.of, scope: scopeOf(found, given, kept.scope ?? null) } }))
          news = await asking
        }
      } catch (error) {
        if (!(error instanceof TokenRefused && error.isOver) && !stillHolds) throw error
      }
      if (news) await this.write(tx, holder, news.now)
      if (news || stillHolds) return news?.now ?? kept
      await holder.change(tx, { end: 'over' }, clock.now())
      return null
    }, `${label}.renew`)
      .catch(async (error: unknown) => {
        // the transaction can be over before the service has answered
        const news = isAway(error) && asking ? await asking.catch(() => null) : null
        if (news === null) throw error
        return this.writeLate(areaId, holder, news)
      })
      .finally(leave)
    // thrown only here, because the end of the access has to be written
    if (renewed === null) throw holder.nothing('over')
    return renewed
  }

  private async write(tx: AreaTx, holder: Holder, now: Kept): Promise<void> {
    await holder.change(tx, { sealed: this.sealed(tx.area, holder, now) }, this.deps.clock.now())
  }

  /** Writes the new tokens when the database is back, and gives those that hold then. What happened to the access meanwhile comes first. */
  private async writeLate(areaId: string, holder: Holder, news: Renewed): Promise<Kept> {
    const { store, clock } = this.deps
    const late = await untilItAnswers({ clock, signal: new AbortController().signal }, () =>
      store.inArea(areaId, async (tx) => {
        const kept = await this.keptIn(tx, holder, { hold: true }).catch((error: unknown) => {
          if (error instanceof CallFailure) return error
          throw error
        })
        // somebody took it back, or it is not for this address any more
        if (kept instanceof CallFailure) return kept
        // another program was faster, or this was written and nobody heard so
        if (kept.access !== news.before) return kept
        await this.write(tx, holder, news.now)
        return news.now
      }, `${holder.label}.renewed_late`))
    if (late instanceof CallFailure) throw late
    return late
  }

  /** What the Runtime proves itself with at the service: a secret, and on the line a certificate, when the connection shows one. */
  private async clientOf(areaId: string, row: ConnectionRow): Promise<Asking> {
    const fetch = typeof row.settings.url === 'string' ? trusting(this.deps.fetch, row.settings as Pick<HttpSettings, 'url' | 'ca'>) : this.deps.fetch
    if (needsNoSecret(row.settings)) return { secret: null, fetch }
    if (row.secret === null) throw new CallFailure('not_sent', 'no_secret', `The connection "${row.name}" needs the secret of its client, and none is stored.`)
    let secrets: SecretsToTry
    try {
      secrets = await this.deps.secretOf(areaId, row.secret)
    } catch (error) {
      const { code, message, mayPass } = whyNoSettings(error, row.name, 'The secret')
      throw new CallFailure('not_sent', code, message, mayPass)
    }
    const withOne = (secret: string): Asking => {
      if (row.settings.client_certificate !== true) return { secret, fetch }
      const system = `"${row.name}"`
      const parts = partsIn(row.settings, secret, system)
      return { secret: parts.secret ?? null, fetch: showing(fetch, clientCertificate(parts, system)) }
    }
    const { value, old } = secrets
    const before = old && mayGoOn(row) ? ifUsable(() => withOne(old.value)) : null
    if (!old || !before) return withOne(value)
    const key = WhichFirst.keyOf(row.name, value, old)
    const isOldFirst = this.whichFirst.isOld(key)
    const other = (): Asking => {
      this.whichFirst.refused(key, isOldFirst ? 'old' : 'new', old)
      return isOldFirst ? withOne(value) : before
    }
    return { ...(isOldFirst ? before : withOne(value)), other }
  }

  private async asked(found: Found, { secret, fetch, other }: Asking, grant: Record<string, string>): Promise<GivenTokens> {
    const { row, signIn } = found
    let isLineBroken = false
    const line: Fetch = (input, init) =>
      fetch(input, init).catch((error: unknown) => {
        isLineBroken = row.settings.client_certificate === true && breaksLine(error)
        throw error
      })
    try {
      return await askForTokens({ settings: signIn, secret, system: `"${row.name}"` }, grant, { fetch: line, now: () => this.deps.clock.now(), sign: this.deps.sign, withinMs: SERVICE_WITHIN_MS })
    } catch (error) {
      // a service looks at the client first, so nothing of the grant is used up
      if (!other || !(isLineBroken || (error instanceof TokenRefused && error.isOfClient))) throw error
      return this.asked(found, other(), grant)
    }
  }
}

const fingerprint = ({ row, signIn }: Found): string => createHash('sha256').update(JSON.stringify([row.kind, addressOf(row.settings), signIn.token_url, signIn.client_id, ...(signIn.issuer === undefined ? [] : [signIn.issuer])])).digest('hex')

/** What the access may do. A service that says nothing has given what was asked for (RFC 6749, 5.1), or left it as it was at a renewal (6). */
const scopeOf = ({ signIn }: Found, { scope }: Pick<GivenTokens, 'scope'>, before: string | null): string | null => (signIn.asksOtherwise ? null : ((signIn.saysNoRights ? null : scope) ?? before))
