/** Small pieces of the page about what goes wrong (QUA-5). */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CircleDashed, CircleHelp, FilePlus2, Hourglass, Lightbulb, TriangleAlert, X } from 'lucide-react'
import { STUDIO_IMPROVE_LIMITS as L } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { isTransientError } from '../../notifications/request-toasts'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { BADGE, FIELD, Labelled, saidOf } from '../judges/parts'
import { amountOf, type Came } from './improve'
import { CAME, improveProblem } from './words'

/** Why something did not work: a sentence in the page, and a lost connection as everywhere else. `isSecond`: another one on the page says that already. */
export function Refused({ error, isSecond = false, problemOf = improveProblem }: { error: unknown; isSecond?: boolean; problemOf?: typeof improveProblem }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = problemOf(t, error)
  if (problem.isRefusal) return <Notice><p className="wrap-anywhere" data-improve-refused={problem.key}>{t(problem.key, problem.values)}</p></Notice>
  return problem.silent || (isSecond && isTransientError(problem.key)) ? null : <RequestError problem={problem} />
}

const LOOKS: Readonly<Record<Came, { icon: typeof Check; look: string }>> = {
  working: { icon: Hourglass, look: 'bg-info-tint text-info' }, proposed: { icon: Lightbulb, look: 'bg-accent-tint text-accent' }, worse: { icon: TriangleAlert, look: 'bg-destructive-tint text-destructive' },
  same: { icon: CircleHelp, look: 'bg-sunken text-secondary' }, missing: { icon: FilePlus2, look: 'bg-info-tint text-info' }, nothing: { icon: CircleHelp, look: 'bg-sunken text-secondary' }, unfinished: { icon: CircleDashed, look: 'bg-sunken text-secondary' }, taken: { icon: Check, look: 'bg-success-tint text-success' }, refused: { icon: X, look: 'bg-sunken text-secondary' },
}
/** What came of a change: a sign and a word, never the colour alone. */
export function CameMark({ came }: { came: Came }) {
  const { t } = useTranslation()
  const { icon: Icon, look } = LOOKS[came]
  return <span className={`${BADGE} max-w-full gap-1 whitespace-normal ${look}`} data-came={came}><Icon aria-hidden="true" className="size-3.5 shrink-0" />{t(CAME[came])}</span>
}

/** The most that something may cost. */
export function MostUsd({ id, value, disabled, onChange }: { id: string; value: string; disabled?: boolean; onChange(value: string): void }) {
  const { t } = useTranslation()
  const problem = amountOf(value) === null ? t('studio.rounds.next.wrongAmount', { most: formatNumber(L.usd) }) : undefined
  return (
    <Labelled id={id} label={t('studio.rounds.next.most')} problem={problem}>
      <input {...saidOf(id, null, problem)} type="text" inputMode="decimal" autoComplete="off" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className={`${FIELD} h-9 w-full`} data-most-usd="" />
    </Labelled>
  )
}

/** A name and its value under each other. */
export function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="font-medium">{label}</dt>
      <dd dir="auto" className="min-w-0 text-secondary wrap-anywhere">{children}</dd>
    </div>
  )
}

/** Something is not complete, and what is shown is all that is known. */
export function NotAll({ name, children }: { name: string; children: ReactNode }) {
  return <p className="flex min-w-0 items-start gap-2 rounded-lg bg-sunken px-3 py-2 text-label-sm" data-not-all={name}><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" /><span className="min-w-0 wrap-anywhere">{children}</span></p>
}
