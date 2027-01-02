/** Small pieces of the answers that people keep (WIS-5). */
import { useTranslation } from 'react-i18next'
import type { DataNoAnswer } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { usePointWords } from '../../studio/ontology/point-code'
import { useStep } from '../use-step'
import { keptProblem, noAnswerWords } from './kept'

/** The question was asked, and there is no number. */
export class NoNumber extends Error {
  constructor(readonly no: DataNoAnswer) { super(no.message) }
}

/** Here the program says more than the reason, in a sentence of its own. */
const SAYS_MORE: ReadonlySet<DataNoAnswer['why']> = new Set(['limit', 'closed', 'changed', 'stopped', 'other'])
export function WhyNot({ no }: { no: DataNoAnswer }) {
  const { t, i18n } = useTranslation()
  const inWords = usePointWords(SAYS_MORE.has(no.why))
  const { said, more } = noAnswerWords(no, t, i18n.resolvedLanguage ?? i18n.language, inWords)
  return <div role="alert" className="text-label-sm wrap-anywhere" data-no-number={no.why}>{said}{more !== null && <span className="block text-secondary">{more}</span>}</div>
}

/** Why something that somebody pressed did not happen, also when the database has no number. */
export const Refusal = ({ error }: { error: unknown }) => (error === null ? null : error instanceof NoNumber ? <WhyNot no={error.no} /> : <div data-refused=""><RequestError problem={keptProblem(error)} /></div>)

/** Asks once before something goes away, or before something else that is not taken back with a press. `problemOf`: why it was refused, in the words of that page. */
export function Ask({ name, title, about, button, act, onClose, problemOf }: { name: string; title: string; about: string; button: string; act(): Promise<unknown>; onClose(): void; problemOf?: typeof keptProblem }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep()
  return (
    <SettingsDialog name={name} title={title} description={<p>{about}</p>} busy={busy} onClose={onClose} onSubmit={() => run(act)} actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><DangerButton type="submit" disabled={busy} data-confirm="">{button}</DangerButton></>}>
      {problemOf && error !== null ? <div data-refused=""><RequestError problem={problemOf(error)} /></div> : <Refusal error={error} />}
    </SettingsDialog>
  )
}
