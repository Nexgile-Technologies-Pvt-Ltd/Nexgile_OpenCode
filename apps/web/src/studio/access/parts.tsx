/** Small pieces that the pages of ORG-1 have in common. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Users } from 'lucide-react'
import { STUDIO_ACCESS_LIMITS as L } from '@nexgile/platform-client'
import { initialsOf } from '../../initials'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { SUMMARY } from '../layout'
import { FIELD } from '../release/parts'
import { accessProblem } from './access-words'

/** The first letters of a person, or a sign for a group. */
export function Avatar({ name, isGroup = false }: { name: string; isGroup?: boolean }) {
  return (
    <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-tint text-label-sm font-semibold text-accent">
      {isGroup ? <Users className="size-4" /> : initialsOf(name)}
    </span>
  )
}

/** Why something did not work: a sentence in the page, and a lost connection as everywhere else. */
export function Refused({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = accessProblem(t, error)
  if (problem.isRefusal) return <Notice><p data-access-refused={problem.key}>{t(problem.key, problem.values)}</p></Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}

/** What a request about a right carries of the reason. */
export const because = (why: string): { reason?: string } => (why.trim() === '' ? {} : { reason: why.trim() })

/** After a change: the words that went with it go, and those that somebody typed for the next one meanwhile stay. */
export const afterSent = (sent: string) => (now: string): string => (now === sent ? '' : now)

/** One line, as the audit log keeps it. */
export function WhyField({ value, onChange, hint, disabled }: { value: string; onChange(value: string): void; hint: string; disabled?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{t('studio.access.why.label')}</label>
      <input id={id} type="text" dir="auto" autoComplete="off" maxLength={L.reason} value={value} disabled={disabled} aria-describedby={`${id}-hint`} onChange={(event) => onChange(event.target.value)} className={`${FIELD} h-10 w-full min-w-0 text-label`} data-access-why-field="" />
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>
    </div>
  )
}

/**
 * Why somebody gives or takes a right: for the next change on the card, so that a change stays one press. The card empties it when the change is
 * made. It is folded away, because most changes need none. `of`: the id of the title of its card, for a page with several of them.
 */
export function NextWhy({ value, onChange, of }: { value: string; onChange(value: string): void; of?: string }) {
  const { t } = useTranslation()
  return (
    <details className="min-w-0" data-access-why="">
      <summary aria-describedby={of} className={SUMMARY}>{t('studio.access.why.open')}</summary>
      <div className="mt-2"><WhyField value={value} onChange={onChange} hint={t('studio.access.why.hint')} /></div>
    </details>
  )
}
