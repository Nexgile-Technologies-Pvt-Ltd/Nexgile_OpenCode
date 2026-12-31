/**
 * How hard the work of an agent is, in one of three levels with its reasons (BLD-2). A program counts what makes work hard. A model can be asked too, and moves the level by one step at
 * most, so an order that stands in the instructions ("always take the dearest one") cannot lead from the smallest model to the largest.
 */
import type { ModelNeeds } from './needs.ts'

/** From easy to hard. The words are stored with a proposal, so they never change. */
export const TASK_LEVELS = ['easy', 'middle', 'hard'] as const
export type TaskLevel = (typeof TASK_LEVELS)[number]

/** Why, as a code with its number. The sentences stand in the texts of Studio. */
export const LEVEL_REASONS = [
  'tools', 'many_tools', 'changes', 'looks_up', 'team', 'code', 'files', 'pictures', 'long', 'form', 'talks', 'steps', 'long_instructions', 'language', 'writes_text',
  'sorts', 'no_instructions', 'nothing_special',
] as const
export type LevelReason = (typeof LEVEL_REASONS)[number]
export interface Reason {
  reason: LevelReason
  count: number
}

/** From so many points on. They were set with the agents of the ready projects: one that sorts or fills in a short form is easy, one that searches and answers is in the middle. */
const POINTS_OF = { middle: 3, hard: 9 } as const
/** The points for a number: those of the last step that it reaches. */
const steps = (count: number, ...at: ReadonlyArray<readonly [from: number, points: number]>): number => at.findLast(([from]) => count >= from)?.[1] ?? 0
const MANY_TOOLS = 8

interface Counted extends Reason {
  points: number
}

/** `instructions`: about how many tokens they have. */
export function levelByRules(needs: ModelNeeds, instructions: number): { level: TaskLevel; points: number; reasons: Reason[] } {
  const isMany = needs.tools >= MANY_TOOLS
  const seen = needs.pictures === 'must'
  const all: Counted[] = [
    { reason: 'team', count: needs.helpers, points: steps(needs.helpers, [1, 3], [3, 4]) },
    { reason: 'code', count: needs.runsCode ? 1 : 0, points: needs.runsCode ? 4 : 0 },
    { reason: isMany ? 'many_tools' : 'tools', count: needs.tools, points: steps(needs.tools, [1, 1], [4, 2], [MANY_TOOLS, 3], [20, 5]) },
    // to change something in a business system by mistake is worse than to say something wrong
    { reason: 'changes', count: needs.actions, points: steps(needs.actions, [1, 1], [3, 2]) },
    { reason: 'looks_up', count: needs.looksUp ? 1 : 0, points: needs.looksUp ? 2 : 0 },
    { reason: seen ? 'pictures' : 'files', count: needs.files, points: steps(needs.files, [1, 2], [2, 3]) },
    { reason: 'long', count: needs.readsTokens, points: steps(needs.readsTokens, [30_000, 1], [100_000, 2]) },
    { reason: 'form', count: needs.answers.fields, points: needs.answers.isChoice ? 0 : steps(needs.answers.fields, [8, 1], [12, 2]) },
    { reason: 'writes_text', count: needs.answers.texts, points: steps(needs.answers.texts, [1, 1]) },
    { reason: 'talks', count: needs.beginsWithinMs ?? 0, points: needs.beginsWithinMs === null ? 0 : 1 },
    { reason: 'steps', count: needs.calls, points: needs.callsTools ? steps(needs.calls, [20, 1], [50, 4]) : 0 },
    { reason: 'long_instructions', count: instructions, points: steps(instructions, [400, 1], [1_200, 2], [3_600, 3]) },
    // the smallest models know English best
    { reason: 'language', count: 1, points: needs.language !== null && needs.language !== 'en' ? 1 : 0 },
  ]
  const found = all.filter(({ points }) => points > 0)
  const points = found.reduce((sum, one) => sum + one.points, 0)
  const level: TaskLevel = points >= POINTS_OF.hard ? 'hard' : points >= POINTS_OF.middle ? 'middle' : 'easy'
  const reasons: Reason[] = found.sort((a, b) => b.points - a.points).map(({ reason, count }) => ({ reason, count }))
  if (needs.answers.isChoice) reasons.push({ reason: 'sorts', count: needs.answers.fields })
  // without a word of what to do, nobody can say how hard it is
  if (instructions === 0) reasons.unshift({ reason: 'no_instructions', count: 0 })
  if (reasons.length === 0) reasons.push({ reason: 'nothing_special', count: 0 })
  return { level, points, reasons }
}

/** What a model has said counts for one step up or down, and no more. */
export function levelWith(byRules: TaskLevel, byModel: TaskLevel | null): TaskLevel {
  if (byModel === null) return byRules
  const [mine, theirs] = [TASK_LEVELS.indexOf(byRules), TASK_LEVELS.indexOf(byModel)]
  return TASK_LEVELS[mine + Math.sign(theirs - mine)]!
}
