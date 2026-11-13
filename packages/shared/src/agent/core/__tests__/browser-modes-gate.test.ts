/**
 * The browser per mode in the shared PreToolUse pipeline (Coding Agent browserCalls.ts and
 * auto-approval/browser.ts): mode refusals at every level, Ask-level prompts outside the
 * testing modes.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { setSessionMode } from '../../../modes/policy.ts';
import { getModeBySlug } from '../../../modes/builtin.ts';
import type { PermissionMode } from '../../mode-types.ts';
import { noteDelegatedModelTurn, setDelegatedTurnCap } from '../../session-scoped-tool-callback-registry.ts';

const SESSION = 'browser-modes-session';
let configDir: string;
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'browser-modes-config-'));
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

function check(level: PermissionMode, modeSlug: string, command: string | string[]) {
  initializeModeState(SESSION, level);
  setSessionMode(SESSION, getModeBySlug(modeSlug)!);
  const input: PreToolUseInput = {
    toolName: 'mcp__session__browser_tool',
    input: { command },
    sessionId: SESSION,
    permissionMode: level,
    workspaceRootPath: configDir,
    workspaceId: 'ws',
    workingDirectory: configDir,
    activeSourceSlugs: [],
    allSourceSlugs: [],
    hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c, isDomainWhitelisted: () => false },
  };
  return runPreToolUseChecks(input);
}

describe('browser per mode in PreToolUse', () => {
  it('refuses the mouse at a point and request mocking outside the testing modes, even in Execute', () => {
    const atPoint = check('allow-all', 'code', 'snapshot; click-at 350 200');
    expect(atPoint.type).toBe('block');
    expect(atPoint.type === 'block' && atPoint.reason).toContain('"click-at" (the mouse at a point of the page) is not allowed in Code mode');
    const mock = check('allow-all', 'debug', ['route', '*/api/*', '--status', '500']);
    expect(mock.type === 'block' && mock.reason).toContain('"route" (request mocking) is not allowed in Debug mode');
    expect(check('allow-all', 'tester', 'click-at 350 200; route */api/* --status 500').type).toBe('allow');
    expect(check('allow-all', 'code', 'navigate http://localhost:3000; click @e3').type).toBe('allow');
  });

  it('Ask: a step that acts asks outside the testing modes; reading runs; Tester runs unasked; evaluate asks', () => {
    const acts = check('ask', 'code', 'navigate http://localhost:3000');
    expect(acts.type).toBe('prompt');
    expect(acts.type === 'prompt' && acts.description).toBe('Browser: navigate http://localhost:3000');
    expect(check('ask', 'code', 'snapshot').type).toBe('allow');
    expect(check('ask', 'tester', 'navigate http://localhost:3000; click @e3').type).toBe('allow');
    const evaluate = check('ask', 'tester', ['evaluate', 'document.title']);
    expect(evaluate.type === 'prompt' && evaluate.description).toBe('Browser: run JavaScript in the page: evaluate document.title');
  });

  it('Execute never asks', () => {
    expect(check('allow-all', 'code', ['evaluate', 'document.title']).type).toBe('allow');
    expect(check('allow-all', 'code', 'navigate http://localhost:3000').type).toBe('allow');
  });
});

describe('a sub-task past its turn limit (maxTurns) in PreToolUse', () => {
  it('refuses every tool while it is being stopped, in Execute too', () => {
    setDelegatedTurnCap(SESSION, { maxTurns: 1, onReached: () => {} });
    try {
      noteDelegatedModelTurn(SESSION);
      expect(check('allow-all', 'code', 'snapshot').type).not.toBe('block');
      noteDelegatedModelTurn(SESSION);
      const refused = check('allow-all', 'code', 'snapshot');
      expect(refused).toMatchObject({ type: 'block', reason: expect.stringContaining('reached its turn limit (maxTurns) and is being stopped') });
    } finally {
      setDelegatedTurnCap(SESSION, undefined);
    }
  });
});
