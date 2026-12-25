/**
 * Starter documents of a new spec: the text `createSpec` (`@nexgile/shared/specs`) writes for each
 * document kind of a spec type, and the text the Specs product (SPC-01) starts a cloud spec with.
 * Moved word for word from `packages/shared/src/specs/storage.ts` (FND-06).
 *
 * DOC-5: a project may keep its own template of each document (`templates.ts`); given one, the starter document is
 * that template with its placeholders filled in, else the built-in text below. LNG-3: that text is in the language of
 * the project's documents (`starter-texts.ts`), with the same sections in each.
 */

import type { SpecDocKind, SpecType } from './types.ts';
import { aiBehaviorSection } from './ai-behavior.ts';
import { buildRequirementsTemplate } from './ears.ts';
import { buildBugfixDesignTemplate, buildBugfixTasksTemplate, buildBugfixTemplate } from './bugfix.ts';
import { buildDataMigrationDesign, buildDataMigrationRequirements, buildDataMigrationTasks } from './data-migration-template.ts';
import { buildDesignTemplate, type DesignLevel } from './flows.ts';
import { renderTemplate } from './template-render.ts';
import { labelled, type SpecLanguage } from './ears-languages.ts';
import { DEFAULT_REQUIREMENTS_STANDARD, idPrefixFromName, type RequirementsStandard } from './requirement-ids.ts';
import { STARTER_TEXTS } from './starter-texts.ts';

/**
 * RPL-2: a template a new feature spec can start from instead of the usual one, chosen when it is created. It changes
 * only the starting text: the spec has the type, the flow and the documents of every feature spec. DSI-7: `ai_feature` changes the
 * requirements alone, which get the section that says how the AI behaves.
 */
export const SPEC_STARTERS = ['data_migration', 'ai_feature'] as const;
export type SpecStarter = (typeof SPEC_STARTERS)[number];

/** GRN-9: what a project's writing standard changes in a new spec's requirements. */
export interface StarterOptions {
  /** The project's writing standard; absent: the default (numbered IDs, no extra sections). */
  standard?: RequirementsStandard;
  /** The prefix of stable IDs (and of a template's `{{prefix}}`); absent: made from the title. */
  idPrefix?: string;
  /** LNG-3: the language of the project's documents; absent: the standard's, else English. */
  language?: SpecLanguage;
  /** RPL-2: the template the spec starts from (a feature spec only); absent: the usual one. */
  starter?: SpecStarter;
}

/**
 * The starter text of one document of a new spec: the EARS requirements layout, the bugfix report,
 * the design layout (High-Level or Low-Level when a design level is chosen, the fix design for a
 * bugfix) or the tasks layout. With `template` (the project's template of this document, DOC-5), that
 * template with `{{title}}` and `{{description}}` filled in.
 */
export function buildStarterDocument(
  kind: SpecDocKind,
  title: string,
  description: string | undefined,
  type: SpecType = 'feature',
  designLevel?: DesignLevel,
  template?: string,
  options: StarterOptions = {},
): string {
  const language = options.language ?? options.standard?.language ?? 'en';
  // the prefix the built-in documents beside this one have: without the small words of the project's language
  if (template !== undefined) return renderTemplate(template, { title, description, prefix: options.idPrefix ?? idPrefixFromName(title, language) });
  const intro = description?.trim() || '';
  const names = {
    ...(options.standard || language !== 'en' ? { standard: { ...(options.standard ?? DEFAULT_REQUIREMENTS_STANDARD), language } } : {}),
    ...(options.idPrefix ? { idPrefix: options.idPrefix } : {}),
  };
  if (options.starter === 'data_migration' && type === 'feature') {
    if (kind === 'requirements') return buildDataMigrationRequirements({ featureName: title, introduction: intro || undefined, ...names });
    if (kind === 'design') return buildDataMigrationDesign(title, language);
    if (kind === 'tasks') return buildDataMigrationTasks(title, names);
  }
  // A chosen design level (Design-First) gets the High-Level or Low-Level design layout (E5-2)
  if (kind === 'design' && type === 'feature' && designLevel) return buildDesignTemplate(title, designLevel, language);
  // A bug spec's design is the fix design, its tasks reproduce, fix and guard (E5-5)
  if (type === 'bugfix' && kind === 'design') return buildBugfixDesignTemplate(title, language);
  if (type === 'bugfix' && kind === 'tasks') return buildBugfixTasksTemplate(language);
  const texts = STARTER_TEXTS[language];
  switch (kind) {
    case 'requirements':
      // EARS layout (E5-3): user stories with WHEN/IF/WHILE … THE system SHALL … criteria
      return buildRequirementsTemplate({ featureName: title, introduction: intro || undefined, ...names, ...(options.starter === 'ai_feature' && type === 'feature' ? { before: aiBehaviorSection(language) } : {}) });
    case 'bugfix':
      // Current / Expected / Unchanged Behaviour and Root Cause (E5-5)
      return buildBugfixTemplate({ title, report: intro || undefined }, language);
    case 'design':
      return [`# ${labelled(language, texts.design.title, title)}`, '', ...texts.design.sections.flatMap((heading) => [`## ${heading}`, ''])].join('\n');
    case 'tasks':
      return [`# ${labelled(language, texts.tasks.title, title)}`, '', texts.tasks.note, ''].join('\n');
  }
}

/**
 * A new document with nothing but its title, as the starter text writes it in the project's language (LNG-3): for text
 * an agent adds below, so that the starter's placeholders are not left over it.
 */
export function starterTitleOnly(kind: SpecDocKind, title: string, type: SpecType, language: SpecLanguage): string {
  const text = buildStarterDocument(kind, title, undefined, type, undefined, undefined, { language });
  // with the front matter that says the language, where the document has it
  return `${text.slice(0, text.indexOf('\n', text.search(/^# /m)))}\n`;
}
