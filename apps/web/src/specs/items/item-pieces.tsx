/**
 * Pieces of a work item that its page of before (`WorkItemView`) and the new screens (`ItemScreen`, WRK-2) share: the state and its
 * reason for Blocked, a text that is edited in its place, what was not stored, and the links.
 */
import { useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalUrl, externalUrlHost, type WorkItemComment, type WorkItemDetail, type WorkItemEvent, type WorkItemLink, type WorkItemStatus, type WorkItemStatusList } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { hostNameKey } from '../../shell/git-host-name'
import { CommentMarkdown } from '../comments/markdown'
import { SPECS_AREA, SPECS_LABEL } from '../components/specs-styles'
import { DiagramArea } from '../design-docs/DiagramArea'
import { pasteLines, pasteMarkdown } from '../markdown-paste'
import { pullRequestSource } from '../prs/model'
import type { WorkItemProblem } from './errors'
import { useKept } from './item-memory'
import { ItemLink } from './ItemLink'
import { historyWords, setInJira, shownEvents, SOURCE_KEYS, sourceWords, type ItemChange } from './model'
import { statusChange, statusChoices, statusLabel, statusValue, type StatusChoice } from './statuses'

/** A field once what was sent from it is stored: empty, unless somebody has typed on in it meanwhile. */
export const emptied = (sent: string) => (now: string) => (now === sent ? '' : now)

export function StatusBadge({ status, name = null }: { status: WorkItemStatus; name?: string | null }) {
  const { t } = useTranslation()
  return (
    <span className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-label-sm" data-item-status={status}>
      <span {...nameProps(statusLabel(t, { status, statusName: name }), 40)} />
    </span>
  )
}

export function ItemRef({ orgSlug, projectKey, item }: { orgSlug: string; projectKey: string; item: { key: string; title: string; status: WorkItemStatus; statusName?: string | null } }) {
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
      <ItemLink orgSlug={orgSlug} projectKey={projectKey} itemKey={item.key} className="font-mono text-label-sm underline-offset-2 hover:underline" data-item-ref={item.key}>{item.key}</ItemLink>
      <span className="min-w-0 break-words text-label-sm" {...nameProps(item.title, 120)} />
      <StatusBadge status={item.status} name={item.statusName ?? null} />
    </span>
  )
}

export interface ProblemNoticeProps {
  problem?: WorkItemProblem | null
  onRetry(): void
  onReloadAndApply(): void
  /** Gives up what was not stored; without it there is nothing to give up. */
  onDiscard?: (() => void) | undefined
  onCancel(children: boolean): void
  /** What was not stored, in words. */
  children?: ReactNode
}

/** Why the last change was not stored, and what can be done about it. */
export function ProblemNotice(props: ProblemNoticeProps) {
  const { t } = useTranslation()
  const { problem } = props
  if (!problem) return null
  return (
    // it stays in sight on this long page: what was refused can be far below
    <div className="sticky top-2 z-20 flex flex-col gap-2 rounded-md border border-border bg-background p-2 shadow-minimal" data-item-problem={problem.conflict ? 'conflict' : 'failed'}>
      {/* open sub-tasks are a question with a button for it, not a failure */}
      <Notice {...(problem.children?.length ? { tone: 'info' as const } : {})}>
        {problem.conflict || problem.children?.length ? t(problem.key, problem.values) : `${t('specs.workItems.errors.notSaved')} ${t(problem.key, problem.values)}`}
      </Notice>
      {props.children}
      <div className="flex flex-wrap gap-2">
        {problem.conflict
          ? <PrimaryButton onClick={props.onReloadAndApply} data-item-reload-apply="">{t('specs.workItems.page.reloadAndApply')}</PrimaryButton>
          : problem.children && problem.children.length > 0
            ? <PrimaryButton onClick={() => props.onCancel(true)} data-item-cancel-children="">{t('specs.workItems.page.cancelWithChildren')}</PrimaryButton>
            : <SecondaryButton onClick={props.onRetry} data-item-retry="">{t('specs.workItems.page.retry')}</SecondaryButton>}
        {props.onDiscard && <SecondaryButton onClick={props.onDiscard} data-item-discard="">{t('specs.workItems.page.discard')}</SecondaryButton>}
      </div>
    </div>
  )
}

/** WI-4: the state of an item and the reason that Blocked asks for first. Both parts of an item that need it share it through its memory. */
export interface StateChoice {
  options: StatusChoice[]
  value: string
  /** A ticket sets the state: only those of the same kind can be chosen. */
  isInJira: boolean
  /** The reason is asked for. `status`: the Blocked state of the project's own that was picked (null: the first, or the built-in one). */
  blocking: { status: string | null; reason: string } | null
  setBlocking(next: { status: string | null; reason: string } | null): void
  choose(value: string): void
  submitReason(event: FormEvent): void
}

export function useStateChoice(item: WorkItemDetail, statuses: WorkItemStatusList | null | undefined, onChange: (change: ItemChange) => void): StateChoice {
  const { t } = useTranslation()
  const [blocking, setBlocking] = useKept<StateChoice['blocking']>('blocked', null)
  const isInJira = setInJira(item, 'status')
  const options = useMemo(() => statusChoices(statuses, t, { canceled: false }).filter((c) => !isInJira || c.category === item.status), [item.status, statuses, isInJira, t])
  const value = statusValue(item, options)
  return {
    options,
    value: blocking ? (blocking.status ?? options.find((c) => c.category === 'blocked')?.value ?? 'blocked') : value,
    isInJira,
    blocking,
    setBlocking,
    choose(next) {
      const choice = options.find((c) => c.value === next)
      if (!choice || next === value) return
      if (choice.category === 'blocked' && item.status !== 'blocked') return setBlocking({ status: choice.id, reason: item.blockedReason ?? '' })
      setBlocking(null)
      onChange(statusChange(choice).change)
    },
    submitReason(event) {
      event.preventDefault()
      const why = blocking?.reason.trim()
      if (!why) return
      onChange({ ...(blocking?.status ? { statusId: blocking.status } : { status: 'blocked' as const }), blockedReason: why })
      setBlocking(null)
    },
  }
}

export function BlockedForm({ state: { blocking, setBlocking, submitReason }, saving, className = '' }: { state: StateChoice; saving: boolean; className?: string }) {
  const { t } = useTranslation()
  const id = useId()
  if (!blocking) return null
  return (
    <form onSubmit={submitReason} className={`flex flex-col gap-2 rounded-lg bg-sunken p-4 ${className}`} data-item-blocked-form="">
      <label htmlFor={id} className={SPECS_LABEL}>{t('specs.workItems.page.blockedReason')}</label>
      <textarea id={id} className={`${SPECS_AREA} min-h-20`} value={blocking.reason} onChange={event => setBlocking({ ...blocking, reason: event.target.value })} required />
      <div className="flex gap-2">
        <PrimaryButton type="submit" disabled={!blocking.reason.trim() || saving}>{t('specs.workItems.page.setBlocked')}</PrimaryButton>
        <SecondaryButton onClick={() => setBlocking(null)}>{t('specs.workItems.page.discard')}</SecondaryButton>
      </div>
    </form>
  )
}

export function BlockedReason({ item, className = '' }: { item: Pick<WorkItemDetail, 'status' | 'blockedReason' | 'blockedBy'>; className?: string }) {
  const { t } = useTranslation()
  if (item.status !== 'blocked' || !item.blockedReason) return null
  return (
    <div className={`rounded-lg bg-sunken px-4 py-3 text-label-sm ${className}`} data-item-blocked-reason="">
      <p className="font-medium">
        {t('specs.workItems.page.blockedBecause')}
        {item.blockedBy && item.blockedBy.source !== 'person' && <span className="ml-2 rounded bg-accent/10 px-1" data-item-blocked-source={item.blockedBy.source}>{t(SOURCE_KEYS[item.blockedBy.source])}</span>}
      </p>
      <p className="whitespace-pre-line break-words">{item.blockedReason}</p>
    </div>
  )
}

/** A text that is being edited. */
interface TextEdit {
  draft: string
  /** The text that this edit began with, and its version. */
  began: string
  version: number
}
const isWritten = (edit: TextEdit | null) => edit !== null && edit.draft !== edit.began

export interface EditedText {
  /** Its name in the item's memory, and the start of its ids. */
  id: string
  title: string
  value: string
  version: number
  saving: boolean
  onSave(next: string, version: number, saved: () => void): void
  /** A list: each line is one. */
  lines?: boolean
}

/** Whether a text of the item is being edited, and the way into and out of it. The edit is kept with the item (`item-memory.ts`). */
export function useTextEdit({ id, value, version }: Pick<EditedText, 'id' | 'value' | 'version'>) {
  // The version of a save is the one that the person's words began from (`useTextVersion` says why). It is kept with them.
  const [edit, setEdit] = useKept<TextEdit | null>(id, null, isWritten)
  const isAsBefore = edit?.began === value
  useEffect(() => {
    if (isAsBefore) setEdit(now => now && { ...now, version })
  }, [isAsBefore, version, setEdit])
  return { edit, isAsBefore, setEdit, open: () => setEdit({ draft: value, began: value, version }) }
}

/**
 * The form of a text. It stays open until its words are stored: a text that is refused, or that somebody else changed meanwhile,
 * is not lost, and the other person's words stand above it.
 */
export function TextForm({ text: { id, title, value, version, saving, onSave, lines = false }, now: { edit, isAsBefore, setEdit } }: { text: EditedText; now: ReturnType<typeof useTextEdit> }) {
  const { t } = useTranslation()
  if (!edit) return null
  const write = (draft: string) => setEdit(now => now && { ...now, draft })
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        // what is typed after this press is not stored by it
        const { draft } = edit
        onSave(draft, isAsBefore ? version : edit.version, () => setEdit(now => now && (now.draft === draft ? null : { ...now, began: draft })))
      }}
    >
      {!isAsBefore && (
        <div className="flex flex-col gap-1 rounded-md border border-border bg-foreground/[0.03] p-2 text-label-sm" role="status" data-item-section-now="">
          <p className="font-medium">{t('specs.workItems.page.sectionChanged')}</p>
          {value.trim() === '' ? <p className="text-foreground/70">{t('specs.workItems.page.empty')}</p> : <CommentMarkdown body={value} mentionLabel={name => name} />}
        </div>
      )}
      <label htmlFor={`${id}-input`} className="sr-only">{title}</label>
      {lines ? (
        <>
          <textarea id={`${id}-input`} className={`${SPECS_AREA} min-h-32 font-mono`} value={edit.draft} onChange={event => write(event.target.value)} onPaste={pasteLines} />
          <p className="text-label-sm text-foreground/70">{t('specs.workItems.page.acceptanceHint')}</p>
        </>
      ) : <DiagramArea id={`${id}-input`} className={`${SPECS_AREA} min-h-32 font-mono`} value={edit.draft} onText={write} onPaste={pasteMarkdown} />}
      <div className="flex gap-2">
        <PrimaryButton type="submit" disabled={saving}>{t('specs.workItems.page.save')}</PrimaryButton>
        <SecondaryButton onClick={() => setEdit(null)}>{t('specs.workItems.page.discard')}</SecondaryButton>
      </div>
    </form>
  )
}

/** A linked cloud thread (pull requests are `PullRequestList`'s): since when. The way to it is in the panel of its run. */
export function ThreadRow({ link, now, locale, className }: { className: string; link: Extract<WorkItemLink, { kind: 'thread' }>; now: number; locale: string }) {
  const { t } = useTranslation()
  return (
    <li className={`flex flex-wrap items-center gap-2 text-label-sm ${className}`} data-item-link="thread">
      <span>{t('specs.workItems.page.thread')}</span>
      <time dateTime={link.createdAt} className="text-foreground/70">{relativeTime(link.createdAt, now, locale) ?? ''}</time>
    </li>
  )
}

/** WI-7: an address outside Nexgile that is about to be linked. An address that is refused says why from the first try on. */
export function useWebLink(onAdd: (url: string, title: string | null, done: () => void) => void) {
  const [url, setUrl] = useKept('link', '')
  const [title, setTitle] = useKept('linkTitle', '')
  const [isTried, setTried] = useState(false)
  const isFine = ExternalUrl.safeParse(url.trim()).success
  return {
    url,
    setUrl,
    title,
    setTitle,
    isRefused: isTried && !isFine && url.trim() !== '',
    /** `added`: it is stored. */
    submit(event: FormEvent, added?: () => void) {
      event.preventDefault()
      setTried(!isFine)
      if (!isFine) return
      onAdd(url.trim(), title.trim() || null, () => {
        setUrl(emptied(url))
        setTitle(emptied(title))
        added?.()
      })
    },
  }
}

/**
 * WI-7: a linked address outside Nexgile, shown with its title (or the address) and its host, opened in a new tab
 * without the page as its referrer. An address the server would not have taken is shown as text, never as a link.
 */
export function ExternalRow({ link, canUnlink, busy, onUnlink, className }: { className: string; link: Extract<WorkItemLink, { kind: 'external' }>; canUnlink: boolean; busy: boolean; onUnlink(): void }) {
  const { t } = useTranslation()
  const host = externalUrlHost(link.ref.url)
  const name = link.ref.title ?? link.ref.url
  return (
    <li className={`flex flex-wrap items-center gap-2 text-label-sm ${className}`} data-item-link="external">
      <span>{t('specs.workItems.page.externalLink')}</span>
      {host ? (
        <a href={link.ref.url} target="_blank" rel="noopener noreferrer nofollow" className="min-w-0 line-clamp-2 break-all underline underline-offset-2" data-item-link-url="">{name}</a>
      ) : (
        <span className="min-w-0 break-all">{name}</span>
      )}
      {host && <span className="text-foreground/70" data-item-link-host="">{host}</span>}
      {canUnlink && (
        <SecondaryButton className="ms-auto !px-3 text-label-sm" onClick={onUnlink} disabled={busy} aria-label={t('specs.workItems.page.unlinkExternal', { name })} data-item-link-unlink="">
          {t('specs.prs.unlink')}
        </SecondaryButton>
      )}
    </li>
  )
}

interface TalkProps {
  /** The name of a member; null for somebody who is not of the project any more. */
  person(userId: string): string | null
  now: number
  locale: string
}

export function CommentList({ comments, person, now, locale }: TalkProps & { comments: readonly WorkItemComment[] }) {
  const { t } = useTranslation()
  return (
    <>
      {comments.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.workItems.page.noComments')}</p>}
      <ol className="flex flex-col gap-3 empty:hidden">
        {comments.map((c) => {
          const commentSource = sourceWords(c)
          return (
            <li key={c.id} className="flex flex-col gap-1.5 rounded-lg bg-sunken px-4 py-3" data-item-comment={c.id}>
              <p className="flex flex-wrap items-center gap-2 text-label-sm text-foreground/70">
                <span className="font-medium text-foreground" {...nameProps(c.authorName ?? (c.authorUserId ? person(c.authorUserId) : null) ?? t('specs.workItems.formerMember'))} />
                {c.source !== 'person' && <span className="rounded bg-accent/10 px-1" data-item-comment-source={c.source}>{t(commentSource.key, commentSource.values)}</span>}
                <time dateTime={c.createdAt}>{relativeTime(c.createdAt, now, locale) ?? ''}</time>
              </p>
              <CommentMarkdown body={c.body} mentionLabel={name => name} />
            </li>
          )
        })}
      </ol>
    </>
  )
}

export function HistoryList({ events, person, now, locale }: TalkProps & { events: readonly WorkItemEvent[] }) {
  const { t } = useTranslation()
  return (
    <ol className="divide-y divide-border border-t border-border text-label-sm empty:hidden">
      {shownEvents(events).map(event => {
        const words = historyWords(event, t, person)
        const pr = pullRequestSource(event)
        const source = sourceWords(event)
        const who = event.actorUserId ? event.actorName ?? person(event.actorUserId) ?? t('specs.workItems.formerMember') : pr ? t('specs.prs.historySource', { host: t(hostNameKey(pr.host)), pr: pr.pr }) : t(source.key, source.values)
        return (
          <li key={event.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-2.5" data-item-event={event.field} data-item-event-source={event.source}>
            <span className="font-medium" {...nameProps(who)} />
            {event.actorUserId && event.source !== 'person' && <span className="rounded bg-accent/10 px-1" data-item-event-via={event.source}>{t(source.key, source.values)}</span>}
            <span className="min-w-0 break-words">{t(words.key, words.values)}</span>
            <time dateTime={event.at} className="ms-auto text-foreground/70">{relativeTime(event.at, now, locale) ?? ''}</time>
          </li>
        )
      })}
    </ol>
  )
}
