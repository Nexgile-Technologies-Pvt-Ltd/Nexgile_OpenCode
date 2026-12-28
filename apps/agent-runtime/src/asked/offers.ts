/** Which of our agents others can ask, by the address that they come to (OPN-4). One that is not switched on is not there, for nobody. */
import { findActiveDigest, getOpenOffer, hasOpenHost, mayAskOffer, type OfferRow } from '@nexgile/agent-runtime/store'
import type { AgentPackage, Trigger } from '@nexgile/agent-spec/schema'
import { hasFeature } from '../features.ts'
import type { Runtime } from '../runtime.ts'
import { MAY_START, rolesOf } from '../runs/may-see.ts'
import { CARD_PATH, type CardPlace, cardOf, type Offered, openToOf, type SignedCard } from './card.ts'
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
  const offered: Offered = { kind, pkg, id: name }
  const { programs, people } = openToOf(offered)
  return programs || people ? offered : null
}

/** Whether somebody could ask for it: what only people start needs a sign-in service whose tokens this Runtime takes. */
export const canBeAsked = ({ signIn }: Pick<Runtime['settings'], 'signIn'>, offered: Offered): boolean => openToOf(offered).programs || Boolean(signIn?.programs)

/** What an address can be: `a2a_offers` takes no other. With a byte 0 in it, PostgreSQL would not even look. */
const ADDRESS = /^[a-z0-9][a-z0-9-]{0,199}$/

/** The agent at this address. */
export async function openOffer(runtime: Runtime, area: string, address: string): Promise<OpenOffer> {
  const { settings, store, releases } = runtime
  if (!ADDRESS.test(address) || !hasFeature(settings, area, 'a2a')) throw notThere()
  const found = await store.inArea(area, async (tx) => {
    const row = await getOpenOffer(tx, address)
    return row && { row, digest: await findActiveDigest(tx, row.package) }
  }, 'a2a.offer')
  const pkg = found?.digest ? await releases.load(area, found.digest) : null
  const offered = found && pkg && offeredIn(pkg, found.row, hasFeature(settings, area, 'chat'))
  if (!offered || !canBeAsked(settings, offered)) throw notThere()
  return { area, row: found!.row, offered }
}

/** Null: this caller may ask the agent. */
export async function whyNot({ store }: Runtime, { area, row }: OpenOffer, { key, person }: Asker): Promise<string | null> {
  if (!(await store.inArea(area, (tx) => mayAskOffer(tx, row.address, key.id), 'a2a.may_ask'))) return 'This program may not ask this agent. An administrator of the area can allow it.'
  // as on the pages: whoever has no role in the area does not see it, whatever they have begun there
  return person !== null && rolesOf(person, area).size === 0 ? 'The person of this token has no role in this area.' : null
}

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

/** Whether a caller can name an address: an administrator has allowed a host for it. */
export const canCallBack = async ({ settings, store }: Pick<Runtime, 'settings' | 'store'>, area: string): Promise<boolean> =>
  hasFeature(settings, area, 'programs') && (await store.inArea(area, (tx) => hasOpenHost(tx), 'a2a.hosts'))

export type CardParts = Pick<Runtime, 'settings' | 'asked' | 'signIn' | 'store'>
async function placeOf(runtime: CardParts, area: string, address: string): Promise<CardPlace> {
  const service = await runtime.signIn?.service.forPrograms()
  return { url: urlOf(runtime.settings, area, address), area, signIns: { program: service?.tokenUrl ? { tokenUrl: service.tokenUrl, scopes: service.scopes } : null, person: service?.describedAt ?? null }, canCallBack: await canCallBack(runtime, area) }
}

export const signedCardOf = async (runtime: CardParts, area: string, address: string, offered: Offered, how: { isLong: boolean }): Promise<SignedCard> =>
  runtime.asked.cards.sign(cardOf(await placeOf(runtime, area, address), offered, how), `${baseOf(runtime.settings)}/keys`)
