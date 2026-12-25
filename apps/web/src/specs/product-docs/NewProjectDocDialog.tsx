/**
 * New document on the Product page (SPC-08 step 9): its kind (product or steering), its title and its name (the file
 * name in the repository without `.md`: 1 to 64 lower-case letters, digits and dashes), which follows the title until
 * the person writes one. The document starts with
 * front matter (`manual` for a product document, `always` for a steering one) and its title as a heading. Create
 * sends one `Idempotency-Key` per submission (`Submitter`); a taken name (409 `name_taken`, a product, steering or
 * system design document's) is said under the name, and the dialog keeps its values after any failure.
 */
import { useId, useMemo, useRef, useState, useEffect, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { PROJECT_DOC_DEVICE_NAME, PROJECT_DOC_NAME_PATTERN, type CreateProjectDocBody, type ProjectDocKindName, type ProjectDocumentSummary } from '@nexgile/platform-client'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'

export const PROJECT_DOC_TITLE_MAX = 200

export interface NewProjectDocValues {
  kind: ProjectDocKindName
  name: string
  title: string
}

export const NEW_PROJECT_DOC_DEFAULTS: NewProjectDocValues = { kind: 'product', name: '', title: '' }

export type NewProjectDocFault = { field: 'name' | 'title'; key: string; values?: Record<string, number> }

/** What is wrong with the values before they are sent (the server checks the same). */
export function checkNewProjectDoc(values: NewProjectDocValues): NewProjectDocFault[] {
  const faults: NewProjectDocFault[] = []
  if (!values.name) faults.push({ field: 'name', key: 'specs.productDocs.new.nameRequired' })
  else if (!PROJECT_DOC_NAME_PATTERN.test(values.name)) faults.push({ field: 'name', key: 'specs.productDocs.new.nameRule' })
  else if (PROJECT_DOC_DEVICE_NAME.test(values.name)) faults.push({ field: 'name', key: 'specs.productDocs.new.nameDevice' })
  const title = values.title.trim()
  if (!title) faults.push({ field: 'title', key: 'specs.productDocs.new.titleRequired' })
  else if (title.length > PROJECT_DOC_TITLE_MAX) faults.push({ field: 'title', key: 'specs.productDocs.new.titleTooLong', values: { max: PROJECT_DOC_TITLE_MAX } })
  else if (/[\u0000-\u001f\u007f]/.test(title)) faults.push({ field: 'title', key: 'specs.productDocs.new.titleRule' })
  return faults
}

/**
 * The name follows the title, as the name of a new spec does, until the person writes one of their own. A name that they
 * empty follows again.
 */
export function followTitle<T extends { name: string; title: string }>(before: T, next: T): T {
  if (next.title === before.title || next.name !== before.name) return next
  const own = before.name !== '' && before.name !== slugifySpecName(before.title)
  return own ? next : { ...next, name: slugifySpecName(next.title) }
}

export function newProjectDocBody(values: NewProjectDocValues): CreateProjectDocBody {
  return { kind: values.kind, name: values.name, title: values.title.trim() }
}

/** The form itself, apart from the dialog and the request (unit tests render it with `react-dom/server`). */
export function NewProjectDocFields({ values, onChange, nameError, titleError, busy }: {
  values: NewProjectDocValues
  onChange(next: NewProjectDocValues): void
  nameError: string | null
  titleError: string | null
  busy: boolean
}) {
  const { t } = useTranslation()
  const id = useId()
  const field = (error: string | null) => `h-9 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${error ? 'border-destructive' : 'border-border'}`
  return (
    <div className="flex flex-col gap-4" data-new-project-doc-fields="">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.productDocs.document.kind')}</legend>
        {(['product', 'steering'] as const).map((kind) => (
          <label key={kind} className="flex items-start gap-2 text-label-sm">
            <input type="radio" name={`${id}-kind`} value={kind} checked={values.kind === kind} disabled={busy} onChange={() => onChange({ ...values, kind })} className="mt-0.5" data-new-project-doc-kind={kind} />
            <span>
              <span className="font-medium">{t(kind === 'product' ? 'specs.productDocs.kind.product' : 'specs.productDocs.kind.steering')}</span>
              <span className="block text-foreground/70">{t(kind === 'product' ? 'specs.productDocs.new.productHint' : 'specs.productDocs.new.steeringHint')}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-title`} className="text-label-sm font-medium">{t('specs.productDocs.new.title')}</label>
        <input
          id={`${id}-title`}
          name="title"
          autoFocus
          autoComplete="off"
          maxLength={PROJECT_DOC_TITLE_MAX + 20}
          value={values.title}
          disabled={busy}
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? `${id}-title-error` : undefined}
          onChange={(event) => onChange({ ...values, title: event.target.value })}
          className={field(titleError)}
          data-new-project-doc-title=""
        />
        {titleError && <p id={`${id}-title-error`} className="text-label-sm text-destructive">{titleError}</p>}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className="text-label-sm font-medium">{t('specs.productDocs.new.name')}</label>
        <input
          id={`${id}-name`}
          name="name"
          autoComplete="off"
          spellCheck={false}
          maxLength={84}
          value={values.name}
          disabled={busy}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={[`${id}-name-hint`, nameError ? `${id}-name-error` : null].filter(Boolean).join(' ')}
          onChange={(event) => onChange({ ...values, name: event.target.value })}
          className={`${field(nameError)} font-mono`}
          data-new-project-doc-name=""
        />
        <p id={`${id}-name-hint`} className="text-label-sm text-foreground/70">{t('specs.productDocs.new.nameHint', { file: `${values.name || 'name'}.md` })}</p>
        {nameError && <p id={`${id}-name-error`} className="text-label-sm text-destructive" data-new-project-doc-name-error="">{nameError}</p>}
      </div>
    </div>
  )
}

export interface NewProjectDocDialogProps {
  orgId: string
  projectId: string
  client: SpecsClient
  onClose(): void
  onCreated(doc: ProjectDocumentSummary): void
}

export function NewProjectDocDialog({ orgId, projectId, client, onClose, onCreated }: NewProjectDocDialogProps) {
  const { t } = useTranslation()
  const [values, setValues] = useState<NewProjectDocValues>(NEW_PROJECT_DOC_DEFAULTS)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const submitter = useMemo(
    () => new Submitter<CreateProjectDocBody, ProjectDocumentSummary>((body, idempotencyKey) => client.call('specs.projectDocs.create', { params: { orgId, projectId }, body }, { idempotencyKey })),
    [client, orgId, projectId],
  )

  const faults = touched ? checkNewProjectDoc(values) : []
  const fault = (name: 'name' | 'title') => faults.find((f) => f.field === name)
  const nameFault = fault('name')
  const titleFault = fault('title')
  const nameError = nameFault ? t(nameFault.key, nameFault.values) : problem?.field === 'name' ? t(problem.key, problem.values) : null
  const titleError = titleFault ? t(titleFault.key, titleFault.values) : null
  const formProblem = problem && problem.field !== 'name' ? problem : null

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy) return
    setTouched(true)
    if (checkNewProjectDoc(values).length > 0) return
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(newProjectDocBody(values))
    if (!open.current) return
    setBusy(false)
    if (outcome.kind === 'done') onCreated(outcome.value)
    else if (outcome.kind === 'failed') setProblem(specsProblem(outcome.error))
  }

  return (
    <SettingsDialog
      name="new-project-doc"
      title={t('specs.productDocs.new.dialogTitle')}
      busy={busy}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-create-project-doc="">
            {busy ? t('specs.productDocs.new.creating') : t('specs.productDocs.new.create')}
          </PrimaryButton>
        </>
      }
    >
      <NewProjectDocFields
        values={values}
        onChange={(next) => {
          const followed = followTitle(values, next)
          setValues(followed)
          if (problem?.field === 'name' && followed.name !== values.name) setProblem(null)
        }}
        nameError={nameError}
        titleError={titleError}
        busy={busy}
      />
      <SpecsProblemNotice problem={formProblem} onRetry={formProblem?.retryable ? () => void submit() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}
