/**
 * The tab Entries of the company map (CMP-4, docs/cloud/company-map.md): the list on one side and the entry that is open on the other, to find,
 * to read and to decide. It is made of the parts of Studio's business map, with the words and the calls of the company map.
 */
import { Map as MapIcon } from 'lucide-react'
import { isLoadFailure, lazyPart, PartNotLoaded } from '@nexgile/ui/lazy-part'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { COMPANY_MAP_OWNER_GONE, memberAllows } from '@nexgile/platform-client'
import { formatNumber } from '../format'
import { PrimaryButton } from '../pages/page-parts'
import { keptCount, useKeepPlace } from '../shell/kept-place'
import { useLate } from '../shell/late-code'
import { LoadingRows } from '../shell/LoadingState'
import type { CurrentOrg } from '../shell/OrgRoute'
import { navigateShell, useShellSearch, useWayFromHere } from '../shell/router'
import { sessionStore } from '../shell/session'
import { ShellLink } from '../shell/ShellLink'
import { whenIdle } from '../shell/when-idle'
import { EmptyState } from '../studio/EmptyState'
import type { StudioClient } from '../studio/home-store'
import { entryName } from '../studio/ontology/entry-name'
import { EntryStore } from '../studio/ontology/entry-store'
import { MapList } from '../studio/ontology/MapList'
import type { MapKey } from '../studio/ontology/map-entry'
import { entriesOf, MapStore, waitingOf, waits } from '../studio/ontology/map-store'
import { MapWords, useMapText } from '../studio/ontology/map-text'
import { LINK, Problem } from '../studio/ontology/parts'
import { keyText, sameKey } from '../studio/ontology/place'
import { useReview } from '../studio/ontology/use-review'
import { useNameInTitle } from '../studio/project/title'
import { Row } from './Chips'
import { askFor, matchCode, numberCode, openCode, problemCode, restOfCode, thingCode, withItsCode } from './entry-code'
import { useSayFacts } from './facts'
import { FiltersBar } from './FiltersBar'
import { useMapEvents, type EventsClient } from './live'
import { companyMap, isCompanyKind, type MapClient } from './map'
import type { MatchClient } from './matches/use-match'
import { readAhead, type LeadsClient } from './leads/use-leading'
import { useNotesOf } from './notes/use-notes-of'
import type { NotesClient } from './notes/words'
import { readNumberAhead, type NumbersClient } from './number-ahead'
import { ALL, placeOf, queryOf, type CompanyFilters, type EntriesPlace } from './place'
import { mapPath, notesPath, PROPOSALS } from './paths'
import type { WatchClient } from './watched/tasks'
import { useUses, type VersionsClient } from './versions/use-versions'
import type { ValuesSeen } from './versions/Values'
import { THUMB, versionsQuery } from './versions/place'
import { COMPANY_WORDS, READER_WORDS } from './words'
import { formCode } from './write/ChangeForm'
import type { Writing } from './write/EntryForm'

const newCode = () => import('./write/NewEntry')
const ChooseKind = lazyPart(() => newCode().then((code) => ({ default: code.ChooseKind })))
const NewEntry = lazyPart(() => newCode().then((code) => ({ default: code.NewEntry })))
const TogetherPage = lazyPart(() => import('./CompanyTogether'))
// who comes with an address of an entry waits for both at the same time
const linked = typeof window === 'undefined' ? null : placeOf(window.location.search).entry
if (linked !== null) askFor(linked.kind).catch(() => {})

/** `database crm` is the source `crm`. */
const sourceKey = (source: string): string => source.replace(/^\S+ /, '')

export interface EntriesTabProps {
  org: CurrentOrg
  client: MapClient & EventsClient & StudioClient
  /** What compares the lists of a match. The made-up company has none: nothing stands behind its sources. */
  matches?: MatchClient
  /** What counts where the systems of a thing differ, and lists these records. The made-up company has none. */
  leads?: LeadsClient
  /** What knows who uses an entry, and what a change does to a number. The made-up company has none. */
  versions?: VersionsClient
  /** What knows the notes and terms that people wrote about the same words. The made-up company has none. */
  notes?: NotesClient
  /** What says by what a number can be split. The made-up company has no sources that could say it. */
  numbers?: NumbersClient
  /** Asks for the numbers that this person watches (USE-6). Left out: nothing of it is there. */
  watches?: WatchClient
  /** The address of this tab with this query. */
  pathOf(query: Record<string, string | null>): string
  /** The made-up company, whose decisions stand in no audit log. */
  isExample?: boolean
}

/** Brings a row into sight in the list that scrolls by itself. In a low window the page scrolls instead, and then the name of the entry, which begins beside the first row, would go above the edge. */
function showInList(row: Element | null | undefined) {
  const list = row?.closest('[data-keeps-place="list"]')
  if (!row || !list || list.scrollHeight <= list.clientHeight) return
  const [at, edge] = [row.getBoundingClientRect(), list.getBoundingClientRect()]
  if (at.top < edge.top) list.scrollTop -= edge.top - at.top
  else if (at.bottom > edge.bottom) list.scrollTop += at.bottom - edge.bottom
}

export function EntriesTab(props: EntriesTabProps) {
  return <MapWords.Provider value={COMPANY_WORDS}><Entries {...props} /></MapWords.Provider>
}

function Entries({ org, client, matches, leads, versions, notes, numbers, watches, pathOf, isExample = false }: EntriesTabProps) {
  const leadOn = useWayFromHere()
  const t = useMapText()
  const search = useShellSearch()
  const place = useMemo(() => placeOf(search), [search])
  const { filters, entry: openKey, page, make, begin } = place

  const calls = useMemo(() => companyMap(client, org.orgId), [client, org.orgId])
  const list = useMemo(() => new MapStore<CompanyFilters>(calls, keptCount('company-map'), ALL), [calls])
  const one = useMemo(() => new EntryStore({ ...calls, get: withItsCode((key) => calls.get(key)) }), [calls])
  const code = useLate(openCode, openKey !== null)
  const listed = useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot)
  const { about, entries } = listed
  useKeepPlace('company-map', about ? entries.length : keptCount('company-map'))

  const path = useCallback((to: Partial<EntriesPlace>) => pathOf(queryOf({ ...place, entry: null, page: null, make: null, ...to })), [pathOf, place])
  const hrefOf = useCallback(({ kind, id }: MapKey) => path({ entry: { kind, id } }), [path])
  const onFilters = useCallback((next: CompanyFilters) => navigateShell(path({ filters: next, entry: openKey, page }), { replace: true }), [path, openKey, page])
  const filtersText = JSON.stringify(filters)
  useEffect(() => void list.read(JSON.parse(filtersText) as CompanyFilters), [list, filtersText])

  const openText = openKey && keyText(openKey)
  const { shown, isShown, done, say: setDone, isFinished, heading, finished, decisions, move, chosen, choose, decide, change, later, isOpen } = useReview({
    list, one, openKey, hasPage: page !== null, hrefOf,
    inAddress: () => placeOf(window.location.search).entry,
    onOpen: (next) => navigateShell(pathOf(queryOf({ filters: placeOf(window.location.search).filters, entry: next, page: null, make: null })), { replace: true }),
    // whoever may not approve has nothing to decide next, and looks at what they wrote
    staysAfter: () => about?.may?.approve !== true,
  })
  // a link to a thing: its fields come together with it
  const isThing = openKey?.kind === 'thing'
  useEffect(() => { if (leads && isThing && openKey && !isShown) readAhead(leads, org.orgId, openKey.id) }, [leads, org.orgId, openText]) // eslint-disable-line react-hooks/exhaustive-deps -- once for each address
  const isNumber = openKey?.kind === 'number' && memberAllows(org, 'data.ask')
  useEffect(() => { if (numbers && isNumber && openKey && !isShown) readNumberAhead(numbers, watches, org.orgId, openKey.id) }, [numbers, org.orgId, openText]) // eslint-disable-line react-hooks/exhaustive-deps -- once for each address
  /** The entry whose form is open. */
  const [writes, setWrites] = useState<string | null>(null)
  const again = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (again.current) clearTimeout(again.current) }, [])
  useMapEvents(client, org.orgId, (event) => {
    const { key, entry } = one.getSnapshot()
    // what this person just did here has this revision already
    if (key && (event.type === 'map' || (sameKey(event, key) && event.revision !== entry?.revision))) { void one.read(); usedAgain.current(); notesAgain.current() }
    // many changes at once are one look at the list
    again.current ??= setTimeout(() => { again.current = null; void list.read(list.getSnapshot().filters) }, 400)
  })
  const isReady = about !== null
  const mayWrite = about?.may?.write === true
  useEffect(() => (isReady ? whenIdle([...restOfCode.map((one) => () => void one.ask().catch(() => {})), () => { if (mayWrite) formCode.ask().then(newCode).catch(() => {}) }]) : undefined), [isReady, mayWrite])
  // whoever comes with a link to an entry, or to the next one, sees its place in the list too
  const listing = useRef<HTMLDivElement>(null)
  const isListed = openKey !== null && entries.some((item) => sameKey(openKey, item))
  useEffect(() => { if (isListed) showInList(listing.current?.querySelector('[data-row-open]')) }, [openText, isListed])
  // whoever was sent here to decide about a change lands on it, and not on what counts today
  const isForProposals = useRef(window.location.hash === PROPOSALS)
  useEffect(() => {
    if (!isShown || !isForProposals.current) return
    isForProposals.current = false
    const later = setTimeout(() => {
      const waits = document.querySelector<HTMLElement>('[data-entry-part="proposals"]')
      if (!waits) return
      waits.tabIndex = -1
      waits.scrollIntoView({ block: 'center' })
      waits.focus({ preventScroll: true })
    })
    return () => clearTimeout(later)
  }, [isShown])
  useNameInTitle(isShown ? entryName(shown.entry!) : openKey === null || shown.error !== null ? null : undefined)

  // asked beside the entry and not after it: whoever comes with a link waits once. Nothing more is asked of one that turns out to be taken out
  const isThere = openText !== null && shown.error === null
  const asksAbout = isThere && !(isShown && shown.entry!.state === 'removed') ? openText : null
  // also of one that was taken out: what still names it has to be looked at
  const used = useUses(versions ?? null, org.orgId, isThere ? [openText] : [])
  const usedAgain = useRef(used.again)
  usedAgain.current = used.again
  const noted = useNotesOf(notes ?? null, org.orgId, asksAbout)
  const notesAgain = useRef(noted.again)
  notesAgain.current = noted.again
  /** What is known of both values of the number that is open, while a change of it waits. */
  const [seen, setSeen] = useState<ValuesSeen | null>(null)
  const mayAsk = versions !== undefined && memberAllows(org, 'data.ask')
  const sure = seen === null || seen === 'known' ? null : { says: t(`companyMap.values.anyway.${seen}`), yes: t('companyMap.values.anyway.do'), no: t('companyMap.values.anyway.wait') }
  const may = shown.entry?.may ?? about?.may ?? { write: false, approve: false }
  // the right to write can go while somebody writes: the form stays with what they wrote, which they may need elsewhere, or once the right is back
  const begun = useRef<string | null>(null)
  const newKind = page === 'new' && make !== null ? make : null
  if (newKind === null || may.write) begun.current = newKind
  const mayNotWrite = <p className="text-label" data-may-not-write="">{t('companyMap.write.mayNot')}</p>
  const roles = useMemo(() => (about?.facets.owners ?? []).flatMap(({ value }) => (value?.startsWith('role:') ? [value] : [])), [about])
  const areas = useMemo(() => (about?.facets.areas ?? []).flatMap(({ value }) => value ?? []), [about])
  /** What can be asked. A document is a source too, and nobody asks it. */
  const sources = useMemo(() => [...new Set((about?.facets.sources ?? []).flatMap(({ value }) => (value.startsWith('document ') || value.startsWith('person ') ? [] : sourceKey(value))))], [about])
  const waiting = about ? waitingOf(about) : 0
  const gone = about?.facets.owners.find(({ value }) => value === COMPANY_MAP_OWNER_GONE)?.count ?? 0
  useSayFacts(about && { entries: entriesOf(about), waiting: about.may?.write || about.may?.approve ? waiting : null, mayWrite: about.may?.write === true })
  /** Somebody came for a group of a draft, and nothing of it waits any more. */
  const isDraftDecided = filters.draft !== null && filters.state === 'open' && filters.search === ''
  const isBeside = openKey !== null || page !== null || isFinished
  // on a phone the entry lies in the place of the list: whoever goes back finds the list where they left it
  const last = useRef<MapKey | null>(null)
  useEffect(() => {
    if (openKey !== null) last.current = openKey
    if (isBeside || last.current === null) return
    const row = listing.current?.querySelector(`[data-map-row="${CSS.escape(keyText(last.current))}"]`)
    last.current = null
    const { top = 0, bottom = 0 } = row?.getBoundingClientRect() ?? {}
    row?.scrollIntoView({ block: top < 0 || bottom > window.innerHeight ? 'center' : 'nearest' })
  }, [openKey, isBeside])
  const first = entries.find(waits) ?? entries[0]
  const back = <ShellLink href={path({})} onClick={() => setDone(null)} className={`${LINK} inline-flex min-h-6 items-center text-label-sm pointer-coarse:min-h-11`} data-map-back="">{t('companyMap.back')}</ShellLink>
  // whoever may decide has to know what their yes does, and whose yes it needs
  const isAlone = about?.settings.alone === true
  const decisionAbout = shown.entry && shown.entry.state !== 'approved' && shown.entry.state !== 'removed' && (
    <p className="text-label-sm text-secondary wrap-anywhere" data-decision-about="">{[isExample ? t('companyMap.example.decide') : t(isAlone ? 'companyMap.decide.alone' : 'companyMap.decide.needs', { count: shown.entry.approvals.needed - shown.entry.approvals.given.length }), t(shown.entry.counts ? 'companyMap.decide.untilThenOld' : 'companyMap.decide.untilThen'), ...(isExample ? [] : [t('companyMap.decide.recorded')])].join(' ')}</p>
  )
  /** The person goes on by themselves: the note about the last decision is read. */
  const go = useRef(() => { move(); setDone(null) })
  go.current = () => { move(); setDone(null) }
  return (
    <div className="flex min-h-full min-w-0 flex-col min-[50rem]:h-full min-[50rem]:flex-row" data-company-entries="" data-ready={about ? '' : undefined}>
      <div ref={listing} className={`min-w-0 flex-col min-[50rem]:flex min-[50rem]:min-h-0 min-[50rem]:w-[26rem] min-[50rem]:flex-none min-[80rem]:w-[29.5rem] min-[50rem]:border-e min-[50rem]:border-border ${isBeside ? 'hidden' : 'flex flex-1'}`} data-map-list="">
        <MapWords.Provider value={about?.may && !about.may.write && !about.may.approve ? READER_WORDS : COMPANY_WORDS}>
          <MapList
            snapshot={listed} open={openKey} hrefOf={hrefOf} onOpen={() => go.current()} onFilters={(next) => onFilters({ ...filters, ...next })} onMore={() => void list.more()} onRetry={() => void list.read(filters)}
            chosen={chosen} onChoose={may.approve ? choose : null} onLookAtChosen={() => { setDone(null); navigateShell(path({ page: 'together' })) }}
            bar={<>{filters.draft !== null && <OfDraft slug={org.slug} draft={filters.draft} isGroup={filters.group !== null} onAll={() => onFilters({ ...filters, draft: null, group: null })} />}<FiltersBar snapshot={listed} onFilters={onFilters} /></>} empty={isDraftDecided ? t('companyMap.agent.only.empty') : null} rowOf={(item, isWithOthers) => <Row item={item} isWithOthers={isWithOthers} />}
          />
        </MapWords.Provider>
      </div>
      <div className={`min-w-0 flex-1 flex-col min-[50rem]:flex min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto ${isBeside ? 'flex' : 'hidden'}`} data-map-pane="" data-keeps-place="page">
        <div role="status" data-press-result="" className="empty:sr-only">
          {done && !isFinished && (
            <p className="flex min-w-0 flex-wrap items-center gap-x-3 border-b border-border bg-fill-selected px-4 py-2 text-label-sm" data-map-done="">
              <span className="min-w-0 wrap-anywhere">{done.words}</span>{' '}
              {done.key && openKey && openText !== keyText(done.key) && <span className="text-secondary" data-map-next="">{t('studio.map.done.next')}</span>}
              {done.key && openText !== keyText(done.key) && <ShellLink href={hrefOf(done.key)} onClick={() => go.current()} className={LINK}>{t('studio.map.done.again')}</ShellLink>}
            </p>
          )}
        </div>
        {isBeside && <p className="px-4 pt-3 min-[50rem]:hidden" data-print-hide="">{back}</p>}
        {openKey && !(isShown && code) && shown.error === null && <LoadingRows label={t('companyMap.loading')} className="p-4" />}
        {openKey && shown.error !== null && <div className="p-4" data-entry-problem="">{isLoadFailure(shown.error) ? <PartNotLoaded /> : <Problem error={shown.error} onRetry={() => void one.read()} reading={shown.reading} />}</div>}
        {openKey && isShown && code && (
          <code.EntryView
            ref={heading} isWriting={writes === openText} calls={calls} entry={shown.entry!} was={shown.was} refused={shown.refused} busy={shown.sending !== null} mayDecide={may.approve || may.write} hrefOf={hrefOf}
            card={(ref) => {
              const card = (chip: ReactNode = null, below: ReactNode = null) => (
                <code.EntryCard
                  entry={shown.entry!} calls={calls} heading={ref} hrefOf={hrefOf} chip={chip} usedBy={used.value && !used.isOther ? t('companyMap.uses.places', { count: code.placesIn(used.value), number: formatNumber(code.placesIn(used.value)) }) : versions && used.error === null ? <><span aria-hidden="true">…</span><span className="sr-only">{t('companyMap.uses.loading')}</span></> : undefined}
                  area={<code.AreaFact key={openText} area={shown.entry!.area} areas={areas} busy={shown.sending !== null} onSay={may.write && shown.entry!.state !== 'removed' ? (area) => void decide(shown.entry!, { decision: 'area', revision: shown.entry!.revision, area }) : null} />}
                  {...(may.write && shown.entry!.state !== 'removed' && { onAnswer: (field) => decisions.current?.change(field) })}
                >{below}</code.EntryCard>
              )
              const { kind, id, revision, state, counts } = shown.entry!
              if (kind === 'match' && matches && matchCode.now) return <matchCode.now.MatchOfEntry key={openText} entry={shown.entry!} client={matches} orgId={org.orgId} calls={calls} hrefOf={hrefOf} mayWrite={may.write} onChanged={() => { void one.read(); void list.read(list.getSnapshot().filters) }} card={card} />
              if (kind === 'thing' && leads && thingCode.now && state !== 'removed') {
                return <>{card()}<thingCode.now.LeadingFields key={openText} entry={shown.entry!} client={leads} orgId={org.orgId} busy={shown.sending !== null} mayApprove={isAlone && may.approve} onDecide={(content, approve) => change(content, approve, true)} /></>
              }
              return <>{card(null, kind === 'number' && counts && numbers && memberAllows(org, 'data.ask') && <code.SplitBy key={openText} id={id} revision={revision} orgId={org.orgId} client={numbers} />)}{kind === 'number' && versions && mayAsk && state !== 'removed' && <code.WhatItChanges key={`${openText} ${revision}`} entry={shown.entry!} client={versions} orgId={org.orgId} isOpen onSeen={setSeen} />}{kind === 'number' && counts && watches && numberCode.now && memberAllows(org, 'data.ask') && <numberCode.now.NumberAtWork key={`${openText} watched`} place={{ orgId: org.orgId, slug: org.slug, client: watches, isPersonal: org.personal }} id={id} title={shown.entry!.title} revision={revision} hasRows={typeof shown.entry!.content.object === 'string'} />}</>
            }}
            uses={!versions ? <p className="text-secondary">{t('companyMap.uses.notKnown')}</p> : (
              <>
                <code.Uses read={used} hrefOf={(path) => `/o/${encodeURIComponent(org.slug)}${path}`} />
                {(shown.entry!.counts || shown.entry!.approved) && <p><ShellLink href={mapPath(org.slug, 'versions', versionsQuery({ entry: openText }))} className={`${LINK} ${THUMB}`} data-entry-versions="">{t('companyMap.uses.versions')}</ShellLink></p>}
              </>
            )}
            {...(notes && shown.entry!.state !== 'removed' && { from: <code.FromNotes key={openText} entry={shown.entry!} read={noted} client={notes} orgId={org.orgId} allHref={notesPath(org.slug, { entry: openText })} onChanged={() => void one.read()} /> })}
            sayProblem={(problem) => problemCode.now?.problemWords(t, shown.entry!.kind, shown.entry!.content, problem) ?? problem.message} keptIn={<code.AsFile entry={shown.entry!} />}
            givenFrom={(from) => <p className="text-label-sm"><code.GivenFrom {...from} /></p>}
            onDecide={(body) => void decide(shown.entry!, body)} onSeen={() => { one.seen(); heading.current?.focus() }}
            {...(may.write && shown.entry!.state !== 'removed' && { onAnswer: (field: string | null) => decisions.current?.change(field) })}
          >
            {(may.approve || may.write || writes === openText) && (
              <code.Decisions
                ref={decisions} key={`${openText} ${shown.entry!.revision}`} entry={shown.entry!} sending={shown.sending} calls={calls} client={client} orgId={org.orgId} roles={roles} may={may} sure={sure} about={decisionAbout} onOpen={(isForm) => setWrites(isForm ? openText : null)}
                formOf={({ entry, first: before, about: wanted, onWrite, ...props }) => {
                  if (!isCompanyKind(entry.kind)) return null
                  const both = props.isOlder && before?.whole && before.from && before.text === null ? code.bothOf(before.from, entry.content, before.whole) : null
                  return (<>
                    {!may.write && mayNotWrite}
                    <code.ChangeForm
                      {...props} kind={entry.kind} id={entry.id} was={entry.content} names={entry.names} sources={sources} source={entry.sources.flatMap((one) => (one.startsWith('database ') ? [sourceKey(one)] : []))[0] ?? ''} onSource={null} calls={calls} tryIt={calls.tryIt} about={wanted} mayApprove={isAlone && may.approve}
                      first={before ? { content: both?.content ?? { ...(before.whole ?? entry.content) }, text: before.text } : null} meanwhile={both}
                      onWrite={(writing: Writing | null) => onWrite?.(writing && { whole: writing.content, values: [], text: writing.text, from: entry.content })}
                    />
                  </>)
                }}
                onDecide={(body) => void decide(shown.entry!, body)} onChange={(content, approve) => void change(shown.entry!.sources.length === 0 ? { ...content, source: code.fromPerson(sessionStore.snapshot().session?.user) } : content, approve)} onLater={later}
              />
            )}
          </code.EntryView>
        )}
        {page === 'new' && about && !may.write && <div className="px-4 pt-4">{mayNotWrite}</div>}
        <Suspense fallback={<LoadingRows label={t('companyMap.loading')} className="p-4" />}>
          {page === 'together' && (
            <TogetherPage
              items={[...chosen.values()]} calls={calls} hrefOf={hrefOf} onTakeOut={(some) => choose(some, false)}
              onApproved={({ approved }) => {
                choose([...chosen.values()].filter((item) => approved.some((key) => sameKey(key, item))), false)
                setDone({ words: t('studio.map.done.together', { count: approved.length }), key: null })
                void list.read(list.getSnapshot().filters)
                if (!isOpen()) return
                // the person may look at one of the entries by now
                const now = placeOf(window.location.search)
                if (now.page === 'together') navigateShell(pathOf(queryOf({ ...now, page: null })), { replace: true })
              }}
            />
          )}
          {page === 'new' && may.write && make === null && <ChooseKind without={matches ? null : 'match'} hrefOf={(kind) => path({ page: 'new', make: kind })} />}
          {newKind !== null && begun.current === newKind && (
            <NewEntry
              key={begin ? `${make} ${begin.source} ${begin.table}` : make} kind={newKind} begin={begin} calls={calls} client={client} orgId={org.orgId} roles={roles} areas={areas} sources={sources} mayApprove={isAlone && may.approve} hrefOf={hrefOf}
              onCancel={() => navigateShell(path({}), { replace: true })}
              onMade={(entry, approve) => {
                setDone({ words: t('companyMap.write.saved', { name: entryName(entry) }), key: null })
                void list.read(list.getSnapshot().filters)
                // the form goes before the entry is read: without it the keyboard stays in the list, at "Show more"
                move()
                leadOn(hrefOf(entry), { replace: true })
                if (approve && entry.blocks.length === 0) void decide(entry, { decision: 'approve', seen: entry.digest, revision: entry.revision })
              }}
            />
          )}
        </Suspense>
        {openKey === null && page === null && about && (
          <EmptyState icon={MapIcon} data-map-start={waiting}>
            <h2 ref={finished} tabIndex={-1} className="text-label-lg font-semibold outline-none">{done ? done.words : t('companyMap.start.title')}</h2>
            <p className="max-w-md text-label text-secondary">{waiting === 0 ? t('studio.map.start.nothing') : isFinished && isDraftDecided ? t('companyMap.agent.only.rest', { count: waiting, number: formatNumber(waiting) }) : t(may.approve ? 'companyMap.start.waiting' : 'companyMap.start.waitingView', { count: waiting, number: formatNumber(waiting) })}</p>
            {!done && <p className="max-w-md text-label-sm text-secondary">{t('companyMap.start.about')}</p>}
            {!done && may.write && gone > 0 && filters.state === 'all' && filters.owner === null && <p className="max-w-md text-label-sm"><ShellLink href={path({ filters: { ...ALL, owner: COMPANY_MAP_OWNER_GONE } })} className={LINK} data-map-gone={gone}>{t('companyMap.start.gone', { count: gone, number: formatNumber(gone) })}</ShellLink></p>}
            {first && <PrimaryButton onClick={() => { go.current(); navigateShell(hrefOf(first)) }} data-map-begin="">{t(may.approve && waiting > 0 ? 'studio.map.start.begin' : 'studio.map.start.look')}</PrimaryButton>}
            {isFinished && filters.draft !== null && <p><ShellLink href={mapPath(org.slug, `drafts/run/${filters.draft}`)} className={`${LINK} ${THUMB}`} data-to-draft="">{t('companyMap.agent.toDraft')}</ShellLink></p>}
            {isFinished && <p className="min-[50rem]:hidden">{back}</p>}
          </EmptyState>
        )}
      </div>
    </div>
  )
}

/** Somebody came here to decide on what the agent wrote: the list shows only that, and says so. */
function OfDraft({ slug, draft, isGroup, onAll }: { slug: string; draft: string; isGroup: boolean; onAll(): void }) {
  const t = useMapText()
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-accent-tint px-3 py-2 text-label-sm sm:px-4" data-of-draft={draft}>
      <span className="min-w-0 flex-1">{t(isGroup ? 'companyMap.agent.only.group' : 'companyMap.agent.only.draft')}</span>
      <ShellLink href={mapPath(slug, `drafts/run/${draft}`)} className={LINK}>{t('companyMap.agent.toDraft')}</ShellLink>
      <button type="button" onClick={onAll} className={`${LINK} rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent`} data-of-all="">{t('companyMap.agent.only.all')}</button>
    </p>
  )
}
