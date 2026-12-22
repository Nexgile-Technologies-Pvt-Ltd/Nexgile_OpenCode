/**
 * The built-in **Data migration** template (RPL-2): the starting text of the three documents of a feature spec that
 * moves data from an old system to a new one. It is no spec mode of its own: the documents have the sections every
 * feature spec has, so the grammar, the checks and the traceability read them, and two tables beside them that
 * `data-migration.ts` reads (the mapping, and the checks that must hold). A project and an organisation change these
 * texts like any other template (DOC-5). The tables' column names are what the checks look for: a template that
 * renames them turns the checks off.
 */
import { getEarsPattern, type RequirementsTemplateInput } from './ears.ts';
import { MAPPING_COLUMNS, MIGRATION_CHECK_COLUMNS } from './data-migration.ts';
import { formatStableRequirementId, idPrefixFromName } from './requirement-ids.ts';

const row = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
const table = (columns: readonly string[], ...rows: ReadonlyArray<readonly string[]>) => [row(columns), row(columns.map(() => '---')), ...rows.map(row)];

export type DataMigrationRequirementsInput = Pick<RequirementsTemplateInput, 'featureName' | 'introduction' | 'standard' | 'idPrefix'>;

/** `requirements.md`: what moves, the cut-off date, the cleaning rules as criteria, the checks, deletion, who signs. */
export function buildDataMigrationRequirements(input: DataMigrationRequirementsInput): string {
  const stable = input.standard?.requirementIds === 'stable';
  const prefix = input.idPrefix ?? idPrefixFromName(input.featureName);
  const event = getEarsPattern('event').template.replace('<system>', 'migration');
  return [
    `# Requirements Document: ${input.featureName}`,
    '',
    '## Introduction',
    '',
    input.introduction?.trim() || '<Which data moves from which old system to which new one, and why now.>',
    '',
    ...(input.standard?.terminology ? ['## Terminology', '', '- **<term>**: <what it means in the old system, and in the new one>', ''] : []),
    '## What moves and what does not',
    '',
    ...table(['Old table or file', 'Moves', 'Reason'], ['<old table>', '<yes, in part or no>', '<why>']),
    '',
    '## History and cut-off date',
    '',
    '<The day from which the new system holds the truth, how many years of history move, and how records changed after that day reach the new system.>',
    '',
    '## Requirements',
    '',
    `### ${stable ? formatStableRequirementId(prefix, 1) : 'Requirement 1'}: Cleaning rules`,
    '',
    '**User Story:** As a person who answers for the old data, I want wrong records corrected by rules we have signed, so that the new system starts with data we can trust.',
    '',
    '#### Acceptance Criteria',
    '',
    `1. ${event}, and list the record.`,
    '2. IF a record is wrong and no other rule corrects it THEN THE migration SHALL leave it out and list it for the person who answers for it.',
    '3. WHEN a run ends THEN THE migration SHALL report the number of records each rule corrected and the number left out, zero included.',
    '',
    ...(input.standard?.behaviourRules ? ['## Behaviour and rules', '', '<The order in which the cleaning rules apply, and what happens to a record more than one of them fits.>', ''] : []),
    '## Checks that must hold',
    '',
    '_One row for each count or sum that must be the same in both systems. A rehearsal is compared with these rows. Keep the column names._',
    '',
    ...table(MIGRATION_CHECK_COLUMNS, ['<number of customers>', '<what is counted or summed in the old system>', '<what is counted or summed in the new system>', '<0>', '<why a difference is allowed>']),
    '',
    '## Personal data and deletion',
    '',
    '<Which personal data moves, on what legal ground, what is deleted instead of moved, and when the copies made for rehearsals are deleted.>',
    '',
    '## Who signs',
    '',
    ...table(['Who', 'Signs for'], ['<who answers for these tables>', '<the tables, cleaning rules and checks>']),
    '',
  ].join('\n');
}

/** `design.md`: the mapping, the order and the run, the rehearsals and the way back. */
export function buildDataMigrationDesign(title: string): string {
  return [
    `# Design Document: ${title}`,
    '',
    '## Overview',
    '',
    '<How the data gets from the old system to the new one: the tools, the copies in between, and who runs it.>',
    '',
    '## Mapping',
    '',
    '_One row for each field. Type is the old type, an arrow and the new type, with “required” for a new field that may not be empty. An old field that does not move has no new field and a Rule that says why. Keep the column names._',
    '',
    ...table(MAPPING_COLUMNS, ['<old_table.field>', '<new_table.field>', '<varchar(100) → varchar(120), required>', '<how the value is made>', '<old value → new value>', '<what is wrong today, and what happens to it>']),
    '',
    '## Order of the run',
    '',
    '<Which tables are loaded first, what runs in batches, and how a run that stopped is started again without moving a record twice.>',
    '',
    '## Rehearsals',
    '',
    '<On which copy a rehearsal runs, how long it may take, and who enters its values on this spec.>',
    '',
    '## Cut-over and the way back',
    '',
    '<The steps of the change of systems, the point after which there is no way back, and how to go back before it.>',
    '',
  ].join('\n');
}

/** `tasks.md`: the steps every data migration has, ready to be detailed. */
export function buildDataMigrationTasks(title: string, input: Pick<DataMigrationRequirementsInput, 'standard' | 'idPrefix'> = {}): string {
  const prefix = input.idPrefix ?? idPrefixFromName(title);
  // (written out: a template's `{{prefix}}` is no prefix yet, so `criterionIdFor` does not know its ID as a stable one)
  const criterion = (n: number) => (input.standard?.requirementIds === 'stable' ? `${formatStableRequirementId(prefix, 1).replace(/^REQ-/, 'AC-')}.${n}` : `1.${n}`);
  return [
    `# Implementation Plan: ${title}`,
    '',
    '<!-- Numbered checkbox tasks with sub-tasks and requirement references, e.g. "- [ ] 1. Set up …" then "  - [ ] 1.1 …" and "_Requirements: 1.1_" -->',
    '',
    '- [ ] 1. Take the old data as of the cut-off date',
    '- [ ] 2. Move each table by the mapping of the design',
    '  - [ ] 2.1 Apply the cleaning rules',
    `    - _Requirements: ${criterion(1)}, ${criterion(2)}_`,
    '  - [ ] 2.2 Count what each rule corrected and left out',
    `    - _Requirements: ${criterion(3)}_`,
    '- [ ] 3. Work out both values of every check that must hold',
    '- [ ] 4. Rehearse on a copy, and enter the rehearsal on this spec',
    '- [ ] 5. Prepare the cut-over and the way back',
    '',
  ].join('\n');
}
