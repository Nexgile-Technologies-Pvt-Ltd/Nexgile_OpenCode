/**
 * What of a database a chat may see (WIS-4): its schemas and tables, and the columns that are hidden. Whoever looks after it chooses all of it and saves it at
 * once, so that nothing is open for a moment that should be hidden. Everybody else reads what they may ask.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, Table2 } from 'lucide-react'
import { DATA_LIMITS, DATA_SHOWN, type DataConnection, type DataConnectionPatch, type DataShown, type DataTableEntry, type DataTableName } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useSettled } from '../../settings/components/use-settled'
import { useUnsaved } from '../../specs/hooks/useUnsaved'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { FIELD, LINK } from '../looks'
import { useAnswer } from '../use-answer'
import { useRows } from '../use-rows'
import { useStep } from '../use-step'
import { changesIn, choiceOf, chosenBy, withAnswer, withoutRule, withRule, withSchema, withTable, type Choice } from './choice'
import { NotRead, Pill, Refused } from './parts'
import { ANSWERS, TableDialog } from './TableDialog'
import { DATABASE_PART, dataProblem, listOf, ruleTitle, shownWord, tableTitle } from './words'

const SMALL = 'min-h-8 px-3 pointer-coarse:min-h-11'
const FIRST_RULES = 30
const FIRST_SCHEMAS = 12
type Which = '' | 'seen' | 'to_look_at'
type Change = (change: (choice: Choice) => Choice) => void

export function SeenCard({ connection, onSave, onOld }: { connection: DataConnection; onSave(body: Omit<DataConnectionPatch, 'expectedVersion'>): Promise<void>; onOld(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const { id: connectionId, may: { manage }, catalogue } = connection
  const saved = choiceOf(connection)
  /** `from`: what was saved when somebody began to choose. */
  const [draft, setDraft] = useState<{ choice: Choice; from: Choice } | null>(null)
  const choice = draft?.choice ?? saved
  const changes = draft ? changesIn(draft.choice, saved) : []
  const isDirty = changes.length > 0
  const isOvertaken = draft !== null && isDirty && changesIn(draft.from, saved).length > 0
  const { busy, error, run, clear } = useStep()
  useUnsaved(isDirty, 'web.data.seen.leaving', DATABASE_PART)
  const [text, setText] = useState('')
  const query = useSettled(text.trim(), 250)
  const [schema, setSchema] = useState('')
  const [which, setWhich] = useState<Which>('')
  const [opened, setOpened] = useState<DataTableName | null>(null)
  const schemas = useAnswer(catalogue ? `${connectionId}|${catalogue.at}|${connection.version}` : null, async (signal) => (await platform.call('data.tables', { params: { orgId, connectionId }, query: { limit: 1 } }, { signal })).schemas)
  const names = schemas.value?.map(({ name }) => name) ?? []
  const change: Change = (next) => {
    clear()
    setDraft((last) => ({ choice: next(last?.choice ?? saved), from: last?.from ?? saved }))
  }
  const save = () => run(async () => {
    try {
      await onSave({ seen: { schemas: [...choice.seen.schemas], tables: [...choice.seen.tables] }, hidden: [...choice.hidden], trustedViews: [...choice.trustedViews] })
      setDraft(null)
    } catch (refused) {
      // what somebody else saved is read, and stands beside what is not saved yet
      if (dataProblem(refused).isOld) onOld()
      throw refused
    }
  })
  if (!catalogue) return manage && connection.state !== 'checking' ? null : (
    <SettingsCard id="data-seen" title={t('web.data.seen.title')} icon={Eye}><p className="text-label text-secondary">{t('web.data.seen.afterCheck')}</p></SettingsCard>
  )
  return (
    <SettingsCard id="data-seen" title={t('web.data.seen.title')} subtitle={t(manage ? 'web.data.seen.about' : 'web.data.seen.aboutAsker')} icon={Eye}>
      {schemas.error !== null && <NotRead error={schemas.error} reading={schemas.reading} onRetry={schemas.again} />}
      {manage && catalogue.toLookAt > 0 && (
        <Notice tone="info">
          <span className="flex flex-wrap items-center justify-between gap-2" data-to-look-at={catalogue.toLookAt}>
            <span className="min-w-0 wrap-anywhere">{t('web.data.seen.toLookAt', { count: catalogue.toLookAt, number: formatNumber(catalogue.toLookAt) })}</span>
            {which !== 'to_look_at' && <SecondaryButton className={SMALL} onClick={() => { setWhich('to_look_at'); setText(''); setSchema('') }} data-show-to-look-at="">{t('web.data.seen.showThem')}</SecondaryButton>}
          </span>
        </Notice>
      )}
      {manage && schemas.value && schemas.value.length > 0 && <Schemas schemas={schemas.value} choice={choice} onChoice={change} />}
      <section aria-labelledby="data-tables-title" className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 id="data-tables-title" className="text-label font-semibold">{t('web.data.tables.title')}</h3>
          <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full">
            <ListSearch label={t('web.data.tables.search')} value={text} onChange={setText} />
            {names.length > 1 && (
              <select aria-label={t('web.data.tables.schema')} value={schema} onChange={({ target }) => setSchema(target.value)} className={`${FIELD} h-9 max-sm:h-11 max-w-full max-sm:flex-1`} data-schema-filter="">
                <option value="">{t('web.data.tables.everySchema')}</option>
                {names.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            )}
            {manage && (
              <select aria-label={t('web.data.tables.which')} value={which} onChange={({ target }) => setWhich(target.value as Which)} className={`${FIELD} h-9 max-sm:h-11 max-w-full max-sm:flex-1`} data-state-filter="">
                <option value="">{t('web.data.tables.all')}</option>
                <option value="seen">{t('web.data.tables.seen')}</option>
                <option value="to_look_at">{t('web.data.tables.toLookAt')}</option>
              </select>
            )}
          </div>
        </div>
        <Tables connection={connection} choice={choice} query={query} schema={schema} which={which} onChoice={manage ? change : null} onOpen={setOpened} />
        <p className="text-label-sm text-secondary">{t('web.data.tables.readAt', { when: formatDateTime(catalogue.at) })}{catalogue.isCut && ` ${t('web.data.tables.isCut', { number: formatNumber(DATA_LIMITS.tablesKept) })}`}</p>
      </section>
      {manage && <Hidden choice={choice} onChoice={change} />}
      {(isDirty || error !== null) && (
        <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex min-w-0 flex-col gap-2 rounded-b-lg border-t border-border bg-raised px-4 py-3 sm:-mx-6 sm:-mb-6 sm:px-6" data-unsaved={changes.join(' ')}>
          {isOvertaken && error === null && <Notice>{t('web.data.seen.overtaken')}</Notice>}
          <Refused error={error} />
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <p role="status" className="min-w-0 text-label-sm text-secondary">{t('web.data.seen.unsaved', { what: listOf(changes.map((part) => t(`web.data.seen.part.${part}`))) })}</p>
            <span className="flex flex-wrap gap-2">
              <SecondaryButton disabled={busy} onClick={() => { clear(); setDraft(null) }} data-discard="">{t('web.data.seen.discard')}</SecondaryButton>
              <PrimaryButton disabled={busy || !isDirty} onClick={save} data-save-seen="">{t(busy ? 'web.data.form.saving' : 'web.data.form.save')}</PrimaryButton>
            </span>
          </div>
        </div>
      )}
      {opened && <TableDialog connection={connection} table={opened} choice={choice} schemas={names} onChoice={manage ? change : null} onClose={() => setOpened(null)} />}
    </SettingsCard>
  )
}

function Schemas({ schemas, choice, onChoice }: { schemas: ReadonlyArray<{ name: string; tables: number }>; choice: Choice; onChoice: Change }) {
  const { t } = useTranslation()
  const [isAll, setAll] = useState(false)
  const shown = isAll ? schemas : schemas.slice(0, FIRST_SCHEMAS)
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="text-label font-semibold">{t('web.data.schemas.title')}</legend>
      <p className="text-label-sm text-secondary">{t('web.data.schemas.about')}</p>
      <div className="grid min-w-0 gap-x-6 gap-y-1 @xl:grid-cols-2">
        {shown.map(({ name, tables }) => (
          <label key={name} className="flex min-w-0 cursor-pointer items-start gap-2 py-1 text-label pointer-coarse:py-2.5" data-schema={name}>
            <input type="checkbox" checked={choice.seen.schemas.includes(name)} onChange={({ target }) => onChoice((last) => withSchema(last, name, target.checked))} className="mt-1 size-4 shrink-0 accent-accent-solid" />
            <span className="min-w-0 wrap-anywhere"><bdi>{name}</bdi> <span className="text-label-sm text-secondary">{t('web.data.schemas.tables', { count: tables, number: formatNumber(tables) })}</span></span>
          </label>
        ))}
      </div>
      {schemas.length > shown.length && <button type="button" onClick={() => setAll(true)} className={`${LINK} self-start`} data-all-schemas="">{t('web.data.schemas.all', { count: schemas.length, number: formatNumber(schemas.length) })}</button>}
    </fieldset>
  )
}

interface TablesProps {
  connection: DataConnection
  choice: Choice
  query: string
  schema: string
  which: Which
  onChoice: Change | null
  onOpen(table: DataTableName): void
}
function Tables({ connection, choice, query, schema, which, onChoice, onOpen }: TablesProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const { id: connectionId, catalogue, version } = connection
  const rows = useRows<DataTableEntry>(
    JSON.stringify([connectionId, catalogue?.at, version, query, schema, which]),
    (page, signal) => platform.call('data.tables', { params: { orgId, connectionId }, query: { ...page, ...(query && { query }), ...(schema && { schema }), ...(which && { state: which }) } }, { signal }), tableTitle,
  )
  if (rows.error !== null) return <NotRead error={rows.error} reading={rows.reading} onRetry={rows.again} />
  if (rows.items === null) return <p role="status" className="text-label text-secondary">{t('web.data.reading')}</p>
  const isFiltered = query !== '' || schema !== '' || which !== ''
  if (rows.items.length === 0) return <ListEmpty icon={Table2} title={t(isFiltered ? 'web.data.tables.noneFound' : 'web.data.tables.none')}>{isFiltered ? null : t(onChoice ? 'web.data.tables.noneAbout' : 'web.data.tables.noneAsker')}</ListEmpty>
  return (
    <div className={`flex min-w-0 flex-col gap-2 ${rows.isOther ? 'opacity-60' : ''}`} aria-busy={rows.isOther || undefined}>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" data-tables="">
        {rows.items.map((table) => <OneTable key={tableTitle(table)} table={table} choice={choice} onChoice={onChoice} onOpen={onOpen} />)}
      </ul>
      {rows.moreError !== null && <NotRead error={rows.moreError} reading={rows.reading} onRetry={rows.more} />}
      {rows.isMore && <SecondaryButton className="self-start" disabled={rows.reading} onClick={rows.more} data-more-tables="">{t('web.data.more')}</SecondaryButton>}
    </div>
  )
}

function OneTable({ table, choice, onChoice, onOpen }: { table: DataTableEntry } & Pick<TablesProps, 'choice' | 'onChoice' | 'onOpen'>) {
  const { t } = useTranslation()
  const { schema, name, kind, rows, columns, hidden, state, about } = table
  const by = chosenBy(choice, table)
  const title = tableTitle(table)
  const said = [
    kind === 'view' && t('web.data.tables.view'), rows !== null && t('web.data.table.rows', { count: Math.round(rows), number: formatNumber(Math.round(rows)) }), t('web.data.tables.columns', { count: columns, number: formatNumber(columns) }),
    hidden > 0 && t('web.data.tables.hidden', { count: hidden, number: formatNumber(hidden) }), about,
  ].filter(Boolean).join(' · ')
  const words = <><span className="font-mono text-label-sm wrap-anywhere" dir="auto"><span className="text-secondary">{schema}.</span>{name}</span><span className="line-clamp-2 text-caption text-secondary wrap-anywhere">{said}</span></>
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2" data-table-row={title} data-table-state={state} data-chosen={by ?? 'no'}>
      {onChoice
        ? (
            <label className={`flex min-w-0 flex-1 basis-52 items-start gap-2.5 ${by === 'schema' ? '' : 'cursor-pointer'}`} title={by === 'schema' ? t('web.data.tables.bySchema', { schema }) : undefined}>
              <input type="checkbox" checked={by !== null} disabled={by === 'schema'} aria-label={title} aria-description={by === 'schema' ? t('web.data.tables.bySchema', { schema }) : undefined} onChange={({ target }) => onChoice((last) => withTable(last, table, target.checked))} className="mt-0.5 size-4 shrink-0 accent-accent-solid" />
              <span className="flex min-w-0 flex-col">{words}</span>
            </label>
          )
        : <span className="flex min-w-0 flex-1 basis-52 flex-col">{words}</span>}
      {(state === 'look_at_view' || state === 'lost_rule' || state === 'rows_not_set') && <Pill said={{ key: `web.data.tables.state.${state}`, tone: 'warn' }} />}
      <SecondaryButton className={SMALL} aria-haspopup="dialog" aria-label={t('web.data.tables.openOne', { table: title })} onClick={() => onOpen(table)} data-open-table="">{t('web.data.tables.open')}</SecondaryButton>
    </li>
  )
}

/** Every rule, and a new one for each table that has a column of that name. */
function Hidden({ choice, onChoice }: { choice: Choice; onChoice: Change }) {
  const { t } = useTranslation()
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  const [column, setColumn] = useState('')
  const [shown, setShown] = useState<DataShown>('nothing')
  const [most, setMost] = useState(FIRST_RULES)
  const isFull = choice.hidden.length >= DATA_LIMITS.hidden
  const add = () => {
    const word = column.trim()
    if (word === '' || isFull) return field.current?.focus()
    onChoice((last) => withRule(last, { schema: null, table: null, column: word, shown }))
    setColumn('')
    field.current?.focus()
  }
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3" data-hidden="">
      <div className="flex flex-col gap-1">
        <h3 id={`${id}-title`} className="text-label font-semibold">{t('web.data.hidden.title')}</h3>
        <p className="text-label-sm text-secondary">{t('web.data.hidden.about')}</p>
      </div>
      {choice.hidden.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
          {choice.hidden.slice(0, most).map((rule) => {
            const title = rule.table !== null && rule.schema !== null ? `${rule.schema}.${rule.table}.${rule.column}` : ruleTitle(rule, t)
            return (
              <li key={`${rule.schema}\0${rule.table}\0${rule.column}`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2" data-rule={title}>
                <span className="min-w-0 flex-1 basis-52 text-label-sm wrap-anywhere">
                  <span className="font-mono" dir="auto">{rule.table !== null ? title : rule.column}</span>{rule.table === null && ` ${rule.schema === null ? t('web.data.hidden.inAll') : t('web.data.hidden.inAllOf', { schema: rule.schema })}`}
                </span>
                <select value={rule.shown} aria-label={t('web.data.table.answerFor', { column: title })} onChange={({ target }) => onChoice((last) => withAnswer(last, rule, target.value as DataShown | 'all'))} className={`${FIELD} h-9 max-sm:h-11 max-w-full`} data-answer="">
                  {ANSWERS.map((one) => <option key={one} value={one}>{shownWord(one, t)}</option>)}
                </select>
                <SecondaryButton className={SMALL} aria-label={t('web.data.hidden.removeOne', { column: title })} onClick={() => onChoice((last) => withoutRule(last, rule))} data-remove-rule="">{t('web.data.hidden.remove')}</SecondaryButton>
              </li>
            )
          })}
        </ul>
      )}
      {choice.hidden.length > most && <SecondaryButton className="self-start" onClick={() => setMost((last) => last + 100)} data-more-rules="">{t('web.data.more')}</SecondaryButton>}
      <form className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); add() }}>
        <span className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
          <label htmlFor={`${id}-column`} className="text-label-sm font-medium">{t('web.data.hidden.column')}</label>
          <input ref={field} id={`${id}-column`} type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={300} placeholder={t('web.data.hidden.example')} value={column} onChange={({ target }) => setColumn(target.value)} className={`${FIELD} h-9 max-sm:h-11 w-full font-mono`} data-new-rule="" />
        </span>
        <span className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-shown`} className="text-label-sm font-medium">{t('web.data.hidden.gets')}</label>
          <select id={`${id}-shown`} value={shown} onChange={({ target }) => setShown(target.value as DataShown)} className={`${FIELD} h-9 max-sm:h-11 max-w-full`} data-new-rule-shown="">
            {DATA_SHOWN.map((one) => <option key={one} value={one}>{shownWord(one, t)}</option>)}
          </select>
        </span>
        <SecondaryButton type="submit" disabled={column.trim() === '' || isFull} data-add-rule="">{t('web.data.hidden.add')}</SecondaryButton>
      </form>
      {isFull && <p className="text-label-sm text-secondary">{t('web.data.hidden.full', { max: formatNumber(DATA_LIMITS.hidden) })}</p>}
    </section>
  )
}
