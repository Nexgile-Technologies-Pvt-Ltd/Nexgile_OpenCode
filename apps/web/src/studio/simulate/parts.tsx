/** Small pieces of the page about simulated users (QUA-4). */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CircleHelp, X } from 'lucide-react'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { BADGE } from '../judges/parts'
import { roundProblem, type Tone } from './words'

/** Why something did not work: a sentence in the page, and a lost connection as everywhere else. */
export function Refused({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = roundProblem(t, error)
  if (problem.isRefusal) return <Notice><p className="wrap-anywhere" data-round-refused={problem.key}>{t(problem.key, problem.values)}</p></Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}

const LOOKS: Readonly<Record<Tone, string>> = { good: 'bg-success-tint text-success', bad: 'bg-destructive-tint text-destructive', unknown: 'bg-sunken text-secondary' }
const SIGNS: Readonly<Record<Tone, typeof Check>> = { good: Check, bad: X, unknown: CircleHelp }

/** How something went: a sign and a word, never the colour alone. */
export function Mark({ tone, children, name }: { tone: Tone; children: ReactNode; name?: string }) {
  const Sign = SIGNS[tone]
  return <span className={`${BADGE} max-w-full gap-1 whitespace-normal ${LOOKS[tone]}`} data-tone={tone} {...(name && { 'data-mark': name })}><Sign aria-hidden="true" className="size-3.5 shrink-0" />{children}</span>
}

const TINTS = ['bg-accent-tint text-accent', 'bg-info-tint text-info', 'bg-sunken text-secondary'] as const
/** The first letter of a simulated user. The colour only tells neighbours apart. */
export function Face({ title, index }: { title: string; index: number }) {
  return <span aria-hidden="true" className={`grid size-7 shrink-0 place-items-center rounded-full text-label-sm font-semibold ${TINTS[index % TINTS.length]}`}>{[...title.trim()][0]?.toUpperCase() ?? '?'}</span>
}
