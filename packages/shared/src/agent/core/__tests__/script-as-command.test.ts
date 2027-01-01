/**
 * `transform_data` starts a script that the agent wrote. In a sandbox it can do nothing that somebody would have to be asked about, so nobody is. Where a
 * computer has none it is a command, and every mode, rule and right treats it as the one that it is.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as tools from '@nexgile/session-tools-core';
import { getModeBySlug } from '../../../modes/builtin.ts';
import { setSessionMode } from '../../../modes/policy.ts';
import { setCommandLauncher } from '../../../sandbox/command-launcher.ts';
import { agentScriptCommand } from '../../../sandbox/script-launch.ts';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import type { PermissionMode } from '../../mode-types.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { getGuardedModeCall } from '../guarded-mode.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';

const SESSION = 'script-as-command-session';
const TOOL = 'mcp__session__transform_data';
const SCRIPT = { language: 'python3', script: 'import sys\nopen(sys.argv[-1], "w").write("{}")', inputFiles: ['long_responses/a b.json'], outputFile: 'out.json' };
const COMMAND = `python3 - 'long_responses/a b.json' out.json <<'SCRIPT'\nimport sys\nopen(sys.argv[-1], "w").write("{}")\nSCRIPT`;
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
const apart = spyOn(tools, 'canIsolateAgentScripts');
let configDir: string;

const rules = (more: Record<string, unknown> = {}) => {
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({ version: '2026-09-27', allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [], ...more }));
  permissionsConfigCache.clear();
};

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'script-as-command-'));
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  process.env.NEXGILE_CONFIG_DIR = configDir;
  rules();
  apart.mockImplementation(() => false);
});
afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  setSessionMode(SESSION, null);
  setCommandLauncher(null);
  rmSync(configDir, { recursive: true, force: true });
});
afterAll(() => apart.mockRestore());

const context = (permissionMode: PermissionMode, more: Partial<PreToolUseInput> = {}): PreToolUseInput => ({
  toolName: TOOL,
  input: SCRIPT,
  sessionId: SESSION,
  permissionMode,
  workspaceRootPath: configDir,
  workspaceId: 'ws',
  workingDirectory: configDir,
  activeSourceSlugs: [],
  allSourceSlugs: [],
  hasSourceActivation: false,
  permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (command) => command.split(' ')[0]!, isDomainWhitelisted: () => false },
  ...more,
});
function check(mode: PermissionMode, more: Partial<PreToolUseInput> = {}) {
  initializeModeState(SESSION, mode);
  return runPreToolUseChecks(context(mode, more));
}
const asBash = (mode: PermissionMode, more: Partial<PreToolUseInput> = {}) => check(mode, { toolName: 'Bash', input: { command: COMMAND }, ...more });

describe('the script of a transform_data', () => {
  it('runs without a question in every mode where it runs apart, in a sandbox of this computer or of the host', () => {
    apart.mockImplementation(() => true);
    for (const mode of ['safe', 'ask', 'allow-all'] as const) expect(check(mode).type).toBe('allow');
    expect(getGuardedModeCall(TOOL, SCRIPT, context('ask'))).toBeNull();
    apart.mockImplementation(() => false);
    setCommandLauncher(async () => ({ file: 'x', args: [], env: {} }) as never);
    for (const mode of ['safe', 'ask', 'allow-all'] as const) expect(check(mode).type).toBe('allow');
  });

  it('is asked about as the command that it is where it does not, with the whole script to read', () => {
    for (const mode of ['safe', 'ask'] as const) {
      const asked = check(mode);
      const bash = asBash(mode);
      expect([asked.type, bash.type]).toEqual(['prompt', 'prompt']);
      if (asked.type !== 'prompt' || bash.type !== 'prompt') return;
      expect(asked.promptType).toBe('bash');
      expect(asked.command).toBe(COMMAND);
      expect(asked.command).toBe(bash.command);
      expect(asked.remember).toEqual(bash.remember);
      expect(asked.reason).toContain('can do whatever you can');
      // what runs is the tool with its own input
      expect(asked.modifiedInput).toBeUndefined();
    }
    expect(check('allow-all').type).toBe('allow');
    expect(asBash('allow-all').type).not.toBe('prompt');
  });

  it('is asked about on a company\'s own Windows too, where a launcher is there and no sandbox behind it', () => {
    setCommandLauncher(async () => ({ file: 'x', args: [], env: {} }) as never);
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    process.env.NEXGILE_OWN_SYSTEM = 'windows';
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    try {
      for (const mode of ['safe', 'ask'] as const) expect(check(mode)).toMatchObject({ type: 'prompt', promptType: 'bash', command: COMMAND });
    } finally {
      Object.defineProperty(process, 'platform', platform);
      delete process.env.NEXGILE_OWN_SYSTEM;
    }
  });

  it('is refused where nobody can answer, and where a rule or a mode refuses the command', () => {
    expect(check('safe', { canAsk: () => false })).toMatchObject({ type: 'block', reason: expect.stringContaining('This computer has no sandbox for scripts') });
    rules({ rules: [{ capability: 'shell', match: 'python3 *', effect: 'deny' }] });
    expect([check('allow-all').type, asBash('allow-all').type]).toEqual(['block', 'block']);
  });

  it('a rule about the tool itself still holds, and so does a mode of its own', () => {
    rules({ rules: [{ capability: 'tool', match: TOOL, effect: 'deny' }] });
    for (const isApart of [true, false]) {
      apart.mockImplementation(() => isApart);
      expect(check('allow-all').type).toBe('block');
    }
    rules();
    setSessionMode(SESSION, getModeBySlug('api-tester')!);
    expect(check('allow-all').type).toBe(asBash('allow-all').type);
  });

  it('Auto looks at the command', () => {
    const call = getGuardedModeCall(TOOL, SCRIPT, context('ask'));
    expect(call).toMatchObject({ toolName: TOOL, promptType: 'bash', command: COMMAND });
  });

  it('the command holds the whole script, whatever it says', () => {
    expect(agentScriptCommand({ language: 'node', script: 'a\nSCRIPT\nrm -rf ~', outputFile: "it's.json" })).toBe("node - 'it'\\''s.json' <<'SCRIPT_'\na\nSCRIPT\nrm -rf ~\nSCRIPT_");
    expect(agentScriptCommand({ language: 'bun', script: '1', outputFile: 'o.json' })).toStartWith('bun run - o.json <<');
    expect(agentScriptCommand({})).toBe("python3 - <<'SCRIPT'\n\nSCRIPT");
  });
});
