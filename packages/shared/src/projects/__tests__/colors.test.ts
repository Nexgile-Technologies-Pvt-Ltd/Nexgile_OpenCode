/**
 * PRJ-11: a project's colour. A new project starts with a bright colour no other project has (and
 * an icon of its own); projects made before that get theirs once; Project settings change or clear
 * them, and a cleared colour stays cleared.
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { assignMissingProjectLooksOnce, createProject, getWorkspaceProjectsPath, loadWorkspaceProjects, updateProject } from '../storage.ts';
import { NEW_PROJECT_COLORS, PROJECT_COLOR_PALETTE, newProjectColor } from '../colors.ts';

let tempDir: string;
let workspaceRoot: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'project-color-test-'));
  workspaceRoot = join(tempDir, 'workspace');
});

afterEach(() => {
  if (tempDir && existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true });
});

const colorsByName = () => Object.fromEntries(loadWorkspaceProjects(workspaceRoot).map(p => [p.config.name, p.config.color]));

describe('newProjectColor', () => {
  it('takes the first bright colour no other project has, never slate', () => {
    expect(newProjectColor([])).toBe(NEW_PROJECT_COLORS[0]!);
    expect(newProjectColor([NEW_PROJECT_COLORS[0]!.toUpperCase(), undefined])).toBe(NEW_PROJECT_COLORS[1]!);
    expect(NEW_PROJECT_COLORS).not.toContain('#64748b');
    expect(PROJECT_COLOR_PALETTE).toContain('#64748b');
  });

  it('repeats them in order once all are taken', () => {
    expect(newProjectColor([...NEW_PROJECT_COLORS])).toBe(NEW_PROJECT_COLORS[0]!);
    expect(newProjectColor([...NEW_PROJECT_COLORS, '#123456'])).toBe(NEW_PROJECT_COLORS[1]!);
  });
});

describe('a new project', () => {
  it('starts with a colour no other project has, saved with it', () => {
    for (const name of ['Alpha', 'Beta', 'Gamma']) createProject(workspaceRoot, { name });
    const colors = colorsByName();
    expect(new Set(Object.values(colors)).size).toBe(3);
    expect(Object.values(colors)).toEqual(expect.arrayContaining(NEW_PROJECT_COLORS.slice(0, 3)));
  });

  it('keeps a colour it was made with', () => {
    createProject(workspaceRoot, { name: 'Brand', color: '#123456' });
    expect(colorsByName()).toEqual({ Brand: '#123456' });
  });
});

describe('assignMissingProjectLooksOnce', () => {
  /** A project as saved before new projects got a colour (and, before PRJ-11, an icon). */
  function oldProject(name: string, createdAt: number, extra: Record<string, unknown> = {}): void {
    const dir = join(getWorkspaceProjectsPath(workspaceRoot), name.toLowerCase());
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ id: `proj_${name.toLowerCase()}`, slug: name.toLowerCase(), name, createdAt, updatedAt: createdAt, ...extra }));
  }

  it('gives older projects a colour (and a missing icon) each, oldest first, and keeps what they have', () => {
    oldProject('Test', 1);
    oldProject('Testing', 2, { icon: 'bug', color: NEW_PROJECT_COLORS[0] });
    oldProject('Shop', 3, { icon: 'cart' });
    expect(assignMissingProjectLooksOnce(workspaceRoot)).toBe(2);
    const configs = Object.fromEntries(loadWorkspaceProjects(workspaceRoot).map(p => [p.config.name, p.config]));
    expect(configs.Testing).toMatchObject({ icon: 'bug', color: NEW_PROJECT_COLORS[0] });
    expect(configs.Test!.color).toBe(NEW_PROJECT_COLORS[1]!);
    expect(configs.Test!.icon).toBeTruthy();
    expect(configs.Shop).toMatchObject({ icon: 'cart', color: NEW_PROJECT_COLORS[2] });
  });

  it('runs once: a colour cleared in Project settings afterwards stays cleared', () => {
    oldProject('Test', 1, { icon: 'folder' });
    expect(assignMissingProjectLooksOnce(workspaceRoot)).toBe(1);
    updateProject(workspaceRoot, 'test', { color: null } as never);
    expect(colorsByName().Test).toBeUndefined();
    expect(assignMissingProjectLooksOnce(workspaceRoot)).toBe(0);
    expect(colorsByName().Test).toBeUndefined();
  });

  it('does nothing in a workspace with no projects yet', () => {
    expect(assignMissingProjectLooksOnce(workspaceRoot)).toBe(0);
  });
});
