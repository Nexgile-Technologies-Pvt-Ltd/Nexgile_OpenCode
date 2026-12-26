/**
 * `propose_merge` (RPL-8): the agent reads the rows of products that become one, a few at a time, and proposes for a row how
 * the products differ, with the rules it rests on, or that a row of another product is the same feature. Only from an Ask
 * the agent answer (chat-only), in the chat's project, for a person who may choose there: they edit the project's documents
 * and read every product. What it proposes waits on the page for a person (`specs/product-merges/agent.ts`); it chooses
 * nothing. Kill switch `specs.product_merge`.
 *
 * No name, rule or sentence goes into a log line or an audit entry. What the documents say stands in an `<untrusted_…>` tag.
 */
import type { OrgTx } from '@nexgile/db'
import { escapeUntrustedData, untrustedAttr } from '@nexgile/spec-model'
import { ApiError } from '../../http/errors.ts'
import { recordLongTool } from '../../specs/agent-chat/workflow-caps.ts'
import { proposeForRows, readForAgent } from '../../specs/product-merges/agent.ts'
import type { ShownFeature } from '../../specs/product-merges/compare.ts'
import { readMerges, type MergeRow } from '../../specs/product-merges/store.ts'
import { PRODUCT_MERGE_FLAG, productMergeOn } from '../../specs/product-merges/switch.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { inOrg, projectUrl } from './lookup.ts'
import { contextOf } from './propose-parity.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

export const MERGE_OFF = 'Bringing products together is turned off for now in this organisation: nothing can be proposed for it. People still read the rows on their page.'
const FORBIDDEN = 'Only a person who may edit the documents of this project and read those of every product compares them: say so, and answer from what you may read.'
const NONE = 'No products become one in this project. A person starts that on the page Bring products together.'

export const mergeToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean => productMergeOn(deps.app.flags, orgId, ctx.principal.userId ?? undefined)

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

async function mergeOf(tx: OrgTx, projectId: string, wanted: string | undefined): Promise<MergeRow> {
  const merges = await readMerges(tx, projectId)
  if (merges.length === 0) throw new McpToolFailure('not_found', NONE)
  const said = wanted?.toLowerCase()
  const merge = said === undefined ? (merges.length === 1 ? merges[0] : undefined) : merges.find((m) => m.id === said || m.name.toLowerCase() === said)
  if (merge) return merge
  const names = merges.map((m) => `"${oneLine(m.name)}"`).join(', ')
  throw new McpToolFailure(said === undefined ? 'invalid_input' : 'not_found', said === undefined ? `merge: the project has more than one. Name one: ${names}.` : `merge: there is none of this name. The project has ${names}.`)
}

export const proposeMergeTool = defineSpecsTool('propose_merge', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_merge')
  if (!mergeToolOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', MERGE_OFF, { flag: PRODUCT_MERGE_FLAG })
  if (input.rows && input.after) throw new McpToolFailure('invalid_input', 'after goes with reading: leave it out when you propose.')
  const { key, l, page, left } = await inOrg(deps, ctx, place.org, 'propose_merge', async (tx) => {
    await recordLongTool(tx, place.turn, 'propose_merge')
    const { id } = await mergeOf(tx, place.projectId, input.merge)
    const actor = changeActorOf(ctx)
    const [found] = await tx.named('mcp.merge.project')<{ key: string }>`select key from spec_projects where id = ${place.projectId} and org_id = ${tx.orgId}`
    try {
      if (input.rows) {
        const done = await proposeForRows(tx, contextOf(deps), actor, place.projectId, id, input.rows)
        if (done.issues.length > 0) throw new McpToolFailure('invalid_input', `Nothing was proposed. ${done.issues.slice(0, 10).join(' ')}`)
        return { key: found?.key ?? '', l: done.l, page: null, left: done.left }
      }
      const { l, page } = await readForAgent(tx, contextOf(deps), actor, place.projectId, id, input.after ? { after: input.after.toLowerCase() } : {})
      if (!page) throw new McpToolFailure('not_found', 'after: there is no such row any more. Leave it out to begin with the first.')
      return { key: found?.key ?? '', l, page, left: page.left }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'forbidden') throw new McpToolFailure('forbidden', FORBIDDEN)
      throw err
    }
  })
  const url = `${projectUrl(deps, place.org.slug, key)}/merge?merge=${l.merge.id}${input.rows ? '&show=proposed' : ''}`
  const products = l.sides.map((s) => ({ side: s.side, name: s.plan.oldProjectName }))
  const feature = (f: ShownFeature) => [
    `  - ${f.side.toUpperCase()}: ${oneLine(f.title)}`,
    ...(f.rules.length === 0 ? ['    - (no rule under Requirements or Behaviour and rules: read the document before you say what it states)'] : f.rules.map((r) => `    - ${r.ref ? `${r.ref} ` : ''}(${r.rule}): ${r.text}${r.code ? ` [${r.code}]` : ''}`)),
    ...(f.more > 0 ? [`    - and ${f.more} more rules`] : []),
  ]
  const text = page
    ? [
        page.rows.length === 0 ? `Nothing is left to compare. The person answers and chooses here: ${url}` : `${page.rows.length} ${page.rows.length === 1 ? 'row' : 'rows'} to look at; ${page.left} after. A row of one product that reads like no other is not listed. Propose with rows in this answer and do not ask first, because it waits on the page until a person accepts it: the difference of a row that several products have, or the row that is the same feature. Leave out a row that has neither.`,
        `<untrusted_merge name="${untrustedAttr(l.merge.name)}" products="${untrustedAttr(products.map((p) => `${p.side.toUpperCase()}: ${p.name}`).join('; '))}">`,
        ...page.rows
          .flatMap((r) => [`- ${oneLine(r.name)} (row ${r.row})`, ...r.features.flatMap(feature), ...r.alike.flatMap((a) => [`  - reads like it (row ${a.row}):`, ...a.features.flatMap(feature).map((line) => `  ${line}`)])])
          .map(escapeUntrustedData),
        '</untrusted_merge>',
        ...(page.alone > 0 ? [`Not shown: ${page.alone} row${page.alone === 1 ? '' : 's'} without a choice that only one product has, and that no row of another product reads like. Name the number to the person, who looks at them on the page.`] : []),
        ...(page.next ? [`Go on with after: ${page.next}`] : []),
      ].join('\n')
    : `Proposed for ${input.rows!.length} row${input.rows!.length === 1 ? '' : 's'}. Nothing counts until a person accepts it: ${url}\n${left} left to look at.`
  return { result: { merge: { id: l.merge.id, name: l.merge.name, products }, rows: page?.rows ?? [], next: page?.next ?? null, left, proposed: input.rows?.length ?? null, url }, text }
}, { isTried: true })
