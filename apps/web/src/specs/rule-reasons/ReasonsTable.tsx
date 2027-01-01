/**
 * SOU-5: the rules of a project, each with its best reason, how well that fits and since when; a press on a row shows what is known of it.
 * Where a page is narrow, a row is a card. Several rows are ticked for what is done with many at once: Shift takes all between.
 */
import { useRef, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { UserCheck } from 'lucide-react'
import type { RuleReasonRow } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { clickRow, headerState } from '../views/model/selection'
import { shortRule, sinceWords } from './model'
import { FitBar, WishName } from './parts'

export interface ReasonsTableProps {
  rows: readonly RuleReasonRow[]
  caption: string
  orgSlug: string
  projectKey: string
  /** The rule whose reasons are shown beside the table, or over it. */
  openId: string | null
  onOpen(ruleId: string): void
  /** What is ticked, by the ids of the rules; absent: the person decides nothing here. */
  chosen?: ReadonlySet<string>
  onChosen?(chosen: ReadonlySet<string>): void
}

/** A press on the row that was meant for something in it, or that marked words of it, opens nothing. */
const isForRow = (event: MouseEvent<HTMLElement>): boolean => !(event.target as Element).closest('a, button, input, label') && (window.getSelection()?.toString() ?? '') === ''

export function ReasonsTable({ rows, caption, orgSlug, projectKey, openId, onOpen, chosen, onChosen }: ReasonsTableProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const anchor = useRef<string | null>(null)
  // something to keep or to refuse is only where a reason was found
  const order = rows.flatMap((r) => (r.best ? [r.ruleId] : []))
  const canChoose = chosen !== undefined && onChosen !== undefined && order.length > 0
  const all = canChoose ? headerState({ ids: chosen, anchor: null }, order) : 'unchecked'
  const tick = (id: string, shift: boolean) => {
    const next = clickRow({ ids: chosen!, anchor: anchor.current }, id, order, shift)
    anchor.current = next.anchor
    onChosen!(next.ids)
  }
  const tickAll = () => {
    const next = new Set(chosen)
    for (const id of order) {
      if (all === 'checked') next.delete(id)
      else next.add(id)
    }
    onChosen!(next)
  }
  return (
    <table className="reasons-table" data-reasons-table={rows.length}>
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          {canChoose && (
            <th scope="col" className="reasons-tick">
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={all === 'checked'} ref={(box) => { if (box) box.indeterminate = all === 'mixed' }} onChange={tickAll} aria-label={t('specs.ruleReasons.chosen.all')} data-reasons-tick-all="" />
                <span aria-hidden="true" className="reasons-all">{t('specs.ruleReasons.chosen.all')}</span>
              </label>
            </th>
          )}
          <th scope="col" className="reasons-rule">{t('specs.ruleReasons.column.rule')}</th>
          <th scope="col" className="reasons-why">{t('specs.ruleReasons.column.reason')}</th>
          <th scope="col">{t('specs.ruleReasons.column.fits')}</th>
          <th scope="col">{t('specs.ruleReasons.column.since')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const isOpen = row.ruleId === openId
          const isKept = row.state === 'kept'
          return (
            <tr key={row.ruleId} data-reason-row={row.ruleId} data-reason-state={row.state} data-can-open="" data-open={isOpen ? '' : undefined} onClick={(event) => isForRow(event) && onOpen(row.ruleId)}>
              {canChoose && (
                <td className="reasons-tick">
                  {row.best && <input type="checkbox" checked={chosen.has(row.ruleId)} onChange={(event) => tick(row.ruleId, (event.nativeEvent as unknown as MouseEvent).shiftKey === true)} aria-label={t('specs.ruleReasons.chosen.one', { rule: shortRule(row) })} data-reason-tick="" />}
                </td>
              )}
              <td className="reasons-wide">
                <button type="button" className="reasons-open" aria-current={isOpen ? 'true' : undefined} onClick={() => onOpen(row.ruleId)} data-sheet-link={`rule-reason:${row.ruleId}`} data-reason-open="">
                  {row.ref && <span className="font-medium">{row.ref} </span>}
                  <span {...nameProps(row.text, 200)} />
                </button>
              </td>
              <td className="reasons-wide reasons-why wrap-anywhere">
                {row.best ? (
                  <>
                    <WishName wish={row.best.wish} orgSlug={orgSlug} projectKey={projectKey} />
                    {isKept && <span className="flex items-center gap-1 text-muted-foreground" data-reason-kept=""><UserCheck aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.ruleReasons.kept')}</span>}
                  </>
                ) : (
                  <span className="text-muted-foreground">
                    {t(row.state === 'waiting' ? 'specs.ruleReasons.nothingYet' : 'specs.ruleReasons.nothing')}
                    {row.dropped && <span className="block" data-reason-dropped="">{t('specs.ruleReasons.droppedLine', { name: row.dropped.name })}</span>}
                  </span>
                )}
              </td>
              <td className="reasons-fits"><FitBar fit={row.best?.fit ?? null} /></td>
              <td className="reasons-since">{sinceWords(row.best?.wish, locale)}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
