/**
 * The Specs home, `/o/:orgSlug/specs` (SPC-16 step 3): the organisation's projects the person can see (only what
 * `GET …/spec-projects` returns for them), one row each with name, key, specs count, their role and last activity,
 * newest activity first. "New project" for people allowed `specs.project.create` (organisation owners, admins and
 * editors); the view-only role is told to ask an admin. The list is read again on window focus and every 30 s, so a
 * project someone added the person to shows without a reload. The header links to My work, Connect a coding agent and
 * the organisation's Skills Library (SAG-03).
 *
 * Names and descriptions other people chose are React text, never HTML.
 */
import { useTranslation } from 'react-i18next'
import type { SpecProjectListItem } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { PrimaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { navigateShell } from '../../shell/router'
import { KeyBadge, RoleBadge, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { sortProjects, useSpecsProjects, type SpecsClient } from '../hooks/useSpecsProject'
import type { ListSnapshot } from '../list-store'
import { connectAgentPath, myWorkPath, newProjectPath, projectPath, skillsLibraryPath } from '../paths'
import { canCreateProject } from '../permissions'
import { PROJECT_NAME_MAX } from '../project-form'
import { specsProblem } from '../specs-errors'

export interface SpecsHomeViewProps {
  orgSlug: string
  orgName: string
  mayCreate: boolean
  snapshot: ListSnapshot<SpecProjectListItem>
  now: number
  onRetry(): void
}

function ProjectRow({ project, orgSlug, now }: { project: SpecProjectListItem; orgSlug: string; now: number }) {
  const { t, i18n } = useTranslation()
  const href = projectPath(orgSlug, project.key)
  const nameId = `project-${project.id}-name`
  const last = relativeTime(project.lastActivityAt, now, i18n.language || 'en')
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-3 sm:flex-row sm:items-center sm:gap-4" data-project-row={project.key}>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ShellLink href={href} id={nameId} className="min-w-0 break-words text-label-lg font-semibold underline-offset-2 hover:underline" data-project-link="">
            <span {...nameProps(project.name, PROJECT_NAME_MAX)} />
          </ShellLink>
          <KeyBadge projectKey={project.key} />
        </div>
        {project.description && <p className="line-clamp-2 break-words text-label-sm text-foreground/70" {...nameProps(project.description, 200)} />}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-label-sm sm:flex sm:shrink-0 sm:items-center sm:gap-4">
        <dt className="text-foreground/70 sm:sr-only">{t('specs.project.home.columnSpecs')}</dt>
        <dd data-specs-count={project.specsCount}>{t('specs.project.home.specsCount', { count: project.specsCount })}</dd>
        <dt className="text-foreground/70 sm:sr-only">{t('specs.project.home.columnRole')}</dt>
        <dd><RoleBadge role={project.myRole} /></dd>
        <dt className="text-foreground/70 sm:sr-only">{t('specs.project.home.columnActivity')}</dt>
        <dd className="text-foreground/70">
          <time dateTime={project.lastActivityAt}>{last ?? ''}</time>
        </dd>
      </dl>
    </li>
  )
}

/** The page without its data hooks (unit tests render it with `react-dom/server`). */
export function SpecsHomeView({ orgSlug, orgName, mayCreate, snapshot, now, onRetry }: SpecsHomeViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const projects = sortProjects(snapshot.items)
  const problem = snapshot.error ? specsProblem(snapshot.error) : null
  const newButton = (
    <PrimaryButton onClick={() => navigateShell(newProjectPath(orgSlug))} data-new-project="">
      {t('specs.project.home.newProject')}
    </PrimaryButton>
  )
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-10 font-sans text-foreground" data-specs-home="">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('specs.project.home.title')}</h1>
          <p className="break-words text-label-sm text-foreground/70">{t('specs.project.home.description', { org: orgName })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ShellLink href={myWorkPath(orgSlug)} className="inline-flex items-center rounded-md border border-border px-4 py-1.5 text-label font-medium hover:bg-foreground/5" data-my-work-link="">
            {t('specs.views.myWork.title')}
          </ShellLink>
          <ShellLink href={connectAgentPath(orgSlug)} className="inline-flex items-center rounded-md border border-border px-4 py-1.5 text-label font-medium hover:bg-foreground/5" data-connect-agent-link="">
            {t('specs.connectAgent.title')}
          </ShellLink>
          <ShellLink href={skillsLibraryPath(orgSlug)} className="inline-flex items-center rounded-md border border-border px-4 py-1.5 text-label font-medium hover:bg-foreground/5" data-skills-library-link="">
            {t('specs.skillsLibrary.title')}
          </ShellLink>
          {mayCreate && projects.length > 0 && newButton}
        </div>
      </div>
      {snapshot.status === 'loading' && <SkeletonRows label={t('specs.project.home.loading')} />}
      {snapshot.status === 'error' && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {snapshot.status === 'ready' && snapshot.error !== null && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {snapshot.status === 'ready' && projects.length === 0 && (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border p-6" data-specs-empty="projects">
          <h2 className="text-label-lg font-semibold">{t('specs.project.home.emptyTitle')}</h2>
          <p className="text-label-sm text-foreground/70">{mayCreate ? t('specs.project.home.emptyCreate') : t('specs.project.home.emptyAskAdmin')}</p>
          {mayCreate && newButton}
        </div>
      )}
      {snapshot.status === 'ready' && projects.length > 0 && (
        <section aria-labelledby="specs-projects-heading" className="flex flex-col gap-2">
          <h2 id="specs-projects-heading" className="sr-only">{t('specs.project.home.listLabel')}</h2>
          <ul className="flex flex-col gap-2" data-projects-list="" data-ready={snapshot.complete ? '' : undefined}>
            {projects.map(project => <ProjectRow key={project.id} project={project} orgSlug={orgSlug} now={now} />)}
          </ul>
        </section>
      )}
    </div>
  )
}

export default function SpecsHomePage({ client }: { client?: SpecsClient }) {
  const org = useCurrentOrg()
  const { snapshot, store } = useSpecsProjects(org.orgId, client)
  return (
    <SpecsHomeView
      key={org.orgId}
      orgSlug={org.slug}
      orgName={org.name}
      mayCreate={canCreateProject(org.role)}
      snapshot={snapshot}
      now={Date.now()}
      onRetry={() => void store.refresh()}
    />
  )
}
