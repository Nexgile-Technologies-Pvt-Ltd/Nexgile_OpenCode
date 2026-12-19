/**
 * SSK-2: the three writing-rules skills every spec project has: **Requirements writing rules**, **Design writing
 * rules** and **Work item writing rules**, our own rules for the documents and work items the Specs agent writes,
 * consistent with EARS (`ears.ts`) and our templates (`starter-documents.ts`, `flows.ts`, `bugfix.ts`).
 *
 * The folder `writing-rules/` next to this file holds their Markdown, one complete skill per file (front matter with
 * `name`, `description`, `category` and SSK-3's `version`, then the rules); `writing-rules.generated.ts` holds the same files as strings
 * (`bun packages/spec-model/scripts/writing-rules.ts`), because this package reads no file system.
 *
 * platform-api writes a copy of each into every project (on creation, and a job for the projects made before):
 * the copy is the project's own, which its Editors edit and rename like any skill, but nobody deletes. The copy
 * records which skill it was made from (`source`, `spec_documents.skill_source`), so the server, not the editable
 * front matter, decides what is protected.
 */
import { readSkillFrontMatter, skillTitleOf, type SkillCategory } from '../skills.ts';
import { copyTextOf, shippedVersionOf } from './builtin-text.ts';
import { WRITING_RULES_FILES } from './writing-rules.generated.ts';

/** What a project's copy of a writing-rules skill records as its source: `writing-rules/<file name without .md>`. */
export const WRITING_RULES_SOURCE_PREFIX = 'writing-rules/';

export type WritingRulesSource = 'writing-rules/requirements' | 'writing-rules/design' | 'writing-rules/work-items';

/** The sources, in the order a project lists and receives them. */
export const WRITING_RULES_SOURCES: readonly WritingRulesSource[] = ['writing-rules/requirements', 'writing-rules/design', 'writing-rules/work-items'];

export interface WritingRulesSkill {
  source: WritingRulesSource;
  /** The skill's name (its folder in a repository), from its front matter. */
  name: string;
  /** Its first heading. */
  title: string;
  category: SkillCategory;
  /** Its `version` (SSK-3): raised whenever the text changes, so a project's copy can say a newer one exists. */
  version: number;
  /** The whole skill, front matter included, as a project's copy starts (without the file's `version` line). */
  markdown: string;
}

function skillOf(source: WritingRulesSource): WritingRulesSkill {
  const file = `${source.slice(WRITING_RULES_SOURCE_PREFIX.length)}.md`;
  const text = WRITING_RULES_FILES.find((f) => f.file === file)?.text;
  if (text === undefined) throw new Error(`writing rules: ${file} is missing from writing-rules.generated.ts`);
  const version = shippedVersionOf(text);
  if (version === null) throw new Error(`writing rules: ${file} has no version`);
  const markdown = copyTextOf(text);
  const fm = readSkillFrontMatter(markdown);
  if (fm.name === null) throw new Error(`writing rules: ${file} names no skill`);
  return { source, name: fm.name, title: skillTitleOf(markdown, file), category: fm.category, version, markdown };
}

/** The three skills, in `WRITING_RULES_SOURCES` order. */
export const WRITING_RULES: readonly WritingRulesSkill[] = Object.freeze(WRITING_RULES_SOURCES.map(skillOf));

export function isWritingRulesSource(source: string | null | undefined): source is WritingRulesSource {
  return typeof source === 'string' && (WRITING_RULES_SOURCES as readonly string[]).includes(source);
}

/** The writing-rules skill of a source, or undefined. */
export function writingRulesOf(source: string | null | undefined): WritingRulesSkill | undefined {
  return WRITING_RULES.find((s) => s.source === source);
}
