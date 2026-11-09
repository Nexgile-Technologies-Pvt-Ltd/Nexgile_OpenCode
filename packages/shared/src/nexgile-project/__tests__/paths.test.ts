import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  getProjectHooksDir,
  getProjectIgnoreFile,
  getProjectSpecsDir,
  getProjectSteeringDir,
  getProjectAgentsDir,
  resolveNexgileProjectRoot,
} from '../paths.ts';

const dirs: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-project-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('resolveNexgileProjectRoot', () => {
  it('prefers an existing working directory', () => {
    const ws = tmp();
    const wd = tmp();
    expect(resolveNexgileProjectRoot({ workspaceRootPath: ws, workingDirectory: wd })).toBe(wd);
  });

  it('falls back to the workspace default working directory, then the workspace', () => {
    const ws = tmp();
    const def = tmp();
    expect(resolveNexgileProjectRoot({ workspaceRootPath: ws, workingDirectory: join(ws, 'missing') })).toBe(ws);
    writeFileSync(join(ws, 'config.json'), JSON.stringify({ id: 'w', name: 'W', slug: 'w', defaults: { workingDirectory: def }, createdAt: 1, updatedAt: 1 }));
    expect(resolveNexgileProjectRoot({ workspaceRootPath: ws })).toBe(def);
  });

  it('builds the .nexgile layout', () => {
    const root = tmp();
    mkdirSync(join(root, '.nexgile'));
    expect(getProjectSpecsDir(root)).toBe(join(root, '.nexgile', 'specs'));
    expect(getProjectSteeringDir(root)).toBe(join(root, '.nexgile', 'steering'));
    expect(getProjectHooksDir(root)).toBe(join(root, '.nexgile', 'hooks'));
    expect(getProjectAgentsDir(root)).toBe(join(root, '.nexgile', 'agents'));
    expect(getProjectIgnoreFile(root)).toBe(join(root, '.nexgileignore'));
  });
});
