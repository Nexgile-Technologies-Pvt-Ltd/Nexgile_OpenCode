/**
 * The agent drawer (AGT-1 steps 3 and 4): the project's agent beside every page of a project, the spec editor
 * included. It shows the person's chats of the project, the chat open and its answer (`AskAgent`), and a chip naming
 * what the agent reads first: the page's target (`useAgentContext`: a work item, a feedback item, a theme, a document
 * with the passage selected) or the list page. The × on the chip sends the next questions without it.
 *
 * - Opened by the **Agent** button of `ProjectFrame`'s header, by **Ask the agent** in the editor (its toolbar and its
 *   side panel's tab) and by Alt+J (⌥J), which also puts the focus in the question box. Escape or the close button
 *   closes it and gives the focus back to where it was. Closing it never stops an answer: the chat's store keeps
 *   reading it, and the drawer shows it again when it opens.
 * - At 1280 px and wider it stands beside the page, which narrows; from 768 px it lies over the page's right side; below
 *   768 px it is a full-screen sheet. Its width (320 to 720 px, by dragging its edge or with the arrow keys on it) and
 *   whether it is open are kept per browser.
 * - PGE-1: on a document's page it lies in the panel of that page (`s.seat`): without its header and its
 *   own edge, because the panel has a tab and an edge for it.
 * - Not on the project's own Agent page, which shows the same chats in full.
 * - AGT-3.2: above the question box, the skills of the page's categories (a work item's, a requirements document's…).
 * - AGT-6: the chat's Share on work item offers the work item the page shows.
 * - AGT-5: above the list, the chats opened in the drawer as tabs (at most 8, kept per person and project in this
 *   browser), each with its mark; × closes the tab only, and the tab beside it opens. A tab whose chat was deleted or
 *   archived goes once the whole list is known.
 * - SHL-6: the chat itself (`AskAgent`) is code of its own, which comes a moment after the page (`on-demand.tsx`). The drawer stands and has
 *   its width from the start, so nothing moves when the chat arrives.
 * - GRN-1.3: under its title, the progress strip of the project's Get started run while it is under way (`GetStarted.tsx`).
 */
import { SpecsIcon } from '../../components/SpecsIcon'
import { inLetters, roomInWindow, textScale } from '../../components/text-scale'
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, Focus, X } from 'lucide-react'
import './agent-drawer.css'
import { isMac } from '@/lib/platform'
import { platform } from '../../../shell/platform'
import { shownText } from '../../editor/shown-text'
import { useSetFlag } from '../../../shell/flags'
import { useKnownSession } from '../../../shell/session'
import type { AgentChat } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { OnItsWay, partCode, useFetchedAhead, useOnDemand } from '../../components/on-demand'
import { useAgentWorks, WorkingAgentIcon } from './AgentWorks'
import { ChatTabs } from './ChatHistory'
import { pageSlot } from './page-slot'
import { hasFingers } from './fingers'
import { DrawerGetStartedStrip } from './GetStarted'
import { chatTabsKey, chatThatGoesOn, closeChatTab, openChatTab, readChatTabs, writeChatTabs } from './history'
import {
  agentDrawerSnapshot,
  agentPageLeft,
  agentShortcutLabel,
  agentWentBack,
  chipOf,
  closeAgentDrawer,
  DRAWER_BESIDE_MIN_PX,
  DRAWER_WIDTH,
  isAgentShortcut,
  openAgentDrawer,
  questionContext,
  removeAgentChip,
  restoreAgentChip,
  safeStorage,
  setAgentDrawerWidth,
  useAgentDrawer,
  type AgentProject,
  type AgentTarget,
} from './drawer-state'
import { draftToAskAgain } from './model'
import { offersStarters } from './SpecStarters'
import { chatStoreFor, type ChatClient, type ChatStore } from './store'
import { keepSetupInSight } from './setup-in-sight'
import { contextSkillCategories } from './skill-menu'
import type { SkillCategoryName } from '@nexgile/platform-client'

/** The chat, fetched a moment after the page, or when the drawer opens. */
export const askAgentCode = partCode(() => import('./AskAgentPanel'))

/** The drawer's element id (the Agent button's `aria-controls`). */
export const AGENT_DRAWER_ID = 'spec-agent-drawer'
/** Where the drawer stands when no page gives it a place: under the header, whose height is 3.75rem and a line from `md` on (shell-header.css). */
const STANDING = 'fixed inset-0 z-panel flex min-w-0 flex-col bg-background text-foreground md:inset-auto md:bottom-0 md:right-0 md:top-[calc(3.75rem+1px)] md:w-[var(--agent-drawer-w)] md:max-w-[calc(100vw-2rem)] md:border-l md:border-border md:shadow-elev-2 xl:sticky xl:top-0 xl:h-[calc(100dvh-3.75rem-1px)] xl:max-w-none xl:shrink-0 xl:self-start xl:shadow-none'
/** How far one arrow key press moves the drawer's edge. */
const WIDTH_STEP = 16
/** The last focus request the drawer answered (it outlives a drawer that closed). */
let handledFocus = 0
/** AGT-6: the last new-chat request the drawer answered. */
let handledNewChat = 0

/**
 * Alt+J anywhere in a project (the editor included, before it sees the key): opens the drawer and focuses its question
 * box; with the focus already in the drawer, closes it.
 */
export function useAgentShortcut(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isAgentShortcut(event) || event.repeat) return
      const s = agentDrawerSnapshot()
      if (!s.project) return
      event.preventDefault()
      event.stopPropagation()
      const inside = document.activeElement instanceof Element && document.activeElement.closest('[data-agent-drawer]') !== null
      if (s.open && inside) closeAgentDrawer()
      else openAgentDrawer()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [])
}

/** SHL-6: Back and Forward of the browser lead to another page, which the drawer of a phone would cover. */
function useLeavesWithPage(): void {
  useEffect(() => {
    window.addEventListener('popstate', agentWentBack)
    return () => window.removeEventListener('popstate', agentWentBack)
  }, [])
}

/** The area's drawer: shown while a project's page is open and the person opened it. */
export function AgentDrawerHost({ client = platform }: { client?: ChatClient }) {
  const s = useAgentDrawer()
  useAgentShortcut()
  useLeavesWithPage()
  useFetchedAhead(askAgentCode, s.project !== null)
  if (!s.project || !s.open) return null
  return (
    <>
      {/* folded it is only hidden: what was typed in it stays */}
      <AgentDrawer key={`${s.project.orgId}:${s.project.projectId}`} project={s.project} client={client} />
      {s.folded && s.seat === null && <FoldedDrawer project={s.project} />}
    </>
  )
}

/** UIK-2: the drawer's edge while a side sheet has its room. On a phone the sheet is the whole page and the edge is not there. */
function FoldedDrawer({ project }: { project: AgentProject }) {
  const { t } = useTranslation()
  const works = useAgentWorks(project)
  const hint = t('specs.agent.drawer.buttonHint', { keys: agentShortcutLabel(isMac) })
  const words = works ? t('specs.agent.chat.helpers.worksHint', { hint }) : hint
  return (
    <button
      type="button"
      onClick={(e) => openAgentDrawer({ from: e.currentTarget })}
      aria-label={words}
      title={words}
      aria-expanded={false}
      className="hidden w-10 shrink-0 justify-center border-l border-border bg-raised pt-3 text-accent hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent md:flex"
      data-agent-drawer-edge=""
      data-print-hide=""
    >
      <span className="sticky top-3 flex h-5">{works ? <WorkingAgentIcon className="size-5" /> : <Bot aria-hidden="true" className="size-5" />}</span>
    </button>
  )
}

function ContextChip({ chip, removed }: { chip: AgentTarget | null; removed: AgentTarget | null }) {
  const { t } = useTranslation()
  if (!chip) {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-label-sm text-foreground/70" data-agent-chip-none="">
        <span>{t('specs.agent.drawer.noContext')}</span>
        {removed && (
          <button type="button" onClick={restoreAgentChip} className="min-w-0 break-words text-left text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-agent-chip-restore="">
            {t('specs.agent.drawer.restoreChip', { label: removed.label })}
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-1" data-agent-chip={chip.context.kind}>
      <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-accent/20 bg-accent-tint py-1.5 ps-3 pe-1.5 text-label-sm">
        <Focus aria-hidden className="size-4 shrink-0 text-accent" />
        <span className="shrink-0 text-secondary">{t('specs.agent.drawer.about')}</span>
        <span className="min-w-0 flex-1 truncate font-medium text-accent" title={chip.label} data-agent-chip-label="">
          {chip.label}
        </span>
        <button
          type="button"
          onClick={removeAgentChip}
          aria-label={t('specs.agent.drawer.removeChip', { label: chip.label })}
          className="ml-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-foreground/70 hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          data-agent-chip-remove=""
        >
          <X aria-hidden className="size-3.5" />
        </button>
      </div>
      {chip.quote && (
        <p className="min-w-0 break-words pl-2 text-label-sm text-foreground/80">
          <span className="text-foreground/65">{t('specs.agent.drawer.selected')} </span>
          <span className="italic" data-agent-chip-quote="">
            “{shownText(chip.quote, t)}”
          </span>
        </p>
      )}
      {chip.quoteTooLong && <p className="text-label-sm text-destructive" data-agent-chip-too-long="">{t('specs.agent.drawer.quoteTooLong')}</p>}
    </div>
  )
}

/** The stores whose drawer began once: a chat that the person left is not opened again for them. */
const begun = new WeakSet<ChatStore>()

/**
 * AGT-5: the drawer's tabs: the chats opened there (the open one joins them), kept per person and project in this
 * browser; a tab of a chat no longer in the list (deleted, archived) goes once the whole list is known.
 */
function useDrawerTabs(store: ChatStore, scope: { userId: string | null; orgId: string; projectId: string }) {
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const key = scope.userId ? chatTabsKey({ userId: scope.userId, orgId: scope.orgId, projectId: scope.projectId }) : null
  const [tabs, setTabs] = useState<{ key: string | null; ids: string[] }>(() => ({ key, ids: key ? readChatTabs(safeStorage(), key) : [] }))
  const ids = useMemo(() => (tabs.key === key ? tabs.ids : key ? readChatTabs(safeStorage(), key) : []), [tabs, key])
  const save = useCallback(
    (next: string[]) => {
      setTabs({ key, ids: next })
      if (key) writeChatTabs(safeStorage(), key, next)
    },
    [key],
  )
  const chatId = state.chatId
  useEffect(() => {
    if (chatId && !ids.includes(chatId)) save(openChatTab(ids, chatId))
  }, [chatId, ids, save])
  // whoever comes back while the agent waits for their answer finds its question, and not an empty box beside the page
  const { chats } = state
  const isUntouched = chatId === null && state.draft === '' && state.references.length === 0
  useEffect(() => {
    if (!key || chats === undefined || begun.has(store)) return
    begun.add(store)
    const id = isUntouched ? chatThatGoesOn(chats, ids) : null
    if (id) void store.open(id)
  }, [key, chats, isUntouched, ids, store])
  const byId = new Map<string, AgentChat>((state.chats ?? []).map((c) => [c.id, c]))
  if (state.current) byId.set(state.current.id, state.current)
  const whole = state.chats !== undefined && !state.nextCursor
  const gone = whole ? ids.filter((id) => !byId.has(id) && id !== chatId) : []
  useEffect(() => {
    if (gone.length > 0) save(ids.filter((id) => !gone.includes(id)))
  }, [gone.join(','), ids, save]) // eslint-disable-line react-hooks/exhaustive-deps -- `gone` is read from its ids
  const shown = ids.flatMap((id) => {
    const chat = byId.get(id)
    return chat && (chat.archivedAt === null || id === chatId) ? [chat] : []
  })
  const close = (id: string) => {
    const out = closeChatTab(ids, id)
    save(out.tabs)
    if (id === chatId) void store.open(out.next)
    return out.next
  }
  return { shown, open: chatId, close }
}

/** The drawer's left edge: drag it, or use the arrow keys on it, to change the width. */
function ResizeEdge({ width }: { width: number }) {
  const { t } = useTranslation()
  const drag = useRef<{ x: number; width: number } | null>(null)
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    // Safari would mark the text beside the edge, and carry that text at the next press
    e.preventDefault()
    e.currentTarget.focus({ preventScroll: true })
    drag.current = { x: e.clientX, width }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    // the edge is on the left: moving it left widens the drawer
    setAgentDrawerWidth(drag.current.width + (drag.current.x - e.clientX) / textScale())
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const by = e.key === 'ArrowLeft' ? WIDTH_STEP : e.key === 'ArrowRight' ? -WIDTH_STEP : 0
    if (e.key === 'Home') setAgentDrawerWidth(DRAWER_WIDTH.max)
    else if (e.key === 'End') setAgentDrawerWidth(DRAWER_WIDTH.min)
    else if (by) setAgentDrawerWidth(width + by)
    else return
    e.preventDefault()
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t('specs.agent.drawer.resize')}
      aria-valuemin={DRAWER_WIDTH.min}
      aria-valuemax={DRAWER_WIDTH.max}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      className="absolute inset-y-0 -left-1 z-10 hidden w-2 cursor-col-resize touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent md:block"
      data-agent-drawer-resize=""
    />
  )
}

/** The drawer that stands on its own: its edge, its name and the button that closes it. */
function StandingHeader({ titleId, width }: { titleId: string; width: number }) {
  const { t } = useTranslation()
  return (
    <>
      <ResizeEdge width={width} />
      <header className="flex shrink-0 items-center gap-2.5 border-b border-border bg-raised px-4 py-2.5">
        <SpecsIcon><Bot className="size-5" /></SpecsIcon>
        <h2 id={titleId} tabIndex={-1} className="min-w-0 flex-1 truncate text-label-lg font-semibold tracking-tight outline-none" data-agent-drawer-title="">
          {t('specs.agent.drawer.title')}
        </h2>
        <kbd className="hidden rounded border border-border bg-sunken px-1.5 py-0.5 font-sans text-caption text-muted-foreground sm:inline" aria-hidden="true">
          {agentShortcutLabel(isMac)}
        </kbd>
        <button
          type="button"
          onClick={() => closeAgentDrawer()}
          aria-label={t('specs.agent.drawer.close')}
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          data-agent-drawer-close=""
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </header>
    </>
  )
}

type AskAgentProps = ComponentProps<(typeof import('./AskAgentPanel'))['AskAgent']>

function Chat(props: AskAgentProps) {
  const part = useOnDemand(askAgentCode)
  return part.code ? <part.code.AskAgent {...props} /> : <OnItsWay part={part} rows={5} />
}

function AgentDrawer({ project, client }: { project: AgentProject; client: ChatClient }) {
  const { t } = useTranslation()
  const s = useAgentDrawer()
  // the four starts and the suggested skills of a new chat are longer than the drawer: its box is in sight from the start, as beside a document
  const isInDepth = useSetFlag('specs.full_depth', project.orgId)
  const store = useMemo(() => chatStoreFor(client, { orgId: project.orgId, projectId: project.projectId }), [client, project.orgId, project.projectId])
  // each time it opens, the list is read again (a chat started in another tab, or deleted there); a store made just
  // now is reading it already
  useEffect(() => {
    if (store.snapshot().chats !== undefined) void store.load()
  }, [store])
  const readiness = useMemo(() => ({ client, orgId: project.orgId, orgSlug: project.orgSlug, projectId: project.projectId }), [client, project.orgId, project.orgSlug, project.projectId])
  const place = useMemo(() => ({ orgSlug: project.orgSlug, projectKey: project.projectKey }), [project.orgSlug, project.projectKey])
  // EDT-1.2: a document's link in the Agent changes box opens its Suggestions panel, which the drawer covers where it
  // lies over the page (below 1280 px): there it closes, so the document and its panel show
  const changes = useMemo(
    () => ({
      client,
      orgId: project.orgId,
      projectId: project.projectId,
      onFollow: () => {
        if (typeof window !== 'undefined' && roomInWindow() < DRAWER_BESIDE_MIN_PX) closeAgentDrawer({ restoreFocus: false })
      },
    }),
    [client, project.orgId, project.projectId],
  )
  // AGT-3.2: the skills the page suggests, from what the person looks at (its own, or what its target implies)
  const looking = s.target ?? s.frame
  const categoriesKey = (looking?.skills ?? contextSkillCategories(looking?.context)).join(',')
  const skills = useMemo(
    () => ({ client, orgId: project.orgId, projectId: project.projectId, categories: categoriesKey ? (categoriesKey.split(',') as SkillCategoryName[]) : [] }),
    [client, project.orgId, project.projectId, categoriesKey],
  )
  const aside = useRef<HTMLElement>(null)
  const question = useRef<HTMLTextAreaElement | null>(null)
  /** Somebody opened the drawer to write, and the question box was still on its way: it takes the focus from the title when it comes. */
  const isAwaited = useRef(false)
  // the setup card can take the question box's place while it has the focus (the agent's readiness arrives after the
  // drawer opened): the focus goes to the drawer's title, never to the page's body
  const questionRef = useCallback((node: HTMLTextAreaElement | null) => {
    const was = question.current
    question.current = node
    if (node && isAwaited.current) {
      isAwaited.current = false
      if (document.activeElement?.matches('[data-agent-drawer-title]') || isFocusLost()) node.focus()
    }
    if (node || !was || typeof document === 'undefined' || document.activeElement !== was) return
    queueMicrotask(() => {
      if (!aside.current?.isConnected || !isFocusLost()) return
      aside.current.querySelector<HTMLElement>('[data-agent-drawer-title]')?.focus()
      keepSetupInSight()
    })
  }, [])
  const titleId = useId()
  const chip = chipOf(s)
  const shown = s.target ?? s.frame
  const onCiteHere = shown?.onCiteHere

  // the button and Alt+J ask for the question box (the heading while the setup card stands in its place); a drawer
  // open when the page loads takes no focus. What is hidden cannot take it: the panel around it opens first
  const isHidden = s.folded || s.seat === 'hidden'
  useEffect(() => {
    if (isHidden || s.focusRequest === handledFocus) return
    handledFocus = s.focusRequest
    const box = question.current
    isAwaited.current = !box
    // WLK-1: on a phone a question that waits comes before the box, whose keyboard would cover it
    const asked = hasFingers() ? aside.current?.querySelector<HTMLElement>('[data-course-question]') : null
    if (asked) asked.focus({ preventScroll: true })
    else if (box) box.focus()
    else {
      aside.current?.querySelector<HTMLElement>('[data-agent-drawer-title]')?.focus()
      return keepSetupInSight()
    }
  }, [s.focusRequest, isHidden])

  // AGT-6: Start agent chat on a work item: a new chat (its first question carries the item)
  useEffect(() => {
    if (s.newChatRequest === handledNewChat) return
    handledNewChat = s.newChatRequest
    begun.add(store)
    const question = s.newChatQuestion
    void store.open(null).then(() => question && store.setDraft(draftToAskAgain(question, store.snapshot().draft)))
  }, [s.newChatRequest, s.newChatQuestion, store])

  // Escape inside the drawer closes it (not one in a dialog the drawer opened, which closes the dialog)
  const onKeyDown = useCallback((e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return
    if (!(e.target instanceof Node) || !aside.current?.contains(e.target)) return
    // the keydown comes before the dialog's own cancel event: an open dialog's Escape is the dialog's (AGT-4.3's @ picker)
    if (e.target instanceof Element && e.target.closest('dialog[open]') !== null) return
    e.preventDefault()
    closeAgentDrawer()
  }, [])

  const sendOptions = useCallback(() => ({ context: questionContext(agentDrawerSnapshot()) }), [])
  // AGT-5: the chats opened here, as tabs
  const session = useKnownSession()
  const drawerTabs = useDrawerTabs(store, { userId: session.session?.user.id ?? null, orgId: project.orgId, projectId: project.projectId })
  const tabs = (
    <ChatTabs
      tabs={drawerTabs.shown}
      open={drawerTabs.open}
      onOpen={(id) => void store.open(id)}
      onClose={(id) => {
        const next = drawerTabs.close(id)
        // the × went with its tab: the focus goes to the tab beside it, or to New chat
        queueMicrotask(() => {
          const root = aside.current
          if (!root) return
          const target = (next && root.querySelector<HTMLElement>(`[data-chat-tab="${next}"] [data-chat-tab-open]`)) || root.querySelector<HTMLElement>('[data-chat-new]')
          target?.focus()
        })
      }}
    />
  )
  // AGT-4.3: the @ picker searches the project, and files are attached to its chats; AGT-7: the Model picker's list
  const pick = useMemo(() => ({ client, orgId: project.orgId, projectId: project.projectId }), [client, project.orgId, project.projectId])
  const removed = chip === null && s.removed !== null ? shown : null
  // AGT-6: Share on work item offers the item the page shows
  const itemKey = shown?.itemKey ?? null
  const share = useMemo(() => ({ client, orgId: project.orgId, canShare: project.canShare === true, canAsk: project.canWrite === true, itemKey }), [client, project.orgId, project.canShare, project.canWrite, itemKey])

  return (
    <aside
      ref={aside}
      id={AGENT_DRAWER_ID}
      hidden={isHidden}
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      // a link that the app followed itself has its default prevented; one in a new tab or a download does not
      onClick={e => {
        if (e.defaultPrevented && e.target instanceof Element && e.target.closest('a[href]')) agentPageLeft()
      }}
      style={s.seat === null ? ({ '--agent-drawer-w': inLetters(s.width) } as CSSProperties) : s.seat === 'hidden' ? undefined : s.seat}
      className={`${s.seat === null ? STANDING : 'agent-drawer-seated'} specs-thumb`}
      data-agent-drawer=""
    >
      {s.seat === null
        ? <StandingHeader titleId={titleId} width={s.width} />
        : <h2 id={titleId} tabIndex={-1} className="sr-only" data-agent-drawer-title="">{t('specs.agent.drawer.title')}</h2>}
      {/* GRN-1.3: where the project's Get started run is, while it is under way */}
      {!project.part && <DrawerGetStartedStrip client={client} orgId={project.orgId} projectId={project.projectId} store={store} />}
      <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain bg-sunken/50 p-3.5 [scrollbar-width:thin]" data-agent-drawer-body="">
        {/* DPH-5: a card of the page beside it */}
        <div className="empty:hidden" ref={pageSlot.give} data-agent-page-slot="" />
        <Chat
          store={store}
          place={place}
          readiness={readiness}
          sendOptions={sendOptions}
          chip={<ContextChip chip={chip} removed={removed} />}
          questionRef={questionRef}
          changes={changes}
          pick={pick}
          skills={skills}
          share={share}
          part={project.part === true}
          mayKeep={project.canKeepFiles === true}
          starters={project.canWrite === true && offersStarters(looking?.context)}
          models={pick}
          tabs={tabs}
          layout={s.seat === null && !isInDepth ? 'stack' : 'dock'}
          canDownload={typeof client.download === 'function'}
          {...(onCiteHere ? { onCiteHere } : {})}
        />
      </div>
    </aside>
  )
}

/**
 * The editor's **Ask the agent** tab: the agent is in the drawer now, so choosing the tab opens it (and puts the focus
 * in its question box); the tab says where it went and opens it again after it was closed.
 */
export function AgentDrawerTab() {
  const { t } = useTranslation()
  const { open } = useAgentDrawer()
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    // the person chose the tab (the side panel opens on another one): the focus came from its tab button
    openAgentDrawer()
  }, [])
  return (
    <div className="flex flex-col items-start gap-2 text-label-sm" data-agent-drawer-tab="">
      <p className="text-foreground/80">{t('specs.agent.drawer.tabNote', { keys: agentShortcutLabel(isMac) })}</p>
      {!open && (
        <button
          ref={button}
          type="button"
          onClick={() => openAgentDrawer({ from: button.current })}
          className="rounded-md border border-border px-2.5 py-1 font-medium hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          data-agent-drawer-open=""
        >
          {t('specs.agent.drawer.openButton')}
        </button>
      )}
    </div>
  )
}
