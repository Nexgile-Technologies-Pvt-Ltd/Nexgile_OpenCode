/**
 * DFT-1: the differences of a document follow its text, in the transaction that writes its copy (`materializeInTx`, the
 * document's row locked): its passages keep their places as the sources of a requirement do, what they say and the value it
 * comes to follow the words, and when all sides come to one value the difference is gone. One that is gone opens again when
 * the text says something else again. Whatever cannot be told from the words is left to the next check of the agent.
 *
 * Apart from the service, so that the co-editing service can use it without the routes.
 */
import type { OrgTx } from '@nexgile/db'
import { followRememberedAnchors, sourceAnchorsOf, type RememberedAnchor, type SourceAnchor } from '@nexgile/spec-model'
import { differIn, followValue, passageNow, sidesAgree, wordsUnder } from '@nexgile/spec-model/differences'
import type { SpecsEventContext } from '../../specs/activity.ts'
import { UNDO_KEPT_MS } from '../../specs/decision-undos.ts'
import { AFTER_DECIDED_MS, askToMark, askToSettle, askToTell } from './queue.ts'
import type { Who } from './states.ts'
import { answerAgain, changed, endDifference, lastAnswerOf, openAgain } from './states.ts'
import { isShownOtherwise, lockRows, placesOf, type DifferenceRow, type PlaceRow } from './store.ts'
import { textSide } from './words.ts'

type Side = Pick<PlaceRow, 'kind' | 'says' | 'value' | 'goneAt'>

/**
 * Whether every side of a difference comes to one value; null: that cannot be told. A passage that somebody took out says nothing
 * any more; code that is nowhere to be found may only have another name, and code that nobody could read may say anything. `was`: the
 * sides before they changed, which say what the difference was about.
 */
export const agree = (places: readonly Side[], was: readonly Side[] = []): boolean | null =>
  places.some((p) => p.kind === 'code' && (p.goneAt !== null || p.says === null)) ? null : sidesAgree(places.filter((p) => p.goneAt === null), differIn(was))

/**
 * What became of a difference whose places changed from `before` to `after`: they agree now, they differ again, or neither. A
 * difference whose sides came to one value from the start (a check said they differ in another way) never ends by its values.
 */
export function outcome(difference: Pick<DifferenceRow, 'state' | 'endedWhy'>, before: readonly PlaceRow[], after: readonly PlaceRow[]): 'gone' | 'open' | null {
  const [was, is] = [agree(before), agree(after, before)]
  if (difference.state === 'gone') return difference.endedWhy === 'agree' && is === false && was !== false ? 'open' : null
  // a person said that these two are no difference
  if (difference.state === 'not_a_difference') return null
  return is === true && was !== true ? 'gone' : null
}

/** It ended with suggestions that somebody accepted, and whoever did can still undo that (LIV-5). */
const mayBeUndone = (d: DifferenceRow, at: Date): boolean => d.changesJobId !== null && d.suggestionIds.length > 0 && d.decidedAt !== null && d.endedAt !== null && at.getTime() - d.endedAt.getTime() < UNDO_KEPT_MS

type Passage = Pick<PlaceRow, 'kind' | 'anchor' | 'anchorText' | 'says' | 'value' | 'goneAt'>

/**
 * A passage after its document changed to `markdown`: where it is (`to`, of `followRememberedAnchors`), the words that are there
 * now and the value they come to. Whatever is not in it is as it was.
 */
export function passageAfter<P extends Passage>(p: P, to: RememberedAnchor, anchor: SourceAnchor | undefined, markdown: string, at: Date): P {
  const next: P = { ...p, anchor: to.anchor, anchorText: to.text, goneAt: to.gone ? (p.goneAt ?? at) : null }
  if (to.gone || !anchor || p.says === null) return next
  // other words in its place, or none like them: then the whole passage says it now
  const now = passageNow(wordsUnder(markdown, anchor), p.says) ?? anchor.whole ?? anchor.text
  const side = textSide(now, p.value === null ? null : followValue(p.says, now, p.value, p.kind))
  return side.says === null || side.says === p.says ? next : { ...next, ...side }
}

export interface ChangedDocument {
  documentId: string
  kind: string
  previous: string
  markdown: string
  revision: number
  actorUserId: string | null
  at: Date
}

export async function followDifferencesInTx(tx: OrgTx, events: SpecsEventContext, who: Who, doc: ChangedDocument): Promise<void> {
  const ids = await tx.named('drift.differences.of_document')<{ id: string }>`
    select distinct x.difference_id as id from drift_difference_places x where x.org_id = ${tx.orgId} and x.document_id = ${doc.documentId}`
  if (ids.length === 0) return
  const rows = await lockRows(tx, ids.map((r) => r.id))
  const places = await placesOf(tx, [...rows.keys()])
  const [before, after] = [sourceAnchorsOf(doc.previous, doc.kind), sourceAnchorsOf(doc.markdown, doc.kind)]
  const byId = new Map(after.map((a) => [a.id, a]))
  for (const difference of rows.values()) {
    const was = places.get(difference.id) ?? []
    const own = was.filter((p) => p.documentId === doc.documentId)
    const moved = followRememberedAnchors(own.map((p) => ({ anchor: p.anchor!, text: p.anchorText ?? '', gone: p.goneAt !== null })), before, after)
    const now = new Map<PlaceRow, PlaceRow>()
    let isNews = false
    own.forEach((p, i) => {
      const next = passageAfter(p, moved[i]!, byId.get(moved[i]!.anchor), doc.markdown, doc.at)
      if (next.says !== p.says) Object.assign(next, { since: doc.at, changedAt: doc.at, byUserId: doc.actorUserId, byName: null })
      const isSame = next.anchor === p.anchor && next.anchorText === p.anchorText && next.says === p.says && next.value === p.value && (next.goneAt === null) === (p.goneAt === null)
      if (isSame) return
      isNews ||= next.says !== p.says || (next.goneAt === null) !== (p.goneAt === null)
      now.set(p, next)
    })
    if (now.size === 0) continue
    for (const p of now.values()) {
      await tx.named('drift.differences.follow_text')`
        update drift_difference_places set anchor = ${p.anchor}, anchor_text = ${p.anchorText}, says = ${p.says}, value = ${p.value}, since = ${p.since}, by_user_id = ${p.byUserId}, by_name = ${p.byName}, changed_at = ${p.changedAt}, gone_at = ${p.goneAt}
        where org_id = ${tx.orgId} and difference_id = ${p.differenceId} and position = ${p.position}`
    }
    const became = outcome(difference, was, was.map((p) => now.get(p) ?? p))
    if (became === 'gone') await endDifference(tx, events, who, difference, { why: 'agree', documentId: doc.documentId, revision: doc.revision }, doc.at)
    else if (became === 'open' && mayBeUndone(difference, doc.at)) {
      // its suggestions wait again as soon as the undoing is stored, right after this text; if none does, it is open again (settle.ts)
      await answerAgain(tx, events, who, difference, { ...difference, answer: await lastAnswerOf(tx, difference) }, doc.at)
      await askToSettle(tx, difference.id, `undone:${difference.version + 1}`, doc.at.getTime() + AFTER_DECIDED_MS)
    } else if (became === 'open') {
      await openAgain(tx, events, who, difference, 'text', doc.at)
      await askToTell(tx, difference.projectId, `text:${difference.id}:${difference.version + 1}`, doc.at.getTime())
    } else if (isNews) await tx.named('drift.differences.touch')`update drift_differences set ${changed(tx, doc.at)} where org_id = ${tx.orgId} and id = ${difference.id}`
    if (became === null && !difference.beforeMerge && [...now].some(([p, next]) => isShownOtherwise(p, next))) await askToMark(tx, difference.id, { by: doc.actorUserId })
  }
}
