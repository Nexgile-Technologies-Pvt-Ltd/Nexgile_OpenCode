/**
 * The "Design categories" tab of a project's settings (DOC-3, the project's admins: `project.manage`): the project's
 * own kinds of system design document, beside Overview, Service, Module and Decision. Each has a name (unique in the
 * project in any case, at most 60 characters) and a starting text, the Markdown a new document of the category starts
 * with after its title. **Add category**, **Edit** (name and starting text; documents already made keep their text)
 * and **Delete** (after a confirmation that says how many documents it has: they stay, without a category). At most
 * 50 a project. Adding sends one request per press with an `Idempotency-Key`; a refusal (403) reads the project again.
 */
import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Palette } from 'lucide-react'
import { formatNumber } from '../../format'
import { DESIGN_CATEGORY_NAME_CHARS, DESIGN_CATEGORY_TEXT_CHARS, DESIGN_REGISTRY_LIMITS, type CreateDesignCategoryBody, type DesignCategory, type SpecProjectDetail } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, DangerButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { codeOf } from '../../shell/errors'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectAllows } from '../permissions'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'

const INPUT = 'min-h-11 min-w-0 rounded-lg border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
const TEXTAREA = 'min-h-28 min-w-0 rounded-lg border border-border bg-background px-3 py-2 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

export interface CategoryValues {
  name: string
  startingText: string
}

/** What is wrong with a category's fields before it is sent (the service checks the same), as i18n keys. */
export function checkCategory(values: CategoryValues): { name?: string; startingText?: string } {
  const out: { name?: string; startingText?: string } = {}
  const name = values.name.trim()
  if (!name) out.name = 'specs.designCategories.nameRequired'
  else if ([...name].length > DESIGN_CATEGORY_NAME_CHARS || name.length > DESIGN_CATEGORY_NAME_CHARS || /[\u0000-\u001f\u007f]/.test(name)) out.name = 'specs.designCategories.nameRule'
  if (values.startingText.length > DESIGN_CATEGORY_TEXT_CHARS) out.startingText = 'specs.designCategories.textTooLong'
  return out
}

/** A refusal as this tab says it: a name already used is the category's own sentence, under the name. */
export function categoryProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'name_taken') return { key: 'specs.designCategories.nameTaken', field: 'name' }
  return specsProblem(error)
}

function CategoryForm({ initial, busy, problem, submitLabel, busyLabel, onSubmit, onCancel, name }: { initial: CategoryValues; busy: boolean; problem: SpecsProblem | null; submitLabel: string; busyLabel: string; onSubmit(values: CategoryValues): void; onCancel?: () => void; name: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [values, setValues] = useState(initial)
  const [touched, setTouched] = useState(false)
  const faults = touched ? checkCategory(values) : {}
  const nameError = faults.name ? t(faults.name, { max: DESIGN_CATEGORY_NAME_CHARS }) : problem?.field === 'name' ? t(problem.key) : null
  const textError = faults.startingText ? t(faults.startingText, { max: formatNumber(DESIGN_CATEGORY_TEXT_CHARS) }) : null
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setTouched(true)
    if (Object.keys(checkCategory(values)).length > 0) return
    onSubmit(values)
  }
  return (
    <form className="flex flex-col gap-3" onSubmit={submit} noValidate data-design-category-form={name}>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-name`} className="text-label-sm font-medium">{t('specs.designCategories.name')}</label>
        <input
          id={`${id}-name`}
          value={values.name}
          maxLength={DESIGN_CATEGORY_NAME_CHARS + 20}
          disabled={busy}
          autoComplete="off"
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? `${id}-name-error` : `${id}-name-hint`}
          onChange={event => setValues({ ...values, name: event.target.value })}
          className={INPUT}
          data-design-category-field="name"
        />
        {nameError ? (
          <p id={`${id}-name-error`} className="text-label-sm text-destructive" role="alert">{nameError}</p>
        ) : (
          <p id={`${id}-name-hint`} className="text-label-sm text-foreground/70">{t('specs.designCategories.nameHint', { max: DESIGN_CATEGORY_NAME_CHARS })}</p>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-text`} className="text-label-sm font-medium">{t('specs.designCategories.startingText')}</label>
        <textarea
          id={`${id}-text`}
          value={values.startingText}
          disabled={busy}
          spellCheck={false}
          aria-invalid={textError ? true : undefined}
          aria-describedby={textError ? `${id}-text-error` : `${id}-text-hint`}
          onChange={event => setValues({ ...values, startingText: event.target.value })}
          className={TEXTAREA}
          data-design-category-field="startingText"
        />
        {textError ? (
          <p id={`${id}-text-error`} className="text-label-sm text-destructive" role="alert">{textError}</p>
        ) : (
          <p id={`${id}-text-hint`} className="text-label-sm text-foreground/70">{t('specs.designCategories.startingTextHint')}</p>
        )}
      </div>
      {problem && problem.field !== 'name' && <SpecsProblemNotice problem={problem} />}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-design-category-save={name}>
          {busy ? busyLabel : submitLabel}
        </PrimaryButton>
        {onCancel && (
          <SecondaryButton onClick={onCancel} disabled={busy}>
            {t('specs.project.cancel')}
          </SecondaryButton>
        )}
      </div>
    </form>
  )
}

type ListState = { status: 'loading' } | { status: 'ready'; items: DesignCategory[] } | { status: 'error'; error: unknown }

export function DesignCategoriesSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t } = useTranslation()
  const [state, setState] = useState<ListState>({ status: 'loading' })
  const [adding, setAdding] = useState<{ busy: boolean; problem: SpecsProblem | null; round: number }>({ busy: false, problem: null, round: 0 })
  const [editing, setEditing] = useState<{ id: string; busy: boolean; problem: SpecsProblem | null } | null>(null)
  const [deleting, setDeleting] = useState<DesignCategory | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const mayManage = projectAllows(project, 'project.manage')

  const load = useCallback(async () => {
    try {
      const list = await client.call('specs.designCategories.list', { params: { orgId: org.orgId, projectId: project.id } })
      setState({ status: 'ready', items: list.items })
    } catch (error) {
      setState(s => (s.status === 'ready' ? s : { status: 'error', error }))
    }
  }, [client, org.orgId, project.id])
  useEffect(() => {
    void load()
  }, [load])

  const submitter = useMemo(
    () => new Submitter<CreateDesignCategoryBody, DesignCategory>((body, idempotencyKey) => client.call('specs.designCategories.create', { params: { orgId: org.orgId, projectId: project.id }, body }, { idempotencyKey })),
    [client, org.orgId, project.id],
  )

  const refused = (error: unknown) => {
    const problem = categoryProblem(error)
    if (problem.notAllowed) onNotAllowed()
    return problem
  }

  const add = async (values: CategoryValues) => {
    if (submitter.busy) return
    setAdding(a => ({ ...a, busy: true, problem: null }))
    const outcome = await submitter.submit({ name: values.name.trim(), startingText: values.startingText })
    if (outcome.kind === 'busy') return
    if (outcome.kind === 'done') {
      setAdding(a => ({ busy: false, problem: null, round: a.round + 1 }))
      setAnnouncement(t('specs.designCategories.added', { name: outcome.value.name }))
      setState(s => (s.status === 'ready' ? { status: 'ready', items: [...s.items, outcome.value].sort((a, b) => a.name.localeCompare(b.name)) } : s))
      void load()
    } else setAdding(a => ({ ...a, busy: false, problem: refused(outcome.error) }))
  }

  const save = async (category: DesignCategory, values: CategoryValues) => {
    if (editing?.busy) return
    setEditing({ id: category.id, busy: true, problem: null })
    try {
      const changed = await client.call('specs.designCategories.update', { params: { orgId: org.orgId, categoryId: category.id }, body: { name: values.name.trim(), startingText: values.startingText } })
      setEditing(null)
      setAnnouncement(t('specs.designCategories.saved', { name: changed.name }))
      setState(s => (s.status === 'ready' ? { status: 'ready', items: s.items.map(c => (c.id === changed.id ? changed : c)) } : s))
    } catch (error) {
      const problem = refused(error)
      if (problem.gone) {
        setEditing(null)
        void load()
      } else setEditing({ id: category.id, busy: false, problem })
    }
  }

  if (state.status === 'loading') return <SkeletonRows rows={3} label={t('specs.designCategories.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load()} />
  const full = state.items.length >= DESIGN_REGISTRY_LIMITS.categoriesPerProject
  return (
    <div className="flex flex-col gap-6" data-design-categories="">
      <ProjectSettingsHeading title={t('specs.designCategories.title')} description={t('specs.designCategories.intro')} />
      <p className="sr-only" aria-live="polite">{announcement}</p>
      {state.items.length === 0 ? (
        <ProjectEmpty icon={Palette}><p className="text-label-sm text-muted-foreground" data-design-categories-none="">{t('specs.designCategories.none')}</p></ProjectEmpty>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-xl border border-border" aria-label={t('specs.designCategories.title')}>
          {state.items.map(c => (
            <li key={c.id} className="flex min-w-0 flex-col gap-3 p-4" data-design-category={c.name}>
              {editing?.id === c.id ? (
                <CategoryForm
                  name="edit"
                  initial={{ name: c.name, startingText: c.startingText }}
                  busy={editing.busy}
                  problem={editing.problem}
                  submitLabel={t('specs.designCategories.save')}
                  busyLabel={t('specs.designCategories.saving')}
                  onSubmit={values => void save(c, values)}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <>
                  <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
                    <span className="min-w-0 break-words text-label font-medium">{c.name}</span>
                    <span className="text-label-sm text-foreground/70">{t('specs.designCategories.documents', { count: c.documents })}</span>
                  </div>
                  {c.startingText && <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-md bg-foreground/5 p-2 font-mono text-label-sm">{c.startingText}</pre>}
                  {mayManage && (
                    <div className="flex flex-wrap gap-2">
                      <SecondaryButton onClick={() => setEditing({ id: c.id, busy: false, problem: null })} aria-label={t('specs.designCategories.editNamed', { name: c.name })} data-design-category-edit={c.name}>
                        {t('specs.designCategories.edit')}
                      </SecondaryButton>
                      <DangerButton onClick={() => setDeleting(c)} aria-label={t('specs.designCategories.deleteNamed', { name: c.name })} data-design-category-delete={c.name}>
                        {t('specs.designCategories.delete')}
                      </DangerButton>
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {mayManage && (
        <section aria-labelledby="design-category-add" className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`}>
          <h3 id="design-category-add" className="text-label font-semibold">{t('specs.designCategories.add')}</h3>
          {full ? (
            <p className="text-label-sm" role="status">{t('specs.designCategories.full', { max: DESIGN_REGISTRY_LIMITS.categoriesPerProject })}</p>
          ) : (
            <CategoryForm key={adding.round} name="add" initial={{ name: '', startingText: '' }} busy={adding.busy} problem={adding.problem} submitLabel={t('specs.designCategories.addButton')} busyLabel={t('specs.designCategories.adding')} onSubmit={values => void add(values)} />
          )}
        </section>
      )}
      {deleting && (
        <ConfirmDialog
          name="delete-design-category"
          danger
          title={t('specs.designCategories.deleteTitle', { name: deleting.name })}
          description={t('specs.designCategories.deleteBody', { count: deleting.documents })}
          confirmLabel={t('specs.designCategories.delete')}
          busyLabel={t('specs.designCategories.deleting')}
          describe={error => {
            const problem = refused(error)
            return { key: problem.key, ...(problem.values ? { values: problem.values } : {}), ...(problem.silent ? { silent: true } : {}) }
          }}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            try {
              await client.call('specs.designCategories.delete', { params: { orgId: org.orgId, categoryId: deleting.id } })
            } catch (error) {
              // already gone: the list is read again
              if (!specsProblem(error).gone) throw error
            }
            setAnnouncement(t('specs.designCategories.deleted', { name: deleting.name }))
            setDeleting(null)
            setState(s => (s.status === 'ready' ? { status: 'ready', items: s.items.filter(c => c.id !== deleting.id) } : s))
            void load()
          }}
        />
      )}
    </div>
  )
}
