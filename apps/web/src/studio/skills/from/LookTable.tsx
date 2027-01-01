/**
 * Skills from one place, one in each line (BLD-7): how many files, whether a company may use it, and what the look has found. What is in one of them
 * opens below its line. The page of an address and the page of those that came in together both show it.
 */
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioSkillLicence, StudioSkillNotice } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { FOCUS } from '../../changes/parts'
import { Badge } from '../parts'
import { checkWords, licenceWords } from './from-words'

export interface LookRow {
  key: string
  name: string
  sentence: string
  /** A title is short, and shown whole. A long sentence stands whole below the line. */
  isTitle?: boolean
  files: number
  programs: number
  /** Null: a connected repository, whose licence the organisation knows itself. */
  licence: StudioSkillLicence | null
  notices: readonly StudioSkillNotice[]
  /** A mistake keeps it out. */
  cannot: boolean
  /** Null: nobody can choose it. */
  tick: { isChosen: boolean; onChange(isChosen: boolean): void } | null
  last: ReactNode
  details: ReactNode
  /** Something in it has to be looked at. */
  startsOpen?: boolean
}
export interface LookTableProps {
  caption: string
  lastColumn: string
  rows: readonly LookRow[]
  disabled: boolean
  /** Chooses all that can be chosen, or none. */
  onAll(isChosen: boolean): void
  /** This one opens, because something about it has to be put right. */
  toOpen?: string | null
}

const HEAD = 'px-2 pb-2 text-start text-label-sm font-medium text-secondary'
const CELL = 'px-2 py-3 align-top text-label max-lg:py-0 max-lg:ps-8'

/** Checked, empty, or in between when some are chosen. */
function AllTick({ rows, disabled, onAll }: Pick<LookTableProps, 'rows' | 'disabled' | 'onAll'>) {
  const { t } = useTranslation()
  const box = useRef<HTMLInputElement>(null)
  const can = rows.filter(({ tick }) => tick !== null)
  const chosen = can.filter(({ tick }) => tick!.isChosen).length
  useEffect(() => { if (box.current) box.current.indeterminate = chosen > 0 && chosen < can.length })
  if (can.length < 2) return null
  return <label className="flex min-h-7 items-center gap-2.5 px-2 text-label-sm font-medium"><input ref={box} type="checkbox" checked={chosen === can.length} disabled={disabled} onChange={({ target }) => onAll(target.checked)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-look-all={chosen} />{t('studio.skills.from.chooseAll')}</label>
}

function Licence({ of }: { of: StudioSkillLicence | null }) {
  const { t } = useTranslation()
  if (of === null) return <span className="text-secondary">{t('studio.skills.from.licence.own')}</span>
  const { name, word, look } = licenceWords(t, of)
  return <span className="flex min-w-0 flex-col items-start gap-1" data-look-licence={of.kind}><span aria-hidden="true" className="-mb-1 text-label-sm text-secondary lg:hidden">{t('studio.skills.from.column.licence')}</span>{name !== '' && <bdi className="wrap-anywhere">{name}</bdi>}{word !== null && (look ? <Badge look={look}>{word}</Badge> : <span className="text-label-sm text-secondary">{word}</span>)}</span>
}

function Check({ of: { notices, cannot } }: { of: LookRow }) {
  const { t } = useTranslation()
  const { look, words, more } = checkWords(t, notices, cannot)
  return <span className="flex min-w-0 flex-col items-start gap-1"><Badge look={look} data-look-check={look}>{words}</Badge>{more !== null && <span className="text-label-sm text-secondary">{more}</span>}</span>
}

function Row({ row, disabled, isAsked }: { row: LookRow; disabled: boolean; isAsked: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useState(row.startsOpen === true)
  useEffect(() => { if (isAsked) setOpen(true) }, [isAsked])
  const { name, sentence, files, programs, tick, last, details } = row
  return (
    <Fragment>
      <tr role="row" className="border-t border-border max-lg:flex max-lg:flex-col max-lg:gap-1.5 max-lg:pt-3 max-lg:pb-1" data-look-row={name} data-look-chosen={tick?.isChosen}>
        <th role="rowheader" scope="row" className="min-w-0 px-2 py-3 text-start align-top font-normal max-lg:py-0">
          <span className="flex min-w-0 items-start gap-2.5">
            <input id={`${id}-in`} type="checkbox" checked={tick?.isChosen === true} disabled={disabled || tick === null} onChange={({ target }) => tick?.onChange(target.checked)} aria-label={t('studio.skills.from.choose', { name: written(name) })} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-look-tick="" />
            <span className="min-w-0 flex-1">
              <label htmlFor={`${id}-in`} className="block pointer-coarse:pb-1 text-label font-semibold wrap-anywhere"><bdi>{written(name)}</bdi></label>
              <span dir="auto" className={`${row.isTitle ? 'block' : 'line-clamp-2'} text-label-sm text-secondary wrap-anywhere`}>{written(sentence)}</span>
              <button type="button" aria-expanded={isOpen} aria-controls={isOpen ? `${id}-inside` : undefined} aria-label={t('studio.skills.from.insideOf', { name: written(name) })} onClick={() => setOpen(!isOpen)} className={`mt-1 inline-flex min-h-6 items-center gap-1 rounded-sm text-label-sm font-medium text-accent hover:text-foreground max-lg:min-h-9 ${FOCUS}`} data-look-inside="">
                {t('studio.skills.from.inside')}<ChevronDown aria-hidden="true" className={`size-3.5 ${isOpen ? 'rotate-180' : ''}`} />
              </button>
            </span>
          </span>
        </th>
        <td role="cell" className={`${CELL} tabular-nums`}><span aria-hidden="true" className="text-secondary lg:hidden">{t('studio.skills.from.column.files')} </span>{formatNumber(files)}{programs > 0 && <span className="text-label-sm text-secondary lg:block"><span className="lg:hidden"> · </span>{t('studio.skills.from.programs', { count: programs, number: formatNumber(programs) })}</span>}</td>
        <td role="cell" className={CELL}><Licence of={row.licence} /></td>
        <td role="cell" className={CELL}><Check of={row} /></td>
        <td role="cell" className={`${CELL} text-label-sm`}>{last}</td>
      </tr>
      {isOpen && <tr role="row" className="max-lg:block"><td role="cell" colSpan={5} id={`${id}-inside`} className="px-2 pb-4 max-lg:block lg:ps-8.5"><div className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-sunken p-3 sm:p-4" data-look-details={name}>{details}</div></td></tr>}
    </Fragment>
  )
}

export function LookTable({ caption, lastColumn, rows, disabled, onAll, toOpen = null }: LookTableProps) {
  const { t } = useTranslation()
  const heads = [t('studio.skills.from.column.skill'), t('studio.skills.from.column.files'), t('studio.skills.from.column.licence'), t('studio.skills.from.column.check'), lastColumn]
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <AllTick rows={rows} disabled={disabled} onAll={onAll} />
      <table role="table" className="w-full table-fixed border-collapse max-lg:block" data-look-table={rows.length}>
        <caption className="sr-only">{caption}</caption>
        <colgroup><col /><col className="w-24" /><col className="w-44" /><col className="w-68" /><col className="w-36" /></colgroup>
        <thead role="rowgroup" className="max-lg:sr-only"><tr role="row">{heads.map((head, at) => <th key={head} role="columnheader" scope="col" className={`${HEAD} ${at === 0 ? 'ps-8.5' : ''}`}>{head}</th>)}</tr></thead>
        <tbody role="rowgroup" className="max-lg:block">{rows.map((row) => <Row key={row.key} row={row} disabled={disabled} isAsked={row.key === toOpen} />)}</tbody>
      </table>
    </div>
  )
}
