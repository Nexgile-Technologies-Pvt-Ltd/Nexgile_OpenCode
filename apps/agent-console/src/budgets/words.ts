/** What the pages say about budgets, in the words of the reader (docs/agents/budgets.md). The Runtime gives every amount as text, in the unit of its budget. */
import { decimalOf, isUnclear } from '@nexgile/agent-spec/answers'
import { decimalIn } from '@nexgile/agent-spec/values'
import { dollarsIn } from '../agents/words.ts'
import { roleTitle } from '../alerts/shared.ts'
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { clockIn, dayOf } from '../ui/time.ts'
import { visible } from '../ui/outside.ts'

export type Budget = Answer<'budgets.list'>['budgets'][number]
/** One that is a setting of the area, and no budget from Studio. */
export type OwnBudget = Budget & { for: (typeof FOR)[number] }
export const isOwn = (budget: Budget): budget is OwnBudget => budget.for !== 'unit'
export type Part = NonNullable<Budget['all']>
export type What = Budget['what']

/** Those that somebody makes here, in the order in which the page shows them. */
export const FOR = ['area', 'package', 'other_packages', 'agent', 'person', 'access_key'] as const satisfies ReadonlyArray<Budget['for']>
/** What comes from Studio stands first. */
export const ORDER: ReadonlyArray<Budget['for']> = ['unit', ...FOR]
export const PER = ['hour', 'day', 'week', 'month', 'any_60_minutes', 'any_24_hours', 'any_7_days'] as const satisfies ReadonlyArray<Budget['per']>
export const WHAT = ['money', 'tokens', 'runs'] as const satisfies readonly What[]
export const AT_END = ['slow', 'wait', 'refuse', 'warn'] as const satisfies ReadonlyArray<Budget['atEnd']>
/** Nothing begins anew at an end: what was used leaves these bit by bit. */
export const rolls = (per: Budget['per']): boolean => per.startsWith('any_')

/** Nothing of it is there for anybody: it was made to close something. */
export const isClosed = ({ limit }: Pick<Budget, 'limit'>): boolean => Number(limit) === 0

/** `USD 20.00`, `30,000 tokens`, `50 runs`. */
export const amountIn = ({ t, language }: Texts, what: What, amount: string): string => (what === 'money' ? dollarsIn(language, amount) : t(`budgets.amount.${what}`, { count: Number(amount) }))

/** `USD 20.00 a day` */
export const limitIn = (texts: Texts, { what, per }: Pick<Budget, 'what' | 'per'>, limit: string): string => texts.t(`budgets.per.${per}`, { amount: amountIn(texts, what, limit) })

/** `Agent Help desk`, `Each person`, `Access key “shop”`. The id stands there when no release in use has the package or the agent. */
export function nameOf({ t }: Pick<Texts, 't'>, { for: whom, unit, package: pkg, packageTitle, agent, agentTitle, whose }: Pick<Budget, 'for' | 'unit' | 'package' | 'packageTitle' | 'agent' | 'agentTitle' | 'whose'>, area: string): string {
  if (whose !== null) return t(whom === 'person' ? 'budgets.for.person.one' : 'budgets.for.access_key.one', { name: subjectName({ t }, { subject: whose }) })
  if (whom === 'unit') return unit === null ? t('budgets.for.company') : t('budgets.for.unit', { name: visible(unit) })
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

/** The parts for which something is held back now, those for which the most runs wait first. One that was closed on purpose is not among them. When nothing is set aside, as after more was given, those that wait are about to begin. */
export const stoppedParts = (budget: Budget): Part[] => (budget.atEnd === 'warn' ? [] : partsOf(budget).filter((part) => !isClosed(part) && (part.hasNothingFree || part.paused > 0 || (part.waiting > 0 && Number(part.held) > 0))).toSorted((a, b) => b.waiting + b.paused - a.waiting - a.paused))

/** Runs at work that wait before their next question to a model. */
export const pausedIn = (budget: Pick<Budget, 'all' | 'each'>): number => partsOf(budget).reduce((sum, { paused }) => sum + paused, 0)
export const waitingIn = (budget: Budget): number => partsOf(budget).reduce((sum, { waiting }) => sum + waiting, 0)

/** The day in the time zone of the area: `26 Dec`. */
export const shortDay = (language: Texts['language'], at: string, timeZone: string): string => new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { day: 'numeric', month: 'short', timeZone }).format(Date.parse(at))

/** `30 Dec, 14:05`, in the time zone of the area. */
export const momentOfDay = ({ language }: Pick<Texts, 'language'>, at: string, timeZone: string): string => new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone }).format(Date.parse(at))

/** Until when something that was given on top is there: `18:00` today, `2 Jan, 18:00` on another day. Without a time of its own, it goes with the time that runs. */
export function whenGivenEnds(texts: Texts, { end }: Pick<Budget, 'end'>, { until }: { until: string | null }, timeZone: string, now = Date.now()): string {
  const at = until ?? end
  return dayOf(Date.parse(at), timeZone) === dayOf(now, timeZone) ? clockIn(texts.language, Date.parse(at), timeZone) : momentOfDay(texts, at, timeZone)
}

/** `only for today`: how long something is there that goes with the time that runs. What rolls has no such end. */
export const onlyNow = ({ t }: Pick<Texts, 't'>, { per }: Pick<Budget, 'per'>): string => (per === 'hour' || per === 'day' || per === 'week' || per === 'month' ? t(`budgets.only.${per}`) : '')

/** A moment that comes, in the time zone of the area: `at 00:00` within the next day, and else `on 1 Jan at 00:00`. */
export function whenAt({ t, language }: Texts, at: string, isSoon: boolean, timeZone: string): string {
  const time = clockIn(language, Date.parse(at), timeZone)
  return isSoon ? t('budgets.next.time', { time }) : t('budgets.next.day', { day: shortDay(language, at, timeZone), time })
}

/** When there is room again by itself: the next hour, day, week or month begins, or enough has left a window that rolls. Of several parts, the first of them. */
export function whenNext(texts: Texts, { per, end }: Pick<Budget, 'per' | 'end'>, timeZone: string, { parts = [], now = Date.now() }: { parts?: ReadonlyArray<Pick<Part, 'roomAt'>>; now?: number } = {}): string {
  const at = parts.flatMap(({ roomAt }) => (roomAt === null ? [] : [roomAt])).toSorted()[0] ?? end
  return whenAt(texts, at, per === 'day' || (per !== 'week' && per !== 'month' && dayOf(Date.parse(at), timeZone) === dayOf(now, timeZone)), timeZone)
}

/** Below the bar: `USD 1,230.10 · warned on 26 Dec`, `USD 20.00 · 14 runs wait`, `600 runs · used up, room again at 10:14`. */
export function stateOf(texts: Texts, budget: Budget, timeZone: string, now = Date.now()): string {
  const { t, language } = texts
  const amount = (value: string): string => amountIn(texts, budget.what, value)
  const part = highestOf(budget)
  if (part === null) return t('budgets.nobody')
  const waiting = waitingIn(budget)
  const said = [part.subject === null ? amount(part.used) : t('budgets.highest', { name: subjectName(texts, part), amount: amount(part.used) })]
  if (Number(part.held) > 0) said.push(t('budgets.held', { amount: amount(part.held) }))
  const paused = pausedIn(budget)
  if (waiting > 0) said.push(t('budgets.waiting', { count: waiting }))
  if (paused > 0) said.push(t('budgets.paused', { count: paused }))
  // time opens nothing that is closed, and one goes after the other in any case where it slows down
  const when = part.roomAt === null ? null : whenNext(texts, budget, timeZone, { parts: [part], now })
  // others may still have something of a limit that Studio divides
  const isOnlyShare = Number(part.used) < Number(part.limit)
  if (part.isFull && Number(part.limit) > 0 && (when !== null || waiting + paused === 0)) said.push(when === null ? t(isOnlyShare ? 'budgets.shareUsedUp' : 'budgets.usedUp') : t(isOnlyShare ? 'budgets.shareUsedUp.until' : 'budgets.roomAgain', { when }))
  else if (waiting + paused === 0 && part.warnedAt !== null) said.push(t('budgets.warned', { day: shortDay(language, part.warnedAt, timeZone) }))
  return said.join(' · ')
}

/** What happens now to whoever comes, for the person who may give more (`isYours`) or not. */
export function stopSentences(texts: Texts, budget: Budget, parts: readonly Part[], timeZone: string, isYours: boolean, now = Date.now()): string[] {
  const { t } = texts
  const more = t(budget.for === 'unit' ? 'budgets.stop.unit' : isYours ? 'budgets.stop.you' : 'budgets.stop.administrator')
  if (parts.every(isClosed)) return [t('budgets.stop.closed'), t('budgets.stop.closed.until', { more })]
  const when = whenNext(texts, budget, timeZone, { parts, now })
  const [waiting, paused] = [parts.reduce((sum, part) => sum + part.waiting, 0), parts.reduce((sum, part) => sum + part.paused, 0)]
  const isSlow = budget.atEnd === 'slow'
  return [
    ...(parts.every(({ isFull }) => isFull) || isSlow ? [] : [t('budgets.stop.held')]),
    ...(isSlow
      ? [t('budgets.stop.slow'), ...(waiting > 0 ? [t('budgets.waiting.sentence', { count: waiting })] : []), t('budgets.stop.refused.until', { when, more })]
      : budget.atEnd === 'refuse' && waiting === 0
        ? [t('budgets.stop.refused'), t('budgets.stop.refused.until', { when, more })]
        : waiting === 0 ? [t('budgets.stop.wait'), t('budgets.stop.begin', { when, more })] : [t('budgets.waiting.sentence', { count: waiting }), t('budgets.waiting.begin', { count: waiting, when, more })]),
    ...(paused > 0 ? [t('budgets.paused.sentence', { count: paused })] : []),
  ]
}

/** Of a limit that Studio divides between several Runtimes: what this one may use of it by itself. Nothing when it is the only one. */
export function shareSentences(texts: Texts, { what }: Pick<Budget, 'what'>, { share: ours, limit, isFull }: Pick<Part, 'share' | 'limit' | 'isFull'>): string[] {
  const { t, language } = texts
  if (ours === null || ours.runtimes < 2 || Number(limit) === 0) return []
  const isUsedUp = Number(ours.used) >= Number(ours.limit)
  return [
    t('budgets.share', { runtimes: String(ours.runtimes), share: amountIn(texts, what, ours.limit), percent: new Intl.NumberFormat(language, { maximumFractionDigits: 0 }).format((100 * Number(ours.limit)) / Number(limit)), used: amountIn(texts, what, ours.used) }),
    ...(ours.grows && isUsedUp ? [t('budgets.share.grows')] : isFull && isUsedUp ? [t('budgets.share.full')] : []),
  ]
}

/** What happens at its end, in a word or two for the table, with whom it tells: `one at a time`, `refuse, tell Administrator`. */
export function endIn(texts: Texts, { atEnd, tell }: Pick<Budget, 'atEnd' | 'tell'>): string {
  const { t, language } = texts
  const names = tell === null ? [] : [...tell.roles.map((role) => roleTitle(texts, role)), ...tell.people.map(visible)]
  const told = names.length === 0 ? null : t('budgets.at.tell', { who: new Intl.ListFormat(language).format(names) })
  if (atEnd === 'warn' && told !== null) return told
  return [t(`budgets.at.${atEnd}`), ...(told === null ? [] : [told])].join(', ')
}

// --- What a person writes ---------------------------------------------------------------------------------------------------------------------

export type ReadAmount = { ok: true; amount: string } | { ok: false; problem: 'missing' | 'unclear' | 'wrong' }

/** A limit as the person writes numbers. With three digits behind the sign it could be read in two ways, so there are four. */
export const writtenAmount = (language: Texts['language'], limit: string): string => decimalIn(language, /\.\d{3}$/.test(limit) ? `${limit}0` : limit)

/** `20`, `20,50`, `30 000`, and `0` for what is closed. A number that can be read in two ways is asked again, as in every form of the Console. */
export function readAmount(what: What, text: string, { mayClose = false }: { mayClose?: boolean } = {}): ReadAmount {
  const written = text.replace(/\s/g, '')
  if (written === '') return { ok: false, problem: 'missing' }
  if (/^0(?:[.,]0{1,6})?$/.test(written)) return mayClose ? { ok: true, amount: '0' } : { ok: false, problem: 'wrong' }
  if (what !== 'money') {
    const digits = /^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.test(written) ? written.replace(/[.,]/g, '') : written
    return /^[1-9]\d{0,11}$/.test(digits) && (what === 'tokens' || Number(digits) <= 1_000_000_000) ? { ok: true, amount: digits } : { ok: false, problem: 'wrong' }
  }
  if (isUnclear(written)) return { ok: false, problem: 'unclear' }
  const amount = decimalOf(written)
  return /^(?:0|[1-9]\d{0,5})(?:\.\d{1,6})?$/.test(amount) && Number(amount) > 0 ? { ok: true, amount } : { ok: false, problem: 'wrong' }
}
