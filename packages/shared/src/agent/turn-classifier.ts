/**
 * Fast local rating of how demanding a user turn is.
 *
 * Pure rules over the message text (no model call, browser-safe), so it can run before every turn
 * at no cost. Used by the "Auto" model choice (model-router.ts) when the decision model gives no
 * answer. Whether the message is a question or a request to act comes from smart intent detection
 * (`detectMessageIntent`, agent/intent.ts); these rules add how much work it is: small talk,
 * lookups, text-only requests, code changes, error output, length and known-hard topics.
 *
 * The rules lean towards the more capable reading: a turn is only "trivial" when it is plainly
 * small talk or a short factual question, and pushback on the previous reply, code, error output
 * or long multi-step messages always count as demanding.
 */

import { detectMessageIntent, isConfidentQuestion, type IntentDetection, type MessageIntent } from './intent.ts'

/** chat: small talk or an acknowledgement; otherwise the intent detection's reading. */
export type TurnIntent = 'chat' | MessageIntent | 'unclear'

/** 0 trivial, 1 routine, 2 substantial, 3 hard (the same four levels the decision model rates). */
export type TurnDemand = 0 | 1 | 2 | 3

export interface TurnToClassify {
  message: string
  /** The last final assistant reply, if any: a short "yes" can confirm a proposal to act. */
  previousReply?: string
  /** Number of files attached to the message. */
  attachmentCount?: number
  /** The turn's intent detection when the host already ran it (otherwise it runs here). */
  intent?: IntentDetection | null
}

export interface TurnClassification {
  intent: TurnIntent
  demand: TurnDemand
  /** Asks the agent to change files, run commands or do multi-step work with its tools. */
  agentic: boolean
  /** Short tags explaining the result (logs, the per-turn tooltip). */
  signals: string[]
}

/** Messages up to this many characters can be "short" questions or confirmations. */
const SHORT_CHARS = 200
const LONG_CHARS = 800
const VERY_LONG_CHARS = 2_500

const SMALL_TALK_WORDS = new Set([
  'hi', 'hello', 'hey', 'hiya', 'yo', 'howdy', 'thanks', 'thank', 'you', 'thx', 'ty', 'cheers', 'ok', 'okay', 'k',
  'cool', 'great', 'nice', 'good', 'morning', 'afternoon', 'evening', 'night', 'bye', 'goodbye', 'see', 'ya',
  'later', 'lol', 'perfect', 'awesome', 'got', 'it', 'sounds', 'much', 'so', 'very', 'a', 'lot', 'there', 'all',
  'np', 'no', 'problem', 'welcome', 'excellent', 'wonderful', 'amazing', 'brilliant', 'neat', 'sweet', 'fine',
])

const CONFIRMATION = /^(yes|yep|yeah|yup|sure|ok|okay|go ahead|go for it|do it|please do|proceed|continue|go on|carry on|keep going|sounds good|lgtm|ship it|approved?|let'?s do it|make it so)\b/i
/** The previous reply offered to do something. */
const PROPOSAL = /(\?\s*$|\b(shall|should) i\b|\bwant me to\b|\bwould you like( me)? to\b|\blet me know if\b|\bdo you want\b)/i

const CORRECTION = /\b(that'?s (wrong|not right|incorrect)|(doesn'?t|does not|didn'?t|did not|still (doesn'?t|does not)) work|still (fail|broken|wrong|error)|not what i (asked|wanted|meant)|try again|you (missed|forgot|broke)|wrong (answer|file|output))/i

/** Requests to change, build or run things: tool work by the agent. */
const AGENTIC_VERBS = [
  'implement', 'fix', 'refactor', 'write', 'create', 'add', 'build', 'make', 'update', 'change', 'modify', 'edit',
  'delete', 'remove', 'rename', 'move', 'run', 'execute', 'deploy', 'install', 'upgrade', 'migrate', 'debug',
  'generate', 'convert', 'set up', 'setup', 'configure', 'commit', 'push', 'merge', 'rebase', 'test', 'optimize',
  'optimise', 'rewrite', 'port', 'integrate', 'scaffold', 'bump', 'revert', 'clean up', 'cleanup', 'replace',
  'upload', 'download', 'send', 'publish', 'schedule', 'organize', 'organise', 'restructure', 'patch', 'resolve',
  'investigate', 'review', 'audit', 'analyze', 'analyse', 'extract', 'scrape', 'automate',
]
/** Requests to look something up with the tools: tool work, but routine. */
const LOOKUP_VERBS = [
  'search', 'find', 'look up', 'lookup', 'look for', 'open', 'show', 'check', 'read', 'fetch', 'get', 'grep', 'locate',
  'count', 'print', 'display', 'view', 'browse',
]
/** Requests the agent answers with text alone. */
const LIGHT_VERBS = [
  'summarize', 'summarise', 'translate', 'rephrase', 'reword', 'proofread', 'shorten', 'outline', 'brainstorm',
  'suggest', 'list', 'name', 'recommend', 'spell check', 'spellcheck', 'tldr', 'paraphrase', 'draft',
]
const verbPattern = (verbs: string[]) => verbs.map(v => v.replace(/ /g, '\\s+')).join('|')
/** Polite or indirect lead-ins before the verb: "can you", "please", "I need you to", "let's". */
const REQUEST_PREFIX = String.raw`(?:(?:please|pls|plz|kindly|now|then|also|and|ok(?:ay)?|so)[\s,]+)*(?:(?:can|could|would|will) you(?: please)?\s+|i (?:want|need|would like) you to\s+|i'?d like you to\s+|let'?s\s+|help me(?: to)?\s+|go(?: ahead and)?\s+|try to\s+)?(?:please\s+)?`
const AGENTIC_REQUEST = new RegExp(String.raw`^${REQUEST_PREFIX}(?:${verbPattern(AGENTIC_VERBS)})\b`, 'i')
const LOOKUP_REQUEST = new RegExp(String.raw`^${REQUEST_PREFIX}(?:${verbPattern(LOOKUP_VERBS)})\b`, 'i')
const LIGHT_REQUEST = new RegExp(String.raw`^${REQUEST_PREFIX}(?:${verbPattern(LIGHT_VERBS)})\b`, 'i')

/** Questions whose answer is usually a short fact. */
const FACTUAL_START = /^(what|what'?s|whats|when|where|who|whom|which|whose|define|is|are|was|were|does|do|did|has|have|how (many|much|old|long|far|tall|big))\b/i

const HARD = /\b(architecture|architect|race conditions?|deadlocks?|memory leaks?|concurren(cy|t)|thread[- ]safe|performance (issue|problem|regression|bottleneck)|security (audit|review|hole)|vulnerab\w*|root cause|across (the|all|every|multiple)|whole (codebase|repo|repository|project|app)|entire (codebase|repo|repository|project|app)|end[- ]to[- ]end|from scratch|step[- ]by[- ]step|proof|prove|algorithm|trade-?offs?|complex|tricky|subtle|flaky|intermittent|design (a|an|the) (system|service|api|schema|database)|system design|production (bug|outage|incident))\b/i
const CODE_BLOCK = /```|^( {4}|\t)\S/m
const ERROR_OUTPUT = /(Traceback \(most recent call last\)|^\s+at \S+ \(?\S+:\d+(:\d+)?\)?|\b\w*(Error|Exception):\s|\bexit code [1-9]|\bsegmentation fault|\bpanic:)/m
const FILE_REFERENCE = /(^|[\s`'"(])(\.{0,2}\/)?[\w@-]+(\/[\w.@-]+)*\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|swift|rb|php|cs|cpp|cc|c|h|hpp|json|ya?ml|toml|sql|sh|ps1|css|scss|html|md|vue|svelte)\b/
const CODE_TERMS = /\b(function|class|method|component|endpoint|api|bug|stack ?trace|compile|typescript|javascript|python|rust|golang|java|react|sql|regex|script|repo|repository|branch|pull request|unit tests?|code ?base|module|dependency|dependencies|build)\b/i
const NUMBERED_STEP = /^\s*(\d+[.)]|[-*•])\s+\S/

function clamp(value: number): TurnDemand {
  return Math.max(0, Math.min(3, value)) as TurnDemand
}

/** Small talk only: greetings, thanks, acknowledgements, a few words long. */
function isSmallTalk(text: string): boolean {
  const words = text.toLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, ' ').split(/\s+/).filter(Boolean)
  return words.length > 0 && words.length <= 6 && words.every(word => SMALL_TALK_WORDS.has(word.replace(/'/g, '')))
}

/** Classify one user turn with local rules. Never throws. */
export function classifyTurn(turn: TurnToClassify): TurnClassification {
  const text = turn.message.trim()
  const signals: string[] = []
  const attachments = turn.attachmentCount ?? 0
  if (!text && attachments === 0) return { intent: 'chat', demand: 0, agentic: false, signals: ['empty'] }

  const lines = text.split('\n')
  const firstLine = (lines.find(line => line.trim()) ?? '').trim()
  const hasCode = CODE_BLOCK.test(text)
  const hasError = ERROR_OUTPUT.test(text)
  const hasFile = FILE_REFERENCE.test(text)
  const hard = HARD.test(text)
  const steps = lines.filter(line => NUMBERED_STEP.test(line)).length

  // Pushback on the previous reply gets the full model, like adaptive thinking keeps the session level.
  if (turn.previousReply && CORRECTION.test(text)) {
    return { intent: 'action', demand: hard ? 3 : 2, agentic: true, signals: ['correction'] }
  }

  if (attachments === 0 && !hasCode && text.length <= 60) {
    const proposed = !!turn.previousReply && PROPOSAL.test(turn.previousReply.trim().slice(-400))
    if (CONFIRMATION.test(text) && (proposed || /^(continue|go on|carry on|keep going|proceed)\b/i.test(text))) {
      return { intent: 'action', demand: 2, agentic: true, signals: [proposed ? 'confirms-proposal' : 'continue'] }
    }
    if (isSmallTalk(text)) return { intent: 'chat', demand: 0, agentic: false, signals: ['small-talk'] }
  }

  let intent: TurnIntent
  let demand: number
  let agentic = false
  const subject = firstLine.replace(/^[@#>\s]+/, '')
  const detected = turn.intent ?? detectMessageIntent(text)
  // A request to act that the intent detection read in any sentence, but the first line does not
  // name: tool work, rated like a change request.
  const actionElsewhere = detected.intent === 'action'
    && !AGENTIC_REQUEST.test(subject) && !LOOKUP_REQUEST.test(subject) && !LIGHT_REQUEST.test(subject)
  if (actionElsewhere) {
    intent = 'action'
    agentic = true
    demand = 2
    signals.push('agentic-request')
  } else if (detected.intent !== 'action' && (isConfidentQuestion(detected) || detected.intent === 'question' || /\?\s*$/.test(text))) {
    // A question leans to the fast model: short factual ones are trivial, the rest routine.
    intent = 'question'
    const codeQuestion = hasCode || hasError || hasFile || CODE_TERMS.test(text)
    if (text.length <= 120 && FACTUAL_START.test(subject) && !codeQuestion && lines.length <= 2) {
      demand = 0
      signals.push('short-question')
    } else {
      demand = 1
      signals.push(codeQuestion ? 'code-question' : 'question')
    }
  } else if (AGENTIC_REQUEST.test(subject)) {
    intent = 'action'
    agentic = true
    demand = 2
    signals.push('agentic-request')
  } else if (LOOKUP_REQUEST.test(subject)) {
    intent = 'action'
    agentic = true
    demand = 1
    signals.push('lookup-request')
  } else if (LIGHT_REQUEST.test(subject)) {
    intent = 'action'
    demand = 1
    signals.push('text-request')
  } else {
    // Nothing recognisable (another language, a fragment, pasted content): assume work to do.
    intent = detected.intent
    demand = text.length <= SHORT_CHARS ? 1 : 2
    signals.push('unclassified')
  }

  if (hasCode) { demand = Math.max(demand, 2); signals.push('code') }
  if (hasError) { demand = Math.max(demand, 2); signals.push('error-output') }
  if (hasFile && intent === 'action') { agentic = true; signals.push('file-reference') }
  if (steps >= 3) { demand = Math.max(demand, 2); signals.push('multi-step') }
  if (attachments > 0) { demand = Math.max(demand, 1); signals.push('attachments') }
  if (text.length > LONG_CHARS) { demand = Math.max(demand, 2); signals.push('long') }
  if (text.length > VERY_LONG_CHARS) { demand = 3; signals.push('very-long') }
  if (hard) { demand = Math.max(demand, intent === 'question' && !hasCode && !hasError ? 2 : 3); signals.push('hard') }
  if (agentic && (hasCode || hasError || hasFile)) demand = Math.max(demand, 2)

  return { intent, demand: clamp(demand), agentic, signals }
}
