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
 * DPH-4: `cases` says for each requirement that it brings what answers each case of the project, as `propose_document` does (page-depth.ts).
 * TIM-1: `outline` names all parts that the answer will suggest to the document: the person sees how many are there, and the next part of a long
 * answer goes on with what is left.
 * KB-5: an addition at the end that would take the document past its kind's size (`documentByteLimit`: 200 KB for a
 * knowledge note) is refused `too_large` before anything is kept: accepted, it could not be stored (the collab store
 * keeps no text past the limit), so a running log that is full says so and a new note is started.
 * SYNC-4: `answersThread`, an open comment thread of the same document (a drift comment the change fixes), is kept on
 * the suggestion: accepting it resolves that thread with a note naming it. A thread that is not an open one of this
 * document answers `invalid_input`, and `forbidden` while `specs.suggestion_answers` is off, each saying to suggest the
 * change without it.
 * QAL: a chat that adds the same words at the same place once more, in two calls of one answer or in the answer to Ask again,
 * gets the suggestion that waits already: a person would have to take one and reject its twin.
 * `insteadOf` names waiting suggestions that the caller made itself and writes anew, such as criteria whose person decided
 * otherwise meanwhile: they are withdrawn right before this one is made, so their numbers are free and nobody has to choose.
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
 * SOU-3: one that has another value in place of the old one ("10,000 euros" for "5,000 euros") says where else in the project the old one
 * stands, so that the same answer brings the new one there (specs/value-changes/for-agent.ts).
 * DGN-2: an answer of a long run that writes a page of the system's design suggests in that page only, and is told of lines that its links do not open.
 * RPO-1: text whose code links name a repository the project does not connect answers `invalid_input` with the
 * connected names, before anything is written.
 */
import type { OrgTx } from '@nexgile/db'
import { SUGGESTION_LIMITS } from '@nexgile/platform-client'
import { headingOver } from '@nexgile/spec-model/written-pieces'
import { ApiError } from '../../http/errors.ts'
import { documentByteLimit, suggestionsIn } from '@nexgile/spec-editor'
import { secretIn } from '../../knowledge/hide-secrets.ts'
import { unconnectedNamesIn, unconnectedSentence } from '../../specs/design-docs/proposal-links.ts'
import type { SuggestedSources } from '../../specs/requirement-sources.ts'
import { readLiveDocument } from '../../specs/collab/index.ts'
import { madeSuggestions } from '../../specs/made-suggestion-ids.ts'
import { depthOfSuggested } from '../../specs/agent-chat/page-depth.ts'
import { leftNote } from '../../specs/agent-chat/page-pieces.ts'
import { notePiece, titlesLeft } from '../../specs/agent-chat/written-pages.ts'
import { fullDepthOn } from '../../specs/full-depth.ts'
import { otherPlacesNote, type SuggestedText } from '../../specs/value-changes/for-agent.ts'
import { suggestionJson, createBlockSuggestion, makeSuggestion, SuggestionTrialDone, trialEnv, withdrawOwn, type MadeSuggestion, type SuggestionsEnv } from '../../specs/suggestions.ts'
import { agentTurnOf, checkTurnWrite, withTurnWrite } from '../agent-turn.ts'
import { checkTurnRules, writingOf } from '../turn-rules.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, documentUrl, findOne, findVisibleDocument, inOrg, organisationsOf } from './lookup.ts'
import { documentText } from './answer-markers.ts'
import { checkedEvidence, checkedNamedSources, EVIDENCE_OFF_NOTE, evidenceOn, namedConclusions, namedItems, namedSourcesOn, reasonWithoutSource, noteLinesWritten, refusingSources, SOURCES_OFF_NOTE, sourcesNote, STATES_OFF_NOTE, uncheckedNote } from './named-sources.ts'
import { isSystemPage, linesNote, onlyInProduct, onlyOnPage, pageWorkOf } from './design-page.ts'
import { onlyInDesigns } from './feature-design.ts'
import { newLinesAt, NOT_PLACED } from './new-lines.ts'
import { firstFoundForm, insertedAfter, quoteForms } from './quote-forms.ts'
import { refusingRuleIds, suggestedRuleIds, type SuggestedRuleIds } from './rule-ids.ts'
import { changeActorOf, suggestionsEnvOf } from './services.ts'

/** A line of a task that is a field of it and no text: `_Requirements: 1.1_`, `_Depends: 2_`. */
const TASK_FIELD = /^\s*(?:[-*+]\s+)?_?(?:Requirements?|Depends(?: on)?)\s*:[^\n]*$/i
const isTaskField = (text: string | undefined): boolean => {
  const lines = (text ?? '').split('\n').filter((line) => line.trim() !== '')
  return lines.length > 0 && lines.every((line) => TASK_FIELD.test(line))
}

const STARTS_WITH_HEADING = /^#{1,6}[ \t]+\S/

/** Makes the suggestion of a call, through `env`: the real one, or one that only tries it (`trialEnv`). */
async function suggest(deps: McpToolDeps, given: SpecsMcpToolInput<'suggest_spec_change'>, ctx: McpToolContext, env: SuggestionsEnv) {
  const orgs = await organisationsOf(deps, ctx, given.organisation)
  const found = await findOne(deps, ctx, orgs, 'suggest_spec_change', `The document ${given.document}`, (tx) => findVisibleDocument(deps, tx, ctx.actor, given.document))
  const kind: string = found.hit.kind
  // DGN-2: an answer that writes a page of the system's design suggests in that page alone
  const page = pageWorkOf(agentTurnOf(ctx))
  let read = (text: string) => text
  if (page && isSystemPage(page)) await onlyOnPage(deps, found.org.id, page, found.hit.id)
  else if (page) read = await onlyInDesigns(deps, found.org.id, ctx.principal.userId, page, found.hit.id)
  // WHL-7: and one that writes the pages of a new product, in those pages
  const product = agentTurnOf(ctx)?.recovery?.area?.branch?.product
  if (product) await onlyInProduct(deps, ctx, found.org.id, product, found.hit.id)
  const { text, said: markers } = await documentText(deps, ctx, 'suggest_spec_change', { org: found.org, projectId: found.hit.projectId }, read(given.text ?? ''), kind === 'knowledge')
  const isDeep = fullDepthOn(deps.app.flags, found.org.id, ctx.principal.userId)
  // DPH-4: a heading is never the rest of the quoted line, so a text that begins with one stands on lines of its own
  const isOwnLines = isDeep && given.kind === 'insert' && given.quote !== undefined && STARTS_WITH_HEADING.test(text)
  const input = given.text === undefined ? given : { ...given, text: isOwnLines ? `\n${text}` : text }
  // every other refusal sends the agent to another quote, and no quote leads there
  if (kind === 'tasks' && input.quote !== undefined && (isTaskField(input.quote.exact) || isTaskField(input.text)))
    throw new McpToolFailure('invalid_input', 'quote: the _Requirements:_ and _Depends:_ lines of a task are its fields and no text, so no suggestion can add or change one. Nothing was suggested. Say in your answer which task has to say what, so that a person writes it into the document. When you propose the work items of these tasks, name there what each one waits for.')
  const where = await inOrg(deps, ctx, found.org, 'suggest_spec_change', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: found.hit.projectId, documentId: found.hit.id })
    const rows = await tx.named('mcp.document_link')<{ projectKey: string; specSlug: string | null; specTitle: string | null; name: string | null; title: string; sizeBytes: number }>`
      select d.title, p.key as "projectKey", s.slug as "specSlug", s.title as "specTitle", case when d.spec_id is null or d.kind = 'contract' then d.name end as "name", d.size_bytes::int as "sizeBytes"
      from spec_documents d join spec_projects p on p.id = d.project_id and p.org_id = d.org_id left join specs s on s.id = d.spec_id and s.org_id = d.org_id
      where d.org_id = ${tx.orgId} and d.id = ${found.hit.id}`
    return rows[0] ?? null
  })
  if (!where) throw new McpToolFailure('not_found', `The document ${input.document} was not found, or you cannot open it.`)
  await checkTurnWrite(deps, ctx, { orgId: found.org.id, projectId: found.hit.projectId })
  // SSK-2.2: a turn suggests on a kind of document once it read the skills tied to it (turn-rules.ts)
  await checkTurnRules(deps, ctx, { orgId: found.org.id, projectId: found.hit.projectId, action: writingOf(deps, ctx, found.org.id, found.hit.kind) })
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
  // DPH-4: a rule that it adds without a source says so on the page
  const unnamed = found.hit.kind === 'feature' && input.text !== undefined ? await inOrg(deps, ctx, found.org, 'suggest_spec_change', (tx) => reasonWithoutSource(deps, ctx, tx, found.hit.projectId)) : null
  const sources: SuggestedSources | undefined = items.length > 0 || unnamed !== null ? { strict: true, items, ...(unnamed === null ? {} : { unnamed }) } : undefined
  const ids = await suggestedRuleIds(deps, ctx, found.org.id, found.hit, input.text, input.insteadOf)
  let gone: string[] = []
  const chatId = agentTurnOf(ctx)?.chatId
  // a replacement that is made anew takes the place of the one before (`supersedeOwn`)
  const same = chatId && input.kind === 'insert' ? ['chat-insert', chatId, found.hit.id, input.quote ?? null, (input.text ?? '').trim(), answers ?? null, kept] : null
  const make = async (run: (id?: string) => Promise<MadeSuggestion>) => {
    try {
      return await refusingRuleIds(deps, found.org.id, found.hit.projectId, ids, () =>
        withTurnWrite(deps, ctx, write, async () => {
          gone = input.insteadOf ? await takeBack(env, ctx, found.org.id, found.hit.id, input.insteadOf) : []
          return refusingSources(kept, () => answeringThread(answers, () => (same ? madeOnce(env, ctx, found.org.id, found.hit.id, same, run) : run())))
        }, (out) => !('there' in out)),
      )
    } catch (err) {
      throw gone.length > 0 && err instanceof McpToolFailure ? new McpToolFailure(err.code, `${err.message} ${GONE}`, err.details) : err
    }
  }
  let ownLines = false
  const made =
    input.quote === undefined
      ? await make((id) => appendAtEnd(env, ctx, found.org.id, found.hit.id, input.text ?? '', input.note, { id, answersThread: answers, sources, ids }))
      : await make((id) => {
          const q = input.quote!
          const quote = { exact: q.exact, ...(q.prefix !== undefined ? { prefix: q.prefix } : {}), ...(q.suffix !== undefined ? { suffix: q.suffix } : {}) }
          // AGT-2: a quote copied with its Markdown marks is looked for without them too (quote-forms.ts); a
          // replacement goes to the quote's level, an inserted text stays as written
          const forms = quoteForms(quote, input.kind === 'replace' ? input.text : undefined)
          return firstFoundForm(forms.length > 0 ? forms : [{ quote }], async (form) => {
            // #1240: a text with lines of its own (a further criterion) goes beside the quoted block, not into it
            const asLines = input.kind === 'delete' || input.text === undefined ? 'inline' : await newLinesAt(env, ctx, found.org.id, found.hit.id, { ...input, kind: input.kind, text: input.text }, form, { ...(id ? { id } : {}), ...(sources ? { sources } : {}), ...(ids ? { check: ids.check } : {}) })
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
                ...(input.text !== undefined ? { text: form.text ?? (input.kind === 'insert' ? insertedAfter(form.quote.exact, input.text) : input.text) } : {}),
                note: input.note,
                ...(answers !== undefined ? { answersThreadId: answers } : {}),
              },
              sources,
              id,
              ids?.check,
            )
          })
        })
  // TIM-1: what an answer writes into a page that exists is counted for its person and for its next part
  const turn = agentTurnOf(ctx)
  // each spec has a document "Requirements": the page is known by the name of its spec
  const pageTitle = where.specTitle === null ? where.title : kind === 'requirements' || kind === 'bugfix' ? where.specTitle : `${where.specTitle}: ${where.title}`
  const { written, shallow } =
    turn && input.text !== undefined && kind !== 'knowledge' && isDeep
      ? await inOrg(deps, ctx, found.org, 'suggest_spec_change', async (tx) => ({
          written: await notePiece(tx, turn, { page: { documentId: found.hit.id }, title: pageTitle, kind, text: await withItsHeading(tx, found.hit.id, input.quote?.exact, input.text!), whole: false, outline: input.outline }),
          // DPH-4: what the requirements that it brings do not say yet
          shallow: await depthOfSuggested(tx, found.hit.projectId, { text: input.text!, kind, replaced: input.kind === 'insert' ? null : (input.quote?.exact ?? ''), said: input.cases, insteadOf: input.insteadOf }),
        }))
      : { written: null, shallow: '' }
  const left = (written ? leftNote(titlesLeft(written)) : '') + shallow + (page && input.text ? await linesNote(deps, ctx, { orgId: found.org.id, projectId: found.hit.projectId }, input.text) : '')
  const urlOf = (id: string) => `${documentUrl(deps, found.org.slug, where.projectKey, where.specSlug, found.hit.kind, found.hit.id, where.name)}?suggestion=${id}`
  if ('there' in made)
    return {
      result: { suggestion: { id: made.there, status: 'pending' as const, url: urlOf(made.there) } },
      text: `This chat suggested exactly this text at this place already, so it was not suggested a second time: it waits for a person to accept it: ${urlOf(made.there)}. To change it, name its id in insteadOf.${left}`,
    }
  const s = suggestionJson(made.row)
  const url = urlOf(s.id)
  const what = input.quote === undefined ? 'an addition at the end' : ownLines && input.kind === 'insert' ? 'new lines after the quoted passage' : `a change (${input.kind})`
  const resolves = s.answersThreadId ? `; accepting it resolves the comment thread ${s.answersThreadId}` : ''
  // DPH-8: the lines of pictures and notes that this text rests on
  const onLines = sourcesKept ? named.flatMap((source) => (source.taken ? [{ line: source.taken, anchor: source.anchor }] : [])) : []
  const linesSaid = onLines.length > 0 ? await inOrg(deps, ctx, found.org, 'suggest_spec_change', (tx) => noteLinesWritten(tx, turn?.chatId, onLines, { title: pageTitle, documentId: found.hit.id })) : ''
  const said = [
    supersededNote(made.superseded.length + gone.length),
    sources ? sourcesNote(made.sources, kept) : '',
    uncheckedNote(lines.unchecked),
    named.length > 0 && !sourcesKept ? SOURCES_OFF_NOTE : '',
    evidence.length > 0 && !evidenceKept ? EVIDENCE_OFF_NOTE : '',
    states.kept ? '' : STATES_OFF_NOTE,
    linesSaid,
    markers,
    left,
  ].join('')
  const elsewhere = input.kind === 'replace' && input.quote && input.text !== undefined && kind !== 'knowledge' ? await placesOfOldValue(deps, ctx, found, { documentId: found.hit.id, before: input.quote.exact, after: input.text }) : ''
  return { result: { suggestion: { id: s.id, status: s.status, url } }, text: `Suggested ${what} to the ${found.hit.kind} document; it waits for a person to accept it${resolves}: ${url}${said ? `.${said}` : ''}${elsewhere && `\n\n${elsewhere}`}` }
}

/** The text with the heading that it goes under, when it begins without one: words that take the place of a line below "Overview" are its overview. */
async function withItsHeading(tx: OrgTx, documentId: string, quote: string | undefined, text: string): Promise<string> {
  if (quote === undefined || STARTS_WITH_HEADING.test(text.trimStart())) return text
  const [row] = await tx.named('mcp.suggest.heading')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
  const heading = row ? headingOver(row.markdown, quote) : ''
  return /^#{1,2} /.test(heading) ? `${heading}\n\n${text}` : text
}

/** SOU-3: where else the value stands that this suggestion takes away. The suggestion is made by now, so nothing here refuses the call. */
async function placesOfOldValue(deps: McpToolDeps, ctx: McpToolContext, found: { org: McpOrganisation; hit: { projectId: string } }, text: SuggestedText): Promise<string> {
  const who = { orgId: found.org.id, userId: ctx.principal.userId }
  if (!fullDepthOn(deps.app.flags, who.orgId, who.userId)) return ''
  try {
    return await inOrg(deps, ctx, found.org, 'suggest_spec_change.elsewhere', (tx) => otherPlacesNote(tx, { ...text, projectId: found.hit.projectId, userId: who.userId, testsOn: deps.app.flags.isEnabled('specs.tests', who) }))
  } catch (err) {
    ctx.log.warn('The other places of a changed value could not be read', { event: 'mcp.suggest_spec_change.elsewhere_failed', project_id: found.hit.projectId, err })
    return ''
  }
}

/**
 * Makes the suggestion that `same` names unless it waits already, with an id of what it says: two calls at the same moment get the
 * same one, and the document takes its marks once. One that was decided or taken back is made again.
 */
async function madeOnce(env: SuggestionsEnv, ctx: McpToolContext, orgId: string, documentId: string, same: readonly unknown[], run: (id?: string) => Promise<MadeSuggestion>): Promise<MadeSuggestion | { there: string }> {
  const { waiting, free } = await madeSuggestions(env.db, { orgId, userId: ctx.principal.userId }, same)
  if (waiting) return { there: waiting }
  if (!free) return run()
  try {
    return await run(free)
  } catch (err) {
    // the other call has written it, and its record may come in a moment
    let isThere = false
    await (env.readLiveDocument ?? readLiveDocument)(orgId, documentId, ({ doc, adapter, kind }) => {
      isThere = suggestionsIn(adapter.read(doc, kind), free).has(free)
    })
    if (isThere) return { there: free }
    throw err
  }
}

const GONE = 'What you named in insteadOf is withdrawn already: call again with the same ids, or say in your answer that it is gone.'

/** The suggestions named in `insteadOf` go before the new one is made; one that is not the caller's, or is decided, refuses the call. */
async function takeBack(env: SuggestionsEnv, ctx: McpToolContext, orgId: string, documentId: string, ids: readonly string[]): Promise<string[]> {
  const out = await withdrawOwn(env, changeActorOf(ctx), orgId, documentId, ids)
  if ('withdrawn' in out) return out.withdrawn
  const why = out.refused === 'decided' ? 'was accepted or rejected meanwhile, so read the document again' : 'is not a suggestion of yours in this document: only the person who made one, or their agent, takes it back'
  throw new McpToolFailure('invalid_input', `insteadOf: ${out.id} ${why}. Nothing was suggested or withdrawn.`)
}

/** #1345: a later change of this chat to the same text takes the place of its earlier one. */
function supersededNote(count: number): string {
  if (count === 0) return ''
  return ` It takes the place of ${count === 1 ? 'the suggestion you made' : `${count} suggestions you made`} for this text before, which ${count === 1 ? 'is' : 'are'} withdrawn: nobody has to choose between them. If something in ${count === 1 ? 'it' : 'them'} should stay, suggest this text again with it.`
}

/** What a trial says that the agent can correct. The rest is said when the call is made: rights, limits and switches may change until then. */
const TO_CORRECT: ReadonlySet<string> = new Set(['rules_not_read', 'source_refused', 'anchor_not_found', 'anchor_ambiguous', 'invalid_input', 'validation_failed', 'secret_found', 'too_large'])

export const suggestSpecChangeTool = defineSpecsTool('suggest_spec_change', (deps, given, ctx) => suggest(deps, given, ctx, suggestionsEnvOf(deps)), {
  // a call that waits for a person (AUTO-1.2's Confirm, TRC-9's restricted files) is tried first, without writing anything: a
  // skill of the project that was not read, a quote that is not in its file, a place that the document will not have. The
  // agent can still correct it; the person who says yes cannot
  async beforeHold(deps, given, ctx) {
    // a trial takes nothing back, and without that the place is not the one it will have
    if (given.insteadOf) return
    try {
      await suggest(deps, given, ctx, trialEnv(suggestionsEnvOf(deps)))
    } catch (err) {
      if (err instanceof SuggestionTrialDone) return
      if ((err instanceof McpToolFailure || err instanceof ApiError) && TO_CORRECT.has(err.code)) throw err
      if (!(err instanceof McpToolFailure || err instanceof ApiError)) throw err
    }
  },
})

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
async function appendAtEnd(env: SuggestionsEnv, ctx: Parameters<typeof changeActorOf>[0], orgId: string, documentId: string, text: string, note: string, { id, answersThread, sources, ids }: { id: string | undefined; answersThread: string | undefined; sources: SuggestedSources | undefined; ids: SuggestedRuleIds | null }) {
  if (Buffer.byteLength(text, 'utf8') > SUGGESTION_LIMITS.textBytes) throw new McpToolFailure('invalid_input', `text: is longer than ${SUGGESTION_LIMITS.textBytes} bytes.`)
  const out = await createBlockSuggestion(env, changeActorOf(ctx), orgId, documentId, {
    place: (doc) => ({ from: doc.content.size, to: doc.content.size, markdown: text }),
    note,
    ...(id ? { id } : {}),
    ...(answersThread !== undefined ? { answersThreadId: answersThread } : {}),
    ...(sources ? { sources } : {}),
    ...(ids ? { check: ids.check } : {}),
  })
  if ('skipped' in out) throw new McpToolFailure('invalid_input', NOT_PLACED[out.skipped])
  return out
}
