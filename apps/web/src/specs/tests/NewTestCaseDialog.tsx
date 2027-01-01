/**
 * **Create test case** (TST-1.2): title (required), description and preconditions (Markdown), the steps (at least one,
 * each an action and an expected result), status (Draft unless another is picked), default assignee (a member who may
 * write test cases) and labels. Work items, criteria and files are linked on the case's page once it exists.
 *
 * The fields are checked as the API checks them (`caseFaults`) before anything is sent, each sentence under its field;
 * a 422 the API answers anyway lands the same way. Create sends one `Idempotency-Key` per submission (`Submitter`), so
 * a double press or a retry after a lost answer makes one case.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { TEST_CASE_STATUSES, TEST_LIMITS, WORK_ITEM_LIMITS, type CreateTestCaseBody, type TestCaseAnswer, type TestCaseStatus } from '@nexgile/platform-client'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { PeopleNotRead } from '../components/lists-not-read'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { pasteMarkdown } from '../markdown-paste'
import { Submitter } from '../submission'
import { testsProblem, type TestsProblem } from './errors'
import { MarkFields, markOfForm, type MarkForm } from '../variants/fields'
import { caseFaults, faultOf, newStep, parseLabelLine, STATUS_KEYS, stepsOf, type CaseFault, type StepDraft } from './model'
import { AREA, FIELD, FieldFault, LABEL, StepsEditor, TestsProblemNotice } from './parts'

export interface CaseValues {
  title: string
  description: string
  preconditions: string
  steps: StepDraft[]
  status: TestCaseStatus
  assignee: string
  labels: string
  /** SCP-10: for which variants of the project it is. */
  variants: MarkForm
}

export function emptyCase(): CaseValues {
  return { title: '', description: '', preconditions: '', steps: [newStep()], status: 'draft', assignee: '', labels: '', variants: { kind: 'all', codes: [] } }
}

/** The create route's body of the dialog's values (empty texts left out). */
export function createBody(v: CaseValues): CreateTestCaseBody {
  const labels = parseLabelLine(v.labels)
  const variants = markOfForm(v.variants)
  return {
    title: v.title.trim(),
    ...(v.description.trim() ? { description: v.description } : {}),
    ...(v.preconditions.trim() ? { preconditions: v.preconditions } : {}),
    steps: stepsOf(v.steps),
    status: v.status,
    ...(v.assignee ? { defaultAssigneeId: v.assignee } : {}),
    ...(labels.length > 0 ? { labels } : {}),
    ...(variants ? { variants } : {}),
  }
}

/** The dialog's own checks: the API's (`caseFaults`) and at most 20 labels of at most 50 characters. */
export function checkCase(v: CaseValues): CaseFault[] {
  const faults = caseFaults({ title: v.title.trim(), description: v.description, preconditions: v.preconditions, steps: stepsOf(v.steps) })
  const labels = parseLabelLine(v.labels)
  if (labels.length > TEST_LIMITS.labelsPerCase) faults.push({ field: 'labels', key: 'specs.tests.errors.tooManyLabels', values: { max: TEST_LIMITS.labelsPerCase } })
  else if (labels.some((l) => [...l].length > WORK_ITEM_LIMITS.labelChars)) faults.push({ field: 'labels', key: 'specs.tests.errors.labelTooLong', values: { max: WORK_ITEM_LIMITS.labelChars } })
  if (markOfForm(v.variants) === undefined) faults.push({ field: 'variants', key: 'specs.variants.for.empty' })
  return faults
}

/** The form, apart from the dialog and the request (unit tests render it with `react-dom/server`). */
export function CaseFields({ values, faults, people, busy, onChange }: { values: CaseValues; faults: readonly CaseFault[]; people: readonly { userId: string; displayName: string | null }[]; busy: boolean; onChange(next: CaseValues): void }) {
  const { t } = useTranslation()
  const id = useId()
  const titleFault = faultOf(faults, 'title')
  const descriptionFault = faultOf(faults, 'description')
  const preconditionsFault = faultOf(faults, 'preconditions')
  const labelsFault = faultOf(faults, 'labels')
  return (
    <div className="flex flex-col gap-4" data-case-fields="">
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-title`} className={LABEL}>{t('specs.tests.field.title')}</label>
        <input
          id={`${id}-title`}
          autoFocus
          autoComplete="off"
          className={`${FIELD} h-9 ${titleFault ? 'border-destructive' : ''}`}
          value={values.title}
          disabled={busy}
          maxLength={TEST_LIMITS.titleChars + 50}
          aria-invalid={titleFault ? true : undefined}
          aria-describedby={titleFault ? `${id}-title-fault` : undefined}
          onChange={(event) => onChange({ ...values, title: event.target.value })}
          data-case-title-input=""
        />
        <FieldFault id={`${id}-title-fault`} fault={titleFault} />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-description`} className={LABEL}>{t('specs.tests.field.description')}</label>
        <textarea
          id={`${id}-description`}
          className={`${AREA} ${descriptionFault ? 'border-destructive' : ''}`}
          value={values.description}
          disabled={busy}
          aria-invalid={descriptionFault ? true : undefined}
          aria-describedby={[`${id}-markdown`, descriptionFault ? `${id}-description-fault` : null].filter(Boolean).join(' ')}
          onChange={(event) => onChange({ ...values, description: event.target.value })}
          onPaste={pasteMarkdown}
          data-case-description-input=""
        />
        <FieldFault id={`${id}-description-fault`} fault={descriptionFault} />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-preconditions`} className={LABEL}>{t('specs.tests.field.preconditions')}</label>
        <textarea
          id={`${id}-preconditions`}
          className={`${AREA} ${preconditionsFault ? 'border-destructive' : ''}`}
          value={values.preconditions}
          disabled={busy}
          aria-invalid={preconditionsFault ? true : undefined}
          aria-describedby={[`${id}-markdown`, preconditionsFault ? `${id}-preconditions-fault` : null].filter(Boolean).join(' ')}
          onChange={(event) => onChange({ ...values, preconditions: event.target.value })}
          onPaste={pasteMarkdown}
          data-case-preconditions-input=""
        />
        <FieldFault id={`${id}-preconditions-fault`} fault={preconditionsFault} />
        <p id={`${id}-markdown`} className="text-label-sm text-foreground/70">{t('specs.tests.field.markdownHint')}</p>
      </div>
      <StepsEditor steps={values.steps} faults={faults} busy={busy} onChange={(steps) => onChange({ ...values, steps })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-status`} className={LABEL}>{t('specs.tests.field.status')}</label>
          <select id={`${id}-status`} className={FIELD} value={values.status} disabled={busy} onChange={(event) => onChange({ ...values, status: event.target.value as TestCaseStatus })} data-case-status-input="">
            {TEST_CASE_STATUSES.map((s) => <option key={s} value={s}>{t(STATUS_KEYS[s])}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-assignee`} className={LABEL}>{t('specs.tests.field.assignee')}</label>
          <select id={`${id}-assignee`} className={FIELD} value={values.assignee} disabled={busy} onChange={(event) => onChange({ ...values, assignee: event.target.value })} data-case-assignee-input="">
            <option value="">{t('specs.tests.assignee.none')}</option>
            {people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
          </select>
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-labels`} className={LABEL}>{t('specs.tests.field.labels')}</label>
        <input
          id={`${id}-labels`}
          autoComplete="off"
          className={`${FIELD} ${labelsFault ? 'border-destructive' : ''}`}
          value={values.labels}
          disabled={busy}
          aria-invalid={labelsFault ? true : undefined}
          aria-describedby={[`${id}-labels-hint`, labelsFault ? `${id}-labels-fault` : null].filter(Boolean).join(' ')}
          onChange={(event) => onChange({ ...values, labels: event.target.value })}
          data-case-labels-input=""
        />
        <p id={`${id}-labels-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.field.labelsHint')}</p>
        <FieldFault id={`${id}-labels-fault`} fault={labelsFault} />
      </div>
    </div>
  )
}

export interface NewTestCaseDialogProps {
  orgId: string
  projectId: string
  client: SpecsClient
  /** Members who may be a case's default assignee (editors and up). */
  people: readonly { userId: string; displayName: string | null }[]
  onClose(): void
  /** SCP-10: the variants of the project; none in a project without them. */
  variants?: ProjectVariants
  /** What is known already of the case. */
  first?: Partial<CaseValues>
  /** The criteria it tests, such as `cart:2.3` (LNK-3). */
  criteria?: readonly string[]
  onCreated(answer: TestCaseAnswer): void
}

export function NewTestCaseDialog({ orgId, projectId, client, people, variants = [], first, criteria = [], onClose, onCreated }: NewTestCaseDialogProps) {
  const { t } = useTranslation()
  const [values, setValues] = useState<CaseValues>(() => ({ ...emptyCase(), ...first }))
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<TestsProblem | null>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const submitter = useMemo(
    () => new Submitter<CreateTestCaseBody, TestCaseAnswer>((body, idempotencyKey) => client.call('specs.testCases.create', { params: { orgId, projectId }, body }, { idempotencyKey })),
    [client, orgId, projectId],
  )
  const faults = [...(touched ? checkCase(values) : []), ...(problem?.faults ?? [])]

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy) return
    setTouched(true)
    if (checkCase(values).length > 0) {
      setProblem(null)
      return
    }
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit({ ...createBody(values), ...(criteria.length > 0 ? { criteria: [...criteria] } : {}) })
    if (!open.current) return
    setBusy(false)
    if (outcome.kind === 'done') onCreated(outcome.value)
    else if (outcome.kind === 'failed') setProblem(testsProblem(outcome.error))
  }

  return (
    <SettingsDialog
      name="new-test-case"
      title={t('specs.tests.new.title')}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-create-case="">
            {busy ? t('specs.tests.new.creating') : t('specs.tests.new.create')}
          </PrimaryButton>
        </>
      }
    >
      <CaseFields
        values={values}
        faults={faults}
        people={people}
        busy={busy}
        onChange={(next) => {
          setValues(next)
          if (problem?.faults) setProblem(null)
        }}
      />
      {variants.length > 0 && (
        <MarkFields
          variants={variants}
          form={values.variants}
          onChange={(mark) => setValues((v) => ({ ...v, variants: mark }))}
          empty={faults.some((f) => f.field === 'variants')}
          disabled={busy}
          legend={t('specs.variants.tests.whomFor')}
        />
      )}
      {touched && checkCase(values).length > 0 && (
        <p role="alert" className="text-label-sm text-destructive" data-case-check="">{t('specs.tests.new.fixFields')}</p>
      )}
      <PeopleNotRead client={client} orgId={orgId} projectId={projectId} />
      <TestsProblemNotice problem={problem && !problem.faults ? problem : null} onRetry={() => void submit()} retrying={busy} />
    </SettingsDialog>
  )
}
