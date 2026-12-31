/** Where administrators say which of our agents others may ask, and who of them, and where everybody sees how often that happens (OPN-4). */
import type { AreaActor } from '@nexgile/agent-runtime/store'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import {
  addOffer, type AreaTx, changeOffer, countAsked, getOffer, getServed, listActiveReleases, listAskers, listOfferCallers, listOffers, listPossibleCallers, listRefusals, lockOffers, type OfferCaller, type OfferRow,
  type Refusal, setOfferCallers, setServed, type Served,
} from '@nexgile/agent-runtime/store'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import type { Runtime } from '../runtime.ts'
import { type Offered, openToOf, type SignedCard } from './card.ts'
import { canBeAsked, cardUrlOf, offeredIn, signedCardOf } from './offers.ts'

const DAY_MS = 24 * 3_600_000
/** How often it is asked, and what was refused. */
export const COUNTED_DAYS = 30
const MOST_ASKERS = 5
const MOST_REFUSALS = 5
/** The last part of the address where the cards of all of them are. */
const RESERVED = ['agents']

export type OfferName = Pick<OfferRow, 'kind' | 'package' | 'name'>
type By = { actor: AreaActor & { id: string }; reason: string }

export interface OfferLine extends OfferName {
  title: string
  packageTitle: string
  /** Of the active release. Null: it is not in it any more, and nobody can ask it. */
  release: string | null
  /** Where others find its card. Null: nobody has switched it on yet. */
  card: string | null
  isOn: boolean
  /** 0: nobody has said anything about it. */
  version: number
  changed: { at: Date; by: string } | null
  /** Whether programs can ask for it in their own name, and in the name of people. */
  forPrograms: boolean
  forPeople: boolean
  /** Null: it can be asked. `sign_in`: only people start it, and this Runtime takes no tokens of a sign-in service. */
  needs: 'sign_in' | null
  callers: Array<Omit<OfferCaller, 'address'>>
  asked: { tasks: number; failed: number; lastAt: Date | null; by: Array<{ key: string; name: string; tasks: number; lastAt: Date }> }
  refused: Array<Omit<Refusal, 'address' | 'firstAt'>>
}

const nameOf = ({ kind, package: name, name: id }: OfferName): string => `${kind} ${name} ${id}`

/** Everything that the active releases have for others. */
async function offeredHere(runtime: Runtime, area: string): Promise<Map<string, Offered>> {
  const names = await runtime.store.inArea(area, async (tx) => (await listActiveReleases(tx)).map((one) => one.package), 'a2a.active')
  const found = new Map<string, Offered>()
  for (const name of names) {
    const pkg = await runtime.releases.active(area, name)
    if (!pkg) continue
    for (const [kind, ids] of [['workflow', Object.keys(pkg.workflows)], ['agent', Object.keys(pkg.agents)]] as const) {
      for (const id of ids) {
        const offered = offeredIn(pkg, { kind, name: id }, hasFeature(runtime.settings, area, 'chat'))
        if (offered) found.set(nameOf({ kind, package: name, name: id }), offered)
      }
    }
  }
  return found
}

const titlesOf = ({ kind, pkg, id }: Offered): { title: string; packageTitle: string } => ({ title: (kind === 'agent' ? pkg.agents[id] : pkg.workflows[id])!.title, packageTitle: pkg.manifest.title })

export async function offersOf(runtime: Runtime, area: string): Promise<{ served: Served; offers: OfferLine[] }> {
  const { store, settings, clock } = runtime
  const now = clock.now()
  const since = new Date(now.getTime() - COUNTED_DAYS * DAY_MS)
  const offered = await offeredHere(runtime, area)
  const { served, rows, callers, counts, askers, refusals } = await store.inArea(area, async (tx) => ({
    served: await getServed(tx), rows: await listOffers(tx), callers: await listOfferCallers(tx, now), counts: await countAsked(tx, since), askers: await listAskers(tx, since), refusals: await listRefusals(tx, { since, limit: MOST_REFUSALS }),
  }), 'a2a.offers')
  const rowOf = new Map(rows.map((row) => [nameOf(row), row]))
  const [callersOf, askersOf, refusalsOf] = [Map.groupBy(callers, ({ address }) => address), Map.groupBy(askers, ({ address }) => address), Map.groupBy(refusals, ({ address }) => address)]
  const countOf = new Map(counts.map((one) => [one.address, one]))
  const line = (name: OfferName, row: OfferRow | undefined, one: Offered | undefined): OfferLine => {
    const address = row?.address ?? ''
    const { tasks = 0, failed = 0, lastAt = null } = countOf.get(address) ?? {}
    return {
      kind: name.kind, package: name.package, name: name.name, title: name.name, packageTitle: name.package, ...(one && titlesOf(one)), release: one?.pkg.manifest.version ?? null,
      card: row ? cardUrlOf(settings, area, address) : null, isOn: row?.isOn ?? false, version: row?.version ?? 0, changed: row ? { at: row.changedAt, by: row.changedBy } : null,
      forPrograms: one !== undefined && openToOf(one).programs, forPeople: one !== undefined && openToOf(one).people, needs: one && !canBeAsked(settings, area, one) ? 'sign_in' : null,
      callers: (callersOf.get(address) ?? []).map(({ address: _, ...caller }) => caller),
      asked: { tasks, failed, lastAt, by: (askersOf.get(address) ?? []).slice(0, MOST_ASKERS).map(({ address: _, ...asker }) => asker) },
      refused: (refusalsOf.get(address) ?? []).map(({ address: _, firstAt: __, ...refusal }) => refusal),
    }
  }
  const lines = [
    ...[...offered.values()].map((one) => {
      const name: OfferName = { kind: one.kind, package: one.pkg.manifest.name, name: one.id }
      return line(name, rowOf.get(nameOf(name)), one)
    }),
    // what somebody has switched on, and is in no active release now
    ...rows.filter((row) => !offered.has(nameOf(row))).map((row) => line(row, row, undefined)),
  ]
  return { served, offers: lines.sort((one, other) => one.packageTitle.localeCompare(other.packageTitle, 'en') || one.title.localeCompare(other.title, 'en') || one.name.localeCompare(other.name, 'en')) }
}

const changedMeanwhile = (): HttpError => new HttpError('conflict', 'Somebody has changed this in the meantime. Look at it again.', { reason: 'changed_meanwhile' })

/** Switches the whole area on or off for others. What each of them says stays. */
export async function switchArea({ store, clock }: Runtime, area: string, { on, seen, reason, actor }: { on: boolean; seen: number } & By): Promise<number> {
  return await store.inArea(area, async (tx) => {
    const served = await getServed(tx)
    if (served.version !== seen) throw changedMeanwhile()
    if (served.isOn === on) return served.version
    if (!(await setServed(tx, { isOn: on, seen, by: actor.id, at: clock.now() }))) throw changedMeanwhile()
    await addAreaEvent(tx, clock, { type: on ? 'asked.switched_on' : 'asked.switched_off', v: 1, actor, details: { reason } })
    return seen + 1
  }, 'a2a.switch')
}

/** The address stays with it for ever, so that it never leads to something else. */
async function freeAddress(tx: AreaTx, { package: pack, name }: OfferName): Promise<string> {
  const long = `${pack}-${name}`
  for (let number = 0; ; number++) {
    const address = number === 0 ? name : number === 1 ? long : `${long}-${number}`
    if (!RESERVED.includes(address) && (await getOffer(tx, { address })) === null) return address
  }
}

/** Says whether others can ask for it, and who. */
export async function changeOffered(runtime: Runtime, area: string, name: OfferName, { on, callers, seen, reason, actor }: { on: boolean; callers: readonly string[]; seen: number } & By): Promise<{ version: number; card: string }> {
  const { store, clock, settings } = runtime
  const offered = (await offeredHere(runtime, area)).get(nameOf(name))
  const keys = [...new Set(callers)].sort()
  return await store.inArea(area, async (tx) => {
    await lockOffers(tx)
    const row = await getOffer(tx, name, { hold: true })
    if (!offered && !row) throw new HttpError('not_found', 'No active release here has this, or nothing starts it that others could use.')
    if ((row?.version ?? 0) !== seen) throw changedMeanwhile()
    if (on && !offered) throw new HttpError('bad_request', 'This is in no active release now, so nobody could ask it.', { fields: [{ field: 'on', message: 'needs an active release that has it' }] })
    if (on && offered && !canBeAsked(settings, area, offered)) {
      throw new HttpError('bad_request', 'Only people start this. Others can ask for it in the name of a person, and for that the settings of this Runtime have to name its sign-in service for programs ("signIn.programs").', { fields: [{ field: 'on', message: 'needs "signIn.programs" in the settings' }] })
    }
    const now = clock.now()
    const before = row ? (await listOfferCallers(tx, now)).filter((one) => one.address === row.address).map(({ key }) => key).sort() : []
    const possible = new Set([...(await listPossibleCallers(tx, now)).map(({ key }) => key), ...before])
    const strange = keys.filter((key) => !possible.has(key))
    if (strange.length > 0) throw new HttpError('bad_request', 'One of these programs is not here, has ended, or may not ask agents.', { fields: strange.slice(0, 20).map((key) => ({ field: `callers.${callers.indexOf(key)}`, message: 'is no program that can ask' })) })
    if (row && row.isOn === on && JSON.stringify(before) === JSON.stringify(keys)) return { version: row.version, card: cardUrlOf(settings, area, row.address) }
    const address = row?.address ?? (await freeAddress(tx, name))
    const change = { isOn: on, by: actor.id, at: now }
    if (row) await changeOffer(tx, address, change)
    else await addOffer(tx, { ...name, address, ...change })
    await setOfferCallers(tx, address, keys)
    await addAreaEvent(tx, clock, {
      type: 'asked.changed', v: 1, actor,
      details: { address, kind: name.kind, package: name.package, name: name.name, on, callers: keys, before: { on: row?.isOn ?? false, callers: before }, reason },
    })
    return { version: seen + 1, card: cardUrlOf(settings, area, address) }
  }, 'a2a.change')
}

/** The card as others read it, or would read it. */
export async function cardFor(runtime: Runtime, area: string, name: OfferName): Promise<{ url: string; card: SignedCard['card'] }> {
  const { store, settings } = runtime
  const offered = (await offeredHere(runtime, area)).get(nameOf(name))
  if (!offered) throw new HttpError('not_found', 'No active release here has this, or nothing starts it that others could use.')
  const address = await store.inArea(area, async (tx) => (await getOffer(tx, name))?.address ?? (await freeAddress(tx, name)), 'a2a.address')
  return { url: cardUrlOf(settings, area, address), card: (await signedCardOf(runtime, area, address, offered, { isLong: false })).card }
}

export const possibleCallers = ({ store, clock }: Runtime, area: string) => store.inArea(area, (tx) => listPossibleCallers(tx, clock.now()), 'a2a.callers')
