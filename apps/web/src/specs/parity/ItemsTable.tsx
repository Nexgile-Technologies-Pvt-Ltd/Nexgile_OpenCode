/**
 * The features or rules of a parity plan with their pairs and states (RPL-1.2), a table that stacks into cards on a
 * narrow screen, and the bar above it: tick what is shown, then do with all of it what fits all of it. A request takes
 * 100 at once, and what it changed can be undone in one step.
 */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ParityItem, ParityLevel, ParityPlan } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { PagedListSnapshot } from '../../settings/components/paged-list'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { useVersionTimes } from '../versions/parts'
import { actionsFor, GONE_KEYS, mayTick, NUMBER_KEYS, TICK_MAX, type ParityActions } from './model'
import { ComparedLine, ProposalLine, RuleWords, StateBadge } from './parts'

export type ParityAct = keyof ParityActions
/** In the order of the bar: what the agent proposed first, then what a person decides. */
const ACTS = [
  ['agree', 'specs.parity.act.agree'],
  ['accept', 'specs.parity.act.accept'],
  ['acceptAndDecide', 'specs.parity.act.acceptAndDecide'],
  ['refuse', 'specs.parity.act.refuse'],
  ['lookAgain', 'specs.parity.act.lookAgain'],
  ['keep', 'specs.parity.act.keep'],
  ['change', 'specs.parity.act.change'],
  ['drop', 'specs.parity.act.drop'],
  ['reopen', 'specs.parity.act.reopen'],
] as const satisfies ReadonlyArray<readonly [ParityAct, string]>

/** The buttons of everything that fits `items`; the first that is there leads. */
export function ActButtons({ items, plan, busy, onAct, onRefuseDrop, children }: { items: readonly ParityItem[]; plan: Pick<ParityPlan, 'mayDecide'>; busy: boolean; onAct(act: ParityAct, items: readonly ParityItem[]): void; onRefuseDrop(items: readonly ParityItem[]): void; children?: ReactNode }) {
  const { t } = useTranslation()
  const may = actionsFor(items, plan)
  const shown = ACTS.filter(([act]) => may[act])
  return (
    <>
      {shown.map(([act, key], n) => {
        const Button = n === 0 ? PrimaryButton : SecondaryButton
        return <Button key={act} type="button" onClick={() => onAct(act, items)} disabled={busy} aria-disabled={busy} data-parity-act={act}>{t(key)}</Button>
      })}
      {may.agree && <SecondaryButton onClick={() => onRefuseDrop(items)} disabled={busy} aria-disabled={busy} data-parity-act="refuseDrop">{t('specs.parity.act.refuseDrop')}</SecondaryButton>}
      {children}
    </>
  )
}

/** The rows that are ticked, by id, of those that are shown; empty again when the list is another one. */
export function useTicked(key: string, items: readonly ParityItem[]) {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => setIds(new Set()), [key])
  return {
    ticked: items.filter((i) => ids.has(i.id)),
    set: (which: readonly ParityItem[], on: boolean) =>
      setIds((now) => {
        const next = new Set(now)
        for (const i of which) {
          if (on) next.add(i.id)
          else next.delete(i.id)
        }
        return next
      }),
    clear: () => setIds(new Set()),
  }
}

export interface ItemsTableProps {
  level: ParityLevel
  list: PagedListSnapshot<ParityItem>
  plan: Pick<ParityPlan, 'mayDecide'>
  caption: string
  /** Features by their place in the tree: only while the whole tree is listed. */
  indent?: boolean
  /** The rules of one feature: its name is not repeated in each row. */
  oneFeature?: boolean
  ticked: readonly ParityItem[]
  busy: boolean
  hrefOf(item: ParityItem): string
  onTick(items: readonly ParityItem[], on: boolean): void
  onAct(act: ParityAct, items: readonly ParityItem[]): void
  onRefuseDrop(items: readonly ParityItem[]): void
}

const CELL = 'px-3 py-2.5 align-top max-md:block max-md:px-0 max-md:py-0.5'
const COLUMN = 'px-3 py-2 text-left font-medium text-foreground/70'
/** The name of the side in front of its words, where the table has no columns. */
const Side = ({ children }: { children: ReactNode }) => <span className="block text-foreground/65 md:hidden">{children}</span>

export function ItemsTable({ level, list, plan, caption, indent = false, oneFeature = false, ticked, busy, hrefOf, onTick, onAct, onRefuseDrop }: ItemsTableProps) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const id = useId()
  const may = list.items.filter((i) => mayTick(i, plan))
  const chosen = new Set(ticked.map((i) => i.id))
  const all = may.length > 0 && may.every((i) => chosen.has(i.id))
  const tooMany = ticked.length > TICK_MAX
  const none = ticked.length > 0 && !tooMany && !Object.values(actionsFor(ticked, plan)).some(Boolean)
  const rule = level === 'rule'
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {may.length > 0 && (
        <div role="group" aria-label={t('specs.parity.bulk.label')} className={`flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-border bg-sunken px-3 py-2 ${ticked.length > 0 ? 'sticky top-2 z-20 shadow-elev-2' : ''}`} data-parity-bulk={ticked.length}>
          <label className="flex items-center gap-2 text-label-sm">
            <input type="checkbox" className="size-4 shrink-0" checked={all} disabled={busy} ref={(box) => { if (box) box.indeterminate = !all && ticked.length > 0 }} onChange={(event) => onTick(may, event.target.checked)} data-parity-tick-all="" />
            {t('specs.parity.bulk.all')}
          </label>
          <span className="text-label-sm text-foreground/70" id={`${id}-count`}>{ticked.length === 0 ? t(rule ? 'specs.parity.bulk.hintRules' : 'specs.parity.bulk.hint') : t('specs.parity.bulk.ticked', { count: ticked.length, formatted: formatNumber(ticked.length) })}</span>
          {tooMany && <span role="alert" className="text-label-sm text-destructive">{t('specs.parity.bulk.tooMany', { max: TICK_MAX })}</span>}
          {none && <span className="text-label-sm">{t('specs.parity.bulk.nothing')}</span>}
          {ticked.length > 0 && !tooMany && <ActButtons items={ticked} plan={plan} busy={busy} onAct={onAct} onRefuseDrop={onRefuseDrop} />}
        </div>
      )}
      <table className={`spec-list-table w-full border-collapse text-left text-label-sm max-md:block ${ticked.length > 0 ? '**:scroll-mt-28' : ''}`} data-parity-list={level}>
        <caption className="sr-only">{caption}</caption>
        <thead className="max-md:sr-only">
          <tr className="border-b border-border">
            {may.length > 0 && <th scope="col" className={`${COLUMN} w-8`}><span className="sr-only">{t('specs.parity.column.tick')}</span></th>}
            <th scope="col" className={`${COLUMN} w-2/5`}>{t('specs.parity.column.old')}</th>
            <th scope="col" className={`${COLUMN} w-2/5`}>{t('specs.parity.column.new')}</th>
            <th scope="col" className={COLUMN}>{t('specs.parity.column.state')}</th>
          </tr>
        </thead>
        <tbody className="max-md:flex max-md:flex-col max-md:gap-3">
          {list.items.map((item) => {
            const lead = item.old ?? item.new[0]!
            const name = rule ? (lead.ref ?? lead.text ?? lead.name) : lead.name
            const link = <ShellLink href={hrefOf(item)} className="font-medium wrap-anywhere underline-offset-2 hover:underline" data-parity-open={item.id}>{rule ? <RuleWords entity={lead} marked={item.old ? item.numbers?.old : undefined} /> : <span {...nameProps(name, 200)} />}</ShellLink>
            const proposal = item.new.length === 0 && item.proposal && item.proposal.state !== 'rejected' ? item.proposal : null
            const compared = item.new.length === 0 ? item.compared : null
            return (
              <tr key={item.id} className="border-b border-border max-md:block max-md:rounded-lg max-md:border max-md:p-3" data-parity-row={item.id}>
                {may.length > 0 && (
                  <td className={CELL}>
                    {mayTick(item, plan) && <input type="checkbox" className="mt-0.5 size-4" checked={chosen.has(item.id)} disabled={busy} aria-label={t('specs.parity.bulk.one', { name: name.slice(0, 120) })} onChange={(event) => onTick([item], event.target.checked)} data-parity-tick="" />}
                  </td>
                )}
                <td className={CELL}>
                  {item.old ? (
                    <div className="flex min-w-0 flex-col gap-0.5" style={indent && item.depth > 1 ? { paddingInlineStart: `${Math.min(item.depth - 1, 5)}rem` } : undefined}>
                      <Side>{t('specs.parity.column.old')}</Side>
                      <span className="min-w-0">{link}</span>
                      {!rule && item.old.gone && <span className="text-foreground/70">{t(GONE_KEYS[item.old.gone.why], { time: dateTime(item.old.gone.at) })}</span>}
                      {rule && !oneFeature && <span className="text-foreground/70" {...nameProps(item.old.name, 200)} />}
                      {item.late && <span className="text-foreground/70">{t('specs.parity.lateSince', { time: dateTime(item.since) })}</span>}
                      {item.rules && item.rules.total > 0 && <span className="text-foreground/70">{t('specs.parity.rules.line', { count: item.rules.total, formatted: formatNumber(item.rules.total), parts: NUMBER_KEYS.filter(([part]) => item.rules![part] > 0).map(([part, key]) => t(key, { count: item.rules![part], formatted: formatNumber(item.rules![part]) })).join(', ') })}</span>}
                    </div>
                  ) : (
                    <span className="text-foreground/70">{t('specs.parity.onlyNewSide')}</span>
                  )}
                </td>
                <td className={CELL}>
                  <Side>{t('specs.parity.column.new')}</Side>
                  {!item.old && link}
                  {!item.old && rule && !oneFeature && <span className="block text-foreground/70" {...nameProps(lead.name, 200)} />}
                  {item.old && item.new.length > 0 && (
                    <ul className="flex min-w-0 flex-col gap-1">
                      {item.new.map((e) => <li key={e.ruleId ?? e.featureId ?? e.name} className="min-w-0">{rule ? <RuleWords entity={e} marked={item.numbers?.new} /> : <span className="wrap-anywhere" {...nameProps(e.name, 200)} />}</li>)}
                    </ul>
                  )}
                  {proposal && <ProposalLine proposal={proposal} />}
                  {compared && compared.with.length > 0 && <ul className="flex min-w-0 flex-col gap-1 text-foreground/80">{compared.with.map((e) => <li key={e.ruleId ?? e.name}><RuleWords entity={e} marked={item.numbers?.new} /></li>)}</ul>}
                  {item.old && item.new.length === 0 && !proposal && !compared && <span className="text-foreground/70">{t('specs.parity.noPair')}</span>}
                  {rule && item.compared && <ComparedLine compared={item.compared} />}
                </td>
                <td className={CELL}><StateBadge item={item} /></td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
