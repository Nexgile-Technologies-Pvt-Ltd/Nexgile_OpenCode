/**
 * A project's themes, `/o/:orgSlug/specs/:projectKey/feedback/themes` (SAG-05 step 6): each theme with its status and
 * how many items it groups by status (how many people asked for the same thing) and how many quotes back it (FB-1),
 * by number, or with the most quotes or the most items first; filtered by status. People who may triage make a theme
 * (a title and a description). A theme's page is `ThemePage.tsx`.
 *
 * FB-2: each row also shows the theme's type, priority, feature, assignee and labels; the list filters by each (the
 * label filter offers the labels the project's themes have) and sorts by each. The filters and the sort are part of
 * the address (no history entry), so a copied link, Back and a reload show the same list.
 *
 * SCP-8: a theme with a business case shows how far it is, and the list then leads to Compare; without one, nothing.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Layers3, Plus, Scale } from 'lucide-react'
import {
  checkThemeFields,
  createIdempotencyKey,
  FEEDBACK_LIMITS,
  FEEDBACK_STATUSES,
  THEME_SORTS,
  THEME_STATUSES,
  THEME_TYPES,
  WORK_ITEM_PRIORITIES,
  type SpecProjectDetail,
  type Theme,
  type ThemeCounts,
  type ThemeSort,
  type ThemeStatus,
  type WorkItemLabel,
} from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { platform } from '../../shell/platform'
import { useAppliedFeedback } from '../agent/chat/applied'
import { ShellLink, SkeletonRows } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { PRIORITY_KEYS } from '../items/model'
import { FilterFold } from '../components/FilterFold'
import type { OwnInBar } from '../components/FrameBar'
import { ProjectFrame } from '../components/ProjectFrame'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { useInAddress } from '../hooks/useInAddress'
import { WithProject } from '../pages/WithProject'
import { compareCasesPath, themePath } from '../paths'
import {
  feedbackProblem,
  fieldProblem,
  hasThemeFilters,
  mayTriage,
  NO_THEME_FILTERS,
  searchOfThemeFilters,
  STATUS_KEYS,
  THEME_SORT_KEYS,
  THEME_STATUS_KEYS,
  THEME_TYPE_KEYS,
  themeFiltersOfSearch,
  themesQueryOf,
  type FeedbackProblem,
  type ThemeFilters,
} from './model'
import { FeedbackNav, FeedbackProblemNotice, LabelledSelect, SELECT, TEXTAREA, ThemeStatusBadge } from './parts'
import { ALARMS_REFRESH_MS } from './alarm-model'
import { CaseStateBadge } from './theme-case'
import { featureOptions, ThemeChoicesNotRead, ThemeFieldsLine, useThemeChoices, type ThemeChoices } from './theme-fields'

type T = (key: string, values?: Record<string, unknown>) => string

/** "12 items: 3 New, 5 Triaged, 4 Planned" (statuses with none are left out). */
export function countsWords(counts: ThemeCounts, t: T): string {
  if (counts.total === 0) return t('specs.feedback.themes.noItems')
  const parts = FEEDBACK_STATUSES.filter((s) => counts[s] > 0).map((s) => t('specs.feedback.themes.countOf', { count: counts[s], status: t(STATUS_KEYS[s]) }))
  return t('specs.feedback.themes.counts', { count: counts.total, parts: parts.join(', ') })
}

export interface ThemesViewProps {
  orgSlug: string
  projectKey: string
  themes: readonly Theme[] | null
  /** So many more match than are listed. */
  more?: number
  status: ThemeStatus | null
  /** The order: by number (the default), most quotes or most items first, or by one of FB-2's fields. */
  sort?: ThemeSort
  problem: FeedbackProblem | null
  created?: Theme | null
  newTheme?: ReactNode
  /** FB-2: the other filters (status and sort are above), what their selects offer, and the labels the themes have. */
  filters?: ThemeFilters
  choices?: ThemeChoices
  labels?: readonly WorkItemLabel[]
  onFilters?(next: ThemeFilters): void
  onStatus(status: ThemeStatus | null): void
  onSort?(sort: ThemeSort): void
  onRetry(): void
}

export function ThemesView({ orgSlug, projectKey, themes, more = 0, status, sort = 'number', problem, created, newTheme, filters, choices, labels = [], onFilters, onStatus, onSort, onRetry }: ThemesViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const f: ThemeFilters = { ...(filters ?? NO_THEME_FILTERS), status, sort }
  const set = (patch: Partial<ThemeFilters>) => onFilters?.({ ...f, ...patch })
  const filtered = hasThemeFilters(f)
  const extraFilterCount = [f.type, f.priority, f.feature, f.assignee, f.label].filter(Boolean).length
  // a filter's value the choices do not hold yet (read from the address) is still offered, so the select shows it
  const featureKnown = !f.feature || f.feature === 'none' || (choices?.features ?? []).some((x) => x.id === f.feature)
  const assigneeKnown = !f.assignee || f.assignee === 'none' || f.assignee === 'me' || (choices?.people ?? []).some((x) => x.userId === f.assignee)
  const labelKnown = !f.label || labels.some((l) => l.name.toLowerCase() === f.label?.toLowerCase())
  const statusField = (
    <LabelledSelect id={`${id}-status`} label={t('specs.feedback.field.status')} value={status ?? ''} onChange={(event) => onStatus((event.target.value || null) as ThemeStatus | null)} data-filter="theme-status">
      <option value="">{t('specs.feedback.filters.any')}</option>
      {THEME_STATUSES.map((s) => <option key={s} value={s}>{t(THEME_STATUS_KEYS[s])}</option>)}
    </LabelledSelect>
  )
  const extra = (
    <>
      <LabelledSelect id={`${id}-type`} label={t('specs.feedback.themes.field.type')} value={f.type ?? ''} onChange={(event) => set({ type: (event.target.value || null) as ThemeFilters['type'] })} data-filter="theme-type">
        <option value="">{t('specs.feedback.filters.any')}</option>
        {THEME_TYPES.map((v) => <option key={v} value={v}>{t(THEME_TYPE_KEYS[v])}</option>)}
        <option value="none">{t('specs.feedback.themes.field.notSet')}</option>
      </LabelledSelect>
      <LabelledSelect id={`${id}-priority`} label={t('specs.feedback.themes.field.priority')} value={f.priority ?? ''} onChange={(event) => set({ priority: (event.target.value || null) as ThemeFilters['priority'] })} data-filter="theme-priority">
        <option value="">{t('specs.feedback.filters.any')}</option>
        {WORK_ITEM_PRIORITIES.map((v) => <option key={v} value={v}>{t(PRIORITY_KEYS[v])}</option>)}
      </LabelledSelect>
      <LabelledSelect id={`${id}-feature`} label={t('specs.feedback.themes.field.feature')} value={f.feature ?? ''} onChange={(event) => set({ feature: event.target.value || null })} data-filter="theme-feature">
        <option value="">{t('specs.feedback.filters.any')}</option>
        {featureOptions(choices?.features ?? []).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        {!featureKnown && f.feature && <option value={f.feature}>{t('specs.feedback.themes.filter.otherFeature')}</option>}
        <option value="none">{t('specs.feedback.themes.field.noFeature')}</option>
      </LabelledSelect>
      <LabelledSelect id={`${id}-assignee`} label={t('specs.feedback.themes.field.assignee')} value={f.assignee ?? ''} onChange={(event) => set({ assignee: event.target.value || null })} data-filter="theme-assignee">
        <option value="">{t('specs.feedback.filters.any')}</option>
        <option value="me">{t('specs.feedback.themes.filter.me')}</option>
        {(choices?.people ?? []).map((p) => <option key={p.userId} value={p.userId}>{p.displayName || t('specs.feedback.themes.field.unnamedMember')}</option>)}
        {!assigneeKnown && f.assignee && <option value={f.assignee}>{t(choices?.unread?.people ? 'specs.views.filters.unread' : 'specs.feedback.themes.field.formerMember')}</option>}
        <option value="none">{t('specs.feedback.themes.field.unassigned')}</option>
      </LabelledSelect>
      <LabelledSelect id={`${id}-label`} label={t('specs.feedback.themes.field.label')} value={f.label ?? ''} onChange={(event) => set({ label: event.target.value || null })} data-filter="theme-label">
        <option value="">{t('specs.feedback.filters.any')}</option>
        {labels.map((l) => <option key={l.id} value={l.name}>{l.name}</option>)}
        {!labelKnown && f.label && <option value={f.label}>{f.label}</option>}
      </LabelledSelect>
    </>
  )
  const sorts = THEME_SORTS.map((s) => <option key={s} value={s}>{t(THEME_SORT_KEYS[s])}</option>)
  return (
    <div className="flex min-w-0 flex-col gap-3.5" data-feedback-themes="">
      {created && <Notice tone="info">{t('specs.feedback.themes.created', { key: created.key })}</Notice>}
      {newTheme}
      <FilterFold
        count={extraFilterCount + (status ? 1 : 0)}
        onClear={() => onFilters?.({ ...NO_THEME_FILTERS, sort })}
        fields={<>{statusField}{extra}</>}
        after={(
          <label className="ms-auto inline-flex min-w-0 items-center gap-2 text-label-sm">
            <span className="shrink-0">{t('specs.feedback.themes.sortBy')}</span>
            <select className={`${SELECT} !h-9 w-36 shrink-0`} value={sort} onChange={(event) => onSort?.(event.target.value as ThemeSort)} data-filter="theme-sort">{sorts}</select>
          </label>
        )}
      >
        <FeedbackNav orgSlug={orgSlug} projectKey={projectKey} current="themes" />
      </FilterFold>
      <ThemeChoicesNotRead choices={choices} />
      {themes !== null && more > 0 && <p className="text-label-sm text-foreground/70" data-themes-more={more}>{t('specs.feedback.themes.more', { count: more, number: formatNumber(more) })}</p>}
      {themes === null ? (
        problem ? <FeedbackProblemNotice problem={problem} onRetry={onRetry} /> : <SkeletonRows rows={3} label={t('specs.feedback.themes.loading')} />
      ) : themes.length === 0 ? (
        <ProjectEmpty icon={Layers3} className="!py-6" data-themes-empty="">
          <p className="max-w-lg text-label-sm text-muted-foreground">{filtered ? t('specs.feedback.themes.noMatch') : t('specs.feedback.themes.empty')}</p>
        </ProjectEmpty>
      ) : (
        <ul className="flex flex-col gap-2" data-themes-list="">
          {themes.map((theme) => (
            <li key={theme.id} className="flex flex-col gap-1 rounded-md border border-border p-3" data-theme-row={theme.key}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-label-sm">{theme.key}</span>
                <ShellLink href={themePath(orgSlug, projectKey, theme.key)} className="min-w-0 break-words text-label font-medium underline-offset-2 hover:underline" dir="auto">{theme.title}</ShellLink>
                <ThemeStatusBadge status={theme.status} />
                {theme.caseState && <CaseStateBadge state={theme.caseState} />}
              </div>
              <ThemeFieldsLine theme={theme} orgSlug={orgSlug} projectKey={projectKey} />
              <p className="text-label-sm text-foreground/70">
                <span data-theme-counts="">{countsWords(theme.counts, t)}</span>
                {' · '}
                <span data-theme-quote-count="">{t('specs.feedback.quotes.count', { count: theme.quoteCount })}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

type ThemeWords = { title: string; description: string | null }

/** "New theme": a title (one line) and a description; the server's limits, checked before sending. */
export function ThemeForm({ initial, submitLabel, busy, problem, onSubmit, onCancel }: { initial?: ThemeWords; submitLabel: string; busy: boolean; problem: FeedbackProblem | null; /** `changed`: only what the person changed here, so that what somebody else changed meanwhile stays. */ onSubmit(values: ThemeWords, changed: Partial<ThemeWords>): void; onCancel(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [opened] = useState(initial)
  const [title, setTitle] = useState(initial?.title ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [local, setLocal] = useState<FeedbackProblem | null>(null)
  const shown = local ?? problem
  const fieldError = (field: 'title' | 'description') => (shown?.field === field ? t(shown.key, shown.values) : null)
  const descriptionError = fieldError('description')
  return (
    <form
      noValidate
      className="flex flex-col gap-3 rounded-lg border border-border p-4"
      aria-busy={busy}
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault()
        const values = { title, description: description.trim() ? description : null }
        const found = checkThemeFields(values)
        if (found.length > 0) {
          const first = fieldProblem(found[0]!)
          setLocal(first)
          event.currentTarget.querySelector<HTMLElement>(`[name="${first.field}"]`)?.focus()
          return
        }
        setLocal(null)
        onSubmit(values, {
          ...(values.title !== opened?.title ? { title: values.title } : {}),
          ...((values.description ?? '') !== (opened?.description ?? '') ? { description: values.description } : {}),
        })
      }}
      data-theme-form=""
    >
      <TextField autoFocus id={`${id}-title`} name="title" label={t('specs.feedback.themes.titleField')} hint={t('specs.feedback.themes.titleHint')} autoComplete="off" maxLength={FEEDBACK_LIMITS.themeTitleChars + 50} value={title} error={fieldError('title')} onChange={(event) => setTitle(event.target.value)} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-description`} className="text-label-sm font-medium">{t('specs.feedback.themes.descriptionField')}</label>
        <textarea
          id={`${id}-description`}
          name="description"
          rows={3}
          maxLength={FEEDBACK_LIMITS.themeDescriptionChars + 100}
          value={description}
          aria-invalid={descriptionError ? true : undefined}
          aria-describedby={descriptionError ? `${id}-description-error` : undefined}
          onChange={(event) => setDescription(event.target.value)}
          className={`${TEXTAREA} ${descriptionError ? 'border-destructive' : 'border-border'}`}
        />
        {descriptionError && <p id={`${id}-description-error`} className="text-label-sm text-destructive">{descriptionError}</p>}
      </div>
      <FeedbackProblemNotice problem={shown && !shown.field ? shown : null} />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} data-theme-form-save="">{submitLabel}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.feedback.new.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

/** What the page's bar has: **New theme** for whoever may triage, and **Compare** once a theme has a case. */
export function themesInBar(t: TFunction, { mayTriage, themes, comparePath, onNew }: { mayTriage: boolean; themes: readonly Pick<Theme, 'caseState'>[] | null; comparePath: string; onNew(): void }): OwnInBar {
  return {
    fact: t('specs.feedback.themes.fact'),
    action: mayTriage && { id: 'new', label: t('specs.feedback.themes.new'), icon: Plus, data: { 'data-new-theme-open': '' }, onSelect: onNew },
    entries: [themes?.some((theme) => theme.caseState) && { id: 'compare', label: t('specs.cases.compareLink'), icon: Scale, href: comparePath, data: { 'data-themes-compare': '' } }],
  }
}

function ThemesController({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [filters, setFilters] = useInAddress(themeFiltersOfSearch, searchOfThemeFilters)
  const { status, sort } = filters
  const [themes, setThemes] = useState<readonly Theme[] | null>(null)
  const [more, setMore] = useState(0)
  const [labels, setLabels] = useState<readonly WorkItemLabel[]>([])
  const choices = useThemeChoices(client, org.orgId, project.id)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const [composing, setComposing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formProblem, setFormProblem] = useState<FeedbackProblem | null>(null)
  const [created, setCreated] = useState<Theme | null>(null)
  const read = useRef(0)

  /** `isQuiet`: the list follows a change of somebody else; when that does not come, what stands here stays. */
  const load = useCallback(async (isQuiet = false) => {
    const n = isQuiet ? read.current : ++read.current
    if (!isQuiet) setProblem(null)
    try {
      const answer = await client.call('specs.themes.list', { params: { orgId: org.orgId, projectId: project.id }, query: themesQueryOf(filters) })
      if (n !== read.current) return
      setThemes(answer.items)
      setMore(answer.more ?? 0)
      setLabels(answer.labels)
      setProblem(null)
    } catch (error) {
      if (n !== read.current || isQuiet) return
      setThemes(null)
      setProblem(feedbackProblem(error))
    }
  }, [client, org.orgId, project.id, filters])

  useEffect(() => void load(), [load])
  useAppliedFeedback(org.orgId, () => void load())
  useProjectEvents(org.orgId, project.id, () => void load(true))
  // another name or status of a theme is no event of the project
  usePeriodicRefresh(() => void load(true), ALARMS_REFRESH_MS)

  async function create(values: { title: string; description: string | null }) {
    setBusy(true)
    setFormProblem(null)
    try {
      const answer = await client.call('specs.themes.create', { params: { orgId: org.orgId, projectId: project.id }, body: values }, { idempotencyKey: createIdempotencyKey() })
      setComposing(false)
      setCreated(answer.theme)
      void load()
    } catch (error) {
      setFormProblem(feedbackProblem(error))
    } finally {
      setBusy(false)
    }
  }

  const compose = () => {
    setCreated(null)
    setComposing(true)
  }
  const own = themesInBar(t, { mayTriage: mayTriage(project), themes, comparePath: compareCasesPath(org.slug, project.key), onNew: compose })

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="feedback" own={own}>
      <ThemesView
        orgSlug={org.slug}
        projectKey={project.key}
        themes={themes}
        more={more}
        status={status}
        sort={sort}
        problem={problem}
        created={created}
        newTheme={composing ? <ThemeForm submitLabel={busy ? t('specs.feedback.themes.creating') : t('specs.feedback.themes.create')} busy={busy} problem={formProblem} onSubmit={(values) => void create(values)} onCancel={() => setComposing(false)} /> : null}
        filters={filters}
        choices={choices}
        labels={labels}
        onFilters={(next) => {
          setThemes(null)
          setFilters(next)
        }}
        onStatus={(next) => {
          setThemes(null)
          setFilters((current) => ({ ...current, status: next }))
        }}
        onSort={(next) => {
          setThemes(null)
          setFilters((current) => ({ ...current, sort: next }))
        }}
        onRetry={() => void load()}
      />
    </ProjectFrame>
  )
}

export default function ThemesPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ThemesController key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
