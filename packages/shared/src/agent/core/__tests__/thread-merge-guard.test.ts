/**
 * THR-16 (#157): a thread never merges a pull request on its own. The PreToolUse pipeline refuses
 * a thread session's `gh pr merge` unless the person clicked Merge it on that PR within the hour,
 * in every permission mode, and leaves other sessions alone.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { setThreadMergeGrant, setThreadReportCallbacks } from '../../session-scoped-tool-callback-registry.ts';
import { THREAD_MERGE_GRANT_MS } from '../../../threads/pr-watch.ts';

const THREAD = 'thread-merge-session';
const OTHER = 'plain-session';
let configDir: string;
let project: string;
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'merge-guard-config-'));
  project = mkdtempSync(join(tmpdir(), 'merge-guard-project-'));
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({ version: '2026-09-27', allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [] }));
  process.env.NEXGILE_CONFIG_DIR = configDir;
  permissionsConfigCache.clear();
  initializeModeState(THREAD, 'allow-all');
  initializeModeState(OTHER, 'allow-all');
  setThreadReportCallbacks(THREAD, { report: async () => ({ message: 'ok' }) } as never);
});

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(THREAD);
  cleanupModeState(OTHER);
  setThreadReportCallbacks(THREAD, undefined);
  setThreadMergeGrant(THREAD, undefined);
  rmSync(configDir, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

function ctx(sessionId: string, command: string): PreToolUseInput {
  return {
    toolName: 'Bash',
    input: { command },
    sessionId,
    permissionMode: 'allow-all',
    workspaceRootPath: configDir,
    workspaceId: 'ws',
    workingDirectory: project,
    activeSourceSlugs: [],
    allSourceSlugs: [],
    hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c, isDomainWhitelisted: () => false },
  };
}

describe('a thread never merges on its own', () => {
  it('refuses gh pr merge until the person clicks Merge it, then allows that PR for an hour', () => {
    const refused = runPreToolUseChecks(ctx(THREAD, 'gh pr merge 7 --squash'));
    expect(refused.type).toBe('block');
    expect(refused.type === 'block' && refused.reason).toContain('never merges a pull request on its own');

    setThreadMergeGrant(THREAD, { pr: 7, until: Date.now() + THREAD_MERGE_GRANT_MS });
    expect(runPreToolUseChecks(ctx(THREAD, 'gh pr merge 7 --squash')).type).not.toBe('block');
    expect(runPreToolUseChecks(ctx(THREAD, 'gh pr merge 8 --squash')).type).toBe('block');

    setThreadMergeGrant(THREAD, { pr: 7, until: Date.now() - 1 });
    expect(runPreToolUseChecks(ctx(THREAD, 'gh pr merge 7 --squash')).type).toBe('block');
  });

  it('refuses every other way at any time, by a program and by a tool of a source', () => {
    setThreadMergeGrant(THREAD, { pr: 7, repo: 'acme/shop', until: Date.now() + THREAD_MERGE_GRANT_MS });
    for (const command of ['glab mr merge 7', 'az repos pr update --id 7 --status completed', 'glab mr note 7 -m "/merge"', 'git push -o merge_request.auto_merge origin x', 'gh pr merge 7 -R acme/other']) {
      expect([command, runPreToolUseChecks(ctx(THREAD, command)).type]).toEqual([command, 'block']);
    }
    const ofSource = (sessionId: string, tool: string, input: Record<string, unknown>) => runPreToolUseChecks({ ...ctx(sessionId, ''), toolName: `mcp__github__${tool}`, input, activeSourceSlugs: ['github'], allSourceSlugs: ['github'] });
    const merged = ofSource(THREAD, 'merge_pull_request', { pullNumber: 7 });
    expect(merged.type === 'block' && merged.reason).toContain('never merges');
    expect(ofSource(THREAD, 'get_pull_request', { pullNumber: 7 }).type).not.toBe('block');
    expect(ofSource(OTHER, 'merge_pull_request', { pullNumber: 7 }).type).not.toBe('block');
  });

  it('leaves a session that is not a thread alone', () => {
    expect(runPreToolUseChecks(ctx(OTHER, 'gh pr merge 7 --squash')).type).not.toBe('block');
  });
});
