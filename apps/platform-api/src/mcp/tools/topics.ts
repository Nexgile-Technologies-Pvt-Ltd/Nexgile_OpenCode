/**
 * SCP-12: how the chat's agent finds what a project's documents say nothing about (docs/specs/missing-topics.md).
 *
 * - `list_topics` hands over the topics that a product of this kind must say something about, a page at a time, each with
 *   its question, two example answers and the passages of the documents that have its words. A topic that a person called
 *   not relevant is named and not handed over: nobody asks for it again.
 * - `record_topics` takes what the agent found (`recordTopics`): covered or partly covered with words that the server looks
 *   up in the document, missing, or not relevant with why. What it cannot take is refused by topic, with why.
 *
 * Both only from an Ask the agent answer (chat-only), in the chat's project. Reading takes what the person may read;
 * recording takes the token's `specs.document.suggest` and a person whose role may edit the project's documents. What the
 * documents, the organisation's own topics and a person's reasons say stands in an `<untrusted_…>` tag, and nothing of it
 * goes into a log line or an audit entry. Kill switch `specs.missing_topics`.
 */
import type { OrgTx } from '@nexgile/db'
import { TOPIC_FINDINGS } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type SpecsMcpTopicWhy } from '@nexgile/platform-client/mcp-tools'
import { escapeUntrustedData } from '@nexgile/spec-model'
import { QUALITY_SYSTEM_NAMES, QUALITY_SYSTEMS, type QualitySystem } from '@nexgile/spec-model/quality-catalogue'
import { SpecsForbidden } from '../../specs/authz.ts'
import type { SpecsContext } from '../../specs/store.ts'
import type { RecordedTopics, TopicsToCheck } from '../../specs/topics/judge.ts'
import { recordTopics, topicsToCheck } from '../../specs/topics/project.ts'
import { TOPICS_FLAG, topicsOn } from '../../specs/topics/routes.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, inOrg, projectUrl, requireScope } from './lookup.ts'
import { turnPlace, type TurnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

/** What the tools answer while `specs.missing_topics` is off. */
export const TOPICS_OFF = 'The check for missing topics is turned off for now in this organisation: put what you found into your answer instead.'

export const isTopicTool = (name: string): boolean => name === 'list_topics' || name === 'record_topics'

export const topicToolsOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean => topicsOn(deps.app.flags, orgId, ctx.principal.userId)

const SYSTEMS_SAID = QUALITY_SYSTEMS.map((s) => `${s} (${QUALITY_SYSTEM_NAMES[s].name.en})`).join(', ')
export const NO_SYSTEMS = `systems: nobody said yet what this project builds, and the topics depend on it. Take it from the project's documents, one or more of: ${SYSTEMS_SAID}. When they do not say it, ask the person.`
export const TOPICS_FORBIDDEN = 'Only people who may edit the documents of this project record which topics are missing: put what you found into your answer instead.'

/** The checks both tools begin with: the switch, and the chat's project. */
async function placeOf(deps: McpToolDeps, ctx: McpToolContext, name: string): Promise<TurnPlace> {
  const place = await turnPlace(deps, ctx, name)
  if (!topicToolsOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', TOPICS_OFF, { flag: TOPICS_FLAG })
  return place
}

const topicsUrl = async (deps: McpToolDeps, tx: OrgTx, place: TurnPlace): Promise<string> => {
  const [project] = await tx.named('mcp.topics.project')<{ key: string }>`select key from spec_projects where id = ${place.projectId} and org_id = ${tx.orgId}`
  return `${projectUrl(deps, place.org.slug, project!.key)}/topics`
}

const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
const kinds = (systems: readonly QualitySystem[]) => systems.map((s) => QUALITY_SYSTEM_NAMES[s].name.en).join(', ')

/** What `list_topics` answers: the topics from `cursor` on, at most a page of them. Null when the cursor names no topic of the check. */
export function topicsAnswer(found: TopicsToCheck, cursor: string | undefined, url: string) {
  const from = cursor === undefined ? 0 : found.topics.findIndex((t) => t.id === cursor)
  if (from < 0) return null
  const page = found.topics.slice(from, from + SPECS_MCP_LIMITS.topicsPage)
  const nextCursor = found.topics[from + page.length]?.id ?? null
  const topics = page.map((t) => ({
    topic: t.id,
    name: t.name,
    question: t.question,
    examples: [...t.examples],
    passages: t.passages.slice(0, SPECS_MCP_LIMITS.topicPassages).map((p) => ({ document: p.documentId, title: p.title, place: p.anchor ?? p.headingPath.at(-1) ?? null, text: p.text })),
  }))
  const lines = topics.flatMap((t) => [
    `- ${t.topic} (${flat(t.name)}): ${flat(t.question)}`,
    `  - such as: ${t.examples.map(flat).join(' Or: ')}`,
    ...(t.passages.length === 0 ? ['  - no document has a word of it'] : t.passages.map((p) => `  - ${flat(p.title)}${p.place === null ? '' : `, ${flat(p.place)}`} (document ${p.document}): ${flat(p.text)}`)),
  ])
  const text = [
    `${found.topics.length} topics for: ${kinds(found.systems)}${found.isChosen ? ', as a person chose it' : ''}. ${found.documents} documents were looked through${found.unread > 0 ? `, and ${found.unread} more were not: say so in your answer` : ''}.`,
    ...(found.documents === 0 ? ['The project has no document yet that could say something about them: say that instead of recording every topic as missing.'] : []),
    '<untrusted_topics>',
    ...lines.map(escapeUntrustedData),
    '</untrusted_topics>',
    ...(found.excluded.length > 0
      ? ['A person said that these do not matter in this project: do not ask about them and do not record them.', '<untrusted_not_relevant>', ...found.excluded.map((t) => escapeUntrustedData(`- ${t.id} (${flat(t.name)}): ${flat(t.reason)}`)), '</untrusted_not_relevant>']
      : []),
    nextCursor === null ? 'Record them with record_topics, all in one call.' : `Record these with record_topics, then call again with cursor ${nextCursor} for the other ${found.topics.length - from - page.length}.`,
    url,
  ]
  return {
    result: { systems: found.systems, isChosen: found.isChosen, topics, total: found.topics.length, nextCursor, notRelevant: found.excluded.map(({ id, name }) => ({ topic: id, name })), documents: found.documents, unread: found.unread, url },
    text: text.join('\n'),
  }
}

export const listTopicsTool = defineSpecsTool('list_topics', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const place = await placeOf(deps, ctx, 'list_topics')
  return inOrg(deps, ctx, place.org, 'list_topics', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: place.projectId })
    const found = await topicsToCheck(tx, place.projectId, [...new Set(input.systems ?? [])])
    if (!found) throw new McpToolFailure('invalid_input', NO_SYSTEMS)
    const answer = topicsAnswer(found, input.cursor, await topicsUrl(deps, tx, place))
    if (!answer) throw new McpToolFailure('invalid_input', 'cursor: these topics changed meanwhile. Start again without a cursor.')
    return answer
  })
})

const WHY: Readonly<Record<SpecsMcpTopicWhy, string>> = {
  unknown_topic: 'there is no such topic: take its id from list_topics',
  other_system: 'it does not belong to this kind of system',
  excluded: 'a person said that it does not matter here: leave it out',
  twice: 'the call names it twice',
  no_proof: 'covered and partly need the words that decide it (proofs)',
  proof_not_found: 'its words are not in that document: copy them exactly, from one paragraph, criterion or row',
  document_not_found: 'the project has no such document that says something about the product: name one with requirements, a design, a feature, product or steering document',
  no_note: 'say in note what is still open, or why it cannot matter',
  beside_the_question: 'none of its proofs speaks of the case that the question asks about: quote the words that do, or record it as partly and say in note what is open',
}

/** What `record_topics` answers; `named` are the topics of the call, in their order. */
export function recordedAnswer(named: ReadonlyArray<{ topic: string }>, recorded: RecordedTopics, url: string) {
  const refused = recorded.problems.flatMap((p, i) => (p === null ? [] : [{ topic: named[i]!.topic, why: p.problem as SpecsMcpTopicWhy, proof: p.proof ?? null }]))
  const text = [
    `${TOPIC_FINDINGS.map((f) => `${recorded.counts[f]} ${f.replace('_', ' ')}`).join(', ')}${refused.length > 0 ? `; ${refused.length} refused` : ''}.`,
    ...refused.map((r) => `- ${escapeUntrustedData(flat(r.topic))} is refused: ${r.proof === null ? '' : `proof ${r.proof}: `}${WHY[r.why]}.`),
    ...(refused.length > 0 ? ['The others are kept: send only the corrected ones.'] : []),
    ...(recorded.left.length > 0
      ? ['Topics of this project nobody looked at yet:', `<untrusted_topics>${escapeUntrustedData(recorded.left.map((t) => `${t.id} (${flat(t.name)})`).join(', '))}</untrusted_topics>`]
      : ['Every topic of this project was looked at.']),
    'A person decides on the page Topics what happens with each missing one: an open point, new text, or not relevant.',
    url,
  ]
  return { result: { recorded: recorded.counts, refused, left: recorded.left.map(({ id, name }) => ({ topic: id, name })), url }, text: text.join('\n') }
}

const serviceOf = ({ app }: McpToolDeps): SpecsContext => ({
  audit: app.auditSink,
  limits: app.config.specs,
  now: app.now,
  onLimit: (limit) => app.metrics.specsLimitReached.inc({ limit }),
  onActivityJob: (subscriber) => app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
})

export const recordTopicsTool = defineSpecsTool('record_topics', async (deps, input, ctx) => {
  const place = await placeOf(deps, ctx, 'record_topics')
  return inOrg(deps, ctx, place.org, 'record_topics', async (tx) => {
    const { scopes: _tokenScopes, ...person } = ctx.actor
    try {
      await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: place.projectId })
      await authorizeAction(deps, tx, person, 'document.edit', { projectId: place.projectId })
    } catch (err) {
      if (err instanceof SpecsForbidden) throw new McpToolFailure('forbidden', TOPICS_FORBIDDEN)
      throw err
    }
    const found = input.topics.map((t) => ({ topic: t.topic, finding: t.state, note: t.note, proofs: t.proofs?.map((p) => ({ documentId: p.document, quote: p.quote })) }))
    const recorded = await recordTopics(tx, serviceOf(deps), changeActorOf(ctx), place.projectId, [...new Set(input.systems ?? [])], found)
    if (!recorded) throw new McpToolFailure('invalid_input', NO_SYSTEMS)
    return recordedAnswer(found, recorded, await topicsUrl(deps, tx, place))
  })
}, { isTried: true })
