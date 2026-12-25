/**
 * The acceptance criteria a work item meets (`propose_work_items`, `create_work_item`): named by id, checked against the
 * spec the item goes in, and written into the item's line of tasks.md (`_Requirements: 1.2_`) by the sync. Without them
 * the plan's check says that no task covers the spec's criteria, although its items were made from that spec.
 */
import type { OrgTx } from '@nexgile/db'
import { RequirementId } from '@nexgile/platform-client'
import { criteriaTextOf } from '../../testing/store.ts'
import { McpToolFailure } from '../errors.ts'

/**
 * The criteria of each item as the spec spells them, each once, `sign-in:2.3` as `2.3`. `where` names an item's argument
 * in a refusal (`items[2].criteria`). An id the spec does not have refuses the call, with the ids it has.
 */
export async function itemCriteria(tx: OrgTx, spec: { id: string; slug: string } | null, items: ReadonlyArray<readonly string[] | undefined>, where: (n: number) => string): Promise<string[][]> {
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
  return plain.map((ids) => ids.filter((id) => RequirementId.safeParse(id).success))
}
