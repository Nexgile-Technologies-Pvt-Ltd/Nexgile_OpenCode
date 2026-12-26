/**
 * The acceptance criteria a work item meets (`propose_work_items`, `create_work_item`): named by id, checked against the
 * spec the item goes in, and written into the item's line of tasks.md (`_Requirements: 1.2_`) by the sync. Without them
 * the plan's check says that no task covers the spec's criteria, although its items were made from that spec.
 */
import type { OrgTx } from '@nexgile/db'
import { RequirementId } from '@nexgile/platform-client'
import { isNotNow } from '@nexgile/spec-model/scope'
import { notNowOfSpec } from '../../specs/scope/not-now.ts'
import { criteriaTextOf } from '../../testing/store.ts'
import { McpToolFailure } from '../errors.ts'

/**
 * The criteria of each item as the spec spells them, each once, `sign-in:2.3` as `2.3`. `where` names an item's argument
 * in a refusal (`items[2].criteria`). An id the spec does not have refuses the call, with the ids it has; so does an item
 * that is only for requirements the team left out for now (SCP-11), while the scope is on (`isScopeOn`).
 */
export async function itemCriteria(tx: OrgTx, spec: { id: string; slug: string } | null, items: ReadonlyArray<readonly string[] | undefined>, where: (n: number) => string, isScopeOn: boolean): Promise<string[][]> {
  const named = items.findIndex((ids) => ids !== undefined && ids.length > 0)
  if (named < 0) return items.map(() => [])
  if (!spec) throw new McpToolFailure('invalid_input', `${where(named)}: an item of the backlog has no spec whose criteria it could meet. Name the spec, or leave the criteria out.`)
  const known = [...((await criteriaTextOf(tx, [spec.id])).get(spec.id) ?? new Map<string, string>()).keys()]
  const own = `${spec.slug}:`
  const plain = items.map((ids) => [...new Set((ids ?? []).map((id) => (id.startsWith(own) ? id.slice(own.length) : id)))])
  const unknown = plain.flatMap((ids, n) => ids.filter((id) => !known.includes(id)).map((id) => `${id} (${where(n)})`))
  if (unknown.length > 0) {
    const listed = known.length === 0 ? 'it has no acceptance criteria yet' : `its criteria are ${known.slice(0, 200).join(', ')}${known.length > 200 ? ', …' : ''}`
    throw new McpToolFailure('invalid_input', `${unknown.slice(0, 20).join(', ')} ${unknown.length === 1 ? 'is not a criterion' : 'are not criteria'} of the spec ${spec.slug} (${listed}). Correct them and call again: nothing was made.`)
  }
  if (isScopeOn) {
    const { ids: notNow, slug } = await notNowOfSpec(tx, spec.id)
    const left = plain.flatMap((ids, n) => (isNotNow(notNow, ids, slug) ? [`${ids.join(', ')} (${where(n)})`] : []))
    if (left.length > 0) {
      throw new McpToolFailure('invalid_input', `The team left out for now what these criteria are about ("not now" on the Scope board): ${left.slice(0, 20).join('; ')}. Make no work item for them and tell the person, who can sort the requirement again there. Nothing was made.`, { reason: 'requirement_not_now' })
    }
  }
  return plain.map((ids) => ids.filter((id) => RequirementId.safeParse(id).success))
}
