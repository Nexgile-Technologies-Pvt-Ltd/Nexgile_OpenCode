/**
 * SPC-08: the Specs product's starter product and steering documents (`@nexgile/spec-model/project-docs`), read the
 * way the desktop reads a steering folder. SPC-13 exports each one to `<steering_root>/<name>.md`; here they are
 * written to a temporary folder and loaded with the desktop's own `loadSteeringDir`, and the limits the Specs product
 * shows must be the desktop's.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  MAX_PROJECT_DOC_BYTES,
  STARTER_PROJECT_DOCS,
  STEERING_FILE_MAX_CHARS as SPECS_FILE_MAX_CHARS,
  STEERING_TURN_MAX_CHARS as SPECS_TURN_MAX_CHARS,
} from '@nexgile/spec-model/project-docs';
import { FOUNDATION_STEERING_DOCS, renderProductDoc, renderStructureDoc, renderTechDoc, type ProjectAnalysis } from '../generate.ts';
import { STEERING_FILE_MAX_CHARS, STEERING_TURN_MAX_CHARS } from '../inclusion.ts';
import { loadSteeringDir, MAX_STEERING_FILE_BYTES, parseSteeringContent } from '../storage.ts';

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'spc08-steering-'));
  for (const doc of STARTER_PROJECT_DOCS) writeFileSync(join(dir, `${doc.name}.md`), doc.markdown);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('the starter documents on the desktop', () => {
  it('loads all seven from an exported folder with the inclusion of the table and no warning', () => {
    const files = loadSteeringDir(dir, 'workspace');
    expect(files.map((f) => [f.name, f.inclusion, f.frontMatterWarning ?? null])).toEqual([
      ['constraints', 'manual', null],
      ['measures', 'manual', null],
      ['problem', 'manual', null],
      ['product', 'always', null],
      ['structure', 'always', null],
      ['tech', 'always', null],
      ['users', 'manual', null],
    ]);
  });

  it('reads each text with the desktop parser exactly as the browser parser does', () => {
    for (const doc of STARTER_PROJECT_DOCS) {
      const parsed = parseSteeringContent(doc.markdown);
      expect(parsed.inclusion).toBe(doc.inclusion);
      expect(parsed.warning).toBeUndefined();
    }
  });

  it('names the three steering documents after the desktop foundation files', () => {
    expect(STARTER_PROJECT_DOCS.filter((d) => d.kind === 'steering').map((d) => d.name)).toEqual([...FOUNDATION_STEERING_DOCS]);
  });

  it('keeps the headings of the desktop drafts (the cloud has no file tree, so structure has no Tree section)', () => {
    const analysis: ProjectAnalysis = { name: 'demo', languages: [], frameworks: [], manifests: [], commands: [], topLevel: [], workspaces: [], tree: [] };
    const headings = (markdown: string) => [...markdown.matchAll(/^## (.+)$/gm)].map((m) => m[1] ?? '');
    const sections = (name: string) => [...STARTER_PROJECT_DOCS.find((d) => d.name === name)!.sections];
    expect(sections('product')).toEqual(headings(renderProductDoc(analysis)));
    expect(sections('tech')).toEqual(headings(renderTechDoc(analysis)));
    expect(sections('structure')).toEqual(headings(renderStructureDoc(analysis)).filter((h) => h !== 'Tree'));
  });
});

describe('limits shared with the desktop', () => {
  it('uses the desktop numbers for the file size and the characters that reach a turn', () => {
    expect(MAX_PROJECT_DOC_BYTES).toBe(MAX_STEERING_FILE_BYTES);
    expect(SPECS_FILE_MAX_CHARS).toBe(STEERING_FILE_MAX_CHARS);
    expect(SPECS_TURN_MAX_CHARS).toBe(STEERING_TURN_MAX_CHARS);
  });
});
