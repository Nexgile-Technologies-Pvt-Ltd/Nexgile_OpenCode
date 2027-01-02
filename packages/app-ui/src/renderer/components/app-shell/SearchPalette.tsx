/**
 * SearchPalette — the sidebar's "Search" (⌘K / Ctrl+K): one place to find and open anything.
 *
 * Types (tabs, ← / → to switch): All · Pages · Artifacts · Sessions · Code · Projects · Scheduled.
 * "Sessions" are regular sessions, "Code" the ones in Coding mode; "Scheduled" are scheduled
 * automations. Archived sessions are found too (tagged). Artifacts (ART-30) match on their name
 * and description and show their type, project and when they changed. A page is a creation too: All
 * lists it once, as the creation; the tab Pages lists every page.
 *
 * Empty query: Needs attention (sessions waiting on the user) · Pinned (pinned artifacts) · Recents
 * · Actions (New session). Recents follows the sidebar's rule: while Threads is on, a workstream's
 * sessions (its threads, their helper chats, its plain chats) are not in it (`listedInWorkstream`).
 * They are still found by a query, labelled with their workstream; a thread opens in its pane there.
 * With a query: Pinned (pinned artifacts that match) · Results (title match, newest first) ·
 * Actions (start a session with the query).
 *
 * Keys: ↑ / ↓ move · ↵ open · Alt+↵ the row's actions (on an artifact: open it beside the current
 * chat) · Tab compose (new session with the query as its draft) · Esc close.
 */

import { searchItems } from '@nexgile/shared/search'
import * as React from "react"
import { useTranslation } from "react-i18next"
import { Clock, CodeXml, CornerDownLeft, MessageCircle, MessageCirclePlus, TextSearch, MoreHorizontal, PanelsTopLeft, Search, X } from "lucide-react"
import { ProjectIcon } from '@/components/projects/ProjectIcon'
import { cn } from "@/lib/utils"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Kbd } from "@/components/ui/kbd"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuSubContent,
} from "@/components/ui/styled-dropdown"
import { DropdownMenuProvider } from "@/components/ui/menu-context"
import { getSessionTitle, hasUnreadMeta } from "@/utils/session"
import type { SessionMeta } from "@/atoms/sessions"
import type { LoadedProject } from "@nexgile/shared/projects/types"
import type { LoadedPage } from "@nexgile/shared/pages/types"
import type { ArtifactConfig } from "@nexgile/core/types"
import { artifactTypeIcon } from "@/components/artifacts/artifact-icons"
import { artifactTime } from "@/components/artifacts/artifact-view-model"
import { formatShortAge } from "@/utils/session"
import type { AutomationListItem } from "@/components/automations/types"
import { HistorySessionMenu } from "./HistorySessionMenu"
import { useThreadsEnabled } from "@/hooks/useThreadsSettings"
import { listedInWorkstream } from "@nexgile/shared/threads/session-placement"
import type { HistorySessionActions } from "./SidebarHistory"
import { pagesWithoutCreation } from "./search-palette-model"
import { useRoleAllows } from "@/host"

type PaletteTab = "all" | "pages" | "artifacts" | "sessions" | "code" | "projects" | "scheduled"
const TABS: PaletteTab[] = ["all", "pages", "artifacts", "sessions", "code", "projects", "scheduled"]

type PaletteItem =
  | { kind: "session"; key: string; title: string; ts: number; meta: SessionMeta; needsYou: boolean; workstream?: string }
  | { kind: "project"; key: string; title: string; ts: number; project: LoadedProject }
  | { kind: "page"; key: string; title: string; ts: number; page: LoadedPage }
  | { kind: "artifact"; key: string; title: string; ts: number; artifact: ArtifactConfig; projectName?: string }
  | { kind: "scheduled"; key: string; title: string; ts: number; automation: AutomationListItem }
  | { kind: "action"; key: string; title: string; ts: number; searchInside?: boolean }

interface PaletteSection {
  id: string
  title: string
  items: PaletteItem[]
}

interface SearchPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** All workspace sessions (archived included), hidden ones excluded */
  sessions: SessionMeta[]
  projects: LoadedProject[]
  pages: LoadedPage[]
  /** The workspace's artifacts (ART-30) */
  artifacts: ArtifactConfig[]
  automations: AutomationListItem[]
  hasPendingPrompt: (sessionId: string) => boolean
  onOpenSession: (sessionId: string) => void
  onOpenProject: (projectSlug: string) => void
  onOpenPage: (pageSlug: string) => void
  /** Opens an artifact in the viewer, or (Alt+Enter) beside the current chat */
  onOpenArtifact: (artifactId: string, beside: boolean) => void
  onOpenAutomation: (automationId: string) => void
  /** New session, optionally with a draft */
  onNewSession: (draft?: string) => void
  /** Finds the query in the messages of the sessions: the palette itself matches names only */
  onSearchInsideSessions: (query: string) => void
  sessionActions: HistorySessionActions
}

/** The session list searches from this many characters on */
const INSIDE_SEARCH_MIN_LENGTH = 2
const RECENTS_LIMIT_ALL = 8
const LIST_LIMIT = 50

export function SearchPalette(props: SearchPaletteProps) {
  const { open, onOpenChange } = props
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="top-[14vh] translate-y-0 gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[680px]"
      >
        <DialogTitle className="sr-only">{t("sidebar.search")}</DialogTitle>
        <DialogDescription className="sr-only">{t("searchPalette.description")}</DialogDescription>
        {open && <SearchPaletteBody {...props} />}
      </DialogContent>
    </Dialog>
  )
}

function SearchPaletteBody({
  onOpenChange,
  sessions,
  projects,
  pages,
  artifacts,
  automations,
  hasPendingPrompt,
  onOpenSession,
  onOpenProject,
  onOpenPage,
  onOpenArtifact,
  onOpenAutomation,
  onNewSession,
  onSearchInsideSessions,
  sessionActions,
}: SearchPaletteProps) {
  const { t } = useTranslation()
  const mayStart = useRoleAllows("sessions:create")
  const threadsEnabled = useThreadsEnabled()
  const [query, setQuery] = React.useState("")
  const [tab, setTab] = React.useState<PaletteTab>("all")
  const [activeIndex, setActiveIndex] = React.useState(0)
  const [menuFor, setMenuFor] = React.useState<string | null>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)

  const tabLabel: Record<PaletteTab, string> = {
    all: t("searchPalette.tabAll"),
    pages: t("sidebar.pages"),
    artifacts: t("sidebar.artifacts"),
    sessions: t("searchPalette.tabSessions"),
    code: t("searchPalette.tabCode"),
    projects: t("sidebar.projects"),
    scheduled: t("sidebar.scheduled"),
  }

  // Everything searchable, newest first
  const items = React.useMemo((): PaletteItem[] => {
    const result: PaletteItem[] = []
    const workstreamNames = new Map(projects.map(p => [p.config.id, p.config.name]))
    const workstreamIds = new Set(workstreamNames.keys())
    for (const s of sessions) {
      const workstream = listedInWorkstream(s, workstreamIds, threadsEnabled) ? workstreamNames.get(s.projectId!) : undefined
      result.push({
        kind: "session",
        key: `session:${s.id}`,
        title: getSessionTitle(s),
        ts: s.lastMessageAt ?? s.createdAt ?? 0,
        meta: s,
        needsYou: !s.isArchived && hasPendingPrompt(s.id),
        ...(workstream !== undefined ? { workstream } : {}),
      })
    }
    for (const p of projects) {
      if (p.config.archivedAt) continue
      result.push({ kind: "project", key: `project:${p.config.id}`, title: p.config.name, ts: p.config.updatedAt ?? p.config.createdAt, project: p })
    }
    for (const p of pages) {
      result.push({ kind: "page", key: `page:${p.config.id}`, title: p.config.name, ts: p.config.updatedAt ?? p.config.createdAt, page: p })
    }
    const projectNames = new Map(projects.map(p => [p.config.id, p.config.name]))
    for (const a of artifacts) {
      const projectId = a.provenance?.projectId
      result.push({
        kind: "artifact",
        key: `artifact:${a.id}`,
        title: a.name,
        ts: artifactTime(a.updatedAt),
        artifact: a,
        ...(projectId && projectNames.has(projectId) ? { projectName: projectNames.get(projectId) } : {}),
      })
    }
    for (const a of automations) {
      if (a.event !== "SchedulerTick") continue
      result.push({ kind: "scheduled", key: `scheduled:${a.id}`, title: a.name, ts: 0, automation: a })
    }
    return result.sort((a, b) => b.ts - a.ts)
  }, [sessions, projects, pages, artifacts, automations, hasPendingPrompt, threadsEnabled])

  /** The pages All lists of their own: a page whose creation is listed stands there once (search-palette-model.ts) */
  const pagesInAll = React.useMemo(() => new Set(pagesWithoutCreation(pages, artifacts)), [pages, artifacts])

  const inTab = React.useCallback((item: PaletteItem): boolean => {
    switch (tab) {
      case "all": return item.kind !== "page" || pagesInAll.has(item.page)
      case "pages": return item.kind === "page"
      case "artifacts": return item.kind === "artifact"
      case "sessions": return item.kind === "session" && !item.meta.codingMode
      case "code": return item.kind === "session" && !!item.meta.codingMode
      case "projects": return item.kind === "project"
      case "scheduled": return item.kind === "scheduled"
    }
  }, [tab, pagesInAll])

  const trimmed = query.trim()
  const sessionTab = tab === "all" || tab === "sessions" || tab === "code"

  const sections = React.useMemo((): PaletteSection[] => {
    const out: PaletteSection[] = []
    const scoped = items.filter(inTab)
    // Pinned artifacts (ART-30) show in their own group, first after anything waiting on the user
    const isPinned = (i: PaletteItem) => i.kind === "artifact" && !!i.artifact.pinned
    if (!trimmed) {
      const attention = scoped.filter(i => i.kind === "session" && i.needsYou)
      if (attention.length > 0) out.push({ id: "attention", title: t("searchPalette.needsAttention"), items: attention })
      const pinned = scoped.filter(isPinned)
      if (pinned.length > 0) out.push({ id: "pinned", title: t("artifacts.gallery.pinned"), items: pinned })
      // A workstream's sessions live in the workstream, as in the sidebar's Recents
      const recents = scoped.filter(i => !isPinned(i) && !(i.kind === "session" && (i.needsYou || i.meta.isArchived || i.workstream !== undefined)))
      const limited = recents.slice(0, tab === "all" ? RECENTS_LIMIT_ALL : LIST_LIMIT)
      if (limited.length > 0) out.push({ id: "recents", title: t("sidebar.recents"), items: limited })
      if (sessionTab && mayStart) {
        out.push({ id: "actions", title: t("searchPalette.actions"), items: [{ kind: "action", key: "action:new", title: t("searchPalette.newSession"), ts: 0 }] })
      }
      return out
    }
    const q = trimmed.toLowerCase()
    const all = searchItems(scoped, q, i => (i.kind === "artifact" ? [i.title, i.artifact.description] : [i.title]))
    const pinned = all.filter(isPinned)
    if (pinned.length > 0) out.push({ id: "pinned", title: t("artifacts.gallery.pinned"), items: pinned })
    const matches = all.filter(i => !isPinned(i))
    const title = matches.length > LIST_LIMIT ? t("searchPalette.firstResults", { shown: LIST_LIMIT, count: matches.length }) : t("searchPalette.results")
    if (matches.length > 0) out.push({ id: "results", title, items: matches.slice(0, LIST_LIMIT) })
    if (sessionTab) {
      const actions: PaletteItem[] = [{ kind: "action", key: "action:compose", title: t("searchPalette.composeWith", { query: trimmed }), ts: 0 }]
      if (trimmed.length >= INSIDE_SEARCH_MIN_LENGTH) {
        actions.push({ kind: "action", key: "action:inside", title: t("searchPalette.searchInside", { query: trimmed }), ts: 0, searchInside: true })
      }
      out.push({ id: "actions", title: t("searchPalette.actions"), items: actions })
    }
    return out
  }, [items, inTab, trimmed, tab, sessionTab, mayStart, t])

  const flat = React.useMemo(() => sections.flatMap(s => s.items), [sections])

  // Keep the active row valid as results change
  React.useEffect(() => { setActiveIndex(0) }, [trimmed, tab])
  React.useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-palette-index="${activeIndex}"]`)
    el?.scrollIntoView({ block: "nearest" })
  }, [activeIndex])

  const close = () => onOpenChange(false)

  const activate = (item: PaletteItem | undefined, beside = false) => {
    if (!item) return
    close()
    switch (item.kind) {
      case "session": onOpenSession(item.meta.id); break
      case "project": onOpenProject(item.project.config.slug); break
      case "page": onOpenPage(item.page.config.slug); break
      case "artifact": onOpenArtifact(item.artifact.id, beside); break
      case "scheduled": onOpenAutomation(item.automation.id); break
      case "action":
        if (item.searchInside) onSearchInsideSessions(trimmed)
        else onNewSession(trimmed || undefined)
        break
    }
  }

  const switchTab = (delta: number) => {
    const next = (TABS.indexOf(tab) + delta + TABS.length) % TABS.length
    setTab(TABS[next])
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const input = e.currentTarget
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault()
        setActiveIndex(i => (flat.length === 0 ? 0 : (i + 1) % flat.length))
        break
      case "ArrowUp":
        e.preventDefault()
        setActiveIndex(i => (flat.length === 0 ? 0 : (i - 1 + flat.length) % flat.length))
        break
      case "ArrowLeft":
        // Moves the caret while there is text to move through; at the start it changes the type
        if (input.selectionStart === 0 && input.selectionEnd === 0) { e.preventDefault(); switchTab(-1) }
        break
      case "ArrowRight":
        if (input.selectionStart === input.value.length) { e.preventDefault(); switchTab(1) }
        break
      case "Enter": {
        e.preventDefault()
        const item = flat[activeIndex]
        if (e.altKey) {
          if (item?.kind === "session") setMenuFor(item.key)
          else if (item?.kind === "artifact") activate(item, true)
        } else {
          activate(item)
        }
        break
      }
      case "Tab":
        e.preventDefault()
        close()
        onNewSession(trimmed || undefined)
        break
      case "Escape":
        // Close from the input itself: the dialog's own Escape handling closes only the topmost
        // layer, so a tooltip left open behind the palette would swallow the first Escape.
        e.preventDefault()
        e.stopPropagation()
        close()
        break
    }
  }

  let index = -1
  return (
    <div className="flex max-h-[min(640px,72vh)] flex-col">
      {/* Query */}
      <div className="flex items-center gap-2 px-5 pt-4 pb-2">
        <Search className="size-4 shrink-0 text-tertiary" aria-hidden="true" />
        <input
          ref={inputRef}
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          enterKeyHint="search"
          onKeyDown={onKeyDown}
          placeholder={t("searchPalette.placeholder")}
          aria-label={t("searchPalette.placeholder")}
          className="min-w-0 flex-1 bg-transparent text-[1rem] text-foreground outline-none placeholder:text-tertiary"
        />
        <button
          type="button"
          onClick={close}
          aria-label={t("common.close")}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>

      {/* Types */}
      <div role="tablist" className="flex items-center gap-1 overflow-x-auto border-b border-subtle px-4 pb-3">
        {TABS.map(id => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={(event) => { setTab(id); event.currentTarget.scrollIntoView({ inline: "nearest", block: "nearest" }); inputRef.current?.focus() }}
            className={cn(
              "h-7 shrink-0 rounded-md px-2.5 text-label-lg text-secondary transition-[background-color,color] duration-micro hover:text-foreground",
              tab === id && "bg-fill-selected text-foreground",
            )}
          >
            {tabLabel[id]}
          </button>
        ))}
      </div>

      {/* Results */}
      <div ref={listRef} role="listbox" aria-label={t("searchPalette.results")} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {sections.length === 0 || flat.length === 0 ? (
          <p className="px-3 py-6 text-center text-label text-tertiary">{t("searchPalette.noResults")}</p>
        ) : sections.map(section => (
          <div key={section.id} className="pb-1">
            <div className="px-3 pt-2 pb-1 text-label text-tertiary">{section.title}</div>
            {section.items.map(item => {
              index += 1
              const rowIndex = index
              return (
                <PaletteRow
                  key={`${section.id}:${item.key}`}
                  item={item}
                  index={rowIndex}
                  active={rowIndex === activeIndex}
                  menuOpen={menuFor === item.key}
                  onMenuOpenChange={(o) => setMenuFor(o ? item.key : null)}
                  onHover={() => setActiveIndex(rowIndex)}
                  onActivate={() => activate(item)}
                  sessionActions={sessionActions}
                />
              )
            })}
          </div>
        ))}
      </div>

      {/* Key hints, for who has the keys */}
      <div className="flex items-center gap-5 pointer-coarse:hidden border-t border-subtle px-5 py-2.5 text-label text-tertiary">
        <Hint label={t("searchPalette.hintClose")} keys={["Esc"]} />
        <Hint label={t("searchPalette.hintChangeType")} keys={["←", "→"]} />
        <Hint label={flat[activeIndex]?.kind === "artifact" ? t("searchPalette.hintOpenBeside") : t("searchPalette.hintActions")} keys={["Alt", "↵"]} />
        <span className="flex-1" />
        <Hint label={t("searchPalette.hintCompose")} keys={["Tab"]} />
      </div>
    </div>
  )
}

function Hint({ label, keys }: { label: string; keys: string[] }) {
  return (
    <span className="flex items-center gap-1.5">
      {label}
      <span className="flex items-center gap-0.5">
        {keys.map(k => <Kbd key={k}>{k}</Kbd>)}
      </span>
    </span>
  )
}

// Submenus portal to document.body too, so they need the same layer as the
// Search actions menu. Keep this override local to Search's menu provider.
const SearchPaletteSubContent = React.forwardRef<
  React.ComponentRef<typeof StyledDropdownMenuSubContent>,
  React.ComponentPropsWithoutRef<typeof StyledDropdownMenuSubContent>
>(({ className, ...props }, ref) => (
  <StyledDropdownMenuSubContent {...props} ref={ref} className={cn(className, "z-floating-menu")} />
))
SearchPaletteSubContent.displayName = "SearchPaletteSubContent"

function PaletteRow({
  item,
  index,
  active,
  menuOpen,
  onMenuOpenChange,
  onHover,
  onActivate,
  sessionActions,
}: {
  item: PaletteItem
  index: number
  active: boolean
  menuOpen: boolean
  onMenuOpenChange: (open: boolean) => void
  onHover: () => void
  onActivate: () => void
  sessionActions: HistorySessionActions
}) {
  const { t } = useTranslation()
  const unread = item.kind === "session" && hasUnreadMeta(item.meta)

  return (
    // The row: the option (icon and title) and, beside it, the trailing actions. An option must
    // not contain interactive content, so the actions menu is its sibling, not its child.
    // The line that says where one stands (base.css) is the row's, of which the option is a part.
    <div
      data-palette-index={index}
      data-highlighted={active || undefined}
      onMouseMove={onHover}
      onClick={onActivate}
      className={cn(
        "group flex min-h-10 cursor-default items-center gap-3 rounded-lg px-3 text-[0.9375rem] text-foreground",
        active && "bg-fill-selected",
      )}
    >
      <div role="option" aria-selected={active} className="flex min-w-0 flex-1 items-center gap-3 self-stretch shadow-none">
        <span className="relative flex size-5 shrink-0 items-center justify-center text-secondary">
          <ItemIcon item={item} />
          {item.kind === "session" && (item.needsYou || unread) && (
            <span
              aria-hidden="true"
              className={cn("absolute -top-0.5 -right-0.5 size-2 rounded-full ring-2 ring-floating", item.needsYou ? "bg-info-solid" : "bg-accent-solid")}
            />
          )}
        </span>
        {/* Names that begin alike are told apart by their end: a phone gives them a second line */}
        <span className="min-w-0 flex-1 truncate max-sm:line-clamp-2 max-sm:whitespace-normal max-sm:wrap-anywhere max-sm:py-1" title={item.title}>{item.title}</span>
        {item.kind === "session" && item.workstream !== undefined && (
          <span className="max-w-40 shrink-0 truncate text-label-sm text-tertiary" data-testid="search-palette-session-workstream">{item.workstream}</span>
        )}
        {item.kind === "session" && item.meta.isArchived && (
          <span className="shrink-0 text-label-sm text-tertiary">{t("sidebar.archived")}</span>
        )}
        {item.kind === "scheduled" && !item.automation.enabled && (
          // A Once task is off after its time: it ran, nobody paused it
          <span className="shrink-0 text-label-sm text-tertiary">{t(item.automation.runAt && item.automation.lastExecutedAt ? "projectSchedules.ran" : "searchPalette.paused")}</span>
        )}
        {item.kind === "artifact" && (
          <span className="flex shrink-0 items-center gap-1.5 text-label-sm text-tertiary" data-testid="search-palette-artifact-meta">
            <span>{t(`artifacts.type.${item.artifact.type}`, { defaultValue: item.artifact.type })}</span>
            {item.projectName && <><span aria-hidden="true">·</span><span className="max-w-40 truncate">{item.projectName}</span></>}
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{t("searchPalette.updated", { when: formatShortAge(item.ts) })}</span>
          </span>
        )}
      </div>
      <span className={cn("flex shrink-0 items-center gap-1 text-secondary", !(active || menuOpen) && "invisible")}>
        {item.kind === "session" && (
          <DropdownMenu modal={true} open={menuOpen} onOpenChange={onMenuOpenChange}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                tabIndex={-1}
                // Mouse-only shortcut, hidden from assistive tech: a listbox may hold only options.
                // Alt+Enter opens the same menu for the active result from the keyboard.
                aria-hidden="true"
                onClick={(e) => e.stopPropagation()}
                aria-label={t("session.actionsFor", { title: item.title })}
                className="flex size-7 items-center justify-center rounded-md hover:bg-fill-pressed hover:text-foreground"
              >
                <MoreHorizontal className="size-4" />
              </button>
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end" minWidth="min-w-52" className="z-floating-menu" onClick={(e) => e.stopPropagation()}>
              <DropdownMenuProvider subContent={SearchPaletteSubContent}>
                <HistorySessionMenu
                  item={item.meta}
                  sessionStatuses={sessionActions.sessionStatuses}
                  labels={sessionActions.labels}
                  onLabelsChange={sessionActions.onLabelsChange ? (ls) => sessionActions.onLabelsChange!(item.meta.id, ls) : undefined}
                  projects={sessionActions.projects}
                  onSetProjectId={sessionActions.onSetProjectId ? (pid) => sessionActions.onSetProjectId!(item.meta.id, pid) : undefined}
                  onRename={() => sessionActions.onRename(item.meta.id, item.title)}
                  onFlag={() => sessionActions.onFlag(item.meta.id)}
                  onUnflag={() => sessionActions.onUnflag(item.meta.id)}
                  onArchive={() => sessionActions.onArchive(item.meta.id)}
                  onUnarchive={() => sessionActions.onUnarchive(item.meta.id)}
                  onMarkRead={() => sessionActions.onMarkRead(item.meta.id)}
                  onMarkUnread={() => sessionActions.onMarkUnread(item.meta.id)}
                  onSessionStatusChange={(s) => sessionActions.onSessionStatusChange(item.meta.id, s)}
                  onOpenInNewWindow={() => sessionActions.onOpenInNewWindow(item.meta.id)}
                  onDelete={() => sessionActions.onDelete(item.meta.id)}
                />
              </DropdownMenuProvider>
            </StyledDropdownMenuContent>
          </DropdownMenu>
        )}
        <CornerDownLeft className="size-4" aria-hidden="true" />
      </span>
    </div>
  )
}

function ItemIcon({ item }: { item: PaletteItem }) {
  switch (item.kind) {
    case "session":
      return item.meta.codingMode ? <CodeXml className="size-[18px]" /> : <MessageCircle className="size-[18px]" />
    case "project":
      return <ProjectIcon icon={item.project.config.icon} color={item.project.config.color} fallbackColor={null} className="size-[18px]" />
    case "page":
      return <PanelsTopLeft className="size-[18px]" />
    case "artifact": {
      const Icon = artifactTypeIcon(item.artifact.type)
      return <Icon className="size-[18px]" />
    }
    case "scheduled":
      return <Clock className="size-[18px]" />
    case "action":
      return item.searchInside ? <TextSearch className="size-[18px]" /> : <MessageCirclePlus className="size-[18px]" />
  }
}
