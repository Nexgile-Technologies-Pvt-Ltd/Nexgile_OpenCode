/**
 * A test case's page, `/o/:orgSlug/specs/:projectKey/tests/cases/:number` (TST-1.2): title, status, default assignee,
 * labels, description and preconditions (Markdown), the steps, the work items and acceptance criteria it checks, its
 * files, the discussion and the history.
 *
 * - Every field is a native control with a label, usable with the keyboard alone. A select saves on change, the title
 *   when it is left or Enter is pressed (Escape goes back); Markdown sections and the steps open an editor with Save
 *   and Discard. People without `tests.write` see the same page without the controls.
 * - Each save sends the `version` the page read. A `version_conflict` keeps the person's change and offers "Reload and
 *   apply my change again"; any other failure keeps the change on the page with Retry. A 422 names the field (no Retry:
 *   the field is fixed instead).
 * - The steps editor adds, reorders and removes steps; it checks them as the API does before saving.
 * - Work items are linked by key (`NEX-12`); criteria with a picker of the project's specs and their criteria, each
 *   with its text. A criterion the spec no longer has shows "Not in the spec any more".
 * - The rules of feature documents that it checks (`CaseRules`, DBR-7): the agent's proposals are accepted or declined here too.
 * - SCP-10: in a project with variants, for which of them the case is, and its latest result for each (`CaseVariants`).
 * - Files: `ItemAttachments` with the target `test_case`; then the case's runs (`CaseRuns`, TST-3.3). The discussion
 *   takes mentions of project members (SPC-05's `@[Name](user:<id>)`); comments and Markdown are drawn as elements,
 *   never as HTML.
 * - The history is folded behind **Show logs**. Admins and owners delete the case after a confirmation.
 * - The page reads the case again when SPC-02's project event stream says something changed.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { emptyAtOnce } from '@nexgile/ui/after-sending'
import { ArrowLeft, Bug, ClipboardCheck, Clock3, FileText, History, Link2, ListChecks, ListOrdered, MessageSquare, Pencil, Plus, Trash2 } from 'lucide-react'
import {
  CRITERION_REF_PATTERN,
  criterionRef,
  TEST_CASE_STATUSES,
  TEST_LIMITS,
  type SpecProjectDetail,
  type TestCase,
  type TestCaseEvent,
  type TestCaseOrigin,
  type TestCaseStatus,
  type TestComment,
  type TestsAction,
  type TestSpecCriterion,
} from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useKeptOpen } from '../../shell/kept-place'
import { unlessGone } from '../specs-errors'
import { relativeTime } from '../../cloud/agents/relative-time'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { usePagedList } from '../../settings/components/use-paged-list'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { wayFromHere } from '../../shell/router'
import { useSession } from '../../shell/session'
import { CommentMarkdown } from '../comments/markdown'
import { appendMention, commentSince, NO_COMMENT, writtenComment, type ShownComment } from '../comments/model'
import { ShellLink, SkeletonRows } from '../components/parts'
import type { OwnInBar } from '../components/FrameBar'
import { ProjectFrame } from '../components/ProjectFrame'
import { sendWithKeys } from '../components/send-with-keys'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { tellRefused } from '../components/unsaved-elsewhere'
import { useHeldRights } from '../hooks/use-own-rights'
import { useProjectEvents, useSpecsByName, type SpecsClient } from '../hooks/useSpecsProject'
import { sendUnlessSo } from '../hooks/already-so'
import { useAnswerOrder } from '../hooks/answer-order'
import { toAnswer, useDrawnAnew, useSaveTurns } from '../hooks/save-turns'
import { useFieldDraft } from '../hooks/useFieldDraft'
import { useTextVersion } from '../hooks/useTextVersion'
import { ItemAttachments } from '../items/ItemAttachments'
import { pasteMarkdown } from '../markdown-paste'
import { CaseRules } from './CaseRules'
import { CaseTestData } from './data/CaseTestData'
import { CaseRuns } from './CaseRuns'
import { CaseVariants } from './CaseVariants'
import { writtenMarkWords } from '../variants/model'
import { useProjectVariants } from '../variants/project-variants'
import { WithProject } from '../pages/WithProject'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import { onPartsOnly, roleThatCounts, seesLess } from '../permissions'
import { useProjectMembers } from '../project-people'
import { askPath, specPath, testBugPath, testCasePath, testsPath, workItemPath } from '../paths'
import { testsProblem, type TestsProblem } from './errors'
import { caseFaults, draftedFromChat, draftsOf, faultOf, historyLine, parseLabelLine, reapplyCase, sameSteps, SOURCE_KEYS, STATUS_KEYS, stepsOf, testsRights, type CaseChange, type CaseFault, type StepDraft, type TestsRights } from './model'
import { NotStored, unstoredCase } from './NotStored'
import { WRITER_ROLES } from './TestCasesPage'
import { BugStatusBadge } from './bug-parts'
import { AREA, CaseStatusBadge, FIELD, FieldFault, LabelChips, OriginKey, StepsEditor, TestsProblemNotice } from './parts'
import './test-case.css'

const ITEM_KEY = /^[A-Z][A-Z0-9]{1,5}-[1-9][0-9]{0,8}$/
const label = 'text-label-sm font-medium text-foreground'
const heading = 'flex min-w-0 items-center gap-2 text-label-lg font-semibold'
const icon = 'size-4 shrink-0 text-accent'
const editButton = 'gap-1.5 px-3 text-label-sm'
const panel = `${SPECS_PANEL} case-panel flex min-w-0 flex-col gap-3`
const pair = `${SPECS_PANEL} case-pair`
const linkSelect = `${FIELD} select-long-label truncate [--select-line:2.25rem]`

function criterionLabel(criterion: TestSpecCriterion): string {
  return `${criterion.id} · ${criterion.text}`
}

export interface Person {
  userId: string
  displayName: string | null
  role?: string
  /** Named where they are, and offered no more. */
  accountDeleted?: true | undefined
}

export interface TestCaseViewProps {
  orgSlug: string
  projectKey: string
  testCase: TestCase
  allowed: readonly TestsAction[]
  events: readonly TestCaseEvent[]
  comments: readonly TestComment[]
  /** The project's members (assignees are those who may write cases; anyone may be mentioned). */
  people: readonly Person[]
  specs: readonly { id: string; slug: string; title: string }[]
  now: number
  saving?: boolean
  problem?: TestsProblem | null
  /** The criteria of the spec picked in the criteria picker (null while none is picked or it loads). */
  criteria?: { specId: string; items: readonly TestSpecCriterion[] | null; failed: boolean } | null
  commentBusy?: boolean
  commentProblem?: TestsProblem | null
  /** SPC-17: the Attachments section. */
  attachments?: ReactNode
  /** The rules it checks (DBR-7). */
  rules?: ReactNode
  /** The rows of test data that it uses (OLD-8). */
  testData?: ReactNode
  /** The case in every run (TST-3.3). */
  runs?: ReactNode
  /** SCP-10: the variants of the project; none in a project without them. */
  variants?: ProjectVariants
  /** The signed-in person's id: the chat a case was drafted in links for its creator only (TST-2.2). */
  me?: string | null
  /** `version` when the change is to a text that was open while the page read itself again. */
  onChange(change: CaseChange, version?: number): void
  /** What was not stored. */
  unstored?: CaseChange | null
  onRetry(): void
  onReloadAndApply(): void
  /** Gives up what was not stored; without it there is nothing to give up. */
  onDiscard?: (() => void) | undefined
  /** The title is what it was again, after one that was refused. */
  onTitleBack(): void
  onPickSpec(specId: string | null): void
  onComment(body: string): Promise<boolean>
}

/** Where the case came from (DBR-7). What it was linked to there is text of the other tool: nothing here follows it. */
function OriginNote({ origin, now }: { origin: TestCaseOrigin; now: number }) {
  const { t, i18n } = useTranslation()
  return (
    <div className="col-span-full flex min-w-0 flex-col gap-0.5 border-t border-border pt-3 text-label-sm" data-case-imported={origin.key}>
      <p className="min-w-0 wrap-anywhere">
        <span className="font-medium">{t('specs.tests.origin.title')}</span> <OriginKey origin={origin} />
        {origin.folder && <> · <bdi data-case-imported-folder="">{origin.folder}</bdi></>}
        {' · '}
        <time dateTime={origin.importedAt} className="text-foreground/70">{relativeTime(origin.importedAt, now, i18n.language || 'en') ?? ''}</time>
      </p>
      {origin.refs && <p className="min-w-0 text-foreground/70 wrap-anywhere" data-case-imported-refs="">{t('specs.tests.origin.refs')} <bdi>{origin.refs}</bdi></p>}
    </div>
  )
}

function Row({ id, name, children }: { id: string; name: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={label}>{name}</label>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** A one-line text that saves when it is left or Enter is pressed, and goes back with Escape. */
function TextSave({ id, value, version, invalid, describedBy, onSave, onBack }: { id: string; value: string; version: number; invalid?: boolean; describedBy?: string; onSave(next: string, version: number): void; /** It is what it was again, after a text that was refused. */ onBack(): void }) {
  const field = useFieldDraft(value, version)
  const back = () => {
    field.back()
    if (invalid) onBack()
  }
  const commit = () => {
    const next = field.draft.trim()
    if (field.isAsBefore() || next === value.trim()) return back()
    if (field.isSent(next)) return
    field.send(next)
    onSave(next, field.version)
  }
  return (
    <input
      id={id}
      className={`${FIELD} ${invalid ? 'border-destructive' : ''}`}
      value={field.draft}
      data-is-stored={field.isStored ? '' : undefined}
      maxLength={TEST_LIMITS.titleChars + 50}
      aria-invalid={invalid ? true : undefined}
      aria-describedby={describedBy}
      onChange={(event) => field.type(event.target.value)}
      onBlur={commit}
      enterKeyHint="done"
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
        if (event.key === 'Escape') back()
      }}
      data-case-field="title"
    />
  )
}

/** A Markdown section: drawn, with Edit for people who may write cases. */
function MarkdownSection({ id, title, value, version, field, canEdit, saving, onSave }: { id: string; title: string; value: string; version: number; field: 'description' | 'preconditions'; canEdit: boolean; saving: boolean; onSave(next: string, version: number): void }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const textVersion = useTextVersion(value, version, editing)
  const [draft, setDraft] = useState(value)
  const [faults, setFaults] = useState<CaseFault[]>([])
  useEffect(() => {
    if (!editing) setDraft(value)
  }, [editing, value])
  const fault = faultOf(faults, field)
  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col" data-case-section={field}>
      <div className="flex items-center justify-between gap-2">
        <h2 id={`${id}-h`} className={heading}>
          {field === 'description' ? <FileText aria-hidden="true" className={icon} /> : <ClipboardCheck aria-hidden="true" className={icon} />}
          {title}
        </h2>
        {canEdit && !editing && (
          <SecondaryButton className={editButton} onClick={() => setEditing(true)} aria-label={t('specs.tests.page.editSection', { section: title })} data-case-edit={field}>
            <Pencil aria-hidden="true" className="size-3.5" />
            {t('specs.tests.page.edit')}
          </SecondaryButton>
        )}
      </div>
      {editing ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            const found = caseFaults({ [field]: draft })
            setFaults(found)
            if (found.length > 0) return
            onSave(draft, textVersion)
            setEditing(false)
          }}
        >
          <label htmlFor={`${id}-input`} className="sr-only">{title}</label>
          <textarea
            id={`${id}-input`}
            className={`${AREA} min-h-28 font-mono ${fault ? 'border-destructive' : ''}`}
            value={draft}
            aria-invalid={fault ? true : undefined}
            aria-describedby={[`${id}-hint`, fault ? `${id}-fault` : null].filter(Boolean).join(' ')}
            onChange={(event) => setDraft(event.target.value)}
            onPaste={pasteMarkdown}
            data-case-input={field}
          />
          <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.field.markdownHint')}</p>
          <FieldFault id={`${id}-fault`} fault={fault} />
          <div className="flex flex-wrap items-center gap-2">
            <PrimaryButton type="submit" disabled={saving} data-case-save={field}>{t('specs.tests.page.save')}</PrimaryButton>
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
      ) : value.trim() === '' ? (
        <p className="text-label-sm text-foreground/70">{t('specs.tests.page.empty')}</p>
      ) : (
        <div className="min-w-0 break-words" data-case-markdown={field}>
          <CommentMarkdown body={value} mentionLabel={(name) => name} />
        </div>
      )}
    </section>
  )
}

/** A single numbered list, with shared column headings when both columns fit. */
function StepsSection({ id, testCase, canEdit, saving, onSave }: { id: string; testCase: TestCase; canEdit: boolean; saving: boolean; onSave(next: StepDraft[], version: number): void }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const textVersion = useTextVersion(JSON.stringify(testCase.steps), testCase.version, editing)
  const [drafts, setDrafts] = useState<StepDraft[]>(() => draftsOf(testCase.steps))
  const [faults, setFaults] = useState<CaseFault[]>([])
  useEffect(() => {
    if (!editing) setDrafts(draftsOf(testCase.steps))
  }, [editing, testCase.steps])
  const columns = (
    <div aria-hidden="true" className="case-step-columns hidden py-2.5 text-label-sm font-medium text-muted-foreground min-w-0 flex-1">
      <span className="text-center">#</span>
      <span>{t('specs.tests.steps.action')}</span>
      <span>{t('specs.tests.steps.expected')}</span>
    </div>
  )
  return (
    <section aria-labelledby={`${id}-h`} className={SPECS_PANEL} data-case-steps="">
      {/* the steps begin the page: their heading and the names of the columns share one line */}
      <div className={!editing ? 'case-step-head' : 'flex flex-wrap items-center justify-between gap-2 px-[var(--case-inset)] py-3'}>
        <h2 id={`${id}-h`} className={heading}>
          <ListOrdered aria-hidden="true" className={icon} />
          {t('specs.tests.field.steps')}
          {!editing && <span aria-hidden="true" className="rounded-full bg-sunken px-2 py-0.5 text-label-sm font-medium text-muted-foreground tabular-nums">{formatNumber(testCase.steps.length)}</span>}
        </h2>
        {!editing && columns}
        {canEdit && !editing && (
          <SecondaryButton className={editButton} onClick={() => setEditing(true)} data-case-edit="steps">
            <Pencil aria-hidden="true" className="size-3.5" />
            {t('specs.tests.page.editSteps')}
          </SecondaryButton>
        )}
      </div>
      {editing ? (
        <form
          className="flex min-w-0 flex-col gap-3 border-t border-border p-[var(--case-inset)] [&_legend]:sr-only"
          onSubmit={(event) => {
            event.preventDefault()
            const found = caseFaults({ steps: stepsOf(drafts) })
            setFaults(found)
            if (found.length > 0) return
            if (!sameSteps(stepsOf(drafts), testCase.steps)) onSave(drafts, textVersion)
            setEditing(false)
          }}
        >
          <StepsEditor steps={drafts} faults={faults} busy={saving} onChange={setDrafts} />
          <div className="flex flex-wrap items-center gap-2">
            <PrimaryButton type="submit" disabled={saving} data-case-save="steps">{t('specs.tests.page.saveSteps')}</PrimaryButton>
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
        <>
          <ol className="divide-y divide-border" data-case-step-list="">
            {testCase.steps.map((step, index) => (
              <li key={index} className="hover:bg-fill-hover" data-case-step={index + 1}>
                <span className="grid h-6 place-items-center rounded-md bg-accent-tint text-label-sm font-medium text-accent tabular-nums" aria-hidden="true">{index + 1}</span>
                <div className="min-w-0">
                  <p className="sr-only">{t('specs.tests.steps.number', { n: index + 1 })}</p>
                  <p className="case-step-label mb-1 text-label-sm font-medium text-muted-foreground">{t('specs.tests.steps.action')}</p>
                  <CommentMarkdown body={step.action} mentionLabel={(name) => name} />
                </div>
                <div className="min-w-0">
                  <p className="case-step-label mb-1 text-label-sm font-medium text-muted-foreground">{t('specs.tests.steps.expected')}</p>
                  <CommentMarkdown body={step.expected} mentionLabel={(name) => name} />
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  )
}

export function TestCaseView(props: TestCaseViewProps) {
  const { orgSlug, projectKey, testCase: tc, events, comments, people, specs, now, saving = false, problem = null, variants = [] } = props
  const { t, i18n } = useTranslation()
  const uid = useId()
  const id = (name: string) => `${uid}-${name}`
  const rights: TestsRights = testsRights(useHeldRights(props.allowed))
  const edit = rights.write
  const locale = i18n.language || 'en'
  const drafted = draftedFromChat(tc, props.me ?? null, askPath(orgSlug, projectKey))
  const names = useMemo(() => new Map(people.map((p) => [p.userId, p.displayName])), [people])
  const person = useCallback((userId: string) => names.get(userId) ?? t('specs.tests.assignee.former'), [names, t])
  const writers = people.filter((p) => !p.role || WRITER_ROLES.includes(p.role))
  const [labelDraft, setLabelDraft] = useState('')
  const [itemDraft, setItemDraft] = useState('')
  const [pickedSpec, setPickedSpec] = useState('')
  const [pickedCriterion, setPickedCriterion] = useState('')
  const [comment, setComment] = useState<ShownComment>(NO_COMMENT)
  const [mention, setMention] = useState('')
  const [showLogs, setShowLogs] = useKeptOpen('logs')
  const titleFault = problem?.faults ? faultOf(problem.faults, 'title') : undefined
  const itemKey = itemDraft.trim().toUpperCase()
  const itemOk = ITEM_KEY.test(itemKey) && !tc.workItems.some((w) => w.key === itemKey) && tc.workItems.length < TEST_LIMITS.workItemsPerCase
  const labelsToAdd = parseLabelLine(labelDraft).filter((n) => !tc.labels.some((l) => l.name.toLowerCase() === n.toLowerCase()))
  const picked = specs.find((s) => s.id === pickedSpec) ?? null
  const criteria = props.criteria && props.criteria.specId === pickedSpec ? props.criteria : null
  const pickable = (criteria?.items ?? []).filter((c) => picked && CRITERION_REF_PATTERN.test(criterionRef(picked.slug, c.id)) && !tc.criteria.some((x) => x.ref === criterionRef(picked.slug, c.id)))
  const selectedCriterion = pickable.find((c) => c.id === pickedCriterion)
  const assigneeId = tc.defaultAssignee?.id ?? ''
  const assigneeKnown = !assigneeId || writers.some((p) => p.userId === assigneeId)
  // what is written before the steps stands before them; nothing jumps while somebody writes the first of it
  const [textsFirst] = useState(() => tc.description.trim() !== '' || tc.preconditions.trim() !== '')
  const statusWord = (s: string) => ((TEST_CASE_STATUSES as readonly string[]).includes(s) ? t(STATUS_KEYS[s as TestCaseStatus]) : s)

  const fields = (
    <section aria-label={t('specs.tests.page.fields')} className={`${SPECS_PANEL} case-panel case-fields`}>
      <div className="col-span-full flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <label htmlFor={id('title')} className={label}>{t('specs.tests.field.title')}</label>
          <p className="flex min-w-0 items-center gap-1.5 text-label-sm text-muted-foreground" data-case-made="">
            <Clock3 aria-hidden="true" className="size-3.5 shrink-0" />
            <span>
              {t('specs.tests.page.made', { name: tc.createdBy?.name ?? t('specs.tests.assignee.former'), when: relativeTime(tc.createdAt, now, locale) ?? '' })}
              {drafted ? (
                <>
                  {' · '}
                  <span data-case-source="agent" data-case-drafted="">{t('specs.tests.page.draftedByAgent')}</span>
                  {drafted.href && (
                    <>
                      {' '}
                      <ShellLink href={drafted.href} className="underline underline-offset-2" aria-label={t('specs.tests.page.openChatLabel')} data-case-chat="">
                        {t('specs.tests.page.openChat')}
                      </ShellLink>
                    </>
                  )}
                </>
              ) : (
                tc.source !== 'person' && <> · <span data-case-source={tc.source}>{t(SOURCE_KEYS[tc.source], { client: tc.sourceRef ?? 'MCP' })}</span></>
              )}
            </span>
          </p>
        </div>
        {edit ? (
          <>
            <TextSave id={id('title')} value={tc.title} version={tc.version} invalid={Boolean(titleFault)} describedBy={titleFault ? id('title-fault') : undefined} onSave={(title, version) => props.onChange({ title }, version)} onBack={props.onTitleBack} />
            <FieldFault id={id('title-fault')} fault={titleFault} />
          </>
        ) : (
          <p id={id('title')} className="break-words text-label" data-case-title=""><span {...nameProps(tc.title, 300)} /></p>
        )}
      </div>
      <Row id={id('status')} name={t('specs.tests.field.status')}>
        {edit ? (
          <select id={id('status')} className={FIELD} value={tc.status} onChange={(event) => props.onChange({ status: event.target.value as TestCaseStatus })} data-case-field="status">
            {TEST_CASE_STATUSES.map((s) => <option key={s} value={s}>{t(STATUS_KEYS[s])}</option>)}
          </select>
        ) : (
          <span id={id('status')}><CaseStatusBadge status={tc.status} /></span>
        )}
      </Row>
      <Row id={id('assignee')} name={t('specs.tests.field.assignee')}>
        {edit ? (
          <select id={id('assignee')} className={FIELD} value={assigneeId} onChange={(event) => props.onChange({ defaultAssigneeId: event.target.value || null })} data-case-field="assignee">
            <option value="">{t('specs.tests.assignee.none')}</option>
            {writers.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
            {!assigneeKnown && <option value={assigneeId}>{tc.defaultAssignee?.name ?? t('specs.tests.assignee.former')}</option>}
          </select>
        ) : (
          <p id={id('assignee')} className="text-label-sm" data-case-assignee="">{tc.defaultAssignee ? <span {...nameProps(tc.defaultAssignee.name ?? t('specs.tests.assignee.former'), 120)} /> : t('specs.tests.assignee.none')}</p>
        )}
      </Row>
      <div className="case-labels flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-x-2">
          <span className={label} id={id('labels-h')}>{t('specs.tests.field.labels')}</span>
          {tc.labels.length === 0 && <span className="text-label-sm text-muted-foreground">{t('specs.tests.page.noLabels')}</span>}
        </div>
        <div className="flex min-w-0 flex-col gap-2" aria-labelledby={id('labels-h')} role="group">
          {edit && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                if (labelsToAdd.length === 0) return
                props.onChange({ labels: [...tc.labels.map((l) => l.name), ...labelsToAdd] })
                setLabelDraft('')
              }}
            >
              <label htmlFor={id('label-add')} className="sr-only">{t('specs.tests.page.addLabels')}</label>
              <input
                id={id('label-add')}
                className={`${FIELD} min-w-0 flex-1`}
                value={labelDraft}
                autoComplete="off"
                placeholder={t('specs.tests.page.addLabelsHint')}
                onChange={(event) => setLabelDraft(event.target.value)}
                data-case-label-input=""
              />
              <SecondaryButton type="submit" className="gap-1.5 px-3" disabled={saving || labelsToAdd.length === 0 || tc.labels.length + labelsToAdd.length > TEST_LIMITS.labelsPerCase} data-case-label-add="">
                <Plus aria-hidden="true" className="size-4" />
                {t('specs.tests.page.add')}
              </SecondaryButton>
              {tc.labels.length + labelsToAdd.length > TEST_LIMITS.labelsPerCase && <p className="basis-full text-label-sm text-destructive">{t('specs.tests.errors.tooManyLabels', { max: TEST_LIMITS.labelsPerCase })}</p>}
            </form>
          )}
          <LabelChips labels={tc.labels}>
            {(l) =>
              edit ? (
                <button
                  type="button"
                  className="rounded px-1 hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
                  disabled={saving}
                  aria-label={t('specs.tests.page.removeLabel', { name: l.name })}
                  onClick={() => props.onChange({ labels: tc.labels.filter((x) => x.id !== l.id).map((x) => x.name) })}
                  data-case-label-remove={l.name}
                >
                  ×
                </button>
              ) : null
            }
          </LabelChips>
        </div>
      </div>
      {tc.origin && <OriginNote origin={tc.origin} now={now} />}
    </section>
  )
  const texts = (
    <div className={pair}>
      <MarkdownSection id={id('description')} title={t('specs.tests.field.description')} field="description" value={tc.description} version={tc.version} canEdit={edit} saving={saving} onSave={(description, version) => props.onChange({ description }, version)} />
      <MarkdownSection id={id('preconditions')} title={t('specs.tests.field.preconditions')} field="preconditions" value={tc.preconditions} version={tc.version} canEdit={edit} saving={saving} onSave={(preconditions, version) => props.onChange({ preconditions }, version)} />
    </div>
  )
  const steps = (
    <StepsSection id={id('steps')} testCase={tc} canEdit={edit} saving={saving} onSave={(drafts, version) => props.onChange({ steps: stepsOf(drafts) }, version)} />
  )
  const rest = (
    <>
      <div className={pair}>
        <section aria-labelledby={id('items-h')} className="flex flex-col" data-case-work-items="">
          <h2 id={id('items-h')} className={heading}><Link2 aria-hidden="true" className={icon} />{t('specs.tests.page.workItems')}</h2>
          {tc.workItems.length === 0 ? (
            <p className="text-label-sm text-foreground/70">{t('specs.tests.page.noWorkItems')}</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {tc.workItems.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center gap-2 text-label-sm" data-case-work-item={w.key}>
                  <ShellLink href={workItemPath(orgSlug, projectKey, w.key)} className="font-mono text-accent underline-offset-2 hover:underline">{w.key}</ShellLink>
                  <span className="min-w-0 flex-1 basis-40 break-words" {...nameProps(w.title, 200)} />
                  {edit && (
                    <SecondaryButton className="h-6 px-1.5 text-label-sm" disabled={saving} aria-label={t('specs.tests.page.unlinkItem', { key: w.key })} onClick={() => props.onChange({ workItems: tc.workItems.filter((x) => x.id !== w.id).map((x) => x.key) })} data-case-unlink-item={w.key}>
                      {t('specs.tests.page.unlink')}
                    </SecondaryButton>
                  )}
                </li>
              ))}
            </ul>
          )}
          {edit && (
            <form
              className="flex flex-wrap items-end gap-2"
              aria-label={t('specs.tests.page.linkItem')}
              onSubmit={(event) => {
                event.preventDefault()
                if (!itemOk) return
                props.onChange({ workItems: [...tc.workItems.map((w) => w.key), itemKey] })
                setItemDraft('')
              }}
            >
              <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1.5">
                <label htmlFor={id('item-add')} className={label}>{t('specs.tests.page.linkItem')}</label>
                <input id={id('item-add')} className={FIELD} value={itemDraft} autoComplete="off" maxLength={20} placeholder={`${projectKey}-12`} aria-describedby={id('item-hint')} onChange={(event) => setItemDraft(event.target.value)} data-case-item-input="" />
              </div>
              <SecondaryButton type="submit" disabled={saving || !itemOk} data-case-item-add="">{t('specs.tests.page.link')}</SecondaryButton>
              <p id={id('item-hint')} className="basis-full text-label-sm text-foreground/70">{t('specs.tests.page.linkItemHint')}</p>
            </form>
          )}
        </section>

        <section aria-labelledby={id('criteria-h')} className="flex flex-col" data-case-criteria="">
          <h2 id={id('criteria-h')} className={heading}><ListChecks aria-hidden="true" className={icon} />{t('specs.tests.page.criteria')}</h2>
          {tc.criteria.length === 0 ? (
            <p className="text-label-sm text-foreground/70">{t('specs.tests.page.noCriteria')}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {tc.criteria.map((c) => (
                <li key={c.ref} className="flex flex-wrap items-start gap-2 text-label-sm" data-case-criterion={c.ref}>
                  <ShellLink href={specPath(orgSlug, projectKey, c.specSlug, 'requirements')} className="font-mono text-accent underline-offset-2 hover:underline">{c.ref}</ShellLink>
                  {c.text !== null ? <span className="min-w-0 flex-1 basis-40 break-words" {...nameProps(c.text, 400)} /> : <span className="flex-1 text-foreground/70" data-case-criterion-gone="">{t('specs.tests.page.criterionGone')}</span>}
                  {edit && (
                    <SecondaryButton className="h-6 px-1.5 text-label-sm" disabled={saving} aria-label={t('specs.tests.page.unlinkCriterion', { ref: c.ref })} onClick={() => props.onChange({ criteria: tc.criteria.filter((x) => x.ref !== c.ref).map((x) => x.ref) })} data-case-unlink-criterion={c.ref}>
                      {t('specs.tests.page.unlink')}
                    </SecondaryButton>
                  )}
                  {c.changed && (
                    <div className="flex min-w-0 basis-full flex-wrap items-center gap-2 rounded-md bg-sunken px-3 py-2" data-case-criterion-changed={c.ref}>
                      <p className="min-w-0 flex-1 basis-48 wrap-anywhere">{t('specs.tests.page.criterionChanged')}</p>
                      {edit && (
                        <SecondaryButton className="h-6 px-1.5 text-label-sm" disabled={saving} aria-label={t('specs.tests.rules.fitsOf', { rule: c.ref })} onClick={() => props.onChange({ criteriaFit: [c.ref] })} data-case-criterion-fits={c.ref}>
                          {t('specs.tests.rules.fits')}
                        </SecondaryButton>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {edit && (
            <form
              className="flex flex-wrap items-end gap-2"
              aria-label={t('specs.tests.page.linkCriterion')}
              onSubmit={(event) => {
                event.preventDefault()
                if (!picked || !pickedCriterion) return
                props.onChange({ criteria: [...tc.criteria.map((c) => c.ref), criterionRef(picked.slug, pickedCriterion)] })
                setPickedCriterion('')
              }}
              data-case-criterion-picker=""
            >
              <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1.5">
                <label htmlFor={id('spec-pick')} className={label}>{t('specs.tests.page.pickSpec')}</label>
                <select
                  id={id('spec-pick')}
                  className={linkSelect}
                  title={picked?.title || picked?.slug}
                  value={pickedSpec}
                  onChange={(event) => {
                    setPickedSpec(event.target.value)
                    setPickedCriterion('')
                    props.onPickSpec(event.target.value || null)
                  }}
                  data-case-spec-pick=""
                  data-link-something=""
                >
                  <option value="">{t('specs.tests.page.pickSpecNone')}</option>
                  {specs.map((s) => <option key={s.id} value={s.id}>{s.title || s.slug}</option>)}
                </select>
              </div>
              {picked && (
                <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1.5">
                  <label htmlFor={id('criterion-pick')} className={label}>{t('specs.tests.page.pickCriterion')}</label>
                  <select
                    id={id('criterion-pick')}
                    className={linkSelect}
                    title={selectedCriterion ? criterionLabel(selectedCriterion) : undefined}
                    value={pickedCriterion}
                    disabled={!criteria?.items}
                    onChange={(event) => setPickedCriterion(event.target.value)}
                    data-case-criterion-pick=""
                  >
                    <option value="">{criteria?.failed ? t('specs.tests.page.criteriaFailed') : !criteria?.items ? t('specs.tests.page.criteriaLoading') : pickable.length === 0 ? t('specs.tests.page.criteriaNone') : t('specs.tests.page.pickCriterionNone')}</option>
                    {pickable.map((c) => <option key={c.id} value={c.id}>{criterionLabel(c)}</option>)}
                  </select>
                </div>
              )}
              <SecondaryButton type="submit" disabled={saving || !picked || !pickedCriterion || tc.criteria.length >= TEST_LIMITS.criteriaPerCase} data-case-criterion-add="">{t('specs.tests.page.link')}</SecondaryButton>
            </form>
          )}
        </section>
      </div>

      {props.rules}
      {props.testData}

      {tc.bugs.length > 0 && (
        <section aria-labelledby={id('bugs-h')} className={panel} data-case-bugs="">
          <h2 id={id('bugs-h')} className={heading}><Bug aria-hidden="true" className={icon} />{t('specs.tests.page.guardsAgainst')}</h2>
          <p className="text-label-sm text-foreground/70">{t('specs.tests.page.guardsAgainstHint')}</p>
          <ul className="flex flex-col gap-2">
            {tc.bugs.map((b) => {
              const number = Number(/^BUG-(\d+)$/.exec(b.key)?.[1] ?? 0)
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-2 text-label-sm" data-case-bug={b.key} data-case-bug-status={b.deleted ? 'deleted' : b.status}>
                  {b.deleted || number === 0 ? (
                    <span className="font-mono line-through">{b.key}</span>
                  ) : (
                    <ShellLink href={testBugPath(orgSlug, projectKey, number)} className="font-mono underline-offset-2 hover:underline">{b.key}</ShellLink>
                  )}
                  <span className="min-w-0 flex-1 basis-40 break-words" {...nameProps(b.title || b.key, 200)} />
                  {b.deleted ? <span className="text-foreground/70">{t('specs.tests.bugs.itemDeleted')}</span> : <BugStatusBadge status={b.status} />}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {props.runs ? (
        <div className={pair}>
          {props.attachments}
          {props.runs}
        </div>
      ) : props.attachments}

      <section aria-labelledby={id('talk-h')} className={panel} data-case-discussion="">
        <h2 id={id('talk-h')} className={heading}><MessageSquare aria-hidden="true" className={icon} />{t('specs.tests.page.discussion')}</h2>
        {comments.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.tests.page.noComments')}</p>}
        <ol className="flex flex-col gap-3 empty:hidden">
          {comments.map((c) => (
            <li key={c.id} className="flex flex-col gap-1.5 rounded-lg bg-sunken px-4 py-3" data-case-comment={c.id}>
              <p className="flex flex-wrap items-center gap-2 text-label-sm text-foreground/70">
                <span className="font-medium text-foreground" {...nameProps(c.authorName ?? t('specs.tests.assignee.former'))} />
                {c.source !== 'person' && <span className="rounded bg-accent/10 px-1" data-case-comment-source={c.source}>{t(SOURCE_KEYS[c.source], { client: c.sourceRef ?? 'MCP' })}</span>}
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
            <textarea id={id('comment')} className={AREA} value={comment.text} maxLength={TEST_LIMITS.commentChars + 100} onChange={(event) => { const text = event.target.value; setComment((now) => ({ ...now, text })) }} aria-describedby={id('comment-hint')} onPaste={pasteMarkdown} data-case-comment-input="" />
            <PersonalDataHint text={comment.text} onHide={(text) => setComment((now) => ({ ...now, text }))} />
            <p id={id('comment-hint')} className="text-label-sm text-foreground/70">{t('specs.tests.page.commentHint', { max: TEST_LIMITS.commentChars })}</p>
            <div className="flex flex-wrap items-end gap-2">
              {people.length > 0 && (
                <>
                  <div className="flex min-w-0 max-w-full flex-col gap-1.5">
                    <label htmlFor={id('mention')} className={label}>{t('specs.tests.page.mention')}</label>
                    <select id={id('mention')} className={`${FIELD} w-56 max-w-full`} value={mention} onChange={(event) => setMention(event.target.value)} data-case-mention-pick="">
                      <option value="">{t('specs.tests.page.mentionNone')}</option>
                      {people.filter((p) => !p.accountDeleted).map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
                    </select>
                  </div>
                  <SecondaryButton
                    disabled={!mention}
                    onClick={() => {
                      const p = people.find((x) => x.userId === mention)
                      if (!p) return
                      setComment((now) => appendMention(now, { userId: p.userId, name: p.displayName ?? t('specs.tests.assignee.unnamed') }))
                      setMention('')
                    }}
                    data-case-mention-add=""
                  >
                    {t('specs.tests.page.insertMention')}
                  </SecondaryButton>
                </>
              )}
              <PrimaryButton type="submit" className="ms-auto" disabled={!comment.text.trim() || props.commentBusy} data-case-comment-post="">{props.commentBusy ? t('specs.tests.page.posting') : t('specs.tests.page.postComment')}</PrimaryButton>
            </div>
            <TestsProblemNotice problem={props.commentProblem ?? null} />
          </form>
        )}
      </section>

      <section aria-labelledby={id('history-h')} className={panel} data-case-history="">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={id('history-h')} className={heading}><History aria-hidden="true" className={icon} />{t('specs.tests.page.history')}</h2>
          <SecondaryButton aria-expanded={showLogs} aria-controls={id('history-list')} onClick={() => setShowLogs(!showLogs)} data-case-logs="">
            {showLogs ? t('specs.tests.page.hideLogs') : t('specs.tests.page.showLogs')}
          </SecondaryButton>
        </div>
        <ol id={id('history-list')} hidden={!showLogs} className="divide-y divide-border border-t border-border text-label-sm">
          {events.map((event) => {
            const line = historyLine(event, { status: statusWord, person, variants: (written) => writtenMarkWords(written, variants, t) })
            const who = event.actorUserId ? event.actorName ?? person(event.actorUserId) : event.source === 'system' ? t('specs.tests.source.system') : t(SOURCE_KEYS[event.source], { client: event.sourceRef ?? 'MCP' })
            return (
              <li key={event.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-2.5" data-case-event={event.field} data-case-event-source={event.source}>
                <span className="font-medium" {...nameProps(who)} />
                {event.actorUserId && event.source !== 'person' && <span className="rounded bg-accent/10 px-1">{t(SOURCE_KEYS[event.source], { client: event.sourceRef ?? 'MCP' })}</span>}
                <span className="min-w-0 break-words">{t(line.key, line.values)}</span>
                <time dateTime={event.at} className="ms-auto text-muted-foreground">{relativeTime(event.at, now, locale) ?? ''}</time>
              </li>
            )
          })}
        </ol>
      </section>
    </>
  )
  const variantsPanel = (variants.length > 0 || tc.variants !== null || tc.variantResults.length > 0) && (
    <div className={`${SPECS_PANEL} case-panel`}>
      <CaseVariants
        orgSlug={orgSlug}
        projectKey={projectKey}
        testCase={tc}
        variants={variants}
        canEdit={edit}
        saving={saving}
        fault={problem?.faults?.find((f) => f.field.startsWith('variants'))}
        now={now}
        onSave={(next) => props.onChange({ variants: next })}
      />
    </div>
  )

  return (
    <article className="flex min-w-0 flex-col gap-4" data-test-case={tc.key} data-case-version={tc.version} aria-busy={saving}>
      {problem && (
        // in sight while the page is scrolled: the steps and the links are far below it
        <div className="sticky top-2 z-20 flex flex-col gap-2 rounded-md border border-border bg-background p-2 shadow-minimal" data-case-problem={problem.conflict ? 'conflict' : 'failed'}>
          <Notice>{problem.conflict ? t(problem.key, problem.values) : `${t('specs.tests.errors.notSaved')} ${t(problem.key, problem.values)}`}</Notice>
          {props.unstored && !problem.faults && <NotStored fields={unstoredCase(props.unstored, t)} />}
          <div className="flex flex-wrap gap-2">
            {problem.conflict ? (
              <PrimaryButton onClick={props.onReloadAndApply} data-case-reload-apply="">{t('specs.tests.page.reloadAndApply')}</PrimaryButton>
            ) : problem.faults ? null : (
              // a refused field is fixed in the field (sending it again would be refused again)
              <SecondaryButton onClick={props.onRetry} data-case-retry="">{t('specs.tests.page.retry')}</SecondaryButton>
            )}
            {props.onDiscard && <SecondaryButton onClick={props.onDiscard} data-case-discard="">{t('specs.tests.page.discard')}</SecondaryButton>}
          </div>
        </div>
      )}
      {tc.status === 'deprecated' && <Notice tone="info"><span data-case-deprecated="">{t('specs.tests.page.deprecatedNotice')}</span></Notice>}

      <div className="case-columns">
        <div className="case-main">
          {textsFirst && texts}
          {steps}
          {!textsFirst && texts}
        </div>
        <div className="case-aside">{fields}</div>
        <div className="case-main">
          {variantsPanel}
          {rest}
        </div>
      </div>

    </article>
  )
}

interface CaseState {
  status: 'loading' | 'ready' | 'notFound' | 'error'
  testCase: TestCase | null
  allowed: readonly TestsAction[]
  error: unknown
}

/** The page's work: finding the case by its number, reads, saves with the version, the conflict's "apply again". */
/** What the page's bar has: the way back, and **Delete** for those who look after the tests. */
export function caseInBar(t: TFunction, { testCase, rights, path, backPath, saving, onDelete }: { testCase: Pick<TestCase, 'status'> | null; rights: TestsRights; path: string; backPath: string; saving: boolean; onDelete(): void }): OwnInBar {
  return {
    state: testCase && { label: t(STATUS_KEYS[testCase.status]), tone: testCase.status === 'active' ? 'accent' : 'neutral' },
    link: testCase && path,
    entries: [
      { id: 'back', label: t('specs.tests.page.back'), icon: ArrowLeft, href: backPath, data: { 'data-case-back': '' } },
      testCase !== null && rights.manage && { id: 'delete', label: t('specs.tests.page.delete'), icon: Trash2, danger: true, busy: saving, data: { 'data-case-delete': '' }, onSelect: onDelete },
    ],
  }
}

function CaseController({ org, project, number, client }: { org: CurrentOrg; project: SpecProjectDetail; number: number; client: SpecsClient }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const [state, setState] = useState<CaseState>({ status: 'loading', testCase: null, allowed: [], error: null })
  const [saving, setSaving] = useState(false)
  const turns = useSaveTurns<CaseChange, TestsProblem>()
  const [problem, setProblem] = useState<TestsProblem | null>(null)
  const [drawn, drawAnew] = useDrawnAnew('[data-case-field="title"]')
  const [criteria, setCriteria] = useState<TestCaseViewProps['criteria']>(null)
  const [commentBusy, setCommentBusy] = useState(false)
  const [commentProblem, setCommentProblem] = useState<TestsProblem | null>(null)
  const [deleting, setDeleting] = useState(false)
  // DBR-7: a link has a rule of any feature, so it is not for somebody with a part of the project
  const rulesOn = useFlag('specs.test_case_rules', org.orgId) && !onPartsOnly(project)
  const caseId = state.testCase?.id ?? null
  const key = `TC-${number}`
  const [events, eventList] = usePagedList<TestCaseEvent>(`test-case-events:${org.orgId}:${caseId ?? key}`, (cursor) =>
    caseId ? client.call('specs.testCases.history', { params: { orgId: org.orgId, caseId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } }) : Promise.resolve({ items: [], nextCursor: null }),
  )
  const [comments, commentList] = usePagedList<TestComment>(`test-case-comments:${org.orgId}:${caseId ?? key}`, (cursor) =>
    caseId ? client.call('specs.testCases.comments', { params: { orgId: org.orgId, caseId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } }) : Promise.resolve({ items: [], nextCursor: null }),
  )
  const members = useProjectMembers(client, org.orgId, project.id)
  const specs = useSpecsByName(org.orgId, project.id, client)
  const variants = useProjectVariants(org.orgId, seesLess(project) ? null : project.id, client)
  const alive = useRef(true)
  const commentSending = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const order = useAnswerOrder()
  const load = useCallback(async (): Promise<TestCase | null> => {
    const counts = order.ask()
    try {
      let id = caseId
      if (!id) {
        const page = await client.call('specs.testCases.list', { params: { orgId: org.orgId, projectId: project.id }, query: { q: key, limit: 1, groupBy: 'none' } })
        id = page.items.find((c) => c.number === number)?.id ?? null
        if (!id) {
          if (alive.current) setState((s) => ({ ...s, status: 'notFound' }))
          return null
        }
      }
      const answer = await client.call('specs.testCases.get', { params: { orgId: org.orgId, caseId: id } })
      if (alive.current && counts()) setState({ status: 'ready', testCase: answer.testCase, allowed: answer.allowed, error: null })
      return answer.testCase
    } catch (error) {
      const p = testsProblem(error)
      if (alive.current && counts()) setState((s) => ({ ...s, status: p.gone || (p.notAllowed && !s.testCase) ? 'notFound' : s.testCase ? 'ready' : 'error', error }))
      return null
    }
  }, [caseId, client, key, number, order, org.orgId, project.id])

  useEffect(() => {
    void load()
    // the case is found once by its number; afterwards by its id
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!caseId) return
    void eventList.refresh()
    void commentList.refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId])

  useProjectEvents(org.orgId, project.id, () => {
    if (!caseId || saving) return
    void load()
    void eventList.refresh()
    void commentList.refresh()
  })

  const send = async (change: CaseChange, version: number) => {
    if (!caseId) return
    const params = { orgId: org.orgId, caseId }
    const store = (named: number) => sendUnlessSo(change, () => client.call('specs.testCases.update', { params, body: { ...change, version: named } }), () => client.call('specs.testCases.get', { params }))
    if (!turns.unstored) setProblem(null)
    setSaving(true)
    await turns.take(async () => {
      try {
        const named = turns.version(version)
        const answer = await store(named)
        turns.stored(named, answer.testCase.version)
        if (!alive.current) return true
        order.changed()
        setState({ status: 'ready', testCase: answer.testCase, allowed: answer.allowed, error: null })
        turns.settled(change)
        setProblem(toAnswer(turns.reasons))
        void eventList.refresh()
        return true
      } catch (error) {
        if (!alive.current) {
          const again = () => store(turns.version(version))
          tellRefused({ orgId: org.orgId, name: key, path: testCasePath(org.slug, project.key, number) }, error, testsProblem, again)
          return false
        }
        const p = testsProblem(error)
        if (p.gone) {
          setState((s) => ({ ...s, status: 'notFound' }))
          return false
        }
        // a conflict before it is still to be answered, and its answer sends this one too
        const isSecond = turns.unstored !== null
        setProblem((before) => (isSecond && before?.conflict ? before : p))
        turns.refused(change, version, p)
        return false
      }
    })
    if (alive.current && !turns.busy) setSaving(false)
  }

  const loadCriteria = (specId: string | null) => {
    if (!specId) {
      setCriteria(null)
      return
    }
    setCriteria({ specId, items: null, failed: false })
    client.call('specs.testCases.criteria', { params: { orgId: org.orgId, projectId: project.id }, query: { specId } }).then(
      (answer) => alive.current && setCriteria((c) => (c?.specId === specId ? { specId, items: answer.criteria, failed: false } : c)),
      () => alive.current && setCriteria((c) => (c?.specId === specId ? { specId, items: null, failed: true } : c)),
    )
  }

  const tc = state.testCase
  useShownAs(tc?.title)
  if (state.status === 'notFound') return <NotFoundPage />
  const title = tc ? (
    <span className="case-heading flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5" data-case-heading="">
      <span className="font-mono text-label-sm font-semibold tracking-normal text-accent">{tc.key}</span>
      <span className="order-last min-w-0 basis-full wrap-anywhere text-xl font-semibold leading-snug tracking-tight" {...nameProps(tc.title, 300)} />
      <CaseStatusBadge status={tc.status} />
    </span>
  ) : (
    key
  )

  const own = caseInBar(t, { testCase: tc, rights: testsRights(state.allowed), path: testCasePath(org.slug, project.key, number), backPath: testsPath(org.slug, project.key), saving, onDelete: () => setDeleting(true) })

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="tests" title={title} connections={tc ? `test:${tc.key}` : null} own={{ ...own, waits: state.status === 'loading' }}>
      {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.tests.page.loading')} />}
      {state.status === 'error' && (
        <div className="flex flex-col items-start gap-2">
          <TestsProblemNotice problem={testsProblem(state.error)} stays />
          <SecondaryButton onClick={() => void load()} data-case-load-retry="">{t('specs.project.retry')}</SecondaryButton>
        </div>
      )}
      {tc && (
        <TestCaseView
          key={drawn}
          orgSlug={org.slug}
          projectKey={project.key}
          testCase={tc}
          allowed={state.allowed}
          events={events.items}
          comments={comments.items}
          people={members.map((m) => ({ userId: m.userId, displayName: m.displayName, role: roleThatCounts(m), accountDeleted: m.accountDeleted }))}
          specs={specs.map((s) => ({ id: s.id, slug: s.slug, title: s.title }))}
          now={serverNow()}
          saving={saving}
          problem={problem}
          criteria={criteria}
          commentBusy={commentBusy}
          commentProblem={commentProblem}
          attachments={<ItemAttachments orgId={org.orgId} projectId={project.id} itemId={tc.id} itemKey={tc.key} canWrite={testsRights(state.allowed).write} client={client} targetType="test_case" />}
          rules={
            rulesOn ? (
              <CaseRules orgId={org.orgId} projectId={project.id} caseId={tc.id} at={{ orgSlug: org.slug, projectKey: project.key }} canEdit={testsRights(state.allowed).write} client={client} onChanged={() => void eventList.refresh()} />
            ) : null
          }
          testData={seesLess(project) ? null : <CaseTestData orgId={org.orgId} projectId={project.id} caseId={tc.id} at={{ orgSlug: org.slug, projectKey: project.key }} place="case" client={client} onChanged={() => void eventList.refresh()} />}
          // SGN-7: test runs are of no part of a project, so there is nothing to read for somebody who has only one
          runs={onPartsOnly(project) ? null : <CaseRuns orgId={org.orgId} orgSlug={org.slug} projectId={project.id} projectKey={project.key} caseId={tc.id} variants={variants} client={client} />}
          variants={variants}
          me={session?.user.id ?? null}
          onChange={(change, version = tc.version) => void send(change, version)}
          unstored={turns.unstored?.change ?? null}
          onRetry={() => {
            setProblem(null)
            if (turns.unstored) void send(turns.unstored.change, turns.unstored.version)
          }}
          onTitleBack={() => {
            turns.settled({ title: tc.title })
            setProblem(toAnswer(turns.reasons))
          }}
          onReloadAndApply={() => {
            const open = turns.unstored
            setProblem(null)
            void (async () => {
              const fresh = await load()
              if (!open) return
              if (!fresh) return setProblem(problem)
              const { version, ...rest } = reapplyCase(open.change, fresh)
              await send(rest, version)
            })()
          }}
          onDiscard={turns.unstored ? () => {
            turns.forget()
            setProblem(null)
            drawAnew()
          } : undefined}
          onPickSpec={loadCriteria}
          onComment={async (body) => {
            // one comment for a double press, before the button turns off
            if (commentSending.current) return false
            commentSending.current = true
            setCommentBusy(true)
            setCommentProblem(null)
            try {
              await client.call('specs.testCases.comment', { params: { orgId: org.orgId, caseId: tc.id }, body: { body } })
              await commentList.refresh()
              return true
            } catch (error) {
              if (alive.current) setCommentProblem(testsProblem(error))
              return false
            } finally {
              commentSending.current = false
              if (alive.current) setCommentBusy(false)
            }
          }}
        />
      )}
      {tc && deleting && (
        <ConfirmDialog
          name="delete-test-case"
          title={t('specs.tests.page.deleteTitle', { key: tc.key })}
          description={(
            <>
              <p>{t('specs.tests.page.deleteDescription', { key: tc.key })}</p>
              {tc.status !== 'deprecated' && <p data-case-delete-hint="">{t('specs.tests.page.deleteHint')}</p>}
            </>
          )}
          confirmLabel={t('specs.tests.page.delete')}
          busyLabel={t('specs.tests.delete.deleting')}
          danger
          describe={(error) => testsProblem(error)}
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            const leadOn = wayFromHere()
            await unlessGone(client.call('specs.testCases.delete', { params: { orgId: org.orgId, caseId: tc.id } }))
            leadOn(testsPath(org.slug, project.key), { isGone: true })
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function TestCasePage({ projectKey, number, client = platform }: { projectKey: string; number: number; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <CaseController key={`${org.orgId}:${project.id}:${number}`} org={org} project={project} number={number} client={client} />} />
}
