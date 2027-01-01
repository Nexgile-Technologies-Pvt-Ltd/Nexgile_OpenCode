/**
 * Project documents of the Specs product (SPC-08 step 1): the product overview set and the steering documents a
 * project keeps next to its specs, with Nexgile's own starter text. Pure, so the desktop app can offer the same set.
 *
 * Every template starts with steering front matter, so the file SPC-13 exports to `<steering_root>/<name>.md` is a
 * valid steering file: the three steering documents are `inclusion: always` (the desktop's foundation files, in every
 * agent turn), the four product documents `inclusion: manual` (read when a chat names them with `#name`).
 */
import { plainHeading } from './plain-heading.ts';
import { MAX_STEERING_FILE_BYTES } from './steering/front-matter.ts';
import type { SteeringInclusion } from './steering/types.ts';
import { renderTemplate } from './template-render.ts';
import type { SpecLanguage } from './ears-languages.ts';
import { plainLetters } from './plain-letters.ts';
import { besideDeviceNames } from './spec-names.ts';
import { TRANSLATED_DESIGN_TEMPLATES } from './project-doc-texts.ts';

/** The kinds of product and steering document (system design documents, SPC-09, are below). */
export type ProjectDocKind = 'product' | 'steering';

export const PROJECT_DOC_KINDS: readonly ProjectDocKind[] = ['product', 'steering'];

/** A project document's name: its file name in the repository without `.md` (the spec name rule). */
export const PROJECT_DOC_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isProjectDocName(value: string): boolean {
  return PROJECT_DOC_NAME_PATTERN.test(value);
}

/** A project document's name made from its title: lower-case letters, digits and dashes (null when nothing is left, as for a title in another script). */
export function projectDocNameOf(title: string): string | null {
  const name = plainLetters(title)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|(?<!-)-+$/g, '')
    .slice(0, 64)
    .replace(/(?<!-)-+$/, '');
  return isProjectDocName(name) ? besideDeviceNames(name) : null;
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
  return body.replace(/^\s*\n/, '').trimEnd().length;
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

/** The starter document that `text`, a name or a title, stands for: `problem`, "Problem and goals" and `problem-and-goals` are one. */
export function starterProjectDocCalled(text: string): StarterProjectDoc | undefined {
  const name = projectDocNameOf(text);
  return name === null ? undefined : STARTER_PROJECT_DOCS.find((d) => d.name === name || projectDocNameOf(d.title) === name);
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
export const MAX_DESIGN_DOCS_PER_PROJECT = 1_000;

/**
 * What a system design document describes: the whole system, one service, one module inside a service, one decision
 * (DOC-3: the project's decision log), a category the project added (DOC-3: a name and a starting text, such as
 * "Integrations"; the document's `design_category_id` says which), or how one feature works inside (MAP-4: the document's
 * `design_feature_id` says which feature; a feature has at most one).
 */
export type DesignScope = 'overview' | 'service' | 'module' | 'decision' | 'category' | 'feature';

export const DESIGN_SCOPES: readonly DesignScope[] = ['overview', 'service', 'module', 'decision', 'category', 'feature'];

/** The scopes with a template of their own (a category's document starts with the category's starting text). */
export type TemplateDesignScope = Exclude<DesignScope, 'category'>;

export function isDesignScope(value: unknown): value is DesignScope {
  return typeof value === 'string' && (DESIGN_SCOPES as readonly string[]).includes(value);
}

/** The front matter `kind` of a system design document, which SPC-13's import reads to tell it from a steering file. */
export const SYSTEM_DESIGN_FRONT_MATTER_KIND = 'system-design';

/** A section of a system design document's starting text. */
export interface DesignSection {
  heading: string;
  /** The Markdown under the heading. */
  body: string;
}

const diagram = (lines: readonly string[]): string => ['```mermaid', ...lines, '```'].join('\n');

/** The placeholder a decision's day replaces (DOC-3), in its built-in template and in a project's own (DOC-5). */
export const TODAY_PLACEHOLDER = '{{today}}';

/** Characters of a category's starting text (DOC-3). */
export const DESIGN_CATEGORY_TEXT_CHARS = 20_000;

/** A scope's starting text: a line under the title, then its sections. */
export interface DesignTemplate {
  intro: string;
  sections: readonly DesignSection[];
}

const DESIGN_TEMPLATES: Readonly<Record<TemplateDesignScope, DesignTemplate>> = {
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
  // DOC-3: an architecture decision record; `decisionFieldsOf` reads its status and date for the decision log
  decision: {
    intro: '_One decision: what was decided, why, and what follows from it._',
    sections: [
      { heading: 'Context', body: '_The situation and the forces at play: what made a decision necessary._' },
      { heading: 'Decision', body: '_What was decided, in a sentence or two._' },
      { heading: 'Consequences', body: '_What becomes easier or harder because of it, and what has to happen next._' },
      { heading: 'Status', body: 'Proposed' },
      { heading: 'Date', body: TODAY_PLACEHOLDER },
    ],
  },
  // MAP-4: what stays of the designs of a feature's finished specs
  feature: {
    intro: '_How this feature works inside today: what it is made of, and what happens in which order. Each finished spec that changes the feature brings it up to date._',
    sections: [
      { heading: 'How it works', body: '_What happens from the start to the end, step by step, with the part that does each step._' },
      { heading: 'Parts it uses', body: '_Each part and piece of the system that takes part, one a line, with a link to its design and what it does here._' },
      { heading: 'Data', body: '_What is stored, where, in which form, and for how long._' },
      { heading: 'When something fails', body: '_What each part does when another one is slow, away or answers nonsense._' },
      { heading: 'Decisions', body: '_What was decided on the way that is not to be seen in the parts, each with its reason._' },
    ],
  },
};

/** The starting text of a scope in a language (LNG-3: German and French in `project-doc-texts.ts`). */
const designTemplateOf = (scope: TemplateDesignScope, language: SpecLanguage): DesignTemplate => (language === 'en' ? DESIGN_TEMPLATES : TRANSLATED_DESIGN_TEMPLATES[language])[scope];

/** The second-level headings of a scope's template, in order (none for a category: its text is the project's). */
export function designTemplateSections(scope: DesignScope, language: SpecLanguage = 'en'): readonly string[] {
  return scope === 'category' ? [] : designTemplateOf(scope, language).sections.map((s) => s.heading);
}

export interface NewDesignDocOptions {
  /** The day a decision is made, `YYYY-MM-DD` (default: today in UTC). */
  today?: string;
  /** A category's document (DOC-3): the category's name (in the front matter) and its starting text. */
  category?: { name: string; startingText: string };
  /** The design of a feature (MAP-4): the name of that feature's document, in the front matter. */
  feature?: string;
  /** DOC-5: the project's own template of the scope (not for a category). */
  projectTemplate?: string;
  /** LNG-3: the language of the project's documents, for a scope without a template of the project's own (default: English). */
  language?: SpecLanguage;
}

/**
 * The Markdown a new system design document starts with: front matter `inclusion: manual` (so the desktop reads it only
 * when a chat names it, never in every turn), `kind: system-design` and `scope`, then the title and the scope's sections.
 * A decision's Date section holds the day it was made (`{{today}}` in its template). A category's document has the
 * category's name in its front matter and, after the title, the category's starting text as the project wrote it.
 * DOC-5: with `projectTemplate` (the project's own template of the scope), that text with `{{title}}` filled in instead
 * (and a decision's `{{today}}`). A category has no template: its starting text is the project's.
 */
export function newDesignDocMarkdown(scope: DesignScope, title: string, options: NewDesignDocOptions = {}): string {
  const heading = title.replace(/\s+/g, ' ').trim() || 'Untitled';
  if (scope === 'category') {
    const name = options.category?.name ?? '';
    const text = (options.category?.startingText ?? '').replace(/\r\n?/g, '\n').trim();
    const front = `---\ninclusion: manual\nkind: ${SYSTEM_DESIGN_FRONT_MATTER_KIND}\nscope: category\ncategory: ${JSON.stringify(name)}\n---\n`;
    return [front, `# ${heading}\n`, ...(text ? [`${text}\n`] : [])].join('\n');
  }
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  if (options.projectTemplate !== undefined) {
    const text = renderTemplate(options.projectTemplate, { title: heading });
    if (scope === 'feature' && options.feature) return withFeatureName(text, options.feature);
    return scope === 'decision' ? text.split(TODAY_PLACEHOLDER).join(today) : text;
  }
  const template = designTemplateOf(scope, options.language ?? 'en');
  const parts = [`---\ninclusion: manual\nkind: ${SYSTEM_DESIGN_FRONT_MATTER_KIND}\nscope: ${scope}\n${scope === 'feature' && options.feature ? `feature: ${options.feature}\n` : ''}---\n`, `# ${heading}\n`, `${template.intro}\n`];
  for (const s of template.sections) parts.push(`## ${s.heading}\n`, `${s.body.replace(TODAY_PLACEHOLDER, today)}\n`);
  return parts.join('\n');
}

/** The headings of a decision's status and date, in each language (`Status` is German too, `Date` French). */
const STATUS_HEADINGS: ReadonlySet<string> = new Set(['status', 'statut']);
const DATE_HEADINGS: ReadonlySet<string> = new Set(['date', 'datum']);

/**
 * What is left of a system design's starting text when an agent's `text` brings its sections (GRN-1.2): the front matter
 * and the title, so that the hints of the template do not stay above sections that say it. A decision keeps its status and
 * its day where the text does not name them, for the decision log reads them.
 */
export function designStartFor(scope: DesignScope, start: string, text: string): string {
  const front = /^---\n[\s\S]*?\n---\n+/.exec(start)?.[0] ?? '';
  const sections = start.slice(front.length).split(/^(?=## )/m);
  const parts = [`${front}${/^# .*$/m.exec(sections[0] ?? '')?.[0] ?? ''}`];
  if (scope === 'decision') {
    const said = decisionFieldsOf(text);
    for (const section of sections.slice(1)) {
      const kept = decisionFieldsOf(section);
      if ((kept.status !== null && said.status === null) || (kept.date !== null && said.date === null)) parts.push(section.trim());
    }
  }
  return `${parts.filter((p) => p !== '').join('\n\n')}\n`;
}

/** Characters of a decision's status as the decision log shows it. */
export const DECISION_STATUS_CHARS = 40;

/**
 * What the decision log shows of a decision (DOC-3): the first line of its `## Status` section (emphasis removed; a
 * line in italics alone is a template's hint, not a status) and the date of its `## Date` section when that is a
 * real day written `YYYY-MM-DD`. LNG-3: the headings are read in German and French too (`Datum`, `Statut`). Sections in
 * code fences do not count. Null for what the document does not say.
 */
export function decisionFieldsOf(markdown: string): { status: string | null; date: string | null } {
  const lines = markdown.slice(0, 256 * 1024).split(/\r?\n/);
  let section: string | null = null;
  let fence: string | null = null;
  let status: string | null = null;
  let date: string | null = null;
  for (const line of lines) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (fence === null) fence = f[1]![0]!;
      else if (f[1]![0] === fence) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const h = /^ {0,3}(#{1,6})\s+(?!\s)(|.*?(?!##|\s).)\s*(?:#+\s*)?$/.exec(line);
    if (h) {
      section = h[1]!.length === 2 ? h[2]!.trim().toLowerCase() : null;
      continue;
    }
    const text = line.trim();
    if (!text || section === null) continue;
    if (STATUS_HEADINGS.has(section) && status === null) {
      if (/^_[^_].*_$/.test(text) || /^\*[^*].*\*$/.test(text)) {
        section = null;
        continue;
      }
      const plain = plainHeading(text);
      if (plain) status = plain.length > DECISION_STATUS_CHARS ? `${plain.slice(0, DECISION_STATUS_CHARS - 1)}…` : plain;
      section = null;
    } else if (DATE_HEADINGS.has(section) && date === null) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.replace(/[*_`]/g, ''));
      if (m) {
        const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
        if (d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3])) date = `${m[1]}-${m[2]}-${m[3]}`;
      }
      section = null;
    }
  }
  return { status, date };
}

/** Where a system design document is exported when no path is given: `<steering_root>/design-<name>.md`. */
export function defaultDesignExportPath(steeringRoot: string, name: string): string {
  return `${steeringRoot}/design-${name}.md`;
}

const FRONT_MATTER_BLOCK = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const yamlValue = (key: string) => new RegExp(`^${key}:[ \\t]*(["']?)([A-Za-z0-9_-]+)\\1[ \\t]*(?:#.*)?$`, 'm');
/** `category: "…"` as `newDesignDocMarkdown` writes it (a JSON string), or a plain value. */
const CATEGORY_VALUE = /^category:[ \t]*("(?:[^"\\\n]|\\.)*"|[^\s#"'](?:[^#\n]*[^# \t\n])?)[ \t]*(?:#.*)?$/m;

/**
 * What a file's front matter says about system design (SPC-13's import): whether `kind` is `system-design`, and its
 * `scope` when it is one of the known ones, with the category or the feature it names. Reads only those top-level keys, line by line, so
 * any text is cheap.
 */
export function designFrontMatterOf(markdown: string): { systemDesign: boolean; scope: DesignScope | null; category: string | null; feature?: string } {
  const block = FRONT_MATTER_BLOCK.exec(markdown.slice(0, 64 * 1024))?.[1];
  if (block === undefined) return { systemDesign: false, scope: null, category: null };
  const kind = yamlValue('kind').exec(block)?.[2];
  const scope = yamlValue('scope').exec(block)?.[2];
  let category: string | null = null;
  const raw = scope === 'category' ? CATEGORY_VALUE.exec(block)?.[1] : undefined;
  if (raw !== undefined) {
    try {
      category = raw.startsWith('"') ? (JSON.parse(raw) as string) : raw.trim();
    } catch {
      category = null;
    }
  }
  const feature = scope === 'feature' ? yamlValue('feature').exec(block)?.[2] : undefined;
  return { systemDesign: kind === SYSTEM_DESIGN_FRONT_MATTER_KIND, scope: isDesignScope(scope) ? scope : null, category: category || null, ...(feature !== undefined && isProjectDocName(feature) ? { feature } : {}) };
}

/** The text with `feature: <name>` in its front matter, in place of another one; as it is where there is no front matter. */
export function withFeatureName(markdown: string, name: string): string {
  const front = FRONT_MATTER_BLOCK.exec(markdown);
  if (!front) return markdown;
  const lines = front[1]!.split(/\r?\n/).filter((line) => !/^feature:/.test(line));
  return `---\n${[...lines, `feature: ${name}`].join('\n')}\n---\n${markdown.slice(front[0].length)}`;
}
