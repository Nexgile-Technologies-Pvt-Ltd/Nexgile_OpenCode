/**
 * PRJ-11: a project's icon. Settings saves one of the known ids; null clears the icon
 * (and the colour), and an unknown id is refused so every screen can draw it.
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createProject, getProjectPath, loadProject, updateProject } from '../storage.ts';
import { PROJECT_ICON_IDS, isProjectIconId, newProjectIcon } from '../icons.ts';

let tempDir: string;
let workspaceRoot: string;
let slug: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'project-icon-test-'));
  workspaceRoot = join(tempDir, 'workspace');
  slug = createProject(workspaceRoot, { name: 'Shop' }).slug;
});

afterEach(() => {
  if (tempDir && existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true });
});

function savedConfig(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(getProjectPath(workspaceRoot, slug), 'config.json'), 'utf-8'));
}

describe('project icons', () => {
  it('offers about 40 distinct icons', () => {
    expect(PROJECT_ICON_IDS.length).toBe(40);
    expect(new Set(PROJECT_ICON_IDS).size).toBe(PROJECT_ICON_IDS.length);
    expect(isProjectIconId('rocket')).toBe(true);
    expect(isProjectIconId('nope')).toBe(false);
    expect(isProjectIconId('toString')).toBe(false);
  });

  it('saves an icon with a colour, and null clears both', () => {
    updateProject(workspaceRoot, slug, { icon: 'rocket', color: '#e11d48' });
    expect(loadProject(workspaceRoot, slug)?.config.icon).toBe('rocket');
    expect(savedConfig()).toMatchObject({ icon: 'rocket', color: '#e11d48' });

    // A save that leaves them out keeps them
    updateProject(workspaceRoot, slug, { description: 'Store front' });
    expect(savedConfig()).toMatchObject({ icon: 'rocket', color: '#e11d48' });

    updateProject(workspaceRoot, slug, { icon: null, color: null });
    const saved = savedConfig();
    expect('icon' in saved).toBe(false);
    expect('color' in saved).toBe(false);
  });

  it('gives each new project an icon of its own: one its name suggests, else the next free one', () => {
    // "Shop" (made in beforeEach) gets the cart its name suggests
    expect(savedConfig().icon).toBe('cart');
    const icons = [
      createProject(workspaceRoot, { name: 'Shop admin' }), // the cart is taken: the first free one
      createProject(workspaceRoot, { name: 'Notes' }),
      createProject(workspaceRoot, { name: 'Marketing site' }), // suggests the megaphone and the globe
      createProject(workspaceRoot, { name: 'Payments API' }),
    ].map(config => loadProject(workspaceRoot, config.slug)?.config.icon);
    expect(icons).toEqual(['rocket', 'code', 'globe', 'server']);
    expect(new Set(icons).size).toBe(icons.length);
  });

  it('skips icons other projects show, including ones chosen in Settings', () => {
    updateProject(workspaceRoot, slug, { icon: 'rocket' });
    expect(newProjectIcon('Shop', ['rocket'])).toBe('cart');
    expect(newProjectIcon('Notes', ['rocket', undefined])).toBe('code');
    expect(newProjectIcon('Notes', ['rocket', 'code', 'globe'])).toBe('database');
  });

  it('repeats icons only once every one is taken', () => {
    expect(newProjectIcon('Shop', PROJECT_ICON_IDS)).toBe('cart');
    const notes = newProjectIcon('Notes', PROJECT_ICON_IDS);
    expect(isProjectIconId(notes)).toBe(true);
  });

  it('clears a description, goal and folder sent as null (Settings → General emptied, over JSON)', () => {
    updateProject(workspaceRoot, slug, { description: 'Store front', goal: 'Ship by June', workingDirectory: join(tempDir, 'shop') });
    expect(savedConfig()).toMatchObject({ description: 'Store front', goal: 'Ship by June' });
    expect(savedConfig().workingDirectory).toBeTruthy();
    // What the settings page sends, as the app's main side receives it
    const patch = JSON.parse(JSON.stringify({ name: 'Shop', description: null, goal: null, workingDirectory: null, icon: 'cart' }));
    updateProject(workspaceRoot, slug, patch);
    const saved = savedConfig();
    expect('description' in saved).toBe(false);
    expect('goal' in saved).toBe(false);
    expect('workingDirectory' in saved).toBe(false);
    expect(saved).toMatchObject({ name: 'Shop', icon: 'cart' });
  });

  it('refuses an unknown icon and keeps the saved one', () => {
    updateProject(workspaceRoot, slug, { icon: 'star' });
    expect(() => updateProject(workspaceRoot, slug, { icon: 'unicorn' })).toThrow('Unknown project icon');
    expect(savedConfig().icon).toBe('star');
  });
});
