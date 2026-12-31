/** Small pieces of the answers that people keep (WIS-5). */
import { useTranslation } from 'react-i18next'
import type { DataNoAnswer } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { keptProblem, noAnswerWords } from './kept'

/** The question was asked, and there is no number. */
export class NoNumber extends Error {
  constructor(readonly no: DataNoAnswer) { super(no.message) }
}

export function WhyNot({ no }: { no: DataNoAnswer }) {
  const { t } = useTranslation()
  const { said, more } = noAnswerWords(no, t)
  return <div role="alert" className="text-label-sm wrap-anywhere" data-no-number={no.why}>{said}{more !== null && <span className="block text-secondary">{more}</span>}</div>
}

/** Why something that somebody pressed did not happen, also when the database has no number. */
export const Refusal = ({ error }: { error: unknown }) => (error === null ? null : error instanceof NoNumber ? <WhyNot no={error.no} /> : <div data-refused=""><RequestError problem={keptProblem(error)} /></div>)
