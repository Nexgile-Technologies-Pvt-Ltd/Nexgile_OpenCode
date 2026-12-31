/**
 * Sources (MCP servers) of other tools as entries of our `mcp.json` (CLI-9): the address or the command is taken over, keys are not. What was a key becomes a
 * name that the page asks for, and what is typed there goes to the credential store, never into a file (`record.ts`, `mcp-config/marketplace.ts`).
 */
import { isSensitiveKeyName, redactSecretsInText } from '@nexgile/redaction';
import { DEFAULT_MCP_APPROVED_ENV_VARS, isEnvVarApproved } from '../config/mcp-env-expansion.ts';
import { MCP_TIMEOUT_MAX_SECONDS, MCP_TIMEOUT_MIN_SECONDS, normalizeServerEntry } from '../mcp-config/entry.ts';
import { listField } from './front-matter.ts';
import type { SetupNote, SetupSecret, SetupTool } from './types.ts';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export interface ConvertedSource {
  name: string;
  /** The name here, where a name has 64 characters at most */
  short?: string;
  /** What is written, switched off and without keys; missing when it cannot be used */
  entry?: Record<string, unknown>;
  secrets: SetupSecret[];
  notes: SetupNote[];
  rights?: 'more';
  /** What it starts or reaches, word for word and without keys */
  text: string;
}

/** The place of a key in an address or an argument, filled when the source starts */
export const keyPlace = (name: string): string => `{{${name}}}`;

/** `{ mcp: … }` / `{ mcp: { servers: … } }` (OpenCode), `mcp_servers` (Codex), `mcpServers` / `servers` (everybody else) */
export function serversIn(format: 'opencode' | 'codex' | undefined, raw: Record<string, unknown>): Record<string, unknown> {
  if (format === 'codex') return isRecord(raw.mcp_servers) ? raw.mcp_servers : {};
  if (format === 'opencode') {
    const mcp = isRecord(raw.mcp) ? raw.mcp : {};
    return isRecord(mcp.servers) && !('type' in mcp.servers) ? mcp.servers : mcp;
  }
  return isRecord(raw.mcpServers) ? raw.mcpServers : isRecord(raw.servers) ? raw.servers : {};
}

/** Names that hold no key, whatever the value looks like */
const PLAIN_NAMES = /^(?:NODE_ENV|NODE_OPTIONS|PATH|HOME|USER|LANG|LC_\w+|TZ|DEBUG|LOG_?LEVEL|PORT|HOST|SHELL|TERM|EDITOR|PYTHON\w*)$/i;
const PLAIN_HEADERS = /^(?:accept|accept-\w+|content-type|user-agent|cache-control|x-[\w-]*(?:version|toolsets?|readonly|region|project|workspace|org(?:anization)?|team|tenant)(?:-id)?)$/i;

/** Long, no words, letters and digits mixed: nobody writes a setting like this */
function looksLikeKey(value: string): boolean {
  if (value.length < 20 || /[\s/\\]/.test(value) || /^https?:/.test(value)) return false;
  return /\d/.test(value) && /[a-z]/i.test(value) && !/^[\d.:-]+$/.test(value) && !/^[a-z]+(?:[-_.][a-z\d]+)*$/.test(value);
}

function isKey(name: string, value: string): boolean {
  if (PLAIN_NAMES.test(name) && !looksLikeKey(value)) return false;
  return isSensitiveKeyName(name) || /pass|pwd|credential|session|dsn|private|signature|bearer|jwt|pat$/i.test(name) || redactSecretsInText(value) !== value || looksLikeKey(value) || /:\/\/[^/@\s]+:[^/@\s]+@/.test(value);
}

/** `${VAR}`, `${env:VAR}`, `${input:id}`, `$VAR`, `%VAR%`, `{env:VAR}`: a value that is somewhere else */
const REFERENCE = /\$\{(?:env:|input:)?([\w.-]+)(?::-[^}]*)?\}|\{env:([\w.-]+)\}|%([A-Za-z_]\w*)%|(?<![\w$])\$([A-Za-z_]\w*)/g;
const FOLDERS: Readonly<Record<string, string>> = { workspaceFolder: '.', userHome: '${HOME}', workspaceRoot: '.' };

const upper = (name: string): string => name.replace(/^-+/, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase() || 'KEY';

function shortName(name: string): string {
  const clean = name.replace(/[\u0000-\u001f]/g, ' ');
  if (clean.length <= 48) return clean;
  let sum = 0;
  for (const char of name) sum = (sum * 31 + char.codePointAt(0)!) >>> 0;
  return `${[...clean].slice(0, 20).join('')}-${sum.toString(36)}`;
}

/** One server, as our entry. The keys that were in it are named in `secrets`; their values go nowhere. */
export function convertSource(tool: SetupTool, rawName: string, value: unknown): ConvertedSource {
  const name = rawName.trim();
  const notes: SetupNote[] = [];
  const secrets: SetupSecret[] = [];
  const fail = (key: SetupNote['key'], reason: string): ConvertedSource => ({ name, notes: [{ key, params: { reason: redactSecretsInText(reason).slice(0, 200) } }], secrets: [], text: '' });
  if (!isRecord(value)) return fail('sourceUnknown', 'object');
  const raw = value;
  const strings = (record: unknown): Record<string, string> => (isRecord(record) ? Object.fromEntries(Object.entries(record).filter((entry): entry is [string, string] => ['string', 'number', 'boolean'].includes(typeof entry[1])).map(([key, text]) => [key, String(text)])) : {});

  // The command: a text, or a list with its arguments (OpenCode)
  const words = Array.isArray(raw.command) ? raw.command.filter((word): word is string => typeof word === 'string') : typeof raw.command === 'string' ? [raw.command] : [];
  const args = [...words.slice(1), ...(Array.isArray(raw.args) ? raw.args.filter((word): word is string => typeof word === 'string') : [])];
  const url = [raw.httpUrl, raw.url, raw.serverUrl].find((address): address is string => typeof address === 'string');
  const env = strings(raw.env ?? raw.environment);
  const headers = strings(raw.headers ?? raw.http_headers);

  const secret = (place: SetupSecret['place'], key: string): void => { if (!secrets.some(entry => entry.place === place && entry.name === key)) secrets.push({ place, name: key }); };
  const references = (text: string): string[] => [...text.matchAll(REFERENCE)].map(match => match[1] ?? match[2] ?? match[3] ?? match[4]!);
  /** A text whose references our app can fill itself, or that has none */
  const resolved = (text: string): string | null => {
    let isOurs = true;
    const out = text.replace(REFERENCE, (_, a?: string, b?: string, c?: string, d?: string) => {
      const variable = a ?? b ?? c ?? d!;
      if (FOLDERS[variable]) return FOLDERS[variable]!;
      if (isEnvVarApproved(variable, DEFAULT_MCP_APPROVED_ENV_VARS)) return `\${${variable}}`;
      isOurs = false;
      return '';
    });
    return isOurs ? out : null;
  };

  const ourEnv: Record<string, string> = {};
  for (const [key, text] of Object.entries(env)) {
    const plain = resolved(text);
    if (plain === null || isKey(key, plain)) secret('env', key);
    else ourEnv[key] = plain;
  }
  // Names of variables that are handed on from the computer (Codex)
  for (const key of listField(raw.env_vars)) if (!isEnvVarApproved(key, DEFAULT_MCP_APPROVED_ENV_VARS)) secret('env', key);

  const ourHeaders: Record<string, string> = {};
  for (const [key, text] of Object.entries(headers)) {
    const plain = resolved(text);
    if (plain !== null && !isKey(key, plain) && PLAIN_HEADERS.test(key)) ourHeaders[key] = plain;
    else secret('headers', key);
  }
  if (typeof raw.bearer_token_env_var === 'string') secret('headers', 'Authorization');
  for (const key of Object.keys(strings(raw.env_http_headers))) secret('headers', key);

  /** Keys inside an argument or an address: `--api-key=…`, `?key=…`, `https://name:password@…` */
  const filled = (key: string): string => { secret('fill', key); return keyPlace(key); };
  const inText = (text: string, fallback: string): string => {
    const known = resolved(text);
    let out = known ?? text.replace(REFERENCE, (whole, a?: string, b?: string, c?: string, d?: string) => {
      const variable = a ?? b ?? c ?? d!;
      return FOLDERS[variable] ?? (isEnvVarApproved(variable, DEFAULT_MCP_APPROVED_ENV_VARS) ? `\${${variable}}` : filled(upper(variable)));
    });
    out = out.replace(/^([a-z][\w+.-]*:\/\/)([^/@\s:]+):([^/@\s]+)@/i, (_, scheme: string, user: string, password: string) => (/^\{\{\w+\}\}$/.test(password) ? `${scheme}${user}:${password}@` : `${scheme}${user}:${filled('PASSWORD')}@`));
    out = out.replace(/([?&])([\w.-]+)=([^&#\s]+)/g, (whole, mark: string, key: string, text: string) => (!/^\{\{\w+\}\}$/.test(text) && isKey(key, text) ? `${mark}${key}=${filled(upper(key))}` : whole));
    out = out.replace(/^(--?[\w-]+|[A-Za-z_]\w*)=(.+)$/s, (whole, key: string, text: string) => (!text.includes('{{') && !/^https?:/.test(text) && isKey(key, text) ? `${key}=${filled(upper(key))}` : whole));
    if (!out.includes('{{') && (looksLikeKey(out) || redactSecretsInText(out) !== out)) out = filled(upper(fallback));
    return out;
  };
  const ourArgs: string[] = [];
  args.forEach((arg, index) => {
    const flag = index > 0 && /^--?[\w-]+$/.test(args[index - 1]!) ? args[index - 1]! : '';
    // `--token abc`: the name stands before it. `--header "Authorization: Bearer abc"` too
    const header = /^([\w-]+):\s*(.+)$/s.exec(arg);
    if (header && /^--?h(?:eader)?$/i.test(flag) && isKey(header[1]!, header[2]!)) ourArgs.push(`${header[1]}: ${filled(upper(header[1]!))}`);
    else if (flag && !arg.startsWith('-') && !references(arg).length && isKey(flag, arg) && !/^https?:|^[./~]/.test(arg)) ourArgs.push(filled(upper(flag)));
    else ourArgs.push(inText(arg, flag || 'key'));
  });

  if (typeof raw.cwd === 'string' && raw.cwd.trim() && resolved(raw.cwd) !== '.') notes.push({ key: 'cwdLeft', params: { folder: raw.cwd } });

  // Only some of its tools were on there. Here one can only name those that are off.
  const only = listField(raw.enabled_tools ?? raw.includeTools).concat(isRecord(raw.tools) ? [] : listField(raw.tools)).filter(tool => tool !== '*');
  if (only.length) notes.push({ key: 'allTools', params: { tools: only.join(', ') } });
  const off = listField(raw.disabled_tools ?? raw.excludeTools ?? raw.disabledTools);
  const free = [raw.trust === true ? 'trust' : '', ...listField(raw.alwaysAllow), ...listField(raw.autoApprove)].filter(Boolean);
  if (free.length) notes.push({ key: 'askInstead', params: { rule: free.join(', ') } });
  // Seconds here; most of them write milliseconds
  const given = raw.tool_timeout_sec ?? raw.timeout;
  const seconds = typeof given === 'number' ? (given >= 1000 ? given / 1000 : given) : 0;

  const type = typeof raw.type === 'string' ? raw.type.toLowerCase() : undefined;
  const entry: Record<string, unknown> = words.length && !url
    ? { command: inText(words[0]!, 'key'), ...(ourArgs.length ? { args: ourArgs } : {}), ...(Object.keys(ourEnv).length ? { env: ourEnv } : {}) }
    // Gemini CLI: `url` is the older way (SSE), `httpUrl` the one of today. The others say it in `type`.
    : { type: type === 'sse' || (tool === 'gemini' && !type && typeof raw.httpUrl !== 'string') ? 'sse' : 'http', ...(url ? { url: inText(url, 'key') } : {}), ...(Object.keys(ourHeaders).length ? { headers: ourHeaders } : {}) };
  if (off.length) entry.disabledTools = off;
  if (seconds >= MCP_TIMEOUT_MIN_SECONDS && seconds <= MCP_TIMEOUT_MAX_SECONDS) entry.timeout = Math.round(seconds);
  // A place for a key is no letter of an address: the check reads it as one
  const short = shortName(name);
  const checked = normalizeServerEntry(short, entry);
  if (!checked.ok) return fail('sourceUnknown', checked.error);

  if (secrets.length) notes.unshift({ key: 'keysToEnter', params: { names: secrets.map(key => key.name).join(', '), count: String(secrets.length) } });
  notes.unshift({ key: 'sourceOff' });
  const text = words.length && !url ? [entry.command as string, ...((entry.args as string[] | undefined) ?? [])].map(word => (/[\s"']/.test(word) ? JSON.stringify(word) : word)).join(' ') : entry.url as string;
  return { name, short, entry: { ...entry, disabled: true }, secrets, notes, text, ...(only.length ? { rights: 'more' as const } : {}) };
}
