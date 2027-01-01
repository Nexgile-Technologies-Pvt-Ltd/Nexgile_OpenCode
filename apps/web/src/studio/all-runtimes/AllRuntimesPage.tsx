/**
 * One page over all connected Runtimes, `/o/:orgSlug/studio/all-runtimes` (OBS-5, docs/agents/all-runtimes.md): what works where, what it costs,
 * what waits for a person, and who answers for it. The numbers are what each Runtime told; nothing of a case is here. The days and the words of
 * the search stand in the address. A number that a Runtime does not tell has its reason in its place.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ChartColumn, Download, Search, Server } from 'lucide-react'
import { memberAllows, type PlatformClient, STUDIO_ALL_RUNTIMES_DAYS, STUDIO_ALL_RUNTIMES_LIMITS as L, type StudioAllRuntimes } from '@nexgile/platform-client'
import { LookFor } from '@nexgile/ui/look-for'
import { browserTimeZone, formatDay, formatNumber } from '../../format'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { saveBlobAs } from '../../settings/audit-export'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useFlagOffByDefault } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { useTypedSearch } from '../../shell/use-typed-search'
import { fileNameOf } from '../../specs/file-name'
import { spreadsheetQuery } from '../../specs/spreadsheet'
import { MoreButton, Problem } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { STUDIO_PAGE } from '../layout'
import { studioAllRuntimesPath, studioBuildersPath, studioPath, studioRuntimesPath, studioUsePath } from '../paths'
import { FIELD, LABEL, Refused, useStep } from '../release/parts'
import { useHasUnits } from '../units/parts'
import { useWhileOn } from '../while-on'
import { Behind, Nobody } from './Behind'
import { Lines } from './Lines'
import { MondayEmail, MondaySaid, useMondayEmail } from './MondayEmail'
import { Sums } from './Sums'
import { lacks, linesWith } from './words'
import { useKeptMost } from '../kept-place'

/** `download`: the file with all lines. */
export type AllRuntimesClient = StudioClient & Pick<PlatformClient, 'download'>

export interface Asked {
  days: number
  search: string
}
const DAYS = 7
/** A Runtime tells its numbers about every half minute. */
const REFRESH_MS = 60_000
/** Lines that show at first, and with each "more". */
const SHOWN = 100
/** With fewer lines nobody searches. */
const SEARCH_FROM = 8

export function askedOf(query: string): Asked {
  const params = new URLSearchParams(query)
  const days = Number(params.get('days'))
  return { days: (STUDIO_ALL_RUNTIMES_DAYS as readonly number[]).includes(days) ? days : DAYS, search: startOf(params.get('search') ?? '', 200) }
}
export const askedPath = (orgSlug: string, { days, search }: Asked): string => studioAllRuntimesPath(orgSlug, { days: days === DAYS ? undefined : String(days), search: search || undefined })

export interface AllRuntimesViewProps {
  client: AllRuntimesClient
  orgId: string
  orgSlug: string
  /** Nothing is left out for this person. Everybody else reads that something can be missing, also where nothing is: so nobody learns of a project that is shut to them. */
  seesAll: boolean
  asked: Asked
  onAsked(next: Asked): void
  page: StudioAllRuntimes | null
  /** `page` is about other days than the chosen ones, which are being read, or could not be. */
  isOther: boolean
  error: unknown
  reading: boolean
  now: number
  onRetry(): void
}

export function AllRuntimesView({ client, orgId, orgSlug, seesAll, asked, onAsked, page, isOther, error, reading, now, onRetry }: AllRuntimesViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.allRuntimes.title')
  const [words, setWords] = useTypedSearch(asked.search, (search) => onAsked({ ...asked, search }))
  const csv = useStep()
  const email = useMondayEmail(client, orgId)
  const hasUnits = useHasUnits()
  const hasRegistry = useFlagOffByDefault('studio.gaps.lib', orgId) === 'on'
  const hasRules = useFlagOffByDefault('studio.gaps.saf', orgId) === 'on'
  const found = useMemo(() => linesWith(page?.lines ?? [], asked.search), [page, asked.search])
  const [shown, setShown] = useKeptMost('all-runtimes', SHOWN, asked.search)
  const isNone = page !== null && page.lines.length === 0
  const save = () => void csv.run('csv', async () => {
    const res = await client.download('studio.allRuntimes.csv', { params: { orgId }, query: { days: asked.days, timeZone: browserTimeZone() ?? 'UTC', ...spreadsheetQuery() } })
    saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), 'runtimes.csv'))
  })
  return (
    <div className={STUDIO_PAGE} data-all-runtimes={page?.lines.length} data-ready={page && !reading && !isOther ? asked.days : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioPath(orgSlug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.project.back')}</ShellLink>
        <div className="flex w-full min-w-0 flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-1 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.allRuntimes.title')}</h1>
            <p className={PAGE_DESCRIPTION}>{t('studio.allRuntimes.intro')}</p>
          </div>
          {page && !isNone && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <label htmlFor={`${id}-days`} className="sr-only">{t('studio.allRuntimes.days')}</label>
              <select id={`${id}-days`} value={asked.days} onChange={({ target }) => onAsked({ ...asked, days: Number(target.value) })} className={`${FIELD} h-10 max-[30rem]:h-11`} data-days="">
                {STUDIO_ALL_RUNTIMES_DAYS.map((days) => <option key={days} value={days}>{t('studio.allRuntimes.lastDays', { count: days })}</option>)}
              </select>
              <SecondaryButton onClick={save} disabled={csv.busy !== null} aria-busy={csv.busy !== null} className={HEADER_ACTION} data-all-runtimes-csv=""><Download aria-hidden="true" className="size-4 shrink-0" />{t(csv.busy ? 'studio.registry.csv.busy' : 'studio.registry.csv.save')}</SecondaryButton>
              <ShellLink href={studioUsePath(orgSlug)} className={`${SECONDARY_BUTTON_CLASS} ${HEADER_ACTION}`} data-all-runtimes-use=""><ChartColumn aria-hidden="true" className="size-4 shrink-0" />{t('studio.use.open')}</ShellLink>
              <MondayEmail email={email} />
            </div>
          )}
          {isNone && <ShellLink href={studioBuildersPath(orgSlug)} className={`${SECONDARY_BUTTON_CLASS} ${HEADER_ACTION}`} data-all-runtimes-builders=""><ChartColumn aria-hidden="true" className="size-4 shrink-0" />{t('studio.builders.title')}</ShellLink>}
        </div>
      </header>
      <Refused error={csv.error} />
      <Refused error={email.error} />
      <MondaySaid email={email} />
      {error !== null && <Problem error={error} reading={reading} onRetry={onRetry} />}
      {!page && error === null && <LoadingRows label={t('studio.allRuntimes.reading')} />}
      {isNone && (
        <section aria-labelledby={`${id}-none`} className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-raised px-4 py-10 text-center shadow-lift-1" data-all-runtimes-none="">
          <span className="grid size-12 place-items-center rounded-2xl border border-accent/15 bg-accent-tint text-accent"><Server aria-hidden="true" className="size-6" strokeWidth={1.75} /></span>
          <h2 id={`${id}-none`} className="text-label-lg font-semibold">{t('studio.allRuntimes.noneTitle')}</h2>
          <p className="max-w-md text-label text-secondary">{t('studio.allRuntimes.noneText')}</p>
          <ShellLink href={studioRuntimesPath(orgSlug)} className="inline-flex min-h-6 items-center text-label font-medium text-accent hover:text-foreground">{t('studio.allRuntimes.toRuntimes')}</ShellLink>
        </section>
      )}
      {page && !isNone && !(isOther && error !== null) && (
        <div aria-busy={isOther || undefined} className={`flex min-w-0 flex-col gap-4 sm:gap-7 ${isOther ? 'opacity-60' : ''}`} data-all-runtimes-numbers="">
          <Sums sums={page.sums} />
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-4 gap-y-2">
              {page.lines.length >= SEARCH_FROM || asked.search ? (
                <div className="flex w-full min-w-0 flex-col gap-1 sm:w-80">
                  <label htmlFor={`${id}-search`} className={LABEL}>{t('studio.allRuntimes.search')}</label>
                  <span className="relative flex min-w-0"><Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" /><LookFor id={`${id}-search`} value={words} maxLength={200} onLook={setWords} className={`${FIELD} h-9 w-full ps-8`} data-lines-search="" /></span>
                </div>
              ) : <span />}
              <p role="status" className="text-label-sm text-secondary" data-lines-found={found.length}>
                {asked.search ? t('studio.allRuntimes.found', { count: found.length, number: formatNumber(found.length), all: formatNumber(page.lines.length) }) : t('studio.allRuntimes.count', { count: found.length, number: formatNumber(found.length) })}
              </p>
            </div>
            {found.length === 0
              ? <p className="text-label" data-lines-none="">{t('studio.allRuntimes.foundNone')}</p>
              : <Lines lines={found.slice(0, shown)} orgSlug={orgSlug} now={now} hasUnits={hasUnits} days={asked.days} from={page.from} />}
            {found.some(({ runtime }) => runtime.console !== null) && <p className="text-label-sm text-secondary" data-lines-console="">{t('studio.allRuntimes.toConsole')}</p>}
            {found.length > shown && <MoreButton reading={false} onMore={() => setShown(shown + SHOWN)} className="self-center" data-lines-more="">{t('studio.allRuntimes.showMore')}</MoreButton>}
            <ul role="list" className="flex min-w-0 flex-col gap-0.5 text-label-sm text-secondary" data-lines-notes="">
              <li>{t('studio.allRuntimes.note.days', { from: formatDay(page.from) })}</li>
              <li>{t('studio.allRuntimes.note.tests')}</li>
              <li>{t('studio.allRuntimes.note.marks', { percent: L.manyFailed, quality: L.lowQuality })}</li>
              {!seesAll && <li data-note="seen">{t('studio.allRuntimes.note.seen')}</li>}
              {lacks(page.lines, 'not_known') && <li data-note="not_known">{t('studio.allRuntimes.note.notKnown')}</li>}
              {lacks(page.lines, 'kept_back') && <li data-note="kept_back">{t('studio.allRuntimes.note.keptBack')}</li>}
              {page.moreLines > 0 && <li data-note="more">{t('studio.allRuntimes.note.more', { count: page.moreLines, number: formatNumber(page.moreLines) })}</li>}
              {page.reading > 0 && <li data-note="reading">{t('studio.allRuntimes.note.reading', { count: page.reading, number: formatNumber(page.reading) })}</li>}
            </ul>
          </div>
          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
            <Nobody page={page} orgSlug={orgSlug} seesAll={seesAll} hasRegistry={hasRegistry} />
            <Behind page={page} orgSlug={orgSlug} seesAll={seesAll} hasRules={hasRules} />
          </div>
        </div>
      )}
    </div>
  )
}

function OpenAllRuntimes({ client }: { client: AllRuntimesClient }) {
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const query = useShellSearch()
  const asked = useMemo(() => askedOf(query), [query])
  const { days } = asked
  const { value, error, reading, again } = useRead(useCallback((signal: AbortSignal) => client.call('studio.allRuntimes.get', { params: { orgId }, query: { days } }, { signal }), [client, orgId, days]))
  // What was read last stays while it is read again, and when that fails. The numbers of other days stay, dimmed, only until the chosen ones came;
  // when those cannot be read, only the choice of the days stays
  const [kept, setKept] = useState<{ days: number; page: StudioAllRuntimes | null; tried: number; error: unknown; at: number }>({ days, page: null, tried: days, error: null, at: 0 })
  useEffect(() => {
    if (!reading) setKept((last) => ({ days: value ? days : last.days, page: value ?? last.page, tried: days, error, at: serverNow() }))
  }, [reading, value, error, days])
  usePeriodicRefresh(() => {
    if (!reading) again()
  }, REFRESH_MS)
  const off = useWhileOn(kept.error, orgId)
  if (off) return off
  return (
    <AllRuntimesView
      client={client} orgId={orgId} orgSlug={slug} seesAll={memberAllows(org, 'studio.runtime.manage')} asked={asked} onAsked={(next) => navigateShell(askedPath(slug, next), { replace: true })} page={kept.page} isOther={kept.days !== days}
      error={kept.tried === days ? kept.error : null} reading={reading} now={kept.at} onRetry={again}
    />
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function AllRuntimesPage({ client = platform }: { client?: AllRuntimesClient }) {
  return <OpenAllRuntimes key={useCurrentOrg().orgId} client={client} />
}
