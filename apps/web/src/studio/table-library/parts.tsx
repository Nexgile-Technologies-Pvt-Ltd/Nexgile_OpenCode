/** Small pieces that the pages and dialogs of the library of decision tables have in common (FLW-4). */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { CARD, SECTION_TITLE } from '../layout'
import { libraryProblem } from './library-words'

export function Part({ name, title, children }: { name: string; title: string; children: ReactNode }) {
  const id = useId()
  return <section aria-labelledby={id} className={CARD} data-library-part={name}><h3 id={id} className={SECTION_TITLE}>{title}</h3>{children}</section>
}

/** Why something did not work: a sentence in the page, and a lost connection as everywhere else. */
export function Refused({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = libraryProblem(t, error)
  if (!problem.isRefusal) return problem.silent ? null : <RequestError problem={problem} />
  return <Notice><p data-library-refused={problem.key}>{t(problem.key, problem.values)}</p></Notice>
}
