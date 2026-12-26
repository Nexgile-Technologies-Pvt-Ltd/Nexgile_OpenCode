/**
 * Spec workflows and approval gates (E5-2 / KR-67, KR-68; E5-5; E5-6).
 *
 *   requirements-first   requirements.md → design.md → tasks.md   (feature)
 *   design-first         design.md (High-Level or Low-Level) → requirements.md → tasks.md
 *   bugfix               bugfix.md → design.md → tasks.md
 *   quick                all three documents in one pass, no gates
 *
 * Each document is a phase. In a gated flow the agent may write the current
 * phase's document (and revise earlier ones), but not a later one until the
 * user approves the current phase; the gate is enforced on the agent's file
 * writes (`checkSpecWriteGate`). Approving a phase records it in the spec's
 * `workflow.json`; reopening one withdraws its approval and every later one.
 * Pure: the state is a plain object; storage lives in workflow-store.ts.
 */
import { EARS_PROMPT_GUIDE } from './ears.ts';
import { BUGFIX_PROMPT_GUIDE } from './bugfix.ts';
import { labelled, type SpecLanguage } from './ears-languages.ts';
import { STARTER_TEXTS } from './starter-texts.ts';
import { SPEC_DOC_FILE_NAMES, type SpecDocKind, type SpecType } from './types.ts';

export type SpecFlow = 'requirements-first' | 'design-first' | 'bugfix' | 'quick';
export type DesignLevel = 'high-level' | 'low-level';

export const SPEC_FLOWS: readonly SpecFlow[] = ['requirements-first', 'design-first', 'bugfix', 'quick'];

const SPEC_DOC_FILES: Record<SpecDocKind, string> = SPEC_DOC_FILE_NAMES;

/** The flow a new spec of this type gets when none is chosen. */
export function defaultFlowForType(type: SpecType): SpecFlow {
  return type === 'bugfix' ? 'bugfix' : 'requirements-first';
}

export const SPEC_FLOW_LABELS: Record<SpecFlow, { name: string; description: string }> = {
  'requirements-first': { name: 'Requirements-First', description: 'Requirements, then design, then tasks, with your approval between each step.' },
  'design-first': { name: 'Design-First', description: 'Start from a high-level or low-level design, then derive requirements and tasks, with approvals.' },
  bugfix: { name: 'Bugfix', description: 'Current, expected and unchanged behaviour plus root cause, then the fix design and tasks.' },
  quick: { name: 'Quick Spec', description: 'Requirements, design and tasks in one pass, without approval gates.' },
};

export const DESIGN_LEVEL_LABELS: Record<DesignLevel, { name: string; description: string }> = {
  'high-level': { name: 'High-Level Design', description: 'Architecture, components, data flow and key decisions.' },
  'low-level': { name: 'Low-Level Design', description: 'Modules, interfaces, data models, algorithms and error handling.' },
};

export function isSpecFlow(v: unknown): v is SpecFlow {
  return typeof v === 'string' && (SPEC_FLOWS as readonly string[]).includes(v);
}

/** The documents of a flow, in order. */
export function flowPhases(flow: SpecFlow): SpecDocKind[] {
  switch (flow) {
    case 'design-first':
      return ['design', 'requirements', 'tasks'];
    case 'bugfix':
      return ['bugfix', 'design', 'tasks'];
    default:
      return ['requirements', 'design', 'tasks'];
  }
}

export function isGatedFlow(flow: SpecFlow): boolean {
  return flow !== 'quick';
}

export interface PhaseApproval {
  approvedAt: string;
}

export interface SpecWorkflowState {
  version: 1;
  flow: SpecFlow;
  /** The chat session working on the spec (approvals made in the app are sent to it). */
  sessionId?: string;
  /** Design-First (and optionally any flow): which design to write. */
  designLevel?: DesignLevel;
  approvals: Partial<Record<SpecDocKind, PhaseApproval>>;
  createdAt: string;
  updatedAt: string;
}

export function createWorkflowState(flow: SpecFlow, opts: { designLevel?: DesignLevel; now?: string } = {}): SpecWorkflowState {
  const now = opts.now ?? new Date().toISOString();
  const designLevel = opts.designLevel ?? (flow === 'design-first' ? 'high-level' : undefined);
  return {
    version: 1,
    flow,
    ...(designLevel ? { designLevel } : {}),
    approvals: {},
    createdAt: now,
    updatedAt: now,
  };
}

/** Parse untrusted JSON into a state, or null. */
export function parseWorkflowState(raw: unknown): SpecWorkflowState | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!isSpecFlow(r.flow)) return null;
  const approvals: SpecWorkflowState['approvals'] = {};
  if (r.approvals && typeof r.approvals === 'object') {
    for (const [k, v] of Object.entries(r.approvals as Record<string, unknown>)) {
      if (k in SPEC_DOC_FILE_NAMES && v && typeof v === 'object' && typeof (v as PhaseApproval).approvedAt === 'string') {
        approvals[k as SpecDocKind] = { approvedAt: (v as PhaseApproval).approvedAt };
      }
    }
  }
  const level = r.designLevel === 'high-level' || r.designLevel === 'low-level' ? r.designLevel : undefined;
  return {
    version: 1,
    flow: r.flow,
    ...(typeof r.sessionId === 'string' && r.sessionId ? { sessionId: r.sessionId } : {}),
    ...(level ? { designLevel: level } : {}),
    approvals,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date(0).toISOString(),
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : new Date(0).toISOString(),
  };
}

/** The phase waiting for work or approval; `null` when every phase is approved. Quick flows have no current phase. */
export function currentPhase(state: SpecWorkflowState): SpecDocKind | null {
  if (!isGatedFlow(state.flow)) return null;
  return flowPhases(state.flow).find((p) => !state.approvals[p]) ?? null;
}

export function isPhaseApproved(state: SpecWorkflowState, phase: SpecDocKind): boolean {
  return !!state.approvals[phase];
}

/** Whether the agent may write this document now. */
export function canWritePhase(state: SpecWorkflowState, doc: SpecDocKind): boolean {
  if (!isGatedFlow(state.flow)) return true;
  const phases = flowPhases(state.flow);
  const idx = phases.indexOf(doc);
  if (idx < 0) return true; // not part of this flow (e.g. requirements.md in a bug spec): not gated
  const cur = currentPhase(state);
  if (cur === null) return true;
  return idx <= phases.indexOf(cur);
}

export class SpecGateError extends Error {}

/** Approve the current phase. Throws when `phase` is not the current one. */
export function approvePhase(state: SpecWorkflowState, phase: SpecDocKind, now = new Date().toISOString()): SpecWorkflowState {
  if (!isGatedFlow(state.flow)) throw new SpecGateError('Quick specs have no approval gates.');
  const cur = currentPhase(state);
  if (cur === null) throw new SpecGateError('Every phase of this spec is already approved.');
  if (cur !== phase) {
    throw new SpecGateError(`Approve ${SPEC_DOC_FILES[cur]} first: it is the current step of this spec.`);
  }
  return { ...state, approvals: { ...state.approvals, [phase]: { approvedAt: now } }, updatedAt: now };
}

/** Withdraw the approval of `phase` and of every later phase, so it can be revised. */
export function reopenPhase(state: SpecWorkflowState, phase: SpecDocKind, now = new Date().toISOString()): SpecWorkflowState {
  const phases = flowPhases(state.flow);
  const idx = phases.indexOf(phase);
  if (idx < 0) return state;
  const approvals = { ...state.approvals };
  for (const p of phases.slice(idx)) delete approvals[p];
  return { ...state, approvals, updatedAt: now };
}

/** Longest chat reply read as an approval: anything longer is feedback for the agent. */
const MAX_APPROVAL_REPLY_CHARS = 120;
const APPROVAL_RE = /\b(?:i approve|approved?|approving|lgtm|looks good|looks great|looks fine|go ahead|proceed|ship it|sounds good|move on)\b/;
const BARE_APPROVAL_RE = /^(?:yes|yep|yeah|ok|okay|sure|great|perfect|continue|next|good)(?:\s+(?:please|thanks|thank you))?[.! ]*$/;
const NOT_APPROVAL_RE = /\b(?:not|don't|dont|do not|no|but|change|instead|however|wait|before|except|unless|fix)\b|\?/;

/**
 * Whether a short chat reply approves the document the agent asked the user to
 * review ("looks good", "approved, go ahead", "yes"). Replies with changes,
 * questions or reservations are not approvals.
 */
export function isApprovalReply(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!t || t.length > MAX_APPROVAL_REPLY_CHARS) return false;
  if (NOT_APPROVAL_RE.test(t)) return false;
  return APPROVAL_RE.test(t) || BARE_APPROVAL_RE.test(t);
}

/** Longest reply read as an approval that names changes: they take words. */
const MAX_APPROVAL_WITH_CHANGES_CHARS = 1_500;
const APPROVES_FIRST_RE = /^(?:(?:ok|okay|yes|great|good|thanks|thank you)[,.! ]+)?(?:i approve|approved?|lgtm)\b/;
const GOES_ON_RE = /\b(?:go on|go ahead|carry on|continue|proceed|move on|(?:then|and|now) (?:write|do|start|draft)|next (?:document|step))\b/;
const HOLDS_BACK_RE = /\?|\b(?:wait|hold|stop|show me|let me|tell me|ask me|again|(?:not|\w+n't|dont|never|nothing)(?: yet)?(?: \w+)? (?:approv\w*|go|continue|proceed|move|carry|write|start|draft))\b/;

/**
 * Whether a chat reply approves the document under review with changes and says to go on
 * ("Approved with one change: at most ten, not five. Then go on with the design."). The
 * approval opens the reply, the word to go on is there, and nothing asks to see it again.
 */
export function isApprovalWithChanges(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ');
  if (t.length > MAX_APPROVAL_WITH_CHANGES_CHARS) return false;
  return APPROVES_FIRST_RE.test(t) && GOES_ON_RE.test(t) && !HOLDS_BACK_RE.test(t);
}

/** Phase after `phase` in the flow, or null. */
export function nextPhase(flow: SpecFlow, phase: SpecDocKind): SpecDocKind | null {
  const phases = flowPhases(flow);
  return phases[phases.indexOf(phase) + 1] ?? null;
}

/** Map a file name inside a spec folder to its document kind. */
export function docKindForFile(fileName: string): SpecDocKind | null {
  const lower = fileName.toLowerCase();
  for (const [kind, file] of Object.entries(SPEC_DOC_FILES) as Array<[SpecDocKind, string]>) {
    if (lower === file) return kind;
  }
  return null;
}

/** Reason shown to the agent when a write is blocked by a gate. */
export function gateBlockReason(specName: string, state: SpecWorkflowState, doc: SpecDocKind): string {
  const cur = currentPhase(state)!;
  return [
    `Spec "${specName}" is waiting for the user to approve ${SPEC_DOC_FILES[cur]} before ${SPEC_DOC_FILES[doc]} can be written.`,
    `Stop here: in Spec mode, call spec_checkpoint with spec ${specName} and phase ${cur} so the user reviews it; otherwise summarise ${SPEC_DOC_FILES[cur]} and ask the user to review it and approve it (the "Approve" button on the spec, or by replying that they approve).`,
    'Do not write the next document until they do. Only the user can record the approval: no file, command or tool of yours does, so do not look for one.',
  ].join(' ');
}

/** The spec and the document that a refused write waits for, read back from `gateBlockReason`'s text; null when it is another text. */
export function parseGateBlockReason(text: string): { specName: string; waitingFor: SpecDocKind } | null {
  const match = /Spec "([^"\n]+)" is waiting for the user to approve (\S+) before \S+ can be written\./.exec(text);
  const waitingFor = match ? docKindForFile(match[2]!) : null;
  return match && waitingFor ? { specName: match[1]!, waitingFor } : null;
}

// ---------------------------------------------------------------------------
// Design templates (KR-68)
// ---------------------------------------------------------------------------

export function buildDesignTemplate(featureName: string, level: DesignLevel = 'high-level', language: SpecLanguage = 'en'): string {
  const { title, [level]: design } = STARTER_TEXTS[language].design;
  return [`# ${labelled(language, title, featureName)}`, '', design.level, '', ...design.sections.flatMap(([heading, hint]) => [`## ${heading}`, '', hint, ''])].join('\n');
}

/** How design.md is written at each level (the desktop phase prompts and SAG-01's agent jobs). */
export const DESIGN_GUIDE: Record<DesignLevel, string> = {
  'high-level':
    'Write design.md as a High-Level Design: Overview, Architecture (a mermaid diagram where it helps), Components, Data Flow, Key Decisions with trade-offs, Risks and Non-Functional Requirements. Stay at the level of components and their contracts.',
  'low-level':
    'Write design.md as a Low-Level Design: Overview, Modules and Files (every file to add or change), Interfaces (exact signatures and types), Data Models, Algorithms and Logic, Error Handling, Testing Strategy. Be concrete enough that each task can be implemented without further design.',
};

export const TASKS_PROMPT_GUIDE = [
  'Write tasks.md as "# Implementation Plan" followed by a checkbox list:',
  '- One "- [ ] N. <title>" per task, with sub-tasks "- [ ] N.M <title>" indented under it only when the task is too large for one pull request. Every task without sub-tasks, and every sub-task, is built on its own by one agent in one pull request.',
  '- A title is one line of at most 80 characters that starts with a verb and names the outcome. How to do it goes into the bullets under it.',
  '- Under each task, bullets with what to do, then "_Requirements: 1.1, 2.3_" naming the acceptance criteria it covers. When a task has sub-tasks, each sub-task has its own "_Requirements:_" line with the criteria it meets, and the task itself has none: whoever builds a sub-task sees only that sub-task\'s line.',
  '- A task that no criterion asks for (it creates the project, or checks each pull request) has "_Requirements: none_".',
  '- Add "_Depends: N_" to every task that needs another task first. Tasks without a dependency between them can run in parallel, so only declare real ones.',
  '- Write the "_Requirements: …_" and "_Depends: …_" lines exactly like that, as a bullet of their own without backticks, quotes or bold: anything else is read as plain text and the link is lost.',
  '- Mark tasks that are nice-to-have (extra tests, docs) as optional with "- [ ]*".',
  '- Each task is a coding step an agent can finish and verify on its own, so it includes its tests: never write a task or sub-task that only adds the tests of another one. Do not include deployment or user acceptance testing.',
  '- Parts that nothing starts are not finished. When the design adds something that runs or is opened (a service, a scheduled job, a route, a page, a command), one task connects it to what starts it in the product: the entry point, its registration and configuration beside those of its neighbours. Its test starts it that way and uses it, instead of calling the parts.',
].join('\n');

/**
 * LNG-3: the title and the sections a design (`fix`: a bug's) or a task list has in another language than English, as
 * a line below its guide; '' in English, whose guides name them. The keys of `tasks.md` are the same in every language.
 */
export function translatedSectionsGuide(target: 'design' | 'tasks', language: SpecLanguage, options: { level?: DesignLevel; fix?: boolean } = {}): string {
  if (language === 'en') return '';
  const { design, fixDesign, tasks } = STARTER_TEXTS[language];
  if (target === 'tasks') return `\nIts title is "# ${tasks.title}".`;
  const sections = options.fix ? [...fixDesign.sections.map(([heading]) => heading), fixDesign.testPlan] : design[options.level ?? 'high-level'].sections.map(([heading]) => heading);
  return `\nIts title is "# ${options.fix ? fixDesign.title : design.title}", its sections, in that order: ${sections.map((heading) => `"## ${heading}"`).join(', ')}.`;
}

export interface PhasePromptInput {
  specName: string;
  /** Spec folder, relative to the project root (e.g. `.nexgile/specs/sign-in`). */
  specDir: string;
  state: SpecWorkflowState;
  /** The user's description of the feature or bug (first message only). */
  request?: string;
}

/** Instruction for the agent to write the given phase's document. */
export function buildPhasePrompt(input: PhasePromptInput, phase: SpecDocKind): string {
  const { state, specDir } = input;
  const file = `${specDir}/${SPEC_DOC_FILES[phase]}`;
  const phases = flowPhases(state.flow);
  const earlier = phases.slice(0, phases.indexOf(phase)).map((p) => `${specDir}/${SPEC_DOC_FILES[p]}`);
  const lines: string[] = [];
  if (input.request?.trim()) lines.push(`Request: ${input.request.trim()}`, '');
  lines.push(`Write ${file} for the spec "${input.specName}".`);
  if (earlier.length) lines.push(`Base it on the approved ${earlier.join(' and ')}. Read them first.`);
  lines.push('Read the relevant code in the project before writing, so the document fits what exists.', '');
  if (phase === 'requirements') lines.push(EARS_PROMPT_GUIDE);
  else if (phase === 'bugfix') lines.push(BUGFIX_PROMPT_GUIDE);
  else if (phase === 'design') {
    lines.push(DESIGN_GUIDE[state.designLevel ?? 'high-level']);
    if (state.flow === 'bugfix') lines.push('This is a fix design: root cause analysis, fix approach, alternatives, regression risk and test plan.');
  } else lines.push(TASKS_PROMPT_GUIDE);
  if (isGatedFlow(state.flow)) {
    const next = nextPhase(state.flow, phase);
    lines.push(
      '',
      next
        ? `When ${SPEC_DOC_FILES[phase]} is written, stop and ask the user to review and approve it. Do not start ${SPEC_DOC_FILES[next]} until they approve.`
        : `When ${SPEC_DOC_FILES[phase]} is written, stop and ask the user to review and approve it. Do not start implementing tasks.`,
    );
  }
  return lines.join('\n');
}

/** One-pass prompt for a Quick Spec (KR-72): every document, no stops. */
export function buildQuickSpecPrompt(input: Omit<PhasePromptInput, 'state'> & { designLevel?: DesignLevel }): string {
  const d = input.specDir;
  return [
    ...(input.request?.trim() ? [`Request: ${input.request.trim()}`, ''] : []),
    `Create the complete spec "${input.specName}" in one pass, without stopping for approval:`,
    `1. ${d}/requirements.md`,
    `2. ${d}/design.md`,
    `3. ${d}/tasks.md`,
    'Read the relevant code in the project first.',
    '',
    EARS_PROMPT_GUIDE,
    '',
    DESIGN_GUIDE[input.designLevel ?? 'high-level'],
    '',
    TASKS_PROMPT_GUIDE,
    '',
    'When all three files are written, give a short summary of the spec. Do not start implementing tasks.',
  ].join('\n');
}

/** Message sent to the spec's agent after the user approves a phase in the app. */
export function buildApprovalMessage(input: PhasePromptInput, approved: SpecDocKind): string {
  const next = currentPhase(input.state);
  if (!next) {
    return `I approve ${SPEC_DOC_FILES[approved]}. The spec "${input.specName}" is complete; do not start implementing tasks unless I ask.`;
  }
  return `I approve ${SPEC_DOC_FILES[approved]}.\n\n${buildPhasePrompt(input, next)}`;
}

/** The status line for a spec's workflow (Specs panel, spec page). */
export function describeWorkflow(state: SpecWorkflowState): string {
  if (!isGatedFlow(state.flow)) return SPEC_FLOW_LABELS.quick.name;
  const cur = currentPhase(state);
  const label = SPEC_FLOW_LABELS[state.flow].name + (state.flow === 'design-first' && state.designLevel ? ` (${DESIGN_LEVEL_LABELS[state.designLevel].name})` : '');
  return cur ? `${label}: waiting for ${SPEC_DOC_FILES[cur]} approval` : `${label}: all phases approved`;
}
