/**
 * The access of a person to a business system with their own account there (OAuth 2.0 with PKCE), so that the system's own rights hold for
 * what an agent does for them. The person agrees once on a page of the system's service. From then on the access is renewed (`../consent.ts`),
 * until the service ends it or the person takes it back. (docs/agents/person-access.md)
 */
import { askedAbout, wordsOfField } from '@nexgile/agent-spec/own-questions'
import type { RunScope } from '../../contracts/index.ts'
import type { PostgresQuestions } from '../../people/index.ts'
import { addAreaEvent } from '../../record/index.ts'
import {
  addAccessQuestion, type AreaActor, type AreaTx, changePersonAccess, deleteAccessOfGone, getConnection, getPersonAccess, holdArea, listAccessQuestions, listAccessQuestionsOfGone, listConnections, listPersonAccess, putPersonAccess,
} from '../../store/index.ts'
import { type AccessState, type Came, type ConsentDeps, Consents, type GivenAccount, type Holder, type Kept, NoAccess } from '../consent.ts'
import { CallFailure, NO_PERSON_ACCESS } from '../failure.ts'
import { calledTo, type Lacking, personSignInOf, rightsLacking } from '../sign-in.ts'

/** So long a run waits for a person, who is reminded once in the middle of it. */
const WAIT_MS = 14 * 86_400_000
/** How often one request may ask the same person, when the access ends again each time. */
const MOST_QUESTIONS = 5

export interface PersonAccessDeps extends ConsentDeps {
  questions: Pick<PostgresQuestions, 'ask' | 'answer' | 'end'>
  /** The page of this program that begins it, for the text of a question. */
  linkTo(areaId: string, connection: string): string
}

export interface OwnAccess {
  connection: string
  state: AccessState
  /** When the person agreed the last time. */
  connectedAt: Date | null
}

/**
 * How it went when somebody came back from the service. `gone`: nobody connects an account to this any more. `ended`: the code was used
 * before, or is too old. `wrong`: the service and the settings do not fit together. `message` is for the log. `lacks`: the person did not
 * agree to everything that is needed, and nothing is kept.
 */
export type Connected = { kind: 'connected' } | { kind: 'gone' | 'ended' | 'down' | 'wrong'; message: string } | { kind: 'lacks'; lacks: Lacking; message: string }

export type Asked = { kind: 'ready' } | { kind: 'needs_access'; questionId: string } | { kind: 'no'; message: string }

export class PersonAccess {
  constructor(
    private readonly deps: PersonAccessDeps,
    private readonly consents = new Consents(deps),
  ) {}

  /** The connections of the area on which each person uses an account of their own, and how it stands with this person. */
  async list(areaId: string, personId: string): Promise<OwnAccess[]> {
    return this.deps.store.inArea(areaId, async (tx) => {
      const known = new Map((await listPersonAccess(tx, personId)).map((one) => [one.connection, one]))
      const own = (await listConnections(tx)).filter(({ settings }) => personSignInOf(settings))
      const list: OwnAccess[] = []
      for (const connection of own) {
        const { name } = connection
        const access = known.get(name)
        // what somebody agreed to for another address or for fewer rights is over, whatever the row says
        const state = access?.state === 'ready' ? this.consents.stateOf(tx, holderOf(name, personId), connection, access).state : (access?.state ?? 'none')
        list.push({ connection: name, state, connectedAt: access?.connectedAt ?? null })
      }
      return list
    }, 'person_access.list')
  }

  /** Where the browser goes, so that the person agrees. Null: nobody connects an account of their own to this. The challenge is of PKCE (S256). */
  async begin(areaId: string, connection: string, asks: { state: string; challenge: string }): Promise<string | null> {
    const found = await this.found(areaId, connection, 'begin')
    return found && this.consents.urlOf(found, asks)
  }

  /** Why what a browser brought back is not from the service of this connection, or null. Then nobody uses anything of it, also not its error. */
  async problemOfAnswer(areaId: string, connection: string, issuer: string | null): Promise<string | null> {
    const found = await this.found(areaId, connection, 'answer')
    return found && this.consents.problemOfAnswer(found, issuer)
  }

  /** The person has agreed, and the browser brought this code back. The runs that wait for it go on. */
  async complete(areaId: string, connection: string, personId: string, came: Came): Promise<Connected> {
    const found = await this.found(areaId, connection, 'complete')
    if (!found) return gone(connection)
    const given = await this.consents.exchange(areaId, found, came)
    if (given.kind !== 'given') return given
    const lacks = rightsLacking(found.row.settings, given.kept.scope ?? null)
    if (lacks) return { kind: 'lacks', lacks, message: `The person did not agree to ${lacks.rights.map(({ right }) => right).join(', ')}.` }
    if (!(await this.keep(areaId, connection, personId, given.kept))) return gone(connection)
    await this.tellRuns(areaId, connection, personId)
    return { kind: 'connected' }
  }

  /** For a test of a package: its made-up person has agreed, without a page. False: nobody connects an account of their own to this. */
  async give(areaId: string, connection: string, personId: string, given: GivenAccount): Promise<boolean> {
    const found = await this.found(areaId, connection, 'give')
    return found !== null && this.keep(areaId, connection, personId, this.consents.keptOf(found, given))
  }

  private found(areaId: string, connection: string, why: string) {
    return this.deps.store.inArea(areaId, (tx) => this.consents.find(tx, { connection, signInOf: personSignInOf }), `person_access.${why}`)
  }

  /** False: somebody has taken the connection away since it was asked for. */
  private async keep(areaId: string, connection: string, personId: string, kept: Kept): Promise<boolean> {
    const { store, clock } = this.deps
    return store.inArea(areaId, async (tx) => {
      // before the connection, as whoever takes that one away does
      await holdArea(tx)
      if (!(await getConnection(tx, connection))) return false
      await putPersonAccess(tx, { connection, personId, sealed: this.consents.sealed(areaId, holderOf(connection, personId), kept), at: clock.now() })
      await addAreaEvent(tx, clock, { type: 'access.connected', v: 1, actor: { kind: 'person', id: personId }, details: { connection } })
      return true
    }, 'person_access.connected')
  }

  /** From now on nothing leaves for this person. False: there was no access. What the service itself keeps, the person ends there. */
  async takeBack(areaId: string, connection: string, personId: string, actor: AreaActor = { kind: 'person', id: personId }): Promise<boolean> {
    const { store, clock } = this.deps
    // a renewal that is on its way ends first, and nobody else of the area waits for it
    await store.inArea(areaId, (tx) => getPersonAccess(tx, connection, personId, { hold: true }), 'person_access.settled')
    return store.inArea(areaId, async (tx) => {
      // before the access, as whoever takes the connection away does
      await holdArea(tx)
      // it waits for a renewal that came in between, so that no new token comes after this
      if (!(await changePersonAccess(tx, connection, personId, { end: 'taken_back' }, clock.now()))) return false
      await addAreaEvent(tx, clock, { type: 'access.taken_back', v: 1, actor, details: { connection, ...(actor.kind === 'system' && { person: personId }) } })
      return true
    }, 'person_access.taken_back')
  }

  /** The token for a call for this person. `refused`: the system did not accept this one. `forScope`: for another interface of the vendor. Rejects with a `CallFailure`. */
  async tokenOf(areaId: string, connection: string, personId: string, refused: string | null = null, forScope: string | null = null): Promise<string> {
    const holder = holderOf(connection, personId)
    return forScope !== null ? this.consents.otherOf(areaId, holder, forScope, refused) : (await this.consents.accessOf(areaId, holder, refused)).access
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
    const row = await store.inArea(scope.areaId, (tx) => getConnection(tx, connection), 'person_access.ask')
    const called = calledTo(connection, row?.settings ?? {})
    for (let n = 1; n <= MOST_QUESTIONS; n++) {
      const end = new Date(clock.now().getTime() + WAIT_MS).toISOString()
      const question = await questions.ask({
        scope,
        requestKey: `${requestKey}/connect-${n}`,
        ...askedAbout('account', { system: called, link: linkTo(scope.areaId, connection) }),
        form: { type: 'object', properties: { connected: { type: 'boolean', title: wordsOfField('account', 'connected').title } }, required: ['connected'] },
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
        return (await this.consents.stateIn(tx, holderOf(connection, personId))).state === 'ready'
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

  /** The runs that wait for exactly this go on. */
  private async tellRuns(areaId: string, connection: string, personId: string): Promise<void> {
    const open = await this.deps.store.inArea(areaId, (tx) => listAccessQuestions(tx, { connection, personId }), 'person_access.waiting')
    for (const questionId of open) await this.deps.questions.answer({ areaId, questionId, person: personId, answer: { connected: true } })
  }
}

const WHY_NOT: Record<NoAccess['state'], (connection: string) => string> = {
  none: (connection) => `This person has not connected their account of "${connection}".`,
  over: (connection) => `The access of this person to "${connection}" is over. They have to connect their account again.`,
  taken_back: (connection) => `This person has taken back the access to "${connection}".`,
}

const gone = (connection: string): Connected => ({ kind: 'gone', message: `Nobody connects an account of their own to "${connection}".` })

const holderOf = (connection: string, personId: string): Holder => ({
  connection,
  label: 'person_access',
  boundTo: (areaId) => ['access', areaId, connection, personId],
  signInOf: personSignInOf,
  noSuch: `Nobody connects an account of their own to "${connection}".`,
  read: (tx: AreaTx, options) => getPersonAccess(tx, connection, personId, options),
  change: (tx, change, at) => changePersonAccess(tx, connection, personId, change, at),
  // the person can agree to more, so they are asked, as when it has ended
  isEnough: (settings, scope) => rightsLacking(settings, scope) === null,
  nothing: (state) => new NoAccess(state, NO_PERSON_ACCESS, WHY_NOT[state](connection)),
})
