/**
 * `/migrate-to-skills [--dry-run] [--include-glob] [--remove-originals]` (MSH-09): rules and
 * commands as skills, one reviewed row at a time, by the Coding Agent's rules
 * (`src/services/skills/migrate.ts`):
 *
 * - a rule the model picks by its description (`inclusion: auto`) becomes a skill the model may
 *   load;
 * - a rule run only by name (`manual`), and a command, become skills with
 *   `disable-model-invocation: true`, still the user's alone to run;
 * - with `--include-glob`, a rule for matching files (`fileMatch`) becomes a skill with those
 *   `paths`;
 * - a rule that always applies is never offered: it reaches every request, which a rule does
 *   better than a skill.
 *
 * Rules and commands are this app's own (`.nexgile/steering/`, `.nexgile/commands/`) and the
 * other tools' that `/import` reads (each tool's front matter mapped as `/import` maps it). The
 * body is copied as written. Skills go to `.nexgile/skills/<name>/SKILL.md` (NAM-06), never over an
 * existing skill.
 *
 * `planSkillMigration` only reads; `applySkillMigration` writes the ticked rows. Then, for this
 * app's own files only, it deletes the original (`--remove-originals`) or turns a rule into a
 * manual one, so the model is not offered the rule and the skill both. Another tool's file is
 * never changed. A dry run never calls it.
 */

import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from '../utils/guarded-fs.ts';
import { basename, dirname, join, relative, sep } from 'path';
import matter from '@nexgile/session-tools-core/front-matter';
import { PROJECT_AGENT_SKILLS_DIR, PROJECT_NEXGILE_SKILLS_DIR } from '../skills/storage.ts';
import { parseSteeringContent } from '../steering/storage.ts';
import type { SteeringInclusion } from '../steering/types.ts';
import { IMPORT_TOOLS, type ImportTool } from './editor-commands.ts';
import { discoverToolItems, ruleToSteering } from './import-plan.ts';
import { mustNotLeadOut, readProjectText } from '../agent/core/project-files.ts';

/** Where a migrated skill says it came from */
export const MIGRATED_FROM_KEY = 'migratedFrom';
/** A description made from the text is cut to this length */
export const DERIVED_DESCRIPTION_MAX_LENGTH = 200;

export type MigrateItemKind = 'rule' | 'command';
export type MigrateItemStatus = 'new' | 'exists';

export interface MigratePlanItem {
  /** `rule:<name>` / `command:<name>` for this app's files, `<tool>:<kind>:<name>` for another tool's */
  id: string;
  kind: MigrateItemKind;
  name: string;
  /** `nexgile`: this app's own file (the only kind changed after the write) */
  origin: 'nexgile' | ImportTool;
  /** The rule or command file (absolute) */
  source: string;
  /** Path relative to the project */
  relativePath: string;
  /** How the rule applied (rules only) */
  inclusion?: SteeringInclusion;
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
  includeGlob: boolean;
  removeOriginals: boolean;
  items: MigratePlanItem[];
  /** The folder is not trusted: skills made in it are not used until it is (the card says so) */
  untrusted?: boolean;
  /** The chat has no project folder, so the app's workspace folder was read (the card says to choose one) */
  noProjectFolder?: boolean;
}

export interface MigrateApplyResult {
  written: Array<{ id: string; target: string }>;
  /** This app's originals deleted (`--remove-originals`) */
  removed: string[];
  /** This app's rules turned manual (without `--remove-originals`) */
  madeManual: string[];
  errors: Array<{ id: string; error: string }>;
}

function skillSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'skill';
}

function firstLine(text: string): string {
  return text.split('\n').map(line => line.replace(/^#+\s*/, '').trim()).find(Boolean) ?? '';
}

function frontMatter(content: string): { data: Record<string, unknown>; body: string } {
  try {
    const parsed = matter(content);
    return { data: parsed.data as Record<string, unknown>, body: parsed.content };
  } catch {
    return { data: {}, body: content };
  }
}

/** The SKILL.md for a rule (its inclusion decides the keys) or a command. */
export function toSkillMarkdown(
  kind: MigrateItemKind,
  name: string,
  content: string,
  relativePath: string,
  rule?: { inclusion: SteeringInclusion; fileMatchPattern?: string[] },
): string {
  const { data, body } = frontMatter(content);
  const description = (typeof data.description === 'string' && data.description.trim())
    || firstLine(body).slice(0, DERIVED_DESCRIPTION_MAX_LENGTH)
    || (kind === 'rule' ? `Project rule ${name}` : `Command /${name}`);
  const front: Record<string, unknown> = { name, description };
  if (kind === 'command') {
    if (typeof data['argument-hint'] === 'string') front['argument-hint'] = data['argument-hint'];
    front['disable-model-invocation'] = true;
  } else if (rule?.inclusion === 'manual') {
    front['disable-model-invocation'] = true;
  } else if (rule?.inclusion === 'fileMatch' && rule.fileMatchPattern?.length) {
    front.paths = rule.fileMatchPattern;
  }
  front[MIGRATED_FROM_KEY] = relativePath;
  return matter.stringify(body.trimStart(), front);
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

interface Candidate {
  kind: MigrateItemKind;
  origin: 'nexgile' | ImportTool;
  path: string;
  name: string;
  /** The rule as a steering file (another tool's front matter mapped) */
  steering?: string;
}

/** List the rules and commands that would become skills. Reads only. */
export function planSkillMigration(projectRoot: string, options: { includeGlob?: boolean; removeOriginals?: boolean; tools?: readonly ImportTool[] } = {}): MigratePlan {
  const includeGlob = options.includeGlob === true;
  const candidates: Candidate[] = [
    ...markdownFiles(join(projectRoot, '.nexgile', 'steering')).map(path => ({ kind: 'rule' as const, origin: 'nexgile' as const, path, name: basename(path, '.md') })),
    ...markdownFiles(join(projectRoot, '.nexgile', 'commands')).map(path => ({ kind: 'command' as const, origin: 'nexgile' as const, path, name: basename(path, '.md') })),
  ];
  for (const tool of IMPORT_TOOLS.filter(t => !options.tools || options.tools.includes(t))) {
    for (const found of discoverToolItems(tool, projectRoot)) {
      if (found.unsupported || (found.kind !== 'rule' && found.kind !== 'command')) continue;
      let steering: string | undefined;
      if (found.kind === 'rule') {
        try { steering = ruleToSteering(readProjectText(found.source), relative(projectRoot, found.source), found.dialect); } catch { continue; }
      }
      candidates.push({ kind: found.kind, origin: tool, path: found.source, name: found.name, ...(steering ? { steering } : {}) });
    }
  }

  const items: MigratePlanItem[] = [];
  const names = new Set<string>();
  for (const candidate of candidates) {
    let text: string;
    try { text = candidate.steering ?? readProjectText(candidate.path); } catch { continue; }
    let rule: { inclusion: SteeringInclusion; fileMatchPattern?: string[] } | undefined;
    if (candidate.kind === 'rule') {
      const parsed = parseSteeringContent(text);
      // A rule that always applies is never offered; a file rule only with --include-glob
      if (parsed.inclusion === 'always') continue;
      if (parsed.inclusion === 'fileMatch' && !includeGlob) continue;
      rule = { inclusion: parsed.inclusion, ...(parsed.fileMatchPattern ? { fileMatchPattern: parsed.fileMatchPattern } : {}) };
    }
    let name = skillSlug(candidate.name);
    if (names.has(name)) name = `${name}-${candidate.origin === 'nexgile' ? candidate.kind : candidate.origin}`;
    if (names.has(name)) continue;
    names.add(name);
    const relativePath = relative(projectRoot, candidate.path).split(sep).join('/');
    // Written to .nexgile/skills (NAM-06); a skill of that name in .agents/skills counts as there too
    const target = join(projectRoot, PROJECT_NEXGILE_SKILLS_DIR, name, 'SKILL.md');
    const status: MigrateItemStatus = existsSync(target) || existsSync(join(projectRoot, PROJECT_AGENT_SKILLS_DIR, name, 'SKILL.md')) ? 'exists' : 'new';
    items.push({
      id: candidate.origin === 'nexgile' ? `${candidate.kind}:${name}` : `${candidate.origin}:${candidate.kind}:${name}`,
      kind: candidate.kind,
      name,
      origin: candidate.origin,
      source: candidate.path,
      relativePath,
      ...(rule ? { inclusion: rule.inclusion } : {}),
      target,
      status,
      selected: status === 'new',
      content: toSkillMarkdown(candidate.kind, name, text, relativePath, rule),
    });
  }
  return { projectRoot, includeGlob, removeOriginals: options.removeOriginals === true, items };
}

/** This app's rule, turned manual: the model is no longer offered it beside the skill */
function makeRuleManual(path: string): void {
  const { data, body } = frontMatter(readProjectText(path));
  const { fileMatchPattern: _pattern, ...rest } = data;
  mustNotLeadOut(path);
  writeFileSync(path, matter.stringify(body, { ...rest, inclusion: 'manual' }));
}

/** Write the ticked items (never over an existing skill). Never throws. */
export function applySkillMigration(plan: MigratePlan, selectedIds: readonly string[]): MigrateApplyResult {
  const result: MigrateApplyResult = { written: [], removed: [], madeManual: [], errors: [] };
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
      if (item.origin !== 'nexgile') continue;
      if (plan.removeOriginals) {
        rmSync(item.source, { force: true });
        result.removed.push(item.source);
      } else if (item.kind === 'rule' && item.inclusion !== 'manual') {
        makeRuleManual(item.source);
        result.madeManual.push(item.source);
      }
    } catch (error) {
      result.errors.push({ id: item.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}
