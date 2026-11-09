/**
 * Spec storage: list, load, create and delete specs in a project's
 * `.nexgile/specs/` folder. See ./types.ts for the folder layout.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { join, resolve, sep } from 'path';
import { getProjectSpecsDir } from '../nexgile-project/paths.ts';
import {
  SPEC_DOC_FILE_NAMES,
  SPEC_DOC_KINDS_BY_TYPE,
  type CreateSpecOptions,
  type SpecDetail,
  type SpecDocInfo,
  type SpecDocKind,
  type SpecSummary,
  type SpecTaskProgress,
  type SpecType,
} from './types.ts';

/** Longest spec folder name that createSpec produces. */
const MAX_SPEC_NAME_LENGTH = 64;

/**
 * Folder name for a spec from a free-form name: lowercase words joined by
 * hyphens ("Dark mode toggle!" → "dark-mode-toggle"). Returns '' when nothing
 * usable is left.
 */
export function slugifySpecName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SPEC_NAME_LENGTH)
    .replace(/-+$/g, '');
}

/**
 * Whether `name` can name a spec folder: one path segment, not hidden. Specs
 * created by hand may use other characters than createSpec's slugs.
 */
export function isValidSpecName(name: string): boolean {
  return !!name
    && name.length <= 255
    && !name.startsWith('.')
    && !/[/\\\0]/.test(name)
    && name.trim() === name;
}

/** `<projectRoot>/.nexgile/specs/<name>`. Throws for a name that is not one folder. */
export function getSpecDir(projectRoot: string, name: string): string {
  if (!isValidSpecName(name)) throw new Error(`Invalid spec name: ${name}`);
  const specsDir = resolve(getProjectSpecsDir(projectRoot));
  const dir = resolve(specsDir, name);
  if (!dir.startsWith(specsDir + sep)) throw new Error(`Invalid spec name: ${name}`);
  return dir;
}

/** Count done / total checkbox items (`- [ ]`, `- [x]`, also `*` bullets) in tasks.md. */
function countTaskProgress(markdown: string): SpecTaskProgress {
  let done = 0;
  let total = 0;
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^\s*[-*+]\s+\[([ xX])\]\s/.exec(line);
    if (!match) continue;
    total++;
    if (match[1] !== ' ') done++;
  }
  return { done, total };
}

/** First paragraph after the first heading (skipping placeholders in angle brackets). */
function extractDescription(markdown: string): string | undefined {
  const paragraph: string[] = [];
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#') || line.startsWith('<!--')) {
      if (paragraph.length > 0) break;
      continue;
    }
    if (!line) {
      if (paragraph.length > 0) break;
      continue;
    }
    paragraph.push(line);
  }
  const text = paragraph.join(' ').trim();
  if (!text || /^<.*>$/.test(text)) return undefined;
  return text.length > 200 ? `${text.slice(0, 197)}…` : text;
}

function mtimeOf(path: string): number | undefined {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return undefined;
  }
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf-8');
  } catch {
    return undefined;
  }
}

/** A spec is a bugfix spec when it has bugfix.md (and no requirements.md). */
function detectSpecType(dir: string): SpecType {
  const hasBugfix = existsSync(join(dir, SPEC_DOC_FILE_NAMES.bugfix));
  const hasRequirements = existsSync(join(dir, SPEC_DOC_FILE_NAMES.requirements));
  return hasBugfix && !hasRequirements ? 'bugfix' : 'feature';
}

function buildSummary(dir: string, name: string, contents?: Partial<Record<SpecDocKind, string>>): SpecSummary {
  const type = detectSpecType(dir);
  const docs: SpecDocInfo[] = SPEC_DOC_KINDS_BY_TYPE[type].map(kind => {
    const path = join(dir, SPEC_DOC_FILE_NAMES[kind]);
    const updatedAt = mtimeOf(path);
    return { kind, fileName: SPEC_DOC_FILE_NAMES[kind], path, exists: updatedAt !== undefined, ...(updatedAt !== undefined ? { updatedAt } : {}) };
  });
  const updatedAt = Math.max(mtimeOf(dir) ?? 0, ...docs.map(d => d.updatedAt ?? 0));
  const tasks = contents?.tasks ?? (docs[2]?.exists ? readText(docs[2].path) : undefined);
  const mainDoc = docs[0]!;
  const main = contents?.[mainDoc.kind] ?? (mainDoc.exists ? readText(mainDoc.path) : undefined);
  const description = main ? extractDescription(main) : undefined;
  return {
    name,
    type,
    path: dir,
    docs,
    updatedAt,
    taskProgress: tasks ? countTaskProgress(tasks) : { done: 0, total: 0 },
    ...(description ? { description } : {}),
  };
}

/** All specs of a project, sorted by name. A project without `.nexgile/specs/` has none. */
export function listSpecs(projectRoot: string): SpecSummary[] {
  const specsDir = getProjectSpecsDir(projectRoot);
  let entries: import('fs').Dirent[];
  try {
    entries = readdirSync(specsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter(entry => entry.isDirectory() && isValidSpecName(entry.name))
    .map(entry => buildSummary(join(specsDir, entry.name), entry.name))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** One spec with the contents of its documents, or null when it does not exist. */
export function loadSpec(projectRoot: string, name: string): SpecDetail | null {
  if (!isValidSpecName(name)) return null;
  const dir = getSpecDir(projectRoot, name);
  try {
    if (!statSync(dir).isDirectory()) return null;
  } catch {
    return null;
  }
  const type = detectSpecType(dir);
  const contents: Partial<Record<SpecDocKind, string>> = {};
  for (const kind of SPEC_DOC_KINDS_BY_TYPE[type]) {
    const text = readText(join(dir, SPEC_DOC_FILE_NAMES[kind]));
    if (text !== undefined) contents[kind] = text;
  }
  return { ...buildSummary(dir, name, contents), contents };
}

/** Whether a spec folder of this name exists. */
export function specExists(projectRoot: string, name: string): boolean {
  if (!isValidSpecName(name)) return false;
  return existsSync(getSpecDir(projectRoot, name));
}

/**
 * A free spec folder name for `base` (slugified): `base`, else `base-2`, `base-3`…
 * Falls back to `spec` when `base` has no usable characters.
 */
export function nextAvailableSpecName(projectRoot: string, base: string): string {
  const slug = slugifySpecName(base) || 'spec';
  if (!specExists(projectRoot, slug)) return slug;
  for (let i = 2; ; i++) {
    const suffix = `-${i}`;
    const candidate = `${slug.slice(0, MAX_SPEC_NAME_LENGTH - suffix.length).replace(/-+$/g, '')}${suffix}`;
    if (!specExists(projectRoot, candidate)) return candidate;
  }
}

function starterDocument(kind: SpecDocKind, title: string, description: string | undefined): string {
  const intro = description?.trim() || '';
  switch (kind) {
    case 'requirements':
      return [
        `# Requirements Document: ${title}`,
        '',
        '## Introduction',
        '',
        intro || '<Describe the feature, who it is for and why it is needed.>',
        '',
        '## Requirements',
        '',
        '### Requirement 1',
        '',
        '**User Story:** As a <role>, I want <capability>, so that <benefit>.',
        '',
        '#### Acceptance Criteria',
        '',
        '1. WHEN <event> THEN the system SHALL <response>',
        '',
      ].join('\n');
    case 'bugfix':
      return [
        `# Bugfix Document: ${title}`,
        '',
        '## Summary',
        '',
        intro || '<Describe the bug in one or two sentences.>',
        '',
        '## Current Behaviour',
        '',
        '<What happens now, with steps to reproduce.>',
        '',
        '## Expected Behaviour',
        '',
        '<What should happen instead.>',
        '',
        '## Unchanged Behaviour',
        '',
        '<What must keep working exactly as it does today.>',
        '',
        '## Root Cause',
        '',
        '<Why it happens (to be filled in after investigation).>',
        '',
      ].join('\n');
    case 'design':
      return [
        `# Design Document: ${title}`,
        '',
        '## Overview',
        '',
        '## Architecture',
        '',
        '## Components and Interfaces',
        '',
        '## Data Models',
        '',
        '## Error Handling',
        '',
        '## Testing Strategy',
        '',
      ].join('\n');
    case 'tasks':
      return [
        `# Implementation Plan: ${title}`,
        '',
        '<!-- Numbered checkbox tasks with sub-tasks and requirement references, e.g. "- [ ] 1. Set up …" then "  - [ ] 1.1 …" and "_Requirements: 1.1_" -->',
        '',
      ].join('\n');
  }
}

/**
 * Create a spec folder with the starter documents for its type
 * (requirements.md or bugfix.md, design.md, tasks.md). The folder name is
 * slugified from `name`. Throws when the name is empty or the spec exists.
 */
export function createSpec(projectRoot: string, name: string, type: SpecType, options: CreateSpecOptions = {}): SpecSummary {
  const slug = slugifySpecName(name);
  if (!slug) throw new Error('A spec needs a name with at least one letter or digit');
  const dir = getSpecDir(projectRoot, slug);
  if (existsSync(dir)) throw new Error(`A spec named "${slug}" already exists`);
  mkdirSync(dir, { recursive: true });
  const title = name.trim() || slug;
  for (const kind of SPEC_DOC_KINDS_BY_TYPE[type]) {
    writeFileSync(join(dir, SPEC_DOC_FILE_NAMES[kind]), starterDocument(kind, title, options.description), 'utf-8');
  }
  return buildSummary(dir, slug);
}

/** Delete a spec folder and its documents. Returns false when it did not exist. */
export function deleteSpec(projectRoot: string, name: string): boolean {
  if (!specExists(projectRoot, name)) return false;
  rmSync(getSpecDir(projectRoot, name), { recursive: true, force: true });
  return true;
}
