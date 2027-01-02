/**
 * The account of an area at a business system, where an administrator agrees once on a page of that system (CNX-3, #2011). Every agent of the
 * area that may use the connection acts with this account, so it is best one that belongs to the work and not to a person. It is kept and
 * renewed as the access of a person is (`../consent.ts`), and an administrator takes it back. (docs/agents/ready-connections.md)
 *
 * With fewer rights than the connection needs, it is kept all the same: what these rights allow works, and what is missing is named with the
 * place where an administrator of that system gives it.
 */
import { addAreaEvent } from '../../record/index.ts'
import { type AreaAccessRow, type AreaActor, type AreaTx, changeAreaAccess, forgetConnectionLook, getAreaAccess, getConnection, holdArea, listAreaAccess, listConnections, putAreaAccess } from '../../store/index.ts'
import { CallFailure } from '../failure.ts'
import { type AccessState, type Came, type ConsentDeps, Consents, type Exchanged, type GivenAccount, type Holder, type Kept, NoAccess } from '../consent.ts'
import { areaSignInOf, otherScopesOf } from '../sign-in.ts'

export interface AreaAccount {
  connection: string
  state: AccessState
  /** The administrator who agreed, and when. */
  agreedBy: string | null
  connectedAt: Date | null
  /** What it may do, in the words of the service. Null: it is not ready, or nobody says. */
  scope: string | null
}

/** What a call signs in with, and what it may do in the words of the service. */
export interface AreaToken {
  token: string
  scope: string | null
}

export class AreaAccess {
  constructor(
    private readonly deps: ConsentDeps,
    private readonly consents = new Consents(deps),
  ) {}

  /** The connections of the area on which an administrator agrees for all, and how it stands with each. */
  async list(areaId: string): Promise<AreaAccount[]> {
    return this.deps.store.inArea(areaId, (tx) => this.listIn(tx), 'area_access.list')
  }

  async listIn(tx: AreaTx): Promise<AreaAccount[]> {
    const known = new Map((await listAreaAccess(tx)).map((one) => [one.connection, one]))
    const list: AreaAccount[] = []
    for (const connection of (await listConnections(tx)).filter(({ settings }) => areaSignInOf(settings))) {
      const { name } = connection
      const row = known.get(name)
      // what somebody agreed to for another address is over, whatever the row says
      const { state, scope } = row?.state === 'ready' ? this.consents.stateOf(tx, holderOf(name), connection, row) : { state: row?.state ?? ('none' as const), scope: null }
      list.push({ connection: name, state, scope, agreedBy: row?.agreedBy ?? null, connectedAt: row?.connectedAt ?? null })
    }
    return list
  }

  /** Where the browser of the administrator goes. Null: nobody connects an account of the area to this. The challenge is of PKCE (S256). */
  async begin(areaId: string, connection: string, asks: { state: string; challenge: string }): Promise<string | null> {
    const found = await this.found(areaId, connection, 'begin')
    return found && this.consents.urlOf(found, asks)
  }

  /** Why what a browser brought back is not from the service of this connection, or null. */
  async problemOfAnswer(areaId: string, connection: string, issuer: string | null): Promise<string | null> {
    const found = await this.found(areaId, connection, 'answer')
    return found && this.consents.problemOfAnswer(found, issuer)
  }

  /** The administrator has agreed, and the browser brought this code back. The next call signs in with it. */
  async complete(areaId: string, connection: string, personId: string, came: Came): Promise<{ kind: 'connected' } | { kind: 'gone'; message: string } | Exclude<Exchanged, { kind: 'given' }>> {
    const found = await this.found(areaId, connection, 'complete')
    const gone = { kind: 'gone', message: holderOf(connection).noSuch } as const
    if (!found) return gone
    const given = await this.consents.exchange(areaId, found, came)
    if (given.kind !== 'given') return given
    return (await this.keep(areaId, connection, personId, given.kept)) ? { kind: 'connected' } : gone
  }

  /**
   * What this account signs in with now, for the program that runs the tests of a draft for some minutes. Nothing is in it with which the access could be
   * renewed: with a refresh token that holds only once, two programs would end the account for each other. Rejects with a `CallFailure`.
   */
  async lend(areaId: string, connection: string): Promise<GivenAccount> {
    const found = await this.found(areaId, connection, 'lend')
    const { token: access, scope } = await this.accessOf(areaId, connection)
    const others: Record<string, string> = {}
    for (const scope of found ? otherScopesOf(found.row.settings) : []) {
      try {
        others[scope] = (await this.accessOf(areaId, connection, null, scope)).token
      } catch (error) {
        // only this interface is out of reach, and whatever needs it says so
        if (!(error instanceof CallFailure)) throw error
      }
    }
    return { access, refresh: null, seconds: null, scope, others }
  }

  /** For a test of a package: a made-up service has given it without a page, or another program has lent it. False: nobody connects an account of the area to this. */
  async give(areaId: string, connection: string, by: string, given: GivenAccount): Promise<boolean> {
    const found = await this.found(areaId, connection, 'give')
    return found !== null && this.keep(areaId, connection, by, this.consents.keptOf(found, given))
  }

  /** From now on nothing leaves with this account. False: there was none. What the system itself keeps, an administrator ends there. */
  async takeBack(areaId: string, connection: string, personId: string, actor: AreaActor = { kind: 'person', id: personId }): Promise<boolean> {
    const { store, clock } = this.deps
    // a renewal that is on its way ends first, and nobody else of the area waits for it
    await store.inArea(areaId, (tx) => getAreaAccess(tx, connection, { hold: true }), 'area_access.settled')
    return store.inArea(areaId, async (tx) => {
      // before the access, as whoever takes the connection away does
      await holdArea(tx)
      // it waits for a renewal that came in between, so that no new token comes after this
      if (!(await changeAreaAccess(tx, connection, { end: 'taken_back' }, clock.now()))) return false
      await forgetConnectionLook(tx, connection)
      await addAreaEvent(tx, clock, { type: 'connection.account_taken_back', v: 1, actor, details: { connection } })
      return true
    }, 'area_access.taken_back')
  }

  /** The token for a call. `refused`: the system did not accept this one. `forScope`: for another interface of the vendor. Rejects with a `CallFailure`. */
  async accessOf(areaId: string, connection: string, refused: string | null = null, forScope: string | null = null): Promise<AreaToken> {
    if (forScope !== null) return { token: await this.consents.otherOf(areaId, holderOf(connection), forScope, refused), scope: null }
    const { access, scope = null } = await this.consents.accessOf(areaId, holderOf(connection), refused)
    return { token: access, scope }
  }

  private found(areaId: string, connection: string, why: string) {
    return this.deps.store.inArea(areaId, (tx) => this.consents.find(tx, { connection, signInOf: areaSignInOf }), `area_access.${why}`)
  }

  /** False: somebody has taken the connection away since it was asked for. */
  private async keep(areaId: string, connection: string, personId: string, kept: Kept): Promise<boolean> {
    const { store, clock } = this.deps
    return store.inArea(areaId, async (tx) => {
      // before the connection, as whoever takes that one away does
      await holdArea(tx)
      if (!(await getConnection(tx, connection))) return false
      await putAreaAccess(tx, { connection, agreedBy: personId, sealed: this.consents.sealed(areaId, holderOf(connection), kept), at: clock.now() })
      // it was about the account of before
      await forgetConnectionLook(tx, connection)
      await addAreaEvent(tx, clock, { type: 'connection.account_connected', v: 1, actor: { kind: 'person', id: personId }, details: { connection } })
      return true
    }, 'area_access.connected')
  }
}

/** `no_secret`: as for a key that nobody has given yet. `sign_in_needed`: as for a key that the system does not take any more, so operators hear of it. */
const WHY_NOT: Record<NoAccess['state'], { code: string; message(connection: string): string }> = {
  none: { code: 'no_secret', message: (connection) => `No account of the area is connected to "${connection}" yet. An administrator of the area connects one.` },
  over: { code: 'sign_in_needed', message: (connection) => `The access of the area to "${connection}" is over. An administrator of the area has to connect the account again.` },
  taken_back: { code: 'no_secret', message: (connection) => `An administrator has taken back the account of the area at "${connection}".` },
}

const holderOf = (connection: string): Holder => ({
  connection,
  label: 'area_access',
  boundTo: (areaId) => ['area_access', areaId, connection],
  signInOf: areaSignInOf,
  noSuch: `Nobody connects an account of the area to "${connection}".`,
  read: (tx, options): Promise<AreaAccessRow | null> => getAreaAccess(tx, connection, options),
  change: (tx, change, at) => changeAreaAccess(tx, connection, change, at),
  nothing: (state) => new NoAccess(state, WHY_NOT[state].code, WHY_NOT[state].message(connection)),
})
