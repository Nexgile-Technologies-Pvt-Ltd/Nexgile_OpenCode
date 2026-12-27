/** What the organisation has already, below the question for a new agent: the projects that changed last, how far each one is, and who began it. */
import { useTranslation } from 'react-i18next'
import { Bot } from 'lucide-react'
import type { StudioProgress } from '@nexgile/platform-client'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import type { StudioClient } from '../home-store'
import { studioPath, studioProjectPath } from '../paths'
import { nextStep, progressWords, STEP_VIEWS, useProgress } from '../progress/progress'
import { StepLine } from '../progress/StepBar'

export function AgentRow({ progress, orgSlug }: { progress: StudioProgress; orgSlug: string }) {
  const { t } = useTranslation()
  const { project: { id, title }, createdBy } = progress
  const next = nextStep(progress)
  return (
    <li data-agent-here={id}>
      <span aria-hidden="true"><Bot className="size-5" strokeWidth={1.75} /></span>
      <div>
        <b dir="auto">{title}</b>
        {createdBy?.name && <p dir="auto">{t('studio.start.here.by', { name: createdBy.name })}</p>}
      </div>
      <div data-agent-progress="">
        <p dir="auto">{progressWords(t, progress)}</p>
        <StepLine progress={progress} />
      </div>
      {/* where it goes on, so that nobody has to look for the step */}
      <ShellLink href={studioProjectPath(orgSlug, id, next === null ? undefined : STEP_VIEWS[next])} aria-label={t('studio.start.here.openNamed', { title })}>{t('studio.start.here.open')}</ShellLink>
    </li>
  )
}

export function AgentsHere({ client }: { client: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { value } = useProgress(client, org.orgId)
  // Nobody came here for the list, so nothing stands in its place while it is read, when it cannot be read and when it is empty
  if (!value || value.projects.length === 0) return null
  return (
    <section className="start-panel studio-start-here" aria-labelledby="studio-start-here" data-agents-here={value.projects.length}>
      <header>
        <h2 id="studio-start-here">{t('studio.start.here.title', { org: org.name })}</h2>
        {value.total > value.projects.length && <ShellLink href={studioPath(org.slug)}>{t('studio.start.here.all', { count: value.total })}</ShellLink>}
      </header>
      <ul>{value.projects.map((progress) => <AgentRow key={progress.project.id} progress={progress} orgSlug={org.slug} />)}</ul>
    </section>
  )
}
