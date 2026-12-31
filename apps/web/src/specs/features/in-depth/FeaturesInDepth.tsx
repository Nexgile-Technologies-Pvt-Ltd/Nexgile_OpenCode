/**
 * EAS-1 (`specs.full_depth`): the page of the features as a list that says what there is and what is open. A line for each feature: its letters, its
 * name, what it is about, how many requirements and criteria, how far the work is, the flags, and how complete it is; a feature with others below it
 * stands for all of them. Everything else is under **Details** of a feature (`FeatureDetails`, the side sheet), or in the list for whoever ticks it
 * under **Show**. The other tools of the project are in All tools; what the person used in the last month stands above the list.
 *
 * The tree with its keys and moves is that of `FeatureTree`. The numbers come with a request of their own (`specs.features.numbers`): while they
 * load, or when they cannot be read, the list is there without them. View, words and filters are in the address, and so are the details that are open.
 */
import { useCallback, useDeferredValue, useId, useMemo, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Columns3, Layers3, ListFilter, Plus } from 'lucide-react'
import { SPEC_FEATURE_LIMITS, type FeaturesNumbers, type FeatureTreeNode, type SpecProjectDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../../cloud/agents/relative-time'
import { formatDateTime, formatNumber } from '../../../format'
import { PrimaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { useFlag } from '../../../shell/flags'
import { useSession } from '../../../shell/session'
import { DepthPill, depthWords } from '../../components/DepthPill'
import { FoundSaid } from '../../components/FoundSaid'
import { useKeptRoom } from '../../components/kept-room'
import { LineSearch } from '../../components/ListSearch'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { ProjectEmpty } from '../../components/ProjectEmpty'
import { ProjectFrame } from '../../components/ProjectFrame'
import { closeSheet, keepSheet, openSheet, sheetName, useSheet, type SheetRef } from '../../components/sheet-address'
import { useProjectPlaces } from '../../components/use-project-places'
import { usePartDownloads } from '../../contents/PartDownloads'
import { useQuietRead } from '../../feature-rules/useQuietRead'
import { useInAddress } from '../../hooks/useInAddress'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { nearOf, useFeatureTools } from '../../menu/menu-choices'
import { useFeaturePairs } from '../../one-page/useFeaturePairs'
import { toolsPath } from '../../paths'
import { mayChangeFeatures, projectAllows, seesLess } from '../../permissions'
import { WholeProductLink } from '../../recovery/WholeProductLink'
import { RetiredFeatures, retiredShown } from '../../retirement/RetiredFeatures'
import { RoomNotice } from '../../room/RoomNotice'
import { specsProblem } from '../../specs-errors'
import { FeatureTree, type RowsInDepth } from '../FeatureTree'
import { featuresInBar } from '../in-bar'
import { featureFile } from '../model'
import { countsBelow, LONG_TREE, shownInTree, visibleRows } from '../tree-model'
import { useFeaturesPage } from '../use-features-page'
import { ChecksMenu } from './ChecksMenu'
import { CameToBe } from '../../items/past/CameToBe'
import { FeatureDetails } from './FeatureDetails'
import { countsOf, depthQuerySearch, DEPTH_VIEWS, factsOf, hitsOf, MENU_FILTERS, openFirst, readDepthQuery, sentenceOf, toggled, type DepthQuery, type DepthView, type FeatureFacts, type FeatureFilter } from './model'
import { FEATURE_COLUMNS, useFeatureColumns, type FeatureColumn } from './show'
import { countsWords, criteriaWords, flagsWords, requirementsWords, WORK_WORDS } from './words'
import './in-depth.css'

/** From so many features on the rows are lower. */
const MANY = 16
const DETAILS = 'about'
const detailsOf = (id: string): SheetRef => ({ kind: DETAILS, id })

const VIEW_WORDS: Record<DepthView, string> = { tree: 'specs.features.tree.view.tree', az: 'specs.features.depth.view.az', recent: 'specs.features.depth.view.recent', open: 'specs.features.depth.view.open' }
const FILTER_WORDS: Record<(typeof MENU_FILTERS)[number], string> = {
  flags: 'specs.features.depth.filter.flags',
  incomplete: 'specs.features.depth.filter.incomplete',
  notBuilt: 'specs.features.depth.filter.notBuilt',
  noTests: 'specs.features.depth.filter.noTests',
  mine: 'specs.features.depth.filter.mine',
}
const COLUMN_WORDS: Record<FeatureColumn, string> = { changed: 'specs.features.depth.show.changed', code: 'specs.features.depth.show.code', file: 'specs.features.depth.show.file', changes: 'specs.features.depth.show.changes' }

const write = (query: DepthQuery, search: string) => keepSheet(depthQuerySearch(query, search))

export function FeaturesInDepth({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const ids = useId()
  const userId = useSession().session?.user.id ?? null
  const page = useFeaturesPage(org, project, client, closeSheet)
  const { state, nodes, reload } = page
  const read = useCallback((): Promise<FeaturesNumbers> => client.call('specs.features.numbers', { params: { orgId: org.orgId, projectId: project.id } }), [client, org.orgId, project.id])
  const { state: numbers, reload: readNumbers } = useQuietRead(read, org.orgId, project.id)
  const facts = useMemo(() => (numbers.status === 'ready' ? factsOf(numbers.value) : null), [numbers])
  const counts = useMemo(() => (facts ? countsOf(facts.values()) : null), [facts])
  const [query, setQuery] = useInAddress(readDepthQuery, write)
  const [columns, toggleColumn] = useFeatureColumns(userId)
  const shows = (id: FeatureColumn) => columns.includes(id)
  const usesAi = useFlag('cloud.ai', org.orgId)
  const [said, setSaid] = useState<{ text: string; tone: 'moved' | 'refused' } | null>(null)

  // typing stays quick in a long list
  const words = useDeferredValue(query.filter)
  const isFiltered = words.trim() !== '' || (query.only.length > 0 && facts !== null)
  const found = useMemo(() => (nodes && isFiltered ? hitsOf(nodes, facts, { filter: words, only: query.only, locale }) : nodes), [nodes, facts, isFiltered, words, query.only, locale])
  const hits = useMemo(() => (isFiltered && found ? new Set(found.map((f) => f.id)) : null), [isFiltered, found])
  const withChanges = shows('changes')
  const inTree = useMemo(() => (withChanges ? nodes : nodes?.map((f) => (f.specCount === 0 ? f : { ...f, specs: [], specCount: 0 }))) ?? [], [nodes, withChanges])
  const order = useMemo(() => (query.view === 'open' && facts ? openFirst(facts) : null), [query.view, facts])

  // ── the details ─────────────────────────────────────────────────────────────
  const sheet = useSheet()
  const openId = sheet?.kind === DETAILS ? sheet.id : null
  const shown = useMemo(() => {
    if (openId === null) return []
    return visibleRows(inTree, { view: query.view, filter: words, hits, order, collapsed: new Set(), locale }).flatMap((row) => (row.kind === 'feature' && (hits === null || hits.has(row.feature.id)) ? [row.feature.id] : []))
  }, [openId, inTree, query.view, words, hits, order, locale])
  const at = openId === null ? -1 : shown.indexOf(openId)
  const beside = (step: 1 | -1): SheetRef | null => (at < 0 || shown[at + step] === undefined ? null : detailsOf(shown[at + step]!))
  const below = useMemo(() => (openId !== null && nodes ? countsBelow(nodes) : new Map<string, number>()), [openId, nodes])
  const open = openId === null ? null : (nodes?.find((f) => f.id === openId) ?? null)

  const list = useRef<HTMLDivElement>(null)
  useKeptRoom(list, `features:${project.id}`, state.status === 'loading')

  const mayCreate = projectAllows(project, 'spec.create')
  const mayEdit = mayChangeFeatures(project)
  const isStarted = nodes !== null && nodes.length > 0
  const total = numbers.status === 'ready' ? numbers.value.total : null
  // WLK-1: a new product has its requirements on these pages alone, so the file of the whole specification is offered here, as with the changes
  const files = usePartDownloads({ orgId: org.orgId, projectId: project.id, projectKey: project.key })
  const downloads = seesLess(project) ? null : { files: files.files, one: () => void files.one(null), file: () => files.file(null) }
  const own = featuresInBar(t, { count: nodes?.length ?? 0, mayCreate, usesAi, isOnePage: true, downloads, onNew: () => page.open('new'), onDesigns: () => page.open('designs') })
  const fact = total && isStarted && total.requirements > 0 ? t('specs.features.depth.fact', { fact: own.fact, requirements: requirementsWords(total.requirements, t), criteria: criteriaWords(total.criteria, t) }) : own.fact

  /** What was said about the last move is over as soon as something else is asked for. */
  const unsaid = (act: (feature: FeatureTreeNode) => void) => (feature: FeatureTreeNode) => {
    setSaid(null)
    act(feature)
  }
  const inDepth: RowsInDepth = {
    hits,
    filters: facts ? query.only.join(',') : '',
    order,
    isDense: (nodes?.length ?? 0) > MANY,
    openId,
    detailsName: (f) => sheetName(detailsOf(f.id)),
    onDetails: (f, from) => {
      setSaid(null)
      openSheet(detailsOf(f.id), { from })
    },
    // the same sentence twice is read again
    onSaid: (text, tone) => setSaid((was) => ({ text: was?.text === text ? `${text}\u00a0` : text, tone })),
    row: (f) => {
      const own = facts?.get(f.id)
      const isWaiting = numbers.status === 'loading'
      const changed = relativeTime(f.updatedAt, serverNow(), locale) ?? ''
      const numbersSaid = own ? wordsOf(own, t) : null
      return {
        letters: own?.letters && <span aria-hidden="true" className="in-depth-letters">{own.letters}</span>,
        sentence: <span aria-hidden="true" dir="auto" className="in-depth-sentence" title={own?.sentence ?? undefined}>{own?.sentence}</span>,
        said: [...(own?.letters ? [own.letters] : []), ...(numbersSaid ? [numbersSaid.counts, numbersSaid.work, ...(numbersSaid.flags ? [numbersSaid.flags] : []), numbersSaid.depth] : []), ...(shows('changed') && changed ? [t('specs.features.depth.changed', { time: changed })] : []), ...(shows('code') && own && own.code.count > 0 ? [own.code.count === 1 ? t('specs.features.depth.codeAtOne', { place: own.code.paths[0] }) : t('specs.features.depth.codeAt', { place: own.code.paths[0], count: own.code.count - 1, number: formatNumber(own.code.count - 1) })] : []), ...(shows('file') ? [featureFile(f.name)] : [])],
        cells: (
          <>
            {shows('code') && own && own.code.count > 0 && <span aria-hidden="true" className="in-depth-places" title={own.code.paths.join('\n')} data-feature-code="">{endOf(own.code.paths[0]!)}{own.code.count > 1 && ` +${formatNumber(own.code.count - 1)}`}</span>}
            {shows('file') && <span aria-hidden="true" className="in-depth-places" title={featureFile(f.name)} data-feature-file="">{endOf(featureFile(f.name))}</span>}
            <span aria-hidden="true" className="in-depth-cells" data-changed={shows('changed') || undefined} data-numbers={numbers.status}>
              <span className="in-depth-counts">{numbersSaid ? numbersSaid.counts : isWaiting && <Waits />}</span>
              <span className="in-depth-work" data-work={own?.work}>{numbersSaid?.work}</span>
              <span className="in-depth-flags">{numbersSaid?.flags && <span className="font-medium text-info" data-feature-flags={own!.flags}>{numbersSaid.flags}</span>}</span>
              <span className="in-depth-depth">{own ? <DepthPill depth={own.depth} /> : isWaiting && <Waits />}</span>
              {shows('changed') && <time className="in-depth-changed" dateTime={f.updatedAt} title={formatDateTime(f.updatedAt)}>{changed}</time>}
            </span>
          </>
        ),
      }
    },
  }

  const pairs = useFeaturePairs({ org, project, client, onChanged: () => void reload(true) })
  const setOnly = (only: readonly FeatureFilter[]) => setQuery((q) => ({ ...q, only }))
  const body = () => {
    if (state.status === 'loading') return <SkeletonRows rows={6} label={t('specs.features.page.loading')} />
    if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void reload(false)} />
    const { retired = [] } = state
    const gone = <RetiredFeatures retired={retired} filter={isStarted ? words : ''} orgSlug={org.slug} projectKey={project.key} />
    if (!isStarted) {
      return (
        <div className="flex flex-col gap-4">
          <ProjectEmpty icon={Layers3} data-features-empty="">
            <h2 className="text-label-lg font-semibold">{t('specs.features.page.emptyTitle')}</h2>
            <p className="text-label-sm text-foreground/70">{mayCreate ? t('specs.onePage.noFeatures') : t('specs.features.page.emptyReadOnly')}</p>
            <div className="flex min-w-0 flex-wrap items-center justify-center gap-2 empty:hidden">
              {mayCreate && <PrimaryButton className="gap-2" onClick={() => page.open('new')} data-new-feature=""><Plus aria-hidden="true" className="size-4" />{t('specs.features.page.newFeature')}</PrimaryButton>}
              <WholeProductLink org={org} project={project} client={client} />
            </div>
          </ProjectEmpty>
          {gone}
        </div>
      )
    }
    const isNothing = isFiltered && found!.length === 0
    return (
      <div className="flex min-w-0 flex-col gap-3" data-features-list={nodes.length}>
        <RoomNotice of="features" room={state.room} org={org} project={project} client={client} onChanged={() => void reload(true)} />
        {pairs.notice}
        <SpecsProblemNotice problem={files.problem} />
        {nodes.length >= SPEC_FEATURE_LIMITS.perProject && mayCreate && !state.room && <p className="text-label-sm text-secondary" data-features-full="">{t('specs.features.errors.tooManyFeatures', { max: formatNumber(SPEC_FEATURE_LIMITS.perProject, { locale }) })}</p>}
        <FoundSaid isFiltered={isFiltered} words={isNothing ? t('specs.features.depth.noMatch') : t('specs.features.tree.found', { count: found!.length })} />
        <div className="in-depth" data-features-in-depth="">
          {numbers.status === 'error' && (
            <p role="alert" className="flex flex-wrap items-center gap-x-2 border-b border-border px-4 py-2 text-label-sm text-secondary" data-numbers-failed="">
              {t('specs.features.depth.failed')}
              <button type="button" className="font-medium text-accent underline underline-offset-2" onClick={() => void readNumbers(false)}>{t('specs.features.depth.again')}</button>
            </p>
          )}
          {!isNothing ? (
            <FeatureTree nodes={inTree} view={query.view} filter={words} orgSlug={org.slug} projectKey={project.key} mayMove={mayEdit} label={t('specs.features.page.title')} now={serverNow()} onMove={page.onMove} askMove={page.askMove} request={page.request} inDepth={inDepth} />
          ) : retiredShown(retired, words, locale).length === 0 && (
            <p className="p-6 text-center text-label-sm text-secondary" data-features-no-match="">
              {t('specs.features.depth.noMatch')}{' '}
              <button type="button" className="font-medium text-accent underline underline-offset-2" onClick={() => setQuery((q) => ({ ...q, filter: '', only: [] }))}>{t('specs.features.depth.showAll')}</button>
            </p>
          )}
        </div>
        {gone}
        {state.error !== null && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void reload(false)} />}
      </div>
    )
  }

  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="features"
      title={t('specs.features.page.title')}
      own={{ ...own, fact, entries: [...(own.entries ?? []), pairs.entry] }}
      besideTabs={
        <div className="flex min-w-0 grow items-center gap-4 max-sm:basis-full">
          {isStarted && <LineSearch id={`${ids}-find`} label={t('specs.features.depth.find')} value={query.filter} maxLength={200} placeholder={nodes.length > LONG_TREE ? t('specs.tree.findAmong', { number: formatNumber(nodes.length) }) : t('specs.features.depth.find')} onChange={(event) => setQuery((q) => ({ ...q, filter: event.target.value }))} data-feature-filter="" />}
          <NearTools org={org} project={project} userId={userId} />
        </div>
      }
      band={isStarted && (
        <div className="flex min-w-0 flex-wrap items-center gap-2" data-feature-tree-controls="">
          <Sentence features={nodes.length} total={counts && total && { complete: counts.complete, flags: total.flags }} only={query.only} isFiltered={isFiltered} onAll={() => setQuery((q) => ({ ...q, filter: '', only: [] }))} onFilter={(id) => setOnly(query.only.length === 1 && query.only[0] === id ? [] : [id])} />
          <fieldset>
            <legend className="sr-only">{t('specs.features.tree.views')}</legend>
            <div data-specs-segments="compact" className="inline-flex flex-wrap border border-border">
              {DEPTH_VIEWS.map((view) => (
                <label key={view} className={`inline-flex cursor-pointer items-center justify-center px-2 py-1 text-center text-label-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${query.view === view ? 'bg-accent-solid text-on-accent' : 'text-foreground/80 hover:bg-foreground/5'}`}>
                  <input type="radio" name={`${ids}-view`} value={view} checked={query.view === view} onChange={() => setQuery((q) => ({ ...q, view }))} className="sr-only" data-feature-view={view} />
                  {t(VIEW_WORDS[view])}
                </label>
              ))}
            </div>
          </fieldset>
          {counts && (counts.open > 0 || query.only.includes('open')) && (
            <button type="button" aria-pressed={query.only.includes('open')} onClick={() => setOnly(toggled(query.only, 'open'))} className="inline-flex min-h-8 items-center rounded-lg border border-border px-2.5 text-label-sm hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none aria-pressed:border-accent/40 aria-pressed:bg-accent-tint aria-pressed:font-medium aria-pressed:text-accent" data-feature-only-open={counts.open}>
              {t('specs.features.depth.onlyOpen', { number: formatNumber(counts.open) })}
            </button>
          )}
          <ChecksMenu
            name="filter"
            label={t('specs.features.depth.filter.label')}
            icon={ListFilter}
            chosen={MENU_FILTERS.filter((id) => query.only.includes(id)).length}
            checks={MENU_FILTERS.filter((id) => id !== 'noTests' || numbers.status !== 'ready' || numbers.value.items.some((f) => f.hasTests !== null)).map((id) => ({ id, label: t(FILTER_WORDS[id]), isOn: query.only.includes(id), count: counts?.[id], isOff: counts === null }))}
            onToggle={(id) => setOnly(toggled(query.only, id as FeatureFilter))}
          />
          <ChecksMenu name="show" label={t('specs.features.depth.show.label')} icon={Columns3} isSmallOnPhone checks={FEATURE_COLUMNS.map((id) => ({ id, label: t(COLUMN_WORDS[id]), isOn: shows(id) }))} onToggle={(id) => toggleColumn(id as FeatureColumn)} note={t('specs.features.depth.show.note')} />
        </div>
      )}
    >
      <div ref={list} className="flex min-w-0 flex-col gap-3">
        {body()}
        <NearTools org={org} project={project} userId={userId} isAtFoot />
      </div>
      {sheet?.kind === DETAILS && (
        <FeatureDetails
          sheet={sheet}
          feature={open}
          facts={openId === null ? null : (facts?.get(openId) ?? null)}
          below={openId === null ? 0 : (below.get(openId) ?? 0)}
          isReading={state.status === 'loading'}
          numbers={numbers.status}
          before={beside(-1)}
          after={beside(1)}
          org={org}
          project={project}
          said={said}
          cameToBe={open && <CameToBe client={client} place={{ orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key, featureId: open.id }} heading="h3" />}
          onRename={mayEdit ? unsaid(page.rename) : null}
          onDelete={projectAllows(project, 'spec.delete') ? unsaid(page.remove) : null}
          onMove={mayEdit ? (feature, arrow) => page.moveBy(feature, arrow, query.view === 'tree' ? shownInTree(inTree, words, locale, hits) : null) : null}
        />
      )}
      {page.dialogs}
    </ProjectFrame>
  )
}

/** What tells one path from another stands at its end; all of it is in the title and under Details. */
const endOf = (path: string): string => (path.split('/').length > 2 ? `…/${path.split('/').slice(-2).join('/')}` : path)

/** Holds the place of a number that is on its way. */
const Waits = () => <span className="inline-block h-3 w-14 animate-pulse rounded bg-foreground/10 motion-reduce:animate-none" />

/** Each column of a row, as it is read out too. */
const wordsOf = (f: FeatureFacts, t: TFunction) => ({ counts: countsWords(f.depth, t), work: t(WORK_WORDS[f.work]), flags: f.flags > 0 ? flagsWords(f.flags, t) : null, depth: depthWords(f.depth, t) })

const PART_WORDS = { all: 'specs.features.depth.sentence.features', complete: 'specs.features.depth.sentence.complete', flags: 'specs.features.depth.sentence.flags' } as const

/** "26 features, 23 complete, 7 flags to decide": each part shows what it counts. */
function Sentence({ features, total, only, isFiltered, onAll, onFilter }: { features: number; total: { complete: number; flags: number } | null; only: readonly FeatureFilter[]; isFiltered: boolean; onAll(): void; onFilter(id: FeatureFilter): void }) {
  const { t } = useTranslation()
  return (
    <p className="me-2 min-w-0 text-label tabular-nums" data-features-sentence="">
      {sentenceOf(features, total).map((part, i) => {
        const words = t(PART_WORDS[part.id], { count: part.count, number: formatNumber(part.count) })
        const { filter } = part
        const isOn = filter === null ? !isFiltered : only.includes(filter)
        return (
          <span key={part.id}>
            {i > 0 && ', '}
            {part.isFilter ? <button type="button" className="in-depth-part" aria-pressed={isOn} onClick={() => (filter === null ? onAll() : onFilter(filter))} data-features-part={part.id}>{words}</button> : <span className="in-depth-part" data-features-part={part.id}>{words}</span>}
          </span>
        )
      })}
    </p>
  )
}

/** Of the tools that stood as tiles below this list those of the last month, and the way to all of them. On a phone the first stand below the list. */
function NearTools({ org, project, userId, isAtFoot = false }: { org: CurrentOrg; project: SpecProjectDetail; userId: string | null; isAtFoot?: boolean }) {
  const { t } = useTranslation()
  const { places } = useProjectPlaces(project)
  const [opened, note] = useFeatureTools({ userId, orgId: org.orgId, projectId: project.id })
  const near = nearOf(opened, (id) => places.some((place) => place.id === id), serverNow()).map((id) => places.find((place) => place.id === id)!)
  const hasAll = !isAtFoot && places.some((place) => place.id === 'tools')
  if (near.length === 0 && !hasAll) return null
  return (
    <nav aria-label={t('specs.features.depth.tools.label')} className={`flex min-w-0 items-center gap-x-4 text-label-sm text-secondary ${isAtFoot ? 'flex-wrap sm:hidden' : 'grow basis-0 justify-end max-sm:shrink-0 max-sm:grow-0 max-sm:basis-auto'}`} data-features-near={isAtFoot ? 'foot' : 'top'}>
      {near.map(({ id, name, path }) => (
        <ShellLink key={id} href={path(org.slug, project)} onClick={() => note(id)} title={t(name)} className={`min-w-0 hover:text-accent ${isAtFoot ? 'wrap-anywhere' : 'truncate max-sm:hidden'}`} data-near-tool={id}>{t(name)}</ShellLink>
      ))}
      {hasAll && <ShellLink href={toolsPath(org.slug, project.key)} className="shrink-0 font-medium hover:text-accent" data-features-tools="">{t('specs.menu.place.tools')}</ShellLink>}
    </nav>
  )
}
