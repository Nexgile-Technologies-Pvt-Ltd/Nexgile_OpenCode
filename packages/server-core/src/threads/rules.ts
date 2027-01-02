/**
 * CTL-6: what the named sets of rules (docs/cloud/rule-sets.md) say for the threads of a workspace: how many work at the same time, and how many start in a day.
 *
 * Which sets hold for a thread follows from what it comes from: the people behind it, the scheduled task, the automation or the door that began it. Its record
 * keeps that from its start, so everything that goes on with the thread later is held by the same sets, and by those of whoever writes to it then.
 */
import { getManagedSettings, isModelAllowed } from '@nexgile/shared/managed-settings'
import { matchesGlob } from '@nexgile/shared/managed-settings/match'
import { forWorkFrom, hostAllowedByRules, rulesInForce, rulesOfWork, saidBy, type RulesInForce } from '@nexgile/shared/rule-sets/in-force'
import { noteRefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import type { ThreadHeldBack, ThreadRecord, ThreadReport } from '@nexgile/shared/threads'

/** How many sources a record keeps. */
const FROM_KEPT = 200

/** Each source once, as a record keeps them; undefined when there is none. */
export const fromField = (from: Iterable<string>): string[] | undefined => {
  const once = [...new Set(from)].slice(0, FROM_KEPT)
  return once.length ? once : undefined
}

/** What a thread comes from, as far as its record says it. */
export function threadFrom({ from = [], scheduled, outside }: Pick<ThreadRecord, 'from' | 'scheduled' | 'outside'>): string[] {
  return [...new Set([
    ...from,
    ...(scheduled ? [`task:${scheduled.taskId}`, ...(scheduled.start ? ['door:address'] : [])] : []),
    ...(outside ? [`door:${outside.door}`, `person:${outside.person.id}`] : []),
  ])]
}

/** Why work from there may not have one more thread beside the `working` ones; undefined when it may. */
export function heldBackBy(from: readonly string[], working: () => number): ThreadHeldBack | undefined {
  const held = rulesOfWork(from)
  const atOnce = held?.rules.threadsAtOnce
  return atOnce === undefined || working() < atOnce ? undefined : { atOnce, sets: [...held?.saidBy.threadsAtOnce ?? []] }
}

/** Whether work from there may use this model now. */
export const mayUseModel = (from: readonly string[], model: string): boolean => forWorkFrom(from, () => isModelAllowed(getManagedSettings(), model))

const threads = (count: number) => `${count} ${count === 1 ? 'thread' : 'threads'}`
const named = (sets: readonly string[]) => (sets.length === 0 ? '' : ` (set${sets.length > 1 ? 's' : ''} of rules: ${sets.join(', ')})`)

/** What a thread that is held back, or stopped for it, says of it: a sentence without its end. */
export const heldBackText = ({ atOnce, sets }: Pick<ThreadHeldBack, 'atOnce' | 'sets'>): string =>
  `${atOnce === 0 ? 'no thread may work in this workspace now' : `at most ${threads(atOnce)} may work in this workspace at the same time`}${named(sets)}`

/** What a person hears who writes to a thread that is held back. */
export const heldBackRefusal = (held: Pick<ThreadHeldBack, 'atOnce' | 'sets'>): string =>
  `This thread cannot go on now: ${heldBackText(held)}. ${held.atOnce === 0 ? 'Ask whoever looks after the rules.' : 'Send this again when another thread has stopped or finished.'}`

/** Why a pull request of work from there, for which somebody wants it now, does not merge by itself; undefined when it may. */
export function mayNotMergeItself(from: readonly string[]): string | undefined {
  const held = rulesOfWork(from)
  if (held?.rules.mergeWhenReady !== false) return undefined
  noteRefusedWork({ by: 'rules', what: 'mergeWhenReady', from })
  return `The rules do not let this pull request merge by itself when it is ready${saidBy(held, 'mergeWhenReady')}. A person merges it.`
}

/** The rule for how many threads a workspace starts in a day; null where no set says one. */
export function threadsADay(from: readonly string[]): { most: number; refusal: string } | null {
  const held: RulesInForce | null = rulesOfWork(from)
  const most = held?.rules.threadsADay
  if (most === undefined) return null
  return {
    most,
    refusal: most === 0
      ? `No thread may start in this workspace${saidBy(held, 'threadsADay')}.`
      : `This workspace started ${threads(most)} today, and may not start more until tomorrow${saidBy(held, 'threadsADay')}.`,
  }
}

/** The name of a variable, as keys have it: at least two words of capital letters. */
const KEY_NAME = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g
const ADDRESS = /\bhttps?:\/\/[^\s"'`<>()[\]]+/gi
/** How many names one answer holds. */
const NAMED = 5

/**
 * What a thread hears once when its report says that it waits for a key or an address which the rules of its chat would not let through, and names no rule.
 * A cheap model wrote "SIGNING_KEY is empty, please make it available", and the person would have entered a key that was there. Whether somebody entered it
 * is not said: not everybody in the organisation may know which secrets there are.
 */
export function ruledOutWish(sessionId: string, report: Pick<ThreadReport, 'outcome' | 'summary' | 'waitsOn' | 'question' | 'couldNotReach'>): string {
  if (report.outcome === 'finished') return ''
  const held = rulesInForce(sessionId)
  const text = [report.summary, report.waitsOn, report.question?.text, ...report.couldNotReach].filter(Boolean).join('\n')
  const missing = (kind: 'secrets' | 'network', names: readonly string[]): string[] => {
    const sets = held.saidBy[kind] ?? []
    return sets.length === 0 || sets.some((set) => text.includes(set)) ? [] : [...new Set(names)].slice(0, NAMED)
  }
  const { secrets } = held.rules
  const keys = missing('secrets', secrets ? (text.match(KEY_NAME) ?? []).filter((name) => !secrets.some((entry) => matchesGlob(entry, name))) : [])
  const hosts = missing('network', (text.match(ADDRESS) ?? []).flatMap((address) => {
    const url = URL.parse(address.replace(/[.,;:!?]+$/, ''))
    return url && !hostAllowedByRules(held.rules, url.hostname, Number(url.port) || (url.protocol === 'http:' ? 80 : 443)) ? [url.host] : []
  }))
  if (keys.length + hosts.length === 0) return ''
  const said = [
    ...(keys.length ? [`they do not let ${keys.join(', ')} through to this chat${saidBy(held, 'secrets')}, whether somebody entered it or not`] : []),
    ...(hosts.length ? [`they do not let it reach ${hosts.join(', ')}${saidBy(held, 'network')}`] : []),
  ].join(', and ')
  return ` But the person does not read there what is in the way. It is the rules that hold here: ${said}. If your task waits for that, call report_to_project once more with the same outcome, and say in waits_on and in the question which set of rules it is and that an owner or admin can change it in Settings > Rule sets. If it does not, end your turn now.`
}
