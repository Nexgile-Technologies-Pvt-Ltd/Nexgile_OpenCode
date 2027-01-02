/**
 * The identities of an area. Each agent, and each workflow whose steps call a system themselves, has a person who answers for it, a last
 * day, and the connections that it may use. Without an entry here, the gateway lets nothing leave.
 *
 * When the last day is over, or when nobody has answered for an agent for 14 days, a stop holds it: its runs wait where they are, and go on
 * by themselves when an administrator has repaired it.
 */
import type { Clock, JsonObject } from '../contracts/index.ts'
import { dayAfter, dayOf, END_NOTICE_DAYS } from '../ledger/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { nameOf, type StopSwitches } from '../stops/index.ts'
import {
  addTrouble, type AreaActor, type AreaTx, claimEndNotice, type ConnectionRow, deleteIdentity, endTroubles, getArea, getPersonInArea, type IdentityKey, type IdentityRow, isOfPeople, listConnections, listIdentities, lockReleases, noteSponsorGone, putIdentity, type Store,
} from '../store/index.ts'

/** For so long an agent goes on after its sponsor has left. */
export const SPONSOR_DAYS = 14
/** Somebody has to say once a year that an agent is still wanted. */
export const MOST_DAYS = 366
const DAY = 86_400_000
/** Sets the stops of this file, and takes only its own away. */
const KEEPER = { kind: 'server', name: 'identities' } as const

export interface IdentitiesDeps {
  store: Pick<Store, 'inArea'>
  clock: Pick<Clock, 'now'>
  switches: Pick<StopSwitches, 'set' | 'lift' | 'list'>
}

export interface IdentityInput extends IdentityKey {
  /** The id of a person with a role in the area. */
  sponsor: string
  /** The last day, such as `2027-12-31`. */
  until: string
  /** By the name that the package uses: the connection of the area whose address and account are used. Mostly the same name. */
  connections: Record<string, string>
  /** When the entry was changed last that the person had before them, and null for none. Without it, whatever stands there is replaced. */
  seen?: Date | null
}

/** `sponsor_gone`: it still works, until `pausesAt`. `paused`: a stop holds it. */
export type IdentityState = 'active' | 'sponsor_gone' | 'paused'
export interface ShownIdentity extends IdentityRow {
  state: IdentityState
  pausesAt: Date | null
}

/** Several act with one account, so the business system cannot say who did what. */
export interface SharedAccount {
  account: string
  usedBy: IdentityKey[]
}

/** `changed`: somebody else was faster, and what they wrote stays. */
export type NoIdentity = { kind: 'refused'; field: 'sponsor' | 'until' | 'connections'; message: string } | { kind: 'changed' }

export class Identities {
  constructor(private readonly deps: IdentitiesDeps) {}

  async list(areaId: string): Promise<{ identities: ShownIdentity[]; shared: SharedAccount[] }> {
    const { rows, connections, today } = await this.deps.store.inArea(areaId, async (tx) => ({ rows: await listIdentities(tx), connections: await listConnections(tx), today: await this.today(tx) }), 'identities.list')
    return { identities: rows.map((row) => ({ ...row, ...stateOf(row, today, this.deps.clock.now()) })), shared: sharedIn(rows, connections) }
  }

  /** Makes an identity or changes it. It holds for the next call. */
  async put(areaId: string, input: IdentityInput, actor: AreaActor): Promise<{ kind: 'kept'; shared: SharedAccount[] } | NoIdentity> {
    const { store, clock } = this.deps
    const { kind, package: pkg, id, sponsor, until, connections } = input
    const result = await store.inArea(areaId, async (tx): Promise<{ kind: 'kept'; shared: SharedAccount[] } | NoIdentity> => {
      // whoever takes a connection away holds the releases too, so what is found here is still there at the end
      await lockReleases(tx)
      const person = await getPersonInArea(tx, sponsor)
      if (!person?.active || person.roles.length === 0) return { kind: 'refused', field: 'sponsor', message: 'Nobody with this id has a role in this area. A person has to have signed in once.' }
      const today = await this.today(tx)
      if (!isDay(until) || until < today || until > dayAfter(today, MOST_DAYS)) return { kind: 'refused', field: 'until', message: `The last day has to be a day such as 2027-12-31, from today on and at most a year away.` }
      const known = await listConnections(tx)
      const missing = Object.values(connections).filter((account) => !known.some(({ name }) => name === account))
      if (missing.length > 0) return { kind: 'refused', field: 'connections', message: `The area has no connection ${missing.map((name) => `"${name}"`).join(', ')}.` }

      const at = clock.now()
      if (!(await putIdentity(tx, { ...input, by: actorName(actor), at }))) return { kind: 'changed' }
      await addAreaEvent(tx, clock, { type: 'identity.changed', v: 1, actor, details: { kind, package: pkg, id, sponsor, until, connections } })
      const shared = sharedIn(await listIdentities(tx), known).filter(({ usedBy }) => usedBy.some((one) => isSame(one, input)))
      for (const { account, usedBy } of shared) {
        await addTrouble(tx, { code: 'identity.shared_account', about: { connection: account }, message: `The same account of "${account}" is used by ${usedBy.map(wordsFor).join(' and ')}. The system cannot tell who of them did what, and each has the rights of both. Give each an account of its own.`, at })
      }
      return { kind: 'kept', shared }
    }, 'identities.put')
    if (result.kind === 'kept') await this.round(areaId)
    return result
  }

  /** From now on nothing leaves for it any more. */
  async remove(areaId: string, key: IdentityKey, actor: AreaActor): Promise<boolean> {
    const isGone = await this.deps.store.inArea(areaId, async (tx) => {
      if (!(await deleteIdentity(tx, key))) return false
      await addAreaEvent(tx, this.deps.clock, { type: 'identity.removed', v: 1, actor, details: detailsOf(key) })
      return true
    }, 'identities.remove')
    if (isGone) await this.round(areaId)
    return isGone
  }

  /**
   * Looks after sponsors and last days: once an hour, and after each change. Several programs may do it at the same moment. The operators
   * hear of each thing once, and it goes from their list when it is over.
   */
  async round(areaId: string): Promise<void> {
    const { store, clock, switches } = this.deps
    const at = clock.now()
    const wanted = await store.inArea(areaId, async (tx) => {
      const today = await this.today(tx)
      const isNear = ({ until }: IdentityRow) => until < dayAfter(today, END_NOTICE_DAYS)
      const pauses = new Map<string, Pick<IdentityKey, 'kind' | 'id'> & { reason: string }>()
      const rows = await listIdentities(tx)
      for (const row of rows) {
        if (row.sponsorIsHere) {
          if (row.sponsorGoneAt !== null) await noteSponsorGone(tx, row, null)
          row.sponsorGoneAt = null
        } else if (row.sponsorGoneAt === null) {
          row.sponsorGoneAt = at
          if (await noteSponsorGone(tx, row, at)) {
            await addTrouble(tx, { code: 'identity.sponsor_gone', about: detailsOf(row), message: `${row.sponsorName || row.sponsor} answers for ${wordsFor(row)} and has no access to this area any more. Name somebody else within ${SPONSOR_DAYS} days. After that it pauses.`, at })
          }
        }
        const { state } = stateOf(row, today, at)
        if (state === 'paused') {
          const reason = row.until < today ? `The last day of ${wordsFor(row)} was ${row.until}. Give it a new one if it is still needed.` : `Nobody has answered for ${wordsFor(row)} for ${SPONSOR_DAYS} days. Name somebody.`
          if (!pauses.has(`${row.kind}/${row.id}`)) pauses.set(`${row.kind}/${row.id}`, { kind: row.kind, id: row.id, reason })
        } else if (isNear(row) && (await claimEndNotice(tx, row))) {
          await addTrouble(tx, { code: 'identity.ends_soon', about: detailsOf(row), message: `${row.until} is the last day of ${wordsFor(row)}. After it, its runs wait. Give it a new one if it is still needed.`, at })
        }
      }
      await endTroubles(tx, 'identity.sponsor_gone', rows.filter(({ sponsorGoneAt }) => sponsorGoneAt !== null).map(detailsOf))
      await endTroubles(tx, 'identity.ends_soon', rows.filter(isNear).map(detailsOf))
      await endTroubles(tx, 'identity.shared_account', sharedIn(rows, await listConnections(tx)).map(({ account }) => ({ connection: account })))
      return pauses
    }, 'identities.round')

    for (const stop of await switches.list(areaId)) {
      if (stop.by !== nameOf(KEEPER) || stop.id === null) continue
      const key = `${stop.covers}/${stop.id}`
      if (wanted.has(key)) wanted.delete(key)
      else await switches.lift(areaId, stop.stopId, 'Somebody answers for it again, until a day that is still to come.', KEEPER)
    }
    for (const { kind, id, reason } of wanted.values()) await switches.set(areaId, { covers: kind, id, form: 'pause', reason }, KEEPER)
  }

  private async today(tx: AreaTx): Promise<string> {
    return dayOf(this.deps.clock.now(), (await getArea(tx))!.timeZone)
  }
}

function stateOf({ until, sponsorGoneAt }: Pick<IdentityRow, 'until' | 'sponsorGoneAt'>, today: string, now: Date): { state: IdentityState; pausesAt: Date | null } {
  const pausesAt = sponsorGoneAt && new Date(sponsorGoneAt.getTime() + SPONSOR_DAYS * DAY)
  if (until < today || (pausesAt && pausesAt <= now)) return { state: 'paused', pausesAt }
  return { state: pausesAt ? 'sponsor_gone' : 'active', pausesAt }
}

/** With the own accounts of people, the system sees the person behind each call, whichever agent works for them. */
function sharedIn(rows: readonly IdentityRow[], known: readonly ConnectionRow[]): SharedAccount[] {
  const ofPeople = new Set(known.filter(isOfPeople).map(({ name }) => name))
  const users = new Map<string, IdentityKey[]>()
  for (const { kind, package: pkg, id, connections } of rows) for (const account of new Set(Object.values(connections))) users.set(account, [...(users.get(account) ?? []), { kind, package: pkg, id }])
  return [...users].filter(([account, usedBy]) => usedBy.length > 1 && !ofPeople.has(account)).map(([account, usedBy]) => ({ account, usedBy })).sort((a, b) => (a.account < b.account ? -1 : 1))
}

const isSame = (a: IdentityKey, b: IdentityKey): boolean => a.kind === b.kind && a.package === b.package && a.id === b.id
const detailsOf = ({ kind, package: pkg, id }: IdentityKey) => ({ kind, package: pkg, id }) satisfies JsonObject
const wordsFor = ({ kind, package: pkg, id }: IdentityKey): string => `the ${kind} "${id}" of "${pkg}"`
const actorName = (actor: AreaActor): string => (actor.kind === 'system' ? 'system' : actor.id)

const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && dayAfter(text, 0) === text
