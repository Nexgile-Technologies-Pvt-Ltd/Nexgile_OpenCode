/**
 * One agent, `/o/:orgSlug/studio/agents/:projectId/:agent` (LIB-1): what it may do, who answers for it, where it works and how it does there, what
 * uses it, its versions, its tests and what it costs. What it is stands in its file; the page leads there.
 */
import { Suspense, useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, Eye, FileWarning, Gavel, Workflow, Zap, type LucideIcon } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, STUDIO_REGISTRY_LIMITS as L, type StudioAgentItem, type StudioAgentPage, type StudioRegistryItem } from '@nexgile/platform-client'
import type { ChartSpec } from '@nexgile/ui/charts'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { serverNow } from '../../../server-clock'
import { formatDate, formatDateTime, formatDay, formatNumber } from '../../../format'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { ShellLink } from '../../../shell/ShellLink'
import { UseItLink } from '../../programs/UseItLink'
import { SECONDARY_BUTTON_CLASS } from '../../../pages/page-parts'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { LINK, Problem } from '../../changes/parts'
import { useKeptAnswer, useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { STUDIO_PAGE } from '../../layout'
import { studioAgentPath, studioProjectPath } from '../../paths'
import { dollars } from '../../runtimes/runtime-words'
import { useWhileOn } from '../../while-on'
import { pathOfAgent } from '../wanted'
import { AgentNotes } from './AgentNotes'
import { languageWords } from './filter-words'
import { nameOfItem, shareWords, usedWords } from './registry-words'
import { Header, Noted, Said, Section } from './parts'
import { DoesMark, StateMark } from './Rows'
import { useEntryTitle } from '../../project/title'

const Chart = lazyPart(() => import('../../../settings/pages/UsageChart'))
export const REFRESH_MS = 60_000

const TOOLS: Readonly<Record<StudioAgentItem['tools'][number]['kind'], { icon: LucideIcon; label: string }>> = {
  read: { icon: Eye, label: 'studio.agents.tool.read' }, action: { icon: Zap, label: 'studio.agents.tool.action' }, rule: { icon: Gavel, label: 'studio.agents.tool.rule' },
}
const MARK = 'inline-flex shrink-0 items-center rounded border border-border px-1.5 text-label-sm font-medium'

function MayDo({ agent, item: { facts, madeAt, changedAt }, knows, orgSlug }: { agent: StudioAgentItem; item: StudioRegistryItem; knows: StudioAgentPage['knows']; orgSlug: string }) {
  const { t } = useTranslation()
  const { description, tools, helpers, model, does, isBroken, project } = agent
  return (
    <Section title={t('studio.registry.outside.what')} name="does">
      {isBroken ? <p className="flex min-w-0 items-start gap-2 text-label-sm text-destructive"><FileWarning aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{t('studio.agents.broken')}</p> : (
        <>
          {description && <p dir="auto" className="max-w-4xl text-label whitespace-pre-line wrap-anywhere">{written(description)}</p>}
          <dl className="flex min-w-0 flex-col divide-y divide-border">
            <Said label={t('studio.registry.column.does')}><DoesMark does={does} /></Said>
            <Said label={t('studio.agents.tools')} name="tools">
              {tools.length === 0 ? t('studio.registry.page.noTools') : (
                <ul role="list" className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
                  {tools.map(({ kind, id }) => {
                    const { icon: Icon, label } = TOOLS[kind]
                    return <li key={`${kind}:${id}`} className="inline-flex min-w-0 items-center gap-1"><Icon aria-hidden="true" className="size-3.5 shrink-0 text-accent" /><span className="sr-only">{t(label)} </span><span className="min-w-0 wrap-anywhere">{id}</span></li>
                  })}
                </ul>
              )}
            </Said>
            {knows.length > 0 && (
              <Said label={t('studio.registry.page.knows')} name="knows">
                <ul role="list" className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
                  {knows.map(({ name, isAlways }) => <li key={name} className="min-w-0 wrap-anywhere" data-agent-knows={name}>{written(name)}{isAlways && <span className="text-secondary"> · {t('studio.registry.page.knowsAlways')}</span>}</li>)}
                </ul>
              </Said>
            )}
            {helpers.length > 0 && <Said label={t('studio.agents.helpers')} name="helpers"><ul role="list" className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">{helpers.map((helper) => <li key={helper} className="min-w-0">{helper.includes('/') ? <span className="wrap-anywhere">{helper}</span> : <ShellLink href={studioAgentPath(orgSlug, project.id, helper)} className={`${LINK} wrap-anywhere`}>{helper}</ShellLink>}</li>)}</ul></Said>}
            {model && <Said label={t('studio.agents.model')} name="model">{written(model)}</Said>}
            {facts && (['starts', 'answer', 'can'] as const).map((group) => facts[group].length > 0 && <Said key={group} label={t(`studio.registry.column.${group}`)} name={group}>{facts[group].map((one) => t(`studio.registry.${group}.${one}`)).join(', ')}</Said>)}
            {facts?.language && <Said label={t('studio.registry.column.language')} name="language">{languageWords(t, facts.language)}</Said>}
            {madeAt && <Said label={t('studio.registry.column.made')} name="made">{formatDate(madeAt)}</Said>}
            {changedAt && changedAt !== madeAt && <Said label={t('studio.registry.column.changed')} name="changed">{formatDate(changedAt)}</Said>}
          </dl>
        </>
      )}
    </Section>
  )
}

function Places({ page: { item, places, hasQuestion }, now }: { page: StudioAgentPage; now: number }) {
  const { t } = useTranslation()
  const { release } = item.agent
  return (
    <Section title={t('studio.registry.page.places')} name="places">
      {places.length === 0 && <p className="text-label-sm">{release ? t('studio.registry.page.notActive', { version: release.version }) : t('studio.registry.notReleased')}</p>}
      {places.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border" data-agent-places={places.length}>
          {places.map((place) => {
            const { runtime, area, isTest, version, isSilent, sign, heardAt, use, lastUsedAt } = place
            const state = isSilent ? 'not_heard' as const : !sign ? isTest ? 'tried' as const : 'works' as const : sign.answers ? 'answers' as const : 'no_answer' as const
            return (
              <li key={`${runtime.id} ${area}`} className="grid min-w-0 gap-x-4 gap-y-1 py-3 text-label-sm sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)]" data-agent-place={`${runtime.name}/${area}`}>
                <span dir="auto" className="min-w-0 wrap-anywhere"><span className="font-medium">{t(isTest ? 'studio.registry.placeForTests' : 'studio.registry.place', { runtime: written(runtime.name), area, version })}</span></span>
                <StateMark item={{ kind: 'own', state, sign, heardAt }} now={now} />
                <span className="flex min-w-0 flex-col tabular-nums">
                  {use ? <><span>{t('studio.registry.page.runsHere', { count: use.runs, number: formatNumber(use.runs), days: L.days })}</span><span className="text-secondary">{usedWords(t, lastUsedAt, now)}</span></> : <span className="text-secondary">{t('studio.registry.noNumbers')}</span>}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {/* A release at work can have the question that the newest version no longer has */}
      {!item.agent.isBroken && <p className="text-label-sm text-secondary" data-has-question={hasQuestion}>{t(hasQuestion || places.some(({ sign }) => sign) ? 'studio.registry.page.question' : 'studio.registry.page.noQuestion')}</p>}
    </Section>
  )
}

const DAY_MS = 86_400_000
/** One bar for each of the last 30 days, also for those on which it did nothing. Those that failed stand on those that did not. */
export function daysOf(days: StudioAgentPage['days'], now: number): { day: string; done: number; failed: number }[] {
  const known = new Map(days.map((one) => [one.day, one]))
  return Array.from({ length: L.days }, (_, back) => {
    const day = new Date(now - (L.days - 1 - back) * DAY_MS).toISOString().slice(0, 10)
    const { runs, failed } = known.get(day) ?? { runs: 0, failed: 0 }
    return { day, done: Math.max(0, runs - failed), failed }
  })
}

function Work({ page: { item, days }, now }: { page: StudioAgentPage; now: number }) {
  const { t } = useTranslation()
  const { use, lastUsedAt, isUnused } = item
  const spec = useMemo((): ChartSpec => {
    const all = daysOf(days, now)
    return {
      kind: 'stacked-bar', title: t('studio.registry.page.chart'), labels: all.map(({ day }) => formatDay(day)),
      series: [{ name: t('studio.registry.page.done'), values: all.map(({ done }) => done) }, { name: t('studio.registry.page.failed'), values: all.map(({ failed }) => failed) }],
    }
  }, [t, days, now])
  if (!use) return <Section title={t('studio.registry.page.work', { days: L.days })} name="work"><p className="text-label-sm">{t('studio.registry.page.noWork')}</p></Section>
  const figure = (name: string, label: string, value: string) => <div className="min-w-0" data-agent-figure={name}><dt className="text-label-sm text-secondary">{label}</dt><dd className="text-title font-semibold tabular-nums wrap-anywhere">{value}</dd></div>
  return (
    <Section title={t('studio.registry.page.work', { days: L.days })} name="work">
      <dl className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4">
        {figure('runs', t('studio.registry.page.runs'), formatNumber(use.runs))}
        {figure('failed', t('studio.registry.page.failedShare'), t('studio.registry.page.share', { share: shareWords(use.failed, use.runs) }))}
        {figure('cost', t('studio.registry.page.cost'), dollars(use.costUsd))}
        {figure('perRun', t('studio.registry.page.perRun'), use.runs === 0 ? '–' : dollars(Number(use.costUsd) / use.runs))}
      </dl>
      <p className={`text-label-sm ${isUnused ? 'font-medium text-info' : 'text-secondary'}`} data-agent-unused={isUnused || undefined}>{isUnused ? t('studio.registry.page.unused', { days: L.unusedDays }) : usedWords(t, lastUsedAt, now)}</p>
      {use.runs > 0 && <Suspense fallback={<LoadingRows label={t('studio.registry.page.chart')} />}><Chart spec={spec} /></Suspense>}
      <p className="text-label-sm text-secondary">{t('studio.registry.page.withoutTests')}</p>
    </Section>
  )
}

function UsedBy({ page: { item: { agent }, usedBy }, orgSlug }: { page: StudioAgentPage; orgSlug: string }) {
  const { t } = useTranslation()
  return (
    <Section title={t('studio.registry.page.usedBy')} name="used-by">
      {usedBy.length === 0 ? <p className="text-label-sm">{t('studio.registry.page.usedByNobody')}</p> : (
        <ul role="list" className="flex max-h-80 min-w-0 flex-col gap-1 overflow-y-auto" data-used-by={usedBy.length}>
          {usedBy.map(({ kind, id, title }) => {
            const Icon = kind === 'workflow' ? Workflow : Bot
            return (
              <li key={`${kind} ${id}`} className="flex min-w-0 items-center gap-1.5 text-label-sm">
                <Icon aria-hidden="true" className="size-4 shrink-0 text-accent" /><span className="sr-only">{t(kind === 'workflow' ? 'studio.registry.page.workflow' : 'studio.registry.page.agent')}</span>
                <ShellLink href={kind === 'workflow' ? studioProjectPath(orgSlug, agent.project.id, 'picture', { workflow: id }) : studioAgentPath(orgSlug, agent.project.id, id)} dir="auto" className={`${LINK} inline-flex min-h-6 min-w-0 items-center wrap-anywhere`}>{written(title ?? id)}</ShellLink>
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}

function Tests({ page: { item: { agent }, tests }, orgSlug }: { page: StudioAgentPage; orgSlug: string }) {
  const { t } = useTranslation()
  return (
    <Section title={t('studio.registry.page.tests')} name="tests">
      {!tests ? <p className="text-label-sm">{t('studio.registry.page.noTests')}</p> : (
        <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-agent-tests={tests.result}>
          <p className={`font-medium ${tests.result === 'failed' ? 'text-destructive' : 'text-[color:var(--success-text)]'}`}>{t(tests.result === 'passed' ? 'studio.registry.page.testsPassed' : tests.result === 'failed' ? 'studio.registry.page.testsFailed' : 'studio.registry.page.testsExcused')}</p>
          <p>{t('studio.registry.page.testsCount', { count: tests.cases, number: formatNumber(tests.cases), passed: formatNumber(tests.passed), time: formatDateTime(tests.at) })}</p>
          {!tests.isNewest && <p className="text-secondary">{tests.projectVersion === null ? t('studio.registry.page.testsOld') : t('studio.registry.page.testsOf', { version: formatNumber(tests.projectVersion), newest: formatNumber(agent.project.version) })}</p>}
        </div>
      )}
      <ShellLink href={studioProjectPath(orgSlug, agent.project.id, 'tests')} className={`${LINK} self-start`}>{t('studio.registry.page.toTests')}</ShellLink>
    </Section>
  )
}

function Versions({ page: { item: { agent }, versions }, orgSlug }: { page: StudioAgentPage; orgSlug: string }) {
  const { t } = useTranslation()
  return (
    <Section title={t('studio.registry.page.versions')} name="versions">
      {versions.length === 0 ? <p className="text-label-sm">{t('studio.registry.page.noVersions')}</p> : (
        <ul role="list" className="flex max-h-96 min-w-0 flex-col divide-y divide-border overflow-y-auto" data-agent-versions={versions.length}>
          {versions.map(({ version, at, forTests, isTakenBack, isChanged }, nth) => (
            <li key={version} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2 text-label-sm" data-agent-version={version}>
              <span className="font-medium tabular-nums">{version}</span><span className="text-secondary">{formatDate(at)}</span>
              {forTests && <span className={MARK}>{t('studio.releases.onlyForTests')}</span>}
              {isTakenBack && <span className={`${MARK} border-destructive/40 text-destructive`}>{t('studio.releases.state.takenBack')}</span>}
              <span className="text-secondary">{t(nth === versions.length - 1 && versions.length < L.versions ? 'studio.registry.page.first' : isChanged ? 'studio.registry.page.changed' : 'studio.registry.page.same')}</span>
            </li>
          ))}
        </ul>
      )}
      {versions.length === L.versions && <p className="text-label-sm text-secondary">{t('studio.registry.page.lastVersions', { number: formatNumber(L.versions) })}</p>}
      <ShellLink href={studioProjectPath(orgSlug, agent.project.id, 'releases')} className={`${LINK} self-start`}>{t('studio.registry.page.toReleases')}</ShellLink>
    </Section>
  )
}

export function OpenAgent({ client, projectId, agent }: { client: StudioClient; projectId: string; agent: string }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const read = useCallback(async (signal: AbortSignal) => ({ page: await client.call('studio.registry.agent', { params: { orgId: org.orgId, projectId, agent } }, { signal }), at: serverNow() }), [client, org.orgId, projectId, agent])
  const answer = useRead(read)
  const { reading, again } = answer
  const { value, error } = useKeptAnswer(answer)
  useEntryTitle(value && nameOfItem(value.page.item), t('studio.registry.page.title'))
  usePeriodicRefresh(() => { if (!reading) again() }, REFRESH_MS)
  const off = useWhileOn(error, org.orgId)
  if (off) return off
  const mayEdit = memberAllows(org, 'studio.package.edit')
  const page = value?.page
  const { item } = page ?? {}
  return (
    <div className={STUDIO_PAGE} data-studio-agent={agent} data-ready={page ? '' : undefined}>
      <Header
        heading={heading} title={item ? nameOfItem(item) : t('studio.registry.page.title')} orgSlug={org.slug}
        marks={item && <>
          <StateMark item={item} now={value!.at} />
          <span className="min-w-0 text-secondary wrap-anywhere">{t('studio.agents.ofProject')} <ShellLink href={studioProjectPath(org.slug, projectId)} dir="auto" className={`${LINK} inline-flex min-h-6 items-center`} data-agent-project={projectId}>{written(item.agent.project.title)}</ShellLink></span>
        </>}
      >
        {item && <div className="flex min-w-0 flex-wrap items-center gap-2">
          {item.agent.inNewest && !item.agent.isBroken && <UseItLink projectId={projectId} kind="agent" id={agent} className={`${SECONDARY_BUTTON_CLASS} gap-1.5`} />}
          <ShellLink href={pathOfAgent(org.slug, item.agent, mayEdit && !item.onlyLooks)} className="inline-flex min-h-10 items-center justify-center rounded-lg border border-border bg-background px-4 py-1.5 text-label font-semibold hover:bg-fill-hover" data-open-agent="">{t(!item.agent.inNewest ? 'studio.registry.page.toVersions' : mayEdit && !item.onlyLooks && !item.agent.isBroken ? 'studio.registry.page.toForm' : 'studio.registry.page.toFile')}</ShellLink>
        </div>}
      </Header>
      {error !== null && <Problem isPage={!page} error={error} reading={reading} onRetry={again} />}
      {!page && error === null && <LoadingRows label={t('studio.registry.page.loading')} />}
      {page && item && (
        <>
          {!item.agent.inNewest && <p className="text-label-sm" data-agent-gone="">{t('studio.agents.gone', { number: formatNumber(item.agent.project.version) })}</p>}
          <div className="grid min-w-0 items-start gap-4 sm:gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
              <MayDo agent={item.agent} item={item} knows={page.knows} orgSlug={org.slug} />
              <AgentNotes client={client} orgId={org.orgId} item={item} title={t('studio.registry.notes.title')} onChanged={again} />
              <Places page={page} now={value!.at} />
              <Work page={page} now={value!.at} />
            </div>
            <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
              <Noted client={client} orgId={org.orgId} item={item} mayEdit={mayEdit} by={page.notedBy} at={page.notedAt} onChanged={again} />
              <UsedBy page={page} orgSlug={org.slug} />
              <Tests page={page} orgSlug={org.slug} />
              <Versions page={page} orgSlug={org.slug} />
            </div>
          </div>
        </>
      )}
    </div>
  )
}

export default function AgentPage({ projectId, agent, client = platform }: { projectId: string; agent: string; client?: StudioClient }) {
  return <OpenAgent key={`${useCurrentOrg().orgId} ${projectId} ${agent}`} client={client} projectId={projectId} agent={agent} />
}
