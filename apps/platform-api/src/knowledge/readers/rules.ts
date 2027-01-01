/**
 * SRC-6 (#908): an Admin says who reads the files that a source of a connection copies (`knowledge.connect`, checked by the
 * routes), when it is started (../connections/choose.ts) and later for the files that are here too.
 *
 * - `source` (as at the source) is the start and needs nothing: the files stay closed until their permissions were read. It
 *   cannot be chosen for a source whose connection was removed, because nobody can ask there any more.
 *   Nor for one of Notion (`KNOWLEDGE_KINDS_WITHOUT_READERS`), whose interface tells nobody who may read a page.
 * - `people` names members of this organisation. One who leaves it reads nothing any more, and stays on the list for nobody.
 * - `everyone` opens files that may be closed at the source, so the body says that a person confirmed it, and the change is
 *   in the audit log like every other.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_KINDS_WITHOUT_READERS, type KnowledgeReadersResult, type KnowledgeReadersRule, type KnowledgeSetReadersBody, type KnowledgeSource } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { requireUnchanged } from '../../http/unchanged.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { SOURCE_BEING_REMOVED, SOURCE_DISCONNECTED } from '../connections/kinds.ts'
import { lockKnowledge, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { getSource, recordSource } from '../sources.ts'
import { API_SOURCE } from '../source-kind.ts'
import { chosenPeople, ruleOf, setReadersRule } from './store.ts'

interface RuledSource {
  id: string
  projectId: string | null
  kind: string
  state: string
  rule: KnowledgeReadersRule | null
}

/** The source of a connection, or one that had one; 404 for a script's, whose files everyone of the place reads. */
async function requireRuled(tx: OrgTx, sourceId: string, opts: { lock?: boolean } = {}): Promise<RuledSource> {
  const [row] = await tx.named('knowledge.readers.source')<RuledSource>`
    select id, project_id as "projectId", kind, state, readers_rule as rule from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  if (!row || row.kind === API_SOURCE) throw new ApiError('not_found')
  return row
}

export async function readersOf(tx: OrgTx, sourceId: string): Promise<KnowledgeReadersResult> {
  const { rule } = await requireRuled(tx, sourceId)
  return { rule: ruleOf(rule), people: ruleOf(rule) === 'people' ? await chosenPeople(tx, sourceId) : [] }
}

/** Who is named and is no member of the organisation is refused, wherever in the list they are. */
async function requireMembers(tx: OrgTx, people: readonly string[]): Promise<string[]> {
  const wanted = [...new Set(people.map((id) => id.toLowerCase()))]
  const members = await tx.named('knowledge.readers.members_of_org')<{ userId: string }>`
    select user_id as "userId" from memberships where org_id = ${tx.orgId} and user_id = any(${textArray(wanted)}::uuid[])`
  const known = new Set(members.map((m) => m.userId))
  const others = people.flatMap((id, i) => (known.has(id.toLowerCase()) ? [] : [{ path: `body.people.${i}`, message: 'is not a member of this organisation' }]))
  if (others.length > 0) throw new ApiError('validation_failed', undefined, { details: others.slice(0, 20) })
  return wanted
}

/** SRC-12: of some document systems nobody can say who may open the originals, so an Admin has to. `rule`: undefined when nothing was said. */
export function requireToldReaders(kind: string, rule: KnowledgeReadersRule | undefined): void {
  if ((rule ?? 'source') !== 'source' || !(KNOWLEDGE_KINDS_WITHOUT_READERS as readonly string[]).includes(kind)) return
  throw new ApiError('conflict', 'This document system does not tell who may open its pages. Choose people, or everyone.', { details: { reason: 'readers_not_told' } })
}

/** Sets the rule for the files that are here and those that come. The same rule again changes and records nothing. */
export async function setSourceReaders(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string, body: KnowledgeSetReadersBody): Promise<{ changed: boolean; files: number }> {
  await lockKnowledge(tx)
  const source = await requireRuled(tx, sourceId, { lock: true })
  if (source.state === SOURCE_BEING_REMOVED) throw new ApiError('conflict', 'This source is being removed.', { details: { reason: 'source_removed' } })
  if (source.state === SOURCE_DISCONNECTED && body.rule === 'source') {
    throw new ApiError('conflict', 'The connection was removed, so nobody can say any more who may open the files there. Choose people, or everyone.', { details: { reason: 'source_disconnected' } })
  }
  if (body.expected) requireUnchanged<KnowledgeReadersResult>({ ...body.expected, people: body.expected.people.map((id) => id.toLowerCase()) }, await readersOf(tx, sourceId))
  requireToldReaders(source.kind, body.rule)
  const people = body.rule === 'people' ? await requireMembers(tx, body.people) : []
  const from = ruleOf(source.rule)
  if (from === body.rule) {
    const before = body.rule === 'people' ? await chosenPeople(tx, sourceId) : []
    if (before.length === people.length && people.every((id) => before.includes(id))) return { changed: false, files: 0 }
  }
  const files = await setReadersRule(tx, sourceId, body.rule === 'people' ? { rule: 'people', people } : { rule: body.rule })
  await recordSource(tx, ctx, actor, 'specs.knowledge.source_readers_set', source, { project_id: source.projectId, rule: body.rule, from, people: people.length })
  return { changed: true, files }
}

/** The same, answered as the source is now, for who manages connections. */
export async function changeSourceReaders(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string, body: KnowledgeSetReadersBody): Promise<{ source: KnowledgeSource; changed: boolean; files: number }> {
  const done = await setSourceReaders(tx, ctx, actor, sourceId, body)
  return { source: await getSource(tx, sourceId, { connects: true, decides: true }), ...done }
}
