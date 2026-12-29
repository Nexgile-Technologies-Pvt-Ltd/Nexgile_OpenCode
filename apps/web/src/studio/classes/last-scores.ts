/** What the steps with a score (FLW-6) and those that plan their own work (FLW-7) came to in the newest try of a workflow, for its picture. */
import type { Step } from '@nexgile/agent-spec/schema'
import type { TryStep } from '@nexgile/agent-spec/studio-link'
import type { Picture, PictureStep } from '@nexgile/agent-picture'
import { firstRoundOf, type LastTry } from '../reshape/last-values'
import { hasScores } from '../try/Scores'

export interface LastScores extends Pick<LastTry, 'tryId' | 'startedAt'> {
  /** By the ids of the steps. Of a step inside a loop it is what its first round gave. */
  steps: ReadonlyMap<string, TryStep>
}

/** Nothing is read for a workflow without such a step. */
export const givesScores = ({ steps }: Pick<Picture, 'steps'>): boolean => steps.some(({ known }) => known === 'classify' || known === 'rank' || known === 'improve' || known === 'plan')

export function lastScoresOf({ tryId, startedAt, steps }: LastTry): LastScores {
  const found = new Map<string, TryStep>()
  for (const step of steps) {
    const id = firstRoundOf(step.key)
    if (id !== undefined && step.state !== 'skipped' && (hasScores(step) || step.plan)) found.set(id, step)
  }
  return { tryId, startedAt, steps: found }
}

type Titled = Pick<Extract<Step, { kind: 'classify' }>, 'kind'> & { classes: readonly { id: string; title: string }[] }
/** The classes of a step as its file has them now. A step that somebody is changing can hold anything. */
export function classesNow({ known, value }: Pick<PictureStep, 'known' | 'value'>): Titled | null {
  if (known !== 'classify') return null
  const classes = Array.isArray(value.classes) ? value.classes : []
  return {
    kind: 'classify',
    classes: classes.flatMap((one: unknown) => {
      const { id, title } = (typeof one === 'object' && one !== null ? one : {}) as { id?: unknown; title?: unknown }
      return typeof id === 'string' ? [{ id, title: typeof title === 'string' && title !== '' ? title : id }] : []
    }),
  }
}

/** Those that say something about the step as it is now: it is still of this kind, and still has each class that got a score. */
export function scoresOf(step: Pick<PictureStep, 'id' | 'known' | 'value'>, { steps }: LastScores): TryStep | null {
  const scored = steps.get(step.id)
  if (!scored || scored.kind !== step.known) return null
  const now = classesNow(step)
  if (now === null) return scored
  const output = scored.output !== null && 'value' in scored.output ? scored.output.value : null
  const scores = (output as { scores?: readonly { class?: unknown }[] } | null)?.scores ?? []
  return scores.every((one) => now.classes.some(({ id }) => id === one.class)) ? scored : null
}
