/**
 * Built-in prompt commands (MSH-08): `/init`, `/review`, `/security-review` and `/create-skill`.
 *
 * They are sent like any message: the chat shows the command as typed and the model gets the
 * prompt built here, which the server fills in with what it found (the change set to review,
 * scanner findings, the project's instruction files). No command file, skill or steering file
 * of a project can replace them (their names are reserved, editor-commands.ts).
 *
 * Pure: safe to import anywhere.
 */

export const PROMPT_COMMAND_IDS = ['init', 'review', 'security-review', 'create-skill'] as const;
export type PromptCommandId = typeof PROMPT_COMMAND_IDS[number];

export interface PromptSlashCommand {
  id: PromptCommandId;
  /** English description (the menu shows `slash.prompt.<id>.description`) */
  description: string;
  /** Argument hint shown after the name in the `/` menu ('' when it takes none) */
  argumentHint: string;
}

/** The prompt commands in `/` menu order, with their descriptions and argument hints. */
export const PROMPT_SLASH_COMMANDS: readonly PromptSlashCommand[] = [
  { id: 'init', description: 'Analyze the codebase and create or update AGENTS.md', argumentHint: '' },
  { id: 'review', description: 'Review code changes with reviewer sub-agents', argumentHint: '[uncommitted|staged|unpushed|branch|commit|pr] [guidance]' },
  { id: 'security-review', description: 'Review code for security issues, with scanner findings', argumentHint: '[scope] [quick|deep] [--fix] [--until-clean[=N]]' },
  { id: 'create-skill', description: 'Create a skill from a description or from this chat', argumentHint: '[what] [--from-chat] [--global]' },
];

export function isPromptCommandId(name: string): name is PromptCommandId {
  return (PROMPT_COMMAND_IDS as readonly string[]).includes(name.toLowerCase());
}

function words(args: string): string[] {
  return args.trim() ? args.trim().split(/\s+/) : [];
}

// ---------------------------------------------------------------------------
// /review
// ---------------------------------------------------------------------------

export const REVIEW_TARGETS = ['uncommitted', 'staged', 'unpushed', 'branch', 'commit', 'pr'] as const;
export type ReviewTarget = typeof REVIEW_TARGETS[number];

export interface ReviewArgs {
  target: ReviewTarget;
  /** `commit <sha>` or `pr <number|url>` */
  ref?: string;
  /** Free text after the target: what to look at */
  guidance: string;
}

/** `/review [target] [ref] [guidance]`; without a target it reviews the uncommitted changes. */
export function parseReviewArgs(args: string): ReviewArgs {
  const parts = words(args);
  const first = parts[0]?.toLowerCase();
  if (!first || !(REVIEW_TARGETS as readonly string[]).includes(first)) {
    return { target: 'uncommitted', guidance: parts.join(' ') };
  }
  const target = first as ReviewTarget;
  let rest = parts.slice(1);
  let ref: string | undefined;
  if (target === 'commit' && rest[0] && /^[0-9a-f]{4,40}$|^HEAD(~\d+|\^+)?$|^[\w./-]+@\{[^}]+\}$/i.test(rest[0])) {
    ref = rest[0];
    rest = rest.slice(1);
  } else if (target === 'pr' && rest[0] && /^#?\d+$|^https?:\/\//.test(rest[0])) {
    ref = rest[0].replace(/^#/, '');
    rest = rest.slice(1);
  }
  return { target, ...(ref ? { ref } : {}), guidance: rest.join(' ') };
}

/** The changes a review looks at, as the server found them with git */
export interface ReviewChangeSet {
  target: ReviewTarget;
  ref?: string;
  /** Git commands that show this change set (the agent runs them for more detail) */
  commands: string[];
  /** Changed files with their git status letter, e.g. "M src/app.ts" */
  files: string[];
  /** The diff, cut when long */
  diff: string;
  diffTruncated: boolean;
  /** Why the change set could not be read (not a git repository, no upstream…) */
  error?: string;
}

const TARGET_LABELS: Record<ReviewTarget, string> = {
  uncommitted: 'the uncommitted changes (staged, unstaged and untracked files)',
  staged: 'the staged changes only (what `git commit` would commit now)',
  unpushed: 'the commits not pushed to the upstream branch yet',
  branch: 'all changes on this branch since it left the default branch',
  commit: 'one commit',
  pr: 'a pull request',
};

export function describeReviewTarget(target: ReviewTarget, ref?: string): string {
  if (target === 'commit') return ref ? `commit ${ref}` : 'the last commit (HEAD)';
  if (target === 'pr') return ref ? `pull request ${ref}` : 'the pull request of this branch';
  return TARGET_LABELS[target];
}

function changeSetSection(changeSet: ReviewChangeSet, heading: string): string[] {
  const lines = [`<${heading}>`, `Scope: ${describeReviewTarget(changeSet.target, changeSet.ref)}.`];
  if (changeSet.commands.length > 0) lines.push(`Commands that show it: ${changeSet.commands.map(c => `\`${c}\``).join(', ')}`);
  if (changeSet.error) {
    lines.push(`The app could not read it: ${changeSet.error}`);
  } else if (changeSet.target === 'pr' && !changeSet.diff.trim()) {
    lines.push('The app does not fetch pull requests: read it with the commands above.');
  } else if (changeSet.files.length === 0 && !changeSet.diff.trim()) {
    lines.push('There are no changes in this scope.');
  } else {
    lines.push('Changed files:', ...changeSet.files.map(f => `- ${f}`));
    if (changeSet.diff.trim()) {
      lines.push('', '```diff', changeSet.diff.trimEnd(), '```');
      if (changeSet.diffTruncated) lines.push('The diff above was cut; run the commands to see the rest.');
    }
  }
  lines.push(`</${heading}>`);
  return lines;
}

export function buildReviewPrompt(args: ReviewArgs, changeSet: ReviewChangeSet): string {
  const scope = describeReviewTarget(args.target, args.ref);
  const lines = [
    `<command name="review" target="${args.target}"${args.ref ? ` ref="${args.ref}"` : ''}>`,
    `The user ran /review: review ${scope}. Review only this change set; other changes in the working tree are out of scope.`,
    '',
    'How to review:',
    '1. Read the change set below (and run the commands for anything cut). Read the surrounding code where a change depends on it.',
    '2. Fan out: split the change set into groups of related files and hand each group to its own reviewer sub-agent at the same time (the Agent tool, read-only, when you have it; otherwise review each group yourself). Give each reviewer the files, the diff and this checklist: correctness and edge cases, error handling, security, concurrency, performance, tests, readability and consistency with the codebase.',
    '3. Check every finding the reviewers report against the code before you keep it. Drop style nits and anything you cannot point to.',
    '4. Report the findings, most severe first, each as: `[Critical|High|Medium|Low] path:line — title`, then what goes wrong and how to fix it. End with a one-line verdict. When there is nothing worth fixing, say so.',
    '',
    'Do not change any files: this is a review.',
  ];
  if (args.target === 'pr') {
    lines.push('', `Read the pull request with \`gh pr view${args.ref ? ` ${args.ref}` : ''}\` and \`gh pr diff${args.ref ? ` ${args.ref}` : ''}\` (when \`gh\` is not available, say so).`);
  }
  if (args.guidance) lines.push('', `The user's guidance for this review: ${args.guidance}`);
  lines.push('</command>', '', ...changeSetSection(changeSet, 'change_set'));
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// /security-review
// ---------------------------------------------------------------------------

export const DEFAULT_UNTIL_CLEAN_ROUNDS = 3;

export interface SecurityReviewArgs {
  /** A path or a review target (`staged`, `branch`…); '' for the whole project */
  scope: string;
  depth: 'quick' | 'deep';
  fix: boolean;
  /** `--until-clean[=N]`: fix and scan again until nothing critical or high is left, at most N rounds */
  untilClean: number | null;
  /** Flags it does not know */
  unknown: string[];
}

export function parseSecurityReviewArgs(args: string): SecurityReviewArgs {
  const result: SecurityReviewArgs = { scope: '', depth: 'quick', fix: false, untilClean: null, unknown: [] };
  const scope: string[] = [];
  for (const word of words(args)) {
    const lower = word.toLowerCase();
    if (lower === 'quick' || lower === 'deep') result.depth = lower;
    else if (lower === '--fix') result.fix = true;
    else if (lower === '--until-clean') result.untilClean = DEFAULT_UNTIL_CLEAN_ROUNDS;
    else if (lower.startsWith('--until-clean=')) {
      const n = Number(lower.slice('--until-clean='.length));
      result.untilClean = Number.isInteger(n) && n > 0 ? Math.min(n, 10) : DEFAULT_UNTIL_CLEAN_ROUNDS;
    } else if (word.startsWith('--')) result.unknown.push(word);
    else scope.push(word);
  }
  result.scope = scope.join(' ');
  // Fixing until clean implies fixing
  if (result.untilClean) result.fix = true;
  return result;
}

/** One finding of the app's own scanner, as the prompt lists it */
export interface SecurityScanLine {
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  file: string;
  line?: number;
  rule: string;
  message: string;
  excerpt?: string;
}

export interface SecurityScanSummary {
  /** What was scanned, e.g. "the whole project" or "3 changed files" */
  scope: string;
  fileCount: number;
  findings: SecurityScanLine[];
  /** More findings than listed */
  omitted: number;
  error?: string;
}

const SEVERITY_LABEL: Record<SecurityScanLine['severity'], string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', info: 'Info' };

export function formatScanFinding(f: SecurityScanLine): string {
  return `- [${SEVERITY_LABEL[f.severity]}] ${f.file}${f.line ? `:${f.line}` : ''} (${f.rule}): ${f.message}${f.excerpt ? ` — \`${f.excerpt.replace(/`/g, "'")}\`` : ''}`;
}

export function buildSecurityReviewPrompt(args: SecurityReviewArgs, scan: SecurityScanSummary, changeSet?: ReviewChangeSet): string {
  const lines = [
    `<command name="security-review" depth="${args.depth}"${args.fix ? ' fix="true"' : ''}${args.untilClean ? ` until-clean="${args.untilClean}"` : ''}>`,
    `The user ran /security-review: review ${args.scope ? `"${args.scope}"` : 'the project'} for security issues (${args.depth === 'quick' ? 'quick review' : 'deep review'}).`,
    '',
    'How to review:',
    '1. Start from the scanner findings below. Confirm or dismiss each one by reading the code; a scanner hit is not a finding until you checked it.',
    '2. Run the other scanners that are installed, without installing anything: check with `command -v` for semgrep, gitleaks, trivy, bandit, osv-scanner, and use the package manager\'s audit (`npm audit`, `pnpm audit`, `bun audit`, `pip-audit`, `cargo audit`) when the project has its lock file. Say which ones ran.',
  ];
  if (args.depth === 'deep') {
    lines.push(
      '3. Fan out: hand each area to its own reviewer sub-agent at the same time (the Agent tool, read-only, when you have it; otherwise review each area yourself): authentication and sessions, authorization and access checks, input handling and injection (SQL, shell, path, template, deserialization), secrets and configuration, cryptography and randomness, dependencies and supply chain, data exposure and logging. Trace untrusted input from where it enters to where it is used.',
    );
  } else {
    lines.push('3. Quick review: read the files the scanners flagged and the code that handles untrusted input or secrets in the scope; do not fan out.');
  }
  lines.push(
    '4. Report the findings, most severe first, each as: `[Critical|High|Medium|Low] path:line — title`, then how it can be exploited and how to fix it. Then a summary line with the count per severity. When nothing is found, say so and say what was checked.',
  );
  if (args.fix) {
    lines.push(`5. Then fix the Critical and High findings (and Medium ones when the fix is small), keeping each fix minimal, and run the project's tests.${args.untilClean
      ? ` Scan again after the fixes and repeat until no Critical or High finding is left, at most ${args.untilClean} rounds; report what each round fixed and what is left.`
      : ''}`);
  } else {
    lines.push('', 'Do not change any files: report only.');
  }
  if (args.unknown.length > 0) lines.push('', `Ignore these unknown options: ${args.unknown.join(' ')}`);
  lines.push('</command>', '', '<scanner_findings>', `The app's built-in scanner checked ${scan.scope} (${scan.fileCount} files).`);
  if (scan.error) lines.push(`It could not finish: ${scan.error}`);
  else if (scan.findings.length === 0) lines.push('It found nothing.');
  else {
    lines.push(...scan.findings.map(formatScanFinding));
    if (scan.omitted > 0) lines.push(`…and ${scan.omitted} more of lower severity.`);
  }
  lines.push('</scanner_findings>');
  if (changeSet) lines.push('', ...changeSetSection(changeSet, 'change_set'));
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// /create-skill
// ---------------------------------------------------------------------------

export interface CreateSkillArgs {
  /** What the skill should do ('' with --from-chat: work it out from the chat) */
  what: string;
  fromChat: boolean;
  global: boolean;
}

export function parseCreateSkillArgs(args: string): CreateSkillArgs {
  const result: CreateSkillArgs = { what: '', fromChat: false, global: false };
  const rest: string[] = [];
  for (const word of words(args)) {
    const lower = word.toLowerCase();
    if (lower === '--from-chat') result.fromChat = true;
    else if (lower === '--global') result.global = true;
    else rest.push(word);
  }
  result.what = rest.join(' ');
  return result;
}

export function buildCreateSkillPrompt(args: CreateSkillArgs, dirs: { projectSkillsDir: string | null; globalSkillsDir: string }): string {
  const target = args.global || !dirs.projectSkillsDir ? dirs.globalSkillsDir : dirs.projectSkillsDir;
  const where = args.global ? 'global (every project)' : dirs.projectSkillsDir ? 'this project' : 'global (this chat has no project folder)';
  const source = args.fromChat
    ? `Draft it from this chat: the task the user and you worked through, the steps that worked, the commands, files and conventions involved, and the mistakes to avoid.${args.what ? ` The user describes it as: ${args.what}` : ''}`
    : args.what
      ? `What the skill should do: ${args.what}`
      : 'The user did not say what the skill should do: ask them first, in one question, and stop.';
  return [
    `<command name="create-skill"${args.fromChat ? ' from-chat="true"' : ''}${args.global ? ' global="true"' : ''}>`,
    'The user ran /create-skill: write a reusable skill.',
    source,
    '',
    'A skill is a folder with a SKILL.md file: YAML front matter with `name` (short, Title Case) and `description` (one sentence that says when to use it), then the instructions in Markdown: when to use it, the steps, the commands, and the checks that show it worked. Keep it short and specific; no filler.',
    `It goes in ${where}: \`${target}/<slug>/SKILL.md\`, where <slug> is the name in lower-case kebab case. If that folder exists already, say so and propose another slug.`,
    '',
    'First show the full draft of SKILL.md and the path it will be written to, and ask the user whether to write it. Do not write any file until the user says yes; apply any changes they ask for and ask again.',
    'After they confirm, write the file and say how to run it (`/<slug>`).',
    '</command>',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// /init
// ---------------------------------------------------------------------------

export interface InitContext {
  /** Relative path of the existing AGENTS.md, if any */
  agentsMd: string | null;
  /** Other tools' instruction files found in the project (CLAUDE.md, .cursorrules…) */
  instructionFiles: string[];
  /** Top-level entries of the project folder */
  topLevel: string[];
}

export function buildInitPrompt(args: string, ctx: InitContext): string {
  const lines = [
    '<command name="init">',
    ctx.agentsMd
      ? `The user ran /init: improve the project's ${ctx.agentsMd} so it gives a coding agent what it needs to work here.`
      : 'The user ran /init: analyse this codebase and create AGENTS.md at the project root, so a coding agent knows how to work here.',
    '',
    'Explore first: the README, package and build files, CI configuration, the folder layout, the test setup and a few representative source files. Use what is actually there; do not guess.',
    'Write concise, specific guidance:',
    '- the commands to install, build, run, lint and test (including how to run a single test)',
    '- the architecture in a few lines: the main folders and how they fit together',
    '- code style and conventions that differ from the defaults, and patterns to follow',
    '- gotchas: generated files, required environment, things that are easy to break',
    'Leave out what any agent knows already, generic advice, and long file listings. Keep it under about 150 lines.',
    ctx.agentsMd
      ? `Keep what is still right in ${ctx.agentsMd}, correct what is out of date, and keep its first line "# AGENTS.md".`
      : 'The file starts with the line "# AGENTS.md".',
    'Only when a mode needs instructions of its own (for example how the reviewer or tester mode should work here), also write `.nexgile/rules-<mode>/AGENTS.md` for it.',
  ];
  if (ctx.instructionFiles.length > 0) {
    lines.push(`Other tools' instruction files are in the project: ${ctx.instructionFiles.join(', ')}. Use what in them is still right.`);
  }
  if (args.trim()) lines.push(`The user adds: ${args.trim()}`);
  lines.push('When done, say what you wrote in two or three lines.', '</command>');
  if (ctx.topLevel.length > 0) lines.push('', `<project_top_level>\n${ctx.topLevel.join('\n')}\n</project_top_level>`);
  return lines.join('\n');
}
