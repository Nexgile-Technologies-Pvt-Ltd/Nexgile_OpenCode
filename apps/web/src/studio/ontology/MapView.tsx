/**
 * The business map of a project (ONT-6, docs/agents/map-review.md): the list on one side, and on the other the entry that is open. After a
 * decision the next entry opens. On a phone the entry takes the place of the list. The address keeps the filters and the entry.
 */
import { LoadingRows } from '../../shell/LoadingState'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { EmptyState } from '../EmptyState'
import { Map as MapIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { partOfId } from '@nexgile/agent-spec/tables'
import type { StudioMapDecide, StudioMapEntry, StudioMapItem, StudioMapKey } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import { useGap } from '../gaps'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { mayInProject } from '../access/access-words'
import type { StudioClient } from '../home-store'
import { focusLater, tellElsewhere, useShown, useStillAt, type TakeFocus } from '../meanwhile'
import { AddTablesButton } from '../own-tables/TablesCard'
import { studioProjectPath } from '../paths'
import { keptCount, useKeepPlace } from '../kept-place'
import { useNameInTitle } from '../project/title'
import type { ProjectViewProps } from '../project/views'
import { queryOf as triedAt, queryOfAgent } from '../try/place'
import { AnswersNotRight } from './AnswersNotRight'
import { Decisions, type DecisionsHandle } from './Decisions'
import { EntryStore } from './entry-store'
import { entryName } from './entry-words'
import { EntryView } from './EntryView'
import { FilePage } from './FilePage'
import { MapList } from './MapList'
import { mapProblem } from './map-words'
import { MapStore } from './map-store'
import { LINK, Problem } from './parts'
import { PeoplePage } from './PeoplePage'
import { keyText, MAP_VIEWS, NO_FILTERS, placeOf, queryOf, sameKey, type MapFilters, type MapPlace } from './place'
import { AskedList } from './questions/AskedList'
import { AskersPage } from './questions/AskersPage'
import { AskedStore, isWaiting, nextAsked, waitingIn } from './questions/asked-store'
import { isAsked } from './questions/asked-words'
import { CheckNow } from './questions/CheckNow'
import { NumberPage } from './questions/NumberPage'
import { TogetherPage } from './TogetherPage'

/** Read when somebody opens it: most people never take in a service. */
const ServicePage = lazy(() => import('./service/ServicePage').then(({ ServicePage: page }) => ({ default: page })))

const TextsPage = lazy(() => import('./texts/TextsPage').then(({ TextsPage: page }) => ({ default: page })))

const ContentPage = lazy(() => import('./content/ContentPage').then(({ ContentPage: page }) => ({ default: page })))

const DatabasePage = lazy(() => import('./questions/DatabasePage').then(({ DatabasePage: page }) => ({ default: page })))

/** After these the person is done with the entry. After the others they look at the same one again. */
const GOES_ON: ReadonlySet<StudioMapDecide['decision']> = new Set(['approve', 'reject', 'change', 'give', 'stop'])

const BUTTON_LINK = 'inline-flex min-h-8 items-center rounded-lg border border-border bg-background px-3 py-1.5 text-label-sm font-medium text-foreground shadow-lift-1 hover:bg-fill-hover'

/** How the list names a source that is a service. */
const SERVICE = 'service '
/** The sources that have calls: a service, and an MCP server. */
const HAS_CALLS = /^(?:service|tool) /

export default function MapView({ project, version, files, read, mayEdit, onReload, client = platform }: ProjectViewProps & { client?: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const search = useShellSearch()
  const place = useMemo(() => placeOf(search), [search])
  const { filters, entry: openKey, page, work } = place
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const mayDecide = mayInProject(org, project, 'studio.entry.approve')
  const takesInServices = useGap('cnx', org.orgId)
  const hasQuestions = useGap('dat', org.orgId)
  const hasContent = useGap('saf', org.orgId)

  const list = useMemo(() => new MapStore(client, params.orgId, params.projectId, keptCount('map')), [client, params])
  const one = useMemo(() => new EntryStore(client, params.orgId, params.projectId), [client, params])
  const tables = useMemo(() => new AskedStore(client, params), [client, params])
  const askedNow = useSyncExternalStore(tables.subscribe, tables.getSnapshot, tables.getSnapshot)
  const { asked, error: askedError } = askedNow
  const listed = useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot)
  useKeepPlace('map', listed.about ? listed.entries.length : keptCount('map'))
  const shown = useSyncExternalStore(one.subscribe, one.getSnapshot, one.getSnapshot)
  const [chosen, setChosen] = useState<ReadonlyMap<string, StudioMapItem>>(new Map())
  /** What the person just did, for them to read and for a screen reader to say. */
  const [done, setDone] = useState<{ words: string; key: StudioMapKey | null } | null>(null)

  const path = useCallback((to: Partial<MapPlace>) => studioProjectPath(org.slug, project.id, 'map', queryOf({ ...place, entry: null, page: null, work: null, ...to })), [org.slug, project.id, place])
  const hrefOf = useCallback(({ kind, id }: StudioMapKey) => path({ entry: { kind, id } }), [path])
  const { rules } = read.package.model
  const tableHrefOf = ({ kind, id: name }: StudioMapKey) => {
    const { rule: id, variant = null } = (kind === 'variant' ? partOfId(name) : null) ?? { rule: name }
    return (kind === 'rule' || kind === 'variant') && Object.hasOwn(rules, id) && rules[id]!.table ? studioProjectPath(org.slug, project.id, 'tables', { rule: id, variant }) : undefined
  }
  /** Of a call that came from a service or an MCP server. */
  const textsHrefOf = ({ kind, id, origins }: StudioMapEntry) => {
    const from = kind === 'read' || kind === 'action' ? origins.find((origin) => origin.kind === 'service' || origin.kind === 'tool') : undefined
    return takesInServices && from ? path({ page: 'texts', texts: { source: { kind: from.kind as 'service' | 'tool', ref: from.ref }, show: null, call: keyText({ kind, id }) } }) : undefined
  }
  const onFilters = useCallback((next: MapFilters) => navigateShell(path({ filters: next, entry: openKey, page, work }), { replace: true }), [path, openKey, page, work])

  // The files of the project can change the map, so a new version is a reason to read again. The version of the person's own decision is not:
  // what it changed stands in the answer.
  const filtersText = JSON.stringify(filters)
  const own = useRef(new Set<number>())
  useEffect(() => void list.read(JSON.parse(filtersText) as MapFilters), [list, filtersText])
  useEffect(() => { if (hasQuestions) void tables.read() }, [hasQuestions, tables])
  // A project that is about questions and nothing else opens with its tables. Until that is known, no list is shown that goes away again
  const holdsQuestions = asked !== null && asked.tables.length + asked.numbers.length > 0
  const listView = place.view === 'content' ? null : place.view
  const isContent = place.view === 'content' && hasContent && openKey === null && page === null
  const view = isContent ? 'content' : !hasQuestions ? 'all' : listView ?? (asked === null && askedError === null ? null : holdsQuestions && asked.others === 0 ? 'questions' : 'all')
  const seenVersion = useRef(version)
  useEffect(() => {
    if (seenVersion.current === version) return
    seenVersion.current = version
    if (own.current.has(version)) return
    void list.read(list.getSnapshot().filters)
    if (hasQuestions) void tables.read()
    void one.read()
  }, [version, list, one, tables, hasQuestions])
  const openText = openKey && keyText(openKey)
  // When the person leaves the page, no entry is shown any more: what fails from then on is told elsewhere
  useShown(() => {
    void one.open(placeOf(`?entry=${encodeURIComponent(openText ?? '')}`).entry)
    return () => void one.open(null)
  }, [one, openText])

  // --- The focus follows what the person does, and stays where it is when a page opens by its address ---------------------------------------

  const heading = useRef<HTMLHeadingElement>(null)
  const decisions = useRef<DecisionsHandle>(null)
  /** Of the last press, until the page shows what it was for. */
  const moving = useRef<TakeFocus | null>(null)
  const move = (focus = focusLater()) => { moving.current = focus }
  /** `focus`: for what nobody here pressed for. */
  const arrive = useCallback((place: HTMLElement | null, focus: TakeFocus | null = null) => {
    (moving.current ?? focus)?.(place)
    moving.current = null
  }, [])
  const isShown = shown.entry !== null && openKey !== null && shown.entry.kind === openKey.kind && shown.entry.id === openKey.id
  /** Whoever answers for one variant of a table decides about it, and about nothing else in the map (STP-2). */
  const decidesHere = shown.entry === null ? mayDecide : shown.entry.decides !== 'nothing'
  useNameInTitle(isShown ? entryName(shown.entry!) : openKey === null || shown.error !== null ? null : undefined)
  useEffect(() => {
    if (isShown) arrive(heading.current)
  }, [arrive, isShown, openText])
  const news = shown.was !== null || shown.refused !== null
  useEffect(() => { if (news) arrive(heading.current, focusLater(null)) }, [arrive, news])
  const finished = useRef<HTMLHeadingElement>(null)
  const isFinished = done !== null && openKey === null && page === null
  useEffect(() => { if (isFinished) arrive(finished.current, focusLater(null)) }, [arrive, isFinished])

  // --- Decisions -----------------------------------------------------------------------------------------------------------------------

  const isOpen = useStillAt('')
  const isAt = (key: StudioMapKey) => isOpen() && sameKey(placeOf(window.location.search).entry, key)
  const goOn = async (from: StudioMapKey, focus: TakeFocus) => {
    const next = view === 'questions' && asked ? nextAsked(asked, from) : await list.nextAfter(from)
    // The person may have gone on by themselves meanwhile, or changed what the list shows
    if (!isAt(from)) return
    move(focus)
    navigateShell(path({ filters: placeOf(window.location.search).filters, entry: next }), { replace: true })
  }
  const took = (entry: StudioMapEntry, newVersion: number | null, waitsForOthers = false) => {
    list.changed(entry, waitsForOthers)
    if (hasQuestions) void tables.read()
    setChosen((all) => { const next = new Map(all); next.delete(keyText(entry)); return next })
    if (newVersion !== null) {
      own.current.add(newVersion)
      void onReload()
    }
  }
  /** The person may be at another entry by the time of the answer, so what is decided about is said with it. */
  const send = (about: StudioMapEntry, body: StudioMapDecide) =>
    one.decide({ kind: about.kind, id: about.id }, body, (error) => tellElsewhere(t, error, { what: about.title.trim() || about.id, to: hrefOf(about), problemOf: mapProblem }))
  const decide = async (about: StudioMapEntry, body: StudioMapDecide, focus = focusLater()) => {
    move(focus)
    const decided = await send(about, body)
    if (!decided) return
    const { entry } = decided
    const isWaiting = body.decision === 'approve' && entry.state !== 'approved'
    setDone({ words: t(isWaiting ? 'studio.map.done.needsMore' : `studio.map.done.${body.decision}`, { title: entry.title.trim() || entry.id }), key: { kind: entry.kind, id: entry.id } })
    // Whoever corrects or approves a table or a number sees it as it is now. The next one looks much the same, and has the same button at the same place
    const goesOn = GOES_ON.has(body.decision) && !(view === 'questions' && (body.decision === 'change' || body.decision === 'approve'))
    if (goesOn) await goOn(entry, focus)
    took(entry, decided.version, isWaiting)
    if (!goesOn && isAt(entry)) arrive(heading.current)
  }
  const change = async (content: Record<string, unknown>, approve: boolean) => {
    const { entry } = shown
    if (!entry) return
    if (!approve) return decide(entry, { decision: 'change', revision: entry.revision, content })
    const focus = focusLater()
    move(focus)
    const changed = await send(entry, { decision: 'change', revision: entry.revision, content })
    if (!changed) return
    const { blocks, digest, revision, title, id } = changed.entry
    if (blocks.length === 0 && digest) return decide(changed.entry, { decision: 'approve', seen: digest, revision }, focus)
    // It is saved, and the page says what is still in the way
    setDone({ words: t('studio.map.done.change', { title: title.trim() || id }), key: null })
    took(changed.entry, changed.version)
    if (isAt(entry)) arrive(heading.current)
  }
  const choose = (items: readonly StudioMapItem[], isChosen: boolean) => setChosen((all) => {
    const next = new Map(all)
    for (const item of items) {
      if (isChosen) next.set(keyText(item), item)
      else next.delete(keyText(item))
    }
    return next
  })
  const later = () => {
    if (!shown.entry) return
    setDone(null)
    void goOn(shown.entry, focusLater())
  }

  // --- The page ------------------------------------------------------------------------------------------------------------------------

  const roles = useMemo(() => (listed.about?.facets.owners ?? []).flatMap(({ value }) => (value?.startsWith('role:') ? [value] : [])), [listed.about])
  const services = useMemo(() => (listed.about?.facets.sources ?? []).flatMap(({ value }) => (value.startsWith(SERVICE) ? [value.slice(SERVICE.length)] : [])), [listed.about])
  const hasCalls = takesInServices && (listed.about?.facets.sources ?? []).some(({ value }) => HAS_CALLS.test(value))
  const isAboutQuestions = view === 'questions' && asked !== null
  const waiting = isAboutQuestions ? waitingIn(asked).length : listed.about ? listed.about.states.draft + listed.about.states.tested + listed.about.states.outdated : 0
  /** Of these, the person has approved so many already: somebody else has to decide about them (#2087). */
  const others = isAboutQuestions || !mayDecide || !listed.about ? { total: 0, keys: [] } : listed.about.approvedByYou
  const isForOthers = waiting > 0 && others.total >= waiting
  const first = isAboutQuestions ? waitingIn(asked)[0] : filters.state === 'open' ? listed.entries.find((one) => !others.keys.some((key) => sameKey(key, one))) : undefined
  const isBeside = openKey !== null || page !== null || isFinished
  /** Where the person can go on after a decision that left them at the entry. */
  const following = done?.key && isAboutQuestions && openText === keyText(done.key) ? nextAsked(asked, done.key) : null
  const followingTitle = following && (following.kind === 'number' ? asked!.numbers : asked!.tables).find(({ id }) => id === following.id)?.title
  const waitingLinks = isAboutQuestions ? asked.links.filter(isWaiting).length : 0
  const back = <ShellLink href={path({})} onClick={() => setDone(null)} className={`${LINK} text-label-sm`} data-map-back="">{t('studio.map.back')}</ShellLink>
  if (page === 'service') {
    return (
      <Suspense fallback={<LoadingRows label={t('studio.map.loading')} className="p-4" />}>
        <ServicePage
          client={client} params={params} mayEdit={mayEdit} files={files} read={read} version={version} roles={roles} services={services} backHref={path({})} hrefOf={hrefOf}
          readyHref={(name) => studioProjectPath(org.slug, project.id, 'picture', { ready: name })} thingHref={(name) => studioProjectPath(org.slug, project.id, 'picture', { thing: name })}
          listHref={(ref) => path({ filters: { ...NO_FILTERS, source: `${SERVICE}${ref}` } })} textsHref={(ref) => path({ page: 'texts', texts: { source: { kind: 'service', ref }, show: null, call: null } })} onReload={onReload} onDone={() => void list.read(filters)}
        />
      </Suspense>
    )
  }
  if (page === 'texts' && place.texts) {
    return (
      <Suspense fallback={<LoadingRows label={t('studio.map.loading')} className="p-4" />}>
        <TextsPage
          client={client} params={params} mayEdit={mayEdit} place={place.texts} backHref={path({})} onPlace={(texts) => navigateShell(path({ page: 'texts', texts }), { replace: true })}
          onChanged={(made) => { if (made !== null) { own.current.add(made); void onReload() } void list.read(filters) }}
        />
      </Suspense>
    )
  }
  if (page === 'database') {
    return (
      <Suspense fallback={<LoadingRows label={t('studio.map.loading')} className="p-4" />}>
        <DatabasePage
          client={client} params={params} orgSlug={org.slug} title={project.title} files={files} version={version} onReload={onReload} mayEdit={mayEdit} work={work} asked={asked} roles={roles} backHref={path({})} hrefOf={hrefOf} lookHref={path({ view: 'questions' })}
          onWork={(id) => navigateShell(path({ page: 'database', work: id }), { replace: true })} onDone={() => { void list.read(filters); void tables.read() }}
        />
      </Suspense>
    )
  }
  const showsQuestions = hasQuestions && (holdsQuestions || mayEdit)
  const views = view !== null && (showsQuestions || hasContent) && (
    <nav aria-label={t('studio.map.questions.views.label')} className="flex min-w-0 flex-wrap gap-x-1 border-b border-border bg-sunken px-3 pt-2 sm:px-4">
      {MAP_VIEWS.filter((one) => one === 'all' || (one === 'questions' ? showsQuestions : hasContent)).map((one) => (
        <ShellLink
          key={one} href={path({ view: one })} aria-current={view === one ? 'true' : undefined} onClick={() => setDone(null)} data-open-view={one}
          className="-mb-px rounded-t-md border-b-2 border-transparent px-2 py-1.5 text-label-sm font-medium text-secondary hover:text-foreground aria-[current=true]:border-accent aria-[current=true]:text-foreground"
        >
          {t(`studio.map.questions.views.${one}`)}
        </ShellLink>
      ))}
    </nav>
  )
  if (isContent) {
    return (
      <Suspense fallback={<LoadingRows label={t('studio.map.loading')} className="p-4" />}>
        <ContentPage client={client} org={org} project={project} version={version} files={files} read={read} mayEdit={mayEdit} onReload={onReload}>{views}</ContentPage>
      </Suspense>
    )
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0 min-[50rem]:flex-row" data-studio-map={project.id} data-map-view={view ?? 'wait'} data-ready={listed.about ? '' : undefined}>
      <div className={`min-w-0 flex-col min-[50rem]:flex min-[50rem]:min-h-0 min-[50rem]:w-[24rem] min-[50rem]:flex-none min-[50rem]:border-e min-[50rem]:border-border ${isBeside ? 'hidden' : 'flex flex-1'}`} data-map-list="">
        {views}
        {view === null && <LoadingRows label={t('studio.map.loading')} className="p-4" />}
        {view === 'questions' && (
          <AskedList snapshot={askedNow} open={openKey} hrefOf={hrefOf} onOpen={() => { move(); setDone(null) }} onRetry={() => void tables.read()}>
            {mayEdit && (
              <>
                <ShellLink href={path({ page: 'database' })} onClick={() => setDone(null)} className={BUTTON_LINK} data-open-page="database">{t('studio.map.questions.database.title')}</ShellLink>
                <AddTablesButton client={client} params={params} read={read} version={version} agent={null} role={null} onReload={onReload} />
                {asked !== null && asked.tables.length > 0 && <ShellLink href={path({ page: 'number' })} onClick={() => setDone(null)} className={BUTTON_LINK} data-open-page="number">{t('studio.map.questions.newNumber.title')}</ShellLink>}
                {asked !== null && asked.tables.length > 0 && <ShellLink href={path({ page: 'asking' })} onClick={() => setDone(null)} className={BUTTON_LINK} data-open-page="asking">{t('studio.map.questions.asking.title')}</ShellLink>}
              </>
            )}
          </AskedList>
        )}
        {view === 'all' && <><MapList
          snapshot={listed} open={openKey} hrefOf={hrefOf} onOpen={() => { move(); setDone(null) }} onFilters={onFilters} onMore={() => void list.more()} onRetry={() => void list.read(filters)} chosen={chosen}
          onChoose={mayDecide ? choose : null}
          onLookAtChosen={() => { setDone(null); navigateShell(path({ page: 'together' })) }}
        />
        <p className="flex flex-wrap gap-2 border-t border-border px-3 py-3 sm:px-4 [&>a]:rounded-lg [&>a]:border [&>a]:border-border [&>a]:px-3 [&>a]:py-1.5 [&>a:hover]:bg-accent-tint">
          {mayEdit && <ShellLink href={path({ page: 'drafts' })} onClick={() => setDone(null)} className={`${LINK} text-label-sm`} data-open-page="drafts">{t('studio.map.file.title')}</ShellLink>}
          {mayEdit && takesInServices && <ShellLink href={path({ page: 'service' })} onClick={() => setDone(null)} className={`${LINK} text-label-sm`} data-open-page="service">{t('studio.map.service.title')}</ShellLink>}
          {hasCalls && <ShellLink href={path({ page: 'texts' })} onClick={() => setDone(null)} className={`${LINK} text-label-sm`} data-open-page="texts">{t('studio.map.texts.open')}</ShellLink>}
          <ShellLink href={path({ page: 'people' })} onClick={() => setDone(null)} className={`${LINK} text-label-sm`} data-open-page="people">{t('studio.map.people.title')}</ShellLink>
        </p></>}
      </div>
      <div className={`min-w-0 flex-1 flex-col min-[50rem]:flex min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto ${isBeside ? 'flex' : 'hidden'}`} data-map-pane="" data-keeps-place="page">
        <div role="status" className="empty:sr-only">
          {done && !isFinished && (
            <p className="flex min-w-0 flex-wrap items-center gap-x-3 border-b border-border bg-fill-selected px-4 py-2 text-label-sm" data-map-done="">
              <span className="min-w-0 wrap-anywhere">{done.words}</span>{' '}
              {done.key && openKey && openText !== keyText(done.key) && <span className="text-secondary" data-map-next="">{t('studio.map.done.next')}</span>}
              {following && <ShellLink href={hrefOf(following)} onClick={() => { move(); setDone(null) }} className={LINK} data-map-follow={keyText(following)}>{t('studio.map.done.follow', { title: written(followingTitle || following.id) })}</ShellLink>}
              {done.key && openText !== keyText(done.key) && <ShellLink href={hrefOf(done.key)} onClick={() => { move(); setDone(null) }} className={LINK}>{t('studio.map.done.again')}</ShellLink>}
            </p>
          )}
        </div>
        {isBeside && <p className="px-4 pt-3 min-[50rem]:hidden">{back}</p>}
        {openKey && (
          <>
            {!isShown && shown.error === null && <LoadingRows label={t('studio.map.loading')} className="p-4" />}
            {shown.error !== null && (
              <div className="p-4" data-entry-problem=""><Problem error={shown.error} onRetry={() => void one.read()} reading={shown.reading} /></div>
            )}
            {isShown && (
              <EntryView
                ref={heading} client={client} params={params} entry={shown.entry!} was={shown.was} refused={shown.refused} busy={shown.sending !== null} mayDecide={decidesHere} model={read.package.model} hrefOf={hrefOf}
                tableHref={tableHrefOf(shown.entry!)} textsHref={textsHrefOf(shown.entry!)} {...(hasQuestions && { asked })}
                {...(hasQuestions && isAsked(shown.entry!) && { notRight: <AnswersNotRight key={`not right ${openText}`} client={client} params={params} entry={shown.entry!} chatHref={(chat) => studioProjectPath(org.slug, project.id, 'try', triedAt({ chat }))} /> })}
                {...(mayEdit && hasQuestions && isAsked(shown.entry!) && { checkNow: <CheckNow key={`check ${openText}`} client={client} params={params} entry={shown.entry!} asked={asked} databaseHref={path({ page: 'database' })} onChecked={() => { void one.read(); void list.read(filters); void tables.read() }} /> })}
                onDecide={(body) => void decide(shown.entry!, body)} onSeen={() => { one.seen(); heading.current?.focus() }}
                {...(decidesHere && shown.entry!.state !== 'removed' && { onAnswer: (field: string | null) => decisions.current?.change(field) })}
              >
                {decidesHere && <Decisions ref={decisions} key={`${openText} ${shown.entry!.revision}`} entry={shown.entry!} sending={shown.sending} client={client} orgId={params.orgId} projectId={params.projectId} roles={roles} {...(hasQuestions && { asked, hasApprove: isAsked(shown.entry!) })} onDecide={(body) => void decide(shown.entry!, body)} onChange={(content, approve) => void change(content, approve)} onLater={later} />}
              </EntryView>
            )}
          </>
        )}
        {page === 'together' && (
          <TogetherPage
            items={[...chosen.values()]} client={client} params={params} hrefOf={hrefOf} onTakeOut={(some) => choose(some, false)}
            onApproved={({ approved, version: made }) => {
              own.current.add(made)
              setChosen((all) => { const next = new Map(all); for (const one of approved) next.delete(keyText(one)); return next })
              setDone({ words: t('studio.map.done.together', { count: approved.length }), key: null })
              void list.read(list.getSnapshot().filters)
              void onReload()
              if (!isOpen()) return
              // The person may look at one of the entries by now
              const now = placeOf(window.location.search)
              if (now.page === 'together') navigateShell(path({ filters: now.filters }), { replace: true })
            }}
          />
        )}
        {page === 'number' && mayEdit && hasQuestions && <NumberPage client={client} params={params} asked={asked} roles={roles} onDone={() => { void list.read(filters); return tables.read().then(() => tables.getSnapshot().asked) }} onOpen={(key) => { move(); navigateShell(path({ view: 'questions', entry: key })) }} />}
        {page === 'asking' && mayEdit && hasQuestions && (
          <AskersPage
            client={client} params={params} files={files} model={read.package.model} version={version} asked={asked} onReload={onReload} onClose={() => navigateShell(path({ view: 'questions' }))}
            tryHref={(agent) => studioProjectPath(org.slug, project.id, 'try', queryOfAgent(agent))} agentsHref={studioProjectPath(org.slug, project.id)}
          />
        )}
        {page === 'drafts' && mayEdit && <FilePage client={client} params={params} roles={roles} onDone={() => void list.read(filters)} />}
        {page === 'people' && <PeoplePage client={client} params={params} settings={listed.about?.settings} mayDecide={mayDecide} onSettings={() => void list.read(filters)} />}
        {openKey === null && page === null && (isAboutQuestions || (view === 'all' && listed.about)) && (
          <EmptyState icon={MapIcon} data-map-start={waiting} {...(isForOthers && { 'data-for-others': '' })}>
            <h2 ref={finished} tabIndex={-1} className="text-label-lg font-semibold outline-none">{done ? done.words : t(isAboutQuestions ? 'studio.map.questions.start.title' : 'studio.map.start.title')}</h2>
            <p className="max-w-md text-label text-secondary">{waiting === 0 ? t('studio.map.start.nothing') : isForOthers ? t('studio.map.start.others', { count: waiting, number: formatNumber(waiting) }) : t(mayDecide ? 'studio.map.start.waiting' : 'studio.map.start.waitingView', { count: waiting - others.total, number: formatNumber(waiting - others.total) })}</p>
            {others.total > 0 && !isForOthers && <p className="max-w-md text-label-sm text-secondary" data-waiting-others={others.total}>{t('studio.map.start.othersToo', { count: others.total, number: formatNumber(others.total) })}</p>}
            {waitingLinks > 0 && <p className="max-w-md text-label-sm text-secondary" data-waiting-links={waitingLinks}>{t('studio.map.questions.start.links', { count: waitingLinks, number: formatNumber(waitingLinks) })} <ShellLink href={path({ view: 'all' })} className={LINK}>{t('studio.map.questions.views.all')}</ShellLink></p>}
            {!done && <p className="max-w-md text-label-sm text-secondary">{t(isAboutQuestions ? 'studio.map.questions.start.about' : 'studio.map.start.about')}</p>}
            {first && waiting > 0 && !isForOthers && <PrimaryButton onClick={() => { move(); setDone(null); navigateShell(hrefOf(first)) }} data-map-begin="">{t(mayDecide ? 'studio.map.start.begin' : 'studio.map.start.look')}</PrimaryButton>}
            {isFinished && <p className="min-[50rem]:hidden">{back}</p>}
          </EmptyState>
        )}
      </div>
    </div>
  )
}
