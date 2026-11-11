import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { PermissionManager } from '../permission-manager.ts';
import { projectSkillOffReason, runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../../config/trusted-folders.ts';
import { isProjectToolOn, setProjectToolSwitch } from '../../../projects/tools.ts';

const SESSION = 'project-skill-switch-test';

describe('a skill switched off for the project (PRJ-08)', () => {
  let workspace: string;

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), 'project-skill-switch-'));
    for (const slug of ['commit', 'review']) {
      mkdirSync(join(workspace, 'skills', slug), { recursive: true });
      writeFileSync(join(workspace, 'skills', slug, 'SKILL.md'), `---\nname: ${slug}\ndescription: ${slug}\n---\nDo it.\n`);
    }
    addTrustedFolder(workspace);
    initializeModeState(SESSION, 'allow-all');
  });

  afterEach(() => {
    cleanupModeState(SESSION);
    removeTrustedFolder(workspace);
    rmSync(workspace, { recursive: true, force: true });
  });

  const tools = setProjectToolSwitch(undefined, 'skills', 'review', false);
  const check = (skill: string, extra: Partial<PreToolUseInput> = {}) => runPreToolUseChecks({
    toolName: 'Skill',
    input: { skill },
    sessionId: SESSION,
    permissionMode: 'allow-all',
    workspaceRootPath: workspace,
    workspaceId: 'ws',
    workingDirectory: workspace,
    activeSourceSlugs: [],
    allSourceSlugs: [],
    hasSourceActivation: false,
    permissionManager: new PermissionManager({ workspaceId: 'ws', sessionId: SESSION, workingDirectory: workspace }),
    isSkillAllowed: (slug) => isProjectToolOn(tools, 'skills', slug),
    ...extra,
  });

  it('refuses the Skill call, even when the agent names it from memory or qualified', () => {
    expect(check('review')).toEqual({ type: 'block', reason: projectSkillOffReason('review') });
    expect(check('ws:review')).toEqual({ type: 'block', reason: projectSkillOffReason('review') });
    expect(projectSkillOffReason('review')).toContain('switched off for this project');
  });

  it('names the mode when the skill is limited to other modes (SKL-09)', () => {
    const reason = 'The skill "commit" is not available in the code mode: it is limited to debug.';
    expect(check('commit', {
      isSkillAllowed: () => false,
      skillRefusal: (slug) => (slug === 'commit' ? reason : undefined),
    })).toEqual({ type: 'block', reason });
    // Not a mode refusal: the project's reason, as before
    expect(check('review', { skillRefusal: () => undefined })).toEqual({ type: 'block', reason: projectSkillOffReason('review') });
  });

  it('runs a skill the project has on', () => {
    expect(check('commit').type).not.toBe('block');
  });

  it('runs every skill outside a project', () => {
    expect(check('review', { isSkillAllowed: undefined }).type).not.toBe('block');
  });
});
