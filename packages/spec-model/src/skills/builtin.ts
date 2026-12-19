/**
 * SSK-3: the catalogue of skills Nexgile ships to every spec project, the **built-in skills**.
 *
 * - The writing rules (SSK-2, `writing-rules.ts`): `writing-rules/requirements`, `writing-rules/design` and
 *   `writing-rules/work-items`, which a project's Editors edit and rename but nobody deletes (`protected`).
 * - The files of the folder `builtin/` next to this file (`builtin.generated.ts`, written by
 *   `bun packages/spec-model/scripts/builtin-skills.ts`): `builtin/<name>`, one complete skill per `<name>.md`, which a
 *   project may delete and add back. Each workflow story of the plan adds its own (the table in docs/specs/skills.md).
 *
 * Every file declares a `version` in its front matter (`builtin-text.ts`). A project's copy starts from the file's text
 * without that line and records the source and version in its row (`spec_documents.skill_source`,
 * `skill_source_version`); when the catalogue ships a higher version than the copy's (and than the one its team chose
 * to keep), the copy shows **A newer version is available** (`newerVersionOf`).
 */
import { readSkillFrontMatter, skillIssues, skillTitleOf, MAX_SKILL_BYTES, type SkillCategory } from '../skills.ts';
import { BUILTIN_FILES } from './builtin.generated.ts';
import { copyTextOf, shippedVersionOf } from './builtin-text.ts';
import { WRITING_RULES } from './writing-rules.ts';

/** What a project's copy of a file of `builtin/` records as its source: `builtin/<file name without .md>`. */
export const BUILTIN_SOURCE_PREFIX = 'builtin/';

/** A source as `spec_documents.skill_source` allows it (migration 0108): `<folder>/<name>`, lower case. */
export const SKILL_SOURCE_PATTERN = /^[a-z0-9][a-z0-9-]{0,49}\/[a-z0-9][a-z0-9-]{0,49}$/;

export interface BuiltinSkill {
  /** `writing-rules/<file>` or `builtin/<name>`. */
  source: string;
  /** The skill's name (its folder in a repository), from its front matter. */
  name: string;
  /** Its first heading. */
  title: string;
  description: string;
  category: SkillCategory;
  /** Raised whenever its text changes. */
  version: number;
  /** A writing-rules skill: a copy is never deleted. */
  protected: boolean;
  /** The whole skill, front matter included, as a project's copy starts (without the file's `version` line). */
  markdown: string;
}

export interface CatalogueFile {
  file: string;
  text: string;
}

/** What makes a file of `builtin/` unusable, or null: the checks the catalogue's test and its loading share. */
export function catalogueFileProblem(f: CatalogueFile): string | null {
  const stem = f.file.replace(/\.md$/, '');
  if (!f.file.endsWith('.md') || !SKILL_SOURCE_PATTERN.test(`${BUILTIN_SOURCE_PREFIX}${stem}`)) return 'the file name is not `<name>.md` with lower-case letters, digits and dashes';
  if (f.text.includes('\r')) return 'the file has CR line ends';
  if (shippedVersionOf(f.text) === null) return 'the front matter has no `version` that is a positive integer';
  const markdown = copyTextOf(f.text);
  if (new TextEncoder().encode(markdown).length > MAX_SKILL_BYTES) return 'the skill is larger than a skill may be';
  const fm = readSkillFrontMatter(markdown);
  if (fm.problem !== null) return `the front matter cannot be read (${fm.problem})`;
  if (fm.name !== stem) return 'the front matter `name` is not the file name';
  if (fm.unknownCategory !== undefined) return 'the front matter `category` is not a skill category';
  const issues = skillIssues(fm);
  if (issues.length > 0) return `the front matter has problems: ${issues.join(', ')}`;
  return null;
}

function builtinOfFile(f: CatalogueFile): BuiltinSkill {
  const problem = catalogueFileProblem(f);
  if (problem !== null) throw new Error(`built-in skills: builtin/${f.file}: ${problem}`);
  const markdown = copyTextOf(f.text);
  const fm = readSkillFrontMatter(markdown);
  return {
    source: `${BUILTIN_SOURCE_PREFIX}${fm.name}`,
    name: fm.name!,
    title: skillTitleOf(markdown, f.file),
    description: fm.description ?? '',
    category: fm.category,
    version: shippedVersionOf(f.text)!,
    protected: false,
    markdown,
  };
}

/** The catalogue built from these files (the shipped one is `BUILTIN_SKILLS`): the writing rules, then `files` by name. */
export function builtinCatalogue(files: readonly CatalogueFile[]): readonly BuiltinSkill[] {
  const rules: BuiltinSkill[] = WRITING_RULES.map((w) => ({
    source: w.source,
    name: w.name,
    title: w.title,
    description: readSkillFrontMatter(w.markdown).description ?? '',
    category: w.category,
    version: w.version,
    protected: true,
    markdown: w.markdown,
  }));
  return Object.freeze([...rules, ...[...files].sort((a, b) => (a.file < b.file ? -1 : 1)).map(builtinOfFile)]);
}

/** The skills Nexgile ships with this release. */
export const BUILTIN_SKILLS: readonly BuiltinSkill[] = builtinCatalogue(BUILTIN_FILES);

/** The built-in skill of a source, or undefined (a source this release no longer ships, or none). */
export function builtinSkillOf(source: string | null | undefined, catalogue: readonly BuiltinSkill[] = BUILTIN_SKILLS): BuiltinSkill | undefined {
  return source ? catalogue.find((s) => s.source === source) : undefined;
}

/**
 * The version to offer a copy, or null: the shipped skill's version when it is higher than the copy's (a copy made
 * before versions, SSK-2.1's, is version 1) and than the one its team chose to keep with **Keep mine**.
 */
export function newerVersionOf(skill: BuiltinSkill | undefined, copyVersion: number | null, keptVersion: number | null): number | null {
  if (!skill) return null;
  const seen = Math.max(copyVersion ?? 1, keptVersion ?? 0);
  return skill.version > seen ? skill.version : null;
}
