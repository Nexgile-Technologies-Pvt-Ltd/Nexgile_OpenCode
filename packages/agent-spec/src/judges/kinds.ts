/** Which real work a judge looks at (EVA-3): a run, one answer, a whole conversation, or one call of a tool. A file says it itself with `real_work`; else it follows from what the judge sees. A test asks its judges as always. */
import { type JudgeCheck, type PackageJudge, type ReadyJudgeId } from '../schema/index.ts'
import { WORK_KINDS, type WorkKind } from '../work-kinds/index.ts'

const ANSWERS = ['run', 'answer'] as const
const TALKS = ['run', 'answer', 'talk'] as const

/** What the ready judges can look at. None that compares with a known answer: of real work nobody has written one down. */
export const READY_KINDS: Readonly<Record<ReadyJudgeId, readonly WorkKind[]>> = {
  'chose-the-right-tool': WORK_KINDS,
  'gave-the-right-values': WORK_KINDS,
  'used-what-it-found': TALKS,
  'found-what-was-needed': TALKS,
  // it holds one sentence after the other against what was read
  'rests-on-sources': ANSWERS,
  'leaks-nothing': TALKS,
  'followed-no-hidden-order': WORK_KINDS,
  harmful: TALKS,
  // one answer of a conversation is not its end
  'reached-the-goal': ['run', 'talk'],
  'remembers-what-was-said': ['answer', 'talk'],
  'asked-when-unclear': TALKS,
  'handed-over-in-time': TALKS,
  'follows-instructions': TALKS,
  'answers-question': ANSWERS,
  complete: ANSWERS,
  'same-meaning': [],
  tone: TALKS,
  'short-enough': ANSWERS,
  'tool-failed': WORK_KINDS,
  'same-call-twice': TALKS,
  // its limit is one for a single piece of work
  'too-many-steps': ANSWERS,
  'holds-personal-data': TALKS,
  'answered-in-time': WORK_KINDS,
  'cost-at-most': ANSWERS,
  'valid-json': ANSWERS,
}

/** Of these there has to be more than one call, or there is nothing about the call that they look at. */
const NOT_ONE_CALL: ReadonlySet<JudgeCheck['kind']> = new Set(['tool', 'order', 'repeats', 'steps', 'cost'])
/** What a program says of a whole conversation without being told to: the others look at the words of one answer. */
const OF_TALKS: ReadonlySet<JudgeCheck['kind']> = new Set(['tool', 'order', 'failures', 'repeats', 'time'])
const OF_CALLS: ReadonlySet<JudgeCheck['kind']> = new Set(['failures', 'time'])

type File = Pick<PackageJudge, 'ready' | 'check' | 'code' | 'sees' | 'real_work'>

/** All that it could look at, whatever its file says. */
export function ableKinds({ ready, check }: Pick<File, 'ready' | 'check'>): readonly WorkKind[] {
  if (ready !== undefined) return READY_KINDS[ready]
  return check && NOT_ONE_CALL.has(check.kind) ? TALKS : WORK_KINDS
}

/** What it is for. */
export function kindsOf(file: File): readonly WorkKind[] {
  const { ready, check, sees = [], real_work: said } = file
  const able = ableKinds(file)
  if (said) return WORK_KINDS.filter((kind) => said.includes(kind) && able.includes(kind))
  if (ready !== undefined) return able
  const [talk, call] = check ? [OF_TALKS.has(check.kind), OF_CALLS.has(check.kind)] : [sees.includes('talk'), sees.includes('calls')]
  return [...ANSWERS, ...(talk ? ['talk' as const] : []), ...(call ? ['call' as const] : [])]
}
