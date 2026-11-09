import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadWorkspace, loadWorkspaceConfig } from '../storage.ts';

// Issue #14: Guarded became the default mode for new sessions in existing workspaces too.
const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function workspaceWith(defaults: Record<string, unknown>, extra: Record<string, unknown> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'ws-guarded-'));
  tempDirs.push(root);
  writeFileSync(join(root, 'config.json'), JSON.stringify({ id: 'ws_1', name: 'W', slug: 'w', defaults, createdAt: 1, updatedAt: 1, ...extra }));
  return root;
}

describe('Guarded default migration', () => {
  it('moves an Explore or Ask default to Guarded once and adds Guarded to the SHIFT+TAB cycle', () => {
    for (const mode of ['safe', 'ask', undefined]) {
      const root = workspaceWith({ permissionMode: mode, cyclablePermissionModes: ['safe', 'allow-all'] });
      loadWorkspace(root);
      const config = loadWorkspaceConfig(root)!;
      expect(config.defaults?.permissionMode).toBe('guarded');
      expect(config.defaults?.cyclablePermissionModes).toEqual(['safe', 'guarded', 'allow-all']);
      expect(config.permissionDefaultsVersion).toBe(1);
    }
  });

  it('keeps an Execute default', () => {
    const root = workspaceWith({ permissionMode: 'allow-all' });
    loadWorkspace(root);
    expect(loadWorkspaceConfig(root)!.defaults?.permissionMode).toBe('allow-all');
  });

  it('runs only once, so a mode chosen afterwards sticks', () => {
    const root = workspaceWith({ permissionMode: 'safe' }, { permissionDefaultsVersion: 1 });
    loadWorkspace(root);
    expect(loadWorkspaceConfig(root)!.defaults?.permissionMode).toBe('safe');
    expect(JSON.parse(readFileSync(join(root, 'config.json'), 'utf-8')).defaults.permissionMode).toBe('safe');
  });
});
