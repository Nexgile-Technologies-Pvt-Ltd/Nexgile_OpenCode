/** The computer on which an agent works (SBX-4), as a try told it: how long it has worked, the page that stands there, what is pressed next and why, and its files. */
import { useEffect, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { TryComputer, TryStep } from '@nexgile/agent-spec/studio-link'
import { formatList, formatNumber } from '../../format'
import { serverNow } from '../../server-clock'
import { allWritten } from '../all-written'

type OnIt = Pick<TryComputer, 'state' | 'workedMs' | 'since'>
const LOOKS: Readonly<Record<TryComputer['state'], string>> = {
  works: 'bg-kind-unclear-tint text-kind-unclear', waits: 'bg-sunken text-secondary', asks: 'bg-info-tint text-info', taken: 'bg-info-tint text-info', over: 'bg-sunken text-secondary',
}
const STATE_WORDS: Readonly<Record<TryComputer['state'], string>> = {
  works: 'studio.computer.state.works', waits: 'studio.computer.state.waits', asks: 'studio.computer.state.asks', taken: 'studio.computer.state.taken', over: 'studio.computer.state.over',
}

/** `2:14`: how long it has worked, without the time in which it waited for a person. */
export function clockOf({ workedMs, since }: Pick<TryComputer, 'workedMs' | 'since'>, now = serverNow()): string {
  const seconds = Math.floor((workedMs + (since === null ? 0 : Math.max(0, now - Date.parse(since)))) / 1000)
  const [hours, minutes, rest] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, String(seconds % 60).padStart(2, '0')]
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

/** What is pressed or filled in, for the frame around it. A look, a turn of the page and a sign-in have no place there. */
const HAS_PLACE = new Set(['press', 'point', 'enter', 'fill', 'choose', 'attach'])

/** `Works, 2:14`, as it stands now. */
export const stateWords = (t: TFunction, { state, workedMs }: OnIt): string => t(STATE_WORDS[state], { clock: clockOf({ workedMs, since: null }) })
/** The whole of it in one line, for the closed card of the step. */
export function computerLine(t: TFunction, computer: TryComputer): string {
  const { acts, files } = allWritten(computer)
  return [stateWords(t, computer), t('studio.computer.acts', { count: acts, number: formatNumber(acts) }), files.length > 0 && t('studio.computer.files', { names: formatList(files.map(({ name }) => name)) })].filter(Boolean).join(' · ')
}

/** Goes on each second while it works. The workbench of an agent has the same one. */
export function Clock({ computer }: { computer: OnIt }) {
  const { t } = useTranslation()
  const [, tick] = useState(0)
  const isAtWork = computer.since !== null
  useEffect(() => {
    if (!isAtWork) return
    const timer = setInterval(() => tick((last) => last + 1), 1000)
    return () => clearInterval(timer)
  }, [isAtWork])
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-label-sm tabular-nums ${LOOKS[computer.state]}`} data-computer-state={computer.state}>{t(STATE_WORDS[computer.state], { clock: clockOf(computer) })}</span>
}

/** `children`: what can be done with it, in front of the names of its files. */
export function ComputerBox({ step, title, children }: { step: Pick<TryStep, 'computer'>; title: string; children?: ReactNode }) {
  const { t } = useTranslation()
  if (!step.computer) return null
  // the page is one of somebody else
  const computer = allWritten(step.computer)
  const { page, act, files } = computer
  const control = act !== null && act.on !== null && HAS_PLACE.has(act.does) ? act.on : null
  return (
    <section aria-label={`${title}: ${t('studio.computer.screen')}`} className="flex min-w-0 max-w-2xl flex-col gap-3" data-computer="">
      {/* the clock goes below the name where both have no room: beside it, a word of the name broke in its middle on a small phone */}
      <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1">
        <h4 dir="auto" className="min-w-0 grow basis-32 font-medium wrap-anywhere">{title}</h4>
        <Clock computer={computer} />
      </div>
      <figure aria-label={t('studio.computer.screen')} className="min-w-0 overflow-hidden rounded-xl border-8 border-[color:var(--foreground)] bg-background">
        <div dir="auto" className="flex min-h-20 min-w-0 flex-col items-start gap-1.5 px-3 py-3">
          {page === null ? <p className="text-secondary">{t('studio.computer.noPage')}</p> : (
            <>
              <p className="max-w-full font-medium wrap-anywhere">{page.site}</p>
              <p dir="ltr" className="max-w-full text-label-sm text-secondary wrap-anywhere" data-computer-address="">{page.address}</p>
              {page.title && <p className="max-w-full text-label-sm text-secondary wrap-anywhere">{page.title}</p>}
              {page.lines.map((line, nth) => <p key={nth} className="max-w-full text-label-sm wrap-anywhere" data-computer-line="">{line}</p>)}
              {control !== null && <p className="mt-1 max-w-full rounded-md border-2 border-[color:var(--info-solid)] bg-background px-2 py-0.5 text-label-sm wrap-anywhere" data-computer-control="">{control}</p>}
            </>
          )}
        </div>
      </figure>
      {act?.why && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-computer-why="">{act.why}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {children}
        {files.length > 0 && <p dir="auto" className="min-w-0 text-label-sm text-secondary wrap-anywhere" data-computer-files="">{t('studio.computer.files', { names: formatList(files.map(({ name }) => name)) })}</p>}
      </div>
    </section>
  )
}
