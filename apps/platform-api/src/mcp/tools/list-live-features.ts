/**
 * `list_live_features` (RPL-7): what somebody in one country, at one customer or at one site can do today, from the places of a
 * project (specs/places): each feature with its state there and the rules of the system that counts for it, a page at a time.
 * Without a place: the places, with how much is live in each.
 *
 * - Every client with `specs:read` has it, with `document.read` on the project. Somebody without a role of their own on it
 *   gets the places by number, never by name, as on the page.
 * - It goes on reading while the kill switch `specs.places` is off.
 * - Variants (SCP-10): a place called as one of them gets the rules that hold for it; else a rule comes with its marks. The
 *   rules of an old project go by the variants of that one.
 * - No name of a place or a feature, and no rule, goes into a log line or an audit entry.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { featuresInPlace, placeNamed, placesForAgent, type AgentFeature, type AgentPlace, type AgentRules } from '../../specs/places/agent.ts'
import { namesShown } from '../../specs/places/service.ts'
import { projectVariants } from '../../specs/variants/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'
import { variantsToolOn } from './variants.ts'

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const STATE = { not_yet: 'not live yet', pilot: 'in pilot', live: 'live', off: 'no longer live', not_planned: 'not planned' } as const
const stateOf = (c: { state: keyof typeof STATE; since: string | null }) => `${STATE[c.state]}${c.since ? ` since ${c.since}` : ''}`
const COUNTS = { new: 'the new system counts', both: 'people use both systems', old: 'the old system counts', none: 'no system has it there' } as const

const rulesOf = (r: AgentRules): string[] =>
  r.rules === null ? ['  - This person may not read the rules of the old system.'] : [...r.rules.map((x) => `  - ${x.ref ? `${x.ref}: ` : ''}${oneLine(x.text)}`), ...(r.more > 0 ? [`  - … and ${r.more} more`] : []), ...(r.rules.length === 0 ? ['  - No rule is written down.'] : [])]

function lines(f: AgentFeature): string[] {
  const head = f.name === null ? `- **${oneLine(f.title)}** (only in the old system)` : `- **${oneLine(f.title)}** (\`${f.name}\`): ${stateOf(f)}, ${COUNTS[f.counts]}`
  return [head, ...(f.now ? ['  New system:', ...rulesOf(f.now)] : []), ...f.old.flatMap((o) => [`  Old system (${oneLine(o.system)}), ${oneLine(o.name)}${o.variant ? `, as it holds for ${oneLine(o.variant.name)} (${o.variant.code})` : ''}:`, ...rulesOf(o)])]
}
const nameOf = (p: AgentPlace, n: number) => (p.name === null ? `Place ${n + 1} (id ${p.id})` : `${oneLine(p.name)}${p.group ? ` (${oneLine(p.group)})` : ''}`)

export const listLiveFeaturesTool = defineSpecsTool('list_live_features', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  if (input.place === undefined && (input.query !== undefined || input.cursor !== undefined)) throw new McpToolFailure('invalid_input', 'query and cursor go with place.')
  const offset = input.cursor === undefined ? 0 : Number(input.cursor)
  if (!Number.isSafeInteger(offset) || offset < 0) throw new McpToolFailure('invalid_input', 'The cursor is not one of this answer.')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'list_live_features', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const project = { id: found.hit.id, key: found.hit.key, name: found.hit.name }
  const { all, named, place, page } = await inOrg(deps, ctx, found.org, 'list_live_features', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: project.id })
    const named = await namesShown(tx, ctx.actor.userId, project.id)
    const all = await placesForAgent(tx, project.id, named, input.feature)
    if (input.feature !== undefined && !all.feature) throw new McpToolFailure('not_found', 'The project has no such feature: search_specs finds it by its words.')
    if (input.place === undefined) return { all, named, place: null, page: null }
    const at = placeNamed(all.rows, input.place, named)
    if (at.place === null) {
      const list = (rows: ReadonlyArray<{ name: string }>) => `${rows.slice(0, 30).map((p) => oneLine(p.name)).join(', ')}${rows.length > 30 ? ', …' : ''}`
      if (at.group.length > 0) throw new McpToolFailure('not_found', `That is a group. Name one of its places: ${list(at.group)}.`)
      throw new McpToolFailure('not_found', all.rows.length === 0 ? 'The project has no places: a person adds them on the page of the places.' : named ? `The project has no such place. It has: ${list(all.rows)}.` : 'The project has no such place, or this person may not see the names of its places: take an id from the answer without place.')
    }
    const page = await featuresInPlace(tx, project.id, at.place, { userId: ctx.actor.userId, scopes: ctx.actor.scopes }, { query: input.query, feature: input.feature, offset, limit: SPECS_MCP_LIMITS.placeFeatures, at: new Date(deps.app.now()), variants: variantsToolOn(deps, ctx, found.org.id) ? (await projectVariants(tx, project.id)).dimensions : [], named })
    return { all, named, place: all.places.find((p) => p.id === at.place.id)!, page }
  })

  const url = `${projectUrl(deps, found.org.slug, project.key)}/places`
  const text: string[] = []
  if (page && place) {
    text.push(`**${nameOf(place, all.places.findIndex((p) => p.id === place.id))}**, ${project.key}: ${place.live} of ${all.features} features live${place.pilot > 0 ? `, ${place.pilot} in pilot` : ''}.${page.variant ? ` The rules of the new system are those for ${oneLine(page.variant.name)} (${page.variant.code}).` : ''}`, '')
    if (page.features.length === 0) text.push(input.query ? 'No feature has these words.' : 'Nothing more to show.')
    text.push(...page.features.flatMap(lines))
    if (page.next !== null) text.push(`${page.features.length} of ${page.total}: call again with cursor = nextCursor for more.`)
  } else {
    if (!named && all.places.length > 0) text.push('The names of the places are only for people with a role on the project.')
    if (all.places.length === 0) text.push('The project has no places yet: a person adds them on the page below.')
    else if (all.feature) text.push(`**${oneLine(all.feature.title)}** is live in ${all.places.filter((p) => p.state === 'live').length} of ${all.places.length} ${all.word ? oneLine(all.word) : 'places'}:`)
    else text.push(`${all.places.length} ${all.word ? oneLine(all.word) : 'places'}, ${all.features} features:`)
    text.push(...all.places.map((p, n) => `- ${nameOf(p, n)}: ${p.state ? stateOf({ state: p.state, since: p.since }) : `${p.live} live${p.pilot > 0 ? `, ${p.pilot} in pilot` : ''}`}`))
  }
  text.push('', url)
  return {
    result: { project, word: all.word, named, place, places: place ? [] : all.places, feature: all.feature, featuresInAll: all.features, features: page?.features ?? [], variant: page?.variant ? { code: page.variant.code, name: page.variant.name } : null, total: page?.total ?? 0, nextCursor: page?.next == null ? null : String(page.next), url },
    text: text.join('\n'),
  }
})
