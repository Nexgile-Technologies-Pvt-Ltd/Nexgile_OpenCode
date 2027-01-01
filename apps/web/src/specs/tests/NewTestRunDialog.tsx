/**
 * **+ Test run** (TST-3.3): a name (required), an environment ("staging, build 2.4.1"), the cases (`CasePicker`: Active
 * ones; **Select all** leaves out Draft ones and says how many) and who tests them: one tester for every case, and
 * another for a ticked case when it should go to someone else. RUL-8 adds which system the run tests.
 *
 * The fields are checked as the API checks them before anything is sent. Create sends one `Idempotency-Key` per
 * submission (`Submitter`), so a double press makes one run. A case that stopped being Active since it was ticked is
 * left out by the API (`skipInactive`) and named on the run's page.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { TEST_RUN_LIMITS, type CreateTestRunAnswer, type CreateTestRunBody } from '@nexgile/platform-client'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { PeopleNotRead } from '../components/lists-not-read'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useFlag } from '../../shell/flags'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { Submitter } from '../submission'
import { CasePicker } from './CasePicker'
import { testsProblem, type TestsProblem } from './errors'
import { VariantSelects } from '../variants/fields'
import { faultOf, type CaseFault } from './model'
import { FIELD, FieldFault, LABEL, TestsProblemNotice } from './parts'
import { NO_SYSTEM, systemBody, SystemFields, type SystemValues } from './run-system'
import { runFaults } from './runs-model'

export interface RunValues extends SystemValues {
  name: string
  environment: string
  /** SCP-10: the variant the run is for, one code of each dimension at most; none for a run that is for none. */
  variant: readonly string[]
  /** '' for nobody. */
  tester: string
  /** Ticked cases: id → key. */
  cases: Map<string, string>
  /** A ticked case's own tester: '' (nobody) or an id; absent: the one for every case. */
  testers: Map<string, string>
}

export function emptyRun(): RunValues {
  return { name: '', environment: '', ...NO_SYSTEM, variant: [], tester: '', cases: new Map(), testers: new Map() }
}

/** The create route's body of the dialog's values. */
export function createRunBody(v: RunValues): CreateTestRunBody {
  const caseIds = [...v.cases.keys()]
  const testers = caseIds.filter((id) => v.testers.has(id)).map((caseId) => ({ caseId, testerId: v.testers.get(caseId) || null }))
  return {
    name: v.name.trim(),
    ...(v.environment.trim() ? { environment: v.environment.trim() } : {}),
    ...systemBody(v),
    ...(v.variant.length > 0 ? { variant: [...v.variant] } : {}),
    caseIds,
    skipInactive: true,
    ...(v.tester ? { testerId: v.tester } : {}),
    ...(testers.length > 0 ? { testers } : {}),
  }
}

export function checkRun(v: RunValues): CaseFault[] {
  const faults = runFaults(v)
  if (v.cases.size > TEST_RUN_LIMITS.executionsPerRun) faults.push({ field: 'cases', key: 'specs.tests.errors.executionsPerRun', values: { max: TEST_RUN_LIMITS.executionsPerRun } })
  return faults
}

type People = readonly { userId: string; displayName: string | null }[]

/** The name and environment fields (shared with **Edit run**). */
export function RunFields({ values, faults, busy, onChange }: { values: Pick<RunValues, 'name' | 'environment'>; faults: readonly CaseFault[]; busy: boolean; onChange(next: { name: string; environment: string }): void }) {
  const { t } = useTranslation()
  const id = useId()
  const nameFault = faultOf(faults, 'name')
  const environmentFault = faultOf(faults, 'environment')
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-name`} className={LABEL}>{t('specs.tests.run.name')}</label>
        <input
          id={`${id}-name`}
          autoFocus
          autoComplete="off"
          className={`${FIELD} h-9 ${nameFault ? 'border-destructive' : ''}`}
          value={values.name}
          disabled={busy}
          maxLength={TEST_RUN_LIMITS.nameChars + 50}
          aria-invalid={nameFault ? true : undefined}
          aria-describedby={nameFault ? `${id}-name-fault` : undefined}
          onChange={(event) => onChange({ name: event.target.value, environment: values.environment })}
          data-run-name-input=""
        />
        <FieldFault id={`${id}-name-fault`} fault={nameFault} />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-environment`} className={LABEL}>{t('specs.tests.run.environment')}</label>
        <input
          id={`${id}-environment`}
          autoComplete="off"
          className={`${FIELD} h-9 ${environmentFault ? 'border-destructive' : ''}`}
          value={values.environment}
          disabled={busy}
          maxLength={TEST_RUN_LIMITS.environmentChars + 50}
          placeholder={t('specs.tests.run.environmentHint')}
          aria-invalid={environmentFault ? true : undefined}
          aria-describedby={environmentFault ? `${id}-environment-fault` : undefined}
          onChange={(event) => onChange({ name: values.name, environment: event.target.value })}
          data-run-environment-input=""
        />
        <FieldFault id={`${id}-environment-fault`} fault={environmentFault} />
      </div>
    </div>
  )
}

export interface NewTestRunDialogProps {
  orgId: string
  projectId: string
  client: SpecsClient
  /** Members who may test (editors and up). */
  people: People
  /** IMP-9: what is filled in already; the person changes it. */
  start?: Partial<Pick<RunValues, 'name' | 'cases'>>
  /** SCP-10: the variants of the project; none in a project without them. */
  variants?: ProjectVariants
  onClose(): void
  onCreated(answer: CreateTestRunAnswer): void
}

export function NewTestRunDialog({ orgId, projectId, client, people, start, variants = [], onClose, onCreated }: NewTestRunDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [values, setValues] = useState<RunValues>(() => ({ ...emptyRun(), ...start }))
  const systemOn = useFlag('specs.rule_tests', orgId)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [problem, setProblem] = useState<TestsProblem | null>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const submitter = useMemo(
    () => new Submitter<CreateTestRunBody, CreateTestRunAnswer>((body, idempotencyKey) => client.call('specs.testRuns.create', { params: { orgId, projectId }, body }, { idempotencyKey })),
    [client, orgId, projectId],
  )
  const faults = [...(touched ? checkRun(values) : []), ...(problem?.faults ?? [])]
  const casesFault = faultOf(faults, 'cases')

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy || selecting) return
    setTouched(true)
    if (checkRun(values).length > 0) {
      setProblem(null)
      return
    }
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(createRunBody(values))
    if (!open.current) return
    setBusy(false)
    if (outcome.kind === 'done') onCreated(outcome.value)
    else if (outcome.kind === 'failed') setProblem(testsProblem(outcome.error))
  }

  return (
    <SettingsDialog
      name="new-test-run"
      title={t('specs.tests.runs.new.title')}
      busy={busy}
      wide="xl"
      scrollBody
      steady
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || selecting} aria-disabled={busy || selecting} data-create-run="">
            {busy ? t('specs.tests.runs.new.creating') : t('specs.tests.runs.new.create', { count: values.cases.size })}
          </PrimaryButton>
        </>
      }
    >
      <RunFields values={values} faults={faults} busy={busy} onChange={(next) => setValues((v) => ({ ...v, ...next }))} />
      {systemOn && <SystemFields values={values} saved={null} faults={faults} busy={busy} onChange={(next) => setValues((v) => ({ ...v, ...next }))} />}
      {variants.length > 0 && (
        <div role="group" aria-labelledby={`${id}-variant`} className="flex min-w-0 flex-col gap-1" data-run-variant-choice={values.variant.join(',')}>
          <span id={`${id}-variant`} className={LABEL}>{t('specs.variants.tests.run')}</span>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {/* another variant has other cases: what was ticked for the one before is taken back */}
            <VariantSelects
              variants={variants}
              codes={values.variant}
              onChange={(variant) => setValues((v) => ({ ...v, variant, cases: new Map(), testers: new Map() }))}
              none={t('specs.variants.tests.runForNone')}
              label={t('specs.variants.tests.run')}
              disabled={busy || selecting}
              describedBy={`${id}-variant-hint`}
            />
          </div>
          <p id={`${id}-variant-hint`} className="text-label-sm text-foreground/70">{t('specs.variants.tests.runHint')}</p>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-tester`} className={LABEL}>{t('specs.tests.runs.new.tester')}</label>
        <select id={`${id}-tester`} className={`${FIELD} max-w-64`} value={values.tester} disabled={busy} onChange={(event) => setValues((v) => ({ ...v, tester: event.target.value }))} aria-describedby={`${id}-tester-hint`} data-run-tester-input="">
          <option value="">{t('specs.tests.run.noTester')}</option>
          {people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
        </select>
        <p id={`${id}-tester-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.runs.new.testerHint')}</p>
      </div>
      <CasePicker
        orgId={orgId}
        projectId={projectId}
        client={client}
        variant={values.variant}
        selected={values.cases}
        busy={busy}
        onSelecting={setSelecting}
        onSelected={(cases) => setValues((v) => ({ ...v, cases, testers: new Map([...v.testers].filter(([caseId]) => cases.has(caseId))) }))}
        rowExtra={(c) => (
          <div className="flex flex-wrap items-center gap-2 pl-6">
            <label htmlFor={`${id}-tester-${c.id}`} className="text-label-sm text-foreground/70">{t('specs.tests.runs.new.caseTester', { key: c.key })}</label>
            <select
              id={`${id}-tester-${c.id}`}
              className={`${FIELD} h-7 max-w-56`}
              value={values.testers.has(c.id) ? `p:${values.testers.get(c.id)}` : 'same'}
              disabled={busy}
              onChange={(event) => {
                const picked = event.target.value
                setValues((v) => {
                  const testers = new Map(v.testers)
                  if (picked === 'same') testers.delete(c.id)
                  else testers.set(c.id, picked.slice(2))
                  return { ...v, testers }
                })
              }}
              data-run-case-tester={c.key}
            >
              <option value="same">{t('specs.tests.runs.new.sameTester')}</option>
              <option value="p:">{t('specs.tests.run.noTester')}</option>
              {people.map((p) => <option key={p.userId} value={`p:${p.userId}`}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
            </select>
          </div>
        )}
      />
      {casesFault && <FieldFault id={`${id}-cases-fault`} fault={casesFault} />}
      {(problem?.faults ?? []).filter((f) => !['name', 'environment', 'systemName', 'cases'].includes(f.field)).map((f) => (
        <p key={f.field} role="alert" className="text-label-sm text-destructive" data-run-fault={f.field}>{t(f.key, f.values)}</p>
      ))}
      {touched && checkRun(values).length > 0 && (
        <p role="alert" className="text-label-sm text-destructive" data-run-check="">{t('specs.tests.runs.new.fixFields')}</p>
      )}
      <PeopleNotRead client={client} orgId={orgId} projectId={projectId} />
      <TestsProblemNotice problem={problem && !problem.faults ? problem : null} onRetry={() => void submit()} retrying={busy} />
    </SettingsDialog>
  )
}
