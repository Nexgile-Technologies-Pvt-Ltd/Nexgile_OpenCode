/** Pieces of the pages about versions (STU-7). */
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { StudioMadeBy, StudioVersion } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { studioProblem } from '../studio-errors'

export const LINK = 'text-label-sm font-medium text-accent underline-offset-2 hover:underline'
export const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-accent'
/** For the lines of a list that scrolls: it cuts off a ring that lies outside them. */
export const FOCUS_INSIDE = `${FOCUS} focus-visible:ring-inset`
/** What scrolls in the window of a project. On a phone the whole page does. */
export const SCROLLS = 'min-w-0 flex-1 bg-navigator p-3 sm:p-4 min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto'

const MADE_BY: Readonly<Record<StudioMadeBy, string>> = {
  person: 'studio.changes.maker.person', assistant: 'studio.changes.maker.assistant', git: 'studio.changes.maker.git', review: 'studio.changes.maker.review',
}
/** "Olivia Owner, by hand" */
export const makerWords = (t: TFunction, { madeBy, author }: StudioVersion): string => t(MADE_BY[madeBy], { name: author?.name ?? t('studio.changes.maker.nobody') })
/** "Olivia Owner, by hand, in version 7 on 25 December 2026, 14:05" */
export const makerLine = (t: TFunction, version: StudioVersion): string => t('studio.changes.maker.line', { who: makerWords(t, version), version: version.version, time: formatDateTime(version.at) })

/** What could not be read. Why stands here until it can be read: a notice that goes away would leave a button without a word. */
export function Problem({ error, onRetry, reading = false }: { error: unknown; onRetry(): void; reading?: boolean }) {
  const { t } = useTranslation()
  const problem = studioProblem(error)
  if (problem.silent) return null
  return (
    <div className="flex flex-col items-start gap-2" data-studio-problem={problem.key}>
      <Notice>{t(problem.key, problem.values)}</Notice>
      <SecondaryButton onClick={onRetry} disabled={reading}>{t('common.retry')}</SecondaryButton>
    </div>
  )
}

export const Reading = ({ text }: { text: string }) => <p role="status" className="text-label text-secondary">{text}</p>
