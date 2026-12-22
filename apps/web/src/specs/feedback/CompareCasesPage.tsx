/**
 * Compare business cases, `/o/:orgSlug/specs/:projectKey/feedback/themes/compare` (SCP-8): up to six cases side by side,
 * a column each, sorted by value (the largest first), by cost (the smallest first) or by number. Amounts are compared
 * within one unit only, and the page says so when the shown ones have several. Nobody has to choose: at first the page
 * shows the first cases that wait for a decision. The choice and the order are part of the address, so a copied link
 * shows the same comparison. Deciding happens on the theme's page, where each column leads.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Scale } from 'lucide-react'
import { THEME_CASE_LIMITS, THEME_CASE_SORTS, type SpecProjectDetail, type ThemeCaseSort, type ThemeCaseSummary } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink, SkeletonRows } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { themePath } from '../paths'
import { CASE_FIELD_KEYS, CASE_FIELD_ORDER, CASE_SORT_KEYS, CASE_STATE_KEYS, comparedCases, compareFiltersOfSearch, searchOfCompare, unitsDiffer, type CompareFilters } from './case-model'
import { feedbackProblem, type FeedbackProblem } from './model'
import { FeedbackNav, FeedbackProblemNotice, LabelledSelect } from './parts'
import { CaseStateBadge, CaseValue } from './theme-case'

export interface CompareCasesViewProps {
  orgSlug: string
  projectKey: string
  cases: readonly ThemeCaseSummary[] | null
  filters: CompareFilters
  problem: FeedbackProblem | null
  onFilters(next: CompareFilters): void
  onRetry(): void
}

export function CompareCasesView({ orgSlug, projectKey, cases, filters, problem, onFilters, onRetry }: CompareCasesViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const shown = cases ? comparedCases(cases, filters) : []
  const full = shown.length >= THEME_CASE_LIMITS.compare
  const toggle = (number: number) => {
    const now = shown.map((c) => c.theme.number)
    onFilters({ ...filters, themes: now.includes(number) ? now.filter((n) => n !== number) : [...now, number] })
  }
  return (
    <div className="flex min-w-0 flex-col gap-4" data-compare-cases="">
      <FeedbackNav orgSlug={orgSlug} projectKey={projectKey} current="themes" />
      <h3 className="text-label font-semibold">{t('specs.cases.compare.heading')}</h3>
      {cases === null ? (
        problem ? <FeedbackProblemNotice problem={problem} onRetry={onRetry} /> : <SkeletonRows rows={3} label={t('specs.cases.compare.loading')} />
      ) : cases.length === 0 ? (
        <ProjectEmpty icon={Scale} className="!py-6" data-compare-empty="">
          <p className="max-w-lg text-label-sm text-muted-foreground">{t('specs.cases.compare.none')}</p>
        </ProjectEmpty>
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border bg-sunken p-3">
            <fieldset className="flex min-w-0 flex-1 basis-64 flex-col gap-1.5">
              <legend className="mb-1 text-label-sm font-medium">{t('specs.cases.compare.choose', { max: THEME_CASE_LIMITS.compare })}</legend>
              <ul className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
                {cases.map((c) => {
                  const checked = shown.includes(c)
                  return (
                    <li key={c.theme.id}>
                      <label className="flex w-fit max-w-full items-start gap-2 text-label-sm">
                        <input type="checkbox" className="mt-0.5" checked={checked} disabled={!checked && full} onChange={() => toggle(c.theme.number)} data-compare-choice={c.theme.key} />
                        <span className="min-w-0 break-words"><span className="font-mono">{c.theme.key}</span> {c.theme.title} <span className="text-foreground/70">({t(CASE_STATE_KEYS[c.case.state])})</span></span>
                      </label>
                    </li>
                  )
                })}
              </ul>
              {full && cases.length > shown.length && <p className="text-label-sm text-foreground/70" data-compare-full="">{t('specs.cases.compare.full', { max: THEME_CASE_LIMITS.compare })}</p>}
            </fieldset>
            <LabelledSelect id={`${id}-sort`} label={t('specs.feedback.themes.sortBy')} value={filters.sort} onChange={(event) => onFilters({ ...filters, sort: event.target.value as ThemeCaseSort })} data-compare-sort="">
              {THEME_CASE_SORTS.map((s) => <option key={s} value={s}>{t(CASE_SORT_KEYS[s])}</option>)}
            </LabelledSelect>
          </div>
          {unitsDiffer(shown, filters.sort) && <p className="text-label-sm text-foreground/70" data-compare-units="">{t('specs.cases.compare.units')}</p>}
          {shown.length === 0 ? (
            <p className="text-label-sm text-foreground/70" data-compare-nothing="">{t('specs.cases.compare.nothing')}</p>
          ) : (
            // the columns scroll inside their own box, also from the keyboard: the page itself never gets wider than the screen
            <div className="overflow-x-auto rounded-lg border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" role="region" aria-label={t('specs.cases.compare.heading')} tabIndex={0}>
              <table className="w-full border-collapse text-label-sm" data-compare-table="">
                <thead>
                  <tr className="border-b border-border align-top">
                    <th scope="col" className="w-32 min-w-28 p-2 text-left font-medium"><span className="sr-only">{t('specs.cases.compare.row')}</span></th>
                    {shown.map((c) => (
                      <th key={c.theme.id} scope="col" className="min-w-52 border-l border-border p-2 text-left font-medium" data-compare-column={c.theme.key}>
                        <span className="flex flex-col gap-1">
                          <span className="font-mono text-foreground/70">{c.theme.key}</span>
                          <ShellLink href={`${themePath(orgSlug, projectKey, c.theme.key)}#case`} className="break-words underline underline-offset-2" data-compare-open={c.theme.key}>{c.theme.title}</ShellLink>
                          <CaseStateBadge state={c.case.state} laterOn={c.case.laterOn} />
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {CASE_FIELD_ORDER.map((field) => (
                    <tr key={field} className="border-b border-border align-top last:border-b-0" data-compare-row={field}>
                      <th scope="row" className="p-2 text-left font-medium">{t(CASE_FIELD_KEYS[field])}</th>
                      {shown.map((c) => (
                        <td key={c.theme.id} className="max-w-80 break-words border-l border-border p-2">
                          <CaseValue field={field} value={c.case} orgSlug={orgSlug} projectKey={projectKey} empty={<span className="text-foreground/70">{t('specs.cases.notWritten')}</span>} />
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr className="border-t border-border align-top" data-compare-row="asked">
                    <th scope="row" className="p-2 text-left font-medium">{t('specs.cases.compare.asked')}</th>
                    {shown.map((c) => <td key={c.theme.id} className="border-l border-border p-2">{t('specs.cases.compare.items', { count: c.theme.itemCount })}</td>)}
                  </tr>
                  <tr className="border-t border-border align-top" data-compare-row="decision">
                    <th scope="row" className="p-2 text-left font-medium">{t('specs.cases.compare.decision')}</th>
                    {shown.map((c) => (
                      <td key={c.theme.id} className="max-w-80 border-l border-border p-2">
                        {c.case.decision ? <span className="whitespace-pre-wrap break-words">{c.case.decision.reason}</span> : <span className="text-foreground/70">{t('specs.cases.compare.undecided')}</span>}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}

const readSearch = (): string => (typeof window === 'undefined' ? '' : window.location.search)

function CompareController({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [filters, setFilters] = useState<CompareFilters>(() => compareFiltersOfSearch(readSearch()))
  const [cases, setCases] = useState<readonly ThemeCaseSummary[] | null>(null)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const read = useRef(0)
  const { sort } = filters

  const load = useCallback(async () => {
    const n = ++read.current
    setProblem(null)
    try {
      const answer = await client.call('specs.themeCases.list', { params: { orgId: org.orgId, projectId: project.id }, query: { sort } })
      if (n === read.current) setCases(answer.items)
    } catch (error) {
      if (n !== read.current) return
      setCases(null)
      setProblem(feedbackProblem(error))
    }
  }, [client, org.orgId, project.id, sort])

  useEffect(() => {
    void load()
  }, [load])
  // the address follows the choice and the order (no history entry)
  useEffect(() => {
    const url = `${window.location.pathname}${searchOfCompare(filters)}${window.location.hash}`
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, '', url)
  }, [filters])

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="feedback" title={t('specs.cases.compare.heading')}>
      <CompareCasesView
        orgSlug={org.slug}
        projectKey={project.key}
        cases={cases}
        filters={filters}
        problem={problem}
        onFilters={setFilters}
        onRetry={() => void load()}
      />
    </ProjectFrame>
  )
}

export default function CompareCasesPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <CompareController key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
