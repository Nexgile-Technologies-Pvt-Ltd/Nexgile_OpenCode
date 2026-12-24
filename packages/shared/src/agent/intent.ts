/**
 * Smart intent detection: is the user's message a question or a request to act?
 *
 * A local, deterministic read of the message (no model call, no I/O, browser-safe).
 * The host uses it before a turn starts: for a question the agent is told to answer
 * rather than act (server-core `turn-intent.ts`); the permission mode never changes.
 * An action, or a message it cannot read, changes nothing.
 *
 * Rules, per sentence (and per clause after "and"/"then" when the clause starts a
 * new instruction):
 * - an instruction to change, create, run or send something is an action
 *   ("fix the test", "please add a flag", "can you rename it", "go ahead");
 * - a request for information is a question ("why does it fail?", "explain this",
 *   "can you tell me how X works", "should we use Y?");
 * - anything else is neutral (statements, context).
 * One action anywhere makes the message an action; otherwise one question makes it
 * a question; otherwise it is unclear.
 */

export type MessageIntent = 'question' | 'action';

export interface IntentDetection {
  intent: MessageIntent | 'unclear';
  /** 0..1: how sure the rule that decided is. */
  confidence: number;
  /** Which rule decided, for logs and tests. */
  signal: string;
}

/** A question at or above this confidence gets the question treatment. */
export const INTENT_QUESTION_MIN_CONFIDENCE = 0.7;

/** Verbs that change, create, run or send something. */
const ACTION_VERBS = new Set([
  'add', 'fix', 'create', 'make', 'implement', 'write', 'rewrite', 'update', 'change', 'modify', 'edit',
  'remove', 'delete', 'rename', 'refactor', 'run', 'execute', 'build', 'rebuild', 'deploy', 'install',
  'uninstall', 'reinstall', 'generate', 'setup', 'configure', 'move', 'copy', 'convert', 'replace', 'commit',
  'push', 'pull', 'merge', 'rebase', 'send', 'draft', 'schedule', 'book', 'publish', 'upload', 'download',
  'save', 'apply', 'revert', 'undo', 'redo', 'bump', 'upgrade', 'downgrade', 'migrate', 'cleanup', 'format',
  'lint', 'start', 'stop', 'restart', 'kill', 'enable', 'disable', 'insert', 'append', 'prepend', 'extract',
  'split', 'combine', 'organize', 'organise', 'sort', 'rename', 'patch', 'resolve', 'close', 'reopen', 'archive',
  'scaffold', 'bootstrap', 'init', 'initialize', 'initialise', 'port', 'wire', 'hook', 'integrate', 'connect',
  'disconnect', 'reset', 'clear', 'drop', 'truncate', 'seed', 'populate', 'fill', 'post', 'reply', 'email',
  'message', 'notify', 'invite', 'assign', 'tag', 'label', 'release', 'ship', 'launch', 'provision', 'spin',
  'set', 'turn', 'put', 'attach', 'compile', 'bundle', 'package', 'clone', 'fork', 'checkout', 'stage',
  'stash', 'squash', 'cherry-pick', 'retry', 'proceed', 'continue', 'finish', 'complete', 'do', 'try', 'test',
  'adjust', 'tweak', 'improve', 'optimize', 'optimise', 'simplify', 'clean', 'rearrange', 'reorder',
  'restructure', 'rework', 'redo', 'redesign', 'design', 'build', 'code', 'debug', 'handle', 'support',
  'translate', 'rewrite', 'shorten', 'expand', 'polish', 'proofread',
  // QA 2026-11-10 (F4): "Please address these comments by editing the file." read as no request.
  'address', 'correct', 'amend', 'reword', 'rephrase', 'incorporate', 'tidy', 'produce', 'prepare',
  'export', 'import', 'accept', 'approve', 'reject', 'submit', 'rerun', 're-run', 'recreate', 'regenerate',
]);

/** Verbs that only ask for information: the answer is the result. */
const INFO_VERBS = new Set([
  'explain', 'describe', 'summarize', 'summarise', 'tell', 'show', 'list', 'compare', 'clarify', 'define',
  'outline', 'walk', 'remind', 'recommend', 'suggest', 'find', 'check', 'look', 'review', 'investigate',
  'analyze', 'analyse', 'identify', 'diagnose', 'evaluate', 'assess', 'estimate', 'guess', 'confirm',
  'verify', 'help', 'understand', 'know', 'see', 'think', 'say', 'mean', 'search', 'locate', 'point',
  'interpret', 'decode', 'break',
]);

/** Phrases after an info verb that turn it into an action ("help me write", "check in the file"). */
const INFO_VERB_ACTION_FOLLOWERS: Record<string, RegExp> = {
  help: /^help (?:me |us )?(?:to )?(\w[\w-]*)/,
  check: /^check (?:in|out)\b/,
  break: /^break (?:up|down|apart)\b/,
  look: /^look (?:after)\b/,
  // "point it to that folder" sets something; "point me to the file", "point out the risks" ask
  point: /^point (?!(?:me|us|out|at)\b)/,
};

const QUESTION_WORDS = /^(?:what|what's|whats|why|how|how's|hows|where|where's|when|which|who|who's|whose|whom)\b/;
const AUXILIARIES = /^(?:is|are|was|were|does|do|did|has|have|had|can|could|should|would|will|may|might|must|shall|isn't|aren't|wasn't|weren't|doesn't|don't|didn't|hasn't|haven't|can't|cannot|couldn't|shouldn't|wouldn't|won't)\b/;
const POLITE_REQUEST = /^(?:can|could|would|will|won't|can't) (?:you|u|ya)\b(?: please| kindly| maybe| just| quickly)*(?: go ahead and)? (\w[\w-]*)/;
const WANT_REQUEST = /^(?:i (?:want|need|would like|'d like|wanna)|i'd like|we (?:want|need|should)|let's|lets|let us|i'm asking you|you should|you need|you must|you have)(?: you| u)?(?: to)?(?: please| just| also| now)* (\w[\w-]*)/;
const QUESTION_PHRASES = /^(?:i wonder|i'm wondering|im wondering|i was wondering|i'm curious|im curious|i don't understand|i dont understand|i'm confused|im confused|any idea|any ideas|is there a way|is it possible|what if|quick question|question:|eli5|tl;?dr)\b/;
const ACTION_PHRASES = /^(?:go ahead|do it|do that|do this|ship it|yes,? (?:please|do|go|make|fix|apply)|yep,? (?:do|go)|ok,? (?:do|go|make|fix|apply)|okay,? (?:do|go|make|fix|apply)|sounds good,? (?:do|go)|make sure|be sure to|don't forget to|dont forget to|try again|keep going|carry on)\b/;
/** "why don't you fix it", "how about you add" read as requests. */
const YES_NO_SUBJECT = /^\S+ (?:not )?(?:i|we|you|u|it|they|he|she|there|this|that|these|those)\b/;
const YES_NO_SUBJECT_AFTER_DO = /^do (?:not )?(?:i|we|you|u|they)\b/;
const SUGGESTION_REQUEST = /^(?:why don't you|why dont you|how about you|what about you|maybe you could|perhaps you could|could you also|can you also) (\w[\w-]*)/;
/**
 * "Use the Bash tool to run …", "call the deploy script to publish it": the verb after "to" is the
 * instruction ("use" itself is neither an action nor a question).
 */
const USE_TO_REQUEST = /^(?:use|using|call|invoke)\b[^.:;?]{0,80}?\bto (\w[\w-]*)/;

const FILLER = /^(?:(?:hey|hi|hello|ok|okay|so|um|uh|hmm|well|alright|right|also|and|but|now|great|thanks|thank you|cool|nice|yes|yeah|yep|no|nope|please|pls|plz|quick one|btw|also,?)[\s,!.:-]+)+/;

const ADVERBS = /^(?:please|pls|plz|kindly|just|quickly|also|now|then|first|next|finally|simply|carefully)\s+/;

/**
 * A lead-in before the instruction: "In the project folder, create …", "Using the Excel tools,
 * add …", "When you're done, run …". The instruction after the comma decides.
 */
const LEAD_IN = /^(?:in|inside|within|on|at|using|use|with|for|from|via|by|after|before|once|when|whenever|if|under|as|to|in order to|based on|according to|following|per)\b[^,]{0,80},\s*(\S.*)$/;

/** The mark in front of a list's item: "- close it", "4) close it", "(b) close it", "[ ] close it". */
const LIST_MARK = /^(?:(?:[-*+•–—]|\(?(?:\d{1,3}|[a-z])[.)]|\[[ x]?\])\s+)+/;

const ORDER_AFTER_COMMA = new RegExp(`,\\s+(?=(?:please |just |now |so |also )?(?:${[...ACTION_VERBS].join('|')}) \\w)`);

interface SentenceVerdict {
  intent: MessageIntent | null;
  confidence: number;
  signal: string;
}

/** Remove code, quotes and links: words inside them are content, not the request. */
function stripContent(message: string): string {
  return message
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' x ')
    .split('\n')
    .filter(line => !/^\s*>/.test(line))
    .join('\n')
    .replace(/https?:\/\/\S+/g, ' x ')
    .replace(/\[(?:skill|source|file|folder):[^\]]*\]/g, ' ');
}

function firstWord(text: string): string {
  return text.match(/^[\w'-]+/)?.[0] ?? '';
}

/** Verb at the start of an instruction, after adverbs ("please just add"). */
function leadingVerb(text: string): string {
  let rest = text;
  for (let i = 0; i < 4 && ADVERBS.test(rest); i++) rest = rest.replace(ADVERBS, '');
  return firstWord(rest);
}

function verbIntent(verb: string, clause: string): MessageIntent | null {
  if (INFO_VERBS.has(verb)) {
    const follower = INFO_VERB_ACTION_FOLLOWERS[verb];
    if (follower) {
      const match = clause.match(follower);
      if (match) {
        const next = match[1];
        if (!next) return 'action';
        if (ACTION_VERBS.has(next)) return 'action';
        if (INFO_VERBS.has(next)) return 'question';
      }
    }
    return 'question';
  }
  if (ACTION_VERBS.has(verb)) return 'action';
  return null;
}

function classifyClause(raw: string, endsWithQuestionMark: boolean): SentenceVerdict {
  const clause = raw.replace(FILLER, '').trim();
  if (!clause) return { intent: null, confidence: 0, signal: 'empty' };

  if (ACTION_PHRASES.test(clause)) return { intent: 'action', confidence: 0.9, signal: 'action_phrase' };

  const leadIn = clause.match(LEAD_IN);
  if (leadIn) {
    const rest = classifyClause(leadIn[1]!, endsWithQuestionMark);
    if (rest.intent) return rest;
  }

  const suggestion = clause.match(SUGGESTION_REQUEST);
  if (suggestion) {
    const intent = verbIntent(suggestion[1]!, clause.slice(clause.indexOf(suggestion[1]!)));
    return { intent: intent ?? 'action', confidence: 0.8, signal: 'suggestion_request' };
  }

  const useTo = clause.match(USE_TO_REQUEST);
  if (useTo) {
    const verb = useTo[1]!;
    const intent = verbIntent(verb, clause.slice(useTo.index! + useTo[0].length - verb.length));
    if (intent === 'action') return { intent, confidence: 0.85, signal: 'use_to_action' };
    if (intent === 'question') return { intent, confidence: endsWithQuestionMark ? 0.9 : 0.8, signal: 'use_to_info' };
  }

  const polite = clause.match(POLITE_REQUEST);
  if (polite) {
    const verb = polite[1]!;
    const rest = clause.slice(clause.indexOf(verb, polite[0].length - verb.length));
    const intent = verbIntent(verb, rest);
    if (intent === 'question') return { intent, confidence: 0.85, signal: 'polite_info_request' };
    // "can you add", or a verb we do not know ("can you handle the login bug"): a polite request.
    if (intent === 'action') return { intent, confidence: 0.9, signal: 'polite_action_request' };
    // "will you be able to", "can you see it": reads as a question about the assistant.
    if (/^(?:see|hear|read|access|reach|remember|recall)$/.test(verb)) return { intent: 'question', confidence: 0.75, signal: 'polite_capability_question' };
    return { intent: 'action', confidence: 0.7, signal: 'polite_request' };
  }

  const want = clause.match(WANT_REQUEST);
  if (want) {
    const verb = want[1]!;
    const intent = verbIntent(verb, clause.slice(clause.indexOf(verb, want[0].length - verb.length)));
    if (intent === 'question') return { intent, confidence: 0.8, signal: 'wants_information' };
    return { intent: 'action', confidence: intent === 'action' ? 0.9 : 0.7, signal: 'wants_action' };
  }

  if (QUESTION_PHRASES.test(clause)) return { intent: 'question', confidence: 0.85, signal: 'question_phrase' };

  if (QUESTION_WORDS.test(clause)) {
    // "how about we rename it" proposes an action; "what about X?" asks.
    if (/^how about (?:we|you|i) /.test(clause)) return { intent: 'action', confidence: 0.7, signal: 'proposal' };
    return { intent: 'question', confidence: endsWithQuestionMark ? 0.95 : 0.85, signal: 'question_word' };
  }

  if (AUXILIARIES.test(clause)) {
    // "should I", "is this", "does it", "do you know": yes/no questions. Without a question mark
    // the auxiliary needs a subject after it: "do the migration" is an order, "do we need it" asks.
    const subject = /^do\b/.test(clause) ? YES_NO_SUBJECT_AFTER_DO : YES_NO_SUBJECT;
    if (endsWithQuestionMark || subject.test(clause)) {
      return { intent: 'question', confidence: endsWithQuestionMark ? 0.9 : 0.75, signal: 'yes_no_question' };
    }
  }

  const verb = leadingVerb(clause);
  const intent = verbIntent(verb, clause.slice(clause.indexOf(verb)));
  if (intent === 'action') {
    // "test results look odd", "build is failing": a noun, not an order, when a verb follows it.
    if (/^\S+ (?:is|are|was|were|has|have|had|looks?|seems?|keeps?|fails?|failed|broke|works?|worked|doesn't|didn't|won't|isn't|aren't)\b/.test(clause)) {
      return { intent: null, confidence: 0, signal: 'statement' };
    }
    return { intent: 'action', confidence: 0.85, signal: 'imperative' };
  }
  if (intent === 'question') return { intent: 'question', confidence: endsWithQuestionMark ? 0.9 : 0.8, signal: 'info_imperative' };

  if (endsWithQuestionMark) return { intent: 'question', confidence: 0.65, signal: 'question_mark' };
  return { intent: null, confidence: 0, signal: 'statement' };
}

/**
 * Split "explain X and then fix it" into instructions; "add and remove" stays one clause. A label
 * before a colon ("QA comment: please change …", "Note: …") is its own clause, so the words after
 * it are read as the instruction. (`C:\\…` paths have no space after the colon.)
 */
function clauses(sentence: string): string[] {
  const object = '(?:it|this|that|them|the|a|an|my|our|those|these|all|everything)\\b';
  const parts = sentence.split(new RegExp(`\\s*(?::\\s+|;|,? and then |, then | then (?=\\w+ ${object})|,? and (?=(?:please |just |also )?\\w+ ${object})|, (?=(?:please |just |now |so )?\\w+ ${object})|,? also (?=\\w+ ))\\s*`));
  // "point it to that folder, remove system": what follows the comma is an order of its own
  return parts.flatMap(part => part.split(ORDER_AFTER_COMMA)).map(part => part.trim()).filter(Boolean);
}

/** Read one message. Never throws. */
export function detectMessageIntent(message: string): IntentDetection {
  const text = stripContent(message).toLowerCase().replace(/[’‘]/g, "'").replace(/[ \t]+/g, ' ').trim();
  if (!text) return { intent: 'unclear', confidence: 0, signal: 'empty' };
  if (text.startsWith('/')) return { intent: 'unclear', confidence: 0, signal: 'command' };

  // A sentence ends at . ! ? followed by a space, or at a line break: a dot inside a word
  // ("create qa-report.xlsx with two rows", "edit app.ts") does not end it. The next item of a
  // numbered list in one line ("1) list the alerts 2) close alert 3") starts one too.
  const sentences = text.split(/\n+|(?<=[.!?])\s+|\s+(?=\(?(?:\d{1,3}|[a-z])\)\s)/).filter(sentence => sentence.trim());
  if (sentences.length === 0) sentences.push(text);
  let action: SentenceVerdict | null = null;
  let question: SentenceVerdict | null = null;
  for (const sentence of sentences) {
    const trimmed = sentence.trim().replace(LIST_MARK, '');
    const endsWithQuestionMark = /\?\s*$/.test(trimmed);
    const body = trimmed.replace(/[.!?]+$/, '').trim();
    for (const clause of clauses(body)) {
      const verdict = classifyClause(clause, endsWithQuestionMark);
      if (verdict.intent === 'action' && (!action || verdict.confidence > action.confidence)) action = verdict;
      if (verdict.intent === 'question' && (!question || verdict.confidence > question.confidence)) question = verdict;
    }
  }
  if (action) return { intent: 'action', confidence: action.confidence, signal: action.signal };
  if (question) return { intent: 'question', confidence: question.confidence, signal: question.signal };
  return { intent: 'unclear', confidence: 0, signal: 'no_signal' };
}

/** Whether a detection is a question sure enough to answer without acting. */
export function isConfidentQuestion(detection: IntentDetection): boolean {
  return detection.intent === 'question' && detection.confidence >= INTENT_QUESTION_MIN_CONFIDENCE;
}

/**
 * Shown to the agent with a question turn (as turn context, not stored with the message). The rules above cannot know
 * every verb, so an order they did not see is still the person's: the agent is not told to leave it out.
 */
export const QUESTION_TURN_REMINDER = '<system-reminder>The user\'s message reads as a question. Answer it directly: read and investigate as much as you need, but do not change files, run commands that change anything, or send anything in this turn, except where a part of the message tells you to: do that part. If any other change would help, describe it and offer to make it.</system-reminder>';
