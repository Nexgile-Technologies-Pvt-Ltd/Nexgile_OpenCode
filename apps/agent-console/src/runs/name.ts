import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { Times } from './times.ts'

/** What a run is called: what it is about, when another run has started it, and else the key of its case. */
export const nameOfRun = ({ subject, caseKey }: { subject: string | null; caseKey: string }): string => subject ?? caseKey

type Named = Parameters<typeof nameOfRun>[0] & { createdAt: string }

/**
 * What two runs are called that stand beside each other, safe to show. A run and its repeat belong to one case, and so have one name: then the
 * time at which each began stands before it, and in the same minute its place.
 */
export function namesBeside([one, other]: readonly [Named, Named], times: Times): readonly [string, string] {
  const [first, second] = [visible(nameOfRun(one)), visible(nameOfRun(other))]
  if (first !== second) return [first, second]
  const began = times.day(one.createdAt) === times.day(other.createdAt) ? times.time : times.moment
  const [a, b] = [began(one.createdAt), began(other.createdAt)]
  return a === b ? [`1 · ${first}`, `2 · ${second}`] : [`${a} · ${first}`, `${b} · ${second}`]
}

/** The number of a run, which is also the key of its case where its package names nothing better: as much of it as tells two cases apart, and as the search takes. */
const NUMBER = /^([\da-f]{8}-[\da-f]{4})-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

/** What a run is called for a person who is asked something. The case of a conversation has a number that nobody has given it, and some other cases have nothing but a long one.
 * `isAfterTheWord`: "Case:" stands before it already. */
export function caseInWords(t: Texts['t'], run: { subject: string | null; caseKey: string }, isTalk: boolean, isAfterTheWord = false): string {
  if (isTalk && run.subject === null) return t('runs.talk')
  const number = run.subject === null ? NUMBER.exec(run.caseKey)?.[1] : undefined
  if (number === undefined) return nameOfRun(run)
  return isAfterTheWord ? number : t('runs.numbered', { number })
}

/** The workflow of a run. A try in Studio can run one agent or one step alone, and no workflow of a package has such a name. */
export function workflowOfRun(t: Texts['t'], { workflow, workflowTitle }: { workflow: string; workflowTitle: string | null }): string {
  if (workflowTitle !== null) return workflowTitle
  const [kind, name = '', step] = workflow.split(':')
  if (kind === 'step' && step) return t('runs.alone.step', { step, workflow: name })
  return kind === 'agent' && name ? t('runs.alone.agent', { agent: name }) : workflow
}
