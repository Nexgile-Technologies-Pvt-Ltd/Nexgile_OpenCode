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
import { renderTemplate } from './template-render.ts';

/** The kinds of product and steering document (system design documents, SPC-09, are below). */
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
 * DOC-5: with `projectTemplate` (the project's own template of that starter document), that text with `{{title}}`
 * filled in instead.
 */
export function newProjectDocMarkdown(kind: ProjectDocKind, title: string, template?: string, projectTemplate?: string): string {
  const fromTemplate = template !== undefined ? starterProjectDoc(template) : undefined;
  if (fromTemplate && projectTemplate !== undefined) return renderTemplate(projectTemplate, { title: title.replace(/\s+/g, ' ').trim() || fromTemplate.title });
  if (fromTemplate) return fromTemplate.markdown;
  const inclusion: SteeringInclusion = kind === 'steering' ? 'always' : 'manual';
  const heading = title.replace(/\s+/g, ' ').trim() || 'Untitled';
  return `---\ninclusion: ${inclusion}\n---\n\n# ${heading}\n`;
}

// ---- system design documents (SPC-09) ----

/** Most live system design documents one project may hold. */
export const MAX_DESIGN_DOCS_PER_PROJECT = 200;

/** What a system design document describes: the whole system, one service, or one module inside a service. */
export type DesignScope = 'overview' | 'service' | 'module';

export const DESIGN_SCOPES: readonly DesignScope[] = ['overview', 'service', 'module'];

export function isDesignScope(value: unknown): value is DesignScope {
  return typeof value === 'string' && (DESIGN_SCOPES as readonly string[]).includes(value);
}

/** The front matter `kind` of a system design document, which SPC-13's import reads to tell it from a steering file. */
export const SYSTEM_DESIGN_FRONT_MATTER_KIND = 'system-design';

interface DesignSection {
  heading: string;
  /** The Markdown under the heading. */
  body: string;
}

const diagram = (lines: readonly string[]): string => ['```mermaid', ...lines, '```'].join('\n');

const DESIGN_TEMPLATES: Readonly<Record<DesignScope, { intro: string; sections: readonly DesignSection[] }>> = {
  overview: {
    intro: '_The whole system at a glance: who uses it, the services it is made of, and where its data lives._',
    sections: [
      { heading: 'Context', body: '_Who and what uses the system, and what they need from it._' },
      {
        heading: 'Services',
        body: [
          '| Service | Responsibility | Technology | Owner |',
          '| --- | --- | --- | --- |',
          '| _Name a service._ | _What it does._ | _Language, framework, platform._ | _The team that runs it._ |',
        ].join('\n'),
      },
      { heading: 'Data stores', body: '_Each database, queue and bucket: what it holds, and which service writes it._' },
      { heading: 'Outside systems', body: '_The systems this one calls or is called by, and what crosses the boundary._' },
      { heading: 'Diagram', body: diagram(['flowchart LR', '  users([Users]) --> web[Web app]', '  web --> api[API]', '  api --> db[(Database)]']) },
      { heading: 'Decisions', body: '_The choices that shaped the system: each with why it was made, and when._' },
    ],
  },
  service: {
    intro: '_One service: what it is responsible for, how others talk to it, and how it is run._',
    sections: [
      { heading: 'Responsibility', body: '_What this service does, and what it leaves to others._' },
      { heading: 'Interfaces', body: '_The APIs it serves and the events it publishes or reads, with links to where they are defined._' },
      { heading: 'Data it owns', body: '_The tables, buckets and queues only this service writes._' },
      { heading: 'Depends on', body: '_The services and outside systems it calls, and what it does when each is down._' },
      { heading: 'Running it', body: '_How it is deployed and scaled, and the alerts that call someone._' },
      { heading: 'Diagram', body: diagram(['flowchart LR', '  client([Caller]) --> service[This service]', '  service --> store[(Its data)]']) },
    ],
  },
  module: {
    intro: '_One module inside a service: what it does, what others may use, and where its code is._',
    sections: [
      { heading: 'Responsibility', body: '_What this module does, and what it deliberately does not._' },
      { heading: 'Public interface', body: '_The functions, types or endpoints other code may use._' },
      { heading: 'Where it lives', body: '_Links to its folders and main files in the repository._' },
      { heading: 'Used by', body: '_The modules and services that call it._' },
      { heading: 'Tests', body: '_Where its tests live, and what they cover._' },
    ],
  },
};

/** The second-level headings of a scope's template, in order. */
export function designTemplateSections(scope: DesignScope): readonly string[] {
  return DESIGN_TEMPLATES[scope].sections.map((s) => s.heading);
}

/**
 * The Markdown a new system design document starts with: front matter `inclusion: manual` (so the desktop reads it only
 * when a chat names it, never in every turn), `kind: system-design` and `scope`, then the title and the scope's sections.
 * DOC-5: with `projectTemplate` (the project's own template of the scope), that text with `{{title}}` filled in instead.
 */
export function newDesignDocMarkdown(scope: DesignScope, title: string, projectTemplate?: string): string {
  const template = DESIGN_TEMPLATES[scope];
  const heading = title.replace(/\s+/g, ' ').trim() || 'Untitled';
  if (projectTemplate !== undefined) return renderTemplate(projectTemplate, { title: heading });
  const parts = [`---\ninclusion: manual\nkind: ${SYSTEM_DESIGN_FRONT_MATTER_KIND}\nscope: ${scope}\n---\n`, `# ${heading}\n`, `${template.intro}\n`];
  for (const s of template.sections) parts.push(`## ${s.heading}\n`, `${s.body}\n`);
  return parts.join('\n');
}

/** Where a system design document is exported when no path is given: `<steering_root>/design-<name>.md`. */
export function defaultDesignExportPath(steeringRoot: string, name: string): string {
  return `${steeringRoot}/design-${name}.md`;
}

const FRONT_MATTER_BLOCK = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const yamlValue = (key: string) => new RegExp(`^${key}:[ \\t]*(["']?)([A-Za-z0-9_-]+)\\1[ \\t]*(?:#.*)?$`, 'm');

/**
 * What a file's front matter says about system design (SPC-13's import): whether `kind` is `system-design`, and its
 * `scope` when it is one of the three. Reads only those two top-level keys, line by line, so any text is cheap.
 */
export function designFrontMatterOf(markdown: string): { systemDesign: boolean; scope: DesignScope | null } {
  const block = FRONT_MATTER_BLOCK.exec(markdown.slice(0, 64 * 1024))?.[1];
  if (block === undefined) return { systemDesign: false, scope: null };
  const kind = yamlValue('kind').exec(block)?.[2];
  const scope = yamlValue('scope').exec(block)?.[2];
  return { systemDesign: kind === SYSTEM_DESIGN_FRONT_MATTER_KIND, scope: isDesignScope(scope) ? scope : null };
}
