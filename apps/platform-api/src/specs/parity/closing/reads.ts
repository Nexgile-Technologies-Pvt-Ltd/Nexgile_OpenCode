/**
 * RPL-9: the answer of closing an old system: its list as this person may see it. The passages of the old project's
 * documents are only for who reads them; names, proofs and dates are the plan's, for everybody who reads its project.
 */
import type { OrgTx } from '@nexgile/db'
import { CLOSING_LIMITS, type Closing, type ClosingDate, type ClosingPerson, type ClosingPoint, type ClosingSource } from '@nexgile/platform-client'
import { ApiError } from '../../../http/errors.ts'
import { peopleOf, peopleReader, viewerOf } from '../reads.ts'
import { isPersonal } from '../service.ts'
import { readPlan } from '../sync.ts'
import { dayOf, doneOf, mayCloseOld, mayKeepDates, projectToClose, unseenCheck } from './service.ts'
import * as store from './store.ts'

const NOBODY: ClosingPerson = { userId: null, name: null }

export async function closingJson(tx: OrgTx, actor: { userId: string }, projectId: string, planId: string, env: { enabled: boolean; now: number }): Promise<Closing> {
  const plan = await readPlan(tx, projectId, planId)
  if (!plan) throw new ApiError('not_found')
  const viewer = await viewerOf(tx, plan, actor, env.enabled)
  const closing = await store.readClosing(tx, plan.id)
  const answer: Closing = {
    enabled: env.enabled,
    mayEdit: viewer.edit,
    // also while the switch is off, so that a system closed by mistake can be opened again
    mayClose: (await viewerOf(tx, plan, actor, true)).admin && (await mayCloseOld(tx, actor, plan)),
    mayKeepDates: env.enabled && (await mayKeepDates(tx, actor, projectId)),
    old: { name: plan.oldProjectName, readOnly: (closing?.closedAt ? closing.readOnlyProjectId : ((await projectToClose(tx, plan))?.id ?? null)) !== null },
    list: null,
  }
  if (!closing) return answer

  const points = await store.readPoints(tx, closing.id)
  const dates = await store.readDates(tx, closing.id)
  const checks = await store.readChecks(tx, dates.map((d) => d.id), CLOSING_LIMITS.checksShown)
  const { done, files } = await doneOf(tx, points)
  const items = await store.itemViews(tx, points.flatMap((p) => p.itemId ?? []))
  const proposed = closing.proposal?.points ?? []
  const documents = await store.sourceDocuments(tx, [...points, ...proposed].flatMap((p) => p.sources.map((s) => s.documentId)), [projectId, ...(viewer.old && plan.oldProjectId ? [plan.oldProjectId] : [])])
  const names = await peopleOf(tx, [closing.closedBy, ...points.flatMap((p) => [p.ownerId, p.proofBy, p.secondBy]), ...checks.flatMap((c) => [c.doneBy, c.secondBy])])
  const person = (id: string | null): ClosingPerson => {
    const found = names(id)
    return found ? { userId: found.id, name: found.name } : NOBODY
  }
  const when = (by: string | null, at: Date) => ({ by: person(by), at: at.toISOString() })
  const sources = (list: readonly { documentId: string; quote: string }[]): ClosingSource[] =>
    list.flatMap(({ documentId, quote }) => {
      const found = documents.get(documentId.toLowerCase())
      if (!found) return []
      const { projectId: _p, ...document } = found
      return [{ ...document, quote }]
    })
  const alone = await isPersonal(tx)
  const today = dayOf(env.now)
  if (!alone && viewer.edit && !viewer.readOnly) {
    const people = await peopleReader(tx)(projectId)
    if (![...people.values()].some((p) => p.id !== actor.userId && p.actions.has('document.edit'))) answer.onlyYou = true
  }

  const point = (p: store.PointRow): ClosingPoint => ({
    id: p.id,
    version: p.version,
    kind: p.kind,
    madeBy: p.madeBy,
    name: p.name,
    note: p.note,
    unknown: p.unknown,
    details: p.details,
    sources: sources(p.sources),
    owner: p.ownerId ? person(p.ownerId) : null,
    item: (p.itemId && items.get(p.itemId)) || null,
    proof: p.proofKind ? { kind: p.proofKind, text: p.proof!, file: files.get(p.id)?.[0] ?? null, ...when(p.proofBy, p.proofAt!) } : null,
    second: p.secondAt ? when(p.secondBy, p.secondAt) : null,
    done: done(p),
  })
  const date = ({ madeBy: _m, toldOn: _t, ...d }: store.DateRow): ClosingDate => {
    const mine = checks.filter((c) => c.dateId === d.id)
    return {
      ...d,
      due: d.doneOn === null && d.dueOn <= today,
      waitsForSecond: !alone && unseenCheck({ ...d, madeBy: _m, toldOn: _t }, mine) !== null,
      checks: mine.map((c) => ({ id: c.id, dueOn: c.dueOn, worked: c.worked, note: c.note, ...when(c.doneBy, c.doneAt), second: c.secondAt ? when(c.secondBy, c.secondAt) : null })),
    }
  }
  answer.list = {
    id: closing.id,
    version: closing.version,
    points: points.map(point),
    dates: dates.map(date),
    proposal: closing.proposal && { ...closing.proposal, points: proposed.map((p) => ({ ...p, sources: sources(p.sources) })) },
    closed: closing.closedAt && { on: closing.switchedOffOn!, reason: closing.openReason, ...when(closing.closedBy, closing.closedAt) },
  }
  return answer
}
