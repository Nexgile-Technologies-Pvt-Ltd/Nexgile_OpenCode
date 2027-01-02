import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { PermissionMode } from '../../agent/mode-types.ts';
import { CHOSEN_CYCLE_VERSION, loadWorkspaceConfig } from '../storage.ts';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors in tests
    }
  }
});

describe('workspace storage: config normalization', () => {
  it('maps canonical defaults.permissionMode and cyclablePermissionModes on read', () => {
    const workspaceRoot = mkdtempSync(join(tmpdir(), 'ws-mode-map-'));
    tempDirs.push(workspaceRoot);

    const rawConfig = {
      id: 'ws_123',
      name: 'Test Workspace',
      slug: 'test-workspace',
      defaults: {
        permissionMode: 'explore',
        cyclablePermissionModes: ['explore', 'ask', 'execute'],
      },
      permissionDefaultsVersion: CHOSEN_CYCLE_VERSION,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify(rawConfig, null, 2), 'utf-8');

    const loaded = loadWorkspaceConfig(workspaceRoot);
    expect(loaded).not.toBeNull();
    expect(loaded?.defaults?.permissionMode).toBe('safe');
    expect(loaded?.defaults?.cyclablePermissionModes).toEqual(['safe', 'ask', 'allow-all']);
  });

  it('falls back to full cycle if persisted cyclablePermissionModes are invalid', () => {
    const workspaceRoot = mkdtempSync(join(tmpdir(), 'ws-mode-invalid-'));
    tempDirs.push(workspaceRoot);

    const rawConfig = {
      id: 'ws_456',
      name: 'Broken Modes',
      slug: 'broken-modes',
      defaults: {
        permissionMode: 'execute',
        cyclablePermissionModes: ['unknown'],
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify(rawConfig, null, 2), 'utf-8');

    const loaded = loadWorkspaceConfig(workspaceRoot);
    expect(loaded).not.toBeNull();
    expect(loaded?.defaults?.permissionMode).toBe('allow-all');
    // The default Shift+Tab cycle (Claude Code's order)
    expect(loaded?.defaults?.cyclablePermissionModes).toEqual(['ask', 'accept-edits', 'safe', 'guarded']);
  });

  it('reads the Shift+Tab list from before Edit automatically existed as the default, unless somebody chose it', () => {
    const workspaceRoot = mkdtempSync(join(tmpdir(), 'ws-mode-old-list-'));
    tempDirs.push(workspaceRoot);
    const cycleOf = (cyclablePermissionModes: PermissionMode[], permissionDefaultsVersion?: number) => {
      const config = { id: 'ws_457', name: 'Depot', slug: 'depot', defaults: { cyclablePermissionModes }, permissionDefaultsVersion, createdAt: 1, updatedAt: 1 };
      writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify(config), 'utf-8');
      return loadWorkspaceConfig(workspaceRoot)?.defaults?.cyclablePermissionModes;
    };

    // The second is from before Auto: whoever took the app over from then had Bypass permissions in the list and none of the two new modes
    for (const oldList of [['safe', 'ask', 'guarded', 'allow-all'], ['safe', 'ask', 'allow-all']] satisfies PermissionMode[][]) {
      expect(cycleOf(oldList)).toEqual(['ask', 'accept-edits', 'safe', 'guarded']);
      expect(cycleOf(oldList, 1)).toEqual(['ask', 'accept-edits', 'safe', 'guarded']);
      expect(cycleOf(oldList, CHOSEN_CYCLE_VERSION)).toEqual(oldList);
    }
    for (const chosen of [['ask', 'allow-all'], ['safe', 'ask', 'guarded'], ['ask', 'guarded', 'allow-all']] satisfies PermissionMode[][]) expect(cycleOf(chosen)).toEqual(chosen);
  });

  it('normalizes legacy defaults.thinkingLevel=think on read', () => {
    const workspaceRoot = mkdtempSync(join(tmpdir(), 'ws-thinking-legacy-'));
    tempDirs.push(workspaceRoot);

    const rawConfig = {
      id: 'ws_789',
      name: 'Legacy Thinking',
      slug: 'legacy-thinking',
      defaults: {
        thinkingLevel: 'think',
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify(rawConfig, null, 2), 'utf-8');

    const loaded = loadWorkspaceConfig(workspaceRoot);
    expect(loaded).not.toBeNull();
    expect(loaded?.defaults?.thinkingLevel).toBe('medium');
  });
});
