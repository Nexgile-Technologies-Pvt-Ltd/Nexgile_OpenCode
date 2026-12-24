/**
 * `suggest_spec_change` (HND-01 step 4): propose a change to a spec document through SPC-04's `createSuggestion` with
 * source `mcp` and the client's name on its badge. The quote anchors it (`anchor_not_found`, `anchor_ambiguous` with
 * SPC-04's details); the document's text does not change until a person accepts it. Needs `specs.document.suggest` (a
 * Commenter or above, and `specs:write`); SPC-04's limits apply (30 a minute per MCP client, 200 an hour per document).
 * From an Ask the agent turn (AGT-2) it is the person's chat agent's suggestion: source `agent` (the **Spec agent**
 * badge) with the chat and the answer as its reference, in the chat's project only (agent-turn.ts), and within the
 * turn's limits (AGT-2.3: 200 suggestions in at most 30 documents, `limit_reached` past them). SSK-2.2: a turn's
 * suggestion on a requirements, bug, design, system design or task document answers `rules_not_read` until the turn
 * read the current version of every skill tied to that kind (mcp/turn-rules.ts). KB-4: `at: 'end'` (an insert, no
 * quote) adds the text as whole blocks after the document's last one, through SPC-15's `createBlockSuggestion` (the
 * same checks, limits and record): an entry appended to a knowledge note's log, a row of a list, a new section.
 * KB-5: an addition at the end that would take the document past its kind's size (`documentByteLimit`: 200 KB for a
 * knowledge note) is refused `too_large` before anything is kept: accepted, it could not be stored (the collab store
 * keeps no text past the limit), so a running log that is full says so and a new note is started.
 * SYNC-4: `answersThread`, an open comment thread of the same document (a drift comment the change fixes), is kept on
 * the suggestion: accepting it resolves that thread with a note naming it. A thread that is not an open one of this
 * document answers `invalid_input`, and `forbidden` while `specs.suggestion_answers` is off, each saying to suggest the
 * change without it.
 * TRC-1: `sources` names the knowledge files a changed or added criterion, requirement or section rests on, with their
 * words (named-sources.ts): a quote that is not in the file refuses the call `source_refused` and says which. They are
 * stored with the suggestion and count once a person accepts it.
 * RUL-1: `evidence` names the lines of code a rule rests on, compared with the file at its commit before anything is
 * written (`source_refused` with where the words stand); it is stored as a source is. On a feature document an id that
 * another rule had, and a text that leaves out the id of a rule that stays, answer `invalid_input` (rule-ids.ts).
 * RUL-2: `states` says which of the rules it concluded, with the reason, on a feature document (`namedConclusions`).
 * #1240: an insert that begins on a new line with a list item, a heading or, after an empty line, anything (after a
 * heading: any insert with a line break) is suggested as whole blocks after the quoted one, and a whole paragraph is
 * replaced by several; elsewhere a text stays in its line, and one with further blocks answers `invalid_input`. A
 * number that the list has already answers `invalid_input` with the next free one.
 * RPO-1: text whose code links name a repository the project does not connect answers `invalid_input` with the
 * connected names, before anything is written.
 */
import { SUGGESTION_LIMITS } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { documentByteLimit } from '@nexgile/spec-editor'
import { skillRuleActionOfKind } from '@nexgile/spec-model/skills'
import { secretIn } from '../../knowledge/hide-secrets.ts'
import { unconnectedNamesIn, unconnectedSentence } from '../../specs/design-docs/proposal-links.ts'
import type { SuggestedSources } from '../../specs/requirement-sources.ts'
import { suggestionJson, createBlockSuggestion, makeSuggestion, suggestNewLines, SuggestionTrialDone, trialEnv, type BlockSuggestionSkip, type SuggestionsEnv } from '../../specs/suggestions.ts'
import { checkTurnWrite, withTurnWrite } from '../agent-turn.ts'
import { checkTurnRules } from '../turn-rules.ts'
import { McpToolFailure } from '../errors.ts'
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, documentUrl, findOne, findVisibleDocument, inOrg, organisationsOf } from './lookup.ts'
import { documentText } from './answer-markers.ts'
import { checkedEvidence, checkedNamedSources, EVIDENCE_OFF_NOTE, evidenceOn, namedConclusions, namedItems, namedSourcesOn, refusingSources, SOURCES_OFF_NOTE, sourcesNote, STATES_OFF_NOTE, uncheckedNote } from './named-sources.ts'
import { firstFoundForm, quoteForms } from './quote-forms.ts'
import { refusingRuleIds, suggestedRuleIds, type SuggestedRuleIds } from './rule-ids.ts'
import { changeActorOf, suggestionsEnvOf } from './services.ts'

/** Makes the suggestion of a call, through `env`: the real one, or one that only tries it (`trialEnv`). */
async function suggest(deps: McpToolDeps, given: SpecsMcpToolInput<'suggest_spec_change'>, ctx: McpToolContext, env: SuggestionsEnv) {
  const orgs = await organisationsOf(deps, ctx, given.organisation)
  const found = await findOne(deps, ctx, orgs, 'suggest_spec_change', `The document ${given.document}`, (tx) => findVisibleDocument(deps, tx, ctx.actor, given.document))
  const kind: string = found.hit.kind
  const { text, said: markers } = await documentText(deps, ctx, 'suggest_spec_change', { org: found.org, projectId: found.hit.projectId }, given.text ?? '', kind === 'knowledge')
  const input = given.text === undefined ? given : { ...given, text }
  const where = await inOrg(deps, ctx, found.org, 'suggest_spec_change', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: found.hit.projectId, documentId: found.hit.id })
    const rows = await tx.named('mcp.document_link')<{ projectKey: string; specSlug: string | null; name: string | null; sizeBytes: number }>`
      select p.key as "projectKey", s.slug as "specSlug", case when d.spec_id is null or d.kind = 'contract' then d.name end as "name", d.size_bytes::int as "sizeBytes"
      from spec_documents d join spec_projects p on p.id = d.project_id and p.org_id = d.org_id left join specs s on s.id = d.spec_id and s.org_id = d.org_id
      where d.org_id = ${tx.orgId} and d.id = ${found.hit.id}`
    return rows[0] ?? null
  })
  if (!where) throw new McpToolFailure('not_found', `The document ${input.document} was not found, or you cannot open it.`)
  await checkTurnWrite(deps, ctx, { orgId: found.org.id, projectId: found.hit.projectId })
  // SSK-2.2: a turn suggests on a kind of document once it read the skills tied to it (turn-rules.ts)
  await checkTurnRules(deps, ctx, { orgId: found.org.id, projectId: found.hit.projectId, action: skillRuleActionOfKind(found.hit.kind) })
  // what looks like a credential is refused before anything is written, as in a comment: a suggestion is stored, and read by everybody who opens the document
  const secret = secretIn(input.text ?? '') ?? secretIn(input.note)
  if (secret) throw new McpToolFailure('secret_found', 'The text looks like it holds a credential, so nothing was suggested: write where the credential is kept instead.', { rule: secret.rule })
  await checkRepositoryNames(deps, found.org.id, found.hit, input.text)
  const write = { kind: 'suggestion' as const, documentId: found.hit.id }
  // KB-5: a document that the addition would take past its size refuses it, so it is never accepted and lost
  if (input.quote === undefined) checkRoomAtEnd(found.hit.kind, where.sizeBytes, input.text ?? '')
  const answers = input.answersThread
  // RUL-2: the rules it concluded, on a feature document
  const states = namedConclusions(deps, ctx, found.org.id, input.states, found.hit.kind === 'feature')
  // TRC-1: the files and words of its sources are checked before anything is written
  const named = input.sources ?? []
  const sourcesKept = named.length > 0 && namedSourcesOn(deps, ctx, found.org.id)
  const checked = sourcesKept ? await inOrg(deps, ctx, found.org, 'suggest_spec_change', (tx) => checkedNamedSources(tx, ctx, found.hit.projectId, named)) : []
  // RUL-1: and the lines of its evidence, compared with their files
  const evidence = input.evidence ?? []
  const evidenceKept = evidence.length > 0 && evidenceOn(deps, ctx, found.org.id)
  const lines = evidenceKept ? await checkedEvidence(deps, ctx, { orgId: found.org.id, projectId: found.hit.projectId, documentId: found.hit.id }, evidence) : { checked: [], unchecked: 0 }
  const kept = { sources: sourcesKept ? named : [], evidence: evidenceKept ? evidence : [], concluded: states.concluded }
  const items = namedItems(kept, checked, lines.checked)
  const sources: SuggestedSources | undefined = items.length > 0 ? { strict: true, items } : undefined
  const ids = await suggestedRuleIds(deps, ctx, found.org.id, found.hit, input.text)
  const make = <T>(run: () => Promise<T>) =>
    refusingRuleIds(deps, found.org.id, found.hit.projectId, ids, () => withTurnWrite(deps, ctx, write, () => refusingSources(kept, () => answeringThread(answers, run))))
  let ownLines = false
  const made =
    input.quote === undefined
      ? await make(() => appendAtEnd(env, ctx, found.org.id, found.hit.id, input.text ?? '', input.note, answers, sources, ids))
      : await make(() => {
          const q = input.quote!
          const quote = { exact: q.exact, ...(q.prefix !== undefined ? { prefix: q.prefix } : {}), ...(q.suffix !== undefined ? { suffix: q.suffix } : {}) }
          // AGT-2: a quote copied with its Markdown marks is looked for without them too (quote-forms.ts); a
          // replacement goes to the quote's level, an inserted text stays as written
          const forms = quoteForms(quote, input.kind === 'replace' ? input.text : undefined)
          return firstFoundForm(forms.length > 0 ? forms : [{ quote }], async (form) => {
            // #1240: a text with lines of its own (a further criterion) goes beside the quoted block, not into it
            const asLines = input.kind === 'delete' || input.text === undefined ? 'inline' : await newLinesAt(env, ctx, found.org.id, found.hit.id, { ...input, kind: input.kind, text: input.text }, form.quote, sources, ids)
            if (asLines !== 'inline') {
              ownLines = true
              return asLines
            }
            return makeSuggestion(
              env,
              changeActorOf(ctx),
              found.org.id,
              found.hit.id,
              {
                kind: input.kind,
                anchor: { quote: form.quote },
                ...(input.text !== undefined ? { text: form.text ?? input.text } : {}),
                note: input.note,
                ...(answers !== undefined ? { answersThreadId: answers } : {}),
              },
              sources,
              undefined,
              ids?.check,
            )
          })
        })
  const s = suggestionJson(made.row)
  const url = `${documentUrl(deps, found.org.slug, where.projectKey, where.specSlug, found.hit.kind, found.hit.id, where.name)}?suggestion=${s.id}`
  const what = input.quote === undefined ? 'an addition at the end' : ownLines && input.kind === 'insert' ? 'new lines after the quoted passage' : `a change (${input.kind})`
  const resolves = s.answersThreadId ? `; accepting it resolves the comment thread ${s.answersThreadId}` : ''
  const said = [
    sources ? sourcesNote(made.sources, kept) : '',
    uncheckedNote(lines.unchecked),
    named.length > 0 && !sourcesKept ? SOURCES_OFF_NOTE : '',
    evidence.length > 0 && !evidenceKept ? EVIDENCE_OFF_NOTE : '',
    states.kept ? '' : STATES_OFF_NOTE,
    markers,
  ].join('')
  return { result: { suggestion: { id: s.id, status: s.status, url } }, text: `Suggested ${what} to the ${found.hit.kind} document; it waits for a person to accept it${resolves}: ${url}${said ? `.${said}` : ''}` }
}

/** What a trial says that the agent can correct. The rest is said when the call is made: rights, limits and switches may change until then. */
const TO_CORRECT: ReadonlySet<string> = new Set(['rules_not_read', 'source_refused', 'anchor_not_found', 'anchor_ambiguous', 'invalid_input', 'validation_failed', 'secret_found', 'too_large'])

export const suggestSpecChangeTool = defineSpecsTool('suggest_spec_change', (deps, given, ctx) => suggest(deps, given, ctx, suggestionsEnvOf(deps)), {
  // a call that waits for a person (AUTO-1.2's Confirm, TRC-9's restricted files) is tried first, without writing anything: a
  // skill of the project that was not read, a quote that is not in its file, a place that the document will not have. The
  // agent can still correct it; the person who says yes cannot
  async beforeHold(deps, given, ctx) {
    try {
      await suggest(deps, given, ctx, trialEnv(suggestionsEnvOf(deps)))
    } catch (err) {
      if (err instanceof SuggestionTrialDone) return
      if ((err instanceof McpToolFailure || err instanceof ApiError) && TO_CORRECT.has(err.code)) throw err
      if (!(err instanceof McpToolFailure || err instanceof ApiError)) throw err
    }
  },
})

const NO_PLACE = {
  under_item: () =>
    'a line indented under a list item cannot be added on its own: it would become part of the line of the item. Write it into the item with kind replace, or add an item of its own.',
  number_taken: (p: { number: number; next: number }) =>
    `the list has an item ${p.number} already, or one waits in another suggestion, and an item keeps its number. Number the new one ${p.next}: it goes after the last item.`,
  part_inserted: () =>
    'its first line would go on in the quoted line, and the lines below it would become words of that line. Begin the text with an empty line to add it as lines of its own after the quoted passage, or insert the words of the line alone.',
  part_replaced: () =>
    'a replacement stays inside the quoted line, so its further lines would become part of that line. Replace the line alone, and add the new lines with kind insert in a call of their own.',
}

/** A change with lines of its own (`suggestNewLines`), or `inline` when it is not one. */
async function newLinesAt(
  env: SuggestionsEnv,
  ctx: Parameters<typeof changeActorOf>[0],
  orgId: string,
  documentId: string,
  input: { kind: 'insert' | 'replace'; text: string; note: string; answersThread?: string | undefined },
  quote: { exact: string; prefix?: string; suffix?: string },
  sources: SuggestedSources | undefined,
  ids: SuggestedRuleIds | null | undefined,
) {
  const out = await suggestNewLines(env, changeActorOf(ctx), orgId, documentId, {
    kind: input.kind,
    quote,
    text: input.text,
    note: input.note,
    ...(input.answersThread !== undefined ? { answersThreadId: input.answersThread } : {}),
    ...(sources ? { sources } : {}),
    ...(ids ? { check: ids.check } : {}),
  })
  if (out === 'inline') return out
  if ('refused' in out) throw new McpToolFailure('invalid_input', `text: ${out.refused === 'number_taken' ? NO_PLACE.number_taken(out) : NO_PLACE[out.refused]()} Nothing was suggested.`)
  if ('skipped' in out) throw new McpToolFailure('invalid_input', out.skipped === 'misfit' || out.skipped === 'empty' || out.skipped === 'changed' ? SKIPPED[out.skipped] : 'New lines cannot be added at this passage. Nothing was suggested.')
  return out
}

const SKIPPED: Record<BlockSuggestionSkip, string> = {
  changed: 'The document changed while the suggestion was written; read it again and retry.',
  empty: 'The text makes no block to add.',
  range: 'Nothing can be added at the end of this document.',
  not_text: 'Nothing can be added at the end of this document.',
  marks_not_allowed: 'Nothing can be added at the end of this document.',
  unchanged: 'The text is there already, so nothing would change.',
  misfit: 'The text would leave a document that does not fit its kind (for example a heading or a block it does not allow).',
}

/**
 * RPO-1: a code link names its repository as the project connects it: text that names another one is refused before
 * anything is written, with the connected names. A name the document's links hold already (a repository disconnected
 * since) may stay in a passage that is replaced.
 */
async function checkRepositoryNames(deps: McpToolDeps, orgId: string, document: { id: string; projectId: string; kind: string }, text: string | undefined): Promise<void> {
  if (text === undefined || document.kind === 'knowledge' || !text.includes('//')) return
  const unconnected = await deps.app.db.withOrg(
    orgId,
    (tx) =>
      unconnectedNamesIn(tx, document.projectId, text, async () => {
        const [doc] = await tx.named('mcp.document_repositories')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${document.id}`
        return doc?.markdown ?? ''
      }),
    { name: 'mcp.suggest_spec_change.repositories' },
  )
  if (unconnected) throw new McpToolFailure('invalid_input', `text: ${unconnectedSentence(unconnected)} Nothing was suggested. Name the repository as it is connected, or drop the link.`)
}

/**
 * KB-5: whether the document has room for `text` at its end: its stored size, a blank line and the text, in UTF-8
 * bytes, within its kind's limit (`documentByteLimit`). Refused `too_large` with the sizes, never the text.
 */
export function checkRoomAtEnd(kind: Parameters<typeof documentByteLimit>[0], sizeBytes: number, text: string): void {
  const limit = documentByteLimit(kind)
  const after = sizeBytes + 2 + Buffer.byteLength(text, 'utf8')
  if (after <= limit) return
  const kb = (n: number) => `${Math.ceil(n / 1024).toLocaleString('en')} KB`
  const what = kind === 'knowledge' ? 'note' : 'document'
  throw new McpToolFailure(
    'too_large',
    `The ${what} has ${kb(sizeBytes)} and the addition would take it to ${kb(after)}, past the ${kb(limit)} a ${kind === 'knowledge' ? 'knowledge note' : `${kind} document`} may hold, so nothing was suggested. ${kind === 'knowledge' ? 'Say that the note is full: rename it and make a new note with its name for the next entries.' : 'Say that the document is full.'}`,
  )
}

/**
 * SYNC-4: a suggestion that answers a thread, with the refusals of `answersThread` said in the tool's words: what to do
 * is to suggest the change without it (or with an open thread of this document, from list_document_comments).
 */
export async function answeringThread<T>(thread: string | undefined, make: () => Promise<T>): Promise<T> {
  if (thread === undefined) return make()
  try {
    return await make()
  } catch (err) {
    if (err instanceof ApiError && err.code === 'feature_disabled' && (err.details as { flag?: unknown } | undefined)?.flag === 'specs.suggestion_answers') {
      throw new McpToolFailure('forbidden', 'Answering a comment thread is turned off for now: suggest the change without answersThread (accepting it will not resolve the thread).')
    }
    const issue = err instanceof ApiError && err.code === 'validation_failed' && Array.isArray(err.details) ? (err.details as Array<{ path?: unknown; message?: unknown }>).find((d) => d.path === 'body.answersThreadId') : undefined
    if (issue) throw new McpToolFailure('invalid_input', `answersThread: ${String(issue.message)}. Use the id of an open thread of this document from list_document_comments, or suggest the change without answersThread.`)
    throw err
  }
}

/** KB-4: `at: 'end'`: the text's blocks after the document's last one, as one whole-block suggestion. */
async function appendAtEnd(env: SuggestionsEnv, ctx: Parameters<typeof changeActorOf>[0], orgId: string, documentId: string, text: string, note: string, answersThreadId?: string, sources?: SuggestedSources, ids?: SuggestedRuleIds | null) {
  if (Buffer.byteLength(text, 'utf8') > SUGGESTION_LIMITS.textBytes) throw new McpToolFailure('invalid_input', `text: is longer than ${SUGGESTION_LIMITS.textBytes} bytes.`)
  const out = await createBlockSuggestion(env, changeActorOf(ctx), orgId, documentId, {
    place: (doc) => ({ from: doc.content.size, to: doc.content.size, markdown: text }),
    note,
    ...(answersThreadId !== undefined ? { answersThreadId } : {}),
    ...(sources ? { sources } : {}),
    ...(ids ? { check: ids.check } : {}),
  })
  if ('skipped' in out) throw new McpToolFailure('invalid_input', SKIPPED[out.skipped])
  return out
}
