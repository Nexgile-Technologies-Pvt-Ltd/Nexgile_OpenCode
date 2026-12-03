/**
 * Project documents of the Specs product (SPC-08 step 1): the product overview set and the steering documents a
 * project keeps next to its specs, with Nexgile's own starter text. Pure, so the desktop app can offer the same set.
 *
 * Every template starts with steering front matter, so the file SPC-13 exports to `<steering_root>/<name>.md` is a
 * valid steering file: the three steering documents are `inclusion: always` (the desktop's foundation files, in every
 * agent turn), the four product documents `inclusion: manual` (read when a chat names them with `#name`).
 */
import { MAX_STEERING_FILE_BYTES } from './steering/front-matter.ts';
import type { SteeringInclusion } from './steering/types.ts';

/** The kinds of project-level document this module creates (system design documents are SPC-09's). */
export type ProjectDocKind = 'product' | 'steering';

export const PROJECT_DOC_KINDS: readonly ProjectDocKind[] = ['product', 'steering'];

/** A project document's name: its file name in the repository without `.md` (the spec name rule). */
export const PROJECT_DOC_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isProjectDocName(value: string): boolean {
  return PROJECT_DOC_NAME_PATTERN.test(value);
}

/** Product and steering documents hold at most this many UTF-8 bytes of Markdown, so the desktop never cuts an exported file. */
export const MAX_PROJECT_DOC_BYTES = MAX_STEERING_FILE_BYTES;

/** Characters of one steering document's body that reach an agent turn (the desktop's `STEERING_FILE_MAX_CHARS`). */
export const STEERING_FILE_MAX_CHARS = 16_000;

/** Characters of all `always` steering documents that reach one agent turn (the desktop's `STEERING_TURN_MAX_CHARS`). */
export const STEERING_TURN_MAX_CHARS = 32_000;

/**
 * The characters of a steering body that count against `STEERING_FILE_MAX_CHARS`: the desktop's
 * `renderSteeringFileForPrompt` drops the leading blank lines and the trailing white space, then counts UTF-16 units.
 */
export function steeringPromptChars(body: string): number {
  return body.replace(/^\s*\n/, '').replace(/\s+$/, '').length;
}

/** Whether a document of this inclusion is added to a chat without being named (`always`, or `fileMatch` for a matching file). */
export function reachesChatsUnnamed(inclusion: SteeringInclusion): boolean {
  return inclusion === 'always' || inclusion === 'fileMatch';
}

/** Most product and steering documents one project may hold. */
export const MAX_PROJECT_DOCS_PER_PROJECT = 200;

export interface StarterProjectDoc {
  name: string;
  kind: ProjectDocKind;
  title: string;
  inclusion: SteeringInclusion;
  /** The second-level headings, in order. */
  sections: readonly string[];
  /** The whole Markdown the document starts with. */
  markdown: string;
}

interface Section {
  heading: string;
  /** One line of guidance under the heading. */
  hint: string;
}

function render(title: string, inclusion: SteeringInclusion, intro: string, sections: readonly Section[], tail = ''): string {
  const parts = [`---\ninclusion: ${inclusion}\n---\n`, `# ${title}\n`, `${intro}\n`];
  for (const s of sections) parts.push(`## ${s.heading}\n`, `${s.hint}\n`);
  if (tail) parts.push(tail);
  return parts.join('\n');
}

const MEASURES_TABLE = [
  '| Measure | Today | Target | How it is measured |',
  '| --- | --- | --- | --- |',
  '| _Name a measure._ | _Its value now._ | _The value to reach._ | _Where the number comes from._ |',
  '',
].join('\n');

function starter(name: string, kind: ProjectDocKind, title: string, inclusion: SteeringInclusion, intro: string, sections: readonly Section[], tail = ''): StarterProjectDoc {
  return { name, kind, title, inclusion, sections: sections.map((s) => s.heading), markdown: render(title, inclusion, intro, sections, tail) };
}

/** The starter set, in the order the Product page lists it: the three steering documents, then the four product documents. */
export const STARTER_PROJECT_DOCS: readonly StarterProjectDoc[] = Object.freeze([
  starter('product', 'steering', 'Product', 'always', '_What every change in this project should serve. Coding agents read this document in every chat._', [
    { heading: 'Purpose', hint: '_What the product does, and the problem it solves._' },
    { heading: 'Users', hint: '_Who uses it, and what they need from it._' },
    { heading: 'Key features', hint: '_The main capabilities, one per line._' },
    { heading: 'Goals and non-goals', hint: '_What the product optimises for, and what is deliberately out of scope._' },
  ]),
  starter('tech', 'steering', 'Technology', 'always', '_The technical ground rules. Coding agents read this document in every chat._', [
    { heading: 'Stack', hint: '_Languages, frameworks, services and the versions that matter._' },
    { heading: 'Commands', hint: '_How to install, build, test and run the project._' },
    { heading: 'Conventions', hint: '_Coding style, testing expectations, and libraries to prefer or avoid._' },
  ]),
  starter('structure', 'steering', 'Project structure', 'always', '_Where things live in the code. Coding agents read this document in every chat._', [
    { heading: 'Top-level layout', hint: '_Each top-level folder and what it holds._' },
    { heading: 'Where things go', hint: '_Where new modules, tests and assets belong, naming conventions, and import rules._' },
  ]),
  starter('problem', 'product', 'Problem and goals', 'manual', '_Why this work matters now. A chat reads it when it names #problem._', [
    { heading: 'The problem today', hint: '_What goes wrong or takes too long, in the words of the people who live with it._' },
    { heading: 'Who has it', hint: '_The people or teams affected, and how often._' },
    { heading: 'What changes when it is solved', hint: '_What those people can do afterwards that they cannot do now._' },
    { heading: 'Goals for this release', hint: '_The outcomes this release commits to, each one checkable._' },
  ]),
  starter('users', 'product', 'Users and journeys', 'manual', '_Who the product is for. A chat reads it when it names #users._', [
    { heading: 'Kinds of users', hint: '_Each kind of user, with what they are trying to get done._' },
    { heading: 'Main journeys', hint: '_The steps each kind of user takes, from start to finish._' },
    { heading: 'What each one needs', hint: '_What each kind of user needs from the product to succeed._' },
  ]),
  starter('measures', 'product', 'Measures of success', 'manual', '_How the team will know the product works. A chat reads it when it names #measures._', [], MEASURES_TABLE),
  starter('constraints', 'product', 'Constraints and non-goals', 'manual', '_The limits every design must respect. A chat reads it when it names #constraints._', [
    { heading: 'Technical constraints', hint: '_Platforms, performance budgets, dependencies and systems that cannot change._' },
    { heading: 'Rules and policies', hint: '_Legal, security, privacy and company rules that apply._' },
    { heading: 'Non-goals', hint: '_What this product will not do, so nobody builds it by accident._' },
  ]),
]);

/** The starter document of that name, if there is one. */
export function starterProjectDoc(name: string): StarterProjectDoc | undefined {
  return STARTER_PROJECT_DOCS.find((d) => d.name === name);
}

/**
 * The Markdown a new project document starts with: the starter text of `template` when it names one of the starter
 * set (whatever its own name), else steering front matter (`always` for steering, `manual` for product) and its title.
 */
export function newProjectDocMarkdown(kind: ProjectDocKind, title: string, template?: string): string {
  const fromTemplate = template !== undefined ? starterProjectDoc(template) : undefined;
  if (fromTemplate) return fromTemplate.markdown;
  const inclusion: SteeringInclusion = kind === 'steering' ? 'always' : 'manual';
  const heading = title.replace(/\s+/g, ' ').trim() || 'Untitled';
  return `---\ninclusion: ${inclusion}\n---\n\n# ${heading}\n`;
}
