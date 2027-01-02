/** RUL-5: **Questions to experts** on the page of the checks: who was asked, how far they are, and what waits for the editor. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExpertInterviewSummary, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useLoaded } from '../../settings/components/use-loaded'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useWayFromHere } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { expertInterviewPath } from '../paths'
import { projectAllows } from '../permissions'
import { useAreas } from '../rule-checks/useAreas'
import { interviewProblem, STATE_WORDS } from './model'
import { StartInterviewDialog } from './StartInterviewDialog'

export function InterviewRow({ interview, href, readOnly = false }: { interview: ExpertInterviewSummary; href: string; readOnly?: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { counts, expert, state } = interview
  const n = (value: number) => formatNumber(value, { locale })
  return (
    <li className="flex min-w-0 flex-col gap-1 p-3 text-label-sm" data-interview={interview.id} data-interview-state={state}>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <ShellLink href={href} className="min-w-0 font-medium underline underline-offset-2 wrap-anywhere">{expert ? (expert.name ?? t('specs.members.unnamed')) : t('specs.ruleChecks.overview.deleted')}</ShellLink>
        <span>{t(STATE_WORDS[state])}</span>
        <span className="text-foreground/70">{formatDate(interview.sentAt ?? interview.createdAt, { locale })}</span>
      </p>
      {interview.sentAt && <p className="text-foreground/70">{t('specs.expertInterviews.list.answered', { count: counts.questions, answered: n(counts.questions - counts.waiting), all: n(counts.questions) })}</p>}
      {!readOnly && state === 'sent' && !interview.expertActive && <p className="min-w-0 wrap-anywhere" data-interview-gone="">{t('specs.expertInterviews.list.gone')}</p>}
      {!readOnly && counts.attention > 0 && <p className="font-medium" data-interview-attention={counts.attention}>{t('specs.expertInterviews.list.attention', { count: counts.attention })}</p>}
    </li>
  )
}

export function InterviewsSection({ client, org, project }: { client: SpecsClient; org: CurrentOrg; project: SpecProjectDetail }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const [starting, setStarting] = useState(false)
  /** Not once the project's system was switched off: then the questions and answers are read. */
  const mayWrite = projectAllows(project, 'document.edit')
  const params = { orgId: org.orgId, projectId: project.id }
  const { state, reload, refresh } = useLoaded(`expert-interviews:${project.id}`, () => client.call('specs.expertInterviews.list', { params }))
  useProjectEventsOf(org.orgId, project.id, (event) => event.type === 'expert_interview.changed' || event.type === 'agent_job.changed', refresh)
  const areas = useAreas(client, org.orgId, project.id, starting)
  return (
    <section aria-labelledby="expert-interviews" className="flex min-w-0 flex-col gap-3" data-interviews={state.status === 'ready' ? state.data.items.length : state.status}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 id="expert-interviews" className="text-label-lg font-semibold">{t('specs.expertInterviews.list.title')}</h2>
        {mayWrite && <SecondaryButton className="min-h-11" onClick={() => setStarting(true)} data-ask-expert="">{t('specs.expertInterviews.list.ask')}</SecondaryButton>}
      </div>
      {state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.expertInterviews.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={interviewProblem(state.error)} onRetry={reload} />}
      {state.status === 'ready' && state.data.items.length === 0 && <p className="max-w-2xl text-label-sm text-foreground/70" data-interviews-none="">{t(mayWrite ? 'specs.expertInterviews.list.none' : 'specs.questionSets.empty.title')}</p>}
      {state.status === 'ready' && state.data.items.length > 0 && (
        <ul role="list" className={`${SPECS_PANEL} divide-y divide-border`} aria-labelledby="expert-interviews">
          {state.data.items.map((i) => <InterviewRow key={i.id} interview={i} href={expertInterviewPath(org.slug, project.key, i.id)} readOnly={!mayWrite} />)}
        </ul>
      )}
      {state.status === 'ready' && state.data.more && <p className="text-label-sm text-foreground/70">{t('specs.expertInterviews.list.more', { count: state.data.items.length })}</p>}
      {starting && (
        <StartInterviewDialog
          areas={areas.state}
          onRetry={areas.reload}
          onStart={(body) => client.call('specs.expertInterviews.start', { params, body })}
          onClose={() => setStarting(false)}
          onStarted={(interview) => leadOn(expertInterviewPath(org.slug, project.key, interview.id))}
        />
      )}
    </section>
  )
}
