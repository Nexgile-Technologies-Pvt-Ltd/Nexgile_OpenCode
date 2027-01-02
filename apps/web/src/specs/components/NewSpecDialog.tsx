/**
 * New spec (SPC-16 step 2), the web version of the desktop dialog: name, type (`SpecTypeToggle`), flow and design level
 * (`SpecFlowPicker`, for a feature; a bug spec always gets the Bugfix flow), description, and the connected repository
 * the spec belongs to (the project's only one is chosen when the dialog opens), and the features it changes (DOC-1, when the project has any: `FeaturePicker`; one deleted
 * meanwhile is no longer chosen, and the dialog says so), and the templates a feature spec starts from (the usual ones, RPL-2's
 * Data migration while `specs.data_migration` is on, or DSI-7's feature that uses AI while `specs.ai_features` is on). Both pickers are the desktop's own components
 * (`packages/app-ui`), which do not use the desktop client. Create sends one `Idempotency-Key` per submission (`Submitter`); the dialog keeps its values after a
 * failure, and the focus goes to its first field when it opens and back to New spec when it closes. DOC-7: the folder of the specification
 * it goes into, when the project has any; the page can say one to start with.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { SPEC_STARTER_TEMPLATES, type Spec, type SpecProjectRepository, type SpecStarterTemplate } from '@nexgile/platform-client'
import { hostedRepositories } from '../database/model'
import { allRepositories } from '../every-page'
import { FeaturePicker, type PickableFeature } from '../features/FeatureDialogs'
import { SpecReadersNote } from '../areas/PartReaders'
import { SpecFlowPicker } from '@/components/specs/SpecFlowPicker'
import { SpecTypeToggle } from '@/components/specs/SpecTypeToggle'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { checkNewSpec, folderAskedFor, NEW_SPEC_DEFAULTS, newSpecBody, onlyRepository, SPEC_DESCRIPTION_MAX, SPEC_NAME_MAX, type NewSpecValues } from '../new-spec-form'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { AI_FEATURES_FLAG } from '../tests/ai/test-sets'
import { NotRead, useChoices } from './choices'
import { SkeletonRows, SpecsProblemNotice } from './parts'
import { compareNames } from '../by-name'

export interface NewSpecDialogProps {
  orgId: string
  projectId: string
  client: SpecsClient
  /** DOC-7: the folders of the specification, in the order of its index (null: not read yet), and the one the dialog starts with. */
  folders?: readonly FolderChoice[] | null
  folderId?: string | null
  /** What the person wrote before they opened the form; it stands in the fields already. */
  start?: Partial<NewSpecValues> | undefined
  /** SGN-10: a guest sees no repository, so none is asked for. */
  isGuest?: boolean
  onClose(): void
  onCreated(spec: Spec): void
}

export interface FolderChoice {
  id: string
  name: string
  number: string
  level: number
}

/** The words of a template beside the usual ones, and what it adds. */
const TEMPLATE_KEYS: Readonly<Record<SpecStarterTemplate, readonly [name: string, hint: string]>> = {
  data_migration: ['specs.migration.template.dataMigration', 'specs.migration.template.dataMigrationHint'],
  ai_feature: ['specs.ai.template.name', 'specs.ai.template.hint'],
}

/** The form itself, apart from the dialog and the requests (unit tests render it with `react-dom/server`). */
export function NewSpecFields({ values, onChange, repositories, features = null, folders = [], starters = [], nameError, descriptionError, busy }: {
  values: NewSpecValues
  onChange(next: NewSpecValues): void
  repositories: readonly Pick<SpecProjectRepository, 'id' | 'fullName' | 'removed'>[] | null
  /** DOC-1: the project's features (none, or not read yet: the choice is not shown). */
  features?: readonly PickableFeature[] | null
  /** DOC-7: the folders of the specification (none: the choice is not shown). */
  folders?: readonly FolderChoice[]
  /** RPL-2: the templates a feature spec can start from beside the usual ones (their switches are on). */
  starters?: readonly SpecStarterTemplate[]
  nameError: string | null
  descriptionError: string | null
  busy: boolean
}) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex flex-col gap-4" data-new-spec-fields="">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className="text-label-sm font-medium">{t('specs.project.newSpec.name')}</label>
        <input
          id={`${id}-name`}
          name="name"
          autoFocus
          autoComplete="off"
          maxLength={SPEC_NAME_MAX + 20}
          value={values.name}
          disabled={busy}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? `${id}-name-error` : undefined}
          onChange={event => onChange({ ...values, name: event.target.value })}
          className={`h-9 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${nameError ? 'border-destructive' : 'border-border'}`}
        />
        {nameError && <p id={`${id}-name-error`} className="text-label-sm text-destructive">{nameError}</p>}
      </div>
      {folders.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-folder`} className="text-label-sm font-medium">{t('specs.contents.newSpec.folder')}</label>
          <select
            id={`${id}-folder`}
            value={values.folderId ?? ''}
            disabled={busy}
            onChange={event => onChange({ ...values, folderId: event.target.value || null })}
            className="h-9 rounded-md border border-border bg-background px-2 text-label-sm"
            data-new-spec-folder=""
          >
            <option value="">{t('specs.contents.newSpec.none')}</option>
            {folders.map(f => <option key={f.id} value={f.id}>{`${'\u2003'.repeat(f.level - 1)}${f.number} ${f.name}`}</option>)}
          </select>
        </div>
      )}
      <SpecTypeToggle value={values.type} onChange={type => onChange({ ...values, type })} disabled={busy} />
      {values.type === 'feature'
        ? (
            <SpecFlowPicker
              flow={values.flow}
              designLevel={values.designLevel}
              onFlowChange={flow => onChange({ ...values, flow })}
              onDesignLevelChange={designLevel => onChange({ ...values, designLevel })}
              disabled={busy}
              stackWorkflow
            />
          )
        : <p className="text-label-sm text-foreground/70" data-bugfix-flow="">{t('specs.project.newSpec.bugfixFlow')}</p>}
      {starters.length > 0 && values.type === 'feature' && (
        <fieldset className="flex flex-col gap-1.5" data-new-spec-template={values.template ?? 'usual'}>
          <legend className="mb-1 text-label-sm font-medium">{t('specs.migration.template.label')}</legend>
          {[null, ...starters].map(template => (
            <label key={template ?? 'usual'} className="flex items-start gap-2 text-label-sm">
              <input type="radio" name={`${id}-template`} className="mt-0.5" checked={values.template === template} disabled={busy} onChange={() => onChange({ ...values, template })} data-spec-template={template ?? 'usual'} />
              <span>
                {t(template ? TEMPLATE_KEYS[template][0] : 'specs.migration.template.usual')}
                <span className="block text-foreground/70">{t(template ? TEMPLATE_KEYS[template][1] : 'specs.migration.template.usualHint')}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-description`} className="text-label-sm font-medium">{t('specs.project.newSpec.description')}</label>
        <textarea
          id={`${id}-description`}
          name="description"
          rows={3}
          maxLength={SPEC_DESCRIPTION_MAX + 100}
          value={values.description}
          disabled={busy}
          aria-invalid={descriptionError ? true : undefined}
          aria-describedby={[`${id}-description-hint`, descriptionError ? `${id}-description-error` : null].filter(Boolean).join(' ')}
          onChange={event => onChange({ ...values, description: event.target.value })}
          className={`rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${descriptionError ? 'border-destructive' : 'border-border'}`}
        />
        <p id={`${id}-description-hint`} className="text-label-sm text-foreground/70">{t('specs.project.newSpec.descriptionHint')}</p>
        {descriptionError && <p id={`${id}-description-error`} className="text-label-sm text-destructive">{descriptionError}</p>}
      </div>
      {repositories && repositories.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">{t('specs.project.newSpec.repository')}</label>
          <select
            id={`${id}-repository`}
            value={values.repositoryId ?? ''}
            disabled={busy}
            onChange={event => onChange({ ...values, repositoryId: event.target.value || null })}
            className="h-9 rounded-md border border-border bg-background px-2 text-label-sm"
          >
            <option value="">{t('specs.project.newSpec.noRepository')}</option>
            {repositories.filter(r => !r.removed).map(r => <option key={r.id} value={r.id}>{r.fullName}</option>)}
          </select>
        </div>
      )}
      {features && features.length > 0 && (
        <FeaturePicker
          features={features}
          selected={values.features}
          onChange={next => onChange({ ...values, features: next })}
          busy={busy}
          legend={t('specs.features.spec.label')}
          hint={t('specs.project.newSpec.featuresHint')}
        />
      )}
    </div>
  )
}

export function NewSpecDialog({ orgId, projectId, client, folders = [], folderId = null, start, isGuest = false, onClose, onCreated }: NewSpecDialogProps) {
  const { t } = useTranslation()
  const [values, setValues] = useState<NewSpecValues>({ ...NEW_SPEC_DEFAULTS, ...start, folderId })
  const isOn: Readonly<Record<SpecStarterTemplate, boolean>> = { data_migration: useFlag('specs.data_migration', orgId), ai_feature: useFlag(AI_FEATURES_FLAG, orgId) }
  const starters = SPEC_STARTER_TEMPLATES.filter((template) => isOn[template])
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  // The connected repositories, for the Repository choice (none, or a guest, who sees none: the choice is not shown)
  const readRepositories = useCallback(async () => hostedRepositories(await allRepositories(client, { orgId, projectId })), [client, orgId, projectId])
  const repositories = useChoices<SpecProjectRepository>('repositories', isGuest ? null : readRepositories)
  // DOC-1: the project's features, for the Features choice (none: the choice is not shown)
  const features = useChoices<PickableFeature>('features', useCallback(async () => {
    const list = await client.call('specs.projectDocs.list', { params: { orgId, projectId }, query: { kind: 'feature' } })
    return [...list.items].sort((a, b) => compareNames(a.title, b.title))
  }, [client, orgId, projectId]))
  const open = useRef(true)
  const submitter = useMemo(
    () => new Submitter<ReturnType<typeof newSpecBody>, Spec>((body, idempotencyKey) =>
      client.call('specs.specs.create', { params: { orgId, projectId }, body }, { idempotencyKey })),
    [client, orgId, projectId],
  )

  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  useEffect(() => {
    if (repositories.items) setValues(now => ({ ...now, repositoryId: now.repositoryId || onlyRepository(repositories.items!) }))
  }, [repositories.items])

  const faults = touched ? checkNewSpec(values) : []
  const fault = (field: 'name' | 'description') => faults.find(f => f.field === field)
  const nameFault = fault('name')
  const descriptionFault = fault('description')
  const nameError = nameFault ? t(nameFault.key, nameFault.values) : problem?.field === 'name' ? t(problem.key, problem.values) : null
  const descriptionError = descriptionFault ? t(descriptionFault.key, descriptionFault.values) : null
  const formProblem = problem && problem.field !== 'name' ? problem : null

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy) return
    setTouched(true)
    if (checkNewSpec(values).length > 0) return
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(newSpecBody({
      ...values,
      template: values.template && starters.includes(values.template) ? values.template : null,
      folderId: folderAskedFor(values.folderId, folders),
    }))
    if (!open.current) return
    if (outcome.kind === 'failed' && codeOf(outcome.error) === 'not_found' && (await dropDeletedFeatures())) {
      if (!open.current) return
      setBusy(false)
      setProblem({ key: 'specs.features.errors.featureGone' })
      return
    }
    if (!open.current) return
    setBusy(false)
    if (outcome.kind === 'done') onCreated(outcome.value)
    else if (outcome.kind === 'failed') setProblem(specsProblem(outcome.error))
  }

  /**
   * After a 404 (DOC-1): a feature chosen here was deleted since the dialog opened. The features are read again and
   * the deleted ones are no longer chosen; true when that was it (the project itself gone is another 404).
   */
  async function dropDeletedFeatures(): Promise<boolean> {
    if (values.features.length === 0) return false
    try {
      const list = await client.call('specs.projectDocs.list', { params: { orgId, projectId }, query: { kind: 'feature' } })
      const live = new Set(list.items.map(f => f.id))
      if (!open.current || values.features.every(id => live.has(id))) return false
      features.set([...list.items].sort((a, b) => compareNames(a.title, b.title)))
      setValues(now => ({ ...now, features: now.features.filter(id => live.has(id)) }))
      return true
    } catch {
      return false
    }
  }

  return (
    <SettingsDialog
      name="new-spec"
      title={t('specs.project.newSpec.title')}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={event => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-create-spec="">
            {busy ? t('specs.project.newSpec.creating') : t('specs.project.newSpec.create')}
          </PrimaryButton>
        </>
      }
    >
      <NewSpecFields
        values={values}
        onChange={(next) => {
          setValues(next)
          if (problem?.field === 'name' && next.name !== values.name) setProblem(null)
        }}
        repositories={repositories.items}
        features={features.items}
        folders={folders ?? []}
        starters={starters}
        nameError={nameError}
        descriptionError={descriptionError}
        busy={busy}
      />
      {/* their list is long: the dialog has its height before it comes */}
      {features.isReading && <SkeletonRows rows={4} />}
      <NotRead choices={repositories} />
      <NotRead choices={features} />
      <SpecReadersNote client={client} orgId={orgId} projectId={projectId} current={null} selected={values.features} />
      <SpecsProblemNotice problem={formProblem} onRetry={formProblem?.retryable ? () => void submit() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}
