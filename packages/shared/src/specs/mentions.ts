/**
 * `#spec` context provider: a `[spec:<name>]` mention in a chat message adds
 * the spec's documents to the message as context, for every backend
 * (resolved in BaseAgent.chat()).
 *
 *   [spec:dark-mode] → [Mentioned spec: dark-mode (at /project/.nexgile/specs/dark-mode)]
 *   plus a <spec_context> block with the contents of requirements.md / bugfix.md,
 *   design.md and tasks.md (each capped, and the whole block capped).
 */

import { escapePromptXmlAttr, sanitizePromptBody } from '../prompts/prompt-sanitize.ts';
import { SPEC_MENTION_PATTERN } from '../mentions/index.ts';
import { loadSpec } from './storage.ts';
import { lintEarsRequirements, parseRequirementsMd } from '@nexgile/spec-model/ears';
import { validateBugfixMd } from '@nexgile/spec-model/bugfix';
import { currentPhase, describeWorkflow, flowPhases, isGatedFlow } from '@nexgile/spec-model/flows';
import type { SpecDetail } from '@nexgile/spec-model/types';

/** Per-document cap on injected characters. */
export const SPEC_CONTEXT_MAX_DOC_CHARS = 24_000;
/** Cap on all injected spec content of one message. */
export const SPEC_CONTEXT_MAX_TOTAL_CHARS = 60_000;

const SPEC_CONTEXT_TAGS = ['spec_context', 'spec_document', 'ears_check', 'bugfix_check', 'spec_workflow'] as const;

/** Spec names mentioned via `[spec:<name>]`, in order, without duplicates. */
export function parseSpecMentions(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(new RegExp(SPEC_MENTION_PATTERN.source, 'g'))) {
    const name = match[1]!;
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

export interface FormatSpecContextOptions {
  maxDocChars?: number;
  /** Characters still available for this spec (the caller tracks the total) */
  maxChars?: number;
}

/** The `<spec_context>` block for one spec. */
export function formatSpecContext(spec: SpecDetail, options: FormatSpecContextOptions = {}): string {
  const maxDocChars = options.maxDocChars ?? SPEC_CONTEXT_MAX_DOC_CHARS;
  let budget = options.maxChars ?? SPEC_CONTEXT_MAX_TOTAL_CHARS;
  const lines: string[] = [
    `<spec_context name="${escapePromptXmlAttr(spec.name)}" type="${spec.type}" path="${escapePromptXmlAttr(spec.path)}">`,
    `The user added this spec as context. Its documents are below (as of this message); edit them at the paths shown.`,
  ];
  for (const doc of spec.docs) {
    const content = spec.contents[doc.kind];
    if (content === undefined) {
      lines.push(`<spec_document kind="${doc.kind}" path="${escapePromptXmlAttr(doc.path)}" missing="true" />`);
      continue;
    }
    const limit = Math.max(0, Math.min(maxDocChars, budget));
    const truncated = content.length > limit;
    const body = sanitizePromptBody(truncated ? content.slice(0, limit) : content, SPEC_CONTEXT_TAGS);
    budget -= Math.min(content.length, limit);
    lines.push(`<spec_document kind="${doc.kind}" path="${escapePromptXmlAttr(doc.path)}"${truncated ? ' truncated="true"' : ''}>`);
    lines.push(body.trimEnd());
    if (truncated) lines.push(`[… truncated: ${content.length - limit} more characters. Read the file for the rest.]`);
    lines.push('</spec_document>');
  }
  // Workflow and approval gates (E5-2): which document is next and what waits for approval.
  const workflow = spec.workflow;
  if (workflow) {
    const files = Object.fromEntries(spec.docs.map(d => [d.kind, d.fileName]));
    const order = flowPhases(workflow.flow).map(p => files[p] ?? p).join(' → ');
    lines.push(`<spec_workflow flow="${workflow.flow}"${workflow.designLevel ? ` design_level="${workflow.designLevel}"` : ''}>`);
    lines.push(`${describeWorkflow(workflow)}. Order: ${order}.`);
    const current = currentPhase(workflow);
    if (isGatedFlow(workflow.flow) && current) {
      const approved = flowPhases(workflow.flow).filter(p => workflow.approvals[p]).map(p => files[p] ?? p);
      if (approved.length) lines.push(`Approved: ${approved.join(', ')}.`);
      lines.push(`Work on ${files[current] ?? current} now. Later documents are locked until the user approves it: when it is ready, ask them to review and approve it.`);
    }
    lines.push('</spec_workflow>');
  }
  // EARS form of the requirements (E5-3): point the agent at criteria to rewrite.
  const requirements = spec.contents.requirements;
  if (requirements !== undefined) {
    const issues = lintEarsRequirements(parseRequirementsMd(requirements));
    if (issues.length > 0) {
      lines.push(`<ears_check issues="${issues.length}">`);
      for (const issue of issues.slice(0, 20)) lines.push(`- ${issue.message}`);
      if (issues.length > 20) lines.push(`- … and ${issues.length - 20} more.`);
      lines.push('</ears_check>');
    }
  }
  // Completeness of bugfix.md (E5-5): the four sections must be filled in.
  const bugfix = spec.contents.bugfix;
  if (bugfix !== undefined) {
    const issues = validateBugfixMd(bugfix);
    if (issues.length > 0) {
      lines.push(`<bugfix_check issues="${issues.length}">`);
      for (const issue of issues) lines.push(`- ${issue.message}`);
      lines.push('</bugfix_check>');
    }
  }
  lines.push('</spec_context>');
  return lines.join('\n');
}

export interface ResolvedSpecMentions {
  /** The message with each `[spec:<name>]` replaced by a readable marker */
  text: string;
  /** The `<spec_context>` blocks of the mentioned specs that exist, or null */
  context: string | null;
  /** Mentioned specs that do not exist under the project root */
  missing: string[];
}

/**
 * Resolve `[spec:<name>]` mentions against the project's `.nexgile/specs/`.
 * Text without spec mentions comes back unchanged with `context: null`.
 */
export function resolveSpecMentions(
  text: string,
  projectRoot: string,
  options: { maxDocChars?: number; maxTotalChars?: number } = {},
): ResolvedSpecMentions {
  const names = parseSpecMentions(text);
  if (names.length === 0) return { text, context: null, missing: [] };

  const found = new Map<string, SpecDetail>();
  const missing: string[] = [];
  for (const name of names) {
    let spec: SpecDetail | null = null;
    try {
      spec = loadSpec(projectRoot, name);
    } catch {
      spec = null;
    }
    if (spec) found.set(name, spec);
    else missing.push(name);
  }

  const resolvedText = text.replace(new RegExp(SPEC_MENTION_PATTERN.source, 'g'), (_match, name: string) => {
    const spec = found.get(name);
    return spec ? `[Mentioned spec: ${name} (at ${spec.path})]` : `[Mentioned spec: ${name} (not found)]`;
  });

  let remaining = options.maxTotalChars ?? SPEC_CONTEXT_MAX_TOTAL_CHARS;
  const blocks: string[] = [];
  for (const spec of found.values()) {
    const block = formatSpecContext(spec, { maxDocChars: options.maxDocChars, maxChars: remaining });
    blocks.push(block);
    const used = Object.values(spec.contents).reduce((sum, c) => sum + (c?.length ?? 0), 0);
    remaining = Math.max(0, remaining - used);
  }

  return { text: resolvedText, context: blocks.length > 0 ? blocks.join('\n\n') : null, missing };
}
