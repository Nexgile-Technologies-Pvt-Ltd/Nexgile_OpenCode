/**
 * The tab Drafts of the company map: what comes into the map as drafts. The agent writes them out of the sources (DRF-1): a piece of work that goes on stands on top, `new` begins one, and
 * `run/…` is one of them. Or they come from a model that the company has in another program (DRF-4), behind `model`, from files of this map (USE-9), behind `files`, or from a person.
 */
import { ArrowLeft, Bot, FileInput, PenLine } from 'lucide-react'
import { lazy, useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows, type CompanyModel } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { NotRead } from '../../cloud/data/parts'
import { formatDate, formatList, formatNumber } from '../../format'
import { Notice, PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { settingsPath } from '../../settings/registry'
import { LoadingRows } from '../../shell/LoadingState'
import NotFoundPage from '../../shell/NotFoundPage'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, ICON_TILE, SECTION_TITLE } from '../../studio/layout'
import { MapWords } from '../../studio/ontology/map-text'
import { LINK, Problem } from '../../studio/ontology/parts'
import { useNameInTitle } from '../../studio/project/title'
import { FilesCard } from '../files/FilesCard'
import { HomeCard } from '../files/HomeCard'
import { mapPath } from '../paths'
import type { MapTabProps } from '../tabs'
import { COMPANY_WORDS } from '../words'
import { RunView } from './agent/RunView'
import { Runs } from './agent/Runs'
import { StartForm } from './agent/StartForm'
import { draftProblem } from './agent/problem'
import { isActive, titleWords } from './agent/run-words'
import { type RunsState, useRun, useRuns } from './agent/use-runs'
import { wantAnother } from './another'
import { countWords, FORMATS, formatWord } from './model-words'
import { useSayCounts } from '../say-counts'

const DRAFTS = 'drafts'
const MODEL = 'model'
const FILES = 'files'
/** Of their own: the one packs a folder here, the other compares two entries word for word and brings a quarter of the code of Studio for it. The tab itself has no use for either. */
const FilesIn = lazy(() => import('../files/FilesIn'))
const BringModel = lazy(() => import('./BringModel'))
const NEW = 'new'
const RUN = /^run\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/
const PAGE = 'mx-auto flex w-full min-w-0 flex-col gap-5 p-4 text-label sm:p-6'
/** A form and short texts are read in a narrow column, a draft with its two columns in a wide one. */
const [NARROW, WIDE] = [`${PAGE} max-w-5xl`, `${PAGE} max-w-[90rem]`]
/** One that somebody began just now: its name gets the focus when it is there. */
let begun: string | null = null

export default function DraftsPage({ rest }: MapTabProps) {
  const { slug } = useCurrentOrg()
  const search = useShellSearch()
  const run = RUN.exec(rest)?.[1]
  if (rest === MODEL) return <BringModel again={new URLSearchParams(search).get('again')?.slice(0, 200) || null} backHref={mapPath(slug, DRAFTS)} />
  if (rest === FILES) return <MapWords.Provider value={COMPANY_WORDS}><FilesIn /></MapWords.Provider>
  return <MapWords.Provider value={COMPANY_WORDS}>{run !== undefined ? <RunPage key={run} runId={run} /> : rest === '' ? <Start /> : rest === NEW ? <NewDraft /> : <NotFoundPage />}</MapWords.Provider>
}

const Back = ({ slug }: { slug: string }) => {
  const { t } = useTranslation()
  return <p><ShellLink href={mapPath(slug, DRAFTS)} className={`${LINK} inline-flex min-h-7 items-center gap-1.5 text-label-sm pointer-coarse:min-h-11`} data-to-drafts=""><ArrowLeft aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />{t('companyMap.tabs.drafts')}</ShellLink></p>
}

/** One piece of work of the agent. */
function RunPage({ runId }: { runId: string }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const run = useRunOf(runId)
  useNameInTitle(run.value ? titleWords(t, run.value) : undefined)
  const [isFirst] = useState(begun === runId)
  useEffect(() => { if (begun === runId) begun = null }, [runId])
  return <div className={WIDE} data-map-drafts="run"><Back slug={slug} /><OneRun run={run} isFirst={isFirst} /></div>
}
function useRunOf(runId: string) {
  const { orgId } = useCurrentOrg()
  const run = useRun(platform, orgId, runId)
  useSayCounts(`${runId} ${run.value?.drafts} ${run.value?.openDrafts}`)
  return run
}
function OneRun({ run, isFirst = false }: { run: ReturnType<typeof useRunOf>; isFirst?: boolean }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  if (run.value === null) return run.error === null ? <LoadingRows label={t('companyMap.loading')} /> : <NotRead error={run.error} reading={run.reading} onRetry={run.again} describe={draftProblem} />
  return <RunView run={run.value} state={run} org={org} isFirst={isFirst} />
}

function NewDraft() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const heading = useRef<HTMLHeadingElement>(null)
  const runs = useRuns(platform, orgId)
  useSayCounts()
  useNameInTitle(t('companyMap.agent.start.title'))
  useEffect(() => heading.current?.focus(), [])
  return (
    <div className={NARROW} data-map-drafts="new">
      <Back slug={slug} />
      <header className="flex min-w-0 flex-col gap-1">
        <h2 ref={heading} tabIndex={-1} className={SECTION_TITLE}>{t('companyMap.agent.start.title')}</h2>
        <p className="max-w-3xl text-secondary">{t('companyMap.agent.start.about')}</p>
      </header>
      {runs.value === null
        ? runs.error === null ? <LoadingRows label={t('companyMap.loading')} /> : <NotRead error={runs.error} reading={runs.reading} onRetry={runs.again} describe={draftProblem} />
        : runs.value.start === null ? <Notice tone="info"><p data-may-not-draft="">{t('companyMap.agent.start.notAllowed')}</p></Notice>
        : <StartForm client={platform} orgId={orgId} choices={runs.value.start} runs={runs.runs} sourcesHref={mapPath(slug, 'sources')} modelHref={memberAllows(org, 'org.update') ? settingsPath(slug, 'ai') : null} papersHref={memberAllows(org, 'knowledge.connect') ? settingsPath(slug, 'knowledge') : null} onStarted={({ id }, leadOn) => { begun = id; leadOn(mapPath(slug, `${DRAFTS}/run/${id}`)) }} onRefused={runs.again} />}
    </div>
  )
}

function Start() {
  const { t } = useTranslation()
  const id = useId()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const mayWrite = memberAllows(org, 'company_map.write')
  const runs = useRuns(platform, orgId)
  // one that ends while somebody looks stays where it is, with what it found
  const [watched, setWatched] = useState<string | null>(null)
  const working = runs.runs.find(isActive)?.id ?? null
  useEffect(() => { if (working !== null) setWatched(working) }, [working])
  const active = working ?? watched
  return (
    <div className={active ? WIDE : NARROW} data-map-drafts="">
      {active ? <ActiveRun key={active} runId={active} /> : <NoRun runs={runs} />}
      <Runs state={runs} slug={slug} orgId={orgId} except={active} />
      <section aria-labelledby={id} className={CARD}>
        <div className="flex min-w-0 items-start gap-4 max-sm:flex-col">
          <span className={ICON_TILE}><FileInput aria-hidden="true" className="size-5" /></span>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <h2 id={id} className={SECTION_TITLE}>{t('companyMap.model.title')}</h2>
            <p className="max-w-2xl text-secondary">{t('companyMap.model.about')}</p>
            <p className="text-label-sm text-secondary">{FORMATS.map((format) => formatWord(t, format)).join(' · ')}</p>
            {mayWrite
              ? <div><ShellLink href={mapPath(slug, `${DRAFTS}/${MODEL}`)} onClick={wantAnother} className={SECONDARY_BUTTON_CLASS} data-model-open="">{t('companyMap.model.open')}</ShellLink></div>
              : <Notice tone="info">{t('companyMap.model.notAllowed')}</Notice>}
          </div>
        </div>
      </section>
      {mayWrite && <CameIn orgId={orgId} slug={slug} />}
      <FilesCard client={platform} orgId={orgId} inHref={mayWrite ? mapPath(slug, `${DRAFTS}/${FILES}`) : null} />
      {mayWrite && <HomeCard client={platform} org={{ orgId, slug }} />}
      {mayWrite && (
        <section aria-labelledby={`${id}-hand`} className={CARD}>
          <div className="flex min-w-0 items-start gap-4 max-sm:flex-col">
            <span className={ICON_TILE}><PenLine aria-hidden="true" className="size-5" /></span>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <h2 id={`${id}-hand`} className={SECTION_TITLE}>{t('companyMap.byHand.title')}</h2>
              <p className="max-w-2xl text-secondary">{t('companyMap.byHand.about')}</p>
              <p><ShellLink href={mapPath(slug, 'entries', 'page=new')} className={`${LINK} inline-flex min-h-7 items-center pointer-coarse:min-h-11`}>{t('companyMap.byHand.open')}</ShellLink></p>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}
/** The one that goes on now is what people come here for. */
const ActiveRun = ({ runId }: { runId: string }) => <OneRun run={useRunOf(runId)} />

function NoRun({ runs }: { runs: RunsState }) {
  const { t } = useTranslation()
  const id = useId()
  const { slug } = useCurrentOrg()
  useSayCounts()
  return (
    <section aria-labelledby={id} className={CARD} data-let-draft="">
      <div className="flex min-w-0 items-start gap-4 max-sm:flex-col">
        <span className={ICON_TILE}><Bot aria-hidden="true" className="size-5" /></span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h2 id={id} className={SECTION_TITLE}>{t('companyMap.agent.start.title')}</h2>
          <p className="max-w-2xl text-secondary">{t('companyMap.agent.start.about')}</p>
          {runs.value === null ? (runs.error === null ? <LoadingRows label={t('companyMap.loading')} /> : <NotRead error={runs.error} reading={runs.reading} onRetry={runs.again} describe={draftProblem} />)
            : runs.value.start === null ? <Notice tone="info"><p data-may-not-draft="">{t('companyMap.agent.start.notAllowed')}</p></Notice>
            : <div><ShellLink href={mapPath(slug, `${DRAFTS}/${NEW}`)} className={PRIMARY_BUTTON_CLASS} data-new-draft="">{t('companyMap.agent.start.do')}</ShellLink></div>}
        </div>
      </div>
    </section>
  )
}

/** The models that came in, each with the way to a newer file. */
function CameIn({ orgId, slug }: { orgId: string; slug: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [read, setRead] = useState<{ models: CompanyModel[] } | { error: unknown } | null>(null)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    const stop = new AbortController()
    platform.call('companyMapModels.list', { params: { orgId } }, { signal: stop.signal }).then(({ models }) => { if (!stop.signal.aborted) setRead({ models }) }, (error: unknown) => { if (!stop.signal.aborted) setRead({ error }) })
    return () => stop.abort()
  }, [orgId, turn])
  const again = useCallback(() => { setRead(null); setTurn((now) => now + 1) }, [])
  if (read === null) return <LoadingRows label={t('companyMap.loading')} />
  if ('error' in read) return <Problem error={read.error} onRetry={again} />
  if (read.models.length === 0) return null
  return (
    <section aria-labelledby={id} className={CARD} data-models={read.models.length}>
      <h2 id={id} className={SECTION_TITLE}>{t('companyMap.model.before.title')}</h2>
      <ul role="list" className="flex min-w-0 flex-col">
        {read.models.map((model) => (
          <li key={model.name} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border py-2.5 first:border-t-0" data-model={model.name}>
            <div className="min-w-0 flex-[1_1_16rem]">
              <p className="font-medium wrap-anywhere"><bdi>{written(model.name)}</bdi></p>
              <p className="text-label-sm text-secondary wrap-anywhere">{[formatWord(t, model.format), countWords(t, 'numbers', model.numbers.taken), ...(model.numbers.left > 0 ? [t('companyMap.model.before.left', { count: model.numbers.left, number: formatNumber(model.numbers.left) })] : []), whereFrom(t, model), model.takenBy?.name ? t('companyMap.model.before.by', { name: model.takenBy.name, date: formatDate(model.takenAt) }) : formatDate(model.takenAt)].join(' · ')}</p>
            </div>
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <ShellLink href={mapPath(slug, 'entries', new URLSearchParams({ source: `code ${model.name}` }).toString())} className={`${LINK} inline-flex min-h-7 items-center text-label-sm pointer-coarse:min-h-11`}>{t('companyMap.model.before.entries')}<span className="sr-only">: {written(model.name)}</span></ShellLink>
              <ShellLink href={mapPath(slug, `${DRAFTS}/${MODEL}`, new URLSearchParams({ again: model.name }).toString())} className={`${LINK} inline-flex min-h-7 items-center text-label-sm pointer-coarse:min-h-11`} data-model-newer="">{t('companyMap.model.before.newer')}<span className="sr-only">: {written(model.name)}</span></ShellLink>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function whereFrom(t: ReturnType<typeof useTranslation>['t'], { from }: CompanyModel): string {
  if (from.kind === 'files') return t('companyMap.model.before.files')
  return from.repository === null ? t('companyMap.model.before.hidden') : written([from.repository.name, from.repository.path].filter(Boolean).join('/'))
}
