/**
 * Whose rows a question to a database gets (ACR-5, docs/cloud/data-rows.md): one of four ways, and for each table who sees which of its rows. A table of which nobody has said it is closed, so turning
 * it on closes first. All of it is saved at once.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Rows3, Table2 } from 'lucide-react'
import { DATA_ROWS_BY, type DataConnection, type DataConnectionPatch, type DataRowRules, type DataRowsBy, type DataRowsTable, type DataTableEntry, type DataTableName } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { useSettled } from '../../settings/components/use-settled'
import { shortName } from '../../shell/display'
import { invalidPaths } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useUnsaved } from '../../specs/hooks/useUnsaved'
import { FIELD } from '../looks'
import { useRows } from '../use-rows'
import { useStep } from '../use-step'
import { NotRead, Pill, SaveBar } from './parts'
import { isOtherThan, ruleInShort, ruleOf, rulesByTable, whyNotBy, withSaid, withWay, wrongInRules } from './rows-draft'
import { WhoseRowsDialog } from './WhoseRowsDialog'
import { DATABASE_PART, dataProblem, isBehind, tableTitle, type Said } from './words'

const SMALL = 'min-h-8 px-3 pointer-coarse:min-h-11'
/** So many tables get an answer together: the dialog reads the columns of each. */
export const PICKED_MOST = 50
/** What the line about a column shows before there is one. */
const EXAMPLE = 'orders.region in person.region'

interface RowsCardProps {
  /** Where a page has several of them. */
  id?: string
  connection: DataConnection
  /** The connection is read again, such as after `onOld`. */
  isReading: boolean
  onSave(body: Omit<DataConnectionPatch, 'expectedVersion'>): Promise<void>
  onOld(): void
}

export function RowsCard({ id: card = 'data-rows', connection, isReading, onSave, onOld }: RowsCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const { name, rows: saved, catalogue } = connection
  /** `from`: what was saved when somebody began to choose. */
  const [draft, setDraft] = useState<{ rules: DataRowRules; from: DataRowRules } | null>(null)
  const rules = draft?.rules ?? saved
  const isDirty = draft !== null && isOtherThan(rules, saved)
  const isOvertaken = isDirty && isOtherThan(draft.from, saved)
  const { busy, error, run, clear } = useStep()
  useUnsaved(isDirty, 'web.data.rows.leaving', DATABASE_PART)
  const change = (next: (rules: DataRowRules) => DataRowRules) => {
    clear()
    setDraft((last) => ({ rules: next(last?.rules ?? saved), from: last?.from ?? saved }))
  }
  const save = () => run(async () => {
    try {
      await onSave({ rows: { by: rules.by, tables: [...rules.tables] } })
      setDraft(null)
    } catch (refused) {
      // a table or a column that is gone: the page does not know it yet
      if (dataProblem(refused).isOld || wrongInRules(invalidPaths(refused), rules)) onOld()
      throw refused
    }
  })
  const wrong = error === null ? null : wrongInRules(invalidPaths(error), rules)
  const example = rules.by === 'column' ? rules.tables.map(ruleInShort).find((one) => one !== null) : undefined
  return (
    <SettingsCard id={card} title={t('web.data.rows.title', { name: shortName(name) })} subtitle={t('web.data.rows.about')} icon={Rows3}>
      <fieldset className="flex min-w-0 flex-col gap-2.5" disabled={busy} data-rows-by={rules.by}>
        <legend className="sr-only">{t('web.data.rows.title', { name: shortName(name) })}</legend>
        {DATA_ROWS_BY.map((by) => {
          // what holds already can stay, also when it could not be chosen any more
          const not = by === saved.by ? null : whyNotBy(by, connection)
          return (
            <label key={by} className={`flex min-w-0 items-start gap-3 rounded-lg border border-border bg-raised px-3.5 py-3 text-label has-[:checked]:border-accent has-[:checked]:bg-accent-tint ${not ? 'text-secondary' : 'cursor-pointer'}`}>
              <input type="radio" name={`${id}-by`} checked={rules.by === by} disabled={not !== null} onChange={() => change((last) => withWay(last, by, saved))} aria-describedby={`${id}-${by}`} className="mt-1 size-4 shrink-0 accent-accent-solid" data-rows-way={by} />
              <span className="flex min-w-0 flex-col">
                <span className="font-semibold">{t(`web.data.rows.by.${by}`)}</span>
                <span id={`${id}-${by}`} className="text-label-sm text-secondary wrap-anywhere">
                  {not ? t(`web.data.rows.not.${not}`) : t(`web.data.rows.hint.${by}`)}{by === 'column' && <> <code className="font-mono text-caption" dir="ltr">{example ?? EXAMPLE}</code></>}
                </span>
              </span>
            </label>
          )
        })}
      </fieldset>
      {isDirty && <WhatChanges from={saved.by} to={rules.by} />}
      {rules.by !== 'everyone' && catalogue && <Tables connection={connection} rules={rules} busy={busy} onChange={change} />}
      {wrong && <p role="alert" className="text-label-sm text-destructive wrap-anywhere" data-rows-wrong={wrong.is}>{t(`web.data.rows.refused.${wrong.is}`, { table: wrong.is === 'by' ? '' : shortName(tableTitle(wrong.table), 80) })}</p>}
      {(isDirty || error !== null) && (
        <SaveBar unsaved="rows" what={t('web.data.rows.part')} isOld={isOvertaken && error === null} error={wrong ? null : error} busy={busy} isReady={isDirty && !(isReading && isBehind(error, connection.version))} name="save-rows" onDiscard={() => { clear(); setDraft(null) }} onSave={save} />
      )}
    </SettingsCard>
  )
}

/** What the next save does to people who ask now, before it does it. */
function WhatChanges({ from, to }: { from: DataRowsBy; to: DataRowsBy }) {
  const { t } = useTranslation()
  if (from === to) return null
  const said = [from === 'everyone' ? 'closesAll' : to === 'everyone' ? 'opensAll' : null, from === 'own_account' ? 'accountsGo' : null].filter((one) => one !== null)
  return said.length === 0 ? null : <Notice tone="info"><span data-rows-change={said.join(' ')}>{said.map((one) => t(`web.data.rows.${one}`)).join(' ')}</span></Notice>
}

interface TablesProps {
  connection: DataConnection
  rules: DataRowRules
  busy: boolean
  onChange(change: (rules: DataRowRules) => DataRowRules): void
}
function Tables({ connection, rules, busy, onChange }: TablesProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const { id: connectionId, version, catalogue, rows: saved } = connection
  const [text, setText] = useState('')
  const query = useSettled(text.trim(), 250)
  // the platform knows which tables are closed by what is saved, and not by what somebody is choosing
  const isSavedWay = rules.by === saved.by
  const [isClosedOnly, setClosedOnly] = useState(false)
  const state = isClosedOnly && isSavedWay ? 'rows_not_set' : 'chosen'
  const [picked, setPicked] = useState<readonly DataTableName[]>([])
  const [asked, setAsked] = useState<readonly DataTableName[] | null>(null)
  const byTable = useMemo(() => rulesByTable(rules), [rules])
  const savedByTable = useMemo(() => rulesByTable(saved), [saved])
  const read = useRows<DataTableEntry>(
    JSON.stringify([connectionId, catalogue?.at, version, query, state]),
    (page, signal) => platform.call('data.tables', { params: { orgId, connectionId }, query: { ...page, state, ...(query && { query }) } }, { signal }), tableTitle,
  )
  const isPicked = (table: DataTableName) => picked.some((one) => tableTitle(one) === tableTitle(table) && one.schema === table.schema)
  const pick = ({ schema, name }: DataTableName, is: boolean) => setPicked((last) => [...last.filter((one) => one.schema !== schema || one.name !== name), ...(is ? [{ schema, name }] : [])])
  const closed = isSavedWay ? catalogue?.rowsNotSet ?? 0 : 0
  const isFiltered = query !== '' || state === 'rows_not_set'
  return (
    <section aria-labelledby="data-rows-tables" className="flex min-w-0 flex-col gap-3" data-rows-tables="">
      {closed > 0 && (
        <Notice tone="info">
          <span className="flex flex-wrap items-center justify-between gap-2" data-rows-closed={closed}>
            <span className="min-w-0 wrap-anywhere">{t('web.data.rows.notSet', { count: closed, number: formatNumber(closed) })}</span>
            {state !== 'rows_not_set' && <SecondaryButton className={SMALL} onClick={() => { setClosedOnly(true); setText('') }} data-show-closed="">{t('web.data.seen.showThem')}</SecondaryButton>}
          </span>
        </Notice>
      )}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id="data-rows-tables" className="text-label font-semibold">{t('web.data.rows.tables')}</h3>
        <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full">
          <ListSearch label={t('web.data.tables.search')} value={text} onChange={setText} />
          {isSavedWay && (
            <select aria-label={t('web.data.tables.which')} value={isClosedOnly ? 'closed' : ''} onChange={({ target }) => setClosedOnly(target.value === 'closed')} className={`${FIELD} h-9 max-sm:h-11 max-w-full max-sm:flex-1`} data-closed-filter="">
              <option value="">{t('web.data.rows.allTables')}</option>
              <option value="closed">{t('web.data.rows.closedOnly')}</option>
            </select>
          )}
        </div>
      </div>
      {picked.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-2" data-picked={picked.length}>
          <p role="status" className="min-w-0 flex-1 basis-40 text-label-sm text-secondary">{t('web.data.rows.picked', { count: picked.length, number: formatNumber(picked.length) })}{picked.length >= PICKED_MOST && ` ${t('web.data.rows.pickedMost', { max: formatNumber(PICKED_MOST) })}`}</p>
          <SecondaryButton className={SMALL} disabled={busy} onClick={() => setPicked([])} data-pick-none="">{t('web.data.rows.unpick')}</SecondaryButton>
          <SecondaryButton className={SMALL} disabled={busy} aria-haspopup="dialog" onClick={() => setAsked(picked)} data-say-picked="">{t('web.data.rows.sayForPicked')}</SecondaryButton>
        </div>
      )}
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={read.again} />}
      {read.items === null && read.error === null && <p role="status" className="text-label text-secondary">{t('web.data.reading')}</p>}
      {read.items?.length === 0 && <ListEmpty icon={Table2} title={t(isFiltered ? 'web.data.tables.noneFound' : 'web.data.tables.none')}>{isFiltered ? null : t('web.data.rows.noneYet')}</ListEmpty>}
      {read.items !== null && read.items.length > 0 && (
        <div className={`flex min-w-0 flex-col gap-2 ${read.isOther ? 'opacity-60' : ''}`} aria-busy={read.isOther || undefined}>
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
            {read.items.map((table) => (
              <OneTable
                key={tableTitle(table)} table={table} rule={ruleOf(byTable, table)} isColumnGone={isSavedWay && table.state === 'rows_not_set' && ruleOf(savedByTable, table) !== null} busy={busy} isPicked={isPicked(table)} isFull={picked.length >= PICKED_MOST}
                onPick={(is) => pick(table, is)} onSay={() => setAsked([{ schema: table.schema, name: table.name }])}
              />
            ))}
          </ul>
          {read.moreError !== null && <NotRead error={read.moreError} reading={read.reading} onRetry={read.more} />}
          {read.isMore && <SecondaryButton className="self-start" disabled={read.reading} onClick={read.more} data-more-tables="">{t('web.data.more')}</SecondaryButton>}
        </div>
      )}
      {asked && rules.by !== 'everyone' && (
        <WhoseRowsDialog
          connection={connection} by={rules.by} tables={asked} before={asked.length === 1 ? ruleOf(byTable, asked[0]!) : null} onClose={() => setAsked(null)}
          onSay={(said) => { onChange((last) => withSaid(last, asked, said)); setAsked(null); setPicked([]) }}
        />
      )}
    </section>
  )
}

const saidOfRule = (rule: DataRowsTable | null): Said => (rule === null ? { key: 'web.data.rows.is.closed', tone: 'warn' } : rule.sees === 'all' ? { key: 'web.data.rows.is.all', tone: 'quiet' } : { key: 'web.data.rows.is.own', tone: 'good' })

interface OneTableProps {
  table: DataTableEntry
  rule: DataRowsTable | null
  /** The platform closed it although something was said of it. */
  isColumnGone: boolean
  busy: boolean
  isPicked: boolean
  isFull: boolean
  onPick(is: boolean): void
  onSay(): void
}
function OneTable({ table, rule, isColumnGone, busy, isPicked, isFull, onPick, onSay }: OneTableProps) {
  const { t } = useTranslation()
  const title = tableTitle(table)
  const short = rule && ruleInShort(rule)
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2" data-rows-table={title} data-rows-sees={rule?.sees ?? 'nobody'}>
      <label className="flex min-w-0 flex-1 basis-52 cursor-pointer items-start gap-2.5">
        <input type="checkbox" checked={isPicked} disabled={busy || (isFull && !isPicked)} aria-label={t('web.data.rows.pick', { table: title })} onChange={({ target }) => onPick(target.checked)} className="mt-0.5 size-4 shrink-0 accent-accent-solid" />
        <span className="flex min-w-0 flex-col">
          <span className="font-mono text-label-sm wrap-anywhere" dir="auto"><span className="text-secondary">{table.schema}.</span>{table.name}</span>
          {short && <code className="font-mono text-caption text-secondary wrap-anywhere" dir="ltr">{short}</code>}
        </span>
      </label>
      <Pill said={isColumnGone && rule?.sees === 'own' ? { key: 'web.data.rows.is.columnGone', tone: 'warn' } : saidOfRule(rule)} />
      <SecondaryButton className={SMALL} disabled={busy} aria-haspopup="dialog" aria-label={t('web.data.rows.sayFor', { table: title })} onClick={onSay} data-say="">{t('web.data.rows.say')}</SecondaryButton>
    </li>
  )
}
