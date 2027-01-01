/**
 * New system design document (SPC-09 step 9): its scope (overview, service, module or decision: the template it
 * starts with; or one of the project's own categories, DOC-3, whose starting text it starts with; or how one feature works
 * inside, MAP-4, with a choice of the features that have no design yet),
 * its name (the file name part, `design-<name>.md`), its title, its repository (one connected to the project; the
 * first by default) and its export path (default `<steering root>/design-<name>.md`). Sent once per submission with an
 * `Idempotency-Key` (SPC-08's create route); the service checks the export path's rules (422 `path_not_allowed`, 409
 * `export_path_taken`).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { PROJECT_DOC_DEVICE_NAME, PROJECT_DOC_NAME_PATTERN, type CreateProjectDocBody, type DesignCategory, type DesignScopeName, type FeatureDesign, type ProjectDocumentSummary, type SpecProjectRepository } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf, detailString } from '../../shell/errors'
import { documentsApart } from '../by-name'
import { NotRead, useChoices } from '../components/choices'
import { SpecsProblemNotice } from '../components/parts'
import { hostedRepositories } from '../database/model'
import { allRepositories } from '../every-page'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { followTitle } from '../product-docs/NewProjectDocDialog'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { SCOPE_HINT_KEYS, SCOPE_KEYS } from './links-model'

export interface NewDesignDocValues {
  scope: DesignScopeName
  /** With scope `category`: the project's category (DOC-3). */
  categoryId: string
  /** With scope `feature`: the feature it is the design of (MAP-4). */
  featureId: string
  name: string
  title: string
  repositoryId: string
  exportPath: string
}

export const TITLE_MAX = 200

/** The built-in scopes the dialog offers before the project's categories. */
export const TEMPLATE_SCOPES = ['overview', 'service', 'module', 'decision'] as const

type Field = 'name' | 'title' | 'exportPath' | 'scope' | 'feature'

export function checkNewDesignDoc(values: NewDesignDocValues): Array<{ field: Field; key: string; values?: Record<string, number> }> {
  const faults: ReturnType<typeof checkNewDesignDoc> = []
  if (values.scope === 'category' && !values.categoryId) faults.push({ field: 'scope', key: 'specs.designDocs.new.categoryRequired' })
  if (values.scope === 'feature' && !values.featureId) faults.push({ field: 'feature', key: 'specs.designDocs.new.featureRequired' })
  if (!values.name) faults.push({ field: 'name', key: 'specs.productDocs.new.nameRequired' })
  else if (!PROJECT_DOC_NAME_PATTERN.test(values.name)) faults.push({ field: 'name', key: 'specs.productDocs.new.nameRule' })
  else if (PROJECT_DOC_DEVICE_NAME.test(values.name)) faults.push({ field: 'name', key: 'specs.productDocs.new.nameDevice' })
  const title = values.title.trim()
  if (!title) faults.push({ field: 'title', key: 'specs.productDocs.new.titleRequired' })
  else if (title.length > TITLE_MAX) faults.push({ field: 'title', key: 'specs.productDocs.new.titleTooLong', values: { max: TITLE_MAX } })
  else if (/[\u0000-\u001f\u007f]/.test(title)) faults.push({ field: 'title', key: 'specs.productDocs.new.titleRule' })
  const path = values.exportPath.trim()
  if (path && !path.endsWith('.md')) faults.push({ field: 'exportPath', key: 'specs.designDocs.new.pathRule' })
  return faults
}

/**
 * What the service refused, under the field it is about. Without an export path of one's own the file is the name's: a
 * file that is taken is then a name that is taken.
 */
export function refusedField(error: unknown, values: Pick<NewDesignDocValues, 'exportPath'>): { field: Field; key: string } | null {
  const code = codeOf(error)
  if (detailString(error, 'reason') === 'feature_has_design') return { field: 'feature', key: 'specs.designDocs.errors.featureHasDesign' }
  if (code === 'path_not_allowed') return { field: 'exportPath', key: 'specs.designDocs.errors.pathNotAllowed' }
  if (code === 'name_taken') return { field: 'name', key: 'specs.designDocs.errors.nameTaken' }
  if (code !== 'export_path_taken') return null
  return values.exportPath.trim() ? { field: 'exportPath', key: 'specs.designDocs.errors.exportPathTaken' } : { field: 'name', key: 'specs.designDocs.errors.nameTaken' }
}

export function newDesignDocBody(values: NewDesignDocValues): CreateProjectDocBody {
  const path = values.exportPath.trim()
  return {
    kind: 'system_design',
    name: values.name,
    title: values.title.trim(),
    scope: values.scope,
    ...(values.scope === 'category' && values.categoryId ? { categoryId: values.categoryId } : {}),
    ...(values.scope === 'feature' && values.featureId ? { featureId: values.featureId } : {}),
    ...(values.repositoryId ? { repositoryId: values.repositoryId } : {}),
    ...(path ? { exportPath: path } : {}),
  }
}

/** The export path the service picks when none is given. */
export function defaultExportPath(steeringRoot: string | null, name: string): string {
  return `${steeringRoot ?? '.nexgile/steering'}/design-${name || '<name>'}.md`
}

/** A feature that has no design yet. */
export interface FeatureChoice {
  id: string
  name: string
  title: string
}

/** The title and the name follow the feature until the person wrote their own. `known`: the features they could choose so far. */
export function withFeature(values: NewDesignDocValues, feature: FeatureChoice | undefined, known: readonly FeatureChoice[]): NewDesignDocValues {
  return {
    ...values,
    scope: 'feature',
    categoryId: '',
    featureId: feature?.id ?? '',
    title: values.title !== '' && !known.some(f => f.title === values.title) ? values.title : (feature?.title ?? ''),
    name: values.name !== '' && !known.some(f => f.name === values.name) ? values.name : (feature?.name ?? ''),
  }
}

export interface NewDesignDocDialogProps {
  orgId: string
  projectId: string
  client: SpecsClient
  /** MAP-4: the feature that the design is for; without it the person chooses one. */
  feature?: FeatureChoice
  /** SGN-10: a guest is not asked where in which repository the file goes, for they see none: the service takes the place it takes for everybody who says nothing. */
  isGuest?: boolean
  onClose(): void
  onCreated(doc: ProjectDocumentSummary): void
}

const withoutDesign = (d: FeatureDesign): FeatureChoice[] => (d.design === null ? [{ id: d.featureId, name: d.featureName, title: d.featureTitle }] : [])

export function NewDesignDocDialog({ orgId, projectId, client, feature, isGuest = false, onClose, onCreated }: NewDesignDocDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [values, setValues] = useState<NewDesignDocValues>(() => {
    const empty: NewDesignDocValues = { scope: 'service', categoryId: '', featureId: '', name: '', title: '', repositoryId: '', exportPath: '' }
    return feature ? withFeature(empty, feature, []) : empty
  })
  const repositoryList = useChoices<SpecProjectRepository>('repositories', useMemo(() => (isGuest ? null : async () => hostedRepositories(await allRepositories(client, { orgId, projectId })).filter(r => !r.removed)), [client, isGuest, orgId, projectId]))
  const repositories = repositoryList.items ?? []
  // DOC-3: the project's own categories
  const categoryList = useChoices<DesignCategory>('designCategories', useCallback(async () => (await client.call('specs.designCategories.list', { params: { orgId, projectId } })).items, [client, orgId, projectId]))
  const categories = categoryList.items ?? []
  const asksFeatures = feature === undefined && !isGuest
  /** The features without a design; null while they are not known. */
  const featureList = useChoices<FeatureChoice>('features', useMemo(() => (asksFeatures ? async () => (await client.call('specs.featureDesigns.list', { params: { orgId, projectId }, query: {} })).items.flatMap(withoutDesign) : null), [asksFeatures, client, orgId, projectId]))
  const features = feature ? [feature] : featureList.items
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  /** What the service said about one field, until the person changes the form. */
  const [refused, setRefused] = useState<{ field: Field; key: string } | null>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const firstRepository = repositoryList.items?.[0]?.id
  useEffect(() => {
    if (firstRepository) setValues(v => (v.repositoryId ? v : { ...v, repositoryId: firstRepository }))
  }, [firstRepository])
  const submitter = useMemo(
    () => new Submitter<CreateProjectDocBody, ProjectDocumentSummary>((body, idempotencyKey) => client.call('specs.projectDocs.create', { params: { orgId, projectId }, body }, { idempotencyKey })),
    [client, orgId, projectId],
  )
  const faults = touched ? checkNewDesignDoc(values) : []
  const errorOf = (field: Field) => {
    const f: ReturnType<typeof checkNewDesignDoc>[number] | undefined = faults.find(x => x.field === field) ?? (refused?.field === field ? refused : undefined)
    return f ? t(f.key, f.values) : null
  }
  const steeringRoot = repositories.find(r => r.id === values.repositoryId)?.steeringRoot ?? null

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy) return
    setTouched(true)
    if (checkNewDesignDoc(values).length > 0) return
    setBusy(true)
    setProblem(null)
    setRefused(null)
    const outcome = await submitter.submit(newDesignDocBody(values))
    if (!open.current) return
    setBusy(false)
    if (outcome.kind === 'done') onCreated(outcome.value)
    else if (outcome.kind === 'failed') {
      const about = refusedField(outcome.error, values)
      setRefused(about)
      if (!about) setProblem(specsProblem(outcome.error))
    }
  }

  const input = 'h-9 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
  const field = (name: 'name' | 'title' | 'exportPath', label: string, hint: string | null, extra: Record<string, unknown> = {}) => {
    const error = errorOf(name)
    return (
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-${name}`} className="text-label-sm font-medium">{label}</label>
        <input
          id={`${id}-${name}`}
          value={values[name]}
          disabled={busy}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-${name}-error` : hint ? `${id}-${name}-hint` : undefined}
          onChange={event => {
            setRefused(null)
            setValues(followTitle(values, { ...values, [name]: event.target.value }))
          }}
          className={input}
          data-new-design-doc-field={name}
          {...extra}
        />
        {hint && !error && <p id={`${id}-${name}-hint`} className="text-label-sm text-foreground/70">{hint}</p>}
        {error && <p id={`${id}-${name}-error`} className="text-label-sm text-destructive" role="alert">{error}</p>}
      </div>
    )
  }

  return (
    <SettingsDialog
      name="new-design-doc"
      title={t('specs.designDocs.new.dialogTitle')}
      busy={busy}
      onClose={onClose}
      onSubmit={event => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-create-design-doc="">
            {busy ? t('specs.productDocs.new.creating') : t('specs.productDocs.new.create')}
          </PrimaryButton>
        </>
      }
    >
      <fieldset className="flex flex-col gap-1.5" aria-describedby={errorOf('scope') ? `${id}-scope-error` : undefined}>
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.designDocs.new.scope')}</legend>
        {TEMPLATE_SCOPES.map(scope => (
          <label key={scope} className="flex items-start gap-2 text-label-sm">
            <input type="radio" name={`${id}-scope`} value={scope} checked={values.scope === scope} disabled={busy} onChange={() => setValues({ ...values, scope, categoryId: '', featureId: '' })} className="mt-0.5" data-new-design-doc-scope={scope} />
            <span>
              <span className="font-medium">{t(SCOPE_KEYS[scope])}</span>
              <span className="block text-foreground/70">{t(SCOPE_HINT_KEYS[scope])}</span>
            </span>
          </label>
        ))}
        {categories.map(c => (
          <label key={c.id} className="flex items-start gap-2 text-label-sm">
            <input
              type="radio"
              name={`${id}-scope`}
              value={`category:${c.id}`}
              checked={values.scope === 'category' && values.categoryId === c.id}
              disabled={busy}
              onChange={() => setValues({ ...values, scope: 'category', categoryId: c.id, featureId: '' })}
              className="mt-0.5"
              data-new-design-doc-category={c.name}
            />
            <span className="min-w-0">
              <span className="break-words font-medium">{c.name}</span>
              <span className="block text-foreground/70">{t(SCOPE_HINT_KEYS.category)}</span>
            </span>
          </label>
        ))}
        {features !== null && (features.length > 0 || values.scope === 'feature') && (
          <label className="flex items-start gap-2 text-label-sm">
            <input type="radio" name={`${id}-scope`} value="feature" checked={values.scope === 'feature'} disabled={busy} onChange={() => setValues(withFeature(values, undefined, features))} className="mt-0.5" data-new-design-doc-scope="feature" />
            <span>
              <span className="font-medium">{t(SCOPE_KEYS.feature)}</span>
              <span className="block text-foreground/70">{t(SCOPE_HINT_KEYS.feature)}</span>
            </span>
          </label>
        )}
        <NotRead choices={categoryList} waits={categoryList.isReading} />
        <NotRead choices={featureList} waits={featureList.isReading} />
        {errorOf('scope') && <p id={`${id}-scope-error`} className="text-label-sm text-destructive" role="alert">{errorOf('scope')}</p>}
      </fieldset>
      {values.scope === 'feature' && features !== null && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-feature`} className="text-label-sm font-medium">{t('specs.designDocs.new.feature')}</label>
          <select
            id={`${id}-feature`}
            value={values.featureId}
            disabled={busy || feature !== undefined}
            aria-invalid={errorOf('feature') ? true : undefined}
            aria-describedby={errorOf('feature') ? `${id}-feature-error` : undefined}
            onChange={event => {
              setRefused(null)
              setValues(withFeature(values, features.find(f => f.id === event.target.value), features))
            }}
            className={input}
            data-new-design-doc-field="feature"
          >
            {!feature && <option value="">{t('specs.designDocs.new.chooseFeature')}</option>}
            {Array.from(documentsApart(features), ([key, title]) => <option key={key} value={key}>{title}</option>)}
          </select>
          {errorOf('feature') && <p id={`${id}-feature-error`} className="text-label-sm text-destructive" role="alert">{errorOf('feature')}</p>}
        </div>
      )}
      {field('title', t('specs.designDocs.new.title'), null, { maxLength: TITLE_MAX })}
      {field('name', t('specs.designDocs.new.name'), t('specs.designDocs.new.nameHint'), { maxLength: 64, autoComplete: 'off', spellCheck: false })}
      <NotRead choices={repositoryList} waits={repositoryList.isReading} />
      {repositories.length > 0 && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">{t('specs.designDocs.new.repository')}</label>
          <select id={`${id}-repository`} value={values.repositoryId} disabled={busy} onChange={event => setValues({ ...values, repositoryId: event.target.value })} className={input} data-new-design-doc-field="repository">
            {repositories.map(r => (
              <option key={r.id} value={r.id}>{r.fullName}</option>
            ))}
          </select>
        </div>
      )}
      {!isGuest && field('exportPath', t('specs.designDocs.new.exportPath'), t('specs.designDocs.new.exportPathHint', { path: defaultExportPath(steeringRoot, values.name) }), { maxLength: 400, autoComplete: 'off', spellCheck: false, placeholder: defaultExportPath(steeringRoot, values.name) })}
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void submit() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}
