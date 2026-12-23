/**
 * RPL-5: small pieces of the switch-over page: the plan's clock, lengths and people, what a step says of itself, and one
 * request at a time.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleHelp, Flag, ListChecks, Wrench } from 'lucide-react'
import type { CutoverKind, CutoverPerson, CutoverStep } from '@nexgile/platform-client'
import { clockChanges, partsOf, type PlannedTime } from '@nexgile/spec-model/cutover'
import { dateTimeFormat, formatNumber } from '../../format'
import { nameProps } from '../../shell/display'
import { cutoverProblem, KIND_KEYS, type CutoverProblem } from './model'

export interface PlanClock {
  /** A day and a time. */
  full(at: number): string
  /** From one time to another; the day of the second one only when it is another day. */
  range(time: PlannedTime): string
}

/**
 * Writes moments as the clock of the plan's time zone shows them, whatever clock the reader has. When that clock is
 * changed between the first and the last of `moments`, each time also says how far it is from UTC: one hour of such a
 * night comes twice.
 */
export function usePlanClock(timeZone: string, moments: readonly number[]): PlanClock {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const changes = clockChanges(Math.min(...moments), Math.max(...moments), timeZone)
  return useMemo(() => {
    const time: Intl.DateTimeFormatOptions = { timeZone, hour: '2-digit', minute: '2-digit', ...(changes ? { timeZoneName: 'shortOffset' } : {}) }
    const day: Intl.DateTimeFormatOptions = { timeZone, year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' }
    const full = (at: number) => dateTimeFormat(locale, { ...day, ...time }).format(at)
    const sameDay = (a: number, b: number) => dateTimeFormat(locale, day).format(a) === dateTimeFormat(locale, day).format(b)
    return { full, range: ({ start, end }) => t('specs.cutover.range', { start: full(start), end: sameDay(start, end) ? dateTimeFormat(locale, time).format(end) : full(end) }) }
  }, [timeZone, locale, changes, t])
}

/** A length in words: "2 days 3 h 20 min", without the parts that are none. */
export function useLength(): (minutes: number) => string {
  const { t } = useTranslation()
  return useCallback(
    (length: number) => {
      const { days, hours, minutes } = partsOf(length)
      return [
        ...(days > 0 ? [t('specs.cutover.length.days', { count: days, formatted: formatNumber(days) })] : []),
        ...(hours > 0 ? [t('specs.cutover.length.hours', { hours })] : []),
        ...(minutes > 0 || days + hours === 0 ? [t('specs.cutover.length.minutes', { minutes })] : []),
      ].join(' ')
    },
    [t],
  )
}

/** A person of a step or an entry by name; a deleted account has none. */
export function usePersonName(): (person: CutoverPerson | null) => string {
  const { t } = useTranslation()
  return useCallback((person: CutoverPerson | null) => (person === null ? t('specs.cutover.file.nobody') : (person.name ?? t(person.userId ? 'specs.members.unnamed' : 'specs.workItems.formerMember'))), [t])
}

/** "3. Copy the data" for each step, by its id. */
export function useStepNames(steps: readonly Pick<CutoverStep, 'id' | 'name'>[]): ReadonlyMap<string, string> {
  const { t } = useTranslation()
  return useMemo(() => new Map(steps.map((s, n) => [s.id, t('specs.cutover.stepOf', { number: formatNumber(n + 1), name: s.name })])), [steps, t])
}

const KIND_ICONS = { work: Wrench, check: ListChecks, decision: CircleHelp, no_return: Flag } as const satisfies Record<CutoverKind, unknown>

export function KindBadge({ kind }: { kind: CutoverKind }) {
  const { t } = useTranslation()
  const Icon = KIND_ICONS[kind]
  const look = kind === 'no_return' ? 'border-destructive/60 text-destructive' : kind === 'decision' ? 'border-info/50 bg-info-tint' : 'border-border text-foreground/80'
  return <span className={`inline-flex w-fit shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-label-sm ${look}`} data-cutover-kind={kind}><Icon aria-hidden="true" className="size-3.5 shrink-0" />{t(KIND_KEYS[kind])}</span>
}

export function StepTitle({ number, name }: { number: number; name: string }) {
  return <>{formatNumber(number)}. <span {...nameProps(name, 200)} /></>
}

/** Who does a step, and who stands in. */
export function Who({ step }: { step: Pick<CutoverStep, 'owner' | 'deputy'> }) {
  const { t } = useTranslation()
  const name = usePersonName()
  return (
    <span className="wrap-anywhere" data-cutover-owner={step.owner ? '' : 'none'}>
      {name(step.owner)}
      {step.deputy && <span className="text-foreground/70"> · {t('specs.cutover.file.deputy', { name: name(step.deputy) })}</span>}
    </span>
  )
}

/** How to check and undo a step. */
export function StepWords({ step }: { step: Pick<CutoverStep, 'check' | 'undo'> }) {
  const { t } = useTranslation()
  const texts = ([[t('specs.cutover.step.check'), step.check], [t('specs.cutover.step.undo'), step.undo]] as const).filter(([, text]) => text !== null)
  if (texts.length === 0) return null
  return (
    <dl className="grid min-w-0 gap-2 text-label-sm sm:grid-cols-2">
      {texts.map(([label, text]) => (
        <div key={label} className="min-w-0">
          <dt className="font-medium">{label}</dt>
          <dd className="whitespace-pre-wrap wrap-anywhere">{text}</dd>
        </div>
      ))}
    </dl>
  )
}

export const Boxed = ({ children, ...data }: { children: ReactNode; [data: `data-${string}`]: string | number | undefined }) => (
  <p className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm wrap-anywhere" {...data}>{children}</p>
)

/** One request at a time, its problem kept for the place that asked; nothing is set once that is closed. */
export function useSend(onStale: (found: CutoverProblem) => void) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<CutoverProblem | null>(null)
  const running = useRef(false)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  async function send(action: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await action()
    } catch (error) {
      const found = cutoverProblem(error)
      if (open.current) setProblem(found)
      if (found.stale) onStale(found)
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }
  return { busy, problem, send }
}
