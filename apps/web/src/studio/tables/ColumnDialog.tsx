/**
 * A column of a decision table (#1475): a new one, or what one is called and what can stand in it. Before a name changes or the column goes,
 * the dialog says who else uses it: the steps that ask the rule, what reads its result, its tests, and the test sets of the project.
 */
import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usesOfRule } from '@nexgile/agent-spec/edit'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { ColumnSaid, TableColumn } from '@nexgile/agent-spec/tables'
import { formatList, formatNumber } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { FieldMissing } from '../changes/parts'
import type { Answer } from '../changes/use-read'
import { RemoveDialog } from '../edit/RemoveDialog'
import { UsedBy } from '../edit/UsedBy'
import { eachOnce } from '../edit/uses'
import { toFirstWrong } from '../first-wrong'
import type { StudioClient } from '../home-store'
import { FIELD, LABEL } from '../tests/parts'
import { useKept } from '../tests/use-kept'
import { amountsWith, COLUMN_TYPES, formOf, hasRoom, newForm, readForm, type ColumnField, type ColumnForm } from './column-form'

export interface ColumnDialogProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  rule: string
  /** The package as it is saved. */
  files: PackageFiles
  columns: readonly TableColumn[]
  /** The one that is changed. Null for a new one. */
  column: TableColumn | null
  /** `goesOn`: they add another one after it. */
  onSay(column: ColumnSaid, goesOn: boolean): void
  onRemove(): void
  onClose(): void
}

/** The test sets of the project whose cases have the fields of this rule. `value` is null: nobody knows yet. */
function useTestSets(client: StudioClient, params: ColumnDialogProps['params'], rule: string): Answer<string[]> {
  const ask = useCallback((signal: AbortSignal) => client.call('studio.tests.get', { params }, { signal }), [client, params])
  const answer = useKept(ask)
  return { ...answer, value: answer.value && answer.value.sets.filter(({ tests }) => tests.kind === 'rule' && tests.id === rule).map(({ title }) => title) }
}

export function ColumnDialog({ client, params, rule, files, columns, column, onSay, onRemove, onClose }: ColumnDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [form, setForm] = useState<ColumnForm>(() => (column ? formOf(column) : newForm(columns.some(({ kind }) => kind === 'input') || columns.length === 0 ? 'input' : 'output')))
  const [isAsked, setIsAsked] = useState(false)
  const [isGoing, setIsGoing] = useState(false)
  const set = (next: Partial<ColumnForm>) => setForm({ ...form, ...next })
  const { column: said, wrong } = useMemo(() => readForm(form, columns, column), [form, columns, column])
  const inSets = useTestSets(client, params, rule)
  const sets = inSets.value ?? []
  /** In the files, it still has the name that it had when they were saved. */
  const inFiles = column ? (column.was ?? column.name) : null
  const uses = useMemo(() => (column && inFiles !== null ? eachOnce(usesOfRule(files, rule, { kind: column.kind, name: inFiles })) : []), [files, rule, column, inFiles])
  const amounts = column ? amountsWith(columns, column) : []
  const isFull = column === null && !hasRoom(columns, form.kind)

  const words = (field: ColumnField): string | null => {
    const what = wrong[field]
    // what is only missing is said when somebody wants to go on
    if (what === undefined || (what === 'empty' && !isAsked)) return null
    return what === 'empty' ? t(`studio.tables.columns.missing.${field}`) : what === 'taken' ? t('studio.tables.columns.taken', { name: said.name }) : what.message
  }
  const say = (goesOn = false) => {
    if (isFull || Object.keys(wrong).length > 0) return setIsAsked(true)
    onSay(said, goesOn)
  }
  if (isGoing && column) {
    const message = [t('studio.tables.columns.usedBy', { count: uses.length }), ...(sets.length > 0 ? [t('studio.tables.columns.inSets', { count: sets.length, sets: formatList(sets) })] : [])].join(' ')
    return <RemoveDialog title={column.title} problem={{ code: 'is_used', message, places: uses }} onClose={() => setIsGoing(false)} onRemove={onRemove} />
  }
  const remove = () => (uses.length > 0 || sets.length > 0 ? setIsGoing(true) : onRemove())
  const types = form.type === 'other' || (column && formOf(column).type === 'other') ? [...COLUMN_TYPES, 'other' as const] : COLUMN_TYPES
  const isRenamed = column !== null && said.name !== column.name
  return (
    <SettingsDialog
      name="column" title={column ? t('studio.tables.columns.change', { title: column.title }) : t('studio.tables.columns.add')} onClose={onClose} onSubmit={() => say()} scrollBody
      description={<p>{t(form.kind === 'input' ? 'studio.tables.columns.about.input' : 'studio.tables.columns.about.output')}</p>}
      actions={
        <>
          {column && <DangerButton onClick={remove} disabled={amounts.length > 0 || inSets.value === null} className="me-auto" data-column-remove="">{t('studio.tables.columns.remove')}</DangerButton>}
          <SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>
          {!column && <SecondaryButton onClick={({ currentTarget }) => { say(true); toFirstWrong(currentTarget.form) }} data-column-say-more="">{t('studio.tables.columns.doAddMore')}</SecondaryButton>}
          <PrimaryButton type="submit" data-column-say="">{t(column ? 'studio.tables.columns.doChange' : 'studio.tables.columns.doAdd')}</PrimaryButton>
        </>
      }
    >
      {!column && (
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <legend className="mb-1.5 text-label-sm font-medium">{t('studio.tables.columns.kind')}</legend>
          {(['input', 'output'] as const).map((kind) => (
            <label key={kind} className="flex min-w-0 items-center gap-2 text-label-sm">
              <input type="radio" name={`${id}-kind`} value={kind} checked={form.kind === kind} onChange={() => set({ kind })} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-column-kind={kind} />
              {t(`studio.tables.columns.kinds.${kind}`)}
            </label>
          ))}
        </fieldset>
      )}
      <TextField id={`${id}-title`} label={t('studio.tables.columns.title')} dir="auto" value={form.title} maxLength={PACKAGE_LIMITS.title} autoComplete="off" onChange={(event) => set({ title: event.target.value })} error={words('title')} data-column-title="" />
      <TextField
        id={`${id}-name`} label={t('studio.tables.columns.name')} dir="ltr" value={form.name ?? said.name} maxLength={PACKAGE_LIMITS.fieldName} autoComplete="off" autoCapitalize="none" spellCheck={false}
        onChange={(event) => set({ name: event.target.value })} hint={t('studio.tables.columns.nameHint')} error={words('name')} data-column-name=""
      />
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-type`} className={LABEL}>{t('studio.tables.columns.type')}</label>
        <select id={`${id}-type`} value={form.type} onChange={(event) => set({ type: event.target.value as ColumnForm['type'] })} className={`${FIELD} h-9 w-full`} data-column-type="">
          {types.map((type) => <option key={type} value={type}>{t(`studio.tables.columns.types.${type}`)}</option>)}
        </select>
      </div>
      {form.type === 'choice' && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-values`} className={LABEL}>{t('studio.tables.columns.values')}</label>
          <textarea
            id={`${id}-values`} dir="auto" rows={4} value={form.values} onChange={(event) => set({ values: event.target.value })} spellCheck={false} aria-invalid={words('values') !== null || undefined} aria-describedby={words('values') === null ? undefined : `${id}-values-error`}
            className={`${FIELD} w-full py-1.5`} data-column-values=""
          />
          {words('values') !== null && <p id={`${id}-values-error`} className="text-label-sm text-destructive">{words('values')}</p>}
        </div>
      )}
      {form.type === 'amount' && <TextField id={`${id}-currency`} label={t('studio.tables.columns.currency')} dir="ltr" value={form.currency} maxLength={3} autoComplete="off" onChange={(event) => set({ currency: event.target.value })} error={words('currency')} data-column-currency="" />}
      <label className="flex min-w-0 items-center gap-2 text-label-sm">
        <input type="checkbox" checked={form.isRequired} onChange={(event) => set({ isRequired: event.target.checked })} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-column-required="" />
        {t(form.kind === 'input' ? 'studio.tables.columns.required.input' : 'studio.tables.columns.required.output')}
      </label>
      {amounts.length > 0 && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.tables.columns.isCurrency', { count: amounts.length, columns: formatList(amounts.map(({ title }) => title)) })}</p>}
      {uses.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-label-sm">{t(isRenamed ? 'studio.tables.columns.follow' : 'studio.tables.columns.uses', { count: uses.length })}</p>
          <UsedBy uses={uses} />
        </div>
      )}
      {/* Who takes it out or renames it has to hear first which sets have it */}
      {column && inSets.value === null && <FieldMissing answer={inSets} label={t('studio.tests.sets.title')} />}
      {isRenamed && sets.length > 0 && <p dir="auto" className="text-label-sm wrap-anywhere" data-column-sets={sets.length}>{t('studio.tables.columns.inSets', { count: sets.length, sets: formatList(sets) })}</p>}
      <p role="alert" className="text-label-sm text-destructive empty:hidden">{isFull ? t('studio.tables.columns.full', { most: formatNumber(PACKAGE_LIMITS.fields) }) : ''}</p>
    </SettingsDialog>
  )
}
