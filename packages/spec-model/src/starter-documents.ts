/**
 * Starter documents of a new spec: the text `createSpec` (`@nexgile/shared/specs`) writes for each
 * document kind of a spec type, and the text the Specs product (SPC-01) starts a cloud spec with.
 * Moved word for word from `packages/shared/src/specs/storage.ts` (FND-06).
 *
 * DOC-5: a project may keep its own template of each document (`templates.ts`); given one, the starter document is
 * that template with its placeholders filled in, else the built-in text below.
 */

import type { SpecDocKind, SpecType } from './types.ts';
import { buildRequirementsTemplate } from './ears.ts';
import { buildBugfixDesignTemplate, buildBugfixTasksTemplate, buildBugfixTemplate } from './bugfix.ts';
import { buildDataMigrationDesign, buildDataMigrationRequirements, buildDataMigrationTasks } from './data-migration-template.ts';
import { buildDesignTemplate, type DesignLevel } from './flows.ts';
import { renderTemplate } from './template-render.ts';
import type { RequirementsStandard } from './requirement-ids.ts';

/**
 * RPL-2: a template a new feature spec can start from instead of the usual one, chosen when it is created. It changes
 * only the starting text: the spec has the type, the flow and the documents of every feature spec.
 */
export const SPEC_STARTERS = ['data_migration'] as const;
export type SpecStarter = (typeof SPEC_STARTERS)[number];

/** GRN-9: what a project's writing standard changes in a new spec's requirements. */
export interface StarterOptions {
  /** The project's writing standard; absent: the default (numbered IDs, no extra sections). */
  standard?: RequirementsStandard;
  /** The prefix of stable IDs (and of a template's `{{prefix}}`); absent: made from the title. */
  idPrefix?: string;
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
  if (template !== undefined) return renderTemplate(template, { title, description, ...(options.idPrefix ? { prefix: options.idPrefix } : {}) });
  const intro = description?.trim() || '';
  if (options.starter === 'data_migration' && type === 'feature') {
    const names = { ...(options.standard ? { standard: options.standard } : {}), ...(options.idPrefix ? { idPrefix: options.idPrefix } : {}) };
    if (kind === 'requirements') return buildDataMigrationRequirements({ featureName: title, introduction: intro || undefined, ...names });
    if (kind === 'design') return buildDataMigrationDesign(title);
    if (kind === 'tasks') return buildDataMigrationTasks(title, names);
  }
  // A chosen design level (Design-First) gets the High-Level or Low-Level design layout (E5-2)
  if (kind === 'design' && type === 'feature' && designLevel) return buildDesignTemplate(title, designLevel);
  // A bug spec's design is the fix design, its tasks reproduce, fix and guard (E5-5)
  if (type === 'bugfix' && kind === 'design') return buildBugfixDesignTemplate(title);
  if (type === 'bugfix' && kind === 'tasks') return buildBugfixTasksTemplate();
  switch (kind) {
    case 'requirements':
      // EARS layout (E5-3): user stories with WHEN/IF/WHILE … THE system SHALL … criteria
      return buildRequirementsTemplate({
        featureName: title,
        introduction: intro || undefined,
        ...(options.standard ? { standard: options.standard } : {}),
        ...(options.idPrefix ? { idPrefix: options.idPrefix } : {}),
      });
    case 'bugfix':
      // Current / Expected / Unchanged Behaviour and Root Cause (E5-5)
      return buildBugfixTemplate({ title, report: intro || undefined });
    case 'design':
      return [
        `# Design Document: ${title}`,
        '',
        '## Overview',
        '',
        '## Architecture',
        '',
        '## Components and Interfaces',
        '',
        '## Data Models',
        '',
        '## Error Handling',
        '',
        '## Testing Strategy',
        '',
      ].join('\n');
    case 'tasks':
      return [
        `# Implementation Plan: ${title}`,
        '',
        '<!-- Numbered checkbox tasks with sub-tasks and requirement references, e.g. "- [ ] 1. Set up …" then "  - [ ] 1.1 …" and "_Requirements: 1.1_" -->',
        '',
      ].join('\n');
  }
}
