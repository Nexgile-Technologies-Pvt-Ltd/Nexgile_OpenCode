/**
 * A configuration table, `/o/:orgSlug/specs/:projectKey/config-tables/:tableId` (DBR-2), for everyone who reads the
 * project: where it is from and of which day, its rows as they were exported, 100 at a time, and what each import changed.
 * Who edits the project's documents imports a newer export here (**Import again**) or takes the table off the project.
 *
 * A list of feature flags (DBR-5, docs/specs/feature-flags.md) shows its flags in place of its rows, and where the code reads
 * them. A plan of batch jobs (DBR-6, docs/specs/batch-jobs.md) shows its jobs in their order, beside the code (`JobPlan.tsx`).
 *
 * A table of another project, and one that is gone, is WEB-01's not-found page.
 */
import { unlessGone } from '../specs-errors'
import { SPECS_LIST } from '../components/specs-styles'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CONFIG_TABLE_LIMITS, type ConfigTable, type ConfigTableDetail, type ConfigTableImport, type ConfigTableImported, type ConfigTableKind, type ConfigTableRow, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useWayFromHere } from '../../shell/router'
import { USES_LINK } from '../code-uses/UsesResult'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useChoicesInAddress, useTyped } from '../hooks/useInAddress'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { configTablesPath, featurePath, sourcesToCheckPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { FlagList, type ReadFlags } from './FlagList'
import { FlagReads } from './FlagReads'
import { ImportTableDialog } from './ImportTableDialog'
import { JobPlan } from './JobPlan'
import { CHANGE_KEYS, dayWords, hasColumn, importWords, rowName, tableName, tablesProblem, type Words } from './model'

const L = CONFIG_TABLE_LIMITS
const ALL_ROWS = { search: '' }

interface PageProps {
  org: CurrentOrg
  project: SpecProjectDetail
  tableId: string
  client: SpecsClient
}

export default function ConfigTablePage({ projectKey, tableId, client = platform }: { projectKey: string; tableId: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <TableView org={org} project={project} tableId={tableId} client={client} />} />
}

function TableView({ org, project, tableId, client }: PageProps) {
  const { t } = useTranslation()
  const on = useFlag('specs.config_tables', org.orgId)
  return on ? (
    <Loader org={org} project={project} tableId={tableId} client={client} />
  ) : (
    <Frame org={org} project={project} title={t('specs.configTables.title')}>
      <div data-config-off=""><Notice tone="info">{t('specs.configTables.off')}</Notice></div>
    </Frame>
  )
}

function Frame({ org, project, title, children }: Pick<PageProps, 'org' | 'project'> & { title: ReactNode; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="design" title={title}>
      <ShellLink href={configTablesPath(org.slug, project.key)} className="self-start text-label-sm hover:text-accent">{t('specs.configTables.back')}</ShellLink>
      {children}
    </ProjectFrame>
  )
}

function Loader({ org, project, tableId, client }: PageProps) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const params = { orgId: org.orgId, projectId: project.id, tableId }
  const read = useCallback((): Promise<ConfigTableDetail> => client.call('specs.configTables.get', { params: { orgId: org.orgId, projectId: project.id, tableId } }), [client, org.orgId, project.id, tableId])
  const { state, reload } = useQuietRead(read, org.orgId, project.id)
  const [open, setOpen] = useState<{ what: 'import' | 'remove'; table: ConfigTable } | null>(null)
  const [imported, setImported] = useState<ConfigTableImported | null>(null)
  const graphOn = useFlag('cloud.code_graph', org.orgId)
  const plansOn = useFlag('specs.job_plans', org.orgId)
  const readFlags = useCallback<ReadFlags>((query) => client.call('specs.configTables.flags', { params: { orgId: org.orgId, projectId: project.id, tableId }, query }), [client, org.orgId, project.id, tableId])
  const onNewer = useCallback(() => void reload(true), [reload])
  const problem = state.status === 'error' ? tablesProblem(state.error) : null
  const detail = state.status === 'ready' ? state.value : null
  useShownAs(detail?.table.name)
  if (problem?.gone) return <NotFoundPage />
  const kind = detail?.table.kind ?? 'settings'
  return (
    <Frame org={org} project={project} title={detail ? <bdi className="wrap-anywhere">{detail.table.name}</bdi> : t('specs.configTables.title')}>
      {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.configTables.loading')} />}
      {problem && <SpecsProblemNotice problem={problem} onRetry={() => void reload(false)} />}
      <div role="status" className="empty:hidden" data-config-said={imported?.import.version}>{imported && <ImportedNotice result={imported} />}</div>
      {detail && (
        <>
          <About detail={detail} checkPath={sourcesToCheckPath(org.slug, project.key)} plansOn={plansOn} onImport={() => setOpen({ what: 'import', table: detail.table })} onRemove={() => setOpen({ what: 'remove', table: detail.table })} />
          {kind === 'jobs' && !plansOn && <div data-config-plans-off=""><Notice tone="info">{t('specs.configTables.jobs.off')}</Notice></div>}
          {kind === 'flags' ? (
            <>
              <FlagList
                key={detail.table.version}
                orgId={org.orgId}
                projectId={project.id}
                version={detail.table.version}
                first={imported?.table.version === detail.table.version && imported.table.version > 1 ? 'changed' : 'all'}
                readPage={readFlags}
                featurePath={(name) => featurePath(org.slug, project.key, name)}
                onNewer={onNewer}
              />
              {graphOn && <FlagReads org={org} project={project} client={client} table={detail.table} />}
            </>
          ) : kind === 'jobs' && plansOn ? (
            <JobPlan org={org} project={project} client={client} table={detail.table} onNewer={onNewer} />
          ) : (
            <Rows key={`${detail.table.version}`} detail={detail} read={(query) => client.call('specs.configTables.get', { params, query })} onNewer={() => void reload(true)} />
          )}
          <Imports imports={detail.imports} kind={kind} />
        </>
      )}
      {open?.what === 'import' && (
        <ImportTableDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          before={open.table}
          tablePath={(id) => configTablesPath(org.slug, project.key, id)}
          onImported={(result) => {
            setImported(result)
            setOpen(null)
            // the lists open on the new version as they do at first, and not on what was looked for in the old one
            leadOn(window.location.pathname, { replace: true })
            void reload(true)
          }}
          onStale={() => void reload(true)}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.what === 'remove' && (
        <ConfirmDialog
          name="remove-config-table"
          title={t('specs.configTables.removal.title', { table: tableName(open.table) })}
          description={<p>{open.table.sources > 0 ? t('specs.configTables.removal.kept', { count: open.table.sources, sources: formatNumber(open.table.sources) }) : t('specs.configTables.removal.nothing')}</p>}
          confirmLabel={t('specs.configTables.remove')}
          busyLabel={t('specs.configTables.removal.busy')}
          danger
          describe={tablesProblem}
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            await unlessGone(client.call('specs.configTables.remove', { params }))
            leadOn(configTablesPath(org.slug, project.key), { isGone: true })
          }}
        />
      )}
    </Frame>
  )
}

/** What the import that this person just made did. */
export function ImportedNotice({ result }: { result: ConfigTableImported }) {
  const { t } = useTranslation()
  const said = importWords(result.import, result.table.kind)
  return (
    <p className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm">
      {t('specs.configTables.imported', { day: dayWords(result.table.takenOn) })} {t(said.key, said.values)}
      {result.import.version > 1 && <> {t(result.sourcesChanged === 0 ? 'specs.configTables.noSourceChanged' : 'specs.configTables.sourcesChanged', { count: result.sourcesChanged, sources: formatNumber(result.sourcesChanged) })}</>}
    </p>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-label-sm text-foreground/70">{label}</dt>
      <dd className="text-label-sm font-medium wrap-anywhere">{children}</dd>
    </div>
  )
}

/** `plansOn`: plans of batch jobs can be imported; the table of one stays while they cannot. */
export function About({ detail: { table, allowed }, checkPath, plansOn = true, onImport, onRemove }: { detail: Pick<ConfigTableDetail, 'table' | 'allowed'>; checkPath: string; plansOn?: boolean; onImport(): void; onRemove(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const when = formatDateTime(table.importedAt)
  const mayImport = allowed.includes('import') && (table.kind !== 'jobs' || plansOn)
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-config-about={table.version}>
      <h2 id={id} className="text-label-lg font-semibold">{t('specs.configTables.about.title')}</h2>
      <dl className="flex min-w-0 flex-wrap gap-x-8 gap-y-2">
        {table.system && <Fact label={t('specs.configTables.about.system')}>{table.system}</Fact>}
        <Fact label={t('specs.configTables.about.day')}>{dayWords(table.takenOn)}</Fact>
        <Fact label={t('specs.configTables.about.imported')}>{table.importedBy?.name ? t('specs.configTables.about.importedBy', { when, name: table.importedBy.name }) : when}</Fact>
        {table.kind === 'flags' ? (
          <Fact label={t('specs.configTables.flags.live')}><span data-config-live-now={table.live.length}>{table.live.join(', ')}</span></Fact>
        ) : (
          <>
            <Fact label={t(table.kind === 'jobs' ? 'specs.configTables.jobs.count' : 'specs.configTables.about.rows')}>{formatNumber(table.rows)}</Fact>
            {table.kind === 'settings' && <Fact label={t('specs.configTables.about.key')}>{table.key.join(', ')}</Fact>}
          </>
        )}
        <Fact label={t('specs.configTables.about.leftOut')}>{table.leftOut.length > 0 ? table.leftOut.join(', ') : t('specs.configTables.about.nothingLeftOut')}</Fact>
        <Fact label={t('specs.configTables.about.sources')}>{formatNumber(table.sources)}</Fact>
      </dl>
      {table.toCheck > 0 && (
        <Notice tone="info">
          {t('specs.configTables.about.toCheck', { count: table.toCheck, sources: formatNumber(table.toCheck) })} <ShellLink href={checkPath} className={USES_LINK} data-config-check="">{t('specs.configTables.about.check')}</ShellLink>
        </Notice>
      )}
      {allowed.length > 0 && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {mayImport && <PrimaryButton onClick={onImport} data-config-again="">{t('specs.configTables.again')}</PrimaryButton>}
          {allowed.includes('remove') && <DangerButton onClick={onRemove} data-config-remove="">{t('specs.configTables.remove')}</DangerButton>}
        </div>
      )}
    </section>
  )
}

type Page = Pick<ConfigTableDetail, 'rows' | 'total'>

/** The rows of the version that is shown: those with the words a person looks for, and more of them on a press. */
function Rows({ detail, read, onNewer }: { detail: ConfigTableDetail; read(query: { search?: string; offset?: number }): Promise<ConfigTableDetail>; onNewer(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [{ search: asked }, setAsked] = useChoicesInAddress(ALL_ROWS)
  const [typed, setTyped] = useTyped(asked)
  /** The words of the rows that are shown. */
  const [search, setSearch] = useState('')
  // the first page comes with the table, and again whenever the project changes
  const [found, setFound] = useState<Page | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const round = useRef(0)
  const count = useRef<HTMLParagraphElement>(null)
  const { rows, total } = found ?? detail

  async function load(words: string, before: readonly ConfigTableRow[]) {
    const mine = ++round.current
    setBusy(true)
    setProblem(null)
    try {
      const next = await read({ ...(words ? { search: words } : {}), ...(before.length > 0 ? { offset: before.length } : {}) })
      if (mine !== round.current) return
      // rows of another import are other rows
      if (next.table.version !== detail.table.version) return onNewer()
      setFound({ rows: [...before, ...next.rows], total: next.total })
      setSearch(words)
      // the button of the last page is gone: the focus goes to the line that counts them
      if (before.length > 0 && before.length + next.rows.length >= next.total) count.current?.focus()
    } catch (error) {
      if (mine === round.current) setProblem(tablesProblem(error))
    } finally {
      if (mine === round.current) setBusy(false)
    }
  }
  const look = (event: FormEvent) => {
    event.preventDefault()
    if (typed.trim() === asked) void load(asked, [])
    else setAsked({ search: typed.trim() })
  }
  // the first rows come with the table; other words come from the field, a link, Back and Forward
  const latest = useRef(load)
  useEffect(() => { latest.current = load })
  const isFirst = useRef(true)
  useEffect(() => {
    if (!isFirst.current || asked !== '') void latest.current(asked, [])
    isFirst.current = false
  }, [asked])
  return (
    <section aria-labelledby={`${id}-title`} aria-busy={busy} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-config-rows={rows.length}>
      <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.configTables.rowsOf.title')}</h2>
      <form onSubmit={look} role="search" className="flex min-w-0 max-w-xl flex-wrap items-end gap-2">
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('specs.configTables.rowsOf.search')}</label>
          <input id={`${id}-search`} type="search" value={typed} maxLength={L.searchChars} autoComplete="off" spellCheck={false} onChange={(event) => setTyped(event.target.value)} className={SPECS_FIELD} data-config-search="" />
        </div>
        <SecondaryButton type="submit" className="min-h-11">{t('specs.configTables.rowsOf.find')}</SecondaryButton>
      </form>
      <SpecsProblemNotice problem={problem} />
      <p ref={count} role="status" tabIndex={-1} className="text-label-sm text-foreground/70 outline-none" data-config-shown="">
        {total === 0 ? t('specs.configTables.rowsOf.none', { words: search }) : t('specs.configTables.rowsOf.shown', { count: total, shown: formatNumber(rows.length), total: formatNumber(total) })}
      </p>
      {rows.length > 0 && <RowTable table={detail.table} rows={rows} />}
      {rows.length < total && <SecondaryButton className="self-start" disabled={busy} aria-disabled={busy} onClick={() => void load(search, rows)} data-config-more="">{t('specs.configTables.rowsOf.more', { rows: formatNumber(Math.min(L.page, total - rows.length)) })}</SecondaryButton>}
    </section>
  )
}

export function RowTable({ table, rows }: { table: Pick<ConfigTable, 'name' | 'columns' | 'key'>; rows: readonly ConfigTableRow[] }) {
  const { t } = useTranslation()
  const used = rows.some((row) => row.sources > 0)
  return (
    <div data-keeps-place="rows" className="max-h-[70vh] min-w-0 overflow-auto rounded-md border border-border" tabIndex={0} role="region" aria-label={t('specs.configTables.rowsOf.region', { table: table.name })}>
      <table className="w-full border-collapse text-left text-label-sm">
        <thead className="sticky top-0 bg-background">
          <tr className="border-b border-border">
            {table.columns.map((column) => (
              <th key={column} scope="col" className="px-3 py-2 align-bottom font-medium whitespace-nowrap" data-config-heading={column}>
                <bdi className="font-mono">{column}</bdi>
                {hasColumn(table.key, column) && <span className="block font-normal text-foreground/70">{t('specs.configTables.rowsOf.key')}</span>}
              </th>
            ))}
            {used && <th scope="col" className="px-3 py-2 align-bottom font-medium">{t('specs.configTables.rowsOf.sources')}</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => {
            const key = table.columns.flatMap((column, at) => (hasColumn(table.key, column) ? [row.cells[at]!] : []))
            return (
              <tr key={JSON.stringify(key)} data-config-row={rowName(key)}>
                {table.columns.map((column, at) => <td key={column} className="max-w-md min-w-24 px-3 py-2 align-top font-mono wrap-anywhere"><bdi>{row.cells[at]}</bdi></td>)}
                {used && <td className="px-3 py-2 align-top tabular-nums">{row.sources > 0 ? formatNumber(row.sources) : ''}</td>}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** Every import, the newest first, with the rows that it changed. */
export function Imports({ imports, kind = 'settings' }: { imports: readonly ConfigTableImport[]; kind?: ConfigTableKind }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`} data-config-imports={imports.length}>
      <h2 id={id} className="text-label-lg font-semibold">{t('specs.configTables.imports.title')}</h2>
      <ol className={SPECS_LIST}>
        {imports.map((item) => <ImportEntry key={item.version} item={item} kind={kind} />)}
      </ol>
    </section>
  )
}

function ImportEntry({ item, kind }: { item: ConfigTableImport; kind: ConfigTableKind }) {
  const { t } = useTranslation()
  const id = useId()
  const said: Words = importWords(item, kind)
  const when = formatDateTime(item.importedAt)
  const all = (item.added ?? 0) + (item.changed ?? 0) + (item.gone ?? 0)
  return (
    <li className="flex min-w-0 flex-col gap-1 p-3 text-label-sm" data-config-import-entry={item.version}>
      <p id={`${id}-of`} className="font-medium">{t('specs.configTables.exportOf', { day: dayWords(item.takenOn) })}</p>
      <p id={`${id}-by`} className="text-foreground/70 wrap-anywhere">
        {item.importedBy?.name ? t('specs.configTables.about.importedBy', { when, name: item.importedBy.name }) : when} · {t('specs.configTables.rows', { count: item.rows, rows: formatNumber(item.rows) })}
      </p>
      <p>{t(said.key, said.values)}</p>
      {item.keepReason && <p className="wrap-anywhere">{t('specs.configTables.imports.kept', { reason: item.keepReason })}</p>}
      {item.changes.length > 0 && (
        <details>
          <summary className={`w-fit cursor-pointer ${USES_LINK}`} aria-describedby={`${id}-of ${id}-by`}>{t('specs.configTables.imports.open')}</summary>
          <ul className="mt-2 flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" data-config-changes={item.changes.length}>
            {item.changes.map((change) => (
              <li key={`${change.what}/${JSON.stringify(change.key)}`} className="min-w-0 px-3 py-2" data-config-change={change.what}>
                <p className="wrap-anywhere"><span className="text-foreground/70">{t(CHANGE_KEYS[change.what])}</span> <bdi className="font-mono font-medium">{rowName(change.key)}</bdi></p>
                {change.cells.map((cell) => (
                  <p key={cell.column} className="wrap-anywhere">
                    <bdi className="font-mono">{cell.column}</bdi>: {change.what !== 'changed' ? shown(cell.now ?? cell.was) : cell.was === null ? t('specs.configTables.imports.nowOnly', { now: shown(cell.now) }) : cell.now === null ? t('specs.configTables.imports.wasOnly', { was: shown(cell.was) }) : t('specs.configTables.imports.wasNow', { was: shown(cell.was), now: shown(cell.now) })}
                  </p>
                ))}
              </li>
            ))}
          </ul>
          {item.changes.length < all && <p className="mt-1 text-foreground/70">{t('specs.configTables.imports.cut', { shown: formatNumber(item.changes.length), total: formatNumber(all) })}</p>}
        </details>
      )}
      {item.changes.length === 0 && all > 0 && <p className="text-foreground/70">{t('specs.configTables.imports.old')}</p>}
    </li>
  )

  function shown(value: string | null): string {
    return value === null || value === '' ? t('specs.configTables.empty') : `“${value}”`
  }
}
