/**
 * Rules for permission of other tools as rules of our `permissions.json` (CLI-9).
 *
 * A rule with a limit keeps its meaning: allow, ask or deny. One without a limit ("allow everything", every command, every tool of a server) is not taken over:
 * here a person is asked, and the page says so. A rule that cannot be said here is named. It never becomes a wider one.
 */
import type { PermissionRule, PermissionRuleEffect } from '../agent/mode-types.ts';
import type { SetupNote } from './types.ts';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []);

export interface ConvertedRule {
  /** As it stands there: `Bash(git push:*)` */
  text: string;
  effect: PermissionRuleEffect;
  rule?: PermissionRule;
  /** A file that may not be read: a line of the ignore file */
  ignore?: string;
  notes: SetupNote[];
  rights?: 'more' | 'fewer';
  /** Nothing has to be written: it is so here already */
  isSo?: boolean;
}

/** Programs that run whatever they are given: a rule for one of them, with nothing said about the rest, has no limit */
const RUNS_ANYTHING = /^(?:sudo |env |command |exec |nohup |time |xargs )*(?:ba|z|fi|da|k|c)?sh(?: -\w+)*$|^(?:sudo|env|xargs|eval|exec|command|doas|su|ssh|python[\d.]*|node|deno|bun|ruby|perl|php|npx|bunx|pnpx|uvx|powershell|pwsh|cmd|docker|podman|kubectl|osascript|find|awk|make)(?: -\w+| \/c)*$/i;

const isUnlimited = (pattern: string): boolean => {
  const text = pattern.trim();
  return /^[\s*:]*$/.test(text) || (/[\s:]?\*+$/.test(text) && RUNS_ANYTHING.test(text.replace(/[\s:]*\*+$/, '')));
};

const asks = (text: string, effect: PermissionRuleEffect): ConvertedRule => ({ text, effect, notes: [{ key: 'becomesAsk', params: { rule: text } }], rights: 'fewer', isSo: true });
const unknown = (text: string, effect: PermissionRuleEffect): ConvertedRule => ({ text, effect, notes: [{ key: 'ruleUnknown', params: { rule: text } }], ...(effect === 'deny' || effect === 'ask' ? { rights: 'more' as const } : { rights: 'fewer' as const }) });
const said = (text: string, effect: PermissionRuleEffect, rule: Omit<PermissionRule, 'effect'>): ConvertedRule => ({ text, effect, rule: { ...rule, effect }, notes: [] });

/** `npm run test:*` and `npm run test *` are the same */
const shellPattern = (text: string): string => text.trim().replace(/:\*$/, ' *');
/** From the folder of the repository: `/src/**` and `./src/**` are `src/**`; `//etc` is `/etc` */
const pathPattern = (text: string): string => {
  const path = text.trim().replace(/\\/g, '/');
  return path.startsWith('//') ? path.slice(1) : path.startsWith('/') ? path.slice(1) : path.replace(/^\.\//, '');
};

function shell(text: string, effect: PermissionRuleEffect, pattern: string): ConvertedRule {
  if (effect === 'allow' && isUnlimited(pattern)) return asks(text, effect);
  return said(text, effect, { capability: 'shell', match: shellPattern(pattern) || '*' });
}

function files(text: string, effect: PermissionRuleEffect, pattern: string): ConvertedRule {
  if (effect === 'allow' && /^[\s*./~]*$/.test(pattern)) return asks(text, effect);
  return said(text, effect, { capability: 'file_write', match: pathPattern(pattern) || '**' });
}

function reading(text: string, effect: PermissionRuleEffect, pattern: string): ConvertedRule {
  // Reading asks nobody here. What must not be read stands in the ignore file.
  if (effect === 'allow') return { text, effect, notes: [{ key: 'readRule' }], isSo: true };
  if (effect === 'deny' && pattern.trim() && !/^\*+$/.test(pattern.trim())) {
    const path = pathPattern(pattern);
    return /^(?:~|\/|[A-Za-z]:)/.test(path) ? unknown(text, effect) : { text, effect, ignore: path, notes: [] };
  }
  return unknown(text, effect);
}

function web(text: string, effect: PermissionRuleEffect, address: string): ConvertedRule {
  const domain = address.trim().replace(/^domain:/, '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!domain || domain === '*') return effect === 'allow' ? asks(text, effect) : said(text, effect, { capability: 'tool', match: 'WebFetch' });
  return said(text, effect, { capability: 'web', match: domain });
}

function server(text: string, effect: PermissionRuleEffect, name: string, tool: string): ConvertedRule {
  const all = !tool || tool === '*';
  if (!name || name === '*') return effect === 'allow' ? asks(text, effect) : said(text, effect, { capability: 'mcp', match: '*' });
  if (all && effect === 'allow') return asks(text, effect);
  return said(text, effect, { capability: 'mcp', source: name, match: all ? '*' : tool });
}

/** `Tool`, `Tool(what)`, `mcp__server__tool`: Claude Code, and with other names Cursor and GitHub Copilot */
export function ruleOfText(raw: string, effect: PermissionRuleEffect): ConvertedRule {
  const text = raw.trim();
  const mcp = /^mcp__([^_].*?)(?:__(.+))?$/.exec(text);
  if (mcp) return server(text, effect, mcp[1]!, mcp[2] ?? '');
  const match = /^([\w-]+)(?:\((.*)\))?$/s.exec(text);
  if (text === '*') return effect === 'allow' ? asks(text, effect) : unknown(text, effect);
  if (!match) return unknown(text, effect);
  const [, tool, inside = ''] = match;
  switch (tool!.toLowerCase()) {
    case 'bash': case 'powershell': return shell(text, effect, inside);
    // Cursor's `Shell(git)` is every command of that program, and `Shell(npm:test)` is `npm test`
    case 'shell': return shell(text, effect, inside && !/[\s*:]/.test(inside) ? `${inside} *` : inside.replace(/^([\w./-]+):(?=[^*])/, '$1 '));
    case 'edit': case 'write': case 'multiedit': case 'notebookedit': return files(text, effect, inside);
    case 'read': case 'glob': case 'grep': case 'ls': return reading(text, effect, inside);
    case 'webfetch': case 'domain': return web(text, effect, inside);
    case 'mcp': { const [name = '', name2 = ''] = inside.split(':'); return server(text, effect, name, name2); }
    case 'websearch': return inside ? unknown(text, effect) : said(text, effect, { capability: 'tool', match: 'WebSearch' });
    default: return inside && inside !== '*' ? unknown(text, effect) : effect === 'allow' ? { text, effect, notes: [{ key: 'readRule' }], isSo: true } : said(text, effect, { capability: 'tool', match: tool === 'Agent' ? 'Task' : tool! });
  }
}

/** A mode a chat starts with there */
function mode(text: string, value: string): ConvertedRule | null {
  const name = value.toLowerCase().replace(/[\s_-]/g, '');
  if (['bypasspermissions', 'acceptedits', 'dontask', 'auto', 'autoedit', 'yolo', 'never', 'dangerfullaccess', 'allowall', 'assisted', 'unrestricted', 'allow', 'alwaysallow', 'autoreview'].includes(name)) return asks(text, 'allow');
  if (['plan', 'readonly', 'explore'].includes(name)) return { text, effect: 'ask', notes: [{ key: 'planInstead', params: { rule: text } }] };
  if (['default', 'manual', 'ask', 'onrequest', 'workspacewrite', 'untrusted', 'allowlist', 'prompt'].includes(name)) return { text, effect: 'ask', notes: [{ key: 'readRule' }], isSo: true };
  return { text, effect: 'ask', notes: [{ key: 'modeUnknown', params: { rule: text } }] };
}

const byEffect = (lists: Record<string, unknown>): ConvertedRule[] => (['deny', 'ask', 'allow'] as const).flatMap(effect => strings(lists[effect]).map(text => ruleOfText(text, effect)));

/** `permissions` of Claude Code, Cursor and GitHub Copilot */
export function rulesOfPermissions(permissions: unknown): { rules: ConvertedRule[]; left: string[] } {
  if (!isRecord(permissions)) return { rules: [], left: [] };
  const rules = byEffect(permissions);
  if (typeof permissions.defaultMode === 'string') rules.push(...one(mode(`defaultMode: ${permissions.defaultMode}`, permissions.defaultMode)));
  return { rules, left: Object.keys(permissions).filter(key => !['allow', 'ask', 'deny', 'defaultMode'].includes(key)) };
}
const one = <T>(value: T | null): T[] => (value === null ? [] : [value]);
export const ruleOfMode = (key: string, value: unknown): ConvertedRule[] => (typeof value === 'string' ? one(mode(`${key}: ${value}`, value)) : []);

/** GitHub Copilot: addresses without a question, and addresses that are closed */
export const rulesOfAddresses = (allowed: unknown, denied: unknown): ConvertedRule[] => [
  ...strings(denied).map(address => web(address, 'deny', address)), ...strings(allowed).map(address => web(address, 'allow', address)),
];

/** GitHub Copilot: what a person said yes to in one folder */
export function ruleOfApproval(approval: unknown): ConvertedRule[] {
  if (!isRecord(approval)) return [];
  switch (approval.kind) {
    case 'commands': return strings(approval.commandIdentifiers).map(command => shell(command, 'allow', `${command} *`));
    case 'read': return [{ text: 'read', effect: 'allow', notes: [{ key: 'readRule' }], isSo: true }];
    case 'write': return [asks('write', 'allow')];
    case 'mcp': return [server(`mcp ${String(approval.serverName)}${approval.toolName ? `:${String(approval.toolName)}` : ''}`, 'allow', String(approval.serverName ?? ''), typeof approval.toolName === 'string' ? approval.toolName : '')];
    default: return [unknown(String(approval.kind ?? '?'), 'allow')];
  }
}

/** Codex: `prefix_rule(pattern=["git", ["push", "fetch"]], decision="prompt")`. The file is Starlark; only these calls are read. */
export function rulesOfPrefixes(source: string): ConvertedRule[] {
  const out: ConvertedRule[] = [];
  const text = source.replace(/^\s*#.*$/gm, '');
  for (const call of text.matchAll(/\b([a-z_]+)\s*\(/g)) {
    let depth = 1;
    let quote = '';
    let end = call.index + call[0].length;
    for (; end < text.length && depth > 0; end++) {
      const char = text[end]!;
      if (quote) { if (char === '\\') end++; else if (char === quote) quote = ''; } else if (char === '"' || char === '\'') quote = char;
      else depth += char === '(' ? 1 : char === ')' ? -1 : 0;
    }
    const inside = text.slice(call.index + call[0].length, end - 1);
    const whole = `${call[1]}(${inside.replace(/\s+/g, ' ').trim()})`;
    if (call[1] !== 'prefix_rule') { if (/_rule$/.test(call[1]!)) out.push(unknown(whole, 'ask')); continue; }
    const decision = /\bdecision\s*=\s*["'](\w+)["']/.exec(inside)?.[1] ?? 'allow';
    const effect: PermissionRuleEffect = decision === 'forbidden' ? 'deny' : decision === 'prompt' ? 'ask' : 'allow';
    const list = /\bpattern\s*=\s*(\[[\s\S]*?\])\s*(?:,\s*\w+\s*=|,?\s*$)/.exec(inside)?.[1];
    let words: unknown;
    try { words = JSON.parse((list ?? '').replace(/'/g, '"').replace(/,\s*\]/g, ']')); } catch { words = null; }
    if (!Array.isArray(words) || !words.length) { out.push(unknown(whole, effect)); continue; }
    let lines = [''];
    for (const word of words) lines = lines.flatMap(line => (Array.isArray(word) ? word : [word]).map(choice => `${line} ${String(choice)}`.trim()));
    out.push(...lines.slice(0, 50).map(line => shell(line, effect, `${line} *`)));
  }
  return out;
}

const GEMINI_EFFECTS: Readonly<Record<string, PermissionRuleEffect>> = { allow: 'allow', deny: 'deny', ask_user: 'ask' };
const GEMINI_TOOLS: Readonly<Record<string, string>> = { write_file: 'Write', replace: 'Edit', web_fetch: 'WebFetch', google_web_search: 'WebSearch', read_file: 'Read', read_many_files: 'Read', glob: 'Glob', grep_search: 'Grep', search_file_content: 'Grep', list_directory: 'LS' };

/** Gemini CLI: `run_shell_command(git status)` in a list of tools */
export function ruleOfToolName(name: string, effect: PermissionRuleEffect): ConvertedRule {
  const match = /^([\w-]+)(?:\((.*)\))?$/s.exec(name.trim());
  if (!match) return unknown(name, effect);
  if (/^(?:run_shell_command|ShellTool)$/.test(match[1]!)) return { ...shell(name, effect, match[2] ? `${match[2]} *` : '*'), text: name };
  const mcp = /^mcp_([a-z\d-]+)_(.+)$/i.exec(match[1]!);
  if (mcp) return server(name, effect, mcp[1]!, mcp[2]!);
  const ours = GEMINI_TOOLS[match[1]!];
  return ours ? { ...ruleOfText(ours, effect), text: name } : unknown(name, effect);
}

/** Gemini CLI: `[[rule]]` of a policy file */
export function rulesOfPolicies(data: Record<string, unknown>): ConvertedRule[] {
  const rules = Array.isArray(data.rule) ? data.rule : isRecord(data.rule) ? [data.rule] : [];
  return withoutExceptions(rules.flatMap((rule): ConvertedRule[] => {
    if (!isRecord(rule)) return [];
    const text = Object.entries(rule).filter(([key]) => key !== 'priority').map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`).join(', ');
    const effect = GEMINI_EFFECTS[String(rule.decision)];
    if (!effect) return [unknown(text, 'ask')];
    // A rule for one mode, for some arguments or for a pattern says more than ours can
    if (['commandRegex', 'argsPattern', 'modes', 'toolAnnotations', 'subagent', 'interactive'].some(key => rule[key] !== undefined)) return [unknown(text, effect)];
    const names = typeof rule.toolName === 'string' ? [rule.toolName] : strings(rule.toolName);
    const prefixes = typeof rule.commandPrefix === 'string' ? [rule.commandPrefix] : strings(rule.commandPrefix);
    if (typeof rule.mcpName === 'string') return (names.length ? names : ['*']).map(name => server(text, effect, rule.mcpName as string, name));
    if (prefixes.length) return prefixes.map(prefix => shell(text, effect, `${prefix} *`));
    if (!names.length) return [effect === 'allow' ? asks(text, effect) : unknown(text, effect)];
    return names.map(name => ({ ...ruleOfToolName(name, effect), text }));
  }));
}

/**
 * OpenCode: `permission: "ask"`, `permission: { bash: { "*": "ask", "git status": "allow" } }`, and the list of today
 * `permissions: [{ action, resource, effect }]`. The last rule that fits wins there; here deny wins over ask, and ask over allow.
 */
export function rulesOfOpenCode(permission: unknown, list: unknown): ConvertedRule[] {
  const out: ConvertedRule[] = [];
  const add = (action: string, resource: string, effect: string): void => {
    const text = `${action}${resource === '*' ? '' : ` ${resource}`}: ${effect}`;
    if (!['allow', 'ask', 'deny'].includes(effect)) { out.push(unknown(text, 'ask')); return; }
    const is = effect as PermissionRuleEffect;
    // Whatever nobody named is asked about here
    if (is === 'ask' && resource === '*') { out.push({ text, effect: is, notes: [{ key: 'readRule' }], isSo: true }); return; }
    const rule = ((): ConvertedRule => {
      switch (action) {
        case '*': return is === 'allow' ? asks(text, is) : unknown(text, is);
        case 'bash': case 'shell': return shell(text, is, resource);
        case 'edit': case 'write': case 'patch': return files(text, is, resource === '*' ? '' : resource);
        case 'read': case 'list': case 'glob': case 'grep': return reading(text, is, resource === '*' ? '' : resource);
        case 'webfetch': return web(text, is, resource);
        case 'websearch': return ruleOfText('WebSearch', is);
        case 'external_directory': case 'doom_loop': return is === 'allow' ? asks(text, is) : unknown(text, is);
        case 'task': case 'skill': return resource === '*' ? ruleOfText(action === 'task' ? 'Task' : 'Skill', is) : unknown(text, is);
        default: { const mcp = /^([\w-]+)_(.+)$/.exec(action); return mcp ? server(text, is, mcp[1]!, mcp[2]!) : unknown(text, is); }
      }
    })();
    out.push({ ...rule, text });
  };
  if (typeof permission === 'string') add('*', '*', permission);
  else if (isRecord(permission)) {
    for (const [action, value] of Object.entries(permission)) {
      if (typeof value === 'string') add(action, '*', value);
      else if (isRecord(value)) for (const [resource, effect] of Object.entries(value)) add(action, resource, String(effect));
    }
  }
  if (Array.isArray(list)) for (const rule of list) if (isRecord(rule)) add(String(rule.action ?? '*'), String(rule.resource ?? '*'), String(rule.effect));
  return withoutExceptions(out);
}

/** "Nothing, except …" cannot be said here: deny wins over every exception. Such a rule is named, and its exceptions stand. */
function withoutExceptions(rules: ConvertedRule[]): ConvertedRule[] {
  const excepted = (rule: PermissionRule): boolean => rules.some(other => other.rule && other.rule !== rule && other.rule.capability === rule.capability && other.effect !== 'deny' && (other.rule.source ?? '') === (rule.source ?? ''));
  return rules.map(entry => (entry.rule && entry.effect !== 'allow' && /^\*+$/.test(entry.rule.match) && excepted(entry.rule) ? unknown(entry.text, entry.effect) : entry));
}

/** The rules of this app on another computer */
export function rulesOfOurs(rules: unknown): ConvertedRule[] {
  return (Array.isArray(rules) ? rules : []).flatMap((rule): ConvertedRule[] => {
    if (!isRecord(rule) || typeof rule.match !== 'string' || typeof rule.capability !== 'string' || !['allow', 'ask', 'deny'].includes(String(rule.effect))) return [];
    const effect = rule.effect as PermissionRuleEffect;
    const text = `${rule.capability}${typeof rule.source === 'string' ? ` ${rule.source}` : ''} ${rule.match}: ${effect}`;
    if (effect === 'allow' && (rule.capability === 'shell' ? isUnlimited(rule.match) : /^(?:re:)?[\s.*]*$/.test(rule.match))) return [asks(text, effect)];
    return [{ text, effect, rule: rule as PermissionRule, notes: [] }];
  });
}

