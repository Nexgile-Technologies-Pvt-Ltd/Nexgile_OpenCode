/**
 * ART-36 (#269): the agent's export_artifact is approved as a file write. Ask mode asks (a
 * folder export like a Write into that folder, a Library copy once per session), a folder the
 * person allowed or allowedWritePaths is not asked again, Explore refuses it, and a folder
 * outside the connected folders counts as a write there in every mode.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { shouldAllowToolInMode } from '../../mode-manager.ts';
import { permissionsConfigCache, type PermissionsContext } from '../../permissions-config.ts';
import { getFolderScopeViolation } from '../folder-scope.ts';
import { getFileWriteRememberKey } from '../permission-remember.ts';
import { shouldPromptInAskMode, type PermissionManagerLike } from '../pre-tool-use.ts';

const TOOL = 'mcp__session__export_artifact';
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
let configDir: string;
let workspaceRootPath: string;
let exportsFolder: string;

function writePermissions(allowedWritePaths: string[]) {
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({
    version: '2026-11-02',
    allowedBashPatterns: [],
    allowedMcpPatterns: [],
    allowedApiEndpoints: [],
    allowedWritePaths,
  }));
  permissionsConfigCache.clear();
}

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'export-perm-config-'));
  workspaceRootPath = mkdtempSync(join(tmpdir(), 'export-perm-ws-'));
  exportsFolder = mkdtempSync(join(tmpdir(), 'export-perm-out-'));
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  process.env.NEXGILE_CONFIG_DIR = configDir;
  writePermissions([]);
});

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  for (const dir of [configDir, workspaceRootPath, exportsFolder]) rmSync(dir, { recursive: true, force: true });
});

const context = (): PermissionsContext => ({ workspaceRootPath, activeSourceSlugs: [] });
const manager = (allowed: string[] = []): PermissionManagerLike => ({
  isCommandWhitelisted: (key: string) => allowed.includes(key),
  getBaseCommand: (command: string) => command.split(' ')[0] ?? command,
  isDomainWhitelisted: () => false,
}) as never;

describe('export_artifact approval', () => {
  it('asks in Ask mode for a folder export, as a file write keyed by that folder', () => {
    const input = { id: 'q3-review', format: 'pdf', destination: 'folder', path: exportsFolder };
    const prompt = shouldPromptInAskMode(TOOL, input, manager(), context());
    expect(prompt).toMatchObject({
      promptType: 'file_write',
      description: `Export artifact q3-review as pdf into ${exportsFolder}`,
      command: exportsFolder,
      remember: { kind: 'command', key: getFileWriteRememberKey(join(exportsFolder, 'export')) },
    });
    // The same key a Write into that folder remembers
    expect(getFileWriteRememberKey(join(exportsFolder, 'export'))).toBe(getFileWriteRememberKey(join(exportsFolder, 'notes.md')));
  });

  it('does not ask again for a folder the person allowed, or one allowedWritePaths names', () => {
    const input = { id: 'q3-review', format: 'pdf', destination: 'folder', path: exportsFolder };
    expect(shouldPromptInAskMode(TOOL, input, manager([getFileWriteRememberKey(join(exportsFolder, 'x'))]), context())).toBeNull();
    writePermissions([`${exportsFolder}/**`]);
    expect(shouldPromptInAskMode(TOOL, input, manager(), context())).toBeNull();
  });

  it('asks once per session for a Library copy', () => {
    const input = { id: 'q3-review', format: 'docx', destination: 'library' };
    expect(shouldPromptInAskMode(TOOL, input, manager(), context())).toMatchObject({
      promptType: 'mcp_mutation',
      description: "Export artifact q3-review as docx to the project's Library",
      remember: { kind: 'command', key: TOOL },
    });
    expect(shouldPromptInAskMode(TOOL, input, manager([TOOL]), context())).toBeNull();
  });

  it('is refused in Explore', () => {
    const result = shouldAllowToolInMode(TOOL, { id: 'q3-review', format: 'md', destination: 'library' }, 'safe', { permissionsContext: context() });
    expect(result.allowed).toBe(false);
  });

  it('counts a folder outside the connected folders as a write there; a Library copy stays inside', () => {
    const scope = { workingDirectory: workspaceRootPath, workspaceRootPath };
    // Temp folders are always in scope, so the outside folder is one under home (never created)
    const desktop = join(homedir(), 'export-perm-test-desktop');
    expect(getFolderScopeViolation(TOOL, { destination: 'folder', path: desktop }, scope)).toMatchObject({ access: 'write', folder: desktop, paths: [desktop] });
    expect(getFolderScopeViolation(TOOL, { destination: 'folder', path: join(workspaceRootPath, 'out') }, scope)).toBeNull();
    expect(getFolderScopeViolation(TOOL, { destination: 'library' }, scope)).toBeNull();
  });
});
