/**
 * The execution panel of a run's page (TST-3.3), open at `?execution=<id>`: one case of the run as the run copied it
 * (title, preconditions and steps: a later edit of the case does not change it, and the panel says "The case changed
 * since" with a link to the case as it is now), its tester, its result and comment, and its evidence.
 *
 * - **Pass** saves at once. **Fail**, **Blocked**, **Skipped** and **Invalid** open **Add result**: a comment (required),
 *   evidence (`useItemAttachments`, target `test_execution`: **Attach file**, a file dropped on the form, or a
 *   screenshot pasted into it), and **Save result**, which waits until every upload has finished. **Cancel** deletes the
 *   files added in the form.
 * - After a result the panel moves to the next Untested execution of the same tester (`nextUntestedId`), or back to the
 *   run when there is none.
 * - A recorded execution has a result menu while the run is in progress: another result (Pass saves at once, the others
 *   open **Add result** with the comment), or **Untested**, which asks first and names what it clears (the result, the
 *   comment and the evidence).
 * - The run's owner and project admins change the tester. Who may record (`mayRecord`) and assign (`mayAssign`) comes
 *   from the API; a viewer sees the same panel without a control.
 * - A change made meanwhile (409 `version_conflict`) reads the execution again and keeps the form; a run that ended
 *   meanwhile (409 `run_completed`) reads it again without the controls.
 * - Bugs (TST-5.2): **Add result** files a bug with the result in one change (**Report & file bug**: a button for Fail,
 *   in the menu next to **Save result** for Blocked, Skipped and Invalid). Its description follows the comment until it
 *   is edited. A recorded execution other than Pass has **Log bug** (also once the run is completed), and the panel lists
 *   the execution's bugs. Both need `tests.write`.
 * - Run with agent (TST-4.3): a result the test agent recorded is marked **Agent** ("by the agent for <who started it>"),
 *   and its recording plays in the evidence (**Play**; a GIF or screenshot: **Show**).
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { ATTACHMENT_LIMITS, createIdempotencyKey, TEST_RUN_LIMITS, type TestBugAnswer, type TestExecution, type TestExecutionAnswer, type TestResult, type UpdateTestExecutionBody } from '@nexgile/platform-client'
import { copiedFiles } from '@nexgile/ui/copied-files'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { relativeTime } from '../../cloud/agents/relative-time'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { nameProps } from '../../shell/display'
import { CommentMarkdown } from '../comments/markdown'
import { pasteMarkdown } from '../markdown-paste'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import { ShellLink, SkeletonRows } from '../components/parts'
import { tellRefused } from '../components/unsaved-elsewhere'
import { evidenceFailureKey } from '../editor/attachments/upload'
import { useHeldRights } from '../hooks/use-own-rights'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useAnswerOrder } from '../hooks/answer-order'
import { EVIDENCE_ACCEPT, ItemAttachmentsView, useItemAttachments, type ItemAttachmentsState } from '../items/ItemAttachments'
import { testBugPath, testCasePath } from '../paths'
import { BugFields, BugStatusBadge, NewBugDialog, useBugList, type BugValues } from './bug-parts'
import { bugNumberOf, fileBugFaults, NO_BUG_FILTERS } from './bugs-model'
import { testsProblem, type TestsProblem } from './errors'
import { NotRecorded } from './NotRecorded'
import { CaseTestData } from './data/CaseTestData'
import { faultOf, testsRights } from './model'
import { AgentMark, AREA, FIELD, FieldFault, LABEL, ResultBadge, TestsProblemNotice } from './parts'
import { COMMENTED_RESULTS, RESULT_KEYS, resultFaults } from './runs-model'

type People = readonly { userId: string; displayName: string | null }[]

/** A result recorded: what the page says and where it goes next. */
export interface Recorded {
  key: string
  result: TestResult
  nextId: string | null
  testerName: string | null
  /** The bug filed with it (**Report & file bug**). */
  bug?: { id: string; key: string } | null
}

/** A bug filed with a result: its fields, and whether the description was edited (until then it follows the comment). */
export interface FiledBugDraft extends BugValues {
  edited: boolean
}

/** A result's bug draft as the comment changes: the description follows the comment until it is edited. */
export function followComment(bug: FiledBugDraft | null, comment: string): FiledBugDraft | null {
  return bug && !bug.edited ? { ...bug, description: comment } : bug
}

export interface AddResultFormProps {
  execution: Pick<TestExecution, 'caseKey'>
  result: Exclude<TestResult, 'untested'>
  comment: string
  busy: boolean
  problem: TestsProblem | null
  evidence: Pick<ItemAttachmentsState, 'view' | 'uploading' | 'pick'>
  /** Whether the person may file a bug with the result (`tests.write`). */
  canFileBug?: boolean
  /** The bug filed with the result, when **Report & file bug** was chosen. */
  bug?: FiledBugDraft | null
  /** Who a bug may be assigned to (editors and up). */
  people?: People
  onResult(result: Exclude<TestResult, 'untested'>): void
  onComment(comment: string): void
  onBug?(bug: FiledBugDraft | null): void
  onSubmit(): void
  onCancel(): void
}

/** **Add result**: the result, its comment, the evidence (drop and paste too) and Save, which waits for the uploads. */
export function AddResultForm(props: AddResultFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [touched, setTouched] = useState(false)
  const [dragging, setDragging] = useState(false)
  // The button that opened the form is gone: the comment, which the result needs, takes the focus
  const commentRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    commentRef.current?.focus()
  }, [])
  const bug = props.result !== 'pass' ? (props.bug ?? null) : null
  const check = () => [...resultFaults(props.result, props.comment), ...(bug ? fileBugFaults(bug) : [])]
  const faults = [...(touched ? check() : []), ...(props.problem?.faults ?? [])]
  const commentFault = faultOf(faults, 'comment')
  const waiting = props.evidence.uploading > 0
  const needsComment = props.result !== 'pass'
  const offerBug = Boolean(props.canFileBug && props.onBug) && props.result !== 'pass' && !bug
  const menu = useRef<HTMLDetailsElement>(null)
  const startBug = () => {
    if (menu.current) menu.current.open = false
    props.onBug?.({ title: '', description: props.comment, assignee: '', edited: false })
  }
  const hasFiles = (types: readonly string[] | DOMStringList) => Array.from(types as ArrayLike<string>).includes('Files')
  return (
    <form
      className={`flex flex-col gap-3 rounded-md border p-3 ${dragging ? 'border-accent bg-accent/5' : 'border-border'}`}
      aria-labelledby={`${id}-h`}
      noValidate
      data-add-result=""
      onSubmit={(event) => {
        event.preventDefault()
        setTouched(true)
        if (props.busy || waiting || check().length > 0) return
        props.onSubmit()
      }}
      onDragOver={(event) => {
        if (!hasFiles(event.dataTransfer.types)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDragging(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={(event) => {
        if (!hasFiles(event.dataTransfer.types)) return
        event.preventDefault()
        setDragging(false)
        const files = Array.from(event.dataTransfer.files)
        if (files.length > 0) props.evidence.pick(files)
      }}
      onPaste={(event) => {
        const files = copiedFiles(event.clipboardData)
        if (files.length === 0) return
        event.preventDefault()
        props.evidence.pick(files)
      }}
    >
      <h3 id={`${id}-h`} className="text-label font-semibold">{t('specs.tests.execution.addResultFor', { key: props.execution.caseKey })}</h3>
      <fieldset className="flex flex-col gap-1">
        <legend className={`${LABEL} mb-1`}>{t('specs.tests.execution.result')}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {(['pass', ...COMMENTED_RESULTS] as const).map((r) => (
            <label key={r} className="inline-flex items-center gap-1.5 text-label-sm">
              <input type="radio" name={`${id}-result`} value={r} checked={props.result === r} disabled={props.busy} onChange={() => props.onResult(r)} data-add-result-pick={r} />
              {t(RESULT_KEYS[r])}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-comment`} className={LABEL}>{needsComment ? t('specs.tests.execution.commentRequired') : t('specs.tests.execution.commentOptional')}</label>
        <textarea
          ref={commentRef}
          id={`${id}-comment`}
          className={`${AREA} min-h-24 ${commentFault ? 'border-destructive' : ''}`}
          value={props.comment}
          disabled={props.busy}
          required={needsComment}
          maxLength={TEST_RUN_LIMITS.commentChars + 100}
          aria-invalid={commentFault ? true : undefined}
          aria-describedby={[`${id}-comment-hint`, commentFault ? `${id}-comment-fault` : null].filter(Boolean).join(' ')}
          onChange={(event) => props.onComment(event.target.value)}
          onPaste={pasteMarkdown}
          data-add-result-comment=""
        />
        <PersonalDataHint text={props.comment} onHide={props.onComment} />
        <p id={`${id}-comment-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.execution.commentHint', { max: TEST_RUN_LIMITS.commentChars })}</p>
        <FieldFault id={`${id}-comment-fault`} fault={commentFault} />
      </div>
      <ItemAttachmentsView {...props.evidence.view} canWrite={!props.busy} accept={EVIDENCE_ACCEPT} max={ATTACHMENT_LIMITS.perTestExecution} headingKey="specs.tests.execution.evidence" failureKey={evidenceFailureKey} />
      <p className="text-label-sm text-foreground/70" data-add-result-drop="">{t('specs.tests.execution.dropHint', { max: ATTACHMENT_LIMITS.perTestExecution })}</p>
      {waiting && <p className="text-label-sm" role="status" data-add-result-waiting="">{t('specs.tests.execution.waitForUploads', { count: props.evidence.uploading })}</p>}
      {bug && (
        <fieldset className="flex flex-col gap-2 rounded-md border border-border p-3" data-add-result-bug="">
          <legend className={`${LABEL} px-1`}>{t('specs.tests.bugs.fileWith')}</legend>
          <p className="text-label-sm text-foreground/70">{t('specs.tests.bugs.fileWithHint')}</p>
          <BugFields
            values={bug}
            faults={faults}
            busy={props.busy}
            people={props.people ?? []}
            shown={props.comment}
            prefix="fileBug."
            onChange={(next) => props.onBug?.({ ...next, edited: bug.edited || next.description !== bug.description })}
          />
          <SecondaryButton className="self-start" onClick={() => props.onBug?.(null)} disabled={props.busy} data-add-result-bug-cancel="">{t('specs.tests.bugs.dontFile')}</SecondaryButton>
        </fieldset>
      )}
      {(props.problem?.faults ?? []).filter((f) => f.field !== 'comment' && !(bug && /^fileBug\.(title|description|assigneeId)$/.test(f.field))).map((f) => (
        <p key={f.field} role="alert" className="text-label-sm text-destructive" data-add-result-fault={f.field}>{t(f.key, f.values)}</p>
      ))}
      <TestsProblemNotice problem={props.problem && !props.problem.faults ? props.problem : null} />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={props.busy || waiting} aria-disabled={props.busy || waiting} data-add-result-save={bug ? 'bug' : ''}>
          {props.busy ? t('specs.tests.execution.saving') : bug ? t('specs.tests.bugs.saveAndFile') : t('specs.tests.execution.saveResult')}
        </PrimaryButton>
        {offerBug && props.result === 'fail' && (
          <SecondaryButton onClick={startBug} disabled={props.busy} data-add-result-file-bug="">{t('specs.tests.bugs.reportAndFile')}</SecondaryButton>
        )}
        {offerBug && props.result !== 'fail' && (
          <details ref={menu} className="relative" data-add-result-menu="">
            <summary className="inline-flex h-8 cursor-pointer list-none items-center justify-center rounded-md pointer-coarse:min-w-11 border border-border px-3 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.tests.bugs.moreActions')}>
              <span aria-hidden="true">▾</span>
            </summary>
            <div className="absolute left-0 z-20 mt-1 flex min-w-44 flex-col gap-1 rounded-md border border-border bg-background p-1 shadow-modal-small">
              <SecondaryButton className="w-full justify-start" onClick={startBug} disabled={props.busy} data-add-result-file-bug="">{t('specs.tests.bugs.reportAndFile')}</SecondaryButton>
            </div>
          </details>
        )}
        <SecondaryButton onClick={props.onCancel} disabled={props.busy} data-add-result-cancel="">{t('specs.project.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

export interface ExecutionViewProps {
  orgSlug: string
  projectKey: string
  answer: TestExecutionAnswer
  people: People
  now: number
  busy: boolean
  problem: TestsProblem | null
  /** The Add result form, when open. */
  form: ReactNode
  /** The evidence section when the form is closed. */
  evidence: ReactNode
  /** The rows that the case uses (OLD-8). */
  testData?: ReactNode
  /** The note above the panel ("Saved TC-1: Pass. Next: TC-2"). */
  flash?: ReactNode
  /** The execution's bugs (TST-5.2). */
  bugs?: ReactNode
  headingRef?: Ref<HTMLHeadingElement>
  /** **Log bug** on a recorded execution other than Pass, for people who may write tests. */
  onLogBug?(): void
  onClose(): void
  onPass(): void
  onOpenForm(result: Exclude<TestResult, 'untested' | 'pass'>): void
  onChangeResult(result: TestResult): void
  onTester(testerId: string | null): void
}

export function ExecutionView(props: ExecutionViewProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { answer, people } = props
  const e = answer.execution
  const locale = i18n.language || 'en'
  const number = Number(/^TC-(\d+)$/.exec(e.caseKey)?.[1] ?? 0)
  const inProgress = e.runStatus !== 'completed'
  const recorded = e.result !== 'untested'
  const record = answer.mayRecord
  const testerKnown = !e.tester || people.some((p) => p.userId === e.tester!.id)
  const [menu, setMenu] = useState('')
  return (
    <article className="flex flex-col gap-4" aria-labelledby={`${id}-h`} data-execution={e.caseKey} data-execution-id={e.id} data-execution-version={e.version} data-execution-result={e.result} aria-busy={props.busy}>
      <div>
        <SecondaryButton className="h-7 px-2 text-label-sm" onClick={props.onClose} data-execution-close="">{t('specs.tests.execution.back')}</SecondaryButton>
      </div>
      {props.flash}
      <h2 id={`${id}-h`} ref={props.headingRef} tabIndex={-1} className="flex min-w-0 flex-wrap items-baseline gap-2 text-label-lg font-semibold outline-none">
        <span className="font-mono">{e.caseKey}</span>
        <span className="min-w-0 break-words" data-execution-title="" {...nameProps(e.caseTitle, 300)} />
      </h2>
      {e.caseDeleted ? (
        <Notice tone="info"><span data-execution-case-deleted="">{t('specs.tests.execution.caseDeleted')}</span></Notice>
      ) : e.caseChanged ? (
        <Notice tone="info">
          <span data-execution-case-changed="">
            {t('specs.tests.execution.caseChanged')}{' '}
            {number > 0 && <ShellLink href={testCasePath(props.orgSlug, props.projectKey, number)} className="underline underline-offset-2">{t('specs.tests.execution.openCase', { key: e.caseKey })}</ShellLink>}
          </span>
        </Notice>
      ) : null}
      {!inProgress && <Notice tone="info"><span data-execution-locked="">{t('specs.tests.execution.locked')}</span></Notice>}
      {props.problem && !props.form && (
        <div data-execution-problem={props.problem.conflict ? 'conflict' : 'failed'}>
          <TestsProblemNotice problem={props.problem} />
        </div>
      )}

      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-label-sm max-sm:grid-cols-1">
        <dt className="font-medium text-foreground/70">{t('specs.tests.execution.result')}</dt>
        <dd className="flex flex-wrap items-center gap-2" data-execution-result-line="">
          <ResultBadge result={e.result} />
          {recorded && e.recordedSource === 'agent' && <AgentMark />}
          {recorded && e.recordedBy && (
            <span className="text-foreground/70">
              {t(e.recordedSource === 'agent' ? 'specs.tests.execution.recordedByAgent' : 'specs.tests.execution.recordedBy', { name: e.recordedBy.name ?? t('specs.tests.assignee.former'), when: relativeTime(e.finishedAt ?? '', props.now, locale) ?? '' })}
            </span>
          )}
        </dd>
        <dt className="font-medium text-foreground/70"><label htmlFor={`${id}-tester`}>{t('specs.tests.execution.tester')}</label></dt>
        <dd>
          {answer.mayAssign && inProgress ? (
            <select id={`${id}-tester`} className={`${FIELD} max-w-64`} value={e.tester?.id ?? ''} disabled={props.busy} onChange={(event) => props.onTester(event.target.value || null)} data-execution-tester="">
              <option value="">{t('specs.tests.run.noTester')}</option>
              {people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
              {!testerKnown && <option value={e.tester!.id}>{e.tester!.name ?? t('specs.tests.assignee.former')}</option>}
            </select>
          ) : (
            <span id={`${id}-tester`} data-execution-tester-name="">{e.tester ? <span {...nameProps(e.tester.name ?? t('specs.tests.assignee.former'), 120)} /> : t('specs.tests.run.noTester')}</span>
          )}
        </dd>
      </dl>

      {record && !props.form && (
        <div className="flex flex-col gap-2" data-execution-controls="">
          {!recorded ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label={t('specs.tests.execution.recordLabel')}>
              <PrimaryButton onClick={props.onPass} disabled={props.busy} data-record="pass">{t('specs.tests.execution.pass')}</PrimaryButton>
              {COMMENTED_RESULTS.map((r) => (
                <SecondaryButton key={r} onClick={() => props.onOpenForm(r)} disabled={props.busy} data-record={r}>{t(RESULT_KEYS[r])}</SecondaryButton>
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-change`} className={LABEL}>{t('specs.tests.execution.changeResult')}</label>
              <select
                id={`${id}-change`}
                className={`${FIELD} max-w-64`}
                value={menu}
                disabled={props.busy}
                aria-describedby={`${id}-change-hint`}
                onChange={(event) => {
                  const next = event.target.value as TestResult | ''
                  setMenu('')
                  if (next) props.onChangeResult(next)
                }}
                data-execution-change=""
              >
                <option value="">{t('specs.tests.execution.changeChoose')}</option>
                {(['pass', ...COMMENTED_RESULTS, 'untested'] as const).map((r) => (
                  <option key={r} value={r}>{r === e.result ? t('specs.tests.execution.changeSame', { result: t(RESULT_KEYS[r]) }) : t(RESULT_KEYS[r])}</option>
                ))}
              </select>
              <p id={`${id}-change-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.execution.changeHint')}</p>
            </div>
          )}
        </div>
      )}
      {props.form}
      {recorded && e.result !== 'pass' && props.onLogBug && !props.form && (
        <div>
          <SecondaryButton onClick={props.onLogBug} disabled={props.busy} data-log-bug="">{t('specs.tests.bugs.logBug')}</SecondaryButton>
        </div>
      )}
      {props.bugs}

      {e.comment && (
        <section aria-labelledby={`${id}-comment-h`} className="flex flex-col gap-1" data-execution-comment="">
          <h3 id={`${id}-comment-h`} className="text-label font-semibold">{t('specs.tests.execution.comment')}</h3>
          <CommentMarkdown body={e.comment} mentionLabel={(name) => name} />
        </section>
      )}
      {!props.form && props.evidence}

      {e.casePreconditions && (
        <section aria-labelledby={`${id}-pre-h`} className="flex flex-col gap-1" data-execution-preconditions="">
          <h3 id={`${id}-pre-h`} className="text-label font-semibold">{t('specs.tests.field.preconditions')}</h3>
          <CommentMarkdown body={e.casePreconditions} mentionLabel={(name) => name} />
        </section>
      )}
      {props.testData}
      <section aria-labelledby={`${id}-steps-h`} className="flex flex-col gap-2" data-execution-steps="">
        <h3 id={`${id}-steps-h`} className="text-label font-semibold">{t('specs.tests.field.steps')}</h3>
        <ol className="flex flex-col gap-2">
          {e.caseSteps.map((step, index) => (
            <li key={index} className="grid gap-2 rounded-md border border-border p-3 md:grid-cols-[2rem_1fr_1fr]" data-execution-step={index + 1}>
              <span className="font-mono text-label-sm text-foreground/70" aria-hidden="true">{index + 1}.</span>
              <div className="min-w-0 break-words">
                <p className="sr-only">{t('specs.tests.steps.number', { n: index + 1 })}</p>
                <p className="text-label-sm font-medium text-foreground/70">{t('specs.tests.steps.action')}</p>
                <CommentMarkdown body={step.action} mentionLabel={(name) => name} />
              </div>
              <div className="min-w-0 break-words">
                <p className="text-label-sm font-medium text-foreground/70">{t('specs.tests.steps.expected')}</p>
                <CommentMarkdown body={step.expected} mentionLabel={(name) => name} />
              </div>
            </li>
          ))}
        </ol>
      </section>
    </article>
  )
}

/** **Add result** as far as it is filled in. */
export interface ResultForm {
  result: Exclude<TestResult, 'untested'>
  comment: string
  /** Evidence ids added before the form opened (Cancel deletes only the ones added since). */
  before: string[]
  /** The bug filed with the result (**Report & file bug**), or null. */
  bug: FiledBugDraft | null
}

/** The execution's bugs, newest first, each with its key, title and status. */
export function ExecutionBugs({ orgSlug, projectKey, bugs }: { orgSlug: string; projectKey: string; bugs: readonly { id: string; key: string; number: number; displayTitle: string; status: TestBugAnswer['bug']['status'] }[] }) {
  const { t } = useTranslation()
  const id = useId()
  if (bugs.length === 0) return null
  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-1" data-execution-bugs={bugs.length}>
      <h3 id={`${id}-h`} className="text-label font-semibold">{t('specs.tests.bugs.ofExecution')}</h3>
      <ul className="flex flex-col gap-1.5">
        {bugs.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center gap-2 text-label-sm" data-execution-bug={b.key}>
            <ShellLink href={testBugPath(orgSlug, projectKey, b.number)} className="inline-flex min-w-0 flex-wrap gap-x-2 underline-offset-2 hover:underline">
              <span className="font-mono">{b.key}</span>
              <span className="min-w-0 break-words" {...nameProps(b.displayTitle || b.key, 200)} />
            </ShellLink>
            <BugStatusBadge status={b.status} />
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * The panel with its reads and saves. `onRecorded` is told of each result (the page reads the run again and moves on);
 * `onChanged` of any other change (a tester, a reset), so the page reads the run and its table again.
 */
export function ExecutionPanel({
  orgId,
  projectId,
  orgSlug,
  projectKey,
  executionId,
  client,
  people,
  flash,
  readings = 0,
  withTestData = true,
  begun = null,
  onLeave,
  onClose,
  onRecorded,
  onChanged,
  onGone,
}: {
  orgId: string
  projectId: string
  orgSlug: string
  projectKey: string
  executionId: string
  client: SpecsClient
  people: People
  flash?: ReactNode
  /** How often the page read the run: somebody recorded, or the agent went on. The execution is read again with it. */
  readings?: number
  /** Whether the rows of the case stand beside its steps: not for a guest, who sees no test data. */
  withTestData?: boolean
  /** The result that was begun here before the person looked at the run or at another case. */
  begun?: ResultForm | null
  /** The panel goes: a result that is begun and not recorded, for when it is opened again. */
  onLeave?(form: ResultForm | null): void
  onClose(): void
  onRecorded(recorded: Recorded): void
  onChanged(): void
  onGone(): void
}) {
  const { t } = useTranslation()
  const [answer, setAnswer] = useState<TestExecutionAnswer | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadProblem, setLoadProblem] = useState<TestsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<TestsProblem | null>(null)
  const [form, setForm] = useState<ResultForm | null>(begun)
  const [resetting, setResetting] = useState(false)
  const [logging, setLogging] = useState(false)
  const [logged, setLogged] = useState<{ key: string } | null>(null)
  const opened = useRef(new Date(serverNow()).toISOString())
  const sending = useRef(false)
  /** What was sent last and got no answer. Pressed again it goes out as the same request, so that the result counts once, and its bug is filed once. */
  const unheard = useRef<{ words: string; idempotencyKey: string; body: UpdateTestExecutionBody } | null>(null)
  const alive = useRef(true)
  const heading = useRef<HTMLHeadingElement>(null)
  const evidence = useItemAttachments({ orgId, projectId, itemId: executionId, itemKey: executionId, client, targetType: 'test_execution' })
  const canFileBugs = testsRights(useHeldRights(answer?.allowed ?? [])).write
  const bugList = useBugList({ client, orgId, projectId, filters: NO_BUG_FILTERS, scope: { execution: executionId }, enabled: status === 'ready' })

  const isRecorded = useRef(false)
  const leave = useRef(() => {})
  leave.current = () => {
    // what is on its way says itself when it is refused (`tellRefused`), and a form without a word of its own is nothing to keep
    const isOwn = form !== null && !isRecorded.current && !sending.current && (form.bug !== null || form.comment !== (answer?.execution.comment ?? ''))
    onLeave?.(isOwn ? { ...form, before: [] } : null)
  }

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      leave.current()
    }
  }, [])

  // a form, a question or a save of this person is of the execution as they saw it: it keeps that version, so that the
  // answer to it says when somebody was faster
  const isBusyHere = form !== null || resetting || logging
  const isBusyNow = useRef(isBusyHere)
  isBusyNow.current = isBusyHere

  const order = useAnswerOrder()
  const load = useCallback(async (quietly = false) => {
    const counts = order.ask()
    try {
      const next = await client.call('specs.testExecutions.get', { params: { orgId, executionId } })
      if (!alive.current || (quietly && (isBusyNow.current || sending.current)) || !counts()) return null
      setAnswer(next)
      setStatus('ready')
      setLoadProblem(null)
      return next
    } catch (error) {
      if (!alive.current || !counts()) return null
      const p = testsProblem(error)
      if (p.gone) onGone()
      else {
        setLoadProblem(p)
        setStatus((s) => (s === 'ready' ? s : 'error'))
      }
      return null
    }
  }, [client, executionId, onGone, order, orgId])

  const seenReadings = useRef(readings)
  useEffect(() => {
    if (readings === seenReadings.current || isBusyHere) return
    seenReadings.current = readings
    void load(true)
    evidence.view.onReload()
    bugList.reload()
    // only a new reading, or the end of what the person had begun, reads the execution again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readings, isBusyHere])

  useEffect(() => {
    void load().then((first) => {
      // the panel takes the focus when it opens, so a keyboard or a screen reader is where the case is
      if (first) focusSoon(() => heading.current)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const send = async (body: { result?: TestResult; comment?: string; testerId?: string | null; fileBug?: { title?: string; description: string; assigneeId?: string } }): Promise<boolean> => {
    if (!answer || sending.current) return false
    sending.current = true
    setBusy(true)
    setProblem(null)
    const e = answer.execution
    const first = body.result !== undefined && body.result !== 'untested' && e.result === 'untested'
    const words = JSON.stringify(body)
    const sent = unheard.current?.words === words ? unheard.current : { words, idempotencyKey: createIdempotencyKey(), body: { version: e.version, ...body, ...(first ? { startedAt: opened.current } : {}) } }
    unheard.current = sent
    const record = () => client.call('specs.testExecutions.update', { params: { orgId, executionId }, body: sent.body }, { idempotencyKey: sent.idempotencyKey })
    try {
      const next = await record()
      unheard.current = null
      if (!alive.current) return true
      order.changed()
      setAnswer(next)
      if (body.result !== undefined && body.result !== 'untested') {
        isRecorded.current = true
        onRecorded({ key: e.caseKey, result: body.result, nextId: next.nextUntestedId, testerName: next.execution.tester?.name ?? null, bug: next.filedBug ?? null })
      } else onChanged()
      if (next.filedBug) bugList.reload()
      return true
    } catch (error) {
      if (!alive.current) {
        // the tester went on to the next case: the result of this one is missing
        tellRefused({ orgId, name: e.caseKey }, error, testsProblem, record)
        return false
      }
      const p = testsProblem(error)
      // an answer that refuses it: what is pressed next is a new request
      if (!p.retryable) unheard.current = null
      if (p.gone) {
        onGone()
        return false
      }
      setProblem(p.conflict ? { ...p, key: 'specs.tests.errors.executionConflict' } : p)
      // the execution as it is now: a change made meanwhile, or a run that ended
      if (p.conflict || p.runCompleted) {
        await load()
        onChanged()
      }
      return false
    } finally {
      sending.current = false
      if (alive.current) setBusy(false)
    }
  }

  if (status === 'loading') return <SkeletonRows rows={5} label={t('specs.tests.execution.loading')} />
  if (status === 'error' || !answer) {
    return (
      <div className="flex flex-col items-start gap-2" data-execution-load-failed="">
        <SecondaryButton className="h-7 px-2 text-label-sm" onClick={onClose} data-execution-close="">{t('specs.tests.execution.back')}</SecondaryButton>
        <TestsProblemNotice problem={loadProblem} stays />
        <SecondaryButton onClick={() => void load()}>{t('specs.project.retry')}</SecondaryButton>
      </div>
    )
  }

  const e = answer.execution
  const evidenceCount = evidence.view.items?.length ?? 0
  const closeForm = () => {
    if (!form) return
    const discard = evidence.added().filter((x) => !form.before.includes(x))
    setForm(null)
    setProblem(null)
    if (discard.length > 0) void evidence.discard(discard)
  }
  const openForm = (result: Exclude<TestResult, 'untested'>) => {
    setProblem(null)
    setLogged(null)
    isRecorded.current = false
    setForm({ result, comment: e.comment, before: evidence.added(), bug: null })
  }
  const writers = people
  const loggedNumber = logged ? bugNumberOf(logged.key) : null

  return (
    <>
      <ExecutionView
        orgSlug={orgSlug}
        projectKey={projectKey}
        answer={answer}
        people={people}
        now={serverNow()}
        busy={busy}
        problem={problem}
        flash={
          logged ? (
            <Notice tone="info">
              <span data-execution-bug-filed={logged.key}>
                {t('specs.tests.bugs.filedNotice', { key: logged.key })}{' '}
                {loggedNumber && <ShellLink href={testBugPath(orgSlug, projectKey, loggedNumber)} className="underline underline-offset-2">{t('specs.tests.bugs.openBug', { key: logged.key })}</ShellLink>}
              </span>
            </Notice>
          ) : (
            flash
          )
        }
        bugs={<ExecutionBugs orgSlug={orgSlug} projectKey={projectKey} bugs={bugList.list.items} />}
        onLogBug={canFileBugs ? () => setLogging(true) : undefined}
        headingRef={heading}
        form={
          form && answer.mayRecord ? (
            <AddResultForm
              execution={e}
              result={form.result}
              comment={form.comment}
              busy={busy}
              problem={problem}
              evidence={evidence}
              canFileBug={canFileBugs}
              bug={form.bug}
              people={writers}
              onResult={(result) => setForm((f) => (f ? { ...f, result, bug: result === 'pass' ? null : f.bug } : f))}
              onComment={(comment) => setForm((f) => (f ? { ...f, comment, bug: followComment(f.bug, comment) } : f))}
              onBug={(bug) => setForm((f) => (f ? { ...f, bug } : f))}
              onSubmit={() => {
                const bug = form.result !== 'pass' ? form.bug : null
                const fileBug = bug ? { ...(bug.title.trim() ? { title: bug.title.trim() } : {}), description: bug.description.trim(), ...(bug.assignee ? { assigneeId: bug.assignee } : {}) } : undefined
                void send({ result: form.result, comment: form.comment.trim(), ...(fileBug ? { fileBug } : {}) }).then((ok) => {
                  if (ok && alive.current) setForm(null)
                })
              }}
              onCancel={closeForm}
            />
          ) : form ? (
            <NotRecorded
              result={form.result}
              comment={form.comment === e.comment ? '' : form.comment}
              bug={form.bug}
              hasEnded={e.runStatus === 'completed'}
              onLogBug={canFileBugs ? () => setLogging(true) : undefined}
              onPutAway={() => {
                setForm(null)
                setProblem(null)
              }}
            />
          ) : null
        }
        evidence={<ItemAttachmentsView {...evidence.view} canWrite={answer.mayRecord} accept={EVIDENCE_ACCEPT} max={ATTACHMENT_LIMITS.perTestExecution} headingKey="specs.tests.execution.evidence" failureKey={evidenceFailureKey} preview />}
        testData={e.caseDeleted || !withTestData ? null : <CaseTestData orgId={orgId} projectId={projectId} caseId={e.caseId} at={{ orgSlug, projectKey }} place="run" client={client} />}
        onClose={onClose}
        onPass={() => void send({ result: 'pass' })}
        onOpenForm={openForm}
        onChangeResult={(result) => {
          if (result === 'untested') setResetting(true)
          else if (result === 'pass' && e.result !== 'pass') void send({ result: 'pass' })
          else openForm(result)
        }}
        onTester={(testerId) => void send({ testerId })}
      />
      {logging && (
        <NewBugDialog
          orgId={orgId}
          projectId={projectId}
          client={client}
          people={writers}
          where={{ executionId: e.id }}
          whereLabel={t('specs.tests.bugs.new.fromExecution', { key: e.caseKey, result: t(RESULT_KEYS[e.result]) })}
          title={form?.bug?.title}
          description={form ? form.bug?.description || form.comment : e.comment}
          onClose={() => setLogging(false)}
          onCreated={(created) => {
            setLogging(false)
            // what the run did not take is a bug now
            if (form) setForm(null)
            setProblem(null)
            setLogged({ key: created.bug.key })
            bugList.reload()
          }}
        />
      )}
      {resetting && (
        <ConfirmDialog
          name="reset-execution"
          title={t('specs.tests.execution.resetTitle', { key: e.caseKey })}
          description={
            <>
              <p data-reset-clears="">{t('specs.tests.execution.resetClears', { result: t(RESULT_KEYS[e.result]), count: evidenceCount })}</p>
              {e.comment && <p>{t('specs.tests.execution.resetComment')}</p>}
              <p>{t('specs.tests.execution.resetFinal')}</p>
            </>
          }
          confirmLabel={t('specs.tests.execution.resetConfirm')}
          busyLabel={t('specs.tests.execution.resetting')}
          danger
          describe={(error) => testsProblem(error)}
          onClose={() => setResetting(false)}
          onConfirm={async () => {
            const ok = await send({ result: 'untested' })
            setResetting(false)
            if (ok) evidence.view.onReload()
          }}
        />
      )}
    </>
  )
}
