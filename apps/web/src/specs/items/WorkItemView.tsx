/**
 * A work item as data: title, status, assignee, priority, type, labels, phase, dates, parent and children, Waits for and Blocks, the
 * description sections, the linked criteria, links, the discussion and the history (SPC-10 step 7). What reads and saves it is
 * `WorkItemContent`; the unit tests render this with `react-dom/server`.
 *
 * - Every field is a native control with a label, so each can be changed with the keyboard alone. A field saves on
 *   change (selects, dates) or when it is left or Enter is pressed (text); Blocked asks for the reason first.
 * - A change that was not stored stays, with `problem` above the item: a conflict offers "Reload and apply my change again", any
 *   other failure says `specs.workItems.errors.notSaved` with Retry.
 * - The title, requirement ids and parent of an item with a task line are set by its line in `tasks.md`: they show
 *   read-only with a link to the document.
 * - A work item that follows a ticket of Jira (JSY-2, `ticket.tsx`): the fields that Jira sets are read-only, each with
 *   the sentence of the server and a link to the ticket. Of the project's own statuses, those of the same category can be
 *   chosen: which of them an item has is Nexgile's matter.
 * - Descriptions and comments are Markdown drawn as elements by SPC-05's reader (`CommentMarkdown`), never as HTML:
 *   an `img` tag shows as text and a `javascript:` link as its text alone.
 * - External links (WI-7): `https` addresses with an optional title, shown with their host and opened in a new tab;
 *   people who may change the item add and unlink them.
 * - Pull requests (SPC-12): `prs/PullRequestList.tsx`, with Unlink for people who may change the item; a change that a
 *   pull request made names its Git host and the pull request in the history (`GitHub · owner/repo#12`).
 * - **Made from a security finding** (IMP-10), a link above the fields, only for the people who may see that finding:
 *   the API leaves it out for anyone else.
 */
import { useCallback, useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { FileText, GitBranch, History, Link2, ListChecks, ListTree, MessageSquare } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { EXTERNAL_URL_MAX, ExternalUrl, externalUrlHost, type SpecProjectDetail, type WorkItemComment, type WorkItemDetail, type WorkItemEvent, type WorkItemLink, type WorkItemPhase, type WorkItemStatus, type WorkItemStatusList, type WorkItemTicketField } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { hostNameKey } from '../../shell/git-host-name'
import { CommentMarkdown } from '../comments/markdown'
import { ShellLink } from '../components/parts'
import { SPECS_AREA, SPECS_CONTROL, SPECS_FIELD, SPECS_HEADING, SPECS_HEADING_ICON, SPECS_LABEL as label, SPECS_LIST, SPECS_PANEL, SPECS_SECTION } from '../components/specs-styles'
import { pullRequestLinks, pullRequestSource } from '../prs/model'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import { PullRequestList } from '../prs/PullRequestList'
import { securityFindingPath } from '../paths'
import type { WorkItemProblem } from './errors'
import { useKept } from './item-memory'
import { ItemLink } from './ItemLink'
import { DiagramArea } from '../design-docs/DiagramArea'
import { statusChange, statusChoices, statusLabel, statusValue } from './statuses'
import { SetInJira, TicketNotice } from './ticket'
import { TextSave } from '../components/TextSave'
import {
  assigneeWords,
  historyWords,
  shownEvents,
  ITEM_TYPE_KEYS,
  itemRights,
  parseAcceptance,
  parseLabels,
  PRIORITY_KEYS,
  setInJira,
  setInJiraWords,
  SOURCE_KEYS,
  sourceWords,
  taskOwned,
  type ItemChange,
  type ItemRights,
} from './model'

export interface Person {
  userId: string
  displayName: string | null
}

/** A field once what was sent from it is stored: empty, unless somebody has typed on in it meanwhile. */
const emptied = (sent: string) => (now: string) => (now === sent ? '' : now)

export interface WorkItemViewProps {
  orgSlug: string
  project: Pick<SpecProjectDetail, 'key' | 'allowed'>
  item: WorkItemDetail
  events: readonly WorkItemEvent[]
  comments: readonly WorkItemComment[]
  people: readonly Person[]
  /** Who can be given the item (all `people` without it). */
  assignees?: readonly Person[]
  /** The signed-in person (Assign to me). */
  me: string
  now: number
  saving?: boolean
  problem?: WorkItemProblem | null
  /** Where the item's task line is (the `tasks.md` of its spec), when it has one. */
  tasksHref?: string | null
  /** `version` when the change is to a text that was open while the page read itself again. */
  /** `saved` is called once the change is stored, also when that took a Retry or "Reload and apply". */
  onChange(change: ItemChange, version?: number, saved?: () => void): void
  onRetry(): void
  onReloadAndApply(): void
  /** Gives up what was not stored; without it there is nothing to give up. */
  onDiscard?: (() => void) | undefined
  onCancel(children: boolean): void
  onRestore(): void
  /** Asks before the item is deleted for good; without it nothing offers to. */
  onDelete?: () => void
  /** `done` of this and of the next ones: it is stored, so what was typed may go (it stays when it was refused). */
  onAddDependency(key: string, done: () => void): void
  onRemoveDependency(key: string): void
  onAddLink(url: string, done: () => void): void
  /** WI-7: link an `https` address outside Nexgile, with an optional title. */
  onAddExternalLink(url: string, title: string | null, done: () => void): void
  /** Unlink a pull request (SPC-10's link route; its mentions never link it again) or an external address. */
  onUnlink(linkId: string): void
  onComment(body: string, done: () => void): void
  /** JSY-2.2: tries again to send to the ticket what Jira refused. */
  onRetryTicket?: () => void
  /** Whether anything is sent to tickets at all (the switch `specs.tracker_sending`). */
  ticketsSent?: boolean
  /** JSY-2.2: makes a ticket in Jira of an item that has none, shown at the end of the links. */
  makeTicket?: ReactNode
  /** SPC-17: the Attachments section, shown after the links. */
  attachments?: ReactNode
  /** WI-3: the Context section (documents, knowledge files, feedback and themes), shown before the links. */
  context?: ReactNode
  /** SGN-5: the requests to and from other projects, shown after the dependencies. */
  requests?: ReactNode
  /** WI-4: the project's statuses (its own, or the built-in ones while it has none or until they are read). */
  statuses?: WorkItemStatusList | null
  /** SPC-11: the project's phases in their order (none until they are read). */
  phases?: readonly Pick<WorkItemPhase, 'id' | 'name'>[]
}

const field = `${SPECS_FIELD} min-w-0 disabled:opacity-70`
/** A button beside a field, as high as the field. */
const besideField = `${SPECS_CONTROL} shrink-0 text-label-sm`
/** The value of a field that can only be read, on the line of the fields beside it. */
const readValue = 'flex min-h-11 flex-wrap items-center gap-x-2 text-label-sm'
const column = 'flex min-w-0 flex-col gap-4'
const row = 'px-3 py-2.5'

/** One field with its label above it. `wide`: over two columns; `full`: over all of them. */
function Row({ id, name, span, children }: { id: string; name: string; span?: 'wide' | 'full'; children: ReactNode }) {
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${span === 'full' ? 'col-span-full' : span === 'wide' ? '@lg:col-span-2' : ''}`}>
      <label htmlFor={id} className={label}>{name}</label>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

function StatusBadge({ status, name = null }: { status: WorkItemStatus; name?: string | null }) {
  const { t } = useTranslation()
  return (
    <span className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-label-sm" data-item-status={status}>
      <span {...nameProps(statusLabel(t, { status, statusName: name }), 40)} />
    </span>
  )
}

function ItemRef({ orgSlug, projectKey, item }: { orgSlug: string; projectKey: string; item: { key: string; title: string; status: WorkItemStatus; statusName?: string | null } }) {
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
      <ItemLink orgSlug={orgSlug} projectKey={projectKey} itemKey={item.key} className="font-mono text-label-sm underline-offset-2 hover:underline" data-item-ref={item.key}>{item.key}</ItemLink>
      <span className="min-w-0 break-words text-label-sm" {...nameProps(item.title, 120)} />
      <StatusBadge status={item.status} name={item.statusName ?? null} />
    </span>
  )
}

/** A section that is being edited. */
interface SectionEdit {
  draft: string
  /** The text that this edit began with, and its version. */
  began: string
  version: number
}
const isWritten = (edit: SectionEdit | null) => edit !== null && edit.draft !== edit.began

/**
 * One description section: drawn, with Edit for people who may change it. The form stays open until its words are stored:
 * a text that is refused, or that somebody else changed meanwhile, is not lost, and the other person's words stand above it.
 */
function Section({ id, title, value, version, rights, saving, onSave, lines = false, note }: { id: string; title: string; value: string; version: number; rights: ItemRights; saving: boolean; onSave(next: string, version: number, saved: () => void): void; lines?: boolean; note?: ReactNode }) {
  const { t } = useTranslation()
  // The version of a save is the one that the person's words began from (`useTextVersion` says why). It is kept with them.
  const [edit, setEdit] = useKept<SectionEdit | null>(id, null, isWritten)
  const isAsBefore = edit?.began === value
  useEffect(() => {
    if (isAsBefore) setEdit(now => now && { ...now, version })
  }, [isAsBefore, version, setEdit])
  const write = (draft: string) => setEdit(now => now && { ...now, draft })
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-2" data-item-section={id}>
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h3 id={`${id}-heading`} className="text-label font-semibold">{title}</h3>
        {rights.edit && !edit && <SecondaryButton className="!px-3 text-label-sm" onClick={() => setEdit({ draft: value, began: value, version })} aria-label={t('specs.workItems.page.editSection', { section: title })}>{t('specs.workItems.page.edit')}</SecondaryButton>}
      </div>
      {note}
      {edit && rights.edit ? (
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
              <textarea id={`${id}-input`} className={`${SPECS_AREA} min-h-32 font-mono`} value={edit.draft} onChange={event => write(event.target.value)} />
              <p className="text-label-sm text-foreground/70">{t('specs.workItems.page.acceptanceHint')}</p>
            </>
          ) : <DiagramArea id={`${id}-input`} className={`${SPECS_AREA} min-h-32 font-mono`} value={edit.draft} onText={write} />}
          <div className="flex gap-2">
            <PrimaryButton type="submit" disabled={saving}>{t('specs.workItems.page.save')}</PrimaryButton>
            <SecondaryButton onClick={() => setEdit(null)}>{t('specs.workItems.page.discard')}</SecondaryButton>
          </div>
        </form>
      ) : value.trim() === '' ? (
        <p className="text-label-sm text-foreground/70">{t('specs.workItems.page.empty')}</p>
      ) : (
        <CommentMarkdown body={value} mentionLabel={name => name} />
      )}
    </section>
  )
}

/** A linked cloud thread (pull requests are `PullRequestList`'s): since when. The way to it is in the panel of its run. */
function ThreadRow({ link, now, locale }: { link: Extract<WorkItemLink, { kind: 'thread' }>; now: number; locale: string }) {
  const { t } = useTranslation()
  return (
    <li className={`flex flex-wrap items-center gap-2 text-label-sm ${row}`} data-item-link="thread">
      <span>{t('specs.workItems.page.thread')}</span>
      <time dateTime={link.createdAt} className="text-foreground/70">{relativeTime(link.createdAt, now, locale) ?? ''}</time>
    </li>
  )
}

/**
 * WI-7: a linked address outside Nexgile, shown with its title (or the address) and its host, opened in a new tab
 * without the page as its referrer. An address the server would not have taken is shown as text, never as a link.
 */
function ExternalRow({ link, canUnlink, busy, onUnlink }: { link: Extract<WorkItemLink, { kind: 'external' }>; canUnlink: boolean; busy: boolean; onUnlink(): void }) {
  const { t } = useTranslation()
  const host = externalUrlHost(link.ref.url)
  const name = link.ref.title ?? link.ref.url
  return (
    <li className={`flex flex-wrap items-center gap-2 text-label-sm ${row}`} data-item-link="external">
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

/** The item's page as data (unit tests render it with `react-dom/server`). */
export function WorkItemView(props: WorkItemViewProps) {
  const { orgSlug, project, item, events, comments, people, assignees = people, me, now, saving = false, problem = null, tasksHref = null } = props
  const { t, i18n } = useTranslation()
  const uid = useId()
  const rights = itemRights(project.allowed)
  const owned = taskOwned(item)
  const canceled = item.status === 'canceled'
  const edit = rights.edit && !canceled
  /** The reason is asked for. WI-4: `status` is the Blocked status of the project's own that was picked (null: the category's first, or a built-in one). */
  const [blocking, setBlocking] = useKept<{ status: string | null; reason: string } | null>('blocked', null)
  const statusInJira = setInJira(item, 'status')
  const statusOptions = useMemo(() => statusChoices(props.statuses, t, { canceled: false }).filter(c => !statusInJira || c.category === item.status), [item.status, props.statuses, statusInJira, t])
  const [dependency, setDependency] = useKept('dependency', '')
  const [prUrl, setPrUrl] = useKept('pullRequest', '')
  const [linkUrl, setLinkUrl] = useKept('link', '')
  /** Adding was tried with an address that is refused; the form says why from then on. */
  const [linkTried, setLinkTried] = useState(false)
  const [linkTitle, setLinkTitle] = useKept('linkTitle', '')
  const [comment, setComment] = useKept('comment', '')
  const locale = i18n.language || 'en'
  const names = useMemo(() => new Map(people.map(p => [p.userId, p.displayName])), [people])
  // null only for somebody who is not of the project any more: a member whose account has no name yet is said so
  const person = useCallback((userId: string) => (names.has(userId) ? names.get(userId) ?? t('specs.members.unnamed') : null), [names, t])
  const assigneeName = assigneeWords(item, t)
  const id = (name: string) => `${uid}-${name}`
  /** What a field that the ticket sets is described by, and nothing for the others. */
  const described = (name: WorkItemTicketField) => (setInJira(item, name) ? { 'aria-describedby': id(`${name}-jira`) } : {})
  const inJira = (name: WorkItemTicketField) => <SetInJira item={item} field={name} id={id(`${name}-jira`)} />
  const threads = item.links.filter((l): l is Extract<WorkItemLink, { kind: 'thread' }> => l.kind === 'thread')
  const externals = item.links.filter((l): l is Extract<WorkItemLink, { kind: 'external' }> => l.kind === 'external')
  const linkUrlOk = ExternalUrl.safeParse(linkUrl.trim()).success
  const linkRefused = linkTried && !linkUrlOk && linkUrl.trim() !== ''

  const setStatus = (value: string) => {
    const choice = statusOptions.find(c => c.value === value)
    if (!choice || value === statusValue(item, statusOptions)) return
    if (choice.category === 'blocked' && item.status !== 'blocked') {
      setBlocking({ status: choice.id, reason: item.blockedReason ?? '' })
      return
    }
    setBlocking(null)
    props.onChange(statusChange(choice).change)
  }
  const submitReason = (event: FormEvent) => {
    event.preventDefault()
    const why = blocking?.reason.trim()
    if (!why) return
    props.onChange({ ...(blocking?.status ? { statusId: blocking.status } : { status: 'blocked' as const }), blockedReason: why })
    setBlocking(null)
  }

  return (
    <article className="@container flex min-w-0 flex-col gap-4" data-work-item={item.key} data-item-version={item.version} aria-busy={saving}>
      {problem && (
        // it stays in sight on this long page: what was refused can be far below
        <div className="sticky top-2 z-20 flex flex-col gap-2 rounded-md border border-border bg-background p-2 shadow-minimal" data-item-problem={problem.conflict ? 'conflict' : 'failed'}>
          {/* open sub-tasks are a question with a button for it, not a failure */}
          <Notice {...(problem.children?.length ? { tone: 'info' as const } : {})}>
            {problem.conflict || problem.children?.length ? t(problem.key, problem.values) : `${t('specs.workItems.errors.notSaved')} ${t(problem.key, problem.values)}`}
          </Notice>
          <div className="flex flex-wrap gap-2">
            {problem.conflict
              ? <PrimaryButton onClick={props.onReloadAndApply} data-item-reload-apply="">{t('specs.workItems.page.reloadAndApply')}</PrimaryButton>
              : problem.children && problem.children.length > 0
                ? <PrimaryButton onClick={() => props.onCancel(true)} data-item-cancel-children="">{t('specs.workItems.page.cancelWithChildren')}</PrimaryButton>
                : <SecondaryButton onClick={props.onRetry} data-item-retry="">{t('specs.workItems.page.retry')}</SecondaryButton>}
            {props.onDiscard && <SecondaryButton onClick={props.onDiscard} data-item-discard="">{t('specs.workItems.page.discard')}</SecondaryButton>}
          </div>
        </div>
      )}
      {item.detachedAt && !canceled && <Notice tone="info"><span data-item-detached="">{t('specs.workItems.page.detached')}</span></Notice>}
      {canceled && <Notice tone="info"><span data-item-canceled="">{statusInJira ? t('specs.workItems.page.canceledByTicket', setInJiraWords(item).values) : item.taskRef ? t('specs.workItems.page.canceledNotice') : t('specs.workItems.page.canceledPlainNotice')}</span></Notice>}
      {item.securityFinding && (
        <p className="text-label-sm" data-item-security-finding={item.securityFinding.id}>
          <ShellLink href={securityFindingPath(orgSlug, project.key, item.securityFinding.id)} className="underline underline-offset-2">{t('specs.workItems.page.securityFinding')}</ShellLink>
          {' '}<span className="text-foreground/70">{t('specs.workItems.page.securityFindingHint')}</span>
        </p>
      )}

      <TicketNotice item={item} on={props.ticketsSent ?? true} saving={saving} {...(edit && props.onRetryTicket ? { onRetry: props.onRetryTicket } : {})} />

      <section aria-label={t('specs.workItems.page.fields')} className={`${SPECS_PANEL} grid min-w-0 grid-flow-row-dense grid-cols-1 items-start gap-4 p-4 @lg:grid-cols-2 @lg:p-5 @4xl:grid-cols-4`}>
        <Row id={id('title')} name={t('specs.workItems.field.title')} span="full">
          {owned || !edit || setInJira(item, 'title') ? (
            <p id={id('title')} className="break-words text-label" data-item-title="">
              <span {...nameProps(item.title, 300)} />
              {owned && tasksHref && <> <ShellLink href={tasksHref} className="text-label-sm text-foreground/70 underline underline-offset-2" data-item-task-link="">{t('specs.workItems.page.setByTask', { task: item.taskRef?.taskId ?? '' })}</ShellLink></>}
            </p>
          ) : (
            <TextSave id={id('title')} className={field} value={item.title} required version={item.version} onSave={(title, version) => props.onChange({ title }, version)} data-item-field="title" />
          )}
          {inJira('title')}
        </Row>
        <Row id={id('status')} name={t('specs.workItems.field.status')}>
          {canceled ? (
            <span id={id('status')} className={readValue}><StatusBadge status="canceled" name={item.statusName ?? null} /></span>
          ) : (
            <select
              id={id('status')}
              className={field}
              value={blocking ? (blocking.status ?? statusOptions.find(c => c.category === 'blocked')?.value ?? 'blocked') : statusValue(item, statusOptions)}
              disabled={!edit || (statusInJira && statusOptions.length < 2)}
              onChange={event => setStatus(event.target.value)}
              data-item-field="status"
              {...described('status')}
            >
              {statusOptions.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
            </select>
          )}
          {inJira('status')}
        </Row>
        {blocking && (
          <form onSubmit={submitReason} className="col-span-full flex flex-col gap-2 rounded-lg bg-sunken p-4" data-item-blocked-form="">
            <label htmlFor={id('reason')} className={label}>{t('specs.workItems.page.blockedReason')}</label>
            <textarea id={id('reason')} className={`${SPECS_AREA} min-h-20`} value={blocking.reason} onChange={event => setBlocking({ ...blocking, reason: event.target.value })} required />
            <div className="flex gap-2">
              <PrimaryButton type="submit" disabled={!blocking.reason.trim() || saving}>{t('specs.workItems.page.setBlocked')}</PrimaryButton>
              <SecondaryButton onClick={() => setBlocking(null)}>{t('specs.workItems.page.discard')}</SecondaryButton>
            </div>
          </form>
        )}
        {item.status === 'blocked' && item.blockedReason && (
          <div className="col-span-full rounded-lg bg-sunken px-4 py-3 text-label-sm" data-item-blocked-reason="">
            <p className="font-medium">
              {t('specs.workItems.page.blockedBecause')}
              {item.blockedBy && item.blockedBy.source !== 'person' && <span className="ml-2 rounded bg-accent/10 px-1" data-item-blocked-source={item.blockedBy.source}>{t(SOURCE_KEYS[item.blockedBy.source])}</span>}
            </p>
            <p className="whitespace-pre-line break-words">{item.blockedReason}</p>
          </div>
        )}
        <Row id={id('assignee')} name={t('specs.workItems.field.assignee')}>
          <div className="flex flex-wrap items-center gap-2">
            <select id={id('assignee')} className={`${field} flex-[1_1_9rem]`} value={item.assigneeId ?? ''} disabled={!edit || setInJira(item, 'assignee')} onChange={event => props.onChange({ assigneeId: event.target.value || null })} data-item-field="assignee" {...described('assignee')}>
              <option value="">{t('specs.workItems.unassigned')}</option>
              {item.assigneeId && !assignees.some(p => p.userId === item.assigneeId) && <option value={item.assigneeId}>{assigneeName}</option>}
              {assignees.map(p => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.members.unnamed')}</option>)}
            </select>
            {edit && !setInJira(item, 'assignee') && item.assigneeId !== me && <SecondaryButton className={`${besideField} !px-3`} onClick={() => props.onChange({ assigneeId: me })} disabled={saving} data-item-assign-me="">{t('specs.workItems.page.assignToMe')}</SecondaryButton>}
          </div>
          {inJira('assignee')}
        </Row>
        <Row id={id('priority')} name={t('specs.workItems.field.priority')}>
          <select id={id('priority')} className={field} value={item.priority} disabled={!edit || setInJira(item, 'priority')} onChange={event => props.onChange({ priority: event.target.value as WorkItemDetail['priority'] })} data-item-field="priority" {...described('priority')}>
            {(Object.keys(PRIORITY_KEYS) as Array<WorkItemDetail['priority']>).map(p => <option key={p} value={p}>{t(PRIORITY_KEYS[p])}</option>)}
          </select>
          {inJira('priority')}
        </Row>
        <Row id={id('type')} name={t('specs.workItems.field.type')}>
          <select id={id('type')} className={field} value={item.type} disabled={!edit} onChange={event => props.onChange({ type: event.target.value as WorkItemDetail['type'] })} data-item-field="type">
            {(Object.keys(ITEM_TYPE_KEYS) as Array<WorkItemDetail['type']>).map(ty => <option key={ty} value={ty}>{t(ITEM_TYPE_KEYS[ty])}</option>)}
          </select>
        </Row>
        <Row id={id('labels')} name={t('specs.workItems.field.labels')} span="wide">
          <TextSave id={id('labels')} className={field} value={item.labels.map(l => l.name).join(', ')} disabled={!edit || setInJira(item, 'labels')} version={item.version} onSave={(value, version) => props.onChange({ labels: parseLabels(value) }, version)} data-item-field="labels" {...described('labels')} />
          {inJira('labels')}
        </Row>
        <Row id={id('phase')} name={t('specs.workItems.field.phase')}>
          <select id={id('phase')} className={field} value={item.phaseId ?? ''} disabled={!edit || setInJira(item, 'phase')} onChange={event => props.onChange({ phaseId: event.target.value || null })} data-item-field="phase" {...described('phase')}>
            <option value="">{t('specs.views.groups.noPhase')}</option>
            {item.phaseId && !props.phases?.some(p => p.id === item.phaseId) && <option value={item.phaseId}>{t('specs.workItems.page.phaseSet')}</option>}
            {props.phases?.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {inJira('phase')}
        </Row>
        <Row id={id('start')} name={t('specs.workItems.field.startDate')}>
          <TextSave id={id('start')} type="date" className={field} value={item.startDate ?? ''} disabled={!edit} version={item.version} onSave={(value, version) => props.onChange({ startDate: value || null }, version)} data-item-field="startDate" />
        </Row>
        <Row id={id('due')} name={t('specs.workItems.field.dueDate')}>
          <TextSave id={id('due')} type="date" className={field} value={item.dueDate ?? ''} disabled={!edit || setInJira(item, 'dueDate')} version={item.version} onSave={(value, version) => props.onChange({ dueDate: value || null }, version)} data-item-field="dueDate" {...described('dueDate')} />
          {inJira('dueDate')}
        </Row>
        <Row id={id('parent')} name={t('specs.workItems.field.parent')}>
          {owned || !edit ? (
            <p id={id('parent')} className={readValue} data-item-parent={item.parentKey ?? ''}>
              {item.parentKey ? <ItemLink orgSlug={orgSlug} projectKey={project.key} itemKey={item.parentKey} className="font-mono underline-offset-2 hover:underline">{item.parentKey}</ItemLink> : t('specs.workItems.page.none')}
            </p>
          ) : (
            <TextSave id={id('parent')} className={field} value={item.parentKey ?? ''} version={item.version} onSave={(value, version) => props.onChange({ parent: value ? value.toUpperCase() : null }, version)} data-item-field="parent" />
          )}
        </Row>
        <Row id={id('requirements')} name={t('specs.workItems.field.requirementIds')} span="wide">
          {owned || !edit ? (
            <p id={id('requirements')} className={`${readValue} font-mono`} data-item-requirements="">{item.requirementIds.length > 0 ? item.requirementIds.join(', ') : t('specs.workItems.page.none')}</p>
          ) : (
            <TextSave id={id('requirements')} className={field} value={item.requirementIds.join(', ')} version={item.version} onSave={(value, version) => props.onChange({ requirementIds: parseLabels(value) }, version)} data-item-field="requirementIds" />
          )}
        </Row>
        <div className="col-span-full flex flex-wrap justify-end gap-2 border-t border-border pt-4 empty:hidden">
          {rights.edit && !canceled && !statusInJira && <SecondaryButton onClick={() => props.onCancel(false)} disabled={saving} data-item-cancel="">{t('specs.workItems.page.cancelItem')}</SecondaryButton>}
          {rights.edit && canceled && !statusInJira && <PrimaryButton onClick={props.onRestore} disabled={saving} data-item-restore="">{t('specs.workItems.page.restore')}</PrimaryButton>}
          {rights.edit && !canceled && item.detachedAt && <PrimaryButton onClick={props.onRestore} disabled={saving} data-item-put-back="">{t('specs.workItems.page.putBack')}</PrimaryButton>}
          {/* a line of tasks.md whose item is gone would get a new one: cancel it first, which takes the line out */}
          {rights.remove && !owned && !statusInJira && props.onDelete && <SecondaryButton onClick={props.onDelete} disabled={saving} data-item-delete="">{t('specs.workItems.page.deleteItem')}</SecondaryButton>}
        </div>
      </section>

      {/* the text beside what the item hangs together with; one under the other while there is no room for two columns */}
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] @4xl:grid-rows-[auto_1fr]">
        <div className={column}>
          <section aria-labelledby={id('desc-h')} className={SPECS_SECTION}>
            <h2 id={id('desc-h')} className={SPECS_HEADING}><FileText aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.workItems.page.description')}</h2>
            <Section id="purpose" title={t('specs.workItems.field.purpose')} value={item.description.purpose} version={item.version} rights={{ ...rights, edit: edit && !setInJira(item, 'purpose') }} note={inJira('purpose')} saving={saving} onSave={(purpose, version, saved) => props.onChange({ description: { purpose } }, version, saved)} />
            <Section id="acceptance" title={t('specs.workItems.field.acceptance')} value={item.description.acceptance.map(line => `- ${line}`).join('\n')} version={item.version} rights={{ ...rights, edit }} saving={saving} lines onSave={(value, version, saved) => props.onChange({ description: { acceptance: parseAcceptance(value).map(line => line.replace(/^[-*]\s+/, '')) } }, version, saved)} />
            <Section id="outOfScope" title={t('specs.workItems.field.outOfScope')} value={item.description.outOfScope} version={item.version} rights={{ ...rights, edit }} saving={saving} onSave={(outOfScope, version, saved) => props.onChange({ description: { outOfScope } }, version, saved)} />
          </section>

          {item.criteria.length > 0 && (
            <section aria-labelledby={id('crit-h')} className={SPECS_SECTION} data-item-criteria="">
              <h2 id={id('crit-h')} className={SPECS_HEADING}><ListChecks aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.workItems.page.criteria')}</h2>
              <ul className={`${SPECS_LIST} text-label-sm`}>
                {item.criteria.map(c => (
                  <li key={c.id} className={`flex gap-3 ${row}`} data-item-criterion={c.id}>
                    <span className="font-mono">{c.id}</span>
                    <div className="min-w-0 break-words">
                      {c.text === null ? t('specs.workItems.page.criterionGone') : <CommentMarkdown body={c.text} mentionLabel={name => name} />}
                      {/* The other items with a part in it: this one alone does not meet it */}
                      {c.alsoOn && <span className="block text-foreground/70" data-item-criterion-also="">{t('specs.workItems.page.criterionAlsoOn', { items: c.alsoOn.map(o => o.key).join(', ') })}</span>}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby={id('links-h')} className={SPECS_SECTION} data-item-links="">
            <h2 id={id('links-h')} className={SPECS_HEADING}><Link2 aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.workItems.page.links')}</h2>
            {item.links.length === 0 ? <p className="text-label-sm text-foreground/70">{t('specs.workItems.page.none')}</p> : (
              <>
                <PullRequestList links={pullRequestLinks(item.links)} status={item.status} canUnlink={edit} busy={saving} now={now} onUnlink={link => props.onUnlink(link.id)} />
                {threads.length > 0 && <ul className={SPECS_LIST}>{threads.map(link => <ThreadRow key={link.id} link={link} now={now} locale={locale} />)}</ul>}
                {externals.length > 0 && (
                  <ul className={SPECS_LIST} data-item-external-links="">
                    {externals.map(link => <ExternalRow key={link.id} link={link} canUnlink={edit} busy={saving} onUnlink={() => props.onUnlink(link.id)} />)}
                  </ul>
                )}
              </>
            )}
            {edit && (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!prUrl.trim()) return
                  props.onAddLink(prUrl.trim(), () => setPrUrl(emptied(prUrl)))
                }}
              >
                <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1.5">
                  <label htmlFor={id('pr')} className={label}>{t('specs.workItems.page.addPullRequest')}</label>
                  <input id={id('pr')} type="url" className={field} value={prUrl} onChange={event => setPrUrl(event.target.value)} placeholder="https://github.com/owner/repo/pull/1" aria-describedby={id('pr-hint')} data-item-pr-url="" />
                </div>
                <SecondaryButton type="submit" className={besideField} disabled={saving || !prUrl.trim()}>{t('specs.workItems.page.add')}</SecondaryButton>
                <p id={id('pr-hint')} className="basis-full text-label-sm text-foreground/70">{t('specs.workItems.page.addPullRequestHint')}</p>
              </form>
            )}
            {edit && (
              <form
                className="flex flex-wrap items-end gap-2"
                aria-label={t('specs.workItems.page.addExternalLink')}
                noValidate
                data-item-external-add=""
                onSubmit={(event) => {
                  event.preventDefault()
                  setLinkTried(!linkUrlOk)
                  if (!linkUrlOk) return
                  props.onAddExternalLink(linkUrl.trim(), linkTitle.trim() || null, () => {
                    setLinkUrl(emptied(linkUrl))
                    setLinkTitle(emptied(linkTitle))
                  })
                }}
              >
                <div className="flex min-w-0 flex-[2] basis-56 flex-col gap-1.5">
                  <label htmlFor={id('link-url')} className={label}>{t('specs.workItems.page.addExternalLink')}</label>
                  <input id={id('link-url')} type="url" className={field} value={linkUrl} onChange={event => setLinkUrl(event.target.value)} placeholder={t('specs.workItems.page.externalLinkPlaceholder')} aria-invalid={linkRefused || undefined} aria-describedby={`${linkRefused ? `${id('link-refused')} ` : ''}${id('link-hint')}`} data-item-external-url="" />
                </div>
                <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1.5">
                  <label htmlFor={id('link-title')} className={label}>{t('specs.workItems.page.externalLinkTitle')}</label>
                  <input id={id('link-title')} className={field} value={linkTitle} onChange={event => setLinkTitle(event.target.value)} maxLength={200} data-item-external-title="" />
                </div>
                <SecondaryButton type="submit" className={besideField} disabled={saving || !linkUrl.trim()}>{t('specs.workItems.page.add')}</SecondaryButton>
                {linkRefused && <p id={id('link-refused')} role="alert" className="basis-full text-label-sm text-destructive">{t('specs.workItems.page.externalLinkRefused', { max: formatNumber(EXTERNAL_URL_MAX, { locale }) })}</p>}
                <p id={id('link-hint')} className="basis-full text-label-sm text-foreground/70">{t('specs.workItems.page.externalLinkHint')}</p>
              </form>
            )}
            {edit && !item.ticket && props.makeTicket}
          </section>
        </div>
        <div className={`${column} @4xl:row-span-2`}>
          {item.children.length > 0 && (
            <section aria-labelledby={id('children-h')} className={SPECS_SECTION} data-item-children="">
              <h2 id={id('children-h')} className={SPECS_HEADING}><ListTree aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.workItems.page.children')}</h2>
              <ul className={SPECS_LIST}>{item.children.map(c => <li key={c.id} className={row}><ItemRef orgSlug={orgSlug} projectKey={project.key} item={c} /></li>)}</ul>
            </section>
          )}

          <section aria-labelledby={id('deps-h')} className={SPECS_SECTION} data-item-dependencies="">
            <h2 id={id('deps-h')} className={SPECS_HEADING}><GitBranch aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.workItems.page.dependencies')}</h2>
            <h3 className="text-label font-semibold">{t('specs.workItems.page.waitsFor')}</h3>
            {item.waitsFor.length === 0 ? <p className="text-label-sm text-foreground/70">{t('specs.workItems.page.none')}</p> : (
              <ul className={SPECS_LIST} data-item-waits-for="">
                {item.waitsFor.map(d => (
                  <li key={d.id} className={`flex flex-wrap items-center gap-2 ${row}`}>
                    <ItemRef orgSlug={orgSlug} projectKey={project.key} item={d} />
                    {d.origin === 'tasks' && <span className="text-label-sm text-foreground/70">{t('specs.workItems.page.fromTasks')}</span>}
                    {edit && d.origin !== 'tasks' && <SecondaryButton className="ms-auto !px-3 text-label-sm" onClick={() => props.onRemoveDependency(d.key)} aria-label={t('specs.workItems.page.removeDependency', { key: d.key })}>{t('specs.workItems.page.remove')}</SecondaryButton>}
                  </li>
                ))}
              </ul>
            )}
            {edit && (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!dependency.trim()) return
                  props.onAddDependency(dependency.trim().toUpperCase(), () => setDependency(emptied(dependency)))
                }}
              >
                <label htmlFor={id('dep')} className={`${label} basis-full`}>{t('specs.workItems.page.addDependency')}</label>
                <input id={id('dep')} className={`${field} flex-1 font-mono`} value={dependency} onChange={event => setDependency(event.target.value)} placeholder={`${project.key}-1`} data-item-add-dependency="" />
                <SecondaryButton type="submit" className={besideField} disabled={saving || !dependency.trim()}>{t('specs.workItems.page.add')}</SecondaryButton>
              </form>
            )}
            <h3 className="text-label font-semibold">{t('specs.workItems.page.blocks')}</h3>
            {item.blocks.length === 0 ? <p className="text-label-sm text-foreground/70">{t('specs.workItems.page.none')}</p> : (
              <ul className={SPECS_LIST} data-item-blocks="">{item.blocks.map(d => <li key={d.id} className={row}><ItemRef orgSlug={orgSlug} projectKey={project.key} item={d} /></li>)}</ul>
            )}
          </section>

          {props.requests}

          {props.context}

          {props.attachments}
        </div>
        <div className={column}>
          <section aria-labelledby={id('talk-h')} className={SPECS_SECTION} data-item-discussion="">
            <h2 id={id('talk-h')} className={SPECS_HEADING}><MessageSquare aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.workItems.page.discussion')}</h2>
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
            {rights.comment && (
              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!comment.trim()) return
                  props.onComment(comment.trim(), () => setComment(emptied(comment)))
                }}
              >
                <label htmlFor={id('comment')} className={label}>{t('specs.workItems.page.addComment')}</label>
                <textarea id={id('comment')} className={`${SPECS_AREA} min-h-24`} value={comment} onChange={event => setComment(event.target.value)} data-item-comment-input="" />
                <PersonalDataHint text={comment} onHide={setComment} />
                <div><PrimaryButton type="submit" disabled={saving || !comment.trim()}>{t('specs.workItems.page.postComment')}</PrimaryButton></div>
              </form>
            )}
          </section>

          <section aria-labelledby={id('history-h')} className={SPECS_SECTION} data-item-history="">
            <h2 id={id('history-h')} className={SPECS_HEADING}><History aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.workItems.page.history')}</h2>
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
          </section>
        </div>
      </div>
    </article>
  )
}
