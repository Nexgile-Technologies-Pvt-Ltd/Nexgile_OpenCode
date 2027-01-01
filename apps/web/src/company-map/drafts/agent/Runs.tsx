/** What the agent did before (DRF-1): each piece of work with what came out of it. They are kept for 90 days after their end, and their drafts for good. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { type CompanyMapDraftRunSummary, MAP_DRAFT_LIMITS } from '@nexgile/platform-client'
import { Refused } from '../../../cloud/data/parts'
import { formatDateTime, formatNumber } from '../../../format'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { CARD, SECTION_TITLE } from '../../../studio/layout'
import { LINK } from '../../../studio/ontology/parts'
import { mapPath } from '../../paths'
import { draftProblem } from './problem'
import { isActive, subjectWords } from './run-words'
import { RunChip } from './RunView'
import type { RunsState } from './use-runs'

export function Runs({ state: { runs, more, step, value }, slug, except }: { state: RunsState; slug: string; orgId: string; /** Stands above already. */ except: string | null }) {
  const { t } = useTranslation()
  const id = useId()
  const shown = runs.filter((run) => run.id !== except)
  if (shown.length === 0 && (except === null || !value?.start)) return null
  return (
    <section aria-labelledby={id} className={CARD} data-runs={shown.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={id} className={SECTION_TITLE}>{t(except === null ? 'companyMap.agent.before.title' : 'companyMap.agent.before.others')}</h2>
        {except !== null && value?.start && <ShellLink href={mapPath(slug, 'drafts/new')} className={`${SECONDARY_BUTTON_CLASS} min-h-9`} data-new-draft="">{t('companyMap.agent.before.another')}</ShellLink>}
      </div>
      {shown.length === 0 ? <p className="text-label-sm text-secondary">{t('companyMap.agent.before.none')}</p> : (
        <ul role="list" className="flex min-w-0 flex-col">{shown.map((run) => <Run key={run.id} run={run} slug={slug} />)}</ul>
      )}
      {more && <SecondaryButton onClick={more} disabled={step.busy} className="w-fit" data-more-runs="">{t('companyMap.agent.before.more')}</SecondaryButton>}
      <Refused error={step.error} describe={draftProblem} />
      {shown.some((run) => !isActive(run)) && <p className="text-label-sm text-secondary">{t('companyMap.agent.before.kept', { count: MAP_DRAFT_LIMITS.keptDays, number: formatNumber(MAP_DRAFT_LIMITS.keptDays) })}</p>}
    </section>
  )
}
function Run({ run, slug }: { run: CompanyMapDraftRunSummary; slug: string }) {
  const { t } = useTranslation()
  const drafts = t('companyMap.agent.count.drafts', { count: run.drafts, number: formatNumber(run.drafts) })
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border py-2.5 first:border-t-0" data-run={run.id}>
      <div className="min-w-0 flex-[1_1_16rem]">
        <p className="wrap-anywhere"><ShellLink href={mapPath(slug, `drafts/run/${run.id}`)} className={`${LINK} pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`}><bdi>{subjectWords(t, run)}</bdi></ShellLink></p>
        <p className="text-label-sm text-secondary wrap-anywhere">{[run.openDrafts > 0 ? t('companyMap.agent.before.open', { drafts, open: formatNumber(run.openDrafts) }) : drafts, run.person?.name ? t('companyMap.model.before.by', { name: run.person.name, date: formatDateTime(run.at) }) : formatDateTime(run.at)].join(' · ')}</p>
      </div>
      <RunChip run={run} />
    </li>
  )
}
