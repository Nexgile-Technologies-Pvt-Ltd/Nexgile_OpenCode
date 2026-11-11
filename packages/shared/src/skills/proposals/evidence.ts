import type { Message } from '@nexgile/core/types';
import { redactSecretsInText } from '../../utils/redaction.ts';
import { collapse } from './judgement.ts';
import { scrubPaths, type PathScrub } from './draft.ts';
import { SKILL_PROPOSAL_LIMITS } from './types.ts';

/**
 * What the skill judgement reads (SKL-08, after the Coding Agent's evidence.ts): the
 * request, the conversation, the final answer, the files changed, plus what a procedure
 * is made of: the steps the task took, in order, and the skills it loaded and could have
 * used. Every section is redacted and the whole is fenced, so session text reaches the
 * model as data, never as instructions. Paths under the folder are made relative and the
 * home folder becomes `~`, so the draft has nothing personal to copy. Pure.
 */

const STEP_MAX_CHARS = 200;
const STEPS_MAX = 60;
const LOADED_SKILL_MAX_CHARS = 4_000;
const LOADED_SKILLS_MAX = 3;
const AVAILABLE_SKILLS_MAX = 50;
const AVAILABLE_DESCRIPTION_MAX_CHARS = 160;
const USER_MAX_CHARS = 1_500;
const ASSISTANT_MAX_CHARS = 600;
const DIFF_FILE_LIMIT = 30;
const EVIDENCE_FENCE = 'nexgile-skill-evidence-v1';

/** Tools that are the task's own bookkeeping, not steps of a procedure. */
const NOT_A_STEP: ReadonlySet<string> = new Set(['TodoWrite', 'todo_write', 'update_todo_list', 'SubmitPlan', 'set_session_labels', 'set_session_status', 'report_to_project']);
/** Tools that change a file. */
const FILE_CHANGING: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'edit', 'write', 'multi_edit', 'apply_patch']);
const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'bash', 'shell', 'PowerShell']);

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

const redact = redactSecretsInText;

/** A tool call of the main agent (not a subagent's). */
function isTopLevelTool(message: Message): boolean {
  return message.role === 'tool' && !message.parentToolUseId && !!message.toolName;
}

/** A message the person wrote (not a hidden one the app sent). */
function isPersonMessage(message: Message): boolean {
  return message.role === 'user' && !message.hidden;
}

/** The messages of the latest request: from the person's last message to the end. */
export function latestRequest(messages: readonly Message[]): Message[] {
  for (let index = messages.length - 1; index >= 0; index--) {
    if (isPersonMessage(messages[index]!)) return messages.slice(index);
  }
  return messages.slice();
}

/** Tool calls the main agent made in `messages`: the threshold under which there is no procedure to judge. */
export function countToolCalls(messages: readonly Message[]): number {
  return messages.filter(message => isTopLevelTool(message) && !NOT_A_STEP.has(message.toolName!)).length;
}

function toolTarget(input: Record<string, unknown> | undefined): string | undefined {
  if (!input) return undefined;
  return str(input.skill) ?? str(input.command) ?? str(input.file_path) ?? str(input.path) ?? str(input.notebook_path)
    ?? str(input.pattern) ?? str(input.query) ?? str(input.url);
}

/**
 * The steps a task took, one line each, in order: the commands it ran (with the start of
 * what they printed), the files it read and changed, the skills and MCP tools it used.
 * Consecutive repeats are folded into one line.
 */
export function taskSteps(messages: readonly Message[], scrub: PathScrub = {}): string[] {
  const steps: string[] = [];
  const push = (line: string) => {
    const clipped = collapse(scrubPaths(redact(line), scrub), STEP_MAX_CHARS);
    if (clipped && steps[steps.length - 1] !== clipped) steps.push(clipped);
  };
  for (const message of messages) {
    if (!isTopLevelTool(message) || NOT_A_STEP.has(message.toolName!)) continue;
    const tool = message.toolName!;
    const target = toolTarget(message.toolInput);
    if (SHELL_TOOLS.has(tool) && target) {
      const output = str(message.toolResult);
      push(output ? `ran: ${target} -> ${output}` : `ran: ${target}`);
      continue;
    }
    if (tool.startsWith('mcp__')) {
      push(`mcp: ${tool.slice(5).replace('__', '/')}`);
      continue;
    }
    push(target ? `${tool}: ${target}` : tool);
  }
  if (steps.length <= STEPS_MAX) return steps;
  const head = Math.floor(STEPS_MAX / 2);
  return [...steps.slice(0, head), `[… ${steps.length - STEPS_MAX} steps omitted]`, ...steps.slice(steps.length - (STEPS_MAX - head))];
}

/** The files a task changed, in order first seen. */
export function changedFiles(messages: readonly Message[]): string[] {
  const files: string[] = [];
  for (const message of messages) {
    if (!isTopLevelTool(message) || !FILE_CHANGING.has(message.toolName!)) continue;
    const file = str(message.toolInput?.file_path) ?? str(message.toolInput?.path) ?? str(message.toolInput?.notebook_path);
    if (file && !files.includes(file)) files.push(file);
  }
  return files;
}

/**
 * The skills a task loaded, in the order first seen: each Skill tool call, each read of a
 * skill's SKILL.md, and each `[skill:…]` mention or `/name` the person typed that names a
 * skill in `known`.
 */
export function loadedSkillNames(messages: readonly Message[], known: ReadonlySet<string>): string[] {
  const names: string[] = [];
  const add = (name: string | undefined) => {
    if (name && known.has(name) && !names.includes(name)) names.push(name);
  };
  for (const message of messages) {
    if (isTopLevelTool(message)) {
      const tool = message.toolName!;
      if (tool === 'Skill' || tool === 'skill') {
        const skill = str(message.toolInput?.skill) ?? str(message.toolInput?.name);
        add(skill?.split(':').pop());
      } else if (/^(Read|read|view)$/.test(tool)) {
        const path = str(message.toolInput?.file_path) ?? str(message.toolInput?.path);
        const match = path?.match(/([^/\\]+)[/\\]SKILL\.md$/);
        add(match?.[1]);
      }
      continue;
    }
    if (isPersonMessage(message) && message.content) {
      for (const match of message.content.matchAll(/\[skill:(?:[^\]:]+:)?([a-z0-9]+(?:-[a-z0-9]+)*)\]/g)) add(match[1]);
      for (const match of message.content.matchAll(/(?:^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/g)) add(match[1]);
    }
  }
  return names;
}

export interface LoadedSkillEvidence {
  name: string;
  description: string;
  /** The SKILL.md's body, after its front matter. */
  body: string;
}

export interface SkillProposalEvidenceInput {
  /** The session's messages. */
  messages: readonly Message[];
  loaded: readonly LoadedSkillEvidence[];
  available: readonly { name: string; description: string }[];
  scrub?: PathScrub;
  maxChars?: number;
}

/** Fences inside a section become harmless, so the evidence block cannot be closed from inside. */
function neutralizeFences(text: string): string {
  return text.replace(/```/g, "'''");
}

function renderEvidence(sections: ReadonlyArray<{ name: string; body: string }>, maxChars: number): string {
  const rendered = sections
    .filter(section => section.body.trim() !== '')
    .map(section => `## ${section.name}\n${neutralizeFences(section.body.trim())}`)
    .join('\n\n');
  const clipped = rendered.length > maxChars ? `${rendered.slice(0, maxChars)}\n\n[evidence truncated at ${maxChars} characters]` : rendered;
  return `\`\`\`${EVIDENCE_FENCE}\n${clipped}\n\`\`\``;
}

/** The judgement's evidence: one fenced block, sections in the order they are protected in. */
export function buildSkillProposalEvidence(input: SkillProposalEvidenceInput): string {
  const maxChars = input.maxChars ?? SKILL_PROPOSAL_LIMITS.EVIDENCE_MAX_CHARS;
  const sectionBudget = Math.floor(maxChars * 0.25);
  const scrub = input.scrub ?? {};
  const clean = (text: string, limit: number) => collapse(scrubPaths(redact(text), scrub), limit);

  const visible = input.messages.filter(m => isPersonMessage(m) || (m.role === 'assistant' && !m.isIntermediate && !m.parentToolUseId));
  const latestUser = [...visible].reverse().find(m => m.role === 'user')?.content ?? '';
  const latestAssistant = [...visible].reverse().find(m => m.role === 'assistant')?.content ?? '';
  const window = visible.slice(-SKILL_PROPOSAL_LIMITS.TURN_MESSAGE_WINDOW);
  // The final exchange has its own sections
  const earlier = window.slice(0, Math.max(0, window.length - 2));
  const conversation = earlier
    .map(m => `[${m.role}] ${clean(m.content, m.role === 'user' ? USER_MAX_CHARS : ASSISTANT_MAX_CHARS)}`)
    .join('\n');

  const loaded = input.loaded.slice(0, LOADED_SKILLS_MAX).map(skill => {
    const body = scrubPaths(redact(skill.body), scrub);
    const clipped = body.length > LOADED_SKILL_MAX_CHARS ? `${body.slice(0, LOADED_SKILL_MAX_CHARS)}\n[… clipped]` : body;
    return `### ${skill.name}\ndescription: ${clean(skill.description, 1024)}\n${clipped}`;
  }).join('\n\n');
  const available = input.available.slice(0, AVAILABLE_SKILLS_MAX)
    .map(skill => `- ${skill.name}: ${clean(skill.description, AVAILABLE_DESCRIPTION_MAX_CHARS)}`)
    .join('\n');
  const files = changedFiles(input.messages);
  const diffSummary = [
    ...files.slice(0, DIFF_FILE_LIMIT).map(file => `changed ${scrubPaths(file, scrub)}`),
    ...(files.length > DIFF_FILE_LIMIT ? [`… and ${files.length - DIFF_FILE_LIMIT} more files`] : []),
  ].join('\n');

  return renderEvidence([
    { name: 'latest_user', body: clean(latestUser, sectionBudget) },
    { name: 'loaded_skills', body: loaded || '(none)' },
    { name: 'steps', body: taskSteps(input.messages, scrub).join('\n') },
    { name: 'conversation', body: conversation },
    { name: 'latest_assistant', body: clean(latestAssistant, sectionBudget) },
    { name: 'diff_summary', body: diffSummary },
    { name: 'available_skills', body: available || '(none)' },
  ], maxChars);
}
