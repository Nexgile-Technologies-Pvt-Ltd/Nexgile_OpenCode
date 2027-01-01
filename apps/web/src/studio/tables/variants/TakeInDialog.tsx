/**
 * Variants out of a workbook (STP-2): somebody chooses a file, sees which variants are in it and what is different in each, says for which value a new
 * one holds, and takes them into the table as one change. Nothing is saved with it, and the file itself goes nowhere.
 */
import { useId, useMemo, useRef, useState, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { FileUp, TriangleAlert } from 'lucide-react'
import { PACKAGE_LIMITS, type DataSchema, type ObjectData } from '@nexgile/agent-spec/schema'
import { choiceOf, fieldsOfChoice, type TableColumn, type TableDraft } from '@nexgile/agent-spec/tables'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatBytes, formatList, formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { Reading } from '../../changes/parts'
import { useFirstNew } from '../../first-new'
import { FIELD, LABEL } from '../../tests/parts'
import { variantIn } from './edits'
import { differencesOf, isTooMany, takeIn, wrongInTaken, type Different, type FoundVariant, type HowMeant, type Left, type TableAsked, type TakenIn, type WrongInTaken } from './take-in'
import { MOST_SHEET_BYTES, SHEET_KINDS, useSheets, type WhyNoSheets } from './use-sheets'
import { ByField } from './VariantDialog'
import { cellText, choicesOf, choiceWords, countWords } from './words'

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')
/** Whole keys: the build gives the pages of Studio only the texts that their code names. */
const WHY_KEYS: Readonly<Record<WhyNoSheets, string>> = {
  kind: 'studio.tables.variants.file.why.kind', too_large: 'studio.tables.variants.file.why.too_large', empty: 'studio.ownTables.why.empty', nothing: 'studio.ownTables.why.empty', gone: 'studio.ownTables.why.gone',
  password: 'studio.ownTables.why.password', too_much: 'studio.ownTables.why.too_much', damaged: 'studio.ownTables.why.damaged', not_loaded: 'crash.partNotLoaded',
}
const MOST_NAMES = 12
const MOST_DIFFERENT = 20
const MOST_CARDS = 40

export interface TakeInDialogProps {
  draft: TableDraft
  columns: readonly TableColumn[]
  input: ObjectData
  /** The table with what was taken, the names of the variants, and the first of them. */
  onTake(next: TableDraft, taken: { file: string; count: number; first: string | null }): void
  onAddColumn(): void
  onClose(): void
}

export function TakeInDialog({ draft, columns, input, onTake, onAddColumn, onClose }: TakeInDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const fields = useMemo(() => fieldsOfChoice(input), [input])
  const [chosen, setBy] = useState(draft.variants?.by || (fields.length === 1 ? fields[0]!.by : ''))
  const asked = useMemo((): TableAsked => ({ columns, draft, input, by: chosen }), [columns, draft, input, chosen])
  const [how, setHow] = useState<HowMeant | null>(null)
  const file = useSheets(asked, how)
  const [said, setSaid] = useState<ReadonlyMap<string, { isOut?: boolean; title?: string; value?: string }>>(new Map())
  const [isAsked, setIsAsked] = useState(false)
  const [shown, setShown] = useMoreLines(MOST_CARDS)
  const [list, goOn] = useFirstNew<HTMLUListElement>()
  const [isOver, setOver] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const schema = chosen === '' ? null : choiceOf({ input }, chosen)
  const { read } = file
  const all = (read?.found.variants ?? []).map((found) => {
    const { isOut = false, title = found.name, value } = said.get(found.name) ?? {}
    return { found, isOut, title, values: value === undefined ? found.values : value.trim() === '' ? [] : [value.trim()] }
  })
  const taken: TakenIn[] = all.filter(({ isOut }) => !isOut).map(({ found, title, values }) => ({ found, title: title.trim(), values }))
  const wrong = wrongInTaken(asked, taken)
  const isFull = isTooMany(draft, taken)
  const isReady = read !== null && !file.isReading && (taken.length > 0 || read.found.basis !== null)
  const say = (name: string, more: { isOut?: boolean; title?: string; value?: string }) => setSaid((now) => new Map([...now, [name, { ...now.get(name), ...more }]]))
  const choose = (files: FileList | null) => {
    const one = files?.[0]
    if (!one) return
    setHow(null)
    setSaid(new Map())
    setIsAsked(false)
    setShown(MOST_CARDS)
    void file.take(one)
  }
  const take = () => {
    if (!isReady) return
    if (chosen === '' || isFull || wrong.size > 0) {
      // what is wrong can stand far down, or behind the last one that is shown
      setIsAsked(true)
      setShown((now) => Math.max(now, ...all.map(({ found }, index) => (wrong.has(found.name) ? index + 1 : 0))))
      return
    }
    const next = takeIn(draft, chosen, read.found.basis, taken)
    const [first] = taken
    const place = next.variants?.of.findIndex(({ id: one }) => !draft.variants?.of.some((old) => old.id === one)) ?? -1
    onTake(next, { file: file.name!, count: taken.length, first: first ? (first.found.takes ?? next.variants?.of[place]?.id ?? null) : null })
  }
  const title = t('studio.tables.variants.file.title')
  if (fields.length === 0) {
    return (
      <SettingsDialog
        name="take-in" title={title} onClose={onClose} onSubmit={onAddColumn} description={<p data-no-field-to-choose="">{t('studio.tables.variants.by.none')}</p>}
        actions={<><SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" data-add-field="">{t('studio.tables.columns.add')}</PrimaryButton></>}
      />
    )
  }
  return (
    <SettingsDialog
      name="take-in" wide="xl" scrollBody title={title} onClose={onClose} onSubmit={take} description={<p>{t('studio.tables.variants.file.about')}</p>}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!isReady} data-take-in="">{taken.length === 0 && read?.found.basis ? t('studio.tables.variants.file.doBasis') : t('studio.tables.variants.file.do', { count: taken.length })}</PrimaryButton>
        </>
      }
    >
      <div
        className={`flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-dashed border-border p-3 ${isOver ? 'outline-2 outline-offset-2 outline-dashed outline-accent' : ''}`} data-variants-file={file.name ?? ''}
        onDragOver={(event) => {
          if (!hasFiles(event)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
          setOver(true)
        }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
        onDrop={(event) => {
          setOver(false)
          if (!hasFiles(event)) return
          event.preventDefault()
          choose(event.dataTransfer.files)
        }}
      >
        <SecondaryButton onClick={() => picker.current?.click()} className="gap-1.5" data-choose-variants-file=""><FileUp aria-hidden="true" className="size-4 shrink-0" />{t(file.name === null ? 'studio.tables.variants.file.choose' : 'studio.tables.variants.file.other')}</SecondaryButton>
        <p className="min-w-0 flex-1 basis-56 text-label-sm text-secondary wrap-anywhere">{file.name === null ? t('studio.tables.variants.file.hint', { max: formatBytes(MOST_SHEET_BYTES) }) : <bdi className="font-medium text-foreground">{file.name}</bdi>}</p>
        <input
          ref={picker} type="file" accept={SHEET_KINDS.join(',')} hidden tabIndex={-1} data-variants-file-input=""
          onChange={({ target }) => {
            choose(target.files)
            // the same file can be chosen again, after it was repaired
            target.value = ''
          }}
        />
      </div>
      {file.refused && <Notice><span dir="auto" className="wrap-anywhere" data-file-refused={file.refused.why}>{t(WHY_KEYS[file.refused.why], { name: file.refused.name, max: formatBytes(MOST_SHEET_BYTES) })}</span></Notice>}
      {!draft.variants?.by && <ByField id={`${id}-by`} input={input} value={chosen} onChange={setBy} />}
      {isAsked && chosen === '' && <p role="alert" className="text-label-sm text-destructive">{t('studio.tables.variants.by.missing')}</p>}
      {file.name !== null && read === null && <Reading text={t('studio.tables.variants.file.reading')} />}
      {read && (
        <>
          <HowItIs id={id} how={how ?? read.how} sheets={read.sheets} columns={columns} hasRows={draft.rows.length > 0} onSay={(next) => { setHow(next); setIsAsked(false) }} />
          {(read.found.left.length > 0 || read.more > 0) && (
            <ul role="list" className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary" aria-label={t('studio.tables.variants.file.notes')} data-left-out={read.found.left.length}>
              {read.found.left.slice(0, MOST_NAMES).map((one) => <li key={`${one.sheet} ${one.why}`} dir="auto" className="wrap-anywhere" data-left={one.why}>{leftWords(t, one)}</li>)}
              {read.found.left.length > MOST_NAMES && <li>{t('studio.tables.variants.file.moreNotes', { count: read.found.left.length - MOST_NAMES })}</li>}
              {read.more > 0 && <li data-more-sheets={read.more}>{t('studio.tables.variants.file.moreSheets', { count: read.more })}</li>}
            </ul>
          )}
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <p role="status" className="min-w-0 flex-1 basis-56 font-medium" data-found={all.length}>
              {all.length === 0 ? t('studio.tables.variants.file.none') : t('studio.tables.variants.file.found', { count: all.length })}
              {read.found.basis && ` ${t('studio.tables.variants.file.basisToo', { count: read.found.basis.rows.length })}`}
            </p>
            {all.length > 1 && (
              <SecondaryButton onClick={() => setSaid((now) => new Map(all.map(({ found: { name } }) => [name, { ...now.get(name), isOut: taken.length > 0 }])))} className="h-8" data-all-or-none="">
                {t(taken.length > 0 ? 'studio.tables.variants.file.leaveAll' : 'studio.tables.variants.file.takeAll')}
              </SecondaryButton>
            )}
          </div>
          {isFull && <p role="alert" className="text-label-sm text-destructive">{t('studio.tables.variants.dialog.full', { most: formatNumber(PACKAGE_LIMITS.variants) })}</p>}
          {all.length > 0 && (
            <ul ref={list} role="list" aria-label={t('studio.tables.variants.title')} aria-busy={file.isReading} className="flex min-w-0 flex-col gap-2">
              {all.slice(0, shown).map((one, index) => (
                <FoundCard
                  key={one.found.name} id={`${id}-${index}`} {...one} schema={schema} columns={columns} basis={read.found.basis ?? draft} known={variantIn(draft, one.found.takes)?.title ?? null}
                  wrong={isAsked ? wrong.get(one.found.name) : hardOnly(wrong.get(one.found.name))} onSay={(more) => say(one.found.name, more)}
                />
              ))}
            </ul>
          )}
          {all.length > shown && <SecondaryButton onClick={goOn(() => setShown(shown + MOST_CARDS))} className="self-start" data-more-variants="">{t('studio.tables.variants.file.showMore', { count: Math.min(MOST_CARDS, all.length - shown) })}</SecondaryButton>}
        </>
      )}
    </SettingsDialog>
  )
}

/** What is only missing is said when somebody wants to go on. */
function hardOnly(wrong: WrongInTaken | undefined): WrongInTaken | undefined {
  if (!wrong) return undefined
  return { ...(wrong.twice !== undefined && { twice: wrong.twice }), ...(wrong.values && wrong.values.why !== 'empty' && { values: wrong.values }) }
}

function leftWords(t: TFunction, { sheet, why, names }: Left): string {
  const some = formatList([...names.slice(0, MOST_NAMES), ...(names.length > MOST_NAMES ? [t('studio.tables.variants.file.moreNames', { count: names.length - MOST_NAMES })] : [])])
  switch (why) {
    case 'no_head': return t('studio.tables.variants.file.left.noHead', { sheet })
    case 'columns': return t('studio.tables.variants.file.left.columns', { sheet, count: names.length, names: some })
    case 'rows': return t('studio.tables.variants.file.left.rows', { sheet, count: names.length, names: some })
    case 'twice': return t('studio.tables.variants.file.left.twice', { sheet, count: names.length, names: some })
    case 'order': return t('studio.tables.variants.file.left.order', { sheet })
  }
}

function HowItIs({ id, how, sheets, columns, hasRows, onSay }: { id: string; how: HowMeant; sheets: readonly { name: string }[]; columns: readonly TableColumn[]; hasRows: boolean; onSay(how: HowMeant): void }) {
  const { t } = useTranslation()
  return (
    <fieldset className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3" data-how={how.by}>
      <legend className={`px-1 ${LABEL}`}>{t('studio.tables.variants.file.how')}</legend>
      <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-1">
        {(['sheets', 'columns'] as const).map((by) => (
          <label key={by} className="flex min-h-7 min-w-0 items-center gap-2 text-label-sm">
            <input type="radio" name={`${id}-how`} value={by} checked={how.by === by} onChange={() => onSay({ ...how, by })} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-how-is={by} />
            {t(by === 'sheets' ? 'studio.tables.variants.file.bySheets' : 'studio.tables.variants.file.byColumns')}
          </label>
        ))}
      </div>
      <div className="flex min-w-0 flex-wrap gap-3">
        {how.by === 'sheets' ? (
          <Choice id={`${id}-basis`} name="basis" label={t('studio.tables.variants.file.basis')} value={how.basis ?? ''} onChange={(basis) => onSay({ ...how, basis: basis || null })}
            options={[{ value: '', words: t(hasRows ? 'studio.tables.variants.file.basisHere' : 'studio.tables.variants.file.basisEmpty') }, ...sheets.map(({ name }) => ({ value: name, words: t('studio.tables.variants.file.sheet', { sheet: name }) }))]} />
        ) : (
          <>
            <Choice id={`${id}-sheet`} name="sheet" label={t('studio.tables.variants.file.whichSheet')} value={how.sheet} onChange={(sheet) => onSay({ ...how, sheet })} options={sheets.map(({ name }) => ({ value: name, words: name }))} />
            <Choice id={`${id}-column`} name="column" label={t('studio.tables.variants.file.whichColumn')} value={String(how.column)} onChange={(column) => onSay({ ...how, column: Number(column) })}
              options={columns.flatMap(({ schema, name }, index) => (schema.type === 'object' ? [] : [{ value: String(index), words: schema.title ?? name }]))} />
          </>
        )}
      </div>
    </fieldset>
  )
}

function Choice({ id, name, label, value, options, onChange }: { id: string; name: string; label: string; value: string; options: readonly { value: string; words: string }[]; onChange(value: string): void }) {
  return (
    <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1.5">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className={`${FIELD} h-9 w-full`} data-file-choice={name}>
        {options.map((one) => <option key={one.value} value={one.value}>{one.words}</option>)}
      </select>
    </div>
  )
}

interface FoundCardProps {
  id: string
  found: FoundVariant
  isOut: boolean
  title: string
  values: readonly string[]
  schema: DataSchema | null | undefined
  columns: readonly TableColumn[]
  basis: Pick<TableDraft, 'rows' | 'otherwise'>
  /** The name of the variant whose place it takes. */
  known: string | null
  wrong: WrongInTaken | undefined
  onSay(more: { isOut?: boolean; title?: string; value?: string }): void
}

function FoundCard({ id, found, isOut, title, values, schema, columns, basis, known, wrong, onSay }: FoundCardProps) {
  const { t } = useTranslation()
  const { name, takes, variant, unread } = found
  const choices = choicesOf(schema)
  const different = useMemo(() => differencesOf(basis, variant), [basis, variant])
  const columnOf = (column: number) => columns[column]?.schema.title ?? columns[column]?.name ?? t('studio.tables.column.note')
  const rowOf = (row: string) => (row === 'otherwise' ? t('studio.tables.row.otherwise') : row)
  const wrongValues = wrong?.values && (wrong.values.why === 'taken' ? t('studio.tables.variants.wrongValues.taken', { value: choiceWords(t, schema, wrong.values.value), variant: wrong.values.by })
    : t(wrong.values.why === 'not_whole' ? 'studio.tables.variants.wrongValues.not_whole' : 'studio.tables.variants.wrongValues.empty'))
  const words = ({ row, column, is, own, basis: under }: Different) =>
    is === 'more' ? t('studio.tables.variants.file.rowMore', { row: rowOf(row) }) : is === 'less' ? t('studio.tables.variants.file.rowLess', { row: rowOf(row) })
      : t('studio.tables.variants.file.cell', { row: rowOf(row), column: columnOf(column!), own: cellText(t, own), basis: cellText(t, under) })
  return (
    <li className={`flex min-w-0 flex-col gap-2 rounded-lg border p-3 ${wrong && !isOut ? 'border-destructive/50' : 'border-border'} ${isOut ? 'bg-sunken' : ''}`} data-found-variant={name} data-takes={takes ?? ''}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <label className="flex min-w-0 items-center gap-2 font-medium">
          <input type="checkbox" checked={!isOut} onChange={() => onSay({ isOut: !isOut })} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-take-it="" />
          <span id={`${id}-name`} dir="auto" className="wrap-anywhere">{name}</span>
        </label>
        <span className="text-label-sm text-secondary wrap-anywhere" data-found-count="">{countWords(t, variant)}</span>
        {takes !== null && <span dir="auto" className="rounded-full bg-info-tint px-2 py-0.5 text-label-sm wrap-anywhere">{t('studio.tables.variants.file.takesPlace', { variant: known || takes })}</span>}
      </div>
      {!isOut && takes === null && (
        <div role="group" aria-labelledby={`${id}-name`} className="flex min-w-0 flex-wrap gap-3">
          <div className="min-w-0 flex-1 basis-48">
            <TextField id={`${id}-title`} label={t('studio.tables.variants.dialog.name')} dir="auto" value={title} maxLength={PACKAGE_LIMITS.title} autoComplete="off" onChange={(event) => onSay({ title: event.target.value })} error={wrong?.title ? t('studio.tables.variants.dialog.noName') : null} data-found-title="" />
          </div>
          <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1.5">
            {choices.length > 0 ? (
              <>
                <label htmlFor={`${id}-value`} className={LABEL}>{t('studio.tables.variants.file.value')}</label>
                <select id={`${id}-value`} value={values[0] ?? ''} onChange={(event) => onSay({ value: event.target.value })} aria-invalid={wrongValues !== undefined || undefined} aria-describedby={wrongValues !== undefined ? `${id}-wrong` : undefined} className={`${FIELD} h-9 w-full`} data-found-value="">
                  <option value="">{t('studio.tables.variants.file.chooseValue')}</option>
                  {choices.map((value) => <option key={value} value={value}>{choiceWords(t, schema, value)}</option>)}
                </select>
                {wrongValues !== undefined && <p id={`${id}-wrong`} role="alert" className="text-label-sm text-destructive wrap-anywhere">{wrongValues}</p>}
              </>
            ) : (
              <TextField id={`${id}-value`} label={t('studio.tables.variants.file.value')} dir="auto" value={values[0] ?? ''} maxLength={PACKAGE_LIMITS.value} autoComplete="off" onChange={(event) => onSay({ value: event.target.value })} error={wrongValues ?? null} data-found-value="" />
            )}
          </div>
        </div>
      )}
      {!isOut && wrong?.twice !== undefined && <p role="alert" className="text-label-sm text-destructive wrap-anywhere">{t('studio.tables.variants.file.twice', { other: wrong.twice, variant: known || takes })}</p>}
      {!isOut && unread.length > 0 && (
        <p dir="auto" className="flex min-w-0 items-start gap-1.5 rounded-md bg-sunken px-2 py-1.5 text-label-sm" data-unread={unread.length}>
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{t('studio.tables.variants.file.unread', { count: unread.length, cells: formatList([...unread.slice(0, 5).map(({ row, column, text }) => t('studio.tables.variants.file.unreadCell', { row: rowOf(row), column: columnOf(column), text })), ...(unread.length > 5 ? [t('studio.tables.variants.file.moreNames', { count: unread.length - 5 })] : [])]) })}</span>
        </p>
      )}
      {!isOut && different.length > 0 && (
        <details className="min-w-0 text-label-sm" data-found-differences={different.length}>
          <summary aria-describedby={`${id}-name`} className="cursor-pointer text-accent">{t('studio.tables.variants.file.different')}</summary>
          <ul role="list" className="mt-1.5 flex min-w-0 flex-col gap-1 border-s-2 border-border ps-3">
            {different.slice(0, MOST_DIFFERENT).map((one) => <li key={`${one.row} ${one.column}`} dir="auto" className="wrap-anywhere">{words(one)}</li>)}
            {different.length > MOST_DIFFERENT && <li className="text-secondary">{t('studio.tables.variants.file.moreDifferent', { count: different.length - MOST_DIFFERENT })}</li>}
          </ul>
        </details>
      )}
    </li>
  )
}
