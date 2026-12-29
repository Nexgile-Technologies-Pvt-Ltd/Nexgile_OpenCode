/**
 * The frame of a project's pages (SPC-16), on the Specs tint: one line with a way back to the Specs home (and
 * to the project, on a spec) and the project's tabs (what does not fit is under **More**), then the project's
 * name (or the spec's title), key and the person's role as the page heading (focused when the page shows), and below it
 * what the page adds (`band`: a spec's steps). Focus order on each page: this header, the tabs, the page's main action, its list.
 *
 * AGT-1: the header's **Agent** button opens the agent drawer (`agent/chat/AgentDrawer.tsx`, also Alt+J), and the frame
 * tells the drawer which project it is in and which list page shows (the chip, unless the page names something of its
 * own with `useAgentContext`). Not on the Agent page itself.
 *
 * On the new screens (SHL-1) the places stand in the side menu (`menu/ProjectMenu.tsx`), which `SpecsPageBoundary` draws beside the
 * page, and the header is one line: the page's own `bar`, or its name with the search and the agent (`FrameBar.tsx`).
 *
 * Which tabs a person has is in `project-places.ts` (SHL-1), which the side menu of the new screens reads too.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Item } from '@radix-ui/react-dropdown-menu'
import { navigateShell } from '../../shell/router'
import { SpecMenu, menuRow } from './SpecMenu'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { ArrowLeft, Bot, type LucideIcon } from 'lucide-react'
import { isMac } from '@/lib/platform'
import { formatList } from '../../format'
import { nameProps } from '../../shell/display'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { AGENT_DRAWER_ID } from '../agent/chat/AgentDrawer'
import { agentShortcutLabel, DRAWER_FROM_START_IN_PAGE_MIN_PX, framePageOf, setAgentProject, toggleAgentDrawer, useAgentDrawer, useAgentDrawerOpenHere } from '../agent/chat/drawer-state'
import { hasFirstSteps } from '../first-steps/first-steps'
import { useStepsChoice } from '../menu/menu-choices'
import { PROJECT_NAME_MAX } from '../project-form'
import { PROJECT_TITLE } from '../../pages/page-headings'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { ConnectionsSheet } from '../connections/ConnectionsSheet'
import { MarkHost } from '../do-not-touch/MarkHost'
import { useSession } from '../../shell/session'
import { projectPath, specsHomePath } from '../paths'
import { lastDay } from '../../guest/model'
import { useGuestOrgs } from '../../guest/orgs'
import { projectAllows, seesLess, seesNewChange } from '../permissions'
import { SpecsSearchBar } from '../search/SearchBox'
import { useNewScreens } from '../hooks/useNewScreens'
import { PlaceWordContext } from '../help/place-word'
import { PlaceTip } from '../help/PlaceTip'
import { usePlaceWord } from '../help/usePlaceWord'
import type { WordId } from '../help/words'
import { RequirementsNav } from '../menu/RequirementsNav'
import { FrameBar, type OwnInBar } from './FrameBar'
import { OnlyRead } from './only-read'
import { useSpecsTitle, wordsOfHeading } from './page-title'
import { KeyBadge, RoleBadge, ShellLink, SkeletonRows } from './parts'
import { PLACES, type PlaceId } from './project-places'
import { SPECS_PAGE } from './SpecsScreen'
import { SwitchedOffLine, SwitchedOffNote } from './SwitchedOff'
import { tabsInLine } from './tabs-in-line'
import { textScale } from './text-scale'
import { useProjectPlaces } from './use-project-places'
import './project-frame.css'

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

interface FrameProps {
  orgSlug: string
  project: SpecProjectDetail
  current: PlaceId | null
  title?: ReactNode
  children?: ReactNode
  /** The lower part of the header: a spec's steps. */
  band?: ReactNode
  specDetails?: boolean
  loading?: boolean
  /** PGE-1: the page is a `DocumentFrame`, which uses all of the room beside the side menu and has a bar and a heading of its own. */
  whole?: boolean
  /** UIK-1: the page's `PageBar` on the new screens, in the place of the name, the key, the role, the search and the agent's button. */
  bar?: ReactNode
  /** What `FrameBar` says for a page without a `bar`: its sentence, its main button and its menu. The page begins with its content then. */
  own?: OwnInBar | undefined
  /** What stands in the line of the tabs of Requirements on the new screens: the search of a list. */
  besideTabs?: ReactNode
  /** HLP-3: the word this page is about: the (i) beside its name explains it (new screens). For the page of all of them, not of one. A `whole` page shows `PlaceTip` itself. */
  word?: WordId | undefined
  /** LNK-2: what the page is, as the platform's `of` names it (`document:<id>`, `theme:THM-3`): the new screens have **Connections** then. */
  connections?: string | null
  /** HLP-2: the page has a field of its own for the agent, so the agent's panel does not open beside it by itself. */
  agentWaits?: boolean
}

export function ProjectFrame({ orgSlug, project, current, title, children, band, specDetails = false, loading = false, whole = false, bar, own, besideTabs, connections = null, word, agentWaits = false }: FrameProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const org = useOptionalCurrentOrg()
  const newScreens = useNewScreens()
  const about = usePlaceWord(newScreens && !loading ? word : undefined)
  // a guest, and who works on a part of the project, are told nothing of the rest of it
  const withConnections = newScreens && org !== null && !seesLess(project)
  const { session } = useSession()
  // the switches, the rights and the parts of the project decide it for the tabs and for the side menu alike
  const { places, agentOff } = useProjectPlaces(project)
  const tabs = places.flatMap(({ id, tab, path }) => (tab ? [{ id, label: t(tab.words), href: (tab.path ?? path)(orgSlug, project), Icon: tab.icon }] : []))
  const part = seesLess(project)
  // AGT-1: the drawer's project and the list page its chip names
  const page = framePageOf(current)
  // a tool that this person's menu does not have is opened from a link too: on the new screens it says what it is
  const place = (newScreens ? PLACES : places).find(({ id }) => id === current)
  const pageLabel = place ? t(newScreens ? place.name : place.tab?.words ?? place.name) : ''
  // A page without a tab or a title of its own is the project itself
  const named = title ?? pageLabel
  useSpecsTitle(named || project.name, named ? project.name : null)
  const drawer = useAgentDrawer()
  const withDrawer = org !== null && current !== 'ask' && !agentOff
  // DOC-7: beside the specification the agent is there from the start, on a wide screen
  const [stepsChoice] = useStepsChoice({ userId: session?.user.id ?? null, orgId: org?.orgId ?? '', projectId: project.id })
  useAgentDrawerOpenHere((loading && !whole) || !withDrawer ? null : current === 'specs' && !agentWaits, whole ? DRAWER_FROM_START_IN_PAGE_MIN_PX : undefined, newScreens && stepsChoice === 'open' && hasFirstSteps(project))
  // AGT-6: a role that may comment may share a chat on a work item
  const canShare = project.allowed.includes('document.comment') && !part
  const canWrite = projectAllows(project, 'document.edit') && !part
  // PGE-1: while the next document is read its tree and its agent stand there already
  const isAgentAway = loading && !whole
  useBeforePaint(() => {
    if (isAgentAway) return
    if (!withDrawer) {
      setAgentProject(null, null)
      return
    }
    setAgentProject({ orgId: org.orgId, orgSlug, projectId: project.id, projectKey: project.key, canShare, canWrite, part }, page ? { context: { kind: 'page', page }, label: pageLabel } : null)
  }, [isAgentAway, withDrawer, org?.orgId, orgSlug, project.id, project.key, canShare, canWrite, part, page, pageLabel])
  useBeforePaint(() => {
    if (!isAgentAway) return () => setAgentProject(null, null)
  }, [isAgentAway])
  const sheet = withConnections && !(loading && !whole) && (
    <>
      <ConnectionsSheet org={org} project={project} client={platform} mayAsk={withDrawer} />
      <MarkHost org={org} project={project} client={platform} />
    </>
  )
  const isOnlyRead = project.switchedOff !== undefined
  if (whole) return (
    <OnlyRead.Provider value={isOnlyRead}><PlaceWordContext.Provider value={about}>
      <div className="project-page-whole" data-project-page={project.key}>
        {project.switchedOff && <SwitchedOffLine orgSlug={orgSlug} switchedOff={project.switchedOff} />}
        {children ?? (loading && <div className="p-4 sm:p-6"><SkeletonRows rows={8} label={t('specs.project.loadingProject')} /></div>)}
        {sheet}
      </div>
    </PlaceWordContext.Provider></OnlyRead.Provider>
  )
  const frame = (
    <div className={SPECS_PAGE} data-project-page={project.key} data-spec-details={specDetails ? '' : undefined}>
      <header className="specs-project-header" data-bar={newScreens ? '' : undefined}>
        {!newScreens && <ProjectTabs orgSlug={orgSlug} project={project} current={current} tabs={tabs} isPlace={title === undefined} />}
        {!loading && bar}
        {newScreens && org && (loading || !bar) && <FrameBar org={org} project={project} title={wordsOfHeading(named) || project.name} headingRef={loading ? undefined : heading} withAgent={withDrawer} isHome={current === 'home'} newChange={current === 'home' && seesNewChange(project)} connections={withConnections ? connections : null} state={current === 'home' && project.kind === 'programme' ? { label: t('specs.programmes.one') } : null} own={loading ? null : (own ?? null)} />}
        {!newScreens && (loading || !bar) && <div className="specs-project-heading">
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="project-title-row flex min-w-0 flex-wrap items-center gap-2">
              <h1 ref={loading ? null : heading} tabIndex={-1} className={PROJECT_TITLE} data-project-name={title === undefined ? '' : undefined}>
                {title ?? <span {...nameProps(project.name, PROJECT_NAME_MAX)} />}
              </h1>
              <KeyBadge projectKey={project.key} />
              {project.kind === 'programme' && <span className="inline-flex w-fit shrink-0 items-center rounded-full px-2 py-0.5 text-label-sm" data-programme-badge="">{t('specs.programmes.one')}</span>}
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
        {newScreens && !loading && project.areas && <PartNote areas={project.areas} />}
        {newScreens && !loading && project.guest && org && <GuestNote orgId={org.orgId} projectId={project.id} />}
        {newScreens && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden">
            <RequirementsNav orgSlug={orgSlug} project={project} places={places} current={current} />
            {!loading && besideTabs}
          </div>
        )}
        {!loading && band}
      </header>
      {/* RPL-9: the project of a system that was switched off can only be read */}
      {project.switchedOff && <SwitchedOffNote orgSlug={orgSlug} switchedOff={project.switchedOff} />}
      <PlaceTip />
      {loading ? <SkeletonRows rows={4} label={t('specs.project.loadingProject')} /> : children}
      {sheet}
    </div>
  )
  return <OnlyRead.Provider value={isOnlyRead}><PlaceWordContext.Provider value={about}>{frame}</PlaceWordContext.Provider></OnlyRead.Provider>
}

type Tab = { id: PlaceId; label: string; href: string; Icon: LucideIcon }

/** The line of the screens of before: the way back, and the project's tabs. SHL-6 takes it away with the switch. */
function ProjectTabs({ orgSlug, project, current, tabs, isPlace }: { orgSlug: string; project: SpecProjectDetail; current: PlaceId | null; tabs: readonly Tab[]; isPlace: boolean }) {
  const { t } = useTranslation()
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
  const visible = tabsInLine(tabs, current, navWidth)
  const overflow = tabs.filter(tab => !visible.includes(tab))
  return (
    <div className="specs-project-places">
      <nav aria-label={t('specs.project.breadcrumb')}>
        <ol>
          <li>
            <ShellLink href={specsHomePath(orgSlug)}>
              <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
              {t('specs.project.home.listLabel')}
            </ShellLink>
          </li>
          {!isPlace && (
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
            const Icon = tab.Icon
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
                  const Icon = tab.Icon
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
  )
}

/** PGE-1: what a page says of the project under its name, for the panel of a `whole` page. */
export function ProjectNotes({ orgSlug, project }: { orgSlug: string; project: SpecProjectDetail }) {
  const org = useOptionalCurrentOrg()
  return (
    <>
      {project.areas && <PartNote areas={project.areas} />}
      {project.guest && org && <GuestNote orgId={org.orgId} projectId={project.id} />}
    </>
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
