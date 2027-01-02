/**
 * Permission rules (issue #13; CW-35, KR-42, KR-129).
 *
 * A rule names a capability, what to match and an effect:
 *
 *   { "capability": "shell", "match": "git push *", "effect": "ask" }
 *   { "capability": "mcp", "source": "linear", "match": "delete_*", "effect": "deny" }
 *   { "capability": "file_write", "match": "migrations/**", "effect": "ask" }
 *   { "capability": "api", "source": "stripe", "match": "POST /v1/refunds*", "effect": "deny" }
 *   { "capability": "tool", "match": "WebFetch", "effect": "deny" }
 *
 * Rules live in permissions.json (`rules`), at the app (default.json), workspace and
 * source level; `mcp`/`api` rules in a source's file are scoped to that source.
 * `blockedTools` entries become `deny` rules. A workspace can also pick a `preset`,
 * whose rules come after its own.
 *
 * Effects, in every permission mode:
 * - deny: the call is blocked, even in Execute.
 * - ask: the call needs approval each time ("Always Allow" is not offered and a
 *   remembered one does not apply). Plan (Explore) asks too, and blocks only in a session
 *   nobody is watching.
 * - allow: the call runs without asking in Ask mode and is not screened in Guarded
 *   mode. In Explore an allow lets a connector (MCP/API) tool run, like
 *   `allowedMcpPatterns`; other calls Explore does not run by itself still ask.
 *   The always-ask class (permanent deletion, protected paths) still asks.
 *
 * Precedence: your own rules (app, workspace, source) are checked first, the preset
 * only when none of them matched. Within each, deny beats ask beats allow. For a
 * shell line with several commands (`a && b`), deny/ask apply when any command
 * matches, allow only when every command does.
 *
 * Match syntax:
 * - glob: `*` any characters, `?` one character, `\*` a literal star. A trailing
 *   ` *` also matches nothing (`git push *` matches `git push`). File patterns use
 *   path globs (`**`, `*` within one folder), relative to the working directory
 *   unless absolute.
 * - `re:<regex>`: a regular expression, tested against the same text.
 * - risk classes, judged by the Guarded-mode screen (`guarded-rules.ts`):
 *   `@irreversible`, `@external`, `@outside_workspace`, `@risky` (any of them).
 */

import { homedir, tmpdir } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import { matchesGlob } from '../../utils/glob-match.ts';
import { expandPath } from '../../utils/paths.ts';
import { linkedPlace } from '../../utils/file-place.ts';
import type {
  PermissionPreset,
  PermissionRule,
  PermissionRuleCapability,
  PermissionRuleEffect,
} from '../mode-types.ts';
import { apiCallOf, spellingsOfApiPath } from '../../sources/api-call.ts';
import { screenShellCommand, screenToolCall } from './guarded-rules.ts';
import { collectShellCommands, commandBaseName, plainCommand, unwrapCommand } from './shell-commands.ts';

export type PermissionRuleOrigin = 'default' | 'workspace' | 'source' | 'preset';

type RiskClass = 'irreversible' | 'external' | 'outside_workspace' | 'risky';
const RISK_CLASSES = new Set<RiskClass>(['irreversible', 'external', 'outside_workspace', 'risky']);

type Matcher =
  | { kind: 'pattern'; test: (text: string) => boolean; /** Capitals or not. */ testAnyCase?: (text: string) => boolean }
  | { kind: 'risk'; risk: RiskClass };

export interface CompiledPermissionRule {
  /** The rule as it applies (a source-level rule carries its source). */
  rule: PermissionRule;
  origin: PermissionRuleOrigin;
  /** The file the rule came from, for messages. */
  file?: string;
  matcher: Matcher;
}

export interface PermissionRuleDecision {
  effect: PermissionRuleEffect;
  rule: CompiledPermissionRule;
  capability: PermissionRuleCapability;
}

export interface PermissionRuleContext {
  workingDirectory: string;
  workspaceRootPath?: string;
}

// ============================================================
// Presets
// ============================================================

const RISKY_CONNECTORS = (effect: PermissionRuleEffect, risk: string): PermissionRule[] => [
  { capability: 'shell', match: risk, effect },
  { capability: 'mcp', match: risk, effect },
  { capability: 'api', match: risk, effect },
];

/**
 * Every spelling of a push that overwrites the branch it goes to: `--force`, `--force-with-lease`
 * and `--mirror` (git takes them shortened: `--force-w`, `--mir`), `-f` alone or among other
 * letters (`-uf`; what follows `-o` is that option's value), and `+main`.
 */
const FORCED_PUSH = 're:^git push\\b.*\\s(--force(-w[a-z-]*)?(=\\S*)?|--m[iror]*|-[46dnquv]*f\\w*|\\+\\S+)(\\s|$)';

/**
 * Built-in rule sets. They apply after the workspace's own rules, so an explicit
 * rule (say, allow `git push origin *`) overrides them.
 */
export const PERMISSION_PRESET_RULES: Record<PermissionPreset, PermissionRule[]> = {
  // Asks before anything hard to undo, anything that reaches other people or
  // services, and changes outside the project, in every mode. Never force-pushes.
  strict: [
    { capability: 'shell', match: FORCED_PUSH, effect: 'deny', comment: 'Never force-push' },
    ...RISKY_CONNECTORS('ask', '@risky'),
    { capability: 'file_write', match: '@outside_workspace', effect: 'ask' },
  ],
  // Asks before actions that are hard to undo or reach other people, even in Execute.
  balanced: [
    ...RISKY_CONNECTORS('ask', '@irreversible'),
    ...RISKY_CONNECTORS('ask', '@external'),
  ],
  // Runs ordinary commands, edits inside the project and connector tools without
  // asking (Ask and Guarded modes too); still asks before irreversible actions.
  trusted: [
    { capability: 'shell', match: '*', effect: 'allow' },
    { capability: 'file_write', match: '**', effect: 'allow' },
    { capability: 'mcp', match: '*', effect: 'allow' },
    { capability: 'api', match: '*', effect: 'allow' },
    ...RISKY_CONNECTORS('ask', '@irreversible'),
  ],
};

// ============================================================
// Compiling
// ============================================================

/** Glob over plain text (commands, tool names): `*` any run, `?` one character, `\x` literal. */
function textGlobToRegExp(pattern: string): RegExp {
  let source = '';
  let body = pattern.trim();
  // `git push *` also matches the bare `git push`
  const optionalTail = body.endsWith(' *') && !body.endsWith('\\ *');
  if (optionalTail) body = body.slice(0, -2);
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c === '\\' && i + 1 < body.length) {
      source += body[i + 1]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      i++;
    } else if (c === '*') source += '.*';
    else if (c === '?') source += '.';
    else source += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  if (optionalTail) source += '(?: .*)?';
  return new RegExp(`^${source}$`, 's');
}

function compileMatcher(rule: PermissionRule): Matcher | null {
  const match = rule.match.trim();
  if (!match) return null;
  if (match.startsWith('@')) {
    const risk = match.slice(1) as RiskClass;
    return RISK_CLASSES.has(risk) ? { kind: 'risk', risk } : null;
  }
  if (match.startsWith('re:')) {
    try {
      const re = new RegExp(match.slice(3));
      return patternOf(re);
    } catch {
      return null;
    }
  }
  if (rule.capability === 'file_write') return { kind: 'pattern', test: text => fileGlobTest(match, text) };
  const pattern = patternOf(textGlobToRegExp(match));
  // The agents know a tool `pat.batch_plan` as `pat_batch_plan`; a rule names it as its server does
  const called = rule.capability === 'mcp' || match.startsWith('mcp__') ? match.replace(/[^\w\-*?\\]/g, '_') : match;
  if (called === match || pattern.kind !== 'pattern') return pattern;
  const other = textGlobToRegExp(called);
  return { ...pattern, test: text => pattern.test(text) || other.test(text) };
}

function patternOf(re: RegExp): Matcher {
  const anyCase = lazy(() => new RegExp(re.source, `${re.flags.replace('i', '')}i`));
  return { kind: 'pattern', test: text => re.test(text), testAnyCase: text => anyCase().test(text) };
}

/**
 * Compile one rule. Returns null (and the rule is skipped) when its match does not
 * compile. `scopeSource` scopes `mcp`/`api` rules from a source's permissions.json.
 */
export function compilePermissionRule(
  rule: PermissionRule,
  origin: PermissionRuleOrigin,
  options: { scopeSource?: string; file?: string } = {},
): CompiledPermissionRule | null {
  const scoped: PermissionRule = options.scopeSource && (rule.capability === 'mcp' || rule.capability === 'api')
    ? { ...rule, source: options.scopeSource }
    : rule;
  const matcher = compileMatcher(scoped);
  if (!matcher) return null;
  return { rule: scoped, origin, file: options.file, matcher };
}

/**
 * `blockedTools` entries as deny rules. In a source's file a bare tool name is that
 * source's MCP tool (`create_issue`); anywhere else it is a tool name (`WebFetch`,
 * `mcp__linear__*`).
 */
export function blockedToolsToRules(names: readonly string[], scopeSource?: string): PermissionRule[] {
  return names.filter(name => name.trim()).map((name): PermissionRule => {
    const isFullName = name.startsWith('mcp__') || name.startsWith('re:');
    if (scopeSource && !isFullName) return { capability: 'mcp', match: name, source: scopeSource, effect: 'deny', comment: 'blockedTools' };
    return { capability: 'tool', match: name, effect: 'deny', comment: 'blockedTools' };
  });
}

export function compilePresetRules(preset: PermissionPreset): CompiledPermissionRule[] {
  return PERMISSION_PRESET_RULES[preset]
    .map(rule => compilePermissionRule(rule, 'preset'))
    .filter((rule): rule is CompiledPermissionRule => rule !== null);
}

// ============================================================
// Describing a call
// ============================================================

interface ShellSubject {
  /** As written, quotes removed (`sudo git push origin`). */
  raw: string;
  /** With wrappers taken off (`git push origin`). */
  unwrapped: string;
  /** The same without the program's folder and the options before its subcommand (`git -C x push` as `git push`). */
  plain: string;
}

interface CallSubject {
  capability: Exclude<PermissionRuleCapability, 'tool'> | null;
  toolName: string;
  source?: string;
  /** Text matched by `mcp`/`api`/`file_write` rules (absolute path for writes). */
  text?: string;
  /** Where the links in the path of a write lead. */
  place?: string;
  /** Extra text an `mcp` rule may match (the full tool name). */
  altText?: string;
  /** An API call as a server may also read it: a rule that refuses or asks holds for each of these. */
  spellings?: readonly string[];
  /** The tool of an API source as the connector tool that it is: an `mcp` rule for its name holds too. */
  asTool?: { source: string; text: string; altText: string };
  shell?: ShellSubject[];
  risks: () => Set<string>;
}

const SHELL_TOOLS = new Set(['Bash', 'Monitor']);
const FILE_WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

function expandHome(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/') || path.startsWith('~\\')) return resolve(homedir(), path.slice(2));
  return path;
}

function isInside(root: string | undefined, path: string): boolean {
  if (!root) return false;
  const rel = relative(resolve(root), path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function writeTarget(input: Record<string, unknown>, workingDirectory: string): string | null {
  const raw = input.file_path ?? input.notebook_path ?? input.path;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  return resolve(workingDirectory, expandHome(raw.trim()));
}

function fileGlobTest(pattern: string, absPath: string, workingDirectory?: string): boolean {
  const expanded = expandHome(pattern);
  const path = absPath.replace(/\\/g, '/');
  if (isAbsolute(expanded) || /^[A-Za-z]:[\\/]/.test(expanded)) {
    return matchesGlob(path.replace(/^\/+/, ''), `/${expanded.replace(/\\/g, '/').replace(/^\/+/, '')}`);
  }
  if (!workingDirectory) return false;
  const rel = relative(workingDirectory, absPath);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return false;
  return matchesGlob(rel, expanded);
}

function lazy<T>(make: () => T): () => T {
  let value: T | undefined;
  let made = false;
  return () => {
    if (!made) {
      value = make();
      made = true;
    }
    return value as T;
  };
}

function describeCall(toolName: string, input: Record<string, unknown>, ctx: PermissionRuleContext): CallSubject {
  const wd = ctx.workingDirectory;

  if (SHELL_TOOLS.has(toolName) && typeof input.command === 'string' && input.command.trim()) {
    const command = input.command;
    const shell = collectShellCommands(command).map(cmd => {
      const { argv } = unwrapCommand(cmd.argv);
      return { raw: cmd.argv.join(' '), unwrapped: argv.join(' '), plain: plainCommand(argv).join(' ') };
    });
    if (shell.length === 0) shell.push({ raw: command.trim(), unwrapped: command.trim(), plain: command.trim() });
    return {
      capability: 'shell',
      toolName,
      shell,
      risks: lazy(() => new Set(safely(() => screenShellCommand(command, wd)))),
    };
  }

  if (FILE_WRITE_TOOLS.has(toolName)) {
    const target = writeTarget(input, wd);
    if (target) {
      return {
        capability: 'file_write',
        toolName,
        text: target,
        place: linkedPlace(target, wd) ?? undefined,
        risks: lazy(() => {
          const outside = !isInside(wd, target) && !isInside(ctx.workspaceRootPath, target) && !isInside(tmpdir(), target);
          return new Set(outside ? ['outside_workspace'] : []);
        }),
      };
    }
  }

  const api = apiCallOf(toolName, input);
  if (api) {
    const own = toolName.startsWith('mcp__') ? { source: api.source, text: `api_${api.source}`, altText: toolName } : undefined;
    return {
      capability: 'api',
      toolName,
      source: api.source,
      text: `${api.method} ${api.path}`,
      spellings: spellingsOfApiPath(api.path).map(path => `${api.method} ${path}`),
      asTool: own,
      risks: lazy(() => new Set(safely(() => screenToolCall(toolName, input)))),
    };
  }

  if (toolName.startsWith('mcp__')) {
    const [, server, ...rest] = toolName.split('__');
    // The built-in session server manages the app itself; only `tool` rules reach it.
    if (server && server !== 'session' && rest.length > 0) {
      return {
        capability: 'mcp',
        toolName,
        source: server,
        text: rest.join('__'),
        altText: toolName,
        risks: lazy(() => new Set(safely(() => screenToolCall(toolName, input)))),
      };
    }
  }

  // A web fetch is matched by the domain it reaches (Claude Code's `WebFetch(domain:example.com)`;
  // `*.example.com` covers its subdomains)
  if (toolName === 'WebFetch' && typeof input.url === 'string') {
    let host = '';
    try {
      host = new URL(input.url).hostname.toLowerCase();
    } catch {
      host = '';
    }
    if (host) return { capability: 'web', toolName, text: host, risks: () => new Set(['external']) };
  }

  return { capability: null, toolName, risks: () => new Set() };
}

function safely<T>(fn: () => T[]): T[] {
  try {
    return fn();
  } catch {
    return [];
  }
}

// ============================================================
// Matching
// ============================================================

function riskMatches(risk: RiskClass, call: CallSubject): boolean {
  const risks = call.risks();
  return risk === 'risky' ? risks.size > 0 : risks.has(risk);
}

/** Does `rule` apply to this call at all (capability and source)? */
function applies(rule: CompiledPermissionRule, call: CallSubject): boolean {
  const { capability, source } = rule.rule;
  if (capability === 'tool') return true;
  if (capability !== call.capability && !(capability === 'mcp' && call.asTool)) return false;
  return !source || source === call.source;
}

/**
 * Which of the call's parts the rule matches. For shell, the indexes of matching
 * commands (`useUnwrapped`: also match `sudo x` as `x` and `git -C y push` as `git push`, for deny/ask); otherwise
 * [0] when the call matches.
 */
function matchedParts(rule: CompiledPermissionRule, call: CallSubject, ctx: PermissionRuleContext, useUnwrapped: boolean): number[] {
  const { matcher } = rule;
  const partCount = call.shell?.length ?? 1;
  const all = Array.from({ length: partCount }, (_, i) => i);

  if (matcher.kind === 'risk') {
    if (rule.rule.capability === 'tool') return [];
    return riskMatches(matcher.risk, call) ? all : [];
  }

  if (rule.rule.capability === 'tool') return matcher.test(call.toolName) || (call.asTool && matcher.test(call.asTool.text)) ? all : [];

  if (call.capability === 'shell' && call.shell) {
    return all.filter(i => {
      const part = call.shell![i]!;
      return matcher.test(part.raw) || (useUnwrapped && (matcher.test(part.unwrapped) || matcher.test(part.plain)));
    });
  }

  if (call.capability === 'file_write' && call.text) {
    const test = (path: string) => (rule.rule.match.startsWith('re:') ? matcher.test(path) : fileGlobTest(rule.rule.match.trim(), path, ctx.workingDirectory));
    const isLinked = call.place !== undefined && test(call.place);
    // A link does not lead around a rule that refuses or asks, and a rule that allows a folder of the project does not reach out of it through one
    const isBelow = !isAbsolute(expandHome(rule.rule.match.trim())) && !rule.rule.match.startsWith('re:');
    if (rule.rule.effect === 'allow') return test(call.text) && (call.place === undefined || isLinked || !isBelow) ? [0] : [];
    return test(call.text) || isLinked ? [0] : [];
  }

  const { text, altText } = rule.rule.capability === 'mcp' && call.asTool ? call.asTool : call;
  if (text !== undefined && (matcher.test(text) || (altText !== undefined && matcher.test(altText)))) return [0];
  // What is refused or asked about by its path is so in every spelling of it, also in capitals: many servers read them alike
  if (rule.rule.capability === 'api' && rule.rule.effect !== 'allow' && call.spellings?.some(spelling => (matcher.testAnyCase ?? matcher.test)(spelling))) return [0];
  return [];
}

function decideLayer(rules: CompiledPermissionRule[], call: CallSubject, ctx: PermissionRuleContext): PermissionRuleDecision | null {
  const applicable = rules.filter(rule => applies(rule, call));
  if (applicable.length === 0) return null;
  const capability = call.capability ?? 'tool';

  for (const effect of ['deny', 'ask'] as const) {
    const hit = applicable.find(rule => rule.rule.effect === effect && matchedParts(rule, call, ctx, true).length > 0);
    if (hit) return { effect, rule: hit, capability };
  }

  const allowRules = applicable.filter(rule => rule.rule.effect === 'allow');
  if (allowRules.length === 0) return null;
  const partCount = call.shell?.length ?? 1;
  const covered = new Set<number>();
  let first: CompiledPermissionRule | null = null;
  for (const rule of allowRules) {
    const parts = matchedParts(rule, call, ctx, false);
    if (parts.length > 0 && !first) first = rule;
    for (const part of parts) covered.add(part);
    if (covered.size === partCount) return { effect: 'allow', rule: first!, capability };
  }
  return null;
}

/**
 * The rule decision for one tool call, or null when no rule matches (the
 * permission mode decides as usual). Never throws.
 */
export function evaluatePermissionRules(
  toolName: string,
  input: Record<string, unknown>,
  rules: readonly CompiledPermissionRule[],
  ctx: PermissionRuleContext,
): PermissionRuleDecision | null {
  if (rules.length === 0) return null;
  try {
    const call = describeCall(toolName, input, ctx);
    const own = rules.filter(rule => rule.origin !== 'preset');
    const preset = rules.filter(rule => rule.origin === 'preset');
    return decideLayer(own, call, ctx) ?? decideLayer(preset, call, ctx);
  } catch {
    return null;
  }
}

// ============================================================
// Messages
// ============================================================

/** Whether a shell rule itself names where these paths lie (`cp * /srv/exports/*`): then it was meant for them. */
export function ruleNamesPaths(rule: PermissionRule, paths: readonly string[]): boolean {
  const slashes = (path: string) => path.replaceAll('\\', '/');
  const named = rule.match.split(/[\s"'=]+/)
    .map(word => slashes(expandPath(word.split(/[*?[]/)[0]!)))
    .filter(word => /^(\/|[A-Za-z]:\/)./.test(word));
  return paths.every(path => named.some(prefix => slashes(path).startsWith(prefix)));
}

/**
 * The rule "Yes, and don't ask again" saves for a prompt (Claude Code's): a single plain shell
 * command's prefix (`npm test *`, `git push *`; an interpreter or runner exactly as run, never a
 * pattern that would allow more than the prompt showed), a web fetch's domain, a connector tool,
 * or web search. Undefined when no such rule may be saved (a chain of commands, a dangerous or
 * wrapped one, a file edit: those offer "allow all edits during this session" instead).
 */
export function suggestAllowRule(toolName: string, input: Record<string, unknown>, rememberKey?: string | null): PermissionRule | null {
  try {
    if ((toolName === 'Bash' || toolName === 'Monitor') && rememberKey) {
      if (rememberKey.startsWith('exact:')) {
        const argv = JSON.parse(rememberKey.slice('exact:'.length)) as unknown;
        if (!Array.isArray(argv) || argv.some(word => typeof word !== 'string' || /\s/.test(word))) return null;
        return { capability: 'shell', match: escapeGlob((argv as string[]).join(' ')), effect: 'allow' };
      }
      if (rememberKey.includes(':')) return null;
      return { capability: 'shell', match: `${escapeGlob(rememberKey)} *`, effect: 'allow' };
    }
    if (toolName === 'WebFetch' && typeof input.url === 'string') {
      const host = new URL(input.url).hostname.toLowerCase();
      return host ? { capability: 'web', match: escapeGlob(host), effect: 'allow' } : null;
    }
    if (toolName === 'WebSearch') return { capability: 'tool', match: 'WebSearch', effect: 'allow' };
    const api = apiCallOf(toolName, input);
    if (api) return api.method ? { capability: 'api', source: api.source, match: escapeGlob(`${api.method} ${api.path}`), effect: 'allow' } : null;
    if (toolName.startsWith('mcp__')) {
      const [, server, ...rest] = toolName.split('__');
      if (!server || server === 'session' || rest.length === 0) return null;
      return { capability: 'mcp', source: server, match: escapeGlob(rest.join('__')), effect: 'allow' };
    }
  } catch {
    return null;
  }
  return null;
}

/** What whoever wrote the rule said of it. */
const why = ({ comment }: PermissionRule): string => (comment ? ` (${comment})` : '');

/** `deny shell "git push *"`, `ask mcp linear "delete_*"`. */
export function describePermissionRule(rule: PermissionRule): string {
  return `${rule.effect} ${rule.capability}${rule.source ? ` ${rule.source}` : ''} "${rule.match}"`;
}

function ruleOrigin(rule: CompiledPermissionRule): string {
  if (rule.origin === 'preset') return 'the workspace permission preset';
  return rule.file ? rule.file : `the ${rule.origin} permissions.json`;
}

export function permissionRuleBlockReason(decision: PermissionRuleDecision, toolName: string): string {
  const { rule } = decision;
  return [
    `Blocked by a permission rule: ${describePermissionRule(rule.rule)}${why(rule.rule)}.`,
    `The rule is in ${ruleOrigin(rule)}. ${toolName} is not run in any permission mode while it applies.`,
    'Do not try to reach the same result another way; tell the user what was blocked and why.',
  ].join('\n');
}

export function permissionRuleAskBlockReason(decision: PermissionRuleDecision, toolName: string, modeName: string): string {
  return [
    `${toolName} needs approval by a permission rule (${describePermissionRule(decision.rule.rule)})${why(decision.rule.rule)}, and nobody is watching this ${modeName}-mode session to approve it.`,
    'Run it from a chat someone is watching.',
  ].join('\n');
}

/**
 * The card line for a call an `ask` rule stops. That rule is Settings' "Always ask" (Cowork): it asks
 * at every permission level. "Needs approval" is now the name of no rule, where the level decides.
 */
export function permissionRulePromptDescription(decision: PermissionRuleDecision, detail: string): string {
  return `Always asks (rule: ${describePermissionRule(decision.rule.rule)})${why(decision.rule.rule)} · ${detail}`;
}

// ============================================================
// "Always deny" suggestions
// ============================================================

/** Commands whose second word is a subcommand (`git push`, `npm publish`). */
const SUBCOMMAND_TOOLS = new Set([
  'git', 'npm', 'pnpm', 'yarn', 'bun', 'npx', 'docker', 'podman', 'kubectl', 'helm', 'gh', 'glab', 'cargo', 'go', 'pip', 'pip3',
  'uv', 'poetry', 'brew', 'apt', 'apt-get', 'dnf', 'yum', 'aws', 'gcloud', 'az', 'terraform', 'systemctl', 'launchctl',
  'vercel', 'netlify', 'wrangler', 'fly', 'heroku', 'firebase', 'supabase', 'dotnet', 'mvn', 'gradle', 'make', 'deno',
]);

/** Commands an "Always deny" suggestion skips over: they only navigate, print or set up. */
const BENIGN_COMMANDS = new Set([
  'cd', 'pushd', 'popd', 'export', 'set', 'unset', 'source', '.', 'true', 'false', ':', 'echo', 'printf', 'sleep',
  'test', '[', 'alias', 'local', 'pwd', 'ls', 'cat', 'which', 'command', 'type', 'mkdir',
]);

function escapeGlob(text: string): string {
  return text.replace(/[*?\\[\]{}]/g, '\\$&');
}

/**
 * The rule "Always deny" saves for a prompt: the command and its subcommand for
 * shell (`git push *`), the tool for connectors, the file for writes.
 */
export function suggestDenyRule(toolName: string, input: Record<string, unknown>, ctx: PermissionRuleContext): PermissionRule | null {
  try {
    const call = describeCall(toolName, input, ctx);
    if (call.capability === 'shell') {
      const commands = collectShellCommands(String(input.command ?? ''));
      // The first command that does something: not a shell wrapper around others, not
      // navigation or output (`cd x && npm publish` suggests `npm publish *`, never `cd *`).
      const candidates = commands.map(cmd => plainCommand(unwrapCommand(cmd.argv).argv)).filter(a => a.length > 0 && !/^(sh|bash|zsh|eval)$/.test(commandBaseName(a[0]!)));
      const argv = candidates.find(a => !BENIGN_COMMANDS.has(commandBaseName(a[0]!))) ?? candidates[0];
      if (!argv) return null;
      const name = argv[0]!;
      const sub = argv[1];
      const words = SUBCOMMAND_TOOLS.has(commandBaseName(name)) && sub && /^[a-z][\w:-]*$/i.test(sub) ? [name, sub] : [name];
      return { capability: 'shell', match: `${words.map(escapeGlob).join(' ')} *`, effect: 'deny' };
    }
    if (call.capability === 'file_write' && call.text) {
      const rel = relative(ctx.workingDirectory, call.text);
      const inside = rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
      return { capability: 'file_write', match: escapeGlob((inside ? rel : call.text).replace(/\\/g, '/')), effect: 'deny' };
    }
    if (call.capability === 'mcp' && call.text) {
      return { capability: 'mcp', source: call.source, match: escapeGlob(call.text), effect: 'deny' };
    }
    if (call.capability === 'api' && call.text) {
      // Whatever the query says: a rule without one holds for all of them
      return { capability: 'api', source: call.source, match: escapeGlob(call.text.split(/[?#]/, 1)[0]!), effect: 'deny' };
    }
    return { capability: 'tool', match: escapeGlob(toolName), effect: 'deny' };
  } catch {
    return null;
  }
}

/** Two rules say the same thing (used to avoid saving a duplicate). */
export function samePermissionRule(a: PermissionRule, b: PermissionRule): boolean {
  return a.capability === b.capability && a.match === b.match && a.effect === b.effect && (a.source ?? '') === (b.source ?? '');
}
