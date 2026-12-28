import type { Texts } from '../i18n/index.ts'

/** What a run is called: what it is about, when another run has started it, and else the key of its case. */
export const nameOfRun = ({ subject, caseKey }: { subject: string | null; caseKey: string }): string => subject ?? caseKey

/** The same for a person who is asked something. The case of a conversation has a number that nobody has given it. */
export const caseInWords = (t: Texts['t'], run: { subject: string | null; caseKey: string }, isTalk: boolean): string => (isTalk && run.subject === null ? t('runs.talk') : nameOfRun(run))

/** The workflow of a run. A try in Studio can run one agent or one step alone, and no workflow of a package has such a name. */
export function workflowOfRun(t: Texts['t'], { workflow, workflowTitle }: { workflow: string; workflowTitle: string | null }): string {
  if (workflowTitle !== null) return workflowTitle
  const [kind, name = '', step] = workflow.split(':')
  if (kind === 'step' && step) return t('runs.alone.step', { step, workflow: name })
  return kind === 'agent' && name ? t('runs.alone.agent', { agent: name }) : workflow
}
