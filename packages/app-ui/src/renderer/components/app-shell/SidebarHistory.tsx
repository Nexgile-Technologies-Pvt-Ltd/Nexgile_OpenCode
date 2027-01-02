/**
 * SidebarHistory — the sidebar's session history (below the primary navigation).
 *
 * - Pinned: pinned projects (hover or right-click: Unpin, Rename, Settings, Archive, Delete), then
 *   pinned (flagged) sessions.
 * - While Threads is on, a project's sessions are listed in the project (its Threads panel), as in
 *   Claude: the history has no project groups, and Recents holds the sessions bound to none, an
 *   archived project's included (`listedInWorkstream`; Search's Recents follows the same rule).
 * - Collapsible groups, by project (default: "Recents" holds sessions bound to none), working
 *   folder or status. Groups follow their latest activity (statuses keep their configured order);
 *   rows are sorted by last update, creation or name; the list can show unread sessions only.
 *   A group heading reveals, on hover, the group-and-sort menu and "+" (a new session in the group).
 * - A row is the title alone; its trailing slot shows what needs the user: working (spinner),
 *   needs you (amber dot), unread (accent dot), and the number of sub-sessions (toggles them).
 *   Hover or focus swaps the trailing slot for the row's "···" menu; right-click opens the same menu.
 *
 * Archived and hidden sessions never appear (the caller passes active sessions only).
 */

import * as React from "react"
import { useTranslation } from "react-i18next"
import type { TFunction } from "i18next"
import { Check, ChevronDown, CodeXml, GitBranch, ListFilter, MessageCircle, MoreHorizontal, Plus } from "lucide-react"
import { ProjectIcon } from "@/components/projects/ProjectIcon"
import { StarSpinner } from "@nexgile/ui"
import { cn } from "@/lib/utils"
import { navigate, routes } from "@/lib/navigate"
import { getSessionStatus, getSessionTitle, hasUnreadMeta } from "@/utils/session"
import {
  ContextMenu,
  ContextMenuTrigger,
  StyledContextMenuContent,
} from "@/components/ui/styled-context-menu"
import {
  DropdownMenu,
  DropdownMenuSub,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
  StyledDropdownMenuSubContent,
  StyledDropdownMenuSubTrigger,
} from "@/components/ui/styled-dropdown"
import { ContextMenuProvider, DropdownMenuProvider, useMenuComponents } from "@/components/ui/menu-context"
import type { SessionMeta } from "@/atoms/sessions"
import { normalizeSessionModeSlug } from "@nexgile/shared/modes"
import type { SessionStatus, SessionStatusId } from "@/config/session-status-config"
import type { LabelConfig } from "@nexgile/shared/labels"
import type { LoadedProject } from "@nexgile/shared/projects/types"
import { HistorySessionMenu } from "./HistorySessionMenu"
import { useThreadsEnabled } from "@/hooks/useThreadsSettings"
import { listedInWorkstream } from "@nexgile/shared/threads/session-placement"
import type { SessionMenuProjectOption } from "./SessionMenu"
import { useRoleAllows } from "@/host"

/** Menu wiring shared by every session row (handlers take the row's session id) */
export interface HistorySessionActions {
  sessionStatuses: SessionStatus[]
  labels?: LabelConfig[]
  projects?: SessionMenuProjectOption[]
  onRename: (sessionId: string, currentTitle: string) => void
  onFlag: (sessionId: string) => void
  onUnflag: (sessionId: string) => void
  onArchive: (sessionId: string) => void
  onUnarchive: (sessionId: string) => void
  onMarkRead: (sessionId: string) => void
  onMarkUnread: (sessionId: string) => void
  onSessionStatusChange: (sessionId: string, status: SessionStatusId) => void
  onOpenInNewWindow: (sessionId: string) => void
  onDelete: (sessionId: string) => void
  onLabelsChange?: (sessionId: string, labels: string[]) => void
  onSetProjectId?: (sessionId: string, projectId: string | null) => void
}

/** How the history is grouped, sorted and filtered (persisted per workspace by the shell) */
export interface HistoryViewOptions {
  groupBy: "project" | "folder" | "status"
  sortBy: "updated" | "created" | "name"
  show: "all" | "unread"
}
export const DEFAULT_HISTORY_VIEW: HistoryViewOptions = { groupBy: "project", sortBy: "updated", show: "all" }

/** What a group's "+" starts: a session in its project / with its status; {} = no binding */
export type HistoryGroupNewSession = { project?: string; status?: string }

interface SidebarHistoryProps {
  /** Active (non-archived, non-hidden) sessions of the workspace */
  sessions: SessionMeta[]
  projects: LoadedProject[]
  selectedSessionId: string | null
  selectedProjectSlug: string | null
  hasPendingPrompt: (sessionId: string) => boolean
  /** Group collapse state, persisted per workspace by the shell (expanded by default) */
  isExpanded: (id: string) => boolean
  toggleExpanded: (id: string) => void
  onSelectSession: (sessionId: string) => void
  onSelectProject: (projectSlug: string) => void
  onSetProjectPinned: (projectSlug: string, pinned: boolean) => void
  /** Archive a project from its pinned row's menu (PRJ-04). */
  onArchiveProject?: (projectSlug: string) => void
  /** Rename, open the Settings of, or delete a project from its pinned row's menu. */
  onRenameProject?: (projectSlug: string) => void
  onOpenProjectSettings?: (projectSlug: string) => void
  onDeleteProject?: (projectSlug: string) => void
  actions: HistorySessionActions
  view: HistoryViewOptions
  onViewChange: (view: HistoryViewOptions) => void
  /** A group's "+" */
  onNewSessionIn: (params: HistoryGroupNewSession) => void
  onNewProject?: () => void
  onMarkAllRead: () => void
  /** "View all": the full session list (filters, search) */
  onViewAll: () => void
  /** Roving tab stop for keyboard navigation through the sidebar */
  getItemProps?: (id: string) => Record<string, unknown>
}

/** Collapse-state keys (shared with the shell's keyboard item list) */
export const HISTORY_PINNED_GROUP = "history:pinned"
export const historyProjectGroupId = (projectId: string) => `history:project:${projectId}`
export const HISTORY_RECENTS_GROUP = "history:recents"
export const historySessionItemId = (sessionId: string) => `history:session:${sessionId}`
export const historyProjectItemId = (projectSlug: string) => `history:projectItem:${projectSlug}`

/**
 * Pinned, as in Claude: a project is pinned until the person unpins it (`pinnedAt: null`), so one
 * that never had the choice is pinned too; an archived one only when the person pinned it.
 */
export function isProjectPinned(project: LoadedProject): boolean {
  const { pinnedAt } = project.config
  if (pinnedAt === undefined) return !project.config.archivedAt
  return typeof pinnedAt === "number" && pinnedAt > 0
}

interface HistoryGroup {
  id: string
  title: string
  rows: SessionMeta[]
  lastActivity: number
  /** Order among groups when fixed (statuses); otherwise by activity */
  rank?: number
  /** What "+" starts in this group; undefined = no "+" (a folder can't be preset on a new session) */
  newSession?: HistoryGroupNewSession
  /** A project group whose project has an icon (PRJ-11): shown before the title */
  projectIcon?: { icon: string; color?: string }
}

export interface HistoryBuildOptions {
  view: HistoryViewOptions
  recentsTitle: string
  noFolderTitle: string
  statuses: SessionStatus[]
  statusTitle: (status: SessionStatus) => string
  /** Threads on: a project's sessions are listed in the project, not in the history */
  sessionsInProjects?: boolean
}

const folderName = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path

/** Whether one of a session's sub-sessions, at any depth, waits for the person, or works: what its row says while they are folded away. */
export function subSessionsState(
  id: string,
  children: ReadonlyMap<string, readonly SessionMeta[]>,
  waits: (id: string) => boolean,
): { waiting: boolean; working: boolean } {
  let working = false
  for (const child of children.get(id) ?? []) {
    if (waits(child.id)) return { waiting: true, working: true }
    const below = subSessionsState(child.id, children, waits)
    if (below.waiting) return below
    working ||= child.isProcessing === true || below.working
  }
  return { waiting: false, working }
}

/**
 * Split sessions into pinned and grouped rows (by project, folder or status); sub-sessions hang off
 * their parent. Sorting and the unread filter apply to the grouped rows; Pinned always lists all.
 */
export function buildHistory(sessions: SessionMeta[], projects: LoadedProject[], opts: HistoryBuildOptions) {
  const { view } = opts
  const byId = new Map(sessions.map(s => [s.id, s]))
  const children = new Map<string, SessionMeta[]>()
  const topLevel: SessionMeta[] = []
  for (const s of sessions) {
    if (s.parentSessionId && byId.has(s.parentSessionId)) {
      const list = children.get(s.parentSessionId) ?? []
      list.push(s)
      children.set(s.parentSessionId, list)
    } else {
      topLevel.push(s)
    }
  }
  const activity = (s: SessionMeta) => s.lastMessageAt ?? s.createdAt ?? 0
  const byRecent = (a: SessionMeta, b: SessionMeta) => activity(b) - activity(a)
  const compareRows: Record<HistoryViewOptions["sortBy"], (a: SessionMeta, b: SessionMeta) => number> = {
    updated: byRecent,
    created: (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0),
    name: (a, b) => getSessionTitle(a).localeCompare(getSessionTitle(b), undefined, { sensitivity: "base" }),
  }
  for (const list of children.values()) list.sort(byRecent)

  const pinnedSessions = topLevel.filter(s => s.isFlagged).sort(byRecent)
  // An archived project has no group. With Threads off its sessions stay readable under Recents
  // (PRJ-04); with Threads on they stay in the archived workstream, as an active one's do.
  const projectById = new Map(projects.filter(p => !p.config.archivedAt).map(p => [p.config.id, p]))
  const workstreamIds = new Set(projects.map(p => p.config.id))
  const statusIndex = new Map(opts.statuses.map((st, i) => [st.id, i]))
  const groups = new Map<string, HistoryGroup>()
  // Sessions with no project (project grouping) or no folder (folder grouping) go last
  const rest: HistoryGroup = view.groupBy === "folder"
    ? { id: "history:folder:none", title: opts.noFolderTitle, rows: [], lastActivity: 0 }
    : { id: HISTORY_RECENTS_GROUP, title: opts.recentsTitle, rows: [], lastActivity: 0, newSession: {} }

  const groupFor = (s: SessionMeta): HistoryGroup => {
    if (view.groupBy === "status") {
      const statusId = getSessionStatus(s)
      const status = opts.statuses.find(st => st.id === statusId)
      const id = `history:status:${statusId}`
      return groups.get(id) ?? {
        id,
        title: status ? opts.statusTitle(status) : statusId,
        rows: [],
        lastActivity: 0,
        rank: statusIndex.get(statusId) ?? opts.statuses.length,
        newSession: { status: statusId },
      }
    }
    if (view.groupBy === "folder") {
      if (!s.workingDirectory) return rest
      const id = `history:folder:${s.workingDirectory}`
      return groups.get(id) ?? { id, title: folderName(s.workingDirectory), rows: [], lastActivity: 0 }
    }
    const project = s.projectId ? projectById.get(s.projectId) : undefined
    if (!project) return rest
    const id = historyProjectGroupId(project.config.id)
    return groups.get(id) ?? {
      id, title: project.config.name, rows: [], lastActivity: 0, newSession: { project: project.config.slug },
      ...(project.config.icon ? { projectIcon: { icon: project.config.icon, ...(project.config.color ? { color: project.config.color } : {}) } } : {}),
    }
  }

  for (const s of topLevel) {
    if (s.isFlagged) continue
    if (listedInWorkstream(s, workstreamIds, !!opts.sessionsInProjects)) continue
    if (view.show === "unread" && !hasUnreadMeta(s)) continue
    const group = groupFor(s)
    group.rows.push(s)
    group.lastActivity = Math.max(group.lastActivity, activity(s))
    if (group !== rest) groups.set(group.id, group)
  }
  for (const g of groups.values()) g.rows.sort(compareRows[view.sortBy])
  rest.rows.sort(compareRows[view.sortBy])

  const orderedGroups = [...groups.values()].sort((a, b) =>
    a.rank !== undefined && b.rank !== undefined ? a.rank - b.rank : b.lastActivity - a.lastActivity)
  if (rest.rows.length > 0) orderedGroups.push(rest)

  const pinnedProjects = projects
    .filter(p => isProjectPinned(p) && !p.config.archivedAt)
    // In the order they were pinned (pinned by default: when they were made)
    .sort((a, b) => (a.config.pinnedAt ?? a.config.createdAt ?? 0) - (b.config.pinnedAt ?? b.config.createdAt ?? 0))

  return { pinnedProjects, pinnedSessions, groups: orderedGroups, children }
}

export function SidebarHistory({
  sessions,
  projects,
  selectedSessionId,
  selectedProjectSlug,
  hasPendingPrompt,
  isExpanded,
  toggleExpanded,
  onSelectSession,
  onSelectProject,
  onSetProjectPinned,
  onArchiveProject,
  onRenameProject,
  onOpenProjectSettings,
  onDeleteProject,
  actions,
  view,
  onViewChange,
  onNewSessionIn,
  onNewProject,
  onMarkAllRead,
  onViewAll,
  getItemProps,
}: SidebarHistoryProps) {
  const { t } = useTranslation()
  const threadsEnabled = useThreadsEnabled()
  const { pinnedProjects, pinnedSessions, groups, children } = React.useMemo(
    () => buildHistory(sessions, projects, historyBuildOptions(t, view, actions.sessionStatuses, threadsEnabled)),
    [sessions, projects, t, view, actions.sessionStatuses, threadsEnabled],
  )
  const groupActions: GroupActions = { view, onViewChange, onNewSessionIn, onNewProject, onViewAll, onMarkAllRead, hasUnread: sessions.some(session => hasUnreadMeta(session) && !session.isArchived) }
  // Sub-session lists start folded (not persisted: a parent's family is opened for a look)
  const [openFamilies, setOpenFamilies] = React.useState<Set<string>>(() => new Set())
  const toggleFamily = React.useCallback((sessionId: string) => {
    setOpenFamilies(prev => {
      const next = new Set(prev)
      if (next.has(sessionId)) next.delete(sessionId)
      else next.add(sessionId)
      return next
    })
  }, [])

  const renderSession = (s: SessionMeta, opts: { depth?: number; leadingIcon?: boolean } = {}) => {
    const family = children.get(s.id)
    const familyOpen = openFamilies.has(s.id)
    const folded = family && !familyOpen ? subSessionsState(s.id, children, hasPendingPrompt) : null
    return (
      <React.Fragment key={s.id}>
        <HistorySessionRow
          item={s}
          depth={opts.depth ?? 0}
          leadingIcon={opts.leadingIcon}
          isSelected={selectedSessionId === s.id}
          needsYou={hasPendingPrompt(s.id) || folded?.waiting === true}
          isWorking={s.isProcessing === true || folded?.working === true}
          subSessionCount={family?.length ?? 0}
          subSessionsOpen={familyOpen}
          onToggleSubSessions={() => toggleFamily(s.id)}
          onSelect={() => onSelectSession(s.id)}
          actions={actions}
          itemProps={getItemProps?.(historySessionItemId(s.id))}
        />
        {family && familyOpen && family.map(child => renderSession(child, { depth: (opts.depth ?? 0) + 1 }))}
      </React.Fragment>
    )
  }

  const hasPinned = pinnedProjects.length > 0 || pinnedSessions.length > 0

  return (
    <div className="flex flex-col gap-3 px-2 pb-2">
      {hasPinned && (
        <HistorySection id={HISTORY_PINNED_GROUP} title={t("sidebar.pinned")} isExpanded={isExpanded} toggleExpanded={toggleExpanded}>
          {pinnedProjects.map(p => (
            <PinnedProjectRow
              key={p.config.id}
              project={p}
              isSelected={selectedProjectSlug === p.config.slug}
              onSelect={() => onSelectProject(p.config.slug)}
              onUnpin={() => onSetProjectPinned(p.config.slug, false)}
              onArchive={onArchiveProject ? () => onArchiveProject(p.config.slug) : undefined}
              onRename={onRenameProject ? () => onRenameProject(p.config.slug) : undefined}
              onSettings={onOpenProjectSettings ? () => onOpenProjectSettings(p.config.slug) : undefined}
              onDelete={onDeleteProject ? () => onDeleteProject(p.config.slug) : undefined}
              itemProps={getItemProps?.(historyProjectItemId(p.config.slug))}
            />
          ))}
          {pinnedSessions.map(s => renderSession(s, { leadingIcon: true }))}
        </HistorySection>
      )}

      {groups.map(group => (
        <HistorySection
          key={group.id}
          id={group.id}
          title={group.title}
          icon={group.projectIcon ? <ProjectIcon icon={group.projectIcon.icon} color={group.projectIcon.color} fallbackColor={null} className="size-3.5" /> : undefined}
          isExpanded={isExpanded}
          toggleExpanded={toggleExpanded}
          groupActions={groupActions}
          newSession={group.newSession}
        >
          {group.rows.map(s => renderSession(s))}
        </HistorySection>
      ))}
      {groups.length === 0 && view.show === "unread" && (
        <p className="px-2 py-1 text-label text-tertiary">{t("historyView.noUnread")}</p>
      )}
    </div>
  )
}

/** Build options for buildHistory (shared with the shell's keyboard order) */
export function historyBuildOptions(
  t: TFunction,
  view: HistoryViewOptions,
  statuses: SessionStatus[],
  threadsEnabled = false,
): HistoryBuildOptions {
  return {
    view,
    sessionsInProjects: threadsEnabled,
    recentsTitle: t("sidebar.recents"),
    noFolderTitle: t("historyView.noFolder"),
    statuses,
    statusTitle: (status) => t(`status.${status.id}`, status.label),
  }
}

interface GroupActions {
  view: HistoryViewOptions
  onViewChange: (view: HistoryViewOptions) => void
  onNewSessionIn: (params: HistoryGroupNewSession) => void
  onNewProject?: () => void
  onMarkAllRead: () => void
  hasUnread: boolean
  onViewAll: () => void
}

function HistorySection({
  id,
  title,
  icon,
  isExpanded,
  toggleExpanded,
  groupActions,
  newSession,
  children,
}: {
  id: string
  title: string
  /** Shown before the title (a project's icon, PRJ-11) */
  icon?: React.ReactNode
  isExpanded: (id: string) => boolean
  toggleExpanded: (id: string) => void
  /** Group-and-sort menu + "+" on the heading (history groups; not Pinned) */
  groupActions?: GroupActions
  newSession?: HistoryGroupNewSession
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const mayStart = useRoleAllows("sessions:create")
  const expanded = isExpanded(id)
  const [menuOpen, setMenuOpen] = React.useState(false)
  return (
    <section className="flex flex-col">
      <div className="group/heading flex h-7 items-center gap-0.5 pr-1">
        <button
          type="button"
          onClick={() => toggleExpanded(id)}
          aria-expanded={expanded}
          className="flex h-7 min-w-0 items-center gap-1 rounded-md px-2 text-label font-medium text-tertiary select-none hover:text-secondary"
        >
          {icon}
          <span className="truncate">{title}</span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              // 1.5px down: centred on the middle of the words, not the line box (it sat high)
              "size-3.5 shrink-0 translate-y-[1.5px] transition-transform duration-(--spring-snap-dur) ease-(--spring-snap)",
              !expanded && "-rotate-90",
            )}
          />
        </button>
        {groupActions && (
          <div
            className={cn(
              "ml-auto flex shrink-0 items-center gap-0.5",
              menuOpen ? "opacity-100" : "opacity-0 group-hover/heading:opacity-100 group-focus-within/heading:opacity-100",
            )}
          >
            <DropdownMenu modal={true} open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={t("historyView.groupAndSort")}
                  title={t("historyView.groupAndSort")}
                  className="flex size-6 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground data-[state=open]:bg-fill-hover data-[state=open]:text-foreground"
                >
                  <ListFilter className="size-4" />
                </button>
              </DropdownMenuTrigger>
              <StyledDropdownMenuContent align="start" minWidth="min-w-60">
                <GroupAndSortMenu {...groupActions} />
              </StyledDropdownMenuContent>
            </DropdownMenu>
            {newSession && mayStart && (
              <button
                type="button"
                onClick={() => groupActions.onNewSessionIn(newSession)}
                aria-label={t("historyView.newSessionIn", { name: title })}
                title={t("historyView.newSessionIn", { name: title })}
                className="flex size-6 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground"
              >
                <Plus className="size-4" />
              </button>
            )}
          </div>
        )}
      </div>
      {/* 2px apart, as the navigation rows above: a selected row and a hovered one stay apart */}
      {expanded && <div className="flex flex-col gap-0.5">{children}</div>}
    </section>
  )
}

/** Group by › · Sort by › · Show › │ New project · Mark all as read │ Reset to defaults · View all */
function GroupAndSortMenu({ view, onViewChange, onNewProject, onMarkAllRead, hasUnread, onViewAll }: GroupActions) {
  const { t } = useTranslation()
  const groupLabels: Record<HistoryViewOptions["groupBy"], string> = {
    project: t("historyView.groupProject"),
    folder: t("historyView.groupFolder"),
    status: t("historyView.groupStatus"),
  }
  const sortLabels: Record<HistoryViewOptions["sortBy"], string> = {
    updated: t("historyView.sortUpdated"),
    created: t("historyView.sortCreated"),
    name: t("historyView.sortName"),
  }
  const showLabels: Record<HistoryViewOptions["show"], string> = {
    all: t("historyView.showAll"),
    unread: t("historyView.showUnread"),
  }
  const isDefault = view.groupBy === DEFAULT_HISTORY_VIEW.groupBy
    && view.sortBy === DEFAULT_HISTORY_VIEW.sortBy
    && view.show === DEFAULT_HISTORY_VIEW.show

  const choice = <K extends keyof HistoryViewOptions>(key: K, labels: Record<HistoryViewOptions[K], string>, title: string) => (
    <DropdownMenuSub>
      <StyledDropdownMenuSubTrigger>
        <span className="flex-1">{title}</span>
        <span className="text-label-sm text-tertiary">{labels[view[key]]}</span>
      </StyledDropdownMenuSubTrigger>
      <StyledDropdownMenuSubContent>
        {(Object.keys(labels) as HistoryViewOptions[K][]).map(value => (
          <StyledDropdownMenuItem key={String(value)} onClick={() => onViewChange({ ...view, [key]: value })}>
            <span className="flex-1">{labels[value]}</span>
            {view[key] === value && <Check className="size-3.5" />}
          </StyledDropdownMenuItem>
        ))}
      </StyledDropdownMenuSubContent>
    </DropdownMenuSub>
  )

  return (
    <>
      {choice("groupBy", groupLabels, t("historyView.groupBy"))}
      {choice("sortBy", sortLabels, t("historyView.sortBy"))}
      {choice("show", showLabels, t("historyView.show"))}
      <StyledDropdownMenuSeparator />
      {onNewProject && <StyledDropdownMenuItem onClick={onNewProject}>
        <span className="flex-1">{t("projectsPage.newProject")}</span>
      </StyledDropdownMenuItem>}
      <StyledDropdownMenuItem disabled={!hasUnread} onClick={onMarkAllRead}>
        <span className="flex-1">{t("historyView.markAllRead")}</span>
      </StyledDropdownMenuItem>
      <StyledDropdownMenuSeparator />
      <StyledDropdownMenuItem disabled={isDefault} onClick={() => onViewChange(DEFAULT_HISTORY_VIEW)}>
        <span className="flex-1">{t("historyView.reset")}</span>
      </StyledDropdownMenuItem>
      <StyledDropdownMenuItem onClick={onViewAll}>
        <span className="flex-1">{t("historyView.viewAll")}</span>
      </StyledDropdownMenuItem>
    </>
  )
}

/** Shared row chrome: 34px, 14px text, fill on hover / selection, a fading cut for long titles */
const ROW_CLASS =
  "sidebar-entry relative flex h-[2.125rem] w-full min-w-0 items-center gap-2.5 rounded-lg px-3 text-left text-[0.875rem] text-foreground select-none outline-none " +
  "transition-[background-color] duration-micro ease-out-subtle hover:bg-fill-hover hover:duration-instant focus-visible:bg-fill-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent " +
  "data-[selected=true]:bg-accent-tint data-[selected=true]:font-semibold data-[selected=true]:text-accent data-[focused=true]:ring-2 data-[focused=true]:ring-inset data-[focused=true]:ring-accent"

/** A name that fades out where it is cut: at its end, which is on the left for Arabic and Hebrew (with `dir="auto"`) */
const FADED_NAME =
  "min-w-0 flex-1 overflow-hidden whitespace-nowrap text-left " +
  "[mask-image:linear-gradient(to_right,black_calc(100%-20px),transparent)] rtl:[mask-image:linear-gradient(to_left,black_calc(100%-20px),transparent)]"

function HistorySessionRow({
  item,
  depth,
  leadingIcon,
  isSelected,
  needsYou,
  isWorking,
  subSessionCount,
  subSessionsOpen,
  onToggleSubSessions,
  onSelect,
  actions,
  itemProps,
}: {
  item: SessionMeta
  depth: number
  leadingIcon?: boolean
  isSelected: boolean
  needsYou: boolean
  isWorking: boolean
  subSessionCount: number
  subSessionsOpen: boolean
  onToggleSubSessions: () => void
  onSelect: () => void
  actions: HistorySessionActions
  itemProps?: Record<string, unknown>
}) {
  const { t } = useTranslation()
  const [menuOpen, setMenuOpen] = React.useState(false)
  const title = getSessionTitle(item)
  const isUnread = hasUnreadMeta(item)
  const failed = item.lastMessageRole === "error"

  const menu = (
    <HistorySessionMenu
      item={item}
      sessionStatuses={actions.sessionStatuses}
      labels={actions.labels}
      onLabelsChange={actions.onLabelsChange ? (ls) => actions.onLabelsChange!(item.id, ls) : undefined}
      projects={actions.projects}
      onSetProjectId={actions.onSetProjectId ? (pid) => actions.onSetProjectId!(item.id, pid) : undefined}
      onRename={() => actions.onRename(item.id, title)}
      onFlag={() => actions.onFlag(item.id)}
      onUnflag={() => actions.onUnflag(item.id)}
      onArchive={() => actions.onArchive(item.id)}
      onUnarchive={() => actions.onUnarchive(item.id)}
      onMarkRead={() => actions.onMarkRead(item.id)}
      onMarkUnread={() => actions.onMarkUnread(item.id)}
      onSessionStatusChange={(s) => actions.onSessionStatusChange(item.id, s)}
      onOpenInNewWindow={() => actions.onOpenInNewWindow(item.id)}
      onDelete={() => actions.onDelete(item.id)}
    />
  )

  const sessionModeSlug = normalizeSessionModeSlug(item.modeSlug)

  const handleClick = (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey) {
      // Cmd/Ctrl-click: open beside the current panel
      e.preventDefault()
      navigate(routes.view.allSessions(item.id), { newPanel: true })
      return
    }
    onSelect()
  }

  return (
    <ContextMenu modal={true}>
      <ContextMenuTrigger asChild>
        {/* group/row is on the wrapper: the "···" button and the state marks are siblings of the
            row's button, so hovering anywhere on the row reveals the menu */}
        <div className="group/row relative" data-session-id={item.id}>
          <button
            type="button"
            {...itemProps}
            onClick={handleClick}
            data-selected={isSelected}
            aria-current={isSelected ? "page" : undefined}
            // The mode is not shown in the list (the chat header shows it); kept for tests and automation
            data-history-mode={sessionModeSlug}
            className={cn(ROW_CLASS, subSessionCount > 0 ? "pr-[4.75rem]" : "pr-9")}
            style={depth > 0 ? { paddingLeft: 8 + depth * 16 } : undefined}
          >
            {leadingIcon && (item.codingMode
              ? <CodeXml className="size-4 shrink-0 text-secondary" aria-hidden="true" />
              : <MessageCircle className="size-4 shrink-0 text-secondary" aria-hidden="true" />)}
            <span
              dir="auto"
              title={title}
              className={cn(
                FADED_NAME,
                item.isAsyncOperationOngoing && "animate-shimmer-text",
              )}
            >
              {title}
            </span>
          </button>
          {/* Beside the row's button, not in it: a button inside a button is lost to a screen reader and to the keyboard */}
          {subSessionCount > 0 && (
            <div className="absolute inset-y-0 right-9 flex items-center">
              <button
                type="button"
                aria-expanded={subSessionsOpen}
                aria-label={subSessionsOpen
                  ? t("session.hideSubSessions", { count: subSessionCount })
                  : t("session.showSubSessions", { count: subSessionCount })}
                title={t("session.subSessionCount", { count: subSessionCount })}
                onClick={onToggleSubSessions}
                className="flex shrink-0 items-center gap-0.5 rounded px-1 text-label-sm tabular-nums text-accent hover:bg-fill-pressed outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <GitBranch className="size-3.5" aria-hidden="true" />
                {subSessionCount}
              </button>
            </div>
          )}

          {/* Trailing slot: state marks, swapped for the "···" menu on hover / focus / open */}
          <div className="pointer-events-none absolute inset-y-0 right-2 flex items-center">
            <span className={cn("flex items-center", (menuOpen) ? "hidden" : "group-hover/row:hidden group-focus-within/row:hidden")}>
              {needsYou ? (
                // Before the working mark: a chat that waits for an answer is still in its turn
                <span role="img" className="size-2 rounded-full bg-info-solid" aria-label={t("session.runState.needsYou")} title={t("session.runState.needsYou")} />
              ) : isWorking ? (
                <StarSpinner className="text-[0.9375rem] text-accent" label={t("session.runState.working")} />
              ) : failed ? (
                <span role="img" className="size-2 rounded-full bg-destructive-solid" aria-label={t("session.runState.failed")} />
              ) : isUnread ? (
                <span role="img" className="size-2 rounded-full bg-accent-solid" aria-label={t("session.unreadIndicator")} />
              ) : null}
            </span>
          </div>
          <div
            className={cn(
              "absolute inset-y-0 right-1 flex items-center",
              menuOpen ? "opacity-100" : "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100",
            )}
          >
            <DropdownMenu modal={true} open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={t("session.actionsFor", { title })}
                  className="flex size-6 items-center justify-center rounded-md text-secondary hover:bg-fill-pressed hover:text-foreground data-[state=open]:bg-fill-pressed"
                >
                  <MoreHorizontal className="size-4" />
                </button>
              </DropdownMenuTrigger>
              <StyledDropdownMenuContent align="start" side="right" minWidth="min-w-52">
                <DropdownMenuProvider>{menu}</DropdownMenuProvider>
              </StyledDropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </ContextMenuTrigger>
      <StyledContextMenuContent>
        <ContextMenuProvider>{menu}</ContextMenuProvider>
      </StyledContextMenuContent>
    </ContextMenu>
  )
}

function PinnedProjectRow({
  project,
  isSelected,
  onSelect,
  onUnpin,
  onArchive,
  onRename,
  onSettings,
  onDelete,
  itemProps,
}: {
  project: LoadedProject
  isSelected: boolean
  onSelect: () => void
  onUnpin: () => void
  onArchive?: () => void
  onRename?: () => void
  onSettings?: () => void
  onDelete?: () => void
  itemProps?: Record<string, unknown>
}) {
  const { t } = useTranslation()
  const [menuOpen, setMenuOpen] = React.useState(false)
  const menu = <ProjectRowMenu onUnpin={onUnpin} onRename={onRename} onSettings={onSettings} onArchive={onArchive} onDelete={onDelete} />
  return (
    <ContextMenu modal={true}>
      <ContextMenuTrigger asChild>
        <div className="group/project relative" data-project-slug={project.config.slug}>
          <button
            type="button"
            {...itemProps}
            onClick={onSelect}
            data-selected={isSelected}
            data-testid="pinned-project-row"
            className={cn(ROW_CLASS, "pr-9")}
          >
            <ProjectIcon icon={project.config.icon} color={project.config.color} className="size-4" />
            <span dir="auto" title={project.config.name} className={FADED_NAME}>
              {project.config.name}
            </span>
          </button>
          {/* The "···" menu, on hover / focus / open (the same items as a right-click) */}
          <div
            className={cn(
              "absolute inset-y-0 right-1 flex items-center",
              menuOpen ? "opacity-100" : "opacity-0 group-hover/project:opacity-100 group-focus-within/project:opacity-100",
            )}
          >
            <DropdownMenu modal={true} open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={t("projectsPage.projectActions", { name: project.config.name })}
                  className="flex size-6 items-center justify-center rounded-md text-secondary hover:bg-fill-pressed hover:text-foreground data-[state=open]:bg-fill-pressed"
                  data-testid="pinned-project-menu"
                >
                  <MoreHorizontal className="size-4" />
                </button>
              </DropdownMenuTrigger>
              <StyledDropdownMenuContent align="start" side="right" minWidth="min-w-44">
                <DropdownMenuProvider>{menu}</DropdownMenuProvider>
              </StyledDropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </ContextMenuTrigger>
      <StyledContextMenuContent>
        <ContextMenuProvider>{menu}</ContextMenuProvider>
      </StyledContextMenuContent>
    </ContextMenu>
  )
}

/** A pinned project's menu, as Claude's: Unpin, Rename, Settings, then Archive and Delete. */
function ProjectRowMenu({ onUnpin, onRename, onSettings, onArchive, onDelete }: {
  onUnpin: () => void
  onRename?: () => void
  onSettings?: () => void
  onArchive?: () => void
  onDelete?: () => void
}) {
  const { t } = useTranslation()
  const { MenuItem, Separator } = useMenuComponents()
  return (
    <>
      <MenuItem onClick={onUnpin}>
        <span className="flex-1">{t("historyMenu.unpin")}</span>
      </MenuItem>
      {onRename && (
        <MenuItem onClick={onRename}>
          <span className="flex-1">{t("common.rename")}</span>
        </MenuItem>
      )}
      {onSettings && (
        <MenuItem onClick={onSettings}>
          <span className="flex-1">{t("projectInfo.tabSettings")}</span>
        </MenuItem>
      )}
      {(onArchive || onDelete) && <Separator />}
      {onArchive && (
        <MenuItem onClick={onArchive}>
          <span className="flex-1">{t("projectArchive.archive")}</span>
        </MenuItem>
      )}
      {onDelete && (
        <MenuItem onClick={onDelete} variant="destructive">
          <span className="flex-1">{t("projectsList.delete")}</span>
        </MenuItem>
      )}
    </>
  )
}
