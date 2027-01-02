/** On the tab Sources (CMP-6): what people wrote before there was a map is a place that it comes from too. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { COMPANY_NOTE_STATES } from '@nexgile/platform-client'
import { useAnswer } from '../../cloud/use-answer'
import { LINK } from '../../cloud/looks'
import { formatNumber } from '../../format'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { CHIP } from '../Chips'
import { notesPath } from '../paths'

/** Nothing is said while it is not known, and when nobody wrote anything: the page of the sources works without it. */
export function NotesCard({ orgId, slug }: { orgId: string; slug: string }) {
  const { t } = useTranslation()
  const id = useId()
  const { value, isOther, error } = useAnswer(orgId, (signal) => platform.call('companyMapNotes.list', { params: { orgId }, query: { limit: 1 } }, { signal }))
  if ((!value || isOther) && error === null) return <div data-answer-waits="" />
  if (!value || isOther) return null
  const total = COMPANY_NOTE_STATES.reduce((sum, one) => sum + value.counts[one], 0)
  const open = value.counts.differs
  if (total === 0) return null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-3 sm:p-4" data-notes-card={total}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 id={id} className="text-label-lg font-semibold">{t('companyMap.notes.title')}</h3>
        {open > 0 && <ShellLink href={notesPath(slug, { state: 'differs' })} className={`${CHIP} bg-destructive-tint text-destructive hover:underline`} data-contradictions={open}>{t('companyMap.notes.contradictions', { count: open, number: formatNumber(open) })}</ShellLink>}
      </div>
      <p className="text-label-sm text-secondary">{t('companyMap.notes.about')}</p>
      <p><ShellLink href={notesPath(slug)} className={`${LINK} pointer-coarse:inline-block pointer-coarse:py-2.5`} data-open-notes="">{t('companyMap.notes.open', { count: total, number: formatNumber(total) })}</ShellLink></p>
    </section>
  )
}
