/**
 * `/migrate-to-skills [--dry-run] [--include-glob <glob>] [--remove-originals]` (MSH-09): turn the
 * project's rules (steering files in `.nexgile/steering/`) and commands (`.nexgile/commands/`)
 * into skills (`.agents/skills/<name>/SKILL.md`).
 *
 * `planSkillMigration` only reads; `applySkillMigration` writes the ticked items, and removes
 * their originals only with `--remove-originals`. A dry run never calls it.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { basename, dirname, join, relative } from 'path';
import matter from 'gray-matter';
import { PROJECT_AGENT_SKILLS_DIR } from '../skills/storage.ts';
import { matchesAnyGlob, normalizeGlobPath } from '../utils/glob-match.ts';

export type MigrateItemKind = 'rule' | 'command';
export type MigrateItemStatus = 'new' | 'exists';

export interface MigratePlanItem {
  id: string;
  kind: MigrateItemKind;
  name: string;
  /** The rule or command file (absolute) */
  source: string;
  /** Path relative to the project (what `--include-glob` matches) */
  relativePath: string;
  /** The SKILL.md to write (absolute) */
  target: string;
  /** `exists`: a skill with that name is there already (it is never overwritten) */
  status: MigrateItemStatus;
  selected: boolean;
  /** The SKILL.md text */
  content: string;
}

export interface MigratePlan {
  projectRoot: string;
  includeGlob?: string;
  removeOriginals: boolean;
  items: MigratePlanItem[];
}

export interface MigrateApplyResult {
  written: Array<{ id: string; target: string }>;
  removed: string[];
  errors: Array<{ id: string; error: string }>;
}

function skillSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'skill';
}

function firstLine(text: string): string {
  return text.split('\n').map(line => line.replace(/^#+\s*/, '').trim()).find(Boolean) ?? '';
}

/** The SKILL.md for a rule or command file. */
export function toSkillMarkdown(kind: MigrateItemKind, name: string, content: string, relativePath: string): string {
  let data: Record<string, unknown> = {};
  let body = content;
  try {
    const parsed = matter(content);
    data = parsed.data as Record<string, unknown>;
    body = parsed.content;
  } catch {
    // no front matter
  }
  const description = (typeof data.description === 'string' && data.description.trim())
    || firstLine(body).slice(0, 200)
    || (kind === 'rule' ? `Project rule ${name}` : `Command /${name}`);
  const front: Record<string, unknown> = {
    name,
    description,
    migratedFrom: relativePath,
  };
  if (kind === 'command' && typeof data['argument-hint'] === 'string') front['argument-hint'] = data['argument-hint'];
  const lead = kind === 'command'
    ? 'Follow these instructions when the user asks for this. `$ARGUMENTS` stands for what the user asked.\n\n'
    : '';
  return matter.stringify(`${lead}${body.trimStart()}`, front);
}

function markdownFiles(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter(name => name.toLowerCase().endsWith('.md'))
      .map(name => join(dir, name))
      .filter(path => { try { return statSync(path).isFile(); } catch { return false; } })
      .sort();
  } catch {
    return [];
  }
}

/** List the rules and commands that would become skills. Reads only. */
export function planSkillMigration(projectRoot: string, options: { includeGlob?: string; removeOriginals?: boolean } = {}): MigratePlan {
  const sources: Array<{ kind: MigrateItemKind; path: string }> = [
    ...markdownFiles(join(projectRoot, '.nexgile', 'steering')).map(path => ({ kind: 'rule' as const, path })),
    ...markdownFiles(join(projectRoot, '.nexgile', 'commands')).map(path => ({ kind: 'command' as const, path })),
  ];
  const items: MigratePlanItem[] = [];
  const names = new Set<string>();
  for (const { kind, path } of sources) {
    const relativePath = normalizeGlobPath(relative(projectRoot, path));
    if (options.includeGlob && !matchesAnyGlob(relativePath, [options.includeGlob])) continue;
    let name = skillSlug(basename(path).replace(/\.md$/i, ''));
    if (names.has(name)) name = `${name}-${kind}`;
    names.add(name);
    const target = join(projectRoot, PROJECT_AGENT_SKILLS_DIR, name, 'SKILL.md');
    const status: MigrateItemStatus = existsSync(target) ? 'exists' : 'new';
    let text = '';
    try { text = readFileSync(path, 'utf-8'); } catch { continue; }
    items.push({
      id: `${kind}:${name}`,
      kind,
      name,
      source: path,
      relativePath,
      target,
      status,
      selected: status === 'new',
      content: toSkillMarkdown(kind, name, text, relativePath),
    });
  }
  return { projectRoot, removeOriginals: options.removeOriginals === true, items, ...(options.includeGlob ? { includeGlob: options.includeGlob } : {}) };
}

/** Write the ticked items (never over an existing skill). Never throws. */
export function applySkillMigration(plan: MigratePlan, selectedIds: readonly string[]): MigrateApplyResult {
  const result: MigrateApplyResult = { written: [], removed: [], errors: [] };
  const selected = new Set(selectedIds);
  for (const item of plan.items) {
    if (!selected.has(item.id)) continue;
    if (item.status === 'exists' || existsSync(item.target)) {
      result.errors.push({ id: item.id, error: `A skill named "${item.name}" already exists` });
      continue;
    }
    try {
      mkdirSync(dirname(item.target), { recursive: true });
      writeFileSync(item.target, item.content);
      result.written.push({ id: item.id, target: item.target });
      if (plan.removeOriginals) {
        rmSync(item.source, { force: true });
        result.removed.push(item.source);
      }
    } catch (error) {
      result.errors.push({ id: item.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}
