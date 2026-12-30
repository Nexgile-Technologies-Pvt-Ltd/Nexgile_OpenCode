/**
 * SWI-1: when an automation is offered, and to whom (docs/specs/automations.md, "Offered at the right moment"). Pure: the facts come
 * from `facts.ts`, the answers from `store.ts`.
 *
 * | Offer | Moment |
 * | --- | --- |
 * | `compare` | a repository is connected and nobody was asked yet (DFT-6's question), or code was merged that pages name |
 * | `design` | requirements were changed after their design was written |
 * | `sort` | three messages have arrived and none has a theme |
 *
 * - One answer counts for the project. **Not now** is quiet for `OFFER_QUIET_DAYS` days; then it is offered again, also when nothing new
 *   happened. **Never here** and **Yes** are for ever: who switches an automation off again is not asked about it.
 * - A line that a person already knows (its automation is there, and it was no **Try it once** that made it) is not offered.
 * - A person sees nothing in their first `OFFER_SETTLED_MINUTES` minutes in the project, and gets at most one new offer in
 *   `OFFER_EVERY_HOURS` hours, in all projects of the organisation together. What they were shown stays until somebody answers it.
 */
import { AUTOMATION_OFFERS, OFFER_EVERY_HOURS, OFFER_QUIET_DAYS, OFFER_SETTLED_MINUTES, OFFER_SORT_FROM, type AutomationOfferAnswer, type AutomationOfferId, type OfferCause } from '@nexgile/platform-client'

const DAY_MS = 86_400_000

/** How long ago something may have happened and still be called a moment: what a team did last month is no news. */
export const MOMENT_DAYS = 14

/** What became of an offer in a project. */
export interface OfferState {
  number: number
  answer: AutomationOfferAnswer | null
  answeredAt: Date | null
  quietUntil: Date | null
  /** Somebody tried it once, which left an automation that is off. */
  isTried: boolean
}
export const NO_ANSWER: OfferState = { number: 0, answer: null, answeredAt: null, quietUntil: null, isTried: false }

/** How a line stands in the project. */
export interface LineStand {
  /** It could run if it was switched on now: no switch, pause or missing connection stops it. */
  canRun: boolean
  isOn: boolean
  /** The project has an automation of the line, on or off. */
  isThere: boolean
  /** Somebody switched one on or off. */
  wasSwitched: boolean
}

/** A push that changed files which pages name, while nothing compared it. */
export interface MergeChance {
  at: Date
  /** `repositories.id`, and its name. */
  repositoryId: string
  repository: string
  commit: string
  before: string | null
  deliveryId: string
  /** How many pages. */
  documents: number
}

/** What happened in the project; dates of the newest. */
export interface Happened {
  /** Code was merged that pages name, the last time. */
  merge: MergeChance | null
  /** Requirements that were changed after their design was written. */
  requirement: { at: Date; documentId: string; title: string } | null
  feedback: { count: number; themed: number; at: Date | null }
  /** DFT-6: a repository is connected whose checks are off and about which nobody was asked. */
  isConnected: boolean
}

export interface Due {
  offer: AutomationOfferId
  number: number
  cause: OfferCause
  /** For the order in which a person gets them: the newest moment first. */
  at: number
}

const within = (at: Date, now: number): boolean => now - at.getTime() < MOMENT_DAYS * DAY_MS

/** The cause of an offer at this moment; null: it would help nobody now. */
export function causeOf(offer: AutomationOfferId, happened: Happened, now: number): OfferCause | null {
  switch (offer) {
    case 'compare':
      if (happened.merge && within(happened.merge.at, now)) return { kind: 'merge', at: happened.merge.at.toISOString(), repository: happened.merge.repository, documents: happened.merge.documents }
      return happened.isConnected ? { kind: 'connected' } : null
    case 'design':
      return happened.requirement && within(happened.requirement.at, now)
        ? { kind: 'requirement', at: happened.requirement.at.toISOString(), documentId: happened.requirement.documentId, title: happened.requirement.title }
        : null
    case 'sort': {
      const { count, themed, at } = happened.feedback
      return count >= OFFER_SORT_FROM && themed === 0 && at ? { kind: 'feedback', at: at.toISOString(), count } : null
    }
  }
}

/** Whether nobody of the project is to be asked about a line: it is on, cannot run, was answered, or is known. */
function isSettled(state: OfferState, line: LineStand, now: number): boolean {
  if (!line.canRun || line.isOn) return true
  if (state.answer === 'yes' || state.answer === 'never') return true
  if (state.answer === 'not_now' && state.quietUntil && state.quietUntil.getTime() > now) return true
  return line.wasSwitched || (line.isThere && !state.isTried)
}

/** What the project is to be asked now, the newest moment first. */
export function dueOffers(states: Readonly<Record<AutomationOfferId, OfferState>>, lines: Readonly<Record<AutomationOfferId, LineStand>>, happened: Happened, now: number): Due[] {
  const due: Due[] = []
  for (const offer of AUTOMATION_OFFERS) {
    const state = states[offer]
    if (isSettled(state, lines[offer], now)) continue
    const cause = causeOf(offer, happened, now)
    const again = state.answer === 'not_now' && state.answeredAt ? { cause: { kind: 'again', at: state.answeredAt.toISOString() } satisfies OfferCause, at: state.quietUntil?.getTime() ?? 0 } : null
    if (cause) due.push({ offer, number: state.number, cause, at: 'at' in cause ? Date.parse(cause.at) : 0 })
    else if (again) due.push({ offer, number: state.number, ...again })
  }
  return due.sort((a, b) => b.at - a.at)
}

/** What a person has seen in a project, and when they were last given something new anywhere in the organisation. */
export interface View {
  since: Date
  shown: Readonly<Partial<Record<AutomationOfferId, number>>>
  lastOfferedAt: Date | null
}

/** What the person sees of it, in the order of the page, and the one that is new for them (to be noted). */
export function shownTo(view: View, due: readonly Due[], now: number): { show: Due[]; isNew: Due | null } {
  if (now - view.since.getTime() < OFFER_SETTLED_MINUTES * 60_000) return { show: [], isNew: null }
  const isKnown = (d: Due) => view.shown[d.offer] === d.number
  const mayGetOne = view.lastOfferedAt === null || now - view.lastOfferedAt.getTime() >= OFFER_EVERY_HOURS * 3_600_000
  const isNew = (mayGetOne && due.find((d) => !isKnown(d))) || null
  const show = due.filter((d) => isKnown(d) || d === isNew)
  return { show: show.sort((a, b) => AUTOMATION_OFFERS.indexOf(a.offer) - AUTOMATION_OFFERS.indexOf(b.offer)), isNew }
}

/** Until when **Not now** holds. */
export const quietUntil = (now: number): Date => new Date(now + OFFER_QUIET_DAYS * DAY_MS)
