/**
 * `spec_checkpoint` (Spec mode), as the Nexgile Coding Agent has it (SpecCheckpointTool.ts,
 * shared/specCheckpoint.ts, the `spec:checkpoint.*` texts): the answers a checkpoint offers for
 * each phase, how an answer travels from the card (a button's wire value, or a one-line JSON
 * envelope when the user typed feedback with Keep refining), what the card counts and lists, and
 * the texts the agent reads. Browser-safe: the card encodes, the host parses.
 *
 * The wire values are English and never translated: the host branches on them. The card shows
 * its own localised labels and sends these.
 *
 * Where the agent opens a preview tab (comments on the document's text), this app's card has Open
 * (the document in the app's viewer) and a box for feedback that goes with Keep refining.
 */
import { cleanPlanReviewComments, type PlanReviewComment } from '../modes/plan-review.ts';
import type { SpecDiagnostic, SpecDocument, SpecFiles, SpecMeta, SpecPhase, SpecWorkflow } from './grammar/index.ts';

export const SPEC_CHECKPOINT_CHOICES = [
  'proceedDesign',
  'proceedTasks',
  'deriveRequirements',
  'analyze',
  'doneLater',
  'runRequired',
  'runAll',
  'stopHere',
  'keepRefining',
] as const;

export type SpecCheckpointChoice = (typeof SPEC_CHECKPOINT_CHOICES)[number];

/** The wire value of each answer. */
export const SPEC_CHECKPOINT_ANSWERS: Readonly<Record<SpecCheckpointChoice, string>> = {
  proceedDesign: 'Proceed to design',
  proceedTasks: 'Proceed to tasks',
  deriveRequirements: 'Derive requirements',
  analyze: 'Analyze requirements',
  doneLater: 'Done, run later',
  runRequired: 'Run required tasks',
  runAll: 'Run all tasks (incl. optional)',
  stopHere: 'Stop here',
  keepRefining: 'Keep refining',
};

/**
 * The answers that approve the reviewed document as it is now: from then on, a change to it goes
 * back through its checkpoint. Stop here keeps a document that came back changed as it is now.
 */
export const SPEC_CHECKPOINT_APPROVING: ReadonlySet<SpecCheckpointChoice> = new Set<SpecCheckpointChoice>([
  'proceedDesign', 'proceedTasks', 'deriveRequirements', 'doneLater', 'runRequired', 'runAll', 'stopHere',
]);

/** The one key an envelope carries, so it cannot be mistaken for other JSON. */
const ENVELOPE_KEY = 'specCheckpoint';

const CHOICES: ReadonlySet<string> = new Set(SPEC_CHECKPOINT_CHOICES);

const CHOICE_BY_ANSWER: ReadonlyMap<string, SpecCheckpointChoice> = new Map(
  (Object.entries(SPEC_CHECKPOINT_ANSWERS) as Array<[SpecCheckpointChoice, string]>).map(([choice, answer]) => [answer, choice]),
);

/** What the spec already has, which decides where Proceed goes. */
export interface SpecCheckpointContext {
  /** requirements.md or bugfix.md exists. */
  hasCriteria: boolean;
  /** design.md exists. */
  hasDesign: boolean;
  /** The spec's workflow, whose order Proceed follows; without it, what exists decides. */
  workflow?: SpecWorkflow;
  /** The user approved this document at an earlier checkpoint, and it came back changed. */
  returned?: boolean;
}

/**
 * The answers a checkpoint offers, in order (Coding Agent `specCheckpointOptions`):
 *
 * | Phase                                         | Answers |
 * |-----------------------------------------------|---------|
 * | requirements / bugfix                         | Proceed to design · Analyze requirements · Keep refining |
 * | requirements / bugfix, Design-First           | Proceed to tasks · Analyze requirements · Keep refining |
 * | design                                        | Proceed to tasks · Keep refining |
 * | design, Design-First or no requirements yet   | Derive requirements · Keep refining |
 * | tasks                                         | Done, run later · Run required tasks · Run all tasks (incl. optional) · Keep refining |
 *
 * A document that came back changed after the user approved it also offers "Stop here", before
 * Keep refining (not tasks: Done, run later already ends it).
 */
export function specCheckpointOptions(phase: SpecPhase, context: SpecCheckpointContext): SpecCheckpointChoice[] {
  const stop: SpecCheckpointChoice[] = context.returned ? ['stopHere'] : [];
  const designFirst = context.workflow === undefined ? undefined : context.workflow === 'design-first';
  switch (phase) {
    case 'requirements':
    case 'bugfix': {
      const designNext = !context.hasDesign || designFirst === false;
      return [designNext ? 'proceedDesign' : 'proceedTasks', 'analyze', ...stop, 'keepRefining'];
    }
    case 'design': {
      const requirementsNext = !context.hasCriteria || designFirst === true;
      return [requirementsNext ? 'deriveRequirements' : 'proceedTasks', ...stop, 'keepRefining'];
    }
    case 'tasks':
      return ['doneLater', 'runRequired', 'runAll', 'keepRefining'];
  }
}

/** The wire value a choice is sent as when nothing was typed. */
export function specCheckpointAnswerFor(choice: SpecCheckpointChoice): string {
  return SPEC_CHECKPOINT_ANSWERS[choice];
}

/** The choice a suggestion's wire value stands for, so the card can label it in the user's language. */
export function specCheckpointChoiceOf(answer: string | undefined): SpecCheckpointChoice | undefined {
  return answer === undefined ? undefined : CHOICE_BY_ANSWER.get(answer);
}

/** What `spec_checkpoint` makes of whatever came back. */
export interface ParsedSpecCheckpointAnswer {
  choice: SpecCheckpointChoice;
  /** Typed words, "" when there were none. */
  feedback: string;
  comments: PlanReviewComment[];
  /** Text typed in the chat box rather than a button: kept refining, with these words. */
  freeText: boolean;
}

/** Serialise an answer. A bare choice goes as its wire value. */
export function encodeSpecCheckpointReply(reply: { choice: SpecCheckpointChoice; feedback?: string; comments?: PlanReviewComment[] }): string {
  const feedback = reply.feedback?.trim() ?? '';
  const comments = cleanPlanReviewComments(reply.comments);
  if (!feedback && comments.length === 0) return specCheckpointAnswerFor(reply.choice);
  return JSON.stringify({ [ENVELOPE_KEY]: { choice: reply.choice, feedback, comments } });
}

/**
 * Read an answer back. Never throws: anything that is not one of `offered` (a button, or an
 * envelope naming one) is free text, which means "keep refining with this". Read from the first
 * line; what follows it is kept as feedback.
 */
export function parseSpecCheckpointAnswer(text: string | undefined, offered: readonly SpecCheckpointChoice[]): ParsedSpecCheckpointAnswer {
  const answer = (text ?? '').trim();
  const newline = answer.indexOf('\n');
  const firstLine = (newline === -1 ? answer : answer.slice(0, newline)).trim();
  const rest = newline === -1 ? '' : answer.slice(newline + 1).trim();
  const button = CHOICE_BY_ANSWER.get(firstLine);
  if (button && offered.includes(button)) return { choice: button, feedback: rest, comments: [], freeText: false };
  const envelope = readEnvelope(firstLine);
  if (envelope && offered.includes(envelope.choice)) {
    const feedback = [envelope.feedback, rest].filter(Boolean).join('\n\n');
    return { choice: envelope.choice, feedback, comments: envelope.comments, freeText: false };
  }
  return { choice: 'keepRefining', feedback: answer, comments: [], freeText: true };
}

function readEnvelope(line: string): { choice: SpecCheckpointChoice; feedback: string; comments: PlanReviewComment[] } | undefined {
  if (!line.startsWith('{')) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  const body = (parsed as Record<string, unknown> | null)?.[ENVELOPE_KEY] as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object' || typeof body.choice !== 'string' || !CHOICES.has(body.choice)) return undefined;
  return {
    choice: body.choice as SpecCheckpointChoice,
    feedback: typeof body.feedback === 'string' ? body.feedback.trim() : '',
    comments: cleanPlanReviewComments(Array.isArray(body.comments) ? body.comments : []),
  };
}

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

/** What a spec checkpoint card counts. Each is absent when the phase has none of it. */
export interface SpecCheckpointCounts {
  requirements?: number;
  criteria?: number;
  sections?: number;
  tasks?: number;
  leaves?: number;
  optional?: number;
}

export interface SpecCheckpointWarning {
  code: string;
  /** The document the warning is about. */
  file: SpecPhase;
  line: number;
  message: string;
}

/** What the checkpoint card shows above its answers. */
export interface SpecCheckpointCard {
  name: string;
  phase: SpecPhase;
  /** `.nexgile/specs/<name>/<file>`, relative to the working folder */
  path: string;
  /** The same, absolute, for Open */
  absolutePath: string;
  /** Changed since the user approved it */
  returned?: boolean;
  counts: SpecCheckpointCounts;
  warnings: SpecCheckpointWarning[];
  /** Warnings past the ones listed */
  moreWarnings?: number;
}

/** Warnings listed on the card; the rest are counted. */
export const MAX_CARD_WARNINGS = 20;

/** Errors listed in the corrective result; the rest are counted. */
export const MAX_LISTED_ERRORS = 40;

/** Longest spec name or phase echoed back in a corrective error. */
export const MAX_ECHOED_LENGTH = 80;

/** Largest spec document read (Coding Agent `SPEC_MAX_FILE_BYTES`). */
export const SPEC_MAX_FILE_BYTES = 1024 * 1024;

/** Slack for a file server whose clock is not the workstation's (Coding Agent `PLAN_MTIME_TOLERANCE_MS`). */
export const SPEC_MTIME_TOLERANCE_MS = 10 * 60 * 1000;

/** What the card counts for a phase's document. */
export function specCheckpointCounts(doc: SpecDocument, phase: SpecPhase): SpecCheckpointCounts {
  switch (phase) {
    case 'requirements':
      return { requirements: doc.requirements?.requirements.length ?? 0, criteria: doc.requirements?.criteria.length ?? 0 };
    case 'bugfix':
      return { criteria: doc.bugfix?.criteria.length ?? 0 };
    case 'design':
      return { sections: doc.design?.headings.filter(heading => heading.level === 2).length ?? 0 };
    case 'tasks': {
      const tasks = doc.tasks?.tasks ?? [];
      const leaves = tasks.filter(task => task.leaf);
      return { tasks: tasks.filter(task => !task.parentId).length, leaves: leaves.length, optional: leaves.filter(task => task.optional).length };
    }
  }
}

/** The spec's type and workflow when it has no `spec.json` yet: the phase of its first checkpoint says which workflow wrote it. */
export function inferSpecMeta(phase: SpecPhase, files: SpecFiles): Pick<SpecMeta, 'type' | 'workflow'> {
  const hasCriteria = files.requirements !== undefined || files.bugfix !== undefined;
  return {
    type: files.bugfix !== undefined ? 'bugfix' : 'feature',
    workflow: phase === 'tasks' ? 'quick' : phase === 'design' && !hasCriteria ? 'design-first' : 'requirements-first',
  };
}

/** `tasks.md:14 SPEC102 Task 1.2 names criterion 9.9, which requirements.md does not define.` */
export function describeSpecDiagnostic(diagnostic: SpecDiagnostic, phase: SpecPhase): string {
  return `${diagnostic.file ?? phase}.md:${diagnostic.line} ${diagnostic.code} ${diagnostic.message}`;
}

// ---------------------------------------------------------------------------
// What the agent reads (Coding Agent `spec:checkpoint.*`, English)
// ---------------------------------------------------------------------------

export const SPEC_CHECKPOINT_TEXT = {
  question: {
    requirements: (name: string) => `The requirements of spec ${name} are ready for review. Open it to read it, then Proceed or ask for a revision.`,
    bugfix: (name: string) => `The bugfix requirements of spec ${name} are ready for review. Open it to read it, then Proceed or ask for a revision.`,
    design: (name: string) => `The design of spec ${name} is ready for review. Open it to read it, then Proceed or ask for a revision.`,
    designFirst: (name: string) => `The design of spec ${name} is ready for review. Open it to read it, then derive the requirements from it or ask for a revision.`,
    tasks: (name: string) => `The tasks of spec ${name} are ready for review. Open it to read it, then run them, keep them for later, or ask for a revision.`,
    returned: (name: string, file: string) => `${file} of spec ${name} has changed since you approved it. Open it to review it again, then go on, stop here, or ask for a revision.`,
    returnedTasks: (name: string) => `tasks.md of spec ${name} has changed since you approved it. Open it to review it again, then run the tasks, keep them for later, or ask for a revision.`,
  },
  wrongMode: (mode: string) => `spec_checkpoint is only available in Spec mode, and this task is in ${mode} mode. Do not call it here.`,
  invalidName: (name: string) => `"${name}" is not a spec name: use lower-case letters, digits and hyphens, such as shopping-cart.`,
  invalidPhase: (phase: string) => `"${phase}" is not a phase. Use requirements, bugfix, design or tasks.`,
  missing: (path: string, phase: string) => `${path} does not exist. Write the ${phase} document first, then call spec_checkpoint again.`,
  notFile: (path: string) => `${path} is not a regular file (a folder or a symbolic link), so it cannot be reviewed. Write it as a regular file, then call spec_checkpoint again.`,
  tooLarge: (path: string) => `${path} is larger than 1 MB. Keep a spec's documents short, then call spec_checkpoint again.`,
  notModified: (path: string) => `${path} has not been changed in this task, so there is nothing new to review. Write or revise it first, then call spec_checkpoint again.`,
  unchangedAfterRevision: (path: string) => `${path} has not changed since the user asked for a revision. Make the changes they asked for, then call spec_checkpoint again.`,
  changedAfterApproval: {
    checkpoint: (p: { path: string; spec: string; phase: string; current: string }) => `The user approved ${p.path} at an earlier checkpoint, and it has changed since. Call spec_checkpoint with spec ${p.spec} and phase ${p.phase} first, so the user reviews the change, then call spec_checkpoint for ${p.current} again.`,
    completion: (p: { path: string; spec: string; phase: string }) => `The user approved ${p.path} at a checkpoint, and it has changed since. Call spec_checkpoint with spec ${p.spec} and phase ${p.phase} before you finish, so the user reviews the change: they can approve it, or stop there, with one click.`,
  },
  removedAfterApproval: {
    checkpoint: (p: { path: string; spec: string; phase: string; current: string }) => `The user approved ${p.path} at an earlier checkpoint, and it is gone now (deleted or moved). Call spec_checkpoint with spec ${p.spec} and phase ${p.phase} first, so the user can accept that or have it written again, then call spec_checkpoint for ${p.current} again.`,
    completion: (p: { path: string; spec: string; phase: string }) => `The user approved ${p.path} at a checkpoint, and it is gone now (deleted or moved). Call spec_checkpoint with spec ${p.spec} and phase ${p.phase} before you finish, so the user can accept that or have it written again.`,
  },
  removed: {
    question: (path: string) => `${path}, which you approved, is gone: it was deleted or moved. Accept that, or have it written again?`,
    accept: 'Accept the removal',
    restore: 'Write it again',
    accepted: (path: string) => `The user accepted that ${path} is gone, so it is no longer under review. Do not write it again unless they ask; go on with what you were doing.`,
    restored: (path: string, phase: string) => `The user wants ${path} back. Write it again as they approved it, then call spec_checkpoint with phase ${phase}.`,
    freeText: (path: string, phase: string) => `The user answered in their own words (below) about ${path}, which they approved and which is gone now. If they want it back, write it again, then call spec_checkpoint with phase ${phase}. Otherwise answer them, then call spec_checkpoint with phase ${phase} again, so they can accept the removal with one click.`,
  },
  lintErrors: (path: string, errors: string) => `${path} cannot be reviewed yet: the spec has errors. Fix every one of them, then call spec_checkpoint again:\n${errors}`,
  running: (name: string) => `Spec ${name} is running: its tasks are being worked on from its tasks.md, so its tasks cannot be changed now. Wait for the run to finish (or stop it), then call spec_checkpoint again.`,
  proceed: {
    design: (file: string) => `The user approved ${file}. Write design.md next, then call spec_checkpoint with phase design.`,
    requirementsFromDesign: 'The user approved design.md. Derive requirements.md from it next, then call spec_checkpoint with phase requirements.',
    tasks: 'The user approved design.md. Write tasks.md next, then call spec_checkpoint with phase tasks.',
    tasksAfterRequirements: (file: string) => `The user approved ${file}. Write tasks.md next (design.md is already there), then call spec_checkpoint with phase tasks.`,
    nextExists: (p: { file: string; next: string; phase: string }) => `${p.next} is already there, written against the earlier text. If you changed it in this task, or it no longer matches ${p.file} as approved now, bring it in line and call spec_checkpoint with phase ${p.phase}, so the user reviews it before anything is built on it; if it already matches and you have not changed it in this task, go on to the document after it.`,
  },
  analyze: (p: { file: string; findings: string; askWith: string; phase: string }) => `The user asked you to analyze ${p.file}. Look for logical inconsistencies, ambiguities, conflicting constraints, unstated assumptions and missing edge cases, starting from these linter findings:\n${p.findings}\nAsk about your findings with ${p.askWith}, each with suggested fixes as options. Change ${p.file} only as the user answers, then call spec_checkpoint with phase ${p.phase} again.`,
  noFindings: '(the linter found nothing)',
  refine: (file: string, phase: string) => `The user wants changes to ${file} before going on; their words are below. Revise ${file} as they ask, then call spec_checkpoint with phase ${phase} again.`,
  refineNoFeedback: (file: string, phase: string) => `The user wants changes to ${file} before going on, but did not say which. Ask them what to change with ask_followup_question; do not guess. Revise ${file}, then call spec_checkpoint with phase ${phase} again.`,
  doneLater: (name: string) => `The user approved tasks.md and will run the tasks later (Run all Tasks on the page of spec ${name} in the Specs panel). The spec is complete: finish with attempt_completion, summarising it in a few lines.`,
  ran: (outcome: string) => `The user chose to run the tasks. ${outcome} The app runs them on the spec's page, where their progress shows. Finish with attempt_completion, summarising the spec in a few lines.`,
  runRefused: (reason: string) => `The user chose to run the tasks, but the run did not start: ${reason} Tell the user what to do, then finish with attempt_completion.`,
  stopHere: {
    done: (file: string) => `The user stopped here: ${file} stays as it is now. Do not change the spec's documents and do not call spec_checkpoint again; finish with attempt_completion, saying in a sentence where the spec stands.`,
    next: (p: { file: string; path: string; spec: string; phase: string }) => `The user stopped here: ${p.file} stays as it is now. Do not change the spec's documents. ${p.path}, which the user also approved, is not as they approved it: call spec_checkpoint with spec ${p.spec} and phase ${p.phase} once more, so they can settle it with one click too, then finish with attempt_completion.`,
  },
  freeText: (file: string, phase: string) => `The user answered the checkpoint in their own words (below) instead of choosing an option. Act on what they said: if they asked for changes, make them in ${file}, then call spec_checkpoint with phase ${phase} again; if they asked a question, answer it, then call spec_checkpoint with phase ${phase} again; if they want to go on, write the next document and call spec_checkpoint for it. If they want to stop for now, make any change they asked for first; then, if a document they approved at a checkpoint is no longer exactly as they approved it, call spec_checkpoint for that document once, so they can approve it or stop with one click. Otherwise end with attempt_completion and do not call spec_checkpoint again.`,
  unanswered: 'Nobody answered the checkpoint: nobody is watching this chat. Do not go on to the next document; finish with attempt_completion, saying the document is ready for review.',
} as const;

/** The user's words as the agent reads them (Coding Agent `wrapUserMessage`). */
function userWords(text: string): string {
  return `<user_message>\n${text}\n</user_message>`;
}

/**
 * A result with the user's words attached (Coding Agent `withUserWords`): the feedback as a
 * `<user_message>`, then the comments on the document, each under the excerpt it is about.
 */
export function specCheckpointResultWithWords(result: string, answer: Pick<ParsedSpecCheckpointAnswer, 'feedback' | 'comments'>): string {
  const parts = [result];
  if (answer.feedback) parts.push(userWords(answer.feedback));
  if (answer.comments.length) {
    const entries = answer.comments.map((entry, index) => {
      const anchor = entry.quote ? `On "${entry.quote}":` : 'On the document:';
      return entry.comment ? `${index + 1}. ${anchor}\n${userWords(entry.comment)}` : `${index + 1}. ${anchor}`;
    });
    parts.push(`<review_comments>\n${entries.join('\n\n')}\n</review_comments>`);
  }
  return parts.join('\n\n');
}
