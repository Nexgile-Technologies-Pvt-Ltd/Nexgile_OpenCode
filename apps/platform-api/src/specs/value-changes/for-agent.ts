/**
 * SOU-3: an agent that suggests another value for one sentence hears at once where else the old one stands (`suggest_spec_change`), so that
 * the same answer brings the new one to every place that means the same. What counts as the same value and where it is looked for is what
 * the panel of the page uses (`find.ts`): the panel and the agent speak of the same places.
 *
 * It reads as the person for whom the agent works: a page that they may not open is neither named nor counted.
 */
import type { OrgTx } from '@nexgile/db'
import { swappedValues } from '@nexgile/spec-model/value-places'
import { valueKey, valuesIn, type WrittenValue } from '@nexgile/spec-model/written-values'
import { testsActionsOn } from '../../testing/authz.ts'
import { findPlaces } from './find.ts'
import { placeName } from './kind.ts'
import { isExample, type FoundPlace } from './store.ts'

const VALUES = 3
const PAGES = 20
const OTHERS = 10
const EXAMPLES = 15
const PENDING = 500
const AROUND = 120

export interface SuggestedText {
  documentId: string
  before: string
  after: string
}
interface Asked extends SuggestedText {
  projectId: string
  userId: string
  testsOn: boolean
}

/** A number that is worth looking for: with a unit or a thing that is counted, or of two digits at least. */
const isTelling = (v: WrittenValue): boolean => v.unit !== '' || v.counted.length > 0 || v.written.replace(/\D/g, '').length >= 2
const letters = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, '')
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`

/** The sentence, cut around the value, in one line. */
function sentenceOf({ sentence, at, written }: FoundPlace): string {
  const [from, to] = [Math.max(0, at - AROUND), Math.min(sentence.length, at + written.length + AROUND)]
  const piece = sentence.slice(from, to).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '').replace(/\s+/g, ' ').trim()
  return `"${from > 0 ? '…' : ''}${piece}${to < sentence.length ? '…' : ''}"`
}

/** Sentences that wait with the new value already, such as the one that was suggested this moment. */
async function suggestedAlready(tx: OrgTx, projectId: string, own: SuggestedText): Promise<SuggestedText[]> {
  const rows = await tx.named('specs.value_changes.suggested')<SuggestedText>`
    select document_id as "documentId", before_text as before, after_text as after from spec_suggestions
    where org_id = ${tx.orgId} and project_id = ${projectId} and status = 'pending' and kind = 'replace' order by created_at desc, id desc limit ${PENDING}`
  return [own, ...rows]
}

/** What the agent is told beside its suggestion; '' when it changed no value, or the old one stands nowhere else. */
export async function otherPlacesNote(tx: OrgTx, asked: Asked): Promise<string> {
  const swaps = swappedValues(asked.before, asked.after).filter((s): s is { was: WrittenValue; now: WrittenValue } => s.now !== null && isTelling(s.was)).slice(0, VALUES)
  if (swaps.length === 0) return ''
  const suggested = await suggestedAlready(tx, asked.projectId, asked)
  const readsTests = asked.testsOn && ((await testsActionsOn(tx, asked.userId, asked.projectId))?.has('tests.read') ?? false)
  const notes: string[] = []
  for (const { was, now } of swaps) {
    const waiting = suggested.filter((s) => valuesIn(s.after).some((v) => valueKey(v) === valueKey(now))).map((s) => ({ documentId: s.documentId, before: letters(s.before) }))
    const isSuggested = (p: FoundPlace) => {
      const sentence = letters(p.sentence)
      return waiting.some((s) => s.documentId === p.documentId && s.before !== '' && (s.before.includes(sentence) || (sentence.includes(s.before) && s.before.includes(letters(p.written)))))
    }
    const facts = { kind: 'value', was, now } as const
    /** Its sentence waits with other words already. */
    const isRewritten = (p: FoundPlace) => p.foundOn === 'page' && suggested.some((s) => s.documentId === p.documentId && letters(s.before) !== '' && letters(p.sentence).includes(letters(s.before)) && !letters(s.after).includes(letters(p.written)))
    const { places } = await findPlaces(tx, asked.projectId, facts, { documentId: asked.documentId })
    // lines of code are for a work item, which the panel proposes to a person
    const open = places.filter((p) => p.stays === null && p.foundOn !== 'comment' && p.foundOn !== 'code' && (readsTests || (p.foundOn !== 'test' && p.foundOn !== 'data')))
    const old = open.filter((p) => !isExample(p, facts))
    const pages = old.filter((p) => p.foundOn === 'page' && p.field !== 'code' && !isSuggested(p))
    const others = old.filter((p) => p.foundOn !== 'page' || p.field === 'code')
    const examples = open.filter((p) => isExample(p, facts) && !isRewritten(p))
    if (pages.length + others.length + examples.length === 0) continue
    const line = (p: FoundPlace) => `- ${p.foundOn === 'page' ? `document ${p.documentId}, ` : ''}${placeName(p)}: ${sentenceOf(p)}`
    const list = (all: readonly FoundPlace[], max: number) => [...all.slice(0, max).map(line), ...(all.length > max ? [`- and ${all.length - max} more`] : [])]
    notes.push(
      [
        pages.length + others.length > 0
          ? `You changed ${was.written} to ${now.written}, and ${many(pages.length + others.length, 'other place still has', 'other places still have')} the old value. The same number can be another thing: read each sentence.`
          : `You changed ${was.written} to ${now.written}.`,
        ...(pages.length > 0 ? ['Where it means the same, suggest the new value there too, in this answer; say which ones you left, and why:', ...list(pages, PAGES)] : []),
        ...(others.length > 0 ? ['This tool cannot change these; name in your answer the ones that mean the same:', ...list(others, OTHERS)] : []),
        ...(examples.length > 0 ? [`${many(examples.length, 'sentence has', 'sentences have')} a value between the two. One that is an example of this limit may say something wrong now: then give it an example that is right again, or name it in your answer. Leave the others as they are:`, ...list(examples, EXAMPLES)] : []),
      ].join('\n'),
    )
  }
  return notes.join('\n\n')
}
