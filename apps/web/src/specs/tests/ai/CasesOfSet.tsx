/** The cases of a test set, 50 at a time (DSI-7): with what a run said of each, by group, only those that were not right, or only those that got worse. */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AI_TEST_LIMITS, type AiTestCase, type AiTestCases, type AiTestSetDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { SkeletonRows } from '../../components/parts'
import { useQuietRead } from '../../feature-rules/useQuietRead'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { FIELD, TestsProblemNotice } from '../parts'
import { HINT } from './file-parts'
import { canCompareCases, OUTCOME_KEYS, setsProblem, type CasesFilter, type SetView } from './model'

const L = AI_TEST_LIMITS
const SEARCH_SETTLE_MS = 300
const LOOK: Readonly<Record<NonNullable<AiTestCase['outcome']>, readonly [mark: string, tone: string]>> = {
  right: ['✓', 'border-success/50 bg-success/10'],
  wrong: ['✕', 'border-warning/50 bg-warning/10'],
  dangerous: ['!', 'border-destructive/50 bg-destructive/10'],
}
const FILTERS: Readonly<Record<CasesFilter, string>> = { all: 'specs.ai.sets.filter.all', not_right: 'specs.ai.sets.filter.notRight', worse: 'specs.ai.sets.filter.worse' }

/** The cases of a page, as the platform answered them. */
export function CaseRows({ items, withRun }: { items: readonly AiTestCase[]; withRun: boolean }) {
  const { t } = useTranslation()
  return (
    <ol className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border text-label-sm" data-ai-cases={items.length}>
      {items.map((c) => (
        <li key={c.position} className="flex min-w-0 flex-col gap-1 px-3 py-2" data-ai-case={c.position} data-outcome={c.outcome ?? 'none'}>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-foreground/70 tabular-nums">{t('specs.ai.sets.caseNumber', { n: formatNumber(c.position) })}</span>
            {c.group && <span className="min-w-0 rounded-full border border-border px-2 py-0.5 wrap-anywhere"><bdi>{c.group}</bdi></span>}
            {withRun &&
              (c.outcome ? (
                <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ${LOOK[c.outcome][1]}`} data-ai-outcome={c.outcome}><span aria-hidden="true">{LOOK[c.outcome][0]}</span>{t(OUTCOME_KEYS[c.outcome])}</span>
              ) : (
                <span className="text-foreground/70">{t('specs.ai.sets.noResult')}</span>
              ))}
            {c.handedOver && <span className="rounded-full border border-border bg-foreground/[0.04] px-2 py-0.5" data-ai-handed="">{t('specs.ai.sets.handedOver')}</span>}
          </div>
          <p className="min-w-0 whitespace-pre-wrap font-medium wrap-anywhere" dir="auto">{c.input}</p>
          {c.expected && <p className="min-w-0 whitespace-pre-wrap wrap-anywhere"><span className="text-foreground/70">{t('specs.ai.sets.expected')}</span> <bdi>{c.expected}</bdi></p>}
          {c.rules && <p className="min-w-0 whitespace-pre-wrap wrap-anywhere"><span className="text-foreground/70">{t('specs.ai.sets.rules')}</span> <bdi>{c.rules}</bdi></p>}
        </li>
      ))}
    </ol>
  )
}

export interface CasesOfSetProps {
  orgId: string
  projectId: string
  client: SpecsClient
  set: AiTestSetDetail
  view: SetView
  onView(change: Partial<SetView>, replace?: boolean): void
}

export function CasesOfSet({ orgId, projectId, client, set, view, onView }: CasesOfSetProps) {
  const { t } = useTranslation()
  const id = useId()
  const { run, against, group, only, search, page } = view
  const runId = run?.hasCases ? run.id : undefined
  const version = run?.version ?? set.version
  const beforeId = only === 'worse' ? against?.id : undefined
  const read = useCallback(
    (): Promise<AiTestCases> =>
      client.call('specs.aiTestSets.cases', {
        params: { orgId, projectId, setId: set.id },
        query: {
          ...(runId ? { result: runId } : { version }),
          ...(group === null ? {} : { group }),
          ...(search ? { search } : {}),
          ...(only === 'all' ? {} : { only }),
          ...(beforeId ? { before: beforeId } : {}),
          offset: (page - 1) * L.casesPage,
        },
      }),
    [client, orgId, projectId, set.id, runId, version, group, search, only, beforeId, page],
  )
  const { state, reload } = useQuietRead(read, orgId, projectId)

  const [typed, setTyped] = useState(search)
  useEffect(() => setTyped(search), [search])
  useEffect(() => {
    const next = typed.trim()
    if (next === search) return
    const timer = setTimeout(() => onView({ search: next }, true), SEARCH_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [typed]) // eslint-disable-line react-hooks/exhaustive-deps -- only what is typed starts a search

  // the groups of the version that is shown: a run of an older one has its own
  const groups = run ? run.groups.map((g) => g.group) : set.groups.map((g) => g.group)
  const filters: CasesFilter[] = ['all', ...(run?.hasCases ? (['not_right'] as const) : []), ...(canCompareCases(run, against) ? (['worse'] as const) : [])]
  const cases = state.status === 'ready' ? state.value : null
  const from = cases ? cases.offset + 1 : 0
  const pages = cases ? Math.ceil(cases.total / L.casesPage) : 0
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby={`${id}-title`} data-ai-cases-of={version}>
      <h3 id={`${id}-title`} className="text-label font-semibold">{t('specs.ai.sets.casesOf', { version })}</h3>
      {run && !run.hasCases && <p className={HINT} data-ai-groups-only="">{t('specs.ai.sets.groupsOnly')}</p>}
      <div className="flex min-w-0 flex-wrap items-end gap-3" role="search" aria-label={t('specs.ai.sets.filters')}>
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
          <label htmlFor={`${id}-q`} className="text-label-sm font-medium">{t('specs.ai.sets.search')}</label>
          <input id={`${id}-q`} type="search" className={FIELD} value={typed} maxLength={L.searchChars} onChange={(event) => setTyped(event.target.value)} data-ai-search="" />
        </div>
        {(groups.length > 1 || group !== null) && (
          <div className="flex min-w-0 max-w-full flex-col gap-1">
            <label htmlFor={`${id}-group`} className="text-label-sm font-medium">{t('specs.ai.sets.group')}</label>
            {/* an option's value cannot say "all" and "without a group" with the same empty text: `=` stands before a group */}
            <select id={`${id}-group`} className={FIELD} value={group === null ? '' : `=${group}`} onChange={(event) => onView({ group: event.target.value === '' ? null : event.target.value.slice(1) })} data-ai-filter-group="">
              <option value="">{t('specs.ai.sets.allGroups')}</option>
              {groups.map((g) => <option key={g} value={`=${g}`}>{g || t('specs.ai.sets.noGroup')}</option>)}
              {group !== null && !groups.includes(group) && <option value={`=${group}`}>{group || t('specs.ai.sets.noGroup')}</option>}
            </select>
          </div>
        )}
        {filters.length > 1 && (
          <div className="flex min-w-0 max-w-full flex-col gap-1">
            <label htmlFor={`${id}-only`} className="text-label-sm font-medium">{t('specs.ai.sets.show')}</label>
            <select id={`${id}-only`} className={FIELD} value={only} onChange={(event) => onView({ only: event.target.value as CasesFilter })} data-ai-filter-only="">
              {filters.map((f) => <option key={f} value={f}>{t(FILTERS[f])}</option>)}
            </select>
          </div>
        )}
      </div>
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.ai.sets.loadingCases')} />}
      {state.status === 'error' && <TestsProblemNotice problem={setsProblem(state.error)} onRetry={() => void reload(false)} />}
      <p role="status" className={HINT} data-ai-cases-total={cases?.total ?? ''}>
        {!cases ? '' : cases.total === 0 ? t('specs.ai.sets.noneFound') : cases.items.length === 0 ? t('specs.ai.sets.pastEnd') : t('specs.ai.sets.listed', { from: formatNumber(from), to: formatNumber(from + cases.items.length - 1), count: cases.total, total: formatNumber(cases.total) })}
      </p>
      {cases && cases.items.length > 0 && <CaseRows items={cases.items} withRun={runId !== undefined} />}
      {cases && (pages > 1 || page > 1) && (
        <nav className="flex flex-wrap items-center gap-3" aria-label={t('specs.ai.sets.pages')}>
          <SecondaryButton disabled={page <= 1} onClick={() => onView({ page: Math.min(page - 1, Math.max(pages, 1)) })} data-ai-previous="">{t('specs.ai.sets.previous')}</SecondaryButton>
          <span className="text-label-sm" data-ai-page={page}>{t('specs.ai.sets.page', { page, pages: Math.max(pages, 1) })}</span>
          <SecondaryButton disabled={page >= pages} onClick={() => onView({ page: page + 1 })} data-ai-next="">{t('specs.ai.sets.next')}</SecondaryButton>
        </nav>
      )}
    </section>
  )
}
