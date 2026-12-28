/**
 * LRN-1: the six lines "From idea to live code": each names a Recommended automation that ships, that automation is its own, and an
 * automation a team made itself is recognised by what starts it and what it does, never by its name.
 */
import { describe, expect, test } from 'bun:test';
import { doesTheSame, IDEA_TO_CODE_LINES, isIdeaToCodeLine, LINE_NEEDS, lineOf, LINES, repositoriesOf, type IdeaToCodeLine, type LineAutomation } from '../automations/lines.ts';
import { entryAction, entryOf, RECOMMENDED_AUTOMATIONS } from '../automations/recommended.ts';
import { BUILD_IT_ENTRY, BUILD_IT_LABEL } from '../automations/recommended/build-it.ts';

const REPO = '0190a1b2-0000-7000-8000-0000000000e1';

/** The Recommended automation of a line, as a project has it that made the same by hand (no `recommendedId`). */
function byHand(line: IdeaToCodeLine, change: Partial<LineAutomation> = {}): LineAutomation {
  const e = entryOf(RECOMMENDED_AUTOMATIONS, LINES[line].entryId)!;
  return {
    recommendedId: null,
    triggers: [e.trigger.type === 'code_push' ? { ...e.trigger, repositoryId: REPO } : e.trigger],
    action: entryAction(e),
    restrictions: (e.restrictions ?? {}) as LineAutomation['restrictions'],
    ...change,
  };
}

describe('the six lines', () => {
  test('stand in the order of the work, each with a Recommended automation of its own that ships', () => {
    expect([...IDEA_TO_CODE_LINES]).toEqual(['sort', 'decide', 'build', 'compare', 'design', 'weekly']);
    const entries = IDEA_TO_CODE_LINES.map((line) => LINES[line].entryId);
    expect(new Set(entries).size).toBe(6);
    for (const id of entries) expect(entryOf(RECOMMENDED_AUTOMATIONS, id)).not.toBeNull();
    expect(isIdeaToCodeLine('sort')).toBe(true);
    expect(isIdeaToCodeLine('sorted')).toBe(false);
  });

  test('each proposes a limit for the month that holds at least ten runs, and names only needs that exist', () => {
    for (const line of IDEA_TO_CODE_LINES) {
      const e = entryOf(RECOMMENDED_AUTOMATIONS, LINES[line].entryId)!;
      expect(LINES[line].monthUsd).toBeGreaterThanOrEqual(10 * Number(e.restrictions?.maxCostUsdPerRun ?? 1));
      for (const need of LINES[line].needs) expect(LINE_NEEDS).toContain(need);
    }
    // what starts on a push needs a repository first, then one whose pushes are heard of
    expect(LINES.compare.needs.slice(0, 2)).toEqual(['repository', 'pushes']);
    expect(LINES.build.needs).toEqual(['repository', 'workspace']);
  });

  test('Build it starts from its label, works on the item, and only Owners and Admins may add it', () => {
    expect(BUILD_IT_ENTRY.trigger).toEqual({ type: 'work_item_labeled', labels: [BUILD_IT_LABEL] });
    expect(BUILD_IT_ENTRY.restrictions).toMatchObject({ maxCostUsdPerRun: 5, maxRunsPerDay: 5, maxCostUsdPerDay: 25, maxAtOnce: 2 });
    expect(entryAction(BUILD_IT_ENTRY)).toEqual({ type: 'cloud_task', prompt: BUILD_IT_ENTRY.instructions, useTriggerWorkItem: true });
    expect(BUILD_IT_ENTRY.adminsOnly).toBe(true);
    expect(BUILD_IT_ENTRY.instructions.length).toBeLessThanOrEqual(4000);
  });
});

describe('what does the same as a line', () => {
  test('the automation of the line made by hand is its own, and no other line’s', () => {
    for (const line of IDEA_TO_CODE_LINES) {
      expect(IDEA_TO_CODE_LINES.filter((l) => doesTheSame(l, byHand(line)))).toEqual([line]);
      expect(lineOf(byHand(line))).toBe(line);
    }
  });

  test('one that was added from the Recommended automation stays the line’s, whatever its people changed', () => {
    for (const line of IDEA_TO_CODE_LINES) {
      const changed = byHand(line, { recommendedId: LINES[line].entryId, triggers: [{ type: 'release_frozen' }], action: { type: 'agent_prompt', instructions: 'x', tools: {} } });
      expect(lineOf(changed)).toBe(line);
    }
  });

  test('another start or another task is not the same', () => {
    const cases: Array<[string, LineAutomation]> = [
      ['sorts the items of one theme only', byHand('sort', { triggers: [{ type: 'feedback_created', themeId: REPO }] })],
      ['sorts on a schedule', byHand('sort', { triggers: [{ type: 'schedule', cron: '0 6 * * *', timezone: 'UTC' }] })],
      ['answers feedback without sorting it', byHand('sort', { action: { type: 'agent_prompt', instructions: 'Say thank you', tools: { add_comment: 'confirm' }, skill: null } })],
      ['may not sort', byHand('sort', { action: { type: 'agent_prompt', instructions: 'x', tools: { triage_feedback: 'deny' }, skill: null } })],
      ['grooms the themes with a skill', byHand('decide', { action: { type: 'agent_prompt', instructions: 'x', tools: { update_feedback_theme: 'confirm' }, skill: 'groom-themes' } })],
      ['a cloud task without the item', byHand('build', { action: { type: 'cloud_task', prompt: 'x', useTriggerWorkItem: false } })],
      ['a cloud task that only reads', byHand('build', { restrictions: { cloudTaskPermissionMode: 'safe' } })],
      ['a cloud task whose mode was never set', byHand('build', { restrictions: {} })],
      ['a review of each push', byHand('compare', { action: { type: 'agent_prompt', instructions: 'x', tools: {}, skill: 'security-review' } })],
      ['a webhook on a push', byHand('compare', { action: { type: 'webhook', url: 'https://hooks.example.com' } })],
      ['a check of a design on a new document', byHand('design', { triggers: [{ type: 'document_created' }] })],
      ['release notes when a release is frozen', byHand('weekly', { triggers: [{ type: 'release_frozen' }] })],
      ['an agent job on a schedule', byHand('weekly', { action: { type: 'agent_job', kind: 'refine' } })],
    ];
    for (const [what, a] of cases) expect([what, lineOf(a)]).toEqual([what, null]);
  });

  test('a second start beside the line’s own does not hide it, and a sorting tool set by hand is enough', () => {
    expect(lineOf(byHand('sort', { triggers: [{ type: 'schedule', cron: '0 6 * * *', timezone: 'UTC' }, { type: 'feedback_created' }] }))).toBe('sort');
    expect(lineOf(byHand('sort', { action: { type: 'agent_prompt', instructions: 'x', tools: { triage_feedback: 'allow' } } }))).toBe('sort');
    // the trigger of version 1 of Build it: a team that has it still has the line
    expect(lineOf(byHand('build', { triggers: [{ type: 'work_item_created', labels: ['build it'] }] }))).toBe('build');
    expect(lineOf(byHand('build', { triggers: [{ type: 'work_item_status', to: ['ready'] }], restrictions: { cloudTaskPermissionMode: 'ask' } }))).toBe('build');
  });

  test('the repositories an automation looks at are those of its pushes', () => {
    expect(repositoriesOf(byHand('compare'))).toEqual([REPO]);
    expect(repositoriesOf({ triggers: [{ type: 'code_push', repositoryId: REPO }, { type: 'schedule' }, { type: 'code_push', repositoryId: 'b' }] })).toEqual([REPO, 'b']);
    expect(repositoriesOf(byHand('sort'))).toEqual([]);
  });
});
