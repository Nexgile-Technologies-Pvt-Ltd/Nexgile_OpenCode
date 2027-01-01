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
 * The places stand (SHL-1) in the side menu (`menu/ProjectMenu.tsx`), which `SpecsPageBoundary` draws beside the
 * page, and the header is one line: the page's own `bar`, or its name with the search and the agent (`FrameBar.tsx`).
 *
 * Which tabs a person has is in `project-places.ts` (SHL-1), which the side menu reads too.
 */
import { useEffect, useLayoutEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { useSetFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { DRAWER_FROM_START_IN_PAGE_MIN_PX, framePageOf, setAgentProject, useAgentDrawerOpenHere } from '../agent/chat/drawer-state'
import { hasFirstSteps } from '../first-steps/first-steps'
import { useStepsChoice } from '../menu/menu-choices'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { ConnectionsHost } from '../connections/ConnectionsHost'
import { MarkHost } from '../do-not-touch/MarkHost'
import { useSession } from '../../shell/session'
import { lastDay } from '../../guest/model'
import { useGuestOrgs } from '../../guest/orgs'
import { projectAllows, seesLess, seesNewChange } from '../permissions'
import { PlaceWordContext } from '../help/place-word'
import { PlaceTip } from '../help/PlaceTip'
import { usePlaceWord } from '../help/usePlaceWord'
import type { WordId } from '../help/words'
import { RequirementsNav } from '../menu/RequirementsNav'
import { FrameBar, type OwnInBar } from './FrameBar'
import { OnlyRead } from './only-read'
import { useSpecsTitle, wordsOfHeading } from './page-title'
import { SkeletonRows } from './parts'
import { PLACES, type PlaceId } from './project-places'
import { canManageKnowledge } from '../knowledge/model'
import { ScrollPlace } from './ScrollPlace'
import { SPECS_PAGE } from './SpecsScreen'
import { SwitchedOffLine, SwitchedOffNote } from './SwitchedOff'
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
  /** UIK-1: the page's `PageBar`. Without it the page has a `FrameBar`. */
  bar?: ReactNode
  /** What `FrameBar` says for a page without a `bar`: its sentence, its main button and its menu. The page begins with its content then. */
  own?: OwnInBar | undefined
  /** What stands in the line of the tabs of Requirements: the search of a list. */
  besideTabs?: ReactNode
  /** HLP-3: the word this page is about: the (i) beside its name explains it. For the page of all of them, not of one. A `whole` page shows `PlaceTip` itself. */
  word?: WordId | undefined
  /** LNK-2: what the page is, as the platform's `of` names it (`document:<id>`, `theme:THM-3`): the page has **Connections** then. */
  connections?: string | null
  /** HLP-2: the page has a field of its own for the agent, so the agent's panel does not open beside it by itself. */
  agentWaits?: boolean
}

export function ProjectFrame({ orgSlug, project, current, title, children, band, specDetails = false, loading = false, whole = false, bar, own, besideTabs, connections = null, word, agentWaits = false }: FrameProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const org = useOptionalCurrentOrg()
  const about = usePlaceWord(!loading ? word : undefined, useSetFlag('specs.full_depth', org?.orgId ?? null))
  // a guest, and who works on a part of the project, are told nothing of the rest of it
  const withConnections = org !== null && !seesLess(project)
  const { session } = useSession()
  // the switches, the rights and the parts of the project decide it for the tabs and for the side menu alike
  const { places, agentOff } = useProjectPlaces(project)
  const part = seesLess(project)
  // AGT-1: the drawer's project and the list page its chip names
  const page = framePageOf(current)
  // a tool that this person's menu does not have is opened from a link too: it says what it is there as well
  const place = PLACES.find(({ id }) => id === current)
  const pageLabel = place ? t(place.name) : ''
  // A page without a tab or a title of its own is the project itself
  const named = title ?? pageLabel
  useSpecsTitle(named || project.name, named ? project.name : null)
  const withDrawer = org !== null && current !== 'ask' && !agentOff
  // DOC-7: beside the specification the agent is there from the start, on a wide screen
  const [stepsChoice] = useStepsChoice({ userId: session?.user.id ?? null, orgId: org?.orgId ?? '', projectId: project.id })
  useAgentDrawerOpenHere((loading && !whole) || !withDrawer ? null : current === 'specs' && !agentWaits, whole ? DRAWER_FROM_START_IN_PAGE_MIN_PX : undefined, stepsChoice === 'open' && hasFirstSteps(project))
  // AGT-6: a role that may comment may share a chat on a work item
  const canShare = project.allowed.includes('document.comment') && !part
  const canWrite = projectAllows(project, 'document.edit') && !part
  const canKeepFiles = canManageKnowledge({ projectRole: project.myRole }) && !part
  // PGE-1: while the next document is read its tree and its agent stand there already
  const isAgentAway = loading && !whole
  useBeforePaint(() => {
    if (isAgentAway) return
    if (!withDrawer) {
      setAgentProject(null, null)
      return
    }
    setAgentProject({ orgId: org.orgId, orgSlug, projectId: project.id, projectKey: project.key, canShare, canWrite, canKeepFiles, part }, page ? { context: { kind: 'page', page }, label: pageLabel } : null)
  }, [isAgentAway, withDrawer, org?.orgId, orgSlug, project.id, project.key, canShare, canWrite, canKeepFiles, part, page, pageLabel])
  useBeforePaint(() => {
    if (!isAgentAway) return () => setAgentProject(null, null)
  }, [isAgentAway])
  const sheet = withConnections && !(loading && !whole) && (
    <>
      <ConnectionsHost org={org} project={project} client={platform} mayAsk={withDrawer} />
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
    <div className="project-page-list" data-project-page={project.key} data-project-home={current === 'home' ? '' : undefined} data-spec-details={specDetails ? '' : undefined}>
      <header className="specs-project-header" data-bar="">
        {!loading && bar}
        {org && (loading || !bar) && <FrameBar org={org} project={project} title={wordsOfHeading(named) || project.name} headingRef={loading ? undefined : heading} withAgent={withDrawer} isHome={current === 'home'} newChange={current === 'home' && seesNewChange(project)} connections={withConnections ? connections : null} own={loading ? null : (own ?? null)} loading={loading} />}
      </header>
      <ScrollPlace>
        <div className={`project-page-sheet ${SPECS_PAGE}`}>
          {!loading && project.areas && <PartNote areas={project.areas} />}
          {!loading && project.guest && org && <GuestNote orgId={org.orgId} projectId={project.id} />}
          <div className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden">
            <RequirementsNav orgSlug={orgSlug} project={project} places={places} current={current} />
            {!loading && besideTabs}
          </div>
          {!loading && band}
          {/* RPL-9: the project of a system that was switched off can only be read */}
          {project.switchedOff && <SwitchedOffNote orgSlug={orgSlug} switchedOff={project.switchedOff} />}
          <PlaceTip />
          {loading ? <SkeletonRows rows={4} label={t('specs.project.loadingProject')} /> : children}
        </div>
      </ScrollPlace>
      {sheet}
    </div>
  )
  return <OnlyRead.Provider value={isOnlyRead}><PlaceWordContext.Provider value={about}>{frame}</PlaceWordContext.Provider></OnlyRead.Provider>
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
  const { status, items } = useGuestOrgs(true)
  const org = items.find(o => o.orgId === orgId)
  const mine = org?.projects?.find(p => p.id === projectId)
  // the whole page stands below it
  if (!org && status === 'unknown') return <div data-answer-waits="" />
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
