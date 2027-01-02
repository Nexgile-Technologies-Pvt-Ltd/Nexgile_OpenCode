/** What stands around the table of a variant (STP-2): what the shown part is, one row in all variants, own values under a changed basis, and rows that are left out. */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, Eye, TriangleAlert } from 'lucide-react'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { KeptRow, TableColumn, TableDraft } from '@nexgile/agent-spec/tables'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatList } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { FOCUS, LINK } from '../../changes/parts'
import { ownerWords } from '../../ontology/entry-name'
import { numbersOf, rowWords } from '../table-words'
import { acrossVariants, variantIn, type Held, type Part } from './edits'
import { cellText, partWords, valuesWords } from './words'

const ACTION = `rounded-sm text-start font-medium text-accent underline-offset-2 hover:underline ${FOCUS}`
/** Nobody reads more of them at once. */
const MOST_SHOWN = 10

export interface PartHeadProps {
  draft: TableDraft
  part: Part
  /** The field that chooses. */
  schema: DataSchema | null
  /** Who approves the basis, and every variant that names nobody. */
  owner: string | null
  /** Null while it is looked at. */
  things: number | null
  wrong: number
  /** What the business map says about this part, with the way there. */
  state: ReactNode
  mayEdit: boolean
  onEdit(): void
}

/** "Austria", whether it is right as a whole table, for whom it holds, and who approves it. */
export function PartHead({ draft, part, schema, owner, things, wrong, state, mayEdit, onEdit }: PartHeadProps) {
  const { t } = useTranslation()
  const variant = variantIn(draft, part)
  const isRight = things === 0 && wrong === 0
  const who = variant?.owner || owner
  return (
    <div className="flex min-w-0 flex-col gap-1 border-t border-border px-3 py-2.5 sm:px-4" data-part-head={part ?? ''}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 tabIndex={-1} dir="auto" className="min-w-0 text-label-lg font-semibold outline-none wrap-anywhere" data-part-title="">{partWords(t, draft, part)}</h3>
        {things !== null && (
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium ${isRight ? 'bg-success-tint text-[color:var(--success-text)]' : 'bg-info-tint text-foreground'}`} data-part-checked={isRight ? 'right' : 'things'}>
            {isRight ? <CircleCheck aria-hidden="true" className="size-3.5 shrink-0" /> : <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0 text-info" />}
            {isRight ? t('studio.tables.variants.wholeRight') : wrong > 0 ? t('studio.tables.variants.wrong', { count: wrong }) : t('studio.tables.wrong', { count: things })}
          </span>
        )}
        {state}
        {who !== null && <span dir="auto" className="min-w-0 text-secondary wrap-anywhere sm:ms-auto" data-part-owner={who}>{t('studio.tables.variants.approves', { who: ownerWords(t, who) })}</span>}
      </div>
      {variant && (
        <p className="min-w-0 text-secondary wrap-anywhere">
          <span dir="auto" data-part-values="">{t('studio.tables.variants.holdsFor', { values: valuesWords(t, schema, variant.values) })}{variant.note.trim() !== '' && ` ${variant.note.trim()}`}</span>
          {mayEdit && <> <button type="button" onClick={onEdit} className={ACTION} data-edit-variant="">{t('studio.tables.variants.edit')}</button></>}
        </p>
      )}
      {part === null && <p className="text-secondary">{t('studio.tables.variants.basisAbout')}</p>}
    </div>
  )
}

/** The cell with the focus, in the basis and in every variant. */
export function RowInAll({ draft, view, columns, part, row, column, hrefOf }: { draft: TableDraft; /** The table that is shown. */ view: TableDraft; columns: readonly TableColumn[]; part: Part; row: string; column: number; hrefOf(part: Part, row: string): string }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOnlyOther, setOnlyOther] = useState(false)
  const all = acrossVariants(draft, row, column)
  const place = view.rows.findIndex((one) => one.id === row)
  const name = row === 'otherwise' ? t('studio.tables.variants.row.otherwise') : t('studio.tables.variants.row.title', { number: place + 1 })
  const others = all.filter(({ isOwn }) => isOwn).length
  const shown = isOnlyOther ? all.filter(({ part: one, isOwn }) => one === null || isOwn) : all
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-row-in-all={row} data-row-differs={others}>
      <h3 id={`${id}-title`} className="text-label font-semibold">{name}</h3>
      <div className="max-h-80 min-w-0 overflow-y-auto">
        <table className="w-full border-collapse">
          <thead className="sticky top-0 bg-raised">
            <tr className="border-b border-border text-secondary">
              <th scope="col" className="py-1.5 pe-3 text-start font-medium">{t('studio.tables.variants.one')}</th>
              <th scope="col" dir="auto" className="py-1.5 text-start font-medium wrap-anywhere">{columns[column]?.title ?? t('studio.tables.column.note')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ part: one, text, isOwn }) => (
              <tr key={one ?? ''} className="border-b border-border last:border-b-0" data-row-of={one ?? 'basis'} data-row-own={isOwn || undefined}>
                <th scope="row" className="py-1.5 pe-3 text-start align-top font-normal"><ShellLink href={hrefOf(one, row)} aria-current={one === part ? 'true' : undefined} className={`${LINK} ${one === part ? 'font-semibold' : ''}`}><span dir="auto" className="wrap-anywhere">{partWords(t, draft, one)}</span></ShellLink></th>
                <td className="py-1.5 align-top">
                  {text === null ? <span className="text-secondary">{t(one === null || !isOwn ? 'studio.tables.variants.row.none' : 'studio.tables.variants.row.out')}</span>
                    : <span dir="auto" className={`wrap-anywhere ${isOwn ? 'rounded bg-info-tint px-1.5 py-0.5 font-semibold' : ''}`}>{cellText(t, text)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {others > 0 && others < all.length - 1 && <button type="button" aria-pressed={isOnlyOther} onClick={() => setOnlyOther(!isOnlyOther)} className={ACTION} data-only-other="">{t(isOnlyOther ? 'studio.tables.variants.row.all' : 'studio.tables.variants.row.onlyOther')}</button>}
    </section>
  )
}

/** Where a variant holds its own value against a cell that the basis has changed since then, until somebody has looked. */
export function HeldValues({ held, draft, columns, mayEdit, onLook, onKeep, onTake }: { held: readonly Held[]; draft: TableDraft; columns: readonly TableColumn[]; mayEdit: boolean; onLook(one: Held): void; onKeep(one: Held): void; onTake(one: Held): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [shown, setShown] = useMoreLines(MOST_SHOWN)
  const list = useRef<HTMLHeadingElement>(null)
  const numbers = numbersOf(draft.rows)
  if (held.length === 0) return null
  const done = (say: () => void) => () => {
    // the button goes with its line, and the focus must not go with it
    list.current?.focus()
    say()
  }
  return (
    <section className="mx-3 mb-3 flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-sunken p-3 sm:mx-4" data-held-values={held.length}>
      <h4 ref={list} tabIndex={-1} className="flex items-start gap-2 font-semibold outline-none"><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />{t('studio.tables.variants.held.title', { count: held.length })}</h4>
      <ul role="list" className="flex min-w-0 flex-col gap-2.5">
        {held.slice(0, shown).map((one, nth) => {
          const { variant, title, row, column, was, now, own } = one
          const named = { row: rowWords(t, numbers, row), column: columns[column]?.title ?? '', was: cellText(t, was), now: cellText(t, now), variant: title || variant, own: cellText(t, own) }
          return (
            <li key={`${variant} ${row} ${column}`} className="flex min-w-0 flex-col items-start gap-1.5" data-held={`${variant} ${row} ${column}`}>
              <p id={`${id}-${nth}`} dir="auto" className="wrap-anywhere">{t('studio.tables.variants.held.says', named)}</p>
              <span role="group" aria-labelledby={`${id}-${nth}`} className="flex flex-wrap gap-2">
                <SecondaryButton onClick={() => onLook(one)} className="h-8" data-held-look="">{t('studio.tables.variants.held.look')}</SecondaryButton>
                {mayEdit && <SecondaryButton onClick={done(() => onKeep(one))} className="h-8" data-held-keep="">{t('studio.tables.variants.held.keep', named)}</SecondaryButton>}
                {mayEdit && <SecondaryButton onClick={done(() => onTake(one))} className="h-8" data-held-take="">{t('studio.tables.variants.held.take', named)}</SecondaryButton>}
              </span>
            </li>
          )
        })}
      </ul>
      {held.length > shown && <button type="button" onClick={() => setShown(shown + 5 * MOST_SHOWN)} className={ACTION} data-more-held="">{t('studio.tables.findings.more', { count: held.length - shown })}</button>}
    </section>
  )
}

/** The rows of the basis that this variant does not have. */
export function LeftOut({ draft, part, mayEdit, onTakeBack }: { draft: TableDraft; part: Part; mayEdit: boolean; onTakeBack(row: string): void }) {
  const { t } = useTranslation()
  const title = useRef<HTMLHeadingElement>(null)
  const variant = variantIn(draft, part)
  if (!variant || variant.without.length === 0) return null
  const numbers = numbersOf(draft.rows)
  return (
    <section className="mx-3 mb-3 flex min-w-0 flex-col gap-1.5 rounded-lg border border-border p-3 sm:mx-4" data-left-out={variant.without.length}>
      <h4 ref={title} tabIndex={-1} className="font-semibold outline-none">{t('studio.tables.variants.out.title', { count: variant.without.length })}</h4>
      <ul role="list" className="flex max-h-64 min-w-0 flex-col gap-1.5 overflow-y-auto">
        {variant.without.map((row) => {
          const line = draft.rows.find(({ id }) => id === row)
          return (
            <li key={row} className="flex min-w-0 flex-wrap items-baseline gap-x-3" data-left-out-row={row}>
              <span dir="auto" className="min-w-0 wrap-anywhere"><span className="font-medium">{rowWords(t, numbers, row)}</span>{line && <span className="text-secondary"> {line.cells.filter((cell) => cell.trim() !== '').join(' · ')}</span>}</span>
              {mayEdit && <button type="button" onClick={() => { title.current?.focus(); onTakeBack(row) }} aria-label={t('studio.tables.variants.out.backOne', { row: rowWords(t, numbers, row) })} className={ACTION} data-take-back={row}>{t('studio.tables.variants.out.back')}</button>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** After a row went out of the basis: the variants that said something about it still have it. */
export function KeptRows({ kept, draft, onOut, onSeen }: { kept: readonly KeptRow[]; draft: TableDraft; onOut(): void; onSeen(): void }) {
  const { t } = useTranslation()
  const names = [...new Set(kept.map(({ variant }) => variant))].map((id) => partWords(t, draft, id))
  const shown = names.slice(0, 5)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-fill-selected px-3 py-2 sm:px-4" data-kept-rows={kept.length}>
      <p dir="auto" className="flex min-w-0 flex-1 basis-72 items-start gap-2 wrap-anywhere"><Eye aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />{names.length > shown.length ? t('studio.tables.variants.kept.many', { count: names.length }) : t('studio.tables.variants.kept.says', { count: kept.length, variants: formatList(shown) })}</p>
      <span className="flex flex-wrap gap-2">
        <SecondaryButton onClick={onOut} data-kept-out="">{t('studio.tables.variants.kept.out')}</SecondaryButton>
        <SecondaryButton onClick={onSeen} data-kept-seen="">{t('studio.tables.variants.kept.stay')}</SecondaryButton>
      </span>
    </div>
  )
}
