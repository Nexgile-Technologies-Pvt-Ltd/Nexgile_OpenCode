/** One table or view of a database: its columns and what a chat gets of each, how a view is made, and a hidden column that is not there any more (WIS-4). */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DATA_SHOWN, type DataConnection, type DataShown, type DataTable, type DataTableName } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ListSearch } from '../../settings/components/SettingsList'
import { nameProps } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { SwitchLine } from '../SwitchLine'
import { FIELD } from '../looks'
import { useAnswer } from '../use-answer'
import { isTrusted, shownOf, withNewName, withShown, withTrust, type Choice } from './choice'
import { NotRead, Pill } from './parts'
import { listOf, shownWord, tableTitle } from './words'

/** So many columns are drawn at first, and with each press: a table may have thousands. */
const COLUMNS = 100
export const ANSWERS = ['all', ...DATA_SHOWN] as const

interface TableDialogProps {
  connection: DataConnection
  table: DataTableName
  /** What is chosen now, saved or not. */
  choice: Choice
  /** The names of the schemas that there are. */
  schemas: readonly string[]
  /** Null: somebody who only looks. */
  onChoice: ((change: (choice: Choice) => Choice) => void) | null
  onClose(): void
}

export function TableDialog({ connection, table, choice, schemas, onChoice, onClose }: TableDialogProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const { id: connectionId } = connection
  const read = useAnswer(`${connectionId}|${connection.version}|${tableTitle(table)}`, async (signal) => (await platform.call('data.table', { params: { orgId, connectionId }, query: { schema: table.schema, name: table.name } }, { signal })).table)
  const found = read.value
  return (
    <SettingsDialog
      name="data-table" wide="lg" scrollBody title={<span {...nameProps(tableTitle(table), 120)} />} onClose={onClose} onSubmit={onClose}
      actions={<PrimaryButton type="submit" data-done="">{t('web.data.table.done')}</PrimaryButton>}
      description={onChoice ? <p>{t('web.data.table.about')}</p> : undefined}
    >
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={read.again} />}
      {!found && read.error === null && <p role="status" className="text-label text-secondary">{t('web.data.reading')}</p>}
      {found && <Contents found={found} saved={connection} choice={choice} schemas={schemas} onChoice={onChoice} />}
    </SettingsDialog>
  )
}

function Contents({ found, saved, choice, schemas, onChoice }: { found: DataTable; saved: DataConnection } & Pick<TableDialogProps, 'choice' | 'schemas' | 'onChoice'>) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState('')
  const [most, setMost] = useMoreLines(COLUMNS)
  const { columns, view, lost, about, rows, kind } = found
  const words = text.trim().toLowerCase()
  const matching = useMemo(() => (words === '' ? columns : columns.filter(({ name, about: said }) => `${name} ${said ?? ''}`.toLowerCase().includes(words))), [columns, words])
  /** What the rules say now. One that no rule names can be hidden all the same, because the database makes it of a hidden one: that is known for what is saved. */
  const answerOf = (column: DataTable['columns'][number]): { shown: DataShown | 'all'; usual: DataShown | 'all'; isMadeOf: boolean } => {
    const usual = shownOf(saved, found, column.name) === undefined ? column.shown : 'all'
    const said = shownOf(choice, found, column.name)
    return { shown: said ?? usual, usual, isMadeOf: said === undefined && usual !== 'all' }
  }
  return (
    <div className="flex min-w-0 flex-col gap-4" data-table={tableTitle(found)}>
      {(about || rows !== null) && <p className="text-label-sm text-secondary wrap-anywhere">{[rows !== null && t('web.data.table.rows', { count: Math.round(rows), number: formatNumber(Math.round(rows)) }), about].filter(Boolean).join(' · ')}</p>}
      {onChoice && lost.map((column) => <LostColumn key={column} column={column} found={found} choice={choice} schemas={schemas} onChoice={onChoice} />)}
      {onChoice && view && kind === 'view' && (found.state === 'look_at_view' || isTrusted(choice, found, view.mark)) && (
        <section aria-labelledby={`${id}-view`} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-view="">
          <h3 id={`${id}-view`} className="text-label font-semibold">{t('web.data.view.title')}</h3>
          <p className="text-label-sm text-secondary wrap-anywhere">{view.uses.length > 0 ? t('web.data.view.uses', { tables: listOf(view.uses.map(tableTitle)) }) : t('web.data.view.about')}</p>
          {view.definition === null
            ? <p className="text-label-sm text-secondary">{t('web.data.view.notSaid')}</p>
            : <pre tabIndex={0} aria-label={t('web.data.view.definition')} className="max-h-60 min-w-0 overflow-auto rounded-md bg-sunken p-2.5 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere" dir="ltr">{view.definition}</pre>}
          <SwitchLine label={t('web.data.view.allow')} hint={t('web.data.view.allowHint')} checked={isTrusted(choice, found, view.mark)} onChange={(isAllowed) => onChoice((last) => withTrust(last, found, view.mark, isAllowed))} name="allow-view" />
        </section>
      )}
      <section aria-labelledby={`${id}-columns`} className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 id={`${id}-columns`} className="text-label font-semibold">{t('web.data.table.columns', { count: columns.length, number: formatNumber(columns.length) })}</h3>
          {columns.length > 10 && <ListSearch label={t('web.data.table.search')} value={text} onChange={(next) => { setText(next); setMost(COLUMNS) }} />}
        </div>
        {matching.length === 0 && <p role="status" className="text-label-sm text-secondary">{t('web.data.table.noneFound')}</p>}
        <ul className="flex min-w-0 flex-col divide-y divide-border">
          {matching.slice(0, most).map((column) => {
            const { shown, usual, isMadeOf } = answerOf(column)
            return (
              <li key={column.name} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2" data-column={column.name} data-shown={shown}>
                <span className="flex min-w-0 flex-1 basis-48 flex-col">
                  <span className="font-mono text-label-sm wrap-anywhere" dir="auto">{column.name}</span>
                  <span className="text-caption text-secondary wrap-anywhere">{[column.type, column.about, isMadeOf && t('web.data.table.madeOfHidden')].filter(Boolean).join(' · ')}</span>
                </span>
                {onChoice
                  ? (
                      <select value={shown} aria-label={t('web.data.table.answerFor', { column: column.name })} onChange={({ target }) => onChoice((last) => withShown(last, found, column.name, target.value as DataShown | 'all', usual))} className={`${FIELD} h-9 max-sm:h-11 max-w-full`} data-answer="">
                        {ANSWERS.map((one) => <option key={one} value={one}>{shownWord(one, t)}</option>)}
                      </select>
                    )
                  : shown !== 'all' && <Pill said={{ key: `web.data.shown.${shown}`, tone: 'quiet' }} />}
              </li>
            )
          })}
        </ul>
        {matching.length > most && <SecondaryButton className="self-start" onClick={() => setMost((last) => last + COLUMNS)} data-more-columns="">{t('web.data.table.moreColumns', { number: formatNumber(matching.length - most), count: matching.length - most })}</SecondaryButton>}
      </section>
    </div>
  )
}

/** It was hidden, and there is no column of that name: only a person knows whether it is gone or has another name. */
function LostColumn({ column, found, choice, schemas, onChoice }: { column: string; found: DataTable; choice: Choice; schemas: readonly string[]; onChoice(change: (choice: Choice) => Choice): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [next, setNext] = useState('')
  const isAnswered = !choice.hidden.some((rule) => rule.table !== null && rule.column.toLowerCase() === column.toLowerCase() && (rule.schema ?? found.schema).toLowerCase() === found.schema.toLowerCase() && rule.table.toLowerCase() === found.name.toLowerCase())
  if (isAnswered) return null
  return (
    <Notice>
      <span className="flex min-w-0 flex-col gap-2" data-lost={column}>
        <span className="wrap-anywhere">{t('web.data.lost.about', { column })}</span>
        <span className="flex min-w-0 flex-wrap items-end gap-2">
          <span className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
            <label htmlFor={`${id}-next`} className="text-label-sm font-medium">{t('web.data.lost.nowCalled')}</label>
            <select id={`${id}-next`} value={next} onChange={({ target }) => setNext(target.value)} className={`${FIELD} h-9 max-sm:h-11 w-full text-foreground`} data-lost-next="">
              <option value="">{t('web.data.lost.choose')}</option>
              {found.columns.map(({ name }) => <option key={name} value={name}>{name}</option>)}
            </select>
          </span>
          <SecondaryButton disabled={next === ''} onClick={() => onChoice((last) => withNewName(last, found, column, next, schemas))} data-lost-hide="">{t('web.data.lost.hide')}</SecondaryButton>
          <SecondaryButton onClick={() => onChoice((last) => withNewName(last, found, column, null, schemas))} data-lost-gone="">{t('web.data.lost.gone')}</SecondaryButton>
        </span>
      </span>
    </Notice>
  )
}
