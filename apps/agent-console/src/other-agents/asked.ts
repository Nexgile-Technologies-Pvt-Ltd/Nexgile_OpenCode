/** Which of our agents others may ask (docs/agents/asked-by-others.md): what the page shows of an offer, and which one it is by its address. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { Answer } from '../api/client.ts'
import { agentsPath } from './address.ts'

export type Asked = Answer<'asked.list'>
export type Offer = Asked['offers'][number]
export type Caller = Answer<'asked.callers'>['callers'][number]

/** `workflow/refunds/refund` */
export const keyOf = ({ kind, package: pack, name }: Pick<Offer, 'kind' | 'package' | 'name'>): string => `${kind}/${pack}/${name}`

/** The page with the card of this one. The search for the agents that ours ask stays as it is. */
export const offerPath = (area: string, offer: Offer, search: string): string => agentsPath(area, search, keyOf(offer))

/** The one that the address names, or the first that others can ask, or the first that has a card at all. Undefined: there is none. */
export function chosenOf(offers: readonly Offer[], key: string | null): Offer | undefined {
  const there = offers.filter(({ release }) => release !== null)
  return offers.find((one) => keyOf(one) === key) ?? there.find(({ on }) => on) ?? there[0] ?? offers[0]
}

export const matches = (offer: Offer, words: string): boolean => [offer.title, offer.packageTitle, offer.name, ...offer.callers.map(({ name }) => name)].some((text) => lookedFor(text).includes(words))

/** What somebody has to know to find and to ask the agent. The whole card has more, such as its signature. */
export function shortCard(card: Readonly<Record<string, unknown>>): object {
  const { name, supportedInterfaces, skills, capabilities } = card as { name?: unknown; supportedInterfaces?: unknown; skills?: ReadonlyArray<{ id?: unknown; tags?: unknown }>; capabilities?: Record<string, unknown> }
  const { streaming, pushNotifications } = capabilities ?? {}
  return { name, supportedInterfaces, skills: skills?.map(({ id, tags }) => ({ id, tags })), capabilities: { streaming, pushNotifications } }
}

function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`
  if (typeof value !== 'object' || value === null) return JSON.stringify(value)
  const parts = Object.entries(value).filter(([, one]) => one !== undefined)
  return parts.length === 0 ? '{}' : `{ ${parts.map(([name, one]) => `${JSON.stringify(name)}: ${inline(one)}`).join(', ')} }`
}
/** JSON that is read at one look: each part stands on a line of its own, and so do the things of a list that is too long for one. */
export function cardText(card: object): string {
  const lines = Object.entries(card).filter(([, part]) => part !== undefined).map(([name, part]) => {
    const text = inline(part)
    return `  ${JSON.stringify(name)}: ${Array.isArray(part) && text.length > 60 ? `[\n${part.map((one) => `    ${inline(one)}`).join(',\n')}\n  ]` : text}`
  })
  return `{\n${lines.join(',\n')}\n}`
}

/** A program that comes with a key alone stands for no person. */
export const canAsk = ({ forPrograms }: Pick<Offer, 'forPrograms'>, { clientId }: Pick<Caller, 'clientId'>): boolean => forPrograms || clientId !== null

export interface PossibleCaller extends Pick<Caller, 'key' | 'name' | 'clientId'> {
  hasEnded: boolean
}
/** Those who can be named, and those who were: one of them can have ended since. By their names. */
export function callersFor(offer: Pick<Offer, 'callers'>, possible: readonly Caller[]): PossibleCaller[] {
  const ended = offer.callers.filter(({ key }) => !possible.some((one) => one.key === key))
  return [...possible.map((one) => ({ ...one, hasEnded: false })), ...ended].sort((one, other) => one.name.localeCompare(other.name))
}
