/**
 * Project skills of the Specs agent (SSK-1): documents of kind `skill` that tell the project's agent how the team
 * wants a kind of work done ("how to write an API error", "how to triage feedback"). A skill is a project document like
 * a steering document (SPC-08): it has a name (its folder in the repository, `.nexgile/skills/<name>/SKILL.md`, the
 * layout the desktop app reads), a title, and Markdown with YAML front matter:
 *
 *   ---
 *   name: write-api-errors
 *   description: "How we word and shape an API error: read it before writing a design that adds a route."
 *   category: design
 *   ---
 *
 *   # Write API errors
 *   …
 *
 * `description` (at most {@link MAX_SKILL_DESCRIPTION_CHARS} characters) is what the agent reads to decide whether a
 * skill fits a request; `category` decides where the skill is suggested. SSK-2.2: `rules` (`rules: [design.write]`)
 * ties the skill to kinds of writing ({@link SKILL_RULE_ACTIONS}): the Specs agent writes that kind only after it read
 * the skill's current version in the same turn. Pure and browser-safe: the web app, the checks and platform-api share
 * it.
 */
import { isMap, parseDocument } from 'yaml';
import { plainLetters } from './plain-letters.ts';
import { isProjectDocName, MAX_PROJECT_DOC_BYTES } from './project-docs.ts';
import { FRONT_MATTER_MAX_ALIAS_COUNT, bodyOfMarkdown, frontMatterOfMarkdown, frontMatterProblem, type FrontMatterProblem } from './steering/front-matter-rules.ts';
import { parseSteeringContent, yamlString } from './steering/front-matter.ts';

/** Where a skill is suggested: what kind of work it is about. */
export type SkillCategory = 'general' | 'knowledge' | 'requirements' | 'design' | 'work_items' | 'feedback' | 'tests';

/** The categories, in the order the Skills tab lists them. */
export const SKILL_CATEGORIES: readonly SkillCategory[] = ['general', 'knowledge', 'requirements', 'design', 'work_items', 'feedback', 'tests'];

/** The category of a skill whose front matter names none. */
export const DEFAULT_SKILL_CATEGORY: SkillCategory = 'general';

export function isSkillCategory(value: unknown): value is SkillCategory {
  return typeof value === 'string' && (SKILL_CATEGORIES as readonly string[]).includes(value);
}

/**
 * SSK-2.2: the kinds of writing a skill's `rules` may tie it to. The Specs agent cannot suggest on, create or propose
 * that kind of item in a turn until it has read the current version of every skill tied to it.
 */
export type SkillRuleAction = 'requirements.write' | 'design.write' | 'work_items.write' | 'knowledge.write' | 'tests.write' | 'feedback.write';

/** The actions, in the order the Rules dialog lists them. */
export const SKILL_RULE_ACTIONS: readonly SkillRuleAction[] = ['requirements.write', 'design.write', 'work_items.write', 'knowledge.write', 'tests.write', 'feedback.write'];

export function isSkillRuleAction(value: unknown): value is SkillRuleAction {
  return typeof value === 'string' && (SKILL_RULE_ACTIONS as readonly string[]).includes(value);
}

/**
 * SSK-2.2: the rule a writing-rules skill (SSK-2) holds when its front matter has no `rules` key: each is tied to the
 * kind it is written for, so the copies made before `rules` existed hold it too. `rules: []` unties one.
 */
export const WRITING_RULES_DEFAULT_RULES: Readonly<Record<string, SkillRuleAction>> = Object.freeze({
  'writing-rules/requirements': 'requirements.write',
  'writing-rules/design': 'design.write',
  'writing-rules/work-items': 'work_items.write',
});

/**
 * SSK-2.2: the rule that covers writing a document of this kind (a spec document, a project document, a knowledge
 * note), or null for one no rule covers (product and steering documents, feature documents, skills). A bug report's
 * Expected Behaviour is written by the requirements rules, a spec's task list by the work item rules.
 *
 * DPH-4: the page of a feature is written by the requirements rules too, where the project writes them in full depth
 * (`fullDepth`: the switch `specs.full_depth`): its requirements have the same form there as those of a change.
 */
export function skillRuleActionOfKind(kind: string, fullDepth: boolean): SkillRuleAction | null {
  switch (kind) {
    case 'feature':
      return fullDepth ? 'requirements.write' : null;
    case 'requirements':
    case 'bugfix':
      return 'requirements.write';
    case 'design':
    case 'system_design':
      return 'design.write';
    case 'tasks':
    case 'work_item':
      return 'work_items.write';
    case 'knowledge':
    case 'note':
      return 'knowledge.write';
    case 'test_case':
      return 'tests.write';
    case 'feedback':
      return 'feedback.write';
    default:
      return null;
  }
}

/** Characters of a skill's description: what the agent reads to decide whether the skill fits (8090 and SKILL.md allow 1,024). */
export const MAX_SKILL_DESCRIPTION_CHARS = 1024;

/** Most skills one project may hold. */
export const MAX_SKILLS_PER_PROJECT = 200;

/** Largest skill, in UTF-8 bytes: a skill is exported as a file the desktop reads, like a steering document. */
export const MAX_SKILL_BYTES = MAX_PROJECT_DOC_BYTES;

/** The folder of the repository a project's skills are exported to: `<root>/<name>/SKILL.md`. */
export const SKILLS_ROOT = '.nexgile/skills';

/** The file of one skill in its folder. */
export const SKILL_FILE = 'SKILL.md';

/** File types a skill can be uploaded from (one skill per file). */
export const SKILL_UPLOAD_EXTENSIONS: readonly string[] = ['.md', '.txt'];

/** `<root>/<name>/SKILL.md`: where a skill of that name is exported. */
export function skillFilePath(name: string, root: string = SKILLS_ROOT): string {
  return `${root}/${name}/${SKILL_FILE}`;
}

/** The skill name of a path `<root>/<name>/SKILL.md`, or null for any other path. */
export function skillNameOfPath(path: string, root: string = SKILLS_ROOT): string | null {
  const prefix = `${root}/`;
  if (!path.startsWith(prefix) || !path.endsWith(`/${SKILL_FILE}`)) return null;
  const name = path.slice(prefix.length, path.length - SKILL_FILE.length - 1);
  return isProjectDocName(name) ? name : null;
}

/**
 * A skill name made from a file name or a title: lower case, letters and digits of any script folded to ASCII where
 * they have a plain form, every other run of characters one dash, at most 64 characters. Null when nothing is left
 * (a file named `---.md`).
 */
export function skillNameFrom(text: string): string | null {
  const base = text.replace(/\.(md|markdown|txt)$/i, '');
  const name = plainLetters(base)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 64)
    .replace(/(?<!-)-+$/, '');
  return isProjectDocName(name) ? name : null;
}

/**
 * A file's name without its extension, its dashes, underscores and white space made single spaces and its first
 * letter in upper case: the title of an uploaded skill whose text has no heading (`write-api-errors.md` → "Write api
 * errors").
 */
export function skillTitleFromFileName(fileName: string): string {
  const title = fileName.replace(/\.(md|markdown|txt)$/i, '').replace(/[\s_-]+/g, ' ').trim();
  if (!title) return 'Untitled';
  return (title[0]!.toUpperCase() + title.slice(1)).slice(0, 200);
}

/**
 * The title of an uploaded skill: the text of its first level-one heading (`# Write API errors`) before any code
 * fence, when it is one line of at most 200 characters; else the file's name (`skillTitleFromFileName`).
 */
export function skillTitleOf(markdown: string, fileName: string): string {
  for (const line of bodyOfMarkdown(markdown).split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) break;
    const heading = /^#[ \t]+(?![ \t](?!$))(.*?(?![ \t]).|.)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (!heading) continue;
    const text = heading[1]!.trim();
    if (text && text.length <= 200 && !/[\u0000-\u001f\u007f]/.test(text)) return text;
    break;
  }
  return skillTitleFromFileName(fileName);
}

/** What a browser, Windows and macOS put behind the name of a file that is there already: ` (1)`, ` 2`, ` - Copy`, ` copy 2`. */
const COPY_MARKS = /(?:[ _]?\(\d{1,3}\)|[ _-]{1,3}(?:copy|kopie|copie|copia)(?: ?\d{1,3})?|[ -]\d{1,3})$/i;

/**
 * The names an uploaded file had before programs wrote behind them: `name` without the `.txt` that an editor of Windows adds
 * (`price-check.md.txt`), and `original` also without what tells a second copy (`SKILL (1).md`). A copy's number can as well be a
 * part of its name (`step 2.md`), so `original` is for who knows more of the file.
 */
export function skillFileNames(fileName: string): { name: string; original: string } {
  const name = fileName.replace(/(?<=.\.(?:md|markdown))\.txt$/i, '');
  const [, base = name, end = ''] = /^(.*?)(\.(?:md|markdown|txt))$/i.exec(name) ?? [];
  let original = base;
  // ` - Copy (2)` are two of them
  for (let n = 0; n < 2; n++) original = original.replace(COPY_MARKS, '');
  return { name, original: original.trim() === '' ? name : `${original}${end}` };
}

/** Three hyphens, or what a program for letters makes of them. */
const FENCE = /^[-\u2010-\u2015]{1,3}[ \t]*$/;
const KEY_LINE = /^(?:(?:name|description|category|rules)[ \t]*:|[\w-]+[ \t]*:|[ \t]+\S|-[ \t]+\S|#|[ \t]*$)/;
const MAX_FENCED_LINES = 100;

/**
 * The text of an uploaded file with its front matter where it is looked for. An empty line before it, or hyphens that a program for
 * letters made into one long dash, would turn the skill's name and description into ordinary text. Any other text stays as it is.
 */
export function skillTextOfFile(markdown: string): string {
  const lines = markdown.replace(/^\uFEFF/, '').split('\n');
  const bare = (line: string | undefined) => (line ?? '').replace(/\r$/, '');
  const from = lines.findIndex((line) => line.trim() !== '');
  if (from < 0 || !FENCE.test(bare(lines[from])) || (from === 0 && bare(lines[0]).startsWith('---'))) return markdown;
  const length = lines.slice(from + 1, from + 1 + MAX_FENCED_LINES).findIndex((line) => FENCE.test(bare(line)));
  const inside = length < 0 ? [] : lines.slice(from + 1, from + 1 + length);
  if (!inside.every((line) => KEY_LINE.test(bare(line))) || !inside.some((line) => /^(?:name|description)[ \t]*:/.test(line))) return markdown;
  const end = lines[from]!.endsWith('\r') ? '\r' : '';
  // a value in the quotes of a letter is in quotes all the same
  const values = inside.map((line) => line.replace(/^([\w-]+[ \t]*:[ \t]*)[“”„]([^"“”„\\]*)[“”]([ \t]*\r?)$/, '$1"$2"$3'));
  return [`---${end}`, ...values, `---${end}`, ...lines.slice(from + 2 + length)].join('\n');
}

/** Whether a file of this name may be uploaded as a skill (`.md` or `.txt`). */
export function isSkillUploadFileName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return SKILL_UPLOAD_EXTENSIONS.some((ext) => lower.endsWith(ext)) && lower.length > 3;
}

/** What a skill's front matter says, as the agent and the export read it. */
export interface SkillFrontMatter {
  /** `name:` as written (the document's own name is what counts: the export writes it here). */
  name: string | null;
  description: string | null;
  /** The category, {@link DEFAULT_SKILL_CATEGORY} when none is written (and when an unknown one is: see `unknownCategory`). */
  category: SkillCategory;
  /** A `category:` that is none of {@link SKILL_CATEGORIES}, cut to 100 characters. */
  unknownCategory?: string;
  /**
   * SSK-2.2: the actions `rules:` names that the app knows, each once, in {@link SKILL_RULE_ACTIONS} order; null when the
   * front matter has no `rules` key (a writing-rules skill then holds its default: {@link skillRulesOf}).
   */
  rules: SkillRuleAction[] | null;
  /** SSK-2.2: what `rules:` names that is no action the app knows (each cut to 100 characters, at most 10). */
  unknownRules?: string[];
  /** CWK-7: how hard its work is; absent: it does not say (or says something else). */
  model?: SkillModelWord;
  /** Why the front matter cannot be read as YAML or edited (`steering/front-matter-rules.ts`); null when it can. */
  problem: FrontMatterProblem | null;
}

/** CWK-7: how hard the work of a skill is, as its front matter says it (`model_word: strong`); without the line the app decides by the work. */
export type SkillModelWord = 'strong' | 'quick';
/** Not `model`: that key names a model in the skills of other tools, and one of those would be asked for a model called "strong". */
export const SKILL_MODEL_KEY = 'model_word';
const isSkillModelWord = (value: unknown): value is SkillModelWord => value === 'strong' || value === 'quick';

const UNKNOWN_CATEGORY_MAX_CHARS = 100;

/** The top-level keys of front matter that parses and that the panel may edit, as plain values; null when it may not be read so. */
function frontMatterValues(raw: string): Record<string, unknown> | null {
  if (frontMatterProblem(raw) !== null) return null;
  const doc = parseDocument(raw, { uniqueKeys: true });
  if (doc.contents === null) return {};
  if (!isMap(doc.contents)) return null;
  const value = doc.toJS({ maxAliasCount: FRONT_MATTER_MAX_ALIAS_COUNT }) as unknown;
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/** A `category:` line of front matter that does not parse as YAML (read leniently, as the steering parser reads its keys). */
const CATEGORY_LINE = /^category:[ \t]*(?![ \t])["']?((?:[^"'#\r\n \t]|[ \t]+(?![ \t#\r\n]|$))*)["']?[ \t]*(?:#.*)?$/m;

/** SSK-2.2: a `rules:` line of front matter that does not parse as YAML: `rules: [a, b]` or `rules: a` (read leniently). */
const RULES_LINE = /^rules:[ \t]*(?:(?:\[([^\]\r\n]*)\]|([^\s#\[\]]+))[ \t]*)?(?:#.*)?$/m;

const RULE_VALUES_MAX = 10;
const UNKNOWN_RULE_MAX_CHARS = 100;

/** SSK-2.2: the known and unknown actions of a `rules` value (a list of strings, or one string; an empty value names none). */
function rulesOfValue(value: unknown): { rules: SkillRuleAction[]; unknown: string[] } {
  const items = value === null || value === undefined ? [] : Array.isArray(value) ? value : [value];
  const known = new Set<SkillRuleAction>();
  const unknown: string[] = [];
  for (const item of items) {
    const word = typeof item === 'string' ? item.trim() : typeof item === 'number' || typeof item === 'boolean' ? String(item) : JSON.stringify(item) ?? '';
    if (!word) continue;
    if (isSkillRuleAction(word)) known.add(word);
    else if (unknown.length < RULE_VALUES_MAX && !unknown.includes(word)) unknown.push([...word].slice(0, UNKNOWN_RULE_MAX_CHARS).join(''));
  }
  return { rules: SKILL_RULE_ACTIONS.filter((a) => known.has(a)), unknown };
}

/** SSK-2.2: the `rules` of front matter that is not YAML, from a one-line `rules:`; null without one that can be read so. */
function lenientRules(raw: string): unknown {
  const m = RULES_LINE.exec(raw);
  if (!m || (m[1] === undefined && m[2] === undefined)) return null;
  if (m[1] !== undefined) return m[1].split(',').map((w) => w.trim().replace(/^["']|["']$/g, ''));
  return [m[2]!.replace(/^["']|["']$/g, '')];
}

/**
 * The front matter of a skill's Markdown. Only `name`, `description`, `category`, `rules` and `model_word` are read; other keys are
 * kept in the text but never reach the agent. Front matter that is not YAML is read leniently (the steering parser's
 * `key: value` lines), front matter too large or complex to parse is not read at all; both say so in `problem`.
 */
export function readSkillFrontMatter(markdown: string): SkillFrontMatter {
  const raw = frontMatterOfMarkdown(markdown);
  if (raw === null) return { name: null, description: null, category: DEFAULT_SKILL_CATEGORY, rules: null, problem: null };
  const problem = frontMatterProblem(raw);
  let name: string | null = null;
  let description: string | null = null;
  let category: string | null = null;
  let rulesValue: unknown = undefined;
  let hasRules = false;
  let model: string | undefined;
  if (problem === null) {
    const values = frontMatterValues(raw) ?? {};
    name = text(values.name);
    description = text(values.description);
    category = text(values.category);
    hasRules = Object.hasOwn(values, 'rules');
    rulesValue = values.rules;
    model = text(values[SKILL_MODEL_KEY])?.toLowerCase();
  } else if (problem === 'invalid') {
    // what the desktop would read from it: the lenient `key: value` lines
    const parsed = parseSteeringContent(`---\n${raw}\n---\n`);
    name = parsed.name ?? null;
    description = parsed.description ?? null;
    category = text(CATEGORY_LINE.exec(raw)?.[1]);
    rulesValue = lenientRules(raw);
    hasRules = rulesValue !== null;
  }
  const read = hasRules ? rulesOfValue(rulesValue) : null;
  const out: SkillFrontMatter = { name, description, category: isSkillCategory(category) ? category : DEFAULT_SKILL_CATEGORY, rules: read ? read.rules : null, problem };
  if (category !== null && !isSkillCategory(category)) out.unknownCategory = category.slice(0, UNKNOWN_CATEGORY_MAX_CHARS);
  if (read && read.unknown.length > 0) out.unknownRules = read.unknown;
  if (isSkillModelWord(model)) out.model = model;
  return out;
}

/**
 * SSK-2.2: the actions a skill is tied to: what its front matter's `rules` names, or, without a `rules` key, a
 * writing-rules skill's default ({@link WRITING_RULES_DEFAULT_RULES}; `source` is its `skill_source`). Front matter too
 * large or complex to read ties the skill to nothing it cannot read.
 */
export function skillRulesOf(fm: Pick<SkillFrontMatter, 'rules'>, source: string | null | undefined): SkillRuleAction[] {
  if (fm.rules !== null) return fm.rules;
  const fallback = source ? WRITING_RULES_DEFAULT_RULES[source] : undefined;
  return fallback ? [fallback] : [];
}

/** AGT-3: what the Specs agent follows of a skill: its text without the front matter, trimmed. */
export function skillInstructionsOf(markdown: string): string {
  return bodyOfMarkdown(markdown).trim();
}

/** Why a skill's front matter would not work as the team means it. */
export type SkillIssue = 'description_required' | 'description_too_long' | 'category_unknown' | 'front_matter_invalid' | 'rules_unknown';

export const SKILL_ISSUES: readonly SkillIssue[] = ['description_required', 'description_too_long', 'category_unknown', 'front_matter_invalid', 'rules_unknown'];

/**
 * What would not work in a skill's front matter: no description (the agent cannot tell when to use it), one too long,
 * an unknown category, front matter that is not YAML, a `rules` entry that is no action the app knows (SSK-2.2).
 */
export function skillIssues(fm: SkillFrontMatter): SkillIssue[] {
  const issues: SkillIssue[] = [];
  if (fm.problem !== null) issues.push('front_matter_invalid');
  if (!fm.description) issues.push('description_required');
  else if ([...fm.description].length > MAX_SKILL_DESCRIPTION_CHARS) issues.push('description_too_long');
  if (fm.unknownCategory !== undefined) issues.push('category_unknown');
  if (fm.unknownRules !== undefined) issues.push('rules_unknown');
  return issues;
}

/** The fields of a skill's front matter that the app writes. */
export interface SkillFrontMatterFields {
  name: string;
  description: string;
  category: SkillCategory;
  /** SSK-2.2: written as `rules: [a, b]` when set (null or absent: no `rules` line). */
  rules?: readonly SkillRuleAction[] | null;
}

/** SSK-2.2: a `rules` value as front matter writes it: a flow list in {@link SKILL_RULE_ACTIONS} order (`[]` for none). */
export function skillRulesText(rules: readonly SkillRuleAction[]): string {
  return `[${SKILL_RULE_ACTIONS.filter((a) => rules.includes(a)).join(', ')}]`;
}

function frontMatterLines(fields: SkillFrontMatterFields): string[] {
  const lines = [`name: ${fields.name}`];
  const description = fields.description.replace(/\s+/g, ' ').trim();
  lines.push(`description: ${yamlString(description)}`);
  lines.push(`category: ${fields.category}`);
  if (fields.rules) lines.push(`rules: ${skillRulesText(fields.rules)}`);
  return lines;
}

/**
 * New front matter with only the skill's keys (`name`, `description`, `category`, and `rules` when given), without the
 * `---` lines: what the Skill tab writes over front matter it cannot edit (not YAML, too large or complex), so the
 * skill can be fixed in the browser. Other keys and comments are not kept.
 */
export function skillFrontMatterText(fields: SkillFrontMatterFields): string {
  return frontMatterLines(fields).join('\n');
}

/**
 * The Markdown a new skill starts with: its front matter, its title, and three sections with a line of guidance each
 * (when to use it, the instructions, an example), which the team replaces.
 */
export function newSkillMarkdown(fields: SkillFrontMatterFields, title: string): string {
  const heading = title.replace(/\s+/g, ' ').trim() || 'Untitled';
  return [
    '---',
    ...frontMatterLines(fields),
    '---',
    '',
    `# ${heading}`,
    '',
    '_What this skill is for, in a sentence or two. The agent reads the description above to decide when to use it._',
    '',
    '## When to use it',
    '',
    '_The requests and situations this skill is for, and those it is not for._',
    '',
    '## Instructions',
    '',
    '_The steps the agent follows, in order, and the rules it keeps._',
    '',
    '## Example',
    '',
    '_A short example of a good result._',
    '',
  ].join('\n');
}

/** The front matter of an uploaded file cannot be read, so the skill cannot be made from it as written. */
export class SkillFrontMatterInvalid extends Error {
  constructor(readonly problem: FrontMatterProblem) {
    super(`The front matter of the file cannot be read (${problem}).`);
    this.name = 'SkillFrontMatterInvalid';
  }
}

/**
 * The text of a skill with `name`, `description` and `category` set in its front matter, its other keys, their order
 * and comments kept, and its body as it was. Text without front matter gets one. An uploaded `SKILL.md` keeps its own
 * description and category when it has them (`keep`); the export writes the document's own name. Throws
 * {@link SkillFrontMatterInvalid} for front matter that is not YAML or too large or complex to edit.
 */
export function withSkillFrontMatter(markdown: string, fields: SkillFrontMatterFields, keep: { description?: boolean; category?: boolean } = {}): string {
  const raw = frontMatterOfMarkdown(markdown);
  const body = bodyOfMarkdown(markdown).replace(/^\r?\n/, '');
  if (raw === null) return `---\n${frontMatterLines(fields).join('\n')}\n---\n\n${body}`;
  const problem = frontMatterProblem(raw);
  if (problem !== null) throw new SkillFrontMatterInvalid(problem);
  const doc = parseDocument(raw, { uniqueKeys: true });
  if (doc.contents !== null && !isMap(doc.contents)) throw new SkillFrontMatterInvalid('invalid');
  const values = frontMatterValues(raw) ?? {};
  doc.set('name', fields.name);
  if (!(keep.description && text(values.description) !== null)) doc.set('description', fields.description.replace(/\s+/g, ' ').trim());
  if (!(keep.category && isSkillCategory(text(values.category)))) doc.set('category', fields.category);
  const yaml = doc.toString({ lineWidth: 0 }).replace(/(?<!\n)\n+$/, '');
  return `---\n${yaml}\n---\n\n${body}`;
}

/**
 * A skill's text as it is exported to `<skills root>/<name>/SKILL.md` (SSK-1 step 5): its front matter's `name` set to
 * the skill's name (its folder, which the desktop app requires the file to repeat), everything else as written. Text
 * whose name is already right comes back unchanged, byte for byte; text without front matter gets `name` alone; front
 * matter that is not YAML, or too large or complex to edit, is left as it is (the Checks tab reports it).
 */
export function skillExportText(markdown: string, name: string): string {
  const raw = frontMatterOfMarkdown(markdown);
  if (raw === null) return `---\nname: ${isProjectDocName(name) ? name : yamlString(name)}\n---\n\n${bodyOfMarkdown(markdown).replace(/^\r?\n/, '')}`;
  if (frontMatterProblem(raw) !== null) return markdown;
  const doc = parseDocument(raw, { uniqueKeys: true });
  if (doc.errors.length > 0 || (doc.contents !== null && !isMap(doc.contents))) return markdown;
  if (text(frontMatterValues(raw)?.name) === name) return markdown;
  const current = isMap(doc.contents) ? doc.get('name', true) : undefined;
  if (current && typeof current === 'object' && 'value' in current && typeof (current as { value: unknown }).value === 'string') (current as { value: string }).value = name;
  else doc.set('name', name);
  const yaml = doc.toString({ lineWidth: 0 }).replace(/(?<!\n)\n+$/, '');
  return `---\n${yaml}\n---\n${bodyOfMarkdown(markdown)}`;
}

/**
 * The front matter text of a skill (as the editor's `frontMatter` node holds it) with `name` set to the skill's name,
 * everything else kept: the Skill tab's fix for a name line a rename left behind. Throws {@link SkillFrontMatterInvalid}
 * for front matter that is not YAML or too large or complex to edit.
 */
export function setSkillFrontMatterName(raw: string | null, name: string): string {
  const problem = frontMatterProblem(raw);
  if (problem !== null) throw new SkillFrontMatterInvalid(problem);
  const exported = skillExportText(`---\n${raw ?? ''}\n---\n`, name);
  return frontMatterOfMarkdown(exported) ?? `name: ${name}`;
}

/**
 * The front matter text of a skill (without its `---` lines and final line break, as the editor's `frontMatter` node
 * holds it) with `description` and `category` set: the Skill tab's change. Other keys, their order and comments stay;
 * a scalar keeps its quotes when only its value changes. Throws {@link SkillFrontMatterInvalid} for front matter that
 * is not YAML or too large or complex to edit.
 */
export function setSkillFrontMatterFields(raw: string | null, fields: { description: string; category: SkillCategory }): string {
  const problem = frontMatterProblem(raw);
  if (problem !== null) throw new SkillFrontMatterInvalid(problem);
  const doc = parseDocument(raw ?? '', { uniqueKeys: true });
  if (doc.contents !== null && !isMap(doc.contents)) throw new SkillFrontMatterInvalid('invalid');
  const put = (key: string, value: string) => {
    const current = isMap(doc.contents) ? doc.get(key, true) : undefined;
    if (current && typeof current === 'object' && 'value' in current && typeof (current as { value: unknown }).value === 'string') {
      (current as { value: string }).value = value;
      return;
    }
    doc.set(key, value);
  };
  put('description', fields.description.replace(/\s+/g, ' ').trim());
  put('category', fields.category);
  return doc.toString({ lineWidth: 0 }).replace(/(?<!\n)\n+$/, '');
}

/**
 * SSK-2.2: the front matter text of a skill (as the editor's `frontMatter` node holds it) with `rules` set to `rules`, a
 * flow list in {@link SKILL_RULE_ACTIONS} order (`rules: []` for none, which also unties a writing-rules skill from its
 * default): the Rules dialog's change. Other keys, their order and comments stay. Throws {@link SkillFrontMatterInvalid}
 * for front matter that is not YAML or too large or complex to edit.
 */
export function setSkillFrontMatterRules(raw: string | null, rules: readonly SkillRuleAction[]): string {
  const problem = frontMatterProblem(raw);
  if (problem !== null) throw new SkillFrontMatterInvalid(problem);
  const doc = parseDocument(raw ?? '', { uniqueKeys: true });
  if (doc.contents !== null && !isMap(doc.contents)) throw new SkillFrontMatterInvalid('invalid');
  const node = doc.createNode(SKILL_RULE_ACTIONS.filter((a) => rules.includes(a)), { flow: true });
  doc.set('rules', node);
  return doc.toString({ lineWidth: 0 }).replace(/(?<!\n)\n+$/, '');
}

/** CWK-7: the front matter text of a skill with its `model_word` line, or without one (null: the app decides by the work). As the others: the rest stays. */
export function setSkillFrontMatterModel(raw: string | null, word: SkillModelWord | null): string {
  const problem = frontMatterProblem(raw);
  if (problem !== null) throw new SkillFrontMatterInvalid(problem);
  const doc = parseDocument(raw ?? '', { uniqueKeys: true });
  if (doc.contents !== null && !isMap(doc.contents)) throw new SkillFrontMatterInvalid('invalid');
  if (word) doc.set(SKILL_MODEL_KEY, word);
  else doc.delete(SKILL_MODEL_KEY);
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false }).replace(/(?<!\n)\n+$/, '');
}
