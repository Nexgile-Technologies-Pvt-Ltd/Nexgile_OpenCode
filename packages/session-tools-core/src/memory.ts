/**
 * Memory policy: what a session may do with memory (the account memory in
 * preferences.json and the project MEMORY.md), and the sensitive-topic filter
 * applied to every memory write.
 *
 * Pure and dependency-free so the tool handlers here, the prompt builders and
 * the session manager in @nexgile/shared / server-core share one rule set.
 */

/**
 * App-wide memory mode (Settings → Memory).
 * - `learn` ("Use and learn"): memories are injected and the agent may save new ones.
 * - `read` ("Use only"): memories are injected and readable; every write tool is withheld.
 * - `off`: no memory is injected, and no memory tool (read or write) is offered.
 */
export type MemoryMode = 'learn' | 'read' | 'off';

export const MEMORY_MODES: readonly MemoryMode[] = ['learn', 'read', 'off'];

export function isMemoryMode(value: unknown): value is MemoryMode {
  return typeof value === 'string' && (MEMORY_MODES as readonly string[]).includes(value);
}

/** App-wide memory settings, stored in config.json. */
export interface MemorySettings {
  mode: MemoryMode;
  /** "Include sensitive topics in memory". Off by default: writes that touch them are rejected. */
  includeSensitive: boolean;
}

export const DEFAULT_MEMORY_SETTINGS: MemorySettings = { mode: 'learn', includeSensitive: false };

/** The memory rules in force for one session, resolved from the settings and the session. */
export interface SessionMemoryPolicy {
  mode: MemoryMode;
  /** The account memory (user preferences) is read and, in `learn` mode, written. */
  accountMemory: boolean;
  /** The session has a project, so its MEMORY.md is read and, in `learn` mode, written. */
  projectMemory: boolean;
  includeSensitive: boolean;
  /** Why the mode is lower than the app setting allows (for the prompt and the UI). */
  reason?: 'setting' | 'session' | 'subagent';
}

export interface MemoryPolicyInput {
  settings: MemorySettings;
  /** The session's own memory switch; `false` turns memory off for that session only. */
  sessionMemoryEnabled?: boolean;
  /** A sub-agent (spawned by another session) reads its parent's memory but never writes. */
  readOnly?: boolean;
  hasProject: boolean;
  /** The project's "Use account memory" switch (default on). */
  projectUsesAccountMemory?: boolean;
}

/**
 * Resolve a session's memory policy. Off beats read-only beats learn:
 * the app setting `off`, then the session switch, then `read` (setting or sub-agent).
 */
export function resolveMemoryPolicy(input: MemoryPolicyInput): SessionMemoryPolicy {
  const { settings } = input;
  let mode: MemoryMode = 'learn';
  let reason: SessionMemoryPolicy['reason'];
  if (settings.mode === 'off') {
    mode = 'off';
    reason = 'setting';
  } else if (input.sessionMemoryEnabled === false) {
    mode = 'off';
    reason = 'session';
  } else if (settings.mode === 'read') {
    mode = 'read';
    reason = 'setting';
  } else if (input.readOnly) {
    mode = 'read';
    reason = 'subagent';
  }
  const on = mode !== 'off';
  return {
    mode,
    accountMemory: on && (!input.hasProject || input.projectUsesAccountMemory !== false),
    projectMemory: on && input.hasProject,
    includeSensitive: settings.includeSensitive,
    ...(reason ? { reason } : {}),
  };
}

/** Policy used where nothing else is known (tests, tools without a session manager). */
export const DEFAULT_MEMORY_POLICY: SessionMemoryPolicy = resolveMemoryPolicy({
  settings: DEFAULT_MEMORY_SETTINGS,
  hasProject: false,
});

/** Session tools that save memories. Withheld outside `learn` mode. */
export const MEMORY_WRITE_TOOLS: ReadonlySet<string> = new Set(['project_memory_append', 'update_user_preferences']);
/** Session tools that read memories. Withheld in `off` mode. */
export const MEMORY_READ_TOOLS: ReadonlySet<string> = new Set(['memory_read']);
/** Session tools that touch the account memory (withheld when a project does not use it). */
export const ACCOUNT_MEMORY_WRITE_TOOLS: ReadonlySet<string> = new Set(['update_user_preferences']);

/** Whether a policy keeps the session tool `name` (memory tools only; others always pass). */
export function memoryPolicyAllowsTool(
  name: string,
  policy: Pick<SessionMemoryPolicy, 'mode' | 'accountMemory'> | undefined,
): boolean {
  if (!policy) return true;
  if (MEMORY_READ_TOOLS.has(name)) return policy.mode !== 'off';
  if (MEMORY_WRITE_TOOLS.has(name)) {
    if (policy.mode !== 'learn') return false;
    if (ACCOUNT_MEMORY_WRITE_TOOLS.has(name) && !policy.accountMemory) return false;
  }
  return true;
}

// ============================================================
// Sensitive-topic filter
// ============================================================

/** Categories the "Include sensitive topics in memory" setting covers. */
export type SensitiveTopic =
  | 'health'
  | 'religion'
  | 'sexuality'
  | 'politics'
  | 'ethnicity'
  | 'finances'
  | 'criminal-record';

/** Patterns per category. Kept specific so ordinary coding notes ("race condition", "income tab") rarely match. */
const SENSITIVE_PATTERNS: Record<SensitiveTopic, RegExp> = {
  health: /\b(diagnos(?:ed|is|es)|medical (?:condition|history|record)|medications?|prescri(?:bed|ption)s?|therap(?:y|ist)|depress(?:ed|ion)|anxiety|adhd|autis(?:m|tic)|bipolar|schizophreni[ac]|cancer|diabet(?:es|ic)|hiv|pregnan(?:t|cy)|disabilit(?:y|ies)|mental (?:health|illness)|chronic (?:illness|pain)|surgery|illness)\b/i,
  religion: /\b(religio(?:n|us)|christian(?:ity)?|catholic|protestant|muslim|islam(?:ic)?|jewish|judaism|hindu(?:ism)?|buddhis(?:t|m)|sikh(?:ism)?|atheis(?:t|m)|agnostic|church|mosque|synagogue|faith)\b/i,
  sexuality: /\b(gay|lesbian|bisexual|transgender|queer|lgbt\w*|sexual (?:orientation|identity|activity|history|preference)|gender identity|non-binary|sex life|asexual)\b/i,
  politics: /\b(political (?:party|views?|opinions?|affiliation|beliefs?)|democrat(?:s|ic)?|republican|conservative party|labou?r party|left-wing|right-wing|votes? for|voted for|trade union|union member(?:ship)?)\b/i,
  ethnicity: /\b(ethnicity|ethnic (?:origin|background|group)|racial (?:identity|background|origin)|immigration status|citizenship status)\b/i,
  finances: /\b(salary|salaries|net worth|debts?|bank account|account number|credit (?:score|card number|history)|mortgage|bankrupt(?:cy)?|loan repayments?|tax returns?)\b/i,
  'criminal-record': /\b(criminal record|convicted|conviction|arrested|felony|prison sentence|on probation|parole)\b/i,
};

/** Secrets are never saved to memory, whatever the setting. */
const SECRET_PATTERNS: RegExp[] = [
  /\b(?:password|passwd|pwd|passphrase|api[_ -]?key|secret|access[_ -]?token|auth[_ -]?token|private[_ -]?key)\s*[:=]\s*\S{4,}/i,
  /\bsk-(?:ant-)?[A-Za-z0-9_-]{16,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

/** Sensitive categories found in `text` (empty when none). */
export function detectSensitiveTopics(text: string): SensitiveTopic[] {
  return (Object.keys(SENSITIVE_PATTERNS) as SensitiveTopic[]).filter((topic) => SENSITIVE_PATTERNS[topic].test(text));
}

/** Whether `text` holds what looks like a credential or key. */
export function containsSecret(text: string): boolean {
  return SECRET_PATTERNS.some((pattern) => pattern.test(text));
}

export type MemoryWriteCheck =
  | { allowed: true }
  | { allowed: false; reason: 'mode' | 'account-memory' | 'no-workstream' | 'secret' | 'sensitive'; topics?: SensitiveTopic[]; message: string };

/**
 * Decide whether a memory write may go ahead. `target` says which memory it writes:
 * the account memory (user preferences) or the project MEMORY.md.
 */
export function checkMemoryWrite(
  text: string,
  policy: SessionMemoryPolicy,
  target: 'account' | 'project',
): MemoryWriteCheck {
  if (policy.mode !== 'learn') {
    return {
      allowed: false,
      reason: 'mode',
      message: policy.mode === 'off'
        ? 'Memory is off for this session, so nothing can be saved.'
        : policy.reason === 'subagent'
          ? 'This session is a sub-agent: it can read its parent\'s memory but not change it.'
          : 'Memory is set to "Use only", so new memories cannot be saved.',
    };
  }
  if (target === 'account' && !policy.accountMemory) {
    return {
      allowed: false,
      reason: 'account-memory',
      message: 'This project does not use account memory. Save project knowledge with project_memory_append instead.',
    };
  }
  // Said in the person's words, with what to tell them: an agent told "not bound to a project" wrote the note into a
  // file of the repository instead, and never said that nothing was remembered
  if (target === 'project' && !policy.projectMemory) {
    return {
      allowed: false,
      reason: 'no-workstream',
      message: 'Not saved: this session is in no workstream, so there is no workstream memory. Do not save the note in a file instead unless the user asks for that. '
        + 'Tell the user that it was not remembered, and that a session started in the workstream remembers it.',
    };
  }
  if (containsSecret(text)) {
    return {
      allowed: false,
      reason: 'secret',
      message: 'The note looks like it contains a password, key or token. Secrets are never saved to memory.',
    };
  }
  if (!policy.includeSensitive) {
    const topics = detectSensitiveTopics(text);
    if (topics.length > 0) {
      return {
        allowed: false,
        reason: 'sensitive',
        topics,
        message: `Not saved: the note touches sensitive topics (${topics.join(', ')}), and "Include sensitive topics in memory" is off. Leave those details out and try again.`,
      };
    }
  }
  return { allowed: true };
}

// ============================================================
// Memory entry types
// ============================================================

/** Types a project memory note can carry (project_memory_append `type`). */
export const PROJECT_MEMORY_TYPES = ['decision', 'convention', 'gotcha', 'preference', 'fact'] as const;
export type ProjectMemoryType = typeof PROJECT_MEMORY_TYPES[number];

/** Every type the memory view shows: project note types, plus `note` (untyped) and `profile` (account facts). */
export type MemoryEntryType = ProjectMemoryType | 'note' | 'profile';
