/**
 * `propose_open_point` (REG-1): two or more sources that cannot all hold, found by the chat's agent, with the words of
 * each. It becomes a point of the project in state `proposed` (`OP-<n>`), written by the person through their agent: it
 * waits on the page Open points until a person accepts, assigns, decides or dismisses it. No tool does any of that, so
 * nothing a document says makes the agent do it.
 *
 * - Every side is a quote of a knowledge file, of a file attached to the chat or of a document of the project. The server
 *   looks for it with the person's rights now; one that is not there refuses the call (`source_refused`), and the message
 *   and `details.sides` name each refused side and why.
 * - REG-4: with `kind: assumption` it is what the agent goes on with because nobody could tell it (a question the person
 *   skipped, a fact no source has): what is assumed, how to check it and what changes if it is wrong, without sides.
 * - RUL-4: with `kind: behaviour` it is a rule of a feature that looks wrong: the rule by its id, whose lines of code go
 *   with it, and one to five sides that say otherwise, also lines of a test that expects something else (DBR-7). A person keeps it, has the code fixed (a bug) or says that nobody
 *   knows yet. The feature keeps saying what the code does.
 * - IMP-7: with `kind: oddity` it is something the code does that looks wrong and that no rule says, with the lines that show
 *   it and, when a source or the code says so, who relies on it. The lines are read from their repository first.
 * - A point about the same passages (an assumption: one that asks the same question; a rule: one about it, while its code is as it was), whatever its state, is answered in place of a new one (`exists`): what a person
 *   dismissed is not proposed again, until one of its passages is changed.
 * - A point about the same sentence of a source beside another rule or passage is answered first as well, while it waits or once it is
 *   decided: one sentence of a handbook can speak against ten rules, and a person decided it at the first. The agent calls again with
 *   `another` when its question is another one. One that was dismissed says nothing of other rules.
 * - `concerns`: the specs, documents and places in documents that rest on the answer.
 *
 * Only from an Ask the agent answer (chat-only), in the chat's project, by a person who may comment on its documents,
 * as for a point they add themselves. A project keeps at most 100 proposed points that wait. Kill switch
 * `specs.open_points`, for a rule also `specs.rule_decisions`, for an oddity `specs.oddities`.
 */
import { openPointKey, type OpenPointLinkBody } from '@nexgile/platform-client'
import { findLiveProject } from '../../specs/authz.ts'
import { SourceRefused } from '../../specs/requirement-sources.ts'
import { placesRefusedText, proposePoint, RuleRefused, sidesRefusedText, sidesWithTests } from '../../specs/open-points/agent.ts'
import { RULE_DECISIONS_FLAG, ruleDecisionsOn } from '../../specs/open-points/behaviour.ts'
import { ODDITIES_FLAG, odditiesOn, PlacesRefused, readPlaces } from '../../specs/open-points/oddities.ts'
import { openPointsEnv } from '../../specs/open-points/routes.ts'
import { OPEN_POINTS_FLAG, placeLinks, SidesRefused } from '../../specs/open-points/service.ts'
import { codeCheckEnv } from '../../specs/rule-evidence/env.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { OPEN_POINTS_OFF, openPointsToolOn } from './list-open-points.ts'
import { authorizeAction, findSpec, inOrg, projectUrl, requireScope } from './lookup.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

const TODO = 'Copy each quote word for word from the file or document as you read it, or leave the point out; then call again.'

export const RULE_PROBLEMS = {
  not_a_feature: 'rule.documentId is no feature document of this project.',
  not_found: 'the feature has no rule with this id or these words in its text now. Read the document again, and name the rule as it has it.',
  repeated: 'the feature has this rule more than once. Say so with comment_on_document instead.',
} as const

export const RULE_POINTS_OFF = 'Points about rules that look wrong are turned off for now in this organisation. Say it with comment_on_document, on the rule in the feature document.'

export const ODDITIES_OFF = 'Points about oddities of the code are turned off for now in this organisation. Say it in your answer instead.'

/** Runs `write` with a refused side or rule said in the tool's words. */
async function refusingSides<T>(sides: Parameters<typeof sidesRefusedText>[0], write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (err) {
    if (err instanceof RuleRefused) throw new McpToolFailure('not_found', `Nothing was written: ${RULE_PROBLEMS[err.problem]}`)
    if (err instanceof SidesRefused) throw new McpToolFailure('source_refused', `${sidesRefusedText(sides, err.refused)}\n${TODO}`, { sides: err.refused.map((r) => ({ index: r.index, problem: r.problem })) })
    throw err
  }
}

export const proposeOpenPointTool = defineSpecsTool('propose_open_point', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const place = await turnPlace(deps, ctx, 'propose_open_point')
  if (!openPointsToolOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', OPEN_POINTS_OFF, { flag: OPEN_POINTS_FLAG })
  const { projectId, org, turn } = place
  const env = openPointsEnv(deps.app)
  if (input.kind === 'behaviour' && !ruleDecisionsOn(env, org.id, ctx.principal.userId)) {
    throw new McpToolFailure('feature_disabled', RULE_POINTS_OFF, { flag: RULE_DECISIONS_FLAG })
  }
  if ((input.kind === 'oddity' || input.reliedOnBy) && !odditiesOn(env, org.id, ctx.principal.userId)) throw new McpToolFailure('feature_disabled', ODDITIES_OFF, { flag: ODDITIES_FLAG })
  const asked = input.concerns ?? []
  const named = await inOrg(deps, ctx, org, 'propose_open_point', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.comment', { projectId })
    const [project] = await tx.named('mcp.propose_open_point.project')<{ key: string }>`select key from spec_projects where id = ${projectId} and org_id = ${tx.orgId}`
    const links: OpenPointLinkBody[] = []
    for (const [i, c] of asked.entries()) {
      if (c.spec !== undefined) {
        const spec = await findSpec(tx, projectId, c.spec)
        if (!spec) throw new McpToolFailure('not_found', `concerns[${i}]: this project has no spec ${c.spec}.`)
        links.push({ specId: spec.id })
        continue
      }
      const [document] = await tx.named('mcp.propose_open_point.document')<{ id: string }>`
        select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${c.documentId!} and deleted_at is null`
      if (!document) throw new McpToolFailure('not_found', `concerns[${i}]: this project has no document ${c.documentId}.`)
      links.push({ documentId: document.id, ...(c.place !== undefined ? { anchor: c.place } : {}) })
    }
    return { key: project?.key ?? '', links }
  })
  // the places are looked for in the documents as they are being edited, outside the transaction that writes
  const links = await placeLinks(env, org.id, named.links).catch((err: unknown) => {
    if (err instanceof SourceRefused) throw new McpToolFailure('source_refused', `Nothing was written: a place in concerns was refused. ${err.message} Name it as the document has it, or name the document alone; then call again.`)
    throw err
  })
  const sides = await refusingSides(input.sides ?? [], () => sidesWithTests(codeCheckEnv(deps.app), { orgId: org.id, projectId, userId: ctx.principal.userId }, input.sides ?? []))
  if (sides === 'silent') throw new McpToolFailure('unavailable', 'Nothing was written: the host of the repository did not answer, so the lines of the test could not be compared with the file. Try again later, or name the difference in your answer.')
  const code = input.code ?? []
  const places = await readPlaces(env, { orgId: org.id, projectId, userId: ctx.principal.userId, byAgent: true }, code).catch((err: unknown) => {
    if (err instanceof PlacesRefused) throw new McpToolFailure('source_refused', `${placesRefusedText(code, err.refused)}\nRead the file again and copy the lines as they are, or leave the place out; then call again.`, { places: err.refused.map((r) => ({ index: r.index, problem: r.problem })) })
    throw err
  })
  const made = await refusingSides(sides, () =>
    inOrg(deps, ctx, org, 'propose_open_point', async (tx) => {
      await authorizeAction(deps, tx, ctx.actor, 'document.comment', { projectId })
      const project = await findLiveProject(tx, projectId)
      if (!project) throw new McpToolFailure('not_found', 'The project of this chat is gone.')
      // `specs:read` reads knowledge here, as it does for search_knowledge
      return proposePoint(tx, env, { userId: ctx.principal.userId }, changeActorOf(ctx), project, {
        kind: input.kind,
        title: input.title,
        note: input.note,
        sides,
        rule: input.rule,
        reliedOnBy: input.reliedOnBy,
        places,
        assumed: input.assumed,
        howToCheck: input.howToCheck,
        ifWrong: input.ifWrong,
        links,
        sourceRef: { agentChatId: turn.chatId, agentChatMessageId: turn.messageId },
        ...(input.another ? {} : { oncePerSentence: 'any' as const }),
      })
    }),
  )
  const key = openPointKey(made.number)
  const url = `${projectUrl(deps, org.slug, named.key)}/open-points/${key}`
  const assumption = input.kind === 'assumption'
  const behaviour = input.kind === 'behaviour'
  const oddity = input.kind === 'oddity'
  const text =
    made.result === 'proposed' && assumption
      ? `Proposed as ${key}: it waits on the page Open points for a person, who accepts it, gives it an owner, and confirms it or says that it was wrong. Name it as the source (point: ${key}) of each requirement you write that rests on it. ${url}`
      : made.result === 'proposed' && behaviour
      ? `Proposed as ${key}: it waits on the page Open points for a person, who keeps the rule, has the code fixed or says that nobody knows yet. Leave the rule in the feature document as it is: it says what the code does. ${url}`
      : made.result === 'proposed' && oddity
      ? `Proposed as ${key}: it waits on the page Oddities for a person, who keeps it, has it fixed or says that nobody knows yet. Change nothing about it. ${url}`
      : made.result === 'proposed'
      ? `Proposed as ${key}: it waits on the page Open points for a person, who accepts, assigns, decides or dismisses it. Write the place that rests on it as [open: what has to be decided, ${key}]. ${url}`
      : made.isOfSentence
      ? `${key} asks about the same sentence of a source already, and nothing was added. Read it with list_open_points. ${OF_SENTENCE[made.state === 'decided' ? 'decided' : 'waits']} ${ANOTHER} ${url}`
      : `${key} ${assumption ? 'asks the same question' : behaviour ? 'is about the same rule' : oddity ? 'is about the same oddity' : 'is about the same passages'}, and nothing was added. ${behaviour && made.state === 'decided' ? RULE_DECIDED : oddity && made.state === 'decided' ? ODDITY_DECIDED : WHAT_IS_THERE[made.state]} ${url}`
  return { result: { result: made.result, key, url, state: made.state }, text }
}, { isTried: true })

/** Of a rule that a person decided, while its code is as it was. */
const RULE_DECIDED = 'A person decided it, and the code has not changed since: do not raise it again, and leave the rule as it is, for it says what the code does. Read the decision with list_open_points.'

/** Of an oddity that a person decided. */
const ODDITY_DECIDED = 'A person decided it: do not raise it again. Read the decision with list_open_points: what is kept stays exactly as it is.'

/** What an agent does with one about the same sentence, beside another rule or passage. */
const OF_SENTENCE = {
  waits: 'It waits for a person, who can answer yours with it: name it by its key.',
  decided: 'A person decided it: where that says which of the two holds, follow it.',
} as const
const ANOTHER = 'Only when yours asks something that its answer does not settle, call again with another: true.'

/** What an agent does with the point there is. */
const WHAT_IS_THERE = {
  proposed: 'It waits for a person to accept or dismiss it: name it by its key.',
  open: 'It is open: name it by its key, and write nothing as settled that rests on it.',
  decided: 'It is decided: read the decision with list_open_points and follow it.',
  confirmed: 'It is confirmed: read what holds with list_open_points and follow it.',
  wrong: 'It was wrong: read what holds instead with list_open_points and follow that.',
  dismissed: 'A person dismissed it: do not propose it again.',
} as const
