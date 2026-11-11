/**
 * Tests for project context URLs (issue #60, CW-58): URLs saved next to a
 * project's assets/ files and handed to every session bound to the project.
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  addProjectContextUrl,
  buildProjectPromptContext,
  createProject,
  getProjectPath,
  listProjectContextUrls,
  loadProject,
  normalizeProjectContextUrl,
  removeProjectContextUrl,
  updateProject,
  uploadProjectAsset,
} from '../storage.ts';
import { formatProjectContextForPrompt } from '../../prompts/system.ts';

let tempDir: string;
let workspaceRoot: string;
let slug: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'project-urls-test-'));
  workspaceRoot = join(tempDir, 'workspace');
  slug = createProject(workspaceRoot, { name: 'Docs Project' }).slug;
});

afterEach(() => {
  if (tempDir && existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true });
});

describe('normalizeProjectContextUrl', () => {
  it('keeps http and https URLs', () => {
    expect(normalizeProjectContextUrl('https://example.com/docs?a=1#intro')).toBe('https://example.com/docs?a=1#intro');
    expect(normalizeProjectContextUrl('  http://example.com  ')).toBe('http://example.com/');
  });

  it('adds https:// to a bare host or host:port', () => {
    expect(normalizeProjectContextUrl('docs.example.com/guide')).toBe('https://docs.example.com/guide');
    expect(normalizeProjectContextUrl('localhost:3000/api')).toBe('https://localhost:3000/api');
  });

  it('rejects other schemes, empty input, spaces and credentials', () => {
    expect(() => normalizeProjectContextUrl('')).toThrow('empty');
    expect(() => normalizeProjectContextUrl('file:///etc/passwd')).toThrow('Only http and https');
    expect(() => normalizeProjectContextUrl('javascript:alert(1)')).toThrow('Only http and https');
    expect(() => normalizeProjectContextUrl('not a url')).toThrow('Not a valid URL');
    expect(() => normalizeProjectContextUrl('https://user:secret@example.com/')).toThrow('username or password');
    expect(() => normalizeProjectContextUrl(`https://example.com/${'a'.repeat(3000)}`)).toThrow('longer than');
  });
});

describe('project context URLs', () => {
  it('stores URLs in config.json, in the order added, and survives a reload', () => {
    const first = addProjectContextUrl(workspaceRoot, slug, { url: 'https://example.com/a', title: 'Spec' });
    const second = addProjectContextUrl(workspaceRoot, slug, { url: 'example.com/b', note: 'pricing table' });

    expect(first.id).toMatch(/^url_/);
    expect(second.url).toBe('https://example.com/b');

    const raw = JSON.parse(readFileSync(join(getProjectPath(workspaceRoot, slug), 'config.json'), 'utf-8'));
    expect(raw.contextUrls.map((u: { url: string }) => u.url)).toEqual(['https://example.com/a', 'https://example.com/b']);

    const reloaded = loadProject(workspaceRoot, slug);
    expect(reloaded?.config.contextUrls?.length).toBe(2);
    expect(listProjectContextUrls(workspaceRoot, slug).map(u => u.title ?? u.note)).toEqual(['Spec', 'pricing table']);
  });

  it('does not duplicate a URL that is already saved; it updates the label instead', () => {
    const first = addProjectContextUrl(workspaceRoot, slug, { url: 'https://example.com/a' });
    const again = addProjectContextUrl(workspaceRoot, slug, { url: 'https://example.com/a', title: '  New\n title ' });
    expect(again.id).toBe(first.id);
    expect(again.title).toBe('New title');
    expect(listProjectContextUrls(workspaceRoot, slug)).toHaveLength(1);
  });

  it('removes a URL by id or by URL', () => {
    const a = addProjectContextUrl(workspaceRoot, slug, { url: 'https://example.com/a' });
    addProjectContextUrl(workspaceRoot, slug, { url: 'https://example.com/b' });
    expect(removeProjectContextUrl(workspaceRoot, slug, a.id)).toBe(true);
    expect(removeProjectContextUrl(workspaceRoot, slug, 'example.com/b')).toBe(true);
    expect(removeProjectContextUrl(workspaceRoot, slug, 'url_missing')).toBe(false);
    expect(listProjectContextUrls(workspaceRoot, slug)).toEqual([]);
  });

  it('keeps saved URLs when other project settings are updated', () => {
    addProjectContextUrl(workspaceRoot, slug, { url: 'https://example.com/a' });
    updateProject(workspaceRoot, slug, { description: 'changed' });
    expect(listProjectContextUrls(workspaceRoot, slug)).toHaveLength(1);
  });

  it('fails for a missing project and ignores malformed stored entries', () => {
    expect(() => addProjectContextUrl(workspaceRoot, 'missing', { url: 'https://example.com' })).toThrow('Project not found');
    expect(listProjectContextUrls(workspaceRoot, 'missing')).toEqual([]);

    const configPath = join(getProjectPath(workspaceRoot, slug), 'config.json');
    const raw = JSON.parse(readFileSync(configPath, 'utf-8'));
    raw.contextUrls = [null, { url: 42 }, { id: 'url_ok', url: 'https://ok.example/', addedAt: 1 }];
    writeFileSync(configPath, JSON.stringify(raw));
    expect(listProjectContextUrls(workspaceRoot, slug).map(u => u.id)).toEqual(['url_ok']);
  });
});

describe('buildProjectPromptContext', () => {
  it('hands saved URLs and assets to the session system prompt', () => {
    uploadProjectAsset(workspaceRoot, slug, { filename: 'brief.md', text: '# Brief' });
    addProjectContextUrl(workspaceRoot, slug, { url: 'https://docs.example.com/api', title: 'API docs' });

    const project = loadProject(workspaceRoot, slug)!;
    const ctx = buildProjectPromptContext(workspaceRoot, project);
    expect(ctx.assets.map(a => a.filename)).toEqual(['brief.md']);
    expect(ctx.urls).toEqual([{ url: 'https://docs.example.com/api', title: 'API docs' }]);

    const block = formatProjectContextForPrompt(ctx);
    expect(block).toContain('- API docs: https://docs.example.com/api');
  });

  it('leaves urls out when none are saved', () => {
    const ctx = buildProjectPromptContext(workspaceRoot, loadProject(workspaceRoot, slug)!);
    expect(ctx.urls).toBeUndefined();
  });
});
