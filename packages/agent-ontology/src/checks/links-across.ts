/**
 * A link that leads to a thing, whose parts lie in several sources (ONE-2, #2442): the keys of both sides are made the same by the rules that the map says, and have to meet.
 *
 * The keys are compared in memory, each source is asked over its own connection, and nothing that is said here names one.
 */
import type { KeyReading } from '@nexgile/agent-spec/schema'
import { findKeyRules, type KeyEnd, type SideCount } from '../across/meet.ts'
import type { SideRule } from '../across/rule.ts'
import { sayMeeting, WHY_NOT_HEARD } from '../across/say.ts'
import type { EntryContent } from '../entry/entry.ts'
import { heard } from '../across/heard.ts'
import { ROWS } from '../from-sql/limits.ts'
import { ASKED_AT_ONCE, movesAt, type CommonKeyPlace, type CommonKeyQuestions } from './common-keys.ts'
import { failed, notRun, passed, type Checked, type Finding } from './look.ts'
import { HOLDS, type LinkLook } from './links.ts'
import { count, percent } from './say.ts'

/** Where one side of it lies now, or why nobody can look at it. */
export type PlaceNow = { ok: true; end: KeyEnd; ask: CommonKeyQuestions; /** The same place in the names of the map. */ place: CommonKeyPlace; /** What the map calls the source. */ at?: string } | { ok: false; why: Checked }

/** A rule as a file says it, with the place of a field where the file has its name. */
export function ruleAt(fields: readonly string[], { capitals, strip, strip_end, after, before, only, zeros, values, join, by_field }: KeyReading): SideRule {
  const own = Object.entries(by_field ?? {}).map(([name, rule]) => [String(fields.indexOf(name)), rule] as const)
  return { capitals, strip, strip_end, after, before, only, zeros, values, join, ...(own.length === 0 ? {} : { by_field: Object.fromEntries(own) }) }
}

const keysOf = (n: number, { source }: SideCount): string => `${count(n, 'key')} of ${source}`

function partnerFinding(part: string, side: SideCount, other: SideCount): Finding[] {
  const { looked, none } = side
  // of a source that was looked at in part, a key without a partner can have one in the rest
  return none === 0 || other.partOf !== undefined ? [] : [{ code: 'no_partner', fields: [part], count: none, of: looked, text: `${none.toLocaleString('en-US')} of ${keysOf(looked, side)} (${percent(none, looked)}) ${none === 1 ? 'finds' : 'find'} no partner in ${other.source}.` }]
}
/**
 * A link across two sources. The side that can have several holds the reference, and nearly each value there has to be a key on the other one: a parcel without a plant is wrong, and a plant without
 * a parcel is not.
 */
export async function checkLinkAcross({ many }: EntryContent, from: PlaceNow, to: PlaceNow): Promise<LinkLook> {
  const unknown = (...results: Checked[]): LinkLook => ({ results, numbers: { rows: null, found: 0, several: 0 } })
  const bothUnknown = (note: string): LinkLook => unknown(notRun('partner', note), notRun('how many', note))
  for (const place of [from, to]) if (!place.ok) return unknown({ ...place.why, name: 'partner' })
  if (!from.ok || !to.ok) return unknown()
  const [holds, means] = many === 'to' ? [to.end, from.end] : [from.end, to.end]
  const [meeting] = await findKeyRules(means, [holds])
  const { proof } = meeting!
  if (!proof) return bothUnknown(sayMeeting(meeting!, { lead: means.source, other: holds.source }).join(' '))
  const { lead: meant, other: own } = proof
  if (meant.partOf !== undefined) return bothUnknown(`${meant.source} is very large, and only a part of it was looked at. So nobody knows which values find nothing there.`)
  const old = await oldNumbers(many === 'to' ? from : to, many === 'to' ? to : from)
  if ('why' in old) return bothUnknown(old.why)
  const found = own.one + own.several - old.length
  const missing = [
    ...partnerFinding(own.source, own, meant),
    ...(old.length === 0 ? [] : [{ code: 'old_number' as const, fields: [own.source], count: old.length, of: own.looked, text: `${keysOf(old.length, own)} ${old.length === 1 ? 'is the old number of a row' : 'are old numbers of rows'} in ${meant.source} that got a new one. Nothing is found under an old number.` }]),
  ]
  const findings: Finding[] = [
    ...(own.several > 0 ? [{ code: 'several_partners' as const, fields: [own.source], count: own.several, of: own.looked, text: `${keysOf(own.several, own)} ${own.several === 1 ? 'finds' : 'find'} more than one row in ${meant.source}.` }] : []),
    ...(many === 'none' && meant.several > 0 ? [{ code: 'several_from' as const, fields: [meant.source], count: meant.several, of: meant.looked, text: `${keysOf(meant.several, meant)} ${meant.several === 1 ? 'is' : 'are'} meant by more than one row of ${own.source}.` }] : []),
  ]
  const more = own.partOf === undefined ? undefined : `Only ${count(own.rows, 'row')} of ${own.source} were looked at.`
  return {
    results: [
      found >= HOLDS * own.looked ? passed('partner', missing, more) : failed('partner', missing, more),
      findings.length > 0 && many !== 'both' ? failed('how many', findings, 'This entry says that there is only one.') : passed('how many', findings),
    ],
    numbers: { rows: own.looked, found, several: own.several },
    holds: many === 'to' ? 'to' : 'from',
  }
}

/** The numbers that the other side has still for rows that got a new one. Their rows are there, and count under the new number. */
async function oldNumbers(means: PlaceNow & { ok: true }, holds: PlaceNow & { ok: true }): Promise<string[] | { why: string }> {
  const { moved } = means.place
  if (!moved) return []
  const found = await movesAt(means.ask, { ...means.place, moved }, Math.max(1, Math.min(ROWS, (means.ask.most ?? Number.POSITIVE_INFINITY) - 1)))
  if (!found.ok) return { why: WHY_NOT_HEARD[found.why] }
  const old = [...new Set(found.moves.flatMap(({ from }) => from ?? []))]
  const there: string[] = []
  for (let at = 0; at < old.length; at += ASKED_AT_ONCE) {
    const answer = await heard(holds.ask.have(holds.place, old.slice(at, at + ASKED_AT_ONCE)))
    if (!answer.ok) return { why: WHY_NOT_HEARD[answer.why] }
    there.push(...answer.value)
  }
  return there
}
