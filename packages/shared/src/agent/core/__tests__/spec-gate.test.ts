/**
 * Spec approval gates in the shared PreToolUse pipeline (E5-2): both agent
 * backends block a write to a spec document past an unapproved phase.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { approvePhase, createWorkflowState } from '@nexgile/spec-model/flows';
import { writeWorkflowState } from '../../../specs/workflow-store.ts';

const SESSION = 'spec-gate-session';
let configDir: string;
let project: string;
let specDir: string;
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'spec-gate-config-'));
  project = mkdtempSync(join(tmpdir(), 'spec-gate-project-'));
  specDir = join(project, '.nexgile', 'specs', 'checkout');
  mkdirSync(specDir, { recursive: true });
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({ version: '2026-09-27', allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [] }));
  process.env.NEXGILE_CONFIG_DIR = configDir;
  permissionsConfigCache.clear();
  initializeModeState(SESSION, 'allow-all');
});

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  rmSync(configDir, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

function ctx(toolName: string, input: Record<string, unknown>): PreToolUseInput {
  return {
    toolName,
    input,
    sessionId: SESSION,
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

describe('spec approval gates in PreToolUse', () => {
  it('blocks design.md until requirements.md is approved, even in Execute mode', () => {
    writeWorkflowState(specDir, createWorkflowState('requirements-first'));
    expect(runPreToolUseChecks(ctx('Write', { file_path: '.nexgile/specs/checkout/requirements.md', content: 'x' })).type).not.toBe('block');
    const blocked = runPreToolUseChecks(ctx('Write', { file_path: '.nexgile/specs/checkout/design.md', content: 'x' }));
    expect(blocked.type).toBe('block');
    expect(blocked.type === 'block' && blocked.reason).toContain('waiting for the user to approve requirements.md');

    writeWorkflowState(specDir, approvePhase(createWorkflowState('requirements-first'), 'requirements'));
    expect(runPreToolUseChecks(ctx('Write', { file_path: join(specDir, 'design.md'), content: 'x' })).type).not.toBe('block');
    expect(runPreToolUseChecks(ctx('Edit', { file_path: join(specDir, 'tasks.md'), old_string: 'a', new_string: 'b' })).type).toBe('block');
  });
});
