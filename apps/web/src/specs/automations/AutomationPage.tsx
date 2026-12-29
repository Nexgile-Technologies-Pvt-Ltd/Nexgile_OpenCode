/**
 * One automation, `/o/:orgSlug/specs/:projectKey/automations/<id>` (or `/new`), SAG-04 step 8:
 *
 * - its state, who it runs as and, while someone is asked to press Take over, who; that member gets **Take over**
 *   here (the project's other managers see who is asked);
 * - Turn on or off (Turn on also ends a pause), Run now (the run shows in the history at once) and Delete (asked once more inline: no browser
 *   dialog), for the project's Editors, Admins and Owners;
 * - the editor (`AutomationForm`), checked before it is sent; a problem the server names goes under its field;
 * - the notes that its runs keep for the next one (LRN-3, `NotesParts`);
 * - what each run of **Improve our skills** read, with the shared chats (LRN-4, `LearningParts`);
 * - the run history, newest first, filtered by status, read again every 5 seconds while a run is going; each run
 *   opens its detail page.
 *
 * While the organisation's automations are paused, the banner says so on this page too.
 *
 * AUTO-3: the editor holds one to five triggers (**Add a trigger**, **Remove**), the summary names them all, and
 * **Test** (`TestParts`) runs the automation once on a record the person picks; Test runs carry a Test badge in the
 * history.
 *
 * On the new screens (SHL-6) the state, Run now and Turn on or off stand in the page's bar and Delete in its menu (`AutomationBar`),
 * the form comes first, and what goes with it stands beside it: in short, the test, the notes, what was read and the runs.
 *
 * AUTO-2.2: an automation added from a Recommended entry says which, and **Update available** once the entry's version
 * rose: **Review the update** shows what the new version changes; **Update to version N** replaces the action's
 * instructions, skill and tools (the server keeps the rest), and the form starts again from the result.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AUTOMATION_RUN_STATUSES, createIdempotencyKey, type Automation, type AutomationRun, type AutomationRunStatus, type AutomationsPause, type ReleaseBranch, type SpecProjectDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatRelative } from '../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { codeOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_SECTION } from '../components/specs-styles'
import { hostedRepositories } from '../database/model'
import { allMembers, allRepositories, allSpecs } from '../every-page'
import { useChoicesRound } from '../hooks/use-choices'
import { useChoicesInAddress } from '../hooks/useInAddress'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsaved } from '../hooks/useUnsaved'
import { useModelWords } from '../model-words/use-model-words'
import { WithProject } from '../pages/ProjectHomePage'
import { automationPath, automationRunPath, automationsPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { AutomationBar, AutomationInShort, DeleteAutomationDialog } from './AutomationBar'
import { AutomationForm, type AutomationRepository, type FormPerson } from './AutomationForm'
import {
  automationProblem,
  AUTOMATIONS_POLL_MS,
  AUTOMATIONS_REFRESH_MS,
  bodyOf,
  browserTimezone,
  draftOf,
  filledForm,
  formAfterRead,
  type AutomationSkill,
  isSkillName,
  isTurnedOn,
  mayTakeOver,
  newTriggerDraft,
  rightsOf,
  RUN_STATUS_KEYS,
  runIsGoing,
  runReasonWords,
  RUNS_PAGE_SIZE,
  runsReadAgain,
  stillWrong,
  type RunsShown,
  loadKnowledgeFileOptions,
  triggersOf,
  timeIsPast,
  triggersText,
  updateRecommendedProblem,
  type AutomationDraft,
  type AutomationFormState,
  type FieldKey,
  type KnowledgeFileOption,
  pendingTakeOver,
  pendingWords,
} from './model'
import { LEARNING_ENTRY } from './learning-model'
import { LearningReadsPanel } from './LearningParts'
import { AutomationNotesPanel } from './NotesParts'
import { PauseBanner, RunReason, RunStatusBadge, StateBadge, TestRunBadge } from './parts'
import { isUpdateOffered, RecommendedUpdate, type RecommendedEntryState } from './RecommendedParts'
import { AutomationTest } from './TestParts'

// ── the header: state, run-as, Take over and the controls ───────────────────

export interface AutomationControlsProps {
  automation: Automation
  canManage: boolean
  /** The signed-in person may press Take over. */
  canTakeOver: boolean
  confirmingDelete: boolean
  busy: boolean
  now: number
  onToggle(): void
  onRunNow(): void
  onTakeOver(): void
  onAskDelete(): void
  onDelete(): void
  onCancelDelete(): void
}

/** While somebody is asked to press Take over: who, and for that person the button. */
export function TakeOverNotice({ automation: a, canTakeOver, busy, onTakeOver }: Pick<AutomationControlsProps, 'automation' | 'canTakeOver' | 'busy' | 'onTakeOver'>) {
  const { t } = useTranslation()
  const words = pendingWords(a, canTakeOver, t('specs.automations.person.deleted'))
  if (!words) return null
  return (
    <Notice tone="info">
      <span className="flex flex-wrap items-center gap-2" data-automation-pending={a.pendingRunAs?.userId}>
        {t(words.key, words.values)}
        {canTakeOver && (
          <PrimaryButton disabled={busy} onClick={onTakeOver} data-automation-take-over="">
            {t('specs.automations.detail.takeOver')}
          </PrimaryButton>
        )}
      </span>
    </Notice>
  )
}

export function AutomationControls(p: AutomationControlsProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const a = p.automation
  const deleted = t('specs.automations.person.deleted')
  // a paused automation is still enabled: Turn on ends the pause
  const on = isTurnedOn(a)
  return (
    <section className={SPECS_SECTION} aria-label={t('specs.automations.detail.label')} data-automation-controls="">
      <div className="flex flex-wrap items-center gap-2">
        <StateBadge automation={a} />
        <span className="text-label-sm" data-automation-run-as="">
          {a.runAs ? t('specs.automations.detail.runAs', { person: a.runAs.name ?? deleted }) : t('specs.automations.runAs.nobody')}
        </span>
        {a.nextRunAt && a.state === 'active' && <span className="text-label-sm text-foreground/70" data-automation-next="">{t('specs.automations.list.nextRun', { when: formatRelative(a.nextRunAt, p.now, { locale }) })}</span>}
        {timeIsPast(a) && <span className="text-label-sm text-foreground/70" data-automation-over="">{t('specs.automations.list.timePast')}</span>}
      </div>
      <TakeOverNotice automation={a} canTakeOver={p.canTakeOver} busy={p.busy} onTakeOver={p.onTakeOver} />
      {p.canManage && (
        <div className="flex flex-wrap items-center gap-2">
          <SecondaryButton disabled={p.busy} onClick={p.onToggle} data-automation-toggle={on ? 'off' : 'on'}>
            {t(on ? 'specs.automations.detail.turnOff' : 'specs.automations.detail.turnOn')}
          </SecondaryButton>
          <SecondaryButton disabled={p.busy} onClick={p.onRunNow} data-automation-run-now="">
            {t('specs.automations.detail.runNow')}
          </SecondaryButton>
          {!p.confirmingDelete ? (
            <DangerButton disabled={p.busy} onClick={p.onAskDelete} data-automation-delete="">
              {t('specs.automations.detail.delete')}
            </DangerButton>
          ) : (
            <span className="flex flex-wrap items-center gap-2" role="group" aria-label={t('specs.automations.detail.deleteConfirm', { name: a.name })}>
              <span className="text-label-sm">{t('specs.automations.detail.deleteConfirm', { name: a.name })}</span>
              <DangerButton disabled={p.busy} onClick={p.onDelete} data-automation-delete-confirm="">
                {t('specs.automations.detail.deleteYes')}
              </DangerButton>
              <SecondaryButton disabled={p.busy} onClick={p.onCancelDelete}>
                {t('common.cancel')}
              </SecondaryButton>
            </span>
          )}
        </div>
      )}
    </section>
  )
}

// ── the run history ─────────────────────────────────────────────────────────

export interface RunHistoryProps {
  orgSlug: string
  projectKey: string
  runs: readonly AutomationRun[]
  status: AutomationRunStatus | ''
  hasMore: boolean
  busy: boolean
  now: number
  onStatus(status: AutomationRunStatus | ''): void
  onMore(): void
}

export function RunHistory(p: RunHistoryProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  return (
    <section aria-labelledby={`${id}-title`} className={SPECS_SECTION} data-automation-runs="">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.automations.runs.title')}</h2>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-filter`} className="text-label-sm font-medium">{t('specs.automations.runs.filter')}</label>
          <select id={`${id}-filter`} value={p.status} onChange={(e) => p.onStatus(e.target.value as AutomationRunStatus | '')} className="h-9 rounded-md border border-border bg-background px-3 text-label-sm" data-automation-runs-filter="">
            <option value="">{t('specs.automations.runs.all')}</option>
            {AUTOMATION_RUN_STATUSES.map((s) => (
              <option key={s} value={s}>{t(RUN_STATUS_KEYS[s])}</option>
            ))}
          </select>
        </div>
      </div>
      {p.runs.length === 0 ? (
        <p className="text-label-sm text-foreground/70" data-automation-runs-empty="">{t('specs.automations.runs.empty')}</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border" data-automation-runs-list="">
          {p.runs.map((run) => (
            <li key={run.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-label-sm" data-automation-run={run.id}>
              <RunStatusBadge status={run.status} />
              {run.test && <TestRunBadge />}
              <ShellLink href={automationRunPath(p.orgSlug, p.projectKey, run.id)} className="underline underline-offset-2" data-automation-run-link="">
                {t('specs.automations.runs.when', { when: relativeTime(run.createdAt, p.now, locale) ?? run.createdAt })}
              </ShellLink>
              <span className="text-foreground/70">
                {run.requestedBy
                  ? t(run.test ? 'specs.automations.runs.testByPerson' : 'specs.automations.runs.byPerson', { person: run.requestedBy.name ?? t('specs.automations.person.deleted') })
                  : t('specs.automations.runs.byTrigger')}
              </span>
              <RunReason run={run} />
            </li>
          ))}
        </ul>
      )}
      {p.hasMore && (
        <SecondaryButton className="self-start" disabled={p.busy} onClick={p.onMore} data-automation-runs-more="">
          {t('specs.automations.runs.more')}
        </SecondaryButton>
      )}
    </section>
  )
}

// ── the page ────────────────────────────────────────────────────────────────

const ALL_RUNS = { runs: '' } as const
type Loaded = { status: 'loading' } | { status: 'ready'; automation: Automation | null; orgPause: AutomationsPause } | { status: 'error'; error: unknown }

const CHOICES: ReadonlySet<string> = new Set(['member', 'spec', 'phase', 'repository', 'release', 'knowledge_folder'])
/** Of the files only that one came: while they are read there are many events. */
const changesChoices = ({ objectType, verb }: { objectType: string; verb: string }) => CHOICES.has(objectType) || verb === 'specs.knowledge.file_added'

function useProjectChoices(client: SpecsClient, orgId: string, projectId: string, releases: boolean) {
  const [members, setMembers] = useState<FormPerson[]>([])
  const [specs, setSpecs] = useState<Array<{ id: string; title: string }>>([])
  // CWK-6: the phases a label trigger may name
  const [phases, setPhases] = useState<Array<{ id: string; name: string }>>([])
  const [repositories, setRepositories] = useState<AutomationRepository[]>([])
  // RPO-14: the branches of the project's releases (null until read, and while release branches are not offered)
  const [releaseBranches, setReleaseBranches] = useState<ReleaseBranch[] | null>(null)
  // AUTO-1.3: the skills an agent prompt may follow (null until read, and when they cannot be)
  const [skills, setSkills] = useState<AutomationSkill[] | null>(null)
  // SYNC-5: the knowledge files an agent prompt may check against (null until read, and when they cannot be)
  const [knowledgeFiles, setKnowledgeFiles] = useState<KnowledgeFileOption[] | null>(null)
  const round = useChoicesRound(orgId, projectId, changesChoices)
  useEffect(() => {
    let live = true
    const params = { orgId, projectId }
    allMembers(client, params).then(
      (items) => live && setMembers(items.filter((m) => m.role !== 'viewer' && !m.accountDeleted).map((m) => ({ userId: m.userId, name: m.displayName })).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))),
      () => undefined,
    )
    allSpecs(client, params).then(
      (items) => live && setSpecs(items.map((s) => ({ id: s.id, title: s.title }))),
      () => undefined,
    )
    client.call('specs.phases.list', { params }).then(
      (list) => live && setPhases([...list.items].sort((a, b) => a.position - b.position).map((x) => ({ id: x.id, name: x.name }))),
      () => undefined,
    )
    allRepositories(client, params).then(
      (items) => live && setRepositories(hostedRepositories(items).filter((r) => !r.removed).map((r) => ({ id: r.gitRepositoryId, fullName: r.fullName, provider: r.provider }))),
      () => undefined,
    )
    if (releases) {
      client.call('specs.releaseFixes.list', { params }).then(
        (list) => live && setReleaseBranches(list.state === 'ready' ? list.branches : null),
        () => undefined,
      )
    } else setReleaseBranches(null)
    client.call('specs.skills.list', { params }).then(
      (list) => live && setSkills(list.items.filter((sk) => isSkillName(sk.name)).map((sk) => ({ name: sk.name, title: sk.title, source: sk.source, ...(sk.formerNames ? { formerNames: sk.formerNames } : {}) })).sort((a, b) => a.name.localeCompare(b.name))),
      () => undefined,
    )
    void loadKnowledgeFileOptions(client, orgId, projectId).then((files) => live && setKnowledgeFiles(files))
    return () => {
      live = false
    }
  }, [client, orgId, projectId, releases, round])
  return { members, specs, phases, repositories, releaseBranches, skills, knowledgeFiles }
}

/** What a save says when somebody else changed the automation since this page read it. */
const VERSION_CONFLICT = 'specs.automations.errors.versionConflict'

function AutomationScreen({ org, project, automationId, client }: { org: CurrentOrg; project: SpecProjectDetail; automationId: string | null; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const { session } = useSession()
  const me = session?.user.id ?? ''
  const rights = rightsOf(project.myRole)
  const modelWords = useModelWords(client, org.orgId, project.id)
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [form, setForm] = useState<AutomationFormState | null>(null)
  const draft = form?.draft ?? null
  const [fields, setFields] = useState<FieldKey[]>([])
  // AUTO-3: where the focus goes once the form shows an added trigger, or lost a removed one
  const focusAfterEdit = useRef<string | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [toolProblem, setToolProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  /** Where what came of the last press is said: beside Save, which a long form puts far below the top of the page, or on top. */
  const [saidBy, setSaidBy] = useState<'page' | 'form'>('page')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const isNewLook = useNewScreens()
  const [runs, setRuns] = useState<RunsShown>({ items: [], nextCursor: null })
  const [{ runs: status }, setShownRuns] = useChoicesInAddress<{ runs: AutomationRunStatus | '' }>(ALL_RUNS, { runs: AUTOMATION_RUN_STATUSES })
  const choices = useProjectChoices(client, org.orgId, project.id, useFlag('specs.release_fixes', org.orgId))
  const automation = loaded.status === 'ready' ? loaded.automation : null
  // AUTO-2.2: the Recommended entry it was added from, as the catalogue lists it now
  const [entry, setEntry] = useState<RecommendedEntryState>({ status: 'loading' })
  const [reviewing, setReviewing] = useState(false)
  const [updating, setUpdating] = useState(false)
  const updatingRef = useRef(false)
  const [updateProblem, setUpdateProblem] = useState<SpecsProblem | null>(null)
  // after an update the review is gone: the focus goes to the status that says it was made
  const focusSaved = useRef(false)
  const savedRef = useRef<HTMLParagraphElement>(null)
  const entryId = automation?.recommended?.entryId ?? null

  const reads = useRef(0)
  /** `again`: the page shows the automation already, and goes on showing it when the server cannot be asked. */
  const load = useCallback(async (again = false) => {
    const turn = ++reads.current
    if (automationId === null) {
      try {
        const state = await client.call('specs.automations.pauseState', { params: { orgId: org.orgId } })
        setLoaded({ status: 'ready', automation: null, orgPause: state.orgPause })
      } catch {
        setLoaded({ status: 'ready', automation: null, orgPause: null })
      }
      return
    }
    try {
      const answer = await client.call('specs.automations.get', { params: { orgId: org.orgId, automationId } })
      if (answer.automation.projectId !== project.id) throw Object.assign(new Error('not found'), { status: 404, code: 'not_found' })
      if (turn === reads.current) setLoaded({ status: 'ready', automation: answer.automation, orgPause: answer.orgPause })
    } catch (error) {
      if (turn !== reads.current) return
      setLoaded((now) => (again && now.status === 'ready' && specsProblem(error).retryable === true ? now : { status: 'error', error }))
    }
  }, [automationId, client, org.orgId, project.id])

  useEffect(() => {
    void load()
  }, [load])

  const loadEntry = useCallback(async () => {
    if (!entryId) return
    try {
      const list = await client.call('specs.automations.recommended', { params: { orgId: org.orgId, projectId: project.id } })
      setEntry({ status: 'ready', entry: list.items.find((e) => e.id === entryId) ?? null })
    } catch (error) {
      setEntry({ status: 'error', problem: specsProblem(error) })
    }
  }, [client, entryId, org.orgId, project.id])
  useEffect(() => {
    void loadEntry()
  }, [loadEntry])

  const updateToEntry = async (version: number) => {
    if (!automation || updatingRef.current) return
    updatingRef.current = true
    setUpdating(true)
    setUpdateProblem(null)
    setSaved(null)
    setSaidBy('page')
    try {
      const answer = await client.call('specs.automations.updateRecommended', { params: { orgId: org.orgId, automationId: automation.id }, body: { version } })
      refill(answer.automation, answer.orgPause)
      setFields([])
      setProblem(null)
      setToolProblem(null)
      setReviewing(false)
      focusSaved.current = true
      setSaved('specs.automations.recommended.updated')
      await loadEntry()
    } catch (error) {
      const found = updateRecommendedProblem(error)
      setUpdateProblem(found)
      if (found.reload) await Promise.all([load(), loadEntry()])
    } finally {
      updatingRef.current = false
      setUpdating(false)
    }
  }

  useEffect(() => {
    if (saved && focusSaved.current) savedRef.current?.focus()
    focusSaved.current = false
  }, [saved])

  // the form starts from what was read; read again, it keeps what a person typed
  const draftSource = loaded.status === 'ready' ? loaded.automation : undefined
  useEffect(() => {
    if (draftSource === undefined) return
    if (draftSource === null && !me) return
    setForm((f) => formAfterRead(f, draftSource, me, browserTimezone()))
  }, [draftSource, me])

  const loadRuns = useCallback(
    async (more: string | null, again = false) => {
      if (!automationId) return
      const page = await client.call('specs.automations.runs', { params: { orgId: org.orgId, automationId }, query: { limit: RUNS_PAGE_SIZE, ...(status ? { status } : {}), ...(more ? { cursor: more } : {}) } })
      setRuns((r) => (more ? { items: [...r.items, ...page.items.filter((x) => !r.items.some((o) => o.id === x.id))], nextCursor: page.nextCursor } : again ? runsReadAgain(r, page) : { items: page.items, nextCursor: page.nextCursor }))
    },
    [automationId, client, org.orgId, status],
  )
  useEffect(() => {
    void loadRuns(null).catch(() => undefined)
  }, [loadRuns])
  const going = runs.items.some(runIsGoing)
  useEffect(() => {
    if (!going) return
    const timer = setInterval(() => {
      void loadRuns(null, true).catch(() => undefined)
      void load(true)
    }, AUTOMATIONS_POLL_MS)
    return () => clearInterval(timer)
  }, [going, load, loadRuns])
  // somebody else may have changed the automation since; what was typed here stays
  usePeriodicRefresh(() => {
    if (going || busy) return
    void loadRuns(null, true).catch(() => undefined)
    if (automationId !== null) void load(true)
  }, AUTOMATIONS_REFRESH_MS)

  const act = async (op: () => Promise<void>, from: 'page' | 'form' = 'page') => {
    setBusy(true)
    setSaidBy(from)
    setProblem(null)
    setToolProblem(null)
    setSaved(null)
    try {
      await op()
    } catch (error) {
      const found = automationProblem(error)
      setProblem(found)
      if (found.draftField) setFields([found.draftField])
      setToolProblem(found.draftField === 'agentTools' && typeof found.values?.tool === 'string' ? found.values.tool : null)
    } finally {
      setBusy(false)
    }
  }

  const replace = (a: Automation, orgPause: AutomationsPause) => {
    // an answer that is still on its way is older
    reads.current++
    setLoaded({ status: 'ready', automation: a, orgPause })
  }
  // after a save or an update: the form shows what the automation is now
  const refill = (a: Automation, orgPause: AutomationsPause) => {
    setForm(filledForm(a, me, browserTimezone()))
    replace(a, orgPause)
  }
  const setDraft = (d: AutomationDraft) => setForm((f) => (f ? { ...f, draft: d } : f))
  /** What a person changed in the form: a field that is right again loses its mark, and the sentence above the form goes with the last one. */
  const change = (patch: Partial<AutomationDraft>) => {
    setForm((f) => (f ? { ...f, draft: { ...f.draft, ...patch } } : f))
    if (!draft || fields.length === 0) return
    const left = stillWrong(fields, draft, { ...draft, ...patch })
    setFields(left)
    if (left.length === 0) setProblem((p) => (p?.key === 'specs.automations.editor.fix' ? null : p))
  }

  useEffect(() => {
    const selector = focusAfterEdit.current
    if (!selector) return
    focusAfterEdit.current = null
    document.querySelector<HTMLElement>(selector)?.focus()
  }, [draft])

  const addTrigger = () => {
    if (!draft) return
    const n = draft.moreTriggers.length + 1
    focusAfterEdit.current = `[data-automation-field="triggers.${n}.triggerType"]`
    setDraft({ ...draft, moreTriggers: [...draft.moreTriggers, newTriggerDraft(draft, browserTimezone())] })
  }
  const removeTrigger = (index: number) => {
    if (!draft) return
    // the triggers after it move up: their problems are named again at the next save
    focusAfterEdit.current = '[data-automation-add-trigger]'
    setFields((f) => f.filter((k) => !k.startsWith('triggers.')))
    setDraft({ ...draft, moreTriggers: draft.moreTriggers.filter((_, i) => i !== index) })
  }

  const save = () =>
    void act(async () => {
      if (!draft) return
      const checked = bodyOf(draft)
      if (!checked.ok) {
        setFields(checked.fields)
        setProblem({ key: 'specs.automations.editor.fix' })
        document.querySelector<HTMLElement>(`[data-automation-field="${checked.fields[0]}"]`)?.focus()
        return
      }
      setFields([])
      if (automation === null) {
        const answer = await client.call('specs.automations.create', {
          params: { orgId: org.orgId, projectId: project.id },
          body: { ...checked.body, enabled: true, ...(draft.runAsUserId && draft.runAsUserId !== me ? { runAsUserId: draft.runAsUserId } : {}) },
        }, { idempotencyKey: createIdempotencyKey() })
        navigateShell(automationPath(org.slug, project.key, answer.automation.id), { replace: true })
        return
      }
      const from = form?.from ?? automation
      const runAsChanged = draft.runAsUserId !== (from.pendingRunAs?.userId ?? from.runAs?.userId ?? '')
      const answer = await client.call('specs.automations.update', {
        params: { orgId: org.orgId, automationId: automation.id },
        body: { ...checked.body, ...(runAsChanged && draft.runAsUserId ? { runAsUserId: draft.runAsUserId } : {}), expectedUpdatedAt: from.updatedAt },
      })
      refill(answer.automation, answer.orgPause)
      const waits = pendingTakeOver(answer.automation)
      setSaved(waits === null ? 'specs.automations.editor.saved' : waits === 'paused' ? 'specs.automations.editor.savedPendingPaused' : 'specs.automations.editor.savedPending')
    }, 'form')

  const toggle = (a: Automation) =>
    void act(async () => {
      const answer = await client.call(isTurnedOn(a) ? 'specs.automations.disable' : 'specs.automations.enable', { params: { orgId: org.orgId, automationId: a.id } })
      replace(answer.automation, answer.orgPause)
    })
  const runNow = (a: Automation) =>
    void act(async () => {
      const { run } = await client.call('specs.automations.runNow', { params: { orgId: org.orgId, automationId: a.id } }, { idempotencyKey: createIdempotencyKey() })
      // a run that did not start (Pause all, the runs of today are used) says why, not that it started
      const why = run.status === 'skipped' ? runReasonWords(run) : null
      if (why) setProblem(why)
      else setSaved('specs.automations.detail.runQueued')
      await loadRuns(null)
    })
  const takeOver = (a: Automation) =>
    void act(async () => {
      try {
        const answer = await client.call('specs.automations.acceptRunAs', { params: { orgId: org.orgId, automationId: a.id }, body: { seen: a.updatedAt } })
        replace(answer.automation, answer.orgPause)
      } catch (error) {
        if (codeOf(error) !== 'version_conflict') throw error
        // it works with the person's rights: they read what it is now before they press again
        await load()
        setProblem({ key: 'specs.automations.errors.changedBeforeTakeOver' })
        return
      }
      setSaved('specs.automations.detail.tookOver')
    })
  const remove = async (a: Automation) => {
    await client.call('specs.automations.delete', { params: { orgId: org.orgId, automationId: a.id } })
    navigateShell(automationsPath(org.slug, project.key), { isGone: true })
  }

  const locale = i18n.language || 'en'
  const now = serverNow()
  // the notes and what was read are asked again when a run has ended
  const endedRunsKey = automation ? [automation.updatedAt, ...runs.items.filter((r) => !runIsGoing(r)).map((r) => r.id)].join() : ''
  // until it is read, one that exists is not called a new one
  const title = automation ? automation.name : t(automationId === null ? 'specs.automations.editor.newTitle' : 'specs.automations.editor.oneTitle')
  // the form has changes an update would replace
  const dirty = useMemo(() => (automation && draft ? JSON.stringify(draft) !== JSON.stringify(draftOf(automation, me, browserTimezone())) : false), [automation, draft, me])

  // words and choices that are not saved: the page asks before it is left
  const isBegun = useMemo(() => form !== null && JSON.stringify(form.draft) !== JSON.stringify(draftOf(form.from, me, browserTimezone())), [form, me])
  useUnsaved(isBegun && !busy)

  const readName = (id: string) => choices.repositories.find((r) => r.id === id)?.fullName ?? null
  const summary = automation ? triggersText(triggersOf(automation), locale, (k, v) => t(k, v), readName) : ''
  const said: ReactNode = (saved || problem) && (
    <>
      {saved && (
        <p ref={savedRef} role="status" tabIndex={-1} className="text-label-sm outline-none" data-automation-saved="">
          {t(saved)}
        </p>
      )}
      <SpecsProblemNotice problem={problem} />
    </>
  )
  const test = automation && rights.canManage && (
    <AutomationTest
      // triggers changed by a save: it starts again with the records of what they are now
      key={JSON.stringify(triggersOf(automation))}
      orgId={org.orgId}
      orgSlug={org.slug}
      projectKey={project.key}
      automation={automation}
      client={client}
      now={now}
      repositoryName={readName}
      onStarted={() => {
        void loadRuns(null).catch(() => undefined)
      }}
    />
  )
  const recommended = automation && (
    <RecommendedUpdate
      automation={automation}
      entry={entry}
      canManage={rights.canManage}
      reviewing={reviewing}
      busy={updating || busy}
      dirty={dirty}
      problem={updateProblem}
      onReview={() => {
        setUpdateProblem(null)
        setReviewing(true)
      }}
      onCancel={() => {
        setUpdateProblem(null)
        setReviewing(false)
      }}
      onUpdate={(version) => void updateToEntry(version)}
      onRetry={() => void loadEntry()}
    />
  )
  const editor = (beside: ReactNode) => draft && (
    <AutomationForm
      draft={draft}
      onChange={change}
      fields={fields}
      canManage={rights.canManage}
      canSetRisky={rights.canSetRisky}
      programme={project.kind === 'programme'}
      members={choices.members}
      runAsName={draft.runAsUserId === me ? (session?.user.displayName ?? null) : ([automation?.pendingRunAs, automation?.runAs].find((x) => x?.userId === draft.runAsUserId)?.name ?? null)}
      specs={choices.specs}
      phases={choices.phases}
      repositories={choices.repositories}
      releaseBranches={choices.releaseBranches}
      skills={choices.skills}
      knowledgeFiles={choices.knowledgeFiles}
      modelWords={modelWords}
      toolProblem={toolProblem}
      busy={busy}
      isNew={automation === null}
      said={beside}
      onSubmit={save}
      onAddTrigger={addTrigger}
      onRemoveTrigger={removeTrigger}
      onCancel={() => {
        if (!automation) return navigateShell(automationsPath(org.slug, project.key))
        // somebody else saved meanwhile: read what they made of it, which this page does not have yet
        if (problem?.key === VERSION_CONFLICT) {
          void act(async () => {
            const answer = await client.call('specs.automations.get', { params: { orgId: org.orgId, automationId: automation.id } })
            refill(answer.automation, answer.orgPause)
            setFields([])
          }, 'form')
          return
        }
        setForm(filledForm(automation, me, browserTimezone()))
        setFields([])
        setProblem(null)
        setToolProblem(null)
      }}
    />
  )
  const learned = automation && entryId === LEARNING_ENTRY && (
    <LearningReadsPanel orgId={org.orgId} orgSlug={org.slug} projectKey={project.key} automationId={automation.id} client={client} now={now} runsKey={endedRunsKey} />
  )
  const notes = automation && (
    <AutomationNotesPanel
      orgId={org.orgId}
      orgSlug={org.slug}
      projectKey={project.key}
      automationId={automation.id}
      client={client}
      now={now}
      runsKey={endedRunsKey}
    />
  )
  const history = automation && (
    <RunHistory
      orgSlug={org.slug}
      projectKey={project.key}
      runs={runs.items}
      status={status}
      hasMore={runs.nextCursor !== null}
      busy={busy}
      now={now}
      onStatus={(next) => setShownRuns({ runs: next })}
      onMore={() => void act(() => loadRuns(runs.nextCursor))}
    />
  )

  if (isNewLook) {
    // an update is a decision about the form, with a list of what it changes: it stands above it, and otherwise says beside it where it comes from
    const isUpdateOnTop = automation !== null && (isUpdateOffered(automation, entry) || updateProblem !== null)
    return (
      <ProjectFrame
        orgSlug={org.slug}
        project={project}
        current="automations"
        title={title}
        bar={
          <AutomationBar
            org={org}
            project={project}
            title={title}
            automation={automation}
            canManage={rights.canManage}
            busy={busy}
            now={now}
            onToggle={() => automation && toggle(automation)}
            onRunNow={() => automation && runNow(automation)}
            onDelete={() => setConfirmingDelete(true)}
          />
        }
      >
        <div className="@container flex min-w-0 flex-col gap-4" data-automation-page={automation?.id ?? 'new'}>
          {loaded.status === 'loading' && <SkeletonRows rows={6} label={t('specs.automations.loading')} />}
          {loaded.status === 'error' && <SpecsProblemNotice problem={specsProblem(loaded.error)} onRetry={() => void load()} />}
          {loaded.status === 'ready' && (
            <>
              <PauseBanner pause={loaded.orgPause} orgSlug={org.slug} />
              {automation && <TakeOverNotice automation={automation} canTakeOver={mayTakeOver(automation, me)} busy={busy} onTakeOver={() => takeOver(automation)} />}
              {saidBy === 'page' && said}
              {isUpdateOnTop && recommended}
              {automation === null ? editor(saidBy === 'form' && said) : (
                <div className="grid min-w-0 items-start gap-4 sm:gap-5 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
                  <div className="min-w-0">{editor(saidBy === 'form' && said)}</div>
                  <div className="flex min-w-0 flex-col gap-4" data-automation-beside="">
                    <AutomationInShort automation={automation} triggers={summary} count={triggersOf(automation).length} />
                    {!isUpdateOnTop && recommended}
                    {test}
                    {history}
                    {learned}
                    {notes}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        {confirmingDelete && automation && <DeleteAutomationDialog name={automation.name} onDelete={() => remove(automation)} onClose={() => setConfirmingDelete(false)} />}
      </ProjectFrame>
    )
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="automations" title={title}>
      <div className="flex flex-col gap-4" data-automation-page={automation?.id ?? 'new'}>
        <ShellLink href={automationsPath(org.slug, project.key)} className="self-start text-label-sm text-accent hover:text-foreground" data-automations-back="">
          {t('specs.automations.back')}
        </ShellLink>
        {loaded.status === 'loading' && <SkeletonRows rows={4} label={t('specs.automations.loading')} />}
        {loaded.status === 'error' && <SpecsProblemNotice problem={specsProblem(loaded.error)} onRetry={() => void load()} />}
        {loaded.status === 'ready' && (
          <>
            <PauseBanner pause={loaded.orgPause} orgSlug={org.slug} />
            {automation && (
              <>
                <p className="text-label-sm" data-automation-summary="" data-automation-triggers={triggersOf(automation).length}>
                  {summary}
                </p>
                <AutomationControls
                  automation={automation}
                  canManage={rights.canManage}
                  canTakeOver={mayTakeOver(automation, me)}
                  confirmingDelete={confirmingDelete}
                  busy={busy}
                  now={now}
                  onToggle={() => toggle(automation)}
                  onRunNow={() => runNow(automation)}
                  onTakeOver={() => takeOver(automation)}
                  onAskDelete={() => setConfirmingDelete(true)}
                  onCancelDelete={() => setConfirmingDelete(false)}
                  onDelete={() => void act(() => remove(automation))}
                />
                {test}
                {recommended}
              </>
            )}
            {said}
            {editor(null)}
            {learned}
            {notes}
            {history}
          </>
        )}
      </div>
    </ProjectFrame>
  )
}

export default function AutomationPage({ projectKey, automationId, client = platform }: { projectKey: string; automationId: string | null; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <AutomationScreen key={`${org.orgId}:${project.id}:${automationId ?? 'new'}`} org={org} project={project} automationId={automationId} client={client} />} />
}
