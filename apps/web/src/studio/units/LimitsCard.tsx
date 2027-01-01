/**
 * Limits of a unit, or of the whole organisation, over all their Runtimes (BLD-10, docs/agents/units.md#limits-over-several-runtimes): for whom, how
 * much, in which time, how full, and what happens at the end. Every limit that holds here stands in the list, also those from above. A row opens to
 * what each Runtime has of it, and to the ways to change it for whoever writes it.
 */
import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { ChevronRight, Gauge, Plus } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioUnitRules } from '@nexgile/platform-client'
import { formatNumber, formatPercent, zoneName } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE } from '../layout'
import { placeName, useSeenRules } from './Frame'
import { LimitDialog, MoreDialog, TakeAwayDialog } from './LimitDialogs'
import { amountIn, inOrder, isClosed, levelOf, limitsOf, momentIn, nameOf, percentOf, runtimesOf, usedSaid, wholeName, withoutIt, type OneLimit } from './limits-words'

const COLUMNS = ['for', 'limit', 'in', 'used', 'end'] as const
const WIDTHS: Partial<Record<(typeof COLUMNS)[number], string>> = { for: 'w-[29%]', used: 'w-[25%]' }
const HEAD = 'px-3 py-2 text-start text-label-sm font-medium text-secondary'
/** Where there is no room for five columns, such as on a phone, they stand below each other. The roles say that it is a table all the same. */
const CELL = 'min-w-0 py-2.5 align-top wrap-anywhere @max-2xl:block @max-2xl:py-0 @2xl:px-3'
/** Before somebody asks for the others. */
const FIRST = 12

const COLOURS = { free: 'bg-accent-solid', near: 'bg-info-solid', full: 'bg-destructive-solid' } as const
/** How much is used, as a line. The words beside it say the same, so nobody hears it. */
function Bar({ used, of }: { used: string | null; of: string }) {
  return (
    <span aria-hidden="true" className="flex h-2 w-full overflow-hidden rounded-full bg-fill-selected forced-colors:border">
      <span className={`h-full rounded-full ${COLOURS[levelOf(used, of)]} forced-colors:bg-[CanvasText]`} style={{ width: `${percentOf(used, of)}%` }} />
    </span>
  )
}

function MoreRows({ count, onMore }: { count: number; onMore(): void }) {
  const { t } = useTranslation()
  return <SecondaryButton onClick={onMore} className="h-8 self-start px-3 text-label-sm max-md:h-11" data-limit-all="">{t('studio.unit.limits.all', { number: formatNumber(count) })}</SecondaryButton>
}

/** What each Runtime may use by itself, and how it stands. */
function Shares({ now, name }: { now: NonNullable<OneLimit['now']>; name: string }) {
  const { t } = useTranslation()
  const [isAll, setAll] = useState(false)
  const { runtimes, others, what, amount } = now
  const sorted = inOrder(runtimes)
  const shown = isAll ? sorted : sorted.slice(0, FIRST)
  const at = serverNow()
  if (runtimes.length + others.count === 0) return <p className="text-label-sm text-secondary" data-limit-no-runtime="">{t('studio.unit.limits.shares.none')}</p>
  return (
    <>
      <p className="text-label-sm text-secondary">{t('studio.unit.limits.shares.how')}</p>
      {shown.length > 0 && (
        <ul role="list" aria-label={t('studio.unit.limits.shares.label', { limit: name })} className="flex min-w-0 flex-col">
          {shown.map((runtime) => (
            <li key={runtime.id} className="grid min-w-0 gap-x-4 gap-y-1 border-t border-border py-2 text-label-sm first:border-t-0 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1fr)] @xl:items-start" data-limit-runtime={runtime.id} data-state={runtime.state}>
              <span dir="auto" className="min-w-0 font-medium wrap-anywhere">{written(runtime.name)}</span>
              <span className="min-w-0 wrap-anywhere">
                {runtime.state !== 'unheard' && (
                  <>
                    <Bar used={runtime.used} of={runtime.share} />
                    <span className="mt-1 block tabular-nums">
                      {t(runtime.used === null ? 'studio.unit.limits.shares.kept' : 'studio.unit.limits.shares.used', { used: amountIn(t, what, runtime.used ?? '0'), share: amountIn(t, what, runtime.share) })}
                      {Number(amount) > 0 && <span className="text-secondary"> {t('studio.unit.limits.shares.percent', { percent: formatPercent(Math.round(percentOf(runtime.share, amount))) })}</span>}
                    </span>
                  </>
                )}
              </span>
              <span className={`min-w-0 wrap-anywhere ${runtime.state === 'unheard' ? 'font-medium text-destructive' : 'text-secondary'}`}>{t(`studio.unit.limits.state.${runtime.state}`, { when: runtime.toldAt ? momentIn(runtime.toldAt, at) : '' })}</span>
            </li>
          ))}
        </ul>
      )}
      {shown.length < sorted.length && <MoreRows count={sorted.length} onMore={() => setAll(true)} />}
      {others.count > 0 && (
        <p className="text-label-sm" data-limit-others={others.count}>
          {t('studio.unit.limits.shares.others', { count: others.count, number: formatNumber(others.count), used: amountIn(t, what, others.used), share: amountIn(t, what, others.share) })}
          {others.unheard > 0 && <span className="font-medium text-destructive"> {t('studio.unit.limits.shares.othersWithout', { count: others.unheard, number: formatNumber(others.unheard) })}</span>}
        </p>
      )}
    </>
  )
}

type Deed = 'change' | 'more' | 'away'
interface RowProps {
  one: OneLimit
  isOpen: boolean
  /** Whether the person writes this one. */
  isTheirs: boolean
  /** Whether the unit has limits from above and of its own, so that a row says which it is. */
  hasLayers: boolean
  onToggle(): void
  onDeed(deed: Deed): void
}

function Row({ one, isOpen, isTheirs, hasLayers, onToggle, onDeed }: RowProps) {
  const { t } = useTranslation()
  const id = useId()
  const { of, layer, limit, now } = one
  const at = serverNow()
  const isShut = isClosed(one)
  const used = usedSaid(t, one, at)
  const [without, runtimes] = [withoutIt(one), runtimesOf(one)]
  const name = wholeName(t, one)
  // what is over meanwhile is not there any more, although it stands in the set until the next change
  const more = limit.more && Date.parse(limit.more.until) > at ? limit.more : null
  return (
    <Fragment>
      <tr role="row" className="border-t border-border @max-2xl:block @max-2xl:py-3" data-limit={one.id}>
        <th role="rowheader" scope="row" className={`${CELL} text-start font-normal`}>
          <button type="button" aria-expanded={isOpen} aria-controls={isOpen ? `${id}-more` : undefined} onClick={onToggle} className="inline-flex min-h-6 max-w-full items-start gap-1.5 rounded-sm text-start font-medium outline-none hover:text-accent focus-visible:ring-2 focus-visible:ring-accent max-md:min-h-11 max-md:items-center" data-limit-open="">
            <ChevronRight aria-hidden="true" className={`mt-0.5 size-4 shrink-0 text-secondary transition-transform motion-reduce:transition-none max-md:mt-0 ${isOpen ? 'rotate-90' : 'rtl:rotate-180'}`} />
            <span dir="auto" className="min-w-0 wrap-anywhere">{nameOf(t, of)}</span>
          </button>
          <span className="block ps-5.5 text-label-sm text-secondary">
            {runtimes > 0 && <span className="block">{t('studio.unit.limits.runtimes', { count: runtimes, number: formatNumber(runtimes) })}</span>}
            {hasLayers && <span className="block">{t(`studio.unit.limits.layer.${layer}`)}</span>}
          </span>
          {without > 0 && <span className="block ps-5.5 text-label-sm font-medium text-destructive" data-limit-without={without}>{t('studio.unit.limits.without', { count: without, number: formatNumber(without) })}</span>}
        </th>
        <td role="cell" className={`${CELL} tabular-nums @max-2xl:ps-5.5`} data-limit-amount-of="">{amountIn(t, limit.what, now?.amount ?? limit.amount)}</td>
        <td role="cell" className={`${CELL} @max-2xl:ps-5.5`}>{t(`studio.unit.limits.in.${limit.per}`)}</td>
        <td role="cell" className={`${CELL} @max-2xl:py-1.5 @max-2xl:ps-5.5`} data-limit-used={now?.used}>
          {isShut ? <span className="inline-block rounded-full bg-fill-selected px-2.5 py-0.5 text-label-sm font-medium" data-limit-closed="">{t('studio.unit.limits.closed')}</span> : (
            <>
              <Bar used={now?.used ?? null} of={now?.amount ?? limit.amount} />
              <span className={`mt-1 block text-label-sm tabular-nums ${used.level === 'full' && limit.atEnd !== 'warn' ? 'font-medium text-destructive' : 'text-secondary'}`}>{used.text}</span>
            </>
          )}
        </td>
        <td role="cell" className={`${CELL} @max-2xl:ps-5.5`}>
          <span className="text-secondary @2xl:hidden">{t('studio.unit.limits.column.end')}: </span>
          {isShut && limit.says ? <span dir="auto">{t('studio.unit.limits.quoted', { text: written(limit.says) })}</span> : t(`studio.unit.limits.at.${limit.atEnd}`)}
        </td>
      </tr>
      {isOpen && (
        <tr role="row" className="@max-2xl:block">
          <td role="cell" colSpan={COLUMNS.length} id={`${id}-more`} className="pb-4 @max-2xl:block @2xl:ps-8.5 @2xl:pe-3">
            <div className="flex min-w-0 flex-col gap-3" data-limit-depth="">
              {more && <p className="text-label-sm" data-limit-given="">{t('studio.unit.limits.given', { amount: amountIn(t, limit.what, more.amount), when: momentIn(more.until, at) })}</p>}
              {!isShut && limit.says && limit.atEnd !== 'warn' && <p className="text-label-sm wrap-anywhere">{t('studio.unit.limits.says', { text: written(limit.says) })}</p>}
              {now ? <Shares now={now} name={name} /> : null}
              {limit.timeZone && <p className="text-label-sm text-secondary">{t('studio.unit.limits.zone', { zone: zoneName(limit.timeZone) })}</p>}
              {isTheirs && (
                <div className="flex min-w-0 flex-wrap gap-2">
                  {(['change', ...(isShut ? [] : ['more'] as const), 'away'] as const).map((deed) => (
                    <SecondaryButton key={deed} onClick={() => onDeed(deed)} aria-label={t(`studio.unit.limits.deedOf.${deed}`, { limit: name })} className="h-8 px-3 text-label-sm max-md:h-11" data-limit-deed={deed}>{t(`studio.unit.limits.deed.${deed}`)}</SecondaryButton>
                  ))}
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  )
}

export interface LimitsCardProps {
  client: StudioClient
  orgId: string
  orgName: string
  rules: StudioUnitRules
  onChanged(next: StudioUnitRules): void
  onRefused(): void
}

export function LimitsCard({ client, orgId, orgName, rules, onChanged, onRefused }: LimitsCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [isAll, setAll] = useState(false)
  const [dialog, setDialog] = useState<{ deed: Deed | 'new'; one: OneLimit | null } | null>(null)
  const [said, setSaid] = useState<Deed | 'new' | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const { unit, writes, runtimes } = rules
  const limits = limitsOf(rules)
  const shown = isAll ? limits : limits.slice(0, FIRST)
  const isHere = ({ of }: OneLimit): boolean => (of?.id ?? null) === (unit?.id ?? null)
  const isTheirs = (one: OneLimit): boolean => writes !== null && isHere(one) && one.layer === writes.layer
  // whoever has the unit from somebody else sees which of its limits are not theirs
  const hasLayers = unit !== null && limits.some((one) => isHere(one) && one.layer !== (writes?.layer ?? 'given'))
  const name = placeName(rules, orgName)
  // the button that had the focus is gone with its limit
  useEffect(() => { if (said === 'away' && isFocusLost()) heading.current?.focus() }, [said, limits.length])
  const change = (deed: Deed | 'new', one: OneLimit | null) => { setSaid(null); setDialog({ deed, one }) }
  const seen = useSeenRules(rules, dialog !== null)
  const props = dialog && {
    client, orgId, orgName, ...seen, onRefused, onClose: () => setDialog(null),
    onDone: (next: StudioUnitRules) => {
      setDialog(null)
      setSaid(dialog.deed)
      onChanged(next)
    },
  }
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-unit-limits={limits.length}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
          <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className={SECTION_TITLE}>{t('studio.unit.limits.title')}</h2>
          <p className="text-label-sm text-secondary">{t('studio.unit.limits.text', { name })}</p>
        </div>
        {writes !== null && <SecondaryButton onClick={() => change('new', null)} className="inline-flex items-center gap-1.5 max-md:h-11" data-limit-new=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.unit.limits.new.button')}</SecondaryButton>}
      </div>
      <SaidHere isResult>{said && <p className="text-label-sm" data-limit-said={said}>{t(`studio.unit.limits.said.${said}`)}</p>}</SaidHere>
      {limits.length === 0 && <p className="flex min-w-0 items-start gap-2 text-label-sm" data-limits-none=""><Gauge aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" /><span className="min-w-0">{t(writes ? 'studio.unit.limits.none.you' : 'studio.unit.limits.none.other')}</span></p>}
      {limits.length > 0 && (
        <div className="@container min-w-0">
          <table role="table" aria-labelledby={`${id}-title`} className="w-full min-w-0 table-fixed text-label @max-2xl:block">
            <thead role="rowgroup" className="@max-2xl:sr-only">
              <tr role="row">{COLUMNS.map((column) => <th key={column} role="columnheader" scope="col" className={`${HEAD} ${WIDTHS[column] ?? ''}`}>{t(`studio.unit.limits.column.${column}`)}</th>)}</tr>
            </thead>
            <tbody role="rowgroup" className="@max-2xl:block">
              {shown.map((one) => (
                <Row
                  key={one.id} one={one} isOpen={open.has(one.id)} isTheirs={isTheirs(one)} hasLayers={hasLayers && isHere(one)} onDeed={(deed) => change(deed, one)}
                  onToggle={() => { const next = new Set(open); if (!next.delete(one.id)) next.add(one.id); setOpen(next) }}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown.length < limits.length && <MoreRows count={limits.length} onMore={() => setAll(true)} />}
      {limits.length > 0 && runtimes.divides < runtimes.all && <p className="text-label-sm text-secondary" data-limits-runtimes={`${runtimes.divides} of ${runtimes.all}`}>{t('studio.unit.limits.old', { count: runtimes.all, number: formatNumber(runtimes.all), divides: formatNumber(runtimes.divides) })}</p>}
      {props && dialog.deed === 'more' && dialog.one && <MoreDialog {...props} one={dialog.one} />}
      {props && dialog.deed === 'away' && dialog.one && <TakeAwayDialog {...props} one={dialog.one} />}
      {props && (dialog.deed === 'new' || dialog.deed === 'change') && <LimitDialog {...props} one={dialog.one} />}
    </section>
  )
}
