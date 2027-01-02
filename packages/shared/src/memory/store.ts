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
import { existsSync, lstatSync, readFileSync } from 'fs';
import { dirname, resolve } from 'path';
import {
  PROJECT_MEMORY_TYPES,
  type MemoryEntryType,
  type MemorySettings,
  type ProjectMemoryType,
  type SessionMemoryPolicy,
} from '@nexgile/session-tools-core';
import { resolveConfigDir } from '../config/paths.ts';
import { loadPreferences, savePreferences, getPreferencesPath, type UserPreferences } from '../config/preferences.ts';
import {
  getProjectMemoryPath,
  loadProjectById,
  loadProjectMemory,
  loadWorkspaceProjects,
} from '../projects/storage.ts';
import { projectMemoryNoteText } from '../projects/memory-note.ts';
import { memoryWritten } from '../projects/memory-written.ts';
import type { LoadedProject } from '../projects/types.ts';
import { followedOf } from './left-out.ts';
import { getMemorySettings } from './settings.ts';
import { readProjectText, replaceProjectFile } from '../agent/core/project-files.ts';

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
  /**
   * Who last wrote a project entry, from its heading: a session, the user (changed it on
   * the project's Memory page), or `unknown` (no `<time> — <writer>` heading).
   */
  writtenBy?: 'session' | 'user' | 'unknown';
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

/** One project's memory plus the memory mode: the Memory section of the project page. */
export interface ProjectMemoryView extends ProjectMemorySummary {
  settings: MemorySettings;
}

export interface MemoryOverview {
  settings: MemorySettings;
  global: { path: string; entries: MemoryEntry[] };
  projects: ProjectMemorySummary[];
}

export function entryId(prefix: 'project' | 'note', text: string): string {
  return `${prefix}:${createHash('sha1').update(text).digest('hex').slice(0, 12)}`;
}

// ============================================================
// Project MEMORY.md
// ============================================================

/** One `## heading` section of MEMORY.md (or the text above the first heading). */
export interface MemorySection {
  heading: string | null;
  /** Line range [start, end) in the file. */
  start: number;
  end: number;
  body: string;
  raw: string;
}

export function splitSections(content: string): MemorySection[] {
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
    const match = /^##\s+(\S(?:.*\S)?)\s*$/.exec(line);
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

/**
 * Writer named in the heading of an entry the user changed on the Memory page. The agent
 * reads MEMORY.md as is, so it is plain words; a session with this exact name is quoted
 * by `formatProjectMemoryHeading`, so the two never mix.
 */
export const USER_MEMORY_WRITER = 'edited by the user';

/** Heading project_memory_append writes: `<ISO time> — <session> [<type>]`. */
export function formatProjectMemoryHeading(at: Date, sessionName: string, type?: ProjectMemoryType): string {
  let who = sessionName.replace(/\s+/g, ' ').replace(/\[/g, '(').replace(/\]/g, ')').trim();
  if (who.toLowerCase() === USER_MEMORY_WRITER) who = `"${who}"`;
  return `${at.toISOString()} — ${who}${type ? ` [${type}]` : ''}`;
}

export function userEditHeading(at: Date, type?: ProjectMemoryType): string {
  return `${at.toISOString()} — ${USER_MEMORY_WRITER}${type ? ` [${type}]` : ''}`;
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
      ...(parsed?.[2] && parsed[2] !== USER_MEMORY_WRITER ? { source: parsed[2] } : {}),
      writtenBy: !parsed?.[2] ? 'unknown' as const : parsed[2] === USER_MEMORY_WRITER ? 'user' as const : 'session' as const,
    };
  });
}

/**
 * What the app keeps of its own in a JSON file, as text; '' where there is none yet. Throws where one is there and does not open: whoever begins anew then writes
 * over what was kept. Beside the app's own settings no project comes in between, and no agent of a cloud workspace reads there, so `readProjectText` says no.
 */
export function readKeptFile(path: string): string {
  if (!lstatSync(path, { throwIfNoEntry: false })) return '';
  return resolve(dirname(path)) === resolve(resolveConfigDir()) ? readFileSync(path, 'utf-8') : readProjectText(path);
}

export function readFileOrEmpty(path: string): string {
  try {
    return existsSync(path) ? readProjectText(path) : '';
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
  replaceProjectFile(path, next.replace(/^\n+/, ''));
  memoryWritten(path);
  return true;
}

/** Write MEMORY.md with blank-line runs collapsed, no leading blank lines and one final newline. */
export function writeMemoryFile(path: string, content: string): void {
  let next = content.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '');
  if (!next.trim()) next = '';
  else if (!next.endsWith('\n')) next += '\n';
  replaceProjectFile(path, next);
  memoryWritten(path);
}

/**
 * Change the text of one entry of a project's MEMORY.md (the project page's Edit). The
 * entry keeps its place and type; its heading records the user as the last writer, with
 * the time of the change. Returns the changed entry, or null when no entry has that id
 * (deleted, or changed since the view loaded) or the new text is empty (use Delete).
 * Like delete, it rewrites the file from a fresh read, so notes appended since are kept.
 */
export function updateProjectMemoryEntry(
  workspaceRootPath: string,
  projectSlug: string,
  id: string,
  content: string,
  now: Date = new Date(),
): MemoryEntry | null {
  const text = projectMemoryNoteText(content);
  if (!text) return null;
  const path = getProjectMemoryPath(workspaceRootPath, projectSlug);
  const current = readFileOrEmpty(path);
  if (!current) return null;
  const section = splitSections(current).find((s) => entryId('project', s.raw.trim()) === id);
  if (!section) return null;
  const parsed = section.heading ? HEADING_PATTERN.exec(section.heading) : null;
  const type = parsed?.[3] as ProjectMemoryType | undefined;
  // A hand-written `## Title` section keeps its title; a note heading records the edit.
  const heading = section.heading === null ? null : parsed ? userEditHeading(now, type) : section.heading;
  const replacement = heading === null ? `${text}\n` : `## ${heading}\n\n${text}\n`;
  const lines = current.split('\n');
  const before = lines.slice(0, section.start).join('\n');
  const after = lines.slice(section.end).join('\n');
  writeMemoryFile(path, [before, replacement, after].filter((part) => part.length > 0).join('\n'));
  const raw = replacement.trim();
  return listProjectMemoryEntries(workspaceRootPath, projectSlug).find((e) => e.id === entryId('project', raw)) ?? null;
}

/**
 * A person's own note at the end of a project's MEMORY.md: they were changing one that somebody else deleted meanwhile,
 * and want to keep what they wrote. Null when there is nothing in it.
 */
export function addProjectMemoryEntry(workspaceRootPath: string, projectSlug: string, content: string, now: Date = new Date()): MemoryEntry | null {
  const text = projectMemoryNoteText(content);
  if (!text) return null;
  const path = getProjectMemoryPath(workspaceRootPath, projectSlug);
  const note = `## ${userEditHeading(now)}\n\n${text}`;
  writeMemoryFile(path, [readFileOrEmpty(path), `${note}\n`].filter(part => part.trim()).join('\n'));
  return listProjectMemoryEntries(workspaceRootPath, projectSlug).findLast((entry) => entry.id === entryId('project', note)) ?? null;
}

/**
 * Empty a project's MEMORY.md (the project page's "Clear project memory"). The file stays,
 * empty, so sessions keep appending to the same path. Returns how many entries it held.
 */
export function clearProjectMemory(workspaceRootPath: string, projectSlug: string): number {
  const path = getProjectMemoryPath(workspaceRootPath, projectSlug);
  const current = readFileOrEmpty(path);
  if (!current) return 0;
  const count = parseProjectMemory(current).length;
  replaceProjectFile(path, '');
  memoryWritten(path);
  return count;
}

// ============================================================
// Global (account) memory
// ============================================================

export function noteLines(notes: string | undefined): string[] {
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

function summarizeProjectMemory(workspaceRootPath: string, project: LoadedProject): ProjectMemorySummary {
  return {
    projectId: project.config.id,
    projectName: project.config.name,
    projectSlug: project.config.slug,
    useAccountMemory: project.config.useAccountMemory !== false,
    archived: !!project.config.archivedAt,
    memoryPath: getProjectMemoryPath(workspaceRootPath, project.config.slug),
    entries: listProjectMemoryEntries(workspaceRootPath, project.config.slug),
  };
}

export function getMemoryOverview(workspaceRootPath: string | undefined): MemoryOverview {
  const projects = workspaceRootPath ? loadWorkspaceProjects(workspaceRootPath) : [];
  return {
    settings: getMemorySettings(),
    global: { path: getPreferencesPath(), entries: listGlobalMemoryEntries() },
    projects: projects.map((project) => summarizeProjectMemory(workspaceRootPath!, project)),
  };
}

/**
 * One project's memory, for the Memory section of its page: its entries, its "Use account
 * memory" switch and the memory mode (the section says when memory is off). Null when the
 * project does not exist.
 */
export function getProjectMemoryView(
  workspaceRootPath: string,
  projectId: string,
): ProjectMemoryView | null {
  const project = loadProjectById(workspaceRootPath, projectId);
  if (!project) return null;
  return { ...summarizeProjectMemory(workspaceRootPath, project), settings: getMemorySettings() };
}

/** Change one project entry's text (see updateProjectMemoryEntry), by project id. */
export function updateMemoryEntry(
  workspaceRootPath: string | undefined,
  input: { projectId: string; id: string; content: string; putBack?: boolean },
): MemoryEntry | null {
  if (!workspaceRootPath || !input.projectId) return null;
  const project = loadProjectById(workspaceRootPath, input.projectId);
  if (!project) return null;
  if (input.putBack) return addProjectMemoryEntry(workspaceRootPath, project.config.slug, input.content);
  return updateProjectMemoryEntry(workspaceRootPath, project.config.slug, input.id, input.content);
}

/** Empty one project's memory, by project id. Returns how many entries were removed. */
export function clearProjectMemoryById(workspaceRootPath: string | undefined, projectId: string): number {
  if (!workspaceRootPath || !projectId) return 0;
  const project = loadProjectById(workspaceRootPath, projectId);
  if (!project) return 0;
  return clearProjectMemory(workspaceRootPath, project.config.slug);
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
      const prefs = loadPreferences();
      const entries = listGlobalMemoryEntries({ ...prefs, ...(prefs.notes ? { notes: followedOf('account', prefs.notes) } : {}) });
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
