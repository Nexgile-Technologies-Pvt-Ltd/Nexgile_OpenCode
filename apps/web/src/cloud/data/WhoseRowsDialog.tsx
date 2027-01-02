/** Who sees which rows of one table, or of several at once (ACR-5): nobody for now, everybody all of them, or each person their own. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DATA_LIMITS, DATA_ROWS_IS, DataField, type DataConnection, type DataRowsBy, type DataRowsTable, type DataTable, type DataTableName } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { Labelled, saidOf } from '../Labelled'
import { FIELD } from '../looks'
import { useAnswer } from '../use-answer'
import { NotRead } from './parts'
import { ALL_ROWS, OWN_ROWS, type RowsSaid } from './rows-draft'
import { tableTitle } from './words'

/** Tables whose columns are read at the same time. */
const AT_ONCE = 6
type Is = DataRowsTable['is']
type Sees = 'nobody' | DataRowsTable['sees']

interface WhoseRowsDialogProps {
  connection: DataConnection
  by: Exclude<DataRowsBy, 'everyone'>
  tables: readonly DataTableName[]
  /** What holds for the one table now. Null: nothing, or there are several. */
  before: DataRowsTable | null
  onClose(): void
  /** Null: the tables are closed. */
  onSay(said: RowsSaid | null): void
}

/** The columns that all of these tables have, in the order of the first one. */
export function columnsOfAll(tables: ReadonlyArray<Pick<DataTable, 'columns'>>): DataTable['columns'] {
  const [first, ...others] = tables
  const names = others.map(({ columns }) => new Set(columns.map(({ name }) => name)))
  return first?.columns.filter(({ name }) => names.every((all) => all.has(name))) ?? []
}

export function WhoseRowsDialog({ connection: { id: connectionId, version }, by, tables, before, onClose, onSay }: WhoseRowsDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = useCurrentOrg()
  const [sees, setSees] = useState<Sees | null>(before?.sees ?? (tables.length === 1 ? 'nobody' : null))
  const [column, setColumn] = useState(before?.column ?? '')
  const [is, setIs] = useState<Exclude<Is, null> | ''>(before?.is ?? '')
  const [field, setField] = useState(before?.field ?? '')
  const [wrong, setWrong] = useState<{ column?: string; is?: string; field?: string }>({})
  const isByColumn = by === 'column' && sees === 'own'
  const read = useAnswer(isByColumn ? `${connectionId}|${version}|${tables.map(tableTitle).join('|')}` : null, async (signal) => {
    const found: DataTable[] = []
    for (let from = 0; from < tables.length; from += AT_ONCE) {
      found.push(...await Promise.all(tables.slice(from, from + AT_ONCE).map(async ({ schema, name }) => (await platform.call('data.table', { params: { orgId, connectionId }, query: { schema, name } }, { signal })).table)))
    }
    return columnsOfAll(found)
  })
  // only helps to write the same field the same way, so nothing is said when it cannot be read
  const known = useAnswer(isByColumn && is === 'field' ? orgId : null, async (signal) => (await platform.call('data.people', { params: { orgId }, query: { limit: 1 } }, { signal })).fields)
  const columns = read.value ?? []
  const isColumnGone = read.value !== null && column !== '' && !columns.some(({ name }) => name === column)
  const say = () => {
    if (sees === null) return
    if (sees !== 'own') return onSay(sees === 'all' ? ALL_ROWS : null)
    if (by !== 'column') return onSay(OWN_ROWS)
    if (!read.value) return
    const name = DataField.safeParse(field)
    const found = {
      ...(column === '' || isColumnGone ? { column: t('web.data.rows.dialog.missing') } : {}), ...(is === '' ? { is: t('web.data.rows.dialog.missing') } : {}),
      ...(is === 'field' && !name.success ? { field: t('web.data.rows.dialog.fieldWrong', { max: formatNumber(DATA_LIMITS.fieldChars) }) } : {}),
    }
    setWrong(found)
    const first = (['column', 'is', 'field'] as const).find((one) => found[one] !== undefined)
    if (first) return document.getElementById(`${id}-${first}`)?.focus()
    onSay({ sees: 'own', column, is: is as Exclude<Is, null>, field: is === 'field' ? name.data! : null })
  }
  const options = [
    { one: 'nobody', label: 'closed', hint: 'web.data.rows.dialog.closedHint' }, { one: 'all', label: 'all', hint: 'web.data.rows.dialog.allHint' }, { one: 'own', label: 'own', hint: `web.data.rows.dialog.ownHint.${by}` },
  ] as const
  const title = tables.length === 1 ? t('web.data.rows.dialog.one', { table: shortName(tableTitle(tables[0]!), 80) }) : t('web.data.rows.dialog.many', { count: tables.length, number: formatNumber(tables.length) })
  return (
    <SettingsDialog
      name="data-whose-rows" wide scrollBody title={<span className="wrap-anywhere">{title}</span>} onClose={onClose} onSubmit={say}
      actions={<><SecondaryButton onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={sees === null || (isByColumn && !read.value)} data-take-over="">{t('web.data.rows.dialog.apply')}</PrimaryButton></>}
    >
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="sr-only">{title}</legend>
        {options.map(({ one, label, hint }) => (
          <label key={one} className="flex cursor-pointer items-start gap-2.5 py-1 text-label pointer-coarse:py-2.5">
            <input type="radio" name={`${id}-sees`} checked={sees === one} onChange={() => setSees(one)} className="mt-1 size-4 shrink-0 accent-accent-solid" data-sees={one} />
            <span className="min-w-0">{t(`web.data.rows.dialog.${label}`)}<span className="block text-label-sm text-secondary">{t(hint)}</span></span>
          </label>
        ))}
      </fieldset>
      {isByColumn && (
        <div className="flex min-w-0 flex-col gap-4">
          {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={read.again} />}
          {!read.value && read.error === null && <p role="status" className="text-label text-secondary">{t('web.data.reading')}</p>}
          {read.value && columns.length === 0 && <p role="alert" className="text-label-sm text-destructive">{t('web.data.rows.dialog.noColumn')}</p>}
          {read.value && columns.length > 0 && (
            <>
              <Labelled id={`${id}-column`} label={t('web.data.rows.dialog.column')} problem={wrong.column}>
                <select {...saidOf(`${id}-column`, false, wrong.column ?? null)} value={isColumnGone ? '' : column} onChange={({ target }) => { setColumn(target.value); setWrong({}) }} className={`${FIELD} h-9 max-sm:h-11 w-full`} data-rows-column="">
                  <option value="">{t('web.data.rows.dialog.chooseColumn')}</option>
                  {columns.map(({ name, type }) => <option key={name} value={name}>{`${name} (${type})`}</option>)}
                </select>
              </Labelled>
              <Labelled id={`${id}-is`} label={t('web.data.rows.dialog.is')} problem={wrong.is}>
                <select {...saidOf(`${id}-is`, false, wrong.is ?? null)} value={is} onChange={({ target }) => { setIs(target.value as Exclude<Is, null> | ''); setWrong({}) }} className={`${FIELD} h-9 max-sm:h-11 w-full`} data-rows-is="">
                  <option value="">{t('web.data.rows.dialog.missing')}</option>
                  {DATA_ROWS_IS.map((one) => <option key={one} value={one}>{t(`web.data.rows.dialog.is${one === 'address' ? 'Address' : one === 'groups' ? 'Groups' : 'Field'}`)}</option>)}
                </select>
              </Labelled>
              {is === 'field' && (
                <Labelled id={`${id}-field`} label={t('web.data.rows.dialog.field')} hint={t('web.data.rows.dialog.fieldHint')} problem={wrong.field}>
                  <input
                    {...saidOf(`${id}-field`, true, wrong.field ?? null)} type="text" dir="auto" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={DATA_LIMITS.fieldChars} list={`${id}-fields`} value={field}
                    onChange={({ target }) => { setField(target.value); setWrong({}) }} className={`${FIELD} h-9 max-sm:h-11 w-full`} data-rows-field=""
                  />
                  <datalist id={`${id}-fields`}>{known.value?.map((one) => <option key={one} value={one} />)}</datalist>
                </Labelled>
              )}
            </>
          )}
        </div>
      )}
    </SettingsDialog>
  )
}
