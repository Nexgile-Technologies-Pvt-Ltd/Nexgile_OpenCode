/**
 * PRQ-10 (#2324): a large change as a stack of pull requests, each standing on the one before: in the chat once its card was started, and in the Threads
 * panel. The rows follow the threads' records, so a card shows its stack as it is now. **Merge stack from below** merges each pull request when it is
 * ready, and only a person presses it.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, GitMerge, Layers, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Info_Badge, type BadgeColor } from '@/components/info/Info_Badge'
import { Button } from '@/components/ui/button'
import { useRightsCheck, useRoleAllows } from '@/host'
import { cn } from '@/lib/utils'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { PlanCard } from '@nexgile/shared/threads/cards'
import { requestNumber } from '@nexgile/shared/threads/pull-requests'
import { isMerging, mergeableParts, stackRows, type StackAction, type StackHold, type StackNews, type StackPartState, type StackPlaceRow, type StackRow } from '@nexgile/shared/threads/stacks'
import type { ProjectChatEntry, ProjectThreadsState, ThreadRecord } from '@nexgile/shared/threads/types'
import { threadStateLabelKey, threadStateLabelValues } from '@nexgile/shared/threads/waits'
import { TextWithCode } from './TextWithCode'
import { cleanError } from './thread-pr-action'

const PILLS: Record<StackPartState, { key: string; color: BadgeColor }> = {
  merged: { key: 'threads.pr.badge.merged', color: 'success' },
  closed: { key: 'threads.pr.badge.closed', color: 'muted' },
  empty: { key: 'threads.stack.state.empty', color: 'muted' },
  elsewhere: { key: 'threads.stack.state.elsewhere', color: 'warning' },
  conflict: { key: 'threads.stack.state.conflict', color: 'warning' },
  not_open: { key: 'threads.stack.state.notOpen', color: 'default' },
  failing: { key: 'threads.pr.badge.checksFailing', color: 'destructive' },
  changes: { key: 'threads.pr.badge.changesRequested', color: 'warning' },
  draft: { key: 'threads.pr.badge.draft', color: 'muted' },
  below_closed: { key: 'threads.stack.state.belowClosed', color: 'warning' },
  waits: { key: 'threads.stack.state.waits', color: 'warning' },
  moving: { key: 'threads.stack.state.moving', color: 'default' },
  running: { key: 'threads.pr.badge.checksRunning', color: 'default' },
  review: { key: 'threads.stack.state.review', color: 'default' },
  ready: { key: 'threads.stack.state.ready', color: 'success' },
}

/** What a part is and waits for, in two words. One without a pull request says what its thread does. */
function useStateText(): (row: StackRow) => string {
  const { t } = useTranslation()
  return (row) => {
    if (row.state === 'not_open' && row.threadState !== 'finished') return t(threadStateLabelKey(row.thread), threadStateLabelValues(row.thread))
    if (row.state === 'waits' && !row.waitsFor) return t('threads.stack.state.waitsBelow')
    if (row.state === 'below_closed' && !row.waitsFor) return t('threads.stack.state.belowClosedToo')
    return t(PILLS[row.state].key, { part: row.waitsFor })
  }
}

/** A part as its host names it, `#221`, or by its title while it has no pull request. */
const nameOf = ({ pr, title }: Pick<ThreadRecord, 'pr' | 'title'>): string => (pr ? requestNumber(pr.url, pr.number) : `“${title}”`)

/** What a person does with a stack, one thing at a time; and whether their own roles, this engine and this organisation let them. */
export function useStackAction(workspaceId: string, projectSlug: string, isOffered: boolean | undefined) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<StackAction | null>(null)
  const allows = useRightsCheck()
  // whoever only looks at the workspace has none of it either
  const mayHere = useRoleAllows('threads:stackAction')
  const isHere = !!isOffered && mayHere && window.electronAPI.isChannelAvailable(RPC_CHANNELS.threads.STACK_ACTION)
  const may = (action: StackAction, threadId: string): boolean => isHere && allows('threads:stackAction', [undefined, undefined, threadId, action])
  const run = async (action: StackAction, threadId: string): Promise<void> => {
    if (busy) return
    setBusy(action)
    try {
      await window.electronAPI.threads.stackAction(workspaceId, projectSlug, threadId, action)
    } catch (err) {
      toast.error(t('threads.stack.actionFailed'), { description: cleanError(err) })
    } finally {
      setBusy(null)
    }
  }
  return { busy, may, run }
}

type Actions = ReturnType<typeof useStackAction>

/** The part below was closed: a person says whether its change comes along. Nothing for whoever may not. */
function StackWays({ thread, actions }: { thread: ThreadRecord; actions: Actions }) {
  const { t } = useTranslation()
  if (!actions.may('take_along', thread.id)) return null
  return (
    <div className="flex flex-wrap gap-1.5 pt-1" data-testid="stack-ways">
      <Button size="sm" variant="secondary" disabled={actions.busy !== null} title={t('threads.stack.takeAlongHint')} onClick={() => { void actions.run('take_along', thread.id) }}>{t('threads.stack.takeAlong')}</Button>
      <Button size="sm" variant="secondary" disabled={actions.busy !== null} title={t('threads.stack.goWithoutHint')} onClick={() => { void actions.run('go_without', thread.id) }}>{t('threads.stack.goWithout')}</Button>
    </div>
  )
}

/** What stands in the way of a part, under its name. */
function RowNote({ row }: { row: StackRow }) {
  const { t } = useTranslation()
  const { stack } = row.thread
  const text = row.state === 'conflict' && stack?.conflict?.files.length ? t('threads.stack.note.conflict', { files: stack.conflict.files.join(', ') })
    : row.state === 'elsewhere' ? t('threads.stack.note.elsewhere', { branch: stack?.elsewhere ?? '' })
      : row.state === 'below_closed' ? t('threads.stack.note.belowClosed')
        : row.state === 'empty' ? t('threads.stack.note.empty')
          : stack?.problem && row.state !== 'merged' && row.state !== 'closed' ? t('threads.stack.note.problem', { reason: stack.problem }) : ''
  return text ? <div className="break-words text-label-sm text-secondary" data-testid="stack-row-note"><TextWithCode text={text} /></div> : null
}

const isPast = ({ state }: StackRow): boolean => state === 'merged' || state === 'closed' || state === 'empty'

export function StackSizeText({ size }: { size?: { added: number; removed: number } }) {
  const { t } = useTranslation()
  if (!size) return null
  return (
    <span className="tabular-nums">
      <span aria-hidden="true">{`+${size.added} −${size.removed}`}</span>
      <span className="sr-only">{t('threads.stack.size', size)}</span>
    </span>
  )
}

export const PartNumber = ({ place, isNext }: { place: number; isNext?: boolean }) => (
  <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full text-label-sm tabular-nums', isNext ? 'bg-accent/15 font-medium text-accent' : 'bg-fill-hover text-secondary')}>{place}</span>
)

function StackRowView({ row, isNext, actions, onOpen }: { row: StackRow; isNext: boolean; actions: Actions; onOpen: (threadId: string) => void }) {
  const { t } = useTranslation()
  const stateText = useStateText()
  const { thread } = row
  return (
    <li className="flex items-start gap-2.5 py-2" data-testid="stack-row" data-thread-id={thread.id} data-stack-state={row.state} data-stack-place={row.place}>
      <PartNumber place={row.place} isNext={isNext} />
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-0.5">
          <button type="button" className="min-w-0 flex-1 basis-32 break-words text-left font-medium hover:underline" onClick={() => onOpen(thread.id)} title={t('threads.card.open')}>{thread.title}</button>
          <Info_Badge color={PILLS[row.state].color}>{stateText(row)}</Info_Badge>
        </div>
        <div className="flex flex-wrap gap-x-1.5 text-label-sm text-tertiary">
          <span>{thread.pr ? requestNumber(thread.pr.url, thread.pr.number) : t('threads.stack.noRequest')}</span>
          {row.size && <span aria-hidden="true">·</span>}
          <StackSizeText size={row.size} />
        </div>
        <RowNote row={row} />
        {row.state === 'below_closed' && <StackWays thread={thread} actions={actions} />}
      </div>
    </li>
  )
}

export function StackHeading({ title }: { title: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-separator pb-1.5">
      <span className="min-w-0 font-semibold text-foreground">{title}</span>
      <span className="text-label-sm text-tertiary">{t('threads.stack.each')}</span>
    </div>
  )
}

const byIds = new WeakMap<readonly ThreadRecord[], ReadonlyMap<string, ThreadRecord>>()
/** The threads of one state by their id, made once for all cards and rows; a state is never changed, each read brings another. */
export function threadsById(threads: readonly ThreadRecord[]): ReadonlyMap<string, ThreadRecord> {
  const known = byIds.get(threads)
  if (known) return known
  const made = new Map(threads.map(thread => [thread.id, thread]))
  byIds.set(threads, made)
  return made
}

/** A stack that stands: its parts from below, what each waits for, and what a person can do with it. */
export function StackView({ parts, state, workspaceId, projectSlug, onOpen, onChange, children }: {
  parts: readonly ThreadRecord[]
  state: Pick<ProjectThreadsState, 'threads' | 'stacks' | 'runningElsewhere'>
  workspaceId: string
  projectSlug: string
  onOpen: (threadId: string) => void
  /** **Change the plan**: the coordinator is asked in the chat; absent where there is no box to write into. */
  onChange?: () => void
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  const actions = useStackAction(workspaceId, projectSlug, state.stacks && !state.runningElsewhere)
  const top = parts.at(-1)
  if (!top) return null
  const rows = stackRows(parts, threadsById(state.threads))
  const next = rows.find(row => !isPast(row))
  const title = t('threads.stack.title', { count: parts.length })
  const merging = isMerging(parts)
  const mayMerge = !merging && mergeableParts(parts).length > 0 && actions.may('merge', top.id)
  const mayStop = merging && actions.may('stop_merging', top.id)
  return (
    <div data-testid="stack" data-stack-merging={merging || undefined}>
      <StackHeading title={title} />
      <ol className="divide-y divide-separator" aria-label={title}>
        {rows.map(row => <StackRowView key={row.thread.id} row={row} isNext={row === next} actions={actions} onOpen={onOpen} />)}
      </ol>
      {children}
      {merging && next && <div className="py-1 text-label-sm text-secondary" role="status" data-testid="stack-merging">{t('threads.stack.merging')}</div>}
      {(mayMerge || mayStop || (onChange && next)) && (
        <div className="flex flex-wrap gap-2 pt-1">
          {mayMerge && (
            <Button size="sm" disabled={actions.busy !== null} title={t('threads.stack.mergeHint')} onClick={() => { void actions.run('merge', top.id) }} data-testid="stack-merge">
              {actions.busy === 'merge' && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
              {t('threads.stack.merge')}
            </Button>
          )}
          {mayStop && <Button size="sm" variant="secondary" disabled={actions.busy !== null} onClick={() => { void actions.run('stop_merging', top.id) }} data-testid="stack-stop-merging">{t('threads.stack.stopMerging')}</Button>}
          {onChange && next && <Button size="sm" variant="secondary" onClick={onChange} data-testid="stack-change">{t('threads.stack.change')}</Button>}
        </div>
      )}
    </div>
  )
}

/** The large branch that the parts of a card were made from. */
export function StackSource({ card }: { card: PlanCard }) {
  const { t } = useTranslation()
  const source = card.stack?.source
  if (!source) return null
  return <div className="text-label-sm text-secondary" data-testid="stack-source"><TextWithCode text={t('threads.stack.source', { branch: source.branch, count: source.files, added: source.size.added, removed: source.size.removed })} /></div>
}

/** PRQ-10: a stack's card in the chat after it was started. */
export function StackStartedCard({ card, parts, ...view }: Omit<React.ComponentProps<typeof StackView>, 'children'> & { card: PlanCard }) {
  const { t } = useTranslation()
  return (
    <li className="rounded-xl border border-subtle bg-background px-3.5 py-3 text-label shadow-elev-0" data-chat-kind="stack-card" data-testid="stack-card" data-entry-id={card.id}>
      {parts.length > 0 ? <StackView parts={parts} {...view}><StackSource card={card} /></StackView> : <div className="text-label-sm text-tertiary">{t('threads.stack.gone')}</div>}
    </li>
  )
}

/** "Part 2 of 3 · Waits for 1" on a thread's row. */
export function StackPlaceLine({ row }: { row?: StackPlaceRow }) {
  const { t } = useTranslation()
  const stateText = useStateText()
  if (!row) return null
  return (
    <div className="flex min-w-0 items-center gap-1 text-label-sm text-tertiary" data-testid="thread-stack-place" data-stack-state={row.state}>
      <Layers className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{t('threads.stack.place', { part: row.place, count: row.of })}{row.state === 'not_open' ? '' : ` · ${stateText(row)}`}</span>
    </div>
  )
}

/** On a pull request's card: which part it is, with the others to open, and why it is not merged yet. */
export function StackLine({ thread, parts, hold, onOpen }: { thread: ThreadRecord; parts?: readonly ThreadRecord[]; hold?: StackHold; onOpen: (threadId: string) => void }) {
  const { t } = useTranslation()
  if (!parts) return null
  const held = hold && (hold.why === 'below' ? t('threads.stack.hold.below', { below: nameOf(hold.below) })
    : hold.why === 'moving' ? t('threads.stack.hold.moving') : hold.why === 'conflict' ? t('threads.stack.hold.conflict') : t('threads.stack.hold.elsewhere', { branch: hold.branch }))
  return (
    <div className="space-y-0.5 text-label-sm text-secondary" data-testid="pr-card-stack">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <span>{t('threads.stack.placeBefore', { part: parts.findIndex(part => part.id === thread.id) + 1, count: parts.length })}</span>
        {parts.map((part, i) => (
          <React.Fragment key={part.id}>
            {i > 0 && <span aria-hidden="true">→</span>}
            {part.id === thread.id
              ? <span className="font-medium text-foreground" aria-current="true">{nameOf(part)}</span>
              : <button type="button" className="max-w-full truncate text-left underline-offset-2 hover:underline" title={part.title} onClick={() => onOpen(part.id)}>{nameOf(part)}</button>}
          </React.Fragment>
        ))}
      </div>
      {held && <div data-testid="pr-card-stack-hold"><TextWithCode text={held} /></div>}
    </div>
  )
}

const WARNS: ReadonlySet<StackNews['what']> = new Set(['conflict', 'closed_below', 'elsewhere'])

/** What happened to a stack, in the chat. */
export function StackNewsLine({ entry, news, thread, actions: { workspaceId, projectSlug, isOffered } }: {
  entry: Extract<ProjectChatEntry, { kind: 'event' }>
  news: StackNews
  thread?: ThreadRecord
  actions: { workspaceId: string; projectSlug: string; isOffered?: boolean }
}) {
  const { t } = useTranslation()
  const actions = useStackAction(workspaceId, projectSlug, isOffered)
  const values = {
    request: news.request ?? (thread ? nameOf(thread) : t('threads.stack.news.aPart')),
    below: news.below ?? t('threads.stack.news.thePartBelow'),
    onto: news.onto ?? thread?.branch ?? '',
    files: news.files?.join(', ') || t('threads.stack.news.someFiles'),
    count: news.count ?? 1,
  }
  const text = (): string => {
    switch (news.what) {
      case 'moved': return news.how === 'merge' ? t('threads.stack.news.movedMerge', values) : news.how === 'rebase' ? t('threads.stack.news.movedRebase', values) : t('threads.stack.news.movedSquash', values)
      case 'updated': return t('threads.stack.news.updated', values)
      case 'conflict': return news.onto ? t('threads.stack.news.conflictMoving', values) : t('threads.stack.news.conflict', values)
      case 'closed_below': return t('threads.stack.news.closedBelow', values)
      case 'empty': return t('threads.stack.news.empty', values)
      case 'elsewhere': return t('threads.stack.news.elsewhere', values)
      case 'reopened': return t('threads.stack.news.reopened', values)
      case 'let_go': return news.how === 'without' ? t('threads.stack.news.without', values) : t('threads.stack.news.along', values)
      case 'merging': return t('threads.stack.news.merging', values)
      case 'merge_stopped': return t('threads.stack.news.mergeStopped')
    }
  }
  // The question stands in the line as long as it is open
  const isOpen = news.what === 'closed_below' && !!thread && thread.pr?.state !== 'merged' && !thread.stack?.landed && !thread.stack?.moving && !thread.resolvedAt
  return (
    <li className="ml-4 flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="stack-news" data-thread-id={entry.threadId} data-stack-news={news.what}>
      {WARNS.has(news.what) ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" /> : <GitMerge className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
      <div className="min-w-0 break-words">
        <TextWithCode text={text()} />
        {isOpen && <StackWays thread={thread} actions={actions} />}
      </div>
    </li>
  )
}
