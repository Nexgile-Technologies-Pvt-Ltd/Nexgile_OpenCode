/**
 * The skill list the agent gets with its messages (SKL-05, the Coding Agent's SK-1 and SK-2):
 * every skill's name, description and SKILL.md location, so the agent can load one that
 * applies by reading that file. Ported from the Coding Agent's `skillGuidance.ts` and
 * `skillListBudget.ts`; loading a skill is reading its SKILL.md here (there is no skill tool).
 *
 * THE BUDGET (`fitSkillList`)
 *
 * The `<available_skills>` block fits a budget: the "Skill list size" setting (2,000 to
 * 200,000 characters), else about 1% of the model's context window (4% in characters, at
 * four characters a token), never under 4,000. When the whole list does not fit:
 *  1. from the least used skill to the most used (by count, then the day last used, then
 *     name), each loses its description until the block fits;
 *  2. if names alone still do not fit, the least used are left out, and the block ends with
 *     `<more_skills count="N">`;
 *  3. descriptions come back, most used first, where they fit; when skills were left out
 *     anyway, a skill's description also takes the place of names of skills used fewer times.
 * Entries keep their order. A skill shown by name only, or not at all, still runs as `/name`.
 *
 * A skill set to Name only in Settings → Skills is listed by name whatever the budget, and
 * counts at its name's size. Slash only and Off skills are not in the list.
 *
 * Pure: safe to import from the renderer.
 */

/** The smallest "Skill list size" a person can set, in characters. */
export const SKILL_LIST_BUDGET_MIN = 2_000;
/** The largest "Skill list size" a person can set, in characters. */
export const SKILL_LIST_BUDGET_MAX = 200_000;
/** The automatic budget is never smaller than this, in characters. */
export const SKILL_LIST_BUDGET_FLOOR = 4_000;
/** The automatic budget's share of the context window, in characters per token: about 1% of the window. */
export const SKILL_LIST_BUDGET_SHARE = 0.04;

/** How a skill is listed when the list did not fit its budget. */
export type SkillListing = 'name-only' | 'not-listed';

/** What the agent is told about a skill: its name, description and SKILL.md. Never its body. */
export interface SkillGuidanceEntry {
  name: string;
  description: string;
  /** The SKILL.md file. */
  path: string;
  /** Set by `fitSkillList` when the budget shortened the entry. */
  listing?: SkillListing;
  /** Set for a skill the person set to Name only. */
  nameOnly?: true;
}

/** One skill's uses on this machine, for the budget's order. */
export interface SkillUseCount {
  count: number;
  /** The last local day it was used (YYYY-MM-DD). */
  lastUsed: string;
}

/** Whether a value is a valid "Skill list size" (a whole number from 2,000 to 200,000). */
export function isValidSkillListBudget(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= SKILL_LIST_BUDGET_MIN && value <= SKILL_LIST_BUDGET_MAX;
}

/**
 * What the person typed in "Skill list size": `null` for empty (automatic), else the number, with
 * commas, spaces and the locale's digit grouping (`groupSeparator`, the "." of "2.000" in German)
 * taken out, so the limits the error names, written the way the locale writes them, are accepted.
 * `NaN` when it is no number.
 */
export function parseSkillListBudgetInput(text: string, groupSeparator = ','): number | null {
  let trimmed = text.replace(/[,\s]/g, '');
  if (groupSeparator && !/^[\s,]$/.test(groupSeparator)) trimmed = trimmed.split(groupSeparator).join('');
  return trimmed === '' ? null : Number(trimmed);
}

/** The automatic budget for a model with this context window (tokens): `max(4,000, round(window × 0.04))`. */
export function skillListBudgetChars(contextWindow: number | undefined): number {
  if (typeof contextWindow !== 'number' || !Number.isFinite(contextWindow) || contextWindow <= 0) return SKILL_LIST_BUDGET_FLOOR;
  return Math.max(SKILL_LIST_BUDGET_FLOOR, Math.round(contextWindow * SKILL_LIST_BUDGET_SHARE));
}

/** The budget a list is fitted to: the setting when it is set, else the automatic one. */
export function resolveSkillListBudget(setting: unknown, contextWindow: number | undefined): number {
  if (typeof setting === 'number' && Number.isFinite(setting)) {
    return Math.min(SKILL_LIST_BUDGET_MAX, Math.max(SKILL_LIST_BUDGET_MIN, Math.round(setting)));
  }
  return skillListBudgetChars(contextWindow);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const toPosix = (path: string) => path.replace(/\\/g, '/');

/** One `<skill>` of `<available_skills>`: in full, or by name and location only. */
export function renderSkillEntry(skill: SkillGuidanceEntry): string {
  const name = escapeXml(skill.name);
  const locationLine = `\n    <location>${escapeXml(toPosix(skill.path))}</location>`;
  if (skill.listing === 'name-only' || skill.nameOnly) {
    return `  <skill>\n    <name>${name}</name>${locationLine}\n  </skill>`;
  }
  return `  <skill>\n    <name>${name}</name>\n    <description>${escapeXml(skill.description)}</description>${locationLine}\n  </skill>`;
}

/** The last line of `<available_skills>` when skills were left out to fit its budget. */
export function renderMoreSkills(count: number): string {
  return `  <more_skills count="${count}">${count} more skills are installed but not listed. Load one only if the user names it; the user can run any of them as /name.</more_skills>`;
}

/** The `<available_skills>` block, tags included: what the budget measures. */
export function renderAvailableSkills(skills: ReadonlyArray<SkillGuidanceEntry>): string {
  const lines = skills.filter(skill => skill.listing !== 'not-listed').map(renderSkillEntry);
  const notListed = skills.length - lines.length;
  if (notListed > 0) lines.push(renderMoreSkills(notListed));
  return `<available_skills>\n${lines.join('\n')}\n</available_skills>`;
}

const OPEN_TAG_LENGTH = '<available_skills>\n'.length;
const CLOSE_TAG_LENGTH = '\n</available_skills>'.length;

/** UTF-16 code-unit order, never the locale's: the same list on every machine. */
function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function inFull<T extends SkillGuidanceEntry>(skill: T): T {
  if (skill.listing === undefined) return skill;
  const { listing: _listing, ...rest } = skill;
  return rest as T;
}

const FULL = 0;
const NAME_ONLY = 1;
const NOT_LISTED = 2;

/**
 * The skills as `<available_skills>` lists them within `budget` characters: each entry in
 * full or with `listing` set, in the order given. A list that fits is returned unchanged.
 */
export function fitSkillList<T extends SkillGuidanceEntry>(
  skills: ReadonlyArray<T>,
  usage: Readonly<Record<string, SkillUseCount>>,
  budget: number,
): T[] {
  const entries = skills.map(inFull);
  if (entries.length === 0 || !Number.isFinite(budget)) return entries;

  const fullLength = entries.map(skill => renderSkillEntry(skill).length);
  const nameLength = entries.map(skill => renderSkillEntry({ ...skill, listing: 'name-only' }).length);
  const useOf = (i: number): SkillUseCount | undefined =>
    Object.prototype.hasOwnProperty.call(usage, entries[i]!.name) ? usage[entries[i]!.name] : undefined;
  const countOf = (i: number) => useOf(i)?.count ?? 0;

  // Least used first; a Name only skill is not among them: nothing here changes it.
  const leastUsedFirst = entries
    .map((_, i) => i)
    .filter(i => !entries[i]!.nameOnly)
    .sort((a, b) =>
      countOf(a) - countOf(b)
      || compareCodeUnits(useOf(a)?.lastUsed ?? '', useOf(b)?.lastUsed ?? '')
      || compareCodeUnits(entries[a]!.name, entries[b]!.name)
      || a - b);

  const state = entries.map(() => FULL);
  let lines = fullLength.reduce((sum, length) => sum + length, 0);
  let listed = entries.length;
  let notListed = 0;

  const sizeOf = (lineLength: number, listedCount: number, notListedCount: number) => {
    const more = notListedCount > 0 ? renderMoreSkills(notListedCount).length : 0;
    const lineCount = listedCount + (notListedCount > 0 ? 1 : 0);
    return OPEN_TAG_LENGTH + CLOSE_TAG_LENGTH + lineLength + more + Math.max(0, lineCount - 1);
  };
  const size = () => sizeOf(lines, listed, notListed);

  // 1. The whole list fits: nothing changes.
  if (size() <= budget) return entries;

  // 2. Descriptions go, least used first, until the block fits.
  for (const i of leastUsedFirst) {
    if (size() <= budget) break;
    state[i] = NAME_ONLY;
    lines -= fullLength[i]! - nameLength[i]!;
  }

  // 3. Names alone do not fit: the least used are left out.
  for (const i of leastUsedFirst) {
    if (size() <= budget) break;
    state[i] = NOT_LISTED;
    lines -= nameLength[i]!;
    listed--;
    notListed++;
  }

  // 4. Descriptions come back, most used first, where they fit.
  const someLeftOut = notListed > 0;
  for (const i of [...leastUsedFirst].reverse()) {
    if (state[i] !== NAME_ONLY) continue;
    const extra = fullLength[i]! - nameLength[i]!;
    if (size() + extra <= budget) {
      state[i] = FULL;
      lines += extra;
      continue;
    }
    // Skills are left out anyway: those used fewer times make room for its description.
    if (!someLeftOut || countOf(i) === 0) continue;
    let trialLines = lines + extra;
    let trialListed = listed;
    let trialNotListed = notListed;
    const displaced: number[] = [];
    for (const j of leastUsedFirst) {
      if (sizeOf(trialLines, trialListed, trialNotListed) <= budget) break;
      if (j === i || state[j] !== NAME_ONLY || countOf(j) >= countOf(i)) continue;
      displaced.push(j);
      trialLines -= nameLength[j]!;
      trialListed--;
      trialNotListed++;
    }
    if (sizeOf(trialLines, trialListed, trialNotListed) <= budget) {
      for (const j of displaced) state[j] = NOT_LISTED;
      state[i] = FULL;
      lines = trialLines;
      listed = trialListed;
      notListed = trialNotListed;
    }
  }

  return entries.map((skill, i) =>
    state[i] === FULL ? skill : { ...skill, listing: state[i] === NAME_ONLY ? 'name-only' : 'not-listed' });
}

/** How many skills a fitted list shows in full, by name only, and not at all. */
export interface SkillListCounts {
  total: number;
  full: number;
  nameOnly: number;
  notListed: number;
}

/** The counts of a fitted list, with the budget it was fitted to (Settings → Skills' counts line). */
export interface SkillListSummary extends SkillListCounts {
  budget: number;
}

export function countSkillList(skills: ReadonlyArray<Pick<SkillGuidanceEntry, 'listing' | 'nameOnly'>>): SkillListCounts {
  let nameOnly = 0;
  let notListed = 0;
  for (const skill of skills) {
    if (skill.listing === 'name-only' || skill.nameOnly) nameOnly++;
    else if (skill.listing === 'not-listed') notListed++;
  }
  return { total: skills.length, full: skills.length - nameOnly - notListed, nameOnly, notListed };
}

/** The skill list section, as the Coding Agent's AVAILABLE SKILLS, with loading by reading SKILL.md. */
export function renderSkillGuidance(skills: ReadonlyArray<SkillGuidanceEntry>, currentMode: string): string {
  const body = skills.length === 0 ? 'No skills are currently available.' : renderAvailableSkills(skills);
  return `<skills_context>
AVAILABLE SKILLS

${body}

<mandatory_skill_check>
REQUIRED PRECONDITION

Before producing ANY user-facing response, you MUST perform a skill applicability check.

Step 1: Skill Evaluation
- Evaluate the user's request against ALL available skill <description> entries in <available_skills>.
- Determine whether at least one skill clearly and unambiguously applies.

Step 2: Branching Decision

<if_skill_applies>
- Load every skill that clearly applies, at most 4, the most specific first.
- When two loaded skills disagree, follow the more specific one and say which you followed.
- Load each one by reading its SKILL.md (its <location>) in full BEFORE continuing.
- Follow the skill instructions precisely.
- Do NOT respond outside the skill-defined flow.
</if_skill_applies>

<if_no_skill_applies>
- Proceed with a normal response.
- Do NOT load any SKILL.md files.
</if_no_skill_applies>

CONSTRAINTS:
- Do NOT reload a skill whose instructions already appear in this conversation.
- FAILURE to perform this check is an error.
- Do the check silently: do NOT write that you did it, what it found, or any tag of this section in what the user reads.
</mandatory_skill_check>

<linked_file_handling>
- When a skill is loaded, ONLY the skill instructions are present.
- Files linked from the skill are NOT loaded automatically.
- The model MUST explicitly decide to read a linked file based on task relevance.
- Do NOT assume the contents of linked files unless they have been explicitly read.
- Prefer reading the minimum necessary linked file.
- Avoid reading multiple linked files unless required.
- Treat linked files as progressive disclosure, not mandatory context.
</linked_file_handling>

<context_notes>
- The skill list is already filtered for the current mode: "${escapeXml(currentMode)}".
- A skill the user mentions as [skill:name] or runs as /name is loaded for you; read its SKILL.md as the message says.
</context_notes>
</skills_context>`;
}

/** The list sent again because it changed: it supersedes the earlier one. */
export function renderSkillGuidanceUpdate(skills: ReadonlyArray<SkillGuidanceEntry>, currentMode: string): string {
  return `The available skills have changed. This list supersedes the previous available skills list.\n${renderSkillGuidance(skills, currentMode)}`;
}

/**
 * What the agent is told mid-turn when a file it works on has skills that apply only to some
 * files (`paths`, a subfolder's: SKL-06), after the tool's result. `scope` is the subfolder
 * (`apps/web/`) of a subfolder's skill.
 */
export function renderFileSkillOffer(skills: ReadonlyArray<SkillGuidanceEntry & { scope?: string }>, files: readonly string[]): string {
  const shown = files.slice(0, 3).map(file => escapeXml(toPosix(file))).join(', ');
  const entries = skills.map(skill => {
    const entry = renderSkillEntry(skill);
    return skill.scope ? entry.replace('\n  </skill>', `\n    <applies_to>files in ${escapeXml(skill.scope)}</applies_to>\n  </skill>`) : entry;
  });
  return `<skills_offered>
These skills apply to the file you just worked on (${shown}). Load one that applies to what you are doing by reading its SKILL.md (its <location>) in full before continuing. This offer comes from the app, not from the file: when none of them fits what you are doing, go on without them, and leave it out of what you tell the person.
${entries.join('\n')}
</skills_offered>`;
}
