/**
 * **Edit run** (TST-3.3), while the run is Draft or In progress: its name, environment, the system it tests (RUL-8) and
 * its owner (the owner or a project admin gives the run to someone else), and more cases (`CasePicker`, the run's own cases shown as "In the run"; a
 * recorded execution is never removed), with a tester for the new ones.
 *
 * The details are saved with the `version` the page read (a change made meanwhile answers 409: the page reads the run
 * again and the dialog keeps the person's values to save again), then the cases are added. A case that stopped being
 * Active meanwhile is left out and named.
 */
import { PeopleNotRead } from '../components/lists-not-read'
import { LoadingStatus } from '../../shell/LoadingState'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { type AddTestRunCasesAnswer, type TestExecutionPage, type TestRun, type TestRunAnswer, type UpdateTestRunBody } from '@nexgile/platform-client'
import { VariantIndex, type ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useFlag } from '../../shell/flags'
import { sendUnlessSo } from '../hooks/already-so'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { CasePicker } from './CasePicker'
import { testsProblem, type TestsProblem } from './errors'
import { FIELD, LABEL, TestsProblemNotice } from './parts'
import { systemBody, systemChanged, SystemFields, systemOf, type SystemValues } from './run-system'
import { runFaults } from './runs-model'
import { RunFields } from './NewTestRunDialog'

type People = readonly { userId: string; displayName: string | null }[]

/** What the dialog reads of a run. */
type EditedRun = Pick<TestRun, 'name' | 'environment' | 'system' | 'systemName' | 'owner'>

export interface EditRunValues extends SystemValues {
  name: string
  environment: string
  ownerId: string
  cases: Map<string, string>
  tester: string
}

/** The update route's body: the fields that changed (none: no request). */
export function runChanges(run: EditedRun, v: EditRunValues): Omit<UpdateTestRunBody, 'version'> {
  return {
    ...(v.name.trim() !== run.name ? { name: v.name.trim() } : {}),
    ...(v.environment.trim() !== run.environment ? { environment: v.environment.trim() } : {}),
    ...(systemChanged(run, v) ? systemBody(v) : {}),
    ...(v.ownerId && v.ownerId !== (run.owner?.id ?? '') ? { ownerId: v.ownerId } : {}),
  }
}

/** The dialog's values on a run read again: each field the person did not edit follows the run. */
export function rebaseRunValues(old: EditedRun, run: EditedRun, v: EditRunValues): EditRunValues {
  const oldOwner = old.owner?.id ?? ''
  return {
    ...v,
    name: v.name === old.name ? run.name : v.name,
    environment: v.environment === old.environment ? run.environment : v.environment,
    ...(systemChanged(old, v) ? {} : systemOf(run)),
    ownerId: v.ownerId === oldOwner ? (run.owner?.id ?? '') : v.ownerId,
  }
}

export interface EditTestRunDialogProps {
  orgId: string
  projectId: string
  run: TestRun
  /** The caller may give the run to another owner (its owner or a project admin). */
  mayManage: boolean
  client: SpecsClient
  people: People
  /** SCP-10: the variants of the project: a run for one of them takes the cases for it. */
  variants?: ProjectVariants
  onClose(): void
  /** The run changed (details saved or cases added): the page reads it again. */
  onSaved(result: { added: number; skipped: AddTestRunCasesAnswer['skipped'] } | null): void
  /** A 409, or details saved before adding the cases failed: the page reads the run again (the dialog stays, with its values). */
  onReload(): void
}

export function EditTestRunDialog({ orgId, projectId, run, mayManage, client, people, variants = [], onClose, onSaved, onReload }: EditTestRunDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [values, setValues] = useState<EditRunValues>(() => ({ name: run.name, environment: run.environment, ...systemOf(run), ownerId: run.owner?.id ?? '', cases: new Map(), tester: '' }))
  const systemOn = useFlag('specs.rule_tests', orgId)
  const [inRun, setInRun] = useState<ReadonlySet<string> | null>(null)
  const [busy, setBusy] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [touched, setTouched] = useState(false)
  const [problem, setProblem] = useState<TestsProblem | null>(null)
  const [conflict, setConflict] = useState(false)
  const running = useRef(false)
  const alive = useRef(true)
  // The run read again after a 409: a field the person left as it was takes the new value, so saving
  // again does not undo another person's change; a field they edited keeps their value.
  const base = useRef(run)
  useEffect(() => {
    const old = base.current
    if (old === run) return
    base.current = run
    setValues((v) => rebaseRunValues(old, run, v))
  }, [run])
  useEffect(() => {
    alive.current = true
    // the run's cases, on every page (at most 500), so the picker shows them as "In the run"
    void (async () => {
      const ids = new Set<string>()
      let cursor: string | null = null
      try {
        do {
          const page: TestExecutionPage = await client.call('specs.testRuns.executions', { params: { orgId, runId: run.id }, query: { limit: 100, groupBy: 'none', ...(cursor ? { cursor } : {}) } })
          for (const e of page.items) ids.add(e.caseId)
          cursor = page.nextCursor
        } while (cursor)
      } catch {
        // the picker still works: the API leaves out a case the run has already ("already")
      }
      if (alive.current) setInRun(ids)
    })()
    return () => {
      alive.current = false
    }
  }, [client, orgId, run.id])

  const faults = [...(touched ? runFaults(values) : []), ...(problem?.faults ?? [])]
  const ownerKnown = !values.ownerId || people.some((p) => p.userId === values.ownerId)

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (running.current || selecting) return
    setTouched(true)
    if (runFaults(values).length > 0) return
    const changes = runChanges(run, values)
    if (Object.keys(changes).length === 0 && values.cases.size === 0) {
      onClose()
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    setConflict(false)
    let saved = false
    try {
      if (Object.keys(changes).length > 0) {
        const params = { orgId, runId: run.id }
        const answer = await sendUnlessSo<TestRunAnswer>(changes, () => client.call('specs.testRuns.update', { params, body: { version: run.version, ...changes } }), () => client.call('specs.testRuns.get', { params }))
        saved = answer.run.version !== run.version
      }
      let added: { added: number; skipped: AddTestRunCasesAnswer['skipped'] } | null = null
      if (values.cases.size > 0) {
        const answer = await client.call('specs.testRuns.addCases', {
          params: { orgId, runId: run.id },
          body: { caseIds: [...values.cases.keys()], skipInactive: true, ...(values.tester ? { testerId: values.tester } : {}) },
        })
        added = { added: answer.added, skipped: answer.skipped }
      }
      if (alive.current) onSaved(added)
    } catch (error) {
      if (!alive.current) return
      const p = testsProblem(error)
      if (p.conflict) {
        setConflict(true)
        onReload()
      } else setProblem(p)
      // the details went through before the cases failed: the page shows them
      if (saved && !p.conflict) onReload()
    } finally {
      running.current = false
      if (alive.current) setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="edit-test-run"
      title={t('specs.tests.run.editTitle')}
      busy={busy}
      wide="xl"
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || selecting} aria-disabled={busy || selecting} data-save-run="">
            {busy ? t('specs.tests.run.saving') : t('specs.tests.run.save')}
          </PrimaryButton>
        </>
      }
    >
      {conflict && (
        <Notice>
          <span data-run-edit-conflict="">{t('specs.tests.run.editConflict')}</span>
        </Notice>
      )}
      <RunFields values={values} faults={faults} busy={busy} onChange={(next) => setValues((v) => ({ ...v, ...next }))} />
      {systemOn && <SystemFields values={values} saved={run.system} faults={faults} busy={busy} onChange={(next) => setValues((v) => ({ ...v, ...next }))} />}
      {mayManage && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-owner`} className={LABEL}>{t('specs.tests.run.owner')}</label>
          <select id={`${id}-owner`} className={`${FIELD} max-w-64`} value={values.ownerId} disabled={busy} onChange={(event) => setValues((v) => ({ ...v, ownerId: event.target.value }))} data-run-owner-input="">
            {!values.ownerId && <option value="">{t('specs.tests.run.noOwner')}</option>}
            {people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
            {!ownerKnown && <option value={values.ownerId}>{run.owner?.name ?? t('specs.tests.assignee.former')}</option>}
          </select>
        </div>
      )}
      <h3 className="text-label font-semibold">{t('specs.tests.run.addCases')}</h3>
      {inRun === null ? (
        <LoadingStatus>{t('specs.tests.picker.loading')}</LoadingStatus>
      ) : (
        <CasePicker orgId={orgId} projectId={projectId} client={client} variant={new VariantIndex(variants).chosen(run.variant) ? run.variant : []} selected={values.cases} inRun={inRun} busy={busy} onSelecting={setSelecting} onSelected={(cases) => setValues((v) => ({ ...v, cases }))} />
      )}
      {values.cases.size > 0 && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-tester`} className={LABEL}>{t('specs.tests.run.addedTester')}</label>
          <select id={`${id}-tester`} className={`${FIELD} max-w-64`} value={values.tester} disabled={busy} onChange={(event) => setValues((v) => ({ ...v, tester: event.target.value }))} data-run-add-tester="">
            <option value="">{t('specs.tests.run.noTester')}</option>
            {people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
          </select>
        </div>
      )}
      {(problem?.faults ?? []).filter((f) => !['name', 'environment', 'systemName'].includes(f.field)).map((f) => (
        <p key={f.field} role="alert" className="text-label-sm text-destructive" data-run-fault={f.field}>{t(f.key, f.values)}</p>
      ))}
      <PeopleNotRead client={client} orgId={orgId} projectId={projectId} />
      <TestsProblemNotice problem={problem && !problem.faults ? problem : null} onRetry={() => void submit()} retrying={busy} />
    </SettingsDialog>
  )
}
