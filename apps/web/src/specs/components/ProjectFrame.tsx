/**
 * The frame of a project's pages (SPC-16), on the Specs tint: one line with a way back to the Specs home (and
 * to the project, on a spec) and the project's tabs (the projects of a programme, Specs, Work items, Knowledge, Tests, Feedback, Product, Design, Skills, Ask, Automations, Security findings, Open points, Questions for people, Topics, Sources to check, Demands, Releases, History, Settings; what does not fit is under **More**), then the project's
 * name (or the spec's title), key and the person's role as the page heading (focused when the page shows), and below it
 * what the page adds (`band`: a spec's steps). Focus order on each page: this header, the tabs, the page's main action, its list.
 *
 * AGT-1: the header's **Agent** button opens the agent drawer (`agent/chat/AgentDrawer.tsx`, also Alt+J), and the frame
 * tells the drawer which project it is in and which list page shows (the chip, unless the page names something of its
 * own with `useAgentContext`). Not on the Agent page itself.
 *
 * Tests (TST-1) shows while the organisation's `specs.tests` is on (OPS-16's flags as the person's tab reads them; on
 * until the platform says off), Open points (REG-1) while `specs.open_points` is, Sources to check (TRC-2) while `specs.requirement_sources` and one of `specs.source_changes` and `specs.rule_evidence` are, Questions for people (SCP-6) for who may edit its documents while `specs.question_sets` is, Topics (SCP-12) while `specs.missing_topics` is, Scope (SCP-11) while `specs.scope` is, Demands (SCP-1) while `specs.demands` is, Releases (SCP-4) while `specs.releases` is, and Changes (SCP-3) while `specs.change_requests` is. Security findings (IMP-10) shows only when the project's answer says `securityFindings`:
 * to a security contact, and to a person on a finding's list.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Item } from '@radix-ui/react-dropdown-menu'
import { navigateShell } from '../../shell/router'
import { SpecMenu, menuRow } from './SpecMenu'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { ArrowLeft, BookOpen, Bot, Boxes, CircleHelp, ClipboardList, FileCheck2, FileText, FlaskConical, GitPullRequestArrow, History, Layers3, ListChecks, ListTodo, MessageCircleQuestion, MessageSquareText, Network, Package, Palette, Scale, Settings2, ShieldAlert, Sparkles, Zap } from 'lucide-react'
import { isMac } from '@/lib/platform'
import { formatList } from '../../format'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { AGENT_DRAWER_ID } from '../agent/chat/AgentDrawer'
import { agentShortcutLabel, framePageOf, setAgentProject, toggleAgentDrawer, useAgentDrawer, useAgentDrawerOpenHere } from '../agent/chat/drawer-state'
import { guestMayAsk, useAgentReadiness } from '../agent/readiness'
import { PROJECT_NAME_MAX } from '../project-form'
import { PROJECT_TITLE } from '../../pages/page-headings'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { askPath, automationsPath, changesPath, demandsPath, designPath, featuresPath, feedbackPath, knowledgePath, openPointsPath, productPath, projectHistoryPath, projectPath, projectSettingsPath, programmePath, questionSetsPath, releasesPath, scopePath, securityFindingsPath, skillsPath, sourcesToCheckPath, specsHomePath, testsPath, topicsPath, workItemsPath } from '../paths'
import { lastDay } from '../../guest/model'
import { useGuestOrgs } from '../../guest/orgs'
import { GUEST_TABS, PART_TABS } from '../areas/places'
import { projectAllows, seesLess, visibleSettingsTabs } from '../permissions'
import { PROGRAMMES_FLAG } from '../programmes/model'
import { SpecsSearchBar } from '../search/SearchBox'
import { useSpecsTitle } from './page-title'
import { KeyBadge, RoleBadge, ShellLink, SkeletonRows } from './parts'
import { SPECS_PAGE } from './SpecsScreen'
import { SwitchedOffNote } from './SwitchedOff'
import { tabsInLine } from './tabs-in-line'
import './project-frame.css'

export type ProjectTab = 'programme' | 'specs' | 'items' | 'tests' | 'feedback' | 'product' | 'features' | 'design' | 'skills' | 'knowledge' | 'ask' | 'automations' | 'security' | 'openPoints' | 'questionSets' | 'topics' | 'sourcesToCheck' | 'demands' | 'scope' | 'releases' | 'changes' | 'history' | 'settings'

const TAB_ICONS = {
  programme: Network, specs: FileText, items: ListTodo, tests: FlaskConical, feedback: MessageSquareText, product: Boxes,
  features: Layers3, design: Palette, skills: Sparkles, knowledge: BookOpen, ask: Bot,
  automations: Zap, security: ShieldAlert, openPoints: CircleHelp, questionSets: MessageCircleQuestion, topics: ListChecks, sourcesToCheck: FileCheck2, demands: ClipboardList, scope: Scale, releases: Package, changes: GitPullRequestArrow, history: History, settings: Settings2,
} satisfies Record<ProjectTab, typeof FileText>

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** How much larger than usual the browser shows text: the tabs that fit are counted in letters. */
const textScale = () => (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16

interface FrameProps {
  orgSlug: string
  project: SpecProjectDetail
  current: ProjectTab | null
  title?: ReactNode
  children?: ReactNode
  /** The lower part of the header: a spec's steps. */
  band?: ReactNode
  specDetails?: boolean
  loading?: boolean
  /** UIK-1: the page's `PageBar` on the new screens, in the place of the name, the key, the role, the search and the agent's button. */
  bar?: ReactNode
}

export function ProjectFrame({ orgSlug, project, current, title, children, band, specDetails = false, loading = false, bar }: FrameProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const firstTab = visibleSettingsTabs(project)[0] ?? 'members'
  const org = useOptionalCurrentOrg()
  const testsOn = useFlag('specs.tests', org?.orgId ?? null)
  const pointsOn = useFlag('specs.open_points', org?.orgId ?? null)
  const sourcesOn = useFlag('specs.requirement_sources', org?.orgId ?? null)
  const fileChangesOn = useFlag('specs.source_changes', org?.orgId ?? null)
  const codeChangesOn = useFlag('specs.rule_evidence', org?.orgId ?? null)
  const toCheckOn = sourcesOn && (fileChangesOn || codeChangesOn)
  const questionsOn = useFlag('specs.question_sets', org?.orgId ?? null) && project.allowed.includes('document.edit')
  const topicsOn = useFlag('specs.missing_topics', org?.orgId ?? null)
  const demandsOn = useFlag('specs.demands', org?.orgId ?? null)
  const scopeOn = useFlag('specs.scope', org?.orgId ?? null)
  const releasesOn = useFlag('specs.releases', org?.orgId ?? null)
  const changesOn = useFlag('specs.change_requests', org?.orgId ?? null)
  const programmesOn = useFlag(PROGRAMMES_FLAG, org?.orgId ?? null)
  const programme = project.kind === 'programme'
  const tabNav = useRef<HTMLElement>(null)
  const [navWidth, setNavWidth] = useState<number | null>(null)
  useBeforePaint(() => {
    // Avoid painting two rows of tabs before the first ResizeObserver notification.
    if (tabNav.current) setNavWidth(tabNav.current.clientWidth / textScale())
  }, [current])
  useEffect(() => {
    if (!tabNav.current || typeof ResizeObserver === 'undefined') return
    // The agent drawer can change the available width without resizing the window.
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setNavWidth(entry.contentRect.width / textScale())
    })
    observer.observe(tabNav.current)
    return () => observer.disconnect()
  }, [])
  const all: Array<{ id: ProjectTab; label: string; href: string }> = [
    // SGN-4: the projects of a programme, before what is its own
    ...(programme && programmesOn ? [{ id: 'programme' as const, label: t('specs.programmes.page.projects'), href: programmePath(orgSlug, project.key) }] : []),
    { id: 'specs', label: t('specs.project.tabs.specs'), href: projectPath(orgSlug, project.key) },
    { id: 'items', label: t('specs.project.tabs.items'), href: workItemsPath(orgSlug, project.key) },
    // SAG-02: the project's knowledge files
    { id: 'knowledge', label: t('specs.project.tabs.knowledge'), href: knowledgePath(orgSlug, project.key) },
    // TST-1: the project's test cases, while `specs.tests` is on
    ...(testsOn ? [{ id: 'tests' as const, label: t('specs.project.tabs.tests'), href: testsPath(orgSlug, project.key) }] : []),
    { id: 'feedback', label: t('specs.project.tabs.feedback'), href: feedbackPath(orgSlug, project.key) },
    { id: 'product', label: t('specs.project.tabs.product'), href: productPath(orgSlug, project.key) },
    // DOC-1: the project's living feature documents
    { id: 'features', label: t('specs.project.tabs.features'), href: featuresPath(orgSlug, project.key) },
    { id: 'design', label: t('specs.project.tabs.design'), href: designPath(orgSlug, project.key) },
    // SSK-1: the project's skills for its agent
    { id: 'skills', label: t('specs.project.tabs.skills'), href: skillsPath(orgSlug, project.key) },
    // SAG-09: the person's own chats with the project's agent
    { id: 'ask', label: t('specs.project.tabs.ask'), href: askPath(orgSlug, project.key) },
    // SAG-04: the project's automations
    { id: 'automations', label: t('specs.project.tabs.automations'), href: automationsPath(orgSlug, project.key) },
    // IMP-10: for the people who may see one, or whom new ones go to
    ...(project.securityFindings ? [{ id: 'security' as const, label: t('specs.project.tabs.security'), href: securityFindingsPath(orgSlug, project.key) }] : []),
    // REG-1: what is not settled in the project, while `specs.open_points` is on
    ...(pointsOn ? [{ id: 'openPoints' as const, label: t('specs.project.tabs.openPoints'), href: openPointsPath(orgSlug, project.key) }] : []),
    // SCP-6: what people were asked and what they said, while `specs.question_sets` is on
    ...(questionsOn ? [{ id: 'questionSets' as const, label: t('specs.project.tabs.questionSets'), href: questionSetsPath(orgSlug, project.key) }] : []),
    // SCP-12: what its documents speak of and what is missing, while `specs.missing_topics` is on
    ...(topicsOn ? [{ id: 'topics' as const, label: t('specs.project.tabs.topics'), href: topicsPath(orgSlug, project.key) }] : []),
    // TRC-2: the sources of requirements that changed since somebody looked
    ...(toCheckOn ? [{ id: 'sourcesToCheck' as const, label: t('specs.project.tabs.sourcesToCheck'), href: sourcesToCheckPath(orgSlug, project.key) }] : []),
    // SCP-1: what tenders, contracts and regulations ask for, while `specs.demands` is on
    ...(demandsOn ? [{ id: 'demands' as const, label: t('specs.project.tabs.demands'), href: demandsPath(orgSlug, project.key) }] : []),
    // SCP-11: what its requirements are worth and take, and what fits before a date, while `specs.scope` is on
    ...(scopeOn ? [{ id: 'scope' as const, label: t('specs.project.tabs.scope'), href: scopePath(orgSlug, project.key) }] : []),
    // SCP-4: the project frozen as releases and baselines, while `specs.releases` is on
    ...(releasesOn ? [{ id: 'releases' as const, label: t('specs.project.tabs.releases'), href: releasesPath(orgSlug, project.key) }] : []),
    // SCP-3: what was asked for after the scope was agreed, while `specs.change_requests` is on
    ...(changesOn ? [{ id: 'changes' as const, label: t('specs.project.tabs.changes'), href: changesPath(orgSlug, project.key) }] : []),
    { id: 'history', label: t('specs.project.tabs.history'), href: projectHistoryPath(orgSlug, project.key) },
    { id: 'settings', label: t('specs.project.tabs.settings'), href: projectSettingsPath(orgSlug, project.key, firstTab) },
  ]
  // SGN-7: with a role on a part of the project only: the tabs whose lists are of that part
  const part = seesLess(project)
  const shown = project.guest ? GUEST_TABS : PART_TABS
  // SGN-10: where guests work without the agent, nothing here leads to it
  const agentOff = !guestMayAsk(org?.guest, useAgentReadiness(org?.guest ? platform : null, org?.orgId ?? '', project.id))
  const tabs = part ? all.filter(tab => shown.has(tab.id) && !(agentOff && tab.id === 'ask')) : all
  const visible = tabsInLine(tabs, current, navWidth)
  const overflow = tabs.filter(tab => !visible.includes(tab))
  // AGT-1: the drawer's project and the list page its chip names
  const page = framePageOf(current)
  const pageLabel = tabs.find(tab => tab.id === current)?.label ?? ''
  // A page without a tab or a title of its own is the project itself
  const named = title ?? pageLabel
  useSpecsTitle(named || project.name, named ? project.name : null)
  const drawer = useAgentDrawer()
  const withDrawer = org !== null && current !== 'ask' && !agentOff
  // DOC-7: beside the specification the agent is there from the start, on a wide screen
  useAgentDrawerOpenHere(loading || !withDrawer ? null : current === 'specs')
  // AGT-6: a role that may comment may share a chat on a work item
  const canShare = project.allowed.includes('document.comment') && !part
  const canWrite = projectAllows(project, 'document.edit') && !part
  useEffect(() => {
    if (loading) return
    if (!withDrawer) {
      setAgentProject(null, null)
      return
    }
    setAgentProject({ orgId: org.orgId, orgSlug, projectId: project.id, projectKey: project.key, canShare, canWrite, part }, page ? { context: { kind: 'page', page }, label: pageLabel } : null)
  }, [loading, withDrawer, org?.orgId, orgSlug, project.id, project.key, canShare, canWrite, part, page, pageLabel])
  useEffect(() => {
    if (!loading) return () => setAgentProject(null, null)
  }, [loading])
  return (
    <div className={SPECS_PAGE} data-project-page={project.key} data-spec-details={specDetails ? '' : undefined}>
      <header className="specs-project-header">
        <div className="specs-project-places">
          <nav aria-label={t('specs.project.breadcrumb')}>
            <ol>
              <li>
                <ShellLink href={specsHomePath(orgSlug)}>
                  <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
                  {t('specs.project.home.listLabel')}
                </ShellLink>
              </li>
              {title !== undefined && (
                <li>
                  <ShellLink href={projectPath(orgSlug, project.key)} data-breadcrumb-project="">
                    <span {...nameProps(project.name)} />
                  </ShellLink>
                </li>
              )}
            </ol>
          </nav>
          <nav ref={tabNav} aria-label={t('specs.project.tabs.label')} data-project-tabs="">
            <ul>
              {visible.map(tab => {
                const Icon = TAB_ICONS[tab.id]
                return (
                  <li key={tab.id}>
                    <ShellLink href={tab.href} aria-current={tab.id === current ? 'page' : undefined} data-project-tab={tab.id}>
                      <Icon aria-hidden="true" className="size-4 shrink-0" />
                      <span>{tab.label}</span>
                    </ShellLink>
                  </li>
                )
              })}
              {overflow.length > 0 && (
                <li>
                  <SpecMenu label={t('specs.project.spec.more')} align="end">
                    {overflow.map(tab => {
                      const Icon = TAB_ICONS[tab.id]
                      return (
                        <Item key={tab.id} asChild>
                          <a href={tab.href} data-project-tab={tab.id} className={menuRow} onClick={event => {
                            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
                            event.preventDefault()
                            navigateShell(tab.href)
                          }}>
                            <Icon aria-hidden className="size-4 shrink-0 text-accent" />
                            {tab.label}
                          </a>
                        </Item>
                      )
                    })}
                  </SpecMenu>
                </li>
              )}
            </ul>
          </nav>
        </div>
        {!loading && bar && (
          <>
            {project.areas && <PartNote areas={project.areas} />}
            {project.guest && org && <GuestNote orgId={org.orgId} projectId={project.id} />}
            {bar}
          </>
        )}
        {(loading || !bar) && <div className="specs-project-heading">
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="project-title-row flex min-w-0 flex-wrap items-center gap-2">
              <h1 ref={loading ? null : heading} tabIndex={-1} className={PROJECT_TITLE} data-project-name={title === undefined ? '' : undefined}>
                {title ?? <span {...nameProps(project.name, PROJECT_NAME_MAX)} />}
              </h1>
              <KeyBadge projectKey={project.key} />
              {programme && <span className="inline-flex w-fit shrink-0 items-center rounded-full px-2 py-0.5 text-label-sm" data-programme-badge="">{t('specs.programmes.one')}</span>}
              <span className="sr-only">{t('specs.project.yourRole')}</span>
              <RoleBadge role={project.myRole} />
            </div>
            {project.areas && title === undefined && <PartNote areas={project.areas} />}
            {project.guest && title === undefined && org && <GuestNote orgId={org.orgId} projectId={project.id} />}
            {project.description && title === undefined && <p className="max-w-3xl text-label wrap-anywhere whitespace-pre-line text-muted-foreground" data-project-description="">{project.description}</p>}
          </div>
          {org && (
            <div className="specs-project-actions flex min-w-0 shrink-0 items-center gap-2.5">
              <SpecsSearchBar embedded shortcutBadge />
              {withDrawer && (
                <button
                  type="button"
                  onClick={e => toggleAgentDrawer({ from: e.currentTarget })}
                  aria-expanded={drawer.open && !drawer.folded}
                  aria-controls={drawer.open && !drawer.folded ? AGENT_DRAWER_ID : undefined}
                  aria-keyshortcuts="Alt+J"
                  title={t('specs.agent.drawer.buttonHint', { keys: agentShortcutLabel(isMac) })}
                  data-agent-drawer-toggle=""
                >
                  <Bot aria-hidden="true" className="size-4 shrink-0" />
                  {t('specs.agent.drawer.button')}
                  <kbd aria-hidden="true">{agentShortcutLabel(isMac)}</kbd>
                </button>
              )}
            </div>
          )}
        </div>}
        {!loading && band}
      </header>
      {/* RPL-9: the project of a system that was switched off can only be read */}
      {project.switchedOff && <SwitchedOffNote orgSlug={orgSlug} switchedOff={project.switchedOff} />}
      {loading ? <SkeletonRows rows={4} label={t('specs.project.loadingProject')} /> : children}
    </div>
  )
}

/** SGN-10: that the person is a guest here, and until when. */
function GuestNote({ orgId, projectId }: { orgId: string; projectId: string }) {
  const { t, i18n } = useTranslation()
  const { items } = useGuestOrgs(true)
  const org = items.find(o => o.orgId === orgId)
  const mine = org?.projects?.find(p => p.id === projectId)
  if (!org || !mine) return null
  return (
    <p className="max-w-3xl text-label-sm wrap-anywhere text-muted-foreground" data-project-guest={mine.endsOn}>
      {t('specs.guests.project.mine', { org: org.name, date: lastDay(mine.endsOn, i18n.language || 'en') })}
    </p>
  )
}

/** SGN-7: which part of the project the person works on, under its name. */
function PartNote({ areas }: { areas: NonNullable<SpecProjectDetail['areas']> }) {
  const { t, i18n } = useTranslation()
  return (
    <p className="max-w-3xl text-label-sm wrap-anywhere text-muted-foreground" data-project-parts={areas.length}>
      {areas.length === 0 ? t('specs.areas.mine.none') : t('specs.areas.mine.some', { features: formatList(areas.map(a => a.title), { locale: i18n.language || 'en' }) })}
    </p>
  )
}
