/**
 * AGT-5: a person's chat history in Ask the agent: the list grouped by day, each chat's mark, its menu, the Rename
 * dialog and the agent drawer's tabs. The model is `history.ts`; the store (`store.ts`) reads and changes the chats.
 *
 * - **The list** (`ChatHistoryList`): **New chat**, **Show archived**, then the groups (Pinned, Today, Yesterday, then
 *   one per earlier day in the person's time zone), each chat a button that opens it with its mark and, archived, the
 *   word "Archived"; **Show more** reads the next page. Each chat has its menu beside it.
 * - **The menu** (`ChatMenu`): a button "Actions for <title>" opens Rename…, Pin or Unpin, Archive or Unarchive, and
 *   Download (as Markdown). The arrow keys, Home and End move in it, Enter or Space chooses, Escape or Tab closes it and
 *   the focus goes back to its button. It lies over what is below it (fixed to the window), so a list that scrolls
 *   never cuts it off. `extraItems` lets a later story add its own (AGT-6's Share).
 * - **The marks** (`ChatMarkDot`): one dot per chat, the most pressing first: working (an answer is being written),
 *   needs your input, unread; each with its words for screen readers and as its tooltip.
 * - **Rename** (`RenameChatDialog`): one line, 1 to 200 characters (emoji count as one), saved with Enter.
 * - **The drawer's tabs** (`ChatTabs`): the chats opened in the drawer, at most 8, each with its mark and a × that
 *   closes the tab only (the chat and its answer go on).
 */
import { serverNow } from '../../../server-clock'
import { LoadingStatus } from '../../../shell/LoadingState'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AGENT_CHAT_LIMITS, type AgentChat } from '@nexgile/platform-client'
import { ChevronDown, History, MessageSquare, Plus, Zap } from 'lucide-react'
import { formatDate, formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { useKeptRoom } from '../../components/kept-room'
import { inLetters, textScale } from '../../components/text-scale'
import type { AgentProblem } from '../model'
import { chatGroups, chatMark, chatRows, type ChatGroup, type ChatMark } from './history'

export type ChatAction = 'rename' | 'pin' | 'unpin' | 'archive' | 'unarchive' | 'download'

/** A menu item a later story adds (AGT-6's Share): its words and what it does. */
export interface ChatMenuItem {
  key: string
  label: string
  run(): void
}

const MARK_WORDS: Record<ChatMark, string> = {
  working: 'specs.agent.chat.marks.working',
  needsInput: 'specs.agent.chat.needsInput',
  unread: 'specs.agent.chat.marks.unread',
}

const MARK_DOT: Record<ChatMark, string> = {
  // a ring, so that it differs from the unread dot without its motion too
  working: 'border-2 border-accent motion-safe:animate-pulse',
  needsInput: 'bg-info-mark',
  unread: 'bg-accent',
}

/** The chat's one mark: a dot with its words for screen readers (and as its tooltip). */
export function ChatMarkDot({ chat }: { chat: Pick<AgentChat, 'streaming' | 'needsInput' | 'unread'> }) {
  const { t } = useTranslation()
  const mark = chatMark(chat)
  if (!mark) return null
  // GRN-2's attribute stays the needs-input mark's
  const attr = mark === 'needsInput' ? { 'data-chat-needs-input': '' } : mark === 'working' ? { 'data-chat-working': '' } : { 'data-chat-unread': '' }
  return (
    <span className="flex shrink-0 items-center" title={t(MARK_WORDS[mark])} data-chat-mark={mark} {...attr}>
      <span aria-hidden="true" className={`size-2 rounded-full ${MARK_DOT[mark]}`} />
      <span className="sr-only">{t(MARK_WORDS[mark])}</span>
    </span>
  )
}

/** The menu's items for a chat, in order. */
export function chatMenuActions(chat: Pick<AgentChat, 'pinnedAt' | 'archivedAt'>, canDownload: boolean): ChatAction[] {
  const out: ChatAction[] = ['rename']
  out.push(chat.pinnedAt ? 'unpin' : 'pin')
  out.push(chat.archivedAt ? 'unarchive' : 'archive')
  if (canDownload) out.push('download')
  return out
}

const ACTION_WORDS: Record<ChatAction, string> = {
  rename: 'specs.agent.chat.menu.rename',
  pin: 'specs.agent.chat.menu.pin',
  unpin: 'specs.agent.chat.menu.unpin',
  archive: 'specs.agent.chat.menu.archive',
  unarchive: 'specs.agent.chat.menu.unarchive',
  download: 'specs.agent.chat.menu.download',
}

/** At letters of 16 pixels. */
const MENU_WIDTH = 192

export interface ChatMenuProps {
  chat: AgentChat
  canDownload: boolean
  onAction(chat: AgentChat, action: ChatAction): void
  extraItems?: readonly ChatMenuItem[]
  /** Where the button stands: a row of the list, or the open chat's header. */
  place: 'row' | 'header'
}

/** The chat's menu: Rename…, Pin, Archive, Download (see the module's comment). */
export function ChatMenu({ chat, canDownload, onAction, extraItems = [], place }: ChatMenuProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<{ top: number; left: number; up: boolean; button: { top: number; left: number } } | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLUListElement>(null)
  const menuId = useId()
  const title = chat.title || t('specs.agent.chat.untitled')
  const actions = chatMenuActions(chat, canDownload)
  const items: Array<{ key: string; label: string; run(): void }> = [
    ...actions.map((a) => ({ key: a, label: t(ACTION_WORDS[a]), run: () => onAction(chat, a) })),
    ...extraItems,
  ]

  const close = useCallback((focusButton: boolean) => {
    setOpen(null)
    if (focusButton) button.current?.focus()
  }, [])

  const show = (focus: 'first' | 'last') => {
    const at = button.current?.getBoundingClientRect()
    if (!at) return
    const letters = textScale()
    const [height, width] = [(items.length * 36 + 8) * letters, MENU_WIDTH * letters]
    const up = at.bottom + height > window.innerHeight && at.top > height
    const left = Math.max(8, Math.min(at.right - width, window.innerWidth - width - 8))
    setOpen({ top: up ? at.top - 4 : at.bottom + 4, left, up, button: { top: at.top, left: at.left } })
    focusWhenOpen.current = focus
  }
  const focusWhenOpen = useRef<'first' | 'last'>('first')

  useLayoutEffect(() => {
    if (!open) return
    const list = menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    const target = focusWhenOpen.current === 'last' ? list?.[list.length - 1] : list?.[0]
    target?.focus()
  }, [open])

  // a press outside closes it, and a scroll or a resize that moves its button (it stands where the button was). One
  // from before it opened may be told after it, in WebKit some frames later: the button is still in its place then
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && (menu.current?.contains(e.target) || button.current?.contains(e.target))) return
      close(false)
    }
    const onMove = (e: Event) => {
      if (e.target instanceof Node && menu.current?.contains(e.target)) return
      const now = button.current?.getBoundingClientRect()
      if (now && now.top === open.button.top && now.left === open.button.left) return
      close(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('scroll', onMove, true)
    window.addEventListener('resize', onMove)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('scroll', onMove, true)
      window.removeEventListener('resize', onMove)
    }
  }, [open, close])

  const onButtonKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      show(e.key === 'ArrowUp' ? 'last' : 'first')
    }
  }

  const onMenuKey = (e: ReactKeyboardEvent<HTMLUListElement>) => {
    const list = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])
    const at = list.findIndex((el) => el === document.activeElement)
    const go = (i: number) => list[(i + list.length) % list.length]?.focus()
    if (e.key === 'ArrowDown') go(at + 1)
    else if (e.key === 'ArrowUp') go(at - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(list.length - 1)
    else if (e.key === 'Escape') {
      // the drawer's own Escape (it closes the drawer) waits for the menu's
      e.stopPropagation()
      close(true)
    } else if (e.key === 'Tab') {
      close(false)
      return
    } else return
    e.preventDefault()
  }

  const choose = (run: () => void) => {
    // the focus goes back to the button first, so that a dialog the item opens gives it back there
    close(true)
    run()
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={t('specs.agent.chat.menu.label', { title })}
        aria-haspopup="menu"
        aria-expanded={open !== null}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? close(false) : show('first'))}
        onKeyDown={onButtonKey}
        className={`inline-flex shrink-0 items-center justify-center rounded text-foreground/70 hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${place === 'row' ? 'h-7 w-7' : 'h-7 w-8 border border-border'}`}
        data-chat-menu-button={chat.id}
      >
        <span aria-hidden="true" className="text-label leading-none">
          ⋯
        </span>
      </button>
      {open && (
        <ul
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={t('specs.agent.chat.menu.label', { title })}
          onKeyDown={onMenuKey}
          style={{ position: 'fixed', top: open.top, left: open.left, width: inLetters(MENU_WIDTH), transform: open.up ? 'translateY(-100%)' : undefined }}
          className="z-dropdown flex flex-col rounded-md border border-border bg-background p-1 text-label-sm shadow-elev-2"
          data-chat-menu={chat.id}
        >
          {items.map((item) => (
            <li key={item.key} role="none">
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => choose(item.run)}
                className="flex h-8 w-full items-center rounded px-2 text-left hover:bg-foreground/[0.06] focus:bg-foreground/[0.08] focus:outline-none"
                data-chat-menu-item={item.key}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/** A title the person typed: its problem, or null when it can be saved (the platform makes it one line). */
export function titleProblem(title: string): 'empty' | 'tooLong' | null {
  const line = title.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()
  if (line === '') return 'empty'
  if ([...line].length > AGENT_CHAT_LIMITS.titleChars) return 'tooLong'
  return null
}

export interface RenameChatDialogProps {
  chat: AgentChat
  locale: string
  /** Saves the title; a refusal's sentence stays in the dialog. */
  onSave(title: string): Promise<AgentProblem | null>
  onClose(): void
}

/** Rename: one line, 1 to 200 characters; Enter saves, Escape cancels. */
export function RenameChatDialog({ chat, locale, onSave, onClose }: RenameChatDialogProps) {
  const { t } = useTranslation()
  const [title, setTitle] = useState(chat.title)
  const [busy, setBusy] = useState(false)
  const [touched, setTouched] = useState(false)
  const [problem, setProblem] = useState<AgentProblem | null>(null)
  const running = useRef(false)
  const inputId = useId()
  const hintId = useId()
  const fault = titleProblem(title)
  const count = [...title.trim()].length
  const shown = touched && fault ? (fault === 'empty' ? t('specs.agent.chat.history.titleEmpty') : t('specs.agent.chat.history.titleTooLong', { max: formatNumber(AGENT_CHAT_LIMITS.titleChars, { locale }) })) : null

  async function save() {
    setTouched(true)
    if (running.current || fault) return
    if (title.trim() === chat.title) {
      onClose()
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    const refused = await onSave(title)
    running.current = false
    if (refused) {
      setProblem(refused)
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="rename-chat"
      title={t('specs.agent.chat.history.renameTitle')}
      busy={busy}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>
            {t('specs.agent.chat.history.cancel')}
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-rename-chat-save="">
            {busy ? t('specs.agent.chat.history.saving') : t('specs.agent.chat.history.save')}
          </PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={inputId} className="text-label-sm font-medium">
          {t('specs.agent.chat.history.titleLabel')}
        </label>
        <input
          id={inputId}
          type="text"
          value={title}
          autoFocus
          onChange={(e) => {
            setTitle(e.target.value)
            setProblem(null)
          }}
          onBlur={() => setTouched(true)}
          aria-invalid={shown ? true : undefined}
          aria-describedby={hintId}
          className="h-9 rounded-md border border-border bg-background px-2 text-label focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          data-rename-chat-input=""
        />
        <p id={hintId} className={`text-label-sm ${shown ? 'text-destructive' : 'text-foreground/65'}`} aria-live="polite" data-rename-chat-hint="">
          {shown ?? t('specs.agent.chat.history.titleHint', { count: formatNumber(count, { locale }), max: formatNumber(AGENT_CHAT_LIMITS.titleChars, { locale }) })}
        </p>
        {problem && (
          <p className="text-label-sm text-destructive" role="alert" data-rename-chat-problem={problem.key}>
            {t(problem.key, problem.values)}
          </p>
        )}
      </div>
    </SettingsDialog>
  )
}

/** A group's heading: Pinned, Today, Yesterday, or the day in the person's language. */
function groupHeading(group: ChatGroup, t: (key: string) => string, locale: string): string {
  if (group.key === 'pinned') return t('specs.agent.chat.history.pinned')
  if (group.key === 'today') return t('specs.agent.chat.history.today')
  if (group.key === 'yesterday') return t('specs.agent.chat.history.yesterday')
  const [y, m, d] = group.day.split('-').map(Number)
  return formatDate(new Date(Date.UTC(y!, m! - 1, d!)), { locale, timeZone: 'UTC' })
}

export interface ChatHistoryListProps {
  chats: AgentChat[] | undefined
  /** The chats could not be read; `onReadAgain` reads them again. */
  failed?: boolean
  onReadAgain?(): void
  open: string | null
  locale: string
  showArchived: boolean
  nextCursor: string | null
  loadingMore: boolean
  canDownload: boolean
  onOpen(id: string | null): void
  onShowArchived?(on: boolean): void
  onLoadMore?(): void
  onAction?(chat: AgentChat, action: ChatAction): void
  extraItems?(chat: AgentChat): readonly ChatMenuItem[]
  tall?: boolean
  /** The project, for the room that the list takes while it is read. */
  place?: { orgSlug: string; projectKey: string } | null
  /** Now, for the groups (tests). */
  now?: Date
  timeZone?: string
}

/** The person's chats, grouped (see the module's comment). */
export function ChatHistoryList(props: ChatHistoryListProps) {
  const { t } = useTranslation()
  const { chats, open } = props
  const sidebar = props.tall
  const [expanded, setExpanded] = useState(true)
  /** The rows of automations that the person opened. */
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set())
  const listId = useId()
  const archivedId = useId()
  const groupId = useId()
  const shown = chats?.filter((c) => props.showArchived || c.archivedAt === null)
  // above the chat, it would push the chat down when it comes
  const box = useRef<HTMLElement>(null)
  useKeptRoom(box, props.place && !sidebar && expanded ? `chats:${props.place.orgSlug}/${props.place.projectKey}` : null, shown === undefined)
  const archiveToggle = props.onShowArchived && (
    <label htmlFor={archivedId} className="flex min-h-6 cursor-pointer items-center gap-1.5 text-label-sm text-foreground/80">
      <input id={archivedId} type="checkbox" checked={props.showArchived} onChange={event => props.onShowArchived?.(event.target.checked)} className="size-4 accent-[var(--color-accent)]" data-chat-show-archived="" />
      {t('specs.agent.chat.history.showArchived')}
    </label>
  )
  const groups = shown ? chatGroups(shown, { now: props.now ?? new Date(serverNow()), ...(props.timeZone ? { timeZone: props.timeZone } : {}) }) : []
  const chatItem = (c: AgentChat) => (
    <li key={c.id} className="flex min-w-0 items-center gap-0.5" data-chat-row={c.id}>
      <button
        type="button"
        onClick={() => props.onOpen(c.id)}
        aria-current={c.id === open ? 'true' : undefined}
        title={c.title || undefined}
        className={`flex min-h-9 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1 text-start text-label-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${c.id === open ? 'bg-accent-tint font-medium text-accent' : 'hover:bg-fill-hover'} ${c.unread ? 'font-semibold' : ''}`}
        data-chat-item={c.id}
      >
        <ChatMarkDot chat={c} />
        <MessageSquare aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 truncate" dir="auto">{c.title || t('specs.agent.chat.untitled')}</span>
        {c.archivedAt && (
          <span className="shrink-0 rounded border border-border px-1 text-label-sm text-foreground/65" data-chat-archived="">
            {t('specs.agent.chat.history.archived')}
          </span>
        )}
      </button>
      {props.onAction && <ChatMenu chat={c} canDownload={props.canDownload} onAction={props.onAction} extraItems={props.extraItems?.(c) ?? []} place="row" />}
    </li>
  )
  return (
    <nav ref={box} aria-label={t('specs.agent.chat.chats')} className={sidebar ? 'flex min-w-0 flex-col gap-3 p-3 sm:p-4' : 'flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-2.5'} data-chat-list="">
      <div className={sidebar ? 'flex flex-col gap-2.5 border-b border-border pb-3' : 'flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border pb-2.5'}>
        <div className={sidebar ? 'flex flex-wrap items-center justify-between gap-2' : 'contents'}>
          {sidebar && <h3 className="text-label font-semibold">{t('specs.agent.chat.chats')}</h3>}
          {!sidebar && (
            <button type="button" aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(value => !value)}
              className="inline-flex min-h-8 items-center gap-2 rounded-md text-label-sm font-semibold hover:text-accent focus-visible:ring-2 focus-visible:ring-accent"
              data-chat-history-toggle="">
              <History aria-hidden className="size-4 text-accent" />
              {t('specs.agent.chat.chats')}
              <ChevronDown aria-hidden className={`size-3.5 text-muted-foreground ${expanded ? '' : '-rotate-90'}`} />
            </button>
          )}
          <SecondaryButton className="min-h-9 gap-1.5 !px-2.5 text-label-sm" onClick={() => props.onOpen(null)} aria-pressed={open === null} data-chat-new="">
            <Plus aria-hidden="true" className="size-4 shrink-0 text-accent" />
            {t('specs.agent.chat.newChat')}
          </SecondaryButton>
        </div>
        {sidebar && archiveToggle}
      </div>
      <div id={listId} className={sidebar ? 'contents' : 'flex min-w-0 flex-col gap-2'} hidden={!sidebar && !expanded}>
        {/* above the chats it stands at one side, beside "No chats yet" at the other: so it comes with them */}
        {!sidebar && shown !== undefined && archiveToggle}
        {shown === undefined ? (
          <LoadingStatus>{t('specs.agent.chat.loading')}</LoadingStatus>
        ) : shown.length === 0 && props.failed ? (
          <div className="flex flex-wrap items-center gap-2 text-label-sm" data-chat-list-failed="">
            <span>{t('specs.agent.chat.chatsFailed')}</span>
            {props.onReadAgain && <SecondaryButton onClick={props.onReadAgain}>{t('specs.project.retry')}</SecondaryButton>}
          </div>
        ) : shown.length === 0 ? (
          <p className="text-label-sm text-foreground/65" data-chat-none="">
            {!sidebar && <MessageSquare aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
            {/* the chat on the screen may be none of this list: an archived one, one of a colleague, or one about another document */}
            {t(open !== null ? 'specs.agent.chat.noOthers' : sidebar ? 'specs.agent.chat.noChats' : 'specs.agent.drawer.empty')}
          </p>
        ) : (
          <div className={`flex flex-col gap-1.5 overflow-y-auto ${props.tall ? 'max-h-56 md:max-h-[60vh]' : 'max-h-56'}`} data-chat-groups="">
            {groups.map((g, gi) => (
              <section key={`${g.key}:${g.day}`} aria-labelledby={`${groupId}-${gi}`} data-chat-group={g.key} data-chat-group-day={g.day}>
                <h3 id={`${groupId}-${gi}`} className="px-1.5 pb-1 text-caption font-medium text-muted-foreground">
                  {groupHeading(g, t, props.locale)}
                </h3>
                <ul className="flex flex-col">
                  {chatRows(g).map((row) => {
                    if ('chat' in row) return chatItem(row.chat)
                    const key = `${g.key}:${g.day}:${row.automation}`
                    // the open chat stays in sight
                    const shows = openRows.has(key) || row.chats.some((c) => c.id === open)
                    const marks = { streaming: row.chats.some((c) => c.streaming), needsInput: row.chats.some((c) => c.needsInput), unread: row.chats.some((c) => c.unread) }
                    return (
                      <li key={row.key} className="flex min-w-0 flex-col" data-chat-automation={row.automation}>
                        <button
                          type="button"
                          aria-expanded={shows}
                          onClick={() => setOpenRows((was) => (was.has(key) ? new Set([...was].filter((k) => k !== key)) : new Set([...was, key])))}
                          className={`flex min-h-9 min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-start text-label-sm hover:bg-fill-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${marks.unread ? 'font-semibold' : ''}`}
                        >
                          <ChatMarkDot chat={marks} />
                          <Zap aria-hidden="true" className="size-4 shrink-0" />
                          <span className="min-w-0 truncate" dir="auto">{row.name}</span>
                          <span className="shrink-0 font-normal text-muted-foreground">{t('specs.agent.chat.history.runs', { count: row.chats.length })}</span>
                          <ChevronDown aria-hidden="true" className={`ms-auto size-3.5 shrink-0 text-muted-foreground ${shows ? '' : '-rotate-90'}`} />
                        </button>
                        {shows && <ul className="ms-3 flex flex-col border-s border-border ps-1">{row.chats.map(chatItem)}</ul>}
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
            {props.nextCursor && props.onLoadMore && (
              <SecondaryButton className="h-7 self-start px-2 text-label-sm" disabled={props.loadingMore} onClick={props.onLoadMore} data-chat-more="">
                {props.loadingMore ? t('specs.agent.chat.loading') : t('specs.agent.chat.history.more')}
              </SecondaryButton>
            )}
          </div>
        )}
      </div>
    </nav>
  )
}

export interface ChatTabsProps {
  tabs: readonly AgentChat[]
  open: string | null
  onOpen(id: string): void
  onClose(id: string): void
}

/** The drawer's tabs: the chats opened there, each with its mark and ×. */
export function ChatTabs({ tabs, open, onOpen, onClose }: ChatTabsProps): ReactNode {
  const { t } = useTranslation()
  if (tabs.length === 0) return null
  return (
    <nav aria-label={t('specs.agent.chat.tabs.label')} className="-mx-1 overflow-x-auto px-1 pb-1" data-chat-tabs="">
      <ul className="flex min-w-0 gap-1">
        {tabs.map((c) => {
          const title = c.title || t('specs.agent.chat.untitled')
          const current = c.id === open
          return (
            <li key={c.id} className={`flex min-w-0 max-w-[11rem] shrink-0 items-center rounded-md border text-label-sm ${current ? 'border-accent bg-accent/10' : 'border-border'}`} data-chat-tab={c.id}>
              <button
                type="button"
                onClick={() => onOpen(c.id)}
                aria-current={current ? 'true' : undefined}
                title={title}
                className="flex min-w-0 flex-1 items-center gap-1 py-0.5 pl-2 pr-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                data-chat-tab-open=""
              >
                <ChatMarkDot chat={c} />
                <span className="min-w-0 truncate" dir="auto">{title}</span>
              </button>
              <button
                type="button"
                onClick={() => onClose(c.id)}
                aria-label={t('specs.agent.chat.tabs.close', { title })}
                className="mr-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-foreground/70 hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                data-chat-tab-close=""
              >
                <span aria-hidden="true">×</span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
