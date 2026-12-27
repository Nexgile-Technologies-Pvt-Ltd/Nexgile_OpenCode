/** Small pieces that the pages of the shared texts have in common (#1771). */
import { useTranslation } from 'react-i18next'
import { ArrowUpCircle, Check, PencilLine } from 'lucide-react'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { textProblem } from './text-words'

const MARK = 'inline-flex shrink-0 items-center gap-1.5 rounded-full border bg-sunken px-2.5 py-0.5 text-label-sm font-medium'

/** Which version a project has: the newest one, an older one, or one that somebody changed there. */
export function VersionMark({ has, newest }: { has: { version: number; changed: boolean }; newest: number }) {
  const { t } = useTranslation()
  const isOld = has.version < newest
  const Icon = isOld ? ArrowUpCircle : has.changed ? PencilLine : Check
  return (
    <span className={`${MARK} ${isOld ? 'border-[color:var(--info-solid)]' : 'border-border'}`} data-text-version={has.version} data-text-old={isOld || undefined} data-text-changed={has.changed || undefined}>
      <Icon aria-hidden="true" className={`size-4 shrink-0 ${isOld || has.changed ? 'text-accent' : 'text-success'}`} />
      {isOld ? t(has.changed ? 'studio.texts.has.oldChanged' : 'studio.texts.has.old', { version: has.version, newest }) : t(has.changed ? 'studio.texts.has.changed' : 'studio.texts.has.newest', { version: has.version })}
    </span>
  )
}

/** Why something did not work: a sentence in the page, and a lost connection as everywhere else. */
export function Refused({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = textProblem(t, error)
  if (problem.isRefusal) return <Notice><p data-text-refused={problem.key}>{t(problem.key, problem.values)}</p></Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}
