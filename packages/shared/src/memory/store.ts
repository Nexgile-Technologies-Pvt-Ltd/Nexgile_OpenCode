/**
 * Memory store: lists the memories the agent keeps, as typed entries, and deletes them.
 *
 * - Global (account) memory: preferences.json — the profile fields (name, timezone,
 *   location) and each line of the free-form notes about the user.
 * - Project memory: each project's MEMORY.md, one entry per `## heading` section that
 *   project_memory_append wrote (`<ISO time> — <session> [<type>]`), plus any text
 *   above the first heading.
 *
 * Entry ids are derived from the entry's text, so a delete names exactly the entry the
 * view showed: if the file changed meanwhile and the entry is gone, nothing is removed.
 */

import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import {
  PROJECT_MEMORY_TYPES,
  type MemoryEntryType,
  type MemorySettings,
  type ProjectMemoryType,
  type SessionMemoryPolicy,
} from '@nexgile/session-tools-core';
import { loadPreferences, savePreferences, getPreferencesPath, type UserPreferences } from '../config/preferences.ts';
import {
  getProjectMemoryPath,
  loadProjectById,
  loadProjectMemory,
  loadWorkspaceProjects,
} from '../projects/storage.ts';
import { atomicWriteFileSync } from '../utils/files.ts';
import { getMemorySettings } from './settings.ts';

export type MemoryScope = 'global' | 'project';

/** Profile fields of the account memory. */
export type ProfileField = 'name' | 'timezone' | 'location';

export interface MemoryEntry {
  /** Stable id for this exact text (see the module comment). */
  id: string;
  scope: MemoryScope;
  type: MemoryEntryType;
  /** Section heading (project) or the profile field name (global profile entries). */
  title: string;
  content: string;
  /** Profile entries: which field. */
  field?: ProfileField;
  /** When the note was written (from its heading), if known. */
  createdAt?: number;
  /** The session that wrote the note (from its heading), if known. */
  source?: string;
}

export interface ProjectMemorySummary {
  projectId: string;
  projectName: string;
  projectSlug: string;
  /** The project's "Use account memory" switch. */
  useAccountMemory: boolean;
  archived: boolean;
  memoryPath: string;
  entries: MemoryEntry[];
}

export interface MemoryOverview {
  settings: MemorySettings;
  global: { path: string; entries: MemoryEntry[] };
  projects: ProjectMemorySummary[];
}

function entryId(prefix: string, text: string): string {
  return `${prefix}:${createHash('sha1').update(text).digest('hex').slice(0, 12)}`;
}

// ============================================================
// Project MEMORY.md
// ============================================================

/** One `## heading` section of MEMORY.md (or the text above the first heading). */
interface MemorySection {
  heading: string | null;
  /** Line range [start, end) in the file. */
  start: number;
  end: number;
  body: string;
  raw: string;
}

function splitSections(content: string): MemorySection[] {
  const lines = content.split('\n');
  const sections: MemorySection[] = [];
  let current: { heading: string | null; start: number } = { heading: null, start: 0 };
  let inFence = false;
  const close = (end: number) => {
    const slice = lines.slice(current.start, end);
    const body = (current.heading === null ? slice : slice.slice(1)).join('\n').trim();
    const raw = slice.join('\n');
    if (current.heading !== null || body) {
      sections.push({ heading: current.heading, start: current.start, end, body, raw });
    }
  };
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) return;
    const match = /^##\s+(.+?)\s*$/.exec(line);
    if (match) {
      close(index);
      current = { heading: match[1]!, start: index };
    }
  });
  close(lines.length);
  return sections;
}

const HEADING_PATTERN = new RegExp(
  `^(\\d{4}-\\d{2}-\\d{2}T[\\d:.]+Z)\\s+—\\s+(.*?)(?:\\s+\\[(${PROJECT_MEMORY_TYPES.join('|')})\\])?$`,
);

/** Heading project_memory_append writes: `<ISO time> — <session> [<type>]`. */
export function formatProjectMemoryHeading(at: Date, sessionName: string, type?: ProjectMemoryType): string {
  const who = sessionName.replace(/\s+/g, ' ').replace(/\[/g, '(').replace(/\]/g, ')').trim();
  return `${at.toISOString()} — ${who}${type ? ` [${type}]` : ''}`;
}

/** Parse MEMORY.md into typed entries (in file order). */
export function parseProjectMemory(content: string): MemoryEntry[] {
  return splitSections(content).map((section) => {
    const parsed = section.heading ? HEADING_PATTERN.exec(section.heading) : null;
    const createdAt = parsed ? Date.parse(parsed[1]!) : NaN;
    return {
      id: entryId('project', section.raw.trim()),
      scope: 'project' as const,
      type: (parsed?.[3] as ProjectMemoryType | undefined) ?? 'note',
      title: section.heading ?? '',
      content: section.body,
      ...(Number.isFinite(createdAt) ? { createdAt } : {}),
      ...(parsed?.[2] ? { source: parsed[2] } : {}),
    };
  });
}

function readFileOrEmpty(path: string): string {
  try {
    return existsSync(path) ? readFileSync(path, 'utf-8') : '';
  } catch {
    return '';
  }
}

export function listProjectMemoryEntries(workspaceRootPath: string, projectSlug: string): MemoryEntry[] {
  return parseProjectMemory(readFileOrEmpty(getProjectMemoryPath(workspaceRootPath, projectSlug)));
}

/**
 * Remove one entry from a project's MEMORY.md. Returns false when no entry has that id
 * (already deleted, or the file changed). The file is rewritten atomically from a fresh
 * read, so notes appended since the view loaded are kept.
 */
export function deleteProjectMemoryEntry(workspaceRootPath: string, projectSlug: string, id: string): boolean {
  const path = getProjectMemoryPath(workspaceRootPath, projectSlug);
  const content = readFileOrEmpty(path);
  if (!content) return false;
  const section = splitSections(content).find((s) => entryId('project', s.raw.trim()) === id);
  if (!section) return false;
  const lines = content.split('\n');
  const kept = [...lines.slice(0, section.start), ...lines.slice(section.end)];
  let next = kept.join('\n').replace(/\n{3,}/g, '\n\n');
  if (!next.trim()) next = '';
  else if (!next.endsWith('\n')) next += '\n';
  atomicWriteFileSync(path, next.replace(/^\n+/, ''));
  return true;
}

// ============================================================
// Global (account) memory
// ============================================================

function noteLines(notes: string | undefined): string[] {
  return (notes ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function stripBullet(line: string): string {
  return line.replace(/^[-*•]\s+/, '');
}

export function listGlobalMemoryEntries(prefs: UserPreferences = loadPreferences()): MemoryEntry[] {
  const entries: MemoryEntry[] = [];
  const profile = (field: ProfileField, content: string | undefined) => {
    if (content?.trim()) entries.push({ id: `profile:${field}`, scope: 'global', type: 'profile', title: field, field, content: content.trim() });
  };
  profile('name', prefs.name);
  profile('timezone', prefs.timezone);
  const loc = prefs.location;
  profile('location', loc ? [loc.city, loc.region, loc.country].filter(Boolean).join(', ') : undefined);
  for (const line of noteLines(prefs.notes)) {
    // Notes are a heading-less list; headings inside them are kept with the next line's text.
    if (/^#+\s/.test(line)) continue;
    entries.push({ id: entryId('note', line), scope: 'global', type: 'preference', title: '', content: stripBullet(line) });
  }
  if (prefs.updatedAt) {
    for (const entry of entries) entry.createdAt = prefs.updatedAt;
  }
  return entries;
}

/** Remove one account memory entry (a profile field, or one line of the notes). */
export function deleteGlobalMemoryEntry(id: string): boolean {
  const prefs = loadPreferences();
  if (id.startsWith('profile:')) {
    const field = id.slice('profile:'.length) as ProfileField;
    if (field !== 'name' && field !== 'timezone' && field !== 'location') return false;
    if (prefs[field] === undefined) return false;
    delete prefs[field];
    savePreferences(prefs);
    return true;
  }
  const lines = (prefs.notes ?? '').split('\n');
  const index = lines.findIndex((line) => line.trim() && entryId('note', line.trim()) === id);
  if (index < 0) return false;
  lines.splice(index, 1);
  const notes = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (notes) prefs.notes = notes;
  else delete prefs.notes;
  savePreferences(prefs);
  return true;
}

// ============================================================
// Overview (memory view) and memory_read
// ============================================================

export function getMemoryOverview(workspaceRootPath: string | undefined): MemoryOverview {
  const projects = workspaceRootPath ? loadWorkspaceProjects(workspaceRootPath) : [];
  return {
    settings: getMemorySettings(),
    global: { path: getPreferencesPath(), entries: listGlobalMemoryEntries() },
    projects: projects.map((project) => ({
      projectId: project.config.id,
      projectName: project.config.name,
      projectSlug: project.config.slug,
      useAccountMemory: project.config.useAccountMemory !== false,
      archived: !!project.config.archivedAt,
      memoryPath: getProjectMemoryPath(workspaceRootPath!, project.config.slug),
      entries: listProjectMemoryEntries(workspaceRootPath!, project.config.slug),
    })),
  };
}

/** Delete one entry from the memory view. `projectId` is required for project entries. */
export function deleteMemoryEntry(
  workspaceRootPath: string | undefined,
  input: { scope: MemoryScope; id: string; projectId?: string },
): boolean {
  if (input.scope === 'global') return deleteGlobalMemoryEntry(input.id);
  if (!workspaceRootPath || !input.projectId) return false;
  const project = loadProjectById(workspaceRootPath, input.projectId);
  if (!project) return false;
  return deleteProjectMemoryEntry(workspaceRootPath, project.config.slug, input.id);
}

/**
 * Markdown for memory_read: the memories a session may read under `policy`, read fresh.
 * `projectId` is the project whose memory the session reads (a sub-agent's is its parent's).
 */
export function formatMemoryForAgent(input: {
  policy: SessionMemoryPolicy;
  workspaceRootPath: string;
  projectId?: string;
  scope?: 'all' | 'account' | 'project';
}): string {
  const { policy } = input;
  if (policy.mode === 'off') return 'Memory is off for this session.';
  const scope = input.scope ?? 'all';
  const parts: string[] = [];
  if (scope !== 'project') {
    if (!policy.accountMemory) {
      parts.push('## Account memory\n\n(This project does not use account memory.)');
    } else {
      const entries = listGlobalMemoryEntries();
      const lines = entries.map((e) => (e.type === 'profile' ? `- ${e.title}: ${e.content}` : `- ${e.content}`));
      parts.push(`## Account memory\n\n${lines.length ? lines.join('\n') : '(empty)'}`);
    }
  }
  if (scope !== 'account') {
    const project = input.projectId ? loadProjectById(input.workspaceRootPath, input.projectId) : null;
    if (!project) {
      parts.push('## Project memory\n\n(This session has no project.)');
    } else {
      const content = loadProjectMemory(input.workspaceRootPath, project.config.slug, 8000);
      parts.push(`## Project memory: ${project.config.name}\n\n${content?.trim() || '(empty)'}`);
    }
  }
  if (policy.mode === 'read') {
    parts.push(policy.reason === 'subagent'
      ? '_Read-only: this is the memory of the session that spawned you. Do not try to change it._'
      : '_Read-only: memory is set to "Use only"._');
  }
  return parts.join('\n\n');
}
