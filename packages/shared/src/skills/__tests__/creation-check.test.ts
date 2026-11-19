import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { setManagedSettingsProvider } from '../../managed-settings/runtime.ts';
import { checkSkillCreation } from '../creation-check.ts';
import { globalNexgileSkillsDir, invalidateSkillsCache } from '../storage.ts';
import { setSkillOverride } from '../override-store.ts';

let root: string;
let workspaceRoot: string;
let project: string;
const slug = 'creation-regression';
const content = `---\nname: ${slug}\ndescription: Use for creation tests.\n---\n\n1. Reply with a checklist.\n`;
const file = (dir: string) => join(dir, slug, 'SKILL.md');
function write(path: string) { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, content); }
function check(path = file(join(project, '.nexgile', 'skills')), saved = false, name = slug) {
  return checkSkillCreation({ workspaceRoot, workingDirectory: project, skillSlug: name, skillPath: path, saved });
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'skill-creation-'));
  workspaceRoot = join(root, 'workspace'); project = join(root, 'project');
  mkdirSync(workspaceRoot); mkdirSync(project);
  addTrustedFolder(project);
  setManagedSettingsProvider(() => ({}));
  invalidateSkillsCache();
});
afterEach(() => {
  removeTrustedFolder(project);
  setManagedSettingsProvider(() => ({}));
  rmSync(root, { recursive: true, force: true });
  invalidateSkillsCache();
});

describe('creation uses the actual loader and invocation rules', () => {
  it('accepts a draft, rejects missing saved files and accepts the saved skill', () => {
    expect(check()).toEqual([]);
    expect(check(undefined, true).join(' ')).toContain('not available');
    write(file(join(project, '.nexgile', 'skills')));
    expect(check(undefined, true)).toEqual([]);
  });
  it('rejects built-in and custom command collisions', () => {
    expect(check(join(project, '.nexgile/skills/review/SKILL.md'), false, 'review').join(' ')).toContain('built-in');
    mkdirSync(join(project, '.nexgile/commands'), { recursive: true });
    writeFileSync(join(project, '.nexgile/commands', `${slug}.md`), 'A custom command');
    expect(check().join(' ')).toContain('already runs a command');
  });
  it('refuses policy restrictions and untrusted projects', () => {
    setManagedSettingsProvider(() => ({ skillsPolicy: { policy: { allowProjectSkills: false } } }));
    expect(check().join(' ')).toContain('disabled');
    setManagedSettingsProvider(() => ({ skillsPolicy: { policy: { forbiddenSkills: [slug] } } }));
    expect(check().join(' ')).toContain('blocked');
    setManagedSettingsProvider(() => ({ skillsPolicy: { failedClosed: 'bad policy' } }));
    expect(check().join(' ')).toContain('could not be read');
    setManagedSettingsProvider(() => ({}));
    removeTrustedFolder(project);
    expect(check().join(' ')).toContain('Trust');
  });
  it('rejects a global target hidden by the project copy', () => {
    write(file(join(project, '.nexgile/skills')));
    expect(check(file(globalNexgileSkillsDir())).join(' ')).toContain('takes precedence');
    expect(check(file(globalNexgileSkillsDir()), true).join(' ')).toContain('takes precedence');
  });
  it('allows a new project skill to override a workspace skill', () => {
    write(file(join(workspaceRoot, 'skills')));
    expect(check()).toEqual([]);
  });
  it('does not change an existing disabled setting', () => {
    writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: 'creation-test', name: 'Creation', slug: 'creation-test' }));
    setSkillOverride('workspace', slug, 'off', workspaceRoot);
    expect(check().join(' ')).toContain('switched off');
  });
});
