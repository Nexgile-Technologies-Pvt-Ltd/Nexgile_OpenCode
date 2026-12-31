/**
 * After an agent wrote requirements, a second one looks whether they are complete and has the gaps filled (DPH-5). A person who reads the page waits
 * for it, so a run does too: before it presses **Create** on the cards, and after suggestions came into a page. Each look is a request of its own,
 * with its time and its cost, so that it can be compared with the writing.
 */
import type { AgentChatMessage, DepthCheck } from '@nexgile/platform-client'
import { headWords, isAtWork, isLookedAt } from '../../../apps/web/src/specs/depth-check/words.ts'
import type { RunRequest } from './state.ts'
import { Failed, goOn, refusalOf, wordsOf, type World } from './world.ts'

const LOOK_MS = 3_000
/** A look begins within seconds after the answer. After so long none comes. */
const BEGINS_WITHIN_MS = 30_000
/** So long after a suggestion its look has begun */
const TOGETHER_MS = 12_000
/** Longer than its own limit of time lets it work */
const MINUTES = 60

const isOn = (w: World): boolean => w.switches.includes('specs.full_depth')
/** A limit ended it, and not a mistake. */
const LIMITS: ReadonlySet<string> = new Set(['cost_limit', 'daily_limit', 'timeout'])

function endedAs({ state, reason, added, changed, questions, told }: DepthCheck): RunRequest['ended'] {
  if (state === 'done') return added + changed + questions + told > 0 ? 'written' : 'answered'
  return state === 'stopped' || (reason !== null && LIMITS.has(reason)) ? 'stopped' : 'failed'
}

const idOf = (check: DepthCheck): string => `check:${check.id}`

function keepLook(w: World, check: DepthCheck): void {
  const isDone = check.state === 'done'
  const why = isDone ? null : headWords(check, (key, values) => wordsOf(key, values as Record<string, string | number>))
  const request: RunRequest = {
    id: idOf(check),
    what: `Look whether ${check.requirements} requirements are complete`,
    ended: endedAs(check),
    why,
    code: isDone ? null : (check.reason ?? 'canceled'),
    seconds: Math.max(0, Math.round(((check.endedAt ? Date.parse(check.endedAt) : w.now()) - Date.parse(check.startedAt)) / 1_000)),
    usd: check.costUsd ?? 0,
    steps: [],
  }
  w.part.requests = [...w.part.requests.filter((r) => r.id !== request.id), request]
  w.save()
  const found = `${check.added} criteria added, ${check.changed} changed, ${check.questions + check.told} questions, ${check.missing + check.notLooked} cases still open`
  w.say(`${request.what}: ${[found, why].filter(Boolean).join('; ')}, ${(request.seconds / 60).toFixed(1)} min, $${request.usd.toFixed(2)}`)
}

/** Waits until a look is over, and keeps it. When the money is gone or a person stops, the look is ended first. */
async function untilOver(w: World, first: DepthCheck): Promise<void> {
  const params = { orgId: w.orgId, checkId: first.id }
  const begun = w.now()
  let check = first
  let stop: unknown = null
  while (isAtWork(check) && !stop) {
    try {
      goOn(w)
      if (w.now() - begun > MINUTES * 60_000) throw new Failed(`The look whether the pages are complete did not end within ${MINUTES} minutes`)
      await w.sleep(LOOK_MS)
      check = (await w.api.call('specs.depthCheck.get', { params })).check
    } catch (error) {
      stop = error
      check = await w.api.call('specs.depthCheck.stop', { params, body: {} })
    }
  }
  keepLook(w, check)
  if (stop) throw stop
}

/** The answer with what a second agent added to its cards, once that is over. An answer without requirements comes back as it is. */
export async function untilLookedAt(w: World, chatId: string, answer: AgentChatMessage): Promise<AgentChatMessage> {
  if (!isOn(w) || !answer.proposals.some(isLookedAt)) return answer
  const read = async () => (await w.api.call('specs.agentChats.get', { params: { orgId: w.orgId, chatId } })).messages.find((m) => m.id === answer.id) ?? answer
  const begun = w.now()
  let now = await read()
  while (!now.depth && w.now() - begun < BEGINS_WITHIN_MS) {
    await w.sleep(LOOK_MS)
    now = await read()
  }
  if (!now.depth) return now
  await untilOver(w, now.depth)
  return read()
}

/** Waits for the looks at the pages in which an agent suggested something, so that what they add is accepted with it. */
export async function untilPagesLookedAt(w: World, projectId: string): Promise<void> {
  if (!isOn(w)) return
  const waiting = async () => (await w.api.call('specs.suggestions.pendingDocuments', { params: { orgId: w.orgId, projectId }, query: {} })).documents.map((d) => d.documentId)
  if ((await waiting()).length === 0) return
  // what is suggested one after another is looked at together
  await w.sleep(TOGETHER_MS)
  for (const documentId of await waiting()) {
    const check = await w.api.call('specs.depthCheck.ofDocument', { params: { orgId: w.orgId, documentId } }).then((d) => d.check, (error: unknown) => {
      // a page of another kind has no requirements
      if (refusalOf(error).code === 'not_found') return null
      throw error
    })
    if (check && !w.part.requests.some((r) => r.id === idOf(check))) await untilOver(w, check)
  }
}
