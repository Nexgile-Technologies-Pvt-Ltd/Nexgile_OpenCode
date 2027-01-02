/**
 * The "Variants" tab of a project's settings (SCP-10, docs/specs/variants.md): the countries, customers or editions that
 * the project's one text is written for. Everyone who can see the project reads the list; people who may edit its
 * documents change it.
 *
 * - The list is saved as a whole, from the version it was read at. When somebody else was first, their change is put into
 *   the form and the person saves again.
 * - A variant that goes leaves its marks in the documents, where the checks then call them errors: that is asked first.
 * - Under the list, what each variant lacks, the results of its tests, and the documents with marks.
 * - **Bring copies together** asks the agent to put a copy of a document back into the common one (the built-in skill).
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { SPEC_VARIANT_LIMITS, type SpecProjectDetail, type SpecVariantDimension, type SpecVariants, type SpecVariantStates } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { documentPath } from '../agent/chat/answer-changes'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { DOCUMENT_KIND_KEYS } from '../items/context-model'
import { projectAllows } from '../permissions'
import { specsProblem } from '../specs-errors'
import { openChatWithSkill } from '../tests/draft-with-agent'
import { areRecoded, codesGone, formDiffers, formOf, listOfForm, mergedForm, namesOf, newDimension, newRow, rowsIn, variantsProblem, type DimensionForm, type FormFault, type VariantRow, type VariantsProblem } from './model'
import { projectVariantsFor } from './project-variants'

/** `BRING_COPIES_TOGETHER_SOURCE` of `@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app. */
export const BRING_COPIES_TOGETHER_SKILL = 'builtin/bring-copies-together'

type Loaded = { status: 'loading' } | { status: 'ready'; list: SpecVariants } | { status: 'error'; error: unknown }

/** The list for people who may only read it. */
export function VariantsList({ dimensions }: { dimensions: readonly SpecVariantDimension[] }) {
  return (
    <dl className="flex min-w-0 flex-col gap-4" data-variants-list="">
      {dimensions.map((dimension) => (
        <div key={dimension.name} className="min-w-0">
          <dt className="text-label font-semibold wrap-anywhere" dir="auto">{dimension.name}</dt>
          {dimension.variants.map((variant) => (
            <dd key={variant.code} className="text-label-sm wrap-anywhere"><span dir="auto">{variant.name}</span> <span className="font-mono text-foreground/70">{variant.code}</span></dd>
          ))}
        </div>
      ))}
    </dl>
  )
}

export interface VariantsFormProps {
  form: readonly DimensionForm[]
  faults: readonly FormFault[]
  disabled: boolean
  onChange(form: DimensionForm[]): void
  /** Where the focus goes after a row was added or taken away: the `data-variants-focus` of an element. */
  onFocus(at: string): void
}

/** The list for people who may change it. */
export function VariantsForm({ form, faults, disabled, onChange, onFocus }: VariantsFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const isFull = rowsIn(form) >= SPEC_VARIANT_LIMITS.variants
  // "New list" alone says which one it is only while there is one
  const nameless = form.filter((d) => d.name.trim() === '').length
  const put = (key: number, patch: Partial<DimensionForm>) => onChange(form.map((d) => (d.key === key ? { ...d, ...patch } : d)))
  const putRow = (d: DimensionForm, key: number, patch: Partial<VariantRow>) => put(d.key, { variants: d.variants.map((row) => (row.key === key ? { ...row, ...patch } : row)) })
  const said = (field: string) => {
    const fault = faults.find((f) => f.field === field)
    return fault && <p id={`${id}-${field}`} className="text-label-sm text-destructive" data-variants-fault={field}>{t(fault.key, fault.values)}</p>
  }
  const aria = (field: string) => (faults.some((f) => f.field === field) ? { 'aria-invalid': true, 'aria-describedby': `${id}-${field}` } : {})
  const removeRow = (d: DimensionForm, at: number) => {
    const rest = d.variants.filter((_, i) => i !== at)
    put(d.key, { variants: rest })
    onFocus(rest.length === 0 ? `add${d.key}` : `remove${rest[Math.min(at, rest.length - 1)]!.key}`)
  }
  const removeDimension = (d: DimensionForm) => {
    onChange(form.filter((other) => other.key !== d.key))
    onFocus('dimension')
  }
  const addRow = (d: DimensionForm) => {
    const row = newRow()
    put(d.key, { variants: [...d.variants, row] })
    onFocus(`c${row.key}`)
  }
  const addDimension = () => {
    const d = newDimension()
    onChange([...form, d])
    onFocus(`d${d.key}`)
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {form.map((d, at) => (
        <fieldset key={d.key} disabled={disabled} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`} data-variants-dimension={d.name}>
          <legend className="sr-only">{d.name.trim() === '' ? `${t('specs.variants.list.newDimension')}${nameless > 1 ? ` ${at + 1}` : ''}` : d.name}</legend>
          <div className="flex min-w-0 flex-wrap items-end gap-3">
            <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
              <label htmlFor={`${id}-name-${d.key}`} className="text-label-sm font-medium">{t('specs.variants.list.dimension')}</label>
              <input id={`${id}-name-${d.key}`} value={d.name} placeholder={t('specs.variants.list.dimensionExample')} dir="auto" onChange={(event) => put(d.key, { name: event.target.value })} className={SPECS_FIELD} data-variants-focus={`d${d.key}`} {...aria(`d${d.key}`)} />
            </div>
            <SecondaryButton onClick={() => removeDimension(d)} data-variants-dimension-remove="">{t('specs.variants.list.removeDimension')}</SecondaryButton>
          </div>
          {said(`d${d.key}`)}
          <ul className="flex min-w-0 flex-col gap-3" aria-label={t('specs.variants.list.variants')}>
            {d.variants.map((row, i) => (
              <li key={row.key} className="flex min-w-0 flex-col gap-1" data-variants-row={row.code}>
                <div role="group" aria-label={row.name.trim() || row.code.trim() || t('specs.variants.list.row', { number: i + 1 })} className="flex min-w-0 flex-wrap items-end gap-2">
                  <div className="flex w-28 min-w-0 flex-col gap-1">
                    <label htmlFor={`${id}-code-${row.key}`} className="text-label-sm">{t('specs.variants.list.code')}</label>
                    <input id={`${id}-code-${row.key}`} value={row.code} autoCapitalize="characters" autoComplete="off" spellCheck={false} onChange={(event) => putRow(d, row.key, { code: event.target.value })} className={`${SPECS_FIELD} font-mono`} data-variants-focus={`c${row.key}`} data-variants-code="" {...aria(`c${row.key}`)} />
                  </div>
                  <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
                    <label htmlFor={`${id}-label-${row.key}`} className="text-label-sm">{t('specs.variants.list.name')}</label>
                    <input id={`${id}-label-${row.key}`} value={row.name} dir="auto" onChange={(event) => putRow(d, row.key, { name: event.target.value })} className={SPECS_FIELD} data-variants-name="" {...aria(`n${row.key}`)} />
                  </div>
                  <SecondaryButton onClick={() => removeRow(d, i)} aria-label={t('specs.variants.list.removeVariant', { name: row.name.trim() || row.code.trim() || String(i + 1) })} data-variants-focus={`remove${row.key}`} data-variants-row-remove="">{t('specs.variants.list.remove')}</SecondaryButton>
                </div>
                {said(`c${row.key}`)}
                {said(`n${row.key}`)}
              </li>
            ))}
          </ul>
          <SecondaryButton onClick={() => addRow(d)} disabled={isFull} className="w-fit" data-variants-focus={`add${d.key}`} data-variants-row-add="">{t('specs.variants.list.addVariant')}</SecondaryButton>
        </fieldset>
      ))}
      {isFull && <p className="text-label-sm" role="status" data-variants-full="">{t('specs.variants.list.full', { max: SPEC_VARIANT_LIMITS.variants })}</p>}
      {form.length < SPEC_VARIANT_LIMITS.dimensions && (
        <SecondaryButton onClick={addDimension} disabled={disabled || isFull} className="w-fit" data-variants-focus="dimension" data-variants-dimension-add="">
          {t(form.length === 0 ? 'specs.variants.list.addFirst' : 'specs.variants.list.addDimension')}
        </SecondaryButton>
      )}
    </div>
  )
}

const COLUMNS = ['specs.variants.state.rulesOnly', 'specs.variants.state.rulesNot', 'specs.variants.state.missing', 'specs.variants.state.tests'] as const

/** What each variant lacks, its tests, and the documents with marks. */
export function VariantsState({ state, dimensions, place }: { state: SpecVariantStates; dimensions: readonly SpecVariantDimension[]; place: { orgSlug: string; projectKey: string } }) {
  const { t } = useTranslation()
  const id = useId()
  const cell = 'px-3 py-2 text-end tabular-nums'
  return (
    <>
      <section aria-labelledby={`${id}-state`} className="flex min-w-0 flex-col gap-2">
        <h3 id={`${id}-state`} className="text-label font-semibold">{t('specs.variants.state.title')}</h3>
        <div role="region" tabIndex={0} aria-labelledby={`${id}-state`} className="min-w-0 overflow-x-auto rounded-xl border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <table className="w-full text-label-sm" data-variants-state="">
            <thead>
              <tr className="border-b border-border text-foreground/70">
                <th scope="col" className="px-3 py-2 text-start font-medium">{t('specs.variants.state.variant')}</th>
                {COLUMNS.map((key) => (
                  <th key={key} scope="col" className="px-3 py-2 text-end font-medium">{t(key)}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {state.items.map((item) => (
                <tr key={item.code} data-variants-state-of={item.code}>
                  <th scope="row" className="min-w-32 px-3 py-2 text-start font-medium wrap-anywhere" dir="auto">{namesOf([item.code], dimensions)[0]}</th>
                  <td className={cell} data-state-only={item.rulesOnly}>{item.rulesOnly}</td>
                  <td className={cell} data-state-not={item.rulesNot}>{item.rulesNot}</td>
                  <td className={`${cell} ${item.missing > 0 ? 'font-semibold text-destructive' : ''}`} data-state-missing={item.missing}>{item.missing}</td>
                  <td className="px-3 py-2 text-end" data-state-tests={`${item.tests.pass}/${item.tests.cases}`}>
                    {item.tests.cases === 0
                      ? t('specs.variants.state.noTests')
                      : `${t('specs.variants.state.passed', { passed: item.tests.pass, count: item.tests.cases })}${item.tests.fail > 0 ? ` · ${t('specs.variants.state.failed', { count: item.tests.fail })}` : ''}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section aria-labelledby={`${id}-documents`} className="flex min-w-0 flex-col gap-2">
        <h3 id={`${id}-documents`} className="text-label font-semibold">{t('specs.variants.state.documents')}</h3>
        {state.documents.length === 0 ? (
          <p className="text-label-sm text-foreground/70" data-variants-documents="0">{t('specs.variants.state.noDocuments')}</p>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-xl border border-border" data-variants-documents={state.documents.length}>
            {state.documents.map((document) => {
              // the title of its spec, which has several documents
              const kind = document.specSlug === null ? undefined : DOCUMENT_KIND_KEYS[document.kind]
              const title = kind ? t('specs.agent.drawer.specDocument', { spec: document.title, document: t(kind) }) : document.title
              const href = documentPath({ documentId: document.id, kind: document.kind, name: document.name, specSlug: document.specSlug }, place)
              return (
                <li key={document.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2 text-label-sm" data-variants-document={document.id}>
                  <span className="min-w-0 wrap-anywhere" dir="auto">{href ? <ShellLink href={href}>{title}</ShellLink> : title}</span>
                  <span>
                    {t('specs.variants.state.rules', { count: document.rules })}
                    {document.errors > 0 && <span className="text-destructive">{` · ${t('specs.variants.state.errors', { count: document.errors })}`}</span>}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
        {state.unread > 0 && <p className="text-label-sm text-foreground/70">{t('specs.variants.state.unread', { count: state.unread })}</p>}
      </section>
    </>
  )
}

export function VariantsSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const orgId = org.orgId
  const projectId = project.id
  const id = useId()
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [state, setState] = useState<SpecVariantStates | null>(null)
  const [form, setForm] = useState<DimensionForm[]>([])
  const [faults, setFaults] = useState<readonly FormFault[]>([])
  const [checked, setChecked] = useState(0)
  const [problem, setProblem] = useState<VariantsProblem | null>(null)
  const [isBusy, setBusy] = useState(false)
  const [isSaved, setSaved] = useState(false)
  const [going, setGoing] = useState<{ dimensions: SpecVariantDimension[]; codes: string[] } | null>(null)
  const [focusAt, setFocusAt] = useState<{ at: string } | null>(null)
  const body = useRef<HTMLFormElement>(null)
  const round = useRef(0)
  const running = useRef(false)
  const agentOn = [useFlag('specs.agent_chat', orgId), useFlag('specs.agent_writes', orgId), useFlag('specs.agent_chat_skills', orgId)].every(Boolean)
  const list = loaded.status === 'ready' ? loaded.list : null
  const dimensions = list?.dimensions ?? []
  const isEditable = list?.enabled === true && projectAllows(project, 'document.edit')
  const isDirty = list !== null && formDiffers(form, dimensions)
  useUnsavedSettings(isDirty && !isBusy)
  const latest = useRef({ isDirty, list })
  latest.current = { isDirty, list }

  const readState = useCallback(async () => {
    try {
      setState(await client.call('specs.variants.state', { params: { orgId, projectId } }))
    } catch {
      // the list is there without it
    }
  }, [client, orgId, projectId])
  /** Reads the list; a form with changes keeps them and is saved from the list it was made from. */
  const load = useCallback(async () => {
    const mine = ++round.current
    void readState()
    try {
      const read = await client.call('specs.variants.get', { params: { orgId, projectId } })
      const before = latest.current.list
      // the same list again, as after a save here: the person's place in the form stays
      if (mine !== round.current || latest.current.isDirty || (before?.version === read.version && before.enabled === read.enabled)) return
      setLoaded({ status: 'ready', list: read })
      setForm(formOf(read.dimensions))
    } catch (error) {
      if (mine === round.current) setLoaded((before) => (before.status === 'ready' ? before : { status: 'error', error }))
    }
  }, [client, orgId, projectId, readState])
  useEffect(() => void load(), [load])
  useProjectEventsOf(orgId, projectId, (event) => event.type === 'variants.changed', () => void load())

  // effects, so that the rows are there
  useEffect(() => {
    if (focusAt) body.current?.querySelector<HTMLElement>(`[data-variants-focus="${focusAt.at}"]`)?.focus()
  }, [focusAt])
  useEffect(() => {
    if (checked > 0) body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [checked])

  const change = (next: DimensionForm[]) => {
    setForm(next)
    setFaults([])
    setProblem(null)
    setSaved(false)
  }

  const take = (saved: SpecVariants) => {
    round.current += 1
    projectVariantsFor(client, orgId, projectId).saved(saved)
    setLoaded({ status: 'ready', list: saved })
    setForm(formOf(saved.dimensions))
  }

  async function save(next: SpecVariantDimension[]) {
    if (running.current || !list) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      take(await client.call('specs.variants.put', { params: { orgId, projectId }, body: { dimensions: next, version: list.version } }))
      setSaved(true)
      void readState()
    } catch (error) {
      const found = variantsProblem(error)
      if (found.notAllowed) onNotAllowed()
      if (found.stale) {
        const now = await client.call('specs.variants.get', { params: { orgId, projectId } }).catch(() => null)
        if (now) {
          round.current += 1
          setLoaded({ status: 'ready', list: now })
          setForm((typed) => mergedForm(typed, list.dimensions, now.dimensions))
        }
      }
      setProblem(found)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (isBusy || !isDirty) return
    const made = listOfForm(form)
    setFaults(made.faults)
    if (made.faults.length > 0) return setChecked((n) => n + 1)
    const codes = codesGone(dimensions, made.dimensions)
    if (codes.length > 0) setGoing({ dimensions: made.dimensions, codes })
    else void save(made.dimensions)
  }

  if (loaded.status === 'error') return <SpecsProblemNotice problem={specsProblem(loaded.error)} onRetry={() => void load()} />
  return (
    <div className="flex min-w-0 flex-col gap-6" data-variants-settings={loaded.status}>
      <ProjectSettingsHeading title={t('specs.variants.title')} description={t('specs.variants.intro')} />
      {!list ? (
        <SkeletonRows rows={4} label={t('specs.variants.loading')} />
      ) : (
        <>
          {!isEditable && <Notice tone="info">{who(list.enabled ? 'specs.variants.readOnly' : 'specs.variants.off')}</Notice>}
          {isEditable ? (
            <form ref={body} onSubmit={submit} noValidate className="flex min-w-0 flex-col gap-4" aria-label={t('specs.variants.title')}>
              {form.length === 0 && <p className="text-label-sm" data-variants-none="">{t('specs.variants.none')}</p>}
              <VariantsForm form={form} faults={faults} disabled={isBusy} onChange={change} onFocus={(at) => setFocusAt({ at })} />
              {problem && !problem.silent && <Notice><span data-variants-problem={problem.key}>{t(problem.key, problem.values)}</span></Notice>}
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <PrimaryButton type="submit" disabled={isBusy || !isDirty} data-variants-save="">{t(isBusy ? 'specs.variants.saving' : 'specs.variants.save')}</PrimaryButton>
                {isDirty && <SecondaryButton onClick={() => change(formOf(dimensions))} disabled={isBusy} data-variants-discard="">{t('specs.variants.discard')}</SecondaryButton>}
                <span role="status" data-press-result="" className="text-label-sm" data-variants-saved={isSaved}>{isSaved && t('specs.variants.saved')}</span>
              </div>
            </form>
          ) : dimensions.length === 0 ? (
            <p className="text-label-sm" data-variants-none="">{t('specs.variants.none')}</p>
          ) : (
            <VariantsList dimensions={dimensions} />
          )}
          {list.enabled && dimensions.length > 0 && state && <VariantsState state={state} dimensions={dimensions} place={{ orgSlug: org.slug, projectKey: project.key }} />}
          {isEditable && agentOn && dimensions.length > 0 && (
            <section aria-labelledby={`${id}-copies`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-2`}>
              <h3 id={`${id}-copies`} className="text-label font-semibold">{t('specs.variants.copies.title')}</h3>
              <p className="text-label-sm">{t('specs.variants.copies.hint')}</p>
              <SecondaryButton
                className="w-fit"
                onClick={(event) => void openChatWithSkill({ orgId, projectId, request: t('specs.variants.copies.request'), source: BRING_COPIES_TOGETHER_SKILL, from: event.currentTarget })}
                data-variants-copies=""
              >
                {t('specs.variants.copies.ask')}
              </SecondaryButton>
            </section>
          )}
        </>
      )}
      {going && (
        <ConfirmDialog
          name="remove-variants"
          danger
          title={t(areRecoded(going.codes, dimensions, going.dimensions) ? 'specs.variants.gone.recoded' : 'specs.variants.gone.title', { count: going.codes.length, names: namesOf(going.codes, dimensions).join(', ') })}
          description={t(areRecoded(going.codes, dimensions, going.dimensions) ? 'specs.variants.gone.recodedBody' : 'specs.variants.gone.body')}
          confirmLabel={t('specs.variants.save')}
          busyLabel={t('specs.variants.saving')}
          onClose={() => setGoing(null)}
          onConfirm={async () => {
            const { dimensions: next } = going
            setGoing(null)
            await save(next)
          }}
        />
      )}
    </div>
  )
}
