/**
 * The markers of an answer (`[code:acme/app/src/lock.ts:42]`) become links in the chat only. An agent that writes them into
 * the text of a document leaves them for people to read, so `propose_document` and `suggest_spec_change` take them out and
 * say so: a rule rests on the lines that `evidence` names. Where the sentence needs a word ("the criteria of [doc:…]"), the
 * document's or file's title takes the marker's place, when the person can read it. Names such as `__init__` become code,
 * for as plain text they are bold words without their signs. A knowledge note keeps its text as the agent wrote it.
 */
import { markersToName, withoutAnswerMarkers } from '@nexgile/shared/specs/agent-chat-prompt'
import { codeNamesAsCode } from '@nexgile/spec-model/code-names'
import { resolveCitations } from '../../specs/agent-chat/citations.ts'
import type { McpOrganisation } from '../store.ts'
import type { McpToolContext, McpToolDeps } from './define.ts'
import { inOrg } from './lookup.ts'

export async function documentText(deps: McpToolDeps, ctx: McpToolContext, tool: string, place: { org: McpOrganisation; projectId: string }, text: string, isNote: boolean): Promise<{ text: string; said: string }> {
  if (isNote) return { text, said: '' }
  const without = withoutAnswerMarkers(text, await namesOfMarkers(deps, ctx, tool, place, text))
  const named = codeNamesAsCode(without.text)
  if (without.taken === 0) return { text: named, said: '' }
  const n = without.taken === 1 ? 'A marker' : `${without.taken} markers`
  return { text: named, said: ` ${n} such as [code:…] ${without.taken === 1 ? 'was' : 'were'} taken out of the text: they work in your answer only. Name the lines of code as evidence, and other sources as sources.` }
}

/** The titles of the documents and knowledge files that the markers of `text` lead to, of those the person can read. */
async function namesOfMarkers(deps: McpToolDeps, ctx: McpToolContext, tool: string, place: { org: McpOrganisation; projectId: string }, text: string): Promise<ReadonlyMap<string, string>> {
  const markers = markersToName(text)
  if (markers.length === 0) return new Map()
  const { citations } = await inOrg(deps, ctx, place.org, tool, (tx) => resolveCitations(tx, { userId: ctx.actor.userId, projectId: place.projectId }, markers))
  return new Map(citations.flatMap((c) => (c.kind === 'doc' ? [[c.marker, c.specName === null ? c.title : `${c.specName}: ${c.title}`] as const] : c.kind === 'kb' ? [[c.marker, c.title] as const] : [])))
}
