/**
 * Document templates (DOC-5): the starting text of every kind of document a Specs project makes, which a project may
 * edit and reset, and which an organisation may set for the projects created after. Pure, so the server, the web app
 * and the desktop read the same list and the same built-in text.
 *
 * A template is plain Markdown with placeholders, filled in when a document is made from it:
 *
 * - `{{title}}`: the new document's title (a spec's name, a design document's title, a work item's title);
 * - `{{description}}`: the description given when the spec was created (empty when none was given);
 * - `{{prefix}}` (GRN-9): the prefix of stable requirement IDs, made from the title (`REQ-{{prefix}}-001`).
 *
 * The built-in text of each type is exactly what the code writes when a project has no template of its own
 * (`buildStarterDocument`, `STARTER_PROJECT_DOCS`, `newDesignDocMarkdown`), with the placeholders where the title and
 * the description go. A project without a template of a type keeps the code's own path, byte for byte.
 *
 * DPH-2: the type `feature` differs in three things (`feature-template.ts`): `{{description}}` is not filled in, its
 * text is shorter, and an organisation's text also counts in a project that exists and has none of its own.
 */
import { builtInFeatureTemplate } from './feature-template.ts';
import type { DesignLevel } from './flows.ts';
import { newDesignDocMarkdown, STARTER_PROJECT_DOCS, TODAY_PLACEHOLDER, type DesignScope, type ProjectDocKind } from './project-docs.ts';
import { buildStarterDocument, type SpecStarter } from './starter-documents.ts';
import type { RequirementsStandard } from './requirement-ids.ts';
import { DESCRIPTION_PLACEHOLDER, PREFIX_PLACEHOLDER, TITLE_PLACEHOLDER } from './template-render.ts';
import type { SpecDocKind, SpecType } from './types.ts';

export { DESCRIPTION_PLACEHOLDER, PREFIX_PLACEHOLDER, renderedTemplateBytes, renderTemplate, TITLE_PLACEHOLDER, type TemplateValues } from './template-render.ts';

/** Where a template type belongs, the group the settings tab lists it under. */
export type TemplateGroup = 'spec' | 'product' | 'design' | 'work_item' | 'feature';

/**
 * Every template type, in the order the settings tab lists them: a spec's documents (each branch of
 * `buildStarterDocument`), the starter product and steering documents (`<kind>-<name>`), each system design scope,
 * a work item's description, and the page of a feature (DPH-2, behind `specs.full_depth`).
 */
export const TEMPLATE_TYPES = [
  'spec-requirements',
  'spec-design',
  'spec-design-high-level',
  'spec-design-low-level',
  'spec-tasks',
  'spec-bugfix',
  'spec-bugfix-design',
  'spec-bugfix-tasks',
  'spec-migration-requirements',
  'spec-migration-design',
  'spec-migration-tasks',
  'spec-ai-requirements',
  'steering-product',
  'steering-tech',
  'steering-structure',
  'product-problem',
  'product-users',
  'product-measures',
  'product-constraints',
  'system-design-overview',
  'system-design-service',
  'system-design-module',
  'system-design-decision',
  'system-design-feature',
  'work-item',
  'feature',
] as const;

export type TemplateType = (typeof TEMPLATE_TYPES)[number];

export function isTemplateType(value: unknown): value is TemplateType {
  return typeof value === 'string' && (TEMPLATE_TYPES as readonly string[]).includes(value);
}

/** Most UTF-8 bytes of one template's Markdown (the product and steering documents' limit, so any template fits any kind). */
export const MAX_TEMPLATE_BYTES = 256 * 1024;

export function templateGroup(type: TemplateType): TemplateGroup {
  if (type.startsWith('spec-')) return 'spec';
  if (type.startsWith('system-design-')) return 'design';
  if (type === 'work-item') return 'work_item';
  if (type === 'feature') return 'feature';
  return 'product';
}

/** The template type of a spec document, as `buildStarterDocument` chooses its text (RPL-2, DSI-7: `starter`, of a feature spec). */
export function specTemplateType(kind: SpecDocKind, type: SpecType = 'feature', designLevel?: DesignLevel, starter?: SpecStarter): TemplateType {
  if (starter === 'data_migration' && type === 'feature' && kind !== 'bugfix') return `spec-migration-${kind}`;
  if (starter === 'ai_feature' && type === 'feature' && kind === 'requirements') return 'spec-ai-requirements';
  if (type === 'bugfix' && kind === 'design') return 'spec-bugfix-design';
  if (type === 'bugfix' && kind === 'tasks') return 'spec-bugfix-tasks';
  if (kind === 'design' && type === 'feature' && designLevel) return designLevel === 'high-level' ? 'spec-design-high-level' : 'spec-design-low-level';
  switch (kind) {
    case 'requirements':
      return 'spec-requirements';
    case 'bugfix':
      return 'spec-bugfix';
    case 'design':
      return 'spec-design';
    case 'tasks':
      return 'spec-tasks';
  }
}

/** The template type of a starter product or steering document (`STARTER_PROJECT_DOCS`), by its name. */
export function starterTemplateType(name: string): TemplateType | null {
  const doc = STARTER_PROJECT_DOCS.find((d) => d.name === name);
  if (!doc) return null;
  const type = `${doc.kind}-${doc.name}`;
  return isTemplateType(type) ? type : null;
}

/**
 * The template type of a system design document of this scope; null for a category (DOC-3), whose document starts from
 * the category's own starting text.
 */
export function designTemplateType(scope: DesignScope): TemplateType | null {
  return scope === 'category' ? null : (`system-design-${scope}` as TemplateType);
}

/** The starter product or steering document a template type is for, when it is one. */
export function starterOfTemplateType(type: TemplateType): { kind: ProjectDocKind; name: string } | null {
  const doc = STARTER_PROJECT_DOCS.find((d) => `${d.kind}-${d.name}` === type);
  return doc ? { kind: doc.kind, name: doc.name } : null;
}

type SpecTemplateType = Extract<TemplateType, `spec-${string}`>;

/** The spec document each spec template type is the starter text of (the arguments of `buildStarterDocument`). */
const SPEC_TEMPLATE_SOURCES: Readonly<Record<SpecTemplateType, { kind: SpecDocKind; type: SpecType; designLevel?: DesignLevel; starter?: SpecStarter }>> = {
  'spec-requirements': { kind: 'requirements', type: 'feature' },
  'spec-design': { kind: 'design', type: 'feature' },
  'spec-design-high-level': { kind: 'design', type: 'feature', designLevel: 'high-level' },
  'spec-design-low-level': { kind: 'design', type: 'feature', designLevel: 'low-level' },
  'spec-tasks': { kind: 'tasks', type: 'feature' },
  'spec-bugfix': { kind: 'bugfix', type: 'bugfix' },
  'spec-bugfix-design': { kind: 'design', type: 'bugfix' },
  'spec-bugfix-tasks': { kind: 'tasks', type: 'bugfix' },
  'spec-migration-requirements': { kind: 'requirements', type: 'feature', starter: 'data_migration' },
  'spec-migration-design': { kind: 'design', type: 'feature', starter: 'data_migration' },
  'spec-migration-tasks': { kind: 'tasks', type: 'feature', starter: 'data_migration' },
  'spec-ai-requirements': { kind: 'requirements', type: 'feature', starter: 'ai_feature' },
};

/**
 * The built-in text of a template type: what the code writes for it, with {@link TITLE_PLACEHOLDER} for the title
 * and {@link DESCRIPTION_PLACEHOLDER} where a spec's description goes. A work item's description has no built-in
 * text (a new work item starts empty, as it always has). The page of a feature (DPH-2) is `feature-template.ts`'s. GRN-9: with a project's writing `standard`, the requirements
 * template follows it, {@link PREFIX_PLACEHOLDER} standing for the prefix of stable IDs. LNG-3: the templates of spec
 * and system design documents are in the standard's language; the starter product and steering documents, which coding
 * agents read, are English.
 */
export function builtInTemplate(type: TemplateType, standard?: RequirementsStandard): string {
  const title = TITLE_PLACEHOLDER;
  const description = DESCRIPTION_PLACEHOLDER;
  const language = standard?.language ?? 'en';
  const spec = SPEC_TEMPLATE_SOURCES[type as SpecTemplateType];
  if (spec) {
    // GRN-9: the requirements follow the project's writing standard, with `{{prefix}}` where stable IDs' prefix goes
    // (RPL-2: so do a data migration's requirements, and its tasks, which cite them)
    const follows = type === 'spec-requirements' || type === 'spec-ai-requirements' || type === 'spec-migration-requirements' || type === 'spec-migration-tasks';
    const options = { language, ...(follows && standard ? { standard, idPrefix: PREFIX_PLACEHOLDER } : {}), ...(spec.starter ? { starter: spec.starter } : {}) };
    return buildStarterDocument(spec.kind, title, description, spec.type, spec.designLevel, undefined, options);
  }
  switch (type) {
    case 'system-design-overview':
    case 'system-design-service':
    case 'system-design-module':
    case 'system-design-feature':
      return newDesignDocMarkdown(type.slice('system-design-'.length) as DesignScope, title, { language });
    // DOC-3: the day a decision is made stays a placeholder, filled in when a document starts from it
    case 'system-design-decision':
      return newDesignDocMarkdown('decision', title, { language, today: TODAY_PLACEHOLDER });
    case 'work-item':
      return '';
    case 'feature':
      return builtInFeatureTemplate(language);
    default: {
      const starter = STARTER_PROJECT_DOCS.find((d) => `${d.kind}-${d.name}` === type);
      return starter?.markdown ?? '';
    }
  }
}
