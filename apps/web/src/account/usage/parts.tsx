/** The lines and the choices of Account > Usage (CTL-12). */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { BudgetPeriod } from '@nexgile/platform-client'
import { usd } from '../../budgets/model'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../../shell/ShellLink'
import { PERIODS, timeWords } from './model'

export interface UseLine {
  key: string
  name: string
  /** Whether somebody typed the name: such a one is shown as it is, in its own direction. */
  isTyped?: boolean
  href?: string | null
  /** Another way to go on from the line, on this page. */
  onPress?: () => void
  /** Smaller words under the name. */
  detail?: ReactNode
  usedUsd: number
  seconds: number
}

const FEW = 6

function Name({ line }: { line: UseLine }) {
  const name = line.isTyped ? nameProps(line.name, 200) : { children: line.name }
  const look = 'min-w-0 wrap-anywhere text-left'
  if (line.href) return <ShellLink href={line.href} className={`${look} font-medium underline-offset-2 hover:underline`} {...name} />
  if (line.onPress) return <button type="button" className={`${look} font-medium underline-offset-2 hover:underline`} onClick={line.onPress} {...name} />
  return <span className={look} {...name} />
}

/** One line: what it is, what it cost, and how long agents worked. With `of`, the bar shows its part of that. */
export function Line({ line, of }: { line: UseLine; of?: number }) {
  const { t, i18n } = useTranslation()
  const time = timeWords(line.seconds, t)
  return (
    <li className="flex min-w-0 flex-col gap-1 py-2" data-use-line={line.key}>
      <span className="flex items-baseline justify-between gap-4"><Name line={line} /><span className="shrink-0 tabular-nums" data-use-usd="">{usd(line.usedUsd, i18n.language || 'en', t)}</span></span>
      {of !== undefined && <span aria-hidden="true" className="h-1 rounded-full bg-accent" style={{ width: `${of > 0 && line.usedUsd > 0 ? Math.max(0.5, Math.min(100, (line.usedUsd / of) * 100)) : 0}%` }} />}
      {(line.detail || time) && <span className="flex flex-wrap justify-between gap-x-4 text-caption text-secondary"><span className="min-w-0 wrap-anywhere">{line.detail}</span>{time && <span className="tabular-nums" data-use-time="">{time}</span>}</span>}
    </li>
  )
}

/** A heading with its lines: the first ones, and all of them on a press. */
export function Lines({ title, lines, of, name }: { title: string; lines: readonly UseLine[]; of: number; name: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [isAll, setAll] = useState(false)
  const shown = isAll ? lines : lines.slice(0, FEW)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col text-label-sm" data-use-by={name}>
      <h3 id={id} className="border-b border-border pb-1.5 font-semibold">{title}</h3>
      <ul className="divide-y divide-border">{shown.map(line => <Line key={line.key} line={line} of={of} />)}</ul>
      {lines.length > FEW && (
        <button type="button" className="self-start py-1.5 font-medium text-accent underline-offset-2 hover:underline" aria-expanded={isAll} onClick={() => setAll(!isAll)} data-use-all={name}>
          {isAll ? t('web.account.usage.fewer') : t('web.account.usage.all', { count: lines.length })}
        </button>
      )}
    </section>
  )
}

const PERIOD_NAMES: Readonly<Record<BudgetPeriod, string>> = { day: 'web.account.usage.period.day', week: 'web.account.usage.period.week', month: 'web.account.usage.period.month' }

/** Day, week or month: one of three, with the arrow keys too. */
export function PeriodChoice({ period, onChoose }: { period: BudgetPeriod; onChoose(period: BudgetPeriod): void }) {
  const { t } = useTranslation()
  const name = useId()
  return (
    <fieldset className="flex w-fit max-w-full flex-wrap rounded-md border border-border bg-background p-0.5 text-label-sm" data-use-period={period}>
      <legend className="sr-only">{t('web.account.usage.period.label')}</legend>
      {PERIODS.map(p => (
        <label key={p} className="relative cursor-pointer">
          <input type="radio" name={name} value={p} checked={p === period} onChange={() => onChoose(p)} className="peer absolute inset-0 size-full cursor-pointer opacity-0" />
          <span className="flex min-h-8 items-center rounded px-3 text-secondary peer-checked:bg-fill-selected peer-checked:font-medium peer-checked:text-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-accent">{t(PERIOD_NAMES[p])}</span>
        </label>
      ))}
    </fieldset>
  )
}

/** Said when the last try to read the numbers again failed: they are not zero, only older. */
export function AsOf({ time, isLate, onRetry }: { time: string; isLate: boolean; onRetry(): void }) {
  const { t } = useTranslation()
  if (!isLate) return <p className="text-caption text-secondary" data-use-as-of="">{t('web.account.usage.asOf', { time })}</p>
  return (
    <p role="status" className="flex flex-wrap items-baseline gap-x-2 text-label-sm" data-use-as-of="late">
      <span>{t('web.account.usage.late', { time })}</span>
      <button type="button" className="font-medium text-accent underline underline-offset-2" onClick={onRetry}>{t('cloud.common.retry')}</button>
    </p>
  )
}
