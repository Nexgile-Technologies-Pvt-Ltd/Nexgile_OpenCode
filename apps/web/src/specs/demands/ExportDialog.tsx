/**
 * **Export** of a list of demands (SCP-1): every demand as CSV, or the customer's own Excel file with the answers in the
 * columns a person chooses. The file suggests the columns by their headings and the words by its own choices.
 */
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEMAND_FILL_FIELDS, DEMAND_LIMITS, DEMAND_STATES, type DemandFillField, type DemandList, type DemandWorkbook, type DemandWorkbookSheet } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useOneAction } from '../hooks/useOneAction'
import { spreadsheetQuery } from '../spreadsheet'
import { fileNameOf } from '../file-name'
import { characters, columnName, demandsProblem, FILL_KEYS, fillBody, fillFault, fillFormOf, STATE_KEYS, writtenOver, type FillForm } from './model'
import { FIELD, Labelled, SELECT, type DemandsClient } from './parts'

export interface ExportDialogProps {
  client: DemandsClient
  orgId: string
  projectId: string
  list: DemandList
  onClose(): void
  save?(blob: Blob, fileName: string): void
}

export function ExportDialog({ client, orgId, projectId, list, onClose, save = saveBlobAs }: ExportDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const params = { orgId, projectId, listId: list.id }
  const csv = useOneAction(demandsProblem)
  const fill = useOneAction(demandsProblem)
  const books = list.files.filter((f) => f.isWorkbook)
  const [fileId, setFileId] = useState(books[0]?.fileId ?? null)
  const [book, setBook] = useState<{ fileId: string; value: DemandWorkbook | null; error: unknown } | null>(null)
  const [form, setForm] = useState<FillForm | null>(null)
  const [round, setRound] = useState(0)
  const [said, setSaid] = useState('')

  useEffect(() => {
    if (fileId === null) return
    let live = true
    setBook(null)
    setForm(null)
    client.call('specs.demandLists.workbook', { params: { orgId, projectId, listId: list.id }, query: { fileId } }).then(
      (value) => {
        if (!live) return
        setBook({ fileId, value, error: null })
        setForm(fillFormOf(value))
      },
      (error: unknown) => live && setBook({ fileId, value: null, error }),
    )
    return () => {
      live = false
    }
  }, [client, orgId, projectId, list.id, fileId, round])

  const fault = form ? fillFault(form) : null
  const longWord = form ? DEMAND_STATES.find((s) => characters(form.words[s]) > DEMAND_LIMITS.stateWordChars) : undefined
  const download = async (res: Response, fallback: string) => {
    const name = fileNameOf(res.headers.get('content-disposition'), fallback)
    save(await res.blob(), name)
    setSaid(t('specs.demands.export.saved', { name }))
  }
  return (
    <SettingsDialog
      name="export-demands"
      title={t('specs.demands.export.title')}
      busy={csv.busy || fill.busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => undefined}
      actions={<SecondaryButton onClick={onClose} disabled={csv.busy || fill.busy}>{t('specs.demands.close')}</SecondaryButton>}
    >
      <p role="status" data-press-result="" className={said ? 'text-label-sm font-medium wrap-anywhere' : 'sr-only'} data-export-said="">{said}</p>
      <section className="flex min-w-0 flex-col items-start gap-2" aria-labelledby={`${id}-csv`}>
        <h3 id={`${id}-csv`} className="text-label-sm font-semibold">{t('specs.demands.export.csv')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.demands.export.csvHint', { count: list.counts.listed })}</p>
        <SecondaryButton disabled={csv.busy} aria-busy={csv.busy} onClick={() => void csv.run(async () => download(await client.download('specs.demandLists.exportCsv', { params, query: spreadsheetQuery() }), `${list.name}.csv`))} data-export-csv="">
          {t(csv.busy ? 'specs.demands.export.busy' : 'specs.demands.export.csvButton')}
        </SecondaryButton>
        <SpecsProblemNotice problem={csv.problem} />
      </section>
      <section className="flex min-w-0 flex-col gap-3 border-t border-border pt-4" aria-labelledby={`${id}-excel`} data-export-excel={books.length}>
        <h3 id={`${id}-excel`} className="text-label-sm font-semibold">{t('specs.demands.export.excel')}</h3>
        <p className="text-label-sm text-foreground/70">{t(books.length === 0 ? 'specs.demands.export.noExcel' : 'specs.demands.export.excelHint')}</p>
        {books.length > 1 && (
          <Labelled id={`${id}-file`} label={t('specs.demands.export.file')}>
            <select id={`${id}-file`} className={SELECT} value={fileId ?? ''} disabled={fill.busy} onChange={(event) => setFileId(event.target.value)} data-export-file="">
              {books.map((f) => <option key={f.fileId} value={f.fileId}>{f.name ?? t('specs.demands.files.hidden')}</option>)}
            </select>
          </Labelled>
        )}
        {fileId !== null && book === null && <SkeletonRows rows={2} label={t('specs.demands.export.reading')} />}
        {book?.error != null && <SpecsProblemNotice problem={demandsProblem(book.error)} onRetry={() => setRound((n) => n + 1)} />}
        {book?.value && form && (
          <>
            {book.value.withoutRow > 0 && <p className="text-label-sm" data-export-without-row={book.value.withoutRow}>{t('specs.demands.export.withoutRow', { count: book.value.withoutRow })}</p>}
            {book.value.sheets.length === 0 ? (
              <p className="text-label-sm">{t('specs.demands.export.noSheets')}</p>
            ) : (
              <>
                {book.value.sheets.map((sheet, i) => (
                  <SheetFields
                    key={sheet.name}
                    sheet={sheet}
                    columns={form.sheets[i]!.columns}
                    busy={fill.busy}
                    twice={fault?.kind === 'twice' && fault.sheet === sheet.name ? fault.column : null}
                    onColumn={(field, column) => {
                      setSaid('')
                      setForm((f) => ({ ...f!, sheets: f!.sheets.map((s, n) => (n === i ? { ...s, columns: { ...s.columns, [field]: column } } : s)) }))
                    }}
                  />
                ))}
                <WordFields form={form} choices={book.value.sheets.flatMap((s) => s.columns.flatMap((c) => c.choices))} busy={fill.busy} tooLong={longWord !== undefined} onForm={setForm} />
                {fault?.kind === 'nothing' && <p className="text-label-sm" data-export-nothing="">{t('specs.demands.export.nothing')}</p>}
                <PrimaryButton
                  className="self-start"
                  disabled={fill.busy || fault !== null || longWord !== undefined}
                  aria-busy={fill.busy}
                  data-export-fill=""
                  onClick={() => void fill.run(async () => download(await client.download('specs.demandLists.fillWorkbook', { params, body: fillBody(book.fileId, form) }), `${list.name}.xlsx`))}
                >
                  {t(fill.busy ? 'specs.demands.export.busy' : 'specs.demands.export.excelButton')}
                </PrimaryButton>
              </>
            )}
          </>
        )}
        <SpecsProblemNotice problem={fill.problem} />
      </section>
    </SettingsDialog>
  )
}

function SheetFields({ sheet, columns, busy, twice, onColumn }: { sheet: DemandWorkbookSheet; columns: FillForm['sheets'][number]['columns']; busy: boolean; twice: number | null; onColumn(field: DemandFillField, column: number | null): void }) {
  const { t } = useTranslation()
  const id = useId()
  const over = writtenOver(sheet, columns)
  return (
    <fieldset className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-export-sheet={sheet.name}>
      <legend className="px-1 text-label-sm font-medium wrap-anywhere">{t(sheet.isHidden ? 'specs.demands.export.hiddenSheet' : 'specs.demands.export.sheet', { name: sheet.name, count: sheet.demands })}</legend>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {DEMAND_FILL_FIELDS.map((field) => (
          <Labelled key={field} id={`${id}-${field}`} label={t(FILL_KEYS[field])}>
            <select id={`${id}-${field}`} className={SELECT} value={columns[field] ?? ''} disabled={busy} onChange={(event) => onColumn(field, event.target.value ? Number(event.target.value) : null)} data-export-column={field}>
              <option value="">{t('specs.demands.export.notWritten')}</option>
              {sheet.columns.map((c) => <option key={c.column} value={c.column}>{t(c.isHidden ? 'specs.demands.export.hiddenColumn' : c.heading ? 'specs.demands.export.column' : 'specs.demands.export.freeColumn', { column: columnName(c.column), heading: c.heading })}</option>)}
            </select>
          </Labelled>
        ))}
      </div>
      {twice !== null && <p role="alert" className="text-label-sm text-destructive">{t('specs.demands.export.twice', { column: columnName(twice) })}</p>}
      {over.filled > 0 && <p className="text-label-sm" data-export-over={over.filled}>{t('specs.demands.export.over', { count: over.filled })}</p>}
      {over.formulas > 0 && <p className="text-label-sm" data-export-formulas={over.formulas}>{t('specs.demands.export.formulas', { count: over.formulas })}</p>}
    </fieldset>
  )
}

function WordFields({ form, choices, busy, tooLong, onForm }: { form: FillForm; choices: readonly string[]; busy: boolean; tooLong: boolean; onForm(form: FillForm): void }) {
  const { t } = useTranslation()
  const id = useId()
  const offered = useMemo(() => [...new Set(choices)].slice(0, 100), [choices])
  return (
    <fieldset className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3">
      <legend className="px-1 text-label-sm font-medium">{t('specs.demands.export.words')}</legend>
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.demands.export.wordsHint')}</p>
      <datalist id={`${id}-choices`}>{offered.map((c) => <option key={c} value={c} />)}</datalist>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {DEMAND_STATES.map((s) => (
          <Labelled key={s} id={`${id}-${s}`} label={t(STATE_KEYS[s])}>
            <input id={`${id}-${s}`} list={offered.length > 0 ? `${id}-choices` : undefined} dir="auto" autoComplete="off" className={FIELD} value={form.words[s]} disabled={busy} aria-describedby={`${id}-hint`} onChange={(event) => onForm({ ...form, words: { ...form.words, [s]: event.target.value } })} data-export-word={s} />
          </Labelled>
        ))}
      </div>
      {tooLong && <p role="alert" className="text-label-sm text-destructive">{t('specs.demands.answer.tooLong', { max: DEMAND_LIMITS.stateWordChars })}</p>}
    </fieldset>
  )
}
