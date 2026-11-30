import { afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CONFIG_DIR } from '../../config/paths.ts';
import { createWorkspaceAtPath, loadWorkspace, resolveWorkspaceRoot } from '../storage.ts';
import { extractWorkspaceSlugFromPath, workspaceFolderName } from '../../utils/workspace-slug.ts';
import { extractWorkspaceSlug } from '../../utils/workspace.ts';
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources';

// A new workspace keeps all its data in `<folder>/.nexgile`, so the folder the user picked
// shows only `.nexgile`, as in Nexgile Code. Older workspaces keep their data in the folder.
const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempFolder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ws-nexgile-dir-'));
  tempDirs.push(dir);
  return dir;
}

beforeAll(() => {
  // createWorkspaceAtPath reads config-defaults.json, which the app copies in at startup
  mkdirSync(CONFIG_DIR, { recursive: true });
  const target = join(CONFIG_DIR, 'config-defaults.json');
  if (!existsSync(target)) {
    copyFileSync(join(AGENT_RESOURCES_ROOT, 'resources/config-defaults.json'), target);
  }
});

describe('resolveWorkspaceRoot', () => {
  it('puts a new workspace in <folder>/.nexgile', () => {
    const folder = join(tempFolder(), 'testing1');
    expect(resolveWorkspaceRoot(folder)).toBe(join(folder, '.nexgile'));
  });

  it('keeps a workspace of the older layout (config.json in the folder) where it is', () => {
    const folder = tempFolder();
    writeFileSync(join(folder, 'config.json'), '{}');
    expect(resolveWorkspaceRoot(folder)).toBe(folder);
  });

  it('takes a path that already is the .nexgile data folder as it is', () => {
    const root = join(tempFolder(), 'testing1', '.nexgile');
    expect(resolveWorkspaceRoot(root)).toBe(root);
  });

  it('finds a workspace of the new layout when its folder is opened again', () => {
    const folder = join(tempFolder(), 'testing1');
    createWorkspaceAtPath(resolveWorkspaceRoot(folder), 'Testing1');
    expect(resolveWorkspaceRoot(folder)).toBe(join(folder, '.nexgile'));
  });
});

describe('a new workspace folder', () => {
  it('holds only .nexgile, with the workspace data inside it', () => {
    const folder = join(tempFolder(), 'testing1');
    const root = resolveWorkspaceRoot(folder);
    createWorkspaceAtPath(root, 'Testing1');
    loadWorkspace(root);
    expect(readdirSync(folder)).toEqual(['.nexgile']);
    expect(readdirSync(root).sort()).toEqual(['config.json', 'labels', 'sessions', 'statuses']);
  });
});

describe('workspace ids from a .nexgile data folder', () => {
  it('use the folder above it, so two workspaces never share an id', () => {
    expect(workspaceFolderName('/Users/me/Desktop/testing1/.nexgile')).toBe('testing1');
    expect(workspaceFolderName('C:\\Users\\me\\Desktop\\testing2\\.nexgile')).toBe('testing2');
    expect(extractWorkspaceSlugFromPath('/Users/me/Desktop/testing1/.nexgile/', 'fallback')).toBe('testing1');
    expect(extractWorkspaceSlug('/no/such/place/testing3/.nexgile', 'fallback')).toBe('testing3');
  });

  it('are unchanged for workspaces of the older layout', () => {
    expect(workspaceFolderName('/Users/me/.nexgile/workspaces/my-workspace')).toBe('my-workspace');
    expect(extractWorkspaceSlugFromPath('', 'fallback')).toBe('fallback');
  });
});
