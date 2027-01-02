/**
 * A bug's page, `/o/:orgSlug/specs/:projectKey/tests/bugs/:number` (TST-5.2): its title, status, assignee, reporter and
 * where it was found (the run, the execution with its result, the case), its description (Markdown), the execution's
 * evidence it was filed with, its own files, the work items it is planned in with **Promote to work item**, the
 * discussion and the history.
 *
 * - Every field is a native control with a label, usable with the keyboard alone. A select saves on change, the title
 *   when it is left or Enter is pressed (Escape goes back; an empty title shows the description's first line). Declined
 *   asks for its reason first. People without `tests.write` see the same page without the controls.
 * - Each save sends the `version` the page read. A `version_conflict` keeps the person's change and offers "Reload and
 *   apply my change again"; any other failure keeps it with Retry; a 422 names the field.
 * - **Promote to work item** links a work item of the project by its key, or makes one of type `bug` (only for people
 *   who may write work items: `mayCreateWorkItem`). Either moves an Unresolved bug to Planned. When every live linked
 *   item is Done the API resolves the bug and says in the discussion that a retest is needed; the page shows it when the
 *   project's event stream says something changed.
 * - Admins and owners delete the bug after a confirmation (a soft delete: its history stays).
 * - TST-7: **Regression tests** lists the cases that guard against the bug. **Create regression test** makes a Draft
 *   case prefilled from the bug and opens it (its title to rewrite); **Find covering case** opens the agent drawer with a
 *   request to search the existing cases and propose a change of one that covers the bug, with the skill **Draft test
 *   cases** (shown while drafting test cases with the agent is on). The page is the drawer's context: the agent reads
 *   the bug first. Both for people who may write tests.
 * - The bar says the bug's key, title and status, and its menu leads back to all bugs and deletes this one.
 *   What went wrong comes first, with what the test had kept of it; the fields, the work items and the regression tests stand
 *   beside it, on a phone below it.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, FileText, FlaskConical, History, Link2, MessageSquare, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { emptyAtOnce } from '@nexgile/ui/after-sending'
import {
  TEST_BUG_LIMITS,
  TEST_BUG_STATUSES,
  TEST_LIMITS,
  type SpecProjectDetail,
  type TestBug,
  type TestBugAnswer,
  type TestBugEvent,
  type TestBugStatus,
  type TestComment,
} from '@nexgile/platform-client'
import { useKeptOpen } from '../../shell/kept-place'
import { unlessGone } from '../specs-errors'
import { relativeTime } from '../../cloud/agents/relative-time'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { usePagedList } from '../../settings/components/use-paged-list'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useFlag } from '../../shell/flags'
import { wayFromHere } from '../../shell/router'
import { statusOf } from '../../shell/errors'
import { CommentMarkdown } from '../comments/markdown'
import { appendMention, commentSince, NO_COMMENT, writtenComment, type ShownComment } from '../comments/model'
import { useAskedField } from '../components/asked-field'
import type { OwnInBar } from '../components/FrameBar'
import { ShellLink, SkeletonRows } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { sendWithKeys } from '../components/send-with-keys'
import { tellRefused } from '../components/unsaved-elsewhere'
import { SPECS_AREA as AREA, SPECS_CONTROL, SPECS_FIELD, SPECS_HEADING, SPECS_HEADING_ICON, SPECS_LABEL as label, SPECS_LIST, SPECS_SECTION } from '../components/specs-styles'
import { useHeldRights } from '../hooks/use-own-rights'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { sendUnlessSo } from '../hooks/already-so'
import { useAnswerOrder } from '../hooks/answer-order'
import { toAnswer, useDrawnAnew, useSaveTurns } from '../hooks/save-turns'
import { useFieldDraft } from '../hooks/useFieldDraft'
import { useTextVersion } from '../hooks/useTextVersion'
import { ItemAttachments, ItemAttachmentsView } from '../items/ItemAttachments'
import { emptied } from '../hooks/emptied'
import { STATUS_KEYS as ITEM_STATUS_KEYS } from '../items/model'
import { useAgentContext } from '../agent/chat/drawer-state'
import { pasteMarkdown } from '../markdown-paste'
import { WithProject } from '../pages/WithProject'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import { testBugPath, testBugsPath, testCasePath, testRunPath, workItemPath } from '../paths'
import { roleThatCounts } from '../permissions'
import { useProjectMembers } from '../project-people'
import { BugStatusBadge } from './bug-parts'
import { BUG_STATUS_KEYS, BUG_STATUS_TONES, bugFaults, bugHistoryLine, fieldMax } from './bugs-model'
import { testsProblem, type TestsProblem } from './errors'
import { draftTestCasesWithAgent, requestTitle } from './draft-with-agent'
import { faultOf, SOURCE_KEYS, testsRights, type CaseFault } from './model'
import { NotStored, unstoredBug } from './NotStored'
import { CaseStatusBadge, FieldFault, ResultBadge, TestsProblemNotice } from './parts'
import { WRITER_ROLES } from './TestCasesPage'

const ITEM_KEY = /^[A-Z][A-Z0-9]{1,5}-[1-9][0-9]{0,8}$/
const FIELD = `${SPECS_FIELD} min-w-0 disabled:opacity-70`
const besideField = `${SPECS_CONTROL} shrink-0 text-label-sm`
const readValue = 'flex min-h-11 flex-wrap items-center gap-2 text-label-sm'
const noop = () => {}

/** One change of the bug page: the fields it sends (without `version`). */
export type BugChange = Partial<{ title: string; description: string; status: TestBugStatus; declinedReason: string; assigneeId: string | null }>

export interface Person {
  userId: string
  displayName: string | null
  role?: string
  /** Named where they are, and offered no more. */
  accountDeleted?: true | undefined
}

export interface TestBugViewProps {
  orgSlug: string
  projectKey: string
  answer: TestBugAnswer
  events: readonly TestBugEvent[]
  comments: readonly TestComment[]
  /** The project's members (assignees are those who may write tests; anyone may be mentioned). */
  people: readonly Person[]
  now: number
  saving?: boolean
  problem?: TestsProblem | null
  /** A note above the page ("Made NEX-12 from this bug"). */
  flash?: ReactNode
  linkBusy?: boolean
  linkProblem?: TestsProblem | null
  commentBusy?: boolean
  commentProblem?: TestsProblem | null
  /** The bug's own files (SPC-17's attachments, target `test_bug`). */
  attachments?: ReactNode
  /** False when the bug does not take what was written (a key in it, for example): its form stays open with the words. */
  /** `version` when the change is to a text that was open while the page read itself again. */
  onChange(change: BugChange, version?: number): Promise<boolean>
  /** What was not stored. */
  unstored?: BugChange | null
  onRetry(): void
  onReloadAndApply(): void
  /** Gives up what was not stored; without it there is nothing to give up. */
  onDiscard?: (() => void) | undefined
  onLink(workItem: string): Promise<boolean>
  onCreateWorkItem(): void
  onUnlink(workItemId: string, key: string): void
  onComment(body: string): Promise<boolean>
  /** TST-7: Create regression test is being sent. */
  regressionBusy?: boolean
  regressionProblem?: TestsProblem | null
  /** TST-7: Find covering case shows (drafting test cases with the agent is on). */
  findCoveringShown?: boolean
  onCreateRegression?(): void
  onFindCovering?(from: HTMLElement): void
}

/**
 * The title: saved when it is left or Enter is pressed, and back with Escape. It is checked as the API checks it first,
 * so an over-long title is refused here, with nothing sent.
 */
function TitleInput({ id, value, version, placeholder, invalid, describedBy, onFaults, onSave }: { id: string; value: string; version: number; placeholder: string; invalid?: boolean; describedBy?: string; onFaults(faults: CaseFault[]): void; onSave(next: string, version: number): void }) {
  const field = useFieldDraft(value, version)
  const back = () => {
    field.back()
    onFaults([])
  }
  const commit = () => {
    const next = field.draft.trim()
    // typed back to what it was: the sentence about the text before it goes too
    if (field.isAsBefore() || next === value.trim()) return back()
    if (field.isSent(next)) return
    const faults = bugFaults({ title: next })
    onFaults(faults)
    if (faults.length > 0) return
    field.send(next)
    onSave(next, field.version)
  }
  return (
    <input
      id={id}
      className={FIELD}
      value={field.draft}
      data-is-stored={field.isStored ? '' : undefined}
      placeholder={placeholder}
      maxLength={fieldMax(TEST_BUG_LIMITS.titleChars)}
      aria-invalid={invalid ? true : undefined}
      aria-describedby={describedBy}
      onChange={(event) => field.type(event.target.value)}
      onBlur={commit}
      enterKeyHint="done"
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
        if (event.key === 'Escape') back()
      }}
      data-bug-field="title"
    />
  )
}

/** The description: drawn as Markdown, with Edit for people who may write tests. `refused`: what the API said of the words that were sent. */
function DescriptionSection({ id, value, version, canEdit, saving, refused, onSave }: { id: string; value: string; version: number; canEdit: boolean; saving: boolean; refused?: CaseFault; onSave(next: string, version: number): Promise<boolean> }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const textVersion = useTextVersion(value, version, editing)
  const [draft, setDraft] = useState(value)
  const [faults, setFaults] = useState<CaseFault[]>([])
  useEffect(() => {
    if (!editing) setDraft(value)
  }, [editing, value])
  const fault = faultOf(faults, 'description') ?? refused
  const title = t('specs.tests.field.description')
  return (
    <section aria-labelledby={`${id}-h`} className={SPECS_SECTION} data-bug-section="description">
      <div className="flex items-center justify-between gap-2">
        <h2 id={`${id}-h`} className={SPECS_HEADING}><FileText aria-hidden="true" className={SPECS_HEADING_ICON} />{title}</h2>
        {canEdit && !editing && (
          <SecondaryButton className="!px-3 text-label-sm" onClick={() => setEditing(true)} aria-label={t('specs.tests.page.editSection', { section: title })} data-bug-edit="description">{t('specs.tests.page.edit')}</SecondaryButton>
        )}
      </div>
      {editing ? (
        <form
          className="flex flex-col gap-2"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            const found = bugFaults({ description: draft })
            setFaults(found)
            if (found.length > 0) return
            void onSave(draft.trim(), textVersion).then((taken) => taken && setEditing(false))
          }}
        >
          <label htmlFor={`${id}-input`} className="sr-only">{title}</label>
          <textarea
            id={`${id}-input`}
            className={`${AREA} min-h-32 font-mono`}
            value={draft}
            required
            maxLength={fieldMax(TEST_BUG_LIMITS.descriptionChars)}
            aria-invalid={fault ? true : undefined}
            aria-describedby={[`${id}-hint`, fault ? `${id}-fault` : null].filter(Boolean).join(' ')}
            onChange={(event) => setDraft(event.target.value)}
            onPaste={pasteMarkdown}
            data-bug-input="description"
          />
          <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.bugs.descriptionHint', { max: TEST_BUG_LIMITS.descriptionChars })}</p>
          <FieldFault id={`${id}-fault`} fault={fault} />
          <PersonalDataHint text={draft} onHide={setDraft} />
          <div className="flex gap-2">
            <PrimaryButton type="submit" disabled={saving} data-bug-save="description">{t('specs.tests.page.save')}</PrimaryButton>
            <SecondaryButton
              onClick={() => {
                setEditing(false)
                setFaults([])
              }}
            >
              {t('specs.tests.page.discard')}
            </SecondaryButton>
          </div>
        </form>
      ) : (
        <div className="min-w-0 break-words" data-bug-markdown="description">
          <CommentMarkdown body={value} mentionLabel={(name) => name} />
        </div>
      )}
    </section>
  )
}

/** Declined asks for its reason (required, at most 2,000 characters) before it is saved. */
function DeclineForm({ id, initial, saving, refused, onSave, onCancel }: { id: string; initial: string; saving: boolean; refused?: CaseFault; onSave(reason: string): void; onCancel(): void }) {
  const { t } = useTranslation()
  const [reason, setReason] = useState(initial)
  const [faults, setFaults] = useState<CaseFault[]>([])
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    ref.current?.focus()
  }, [])
  const fault = faultOf(faults, 'declinedReason') ?? refused
  return (
    <form
      className="flex flex-col gap-2 rounded-lg bg-sunken p-4"
      noValidate
      data-bug-decline=""
      onSubmit={(event) => {
        event.preventDefault()
        const found: CaseFault[] = reason.trim() === '' ? [{ field: 'declinedReason', key: 'specs.tests.errors.required' }] : bugFaults({ declinedReason: reason })
        setFaults(found)
        if (found.length > 0) return
        onSave(reason.trim())
      }}
    >
      <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">{t('specs.tests.bugs.declineReason')}</label>
      <textarea
        ref={ref}
        id={`${id}-reason`}
        className={`${AREA} min-h-20`}
        value={reason}
        required
        disabled={saving}
        maxLength={fieldMax(TEST_BUG_LIMITS.declinedReasonChars)}
        aria-invalid={fault ? true : undefined}
        aria-describedby={[`${id}-reason-hint`, fault ? `${id}-reason-fault` : null].filter(Boolean).join(' ')}
        onChange={(event) => setReason(event.target.value)}
        data-bug-decline-reason=""
      />
      <p id={`${id}-reason-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.bugs.declineHint', { max: TEST_BUG_LIMITS.declinedReasonChars })}</p>
      <FieldFault id={`${id}-reason-fault`} fault={fault} />
      <PersonalDataHint text={reason} onHide={setReason} />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={saving} data-bug-decline-save="">{t('specs.tests.bugs.decline')}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={saving} data-bug-decline-cancel="">{t('specs.project.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

export function TestBugView(props: TestBugViewProps) {
  const { orgSlug, projectKey, answer, events, comments, people, now, saving = false, problem = null } = props
  const { t, i18n } = useTranslation()
  const uid = useId()
  const id = (name: string) => `${uid}-${name}`
  const bug = answer.bug
  const rights = testsRights(useHeldRights(answer.allowed))
  const edit = rights.write
  const locale = i18n.language || 'en'
  const names = useMemo(() => new Map(people.map((p) => [p.userId, p.displayName])), [people])
  const person = useCallback((userId: string) => names.get(userId) ?? t('specs.tests.assignee.former'), [names, t])
  const writers = people.filter((p) => !p.role || WRITER_ROLES.includes(p.role))
  // "Assign" on the home leads here
  useAskedField('assignee', edit, () => document.getElementById(id('assignee')))
  const [declining, setDeclining] = useState(false)
  const [itemDraft, setItemDraft] = useState('')
  const [comment, setComment] = useState<ShownComment>(NO_COMMENT)
  const [mention, setMention] = useState('')
  const [showLogs, setShowLogs] = useKeptOpen('logs')
  const [titleFaults, setTitleFaults] = useState<CaseFault[]>([])
  const titleFault = faultOf(titleFaults, 'title') ?? (problem?.faults ? faultOf(problem.faults, 'title') : undefined)
  const assigneeFault = problem?.faults ? faultOf(problem.faults, 'assigneeId') : undefined
  const assigneeId = bug.assignee?.id ?? ''
  const assigneeKnown = !assigneeId || writers.some((p) => p.userId === assigneeId)
  const itemKey = itemDraft.trim().toUpperCase()
  const full = bug.workItems.length >= TEST_BUG_LIMITS.workItemsPerBug
  const itemLinked = bug.workItems.some((w) => w.key === itemKey)
  const itemOk = ITEM_KEY.test(itemKey) && !itemLinked && !full
  const statusWord = (s: string) => ((TEST_BUG_STATUSES as readonly string[]).includes(s) ? t(BUG_STATUS_KEYS[s as TestBugStatus]) : s)
  const caseNumber = bug.case ? Number(/^TC-(\d+)$/.exec(bug.case.key)?.[1] ?? 0) : 0
  const sourceWord = (source: TestBugEvent['source'], ref: string | null) => t(SOURCE_KEYS[source], { client: ref ?? 'MCP' })
  const fromExecution = bug.execution !== null || bug.evidence.length > 0
  const regressionFull = bug.regressionCases.length >= TEST_BUG_LIMITS.casesPerBug

  const fields = (
    <section aria-labelledby={id('fields-h')} className={SPECS_SECTION} data-bug-fields-section="">
      <h2 id={id('fields-h')} className="sr-only">{t('specs.tests.page.fields')}</h2>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 @lg:grid-cols-2">
        <div className="col-span-full flex min-w-0 flex-col gap-1.5">
        <label htmlFor={id('title')} className={label}>{t('specs.tests.bugs.titleLabel')}</label>
        <div className="min-w-0">
          {edit ? (
            <TitleInput id={id('title')} value={bug.title} version={bug.version} placeholder={bug.displayTitle} invalid={Boolean(titleFault)} describedBy={[id('title-hint'), titleFault ? id('title-fault') : null].filter(Boolean).join(' ')} onFaults={setTitleFaults} onSave={(title, version) => void props.onChange({ title }, version)} />
          ) : (
            <span id={id('title')} className="break-words text-label" {...nameProps(bug.displayTitle || bug.key, 300)} />
          )}
          {edit && <p id={id('title-hint')} className="text-label-sm text-foreground/70">{t('specs.tests.bugs.titleHint')}</p>}
          <FieldFault id={id('title-fault')} fault={titleFault} />
        </div>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={id('status')} className={label}>{t('specs.tests.field.status')}</label>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {edit ? (
            <select
              id={id('status')}
              className={`${FIELD}`}
              value={declining ? 'declined' : bug.status}
              onChange={(event) => {
                const next = event.target.value as TestBugStatus
                if (next === 'declined') setDeclining(true)
                else {
                  setDeclining(false)
                  if (next !== bug.status) void props.onChange({ status: next })
                }
              }}
              data-bug-field="status"
            >
              {TEST_BUG_STATUSES.map((s) => <option key={s} value={s}>{t(BUG_STATUS_KEYS[s])}</option>)}
            </select>
          ) : (
            <span id={id('status')} className={readValue}><BugStatusBadge status={bug.status} /></span>
          )}
          {bug.status === 'resolved' && bug.resolvedAt && <span className="text-label-sm text-foreground/70" data-bug-resolved-at="">{t('specs.tests.bugs.resolvedWhen', { when: relativeTime(bug.resolvedAt, now, locale) ?? '' })}</span>}
        </div>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={id('assignee')} className={label}>{t('specs.tests.bugs.assignee')}</label>
        <div className="min-w-0">
          {edit ? (
            <select
              id={id('assignee')}
              className={`${FIELD}`}
              value={assigneeId}
              aria-invalid={assigneeFault ? true : undefined}
              aria-describedby={assigneeFault ? id('assignee-fault') : undefined}
              onChange={(event) => void props.onChange({ assigneeId: event.target.value || null })}
              data-bug-field="assignee"
            >
              <option value="">{t('specs.tests.bugs.nobody')}</option>
              {writers.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
              {!assigneeKnown && <option value={assigneeId}>{bug.assignee?.name ?? t('specs.tests.assignee.former')}</option>}
            </select>
          ) : (
            <span id={id('assignee')} className={readValue} data-bug-assignee-name="">{bug.assignee ? <span {...nameProps(bug.assignee.name ?? t('specs.tests.assignee.former'), 120)} /> : t('specs.tests.bugs.nobody')}</span>
          )}
          <FieldFault id={id('assignee-fault')} fault={assigneeFault} />
        </div>
        </div>
      </div>

      {declining && (
        <DeclineForm
          id={id('decline')}
          initial={bug.declinedReason}
          saving={saving}
          refused={problem?.faults && faultOf(problem.faults, 'declinedReason')}
          onCancel={() => setDeclining(false)}
          onSave={(declinedReason) => void props.onChange({ status: 'declined', declinedReason }).then((taken) => taken && setDeclining(false))}
        />
      )}
      {bug.status === 'declined' && !declining && (
        <div className="flex flex-col gap-1.5 rounded-lg bg-sunken px-4 py-3" data-bug-declined="">
          <p className="text-label-sm font-medium">{t('specs.tests.bugs.declinedBecause')}</p>
          <p className="whitespace-pre-wrap break-words text-label-sm" data-bug-declined-reason="">{bug.declinedReason}</p>
          {edit && (
            <SecondaryButton className="self-start" onClick={() => setDeclining(true)} disabled={saving} data-bug-decline-edit="">{t('specs.tests.bugs.editReason')}</SecondaryButton>
          )}
        </div>
      )}

      <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 border-t border-border pt-3 text-label-sm @lg:grid-cols-[auto_minmax(0,1fr)]" data-bug-origin="">
        <dt className={label}>{t('specs.tests.bugs.reporter')}</dt>
        <dd className="flex flex-wrap items-center gap-2" data-bug-reporter="">
          <span>{t('specs.tests.bugs.filedBy', { name: bug.reporter?.name ?? (bug.source === 'person' ? t('specs.tests.assignee.former') : sourceWord(bug.source, bug.sourceRef)), when: relativeTime(bug.createdAt, now, locale) ?? '' })}</span>
          {bug.reporter && bug.source !== 'person' && <span className="rounded bg-accent/10 px-1" data-bug-source={bug.source}>{sourceWord(bug.source, bug.sourceRef)}</span>}
        </dd>
        <dt className={label}>{t('specs.tests.bugs.foundIn')}</dt>
        <dd className="flex min-w-0 flex-col gap-1.5">
          {!bug.run && !bug.case && <span className="text-foreground/70">{t('specs.tests.bugs.foundNowhere')}</span>}
          {bug.run && (
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-foreground/70">{t('specs.tests.bugs.run')}</span>
              <ShellLink href={testRunPath(orgSlug, projectKey, bug.run.id)} className="break-words underline underline-offset-2" data-bug-found-run=""><span {...nameProps(bug.run.name, 200)} /></ShellLink>
            </span>
          )}
          {bug.run && bug.execution && (
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-foreground/70">{t('specs.tests.bugs.execution')}</span>
              <ShellLink href={testRunPath(orgSlug, projectKey, bug.run.id, `?execution=${encodeURIComponent(bug.execution.id)}`)} className="underline underline-offset-2" data-bug-found-execution="">
                {t('specs.tests.bugs.openExecution', { key: bug.case?.key ?? '' })}
              </ShellLink>
              <ResultBadge result={bug.execution.result} />
            </span>
          )}
          {bug.case && (
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-foreground/70">{t('specs.tests.bugs.case')}</span>
              {caseNumber > 0 ? (
                <ShellLink href={testCasePath(orgSlug, projectKey, caseNumber)} className="inline-flex min-w-0 flex-wrap gap-x-1 underline underline-offset-2" data-bug-found-case="">
                  <span className="font-mono">{bug.case.key}</span>
                  <span className="min-w-0 break-words" {...nameProps(bug.case.title, 200)} />
                </ShellLink>
              ) : (
                <span className="font-mono">{bug.case.key}</span>
              )}
            </span>
          )}
        </dd>
      </dl>
    </section>
  )
  const description = (
    <DescriptionSection id={id('description')} value={bug.description} version={bug.version} canEdit={edit} saving={saving} refused={problem?.faults && faultOf(problem.faults, 'description')} onSave={(description, version) => props.onChange({ description }, version)} />
  )
  const evidence = fromExecution && (
    <div className={SPECS_SECTION} data-bug-evidence={bug.evidence.length}>
      <ItemAttachmentsView items={bug.evidence} loadFailed={false} uploads={[]} canWrite={false} busy={false} problem={null} headingKey="specs.tests.bugs.evidence" onPick={noop} onRetryUpload={noop} onRemoveUpload={noop} onDelete={noop} onReload={noop} />
      <p className="text-label-sm text-foreground/70">{t('specs.tests.bugs.evidenceHint')}</p>
    </div>
  )
  const workItems = (
    <section aria-labelledby={id('items-h')} className={SPECS_SECTION} data-bug-work-items="">
      <h2 id={id('items-h')} className={SPECS_HEADING}><Link2 aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.tests.page.workItems')}</h2>
      {bug.workItems.length === 0 ? (
        <p className="text-label-sm text-foreground/70">{t('specs.tests.bugs.noWorkItems')}</p>
      ) : (
        <ul className={SPECS_LIST}>
          {bug.workItems.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-label-sm" data-bug-work-item={w.key} data-bug-work-item-status={w.status ?? 'deleted'}>
              {w.deleted ? <span className="font-mono line-through">{w.key}</span> : <ShellLink href={workItemPath(orgSlug, projectKey, w.key)} className="font-mono underline-offset-2 hover:underline">{w.key}</ShellLink>}
              {w.title !== null && <span className="min-w-0 flex-1 basis-40 break-words" {...nameProps(w.title, 200)} />}
              {w.deleted ? (
                <span className="text-foreground/70" data-bug-work-item-deleted="">{t('specs.tests.bugs.itemDeleted')}</span>
              ) : (
                w.status && <span className="rounded-full border border-border px-2 py-0.5">{t(ITEM_STATUS_KEYS[w.status])}</span>
              )}
              <span className="text-foreground/70">{w.origin === 'created' ? t('specs.tests.bugs.itemMade') : t('specs.tests.bugs.itemLinked')}</span>
              {edit && (
                <SecondaryButton className="!px-3 text-label-sm" disabled={props.linkBusy} aria-label={t('specs.tests.page.unlinkItem', { key: w.key })} onClick={() => props.onUnlink(w.id, w.key)} data-bug-unlink={w.key}>
                  {t('specs.tests.page.unlink')}
                </SecondaryButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <div className="flex flex-col gap-3 border-t border-border pt-3" data-bug-promote="">
          <h3 className="text-label font-semibold">{t('specs.tests.bugs.promote')}</h3>
          <p className="text-label-sm text-foreground/70">{t('specs.tests.bugs.promoteHint')}</p>
          <form
            className="flex flex-wrap items-end gap-2"
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              if (!itemOk || props.linkBusy) return
              void props.onLink(itemKey).then((ok) => {
                if (ok) setItemDraft(emptied(itemDraft))
              })
            }}
          >
            <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1.5">
              <label htmlFor={id('item-add')} className={label}>{t('specs.tests.page.linkItem')}</label>
              <input id={id('item-add')} className={`${FIELD}`} value={itemDraft} autoComplete="off" maxLength={20} placeholder={`${projectKey}-12`} disabled={full} aria-describedby={id('item-hint')} onChange={(event) => setItemDraft(event.target.value)} data-bug-link-input="" />
            </div>
            <SecondaryButton type="submit" className={besideField} disabled={props.linkBusy || !itemOk} data-bug-link="">{t('specs.tests.page.link')}</SecondaryButton>
            <p id={id('item-hint')} className="basis-full text-label-sm text-foreground/70">{itemLinked ? t('specs.tests.bugs.itemAlready', { key: itemKey }) : t('specs.tests.page.linkItemHint')}</p>
          </form>
          {answer.mayCreateWorkItem ? (
            <div className="flex flex-col items-start gap-1">
              <PrimaryButton onClick={props.onCreateWorkItem} disabled={props.linkBusy || full} data-bug-create-item="">{props.linkBusy ? t('specs.tests.bugs.creatingItem') : t('specs.tests.bugs.createItem')}</PrimaryButton>
              <p className="text-label-sm text-foreground/70">{t('specs.tests.bugs.createItemHint')}</p>
            </div>
          ) : (
            <p className="text-label-sm text-foreground/70" data-bug-create-item-denied="">{t('specs.tests.bugs.createItemDenied')}</p>
          )}
          {full && <p className="text-label-sm text-foreground/70" data-bug-items-full="">{t('specs.tests.bugs.errors.workItemsPerBug', { max: TEST_BUG_LIMITS.workItemsPerBug })}</p>}
          <TestsProblemNotice problem={props.linkProblem ?? null} />
        </div>
      )}
    </section>
  )
  const regression = (
    <section aria-labelledby={id('regression-h')} className={SPECS_SECTION} data-bug-regression={bug.regressionCases.length}>
      <h2 id={id('regression-h')} className={SPECS_HEADING}><FlaskConical aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.tests.bugs.regression.heading')}</h2>
      {bug.regressionCases.length === 0 ? (
        <p className="text-label-sm text-foreground/70" data-bug-regression-none="">{t('specs.tests.bugs.regression.none')}</p>
      ) : (
        <ul className={SPECS_LIST}>
          {bug.regressionCases.map((c) => {
            const n = Number(/^TC-(\d+)$/.exec(c.key)?.[1] ?? 0)
            return (
              <li key={c.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-label-sm" data-bug-regression-case={c.key} data-bug-regression-origin={c.origin}>
                {c.deleted || n === 0 ? <span className="font-mono line-through">{c.key}</span> : <ShellLink href={testCasePath(orgSlug, projectKey, n)} className="font-mono underline-offset-2 hover:underline">{c.key}</ShellLink>}
                <span className="min-w-0 flex-1 basis-40 break-words" {...nameProps(c.title, 200)} />
                {c.deleted ? <span className="text-foreground/70" data-bug-regression-deleted="">{t('specs.tests.bugs.itemDeleted')}</span> : <CaseStatusBadge status={c.status} />}
                <span className="text-foreground/70">{c.origin === 'created' ? t('specs.tests.bugs.regression.made') : t('specs.tests.bugs.regression.byAgent')}</span>
              </li>
            )
          })}
        </ul>
      )}
      {edit && (
        <div className="flex flex-col gap-3 border-t border-border pt-3" data-bug-regression-actions="">
          <div className="flex flex-col items-start gap-1">
            <PrimaryButton onClick={() => props.onCreateRegression?.()} disabled={props.regressionBusy || regressionFull} aria-describedby={id('regression-create-hint')} data-bug-regression-create="">
              {props.regressionBusy ? t('specs.tests.bugs.creatingItem') : t('specs.tests.bugs.regression.create')}
            </PrimaryButton>
            <p id={id('regression-create-hint')} className="text-label-sm text-foreground/70">{bug.execution ? t('specs.tests.bugs.regression.createHint', { key: bug.case?.key ?? '' }) : t('specs.tests.bugs.regression.createHintBlank')}</p>
          </div>
          {props.findCoveringShown && (
            <div className="flex flex-col items-start gap-1">
              <SecondaryButton onClick={(event) => props.onFindCovering?.(event.currentTarget)} disabled={regressionFull} aria-describedby={id('regression-find-hint')} data-bug-regression-find="">
                {t('specs.tests.bugs.regression.find')}
              </SecondaryButton>
              <p id={id('regression-find-hint')} className="text-label-sm text-foreground/70">{t('specs.tests.bugs.regression.findHint')}</p>
            </div>
          )}
          {regressionFull && <p className="text-label-sm text-foreground/70" data-bug-regression-full="">{t('specs.tests.bugs.errors.casesPerBug', { max: TEST_BUG_LIMITS.casesPerBug })}</p>}
          <TestsProblemNotice problem={props.regressionProblem ?? null} />
        </div>
      )}
    </section>
  )
  const discussion = (
    <section aria-labelledby={id('talk-h')} className={SPECS_SECTION} data-bug-discussion="">
      <h2 id={id('talk-h')} className={SPECS_HEADING}><MessageSquare aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.tests.page.discussion')}</h2>
      {comments.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.tests.page.noComments')}</p>}
      <ol className="flex flex-col gap-3 empty:hidden">
        {comments.map((c) => (
          <li key={c.id} className="flex flex-col gap-1.5 rounded-lg bg-sunken px-4 py-3" data-bug-comment={c.id} data-bug-comment-source={c.source}>
            <p className="flex flex-wrap items-center gap-2 text-label-sm text-foreground/70">
              <span className="font-medium text-foreground" {...nameProps(c.authorName ?? (c.source === 'person' ? t('specs.tests.assignee.former') : sourceWord(c.source, c.sourceRef)))} />
              {c.authorName && c.source !== 'person' && <span className="rounded bg-accent/10 px-1">{sourceWord(c.source, c.sourceRef)}</span>}
              <time dateTime={c.createdAt}>{relativeTime(c.createdAt, now, locale) ?? ''}</time>
            </p>
            <div className="min-w-0 break-words"><CommentMarkdown body={c.body} mentionLabel={(name) => name} /></div>
          </li>
        ))}
      </ol>
      {rights.comment && (
        <form
          className="flex flex-col gap-2"
          onKeyDown={sendWithKeys}
          onSubmit={(event) => {
            event.preventDefault()
            if (!comment.text.trim() || props.commentBusy) return
            void props.onComment(writtenComment(comment).trim()).then((ok) => {
              if (ok) emptyAtOnce(() => setComment((now) => commentSince(comment, now)))
            })
          }}
        >
          <label htmlFor={id('comment')} className={label}>{t('specs.tests.page.addComment')}</label>
          <textarea id={id('comment')} className={`${AREA} min-h-24`} value={comment.text} maxLength={TEST_LIMITS.commentChars + 100} onChange={(event) => { const text = event.target.value; setComment((now) => ({ ...now, text })) }} aria-describedby={id('comment-hint')} onPaste={pasteMarkdown} data-bug-comment-input="" />
          <PersonalDataHint text={comment.text} onHide={(text) => setComment((now) => ({ ...now, text }))} />
          <p id={id('comment-hint')} className="text-label-sm text-foreground/70">{t('specs.tests.page.commentHint', { max: TEST_LIMITS.commentChars })}</p>
          <div className="flex flex-wrap items-end gap-2">
            {people.length > 0 && (
              <>
                <div className="flex min-w-0 max-w-full flex-col gap-1.5">
                  <label htmlFor={id('mention')} className={label}>{t('specs.tests.page.mention')}</label>
                  <select id={id('mention')} className={`${FIELD} !w-56 max-w-full`} value={mention} onChange={(event) => setMention(event.target.value)} data-bug-mention-pick="">
                    <option value="">{t('specs.tests.page.mentionNone')}</option>
                    {people.filter((p) => !p.accountDeleted).map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
                  </select>
                </div>
                <SecondaryButton
                  className={besideField}
                  disabled={!mention}
                  onClick={() => {
                    const p = people.find((x) => x.userId === mention)
                    if (!p) return
                    setComment((now) => appendMention(now, { userId: p.userId, name: p.displayName ?? t('specs.tests.assignee.unnamed') }))
                    setMention('')
                  }}
                  data-bug-mention-add=""
                >
                  {t('specs.tests.page.insertMention')}
                </SecondaryButton>
              </>
            )}
            <PrimaryButton type="submit" className={`${besideField} ms-auto`} disabled={!comment.text.trim() || props.commentBusy} data-bug-comment-post="">{props.commentBusy ? t('specs.tests.page.posting') : t('specs.tests.page.postComment')}</PrimaryButton>
          </div>
          <TestsProblemNotice problem={props.commentProblem ?? null} />
        </form>
      )}
    </section>
  )
  const history = (
    <section aria-labelledby={id('history-h')} className={SPECS_SECTION} data-bug-history="">
      <div className="flex items-center justify-between gap-2">
        <h2 id={id('history-h')} className={SPECS_HEADING}><History aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.tests.page.history')}</h2>
        <SecondaryButton aria-expanded={showLogs} aria-controls={id('history-list')} onClick={() => setShowLogs(!showLogs)} data-bug-logs="">
          {showLogs ? t('specs.tests.page.hideLogs') : t('specs.tests.page.showLogs')}
        </SecondaryButton>
      </div>
      <ol id={id('history-list')} hidden={!showLogs} className="divide-y divide-border border-t border-border text-label-sm">
        {events.map((event) => {
          const line = bugHistoryLine(event, bug.workItems, { status: statusWord, person })
          const who = event.actorUserId ? (event.actorName ?? person(event.actorUserId)) : sourceWord(event.source, event.sourceRef)
          return (
            <li key={event.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-2.5" data-bug-event={event.field} data-bug-event-source={event.source}>
              <span className="font-medium" {...nameProps(who)} />
              {event.actorUserId && event.source !== 'person' && <span className="rounded bg-accent/10 px-1">{sourceWord(event.source, event.sourceRef)}</span>}
              <span className="min-w-0 break-words">{t(line.key, line.values)}</span>
              <time dateTime={event.at} className="ms-auto text-foreground/70">{relativeTime(event.at, now, locale) ?? ''}</time>
            </li>
          )
        })}
      </ol>
    </section>
  )

  return (
    <article className="@container flex min-w-0 flex-col gap-4" data-test-bug={bug.key} data-bug-version={bug.version} data-bug-current-status={bug.status} aria-busy={saving}>
      {props.flash && <div aria-live="polite">{props.flash}</div>}
      {problem && (
        <div className="sticky top-2 z-20 flex flex-col gap-2 rounded-md border border-border bg-background p-2 shadow-minimal" data-bug-problem={problem.conflict ? 'conflict' : 'failed'}>
          <Notice>{problem.conflict ? t(problem.key, problem.values) : `${t('specs.tests.errors.notSaved')} ${t(problem.key, problem.values)}`}</Notice>
          {props.unstored && !problem.faults && <NotStored fields={unstoredBug(props.unstored, t)} />}
          <div className="flex flex-wrap gap-2">
            {problem.conflict ? (
              <PrimaryButton onClick={props.onReloadAndApply} data-bug-reload-apply="">{t('specs.tests.page.reloadAndApply')}</PrimaryButton>
            ) : (
              !problem.faults && (problem.retryable ?? true) && <SecondaryButton onClick={props.onRetry} data-bug-retry="">{t('specs.tests.page.retry')}</SecondaryButton>
            )}
            {props.onDiscard && <SecondaryButton onClick={props.onDiscard} data-bug-discard="">{t('specs.tests.page.discard')}</SecondaryButton>}
          </div>
        </div>
      )}

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] @4xl:grid-rows-[auto_1fr]">
        <div className="flex min-w-0 flex-col gap-4">
          {description}
          {evidence}
        </div>
        <div className="@container flex min-w-0 flex-col gap-4 @4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-1" data-bug-beside="">
          {fields}
          {workItems}
          {regression}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {props.attachments}
          {discussion}
          {history}
        </div>
      </div>

    </article>
  )
}

interface BugState {
  status: 'loading' | 'ready' | 'notFound' | 'error'
  answer: TestBugAnswer | null
  error: unknown
}

/** The page's work: finding the bug by its number, reads, saves with the version, promotion, the discussion. */
/** What the page's bar has: the status, the way back, and **Delete** for those who look after the tests. */
export function bugInBar(t: TFunction, { bug, mayDelete, path, backPath, saving, onDelete }: { bug: Pick<TestBug, 'status'> | null; mayDelete: boolean; path: string; backPath: string; saving: boolean; onDelete(): void }): OwnInBar {
  return {
    state: bug && { label: t(BUG_STATUS_KEYS[bug.status]), tone: BUG_STATUS_TONES[bug.status] },
    link: bug && path,
    entries: [
      { id: 'back', label: t('specs.tests.bugs.back'), icon: ArrowLeft, href: backPath, data: { 'data-bug-back': '' } },
      mayDelete && { id: 'delete', label: t('specs.tests.bugs.delete'), icon: Trash2, danger: true, busy: saving, data: { 'data-bug-delete': '' }, onSelect: onDelete },
    ],
  }
}

function BugController({ org, project, number, client }: { org: CurrentOrg; project: SpecProjectDetail; number: number; client: SpecsClient }) {
  const { t } = useTranslation()
  const [state, setState] = useState<BugState>({ status: 'loading', answer: null, error: null })
  const [saving, setSaving] = useState(false)
  const turns = useSaveTurns<BugChange, TestsProblem>([['status', 'declinedReason']])
  const [problem, setProblem] = useState<TestsProblem | null>(null)
  const [drawn, drawAnew] = useDrawnAnew('[data-bug-field="title"]')
  const [linkBusy, setLinkBusy] = useState(false)
  const [linkProblem, setLinkProblem] = useState<TestsProblem | null>(null)
  const [flash, setFlash] = useState<{ key: string } | null>(null)
  const [commentBusy, setCommentBusy] = useState(false)
  const [commentProblem, setCommentProblem] = useState<TestsProblem | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [regressionBusy, setRegressionBusy] = useState(false)
  const [regressionProblem, setRegressionProblem] = useState<TestsProblem | null>(null)
  // TST-7: Find covering case, while Ask the agent, its writes, the Tests tab and drafting test cases are on; not for a guest (SGN-10)
  const findOn = [useFlag('specs.agent_chat', org.orgId), useFlag('specs.agent_writes', org.orgId), useFlag('specs.tests', org.orgId), useFlag('specs.agent_test_cases', org.orgId), !project.guest].every(Boolean)
  const bugId = state.answer?.bug.id ?? null
  const key = `BUG-${number}`
  const [events, eventList] = usePagedList<TestBugEvent>(`test-bug-events:${org.orgId}:${bugId ?? key}`, (cursor) =>
    bugId ? client.call('specs.testBugs.history', { params: { orgId: org.orgId, bugId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } }) : Promise.resolve({ items: [], nextCursor: null }),
  )
  const [comments, commentList] = usePagedList<TestComment>(`test-bug-comments:${org.orgId}:${bugId ?? key}`, (cursor) =>
    bugId ? client.call('specs.testBugs.comments', { params: { orgId: org.orgId, bugId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } }) : Promise.resolve({ items: [], nextCursor: null }),
  )
  const members = useProjectMembers(client, org.orgId, project.id)
  const alive = useRef(true)
  const linking = useRef(false)
  const regressing = useRef(false)
  const commentSending = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const order = useAnswerOrder()
  const load = useCallback(async (): Promise<TestBugAnswer | null> => {
    const counts = order.ask()
    try {
      let id = bugId
      if (!id) {
        const page = await client.call('specs.testBugs.list', { params: { orgId: org.orgId, projectId: project.id }, query: { q: key, limit: 1 } })
        id = page.items.find((b) => b.number === number)?.id ?? null
        if (!id) {
          if (alive.current) setState((s) => ({ ...s, status: 'notFound' }))
          return null
        }
      }
      const answer = await client.call('specs.testBugs.get', { params: { orgId: org.orgId, bugId: id } })
      // a bug of another project of the organisation is not this page's
      if (answer.bug.projectId !== project.id) {
        if (alive.current) setState((s) => ({ ...s, status: 'notFound' }))
        return null
      }
      if (alive.current && counts()) setState({ status: 'ready', answer, error: null })
      return answer
    } catch (error) {
      const p = testsProblem(error)
      if (alive.current && counts()) setState((s) => ({ ...s, status: p.gone || (p.notAllowed && !s.answer) ? 'notFound' : s.answer ? 'ready' : 'error', error }))
      return null
    }
  }, [bugId, client, key, number, order, org.orgId, project.id])

  useEffect(() => {
    void load()
    // the bug is found once by its number; afterwards by its id
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!bugId) return
    void eventList.refresh()
    void commentList.refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bugId])

  useProjectEvents(org.orgId, project.id, () => {
    if (!bugId || saving || linkBusy) return
    void load()
    void eventList.refresh()
    void commentList.refresh()
  })

  /** After an answer of a change: the page shows the bug as the API answered, and its history again. */
  const settled = (answer: TestBugAnswer) => {
    order.changed()
    setState({ status: 'ready', answer, error: null })
    void eventList.refresh()
  }

  /** A failed change: a bug deleted meanwhile is gone; a work item gone meanwhile reads the bug again. */
  const failed = (error: unknown, set: (p: TestsProblem) => void) => {
    const p = testsProblem(error)
    if (p.gone || p.madeMeanwhile) void load()
    if (p.gone) return
    set(p.conflict ? { ...p, key: 'specs.tests.bugs.errors.versionConflict' } : p)
  }

  /** False when the API does not take the words (422): their form stays open. Any other failure keeps the change for Retry. */
  const send = async (change: BugChange, version: number): Promise<boolean> => {
    if (!bugId) return false
    const params = { orgId: org.orgId, bugId }
    const store = (named: number) => sendUnlessSo(change, () => client.call('specs.testBugs.update', { params, body: { ...change, version: named } }), () => client.call('specs.testBugs.get', { params }))
    if (!turns.unstored) setProblem(null)
    setSaving(true)
    setFlash(null)
    let isTaken = true
    await turns.take(async () => {
      try {
        const named = turns.version(version)
        const answer = await store(named)
        turns.stored(named, answer.bug.version)
        if (!alive.current) return true
        settled(answer)
        turns.settled(change)
        setProblem(toAnswer(turns.reasons))
        return true
      } catch (error) {
        if (!alive.current) {
          const again = () => store(turns.version(version))
          tellRefused({ orgId: org.orgId, name: key, path: testBugPath(org.slug, project.key, number) }, error, testsProblem, again)
          return false
        }
        // a conflict before it is still to be answered, and its answer sends this one too
        const isSecond = turns.unstored !== null
        const reasons: TestsProblem[] = []
        failed(error, (p) => {
          reasons.push(p)
          setProblem((before) => (isSecond && before?.conflict ? before : p))
        })
        turns.refused(change, version, ...reasons)
        isTaken = statusOf(error) !== 422
        return false
      }
    })
    if (alive.current && !turns.busy) setSaving(false)
    return isTaken
  }

  const link = async (body: { workItem: string } | { create: true }): Promise<boolean> => {
    if (!bugId || linking.current) return false
    linking.current = true
    setLinkBusy(true)
    setLinkProblem(null)
    setFlash(null)
    try {
      const before = new Set(state.answer?.bug.workItems.map((w) => w.id) ?? [])
      // somebody else may have pressed Create a work item meanwhile: one is enough, and this person is told
      const answer = await client.call('specs.testBugs.linkWorkItem', { params: { orgId: org.orgId, bugId }, body: 'create' in body ? { create: true, seen: [...before] } : body })
      if (!alive.current) return true
      settled(answer)
      const made = 'create' in body ? answer.bug.workItems.find((w) => !before.has(w.id)) : undefined
      if (made) setFlash({ key: made.key })
      return true
    } catch (error) {
      if (alive.current) failed(error, setLinkProblem)
      return false
    } finally {
      linking.current = false
      if (alive.current) setLinkBusy(false)
    }
  }

  const unlink = async (workItemId: string) => {
    if (!bugId || linking.current) return
    linking.current = true
    setLinkBusy(true)
    setLinkProblem(null)
    setFlash(null)
    try {
      const answer = await unlessGone(client.call('specs.testBugs.unlinkWorkItem', { params: { orgId: org.orgId, bugId, workItemId } }))
      if (!alive.current) return
      if (answer) settled(answer)
      else await load()
    } catch (error) {
      if (alive.current) failed(error, setLinkProblem)
    } finally {
      linking.current = false
      if (alive.current) setLinkBusy(false)
    }
  }

  /** TST-7: Create regression test makes the Draft case and opens it; one case for a double press. */
  const createRegression = async () => {
    const leadOn = wayFromHere()
    if (!bugId || regressing.current) return
    regressing.current = true
    setRegressionBusy(true)
    setRegressionProblem(null)
    setFlash(null)
    try {
      const made = await client.call('specs.testBugs.regressionCase', { params: { orgId: org.orgId, bugId } })
      leadOn(testCasePath(org.slug, project.key, made.testCase.number))
    } catch (error) {
      if (alive.current) failed(error, setRegressionProblem)
    } finally {
      regressing.current = false
      if (alive.current) setRegressionBusy(false)
    }
  }

  const answer = state.answer
  const bug = answer?.bug ?? null
  // the agent reads the bug first (AGT-1's context)
  useAgentContext(bug ? { context: { kind: 'testBug', bugId: bug.id }, label: `${bug.key} ${bug.displayTitle || bug.key}` } : null)
  const loadProblem = state.status === 'error' ? testsProblem(state.error) : null
  useShownAs(bug && (bug.displayTitle || bug.key))
  if (state.status === 'notFound') return <NotFoundPage />
  const title = bug ? (
    <span className="flex min-w-0 flex-wrap items-baseline gap-2">
      <span className="font-mono">{bug.key}</span>
      <span className="min-w-0 break-words" data-bug-title="" {...nameProps(bug.displayTitle || bug.key, 300)} />
      <BugStatusBadge status={bug.status} />
    </span>
  ) : (
    key
  )
  const own = bugInBar(t, { bug, mayDelete: answer !== null && testsRights(answer.allowed).manage, path: testBugPath(org.slug, project.key, number), backPath: testBugsPath(org.slug, project.key), saving, onDelete: () => setDeleting(true) })

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="tests" title={title} own={{ ...own, waits: state.status === 'loading' }}>
      {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.tests.bugs.loadingOne')} />}
      {state.status === 'error' && (
        <div className="flex flex-col items-start gap-2">
          <TestsProblemNotice problem={loadProblem} stays />
          {/* Retry only where it may help: not while Tests are off, nor for a refusal */}
          {loadProblem && !loadProblem.silent && !loadProblem.notAllowed && loadProblem.key !== 'specs.tests.errors.disabled' && (
            <SecondaryButton onClick={() => void load()} data-bug-load-retry="">{t('specs.project.retry')}</SecondaryButton>
          )}
        </div>
      )}
      {answer && bug && (
        <TestBugView
          key={drawn}
          orgSlug={org.slug}
          projectKey={project.key}
          answer={answer}
          events={events.items}
          comments={comments.items}
          people={members.map((m) => ({ userId: m.userId, displayName: m.displayName, role: roleThatCounts(m), accountDeleted: m.accountDeleted }))}
          now={serverNow()}
          saving={saving}
          problem={problem}
          flash={
            flash ? (
              <Notice tone="info">
                <span data-bug-item-made={flash.key}>
                  {t('specs.tests.bugs.itemMadeNotice', { key: flash.key })}{' '}
                  <ShellLink href={workItemPath(org.slug, project.key, flash.key)} className="underline underline-offset-2">{t('specs.tests.bugs.openItem', { key: flash.key })}</ShellLink>
                </span>
              </Notice>
            ) : null
          }
          linkBusy={linkBusy}
          linkProblem={linkProblem}
          commentBusy={commentBusy}
          commentProblem={commentProblem}
          attachments={<ItemAttachments orgId={org.orgId} projectId={project.id} itemId={bug.id} itemKey={bug.key} panel canWrite={testsRights(answer.allowed).write} client={client} targetType="test_bug" />}
          onChange={(change, version = bug.version) => send(change, version)}
          unstored={turns.unstored?.change ?? null}
          onRetry={() => {
            setProblem(null)
            if (turns.unstored) void send(turns.unstored.change, turns.unstored.version)
          }}
          onReloadAndApply={() => {
            const open = turns.unstored
            setProblem(null)
            void (async () => {
              const fresh = await load()
              if (!open) return
              if (!fresh) return setProblem(problem)
              await send(open.change, fresh.bug.version)
            })()
          }}
          onDiscard={turns.unstored ? () => {
            turns.forget()
            setProblem(null)
            drawAnew()
          } : undefined}
          onLink={(workItem) => link({ workItem })}
          onCreateWorkItem={() => void link({ create: true })}
          onUnlink={(workItemId) => void unlink(workItemId)}
          onComment={async (body) => {
            // one comment for a double press, before the button turns off
            if (commentSending.current) return false
            commentSending.current = true
            setCommentBusy(true)
            setCommentProblem(null)
            try {
              await client.call('specs.testBugs.comment', { params: { orgId: org.orgId, bugId: bug.id }, body: { body } })
              await commentList.refresh()
              return true
            } catch (error) {
              if (alive.current) failed(error, setCommentProblem)
              return false
            } finally {
              commentSending.current = false
              if (alive.current) setCommentBusy(false)
            }
          }}
          regressionBusy={regressionBusy}
          regressionProblem={regressionProblem}
          findCoveringShown={findOn}
          onCreateRegression={() => void createRegression()}
          onFindCovering={(from) => {
            const request = t('specs.tests.bugs.regression.findRequest', { key: bug.key, title: requestTitle(bug.displayTitle || bug.key) })
            void draftTestCasesWithAgent({ orgId: org.orgId, projectId: project.id, request, from })
          }}
        />
      )}
      {bug && deleting && (
        <ConfirmDialog
          name="delete-test-bug"
          title={t('specs.tests.bugs.deleteTitle', { key: bug.key })}
          description={t('specs.tests.bugs.deleteDescription', { key: bug.key })}
          confirmLabel={t('specs.tests.bugs.delete')}
          busyLabel={t('specs.tests.delete.deleting')}
          danger
          describe={(error) => testsProblem(error)}
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            const leadOn = wayFromHere()
            await unlessGone(client.call('specs.testBugs.delete', { params: { orgId: org.orgId, bugId: bug.id } }))
            leadOn(testBugsPath(org.slug, project.key), { isGone: true })
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function TestBugPage({ projectKey, number, client = platform }: { projectKey: string; number: number; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <BugController key={`${org.orgId}:${project.id}:${number}`} org={org} project={project} number={number} client={client} />} />
}
