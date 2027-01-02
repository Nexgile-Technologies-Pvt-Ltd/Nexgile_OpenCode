/**
 * The dialogs of DOC-1 (step 6, DOC-1.3): **New feature** (a title, and the name it suggests: the feature's file
 * `.nexgile/features/<name>.md`, which the person may change), **Rename** (title and name; an exported feature keeps
 * its name, 409 `name_locked`), **Delete** (after a question: the specs that changed it keep their text, and its name
 * stays taken for 30 days), and **the features a spec changes** (`FeaturePicker`, also in New spec). Create sends one
 * `Idempotency-Key` per submission (`Submitter`), so a double click makes one feature; every dialog keeps its values
 * after a failure and says the server's words.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { SPEC_FEATURE_LIMITS, type CreateProjectDocBody, type ProjectDocumentSummary, type SpecFeature, type UpdateProjectDocBody } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { nameProps } from '../../shell/display'
import { codeOf, detailString } from '../../shell/errors'
import { useSetFlag } from '../../shell/flags'
import { DeletedReadersNote, SpecReadersNote } from '../areas/PartReaders'
import { LostRuleLinksNote } from '../feature-rules/LostRuleLinks'
import { saveList } from '../../settings/merge-settings'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { checkFeature, FEATURE_TITLE_MAX, featureFile, featureProblem, NEW_FEATURE_DEFAULTS, newFeatureBody, withTitle, type NewFeatureValues } from './model'
import { holdsWords } from '../../shell/find-words'
import { compareNames } from '../by-name'

const FIELD = 'h-9 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-70'

function useOpen() {
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  return open
}

/** A feature's title and name (unit tests render it with `react-dom/server`). */
export function FeatureFields({ values, onChange, titleError, nameError, busy, prefix }: { values: NewFeatureValues; onChange(next: NewFeatureValues): void; titleError: string | null; nameError: string | null; busy: boolean; prefix: string }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex flex-col gap-4" data-feature-fields="">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-title`} className="text-label-sm font-medium">{t('specs.productDocs.new.title')}</label>
        <input
          id={`${id}-title`}
          name="title"
          autoFocus
          autoComplete="off"
          maxLength={FEATURE_TITLE_MAX + 20}
          value={values.title}
          disabled={busy}
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? `${id}-title-error` : undefined}
          onChange={(event) => onChange(withTitle(values, event.target.value))}
          className={`${FIELD} ${titleError ? 'border-destructive' : 'border-border'}`}
          data-feature-title-input={prefix}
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
          onChange={(event) => onChange({ ...values, name: event.target.value, nameEdited: true })}
          className={`${FIELD} font-mono ${nameError ? 'border-destructive' : 'border-border'}`}
          data-feature-name-input={prefix}
        />
        <p id={`${id}-name-hint`} className="text-label-sm wrap-anywhere text-foreground/70">{t('specs.features.new.nameHint', { file: featureFile(values.name) })}</p>
        {nameError && <p id={`${id}-name-error`} className="text-label-sm text-destructive" data-feature-name-error="">{nameError}</p>}
      </div>
    </div>
  )
}

export interface FeatureDialogBase {
  orgId: string
  client: SpecsClient
  onClose(): void
}

export function NewFeatureDialog({ orgId, projectId, client, onClose, onCreated }: FeatureDialogBase & { projectId: string; onCreated(doc: ProjectDocumentSummary): void }) {
  const { t } = useTranslation()
  // DPH-7: the page of a feature is where its requirements are written, also before anything of it is built
  const isOnePage = useSetFlag('specs.full_depth', orgId)
  const [values, setValues] = useState<NewFeatureValues>(NEW_FEATURE_DEFAULTS)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const open = useOpen()
  const submitter = useMemo(
    () => new Submitter<CreateProjectDocBody, ProjectDocumentSummary>((body, idempotencyKey) => client.call('specs.projectDocs.create', { params: { orgId, projectId }, body }, { idempotencyKey })),
    [client, orgId, projectId],
  )
  const faults = touched ? checkFeature(values) : []
  const titleFault = faults.find((f) => f.field === 'title')
  const nameFault = faults.find((f) => f.field === 'name')
  const titleError = titleFault ? t(titleFault.key, titleFault.values) : null
  const nameError = nameFault ? t(nameFault.key, nameFault.values) : problem?.field === 'name' ? t(problem.key, problem.values) : null
  const formProblem = problem && problem.field !== 'name' ? problem : null

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy) return
    setTouched(true)
    if (checkFeature(values).length > 0) return
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(newFeatureBody(values))
    if (!open.current) return
    setBusy(false)
    if (outcome.kind === 'done') onCreated(outcome.value)
    else if (outcome.kind === 'failed') setProblem(featureProblem(outcome.error))
  }

  return (
    <SettingsDialog
      name="new-feature"
      title={t('specs.features.new.dialogTitle')}
      description={isOnePage ? t('specs.onePage.newFeature') : t('specs.features.new.intro')}
      busy={busy}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-create-feature="">
            {busy ? t('specs.productDocs.new.creating') : t('specs.productDocs.new.create')}
          </PrimaryButton>
        </>
      }
    >
      <FeatureFields
        prefix="new"
        values={values}
        onChange={(next) => {
          setValues(next)
          if (problem?.field === 'name' && next.name !== values.name) setProblem(null)
        }}
        titleError={titleError}
        nameError={nameError}
        busy={busy}
      />
      <SpecsProblemNotice problem={formProblem} onRetry={formProblem?.retryable ? () => void submit() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}

export function RenameFeatureDialog({ orgId, client, feature, onClose, onRenamed }: FeatureDialogBase & { feature: Pick<ProjectDocumentSummary, 'id' | 'name' | 'title'>; onRenamed(doc: ProjectDocumentSummary): void }) {
  const { t } = useTranslation()
  // what the person changed is told from what stood here when the dialog opened: what somebody else changed meanwhile stays
  const [opened, setOpened] = useState<{ title: string; name: string }>(feature)
  const [values, setValues] = useState<NewFeatureValues>({ title: feature.title, name: feature.name, nameEdited: true })
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const open = useOpen()
  const faults = touched ? checkFeature(values) : []
  const titleFault = faults.find((f) => f.field === 'title')
  const nameFault = faults.find((f) => f.field === 'name')
  const titleError = titleFault ? t(titleFault.key, titleFault.values) : null
  const nameError = nameFault ? t(nameFault.key, nameFault.values) : problem?.field === 'name' ? t(problem.key, problem.values) : null
  const formProblem = problem && problem.field !== 'name' ? problem : null

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (busy) return
    setTouched(true)
    if (checkFeature(values).length > 0) return
    const body: Partial<UpdateProjectDocBody> = {}
    if (values.title.trim() !== opened.title) body.title = values.title.trim()
    if (values.name !== opened.name) body.name = values.name
    if (Object.keys(body).length === 0) {
      onClose()
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      const doc = await client.call('specs.projectDocs.update', { params: { orgId, documentId: feature.id }, body: { ...body, from: { title: opened.title, name: opened.name } } as UpdateProjectDocBody })
      if (open.current) onRenamed(doc)
    } catch (error) {
      if (!open.current) return
      const now = codeOf(error) === 'stale_revision' ? { title: detailString(error, 'title') ?? opened.title, name: detailString(error, 'name') ?? opened.name } : null
      if (now) {
        // what the person did not touch follows; what they typed stays, and Save puts it over the other name knowingly
        setValues((mine) => ({ ...mine, ...(mine.title.trim() === opened.title && { title: now.title }), ...(mine.name === opened.name && { name: now.name }) }))
        setOpened(now)
      }
      setProblem(now ? { key: 'specs.features.rename.changed', values: { title: now.title } } : featureProblem(error))
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="rename-feature"
      title={t('specs.features.rename.dialogTitle')}
      description={t('specs.features.rename.intro')}
      busy={busy}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-rename-feature-save="">
            {busy ? t('specs.features.rename.saving') : t('specs.features.rename.save')}
          </PrimaryButton>
        </>
      }
    >
      <FeatureFields
        prefix="rename"
        values={values}
        onChange={(next) => {
          setValues(next)
          if (problem?.field === 'name' && next.name !== values.name) setProblem(null)
        }}
        titleError={titleError}
        nameError={nameError}
        busy={busy}
      />
      <SpecsProblemNotice problem={formProblem} onRetry={formProblem?.retryable ? () => void submit() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}

export function DeleteFeatureDialog({ orgId, projectId, client, feature, onClose, onDeleted }: FeatureDialogBase & { projectId: string; feature: Pick<ProjectDocumentSummary, 'id' | 'name' | 'title'>; onDeleted(): void }) {
  const { t } = useTranslation()
  /** DGN-5: what is done with a feature is done with its design. */
  const hasDesigns = useSetFlag('specs.full_depth', orgId)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const open = useOpen()

  async function remove() {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.projectDocs.delete', { params: { orgId, documentId: feature.id } })
      if (open.current) onDeleted()
    } catch (error) {
      if (!open.current) return
      const found = featureProblem(error)
      // deleted meanwhile (another tab, another person): it is gone either way
      if (found.gone) {
        onDeleted()
        return
      }
      setProblem(found)
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="delete-feature"
      title={t('specs.features.delete.dialogTitle')}
      description={<span>{t('specs.features.delete.question', { title: feature.title })}</span>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void remove()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy} autoFocus>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-delete-feature-confirm="">
            {busy ? t('specs.features.delete.deleting') : t('specs.features.delete.confirm')}
          </DangerButton>
        </>
      }
    >
      <p className="text-label-sm text-foreground/70">{t('specs.features.delete.effect')}{hasDesigns && ` ${t('specs.features.delete.withDesign')}`}</p>
      <p className="text-label-sm text-foreground/70">
        <span className="font-mono" {...nameProps(featureFile(feature.name), 120)} />
      </p>
      <DeletedReadersNote client={client} orgId={orgId} projectId={projectId} featureId={feature.id} />
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void remove() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}

/** A feature the picker offers. */
export type PickableFeature = Pick<ProjectDocumentSummary, 'id' | 'name' | 'title'>

/** Past this many features the picker has a filter field. */
export const FEATURE_FILTER_FROM = 8

/**
 * The features a spec changes: one checkbox a feature (by title, its name beside it), at most
 * `SPEC_FEATURE_LIMITS.perSpec` chosen (the others are disabled then, and the count says why), with a filter field
 * past {@link FEATURE_FILTER_FROM} features. Chosen ones stay listed whatever the filter.
 */
export function FeaturePicker({ features, selected, onChange, busy, legend, hint }: { features: readonly PickableFeature[]; selected: readonly string[]; onChange(next: string[]): void; busy: boolean; legend: string; hint?: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [filter, setFilter] = useState('')
  const chosen = new Set(selected)
  const full = chosen.size >= SPEC_FEATURE_LIMITS.perSpec
  const shown = features.filter((f) => chosen.has(f.id) || holdsWords(filter, f.title, f.name))
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" data-feature-picker={features.length}>
      <legend className="mb-1.5 text-label-sm font-medium">{legend}</legend>
      {hint && <p className="text-label-sm text-foreground/70">{hint}</p>}
      {features.length > FEATURE_FILTER_FROM && (
        <input
          type="search"
          aria-label={t('specs.features.picker.filter')}
          placeholder={t('specs.features.picker.filter')}
          value={filter}
          disabled={busy}
          onChange={(event) => setFilter(event.target.value)}
          className={`${FIELD} border-border`}
          data-feature-picker-filter=""
        />
      )}
      <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto" aria-describedby={`${id}-count`}>
        {shown.map((f) => (
          <li key={f.id}>
            <label className="flex min-w-0 items-start gap-2 text-label-sm">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={chosen.has(f.id)}
                disabled={busy || (full && !chosen.has(f.id))}
                onChange={(event) => onChange(event.target.checked ? [...selected, f.id] : selected.filter((x) => x !== f.id))}
                data-feature-choice={f.name}
              />
              <span className="min-w-0 break-words">
                <span {...nameProps(f.title, 120)} /> <span className="font-mono text-foreground/70">{f.name}</span>
              </span>
            </label>
          </li>
        ))}
        {shown.length === 0 && <li className="text-label-sm text-foreground/70">{t('specs.features.picker.noMatch')}</li>}
      </ul>
      <p id={`${id}-count`} className="text-label-sm text-foreground/70" aria-live="polite" data-feature-picker-count={chosen.size}>
        {full ? t('specs.features.picker.full', { max: SPEC_FEATURE_LIMITS.perSpec }) : t('specs.features.picker.count', { count: chosen.size, max: SPEC_FEATURE_LIMITS.perSpec })}
      </p>
    </fieldset>
  )
}

/**
 * The spec header's **Edit features**: the project's features (read when the dialog opens) with the spec's chosen,
 * saved with `specs.features.setForSpec` (the whole set; another person's change at the same time is kept, see `saveList`).
 */
export function SpecFeaturesDialog({ orgId, projectId, specId, client, current, onClose, onSaved }: FeatureDialogBase & { projectId: string; specId: string; current: readonly SpecFeature[]; onSaved(next: SpecFeature[]): void }) {
  const { t } = useTranslation()
  const [features, setFeatures] = useState<{ status: 'loading' } | { status: 'ready'; items: PickableFeature[] } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [selected, setSelected] = useState<string[]>(() => current.map((f) => f.id))
  // what this person's choice is made from
  const [read] = useState(selected)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const open = useOpen()
  const [round, setRound] = useState(0)

  const readFeatures = useCallback(
    async () => [...(await client.call('specs.projectDocs.list', { params: { orgId, projectId }, query: { kind: 'feature' } })).items].sort((a, b) => compareNames(a.title, b.title)),
    [client, orgId, projectId],
  )

  useEffect(() => {
    let stale = false
    setFeatures({ status: 'loading' })
    readFeatures().then(
      (items) => !stale && setFeatures({ status: 'ready', items }),
      (error) => !stale && setFeatures({ status: 'error', error }),
    )
    return () => {
      stale = true
    }
  }, [readFeatures, round])

  /**
   * After a 404: a feature chosen here was deleted since the dialog opened (another tab, another person). The list is
   * read again and the deleted ones are no longer chosen; true when that was it (the spec itself gone is another 404).
   */
  async function dropDeleted(): Promise<boolean> {
    try {
      const items = await readFeatures()
      const live = new Set(items.map((f) => f.id))
      if (!open.current || selected.every((id) => live.has(id))) return false
      setFeatures({ status: 'ready', items })
      setSelected((now) => now.filter((id) => live.has(id)))
      return true
    } catch {
      return false
    }
  }

  async function save(event?: FormEvent) {
    event?.preventDefault()
    if (busy || features.status !== 'ready') return
    setBusy(true)
    setProblem(null)
    try {
      // only features that still exist: one deleted since the dialog opened is left out
      const live = new Set(features.items.map((f) => f.id))
      const out = await saveList(selected.filter((x) => live.has(x)), read, (documentIds, expected) => client.call('specs.features.setForSpec', { params: { orgId, specId }, body: { documentIds, expected } }))
      if (open.current) onSaved(out.items)
    } catch (error) {
      if (!open.current) return
      const gone = codeOf(error) === 'not_found' && (await dropDeleted())
      if (!open.current) return
      setProblem(gone ? { key: 'specs.features.errors.featureGone' } : featureProblem(error))
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="spec-features"
      title={t('specs.features.spec.dialogTitle')}
      description={t('specs.features.spec.intro')}
      busy={busy}
      onClose={onClose}
      onSubmit={(event) => void save(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || features.status !== 'ready'} aria-disabled={busy || features.status !== 'ready'} data-spec-features-save="">
            {busy ? t('specs.features.spec.saving') : t('specs.features.spec.save')}
          </PrimaryButton>
        </>
      }
    >
      {features.status === 'loading' && <LoadingStatus aria-busy="true">{t('specs.features.page.loading')}</LoadingStatus>}
      {features.status === 'error' && <SpecsProblemNotice problem={featureProblem(features.error)} onRetry={() => setRound((n) => n + 1)} />}
      {features.status === 'ready' && features.items.length === 0 && <p className="text-label-sm text-foreground/70" data-spec-features-none="">{t('specs.features.spec.noFeatures')}</p>}
      {features.status === 'ready' && features.items.length > 0 && <FeaturePicker features={features.items} selected={selected} onChange={setSelected} busy={busy} legend={t('specs.features.spec.legend')} />}
      <SpecReadersNote client={client} orgId={orgId} projectId={projectId} current={current.map((f) => f.id)} selected={selected} />
      <LostRuleLinksNote client={client} orgId={orgId} specId={specId} selected={selected} takesOff={current.some((f) => !selected.includes(f.id))} />
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void save() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}
