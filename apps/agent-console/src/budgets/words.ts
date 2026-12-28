/** What the pages say about budgets, in the words of the reader (docs/agents/budgets.md). The Runtime gives every amount as text, in the unit of its budget. */
import { decimalOf, isUnclear } from '@nexgile/agent-spec/answers'
import { dollarsIn } from '../agents/words.ts'
import type { Answer, BudgetTold } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { decimalIn } from '../inbox/money.ts'
import { clockIn } from '../ui/time.ts'
import { visible } from '../ui/outside.ts'

export type Budget = Answer<'budgets.list'>['budgets'][number]
export type Part = NonNullable<Budget['all']>
export type What = Budget['what']

/** In the order in which the page shows them. */
export const FOR = ['area', 'package', 'other_packages', 'agent', 'person', 'access_key'] as const satisfies ReadonlyArray<Budget['for']>
export const PER = ['day', 'week', 'month'] as const satisfies ReadonlyArray<Budget['per']>
export const WHAT = ['money', 'tokens', 'runs'] as const satisfies readonly What[]
export const AT_END = ['wait', 'refuse', 'warn'] as const satisfies ReadonlyArray<Budget['atEnd']>

/** `USD 20.00`, `30,000 tokens`, `50 runs`. */
export const amountIn = ({ t, language }: Texts, what: What, amount: string): string => (what === 'money' ? dollarsIn(language, amount) : t(`budgets.amount.${what}`, { count: Number(amount) }))

/** `USD 20.00 a day` */
export const limitIn = (texts: Texts, { what, per }: Pick<Budget, 'what' | 'per'>, limit: string): string => texts.t(`budgets.per.${per}`, { amount: amountIn(texts, what, limit) })

/** `Agent Help desk`, `Each person`. The id stands there when no release in use has the package or the agent. */
export function nameOf({ t }: Pick<Texts, 't'>, { for: whom, package: pkg, packageTitle, agent, agentTitle }: Pick<Budget, 'for' | 'package' | 'packageTitle' | 'agent' | 'agentTitle'>, area: string): string {
  const name = whom === 'area' ? area : whom === 'agent' ? (agentTitle ?? agent) : (packageTitle ?? pkg)
  return t(`budgets.for.${whom}`, { name: visible(name ?? '') })
}

export const subjectName = ({ t }: Pick<Texts, 't'>, { subject }: Pick<Part, 'subject'>): string => (subject === null ? '' : subject.name === null ? t('budgets.gone', { id: subject.id.slice(0, 8) }) : visible(subject.name))

/** Everybody whose part it is, or the one part of a budget for all. */
export const partsOf = ({ all, each }: Pick<Budget, 'all' | 'each'>): readonly Part[] => (all === null ? (each?.those ?? []) : [all])

const share = ({ used, limit }: Pick<Part, 'used' | 'limit'>): number => (Number(limit) > 0 ? Number(used) / Number(limit) : 1)

export type Level = 'free' | 'near' | 'full'
export const levelOf = (part: Pick<Part, 'used' | 'limit' | 'isFull'>): Level => (part.isFull ? 'full' : share(part) >= 0.8 ? 'near' : 'free')

/** How long the bar is, and what of it is only set aside, in per cent. */
export function barOf({ used, held, limit }: Pick<Part, 'used' | 'held' | 'limit'>): { used: number; held: number } {
  const [most, spent, aside] = [Number(limit), Number(used), Number(held)]
  const percent = (value: number): number => (most > 0 ? Math.min(100, Math.max(0, (value / most) * 100)) : 100)
  return { used: percent(spent), held: percent(spent + aside) - percent(spent) }
}

/** The part that says how the whole budget stands: of a budget for each of them, that of whoever has used the most of theirs. */
export const highestOf = (budget: Pick<Budget, 'all' | 'each'>): Part | null => partsOf(budget).reduce<Part | null>((most, part) => (most === null || share(part) > share(most) ? part : most), null)

/** The parts for which something is held back now, those for which the most runs wait first. */
export const stoppedParts = (budget: Budget): Part[] => (budget.atEnd === 'warn' ? [] : partsOf(budget).filter(({ hasNothingFree, waiting }) => hasNothingFree || waiting > 0).toSorted((a, b) => b.waiting - a.waiting))

export const waitingIn = (budget: Budget): number => partsOf(budget).reduce((sum, { waiting }) => sum + waiting, 0)

/** The day in the time zone of the area: `26 Dec`. */
export const shortDay = (language: Texts['language'], at: string, timeZone: string): string => new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { day: 'numeric', month: 'short', timeZone }).format(Date.parse(at))

/** When the next day, week or month begins, in the time zone of the area: `at 00:00`, `on 1 Jan at 00:00`. */
export function whenNext({ t, language }: Texts, { per, end }: Pick<Budget, 'per' | 'end'>, timeZone: string): string {
  const time = clockIn(language, Date.parse(end), timeZone)
  return per === 'day' ? t('budgets.next.time', { time }) : t('budgets.next.day', { day: shortDay(language, end, timeZone), time })
}

/** Below the bar: `USD 1,230.10 · warned on 26 Dec`, `USD 20.00 · 14 runs wait`. */
export function stateOf(texts: Texts, budget: Budget, timeZone: string): string {
  const { t, language } = texts
  const amount = (value: string): string => amountIn(texts, budget.what, value)
  const part = highestOf(budget)
  if (part === null) return t('budgets.nobody')
  const waiting = waitingIn(budget)
  const said = [part.subject === null ? amount(part.used) : t('budgets.highest', { name: subjectName(texts, part), amount: amount(part.used) })]
  if (Number(part.held) > 0) said.push(t('budgets.held', { amount: amount(part.held) }))
  if (waiting > 0) said.push(t('budgets.waiting', { count: waiting }))
  else if (part.isFull) said.push(t('budgets.usedUp'))
  else if (part.warnedAt !== null) said.push(t('budgets.warned', { day: shortDay(language, part.warnedAt, timeZone) }))
  return said.join(' · ')
}

/** What happens now to whoever comes, for the person who may give more (`isYours`) or not. */
export function stopSentences(texts: Texts, budget: Budget, parts: readonly Part[], timeZone: string, isYours: boolean): string[] {
  const { t } = texts
  const when = whenNext(texts, budget, timeZone)
  const waiting = parts.reduce((sum, part) => sum + part.waiting, 0)
  const more = t(isYours ? 'budgets.stop.you' : 'budgets.stop.administrator')
  return [
    ...(parts.every(({ isFull }) => isFull) ? [] : [t('budgets.stop.held')]),
    ...(budget.atEnd === 'refuse' && waiting === 0
      ? [t('budgets.stop.refused'), t('budgets.stop.refused.until', { when, more })]
      : waiting === 0 ? [t('budgets.stop.wait'), t('budgets.stop.begin', { when, more })] : [t('budgets.waiting.sentence', { count: waiting }), t('budgets.waiting.begin', { count: waiting, when, more })]),
  ]
}

// --- For whoever starts something -----------------------------------------------------------------------------------------------------------

/** Why a run waits or was not started. Without an amount: whoever starts something does not read how much the budget has. `moment` writes a time for the person. */
export function toldSentence({ t }: Pick<Texts, 't'>, { for: whom, package: pkg, agent, per, until, isHeld }: BudgetTold, { does, isTheirs, moment }: { does: 'waits' | 'refused'; isTheirs: boolean; moment(at: string): string }): string {
  const whose = t(whom === 'person' && isTheirs ? 'budgets.told.yours' : `budgets.told.${whom}`, { name: visible((whom === 'agent' ? agent : pkg) ?? '') })
  const state = t(isHeld ? 'budgets.told.held' : 'budgets.told.full', { budget: t(`budgets.told.per.${per}`, { budget: whose }) })
  return `${state} ${t(`budgets.told.${does}.${isHeld ? 'held' : 'full'}`, { until: moment(until) })}`
}

// --- What a person writes ---------------------------------------------------------------------------------------------------------------------

export type ReadAmount = { ok: true; amount: string } | { ok: false; problem: 'missing' | 'unclear' | 'wrong' }

/** A limit as the person writes numbers. With three digits behind the sign it could be read in two ways, so there are four. */
export const writtenAmount = (language: Texts['language'], limit: string): string => decimalIn(language, /\.\d{3}$/.test(limit) ? `${limit}0` : limit)

/** `20`, `20,50`, `30 000`. A number that can be read in two ways is asked again, as in every form of the Console. */
export function readAmount(what: What, text: string): ReadAmount {
  const written = text.replace(/\s/g, '')
  if (written === '') return { ok: false, problem: 'missing' }
  if (what !== 'money') {
    const digits = /^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.test(written) ? written.replace(/[.,]/g, '') : written
    return /^[1-9]\d{0,11}$/.test(digits) && (what === 'tokens' || Number(digits) <= 1_000_000_000) ? { ok: true, amount: digits } : { ok: false, problem: 'wrong' }
  }
  if (isUnclear(written)) return { ok: false, problem: 'unclear' }
  const amount = decimalOf(written)
  return /^(?:0|[1-9]\d{0,5})(?:\.\d{1,6})?$/.test(amount) && Number(amount) > 0 ? { ok: true, amount } : { ok: false, problem: 'wrong' }
}
