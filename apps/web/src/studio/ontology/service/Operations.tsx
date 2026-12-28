/** The operations of a service, from which a person chooses (CNX-12): what each one becomes, and what to look at before agents may use it. */
import { memo, useDeferredValue, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { TriangleAlert } from 'lucide-react'
import type { Look, OperationToChoose } from '@nexgile/agent-ontology/from-openapi'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { focusLater } from '../../meanwhile'
import { CARD, SECTION_TITLE } from '../../layout'
import { FIELD, LABEL } from '../parts'
import './service.css'

/** So many rows are drawn at first, and with each press more. */
const ROWS = 100

const LOOK_LEVEL: Readonly<Record<Look['level'], string>> = { good: 'bg-success/10 text-success', care: 'bg-info/10 text-info', bad: 'bg-destructive/10 text-destructive' }

function lookWords(t: TFunction, { code, value }: Look): string {
  if (code === 'pages') return typeof value === 'number' ? t('studio.map.service.look.pagesOf', { number: formatNumber(value) }) : t('studio.map.service.look.pages')
  if (code === 'way_back') return t('studio.map.service.look.way_back', { place: String(value ?? '') })
  return t(`studio.map.service.look.${code}`)
}

/** Those in which each word of the search stands somewhere. */
export function foundIn(operations: readonly OperationToChoose[], search: string): readonly OperationToChoose[] {
  const words = search.toLowerCase().split(/\s+/).filter((word) => word !== '')
  if (words.length === 0) return operations
  return operations.filter(({ place, title, group }) => {
    const text = `${place}\n${title}\n${group}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

const Row = memo(function Row({ operation: { place, method, path, title, becomes, looks, cannot }, isChosen, busy, onChoose }: { operation: OperationToChoose; isChosen: boolean; busy: boolean; onChoose(place: string, isChosen: boolean): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <tr data-operation={place}>
      <td>
        <input id={id} type="checkbox" checked={isChosen} disabled={cannot !== null} aria-disabled={busy || undefined} onChange={({ target }) => { if (!busy) onChoose(place, target.checked) }} aria-describedby={`${id}-looks`} className="size-4 accent-[var(--accent-solid)]" />
      </td>
      <th scope="row"><label htmlFor={id} dir="ltr" className="cursor-pointer wrap-anywhere"><strong className="font-semibold">{method}</strong> <span>{path}</span></label></th>
      <td dir="auto">{becomes === null || cannot !== null ? <span className="text-secondary">{written(title)}</span> : t(`studio.map.service.becomes.${becomes}`, { title: written(title) })}</td>
      <td id={`${id}-looks`}>
        {cannot ? <span className="text-label-sm text-secondary" data-cannot={cannot.code}>{t(`studio.map.service.cannot.${cannot.code}`)}</span> : (
          <ul role="list" className="flex min-w-0 flex-wrap gap-1">
            {looks.map((look) => (
              <li key={look.code} className={`inline-flex min-w-0 items-center gap-1 rounded-xl px-2 py-0.5 text-label-sm font-medium ${LOOK_LEVEL[look.level]}`} data-look={look.code} data-level={look.level}>
                {look.level === 'bad' && <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />}
                <span className="min-w-0 wrap-anywhere">{lookWords(t, look)}</span>
              </li>
            ))}
          </ul>
        )}
      </td>
    </tr>
  )
})

export interface OperationsProps {
  operations: readonly OperationToChoose[]
  chosen: ReadonlySet<string>
  busy: boolean
  onChoose(places: readonly string[], isChosen: boolean): void
  heading: React.Ref<HTMLHeadingElement>
  /** What is done with the chosen ones. */
  children: ReactNode
}

export function Operations({ operations, chosen, busy, onChoose, heading, children }: OperationsProps) {
  const { t } = useTranslation()
  const id = useId()
  const [search, setSearch] = useState('')
  const [onlyChosen, setOnlyChosen] = useState(false)
  const [rows, setRows] = useState(ROWS)
  const words = useDeferredValue(search)
  const found = useMemo(() => foundIn(operations, words), [operations, words])
  const shown = onlyChosen ? found.filter(({ place }) => chosen.has(place)) : found
  const possible = shown.filter(({ cannot }) => cannot === null)
  const chosenHere = possible.filter(({ place }) => chosen.has(place)).length
  const body = useRef<HTMLTableSectionElement>(null)
  const chooseOne = useStable((place: string, isChosen: boolean) => onChoose([place], isChosen))
  const more = () => {
    const focus = focusLater()
    const next = rows
    setRows(rows + ROWS)
    requestAnimationFrame(() => focus(body.current?.rows[next]?.querySelector<HTMLElement>('input:not(:disabled)') ?? body.current?.rows[next]?.querySelector('input')))
  }
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-service-operations={operations.length}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className={SECTION_TITLE}>{t('studio.map.service.choose.title')}</h2>
        <p className="text-label-sm text-secondary" data-service-chosen={chosen.size}>{t('studio.map.service.choose.chosen', { number: formatNumber(chosen.size), all: formatNumber(operations.length), count: operations.length })}</p>
      </div>
      {operations.length > 1 && (
        <div className="flex min-w-0 flex-wrap items-end gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
            <label htmlFor={`${id}-search`} className={LABEL}>{t('studio.map.service.choose.find')}</label>
            <input id={`${id}-search`} type="search" dir="auto" autoComplete="off" value={search} maxLength={200} onChange={({ target }) => { setSearch(target.value); setRows(ROWS) }} className={`${FIELD} h-9 w-full`} data-find-operation="" />
          </div>
          <label className="flex min-h-9 items-center gap-2 text-label-sm"><input type="checkbox" checked={onlyChosen} onChange={({ target }) => { setOnlyChosen(target.checked); setRows(ROWS) }} className="size-4 accent-[var(--accent-solid)]" data-only-chosen="" />{t('studio.map.service.choose.onlyChosen')}</label>
          <p role="status" className="sr-only">{search.trim() === '' && !onlyChosen ? '' : t('studio.map.service.choose.found', { count: shown.length, number: formatNumber(shown.length) })}</p>
        </div>
      )}
      {shown.length === 0 ? <p className="text-label" data-service-none="">{t(operations.length === 0 ? 'studio.map.service.choose.noOperation' : onlyChosen && words.trim() === '' ? 'studio.map.service.choose.noneChosen' : 'studio.map.service.choose.none')}</p> : (
        <table className="service-operations">
          <thead>
            <tr>
              <td>
                {possible.length > 1 && (
                  <input
                    type="checkbox" ref={(box) => { if (box) box.indeterminate = chosenHere > 0 && chosenHere < possible.length }} checked={chosenHere === possible.length} aria-disabled={busy || undefined} aria-label={t('studio.map.service.choose.all', { count: possible.length, number: formatNumber(possible.length) })}
                    onChange={({ target }) => { if (!busy) onChoose(possible.map(({ place }) => place), target.checked) }} className="size-4 accent-[var(--accent-solid)]" data-choose-all={possible.length}
                  />
                )}
              </td>
              <th scope="col">{t('studio.map.service.choose.operation')}</th>
              <th scope="col">{t('studio.map.service.choose.becomes')}</th>
              <th scope="col">{t('studio.map.service.choose.looks')}</th>
            </tr>
          </thead>
          <tbody ref={body}>{shown.slice(0, rows).map((operation) => <Row key={operation.place} operation={operation} isChosen={chosen.has(operation.place)} busy={busy} onChoose={chooseOne} />)}</tbody>
        </table>
      )}
      {shown.length > rows && <div><SecondaryButton onClick={more} data-more-operations="">{t('studio.map.service.choose.more', { count: Math.min(ROWS, shown.length - rows), number: formatNumber(Math.min(ROWS, shown.length - rows)), all: formatNumber(shown.length) })}</SecondaryButton></div>}
      {children}
    </section>
  )
}

/** The same function in each drawing, so that a row is drawn again only when it changed. */
function useStable<Args extends unknown[]>(run: (...args: Args) => void): (...args: Args) => void {
  const latest = useRef(run)
  latest.current = run
  return useRef((...args: Args) => latest.current(...args)).current
}
