/**
 * What the model reads as `[person 1 kfzqt]`, whoever decides reads as it was written (SAF-3): nobody can say yes to a letter without the
 * name on it. Only on the page of the approval or the question, only for the people who decide there, and only the kinds that the area shows
 * to people (`shownToPeople`). The rows, the record, the lists and the emails keep the signs.
 */
import { type KindForPeople, KINDS_FOR_PEOPLE, signsIn } from '@nexgile/agent-runtime/content-checks'
import { CONTENT_KINDS, type ContentKind, isOpened } from '@nexgile/agent-runtime/contracts'
import { CannotDecrypt } from '@nexgile/agent-runtime/record'
import { getApproval, listDecisions, type PersonInArea } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Runtime } from '../runtime.ts'
import { mayDecideNow } from './sight.ts'

/** The kinds of which this answer holds true values that the model read as signs. */
export const TrueValues = z.array(z.enum(KINDS_FOR_PEOPLE))

/** An area says one thing about all that a step has decrypted, also about what agents may read of it. */
const asSaid = (kind: ContentKind): ContentKind => (isOpened(kind) ? 'opened' : kind)

/** The case of an approval, for a person who decides about it or did: they read its true values. Null for everybody else. */
export async function caseForDecider(runtime: Runtime, area: string, approvalId: string, person: PersonInArea): Promise<string | null> {
  return await runtime.store.inArea(area, async (tx) => {
    const row = await getApproval(tx, approvalId)
    return row && (mayDecideNow(row, person).may || (await listDecisions(tx, approvalId)).some((one) => one.person === person.id)) ? row.caseId : null
  }, 'inbox.true_values')
}

/** Whether a sign stands in one of its texts. Without one, nobody has to be asked who may read what is behind it. */
export function holdsSigns(view: unknown): boolean {
  let holds = false
  inTexts(view, (text) => {
    holds ||= signsIn(text).length > 0
    return text
  })
  return holds
}

/** One sign in it in whose place a person who decides reads the true value on the page. Null: there is none, and the page says nothing more than this. */
export function hiddenSign(runtime: Pick<Runtime, 'areaSettings'>, area: string, view: unknown): string | null {
  const kinds: readonly string[] = runtime.areaSettings.of(area, 'content').shownToPeople
  let hidden: string | null = null
  inTexts(view, (text) => {
    hidden ??= signsIn(text).find(({ kind }) => kinds.includes(asSaid(kind)))?.sign ?? null
    return text
  })
  return hidden
}

/** `view` with the true values in the place of the signs, for a person who decides. `change`: does the same with one text. */
export async function withTrueValues<T>(runtime: Runtime, { area, caseId }: { area: string; caseId: string }, view: T): Promise<{ view: T; trueValues: KindForPeople[]; change(text: string): string }> {
  const asItIs = { view, trueValues: [], change: (text: string) => text }
  const kinds: readonly string[] = runtime.areaSettings.of(area, 'content').shownToPeople
  const signs = new Map<string, string>()
  inTexts(view, (text) => {
    for (const { sign, kind } of signsIn(text)) if (kinds.includes(asSaid(kind))) signs.set(sign, sign)
    return text
  })
  if (signs.size === 0) return asItIs
  try {
    const { value } = await runtime.content.reveal({ areaId: area, caseId, value: [...signs.keys()], kinds: CONTENT_KINDS })
    for (const [i, sign] of [...signs.keys()].entries()) signs.set(sign, String(value[i]))
  } catch (err) {
    // the key is not in the settings any more: the page works with the signs
    if (err instanceof CannotDecrypt) return asItIs
    throw err
  }
  const shown = new Set<string>()
  const change = (text: string): string => {
    let [out, from] = ['', 0]
    for (const { start, end, sign, kind } of signsIn(text)) {
      const real = signs.get(sign) ?? sign
      if (real !== sign) shown.add(asSaid(kind))
      out += text.slice(from, start) + (real === sign ? text.slice(start, end) : real)
      from = end
    }
    return out + text.slice(from)
  }
  return { view: inTexts(view, change) as T, trueValues: KINDS_FOR_PEOPLE.filter((kind) => shown.has(kind)), change }
}

/** The same with other texts, also those that are the name of a field. A time stays one. */
function inTexts(node: unknown, change: (text: string) => string): unknown {
  if (typeof node === 'string') return change(node)
  if (Array.isArray(node)) return node.map((item) => inTexts(item, change))
  if (typeof node !== 'object' || node === null || node instanceof Date) return node
  return Object.fromEntries(Object.entries(node).map(([key, item]) => [change(key), inTexts(item, change)]))
}
