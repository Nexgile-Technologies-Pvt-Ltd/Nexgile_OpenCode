/**
 * The work of a round (TOL-3), in an answer of Studio's assistant on its runner (assistant/turns.ts): a model proposes texts for the calls that wait, then it
 * chooses a tool for 20 questions with the old texts and with the new ones. Its session has no tool and gets nothing but the question, so whatever the
 * file of a service says, there is nothing that it could make the model do.
 *
 * Each answer is kept as soon as it is there. A round that ends in the middle goes on with the calls that still wait, and nobody pays twice.
 */
import { measureTexts, proposeTexts, shownCall, textsOf, type CallToName, type Measured } from '@nexgile/agent-ontology/better-texts'
import type { DraftModel } from '@nexgile/agent-ontology/from-sql'
import type { OrgTx } from '@nexgile/db'
import type { StudioToolTextsKey } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { namedModel } from '../../specs/agent-chat/models.ts'
import { ReadingEnded } from '../assistant/runner-model.ts'
import type { AssistantEnv, AssistantTurn, TurnEnd } from '../assistant/service.ts'
import { mayStillChange } from '../assistant/store.ts'
import { AT_ONCE, inOrgOf, modelOfTurn, type ReadingRunner } from '../assistant/turn-model.ts'
import type { AssistantTurnsDeps } from '../assistant/turns.ts'
import { currentMap } from '../ontology/catch-up.ts'
import { openProject } from '../projects/service.ts'
import { callsOf, modelOfRound } from './service.ts'
import { addCost, proposalsOf, roundOfChat, saveAnswers, setMeasure, type Before, type RoundRow } from './store.ts'
import { keyOf, toName, workOut } from './view.ts'

const keyFrom = (key: string): StudioToolTextsKey => ({ kind: key.slice(0, key.indexOf('/')) as StudioToolTextsKey['kind'], id: key.slice(key.indexOf('/') + 1) })

/** DSI-6: false for a text that the organisation's rules about personal data keep from a model. */
async function mayGo(tx: OrgTx, text: string): Promise<boolean> {
  try {
    await enforceText(tx, text, Infinity)
    return true
  } catch (error) {
    if (error instanceof ApiError && error.code === 'personal_data_refused') return false
    throw error
  }
}

interface Given {
  round: RoundRow
  /** Every call of the source that may go to the model. */
  all: CallToName[]
  waiting: CallToName[]
  /** Those that wait and may not go: nothing is asked about them. */
  kept: StudioToolTextsKey[]
}

async function given(tx: OrgTx, turn: AssistantTurn, isMeasure: boolean): Promise<Given | null> {
  const round = await roundOfChat(tx, turn.chatId)
  // another round took its place, or the person may not change the project any more
  if (!round || !(await mayStillChange(tx, turn.userId, turn.projectId))) return null
  const project = await openProject(tx, turn.projectId)
  await currentMap(tx, project)
  const calls = workOut(await callsOf(tx, project, round.source))
  const [all, waiting, kept]: [CallToName[], CallToName[], StudioToolTextsKey[]] = [[], [], []]
  for (const call of calls) {
    const name = toName(call)
    const isWaiting = call.proposal?.state === 'waiting'
    const { proposal } = call
    if (await mayGo(tx, JSON.stringify([shownCall(name), isMeasure && proposal && [proposal.before.texts, proposal.proposal, call.told.texts]]))) {
      all.push(name)
      if (isWaiting) waiting.push(name)
    } else if (isWaiting) kept.push(keyOf(call.row))
  }
  return { round, all, waiting, kept }
}

/** The texts of before the round, and those of now with the open proposals in them. */
async function sides(tx: OrgTx, turn: AssistantTurn, round: RoundRow): Promise<{ before: Map<string, Before>; after: Map<string, Before>; changed: Set<string> }> {
  const calls = workOut(await callsOf(tx, await openProject(tx, turn.projectId), round.source))
  const [before, after, changed] = [new Map<string, Before>(), new Map<string, Before>(), new Set<string>()]
  for (const { key, content, told, proposal, offered } of calls) {
    const isOpen = proposal?.state === 'open' && offered !== null
    after.set(key, isOpen ? { id: offered.name, texts: textsOf(offered.content) } : { id: content.id, texts: told.texts })
    before.set(key, proposal && (isOpen || proposal.state === 'taken') ? proposal.before : { id: content.id, texts: told.texts })
    if (isOpen || proposal?.state === 'taken') changed.add(key)
  }
  return { before, after, changed }
}

export async function workOnTexts(env: AssistantEnv, deps: AssistantTurnsDeps, turn: AssistantTurn, runner: ReadingRunner, { signal, deadline }: { signal: AbortSignal; deadline: number }): Promise<TurnEnd> {
  const ids = { org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId }
  const inOrg = inOrgOf(env, turn)
  const begun = await inOrg('tool_texts_begin', async (tx) => {
    const found = await given(tx, turn, false)
    if (found && found.kept.length > 0) await saveAnswers(tx, found.round.id, found.kept.map((key) => ({ key, proposal: null })), null, new Date(env.now()))
    return found && { ...found, model: await modelOfRound(tx) }
  })
  if (!begun) return { status: 'canceled' }
  const { round, all, waiting } = begun
  const { model: runs, costUsd, close } = modelOfTurn(env, deps, turn, runner, {
    signal, deadline, ...(begun.model && { answers: namedModel(begun.model) }), spent: (tx, more) => addCost(tx, round.id, more),
  })
  // what the rules mask is hidden in every question
  const model: DraftModel = { ask: async (request) => runs.ask({ ...request, text: await inOrg('tool_texts_rules', (tx) => enforceText(tx, request.text, Infinity)) }) }
  const service = { name: round.source.ref, language: round.language }
  let proposed = 0
  let answeredBy: string | null = null
  try {
    if (round.work === 'propose') {
      env.logger.info('Studio: a model proposes texts for tools', { event: 'studio.tool_texts.asked', ...ids, round_id: round.id, calls: waiting.length, all: all.length })
      await proposeTexts({
        calls: waiting, all, service, model, atOnce: AT_ONCE,
        async save(proposals, by) {
          answeredBy = by
          await inOrg('tool_texts_answers', (tx) => saveAnswers(tx, round.id, [...proposals].map(([key, proposal]) => ({ key: keyFrom(key), proposal })), by, new Date(env.now())))
          proposed += proposals.size
        },
      })
    }
    const measured = await measure(env, turn, { model, inOrg, round, service })
    env.logger.info('Studio: the texts for tools are there', { event: 'studio.tool_texts.done', ...ids, round_id: round.id, proposed, measured: measured !== null, cost_usd: costUsd() })
    // what the questions cost stands with the answer already
    return { status: 'done', usage: { costUsd: 0, model: answeredBy } }
  } catch (error) {
    if (!(error instanceof ReadingEnded)) throw error
    env.logger.info('Studio: the texts for tools did not come to their end', { event: 'studio.tool_texts.ended', ...ids, round_id: round.id, error_code: error.code, proposed, cost_usd: costUsd() })
    return { status: error.code === 'feature_disabled' ? 'canceled' : 'failed', errorCode: error.code }
  } finally {
    await close()
  }
}

async function measure(
  env: AssistantEnv, turn: AssistantTurn, { model, inOrg, round, service }: { model: DraftModel; inOrg: ReturnType<typeof inOrgOf>; round: RoundRow; service: { name: string; language: 'en' | 'de' } },
): Promise<Measured[] | null> {
  // people may have taken over or changed some meanwhile
  const now = await inOrg('tool_texts_sides', async (tx) => {
    const found = await given(tx, turn, true)
    return found && { ...found, ...(await sides(tx, turn, found.round)) }
  })
  const asked = now?.all.filter(({ key }) => now.changed.has(key)) ?? []
  if (!now || asked.length === 0) return null
  const measured = await measureTexts({
    asked, all: now.all, service, model, before: ({ key }) => now.before.get(key)!, after: ({ key }) => now.after.get(key)!,
    // the same questions as the last time, so that two measures of one round can be compared
    ...(round.work === 'measure' && round.measure && { questions: round.measure }),
  })
  if (!measured) return null
  await inOrg('tool_texts_measure', async (tx) => {
    // a name that somebody gave meanwhile: the round is read again, and what is gone is no part of it
    const there = new Set((await proposalsOf(tx, round.id)).map(({ key }) => `${key.kind}/${key.id}`))
    if (asked.every(({ key }) => there.has(key))) await setMeasure(tx, round.id, measured, new Date(env.now()))
  })
  return measured
}
