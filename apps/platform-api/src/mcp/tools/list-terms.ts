/**
 * `list_terms` (DSI-4): the words a project agreed on, one for each thing, with its organisation's that it does not
 * define itself (specs/terms.ts). The agreed ones first, then the proposed ones, each by its word, at most
 * `SPECS_MCP_LIMITS.terms`; `query` keeps the terms that hold it in one of their words. With `meanings`, also the words
 * the project's documents define themselves, those with more than one meaning first.
 *
 * - Every client with `specs:read` has it, so a coding agent uses the team's words in code; with a token bound to a chat's
 *   turn it answers any project the person can open, as the other read tools do.
 * - USE-5: with the company map (`cloud.company_map`) also what its words and numbers mean, and which documents and requirements of the project use each, by the rights of the person.
 * - `feature_disabled`, and not listed, while the kill switch `specs.terms` is off.
 * - Nothing of a term or a document goes into a log line or an audit entry.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { effectiveTerms, termKey } from '@nexgile/spec-model/terms'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import { readHead } from '../../company-map/store.ts'
import { entriesFor } from '../../specs/map-words/for-agents.ts'
import { agentMeaning, listTerms, onTheMap, termMeanings, TERMS_FLAG } from '../../specs/terms.ts'
import { SPECS_AGENT_CLIENT_ID } from '../client-tools.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, findOne, findVisibleProject, inOrg, organisationsOf, requireScope } from './lookup.ts'

/** What the tools answer while `specs.terms` is off. */
export const TERMS_OFF = "The project's list of terms is turned off for now in this organisation: use the words the documents use."

export const termsOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(TERMS_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

/** USE-5: what the company map says is for our own agent, which works for the person, and for another program with the scope of the map, unless an administrator keeps other AI tools out of it (USE-8). */
const isOurAgent = ({ principal }: McpToolContext): boolean => principal.kind === 'oauth' && principal.clientId === SPECS_AGENT_CLIENT_ID
export const readsMap = async (tx: OrgTx, ctx: McpToolContext): Promise<boolean> => isOurAgent(ctx) || (ctx.principal.scopes.includes('company_map:read') && (await readHead(tx)).otherTools)

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

export const listTermsTool = defineSpecsTool('list_terms', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => termsOn(deps, ctx, o.id))
  if (orgs.length === 0) throw new McpToolFailure('feature_disabled', TERMS_OFF, { flag: TERMS_FLAG })
  const found = await findOne(deps, ctx, orgs, 'list_terms', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const { rows, words, map } = await inOrg(deps, ctx, found.org, 'list_terms', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: found.hit.id })
    const asked = { isOn: deps.app.flags.isEnabled(COMPANY_MAP_FLAG, { orgId: found.org.id }), userId: ctx.principal.userId, now: deps.app.now() }
    return {
      rows: await onTheMap(tx, asked, await listTerms(tx, found.hit.id)),
      words: input.meanings ? await termMeanings(tx, found.hit.id, asked) : null,
      map: asked.isOn && (await readsMap(tx, ctx)) ? await entriesFor(tx, { userId: asked.userId, now: asked.now, projectId: found.hit.id, query: input.query }) : null,
    }
  })
  const wanted = input.query === undefined ? null : termKey(input.query)
  const all = effectiveTerms(
    rows.filter((r) => r.projectId === null),
    rows.filter((r) => r.projectId !== null),
  ).filter((r) => wanted === null || [r.term, ...r.allowed, ...r.avoid, ...r.exceptions, r.codeName ?? ''].some((w) => termKey(w).includes(wanted)))
  const sorted = [...all.filter((r) => r.state === 'agreed'), ...all.filter((r) => r.state === 'proposed')]
  const terms = sorted.slice(0, SPECS_MCP_LIMITS.terms).map((r) => ({
    id: r.id,
    scope: r.projectId === null ? ('organisation' as const) : ('project' as const),
    term: r.term,
    meaning: agentMeaning(r),
    allowed: r.allowed,
    avoid: r.avoid,
    exceptions: r.exceptions,
    codeName: r.codeName,
    language: r.language,
    state: r.state,
  }))
  const omitted = sorted.length - terms.length
  const shown = words ? { ...words, items: words.items.slice(0, SPECS_MCP_LIMITS.termWords), omitted: words.omitted + Math.max(0, words.items.length - SPECS_MCP_LIMITS.termWords) } : null

  const lines = terms.map((t) => {
    const more = [
      ...(t.allowed.length > 0 ? [`also fine: ${t.allowed.join(', ')}`] : []),
      ...(t.avoid.length > 0 ? [`not to be used: ${t.avoid.join(', ')}`] : []),
      ...(t.exceptions.length > 0 ? [`right as they are: ${t.exceptions.join(', ')}`] : []),
      ...(t.codeName ? [`in the code: \`${t.codeName}\``] : []),
    ]
    return `- **${t.term}**${t.state === 'proposed' ? ' (proposed, not agreed yet)' : ''}: ${oneLine(t.meaning) || 'no meaning yet'}${more.length > 0 ? ` (${more.join('; ')})` : ''}`
  })
  const text = [lines.length > 0 ? `The terms of ${found.hit.key}:` : `${found.hit.key} has no terms${wanted === null ? ' yet' : ' with these words'}.`, ...lines]
  if (omitted > 0) text.push(`${omitted} more: ask with \`query\`.`)
  if (shown) {
    text.push('', shown.items.length > 0 ? `Words the documents define (${shown.documents} document${shown.documents === 1 ? '' : 's'} read):` : 'No document of the project has a Terminology section with words in it.')
    for (const w of shown.items) {
      text.push(`- **${w.word}**${w.differs ? ' (more than one meaning: a person decides)' : ''}`)
      for (const m of w.meanings) text.push(`  - ${oneLine(m.meaning)} [${m.documents.map((d) => oneLine(d.specTitle ? `${d.specTitle}, ${d.kind}` : d.title)).join('; ')}${m.moreDocuments > 0 ? `; and ${m.moreDocuments} more` : ''}]`)
    }
    if (shown.omitted > 0) text.push(`${shown.omitted} more words are not listed.`)
  }
  if (map) {
    text.push('', map.entries.length > 0 ? 'What the company map says (people approved it; nobody changes it here):' : `The company map has nothing ${wanted === null ? 'that the documents of this project use' : 'with these words'}.`)
    for (const e of map.entries) {
      text.push(`- **${e.title}** (\`${e.entry}\`): ${e.meaning}${e.worked ? ` ${e.worked}` : ''}${e.also.length > 0 ? ` Also said for it: ${e.also.join(', ')}.` : ''}${e.avoid.length > 0 ? ` Not to be used for it: ${e.avoid.join(', ')}.` : ''}`)
      if (e.documents.length > 0) text.push(`  - used in ${e.documents.map((d) => `${oneLine(d.title)}${d.requirements.length > 0 ? ` (requirements ${d.requirements.join(', ')})` : ''}`).join('; ')}${e.moreDocuments > 0 ? `; and ${e.moreDocuments} more` : ''}`)
    }
    if (map.omitted > 0) text.push(`${map.omitted} more entries: ask with \`query\`.`)
  }
  return {
    result: { project: { id: found.hit.id, key: found.hit.key, name: found.hit.name }, terms, omitted, ...(shown ? { words: shown } : {}), ...(map ? { companyMap: map } : {}) },
    text: text.join('\n'),
  }
})
