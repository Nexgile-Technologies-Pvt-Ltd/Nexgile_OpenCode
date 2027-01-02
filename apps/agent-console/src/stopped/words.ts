/** What the page says about the cases that wait at a stop (docs/agents/stops.md#cases-that-wait). Pure, so that every state has a test. */
import type { Answer } from '../api/client.ts'
import { keyNamed, type Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

export type AtStop = Answer<'stops.cases'>
export type CaseAtStop = AtStop['cases'][number]
/** So many somebody can tick for one press. A test holds it and the Runtime together. */
export const MOST_TICKED = 100
/** Whoever looks at a list in the morning sees at once which ones do not reach the next morning. */
const SOON_MS = 24 * 3_600_000

export const endsSoon = ({ deadline }: Pick<CaseAtStop, 'deadline'>, now: number): boolean => deadline !== null && Date.parse(deadline) - now <= SOON_MS

/** What a person has said about a case, and what has become of it. `asks`: nothing happens until somebody says something else. */
export function saidWords({ t }: Pick<Texts, 't'>, { said }: Pick<CaseAtStop, 'said'>, moment: (at: string) => string): { text: string; asks: boolean } | null {
  if (!said || said.state === 'done') return null
  const key = said.problem === null ? null : keyNamed(`repeat.why.${said.problem}`)
  const why = said.problem === null ? '' : key ? t(key, { step: t('runs.quoted', { text: visible(said.step ?? '') }) }) : t(said.problem === 'budget_over' ? 'stopped.said.budget' : 'stopped.said.failed')
  if (said.state === 'not_possible') return { text: `${t('stopped.said.not')} ${why}`, asks: true }
  return { text: said.problem === null || said.again === null ? t('stopped.said.now') : `${t('stopped.said.again', { at: moment(said.again) })} ${why}`, asks: false }
}
