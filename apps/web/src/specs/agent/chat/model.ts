/**
 * Ask the agent on the page (SAG-09 step 8) without React: the words of a refused request and of an answer that did
 * not end `done`. Every refusal has its sentence under `specs.agent.chat.errors.*` (step 11), or SAG-01's agent words
 * where they mean the same (the runner, the network, the session).
 */
import { AGENT_CHAT_LIMITS, ERROR_CODES, type AgentChatMessage } from '@nexgile/platform-client'
import { outOfItsPlace } from '@nexgile/ui/from-right'
import { codeOf, detailString, invalidFields, invalidPaths, isHandledBySession, reasonOf, retryAfterOf, statusOf } from '../../../shell/errors'
import { agentProblem, DAY_COST_RAISABLE, raisable, type AgentProblem } from '../model'
import { moneyWords, limitWords, refusalWords } from '../../refusal-words'
import { visibleAnswerText } from './answer'

/** The chat routes' own refusals, with the sentence `ERROR_CODES` names for each. */
const CHAT_CODES = ['turn_in_progress', 'chat_full', 'proposal_applied', 'confirmation_required', 'questions_closed', 'chat_empty', 'summary_closed'] as const

/**
 * AGT-7: a model the chat may no longer name (the organisation's Allowed models or its shared connections changed
 * since the list was read), or choosing a model turned off; null for any other refusal.
 */
export function modelProblem(error: unknown): AgentProblem | null {
  const code = codeOf(error)
  if (code === 'validation_failed' && invalidFields(error).includes('model')) return { key: 'specs.agent.chat.model.notAllowed' }
  if (code === 'feature_disabled' && detailString(error, 'flag') === 'specs.agent_chat_models') return { key: 'specs.agent.chat.model.off' }
  return null
}

/** NXT-2: asking several models, off for everybody until the owner of the platform decides. */
export const SEVERAL_FLAG = 'specs.several_answers'

/** NXT-2: asking several models is switched off, or one of them may not be asked any more; null for any other refusal. */
function severalProblem(error: unknown): AgentProblem | null {
  const code = codeOf(error)
  if (code === 'feature_disabled' && detailString(error, 'flag') === SEVERAL_FLAG) return { key: 'specs.severalAnswers.errors.off' }
  if (code === 'validation_failed' && invalidPaths(error).some((path) => path.includes('several.models'))) return { key: 'specs.severalAnswers.errors.model' }
  return null
}

/** The sentence of a refused chat request (start, send, cancel, delete, apply). */
export function chatProblem(error: unknown): AgentProblem {
  if (isHandledBySession(error)) return { key: 'specs.agent.errors.unexpected', silent: true }
  const model = modelProblem(error) ?? severalProblem(error)
  if (model) return model
  const code = codeOf(error)
  if (code && (CHAT_CODES as readonly string[]).includes(code)) return { key: ERROR_CODES[code as (typeof CHAT_CODES)[number]].i18nKey }
  // AGT-3.2: skills turned off, or the skill chosen gone (deleted, or no longer theirs to read)
  if (code === 'feature_disabled' && detailString(error, 'flag') === 'specs.agent_chat_skills') return { key: 'specs.agent.chat.errors.skillsOff' }
  if (code === 'feature_disabled') return { key: 'specs.agent.chat.errors.featureDisabled' }
  if (code === 'not_found' && detailString(error, 'reason') === 'skill_not_found') return { key: 'specs.agent.chat.errors.skillGone' }
  // AGT-1: what the question was about (the drawer's chip) was deleted meanwhile, or the person lost access to it
  if (code === 'not_found' && detailString(error, 'reason') === 'context_not_found') return { key: 'specs.agent.chat.errors.contextGone' }
  // the organisation's agent cost of the day, shared with agent jobs
  if (code === 'quota_exceeded' || statusOf(error) === 402) return moneyWords(error) ?? { key: raisable(error) ? DAY_COST_RAISABLE : 'specs.agent.chat.errors.dailyLimit' }
  // too many chats or questions within the hour or the minute; the day's answers have their own sentence (agentProblem)
  if (code === 'rate_limited' && !detailString(error, 'reason')) return { key: 'specs.agent.chat.errors.tooMany', values: { minutes: Math.max(1, Math.ceil(retryAfterOf(error, 60) / 60)) } }
  return agentProblem(error)
}

/**
 * AGT-4.3: the sentence of a refused question: an item it points at or a file it carries that the platform refused
 * (`details.reason`), or a kill switch of references or files; otherwise as `chatProblem`.
 */
export function sendProblem(error: unknown): AgentProblem {
  if (isHandledBySession(error)) return chatProblem(error)
  const code = codeOf(error)
  const reason = detailString(error, 'reason')
  if (code === 'not_found' && reason === 'reference_not_found') return { key: 'specs.agent.chat.errors.referenceGone' }
  if (code === 'not_found' && reason === 'attachment_not_found') return { key: 'specs.agent.chat.errors.attachmentGone' }
  if (code === 'conflict' && reason === 'attachment_not_ready') return { key: 'specs.agent.chat.errors.attachmentNotReady' }
  if (code === 'conflict' && reason === 'attachment_sent') return { key: 'specs.agent.chat.errors.attachmentSent' }
  if (code === 'feature_disabled') {
    const flag = detailString(error, 'flag')
    if (flag === 'specs.agent_chat_references') return { key: 'specs.agent.chat.errors.referencesDisabled' }
    if (flag === 'specs.agent_chat_attachments') return { key: 'specs.agent.chat.errors.attachmentsDisabled' }
    // AGT-9: Queue and Steer turned off while the answer streams
    if (flag === 'specs.agent_chat_queue') return { key: 'specs.agent.chat.errors.queueDisabled' }
  }
  // AGT-9: the chat holds as many waiting messages as it may (another tab queued too)
  if (code === 'limit_reached' && detailString(error, 'limit') === 'queued_messages') return { key: 'specs.agent.chat.errors.queueFull', values: { max: AGENT_CHAT_LIMITS.queuedPerChat } }
  if (code === 'not_queued') return { key: 'specs.agent.chat.errors.notQueued' }
  return chatProblem(error)
}

/**
 * A call about one chat that exists for the page (opening it, asking in it, canceling its answer): a 404 that names
 * nothing else is the chat itself, deleted in another tab, or someone else's. The agent job's words do not fit there.
 */
export const aboutChat =
  (of: (error: unknown) => AgentProblem) =>
  (error: unknown): AgentProblem => {
    const problem = of(error)
    return problem.key === 'specs.agent.errors.gone' ? { ...problem, key: 'specs.agent.chat.errors.chatGone' } : problem
  }

/** AGT-2.4: opening a chat (a link to it, the Agent page's `?chat=<id>`). */
export const openProblem = aboutChat(chatProblem)

/**
 * AGT-5: the sentence of a refused Rename, Pin, Archive or Download (and AGT-7's change of model): the pinned chats'
 * limit, a model or a title the platform did not take, a chat deleted meanwhile (another tab), or what any chat call
 * says.
 */
export function historyProblem(error: unknown): AgentProblem {
  if (isHandledBySession(error)) return { key: 'specs.agent.errors.unexpected', silent: true }
  const model = modelProblem(error)
  if (model) return model
  const code = codeOf(error)
  if (code === 'limit_reached' && detailString(error, 'limit') === 'pinned_chats') return { key: 'specs.agent.chat.history.errors.pinLimit', values: { max: AGENT_CHAT_LIMITS.pinnedChats } }
  if (code === 'validation_failed') return { key: 'specs.agent.chat.history.errors.title', values: { max: AGENT_CHAT_LIMITS.titleChars } }
  if (code === 'not_found' || statusOf(error) === 404) return { key: 'specs.agent.chat.errors.chatGone' }
  return chatProblem(error)
}

/** Refusals of an apply whose registry sentence fits as it is. */
const APPLY_REGISTRY_CODES = ['anchor_not_found', 'work_item_linked', 'limit_reached'] as const

/** WI-2: a 409 `conflict` of Apply changes, by its reason (literal keys, so the i18n checks find them). */
const PLAN_CONFLICT_KEYS = {
  phase_order: 'specs.agent.chat.errors.planOrder',
  phase_gone: 'specs.agent.chat.errors.planPhaseGone',
  duplicate_canceled: 'specs.agent.chat.errors.planKeptCanceled',
  item_canceled: 'specs.agent.chat.errors.planItemCanceled',
  done_when_full: 'specs.agent.chat.errors.planDoneWhenFull',
} as const

/**
 * AGT-2.2: the sentence of a refused apply. It names what the change itself ran into (the person's role, something
 * gone or renamed since, a move that is no longer possible) rather than the agent job's words that `agentProblem`
 * gives the other chat calls.
 */
export function applyProblem(error: unknown): AgentProblem {
  if (isHandledBySession(error)) return { key: 'specs.agent.errors.unexpected', silent: true }
  const code = codeOf(error)
  const status = statusOf(error)
  if (code && (CHAT_CODES as readonly string[]).includes(code)) return chatProblem(error)
  const limit = limitWords(error)
  if (limit) return limit
  if (code && (APPLY_REGISTRY_CODES as readonly string[]).includes(code)) return { key: ERROR_CODES[code as (typeof APPLY_REGISTRY_CODES)[number]].i18nKey }
  // WI-2: what changed under a plan since it was proposed (nothing of it was applied)
  const item = detailString(error, 'item')
  if (code === 'version_conflict' && item) return { key: 'specs.agent.chat.errors.itemChanged', values: { key: item } }
  if (code === 'conflict') {
    const reason = reasonOf(error)
    // DOC-7: the new spec of the card is there since
    if (reason === 'spec_exists') return { key: 'specs.agent.chat.errors.specExists' }
    // KNW-2: a page or folder of Knowledge that only a person moves out of a closed page, or that a connected system keeps
    if (reason === 'would_open') return { key: 'specs.agent.chat.errors.moveOpens' }
    if (reason === 'connected') return { key: 'specs.agent.chat.errors.moveConnected' }
    // PGE-7: somebody made the summary of the same meanwhile
    if (reason === 'summary_exists') return { key: 'specs.agent.chat.errors.summaryExists' }
    // the page of a change that was proposed is deleted since
    // something it was drafted from left the text, or somebody gave it another name
    if (reason === 'criterion_gone') return { key: 'specs.agent.chat.errors.criterionGone', values: { id: detailString(error, 'criterionId') ?? '' } }
    if (reason === 'renamed') return { key: 'specs.agent.chat.errors.renamed', values: { name: detailString(error, 'name') ?? '' } }
    if (reason === 'not_kept' || reason === 'not_applied') return { key: 'specs.agent.chat.errors.notKept' }
    if (reason === 'spec_gone') return { key: 'specs.agent.chat.errors.applyGone' }
    if (reason === 'has_children' && item) return { key: 'specs.agent.chat.errors.itemHasChildren', values: { key: item } }
    if (reason && reason in PLAN_CONFLICT_KEYS) return { key: PLAN_CONFLICT_KEYS[reason as keyof typeof PLAN_CONFLICT_KEYS], ...(item ? { values: { key: item } } : {}) }
  }
  // test cases: a criterion, a rule or a line of the item that they check is gone since
  const rule = detailString(error, 'rule')
  if (code === 'invalid_test_case' && rule === 'not_a_criterion') return { key: 'specs.agent.chat.errors.criterionGone', values: { id: detailString(error, 'criterionId') ?? '' } }
  if (code === 'invalid_test_case' && (rule === 'not_in_project' || rule === 'not_a_line')) return { key: 'specs.agent.chat.errors.basisGone' }
  const refusal = refusalWords(error)
  if (refusal) return refusal
  // GRN-5.2: a feature's (DOC-2.1) or a knowledge folder's (KB-2) move that the tree no longer allows: not "try again"
  if (code === 'tree_invalid') return { key: 'specs.agent.chat.errors.treeInvalid' }
  // the change's own switch (agent drafting for suggestions, knowledge files for a note), not the chat's
  if (code === 'feature_disabled') return { key: 'specs.agent.chat.errors.applyDisabled' }
  // a system design's name is in use when its file in the repository is
  if (code === 'name_taken' || code === 'export_path_taken') return { key: 'specs.agent.chat.errors.nameTaken' }
  // FB-3: a feedback proposal whose item someone triaged, or whose theme someone archived, since the agent proposed it
  if (code === 'stale') return { key: 'specs.agent.chat.errors.applyStale' }
  if (code === 'forbidden' || status === 403) return { key: 'specs.agent.chat.errors.applyForbidden' }
  if (code === 'not_found' || status === 404) return { key: 'specs.agent.chat.errors.applyGone' }
  if (code === 'validation_failed' || code === 'dependency_cycle' || code === 'conflict' || code === 'invalid_test_case') return { key: 'specs.agent.chat.errors.applyInvalid' }
  return chatProblem(error)
}

/** The sentence under an answer that ended without being `done`, or null (done, streaming, or canceled by the person). */
export function answerProblemKey(message: Pick<AgentChatMessage, 'status' | 'errorCode'>): string | null {
  if (message.status === 'canceled') return message.errorCode === 'feature_disabled' ? 'specs.agent.chat.errors.featureDisabled' : null
  if (message.status !== 'failed') return null
  switch (message.errorCode) {
    case 'cost_limit':
      return 'specs.agent.chat.errors.costLimit'
    case 'timeout':
      return 'specs.agent.chat.errors.timeout'
    case 'feature_disabled':
      return 'specs.agent.chat.errors.featureDisabled'
    case 'runner_unavailable':
      return 'specs.agent.errors.runnerUnavailable'
    case 'running_limit':
      return 'specs.agent.errors.runningLimit'
    case 'runner_time_limit':
      return 'specs.agent.errors.runnerTimeLimit'
    case 'plan_limit':
      return 'specs.agent.errors.planLimit'
    case 'budget_ended':
      return 'specs.agent.errors.budgetEnded'
    case 'lost':
      return 'specs.agent.chat.errors.lost'
    case 'code_unavailable':
      return 'specs.agent.errors.codeUnavailable'
    case 'context_full':
      return 'specs.agent.chat.errors.contextFull'
    case 'mistakes':
      return 'specs.agent.errors.mistakes'
    case 'model_away':
      return 'specs.agent.chat.errors.modelAway'
    default:
      return 'specs.agent.errors.turnFailed'
  }
}

/** QAL-1: an answer that ended well and holds nothing for the person: no words, nothing written or proposed, and no question. */
export function isEmptyAnswer(message: AgentChatMessage): boolean {
  if (message.role !== 'agent' || message.status !== 'done' || message.nothingWritten) return false
  return visibleAnswerText(message.text, false).trim() === '' && message.proposals.length === 0 && !message.changes?.length && !message.questions?.length && !message.taken && !message.keptFiles
}

/**
 * The question of an answer that failed, that said nothing, or that wrote nothing of what it was to write, to put back into the box: the newest one, when nothing came after it. Null when
 * there is nothing to ask again: answers to a card are given on the card, and one that was canceled was not wanted.
 */
export function questionToAskAgain(messages: readonly AgentChatMessage[], answerId: string): AgentChatMessage | null {
  const answer = messages.at(-1)
  if (!answer || answer.id !== answerId || answer.role !== 'agent' || (answer.status !== 'failed' && !answer.nothingWritten && !isEmptyAnswer(answer)) || answer.errorCode === 'feature_disabled' || answer.summary) return null
  const asked = messages.findLast((m) => m.role === 'person' && !m.steeredInto)
  return asked && asked.status === 'done' && !asked.answers ? asked : null
}

/** The box after **Ask again**: the question, and after it what somebody wrote meanwhile. A second press adds it no second time. */
export function draftToAskAgain(asked: string, draft: string): string {
  // as the box holds it: without the signs that hold a name in Arabic in its place
  const question = outOfItsPlace(asked)
  if (!draft.trim()) return question
  return draft === question || draft.startsWith(`${question}\n\n`) ? draft : `${question}\n\n${draft}`
}

/** AGT-9: why a message that waited for an answer could not start (its `errorCode`), or null for any other message. */
export function waitingProblemKey(message: Pick<AgentChatMessage, 'role' | 'status' | 'errorCode' | 'planOnly'>): string | null {
  if (message.role !== 'person' || message.status !== 'failed') return null
  // GRN-7: a Plan first question also waits for its own switch
  if (message.errorCode === 'feature_disabled') return message.planOnly ? 'specs.agent.chat.queue.failed.featureDisabledPlan' : 'specs.agent.chat.queue.failed.featureDisabled'
  if (message.errorCode === 'limit_reached') return 'specs.agent.chat.queue.failed.limitReached'
  return 'specs.agent.chat.queue.failed.runnerUnavailable'
}

/** The note under an answer made without the Specs tools (from the documents in the prompt only), or null. */
export function toolsNoteKey(message: Pick<AgentChatMessage, 'role' | 'status' | 'toolsUnreachable'>): string | null {
  return message.role === 'agent' && message.status !== 'streaming' && message.toolsUnreachable ? 'specs.agent.chat.errors.toolsUnreachable' : null
}

/** Whether a refusal belongs to this proposal's button. */
export function problemIsAt(problem: AgentProblem | null, messageId: string, proposalId: string): boolean {
  const at = problem?.at
  return typeof at === 'object' && at.messageId === messageId && at.proposalId === proposalId
}

/**
 * Where the chat shows why the last action was refused: at the question box, at the proposal whose button was pressed,
 * or above the chat (its name, its menu and its history; a proposal the chat no longer shows).
 */
export function problemPlace(problem: AgentProblem | null, messages: readonly Pick<AgentChatMessage, 'id' | 'proposals'>[]): 'top' | 'question' | 'proposal' {
  if (problem?.at === 'question') return 'question'
  return messages.some((m) => m.proposals.some((p) => problemIsAt(problem, m.id, p.id))) ? 'proposal' : 'top'
}
