/**
 * A `dev_server` start in the shared PreToolUse pipeline, which judges it as the Bash call it runs:
 * the modes' "one command per call" is about the shell tools, and every other mode rule still applies.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { runPreToolUseChecks } from '../pre-tool-use.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { setSessionMode } from '../../../modes/policy.ts';
import { getModeBySlug } from '../../../modes/builtin.ts';

const SESSION = 'dev-server-mode-session';
let configDir: string;
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'dev-server-mode-config-'));
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({ version: '2026-09-27', allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [] }));
  process.env.NEXGILE_CONFIG_DIR = configDir;
  permissionsConfigCache.clear();
});

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  setSessionMode(SESSION, null);
  rmSync(configDir, { recursive: true, force: true });
});

function check(modeSlug: string, toolName: string, input: Record<string, unknown>) {
  initializeModeState(SESSION, 'allow-all');
  setSessionMode(SESSION, getModeBySlug(modeSlug)!);
  return runPreToolUseChecks({
    toolName,
    input,
    sessionId: SESSION,
    permissionMode: 'allow-all',
    workspaceRootPath: configDir,
    workspaceId: 'ws',
    workingDirectory: configDir,
    activeSourceSlugs: [],
    allSourceSlugs: [],
    hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c, isDomainWhitelisted: () => false },
  });
}

// API Tester's server start with its data file set first was refused "runs 4" and told to run each
// command in its own call, which cannot set a variable for a server
describe('a dev_server start in a mode that runs one command per call', () => {
  const line = "$env:DATA_FILE='C:\\tmp\\tasks.json'; $env:PORT=3001; node src/server.js";

  it('may set variables first; the shell tools still run one command per call', () => {
    expect(check('api-tester', 'mcp__session__dev_server', { action: 'start', command: line }).type).toBe('allow');
    const shell = check('api-tester', 'Bash', { command: line });
    expect(shell.type === 'block' && shell.reason).toContain('API Tester mode runs one command per call');
  });

  it("is still held to the mode's other rules", () => {
    const push = check('shipper', 'mcp__session__dev_server', { action: 'start', command: 'git push origin main' });
    expect(push.type === 'block' && push.reason).toContain('Shipper mode never pushes to main');
  });
});
