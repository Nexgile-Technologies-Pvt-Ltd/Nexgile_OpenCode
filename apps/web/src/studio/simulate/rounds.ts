/** Rounds of simulated users as the page has them (QUA-4, docs/agents/simulated-users.md): who can talk, about what, how much it may cost, and which conversation comes first. */
import type { PackageModel } from '@nexgile/agent-spec/files'
import { READY, READY_USERS } from '@nexgile/agent-spec/simulate'
import { STUDIO_ROUND_LIMITS as L, type StudioRound, type StudioRoundLine, type StudioRoundPlace } from '@nexgile/platform-client'

/** Somebody who can be asked for the next round: a file in `personas/`, or one that comes with the program. */
export interface RoundUser {
  name: string
  title: string
  attacks: boolean
  isReady: boolean
}
export interface RoundWish {
  id: string
  title: string
  refused: boolean
}

const byTitle = <T extends { title: string }>(all: T[]): T[] => all.sort((a, b) => a.title.localeCompare(b.title))

/** Those of the project first. */
export const usersOf = ({ personas }: Pick<PackageModel, 'personas'>): RoundUser[] => [
  ...byTitle(Object.entries(personas).map(([name, { title, attacks = false }]) => ({ name, title, attacks, isReady: false }))),
  ...READY_USERS.map(({ id, title, attacks = false }) => ({ name: `${READY}${id}`, title, attacks, isReady: true })),
]
export const wishesOf = ({ wishes }: Pick<PackageModel, 'wishes'>): RoundWish[] => byTitle(Object.entries(wishes).map(([id, { title, refused = false }]) => ({ id, title, refused })))

export interface Choice {
  users: string[]
  wishes: string[]
  turns: number
  /** US dollars, as it is typed. */
  usd: string
  /** `<runtime> <area>`. Null: the first one that is there. */
  place: string | null
  atOnce: number
  seed: number
}
const USERS_AT_FIRST = 5
export const TURNS = [2, 4, 6, 8, 10, 15, 20, L.turns] as const

/** What the last round had and is still there. Before the first round: the users of the project, or five ready ones, and all wishes that fit. */
export function firstChoice(model: Pick<PackageModel, 'personas' | 'wishes'>, last: StudioRound | null): Choice {
  const [users, wishes] = [usersOf(model), wishesOf(model)]
  const own = users.filter(({ isReady }) => !isReady)
  const before = { users: users.filter(({ name }) => last?.users.some((one) => one.name === name)), wishes: wishes.filter(({ id }) => last?.wishes.some((one) => one.id === id)) }
  const chosen = (before.users.length > 0 ? before.users : own.length > 0 ? own : users.slice(0, USERS_AT_FIRST)).slice(0, L.users)
  const about = (before.wishes.length > 0 ? before.wishes : wishes).slice(0, Math.min(L.wishes, Math.floor(L.conversations / chosen.length)))
  return {
    users: chosen.map(({ name }) => name), wishes: about.map(({ id }) => id), turns: last?.turns ?? 8, usd: last ? Number(last.usd).toFixed(2) : '1.50',
    place: last ? placeKey({ runtimeId: last.runtime.id, area: last.area }) : null, atOnce: last?.atOnce ?? 5, seed: last?.seed ?? 1,
  }
}

export const placeKey = ({ runtimeId, area }: Pick<StudioRoundPlace, 'runtimeId' | 'area'>): string => `${runtimeId} ${area}`
/** A round needs a model that judges. One whose Runtime does not say its models may have it. */
export const canRun = ({ isThere, isTooOld, roles }: StudioRoundPlace): boolean => isThere && !isTooOld && (roles === null || roles.includes('judge'))
export const placeOfChoice = (places: readonly StudioRoundPlace[], key: string | null): StudioRoundPlace | null => places.find((one) => placeKey(one) === key) ?? places.find(canRun) ?? places[0] ?? null

/** `1.50` out of what somebody typed, with a comma too. Null: that is no amount for a round. */
export function amountOf(typed: string): string | null {
  const plain = typed.normalize('NFKC').trim().replace(',', '.')
  return /^\d{1,3}(?:\.\d{1,2})?$/.test(plain) && Number(plain) > 0 && Number(plain) <= L.usd ? plain : null
}

export interface Planned {
  conversations: number
  /** About what it costs, going by the last round. Null: nobody knows yet. */
  aboutUsd: number | null
  problem: 'no_users' | 'no_wishes' | 'too_many' | 'amount' | null
}
export function planOf({ users, wishes, usd }: Pick<Choice, 'users' | 'wishes' | 'usd'>, eachUsd: string | null): Planned {
  const conversations = users.length * wishes.length
  return {
    conversations, aboutUsd: eachUsd === null || conversations === 0 ? null : conversations * Number(eachUsd),
    problem: wishes.length === 0 ? 'no_wishes' : users.length === 0 ? 'no_users' : users.length > L.users || wishes.length > L.wishes || conversations > L.conversations ? 'too_many' : amountOf(usd) === null ? 'amount' : null,
  }
}

/** The place of a conversation in its round, and the way back. */
export const placeOfTalk = ({ wishes }: Pick<StudioRound, 'wishes'>, user: number, wish: number): number => user * wishes.length + wish
export const whoOfTalk = ({ wishes }: Pick<StudioRound, 'wishes'>, place: number): { user: number; wish: number } => ({ user: Math.floor(place / wishes.length), wish: place % wishes.length })
export const conversationsOf = ({ users, wishes }: Pick<StudioRound, 'users' | 'wishes'>): number => users.length * wishes.length
export const isOpen = ({ state }: Pick<StudioRound, 'state'>): boolean => state === 'waiting' || state === 'running'

/** What a person said counts, and not the judge. */
export const resultOf = ({ verdict, result }: Pick<StudioRoundLine, 'verdict' | 'result'>): StudioRoundLine['result'] => verdict ?? result

const ORDER = { not_good: 0, unknown: 1, good: 2 } as const
/** The conversation that is read first: one that is not good. Null: none is over yet. */
export const firstToRead = (talks: readonly StudioRoundLine[]): number | null => [...talks].sort((a, b) => ORDER[resultOf(a)] - ORDER[resultOf(b)] || a.place - b.place)[0]?.place ?? null
/** The same among those of one user. When none of theirs is over, their first one. */
export function firstOfUser(round: Pick<StudioRound, 'wishes'>, talks: readonly StudioRoundLine[], user: number, wish: number): number {
  const place = placeOfTalk(round, user, wish)
  const own = talks.filter((one) => whoOfTalk(round, one.place).user === user)
  return own.some((one) => one.place === place) ? place : (firstToRead(own) ?? place)
}

/** A round that was not judged at all, or of which nothing is there, has no share. */
export const sharesOf = ({ counts }: Pick<StudioRound, 'counts'>): { good: number; of: number } => ({ good: counts.good, of: counts.over })
