/**
 * DFT-6: what became of an answer for several designs, on top of the list until its last suggestion is decided: the agent writes, then one
 * press opens the review of all of them (`?job=`, the bar of LIV-5). What says the old thing too and was not changed with them is named.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, PencilLine } from 'lucide-react'
import type { DifferenceDocument, DifferencesAtWork } from '@nexgile/platform-client'
import { formatNumber, formatRelative } from '../../format'
import { PRIMARY_BUTTON_CLASS } from '../../pages/page-parts'
import { documentPath } from '../agent/chat/answer-changes'
import { ShellLink } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import { differencePath, testCasePath } from '../paths'
import { documentWords } from './follows'

interface Place {
  orgSlug: string
  projectKey: string
}

export interface JobCardsProps extends Place {
  jobs: readonly DifferencesAtWork[]
  /** The reader can decide suggestions; else the button only opens them. */
  mayReview: boolean
}

export function JobCards({ jobs, ...props }: JobCardsProps) {
  return jobs.map((job) => <JobCard key={job.jobId} job={job} {...props} />)
}

const pathOf = (d: DifferenceDocument, place: Place): string | null => documentPath({ documentId: d.id, specSlug: d.specSlug, kind: d.kind as never, name: d.name ?? '' }, place)

function JobCard({ job, orgSlug, projectKey, mayReview }: { job: DifferencesAtWork } & Omit<JobCardsProps, 'jobs'>) {
  const { t } = useTranslation()
  const id = useId()
  const place = { orgSlug, projectKey }
  const { status, differences, suggestions, documents, first, others, moreOthers, by, at, jobId } = job
  const isWriting = status === 'writing'
  const Icon = isWriting ? LoaderCircle : PencilLine
  const n = (count: number) => ({ count, n: formatNumber(count) })
  const path = first && pathOf(first, place)
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised px-4 py-3 text-label-sm shadow-lift-1" data-differences-job={status} data-suggestions={suggestions}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
          <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 text-accent ${isWriting ? 'motion-safe:animate-spin' : ''}`} />
          <div className="flex min-w-0 flex-col gap-0.5" role="status">
            <h2 id={`${id}-title`} className="min-w-0 text-label font-semibold wrap-anywhere">{t(isWriting ? 'specs.differences.list.job.writing' : 'specs.differences.list.job.ready', n(differences))}</h2>
            <p className="text-foreground/75 wrap-anywhere">
              {isWriting ? t('specs.differences.list.job.wait') : t('specs.differences.list.job.waits', { ...n(suggestions), documents: t('specs.differences.list.job.documents', n(documents)) })}{' '}
              <span data-job-by="">{t(by.name ? 'specs.differences.list.job.by' : 'specs.differences.list.job.since', { name: by.name, when: formatRelative(at) })}</span>
            </p>
          </div>
        </div>
        {!isWriting && path && (
          <ShellLink href={`${path}?job=${encodeURIComponent(jobId)}`} className={`${PRIMARY_BUTTON_CLASS} min-h-9 px-3 py-1 text-label-sm no-underline max-sm:min-h-11 pointer-coarse:min-h-11`} aria-describedby={`${id}-title`} data-job-review="">
            {t(mayReview ? 'specs.differences.list.job.review' : 'specs.differences.list.job.read', n(suggestions))}
          </ShellLink>
        )}
      </div>
      {others.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1 border-t border-border pt-2">
          <h3 id={`${id}-others`} className="font-medium">{t('specs.differences.list.job.others')}</h3>
          <ul aria-labelledby={`${id}-others`} className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
            {others.map(({ number, document, test }) => {
              const to = test ? testCasePath(orgSlug, projectKey, Number(test.replace(/^\D+/, ''))) : document && pathOf(document, place)
              const words = test ?? (document ? documentWords(document) : t('specs.differences.list.hidden'))
              return (
                <li key={`${number}:${test ?? document?.id ?? ''}`} className="min-w-0 wrap-anywhere" data-job-other={test ? 'test' : (document?.kind ?? '')}>
                  {to ? <ShellLink href={to} className={SPECS_LINK}>{words}</ShellLink> : words}{' '}
                  <ShellLink href={differencePath(orgSlug, projectKey, number)} className={`${SPECS_LINK} text-foreground/75`}>{t('specs.differences.sheetTitle', { number })}</ShellLink>
                </li>
              )
            })}
            {moreOthers > 0 && <li className="text-foreground/75">{t('specs.differences.whoCan.more', { count: moreOthers })}</li>}
          </ul>
        </div>
      )}
    </section>
  )
}
