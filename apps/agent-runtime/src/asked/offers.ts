/** Which of our agents others can ask, by the address that they come to (OPN-4). One that is not switched on is not there, for nobody. */
import { findActiveDigest, getOpenOffer, mayAskOffer, type OfferRow } from '@nexgile/agent-runtime/store'
import type { AgentPackage, Trigger } from '@nexgile/agent-spec/schema'
import { hasFeature } from '../features.ts'
import type { Runtime } from '../runtime.ts'
import { MAY_START, rolesOf } from '../runs/may-see.ts'
import { CARD_PATH, type CardPlace, cardOf, type Offered, type SignedCard } from './card.ts'
import { AskedError } from './protocol.ts'
import type { Asker } from './who.ts'

export interface OpenOffer {
  area: string
  row: OfferRow
  offered: Offered
}

export const notThere = (): AskedError => new AskedError('NOT_THERE', 'There is no agent at this address.')

/** What of a package others can ask for. Null: nothing starts it that they could use. */
export function offeredIn(pkg: AgentPackage, { kind, name }: Pick<OfferRow, 'kind' | 'name'>, hasChat: boolean): Offered | null {
  if (kind === 'agent') return hasChat && Object.hasOwn(pkg.agents, name) && pkg.agents[name]!.chat ? { kind, pkg, id: name } : null
  if (!Object.hasOwn(pkg.workflows, name)) return null
  return pkg.workflows[name]!.triggers.some((trigger) => trigger.kind === 'api' || trigger.kind === 'manual') ? { kind, pkg, id: name } : null
}

/** The agent at this address. */
export async function openOffer(runtime: Runtime, area: string, address: string): Promise<OpenOffer> {
  const { settings, store, releases } = runtime
  if (!hasFeature(settings, area, 'a2a')) throw notThere()
  const found = await store.inArea(area, async (tx) => {
    const row = await getOpenOffer(tx, address)
    return row && { row, digest: await findActiveDigest(tx, row.package) }
  }, 'a2a.offer')
  const pkg = found?.digest ? await releases.load(area, found.digest) : null
  const offered = found && pkg && offeredIn(pkg, found.row, hasFeature(settings, area, 'chat'))
  if (!offered) throw notThere()
  return { area, row: found!.row, offered }
}

export const mayAsk = ({ store }: Runtime, { area, row }: OpenOffer, { key }: Asker): Promise<boolean> => store.inArea(area, (tx) => mayAskOffer(tx, row.address, key.id), 'a2a.may_ask')

/** Which start of the workflow this caller comes through: a program through one for programs, and somebody in the name of a person through one for people. */
export function triggerFor({ area, offered }: OpenOffer, { person }: Asker): { trigger: Trigger; openTo: readonly string[] | null } {
  const { triggers, title } = offered.pkg.workflows[offered.id]!
  if (person === null) {
    const trigger = triggers.find(({ kind }) => kind === 'api')
    if (!trigger) throw new AskedError('NOT_ALLOWED', `"${title}" is only started by people. Come with a token of the sign-in service that was made for a person.`)
    return { trigger, openTo: null }
  }
  const roles = rolesOf(person, area)
  const mayAll = MAY_START.some((role) => roles.has(role))
  const trigger = triggers.find((one) => one.kind === 'manual' && (mayAll || one.open_to?.some((role) => roles.has(role.replace(/^role:/, '')))))
  if (!trigger) throw new AskedError('NOT_ALLOWED', `This person may not start "${title}".`)
  return { trigger, openTo: mayAll ? null : [...roles] }
}

/** Where the agents of this Runtime are for others. */
export const baseOf = ({ address: { origin, path } }: Runtime['settings']): string => `${origin}${path}/a2a`
export const urlOf = (settings: Runtime['settings'], area: string, address: string): string => `${baseOf(settings)}/${area}/${address}`
export const cardUrlOf = (settings: Runtime['settings'], area: string, address: string): string => `${urlOf(settings, area, address)}${CARD_PATH}`

export function placeOf(runtime: Pick<Runtime, 'settings'>, area: string, address: string): CardPlace {
  return { url: urlOf(runtime.settings, area, address), area, signIns: { program: null, person: null }, canCallBack: false }
}

export const signedCardOf = (runtime: Pick<Runtime, 'settings' | 'asked'>, area: string, address: string, offered: Offered, how: { isLong: boolean }): SignedCard =>
  runtime.asked.cards.sign(cardOf(placeOf(runtime, area, address), offered, how), `${baseOf(runtime.settings)}/keys`)
