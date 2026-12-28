/** LIV-3: a helper of a Specs answer through the shared pipeline: it only reads, whatever permission mode its session has. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getSessionToolDefs } from '@nexgile/session-tools-core';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { getSessionAsHelper, getSessionHelpers, setSessionHelpers, setSessionIsHelper } from '../../session-scoped-tool-callback-registry.ts';
import { CLAUDE_TOOLS_NOT_FOR_HELPERS, helperToolRefusal, PI_TOOLS_NOT_FOR_HELPERS } from '../helper-tools.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';

const SESSION = 'helper-tools-test';
const SOURCE = 'specs-help-0000000000ab';
let top: string;
let cwd: string;
let workspace: string;

beforeAll(() => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-helper-')));
  cwd = join(top, 'checkouts');
  workspace = join(top, 'workspace');
  mkdirSync(join(cwd, 'src'), { recursive: true });
  mkdirSync(join(workspace, 'sessions', SESSION), { recursive: true });
  writeFileSync(join(cwd, 'src', 'a.ts'), 'export {}\n');
});
afterEach(() => { setSessionIsHelper(SESSION, null); setSessionHelpers(SESSION, null); });
afterAll(() => {
  rmSync(top, { recursive: true, force: true });
  permissionsConfigCache.clear();
});

/** What the pipeline says of a call in the session, in the mode that allows the most. */
const check = (toolName: string, input: Record<string, unknown> = {}, permissionMode: PreToolUseInput['permissionMode'] = 'allow-all') =>
  runPreToolUseChecks({ toolName, input, sessionId: SESSION, permissionMode, workspaceRootPath: workspace, workspaceId: 'w', workingDirectory: cwd, activeSourceSlugs: [SOURCE], allSourceSlugs: [SOURCE], hasSourceActivation: false, permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c, isDomainWhitelisted: () => false } } as unknown as PreToolUseInput);

describe('a helper in the shared pipeline', () => {
  it('is refused what writes, runs, starts or reaches out, also where the mode would allow it', () => {
    setSessionIsHelper(SESSION, { source: SOURCE });
    const calls: Array<[string, Record<string, unknown>]> = [
      ['Write', { file_path: join(cwd, 'src', 'b.ts'), content: 'x' }],
      ['Bash', { command: 'ls' }],
      ['Task', { prompt: 'do it for me' }],
      ['WebFetch', { url: 'https://example.test' }],
      ['mcp__session__ask_helpers', { tasks: [] }],
      ['mcp__session__call_llm', { prompt: 'x' }],
      [`mcp__${SOURCE}__suggest_spec_change`, { document: 'd' }],
      [`mcp__${SOURCE}__ask_questions`, { questions: [] }],
      ['mcp__other__read_spec_document', { document: 'd' }],
    ];
    for (const [tool, input] of calls) {
      const said = check(tool, input) as { type: string; reason?: string };
      expect(`${tool}: ${said.type}`).toBe(`${tool}: block`);
      expect(said.reason).toContain('is not available to a helper: it only reads.');
    }
  });

  it('reads files, searches, and calls the tools that read of its source', () => {
    setSessionIsHelper(SESSION, { source: SOURCE });
    for (const [tool, input] of [['Read', { file_path: join(cwd, 'src', 'a.ts') }], ['Grep', { pattern: 'x', path: cwd }], [`mcp__${SOURCE}__read_spec_document`, { document: 'd' }]] as Array<[string, Record<string, unknown>]>) {
      expect(`${tool}: ${check(tool, input).type}`).not.toContain('block');
    }
  });

  it('lets every other session alone', () => {
    expect(getSessionAsHelper(SESSION)).toBeUndefined();
    expect(getSessionAsHelper(undefined)).toBeUndefined();
    expect(check('Bash', { command: 'ls' }).type).not.toBe('block');
  });

  it('is not offered what it would be refused', () => {
    for (const name of CLAUDE_TOOLS_NOT_FOR_HELPERS) expect(helperToolRefusal(name, { source: SOURCE })).not.toBeNull();
    expect(PI_TOOLS_NOT_FOR_HELPERS).toEqual(['write', 'edit', 'bash', 'web_search', 'web_fetch']);
    const offered = getSessionToolDefs({ includeCodeGraph: true, includeCodeHistory: true, includeLargeFiles: true, includeHelpers: true, forSpecsAgent: true, forSpecsHelper: true, platform: 'linux' }).map((d) => d.name).sort();
    expect(offered).toEqual(['code_history', 'nxgraph_callees', 'nxgraph_callers', 'nxgraph_explore', 'nxgraph_impact']);
    for (const name of offered) expect(helperToolRefusal(`mcp__session__${name}`, { source: SOURCE })).toBeNull();
  });
});

describe('the agent whose answer has helpers', () => {
  const names = (o: Record<string, unknown>) => getSessionToolDefs({ forSpecsAgent: true, platform: 'linux', ...o }).map((d) => d.name);

  it('is offered ask_helpers only while it has them', () => {
    expect(names({ includeHelpers: true })).toContain('ask_helpers');
    expect(names({})).not.toContain('ask_helpers');
    // and no other chat of the app ever
    expect(getSessionToolDefs({ platform: 'linux' }).map((d) => d.name)).not.toContain('ask_helpers');
    setSessionHelpers(SESSION, async () => ({ ok: true, text: '' }));
    expect(getSessionHelpers(SESSION)).toBeDefined();
    setSessionHelpers(SESSION, null);
    expect(getSessionHelpers(SESSION)).toBeUndefined();
  });
});
