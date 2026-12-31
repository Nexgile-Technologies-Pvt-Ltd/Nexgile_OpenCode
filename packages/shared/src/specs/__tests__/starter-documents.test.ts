/**
 * FND-06: the starter documents moved to `@nexgile/spec-model` as `buildStarterDocument`, which
 * `createSpec` now calls. For each document kind of each spec type, flow and design level,
 * `createSpec` writes exactly the text `buildStarterDocument` returns. (In `packages/shared`,
 * because it calls `createSpec`; no `spec-model` test imports `@nexgile/shared`.)
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  DESIGN_LEVEL_LABELS,
  SPEC_DOC_FILE_NAMES,
  SPEC_DOC_KINDS_BY_TYPE,
  SPEC_FLOWS,
  type DesignLevel,
  type SpecFlow,
  type SpecType,
} from '@nexgile/spec-model';
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents';
import { createSpec } from '../storage.ts';
import { readWorkflowState } from '../workflow-store.ts';
import * as sharedSpecs from '../index.ts';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'starter-documents-'));
  roots.push(root);
  return root;
}

const DESIGN_LEVELS: Array<DesignLevel | undefined> = [undefined, ...(Object.keys(DESIGN_LEVEL_LABELS) as DesignLevel[])];
const DESCRIPTIONS: Array<string | undefined> = [undefined, '', '   ', 'A dark theme for the editor.', 'Prüfung «quotes» 🚀 and عربى text\nwith a second line'];
const TITLES = ['Dark mode', 'Ünïcödé spec 🚀', 'نموذج المواصفات spec 2', 'A very long title '.repeat(10).trim()];

function flowsFor(type: SpecType): Array<SpecFlow | undefined> {
  return type === 'bugfix' ? [undefined, 'bugfix'] : [undefined, ...SPEC_FLOWS.filter(flow => flow !== 'bugfix')];
}

describe('buildStarterDocument and createSpec', () => {
  it('createSpec writes exactly buildStarterDocument for every kind, type, flow and design level', () => {
    let checked = 0;
    for (const type of ['feature', 'bugfix'] as const) {
      for (const flow of flowsFor(type)) {
        for (const designLevel of DESIGN_LEVELS) {
          for (const description of DESCRIPTIONS) {
            const root = tempRoot();
            const title = TITLES[checked % TITLES.length]!;
            const spec = createSpec(root, title, type, { flow, designLevel, description });
            const workflow = readWorkflowState(spec.path);
            expect(workflow).not.toBeNull();
            for (const kind of SPEC_DOC_KINDS_BY_TYPE[type]) {
              const written = readFileSync(join(spec.path, SPEC_DOC_FILE_NAMES[kind]), 'utf-8');
              expect({ type, flow, designLevel, description, kind, text: written }).toEqual({
                type, flow, designLevel, description, kind,
                text: buildStarterDocument(kind, title.trim(), description, type, workflow!.designLevel),
              });
              checked++;
            }
          }
        }
      }
    }
    // feature: 3 flows + default × 3 levels × 5 descriptions × 3 kinds; bugfix: 2 × 3 × 5 × 3
    expect(checked).toBe(4 * 3 * 5 * 3 + 2 * 3 * 5 * 3);
  });

  it('gives a Design-First spec the High-Level design layout when no level is chosen', () => {
    const root = tempRoot();
    const spec = createSpec(root, 'Design first', 'feature', { flow: 'design-first' });
    const design = readFileSync(join(spec.path, 'design.md'), 'utf-8');
    expect(design).toBe(buildStarterDocument('design', 'Design first', undefined, 'feature', 'high-level'));
    expect(design).not.toBe(buildStarterDocument('design', 'Design first', undefined, 'feature'));
  });

  it('defaults the type to feature and ignores a design level for bugfix documents', () => {
    expect(buildStarterDocument('design', 'X', undefined)).toBe(buildStarterDocument('design', 'X', undefined, 'feature'));
    expect(buildStarterDocument('design', 'X', undefined, 'bugfix', 'low-level')).toBe(buildStarterDocument('design', 'X', undefined, 'bugfix'));
    expect(buildStarterDocument('tasks', 'X', 'ignored', 'bugfix')).toBe(buildStarterDocument('tasks', 'Y', undefined, 'bugfix'));
  });

  it('keeps HTML and Markdown in a title as written (starter text is data, rendered elsewhere)', () => {
    const text = buildStarterDocument('design', '<script>alert(1)</script>', undefined, 'feature');
    expect(text.startsWith('# Design Document: <script>alert(1)</script>\n')).toBe(true);
  });

  it('is exported from @nexgile/shared/specs as the same function', () => {
    expect(sharedSpecs.buildStarterDocument).toBe(buildStarterDocument);
  });
});
