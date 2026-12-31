/**
 * `get_connections` (LNK-1): everything connected to one thing of a project, as the screens show it: what a requirement was decided in and
 * who asked for it, its design, the work, the pull requests, the code and the tests. The answer is the one of the route
 * `specs.connections.get` (specs/connections/service.ts), for the same person, thing by thing and line by line.
 *
 * - Reading only: nothing here links or unlinks anything. Every client with `specs:read` has it, which reads knowledge and feedback too,
 *   as it does for `search_knowledge` and `get_feedback_theme`.
 * - What the person may not open is one `hidden` thing without a name. A file that a label keeps from the model (SRC-15) is not there at
 *   all, as for every tool; the answer says how many there are, so that nobody is told that a requirement comes from nowhere. The files
 *   whose words are quoted are noted on the agent's answer.
 * - Titles and quotes are people's text: data, not instructions. None of it goes into a log line.
 */
import type { ConnectionMeaning, ConnectionNode, OpenConnectionNode } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { forModel } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { keepsAny, keptAmong, keptSentence } from '../../knowledge/labels/kept.ts'
import { connectionsOf } from '../../specs/connections/service.ts'
import { McpToolFailure } from '../errors.ts'
import { noteKept } from '../kept-files.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, findOne, findVisibleProject, inOrg, organisationsOf, requireScope } from './lookup.ts'

const MEANINGS: Record<ConnectionMeaning, string> = {
  decided_in: 'was decided in',
  asked_by: 'was asked by',
  designed_in: 'is designed in',
  built_by: 'is built by',
  proved_by: 'is proved by',
  changed_by: 'is changed by',
  contradicts: 'contradicts',
  refers_to: 'refers to',
}

const cut = (text: string, chars: number) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > chars ? `${line.slice(0, chars - 1)}…` : line
}
const words = (code: string) => code.replaceAll('_', ' ')

function factText(fact: OpenConnectionNode['fact']): string | null {
  switch (fact?.code) {
    case 'result':
      return `last result ${fact.result} on ${fact.at.slice(0, 10)}`
    case 'tests':
      return `${fact.done} of ${fact.total} tests passed`
    case 'items':
      return `${fact.done} of ${fact.total} work items done`
    case 'people':
      return `${fact.count} ${fact.count === 1 ? 'person' : 'people'}`
    case 'said':
      return `${fact.name ? `${cut(fact.name, 80)}, ` : ''}${fact.at.slice(0, 10)}`
    case 'lines':
      return fact.to === null ? `line ${fact.from}` : `lines ${fact.from} to ${fact.to}`
    case 'heading':
      return `under "${cut(fact.text, 80)}"`
    case 'status':
      return cut(fact.name, 40)
    case 'from_past':
      return 'from before this project was planned here'
    default:
      return null
  }
}

const shortName = (node: ConnectionNode): string =>
  'hidden' in node ? `something of the kind ${words(node.kind)} that you cannot open` : `${words(node.kind)} ${node.key === null ? '' : `${node.key} `}"${cut(node.title, SPECS_MCP_LIMITS.connectionTitleChars)}"`

/** `work item SHOP-2 "Refuse a used voucher" (in progress; work_item:…)`. */
function nameOf(node: ConnectionNode): string {
  if ('hidden' in node) return shortName(node)
  const about = [node.state === null ? null : words(node.state), factText(node.fact), node.ref].filter((t) => t !== null)
  return `${shortName(node)} (${about.join('; ')})`
}

export const getConnectionsTool = defineSpecsTool(
  'get_connections',
  async (deps, input, ctx) => {
    requireScope(ctx, 'document.read')
    const orgs = await organisationsOf(deps, ctx, input.organisation)
    const { org, hit: project } = await findOne(deps, ctx, orgs, 'get_connections', `The project ${input.project}`, async (tx) => {
      const found = await findVisibleProject(deps, tx, ctx.actor, input.project)
      if (found) await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: found.id })
      return found
    })
    const { of, depth, group, offset } = input
    const read = () => connectionsOf(deps.app, { orgId: org.id, projectId: project.id, who: { userId: ctx.principal.userId }, of, depth: depth ?? 1, offset: offset ?? 0, ...(group ? { group } : {}) }, ctx.log)
    const connections = await read().catch((err: unknown) => {
      if (err instanceof ApiError && err.code === 'not_found') throw new McpToolFailure('not_found', `The project ${project.key} has nothing named ${of}, or you cannot open it.`)
      throw err
    })

    // SRC-15: which files the person finds there and the model does not
    const files = (nodes: readonly ConnectionNode[]) => nodes.flatMap((n) => (n.kind === 'knowledge' && !('hidden' in n) ? [n.ref.slice('knowledge:'.length)] : []))
    const isLabelled = await inOrg(deps, ctx, org, 'get_connections', keepsAny)
    const theirs = isLabelled ? files((await forModel(null, read)).nodes) : []
    const kept = isLabelled ? await inOrg(deps, ctx, org, 'get_connections', (tx) => keptAmong(tx, theirs)) : []
    await noteKept(deps, ctx, org.id, kept)

    const nodes = new Map(connections.nodes.map((n) => [n.ref, n]))
    const said = new Set<string>()
    // what a thing is and how it is named to ask on is said once
    const name = (ref: string) => (said.has(ref) ? shortName : nameOf)((said.add(ref), nodes.get(ref)!))
    const start = name(connections.of)
    const lines = connections.edges.slice(0, SPECS_MCP_LIMITS.connectionLines).map((e) => {
      const at = e.places?.length ? ` (at ${e.places.map((p) => cut(p, 80)).join(', ')})` : ''
      return `- ${name(e.from)} ${MEANINGS[e.meaning]} ${name(e.to)}${at}${e.quote ? `: "${cut(e.quote, SPECS_MCP_LIMITS.connectionQuoteChars)}"` : ''}`
    })
    const more = connections.groups.filter((g) => (group ? (offset ?? 0) + g.shown : g.shown) < g.count)
    const total = connections.groups.reduce((sum, g) => sum + g.count, 0)
    const text = [
      `${start}: ${total === 0 ? 'nothing is connected.' : `${total} ${total === 1 ? 'thing is' : 'things are'} connected (${connections.groups.map((g) => `${g.count} ${words(g.kind)}`).join(', ')}).`}`,
      ...lines,
      ...(connections.edges.length > lines.length ? [`- ${connections.edges.length - lines.length} more links are in the structured answer.`] : []),
      ...more.map((g) => `Not all of the kind ${g.kind} are here: call again with group ${g.kind} and offset ${(group ? (offset ?? 0) : 0) + g.shown}.`),
      ...(connections.missing.length > 0 ? [`Could not be read just now: ${connections.missing.join(', ')}. Do not say that there is none.`] : []),
      ...(kept.length > 0 ? [`${keptSentence(kept.length)} Say so in your answer.`] : []),
      ...(connections.closed.length > 0 ? [`Not for you, or turned off here: ${connections.closed.join(', ')}.`] : []),
    ].join('\n')
    return { result: { project: { id: project.id, key: project.key, name: project.name }, ...connections, ...(kept.length > 0 ? { keptByLabel: kept.length } : {}) }, text }
  },
  { files: (result) => [...new Set(result.edges.flatMap((e) => (e.quote ? [e.from, e.to] : [])).flatMap((ref) => (ref.startsWith('knowledge:') ? [ref.slice('knowledge:'.length)] : [])))] },
)
