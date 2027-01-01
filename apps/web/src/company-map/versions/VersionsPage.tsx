/**
 * The tab Versions of the company map (CMP-7, docs/cloud/company-map-versions.md): every approval made a version. The list is on one side, and on the other
 * what is different between two of them, what that does to a number, who uses it, and the way back.
 */
import { History } from 'lucide-react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { memberAllows, type CompanyMapVersionChange, type CompanyMapVersionMark } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { type CurrentOrg, useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch, useWayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useAnswer } from '../../cloud/use-answer'
import { EmptyState } from '../../studio/EmptyState'
import { CARD } from '../../studio/layout'
import { MoreButton } from '../../studio/changes/parts'
import { entriesOf, waitingOf } from '../../studio/ontology/map-store'
import { MapWords, useMapText } from '../../studio/ontology/map-text'
import { FIELD, LINK, Problem } from '../../studio/ontology/parts'
import { CHIP } from '../Chips'
import { useSayFacts } from '../facts'
import { useMapEvents, type EventsClient } from '../live'
import { companyMap, type MapClient } from '../map'
import { mapPath } from '../paths'
import { COMPANY_WORDS } from '../words'
import { BackDialog } from './BackDialog'
import { ChangedEntry } from './ChangedEntry'
import { BEFORE_ALL, THUMB, versionsPlaceOf, versionsQuery, type VersionsPlace } from './place'
import { Uses } from './Uses'
import { useChanges, useSeldom, useUses, useVersions, type VersionsClient } from './use-versions'
import { VersionList } from './VersionList'
import { pairName, shortVersion, versionName } from './words'
import { useMoreAgain } from '../../shell/kept-place'

/** What projects of Studio have of the map (CMP-5). Read after the page: most people came for the versions. */
const ProjectsOfMap = lazyPart(() => import('../../studio/company-map/ProjectsOfMap'), { isQuiet: true })

/** As many changed entries stand open. With more, each of them opens with a press. */
const OPEN = 3
/** The uses of so many entries are asked at once (`COMPANY_MAP_VERSION_LIMITS.asked`). */
const ASKED = 50

export type VersionsPageClient = VersionsClient & MapClient & EventsClient

export default function VersionsPage() {
  const org = useCurrentOrg()
  return <MapWords.Provider value={COMPANY_WORDS}><Versions key={org.orgId} org={org} client={platform as typeof platform & VersionsPageClient} /></MapWords.Provider>
}

export function Versions({ org, client }: { org: CurrentOrg; client: VersionsPageClient }) {
  const leadOn = useWayFromHere()
  const t = useMapText()
  const { orgId, slug } = org
  const search = useShellSearch()
  const place = useMemo(() => versionsPlaceOf(search), [search])
  const list = useVersions(client, orgId, place.entry)
  useMoreAgain('map-versions', list.value?.versions.length ?? null, list.value?.next && !list.isMore && list.moreError === null ? list.more : null)
  // at the same time as the list, and not after it
  const changes = useChanges(client, orgId, place)
  const facts = useAnswer(orgId, (signal) => client.call('companyMap.list', { params: { orgId }, query: { limit: 1 } }, { signal }))
  const waiting = facts.value ? waitingOf(facts.value) : 0
  useSayFacts(facts.value && { entries: entriesOf(facts.value), waiting: facts.value.may?.write || facts.value.may?.approve ? waiting : null, mayWrite: facts.value.may?.write === true })
  /** Another version may count by now. Many changes at once are one look. */
  const [turn, setTurn] = useState(0)
  const look = useRef(() => {})
  look.current = () => { list.again(); facts.again(); setTurn((last) => last + 1) }
  const again = useSeldom(useCallback(() => look.current(), []))
  useMapEvents(client, orgId, again)

  const hrefOf = (to: Partial<VersionsPlace>) => mapPath(slug, 'versions', versionsQuery({ entry: place.entry, ...to }))
  const [done, setDone] = useState<string | null>(null)
  const versions = list.value?.versions ?? []
  // an address with a moment between two versions means the one that counted then
  const open = place.to === null ? versions[0] : versions.find(({ version }) => version.at <= place.to!)
  const isBeside = place.to !== null || place.from !== null

  if (list.error !== null) return <div className="p-4 sm:p-6"><Problem error={list.error} onRetry={list.again} reading={list.reading} /></div>
  if (!list.value) return <LoadingRows label={t('companyMap.loading')} className="p-4 sm:p-6" />
  if (versions.length === 0 && place.entry === null) {
    // whoever only reads does not see what lies in sources that they may not ask, so nobody tells them that there is nothing
    if (!memberAllows(org, 'company_map.write') && !memberAllows(org, 'company_map.approve')) return <EmptyState icon={History} data-versions-none=""><p className="max-w-md text-label">{t('companyMap.find.nothingForYou')}</p></EmptyState>
    return (
      <EmptyState icon={History} data-versions-none="">
        <h2 className="text-label-lg font-semibold">{t('companyMap.versions.none')}</h2>
        <p className="max-w-md text-label text-secondary">{t('companyMap.versions.noneAbout')}</p>
        <ShellLink href={mapPath(slug, 'entries')} className={SECONDARY_BUTTON_CLASS}>{t('companyMap.versions.toEntries')}</ShellLink>
      </EmptyState>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-4 p-3 sm:p-5" data-versions-page="" data-versions-turn={turn}>
      <div role="status" data-press-result="" className="empty:hidden">{done !== null && <p className="rounded-lg bg-fill-selected px-4 py-2 text-label-sm" data-went-back="">{done}</p>}</div>
      {place.entry !== null && (
        <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm" data-versions-of={place.entry}>
          <span className="min-w-0 wrap-anywhere">{t('companyMap.versions.only', { name: nameIn(versions, place.entry) })}</span> <ShellLink href={mapPath(slug, 'versions')} className={`${LINK} ${THUMB}`}>{t('companyMap.versions.every')}</ShellLink>
        </p>
      )}
      {versions.length === 0 ? <p className="text-label">{t('companyMap.versions.noneOfEntry')}</p> : (
        <div className="flex min-w-0 flex-col gap-4 min-[56rem]:flex-row min-[56rem]:items-start">
          <div className={`min-w-0 min-[56rem]:block min-[56rem]:w-80 min-[56rem]:flex-none ${isBeside ? 'hidden' : ''}`}>
            <VersionList list={list.value} open={open?.version.at ?? null} hrefOf={(at) => hrefOf({ to: at })} isMore={list.isMore} moreError={list.moreError} onMore={list.more} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <p className={`min-[56rem]:hidden ${isBeside ? '' : 'hidden'}`}><ShellLink href={hrefOf({})} className={`${LINK} ${THUMB} text-label-sm`} data-versions-back="">{t('companyMap.versions.back')}</ShellLink></p>
            {/* a narrow page has the list first, and a comparison in its place once somebody opens a version */}
            <div className={`min-[56rem]:contents ${isBeside ? 'contents' : 'hidden'}`}>
              <Comparison
                key={`${place.entry} ${place.from} ${place.to}`} org={org} client={client} place={place} read={changes} versions={versions.map(({ version }) => version)} now={versions.find(({ isNow }) => isNow)?.version ?? null} turn={turn}
                isLast={list.value.next === null} onOlder={list.more} isOlder={list.isMore} hrefOf={hrefOf} onOld={() => look.current()}
                onWent={(version, waits) => { setDone(t(waits ? 'companyMap.goBack.doneWaits' : 'companyMap.goBack.done', { version })); look.current(); leadOn(hrefOf({})) }}
              />
            </div>
            {/* what counts now is what a project can take: beside an older version it would speak of another one */}
            {place.to === null && place.entry === null && memberAllows(org, 'studio.project.view') && <Suspense><ProjectsOfMap client={client} turn={turn} onChanged={again} /></Suspense>}
          </div>
        </div>
      )}
    </div>
  )
}

const nameIn = (versions: readonly { entries: readonly { kind: string; id: string; title: string }[] }[], name: string): string => {
  for (const { entries } of versions) for (const { kind, id, title } of entries) if (`${kind}/${id}` === name) return title
  return name.slice(name.indexOf('/') + 1)
}

interface ComparisonProps {
  org: CurrentOrg
  client: VersionsPageClient
  place: VersionsPlace
  read: ReturnType<typeof useChanges>
  /** Those of the list, the last one first. */
  versions: readonly CompanyMapVersionMark[]
  now: CompanyMapVersionMark | null
  turn: number
  isLast: boolean
  isOlder: boolean
  onOlder(): void
  hrefOf(to: Partial<VersionsPlace>): string
  onOld(): void
  /** What the version is called that counts again. */
  onWent(version: string, waits: boolean): void
}

function Comparison({ org, client, place, read, versions, now, turn, isLast, isOlder, onOlder, hrefOf, onOld, onWent }: ComparisonProps) {
  const t = useMapText()
  const { orgId, slug } = org
  // what counts now can be another version by now
  const { again } = read
  const calls = useMemo(() => companyMap(client, orgId), [client, orgId])
  const shown = read.value
  const entries = shown?.entries ?? []
  const names = entries.slice(0, ASKED).map(({ kind, id }) => `${kind}/${id}`)
  const uses = useUses(client, orgId, names)
  // who uses these entries, and whether they are behind, can be something else with the same names
  const usesAgain = uses.again
  const before = useRef(turn)
  useEffect(() => { if (before.current !== turn) { before.current = turn; again(); usesAgain() } }, [turn, again, usesAgain])
  const [back, setBack] = useState<{ to: CompanyMapVersionMark; only: CompanyMapVersionChange | null } | null>(null)

  if (read.error !== null) return <section className={CARD}><Problem error={read.error} onRetry={read.again} reading={read.reading} /></section>
  if (!shown) return <section className={CARD}><LoadingRows label={t('companyMap.loading')} /></section>
  const { from, to, total } = shown
  if (!to) return <section className={CARD}><p className="text-label">{t('companyMap.versions.nothingThen')}</p></section>
  const count = Object.values(total).reduce((sum, one) => sum + one, 0)
  const isNow = now !== null && to.at === now.at
  /** From the one that counts somebody wants back to the one before, and from an older one to that one. */
  const target = isNow ? from : to
  const mayGoBack = memberAllows(org, 'company_map.approve') && now !== null && target !== null && (isNow ? count > 0 : true)
  const first = entries.find(({ kind, became, altersNumbers }) => kind === 'number' && altersNumbers && became !== 'gone')
  const older = versions.filter(({ at }) => at < to.at)
  const isListed = from === null || older.some(({ at }) => at === from.at)
  return (
    <>
      <section className={CARD} aria-labelledby="versions-pair" data-comparison={`${from?.number ?? ''}-${to.number ?? ''}`}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <h2 id="versions-pair" className="min-w-0 text-title font-semibold wrap-anywhere">{pairName(t, from, to)}</h2>
          {mayGoBack && <SecondaryButton onClick={() => setBack({ to: target!, only: null })} data-go-back={target!.number ?? target!.at}>{t('companyMap.goBack.to', { version: shortVersion(target!) })}</SecondaryButton>}
        </div>
        {to.number !== null && !isNow && <p className="text-label-sm text-secondary" data-version-time="">{t('companyMap.versions.began', { version: versionName(t, to), time: formatDateTime(to.at) })}</p>}
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-label-sm">
          <label className="flex min-w-0 flex-wrap items-center gap-2"><span className="text-secondary">{t('companyMap.versions.compareWith')}</span>
            <select
              value={from?.at ?? BEFORE_ALL} onChange={({ target: { value } }) => navigateShell(hrefOf({ from: value, to: place.to }))} className={`${FIELD} min-h-9 max-w-full pointer-coarse:min-h-11`} data-compare-with=""
            >
              {!isListed && <option value={from!.at}>{versionName(t, from!)}</option>}
              {older.map((one) => <option key={one.at} value={one.at}>{versionName(t, one)}</option>)}
              <option value={BEFORE_ALL}>{t('companyMap.versions.beforeAll')}</option>
            </select>
          </label>
          {!isLast && <button type="button" onClick={onOlder} disabled={isOlder} className={`${LINK} ${THUMB} rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50`} data-compare-older="">{t('companyMap.versions.older')}</button>}
          {count > OPEN && <Totals total={total} />}
        </div>
        {count === 0 && <p className="text-label text-secondary" data-no-change="">{t('companyMap.versions.noChange')}</p>}
        {entries.map((change) => (
          <ChangedEntry
            key={`${from?.at} ${to.at} ${change.kind}/${change.id}`} change={change} from={from?.at ?? null} to={to.at} isNow={isNow} client={client} orgId={orgId} calls={calls} isOpen={count <= OPEN} isFirst={change === first}
            mayAsk={memberAllows(org, 'data.ask')} hrefOf={(entry) => mapPath(slug, 'entries', String(new URLSearchParams({ entry })))}
            onBack={isNow && from !== null && mayGoBack && count > 1 ? () => setBack({ to: from, only: change }) : undefined}
          />
        ))}
        {shown.next !== null && read.moreError === null && <MoreButton onMore={read.more} reading={read.isMore} className="self-start" data-changes-more="">{t('companyMap.versions.moreChanges', { count: count - entries.length, number: formatNumber(count - entries.length) })}</MoreButton>}
        {read.moreError !== null && <Problem error={read.moreError} onRetry={read.more} reading={read.isMore} />}
      </section>
      {count > 0 && (
        <section className={CARD} aria-labelledby="versions-uses" data-who-uses="">
          <h2 id="versions-uses" className="text-label-lg font-semibold">{t('companyMap.part.uses')}</h2>
          {count > names.length && <p className="text-label-sm text-secondary">{t('companyMap.uses.ofFirst', { count: names.length, number: formatNumber(names.length) })}</p>}
          <Uses read={uses} hrefOf={(path) => `/o/${encodeURIComponent(slug)}${path}`} />
        </section>
      )}
      {back !== null && now !== null && (
        <BackDialog
          client={client} orgId={orgId} to={back.to} now={now} only={back.only} onClose={() => setBack(null)} onOld={onOld}
          onWent={({ waits }) => { const { to: went } = back; setBack(null); onWent(versionName(t, went), waits) }}
        />
      )}
    </>
  )
}

/** How many there are of each, where they do not all stand open. */
function Totals({ total }: { total: Readonly<Partial<Record<CompanyMapVersionChange['became'], number>>> }) {
  const t = useMapText()
  return (
    <span className="flex min-w-0 flex-wrap gap-1.5" data-changed-total="">
      {(['changed', 'new', 'outdated', 'gone'] as const).flatMap((became) => (total[became] ? [<span key={became} className={`${CHIP} bg-sunken text-secondary`}>{t(`companyMap.versions.total.${became}`, { count: total[became], number: formatNumber(total[became]) })}</span>] : []))}
    </span>
  )
}
