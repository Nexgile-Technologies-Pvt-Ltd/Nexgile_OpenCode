/**
 * Every agent of every project, `/o/:orgSlug/studio/agents` (#1770, docs/agents/agents-list.md): "do we have one for invoices already?" What it
 * is for, what it may do, and where it works. The words and the filters stand in the address. With `studio.gaps.lib` on it is `register/RegistryPage.tsx` (LIB-1).
 */
import { Suspense, useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Bot, Eye, FileWarning, Gavel, MessageSquareText, Search, Zap, type LucideIcon } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, STUDIO_AGENT_DOES, STUDIO_AGENT_STAGES, STUDIO_AGENTS_LIMITS as L, type StudioAgentDoes, type StudioAgentItem, type StudioAgentStage } from '@nexgile/platform-client'
import { lazyCode } from '@nexgile/ui/lazy-part'
import { LookFor } from '@nexgile/ui/look-for'
import { formatDate, formatNumber } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { apart } from '../../shell/display'
import { LoadingRows } from '../../shell/LoadingState'
import { useFlagOffByDefault } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { useTypedSearch } from '../../shell/use-typed-search'
import { MoreButton, Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { FILTER_FIELD, STUDIO_PAGE } from '../layout'
import { studioPath, studioProjectPath, studioStorePath } from '../paths'
import { useWhileOn } from '../while-on'
import type { RegistryClient } from './register/RegistryPage'
import { useAgents, type Agents } from './use-agents'
import { isFiltered, keyOf, pathOfAgent, wantedOf, wantedPath, type Wanted } from './wanted'

const RegistryPage = lazyCode(() => import('./register/RegistryPage'))

const DOES: Readonly<Record<StudioAgentDoes, { label: string; icon: LucideIcon }>> = {
  acts: { label: 'studio.agents.does.acts', icon: Zap },
  looks: { label: 'studio.agents.does.looks', icon: Eye },
  answers: { label: 'studio.agents.does.answers', icon: MessageSquareText },
}
const STAGES: Readonly<Record<StudioAgentStage, { label: string; dot: string }>> = {
  works: { label: 'studio.agents.stage.works', dot: 'bg-success' },
  tried: { label: 'studio.agents.stage.tried', dot: 'bg-[color:var(--info-solid)]' },
  released: { label: 'studio.agents.stage.released', dot: 'bg-accent-solid' },
  draft: { label: 'studio.agents.stage.draft', dot: 'border-[1.5px] border-current' },
}
const TOOL_ICONS: Readonly<Record<StudioAgentItem['tools'][number]['kind'], { icon: LucideIcon; label: string }>> = {
  read: { icon: Eye, label: 'studio.agents.tool.read' }, action: { icon: Zap, label: 'studio.agents.tool.action' }, rule: { icon: Gavel, label: 'studio.agents.tool.rule' },
}
/** Tools and places that a row shows. The rest is counted. */
const MOST = 6
const MARK = 'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-sunken px-2.5 py-0.5 text-label-sm font-medium'
const CHOICE = 'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent'

const Said = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-w-0 gap-1.5"><dt className="shrink-0 font-medium">{label}</dt><dd className="min-w-0 text-secondary wrap-anywhere">{children}</dd></div>
)

function Row({ agent, orgSlug, mayEdit }: { agent: StudioAgentItem; orgSlug: string; mayEdit: boolean }) {
  const { t } = useTranslation()
  const { project, title, description, does, stage, tools, helpers, model, release, places, isBroken, inNewest } = agent
  const Does = DOES[does].icon
  const more = (all: number) => all > MOST && <span>{t('studio.agents.more', { count: all - MOST, number: formatNumber(all - MOST) })}</span>
  return (
    <li className="group relative flex min-w-0 flex-col gap-2 px-3 py-4 first:rounded-t-xl last:rounded-b-xl focus-within:bg-accent-tint hover:bg-sunken sm:px-5" data-agent-row={agent.id} data-agent-stage={stage}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-64 space-y-1">
          {/* The whole row is the link, and its name is the title alone */}
          <h2 className="text-label-lg font-semibold wrap-anywhere"><ShellLink href={pathOfAgent(orgSlug, agent, mayEdit)} dir="auto" className="after:absolute after:inset-0 group-hover:text-accent">{written(title ?? agent.id)}</ShellLink></h2>
          <p className="text-label-sm text-secondary wrap-anywhere">
            {t('studio.agents.ofProject')} <ShellLink href={studioProjectPath(orgSlug, project.id)} dir="auto" className="relative inline-flex min-h-6 items-center font-medium text-accent hover:text-foreground" data-agent-project={project.id}>{written(project.title)}</ShellLink>
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {!isBroken && <span className={MARK}><Does aria-hidden="true" className="size-4 shrink-0 text-accent" />{t(DOES[does].label)}</span>}
          <span className={MARK}><span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${STAGES[stage].dot}`} />{t(STAGES[stage].label)}</span>
        </div>
      </div>
      {isBroken && <p className="flex min-w-0 items-start gap-2 text-label-sm text-destructive"><FileWarning aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{t('studio.agents.broken')}</p>}
      {!inNewest && <p className="text-label-sm" data-agent-gone="">{t('studio.agents.gone', { number: formatNumber(project.version) })}</p>}
      {description && <p dir="auto" className="line-clamp-3 max-w-4xl text-label-sm wrap-anywhere">{written(description)}</p>}
      <dl className="flex min-w-0 flex-col gap-1 text-label-sm">
        {tools.length > 0 && (
          <Said label={t('studio.agents.tools')}>
            <ul role="list" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              {tools.slice(0, MOST).map(({ kind, id }) => {
                const { icon: Icon, label } = TOOL_ICONS[kind]
                return <li key={`${kind}:${id}`} className="inline-flex min-w-0 items-center gap-1"><Icon aria-hidden="true" className="size-3.5 shrink-0 text-accent" /><span className="sr-only">{t(label)} </span><span className="min-w-0 wrap-anywhere">{id}</span></li>
              })}
              {tools.length > MOST && <li>{more(tools.length)}</li>}
            </ul>
          </Said>
        )}
        {helpers.length > 0 && <Said label={t('studio.agents.helpers')}>{helpers.slice(0, MOST).map(apart).join(', ')} {more(helpers.length)}</Said>}
        {model && <Said label={t('studio.agents.model')}>{model}</Said>}
        {release && <Said label={t('studio.agents.release')}>{t('studio.agents.releaseAt', { version: release.version, date: formatDate(release.at) })}</Said>}
        {places.length > 0 && (
          <Said label={t('studio.agents.places')}>
            <ul role="list" className="flex min-w-0 flex-col gap-0.5" data-agent-places={places.length}>
              {places.slice(0, MOST).map(({ runtime, area, isTest, version }) => (
                <li key={`${runtime.id} ${area}`} dir="auto" className="wrap-anywhere">{t(isTest ? 'studio.agents.placeForTests' : 'studio.agents.place', { runtime: written(runtime.name), area, version })}</li>
              ))}
              {places.length > MOST && <li>{more(places.length)}</li>}
            </ul>
          </Said>
        )}
      </dl>
    </li>
  )
}

function Choices<K extends string>({ label, name, keys, words, now, counts, onChoose }: { label: string; name: string; keys: readonly K[]; words: Readonly<Record<K, { label: string }>>; now: K | null; counts: Readonly<Partial<Record<K, number>>> | undefined; onChoose(next: K | null): void }) {
  const { t } = useTranslation()
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-wrap items-center gap-2" data-agent-choices={name}>
      <span aria-hidden="true" className="text-label-sm font-medium">{label}</span>
      {[null, ...keys].map((key) => (
        <button key={key ?? 'all'} type="button" aria-pressed={now === key} onClick={() => onChoose(key)} className={`${CHOICE} ${now === key ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-raised'}`} data-choice={key ?? 'all'}>
          {key === null ? t('studio.agents.all') : counts ? t('studio.agents.choice', { label: t(words[key].label), number: formatNumber(counts[key] ?? 0) }) : t(words[key].label)}
        </button>
      ))}
    </div>
  )
}

export interface AgentsViewProps {
  list: Agents
  wanted: Wanted
  onWanted(next: Partial<Wanted>): void
  orgSlug: string
  mayEdit: boolean
}

export function AgentsView({ list: { said, items: agents, error, reading, readingMore, again, more }, wanted, onWanted, orgSlug, mayEdit }: AgentsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.agents.title')
  const [words, setWords] = useTypedSearch(wanted.search, (search) => onWanted({ search }))
  const isNone = said !== null && said.all === 0 && said.waiting === 0
  return (
    <div className={STUDIO_PAGE} data-studio-agents="" data-ready={said && !reading ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioPath(orgSlug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.project.back')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.agents.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.agents.intro')}</p>
        </div>
      </header>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!said && error === null && <LoadingRows label={t('studio.agents.loading')} />}
      {isNone && (
        <section className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-raised px-4 py-10 text-center shadow-lift-1" data-agents-none="">
          <span className="grid size-12 place-items-center rounded-2xl border border-accent/15 bg-accent-tint text-accent"><Bot aria-hidden="true" className="size-6" strokeWidth={1.75} /></span>
          <h2 className="text-label-lg font-semibold">{t('studio.agents.noneTitle')}</h2>
          <p className="max-w-md text-label text-secondary">{t('studio.agents.noneText')} <ShellLink href={studioStorePath(orgSlug)} className="font-medium text-accent hover:text-foreground">{t('studio.home.toStore')}</ShellLink></p>
        </section>
      )}
      {said && !isNone && (
        <>
          <div role="search" aria-label={t('studio.agents.find')} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-sunken p-3 sm:p-4">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              <label htmlFor={id} className="text-label-sm font-medium">{t('studio.agents.words')}</label>
              <div className="relative flex min-w-0 flex-1 basis-48 items-center">
                <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 size-4 text-secondary" />
                <LookFor id={id} dir="auto" maxLength={L.search} value={words} onLook={setWords} className={`${FILTER_FIELD} h-9 w-full ps-8 text-label-sm`} data-find-agent="" />
              </div>
              <p role="status" className="text-label-sm text-secondary" data-found={reading ? undefined : said.total}>
                {said.waiting > 0 ? t('studio.agents.waiting', { count: said.waiting, number: formatNumber(said.waiting) })
                  : isFiltered(wanted) ? t('studio.agents.found', { count: said.total, number: formatNumber(said.total), all: formatNumber(said.all) })
                    : t('studio.agents.count', { count: said.all, number: formatNumber(said.all) })}
              </p>
            </div>
            <Choices label={t('studio.agents.does.label')} name="does" keys={STUDIO_AGENT_DOES} words={DOES} now={wanted.does} counts={said.counts.does} onChoose={(does) => onWanted({ does })} />
            <Choices label={t('studio.agents.stage.label')} name="stage" keys={STUDIO_AGENT_STAGES} words={STAGES} now={wanted.stage} counts={said.counts.stage} onChoose={(stage) => onWanted({ stage })} />
          </div>
          {said.isCut && <p className="text-label-sm" data-agents-cut="">{t('studio.agents.cut', { number: formatNumber(L.looked) })}</p>}
          {agents.length === 0 && !reading && <p className="text-label" data-found-none="">{t('studio.agents.foundNone')}</p>}
          {agents.length > 0 && (
            <ul role="list" aria-label={t('studio.agents.title')} className="flex min-w-0 flex-col divide-y divide-border rounded-xl border border-border bg-raised shadow-lift-1" data-agents={agents.length}>
              {agents.map((agent) => <Row key={keyOf(agent)} agent={agent} orgSlug={orgSlug} mayEdit={mayEdit} />)}
            </ul>
          )}
          {said.next !== null && !reading && <MoreButton reading={readingMore} onMore={more} className="self-center" data-agents-more="">{t('studio.agents.showMore')}</MoreButton>}
        </>
      )}
    </div>
  )
}

function OpenAgents({ client }: { client: StudioClient }) {
  const org = useCurrentOrg()
  const wanted = wantedOf(useShellSearch())
  const list = useAgents(client, org.orgId, wanted)
  const off = useWhileOn(list.error, org.orgId)
  if (off) return off
  return <AgentsView list={list} wanted={wanted} onWanted={(next) => navigateShell(wantedPath(org.slug, { ...wanted, ...next }), { replace: true })} orgSlug={org.slug} mayEdit={memberAllows(org, 'studio.package.edit')} />
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function AgentsPage({ client = platform }: { client?: RegistryClient }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const state = useFlagOffByDefault('studio.gaps.lib', orgId)
  if (state === 'off') return <OpenAgents key={orgId} client={client} />
  const loading = <LoadingRows className="p-4 sm:p-8" label={t('studio.agents.loading')} />
  return state === 'wait' ? loading : <Suspense fallback={loading}><RegistryPage client={client} /></Suspense>
}
