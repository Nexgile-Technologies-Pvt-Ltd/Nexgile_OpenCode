/** What is in a source (CMP-3): its schemas, tables and columns by name, with their keys. Of up to 10,000 tables a part is shown, and a search finds the rest. No row of any of them. */
import { useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Table2 } from 'lucide-react'
import type { CompanySource, CompanySourceTable, DataTableEntry } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { NotRead, Pill } from '../../cloud/data/parts'
import { tableTitle } from '../../cloud/data/words'
import { CARD, FIELD } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { useRows } from '../../cloud/use-rows'
import { formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { useSettled } from '../../settings/components/use-settled'
import { nameProps } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { sourceProblem } from './words'
import { holdsWords } from '../../shell/find-words'

const COLUMNS = 100
type Schema = { name: string; tables: number }
type At = Pick<DataTableEntry, 'schema' | 'name'>

/** `closings`: how often somebody changed on this page which tables are closed. */
export function TablesCard({ source, closings }: { source: CompanySource; closings: number }) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = useCurrentOrg()
  const [text, setText] = useState('')
  const query = useSettled(text.trim(), 250)
  const [schema, setSchema] = useState('')
  const [all, setAll] = useState<{ schemas: readonly Schema[]; readAt: string | null } | null>(null)
  const [opened, setOpened] = useState<At | null>(null)
  // read anew when somebody read the database, when a way came or went (which of them says what is in it can be another one then), and when tables were closed
  const rows = useRows<DataTableEntry>(`${source.key}|${source.readAt}|${closings}|${source.ways.map(({ id: way, state }) => `${way}${state === 'gone'}`).join()}|${schema}|${query}`, async (page, signal) => {
    const answer = await platform.call('companySources.tables', { params: { orgId, source: source.key }, query: { ...page, ...(query !== '' && { query }), ...(schema !== '' && { schema }) } }, { signal })
    setAll(({ schemas: answer.schemas, readAt: answer.readAt }))
    return answer
  }, tableTitle)
  const schemas = all?.schemas ?? []
  const total = schemas.reduce((sum, { tables }) => sum + tables, 0)
  const isAsked = query !== '' || schema !== ''
  const isNothing = rows.items?.length === 0 && !isAsked
  return (
    <section aria-labelledby={`${id}-title`} className={`${CARD} flex min-w-0 flex-col gap-3 p-4`} data-source-tables={total}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col">
          <h3 id={`${id}-title`} className="flex items-center gap-2 text-label-lg font-semibold"><Table2 aria-hidden="true" className="size-4 text-accent" />{t('companyMap.sources.inside.title')}</h3>
          {all && total > 0 && (
            <p className="text-label-sm text-secondary">
              {[t('companyMap.sources.ways.tables', { count: total, number: formatNumber(total) }), all.readAt !== null && t('companyMap.sources.readAt', { when: formatDateTime(all.readAt) })].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
        {(total > 8 || isAsked || text !== '') && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full">
            <ListSearch label={t('web.data.tables.search')} value={text} onChange={setText} />
            {schemas.length > 1 && (
              <select aria-label={t('web.data.tables.schema')} value={schema} onChange={({ target }) => setSchema(target.value)} className={`${FIELD} h-9 max-w-full max-sm:h-11 max-sm:flex-1`} data-schema-filter="">
                <option value="">{t('web.data.tables.everySchema')}</option>
                {schemas.map(({ name, tables }) => <option key={name} value={name}>{`${name} (${formatNumber(tables)})`}</option>)}
              </select>
            )}
          </div>
        )}
      </div>
      {rows.error !== null && <NotRead error={rows.error} reading={rows.reading} onRetry={rows.again} describe={sourceProblem} />}
      {!rows.items && rows.error === null && <p role="status" className="text-label text-secondary" data-answer-waits="">{t('companyMap.sources.loading')}</p>}
      {rows.items?.length === 0 && <ListEmpty icon={Table2} title={t(isNothing ? 'companyMap.sources.inside.none' : 'web.data.tables.noneFound')}>{isNothing ? t('companyMap.sources.inside.noneAbout') : null}</ListEmpty>}
      {rows.items && rows.items.length > 0 && (
        <ul className={`flex min-w-0 flex-col divide-y divide-border ${rows.isOther ? 'opacity-60' : ''}`} aria-busy={rows.isOther || undefined} data-tables={rows.items.length}>
          {rows.items.map((table) => <OneTable key={tableTitle(table)} table={table} onOpen={setOpened} />)}
        </ul>
      )}
      {rows.moreError !== null && <NotRead error={rows.moreError} reading={rows.reading} onRetry={rows.more} describe={sourceProblem} />}
      {rows.isMore && <SecondaryButton className="self-start" disabled={rows.reading} onClick={rows.more} data-more-tables="">{t('web.data.more')}</SecondaryButton>}
      {opened && <TableDialog sourceKey={source.key} table={opened} onClose={() => setOpened(null)} />}
    </section>
  )
}

const rowWords = (rows: number | null, t: ReturnType<typeof useTranslation>['t']) => rows !== null && t('web.data.table.rows', { count: Math.round(rows), number: formatNumber(Math.round(rows)) })

function OneTable({ table, onOpen }: { table: DataTableEntry; onOpen(table: At): void }) {
  const { t } = useTranslation()
  const { schema, name, kind, rows, columns, about, state } = table
  const title = tableTitle(table)
  const said = [kind === 'view' && t('web.data.tables.view'), rowWords(rows, t), t('web.data.tables.columns', { count: columns, number: formatNumber(columns) }), about].filter(Boolean).join(' · ')
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 py-2" data-table-row={title}>
      <span className="flex min-w-0 flex-1 basis-52 flex-col">
        <span className="font-mono text-label-sm wrap-anywhere" dir="auto"><span className="text-secondary">{schema}.</span>{name}</span>
        <span className="line-clamp-2 text-caption text-secondary wrap-anywhere">{said}</span>
      </span>
      {/* said to who looks after the databases: nobody else has a table here that they may not ask */}
      {state !== 'seen' && <Pill said={state === 'not_chosen' ? { key: 'companyMap.sources.inside.notChosen', tone: 'quiet' } : { key: `web.data.tables.state.${state}`, tone: 'warn' }} />}
      <SecondaryButton className="min-h-8 px-3 pointer-coarse:min-h-11" aria-haspopup="dialog" aria-label={t('web.data.tables.openOne', { table: title })} onClick={() => onOpen(table)} data-open-table="">{t('web.data.tables.open')}</SecondaryButton>
    </li>
  )
}

function TableDialog({ sourceKey, table, onClose }: { sourceKey: string; table: At; onClose(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const title = tableTitle(table)
  const read = useAnswer(`${sourceKey}|${title}`, async (signal) => (await platform.call('companySources.table', { params: { orgId, source: sourceKey }, query: { schema: table.schema, name: table.name } }, { signal })).table)
  return (
    <SettingsDialog name="source-table" wide="lg" scrollBody title={<span {...nameProps(title, 120)} />} onClose={onClose} onSubmit={onClose} actions={<PrimaryButton type="submit" data-done="">{t('web.data.table.done')}</PrimaryButton>}>
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={read.again} describe={sourceProblem} />}
      {!read.value && read.error === null && <p role="status" className="text-label text-secondary" data-answer-waits="">{t('companyMap.sources.loading')}</p>}
      {read.value && <Columns table={read.value} />}
    </SettingsDialog>
  )
}

function Columns({ table }: { table: CompanySourceTable }) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState('')
  const [most, setMost] = useMoreLines(COLUMNS)
  const { columns, primaryKey, references, rows, about } = table
  const words = text.trim()
  const matching = useMemo(() => columns.filter(({ name, about: said }) => holdsWords(words, name, said ?? '')), [columns, words])
  /** Where the values of a column stand too. */
  const leads = useMemo(() => {
    const to = new Map<string, string[]>()
    for (const one of references ?? []) one.columns.forEach((column, at) => to.set(column, [...(to.get(column) ?? []), `${tableTitle(one.to)}.${one.toColumns[at] ?? ''}`]))
    return to
  }, [references])
  const facts: ReactNode = [rowWords(rows, t), about].filter(Boolean).join(' · ')
  return (
    <div className="flex min-w-0 flex-col gap-3" data-table={tableTitle(table)}>
      {facts && <p className="text-label-sm text-secondary wrap-anywhere">{facts}</p>}
      <p className="text-label-sm wrap-anywhere" data-table-key="">
        {primaryKey === null ? t('companyMap.sources.inside.keyNotSaid') : primaryKey.length === 0 ? t('companyMap.sources.inside.noKey') : t('companyMap.sources.inside.key', { columns: primaryKey.join(', ') })}
      </p>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id={`${id}-columns`} className="text-label font-semibold">{t('web.data.table.columns', { count: columns.length, number: formatNumber(columns.length) })}</h3>
        {columns.length > 10 && <ListSearch label={t('web.data.table.search')} value={text} onChange={(next) => { setText(next); setMost(COLUMNS) }} />}
      </div>
      {matching.length === 0 && <p role="status" className="text-label-sm text-secondary">{t('web.data.table.noneFound')}</p>}
      <ul aria-labelledby={`${id}-columns`} className="flex min-w-0 flex-col divide-y divide-border">
        {matching.slice(0, most).map(({ name, type, about: said, shown }) => (
          <li key={name} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2" data-column={name}>
            <span className="flex min-w-0 flex-1 basis-48 flex-col">
              <span className="font-mono text-label-sm wrap-anywhere" dir="auto">{name}</span>
              <span className="text-caption text-secondary wrap-anywhere">{[type, said].filter(Boolean).join(' · ')}</span>
              {leads.get(name)?.map((to) => <span key={to} className="text-caption text-secondary wrap-anywhere" data-leads-to={to}>{t('companyMap.sources.inside.leadsTo', { column: to })}</span>)}
            </span>
            {primaryKey?.includes(name) && <Pill said={{ key: 'companyMap.sources.inside.isKey', tone: 'busy' }} />}
            {shown !== 'all' && <Pill said={{ key: shown === 'nothing' ? 'companyMap.sources.inside.hidden' : `web.data.shown.${shown}`, tone: 'quiet' }} />}
          </li>
        ))}
      </ul>
      {matching.length > most && <SecondaryButton className="self-start" onClick={() => setMost((last) => last + COLUMNS)} data-more-columns="">{t('web.data.table.moreColumns', { count: matching.length - most, number: formatNumber(matching.length - most) })}</SecondaryButton>}
    </div>
  )
}
