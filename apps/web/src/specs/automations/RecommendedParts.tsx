/**
 * AUTO-2.2: the Recommended automations in the web app.
 *
 * - `RecommendedSection`, on a project's Automations page: the entries the app offers (name, what it does, its trigger,
 *   the skill it follows), the project's automations made from each (with **Update available**), and **Add** for the
 *   project's Editors, Admins and Owners. An entry that runs on code pushes asks which of the project's repositories
 *   and may be added once per repository; any other, once per project. Add makes a turned-off automation as the
 *   person: the page says so, with a link to turn it on. Nothing shows while the app offers no entry.
 *   SYNC-5: an entry that checks against a knowledge file (Architecture standards) asks which of the project's or the
 *   organisation's Ready files; with none, it says to add one first and offers no Add.
 *   SYNC-1.2: Add on an entry with a first check (Detect code drift), when the repository chosen has something for it
 *   to read, first asks: how many design documents it reads, the estimated cost and where a run stops, and what a
 *   typical month costs once it is on (RPO-13), then **Add and run the first check**, **Add without the first check** or Cancel; the status then links the first check's run.
 * - `RecommendedUpdate`, on the automation's page: which entry and version it was added from, whether the app still
 *   offers it, and **Update available** with **Review the update**: what the new version changes (the instructions,
 *   the skill, each tool's setting), what stays, then **Update to version N** or Cancel.
 *
 * Both are views: the pages read the catalogue and send Add and the update; the server decides both.
 */
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { LoadingStatus } from '../../shell/LoadingState'
import { SpecsIcon } from '../components/SpecsIcon'
import { useWhoCan } from '../components/only-read'
import { SPECS_BADGE as BADGE } from '../components/specs-styles'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Automation, RecommendedAutomation } from '@nexgile/platform-client'
import { CalendarClock, ChevronDown, FileText, GitBranch, Info, MessageSquare, Plus, Sparkles, SquareCheck, Workflow, type LucideIcon } from 'lucide-react'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { WithoutPrice } from '../agent/without-price'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL, SPECS_SECTION } from '../components/specs-styles'
import { automationPath, automationRunPath, knowledgePath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { MonthlyCostLine } from './DriftOffer'
import { LEARNING_ENTRY } from './learning-model'
import { actionWords, entryNeedsKnowledgeFile, entryNeedsRepository, firstRunPlan, instructionsOf, type KnowledgeFileOption, mayAdd, recommendedTriggerWords, repositoriesToAdd, TOOL_POLICY_KEYS, toolWords, updateChanges, usdWords } from './model'

const TRIGGER_ICONS: Partial<Record<RecommendedAutomation['trigger']['type'], LucideIcon>> = {
  code_push: GitBranch,
  document_created: FileText,
  document_edited: FileText,
  feedback_created: MessageSquare,
  once: CalendarClock,
  schedule: CalendarClock,
  work_item_labeled: SquareCheck,
}

/** Whether the focus was lost: the button that had it is gone (Add once added, Review once the update is out of date). */
const focusLost = (): boolean => typeof document !== 'undefined' && isFocusLost()

/** **Update available** beside an automation added from a Recommended entry whose version rose. */
export function UpdateBadge() {
  const { t } = useTranslation()
  return (
    <span className={`${BADGE} border-accent/50 bg-accent/10 text-foreground`} data-automation-update-available="">
      {t('specs.automations.recommended.updateAvailable')}
    </span>
  )
}

export type RecommendedListState =
  | { status: 'loading' }
  | { status: 'error'; problem: SpecsProblem }
  | { status: 'ready'; items: RecommendedAutomation[]; canManage: boolean }

/**
 * A failed Add under its entry; `automationId` links the automation the project has already. `name`: the entry's, for
 * the section to name it once the entry is no longer listed (Nexgile stopped offering it while the page was open).
 */
export type AddProblem = SpecsProblem & { automationId?: string; repository?: boolean; knowledgeFile?: boolean; offered?: false; name?: string }

export interface RecommendedSectionProps {
  orgSlug: string
  projectKey: string
  /** Nobody entered a price for the model that the project's agent works with. */
  isUnpriced?: boolean
  state: RecommendedListState
  /** LRN-1: whether the caller may add an entry that is for Owners and Admins of the project alone. */
  canSetRisky: boolean
  /** The project's automations, for the repositories a code push entry was added for already. */
  automations: ReadonlyArray<Pick<Automation, 'id' | 'trigger'>>
  /** The project's repositories (not removed); null while they are read, `failed` when the server could not say which there are. */
  repositories: ReadonlyArray<{ id: string; fullName: string }> | 'failed' | null
  /** SYNC-5: the knowledge files an entry may check against (the project's, then the organisation's); null while read. */
  knowledgeFiles?: ReadonlyArray<KnowledgeFileOption> | null
  /** They could not be read: whether there are any is not known. `onReadKnowledge` reads them again. */
  knowledgeFailed?: boolean
  onReadKnowledge?(): void
  /** The entry whose Add is on its way. */
  adding: string | null
  problems: Readonly<Record<string, AddProblem>>
  /**
   * The automation the last Add made. SYNC-1.2: `firstRun`, the first check it started (`skipped`: recorded but not
   * run); null when one was asked for and there was nothing for it to read; absent when none was asked for.
   */
  added: { automationId: string; name: string; firstRun?: { runId: string; skipped: boolean } | null } | null
  /** SYNC-1.2: the entry whose first check is being confirmed, for the repository chosen then (null: none). */
  confirming?: { entryId: string; repositoryId: string | null } | null
  onAdd(entryId: string, repositoryId: string | null, firstRun?: boolean, knowledgeFileId?: string | null): void
  /** SYNC-1.2: Add pressed on an entry with a first check to run: ask first. */
  onConfirm?(entryId: string, repositoryId: string | null): void
  onCancelConfirm?(): void
  onRetry(): void
}

/** The repositories an entry can be added for; null while nobody knows them. */
const repositoriesOf = (p: Pick<RecommendedSectionProps, 'repositories'>) => (p.repositories === 'failed' ? null : p.repositories)

/** SYNC-1.2: what the first check reads and costs, asked before Add starts it. */
function FirstRunConfirm({ entry, p, repositoryId }: { entry: RecommendedAutomation; p: RecommendedSectionProps; repositoryId: string | null }) {
  const { t } = useTranslation()
  const id = useId()
  const plan = firstRunPlan(entry, repositoryId)
  const headingRef = useRef<HTMLHeadingElement>(null)
  // opened by Add, which is gone now: the focus goes to the question
  useEffect(() => {
    headingRef.current?.focus()
  }, [])
  if (!plan) return null
  const busy = p.adding !== null
  const repository = repositoryId ? (repositoriesOf(p)?.find((r) => r.id === repositoryId)?.fullName ?? null) : null
  return (
    <div
      role="group"
      aria-labelledby={`${id}-title`}
      className="flex max-w-2xl flex-col gap-2 rounded-md border border-border px-3 py-2"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy) {
          e.stopPropagation()
          p.onCancelConfirm?.()
        }
      }}
      data-recommended-first-run={plan.documents}
    >
      <h4 ref={headingRef} id={`${id}-title`} tabIndex={-1} className="text-label-sm font-semibold outline-none" data-recommended-first-run-title="">
        {t('specs.automations.recommended.firstRun.title')}
      </h4>
      <p className="break-words text-label-sm" data-recommended-first-run-what="">
        {repository
          ? t('specs.automations.recommended.firstRun.what', { count: plan.documents, repository })
          : t('specs.automations.recommended.firstRun.whatProject', { count: plan.documents })}
      </p>
      {plan.documents > plan.checked && (
        <p className="text-label-sm" data-recommended-first-run-limit="">
          {t('specs.automations.recommended.firstRun.limit', { checked: plan.checked })}
        </p>
      )}
      <p className="text-label-sm" data-recommended-first-run-cost="">
        {p.isUnpriced ? <WithoutPrice of="cost" /> : t('specs.automations.recommended.firstRun.cost', { estimate: usdWords(plan.estimatedCostUsd), max: usdWords(plan.maxCostUsd) })}
      </p>
      {!p.isUnpriced && <MonthlyCostLine runs={plan.monthlyRuns} costUsd={plan.monthlyCostUsd} />}
      <div className="flex flex-wrap items-center gap-2">
        <PrimaryButton disabled={busy} onClick={() => p.onAdd(entry.id, repositoryId, true)} data-recommended-first-run-confirm="">
          {p.adding === entry.id ? t('specs.automations.recommended.adding') : t('specs.automations.recommended.firstRun.confirm')}
        </PrimaryButton>
        <SecondaryButton disabled={busy} onClick={() => p.onAdd(entry.id, repositoryId, false)} data-recommended-first-run-skip="">
          {t('specs.automations.recommended.firstRun.skip')}
        </SecondaryButton>
        <SecondaryButton disabled={busy} onClick={() => p.onCancelConfirm?.()} data-recommended-first-run-cancel="">
          {t('common.cancel')}
        </SecondaryButton>
      </div>
    </div>
  )
}

function EntryCard({ entry, p, canManage: manages }: { entry: RecommendedAutomation; p: RecommendedSectionProps; canManage: boolean }) {
  const { t, i18n } = useTranslation()
  const who = useWhoCan()
  const locale = i18n.language || 'en'
  const id = useId()
  const notTheirs = manages && entry.adminsOnly && !p.canSetRisky
  const canManage = manages && !notTheirs
  const needsRepository = entryNeedsRepository(entry)
  const left = repositoriesToAdd(entry, p.automations, repositoriesOf(p) ?? [])
  const [chosen, setChosen] = useState('')
  const repositoryId = left.some((r) => r.id === chosen) ? chosen : (left[0]?.id ?? '')
  // SYNC-5: the knowledge file it checks against; nothing is chosen for the person (it says what the automation reads)
  const needsFile = entryNeedsKnowledgeFile(entry)
  const files = p.knowledgeFiles ?? []
  const [chosenFile, setChosenFile] = useState('')
  const fileId = files.some((f) => f.id === chosenFile) ? chosenFile : ''
  const fileRef = useRef<HTMLSelectElement>(null)
  const trigger = recommendedTriggerWords(entry.trigger, locale, (k) => t(k))
  const action = actionWords(entry.action, (k) => t(k))
  const TriggerIcon = TRIGGER_ICONS[entry.trigger.type] ?? Workflow
  const problem = p.problems[entry.id]
  const busy = p.adding !== null
  const offered = mayAdd(entry, canManage, left.length) && (!needsFile || files.length > 0)
  // SYNC-1.2: Add asks before a first check when the repository chosen has something for it to read
  const chosenRepository = needsRepository ? repositoryId : null
  const plan = firstRunPlan(entry, chosenRepository)
  const confirming = offered && p.confirming?.entryId === entry.id && firstRunPlan(entry, p.confirming.repositoryId) !== null ? p.confirming : null
  // Cancel: the focus goes back to Add
  const addRef = useRef<HTMLButtonElement>(null)
  const wasConfirming = useRef(confirming !== null)
  useEffect(() => {
    if (wasConfirming.current && confirming === null && focusLost()) addRef.current?.focus()
    wasConfirming.current = confirming !== null
  }, [confirming])
  // Add went away with the answer (the project has it already): the focus goes to what the page says
  const problemRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (problem && focusLost()) problemRef.current?.focus()
  }, [problem, offered])
  // SYNC-5: Add without a knowledge file: the focus goes to its picker, which says what is missing
  useEffect(() => {
    if (problem?.knowledgeFile) fileRef.current?.focus()
  }, [problem])
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-background p-4" aria-labelledby={`${id}-name`} data-recommended={entry.id} data-recommended-version={entry.version}>
      <header className="flex min-w-0 items-center gap-3">
        <SpecsIcon><TriggerIcon className="size-4.5" /></SpecsIcon>
        <h3 id={`${id}-name`} className="min-w-0 break-words text-label font-semibold" data-recommended-name="">
          {entry.name}
        </h3>
      </header>
      <dl className="grid min-w-0 grid-cols-[minmax(0,4.5rem)_minmax(0,1fr)] gap-x-3 gap-y-2 rounded-md bg-sunken px-3 py-2.5 text-label-sm" data-recommended-trigger="">
        <dt className="break-words font-medium text-muted-foreground">{t('specs.automations.editor.triggerType')}</dt>
        <dd className="min-w-0 wrap-anywhere">{t(trigger.key, trigger.values)}</dd>
        <dt className="break-words font-medium text-muted-foreground">{t('specs.automations.editor.actionType')}</dt>
        <dd className="min-w-0 wrap-anywhere">{t(action.key, action.values)}</dd>
        {entry.skill && (
          <>
            <dt className="break-words font-medium text-muted-foreground">{t('specs.automations.editor.agentSkill')}</dt>
            <dd className="min-w-0 wrap-anywhere font-mono text-caption" data-recommended-skill="">{entry.skill}</dd>
          </>
        )}
      </dl>
      {entry.added.length > 0 && (
        <ul className="flex flex-col gap-2 text-label-sm" aria-label={t('specs.automations.recommended.addedLabel', { name: entry.name })} data-recommended-added="">
          {entry.added.map((a) => (
            <li key={a.automationId} className="flex flex-wrap items-center gap-2" data-recommended-added-automation={a.automationId}>
              <span>{t('specs.automations.recommended.addedAs')}</span>
              <ShellLink href={automationPath(p.orgSlug, p.projectKey, a.automationId)} className="break-words underline underline-offset-2">
                {a.name}
              </ShellLink>
              <span className="text-foreground/70">{t('specs.automations.recommended.version', { version: a.version })}</span>
              {a.updateAvailable && <UpdateBadge />}
            </li>
          ))}
        </ul>
      )}
      {notTheirs && entry.added.length === 0 && (
        <p className="flex items-start gap-2 text-label-sm text-muted-foreground" data-recommended-admins-only="">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{entry.id === LEARNING_ENTRY ? who('specs.automations.errors.adminsOnlyLearning') : who('specs.automations.recommended.adminsOnly')}</span>
        </p>
      )}
      {canManage && needsRepository && p.repositories === 'failed' && (
        <p className="text-label-sm text-foreground/70" data-recommended-repositories-failed="">{t('specs.automations.recommended.repositoriesFailed')}</p>
      )}
      {canManage && needsRepository && repositoriesOf(p)?.length === 0 && (
        <p className="flex items-start gap-2 text-label-sm text-muted-foreground" data-recommended-no-repository="">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{t('specs.automations.recommended.noRepository')}</span>
        </p>
      )}
      {canManage && needsRepository && (repositoriesOf(p)?.length ?? 0) > 0 && left.length === 0 && (
        <p className="text-label-sm text-foreground/70" data-recommended-every-repository="">
          {t('specs.automations.recommended.everyRepository')}
        </p>
      )}
      {canManage && needsFile && p.knowledgeFiles == null && p.knowledgeFailed && entry.added.length === 0 && (
        <p className="flex flex-wrap items-center gap-2 text-label-sm" data-recommended-knowledge-failed="">
          <span>{t('specs.automations.recommended.knowledgeFilesFailed')}</span>
          <SecondaryButton aria-describedby={`${id}-name`} onClick={() => p.onReadKnowledge?.()}>{t('specs.project.retry')}</SecondaryButton>
        </p>
      )}
      {canManage && needsFile && p.knowledgeFiles != null && files.length === 0 && entry.added.length === 0 && (
        <p className="flex items-start gap-2 text-label-sm text-muted-foreground" data-recommended-no-knowledge-file="">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            {t('specs.automations.recommended.noKnowledgeFile')}{' '}
            <ShellLink href={knowledgePath(p.orgSlug, p.projectKey)} aria-describedby={`${id}-name`} className="text-accent underline underline-offset-2" data-recommended-knowledge-link="">
              {t('specs.automations.recommended.openKnowledge')}
            </ShellLink>
          </span>
        </p>
      )}
      {offered && (needsFile || needsRepository) && (
        <div role="group" aria-labelledby={`${id}-name`} className="flex min-w-0 flex-wrap items-end gap-2">
          {needsFile && (
            <div className="flex min-w-0 max-w-full flex-col gap-1">
              <label htmlFor={`${id}-knowledge-file`} className="text-label-sm font-medium">
                {t('specs.automations.recommended.knowledgeFile')}
              </label>
              <select
                ref={fileRef}
                id={`${id}-knowledge-file`}
                value={fileId}
                onChange={(e) => setChosenFile(e.target.value)}
                disabled={busy}
                required
                aria-invalid={problem?.knowledgeFile ? true : undefined}
                aria-describedby={problem ? `${id}-problem` : `${id}-knowledge-file-hint`}
                className="h-9 w-full max-w-full rounded-md border border-border bg-background px-3 text-label-sm sm:w-auto"
                data-recommended-knowledge-file=""
              >
                <option value="">{t('specs.automations.recommended.knowledgeFileChoose')}</option>
                {files.map((f) => (
                  <option key={f.id} value={f.id}>
                    {t(f.origin === 'organisation' ? 'specs.automations.recommended.knowledgeFileOrg' : 'specs.automations.recommended.knowledgeFileProject', { name: f.name })}
                  </option>
                ))}
              </select>
              <span id={`${id}-knowledge-file-hint`} className="text-label-sm text-foreground/70">
                {t('specs.automations.recommended.knowledgeFileHint')}
              </span>
            </div>
          )}
          {needsRepository && (
            <div className="flex min-w-0 max-w-full flex-col gap-1">
              <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">
                {t('specs.automations.recommended.repository')}
              </label>
              <select
                id={`${id}-repository`}
                value={repositoryId}
                onChange={(e) => setChosen(e.target.value)}
                disabled={busy || confirming !== null}
                aria-invalid={problem?.repository ? true : undefined}
                aria-describedby={problem ? `${id}-problem` : undefined}
                className="h-9 max-w-full rounded-md border border-border bg-background px-3 text-label-sm"
                data-recommended-repository=""
              >
                {left.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.fullName}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}
      <div className="mt-auto flex min-w-0 flex-wrap items-start justify-between gap-2 border-t border-border pt-2">
        <details className="group min-w-0 flex-[1_1_8rem]">
          <summary className="flex min-h-9 w-fit max-w-full cursor-pointer list-none items-center gap-1.5 rounded-md px-2 text-label-sm font-medium text-muted-foreground hover:bg-fill-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" aria-labelledby={`${id}-details ${id}-name`}>
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
            <span id={`${id}-details`}>{t('specs.workItems.page.fields')}</span>
          </summary>
          <p className="px-2 pt-1 text-label-sm text-muted-foreground wrap-anywhere" data-recommended-description="">
            {entry.description}
          </p>
        </details>
        {offered && confirming === null && (
          <SecondaryButton
            ref={addRef}
            id={`${id}-add`}
            // every card has an Add: its name says of what
            aria-labelledby={`${id}-add ${id}-name`}
            className="min-h-9 gap-1.5 !px-3 text-label-sm"
            disabled={busy}
            onClick={() => (plan && p.onConfirm ? p.onConfirm(entry.id, chosenRepository) : p.onAdd(entry.id, chosenRepository, false, needsFile ? fileId || null : null))}
            aria-describedby={problem ? `${id}-problem` : undefined}
            data-recommended-add=""
          >
            <Plus aria-hidden="true" className="size-4 shrink-0 text-accent" />
            {p.adding === entry.id ? t('specs.automations.recommended.adding') : t('specs.automations.recommended.add')}
          </SecondaryButton>
        )}
      </div>
      {confirming && <FirstRunConfirm entry={entry} p={p} repositoryId={confirming.repositoryId} />}
      {problem && (
        <div ref={problemRef} id={`${id}-problem`} tabIndex={-1} className="flex flex-col gap-1 outline-none" data-recommended-problem={problem.key}>
          <Notice>
            {t(problem.key, problem.values)}
            {problem.automationId && (
              <>
                {' '}
                <ShellLink href={automationPath(p.orgSlug, p.projectKey, problem.automationId)} aria-describedby={`${id}-name`} className="underline underline-offset-2" data-recommended-problem-open="">
                  {t('specs.automations.recommended.openIt')}
                </ShellLink>
              </>
            )}
          </Notice>
        </div>
      )}
    </li>
  )
}

export function RecommendedSection(p: RecommendedSectionProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const statusRef = useRef<HTMLParagraphElement>(null)
  const goneRef = useRef<HTMLDivElement>(null)
  const listed = p.state.status === 'ready' ? p.state.items : []
  // Add's problems of entries no longer listed: said above the list, by name
  const gone = Object.entries(p.problems).filter(([entryId, problem]) => problem.offered === false && problem.name !== undefined && !listed.some((e) => e.id === entryId))
  // Added: the Add button is gone, so the focus goes to the status that says what happened
  const addedId = p.added?.automationId ?? null
  useEffect(() => {
    if (addedId) statusRef.current?.focus()
  }, [addedId])
  useEffect(() => {
    if (gone.length > 0 && focusLost()) goneRef.current?.focus()
  }, [gone.length])
  if (p.state.status === 'loading') return null
  if (p.state.status === 'ready' && p.state.items.length === 0 && gone.length === 0) return null
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} flex min-w-0 flex-col`} data-recommended-section="">
      <header className="flex items-start gap-3 border-b border-border px-4 py-3 sm:px-5 sm:py-4">
        <SpecsIcon><Sparkles className="size-5" /></SpecsIcon>
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.automations.recommended.title')}</h2>
          {p.state.status === 'ready' && (
            <p className="mt-1 text-label-sm text-muted-foreground">{who(p.state.canManage ? 'specs.automations.recommended.intro' : 'specs.automations.recommended.introRead')}</p>
          )}
        </div>
      </header>
      <div className="flex min-w-0 flex-col gap-3 p-3 sm:p-4">
        {p.state.status === 'error' ? (
          <div className="flex flex-col items-start gap-2" data-recommended-error="">
            <Notice>{t(p.state.problem.key, p.state.problem.values)}</Notice>
            <SecondaryButton onClick={p.onRetry}>{t('specs.project.retry')}</SecondaryButton>
          </div>
        ) : (
          <>
            {gone.length > 0 && (
              <div ref={goneRef} tabIndex={-1} className="flex flex-col gap-1 outline-none" data-recommended-gone="">
                {gone.map(([entryId, problem]) => (
                  <Notice key={entryId}>{t('specs.automations.recommended.errors.notOfferedNamed', { name: problem.name })}</Notice>
                ))}
              </div>
            )}
            {p.added && (
              <p ref={statusRef} role="status" tabIndex={-1} className="text-label-sm outline-none" data-recommended-added-status="">
                {t('specs.automations.recommended.addedOff', { name: p.added.name })}{' '}
                <ShellLink href={automationPath(p.orgSlug, p.projectKey, p.added.automationId)} className="underline underline-offset-2" data-recommended-added-open="">
                  {t('specs.automations.recommended.openToTurnOn')}
                </ShellLink>
                {p.added.firstRun && (
                  <>
                    {' '}
                    <span data-recommended-first-run-status={p.added.firstRun.skipped ? 'skipped' : 'started'}>
                      {t(p.added.firstRun.skipped ? 'specs.automations.recommended.firstRun.skipped' : 'specs.automations.recommended.firstRun.started')}
                    </span>{' '}
                    <ShellLink href={automationRunPath(p.orgSlug, p.projectKey, p.added.firstRun.runId)} className="underline underline-offset-2" data-recommended-first-run-open="">
                      {t('specs.automations.recommended.firstRun.open')}
                    </ShellLink>
                  </>
                )}
                {p.added.firstRun === null && (
                  <>
                    {' '}
                    <span data-recommended-first-run-status="none">{t('specs.automations.recommended.firstRun.nothing')}</span>
                  </>
                )}
              </p>
            )}
            {listed.length > 0 && (
              <ul role="list" className="grid min-w-0 gap-3 lg:grid-cols-2" aria-label={t('specs.automations.recommended.title')} data-recommended-list="">
                {listed.map((entry) => (
                  <EntryCard key={entry.id} entry={entry} p={p} canManage={p.state.status === 'ready' && p.state.canManage} />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  )
}

// ── the automation's page ───────────────────────────────────────────────────

export type RecommendedEntryState = { status: 'loading' } | { status: 'error'; problem: SpecsProblem } | { status: 'ready'; entry: RecommendedAutomation | null }

export interface RecommendedUpdateProps {
  automation: Pick<Automation, 'id' | 'action' | 'recommended'>
  entry: RecommendedEntryState
  canManage: boolean
  reviewing: boolean
  busy: boolean
  /** The form below has changes not saved yet, which an update replaces. */
  dirty: boolean
  problem: SpecsProblem | null
  onReview(): void
  onCancel(): void
  onUpdate(version: number): void
  onRetry(): void
}

function SkillName({ skill }: { skill: string | null }) {
  const { t } = useTranslation()
  return <span className="font-medium">{skill ?? t('specs.automations.recommended.noSkill')}</span>
}

function UpdateReview(p: RecommendedUpdateProps & { entry: { status: 'ready'; entry: RecommendedAutomation } }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const next = p.entry.entry
  const changes = updateChanges(p.automation.action, next.action)
  // CWK-6: what starts it changes only when nobody changed it here
  const starts = next.added.some((a) => a.automationId === p.automation.id && a.changesTrigger) ? recommendedTriggerWords(next.trigger, i18n.language || 'en', t) : null
  // opened by Review the update, which is gone now: the focus goes to the review's heading
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    headingRef.current?.focus()
  }, [])
  const instructions = instructionsOf(next.action) ?? ''
  return (
    <div className="flex flex-col gap-2" data-automation-update-review={next.version}>
      <h3 ref={headingRef} id={`${id}-title`} tabIndex={-1} className="text-label font-semibold outline-none" data-automation-update-review-title="">
        {t('specs.automations.recommended.reviewTitle', { version: next.version })}
      </h3>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-label-sm" aria-labelledby={`${id}-title`} data-automation-update-changes="">
        {starts && <li data-update-change="trigger">{t('specs.automations.recommended.changeTrigger', { trigger: t(starts.key, starts.values) })}</li>}
        {changes.nothing && !starts && <li data-update-change="nothing">{t('specs.automations.recommended.changeNothing')}</li>}
        {changes.actionType && <li data-update-change="action">{t('specs.automations.recommended.changeAction')}</li>}
        {changes.instructions ? (
          <li data-update-change="instructions">
            {t('specs.automations.recommended.changeInstructions')}
            <details className="mt-1">
              <summary className="cursor-pointer underline underline-offset-2">{t('specs.automations.recommended.readInstructions')}</summary>
              <p className="mt-1 whitespace-pre-wrap break-words rounded-md border border-border px-2 py-1.5" data-update-instructions="">
                {instructions}
              </p>
            </details>
          </li>
        ) : (
          !changes.nothing && <li data-update-change="instructions-same">{t('specs.automations.recommended.sameInstructions')}</li>
        )}
        {changes.skill && (
          <li data-update-change="skill">
            {t('specs.automations.recommended.changeSkill')} <SkillName skill={changes.skill.from} /> → <SkillName skill={changes.skill.to} />
          </li>
        )}
        {changes.tools.map((c) => (
          <li key={c.tool} data-update-change="tool" data-update-tool={c.tool}>
            <span className="font-medium">{toolWords(c.tool, (k) => t(k))}</span> <span className="text-foreground/70">({c.tool})</span>: {t(TOOL_POLICY_KEYS[c.from])} → {t(TOOL_POLICY_KEYS[c.to])}
          </li>
        ))}
      </ul>
      <p className="text-label-sm text-foreground/70">{t(starts ? 'specs.automations.recommended.staysOther' : 'specs.automations.recommended.stays')}</p>
      {p.dirty && (
        <Notice tone="info">
          <span data-automation-update-dirty="">{t('specs.automations.recommended.dirty')}</span>
        </Notice>
      )}
      {p.problem && (
        <div tabIndex={-1} className="outline-none" data-automation-update-problem={p.problem.key}>
          <Notice>{t(p.problem.key, p.problem.values)}</Notice>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <PrimaryButton disabled={p.busy} onClick={() => p.onUpdate(next.version)} data-automation-update-confirm="">
          {p.busy ? t('specs.automations.recommended.updating') : t('specs.automations.recommended.updateTo', { version: next.version })}
        </PrimaryButton>
        <SecondaryButton disabled={p.busy} onClick={p.onCancel} data-automation-update-cancel="">
          {t('common.cancel')}
        </SecondaryButton>
      </div>
    </div>
  )
}

/** The entry's version in the catalogue as read now; the automation's own answer until it is read. */
function latestVersion(a: Pick<Automation, 'recommended'>, state: RecommendedEntryState): number | null {
  return (state.status === 'ready' ? state.entry?.version : null) ?? a.recommended?.latestVersion ?? null
}

function isStillOffered(a: Pick<Automation, 'recommended'>, state: RecommendedEntryState): boolean {
  return state.status === 'ready' ? state.entry !== null : a.recommended?.latestVersion != null
}

/** The entry has a newer version than the automation: there is something to decide. */
export function isUpdateOffered(a: Pick<Automation, 'recommended'>, state: RecommendedEntryState): boolean {
  return a.recommended !== null && isStillOffered(a, state) && (latestVersion(a, state) ?? 0) > a.recommended.version
}

export function RecommendedUpdate(p: RecommendedUpdateProps) {
  const { t } = useTranslation()
  const rec = p.automation.recommended
  const entry = p.entry.status === 'ready' ? p.entry.entry : null
  const latest = latestVersion(p.automation, p.entry)
  const updateAvailable = rec !== null && latest !== null && latest > rec.version
  const offered = isStillOffered(p.automation, p.entry)
  const sectionRef = useRef<HTMLElement>(null)
  const reviewRef = useRef<HTMLButtonElement>(null)
  const wasReviewing = useRef(p.reviewing)
  // Cancel: the focus goes back to Review the update
  useEffect(() => {
    if (wasReviewing.current && !p.reviewing) reviewRef.current?.focus()
    wasReviewing.current = p.reviewing
  }, [p.reviewing])
  // a refused update that took the review away (up to date, no longer offered): the focus goes to what the page says
  useEffect(() => {
    if (p.problem && focusLost()) sectionRef.current?.querySelector<HTMLElement>('[data-automation-update-problem]')?.focus()
  }, [p.problem, updateAvailable, offered])
  if (!rec) return null
  return (
    <section ref={sectionRef} className={SPECS_SECTION} aria-label={t('specs.automations.recommended.title')} data-automation-recommended={rec.entryId}>
      <p className="text-label-sm" data-automation-recommended-from="">
        {entry
          ? t('specs.automations.recommended.fromEntry', { name: entry.name, version: rec.version })
          : t('specs.automations.recommended.fromUnnamed', { version: rec.version })}
      </p>
      {!offered && (
        <p className="text-label-sm text-foreground/70" data-automation-recommended-gone="">
          {t('specs.automations.recommended.noLongerOffered')}
        </p>
      )}
      {p.entry.status === 'error' && (
        <div className="flex flex-col items-start gap-2">
          <Notice>{t(p.entry.problem.key, p.entry.problem.values)}</Notice>
          <SecondaryButton onClick={p.onRetry}>{t('specs.project.retry')}</SecondaryButton>
        </div>
      )}
      {offered && updateAvailable && (
        <div className="flex flex-col gap-2 rounded-md border border-accent/50 bg-accent/10 px-3 py-2" data-automation-update={latest}>
          <p className="flex flex-wrap items-center gap-2 text-label-sm">
            <UpdateBadge />
            <span>{t('specs.automations.recommended.updateWhat', { version: latest })}</span>
            {p.canManage && !p.reviewing && (
              <SecondaryButton ref={reviewRef} onClick={p.onReview} data-automation-update-review-open="">
                {t('specs.automations.recommended.review')}
              </SecondaryButton>
            )}
          </p>
          {p.canManage && p.reviewing && p.entry.status === 'loading' && <LoadingStatus>{t('specs.automations.loading')}</LoadingStatus>}
          {p.canManage && p.reviewing && p.entry.status === 'ready' && p.entry.entry && <UpdateReview {...p} entry={{ status: 'ready', entry: p.entry.entry }} />}
        </div>
      )}
      {!updateAvailable && p.problem && (
        <div tabIndex={-1} className="outline-none" data-automation-update-problem={p.problem.key}>
          <Notice>{t(p.problem.key, p.problem.values)}</Notice>
        </div>
      )}
    </section>
  )
}
