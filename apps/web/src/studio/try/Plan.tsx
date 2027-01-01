/** The plan of a step that plans its own work (FLW-7), as a try told it: what it is made of, how many workers each part has, and what became of it. */
import type { ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { TryPlan, TryStep } from '@nexgile/agent-spec/studio-link'
import { useDrawnEachMinute } from '../../shell/use-now'
import { activeLanguage, dateTimeFormat, formatDateTime, formatNumber } from '../../format'
import { serverNow } from '../../server-clock'

type State = TryPlan['jobs'][number]['state']
interface Look {
  dot: string
  pill: string
}
const DONE: Look = { dot: 'bg-success', pill: 'bg-success-tint text-[color:var(--success-text)]' }
const WORKS: Look = { dot: 'bg-info-solid', pill: 'bg-info-tint text-info' }
const BAD: Look = { dot: 'bg-destructive', pill: 'bg-destructive-tint text-destructive' }
const PLAIN: Look = { dot: 'bg-[color:var(--border-control)]', pill: 'bg-sunken text-secondary' }
const LOOKS: Readonly<Record<State, Look>> = { waits: PLAIN, works: WORKS, done: DONE, partly: WORKS, failed: BAD, stopped: PLAIN, out: PLAIN }
const STATE_WORDS: Readonly<Record<State, string>> = {
  waits: 'studio.plan.state.waits', works: 'studio.plan.state.works', done: 'studio.plan.state.done', partly: 'studio.plan.state.partly', failed: 'studio.plan.state.failed', stopped: 'studio.plan.state.stopped', out: 'studio.plan.state.out',
}

/** What stands in one line of the plan. The last one is the end of the step: all results are put together. */
interface Line {
  key: string
  title: string
  state: State
  workers: number
}
export function linesOf(t: TFunction, plan: TryPlan, step: TryStep['state']): Line[] {
  const whole: State = step === 'done' || step === 'taken_over' || step === 'pinned' ? 'done' : step === 'failed' ? 'failed' : step === 'canceled' ? 'stopped' : plan.isOver ? 'works' : 'waits'
  return [...plan.jobs.map(({ id, title, state, workers }) => ({ key: id, title: written(title), state, workers })), { key: '', title: t('studio.plan.whole'), state: whole, workers: 0 }]
}

/** "made 09:12 · changed once". The day stands there when it was not today, and on a card, which has no room for more, only the day. */
export function madeWords(t: TFunction, { madeAt, changed }: Pick<TryPlan, 'madeAt' | 'changed'>, { isShort = false, now = serverNow() }: { isShort?: boolean; now?: number } = {}): string {
  const at = new Date(madeAt)
  const today = new Date(now)
  const say = (options: Intl.DateTimeFormatOptions) => dateTimeFormat(activeLanguage(), options).format(at)
  const time = at.toDateString() === today.toDateString()
    ? say({ timeStyle: 'short' })
    : isShort ? say({ day: 'numeric', month: 'short', ...(at.getFullYear() !== today.getFullYear() && { year: 'numeric' }) }) : formatDateTime(at)
  return [t('studio.plan.made', { at: time }), changed > 0 && t('studio.plan.changed', { count: changed })].filter(Boolean).join(' · ')
}

/** The plan in one line, for the closed card of the step. */
export function planLine(t: TFunction, { jobs, more, changed }: TryPlan): string {
  const workers = jobs.reduce((sum, one) => sum + one.workers, 0)
  return [t('studio.plan.parts', { count: jobs.length + more }), more === 0 && t('studio.plan.workers', { count: workers }), changed > 0 && t('studio.plan.changed', { count: changed })].filter(Boolean).join(' · ')
}

/** Whether a part is done has a sign beside its colour. `isShort`: a card has no room for the word of a part that somebody works on. */
function Row({ line: { title, state, workers }, isShort }: { line: Line; isShort: boolean }) {
  const { t } = useTranslation()
  const { dot, pill } = LOOKS[state]
  const word = t(STATE_WORDS[state])
  const count = workers > 0 && t('studio.plan.workers', { count: workers })
  const isOnlyCount = isShort && count !== false && (state === 'done' || state === 'works')
  return (
    <>
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${dot}`} />
      <span dir="auto" className={`min-w-0 grow ${isShort ? 'truncate' : 'wrap-anywhere'}`}>{title}</span>
      <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 ${isShort ? 'text-[0.75rem] leading-4' : 'py-0.5 text-label-sm'} ${pill}`}>
        {state === 'done' && <Check aria-hidden="true" className="size-3" />}
        {isOnlyCount ? <><span className="sr-only">{word}, </span>{count}</> : [word, !isShort && count].filter(Boolean).join(' · ')}
      </span>
    </>
  )
}

/** So many parts stand on a card. */
const ON_CARD = 4
/** Those that say most about how far it is: what somebody works on or went wrong, then the first ones. All in the order of the plan. */
export function linesOnCard(lines: readonly Line[]): { shown: Line[]; more: number } {
  if (lines.length <= ON_CARD) return { shown: [...lines], more: 0 }
  // the last line of the card says how many more there are
  const room = ON_CARD - 1
  const first = lines.toSorted((a, b) => Number(isOfInterest(b)) - Number(isOfInterest(a))).slice(0, room)
  return { shown: lines.filter((one) => first.includes(one)), more: lines.length - room }
}
const isOfInterest = ({ state }: Line): boolean => state === 'works' || state === 'failed' || state === 'partly'

export interface MostOfPlan {
  workers: string | null
  money: string | null
}
const CHIP = 'inline-flex min-w-0 items-center truncate rounded-full border border-border px-2 text-[0.75rem] leading-4 text-foreground'

/**
 * On the card of the step, in place of `what`: the most that it may use, and below it the newest plan of the newest try. Without one, what has to
 * come out. A card is a button, so there are only words in it.
 */
export function PlanOnCard({ step, most, goal, what }: { step: Pick<TryStep, 'plan' | 'state'> | null; most: MostOfPlan; goal: string; what: string }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const plan = step?.plan
  const { shown, more } = plan ? linesOnCard(linesOf(t, plan, step.state)) : { shown: [], more: 0 }
  return (
    <span className="flex h-full min-w-0 flex-col gap-1.5" data-card-plan={plan ? plan.version : ''}>
      <span className="sr-only">{what}</span>
      <span aria-hidden="true" className="flex min-w-0 gap-1.5">
        {most.workers !== null && <span className={CHIP}>{most.workers}</span>}
        {most.money !== null && <span className={CHIP}>{most.money}</span>}
      </span>
      <span className="flex min-h-0 min-w-0 grow flex-col overflow-hidden rounded-md border border-border bg-sunken px-2 py-1">
        <span className="flex min-w-0 items-baseline gap-2">
          {plan && <span className="sr-only">{t('studio.classes.last.title')}: </span>}
          <span className="shrink-0 font-medium text-foreground">{t('studio.plan.title')}</span>
          <span className="ms-auto min-w-0 truncate text-[0.75rem]">{plan ? madeWords(t, plan, { isShort: true }) : t('studio.plan.none')}</span>
        </span>
        {!plan && <span dir="auto" className="overflow-hidden text-foreground wrap-anywhere" style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 4 }}>{goal}</span>}
        {shown.map((line) => <span key={line.key} className="flex min-w-0 items-center gap-2 text-foreground" data-plan-job={line.key} data-job-state={line.state}><Row line={line} isShort /></span>)}
        {more > 0 && <span>{t('studio.plan.more', { count: more, number: formatNumber(more) })}</span>}
      </span>
    </span>
  )
}

/** The whole plan, in the side page of the step and in the view of a try. */
export function PlanBox({ step, children }: { step: Pick<TryStep, 'plan' | 'state'>; children?: ReactNode }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  if (!step.plan) return null
  const { plan } = step
  return (
    <section aria-label={t('studio.plan.title')} className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-sunken p-3" data-plan={plan.version}>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-3">
        <span className="font-medium">{t('studio.plan.title')}</span>
        <span className="text-label-sm text-secondary">{madeWords(t, plan)}</span>
      </p>
      {plan.why && <p dir="auto" className="wrap-anywhere">{plan.why}</p>}
      <ul role="list" aria-label={t('studio.plan.partsOf')} className="flex min-w-0 flex-col gap-1.5">
        {linesOf(t, plan, step.state).map((line) => <li key={line.key} className="flex min-w-0 items-center gap-2" data-plan-job={line.key} data-job-state={line.state}><Row line={line} isShort={false} /></li>)}
      </ul>
      {plan.more > 0 && <p className="text-secondary">{t('studio.plan.more', { count: plan.more, number: formatNumber(plan.more) })}</p>}
      <p className="text-label-sm text-secondary">{t('studio.plan.inRecord')}</p>
      {children}
    </section>
  )
}
