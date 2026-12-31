/**
 * Decision tables out of a DMN file (#1768). The page says what of the file is taken over and what is not before anything of it is opened. A
 * table opens like a new one that somebody has begun: nothing is saved, and a cell that was not understood is empty until a person writes it.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { MOST_DMN_BYTES, readDmn, type DmnLeft, type DmnNote, type DmnNoteOfTable, type DmnRead, type DmnTable } from '@nexgile/agent-spec/dmn'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { formatBytes, formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { idsOf } from '../edit/new-things'
import { useGap } from '../gaps'
import { newTable, otherId, type RuleFile } from './rule-file'
import type { KeptTable } from './table-store'

/** Cells that are named one by one. The rest stands in the notes of their rows. */
const MOST_CELLS = 20

export function noteWords(t: TFunction, note: Exclude<DmnNoteOfTable, { about: 'cell' }>): string {
  const words = wordsOfNote(t, note)
  return note.variant === undefined ? words : t('studio.tables.dmn.inVariant', { variant: note.variant, words })
}
function wordsOfNote(t: TFunction, note: Exclude<DmnNote, { about: 'cell' }>): string {
  switch (note.about) {
    case 'alone': return note.of === '' ? t('studio.tables.dmn.note.aloneGone') : t('studio.tables.dmn.note.alone', { of: note.of })
    case 'any': return t('studio.tables.dmn.note.any')
    case 'asks': return t('studio.tables.dmn.note.asks', { count: note.decisions.length, decisions: formatList(note.decisions) })
    case 'counted': return t('studio.tables.dmn.note.counted', { column: note.column })
    case 'no_result': return t('studio.tables.dmn.note.no_result', { count: note.rows, column: note.column })
    case 'type': return t(note.text === '' ? 'studio.tables.dmn.note.noType' : 'studio.tables.dmn.note.type', { column: note.column, text: note.text })
    default: return t(`studio.tables.dmn.note.${note.about}`, { column: note.column, text: note.text })
  }
}

/** "Row 3, Amount:". A row that only a variant has stands in no line of the basis, so it has its name. */
function cellWords(t: TFunction, { draft }: Pick<DmnTable, 'draft'>, { row, column, variant }: Extract<DmnNoteOfTable, { about: 'cell' }>): string {
  const place = draft.rows.findIndex(({ id }) => id === row)
  const words = t('studio.tables.dmn.cell', { row: place < 0 ? row : formatNumber(place + 1), column })
  return variant === undefined ? words : t('studio.tables.dmn.inVariant', { variant, words })
}

export const leftWords = (t: TFunction, { why, text }: DmnLeft): string =>
  why === 'no_table' ? t(text === 'businessKnowledgeModel' ? 'studio.tables.dmn.left.function' : 'studio.tables.dmn.left.no_table') : t(`studio.tables.dmn.left.${why}`, { text, most: formatNumber(why === 'too_many_rows' ? PACKAGE_LIMITS.rows : PACKAGE_LIMITS.fields) })

/** The table as one that somebody has begun and not saved. */
export function begunWith(table: DmnTable, { name, files, version, day }: { /** Of the file. */ name: string; files: PackageFiles; version: number; day: string }): { file: RuleFile; begun: KeptTable } {
  const id = idsOf(files, 'rules').includes(table.id) ? otherId(table.id, files) : table.id
  const { rule } = newTable(id, { title: table.title, saidBy: '', files, day })
  const head = { ...rule, ...(table.description !== '' && { description: table.description }), source: { kind: 'document' as const, ref: [...name].slice(0, PACKAGE_LIMITS.value).join('') } }
  return { file: { rule: head, text: '' }, begun: { id: crypto.randomUUID(), base: version, table: { rule: id, text: '', head, draft: table.draft } } }
}

export function DmnDialog({ files, version, day, onOpen, onClose }: { files: PackageFiles; version: number; day: string; onOpen(next: ReturnType<typeof begunWith>): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const hasAllWays = useGap('flw', useCurrentOrg().orgId)
  const [read, setRead] = useState<{ name: string; found: DmnRead } | null>(null)
  const choose = async (file: File | undefined) => {
    if (!file) return
    setRead({ name: file.name, found: file.size > MOST_DMN_BYTES ? { ok: false, why: 'too_large' } : readDmn(new Uint8Array(await file.arrayBuffer()), { oneRow: !hasAllWays }) })
  }
  return (
    <SettingsDialog name="dmn" wide="lg" scrollBody title={t('studio.tables.dmn.title')} description={<p>{t('studio.tables.dmn.about')}</p>} onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>}>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-file`} className="font-medium">{t('studio.tables.dmn.file')}</label>
        <input
          id={`${id}-file`} type="file" accept=".dmn,.xml,application/xml,text/xml" aria-describedby={`${id}-hint`} data-dmn-file="" onChange={(event) => void choose(event.target.files?.[0])}
          className="max-w-full min-w-0 rounded-md text-label-sm outline-none file:me-3 file:cursor-pointer file:rounded-md file:border file:border-solid file:border-[color:var(--border-control)] file:bg-raised file:px-3 file:py-1.5 file:font-medium focus-visible:ring-2 focus-visible:ring-accent"
        />
        <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('studio.tables.dmn.fileHint', { max: formatBytes(MOST_DMN_BYTES) })}</p>
      </div>
      <div aria-live="polite" className="flex min-w-0 flex-col gap-4">
        {read && <DmnFound found={read.found} onOpen={(table) => onOpen(begunWith(table, { name: read.name, files, version, day }))} />}
      </div>
    </SettingsDialog>
  )
}

/** `onOpen`: each table opens by itself. Without it, whoever shows them has one button for all. */
export function DmnFound({ found, onOpen }: { found: DmnRead; onOpen?(table: DmnTable): void }) {
  const { t } = useTranslation()
  if (!found.ok) return <p role="alert" className="text-destructive wrap-anywhere" data-dmn-refused={found.why}>{t(`studio.tables.dmn.refused.${found.why}`, { line: formatNumber(found.line ?? 1), max: formatBytes(MOST_DMN_BYTES) })}</p>
  const { tables, left } = found
  return (
    <>
      <p className="font-medium" data-dmn-tables={tables.length}>{tables.length === 0 ? t('studio.tables.dmn.nothing') : t('studio.tables.dmn.found', { count: tables.length })}</p>
      {tables.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-3">
          {tables.map((table) => {
            const cells = table.notes.filter((note) => note.about === 'cell')
            const others = table.notes.filter((note) => note.about !== 'cell')
            const columns = table.draft.columns.length
            const variants = table.draft.variants?.of.length ?? 0
            return (
              <li key={table.id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised p-3 sm:p-4" data-dmn-table={table.id}>
                <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1 basis-56">
                    <h3 dir="auto" className="font-semibold wrap-anywhere">{table.title}</h3>
                    <p className="text-label-sm text-secondary">{t('studio.tables.dmn.size', { rows: t('studio.tables.rows', { count: table.draft.rows.length }), columns: t('studio.tables.dmn.columns', { count: columns }) })}{variants > 0 && ` ${t('studio.tables.dmn.variants', { count: variants, number: formatNumber(variants) })}`}</p>
                  </div>
                  {onOpen && <PrimaryButton onClick={() => onOpen(table)} aria-label={t('studio.tables.dmn.openOne', { title: table.title })}>{t('studio.tables.dmn.open')}</PrimaryButton>}
                </div>
                {table.notes.length === 0 && <p className="text-label-sm">{t('studio.tables.dmn.whole')}</p>}
                {others.length > 0 && <ul className="flex list-disc flex-col gap-1 ps-5 text-label-sm">{others.map((note, index) => <li key={index} dir="auto" className="wrap-anywhere" data-dmn-note={note.about}>{noteWords(t, note)}</li>)}</ul>}
                {cells.length > 0 && (
                  <div className="flex min-w-0 flex-col gap-1 text-label-sm">
                    <p className="font-medium" data-dmn-cells={cells.length}>{t('studio.tables.dmn.cells', { count: cells.length })}</p>
                    <ul className="flex list-disc flex-col gap-1 ps-5">
                      {cells.slice(0, MOST_CELLS).map((note) => <li key={`${note.variant ?? ''} ${note.row} ${note.column}`} dir="auto" className="wrap-anywhere">{cellWords(t, table, note)} <code dir="ltr">{note.text}</code></li>)}
                    </ul>
                    {cells.length > MOST_CELLS && <p>{t('studio.tables.dmn.moreCells', { count: cells.length - MOST_CELLS })}</p>}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {left.length > 0 && (
        <section className="flex min-w-0 flex-col gap-1 text-label-sm" data-dmn-left={left.length}>
          <h3 className="font-semibold">{t('studio.tables.dmn.left.title')}</h3>
          <ul className="flex list-disc flex-col gap-1 ps-5">{left.map((one, index) => <li key={index} dir="auto" className="wrap-anywhere"><span className="font-medium">{one.title}</span>: {leftWords(t, one)}</li>)}</ul>
        </section>
      )}
    </>
  )
}
