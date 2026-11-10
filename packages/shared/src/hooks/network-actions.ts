/**
 * `http` and `mcp_tool` hooks (MSH-13): two action types that run no process
 * of their own. Either answers exactly as a command hook does at exit 0: what
 * a command would print on stdout, the server or the tool returns, and the
 * contract (contract.ts) reads it the same way.
 *
 * - **http** POSTs the document a command hook reads on stdin to `url` as
 *   `application/json`. A 2xx with an empty body is no opinion; a 2xx with a
 *   JSON object is the hook's answer; anything else (another body, another
 *   status, 3xx included, a failed connection, a timeout) is a failed hook,
 *   routed by its `failureMode`. A status alone never refuses: a server that
 *   says no answers 200 with `{"decision":"deny","reason":"…"}`. Redirects are
 *   never followed, and the answer is read up to 1 MB.
 * - Header values read environment variables (`$NAME`, `${NAME}`) only when
 *   the hook lists them in `allowedEnvVars`, narrowed by the global file's
 *   `security.httpHookAllowedEnvVars`; a project hook reads none without that
 *   global list. `security.allowedHttpHookUrls` limits where any hook may post.
 * - **mcp_tool** calls `tool` on the MCP server (an enabled source) `server`
 *   with `input`, whose `${path}` placeholders are filled from the event's
 *   document. A tool error fails the hook with the tool's words.
 */

import { HOOK_STDOUT_MAX_BYTES, type HookCommandResult } from './engine.ts';
import type { HooksJsonHook, HooksJsonScope, HooksJsonSecurity } from './hooks-file.ts';

/** Headers the request sets itself: a hook may not set them. */
export const HTTP_HOOK_RESERVED_HEADERS: ReadonlySet<string> = new Set([
  'host', 'content-length', 'content-type', 'transfer-encoding', 'connection', 'keep-alive', 'upgrade', 'expect', 'te', 'trailer',
]);

/** A header name, as HTTP's token grammar has it. */
export const HTTP_HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** An environment variable name. */
export const HOOK_ENV_VAR_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Why an http hook's fields cannot be used, or undefined (the loader's check, made again before a run). */
export function httpHookFieldProblem(hook: Pick<HooksJsonHook, 'url' | 'headers' | 'allowedEnvVars'>): string | undefined {
  if (!hook.url) return 'has no url';
  let url: URL;
  try {
    url = new URL(hook.url);
  } catch {
    return `url ${JSON.stringify(hook.url)} is not a URL`;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return `url must be http or https, not ${url.protocol.replace(/:$/, '')}`;
  if (url.username || url.password) return 'url must not hold a user name or password; send credentials in headers';
  for (const [name, value] of Object.entries(hook.headers ?? {})) {
    if (!HTTP_HEADER_NAME_PATTERN.test(name)) return `header ${JSON.stringify(name)} is not a valid header name`;
    if (HTTP_HOOK_RESERVED_HEADERS.has(name.toLowerCase())) return `header ${JSON.stringify(name)} is set by the request itself`;
    if (/[\r\n\0]/.test(value)) return `header ${JSON.stringify(name)} has a line break in its value`;
  }
  const badName = (hook.allowedEnvVars ?? []).find(name => !HOOK_ENV_VAR_NAME_PATTERN.test(name));
  return badName !== undefined ? `allowedEnvVars names ${JSON.stringify(badName)}, which is not a variable name` : undefined;
}

/** Whether `url` matches an `allowedHttpHookUrls` pattern, where `*` is any run of characters. */
export function httpHookUrlAllowed(url: string, patterns: readonly string[]): boolean {
  let href: string;
  try {
    href = new URL(url).href;
  } catch {
    return false;
  }
  return patterns.some(pattern => {
    const source = pattern.split('*').map(part => part.replace(/[.+?^${}()|[\]\\/]/g, '\\$&')).join('.*');
    // `https://a.example` and `https://a.example/` name the same place
    let normalized = pattern;
    try {
      if (!pattern.includes('*')) normalized = new URL(pattern).href;
    } catch {
      // Not a URL by itself: matched as written
    }
    return new RegExp(`^${source}$`).test(href) || normalized === href;
  });
}

/**
 * The variables an http hook's header values may read: its own
 * `allowedEnvVars`, narrowed by the global `httpHookAllowedEnvVars` when set. A
 * project hook needs the global list: without it, none.
 */
export function interpolableEnvNames(hook: Pick<HooksJsonHook, 'allowedEnvVars'>, scope: HooksJsonScope, security: HooksJsonSecurity | undefined): Set<string> {
  const own = hook.allowedEnvVars ?? [];
  const machine = security?.httpHookAllowedEnvVars;
  if (machine === undefined) return new Set(scope === 'global' ? own : []);
  return new Set(own.filter(name => machine.includes(name)));
}

/** `$NAME` and `${NAME}` in a header value: the variable's value when `allowed` lists it, else nothing. */
export function interpolateHeaderValue(value: string, allowed: ReadonlySet<string>, env: NodeJS.ProcessEnv): string {
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_match, braced: string | undefined, bare: string | undefined) => {
    const name = (braced ?? bare) as string;
    return allowed.has(name) ? (env[name] ?? '') : '';
  });
}

function requestFailure(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code;
    return typeof code === 'string' ? `${code} (${cause.message})` : cause.message;
  }
  return error.message;
}

async function readCapped(response: Response, cap: number): Promise<{ text: string; overflowed: boolean }> {
  if (!response.body) return { text: '', overflowed: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > cap) {
      const remaining = cap - (bytes - value.byteLength);
      if (remaining > 0) chunks.push(value.subarray(0, remaining));
      await reader.cancel().catch(() => {});
      return { text: Buffer.concat(chunks).toString('utf8'), overflowed: true };
    }
    chunks.push(value);
  }
  return { text: Buffer.concat(chunks).toString('utf8'), overflowed: false };
}

/** A result that is a failed hook, with `failure` as its words. */
export function failedHookResult(failure: string, durationMs: number, extra: Partial<HookCommandResult> = {}): HookCommandResult {
  return { exitCode: null, stdout: '', stderr: '', timedOut: false, aborted: false, failure, durationMs, ...extra };
}

/** A result that is an answer, read as a command's stdout at exit 0. */
export function answeredHookResult(stdout: string, durationMs: number): HookCommandResult {
  return { exitCode: 0, stdout, stderr: '', timedOut: false, aborted: false, durationMs };
}

export interface RunHttpHookOptions {
  hook: HooksJsonHook;
  scope: HooksJsonScope;
  /** The JSON document a command hook would read on stdin. */
  body: string;
  timeoutMs: number;
  signal?: AbortSignal;
  security?: HooksJsonSecurity;
  /** Where header values read variables from (default `process.env`). */
  env?: NodeJS.ProcessEnv;
  /** Test seam (default the global `fetch`). */
  fetch?: typeof globalThis.fetch;
}

/** Run one http hook. Never throws: a failure is a result with `failure` set. */
export async function runHttpHook(options: RunHttpHookOptions): Promise<HookCommandResult> {
  const { hook } = options;
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  const problem = httpHookFieldProblem(hook);
  if (problem) return failedHookResult(problem, elapsed());
  const url = hook.url!;
  const allowlist = options.security?.allowedHttpHookUrls;
  if (allowlist !== undefined && !httpHookUrlAllowed(url, allowlist)) {
    return failedHookResult(`was not run: its url is not in allowedHttpHookUrls (${new URL(url).origin})`, elapsed());
  }
  if (options.signal?.aborted) return failedHookResult('was cancelled', elapsed(), { aborted: true });

  const allowed = interpolableEnvNames(hook, options.scope, options.security);
  const env = options.env ?? process.env;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  for (const [name, value] of Object.entries(hook.headers ?? {})) {
    const interpolated = interpolateHeaderValue(value, allowed, env);
    // A variable's value is checked here, before it can split one header into two
    if (/[\r\n\0]/.test(interpolated)) return failedHookResult(`header ${JSON.stringify(name)} has a line break in its value once its variables are read`, elapsed());
    headers[name] = interpolated;
  }

  const controller = new AbortController();
  let stoppedBy: 'timeout' | 'aborted' | undefined;
  const stop = (reason: 'timeout' | 'aborted') => {
    if (stoppedBy) return;
    stoppedBy = reason;
    controller.abort();
  };
  const timer = setTimeout(() => stop('timeout'), options.timeoutMs);
  const onAbort = () => stop('aborted');
  options.signal?.addEventListener('abort', onAbort, { once: true });
  const stopped = () => failedHookResult(stoppedBy === 'timeout' ? `timed out after ${options.timeoutMs} ms` : 'was cancelled', elapsed(), stoppedBy === 'timeout' ? { timedOut: true } : { aborted: true });

  try {
    let response: Response;
    try {
      response = await (options.fetch ?? globalThis.fetch)(url, { method: 'POST', headers, body: options.body, redirect: 'manual', signal: controller.signal });
    } catch (error) {
      return stoppedBy ? stopped() : failedHookResult(`could not reach ${new URL(url).origin}: ${requestFailure(error)}`, elapsed());
    }
    let read: { text: string; overflowed: boolean };
    try {
      read = await readCapped(response, HOOK_STDOUT_MAX_BYTES);
    } catch (error) {
      return stoppedBy ? stopped() : failedHookResult(`its answer could not be read: ${requestFailure(error)}`, elapsed());
    }
    if (stoppedBy) return stopped();
    if (response.status < 200 || response.status > 299) {
      const redirect = response.status >= 300 && response.status <= 399 ? '; redirects are not followed' : '';
      const text = read.text.trim().slice(0, 2000);
      return failedHookResult(`answered HTTP ${response.status}${redirect}${text ? `\n${text}` : ''}`, elapsed());
    }
    if (read.overflowed) return failedHookResult(`answered with more than ${HOOK_STDOUT_MAX_BYTES} bytes`, elapsed());
    const text = read.text.trim();
    if (!text) return answeredHookResult('', elapsed());
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return failedHookResult(`answered with a body that is not a JSON object: ${text.slice(0, 200)}`, elapsed());
    }
    return answeredHookResult(text, elapsed());
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

// ============================================================================
// mcp_tool
// ============================================================================

const PLACEHOLDER = /\$\{([A-Za-z0-9_.-]+)\}/g;
const WHOLE_PLACEHOLDER = /^\$\{([A-Za-z0-9_.-]+)\}$/;

/** The value at a dotted path, array indexes included (`tool.arguments.edits.0.path`), or undefined. */
export function valueAtPath(document: unknown, dotted: string): unknown {
  let value: unknown = document;
  for (const key of dotted.split('.')) {
    if (value === null || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

/**
 * An mcp_tool hook's `input`, its `${path}` placeholders filled from the
 * event's document at every depth. A string that is one placeholder becomes the
 * value itself (a number stays a number); a missing path becomes `""`; inside a
 * longer string a value is written as text, or as JSON when it is not a string.
 */
export function substituteMcpToolInput(input: Record<string, unknown>, document: unknown): Record<string, unknown> {
  const substitute = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const whole = WHOLE_PLACEHOLDER.exec(value);
      if (whole) return valueAtPath(document, whole[1]!) ?? '';
      return value.replace(PLACEHOLDER, (_match, dotted: string) => {
        const found = valueAtPath(document, dotted);
        return found === undefined || found === null ? '' : typeof found === 'string' ? found : JSON.stringify(found);
      });
    }
    if (Array.isArray(value)) return value.map(substitute);
    if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, substitute(item)]));
    return value;
  };
  return substitute(input) as Record<string, unknown>;
}

/** The host's way to an MCP tool: the session's enabled sources. Throws, with words for the user, when the call cannot be made. */
export type HookMcpToolCaller = (request: { server: string; tool: string; arguments: Record<string, unknown>; signal: AbortSignal }) => Promise<{ text: string; isError: boolean }>;

export interface RunMcpToolHookOptions {
  hook: HooksJsonHook;
  /** The event's document (what a command reads on stdin), parsed. */
  document: unknown;
  timeoutMs: number;
  signal?: AbortSignal;
  callMcpTool?: HookMcpToolCaller;
}

/** Run one mcp_tool hook. Never throws: a failure is a result with `failure` set. */
export async function runMcpToolHook(options: RunMcpToolHookOptions): Promise<HookCommandResult> {
  const { hook } = options;
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  if (!hook.server || !hook.tool) return failedHookResult('names no MCP server and tool', elapsed());
  if (!options.callMcpTool) return failedHookResult(`could not call ${hook.server}/${hook.tool}: no MCP server can be reached here`, elapsed());
  if (options.signal?.aborted) return failedHookResult('was cancelled', elapsed(), { aborted: true });
  const args = substituteMcpToolInput(hook.input ?? {}, options.document);

  const controller = new AbortController();
  let stoppedBy: 'timeout' | 'aborted' | undefined;
  const stop = (reason: 'timeout' | 'aborted') => {
    if (stoppedBy) return;
    stoppedBy = reason;
    controller.abort();
  };
  const onAbort = () => stop('aborted');
  options.signal?.addEventListener('abort', onAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<'stopped'>(resolve => {
    timer = setTimeout(() => { stop('timeout'); resolve('stopped'); }, options.timeoutMs);
    controller.signal.addEventListener('abort', () => resolve('stopped'), { once: true });
  });
  try {
    const reply = await Promise.race([options.callMcpTool({ server: hook.server, tool: hook.tool, arguments: args, signal: controller.signal }), deadline]);
    if (reply === 'stopped' || stoppedBy) {
      return failedHookResult(stoppedBy === 'timeout' ? `timed out after ${options.timeoutMs} ms` : 'was cancelled', elapsed(), stoppedBy === 'timeout' ? { timedOut: true } : { aborted: true });
    }
    if (reply.isError) return failedHookResult(`${hook.server}/${hook.tool} reported an error: ${reply.text.trim().slice(0, 2000) || 'no details'}`, elapsed());
    const text = reply.text.length > HOOK_STDOUT_MAX_BYTES ? reply.text.slice(0, HOOK_STDOUT_MAX_BYTES) : reply.text;
    return answeredHookResult(text, elapsed());
  } catch (error) {
    if (stoppedBy) return failedHookResult(stoppedBy === 'timeout' ? `timed out after ${options.timeoutMs} ms` : 'was cancelled', elapsed(), stoppedBy === 'timeout' ? { timedOut: true } : { aborted: true });
    return failedHookResult(`could not call ${hook.server}/${hook.tool}: ${error instanceof Error ? error.message : String(error)}`, elapsed());
  } finally {
    if (timer) clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}
