/**
 * AUTO-2: the Recommended catalogue, ready automations for spec upkeep that a team adds with one click and that get
 * updates. Each entry ships in code with a version: an automation added from an entry records the entry and its
 * version, and shows **Update available** once the entry's version rises.
 *
 * An entry is an `agent_prompt` automation (AUTO-1): its trigger, the instructions of its first message, the built-in
 * skill (SSK-3) those instructions follow, each tool's setting (Allow, Confirm or Deny) and the restrictions an added
 * automation starts with. An entry whose skill does not ship yet is not listed. LRN-1: an entry with a `task` is a cloud
 * task instead (**Build it**).
 *
 * The entries themselves come with the stories that ship their skills: **Detect code drift** (SYNC-1.2),
 * **Requirements and design in step** (SYNC-2.2), **Check design references** (SYNC-3), **Architecture standards**
 * (SYNC-5) and **Triage feedback** (FB-3);
 * KB-5 ships **Weekly decision log** and **Release notes each Friday** (the skills Decision log and Release notes of
 * KB-4), which suggest knowledge at the end of the project's notes; FB-3 ships **Triage feedback**, whose changes wait
 * for a person (Confirm); RPO-8 ships **Document new code**, whose new documents wait for a person too; SGN-4.2 ships
 * **Weekly state of the programme**, listed in a programme alone (`onlyIn`). LRN-1 ships **Decide what to do with feedback**
 * and **Build it**; six of the entries are the lines "From idea to live code" of lines.ts. LRN-4 ships **Improve our skills**.
 * Each adds its file, `automations/recommended/<id>.ts` beside this one, and its line to `RECOMMENDED_AUTOMATIONS`. To
 * change an entry, change its file and raise its `version`: the projects that added it are offered the update; the
 * people's own trigger and restrictions stay (CWK-6: a trigger that nobody changed gets the entry's new one, `formerTrigger`).
 *
 * Pure and browser-safe: platform-api checks each entry against `CreateAutomationBody` (its unit test) and adds from
 * it; the web app shows the catalogue the API lists.
 */
import { ARCHITECTURE_STANDARDS_ENTRY } from './recommended/architecture-standards.ts';
import { BUILD_IT_ENTRY } from './recommended/build-it.ts';
import { CHECK_DESIGN_REFERENCES_ENTRY } from './recommended/check-design-references.ts';
import { DECIDE_ON_FEEDBACK_ENTRY } from './recommended/decide-on-feedback.ts';
import { DETECT_CODE_DRIFT_ENTRY } from './recommended/detect-code-drift.ts';
import { DOCUMENT_NEW_CODE_ENTRY } from './recommended/document-new-code.ts';
import { IMPROVE_SKILLS_ENTRY, IMPROVE_SKILLS_ID } from './recommended/improve-skills.ts';
import { PROGRAMME_WEEK } from './recommended/programme-week.ts';
import { RELEASE_NOTES_EACH_FRIDAY } from './recommended/release-notes-each-friday.ts';
import { REQUIREMENTS_AND_DESIGN_IN_STEP_ENTRY } from './recommended/requirements-and-design-in-step.ts';
import { TRIAGE_FEEDBACK_ENTRY } from './recommended/triage-feedback.ts';
import { WEEKLY_DECISION_LOG } from './recommended/weekly-decision-log.ts';

/** A tool's setting in an `agent_prompt` automation (`AGENT_PROMPT_TOOL_POLICIES` of platform-client). */
export type RecommendedToolPolicy = 'allow' | 'confirm' | 'deny';

export interface RecommendedAutomationEntry {
  /** Stable id: lower-case words joined by dashes (`detect-code-drift`); never reused for another entry. */
  readonly id: string;
  /** Raised with every change of the trigger, the instructions, the skill or the tools: a positive integer. */
  readonly version: number;
  /** The name an added automation gets (at most 120 characters). */
  readonly name: string;
  /** One or two sentences for the catalogue: what it does and when (at most 1,000 characters). */
  readonly description: string;
  /** The built-in skill the instructions follow, by name (null: none). Listed only once that skill ships. */
  readonly skill: string | null;
  /**
   * `AutomationTrigger` of platform-client, as a create body takes it, except that a code push names no
   * `repositoryId`: the person picks the project's repository when they add the entry.
   */
  readonly trigger: Readonly<{ type: string } & Record<string, unknown>>;
  /**
   * CWK-6: the trigger of its earlier versions. An update replaces it with `trigger` in an automation that still starts by
   * exactly this; a trigger that people changed stays theirs.
   */
  readonly formerTrigger?: Readonly<{ type: string } & Record<string, unknown>>;
  /** The first message's instructions (at most 8,000 characters). */
  readonly instructions: string;
  /** Each tool's setting; a tool left out gets the default (reads Allow, writes Confirm). */
  readonly tools: Readonly<Record<string, RecommendedToolPolicy>>;
  /** `AutomationRestrictions` an added automation starts with; left out, the defaults. */
  readonly restrictions?: Readonly<Record<string, unknown>>;
  /**
   * SYNC-1.2: a run **Add** starts at once when the person confirms its estimated cost: the entry's action with "first
   * run" as what started it. `scope` says what it checks and what the estimate counts; `usdPerDocument` is the
   * estimate for one document (at most 10). RPO-13: `typicalMonth` is what the estimate of a month counts once it is on:
   * so many runs that reach the agent, each reading so many documents.
   */
  readonly firstRun?: Readonly<{ scope: RecommendedFirstRunScope; usdPerDocument: number; typicalMonth: Readonly<{ runs: number; documentsPerRun: number }> }>;
  /**
   * SYNC-1.2: platform-api's kill switch of the entry (`flags/registry.ts`): while it is off the entry is not listed nor
   * added, and the runs of automations added from it are skipped `feature_disabled`.
   */
  readonly flag?: string;
  /**
   * SYNC-5: Add needs a knowledge file of the project or its organisation, which the person picks (Architecture
   * standards: the team's standards). The added automation's action names it (`knowledgeFileId`), its runs' first
   * message names it, and an update keeps it.
   */
  readonly knowledgeFile?: 'required';
  /**
   * FDB-1: its runs need the project's quick model only (a small model of its AI connection; the default when it has
   * none): short work that comes often. The chat of a run names the model, and a person who goes on with it can choose another.
   * LRN-4: the second answer of **Improve our skills** runs on the default model.
   */
  readonly model?: 'quick';
  /** SGN-4.2: listed and added only in a programme (it works with what only a programme has); left out, in every project. */
  readonly onlyIn?: 'programme';
  /**
   * LRN-1: the entry is a cloud task, not a question to the project agent: `instructions` is its prompt (at most 4,000
   * characters), for a run without a work item; with `useTriggerWorkItem` a run works on the work item that fired it. It has
   * no skill and no tools.
   */
  readonly task?: Readonly<{ useTriggerWorkItem: boolean }>;
  /**
   * Only Owners and Admins may add it and switch it on. LRN-1: its restrictions hold a risky setting (pull requests, work without asking);
   * LRN-4: it learns from what everybody in the project said to the agents.
   */
  readonly adminsOnly?: true;
}

/** What a first run checks: every design document (`design`, `system_design`) of the project with code links. */
export const RECOMMENDED_FIRST_RUN_SCOPES = ['design_documents_with_code_links'] as const;
export type RecommendedFirstRunScope = (typeof RECOMMENDED_FIRST_RUN_SCOPES)[number];

/** The document kinds a first run of scope `design_documents_with_code_links` checks. */
export const FIRST_RUN_DOCUMENT_KINDS: readonly string[] = ['design', 'system_design'];

/** An entry's id. */
export const RECOMMENDED_ENTRY_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** The entries the app ships, in the order the catalogue lists them. */
export const RECOMMENDED_AUTOMATIONS: readonly RecommendedAutomationEntry[] = [
  DETECT_CODE_DRIFT_ENTRY,
  REQUIREMENTS_AND_DESIGN_IN_STEP_ENTRY,
  CHECK_DESIGN_REFERENCES_ENTRY,
  ARCHITECTURE_STANDARDS_ENTRY,
  DOCUMENT_NEW_CODE_ENTRY,
  WEEKLY_DECISION_LOG,
  RELEASE_NOTES_EACH_FRIDAY,
  TRIAGE_FEEDBACK_ENTRY,
  DECIDE_ON_FEEDBACK_ENTRY,
  BUILD_IT_ENTRY,
  IMPROVE_SKILLS_ENTRY,
  PROGRAMME_WEEK,
];

/** LRN-4: platform-api knows its runs by it. */
export { IMPROVE_SKILLS_ID };

/** What is wrong with a catalogue as a whole (each entry's fields are checked against the API's schemas). Pure. */
export function catalogueProblems(entries: readonly RecommendedAutomationEntry[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    if (!RECOMMENDED_ENTRY_ID.test(e.id) || e.id.length > 64) problems.push(`${e.id}: the id is not lower-case words joined by dashes (at most 64 characters)`);
    if (seen.has(e.id)) problems.push(`${e.id}: two entries have this id`);
    seen.add(e.id);
    if (!Number.isInteger(e.version) || e.version < 1) problems.push(`${e.id}: the version is not a positive integer`);
    if (e.name.trim() === '') problems.push(`${e.id}: no name`);
    if (e.description.trim() === '' || [...e.description].length > 1000) problems.push(`${e.id}: the description is empty or longer than 1,000 characters`);
    if (e.skill !== null && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(e.skill)) problems.push(`${e.id}: the skill is not a skill name`);
    if (e.trigger.type === 'code_push' && 'repositoryId' in e.trigger) problems.push(`${e.id}: a code push names no repository (the person picks one when they add it)`);
    if (e.firstRun && (!(RECOMMENDED_FIRST_RUN_SCOPES as readonly string[]).includes(e.firstRun.scope) || !(e.firstRun.usdPerDocument > 0 && e.firstRun.usdPerDocument <= 10))) {
      problems.push(`${e.id}: the first run's scope is not known, or its cost per document is not above 0 and at most 10`);
    }
    if (e.firstRun && !(e.firstRun.typicalMonth.runs >= 1 && e.firstRun.typicalMonth.runs <= 1000 && e.firstRun.typicalMonth.documentsPerRun >= 1 && e.firstRun.typicalMonth.documentsPerRun <= 30)) {
      problems.push(`${e.id}: a typical month is 1 to 1,000 runs of 1 to 30 documents`);
    }
    if (e.flag !== undefined && !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(e.flag)) problems.push(`${e.id}: the flag is not a flag key`);
    if (e.knowledgeFile !== undefined && e.knowledgeFile !== 'required') problems.push(`${e.id}: knowledgeFile is not 'required'`);
    if (e.model !== undefined && e.model !== 'quick') problems.push(`${e.id}: model is not 'quick'`);
    if (e.onlyIn !== undefined && e.onlyIn !== 'programme') problems.push(`${e.id}: onlyIn is not 'programme'`);
    if (e.task && (e.skill !== null || Object.keys(e.tools).length > 0 || e.knowledgeFile !== undefined || e.firstRun !== undefined)) problems.push(`${e.id}: a cloud task has no skill, tools, knowledge file or first run`);
    if (e.knowledgeFile === 'required' && e.trigger.type === 'code_push') problems.push(`${e.id}: a code push entry cannot also ask for a knowledge file`);
  }
  return problems;
}

/** The entries a project's catalogue lists: those without a skill, and those whose skill ships. Pure. */
export function listedEntries(entries: readonly RecommendedAutomationEntry[], skillShips: (name: string) => boolean): RecommendedAutomationEntry[] {
  return entries.filter((e) => e.skill === null || skillShips(e.skill));
}

/** The entry of an id, listed or not (null: the app does not ship it). Pure. */
export function entryOf(entries: readonly RecommendedAutomationEntry[], id: string): RecommendedAutomationEntry | null {
  return entries.find((e) => e.id === id) ?? null;
}

/** Whether adding the entry needs the project's repository (its trigger is a code push). Pure. */
export const entryNeedsRepository = (e: Pick<RecommendedAutomationEntry, 'trigger'>): boolean => e.trigger.type === 'code_push';

/** SYNC-5: whether adding the entry needs a knowledge file, which its automation checks against. Pure. */
export const entryNeedsKnowledgeFile = (e: Pick<RecommendedAutomationEntry, 'knowledgeFile'>): boolean => e.knowledgeFile === 'required';

/** The action an entry makes (what an update replaces): an `agent_prompt`, or the cloud task of an entry with a `task`. Pure. */
export type RecommendedEntryAction =
  | { type: 'agent_prompt'; instructions: string; tools: Record<string, RecommendedToolPolicy>; skill: string | null }
  | { type: 'cloud_task'; prompt: string; useTriggerWorkItem: boolean };

export function entryAction(e: RecommendedAutomationEntry): RecommendedEntryAction {
  if (e.task) return { type: 'cloud_task', prompt: e.instructions, useTriggerWorkItem: e.task.useTriggerWorkItem };
  return { type: 'agent_prompt', instructions: e.instructions, tools: { ...e.tools }, skill: e.skill };
}
