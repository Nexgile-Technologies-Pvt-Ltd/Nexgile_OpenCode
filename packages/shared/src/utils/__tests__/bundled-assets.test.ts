/**
 * FND-05 (#440): with the agent-resources package as the root, getBundledAssetsDir finds the agent files
 * inside packages/agent-resources/resources/, unchanged. The working directory is a temporary folder, so
 * the `<cwd>/resources` and `<cwd>/dist/resources` candidates cannot answer for the root.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGENT_RESOURCE_FOLDERS, AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources';
import { DEFAULT_NEW_SESSION_PERMISSION_MODE, DEFAULT_PERMISSION_MODES } from '../../agent/mode-types';
import { getBundledAssetsDir, setBundledAssetsRoot } from '../paths';

const RESOURCES = join(AGENT_RESOURCES_ROOT, 'resources');
const REPO_ROOT = join(AGENT_RESOURCES_ROOT, '..', '..');

let cwd: string;
let empty: string;

beforeEach(() => {
  cwd = process.cwd();
  empty = mkdtempSync(join(tmpdir(), 'bundled-assets-'));
  process.chdir(empty);
});

afterEach(() => {
  process.chdir(cwd);
  rmSync(empty, { recursive: true, force: true });
  setBundledAssetsRoot('');
});

describe('getBundledAssetsDir with AGENT_RESOURCES_ROOT as the root', () => {
  it.each(['docs', 'permissions', 'skills'])('finds %s inside packages/agent-resources/resources', (folder) => {
    setBundledAssetsRoot(AGENT_RESOURCES_ROOT);
    expect(getBundledAssetsDir(folder)).toBe(join(RESOURCES, folder));
  });

  it("finds '.' (the folder of config-defaults.json)", () => {
    setBundledAssetsRoot(AGENT_RESOURCES_ROOT);
    const dir = getBundledAssetsDir('.');
    expect(dir).toBe(join(RESOURCES, '.'));
    expect(Bun.file(join(dir!, 'config-defaults.json')).size).toBeGreaterThan(0);
  });

  it("gives a new workspace today's permission defaults", async () => {
    const { workspaceDefaults } = await Bun.file(join(RESOURCES, 'config-defaults.json')).json();
    expect(workspaceDefaults.permissionMode).toBe(DEFAULT_NEW_SESSION_PERMISSION_MODE);
    expect(workspaceDefaults.cyclablePermissionModes).toEqual(DEFAULT_PERMISSION_MODES);
  });

  it('finds every folder the package lists', () => {
    setBundledAssetsRoot(AGENT_RESOURCES_ROOT);
    for (const folder of AGENT_RESOURCE_FOLDERS) {
      expect(getBundledAssetsDir(folder), folder).toBe(join(RESOURCES, folder));
    }
  });

  it('finds nothing for a desktop packaging folder, which stays in apps/electron/resources', () => {
    setBundledAssetsRoot(AGENT_RESOURCES_ROOT);
    expect(getBundledAssetsDir('release-notes')).toBeUndefined();
    expect(getBundledAssetsDir('bin')).toBeUndefined();
  });

  it('a root still set to apps/electron (the old NEXGILE_BUNDLED_ASSETS_ROOT) finds no agent file', () => {
    setBundledAssetsRoot(join(REPO_ROOT, 'apps', 'electron'));
    expect(getBundledAssetsDir('docs')).toBeUndefined();
    expect(getBundledAssetsDir('skills')).toBeUndefined();
    expect(getBundledAssetsDir('release-notes')).toBe(join(REPO_ROOT, 'apps', 'electron', 'resources', 'release-notes'));
  });

  it('works with a trailing separator on the root', () => {
    setBundledAssetsRoot(`${AGENT_RESOURCES_ROOT}/`);
    expect(getBundledAssetsDir('docs')).toBe(join(RESOURCES, 'docs'));
  });

  it('without a root, finds nothing from an unrelated working directory', () => {
    setBundledAssetsRoot('');
    expect(getBundledAssetsDir('docs')).toBeUndefined();
  });
});
