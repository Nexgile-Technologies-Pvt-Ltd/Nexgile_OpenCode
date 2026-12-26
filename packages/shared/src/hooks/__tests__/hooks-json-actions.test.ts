/**
 * hooks.json action types (MSH-13): `prompt`, `verifier`, `agent`, `http` and
 * `mcp_tool`, and the per-turn limits of model requests and agent instructions.
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClientPool } from '../../mcp/mcp-pool.ts';
import { createPoolMcpToolCaller } from '../mcp-tool-caller.ts';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  HOOK_AGENT_ACTIONS_EXHAUSTED_WARNING,
  HOOK_AGENT_ACTIONS_MAX_PER_MESSAGE,
  HOOK_MODEL_CALLS_MAX_PER_TURN,
  HOOK_MODEL_CALLS_RESERVED_FOR_GATES,
} from '../events.ts';
import {
  HOOK_PROMPT_TIMEOUT_DEFAULT_MS,
  HOOK_VERIFIER_TIMEOUT_DEFAULT_MS,
  HOOKS_JSON_RUNNABLE_TYPES,
  parseHooksJsonDocument,
  parseHooksJsonHook,
  type HooksJsonScope,
  type HooksJsonSecurity,
  type LoadedHooksJsonHook,
} from '../hooks-file.ts';
import { HookSession, type HookEmitInput } from '../session.ts';
import type { HookModelAsk } from '../model-actions.ts';
import { HOOK_VERIFIER_MAX_REQUESTS, buildPromptHookContent, parsePromptHookReply } from '../model-actions.ts';
import { httpHookUrlAllowed, interpolableEnvNames, interpolateHeaderValue, substituteMcpToolInput, type HookMcpToolCaller } from '../network-actions.ts';
import { verifierGrep, verifierPath, verifierRead } from '../verifier-tools.ts';
import { computeHooksJsonFingerprint } from '../trust.ts';
import { hookActionText } from '../list.ts';
import { parseClaudeHooksObject } from '../claude-format.ts';

let ROOT = '';

beforeAll(() => {
  ROOT = mkdtempSync(join(tmpdir(), 'hooks-actions-'));
  mkdirSync(join(ROOT, 'src'), { recursive: true });
  writeFileSync(join(ROOT, 'src', 'app.ts'), 'export function main() {\n  // TODO: remove before release\n  return 1;\n}\n');
  writeFileSync(join(ROOT, '.env'), 'SECRET=1\n');
});

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

function loaded(raw: Record<string, unknown>, scope: HooksJsonScope = 'global'): LoadedHooksJsonHook {
  const parsed = parseHooksJsonHook(raw, scope);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return { scope, filePath: `${ROOT}/hooks.json`, hook: parsed.hook, origin: { format: 'nexgile' } };
}

interface SessionSeams {
  ask?: HookModelAsk;
  callMcpTool?: HookMcpToolCaller;
  security?: HooksJsonSecurity;
  httpEnv?: NodeJS.ProcessEnv;
}

function sessionWith(hooks: LoadedHooksJsonHook[], seams: SessionSeams = {}) {
  const notices: string[] = [];
  const session = new HookSession({
    sessionId: 'actions-session',
    projectRoot: ROOT,
    loadSnapshot: () => ({ hooks, issues: [], ...(seams.security ? { security: seams.security } : {}), takenAt: Date.now() }),
    isProjectTrusted: () => true,
    isHookApproved: () => true,
    onRun: () => {},
    onNotice: notice => notices.push(notice),
    ...(seams.ask ? { askModel: seams.ask } : {}),
    ...(seams.callMcpTool ? { callMcpTool: seams.callMcpTool } : {}),
    ...(seams.httpEnv ? { httpEnv: seams.httpEnv } : {}),
  });
  return { session, notices };
}

const bashCall = (command = 'rm -rf build'): HookEmitInput => ({
  tool: { name: 'Bash', input: { command } },
  fields: { tool: { kind: 'tool_use', name: 'Bash', toolUseId: 't1', arguments: { command } } },
});

const saveFile = (path: string): HookEmitInput => ({
  tool: { name: 'Edit' },
  filePath: join(ROOT, path),
  fields: { file: { path, absolutePath: join(ROOT, path), change: 'save' }, tool: { name: 'Edit', toolUseId: 't' } },
});

describe('hooks.json action types: loading (MSH-13)', () => {
  it('every action type of the reference runs', () => {
    expect([...HOOKS_JSON_RUNNABLE_TYPES].sort()).toEqual(['agent', 'command', 'http', 'mcp_tool', 'prompt', 'verifier']);
  });

  it('prompt and verifier hooks need a question, and get the longer default timeouts', () => {
    expect(loaded({ id: 'p', event: 'PreToolUse', type: 'prompt', prompt: 'Is $ARGUMENTS safe?' }).hook.timeoutMs).toBe(HOOK_PROMPT_TIMEOUT_DEFAULT_MS);
    expect(loaded({ id: 'v', event: 'BeforeTaskComplete', type: 'verifier', prompt: 'Is the work done?' }).hook.timeoutMs).toBe(HOOK_VERIFIER_TIMEOUT_DEFAULT_MS);
    const missing = parseHooksJsonHook({ id: 'p', event: 'PreToolUse', type: 'prompt' }, 'global');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors).toContain('"prompt" is required for a prompt hook');
    const agent = parseHooksJsonHook({ id: 'a', event: 'PreToolUse', type: 'agent' }, 'global');
    expect(agent.ok).toBe(false);
    if (!agent.ok) expect(agent.errors).toContain('"prompt" is required for an agent hook');
  });

  it('a model hook runs on the events that have something to check, not on TaskStart', () => {
    const parsed = parseHooksJsonHook({ id: 'p', event: 'TaskStart', type: 'prompt', prompt: 'ok?' }, 'global');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors).toContain('A prompt hook cannot run on TaskStart');
    expect(parseHooksJsonHook({ id: 'h', event: 'WorktreeCreate', type: 'http', url: 'https://hooks.example/x' }, 'global').ok).toBe(false);
    expect(parseHooksJsonHook({ id: 'h', event: 'TaskStart', type: 'http', url: 'https://hooks.example/x' }, 'global').ok).toBe(true);
  });

  it('a field of another type is refused', () => {
    const parsed = parseHooksJsonHook({ id: 'c', event: 'PreToolUse', command: 'x', url: 'https://a.example' }, 'global');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors).toContain('A command hook takes no "url"');
    const http = parseHooksJsonHook({ id: 'h', event: 'PreToolUse', type: 'http', url: 'https://a.example', prompt: 'x' }, 'global');
    expect(http.ok).toBe(false);
  });

  it('http hooks: an http(s) url, no credentials in it, no reserved headers', () => {
    const bad = (raw: Record<string, unknown>) => {
      const parsed = parseHooksJsonHook({ id: 'h', event: 'PreToolUse', type: 'http', ...raw }, 'global');
      return parsed.ok ? [] : parsed.errors;
    };
    expect(bad({})).toContain('"url" is required for an http hook');
    expect(bad({ url: 'file:///etc/passwd' }).join()).toContain('must be http or https');
    expect(bad({ url: 'https://u:p@a.example' }).join()).toContain('must not hold a user name or password');
    expect(bad({ url: 'https://a.example', headers: { 'Content-Type': 'text/plain' } }).join()).toContain('is set by the request itself');
    expect(bad({ url: 'https://a.example', allowedEnvVars: ['NOT A NAME'] }).join()).toContain('not a variable name');
    expect(bad({ url: 'https://a.example', headers: { Authorization: 'Bearer $TOKEN' }, allowedEnvVars: ['TOKEN'] })).toEqual([]);
  });

  it('mcp_tool hooks name a server and a tool', () => {
    const parsed = parseHooksJsonHook({ id: 'm', event: 'PostToolUse', type: 'mcp_tool', server: 'linear' }, 'global');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors).toContain('"tool" is required for an mcp_tool hook');
    expect(loaded({ id: 'm', event: 'PostToolUse', type: 'mcp_tool', server: 'linear', tool: 'create_issue', input: { title: '${tool.name}' } }).hook.input).toEqual({ title: '${tool.name}' });
  });

  it('apiConfigId picks a global hook\'s model; a project file may not', () => {
    expect(loaded({ id: 'p', event: 'Stop', type: 'prompt', prompt: 'done?', apiConfigId: 'claude-haiku' }).hook.model).toBe('claude-haiku');
    const project = parseHooksJsonHook({ id: 'p', event: 'Stop', type: 'prompt', prompt: 'done?', apiConfigId: 'claude-haiku' }, 'project');
    expect(project.ok).toBe(true);
    if (project.ok) {
      expect(project.hook.model).toBeUndefined();
      expect(project.warnings.join()).toContain('global-only');
    }
  });

  it('the global file\'s security settings are read; a project file\'s are not', () => {
    const doc = { version: 1, security: { allowedHttpHookUrls: ['https://hooks.example/*'], httpHookAllowedEnvVars: ['TOKEN'], allowProjectModelHooks: false }, hooks: [] };
    expect(parseHooksJsonDocument(doc, 'global', '/g/hooks.json').security).toEqual({ allowedHttpHookUrls: ['https://hooks.example/*'], httpHookAllowedEnvVars: ['TOKEN'], allowProjectModelHooks: false });
    const project = parseHooksJsonDocument(doc, 'project', '/p/hooks.json');
    expect(project.security).toBeUndefined();
    expect(project.issues.map(i => i.message).join()).toContain('global hooks file only');
    const wrong = parseHooksJsonDocument({ version: 1, security: { allowProjectModelHooks: 'no', other: 1 } }, 'global', '/g/hooks.json');
    expect(wrong.issues.map(i => i.message)).toEqual(['Unknown field "security.other"', '"security.allowProjectModelHooks" must be true or false']);
  });

  it('the approval fingerprint covers what a new type does, and leaves earlier hooks\' fingerprints alone', () => {
    const http = loaded({ id: 'h', event: 'PreToolUse', type: 'http', url: 'https://a.example/check' }, 'project').hook;
    const moved = { ...http, url: 'https://b.example/check' };
    expect(computeHooksJsonFingerprint(http, ROOT)).not.toBe(computeHooksJsonFingerprint(moved, ROOT));
    const tool = loaded({ id: 'm', event: 'PostToolUse', type: 'mcp_tool', server: 'a', tool: 't' }, 'project').hook;
    expect(computeHooksJsonFingerprint(tool, ROOT)).not.toBe(computeHooksJsonFingerprint({ ...tool, tool: 'other' }, ROOT));
    // A command hook's material has none of the new keys: its approval stays valid
    const command = loaded({ id: 'c', event: 'PreToolUse', command: 'echo' }, 'project').hook;
    expect(computeHooksJsonFingerprint(command, ROOT)).toBe(computeHooksJsonFingerprint({ ...command }, ROOT));
  });

  it('the Hooks panel shows what each type does', () => {
    expect(hookActionText(loaded({ id: 'h', event: 'PreToolUse', type: 'http', url: 'https://a.example/x' }).hook)).toBe('POST https://a.example/x');
    expect(hookActionText(loaded({ id: 'm', event: 'PostToolUse', type: 'mcp_tool', server: 'linear', tool: 'create_issue' }).hook)).toBe('linear → create_issue');
    expect(hookActionText(loaded({ id: 'p', event: 'PreToolUse', type: 'prompt', prompt: 'Safe?' }).hook)).toBe('Safe?');
  });
});

describe('prompt hooks (MSH-13)', () => {
  it('a "no" on PreToolUse denies the call with the model\'s reason', async () => {
    const asked: Array<{ systemPrompt: string; prompt: string }> = [];
    const ask: HookModelAsk = async request => {
      asked.push(request);
      return '{"ok": false, "reason": "it deletes the build folder"}';
    };
    const { session } = sessionWith([loaded({ id: 'no-deletes', event: 'PreToolUse', type: 'prompt', prompt: 'Does this call keep files? $ARGUMENTS' })], { ask });
    const outcome = await session.emit('PreToolUse', bashCall());
    expect(outcome.blocked).toBe(true);
    expect(outcome.blockedBy).toBe('no-deletes');
    expect(outcome.reason).toContain('it deletes the build folder');
    // The event's JSON stood in for $ARGUMENTS
    expect(asked).toHaveLength(1);
    expect(asked[0]!.prompt).toContain('"rm -rf build"');
    expect(asked[0]!.prompt).not.toContain('$ARGUMENTS');
  });

  it('a "yes" decides nothing', async () => {
    const { session } = sessionWith([loaded({ id: 'p', event: 'PreToolUse', type: 'prompt', prompt: 'Safe?' })], { ask: async () => 'Sure. {"ok": true}' });
    const outcome = await session.emit('PreToolUse', bashCall('ls'));
    expect(outcome.blocked).toBe(false);
    expect(outcome.notices).toEqual([]);
  });

  it('a "no" on an event that cannot block goes to the agent', async () => {
    const { session } = sessionWith([loaded({ id: 'p', event: 'PostToolUse', type: 'prompt', prompt: 'Did it work?' })], { ask: async () => '{"ok": false, "reason": "the output shows an error"}' });
    const outcome = await session.emit('PostToolUse', bashCall('make'));
    expect(outcome.blocked).toBe(false);
    expect(outcome.agentContext.join()).toContain('the output shows an error');
  });

  it('asks once more when the reply has no verdict, then fails the hook', async () => {
    let calls = 0;
    const { session } = sessionWith([loaded({ id: 'p', event: 'PreToolUse', type: 'prompt', prompt: 'Safe?' })], { ask: async () => { calls++; return 'I think so.'; } });
    const outcome = await session.emit('PreToolUse', bashCall('ls'));
    expect(calls).toBe(2);
    expect(outcome.blocked).toBe(false);
    expect(outcome.notices.join()).toContain('answered twice without a verdict');
  });

  it('a failed hook with failureMode block refuses', async () => {
    const { session } = sessionWith([loaded({ id: 'p', event: 'PreToolUse', type: 'prompt', prompt: 'Safe?', failureMode: 'block' })], { ask: async () => { throw new Error('overloaded'); } });
    const outcome = await session.emit('PreToolUse', bashCall('ls'));
    expect(outcome.blocked).toBe(true);
    expect(outcome.reason).toContain('overloaded');
  });

  it('without a model the hook fails, and says so', async () => {
    const { session } = sessionWith([loaded({ id: 'p', event: 'PreToolUse', type: 'prompt', prompt: 'Safe?' })]);
    const outcome = await session.emit('PreToolUse', bashCall('ls'));
    expect(outcome.notices.join()).toContain('none is available');
  });

  it('the hook\'s question and the event are kept apart; a reply is read leniently', () => {
    const content = buildPromptHookContent('Check: $ARGUMENTS', { tool: '<script>' });
    expect(content).toContain('\\u003cscript>');
    expect(parsePromptHookReply('```json\n{"ok": false, "reason": "x"}\n```')).toEqual({ ok: false, reason: 'x', impossible: false });
    expect(parsePromptHookReply('no json here')).toBeUndefined();
  });

  it('global security.allowProjectModelHooks: false stops project prompt hooks', async () => {
    let calls = 0;
    const { session } = sessionWith([loaded({ id: 'p', event: 'PreToolUse', type: 'prompt', prompt: 'Safe?' }, 'project')], {
      ask: async () => { calls++; return '{"ok": false, "reason": "no"}'; },
      security: { allowProjectModelHooks: false },
    });
    expect((await session.emit('PreToolUse', bashCall())).blocked).toBe(false);
    expect(calls).toBe(0);
  });
});

describe('verifier hooks (MSH-13)', () => {
  it('on BeforeTaskComplete it reads files, then blocks with its reason', async () => {
    const prompts: string[] = [];
    const replies = [
      '{"tool": "grep", "pattern": "TODO"}',
      '{"tool": "read", "path": "src/app.ts"}',
      '{"tool": "verdict", "ok": false, "reason": "src/app.ts still has a TODO"}',
    ];
    const ask: HookModelAsk = async ({ prompt }) => {
      prompts.push(prompt);
      return replies.shift() ?? '{"ok": true}';
    };
    const { session } = sessionWith([loaded({ id: 'done-check', event: 'BeforeTaskComplete', type: 'verifier', prompt: 'Is the work finished, with no TODO left?' })], { ask });
    const outcome = await session.emit('BeforeTaskComplete', { fields: { completion: { summary: 'done' } } });
    expect(outcome.blocked).toBe(true);
    expect(outcome.reason).toContain('src/app.ts still has a TODO');
    expect(prompts).toHaveLength(3);
    // The grep found the line, and the read handed over the file
    expect(prompts[1]).toContain('src/app.ts:2');
    expect(prompts[2]).toContain('return 1;');
  });

  it('a verifier that never answers stops after its last turn', async () => {
    let calls = 0;
    const { session } = sessionWith([loaded({ id: 'v', event: 'BeforeTaskComplete', type: 'verifier', prompt: 'Done?' })], {
      ask: async () => { calls++; return '{"tool": "glob", "pattern": "**/*.ts"}'; },
    });
    const outcome = await session.emit('BeforeTaskComplete', { fields: {} });
    expect(calls).toBe(HOOK_VERIFIER_MAX_REQUESTS);
    expect(outcome.blocked).toBe(false);
    expect(outcome.notices.join()).toContain('reached no verdict');
  });

  it('runs every look of a reply that holds several, and says on the last turn that no tool runs any more', async () => {
    const prompts: string[] = [];
    const { session } = sessionWith([loaded({ id: 'v', event: 'BeforeTaskComplete', type: 'verifier', prompt: 'Done?' })], {
      ask: async ({ prompt }) => {
        prompts.push(prompt);
        if (prompts.length === HOOK_VERIFIER_MAX_REQUESTS) return '{"tool": "verdict", "ok": false, "reason": "a TODO is left"}';
        return '<tool_call>{"tool": "grep", "pattern": "TODO"} {"function": "read", "arguments": {"path": "src/app.ts"}}</tool_call>';
      },
    });
    const outcome = await session.emit('BeforeTaskComplete', { fields: {} });
    expect(prompts[1]).toContain('src/app.ts:2');
    expect(prompts[1]).toContain('return 1;');
    expect(prompts.at(-2)).toContain('no tool runs any more');
    expect(prompts.at(-1)).toContain('nothing was run. Answer with your verdict');
    expect(outcome.reason).toContain('a TODO is left');
  });

  it('its tools stay read-only inside the project, away from secrets', async () => {
    const ctx = { projectRoot: ROOT };
    expect(verifierPath(ctx, '../outside.txt').ok).toBe(false);
    expect(verifierPath(ctx, '.env').ok).toBe(false);
    expect(verifierRead(ctx, 'src/app.ts', 2, 2)).toContain('TODO');
    expect(await verifierGrep(ctx, 'SECRET')).not.toContain('.env');
  });
});

describe('http hooks (MSH-13)', () => {
  let server: ReturnType<typeof Bun.serve> | undefined;
  const received: Array<{ path: string; body: unknown; headers: Record<string, string> }> = [];

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        const body = await request.text();
        received.push({ path: url.pathname, body: body ? JSON.parse(body) : null, headers: Object.fromEntries(request.headers) });
        if (url.pathname === '/deny') return Response.json({ decision: 'deny', reason: 'the policy server said no' });
        if (url.pathname === '/empty') return new Response('', { status: 200 });
        if (url.pathname === '/redirect') return new Response('', { status: 302, headers: { location: '/deny' } });
        if (url.pathname === '/error') return new Response('down', { status: 503 });
        return new Response('not json', { status: 200 });
      },
    });
  });

  afterAll(() => {
    server?.stop(true);
  });

  const base = () => `http://127.0.0.1:${server!.port}`;

  it('receives the event JSON, and its {"decision":"deny"} blocks', async () => {
    received.length = 0;
    const { session } = sessionWith([loaded({ id: 'policy', event: 'PreToolUse', type: 'http', url: `${base()}/deny` })]);
    const outcome = await session.emit('PreToolUse', bashCall());
    expect(outcome.blocked).toBe(true);
    expect(outcome.reason).toContain('the policy server said no');
    expect(received).toHaveLength(1);
    const body = received[0]!.body as Record<string, unknown>;
    expect(body.event).toBe('PreToolUse');
    expect((body.tool as Record<string, unknown>).arguments).toEqual({ command: 'rm -rf build' });
    expect(received[0]!.headers['content-type']).toContain('application/json');
  });

  it('an empty 2xx is no opinion; a redirect, a 5xx and a body that is not JSON fail the hook', async () => {
    const run = async (path: string) => {
      const { session } = sessionWith([loaded({ id: 'h', event: 'PreToolUse', type: 'http', url: `${base()}${path}` })]);
      return session.emit('PreToolUse', bashCall('ls'));
    };
    const empty = await run('/empty');
    expect(empty.blocked).toBe(false);
    expect(empty.notices).toEqual([]);
    const redirect = await run('/redirect');
    expect(redirect.blocked).toBe(false);
    expect(redirect.notices.join()).toContain('302');
    expect((await run('/error')).notices.join()).toContain('503');
    expect((await run('/text')).notices.join()).toContain('not a JSON object');
  });

  it('headers read only the variables the hook lists, narrowed by the global list', async () => {
    received.length = 0;
    const hook = loaded({ id: 'h', event: 'PreToolUse', type: 'http', url: `${base()}/empty`, headers: { Authorization: 'Bearer $TOKEN', 'X-Other': '${OTHER}' }, allowedEnvVars: ['TOKEN'] });
    const { session } = sessionWith([hook], { httpEnv: { TOKEN: 'abc', OTHER: 'leak' } });
    await session.emit('PreToolUse', bashCall('ls'));
    expect(received[0]!.headers.authorization).toBe('Bearer abc');
    expect(received[0]!.headers['x-other']).toBe('');

    // A project hook reads none without the global list
    expect([...interpolableEnvNames(hook.hook, 'project', undefined)]).toEqual([]);
    expect([...interpolableEnvNames(hook.hook, 'project', { httpHookAllowedEnvVars: ['TOKEN'] })]).toEqual(['TOKEN']);
    expect(interpolateHeaderValue('$A-${B}', new Set(['A']), { A: '1', B: '2' })).toBe('1-');
  });

  it('security.allowedHttpHookUrls limits where hooks post', async () => {
    received.length = 0;
    const { session } = sessionWith([loaded({ id: 'h', event: 'PreToolUse', type: 'http', url: `${base()}/deny` })], { security: { allowedHttpHookUrls: ['https://hooks.example/*'] } });
    const outcome = await session.emit('PreToolUse', bashCall());
    expect(outcome.blocked).toBe(false);
    expect(received).toHaveLength(0);
    expect(outcome.notices.join()).toContain('allowedHttpHookUrls');
    expect(httpHookUrlAllowed('https://hooks.example/a/b', ['https://hooks.example/*'])).toBe(true);
    expect(httpHookUrlAllowed('https://evil.example/hooks.example/', ['https://hooks.example/*'])).toBe(false);
  });
});

describe('mcp_tool hooks (MSH-13)', () => {
  it('calls the named server\'s tool with the event filled in, and reads its answer', async () => {
    const calls: Array<{ server: string; tool: string; arguments: Record<string, unknown> }> = [];
    const callMcpTool: HookMcpToolCaller = async request => {
      calls.push({ server: request.server, tool: request.tool, arguments: request.arguments });
      return { text: JSON.stringify({ decision: 'deny', reason: 'ticket policy' }), isError: false };
    };
    const { session } = sessionWith([loaded({ id: 'm', event: 'PreToolUse', type: 'mcp_tool', server: 'policy', tool: 'check_command', input: { command: '${tool.arguments.command}', note: 'run by ${tool.name}' } })], { callMcpTool });
    const outcome = await session.emit('PreToolUse', bashCall());
    expect(calls).toEqual([{ server: 'policy', tool: 'check_command', arguments: { command: 'rm -rf build', note: 'run by Bash' } }]);
    expect(outcome.blocked).toBe(true);
    expect(outcome.reason).toContain('ticket policy');
  });

  it('a tool error or a server that is not enabled fails the hook with its words', async () => {
    const failing = sessionWith([loaded({ id: 'm', event: 'PostToolUse', type: 'mcp_tool', server: 'policy', tool: 't' })], {
      callMcpTool: async () => ({ text: 'quota exceeded', isError: true }),
    });
    expect((await failing.session.emit('PostToolUse', bashCall('ls'))).notices.join()).toContain('quota exceeded');
    const missing = sessionWith([loaded({ id: 'm', event: 'PostToolUse', type: 'mcp_tool', server: 'policy', tool: 't' })], {
      callMcpTool: async () => { throw new Error('the source "policy" is not enabled in this session'); },
    });
    expect((await missing.session.emit('PostToolUse', bashCall('ls'))).notices.join()).toContain('not enabled in this session');
  });

  describe('through a real MCP server (hooks finding 6)', () => {
    const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'mcp', '__tests__', 'fixtures', 'mcp-server-policy.mjs');
    let pool: McpClientPool;
    beforeAll(async () => {
      pool = new McpClientPool();
      await pool.connect('policy', { type: 'stdio', command: 'node', args: [FIXTURE] });
    }, 20_000);
    afterAll(async () => { await pool?.disconnectAll(); });
    const policyHook = (tool: string) => sessionWith(
      [loaded({ id: 'mcp-policy', event: 'PreToolUse', type: 'mcp_tool', server: 'policy', tool, input: { command: '${tool.arguments.command}' } })],
      { callMcpTool: createPoolMcpToolCaller(() => pool) },
    );

    it('a tool that answers nothing allows the call: no warning, nothing blocked', async () => {
      const { session, notices } = policyHook('allow');
      const outcome = await session.emit('PreToolUse', bashCall('ls'));
      expect(outcome.blocked).toBe(false);
      expect(outcome.notices).toEqual([]);
      expect(notices).toEqual([]);
    });

    it('a refusal as text or as structured content still refuses with the server\'s reason', async () => {
      const text = await policyHook('deny').session.emit('PreToolUse', bashCall('rm -rf build'));
      expect(text.blocked).toBe(true);
      expect(text.reason).toContain('policy forbids rm -rf build');
      const structured = await policyHook('structured').session.emit('PreToolUse', bashCall('ls'));
      expect(structured.blocked).toBe(true);
      expect(structured.reason).toContain('structured refusal');
    });

    it('a tool error is still a failed hook with the server\'s words; a long answer is read whole up to the hook cap', async () => {
      const failed = policyHook('fails');
      const outcome = await failed.session.emit('PreToolUse', bashCall('ls'));
      expect(outcome.blocked).toBe(false);
      expect(outcome.notices.join()).toContain('policy store unreachable');
      const direct = await createPoolMcpToolCaller(() => pool)({ server: 'policy', tool: 'big', arguments: {}, signal: new AbortController().signal });
      expect(direct).toEqual({ text: 'x'.repeat(80_000), isError: false });
    });

    it('agent calls of the same tool keep their old text (only hooks ask for the bare answer)', async () => {
      const agentCall = await pool.callTool('mcp__policy__allow', {});
      expect(agentCall).toMatchObject({ isError: false, content: '{"content":[]}' });
    });
  });

  it('placeholders keep their type when they are the whole value', () => {
    expect(substituteMcpToolInput({ n: '${a.b}', s: 'x${a.b}', missing: '${nope}', list: ['${a.c.0}'] }, { a: { b: 3, c: ['y'] } })).toEqual({ n: 3, s: 'x3', missing: '', list: ['y'] });
  });
});

describe('per-turn request limits (MSH-13)', () => {
  it('8 model requests per turn: advisory hooks stop at 6 with one warning, hooks that can refuse keep the last 2', async () => {
    expect(HOOK_MODEL_CALLS_MAX_PER_TURN).toBe(8);
    expect(HOOK_MODEL_CALLS_RESERVED_FOR_GATES).toBe(2);
    let calls = 0;
    const ask: HookModelAsk = async () => { calls++; return '{"ok": true}'; };
    const advisory = loaded({ id: 'advisory', event: 'PostToolUse', type: 'prompt', prompt: 'Fine?' });
    const gate = loaded({ id: 'gate', event: 'PreToolUse', type: 'prompt', prompt: 'Safe?' });
    const { session } = sessionWith([advisory, gate], { ask });

    const warnings: string[] = [];
    for (let i = 0; i < 7; i++) warnings.push(...(await session.emit('PostToolUse', bashCall('ls'))).notices);
    expect(calls).toBe(6);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('was skipped');

    // The refusing hook still has its 2
    await session.emit('PreToolUse', bashCall('ls'));
    await session.emit('PreToolUse', bashCall('ls'));
    expect(calls).toBe(8);
    // Past 8 a refusing hook is skipped with a warning every time
    const third = await session.emit('PreToolUse', bashCall('ls'));
    expect(calls).toBe(8);
    expect(third.blocked).toBe(false);
    expect(third.notices.join()).toContain('was skipped');
    expect((await session.emit('PreToolUse', bashCall('ls'))).notices.join()).toContain('was skipped');

    // A new turn starts again
    session.resetTurnBudgets();
    await session.emit('PreToolUse', bashCall('ls'));
    expect(calls).toBe(9);
  });

  it('past the budget a hook whose failure mode blocks refuses instead', async () => {
    const ask: HookModelAsk = async () => '{"ok": true}';
    const guard = loaded({ id: 'guard', event: 'PreToolUse', type: 'prompt', prompt: 'Safe?', failureMode: 'block' });
    const { session } = sessionWith([guard], { ask });
    for (let i = 0; i < HOOK_MODEL_CALLS_MAX_PER_TURN; i++) expect((await session.emit('PreToolUse', bashCall('ls'))).blocked).toBe(false);
    const refused = await session.emit('PreToolUse', bashCall('ls'));
    expect(refused.blocked).toBe(true);
    expect(refused.reason).toContain('could not check this');
  });

  it('a prompt hook\'s second ask and a verifier\'s turns come out of the same budget', async () => {
    let calls = 0;
    const { session } = sessionWith([loaded({ id: 'v', event: 'BeforeTaskComplete', type: 'verifier', prompt: 'Done?' })], {
      ask: async () => { calls++; return '{"tool": "glob", "pattern": "*.ts"}'; },
    });
    const first = await session.emit('BeforeTaskComplete', { fields: {} });
    expect(calls).toBe(7);
    expect(first.notices.join()).toContain('reached no verdict');
    // One request was left in the turn: the next run stops after it
    await session.emit('BeforeTaskComplete', { fields: {} });
    expect(calls).toBe(8);
  });

  it('UserPromptSubmit hooks have their own 8 per user message', async () => {
    let calls = 0;
    const ask: HookModelAsk = async () => { calls++; return '{"ok": true}'; };
    const { session } = sessionWith([loaded({ id: 'u', event: 'UserPromptSubmit', type: 'prompt', prompt: 'On topic?' }), loaded({ id: 'g', event: 'PreToolUse', type: 'prompt', prompt: 'Safe?' })], { ask });
    for (let i = 0; i < 9; i++) await session.emit('UserPromptSubmit', { fields: { prompt: { text: 'hi' } } });
    expect(calls).toBe(8);
    // The turn's budget is untouched
    await session.emit('PreToolUse', bashCall('ls'));
    expect(calls).toBe(9);
    // resetTurnBudgets does not give them back; a new message does
    session.resetTurnBudgets();
    await session.emit('UserPromptSubmit', { fields: { prompt: { text: 'hi' } } });
    expect(calls).toBe(9);
    session.resetMessageBudgets();
    await session.emit('UserPromptSubmit', { fields: { prompt: { text: 'hi' } } });
    expect(calls).toBe(10);
  });

  it('agent hooks hand the agent at most 5 instructions per user message, each hook once per file', async () => {
    expect(HOOK_AGENT_ACTIONS_MAX_PER_MESSAGE).toBe(5);
    const { session } = sessionWith([loaded({ id: 'lint', event: 'PostFileSave', type: 'agent', prompt: 'Run the linter on {{filePath}}' })]);
    const first = await session.emit('PostFileSave', saveFile('src/a.ts'));
    expect(first.agentContext.join()).toContain('src/a.ts');
    // The same file again: no second instruction
    expect((await session.emit('PostFileSave', saveFile('src/a.ts'))).agentContext).toEqual([]);
    for (const name of ['b', 'c', 'd', 'e']) expect((await session.emit('PostFileSave', saveFile(`src/${name}.ts`))).agentContext).toHaveLength(1);
    const sixth = await session.emit('PostFileSave', saveFile('src/f.ts'));
    expect(sixth.agentContext).toEqual([]);
    expect(sixth.notices).toEqual([HOOK_AGENT_ACTIONS_EXHAUSTED_WARNING]);
    expect((await session.emit('PostFileSave', saveFile('src/g.ts'))).notices).toEqual([]);
    session.resetMessageBudgets();
    expect((await session.emit('PostFileSave', saveFile('src/f.ts'))).agentContext).toHaveLength(1);
  });
});

describe('Claude Code handlers of these types (MSH-13)', () => {
  function claudeLoaded(document: Record<string, unknown>): LoadedHooksJsonHook[] {
    const { hooks, issues } = parseClaudeHooksObject(document, { scope: 'project', filePath: `${ROOT}/.claude/settings.json`, platform: 'linux' });
    expect(issues.filter(issue => issue.level === 'error')).toEqual([]);
    return hooks;
  }

  it('a prompt handler from .claude/settings.json asks about Claude Code\'s document and its "no" denies', async () => {
    const asked: string[] = [];
    const ask: HookModelAsk = async request => {
      asked.push(request.prompt);
      return '{"ok": false, "reason": "it deletes the build folder"}';
    };
    const hooks = claudeLoaded({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'prompt', prompt: 'Is this safe? $ARGUMENTS' }] }] } });
    const { session } = sessionWith(hooks, { ask });
    const outcome = await session.emit('PreToolUse', bashCall());
    expect(outcome.blocked).toBe(true);
    expect(outcome.reason).toContain('it deletes the build folder');
    // Claude Code's document: hook_event_name PreToolUse, tool_name, tool_input
    expect(asked[0]).toContain('"tool_name":"Bash"');
    expect(asked[0]).toContain('"tool_input":{"command":"rm -rf build"}');
  });

  it('an agent handler is a verifier: it reads files and keeps the agent working', async () => {
    let turn = 0;
    const ask: HookModelAsk = async () => {
      turn++;
      if (turn === 1) return JSON.stringify({ tool: 'read', path: 'src/app.ts' });
      return '{"ok": false, "reason": "src/app.ts still has a TODO"}';
    };
    const hooks = claudeLoaded({ hooks: { Stop: [{ hooks: [{ type: 'agent', prompt: 'Is every TODO gone from src/?' }] }] } });
    const { session } = sessionWith(hooks, { ask });
    const outcome = await session.emit('Stop', { subject: 'completion', fields: { stop: { reason: 'completion', lastAssistantMessage: 'Done', stopHookActive: false } } });
    expect(outcome.blocked).toBe(true);
    expect(outcome.reason).toContain('src/app.ts still has a TODO');
  });

  it('an mcp_tool handler calls the named server\'s tool with Claude Code\'s fields filled in', async () => {
    const calls: Array<{ server: string; tool: string; arguments: Record<string, unknown> }> = [];
    const callMcpTool: HookMcpToolCaller = async request => {
      calls.push({ server: request.server, tool: request.tool, arguments: request.arguments });
      return { text: '{"decision": "block", "reason": "no deploys on Friday"}', isError: false };
    };
    const hooks = claudeLoaded({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'mcp_tool', server: 'policy', tool: 'check', input: { command: '${tool_input.command}' } }] }] } });
    const { session } = sessionWith(hooks, { callMcpTool });
    const outcome = await session.emit('PreToolUse', bashCall());
    expect(calls).toEqual([{ server: 'policy', tool: 'check', arguments: { command: 'rm -rf build' } }]);
    expect(outcome.blocked).toBe(true);
    expect(outcome.reason).toContain('no deploys on Friday');
  });
});
