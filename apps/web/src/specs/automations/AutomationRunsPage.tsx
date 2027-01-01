/**
 * LRN-1: the runs behind a number of the month (docs/specs/automations.md): all of a project's automations or one of them, newest first, with
 * how many there are and what they cost. What is shown stands in the address (`?of=waited&month=2026-12&automation=<id>`), so
 * a number of the Automations page opens it, and it can be sent to a colleague.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, Zap } from 'lucide-react'
import type { Automation, ProjectAutomationRuns, SpecProjectDetail } from '@nexgile/platform-client'
import { isMac } from '@/lib/platform'
import { formatMonth, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useMoreAgain } from '../../shell/kept-place'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { navigateShell, useShellSearch } from '../../shell/router'
import { platform } from '../../shell/platform'
import { relativeTime } from '../../cloud/agents/relative-time'
import { AGENT_DRAWER_ID } from '../agent/chat/AgentDrawer'
import { agentShortcutLabel, toggleAgentDrawer, useAgentDrawer } from '../agent/chat/drawer-state'
import { byName, datesApart } from '../by-name'
import { NotRead, useChoices } from '../components/choices'
import type { RowWords } from '../components/ListRow'
import { PageBar } from '../components/PageBar'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { RowList } from '../components/RowList'
import { SPECS_FILTER_SELECT, SPECS_LABEL, SPECS_PANEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { automationPath, automationRunPath, automationRunsPath, automationsPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { firedWords, runCostWords } from './model'
import { monthsKept, runsFact, runsFilterOf, RUNS_OF_KEYS, type RunsFilter } from './overview-model'
import { RunStatusBadge, TestRunBadge } from './parts'

type Run = ProjectAutomationRuns['items'][number]
type State = { status: 'loading' } | { status: 'ready'; items: Run[]; next: string | null; total: number; costUsd: number; costUnknown?: number | undefined; month: string } | { status: 'error'; error: unknown }

function ProjectRuns({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const heading = usePageHeadingFocus()
  const drawer = useAgentDrawer()
  const search = useShellSearch()
  const filter = runsFilterOf(search)
  const { of, month, automationId } = filter
  const [state, setState] = useState<State>({ status: 'loading' })
  const [more, setMore] = useState<{ busy: boolean; error: unknown }>({ busy: false, error: null })
  /** The question whose answer is shown: another one, or a page of it that came late, is dropped. */
  const asked = useRef(0)

  const read = useCallback(
    (cursor?: string) =>
      client.call('specs.automations.projectRuns', {
        params: { orgId: org.orgId, projectId: project.id },
        query: { of, limit: 50, ...(month ? { month } : {}), ...(automationId ? { automationId } : {}), ...(cursor ? { cursor } : {}) },
      }),
    [client, org.orgId, project.id, of, month, automationId],
  )
  const load = useCallback(async () => {
    const mine = ++asked.current
    setState({ status: 'loading' })
    setMore({ busy: false, error: null })
    try {
      const page = await read()
      if (mine === asked.current) setState({ status: 'ready', items: page.items, next: page.nextCursor, total: page.total, costUsd: page.costUsd, costUnknown: page.costUnknown, month: page.month })
    } catch (error) {
      if (mine === asked.current) setState({ status: 'error', error })
    }
  }, [read])
  useEffect(() => {
    const turn = asked
    void load()
    return () => void turn.current++
  }, [load])
  const onMore = async () => {
    if (state.status !== 'ready' || !state.next || more.busy) return
    const mine = asked.current
    setMore({ busy: true, error: null })
    try {
      const page = await read(state.next)
      if (mine !== asked.current) return
      setState((now) => (now.status === 'ready' ? { ...now, items: [...now.items, ...page.items.filter((n) => !now.items.some((o) => o.run.id === n.run.id))], next: page.nextCursor, total: page.total, costUsd: page.costUsd, costUnknown: page.costUnknown } : now))
      setMore({ busy: false, error: null })
    } catch (error) {
      if (mine === asked.current) setMore({ busy: false, error })
    }
  }
  useMoreAgain('runs', state.status === 'ready' ? state.items.length : null, state.status === 'ready' && state.next && !more.busy && more.error === null ? () => void onMore() : null)
  const choices = useChoices<Pick<Automation, 'id' | 'name'>>('automations', useCallback(async () => {
    const { items } = await client.call('specs.automations.list', { params: { orgId: org.orgId, projectId: project.id } })
    return byName(Array.from(datesApart(items, (a) => a.name, 'created', (a) => a.createdAt), ([id, name]) => ({ id, name })), (a) => a.name)
  }, [client, org.orgId, project.id]))
  const automations = choices.items

  const show = (next: Partial<RunsFilter>) => navigateShell(automationRunsPath(org.slug, project.key, { ...filter, ...next }), { replace: true })
  const months = monthsKept(serverNow())
  const shownMonth = month ?? months[0]!
  const now = serverNow()
  const rowOf = ({ run, waits, automation }: Run): RowWords => {
    const fired = firedWords(run, locale, (key) => t(key), t('specs.automations.person.deleted'))
    const when = relativeTime(run.createdAt, now, locale) ?? run.createdAt
    const cost = runCostWords(run, t('specs.agent.price.costNotKnown'))
    const status = <RunStatusBadge key="status" status={run.status} asks={waits} />
    return {
      id: run.id,
      name: automation.name,
      href: automationRunPath(org.slug, project.key, run.id),
      symbol: <Zap aria-hidden="true" className="size-4 text-foreground/70" />,
      second: t(fired.key, fired.values),
      chips: run.test ? [status, <TestRunBadge key="test" />] : [status],
      facts: cost === null ? [when] : [cost, when],
      actions: [{ id: 'automation', label: t('specs.automations.runsPage.openAutomation'), icon: Zap, href: automationPath(org.slug, project.key, automation.id) }],
    }
  }

  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="automations"
      title={t('specs.automations.runsPage.title')}
      bar={
        <PageBar
          title={t('specs.automations.runsPage.title')}
          headingRef={heading}
          fact={state.status === 'ready' ? runsFact(state, (key, values) => t(key, values)) : null}
          actions={[
            { id: 'automations', label: t('specs.automations.runsPage.back'), icon: Zap, href: automationsPath(org.slug, project.key) },
            drawer.project !== null && { id: 'agent', label: t('specs.agent.drawer.button'), icon: Bot, shortcut: agentShortcutLabel(isMac), expanded: drawer.open, controls: AGENT_DRAWER_ID, data: { 'data-agent-drawer-toggle': '' }, onSelect: (from) => toggleAgentDrawer({ from }) },
          ]}
        />
      }
    >
      <section aria-labelledby={`${id}-list`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 px-4 py-4 sm:px-5`} data-automation-runs-page={of} data-runs-total={state.status === 'ready' ? state.total : undefined} data-runs-cost={state.status === 'ready' ? state.costUsd : undefined}>
        <h2 id={`${id}-list`} className="sr-only">{t('specs.automations.runsPage.list')}</h2>
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-of`} className={SPECS_LABEL}>{t('specs.automations.runsPage.show')}</label>
            <select id={`${id}-of`} value={of} onChange={(e) => show({ of: e.target.value as RunsFilter['of'] })} className={`${SPECS_FILTER_SELECT} max-w-full pointer-coarse:min-h-11`} data-runs-of="">
              {Object.entries(RUNS_OF_KEYS).map(([value, key]) => (
                <option key={value} value={value}>{t(key)}</option>
              ))}
            </select>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-month`} className={SPECS_LABEL}>{t('specs.automations.runsPage.month')}</label>
            <select id={`${id}-month`} value={shownMonth} onChange={(e) => show({ month: e.target.value === months[0] ? null : e.target.value })} className={`${SPECS_FILTER_SELECT} max-w-full pointer-coarse:min-h-11`} data-runs-month="">
              {(months.includes(shownMonth) ? months : [...months, shownMonth]).map((m) => (
                <option key={m} value={m}>{formatMonth(m)}</option>
              ))}
            </select>
          </div>
          <div className="flex min-w-0 max-w-full flex-col gap-1">
            <label htmlFor={`${id}-automation`} className={SPECS_LABEL}>{t('specs.automations.runsPage.automation')}</label>
            <select id={`${id}-automation`} value={automationId ?? ''} onChange={(e) => show({ automationId: e.target.value || null })} className={`${SPECS_FILTER_SELECT} max-w-full pointer-coarse:min-h-11 sm:max-w-xs`} data-runs-automation="">
              <option value="">{t('specs.automations.runsPage.everyAutomation')}</option>
              {(automations ?? []).map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
              {automationId && !automations?.some((a) => a.id === automationId) && <option value={automationId}>{automations === null ? '…' : t('specs.automations.runsPage.gone')}</option>}
            </select>
          </div>
        </div>
        <NotRead choices={choices} />
        {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.automations.runsPage.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load()} />}
        {state.status === 'ready' && (
          <>
            {state.items.length === 0 ? (
              <p role="status" className="text-label-sm" data-runs-none="">{t('specs.automations.runsPage.none', { month: formatMonth(state.month) })}</p>
            ) : (
              <RowList items={state.items} rowOf={rowOf} labelledBy={`${id}-list`} />
            )}
            {more.error !== null && <SpecsProblemNotice problem={specsProblem(more.error)} onRetry={() => void onMore()} />}
            {state.next && more.error === null && (
              <SecondaryButton className="min-h-8 self-start px-3 text-label-sm pointer-coarse:min-h-11" aria-disabled={more.busy || undefined} onClick={() => void onMore()} data-runs-more="">
                {t('specs.automations.runsPage.more', { shown: formatNumber(state.items.length), all: formatNumber(state.total) })}
              </SecondaryButton>
            )}
          </>
        )}
        <p className="text-label-sm text-foreground/75">{t('specs.automations.runsPage.kept')}</p>
      </section>
    </ProjectFrame>
  )
}

export default function AutomationRunsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProjectRuns key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
