/**
 * The built-in **Data migration** template (RPL-2): the starting text of the three documents of a feature spec that
 * moves data from an old system to a new one. It is no spec mode of its own: the documents have the sections every
 * feature spec has, so the grammar, the checks and the traceability read them, and two tables beside them that
 * `data-migration.ts` reads (the mapping, and the checks that must hold). A project and an organisation change these
 * texts like any other template (DOC-5). The tables' column names are what the checks look for: a template that
 * renames them turns the checks off.
 */
import { renderEars, type RequirementsTemplateInput } from './ears.ts';
import { EARS_LANGUAGES, labelled, languageFrontMatter, type SpecLanguage } from './ears-languages.ts';
import { STARTER_TEXTS, type StarterSection } from './starter-texts.ts';
import { MAPPING_COLUMNS, MIGRATION_CHECK_COLUMNS } from './data-migration.ts';
import { formatStableRequirementId, idPrefixFromName } from './requirement-ids.ts';

const row = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
const table = (columns: readonly string[], ...rows: ReadonlyArray<readonly string[]>) => [row(columns), row(columns.map(() => '---')), ...rows.map(row)];

export type DataMigrationRequirementsInput = Pick<RequirementsTemplateInput, 'featureName' | 'introduction' | 'standard' | 'idPrefix'>;

/** `requirements.md`: what moves, the cut-off date, the cleaning rules as criteria, the checks, deletion, who signs. */
export function buildDataMigrationRequirements(input: DataMigrationRequirementsInput): string {
  const language = input.standard?.language ?? 'en';
  const { headings } = EARS_LANGUAGES[language];
  const texts = STARTER_TEXTS[language].migration;
  const { cleaning, checks, moves, signs } = texts;
  const stable = input.standard?.requirementIds === 'stable';
  const prefix = input.idPrefix ?? idPrefixFromName(input.featureName, language);
  const section = ([heading, hint]: StarterSection) => [`## ${heading}`, '', hint, ''];
  return [
    `${languageFrontMatter(language)}# ${labelled(language, headings.document.text, input.featureName)}`,
    '',
    `## ${headings.introduction.text}`,
    '',
    input.introduction?.trim() || texts.introduction,
    '',
    ...(input.standard?.terminology ? [`## ${headings.terminology.text}`, '', texts.term, ''] : []),
    `## ${moves.heading}`,
    '',
    ...table(moves.columns, moves.row),
    '',
    ...section(texts.history),
    `## ${headings.requirements.text}`,
    '',
    `### ${labelled(language, stable ? formatStableRequirementId(prefix, 1) : `${headings.requirement.text} 1`, cleaning.title)}`,
    '',
    `**${headings.userStory.text}** ${cleaning.story}`,
    '',
    `#### ${headings.criteria.text}`,
    '',
    `1. ${renderEars('event', { system: cleaning.system }, language)}${cleaning.list}`,
    `2. ${cleaning.wrong}`,
    `3. ${cleaning.report}`,
    '',
    ...(input.standard?.behaviourRules ? [`## ${headings.behaviourRules.text}`, '', texts.rules, ''] : []),
    `## ${checks.heading}`,
    '',
    checks.note,
    '',
    ...table(MIGRATION_CHECK_COLUMNS, checks.row),
    '',
    ...section(texts.personalData),
    `## ${signs.heading}`,
    '',
    ...table(signs.columns, signs.row),
    '',
  ].join('\n');
}

/** `design.md`: the mapping, the order and the run, the rehearsals and the way back. */
export function buildDataMigrationDesign(title: string, language: SpecLanguage = 'en'): string {
  const { overview, mapping, sections } = STARTER_TEXTS[language].migration.design;
  const section = ([heading, hint]: StarterSection) => [`## ${heading}`, '', hint, ''];
  return [
    `# ${labelled(language, STARTER_TEXTS[language].design.title, title)}`,
    '',
    ...section(overview),
    `## ${mapping.heading}`,
    '',
    mapping.note,
    '',
    ...table(MAPPING_COLUMNS, mapping.row),
    '',
    ...sections.flatMap(section),
  ].join('\n');
}

/** `tasks.md`: the steps every data migration has, ready to be detailed. */
export function buildDataMigrationTasks(title: string, input: Pick<DataMigrationRequirementsInput, 'standard' | 'idPrefix'> & { language?: SpecLanguage } = {}): string {
  const language = input.language ?? input.standard?.language ?? 'en';
  const prefix = input.idPrefix ?? idPrefixFromName(title, language);
  // (written out: a template's `{{prefix}}` is no prefix yet, so `criterionIdFor` does not know its ID as a stable one)
  const criterion = (n: number) => (input.standard?.requirementIds === 'stable' ? `${formatStableRequirementId(prefix, 1).replace(/^REQ-/, 'AC-')}.${n}` : `1.${n}`);
  const { tasks, migration } = STARTER_TEXTS[language];
  const steps = migration.tasks;
  return [
    `# ${labelled(language, tasks.title, title)}`,
    '',
    tasks.note,
    '',
    `- [ ] 1. ${steps.take}`,
    `- [ ] 2. ${steps.move}`,
    `  - [ ] 2.1 ${steps.clean}`,
    `    - _Requirements: ${criterion(1)}, ${criterion(2)}_`,
    `  - [ ] 2.2 ${steps.count}`,
    `    - _Requirements: ${criterion(3)}_`,
    `- [ ] 3. ${steps.checks}`,
    `- [ ] 4. ${steps.rehearse}`,
    `- [ ] 5. ${steps.cutOver}`,
    '',
  ].join('\n');
}
