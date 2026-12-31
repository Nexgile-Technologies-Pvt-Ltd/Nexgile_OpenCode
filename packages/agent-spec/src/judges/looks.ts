/** What a judge looks at, and under which heading it stands in the library (EVA-1). One that comes with the program says both itself; for one that people wrote, its file does. */
import { JUDGE_SEES, type JudgeCheck } from '../schema/index.ts'
import type { JudgeGroup } from './ready.ts'
import type { AnyJudge } from './resolve.ts'

/** The answer, what a model sees beside it, and what only a program looks at. */
export const LOOKS_AT = ['answer', ...JUDGE_SEES, 'clock', 'cost'] as const
export type LooksAt = (typeof LOOKS_AT)[number]

const OF_CHECKS: Partial<Readonly<Record<JudgeCheck['kind'], LooksAt>>> = { tool: 'calls', order: 'calls', failures: 'calls', repeats: 'calls', steps: 'calls', time: 'clock', cost: 'cost' }

/** A program of the package sees what its file names, as a model does (EVA-5). */
export const looksAt = (judge: AnyJudge): LooksAt[] => (judge.kind === 'program' ? [OF_CHECKS[judge.check.kind] ?? 'answer'] : ['answer', ...JUDGE_SEES.filter((one) => judge.sees.includes(one))])

/** The heading for one that people wrote, by the most telling thing that it looks at: whoever judges a conversation sees its calls too. */
export function groupOf(isProgram: boolean, looks: readonly string[]): JudgeGroup {
  if (isProgram) return 'program'
  if (looks.includes('talk')) return 'talks'
  if (looks.includes('calls')) return 'tools'
  return looks.includes('searches') || looks.includes('sources') ? 'knowledge' : 'answer'
}
