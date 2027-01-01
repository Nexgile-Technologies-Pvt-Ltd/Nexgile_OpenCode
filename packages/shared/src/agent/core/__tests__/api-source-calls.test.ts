import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { proxyToolName } from '../../../mcp/proxy-tool-name.ts';
import { apiCallOf, apiSourceOf, leadsElsewhere } from '../../../sources/api-call.ts';
import { createApiTool, executeApiRequest } from '../../../sources/api-tools.ts';
import type { ApiConfig } from '../../../sources/types.ts';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import type { PermissionMode, PermissionRule } from '../../mode-types.ts';
import { getSourcePermissionsPath, getWorkspacePermissionsPath, permissionsConfigCache } from '../../permissions-config.ts';
import { addTrustedFolder } from '../../../config/trusted-folders.ts';
import { applyGuardedModeCheck } from '../guarded-mode.ts';
import { compilePermissionRule, evaluatePermissionRules } from '../permission-rules.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';

/** An agent knows the one tool of an API source by the name the pool gives it. Every rule and every question has to mean that name. */
const SHOP: ApiConfig = { name: 'shop', baseUrl: 'https://shop.test/v1', auth: { type: 'none' } } as ApiConfig;
const TOOL = proxyToolName('shop', createApiTool(SHOP, '').name);
const SESSION = 'api-source-calls-test';
const before = process.env.NEXGILE_CONFIG_DIR;
let configDir: string;
let workspaceRootPath: string;
let project: string;
let remembered: Set<string>;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'api-calls-config-'));
  workspaceRootPath = join(configDir, 'workspaces', 'ws');
  project = mkdtempSync(join(tmpdir(), 'api-calls-project-'));
  remembered = new Set();
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  for (const slug of ['shop', 'bank']) mkdirSync(join(workspaceRootPath, 'sources', slug), { recursive: true });
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({ allowedBashPatterns: [], allowedMcpPatterns: ['get', 'list', 'query', 'search'], allowedApiEndpoints: [], allowedWritePaths: [] }));
  process.env.NEXGILE_CONFIG_DIR = configDir;
  addTrustedFolder(project);
  permissionsConfigCache.clear();
});
afterEach(() => {
  if (before === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = before;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  for (const folder of [configDir, project]) rmSync(folder, { recursive: true, force: true });
});

const inWorkspace = (config: Record<string, unknown>) => { writeFileSync(getWorkspacePermissionsPath(workspaceRootPath), JSON.stringify(config)); permissionsConfigCache.clear(); };
const inSource = (slug: string, config: Record<string, unknown>) => { writeFileSync(getSourcePermissionsPath(workspaceRootPath, slug), JSON.stringify(config)); permissionsConfigCache.clear(); };

async function decide(toolName: string, input: Record<string, unknown>, mode: PermissionMode) {
  initializeModeState(SESSION, mode);
  const call: PreToolUseInput = {
    toolName, input, sessionId: SESSION, permissionMode: mode, workspaceRootPath, workspaceId: 'ws', workingDirectory: project,
    activeSourceSlugs: ['shop', 'bank', 'crm'], allSourceSlugs: ['shop', 'bank', 'crm'], hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: key => remembered.has(key), getBaseCommand: c => c.split(' ')[0] ?? c, isDomainWhitelisted: () => false },
  };
  return applyGuardedModeCheck(runPreToolUseChecks(call), call, null);
}
const post = (path: string) => ({ method: 'POST', path });
const verdict = async (input: Record<string, unknown>, mode: PermissionMode, tool = TOOL) => (await decide(tool, input, mode)).type;

describe('the call of an API source, by the name an agent uses', () => {
  it('is known by its name, and a server\'s own tool is not one', () => {
    expect(TOOL).toBe('mcp__shop__api_shop');
    expect(apiSourceOf(TOOL)).toBe('shop');
    expect(apiSourceOf('api_shop')).toBe('shop');
    for (const name of ['mcp__crm__api_delete_user', 'mcp__crm__api_', 'mcp__api_x__get', 'mcp____api_', 'WebFetch', 'mcp__a__b__api_a']) expect({ name, source: apiSourceOf(name) }).toEqual({ name, source: null });
    expect(apiCallOf(TOOL, { method: 'post', path: 'refunds' })).toEqual({ source: 'shop', method: 'POST', path: '/refunds' });
    expect(apiCallOf(TOOL, null)).toEqual({ source: 'shop', method: '', path: '/' });
  });

  it('reads without a question and asks before anything else, in Plan and in Manual', async () => {
    for (const mode of ['safe', 'ask'] as const) {
      expect(await verdict({ method: 'GET', path: '/orders' }, mode)).toBe('allow');
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect({ method, mode, type: await verdict({ method, path: '/orders' }, mode) }).toEqual({ method, mode, type: 'prompt' });
      // Nobody knows that a call reads which does not say what it does
      expect(await verdict({ path: '/orders' }, mode)).toBe('prompt');
    }
  });

  it('a server\'s own tool that begins with api_ is judged by its name', async () => {
    for (const mode of ['safe', 'ask'] as const) {
      for (const [tool, type] of [['api_delete_user', 'prompt'], ['api_transfer', 'prompt'], ['api_get_user', 'allow'], ['API-get-page', 'allow'], ['API-post-page', 'prompt']] as const) {
        expect({ tool, mode, type: await verdict({ id: 1 }, mode, `mcp__crm__${tool}`) }).toEqual({ tool, mode, type });
        // and a method in its arguments does not make it a read
        if (type === 'prompt') expect(await verdict({ method: 'GET', id: 1 }, mode, `mcp__crm__${tool}`)).toBe('prompt');
      }
    }
  });

  it('says on the card what it does and where', async () => {
    const asked = await decide(TOOL, post('/refunds'), 'ask');
    expect(asked).toMatchObject({ type: 'prompt', promptType: 'api_mutation', description: 'API: shop POST /refunds', command: 'POST /refunds', allowRule: { capability: 'api', source: 'shop', match: 'POST /refunds', effect: 'allow' } });
  });

  it('a yes for the session is about this method and this path of this source', async () => {
    const asked = await decide(TOOL, post('/customers'), 'ask');
    if (asked.type !== 'prompt' || asked.remember?.kind !== 'command') throw new Error('nothing to remember');
    remembered.add(asked.remember.key);
    expect(await verdict(post('/customers'), 'ask')).toBe('allow');
    expect(await verdict(post('/refunds'), 'ask')).toBe('prompt');
    expect(await verdict({ method: 'DELETE', path: '/customers' }, 'ask')).toBe('prompt');
    expect(await verdict(post('/customers'), 'ask', proxyToolName('bank', 'api_bank'))).toBe('prompt');
  });
});

describe('rules for an API', () => {
  it('deny holds in every mode and in every spelling of the path', async () => {
    inWorkspace({ rules: [{ capability: 'api', source: 'shop', match: 'POST /refunds', effect: 'deny' }] });
    for (const mode of ['safe', 'ask', 'guarded', 'allow-all'] as const) expect({ mode, type: await verdict(post('/refunds'), mode) }).toEqual({ mode, type: 'block' });
    for (const path of ['refunds', '/refunds/', '/refunds?a=1', '/refunds#x', '//refunds', '/%72efunds', '/%2572efunds', '/Refunds', '/REFUNDS?x', '/refunds ']) {
      expect({ path, type: await verdict(post(path), 'allow-all') }).toEqual({ path, type: 'block' });
    }
    expect(await verdict(post('/refundsx'), 'allow-all')).toBe('allow');
    expect(await verdict({ method: 'GET', path: '/refunds' }, 'allow-all')).toBe('allow');
    expect(await verdict(post('/refunds'), 'allow-all', 'mcp__bank__api_bank')).toBe('allow');
  });

  it('ask holds in Bypass permissions, and an earlier yes does not count', async () => {
    inSource('shop', { rules: [{ capability: 'api', match: 'DELETE *', effect: 'ask' }] });
    expect(await verdict({ method: 'DELETE', path: '/customers/1' }, 'allow-all')).toBe('prompt');
    expect(await verdict({ method: 'DELETE', path: '/customers/1' }, 'allow-all', 'mcp__bank__api_bank')).toBe('allow');
  });

  it('allow is about the path as it is written, and not about another spelling', async () => {
    inWorkspace({ rules: [{ capability: 'api', source: 'shop', match: 'POST /search', effect: 'allow' }] });
    expect(await verdict(post('/search'), 'ask')).toBe('allow');
    expect(await verdict(post('/search'), 'safe')).toBe('allow');
    for (const path of ['/Search', '/search?all=1', '/search/']) expect({ path, type: await verdict(post(path), 'ask') }).toEqual({ path, type: 'prompt' });
  });

  it('a rule for the tool, as the connector tool that it is, holds as before', async () => {
    for (const rules of [[{ capability: 'mcp', source: 'shop', match: 'api_shop', effect: 'deny' }], [{ capability: 'mcp', match: 'mcp__shop__*', effect: 'deny' }], [{ capability: 'tool', match: 'api_shop', effect: 'deny' }], [{ capability: 'tool', match: 'mcp__shop__*', effect: 'deny' }]]) {
      inWorkspace({ rules });
      expect({ rules, type: await verdict({ method: 'GET', path: '/orders' }, 'allow-all') }).toEqual({ rules, type: 'block' });
      expect(await verdict({ method: 'GET', path: '/orders' }, 'allow-all', 'mcp__bank__api_bank')).toBe('allow');
    }
    inWorkspace({ blockedTools: ['api_shop'] });
    expect(await verdict({ method: 'GET', path: '/orders' }, 'allow-all')).toBe('block');
    inWorkspace({});
    for (const [slug, name] of [['shop', 'api_shop'], ['bank', 'api_close_account']] as const) {
      inSource(slug, { blockedTools: [name] });
      expect(await verdict({ method: 'GET', path: '/orders' }, 'allow-all', `mcp__${slug}__${name}`)).toBe('block');
    }
  });

  it('a preset asks before what cannot be undone and what reaches others', async () => {
    inWorkspace({ preset: 'balanced' });
    for (const input of [{ method: 'DELETE', path: '/customers/1' }, post('/orders/1/delete'), post('/orders/1/deleteAll'), post('/emails/send'), post('/chat.postMessage')]) {
      expect({ input, type: await verdict(input, 'allow-all') }).toEqual({ input, type: 'prompt' });
    }
    for (const input of [post('/customers'), { method: 'GET', path: '/emails/send' }]) expect({ input, type: await verdict(input, 'allow-all') }).toEqual({ input, type: 'allow' });
    // A name written in one word says the same as one with lines between
    expect(await verdict({}, 'allow-all', 'mcp__crm__deleteContact')).toBe('prompt');
  });

  it('"Always deny" saves the method and the path, whatever the query says', async () => {
    const asked = await decide(TOOL, post('/refunds?order=1'), 'ask');
    expect(asked).toMatchObject({ type: 'prompt' });
    const { suggestDenyRule } = await import('../permission-rules.ts');
    expect(suggestDenyRule(TOOL, post('/refunds?order=1'), { workingDirectory: project, workspaceRootPath })).toEqual({ capability: 'api', source: 'shop', match: 'POST /refunds', effect: 'deny' });
  });
});

describe('allowedApiEndpoints', () => {
  it('of a source are about that source only', async () => {
    inSource('shop', { allowedApiEndpoints: [{ method: 'POST', path: '^/search' }] });
    for (const mode of ['safe', 'ask'] as const) {
      expect(await verdict(post('/search'), mode)).toBe('allow');
      expect(await verdict(post('/search'), mode, 'mcp__bank__api_bank')).toBe('prompt');
    }
    inSource('shop', {});
    inWorkspace({ allowedApiEndpoints: [{ method: 'POST', path: '^/search' }] });
    expect(await verdict(post('/search'), 'ask', 'mcp__bank__api_bank')).toBe('allow');
  });

  it('do not reach another path through the one they name', async () => {
    inSource('shop', { allowedApiEndpoints: [{ method: 'POST', path: '^/search' }] });
    for (const path of ['/search/../refunds', '/search/%2e%2e/refunds', '/search/..%2Frefunds', '/search/..\\refunds', '/search/.\n./refunds', '/search/%252e%252e/refunds']) {
      expect({ path, type: await verdict(post(path), 'ask') }).toEqual({ path, type: 'prompt' });
    }
  });
});

describe('a path that would become another one', () => {
  it('is known', () => {
    for (const path of ['/a/../b', '..', '/a/..', '/./a', '/a/%2E%2e/b', '/a\\b', '/a\tb', '/a%2f..%2fb', '/a/%252e%252e']) expect({ path, elsewhere: leadsElsewhere(path) }).toEqual({ path, elsewhere: true });
    for (const path of ['/a/b', '/compare/main...fix', '/a/.hidden', '/a/b..c', '/files?path=../x', '/a?b=c\\d', '/100%', '/a%20b', '/@me/x', '/a:b', '']) expect({ path, elsewhere: leadsElsewhere(path) }).toEqual({ path, elsewhere: false });
  });

  it('is not sent, with the credential or without', async () => {
    const asked: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string) => { asked.push(url); return new Response('ok'); }) as unknown as typeof fetch;
    try {
      for (const send of [undefined, async () => { asked.push('as a person'); return new Response('ok'); }]) {
        await expect(executeApiRequest(SHOP, '', { path: '/search/../refunds', method: 'POST' }, { send })).rejects.toThrow('written as it is meant');
      }
      expect(asked).toEqual([]);
      await executeApiRequest(SHOP, '', { path: '/compare/main...fix', method: 'GET', params: { at: '../x' } });
      expect(asked).toEqual(['https://shop.test/v1/compare/main...fix?at=..%2Fx']);
    } finally {
      globalThis.fetch = real;
    }
  });
});

it('a rule names a tool as its server does, also one that the agents know by another name', () => {
  const at = (rule: PermissionRule, tool: string) => {
    const compiled = compilePermissionRule(rule, 'source', { scopeSource: 'desk' })!;
    return evaluatePermissionRules(tool, {}, [compiled], { workingDirectory: '/work' })?.effect;
  };
  expect(at({ capability: 'mcp', match: 'pat.batch_plan', effect: 'deny' }, 'mcp__desk__pat_batch_plan')).toBe('deny');
  expect(at({ capability: 'mcp', match: 'pat.*', effect: 'ask' }, 'mcp__desk__pat_batch_plan')).toBe('ask');
  expect(at({ capability: 'tool', match: 'mcp__desk__pat/drop now', effect: 'deny' }, 'mcp__desk__pat_drop_now')).toBe('deny');
  expect(at({ capability: 'mcp', match: 'pat.batch_plan', effect: 'deny' }, 'mcp__desk__patXbatch_plan')).toBeUndefined();
  expect(at({ capability: 'mcp', match: 'pat.batch_plan', effect: 'deny' }, 'mcp__other__pat_batch_plan')).toBeUndefined();
});
