/**
 * The library of decision tables, `/o/:orgSlug/studio/decision-tables` (FLW-4, docs/agents/decision-tables.md): a rule that several projects
 * use, written once. A table comes out of a project, so nothing is made here. The list stands beside the table that is open. On a narrow page,
 * each of them has the page for itself.
 */
import { startOfMaybe } from '@nexgile/agent-spec/cut'
import { useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Search, Table2 } from 'lucide-react'
import { memberAllows, STUDIO_PROJECT_LIMITS, type StudioDecisionTableInfo, type StudioDecisionTableList } from '@nexgile/platform-client'
import { LookFor } from '@nexgile/ui/look-for'
import { formatNumber } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useOpenedHeadingFocus, usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch, useWayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useTypedSearch } from '../../shell/use-typed-search'
import { useMedia } from '../../specs/hooks/use-media'
import { Problem, SaidHere } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { CARD, STUDIO_PAGE } from '../layout'
import { studioPath, studioTableLibraryPath } from '../paths'
import { FIELD } from '../release/parts'
import { useWhileOn } from '../while-on'
import { finds } from './library-words'
import { TableList } from './TableList'
import { TableView } from './TableView'
import { useEntryTitle } from '../project/title'

/** What somebody else writes or approves shows without a reload. */
const REFRESH_MS = 30_000
/** With more tables than these, the list can be searched. */
const FEW = 8
const WIDE = '(min-width: 64rem)'

const stampOf = ({ version, waiting, newest, projects, older, owner }: StudioDecisionTableInfo): string => JSON.stringify([version, waiting, newest, projects, older, owner])
const numberIn = (text: string | null): number | null => (text !== null && /^[1-9]\d{0,4}$/.test(text) ? Number(text) : null)

function Tools({ tables, search, waits, onChange }: { tables: readonly StudioDecisionTableInfo[]; search: string; waits: boolean; onChange(next: { search?: string; waits?: boolean }): void }) {
  const { t } = useTranslation()
  const [words, setWords] = useTypedSearch(search, (next) => onChange({ search: next }))
  const waiting = tables.filter((one) => one.waiting !== null).length
  const canSearch = tables.length > FEW || search !== ''
  if (!canSearch && waiting === 0 && !waits) return null
  return (
    <div role="search" aria-label={t('studio.tableLibrary.find')} className="flex min-w-0 flex-wrap items-center gap-2">
      {canSearch && (
        <div className="relative flex min-w-0 flex-1 basis-48 items-center">
          <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 size-4 text-secondary" />
          <LookFor dir="auto" aria-label={t('studio.tableLibrary.find')} placeholder={t('studio.tableLibrary.find')} maxLength={STUDIO_PROJECT_LIMITS.title} value={words} onLook={setWords} className={`${FIELD} h-9 w-full ps-8 text-label-sm max-sm:h-11`} data-find-table="" />
        </div>
      )}
      {(waiting > 0 || waits) && (
        <button type="button" aria-pressed={waits} onClick={() => onChange({ waits: !waits })} className={`inline-flex min-h-8 items-center rounded-full border px-3 py-1 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 ${waits ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-raised'}`} data-tables-waiting={waiting}>
          {t('studio.skills.waitingCount', { count: waiting, number: formatNumber(waiting) })}
        </button>
      )}
    </div>
  )
}

function OpenLibrary({ client, tableId }: { client: StudioClient; tableId: string | null }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const heading = usePageHeadingFocus()
  const query = new URLSearchParams(useShellSearch())
  const [search, waits] = [startOfMaybe(query.get('search'), STUDIO_PROJECT_LIMITS.title) ?? '', query.get('waits') === '1']
  const isWide = useMedia(WIDE)
  const { value, error, reading, again } = useRead(useCallback((signal: AbortSignal) => client.call('studio.decisionTables.list', { params: { orgId } }, { signal }), [client, orgId]))
  /** While the list is read again, the one of before stays. */
  const known = useRef<StudioDecisionTableList | null>(null)
  if (value) known.current = value
  useEntryTitle(known.current?.tables.find(({ id }) => id === tableId)?.title, t('studio.tableLibrary.title'))
  usePeriodicRefresh(again, REFRESH_MS)
  const isAlone = tableId !== null && !isWide
  const tableHeading = useOpenedHeadingFocus(tableId, isAlone)
  const off = useWhileOn(error, orgId)
  if (off) return off
  const list = known.current
  const place = { search: search || null, waits: waits ? '1' : null }
  const found = list?.tables.filter((table) => (!waits || table.waiting !== null) && (search.trim() === '' || finds(search, table))) ?? []
  const openId = tableId ?? (isWide ? found[0]?.id ?? null : null)
  const info = list?.tables.find(({ id }) => id === openId)
  const onChange = (next: { search?: string; waits?: boolean }) =>
    navigateShell(studioTableLibraryPath(slug, tableId, { search: (next.search ?? search) || null, waits: next.waits ?? waits ? '1' : null }), { replace: true })
  return (
    <div className={STUDIO_PAGE} data-table-library="" data-ready={list ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={isAlone ? studioTableLibraryPath(slug, null, place) : studioPath(slug)} className={`${PROJECT_BACK} min-h-6`} data-library-back=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t(isAlone ? 'studio.tableLibrary.back' : 'studio.project.back')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.tableLibrary.title')}</h1>
          {!isAlone && <p className={PAGE_DESCRIPTION}>{t('studio.tableLibrary.intro')}</p>}
        </div>
      </header>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!list && error === null && <LoadingRows label={t('studio.tableLibrary.loading')} />}
      {list?.tables.length === 0 && tableId === null && (
        <section className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-raised px-4 py-10 text-center shadow-lift-1" data-library-none="">
          <span className="grid size-12 place-items-center rounded-2xl border border-accent/15 bg-accent-tint text-accent"><Table2 aria-hidden="true" className="size-6" strokeWidth={1.75} /></span>
          <h2 className="text-label-lg font-semibold">{t('studio.tableLibrary.noneTitle')}</h2>
          <p className="max-w-md text-label text-secondary">{t(memberAllows(org, 'studio.package.edit') ? 'studio.tableLibrary.noneText' : 'studio.tableLibrary.noneTextView')}</p>
        </section>
      )}
      {list && (list.tables.length > 0 || tableId !== null) && (
        <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(20rem,7fr)_minmax(0,13fr)]">
          {!isAlone && (
            <section aria-label={t('studio.tableLibrary.title')} className={`${CARD} lg:sticky lg:top-4 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto`}>
              <Tools tables={list.tables} search={search} waits={waits} onChange={onChange} />
              <SaidHere>{(search !== '' || waits) && <p className="text-label-sm text-secondary" data-tables-found={found.length}>{t('studio.tableLibrary.list.found', { count: found.length, number: formatNumber(found.length), all: formatNumber(list.tables.length) })}</p>}</SaidHere>
              {found.length > 0 && <TableList tables={found} shown={openId} pathOf={(id) => studioTableLibraryPath(slug, id, place)} />}
            </section>
          )}
          {openId !== null && (
            <TableView
              key={openId} client={client} tableId={openId} stamp={info ? stampOf(info) : ''} heading={tableHeading} version={tableId === null ? null : numberIn(query.get('version'))}
              pathOf={(version) => studioTableLibraryPath(slug, openId, { ...place, version: version === null ? null : String(version) })}
              onChanged={again} onGone={() => { again(); leadOn(studioTableLibraryPath(slug, null, place)) }}
            />
          )}
        </div>
      )}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function LibraryPage({ tableId, client = platform }: { tableId: string | null; client?: StudioClient }) {
  return <OpenLibrary key={useCurrentOrg().orgId} client={client} tableId={tableId} />
}
