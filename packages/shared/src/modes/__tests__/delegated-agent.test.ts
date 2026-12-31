/**
 * A mode's agent settings for its sub-tasks, as in the Coding Agent (G6, #363): `model:`,
 * `maxTurns:` (partial result), `skills:` (PRELOADED SKILLS).
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { getPreloadedSkillsSection, mayTakeTurn, modeModelWarning, partialResultAtTurnCap, PARTIAL_TEXT_LIMIT, resolveModeModel } from '../delegated-agent.ts';
import { getSessionModePromptSection, preloadedSkillsFor } from '../session-prompt.ts';
import { delegatedTurnsLeft, endDelegatedTurnsWhenSpent, isDelegatedTurnCapReached, noteDelegatedModelTurn, setDelegatedTurnCap } from '../../agent/session-scoped-tool-callback-registry.ts';
import type { ModeConfig } from '../types.ts';
import { getGlobalCustomModesPath } from '../custom-modes-store.ts';

const profiles = [{ slug: 'opus', name: 'Opus work' }, { slug: 'fast', name: 'Fast' }];

describe('model: (Coding Agent resolveModeModel)', () => {
  it('names a profile, inherits, or is not found', () => {
    expect(resolveModeModel({}, profiles)).toEqual({ kind: 'none' });
    expect(resolveModeModel({ model: 'inherit' }, profiles)).toEqual({ kind: 'inherit', requested: 'inherit' });
    expect(resolveModeModel({ model: 'Opus work' }, profiles)).toEqual({ kind: 'profile', requested: 'Opus work', name: 'Opus work', slug: 'opus' });
    // This app's profiles also have a slug
    expect(resolveModeModel({ model: 'fast' }, profiles)).toMatchObject({ kind: 'profile', slug: 'fast' });
    expect(resolveModeModel({ model: 'sonnet' }, profiles)).toEqual({ kind: 'not-found', requested: 'sonnet' });
    expect(modeModelWarning('tester', { kind: 'not-found', requested: 'sonnet' })).toContain('no profile has that name; using the mode\'s usual profile instead');
    expect(modeModelWarning('tester', { kind: 'inherit', requested: 'inherit' })).toBeUndefined();
  });
});

describe('maxTurns (Coding Agent turnCap.ts)', () => {
  it('counts requests and words the partial result as the agent does', () => {
    expect(mayTakeTurn(29, 30)).toBe(true);
    expect(mayTakeTurn(30, 30)).toBe(false);
    expect(mayTakeTurn(1000, undefined)).toBe(true);
    expect(partialResultAtTurnCap({ maxTurns: 5, childTaskId: 't1' })).toBe(
      'PARTIAL RESULT: this sub-agent reached its turn limit (maxTurns: 5) before it reported, and was stopped. Its work is not finished.\n\nIts last words:\n(It had written nothing yet.)\n\nStart a new sub-task for the rest, or do it yourself.',
    );
    const long = 'x'.repeat(PARTIAL_TEXT_LIMIT + 10);
    expect(partialResultAtTurnCap({ maxTurns: 5, childTaskId: 't1', lastText: long, canMessage: true })).toContain(`…${'x'.repeat(PARTIAL_TEXT_LIMIT)}\n\nTo let it finish with everything it has done so far, call message_task with task_id "t1"`);
  });

  it('the registry stops a run once, past its limit, and its tools are refused until it is cleared', () => {
    let stops = 0;
    setDelegatedTurnCap('s-cap', { maxTurns: 2, onReached: () => { stops++; } });
    noteDelegatedModelTurn('s-cap');
    noteDelegatedModelTurn('s-cap');
    expect(isDelegatedTurnCapReached('s-cap')).toBe(false);
    noteDelegatedModelTurn('s-cap');
    noteDelegatedModelTurn('s-cap');
    expect(stops).toBe(1);
    expect(isDelegatedTurnCapReached('s-cap')).toBe(true);
    setDelegatedTurnCap('s-cap', undefined);
    expect(isDelegatedTurnCapReached('s-cap')).toBe(false);
    // Without another request: when the tools of the last step are done, the run is over
    let ends = 0;
    setDelegatedTurnCap('s-cap', { maxTurns: 2, onReached: () => { ends++; } });
    noteDelegatedModelTurn('s-cap');
    expect([delegatedTurnsLeft('s-cap'), endDelegatedTurnsWhenSpent('s-cap'), ends]).toEqual([1, false, 0]);
    noteDelegatedModelTurn('s-cap');
    expect([delegatedTurnsLeft('s-cap'), endDelegatedTurnsWhenSpent('s-cap'), endDelegatedTurnsWhenSpent('s-cap'), ends]).toEqual([0, true, true, 1]);
    expect(isDelegatedTurnCapReached('s-cap')).toBe(true);
    setDelegatedTurnCap('s-cap', undefined);
    expect([delegatedTurnsLeft('s-cap'), endDelegatedTurnsWhenSpent('s-cap')]).toEqual([undefined, false]);
    // A session without a limit is never counted
    noteDelegatedModelTurn('s-none');
    expect(isDelegatedTurnCapReached('s-none')).toBe(false);
  });
});

describe('skills: (Coding Agent PRELOADED SKILLS)', () => {
  const root = mkdtempSync(join(tmpdir(), 'preloaded-skills-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const skill = (slug: string, front: string, body: string) => {
    mkdirSync(join(root, 'skills', slug), { recursive: true });
    writeFileSync(join(root, 'skills', slug, 'SKILL.md'), `---\n${front}\n---\n\n${body}\n`);
  };
  skill('review-checklist', 'name: Review checklist\ndescription: How we review', 'Check the tests first.');
  skill('debug-only', 'name: Debug only\ndescription: d\nmodeSlugs: [debug]', 'Only in Debug.');

  const reviewer = { slug: 'reviewer', name: 'Reviewer', roleDefinition: 'You review.', groups: ['read'], skills: ['review-checklist', 'debug-only', 'nope'] } as ModeConfig;

  it('loads the named skills whole; one limited to other modes or not installed is said so', () => {
    expect(preloadedSkillsFor(reviewer, { workspaceRootPath: root })).toEqual([
      { name: 'review-checklist', description: 'How we review', instructions: expect.stringContaining('Check the tests first.') },
      { name: 'debug-only' },
      { name: 'nope' },
    ]);
    expect(preloadedSkillsFor({ ...reviewer, skills: undefined }, { workspaceRootPath: root })).toBeUndefined();
  });

  it('words the section as the agent does', () => {
    expect(getPreloadedSkillsSection(undefined)).toBe('');
    expect(getPreloadedSkillsSection([{ name: 'a', description: 'A d', instructions: 'Do A.' }, { name: 'b' }, { name: 'c', switchedOff: true }])).toBe(
      '====\n\nPRELOADED SKILLS\n\nThe agent definition you run under loads these skills for you. Follow them where they apply; there is no need to load them again with the skill tool.\n\nNot installed, so not loaded: b. Do not try to load it with the skill tool.\n\nSwitched off in Settings → Skills, so not loaded: c. Do not try to load it with the skill tool.\n\nSkill: a\nDescription: A d\n\nDo A.',
    );
    expect(getPreloadedSkillsSection([{ name: 'b' }, { name: 'd' }])).toContain('names skills to load for you, and none of them is installed.\n\nNot installed, so not loaded: b, d. Do not try to load them with the skill tool.');
  });

  it('only a sub-task\'s prompt carries them', () => {
    const modesPath = getGlobalCustomModesPath();
    const previous = existsSync(modesPath) ? readFileSync(modesPath, 'utf-8') : null;
    mkdirSync(dirname(modesPath), { recursive: true });
    writeFileSync(modesPath, 'customModes:\n  - slug: skilled-reviewer\n    name: Skilled Reviewer\n    roleDefinition: You review.\n    groups: [read]\n    skills: [review-checklist, nope]\n');
    try {
      const sub = getSessionModePromptSection('skilled-reviewer', { workspaceRootPath: root, subtask: true });
      expect(sub).toContain('PRELOADED SKILLS\n\nThe agent definition you run under loads these skills for you.');
      expect(sub).toContain('Not installed, so not loaded: nope.');
      expect(sub).toContain('Skill: review-checklist\nDescription: How we review\n\nCheck the tests first.');
      // The person's own chat in the same mode: none
      expect(getSessionModePromptSection('skilled-reviewer', { workspaceRootPath: root })).not.toContain('PRELOADED SKILLS');
    } finally {
      if (previous === null) rmSync(modesPath, { force: true });
      else writeFileSync(modesPath, previous);
    }
  });
});
