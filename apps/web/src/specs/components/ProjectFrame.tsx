/**
 * The frame of a project's pages (SPC-16): a way back to the Specs home (and to the project, on a spec), the project's
 * name (or the spec's title), key and the person's role as the page heading (focused when the page shows), and the
 * project's tabs (Specs, Work items, Tests, Feedback, Product, Design, Skills, Knowledge, Ask, Automations, History, Settings). Focus order on each page: this header, the tabs, the page's main action, its list.
 *
 * AGT-1: the header's **Agent** button opens the agent drawer (`agent/chat/AgentDrawer.tsx`, also Alt+J), and the frame
 * tells the drawer which project it is in and which list page shows (the chip, unless the page names something of its
 * own with `useAgentContext`). Not on the Agent page itself.
 *
 * Tests (TST-1) shows while the organisation's `specs.tests` is on (OPS-16's flags as the person's tab reads them; on
 * until the platform says off).
 */
import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { isMac } from '@/lib/platform'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { AGENT_DRAWER_ID } from '../agent/chat/AgentDrawer'
import { agentShortcutLabel, framePageOf, setAgentProject, toggleAgentDrawer, useAgentDrawer } from '../agent/chat/drawer-state'
import { PROJECT_NAME_MAX } from '../project-form'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { askPath, automationsPath, designPath, featuresPath, feedbackPath, knowledgePath, productPath, projectHistoryPath, projectPath, projectSettingsPath, skillsPath, specsHomePath, testsPath, workItemsPath } from '../paths'
import { visibleSettingsTabs } from '../permissions'
import { KeyBadge, RoleBadge, ShellLink } from './parts'

export type ProjectTab = 'specs' | 'items' | 'tests' | 'feedback' | 'product' | 'features' | 'design' | 'skills' | 'knowledge' | 'ask' | 'automations' | 'history' | 'settings'

/** `full`: the page takes the window's width (the board and the roadmap, whose columns and time line need it). */
export function ProjectFrame({ orgSlug, project, current, title, children, wide = true, full = false }: { orgSlug: string; project: SpecProjectDetail; current: ProjectTab | null; title?: ReactNode; children: ReactNode; wide?: boolean; full?: boolean }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const firstTab = visibleSettingsTabs(project)[0] ?? 'members'
  const testsOn = useFlag('specs.tests', useOptionalCurrentOrg()?.orgId ?? null)
  const tabs: Array<{ id: ProjectTab; label: string; href: string }> = [
    { id: 'specs', label: t('specs.project.tabs.specs'), href: projectPath(orgSlug, project.key) },
    { id: 'items', label: t('specs.project.tabs.items'), href: workItemsPath(orgSlug, project.key) },
    // TST-1: the project's test cases, while `specs.tests` is on
    ...(testsOn ? [{ id: 'tests' as const, label: t('specs.project.tabs.tests'), href: testsPath(orgSlug, project.key) }] : []),
    { id: 'feedback', label: t('specs.project.tabs.feedback'), href: feedbackPath(orgSlug, project.key) },
    { id: 'product', label: t('specs.project.tabs.product'), href: productPath(orgSlug, project.key) },
    // DOC-1: the project's living feature documents
    { id: 'features', label: t('specs.project.tabs.features'), href: featuresPath(orgSlug, project.key) },
    { id: 'design', label: t('specs.project.tabs.design'), href: designPath(orgSlug, project.key) },
    // SSK-1: the project's skills for its agent
    { id: 'skills', label: t('specs.project.tabs.skills'), href: skillsPath(orgSlug, project.key) },
    // SAG-02: the project's knowledge files
    { id: 'knowledge', label: t('specs.project.tabs.knowledge'), href: knowledgePath(orgSlug, project.key) },
    // SAG-09: the person's own chats with the project's agent
    { id: 'ask', label: t('specs.project.tabs.ask'), href: askPath(orgSlug, project.key) },
    // SAG-04: the project's automations
    { id: 'automations', label: t('specs.project.tabs.automations'), href: automationsPath(orgSlug, project.key) },
    { id: 'history', label: t('specs.project.tabs.history'), href: projectHistoryPath(orgSlug, project.key) },
    { id: 'settings', label: t('specs.project.tabs.settings'), href: projectSettingsPath(orgSlug, project.key, firstTab) },
  ]
  // AGT-1: the drawer's project and the list page its chip names
  const org = useOptionalCurrentOrg()
  const page = framePageOf(current)
  const pageLabel = tabs.find(tab => tab.id === current)?.label ?? ''
  const drawer = useAgentDrawer()
  const withDrawer = org !== null && current !== 'ask'
  // AGT-6: a role that may comment may share a chat on a work item
  const canShare = project.allowed.includes('document.comment')
  useEffect(() => {
    if (!withDrawer) {
      setAgentProject(null, null)
      return
    }
    setAgentProject({ orgId: org.orgId, orgSlug, projectId: project.id, projectKey: project.key, canShare }, page ? { context: { kind: 'page', page }, label: pageLabel } : null)
  }, [withDrawer, org?.orgId, orgSlug, project.id, project.key, canShare, page, pageLabel])
  useEffect(() => () => setAgentProject(null, null), [])
  return (
    <div className={`mx-auto flex w-full ${full ? 'max-w-none' : wide ? 'max-w-5xl' : 'max-w-3xl'} flex-col gap-4 px-4 py-8 font-sans text-foreground`} data-project-page={project.key}>
      <header className="flex flex-col gap-2">
        <nav aria-label={t('specs.project.breadcrumb')}>
          <ol className="flex min-w-0 flex-wrap items-center gap-1.5 text-label-sm text-foreground/70">
            <li><ShellLink href={specsHomePath(orgSlug)} className="underline-offset-2 hover:underline">{t('specs.project.home.title')}</ShellLink></li>
            {title !== undefined && (
              <li className="flex min-w-0 items-center gap-1.5">
                <span aria-hidden="true">/</span>
                <ShellLink href={projectPath(orgSlug, project.key)} className="min-w-0 break-words underline-offset-2 hover:underline" data-breadcrumb-project="">
                  <span {...nameProps(project.name)} />
                </ShellLink>
              </li>
            )}
          </ol>
        </nav>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 ref={heading} tabIndex={-1} className="min-w-0 break-words text-title font-semibold outline-none" data-project-name={title === undefined ? '' : undefined}>
            {title ?? <span {...nameProps(project.name, PROJECT_NAME_MAX)} />}
          </h1>
          <KeyBadge projectKey={project.key} />
          <span className="sr-only">{t('specs.project.yourRole')}</span>
          <RoleBadge role={project.myRole} />
          {withDrawer && (
            <button
              type="button"
              onClick={e => toggleAgentDrawer({ from: e.currentTarget })}
              aria-expanded={drawer.open}
              aria-controls={drawer.open ? AGENT_DRAWER_ID : undefined}
              aria-keyshortcuts="Alt+J"
              title={t('specs.agent.drawer.buttonHint', { keys: agentShortcutLabel(isMac) })}
              className={`ml-auto inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${drawer.open ? 'border-accent bg-accent/10 text-foreground' : 'border-border text-foreground hover:bg-foreground/[0.05]'}`}
              data-agent-drawer-toggle=""
            >
              {t('specs.agent.drawer.button')}
              <span className="hidden text-foreground/60 sm:inline" aria-hidden="true">{agentShortcutLabel(isMac)}</span>
            </button>
          )}
        </div>
        {project.description && title === undefined && <p className="whitespace-pre-line break-words text-label-sm text-foreground/70" data-project-description="">{project.description}</p>}
        {/* six tabs are wider than a phone: the row scrolls by itself, not the page (its focus ring drawn inside) */}
        <nav aria-label={t('specs.project.tabs.label')} className="overflow-x-auto" data-project-tabs="">
          <ul className="flex w-max min-w-full gap-1 border-b border-border">
            {tabs.map(tab => (
              <li key={tab.id} className="-mb-px shrink-0">
                <ShellLink
                  href={tab.href}
                  aria-current={tab.id === current ? 'page' : undefined}
                  data-project-tab={tab.id}
                  className={`inline-block whitespace-nowrap border-b-2 px-3 py-2 text-label no-underline focus-visible:ring-inset ${tab.id === current ? 'border-accent font-medium text-foreground' : 'border-transparent text-foreground/70 hover:text-foreground'}`}
                >
                  {tab.label}
                </ShellLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      {children}
    </div>
  )
}
