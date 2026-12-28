/**
 * The access of a person to a business system with their own account there (OAuth 2.0 with PKCE), so that the system's own rights hold for
 * what an agent does for them. The person agrees once on a page of the system's service. From then on the access is renewed here, until the
 * service ends it or the person takes it back.
 *
 * The tokens lie encrypted in the database, bound to the area, the connection and the person. They leave only to the address for which the
 * person agreed: after a change of the address or the client in the settings, the person is asked again. (docs/agents/person-access.md)
 */
import { createHash } from 'node:crypto'
import type { Clock, RunScope } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import { isKeyAway } from '../../keys/not-here.ts'
import { untilItAnswers } from '../../ledger/index.ts'
import type { PostgresQuestions } from '../../people/index.ts'
import { addAreaEvent, type RuntimeKeys } from '../../record/index.ts'
import { openSecret, sealSecret, SecretUnreadable } from '../../secrets/index.ts'
import {
  addAccessQuestion, type AreaTx, changePersonAccess, type ConnectionRow, deleteAccessOfGone, getConnection, getPersonAccess, isAway, listAccessQuestions, listAccessQuestionsOfGone, listConnections, listPersonAccess, type PersonAccessRow,
  putPersonAccess, type Store,
} from '../../store/index.ts'
import { CallFailure, NO_PERSON_ACCESS, SETTINGS_AWAY, whyNoSettings } from '../failure.ts'
import { Gate } from '../http/gate.ts'
import { issuerProblem } from '../mcp/sign-in/answer.ts'
import { needsNoSecret, type PersonSignIn } from '../settings.ts'
import { addressOf, personSignInOf } from '../sign-in.ts'
import { askForTokens, type GivenTokens, lifeOf, type Signer, TokenRefused } from '../token-service.ts'

/** So long a run waits for a person, who is reminded once in the middle of it. */
const WAIT_MS = 14 * 86_400_000
/** How often one request may ask the same person, when the access ends again each time. */
const MOST_QUESTIONS = 5
/** A renewal keeps a connection to the database while the service is asked. A slow service must not take them all. */
const RENEWALS = { atOnce: 2, perSecond: null }
const RENEW_WITHIN_MS = 30_000
/** Another program that waits for the same row is told by the database after 15 seconds that this takes too long. */
const SERVICE_WITHIN_MS = 10_000

export interface PersonAccessDeps {
  store: Store
  questions: Pick<PostgresQuestions, 'ask' | 'answer' | 'end'>
  keys: RuntimeKeys
  /** `AreaSecrets.read`: the secret of the client at the service. */
  secretOf(areaId: string, name: string): Promise<string>
  fetch: Fetch
  clock: Clock
  /** Where the service sends the browser back to. It has to be registered there. */
  redirectUri: string
  /** For a service that knows this program by its client document. */
  sign?: Signer
  /** The page of this program that begins it, for the text of a question. */
  linkTo(areaId: string, connection: string): string
}

/** `none`: never connected. `over`: it ended by itself, and the person has to agree again. */
export type AccessState = PersonAccessRow['state'] | 'none'

export interface OwnAccess {
  connection: string
  state: AccessState
  /** When the person agreed the last time. */
  connectedAt: Date | null
}

/**
 * How it went when a person came back from the service. `gone`: nobody connects an account of their own to this any more. `ended`: the code
 * was used before, or is too old. `wrong`: the service and the settings do not fit together. `message` is for the log.
 */
export type Connected = { kind: 'connected' } | { kind: 'gone' | 'ended' | 'down' | 'wrong'; message: string }

export type Asked = { kind: 'ready' } | { kind: 'needs_access'; questionId: string } | { kind: 'no'; message: string }

/** What a place for tests gives for one of its made-up accounts. Without `seconds`, it holds until the test is over. */
export interface GivenAccount {
  access: string
  refresh: string | null
  seconds: number | null
}

/** The person has to agree (again), or does not want to. */
class NoAccess extends CallFailure {
  constructor(
    readonly state: Exclude<AccessState, 'ready'>,
    connection: string,
  ) {
    super('not_sent', NO_PERSON_ACCESS, { none: `This person has not connected their account of "${connection}".`, over: `The access of this person to "${connection}" is over. They have to connect their account again.`, taken_back: `This person has taken back the access to "${connection}".` }[state])
  }
}

/** What is encrypted. `of`: for which address and client the person agreed. */
interface Kept extends GivenTokens {
  of: string
}

/** What the service gave for the token `before`. */
interface Renewed {
  before: string
  now: Kept
}

interface Found {
  row: ConnectionRow
  signIn: PersonSignIn
}

export class PersonAccess {
  private readonly renewing = new Map<string, Promise<string>>()
  private readonly renewals = new Gate('the sign-in of people')

  constructor(private readonly deps: PersonAccessDeps) {}

  /** The connections of the area on which each person uses an account of their own, and how it stands with this person. */
  async list(areaId: string, personId: string): Promise<OwnAccess[]> {
    const [connections, known] = await this.deps.store.inArea(areaId, async (tx) => [await listConnections(tx), await listPersonAccess(tx, personId)] as const, 'person_access.list')
    return connections
      .filter(({ settings }) => personSignInOf(settings))
      .map(({ name }) => {
        const access = known.find(({ connection }) => connection === name)
        return { connection: name, state: access?.state ?? 'none', connectedAt: access?.connectedAt ?? null }
      })
  }

  /** Where the browser goes, so that the person agrees. Null: nobody connects an account of their own to this. The challenge is of PKCE (S256). */
  async begin(areaId: string, connection: string, { state, challenge }: { state: string; challenge: string }): Promise<string | null> {
    const found = await this.deps.store.inArea(areaId, (tx) => findIn(tx, connection), 'person_access.begin')
    if (!found) return null
    const { authorize_url, client_id, scope, audience, resource, extra } = found.signIn
    const url = new URL(authorize_url)
    const asks = { ...extra, response_type: 'code', client_id, redirect_uri: this.deps.redirectUri, scope, audience, resource, state, code_challenge: challenge, code_challenge_method: 'S256' }
    for (const [name, value] of Object.entries(asks)) if (value !== undefined) url.searchParams.set(name, value)
    return url.href
  }

  /** Why what a browser brought back is not from the service of this connection, or null. Then nobody uses anything of it, also not its error. */
  async problemOfAnswer(areaId: string, connection: string, issuer: string | null): Promise<string | null> {
    const found = await this.deps.store.inArea(areaId, (tx) => findIn(tx, connection), 'person_access.answer')
    return found && issuerProblem({ expected: found.signIn.issuer ?? null, tellsIssuer: found.signIn.tells_issuer === true, said: issuer })
  }

  /** The person has agreed, and the browser brought this code back. The runs that wait for it go on. `issuer`: who says that the code is from it. */
  async complete(areaId: string, connection: string, personId: string, { code, verifier, issuer = null }: { code: string; verifier: string; issuer?: string | null }): Promise<Connected> {
    const { store, clock, redirectUri } = this.deps
    const found = await store.inArea(areaId, (tx) => findIn(tx, connection), 'person_access.complete')
    if (!found) return { kind: 'gone', message: `Nobody connects an account of their own to "${connection}".` }
    const foreign = issuerProblem({ expected: found.signIn.issuer ?? null, tellsIssuer: found.signIn.tells_issuer === true, said: issuer })
    if (foreign !== null) return { kind: 'wrong', message: foreign }
    let given: GivenTokens
    try {
      given = await this.asked(found, await this.clientSecret(areaId, found.row), { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier })
    } catch (error) {
      if (!(error instanceof CallFailure)) throw error
      return { kind: error instanceof TokenRefused && error.isOver ? 'ended' : error.mayPass ? 'down' : 'wrong', message: error.message }
    }
    await this.keep(areaId, found, personId, given)
    await this.tellRuns(areaId, connection, personId)
    return { kind: 'connected' }
  }

  /** For a test of a package: its made-up person has agreed, without a page. False: nobody connects an account of their own to this. */
  async give(areaId: string, connection: string, personId: string, { access, refresh, seconds }: GivenAccount): Promise<boolean> {
    const { store, clock } = this.deps
    const found = await store.inArea(areaId, (tx) => findIn(tx, connection), 'person_access.give')
    if (!found) return false
    const life = seconds === null ? { renewAt: Number.MAX_SAFE_INTEGER, endsAt: Number.MAX_SAFE_INTEGER } : lifeOf(seconds, clock.now())
    await this.keep(areaId, found, personId, { access, refresh, ...life })
    return true
  }

  private async keep(areaId: string, found: Found, personId: string, given: GivenTokens): Promise<void> {
    const { store, clock } = this.deps
    const connection = found.row.name
    await store.inArea(areaId, async (tx) => {
      await putPersonAccess(tx, { connection, personId, sealed: this.sealed(areaId, connection, personId, { ...given, of: fingerprint(found) }), at: clock.now() })
      await addAreaEvent(tx, clock, { type: 'access.connected', v: 1, actor: { kind: 'person', id: personId }, details: { connection } })
    }, 'person_access.connected')
  }

  /** From now on nothing leaves for this person. False: there was no access. What the service itself keeps, the person ends there. */
  async takeBack(areaId: string, connection: string, personId: string): Promise<boolean> {
    const { store, clock } = this.deps
    return store.inArea(areaId, async (tx) => {
      // it waits for a renewal that is on its way, so that no new token comes after this
      if (!(await changePersonAccess(tx, connection, personId, { end: 'taken_back' }, clock.now()))) return false
      await addAreaEvent(tx, clock, { type: 'access.taken_back', v: 1, actor: { kind: 'person', id: personId }, details: { connection } })
      return true
    }, 'person_access.taken_back')
  }

  /** The token for a call for this person. `refused`: the system did not accept this one. Rejects with a `CallFailure`. */
  async tokenOf(areaId: string, connection: string, personId: string, refused: string | null = null): Promise<string> {
    const kept = await this.deps.store.inArea(areaId, (tx) => this.keptIn(tx, connection, personId), 'person_access.read')
    if (this.holds(kept, refused)) return kept.access
    const key = JSON.stringify([areaId, connection, personId])
    let renewing = this.renewing.get(key)
    if (!renewing) {
      renewing = this.renew(areaId, connection, personId, refused, kept.found).finally(() => this.renewing.delete(key))
      this.renewing.set(key, renewing)
    }
    return renewing
  }

  /** Whether a call for this person can leave now; an access that is near its end is renewed for that. Rejects when the service does not answer. */
  async look(areaId: string, connection: string, personId: string): Promise<'ready' | 'missing' | 'taken_back'> {
    try {
      await this.tokenOf(areaId, connection, personId)
    } catch (error) {
      if (error instanceof NoAccess) return error.state === 'taken_back' ? 'taken_back' : 'missing'
      // no person can repair that. The connector says what is wrong
      if (!(error instanceof CallFailure && error.code === 'bad_connection')) throw error
    }
    return 'ready'
  }

  /** Asks the person to connect their account, for one request of a run. The same request gives the same question, until it is answered. */
  async ask({ scope, requestKey, connection, personId }: { scope: RunScope; requestKey: string; connection: string; personId: string }): Promise<Asked> {
    const { store, questions, clock, linkTo } = this.deps
    for (let n = 1; n <= MOST_QUESTIONS; n++) {
      const end = new Date(clock.now().getTime() + WAIT_MS).toISOString()
      const question = await questions.ask({
        scope,
        requestKey: `${requestKey}/connect-${n}`,
        title: `Connect your account of ${connection}`,
        text: `This work is done for you, and "${connection}" is used with your own account and your own rights. Open this page and agree there. Then the work goes on by itself:\n${linkTo(scope.areaId, connection)}\n\nSay no here if you do not want that. Then this step is not done.`,
        form: { type: 'object', properties: { connected: { type: 'boolean', title: 'My account is connected' } }, required: ['connected'] },
        people: { role: `person:${personId}`, standInRole: null, deadline: end, end },
      })
      if (question.state === 'answered') {
        if ((question.answer as { connected?: unknown } | null)?.connected === true) continue
        return { kind: 'no', message: `The person did not want to connect their account of "${connection}".` }
      }
      if (question.state !== 'open') return { kind: 'no', message: `The person did not connect their account of "${connection}" in time.` }
      const { questionId } = question
      const isReady = await store.inArea(scope.areaId, async (tx) => {
        await addAccessQuestion(tx, { questionId, connection, personId })
        return (await getPersonAccess(tx, connection, personId))?.state === 'ready'
      }, 'person_access.asked')
      if (!isReady) return { kind: 'needs_access', questionId }
      // the person was faster than the question
      await this.tellRuns(scope.areaId, connection, personId)
      return { kind: 'ready' }
    }
    return { kind: 'no', message: `The person was asked ${MOST_QUESTIONS} times for their account of "${connection}", and it could still not be used.` }
  }

  /** Whoever was turned off or has no role any more: their access is deleted, and no run waits for them any longer. */
  async round(areaId: string): Promise<void> {
    const { store, questions, clock } = this.deps
    const open = await store.inArea(areaId, async (tx) => {
      for (const { connection, personId } of await deleteAccessOfGone(tx)) await addAreaEvent(tx, clock, { type: 'access.deleted', v: 1, actor: { kind: 'system' }, details: { connection, person: personId } })
      return listAccessQuestionsOfGone(tx)
    }, 'person_access.round')
    for (const questionId of open) await questions.end({ areaId, questionId, reason: 'This person has no access to the area any more.' })
  }

  /** What is kept, or the reason why there is nothing to use. */
  private async keptIn(tx: AreaTx, connection: string, personId: string, { hold = false } = {}): Promise<Kept & { found: Found }> {
    const found = await findIn(tx, connection)
    if (!found) throw new CallFailure('not_sent', 'bad_connection', `Nobody connects an account of their own to "${connection}".`)
    const access = await getPersonAccess(tx, connection, personId, { hold })
    if (!access) throw new NoAccess('none', connection)
    if (access.state !== 'ready' || !access.sealed) throw new NoAccess(access.state === 'taken_back' ? 'taken_back' : 'over', connection)
    try {
      const kept = JSON.parse(openSecret(this.deps.keys, ['access', tx.area, connection, personId], access.sealed)) as Kept
      if (kept.of === fingerprint(found)) return { ...kept, found }
    } catch (error) {
      if (!(error instanceof SecretUnreadable)) throw error
      // nobody has to connect their account again for that
      if (isKeyAway(error)) throw error
    }
    // nobody has the key any more, or the address is another one than the person agreed to
    throw new NoAccess('over', connection)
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
  private async renew(areaId: string, connection: string, personId: string, refused: string | null, { row }: Found): Promise<string> {
    const { store, clock } = this.deps
    const leave = await this.renewals.enter(RENEWALS, AbortSignal.timeout(RENEW_WITHIN_MS)).catch(() => {
      throw new CallFailure('not_sent', 'sign_in_not_possible', `The service that signs in to "${connection}" is too slow at the moment.`, true)
    })
    // a secret that cannot be read is no hindrance as long as the old token holds
    const secret = await this.clientSecret(areaId, row).then((value) => () => value, (error: unknown) => () => { throw error })
    let asking: Promise<Renewed> | null = null
    const token = await store.inArea(areaId, async (tx): Promise<string | null> => {
      const { found, ...kept } = await this.keptIn(tx, connection, personId, { hold: true })
      if (this.holds(kept, refused)) return kept.access
      const stillHolds = kept.access !== refused && clock.now().getTime() < kept.endsAt
      let news: Renewed | null = null
      try {
        if (kept.refresh !== null) {
          if (found.row.secret !== row.secret) throw new CallFailure('not_sent', SETTINGS_AWAY, `The settings of the connection "${connection}" have just changed.`, true)
          asking = this.asked(found, secret(), { grant_type: 'refresh_token', refresh_token: kept.refresh })
            .then((given) => ({ before: kept.access, now: { ...given, refresh: given.refresh ?? kept.refresh, of: kept.of } }))
          news = await asking
        }
      } catch (error) {
        if (!(error instanceof TokenRefused && error.isOver) && !stillHolds) throw error
      }
      if (news) await this.write(tx, connection, personId, news)
      if (news || stillHolds) return news?.now.access ?? kept.access
      await changePersonAccess(tx, connection, personId, { end: 'over' }, clock.now())
      return null
    }, 'person_access.renew')
      .catch(async (error: unknown) => {
        // the transaction can be over before the service has answered
        const news = isAway(error) && asking ? await asking.catch(() => null) : null
        if (news === null) throw error
        return this.writeLate(areaId, connection, personId, news)
      })
      .finally(leave)
    // thrown only here, because the end of the access has to be written
    if (token === null) throw new NoAccess('over', connection)
    return token
  }

  private async write(tx: AreaTx, connection: string, personId: string, { now }: Renewed): Promise<void> {
    await changePersonAccess(tx, connection, personId, { sealed: this.sealed(tx.area, connection, personId, now) }, this.deps.clock.now())
  }

  /** Writes the new tokens when the database is back, and gives the token that holds then. What happened to the access meanwhile comes first. */
  private async writeLate(areaId: string, connection: string, personId: string, news: Renewed): Promise<string> {
    const { store, clock } = this.deps
    const token = await untilItAnswers({ clock, signal: new AbortController().signal }, () =>
      store.inArea(areaId, async (tx) => {
        const kept = await this.keptIn(tx, connection, personId, { hold: true }).catch((error: unknown) => {
          if (error instanceof CallFailure) return error
          throw error
        })
        // the person took it back, or it is not for this address any more
        if (kept instanceof CallFailure) return kept
        // another program was faster, or this was written and nobody heard so
        if (kept.access !== news.before) return kept.access
        await this.write(tx, connection, personId, news)
        return news.now.access
      }, 'person_access.renewed_late'))
    if (token instanceof CallFailure) throw token
    return token
  }

  private sealed(areaId: string, connection: string, personId: string, kept: Kept) {
    return sealSecret(this.deps.keys, ['access', areaId, connection, personId], JSON.stringify(kept))
  }

  private async clientSecret(areaId: string, row: ConnectionRow): Promise<string | null> {
    if (needsNoSecret(row.settings)) return null
    if (row.secret === null) throw new CallFailure('not_sent', 'no_secret', `The connection "${row.name}" needs the secret of its client, and none is stored.`)
    try {
      return await this.deps.secretOf(areaId, row.secret)
    } catch (error) {
      // why stays out of the message: it can name where the secret is
      const { code, mayPass } = whyNoSettings(error)
      throw new CallFailure('not_sent', code, `The secret of the connection "${row.name}" cannot be read at the moment.`, mayPass)
    }
  }

  private asked({ row, signIn }: Found, secret: string | null, grant: Record<string, string>): Promise<GivenTokens> {
    return askForTokens({ settings: signIn, secret, system: `"${row.name}"` }, grant, { fetch: this.deps.fetch, now: () => this.deps.clock.now(), sign: this.deps.sign, withinMs: SERVICE_WITHIN_MS })
  }

  /** The runs that wait for exactly this go on. */
  private async tellRuns(areaId: string, connection: string, personId: string): Promise<void> {
    const open = await this.deps.store.inArea(areaId, (tx) => listAccessQuestions(tx, { connection, personId }), 'person_access.waiting')
    for (const questionId of open) await this.deps.questions.answer({ areaId, questionId, person: personId, answer: { connected: true } })
  }
}

async function findIn(tx: AreaTx, connection: string): Promise<Found | null> {
  const row = await getConnection(tx, connection)
  const signIn = row && personSignInOf(row.settings)
  return row && signIn && { row, signIn }
}

const fingerprint = ({ row, signIn }: Found): string => createHash('sha256').update(JSON.stringify([row.kind, addressOf(row.settings), signIn.token_url, signIn.client_id, ...(signIn.issuer === undefined ? [] : [signIn.issuer])])).digest('hex')
