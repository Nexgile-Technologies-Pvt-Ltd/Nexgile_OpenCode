/** LRN-4: what the section **What it read** of **Improve our skills** works out without a screen (LearningParts.tsx shows it). */
import { LEARNING_PLACE_KINDS, type LearningCounts, type LearningPlaceKind, type LearningRead, type RecommendedAutomation } from '@nexgile/platform-client'

/** The Recommended entry whose runs learn (`IMPROVE_SKILLS_ID` of `@nexgile/spec-model/automations/recommended`; a test keeps them the same). */
export const LEARNING_ENTRY = 'improve-skills'

/** What the page of before the new screens lists: its proposals stand on the new screens alone (LRN-5), so it is offered there alone. */
export const onThePageOfBefore = (entries: readonly RecommendedAutomation[]): RecommendedAutomation[] => entries.filter((e) => e.id !== LEARNING_ENTRY)

export const READS_PAGE_SIZE = 5

/** Each kind of place in words with its number: "8 shared chats". */
export const PLACE_KIND_KEYS: Readonly<Record<LearningPlaceKind, string>> = {
  chat: 'specs.automations.reads.kind.chat',
  rating: 'specs.automations.reads.kind.rating',
  finding: 'specs.automations.reads.kind.finding',
  suggestion: 'specs.automations.reads.kind.suggestion',
  run: 'specs.automations.reads.kind.run',
}

export interface CountLine {
  kind: LearningPlaceKind
  found: number
  /** The newest of them, when there were more than a run looks at. */
  newest: number | null
}

/** The kinds that had something, in the order of a page. */
export const countLines = (counts: LearningCounts): CountLine[] =>
  LEARNING_PLACE_KINDS.filter((k) => counts[k].found > 0).map((kind) => ({ kind, found: counts[kind].found, newest: counts[kind].read < counts[kind].found ? counts[kind].read : null }))

/** The places the run could read, over all kinds. */
export const placesOf = (counts: LearningCounts): number => LEARNING_PLACE_KINDS.reduce((n, k) => n + counts[k].read, 0)

/** Earlier runs put behind those on the screen, each once; a read of the newest keeps what somebody has opened. */
export const readsAfter = (shown: readonly LearningRead[], more: readonly LearningRead[]): LearningRead[] => [...shown, ...more.filter((r) => !shown.some((s) => s.runId === r.runId))]
export const readsAgain = (shown: readonly LearningRead[], newest: readonly LearningRead[]): LearningRead[] => readsAfter(newest, shown)
