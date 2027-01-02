/**
 * ACR-6 (#2461): where an answer comes from, and which rows found no partner in another source, in the names that people know (docs/cloud/questions-over-several-sources.md). What is counted comes
 * out of `@nexgile/data-across`; here stands what becomes of it. Of too many without a partner there is no number, and the sentence says what can be asked in its place.
 */
import type { PartnersFound } from '@nexgile/data-across/run'
import { type AnswerFrom, type AnswerInstead, type AnswerMissing, type AnswerNotCounted, MISSING_LIMITS, missingText, notCountedText, shareInWords, shareOf } from '@nexgile/shared/databases/missing'
import type { PartRecord } from './asked.ts'

export interface Missing {
  missing: AnswerMissing[]
  notCounted: AnswerNotCounted[]
}
type Names = Pick<AnswerMissing, 'of' | 'in' | 'partner' | 'partnerIn'>
const cut = (text: string): string => text.slice(0, MISSING_LIMITS.nameChars)

/** Each of them once: a question about several sums looks for the same partners in each. The one that says the most stays. */
export function missingOf(found: readonly PartnersFound[], nameOf: (connection: string) => string): Missing {
  const [missing, notCounted] = [new Map<string, AnswerMissing>(), new Map<string, AnswerNotCounted>()]
  for (const one of found) {
    const names: Names = { of: cut(one.of.title), in: cut(nameOf(one.of.connection)), partner: cut(one.partner.title), partnerIn: cut(nameOf(one.partner.connection)) }
    const key = JSON.stringify([one.of.connection, one.of.object, one.partner.connection, one.partner.object])
    if (one.notCounted !== undefined) { notCounted.set(key, { ...names, why: one.notCounted }); continue }
    const before = missing.get(key)
    if (one.level === 'none' || (before && RANK[before.level] * 1_000 + shareOf(before) >= RANK[one.level] * 1_000 + one.share)) continue
    missing.set(key, { ...names, kind: one.kind, rows: one.rows, without: one.without, keys: one.keys, level: one.level })
  }
  return {
    missing: [...missing.values()].sort((a, b) => RANK[b.level] - RANK[a.level] || shareOf(b) - shareOf(a)).slice(0, MISSING_LIMITS.missing),
    // one sum could count it and another one not
    notCounted: [...notCounted].flatMap(([key, one]) => (missing.has(key) ? [] : [one])).slice(0, MISSING_LIMITS.missing),
  }
}
const RANK: Readonly<Record<AnswerMissing['level'], number>> = { below: 0, beside: 1, no_number: 2 }

/** As notes, for whoever reads the answer as a text. */
export const sayMissing = ({ missing, notCounted }: Missing): string[] => [...missing.map(missingText), ...notCountedText(notCounted)]

/** Why there is no number, and the nearest thing that has one. Null: there is one. */
export function noNumber({ missing }: Missing, found: readonly PartnersFound[]): { message: string; instead: AnswerInstead } | null {
  const [one] = missing.filter(({ level }) => level === 'no_number')
  if (!one) return null
  const border = Math.min(...found.flatMap((each) => (each.notCounted === undefined && each.level === 'no_number' ? [each.missing.no_number] : [])))
  const without = one.without === one.rows ? 'None' : `Only ${(one.rows - one.without).toLocaleString('en-US')}`
  // two systems know the same customer, and both call it that
  const [own, other] = one.of === one.partner ? [`"${one.of}" in "${one.in}"`, `"${one.partner}" in "${one.partnerIn}"`] : [`"${one.of}"`, `"${one.partner}"`]
  const message = [
    `${without} of ${one.rows.toLocaleString('en-US')} rows of "${one.of}" in "${one.in}" ${one.without === one.rows ? 'has' : 'have'} a "${one.partner}" in "${one.partnerIn}". ${shareInWords(one, 'en-US', border)} would be missing, which is more than the ${border}% that the company map allows, so there is no number: it would look right and be wrong.`,
    `What can be answered is the same about ${own} alone, without anything of ${other}, or which rows of ${own} have no ${other}. Whoever looks after the map can correct how the two are linked, or allow more.`,
  ].join(' ')
  return { message, instead: { missing: one, alone: [{ of: one.of, in: one.in }] } }
}
/** What the other sources hold of a question for which one source gave nothing. Each once, in the order in which they are asked. */
export function aloneOf(parts: ReadonlyArray<Pick<PartRecord, 'connectionId' | 'name' | 'title' | 'isExtra' | 'isFirstDay'>>, broken: string | undefined): AnswerInstead['alone'] {
  const all = parts.filter(({ connectionId, isExtra, isFirstDay, title }) => connectionId !== broken && !isExtra && !isFirstDay && title !== '').map(({ name, title }) => ({ of: cut(title), in: cut(name) }))
  return [...new Map(all.map((one) => [JSON.stringify(one), one])).values()].slice(0, MISSING_LIMITS.missing)
}

/** Each source with what it was asked about: once, also when several sums asked it. */
export function fromOf(records: readonly PartRecord[], now: string): AnswerFrom[] {
  const all = new Map<string, AnswerFrom>()
  for (const { connectionId, name, title, rows, at = now, isAddedUp, behind, isExtra, isFirstDay } of records) {
    if (isExtra || isFirstDay) continue
    const key = JSON.stringify([connectionId, title])
    const before = all.get(key)
    all.set(key, {
      source: cut(name), about: cut(title), rows: Math.max(rows ?? 0, before?.rows ?? 0), at: before && before.at > at ? before.at : at, ...(isAddedUp && (before?.isAddedUp ?? true) && { isAddedUp: true as const }),
      ...((behind ?? before?.behind) !== undefined && { behind: behind ?? before!.behind }),
    })
  }
  return [...all.values()].slice(0, MISSING_LIMITS.from)
}
