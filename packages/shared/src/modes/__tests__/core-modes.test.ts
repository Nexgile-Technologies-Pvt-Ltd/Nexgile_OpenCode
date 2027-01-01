import { describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fixture from './fixtures/coding-agent-modes.json';
import {
  CORE_BUILTIN_MODES,
  SPECIALIST_MODES,
  claudeDisallowedToolsForMode,
  getAllModes,
  getModeBySlug,
  isHiddenModeSlug,
  isToolOfferedInMode,
  listedModes,
  modeConfigSchema,
  piDisabledToolsForMode,
  specAgentIdForMode,
  type ModeConfig,
} from '../index.ts';
import { evaluateModeToolUse } from '../policy.ts';
import { currentGitBranch, protectedPushReason } from '../git-push-guard.ts';
import { getSessionModePromptSection, PLAN_MODE_APP_NOTE } from '../session-prompt.ts';
import { SPEC_WORKFLOW_PROMPT } from '../prompts/spec-workflow-prompt.ts';
import { CODING_AGENT_COORDINATOR_PROMPT, COORDINATOR_PROMPT, COORDINATOR_PROMPT_CHANGES } from '../prompts/coordinator-prompt.ts';
import { getSystemPrompt } from '../../prompts/system.ts';
import { ensureConfigDir } from '../../config/storage/config-file.ts';

const mode = (slug: string): ModeConfig => getModeBySlug(slug)!;
const sha = (text: string | undefined) => (text === undefined ? null : createHash('sha256').update(text).digest('hex'));

/** This app's only wording changes to the Coding Agent's text ("VS Code" → the app's name). */
function codingAgentText(text: string | undefined): string | undefined {
  return text?.replace('Nexgile Code reopening (source="vscode")', 'VS Code reopening (source="vscode")').replace('(Nexgile Code closed,', '(VS Code closed,');
}

const CORE_SLUGS = ['plan', 'spec', 'code', 'chat', 'debug', 'spec-bootstrap', 'spec-sync', 'orchestrator', 'tester', 'reviewer', 'shipper', 'explore', 'coordinator', 'greenfield'];

describe('core built-in modes (MSH-02)', () => {
  it('lists Plan, Spec, Code, Chat, Debug, Spec Bootstrap, Spec Sync, Orchestrator, Tester, Reviewer, Shipper, then the specialist modes, then this app\'s own modes', () => {
    const names = listedModes(getAllModes()).map(m => m.name);
    expect(names.slice(0, 11)).toEqual([
      'Plan', 'Spec', 'Code', 'Chat', 'Debug', 'Spec Bootstrap', 'Spec Sync', 'Orchestrator', 'Tester', 'Reviewer', 'Shipper',
    ]);
    expect(names.slice(11, 32)).toEqual(SPECIALIST_MODES.map(m => m.name));
    expect(names.slice(32)).toEqual(['Bug Fix', 'Quick Spec']);
  });

  it('puts custom modes after the built-in ones', () => {
    const custom: ModeConfig = { slug: 'my-mode', name: 'Mine', roleDefinition: 'r', groups: ['read'] };
    expect(listedModes(getAllModes([custom])).at(-1)?.slug).toBe('my-mode');
  });

  it('hides Explore, Coordinator and Greenfield from the picker', () => {
    for (const slug of ['explore', 'coordinator', 'greenfield']) {
      expect(isHiddenModeSlug(slug)).toBe(true);
      expect(listedModes(getAllModes()).some(m => m.slug === slug)).toBe(false);
    }
    expect(isHiddenModeSlug('code')).toBe(false);
  });

  it('has exactly the Coding Agent\'s 14 core modes, in its order', () => {
    expect(CORE_BUILTIN_MODES.map(m => m.slug)).toEqual(CORE_SLUGS);
    expect(fixture.modes.slice(0, 14).map(m => m.slug)).toEqual(CORE_SLUGS);
  });

  it('snapshot: each core mode\'s groups, tool lists and options equal the Coding Agent\'s', () => {
    for (const expected of fixture.modes.slice(0, 14)) {
      const actual = mode(expected.slug);
      expect({ slug: actual.slug, name: actual.name, groups: actual.groups }).toEqual({ slug: expected.slug, name: expected.name, groups: expected.groups as ModeConfig['groups'] });
      expect(actual.hidden ?? false).toBe(expected.hidden);
      expect(actual.allowedMcpServers ?? null).toEqual(expected.allowedMcpServers);
      expect(actual.tools ?? null).toEqual(expected.tools);
      expect(actual.disallowedTools ?? null).toEqual(expected.disallowedTools);
      expect(actual.maxTurns ?? null).toBe(expected.maxTurns);
      expect(actual.model ?? null).toBe(expected.model);
    }
  });

  it('copies every core mode\'s text verbatim (role, when to use, description, instructions)', () => {
    for (const expected of fixture.modes.slice(0, 14)) {
      const actual = mode(expected.slug);
      expect({
        slug: actual.slug,
        roleDefinition: sha(codingAgentText(actual.roleDefinition)),
        whenToUse: sha(codingAgentText(actual.whenToUse)),
        description: sha(codingAgentText(actual.description)),
        // The coordinator's own changes (COORDINATOR_PROMPT_CHANGES) are checked below.
        customInstructions: sha(codingAgentText(actual.slug === 'coordinator' ? CODING_AGENT_COORDINATOR_PROMPT : actual.customInstructions)),
      }).toEqual({ slug: expected.slug, ...expected.sha256 });
    }
  });

  it('the coordinator runs the Coding Agent\'s prompt with only OpenCode\'s listed changes', () => {
    expect(mode('coordinator').customInstructions).toBe(COORDINATOR_PROMPT);
    let text = CODING_AGENT_COORDINATOR_PROMPT;
    for (const [from, to] of COORDINATOR_PROMPT_CHANGES) {
      // Each change replaces words the reference has exactly once, and its own words are in the prompt.
      expect(text.split(from).length - 1).toBe(1);
      text = text.replace(from, () => to);
      expect(COORDINATOR_PROMPT).toContain(to);
    }
    expect(text).toBe(COORDINATOR_PROMPT);
    // In a team of several languages each hears their own, and no question ends without a word (#2355)
    expect(COORDINATOR_PROMPT).toContain('- In the language of the words that it answers, whatever language others wrote in before');
    expect(COORDINATOR_PROMPT).toContain("Never for a person's question or request: it always gets an answer");
    // What OpenCode's coordinator is told, as Claude's coordinator works.
    // How many threads an ask makes is the coordinator's judgement of the request (the person's own
    // split wins), never a set count or a fixed example to copy
    expect(COORDINATOR_PROMPT).toContain('How many threads that makes depends on the request, never on a set count');
    // A person who asks for a thread gets one, also for what the coordinator could look up itself
    expect(COORDINATOR_PROMPT).toContain('except when the person asks for a thread ("start a thread that reads the README"): then it is new work, however small it is');
    expect(COORDINATOR_PROMPT).toContain('When the person says how to split it');
    expect(COORDINATOR_PROMPT).toContain('A smaller ask starts at once, even when one thread waits for another');
    expect(COORDINATOR_PROMPT).toContain('Whether an ask is big is your judgement of how much it holds, not a number of threads');
    expect(COORDINATOR_PROMPT).not.toMatch(/more than three threads|three threads or fewer|is three threads/);
    expect(COORDINATOR_PROMPT).not.toContain('Parts of one message that wait for each other are no threads to start');
    expect(COORDINATOR_PROMPT).toContain('RESOLVING A THREAD');
    // A thread's server usually stops when it finishes: no "Open the app" link to a dead localhost
    expect(COORDINATOR_PROMPT).toContain('The app stops a thread\'s dev servers when it reports, so a local address it used (http://localhost:…) leads nowhere afterwards');
    expect(COORDINATOR_PROMPT).toContain('never start another thread for the same work on your own');
    expect(COORDINATOR_PROMPT).toContain('leave the waiting thread as it is: never stop it, and never start another thread for its step');
    expect(COORDINATOR_PROMPT).toContain("pass that thread's id as start_thread's for_thread");
  });

  it('validates every built-in mode against the schema', () => {
    for (const m of getAllModes()) expect(modeConfigSchema.safeParse(m).success).toBe(true);
  });
});

describe('core mode tools and file restrictions (MSH-02)', () => {
  const ws = '/work/app';

  it('lets the Tester write e2e/login.spec.ts and refuses src/app.ts', () => {
    const tester = mode('tester');
    expect(evaluateModeToolUse(tester, 'Write', { file_path: join(ws, 'e2e', 'login.spec.ts') }, { workingDirectory: ws }).type).toBe('allow');
    const refused = evaluateModeToolUse(tester, 'Write', { file_path: join(ws, 'src', 'app.ts') }, { workingDirectory: ws });
    expect(refused.type).toBe('block');
    expect(refused.type === 'block' && refused.reason).toContain('End-to-end journeys in an e2e/ folder');
    // Pi's names reach the pipeline as the same PascalCase names
    expect(evaluateModeToolUse(tester, 'Edit', { path: 'web/e2e/checkout.spec.ts' }, { workingDirectory: ws }).type).toBe('allow');
  });

  it('keeps the Tester to the built-in browser and the playwright source', () => {
    const tester = mode('tester');
    expect(isToolOfferedInMode(tester, 'mcp__session__browser_tool')).toBe(true);
    expect(isToolOfferedInMode(tester, 'mcp__playwright__browser_click')).toBe(true);
    expect(isToolOfferedInMode(tester, 'mcp__github__create_issue')).toBe(false);
  });

  it('refuses the Shipper\'s push to main and lets it push a feature branch', () => {
    const shipper = mode('shipper');
    const push = (command: string) => evaluateModeToolUse(shipper, 'Bash', { command }, { workingDirectory: ws });
    const refused = push('git push origin main');
    expect(refused.type).toBe('block');
    expect(refused.type === 'block' && refused.reason).toContain('never pushes to main');
    expect(push('git push origin HEAD:main').type).toBe('block');
    expect(push('git push --force origin feat/x').type).toBe('block');
    expect(push('git push -u origin feat/login-20261110').type).toBe('allow');
    expect(push('git status --porcelain').type).toBe('allow');
    // Shipper has only the command group: no reading, no editing
    expect(evaluateModeToolUse(shipper, 'Write', { file_path: join(ws, 'a.ts') }, { workingDirectory: ws }).type).toBe('block');
    expect(isToolOfferedInMode(shipper, 'Read')).toBe(false);
  });

  it('gives Orchestrator no file or command tools, only delegation', () => {
    const orchestrator = mode('orchestrator');
    expect(isToolOfferedInMode(orchestrator, 'Read')).toBe(false);
    expect(isToolOfferedInMode(orchestrator, 'Bash')).toBe(false);
    expect(isToolOfferedInMode(orchestrator, 'mcp__session__spawn_session')).toBe(true);
    expect(isToolOfferedInMode(orchestrator, 'Task')).toBe(true);
  });

  it('keeps Reviewer to reading and commands, and Explore to its own read tools', () => {
    expect(piDisabledToolsForMode(mode('reviewer')).sort()).toEqual(['edit', 'write']);
    const explore = mode('explore');
    expect(isToolOfferedInMode(explore, 'Read')).toBe(true);
    expect(isToolOfferedInMode(explore, 'Grep')).toBe(true);
    expect(isToolOfferedInMode(explore, 'WebFetch')).toBe(false);
    expect(isToolOfferedInMode(explore, 'AskUserQuestion')).toBe(false);
  });

  it('limits Spec and Greenfield to the four spec documents', () => {
    for (const slug of ['spec', 'greenfield', 'quick-spec']) {
      const m = mode(slug);
      expect(evaluateModeToolUse(m, 'Write', { file_path: join(ws, '.nexgile', 'specs', 'dark-mode', 'requirements.md') }, { workingDirectory: ws }).type).toBe('allow');
      expect(evaluateModeToolUse(m, 'Write', { file_path: join(ws, '.nexgile', 'specs', 'dark-mode', 'spec.json') }, { workingDirectory: ws }).type).toBe('block');
      expect(evaluateModeToolUse(m, 'Write', { file_path: join(ws, 'src', 'a.ts') }, { workingDirectory: ws }).type).toBe('block');
    }
  });

  it('lets Spec Bootstrap and Spec Sync write wiki pages but not the user\'s own documents', () => {
    for (const slug of ['spec-bootstrap', 'spec-sync']) {
      const m = mode(slug);
      expect(evaluateModeToolUse(m, 'Write', { file_path: join(ws, 'docs', 'wiki', 'api', 'auth.md') }, { workingDirectory: ws }).type).toBe('allow');
      expect(evaluateModeToolUse(m, 'Write', { file_path: join(ws, '.nexgilerules') }, { workingDirectory: ws }).type).toBe('allow');
      expect(evaluateModeToolUse(m, 'Write', { file_path: join(ws, 'docs', 'prd.md') }, { workingDirectory: ws }).type).toBe('block');
    }
  });

  it('offers plan_exit in Plan only, on both backends', () => {
    expect(isToolOfferedInMode(mode('plan'), 'mcp__session__plan_exit')).toBe(true);
    expect(isToolOfferedInMode(mode('plan'), 'plan_exit')).toBe(true);
    expect(isToolOfferedInMode(mode('code'), 'mcp__session__plan_exit')).toBe(false);
    expect(isToolOfferedInMode(mode('code'), 'plan_exit')).toBe(false);
    expect(claudeDisallowedToolsForMode(mode('code'))).toContain('mcp__session__plan_exit');
    expect(claudeDisallowedToolsForMode(mode('plan'))).not.toContain('mcp__session__plan_exit');
    // switch_mode is offered in every mode
    expect(isToolOfferedInMode(mode('shipper'), 'mcp__session__switch_mode')).toBe(true);
  });

  it('maps Spec, Bug Fix and Quick Spec onto the spec agents\' workflow', () => {
    expect(specAgentIdForMode('spec')).toBe('spec');
    expect(specAgentIdForMode('bugfix')).toBe('bugfix');
    expect(specAgentIdForMode('quick-spec')).toBe('quick-spec');
    expect(specAgentIdForMode('code')).toBeUndefined();
  });
});

describe('Shipper push guard (MSH-02)', () => {
  it('reads the destination of git push', () => {
    expect(protectedPushReason('git push origin main')).toContain('main');
    expect(protectedPushReason('git push origin feat/a:master')).toContain('master');
    expect(protectedPushReason('git push origin refs/heads/develop')).toContain('develop');
    expect(protectedPushReason('git push origin +feat/a')).toContain('force');
    expect(protectedPushReason('git push --force-with-lease origin feat/a')).toContain('force');
    expect(protectedPushReason('git push -uf origin feat/a')).toContain('force');
    expect(protectedPushReason('git push --all origin')).toContain('every branch');
    expect(protectedPushReason('git push origin :feat/a')).toContain('deletes');
    expect(protectedPushReason('git add a && git commit -m "x" && git push origin main')).toContain('main');
    expect(protectedPushReason('git -C repo push origin main')).toContain('main');
    expect(protectedPushReason('git push -u origin feat/a')).toBeNull();
    expect(protectedPushReason('git commit -m "push origin main"')).toBeNull();
    expect(protectedPushReason('echo git push origin main')).toBeNull();
  });

  it('treats a push without a destination as a push of the checked-out branch', () => {
    const repo = mkdtempSync(join(tmpdir(), 'shipper-guard-'));
    try {
      mkdirSync(join(repo, '.git'));
      writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
      mkdirSync(join(repo, 'pkg'));
      expect(currentGitBranch(join(repo, 'pkg'))).toBe('main');
      expect(protectedPushReason('git push', currentGitBranch(repo))).toContain('main');
      expect(protectedPushReason('git push origin HEAD', 'main')).toContain('main');
      writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/feat/a\n');
      expect(protectedPushReason('git push', currentGitBranch(repo))).toBeNull();
      // Shipper on main: the mode check refuses it
      writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
      const refused = evaluateModeToolUse(mode('shipper'), 'Bash', { command: 'git push -u origin' }, { workingDirectory: repo });
      expect(refused.type).toBe('block');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe('core mode prompts (MSH-02)', () => {
  it('gives Spec mode its workflow and this app\'s specs folder', () => {
    const ws = mkdtempSync(join(tmpdir(), 'spec-mode-prompt-'));
    try {
      const section = getSessionModePromptSection('spec', { workspaceRootPath: ws, workingDirectory: ws });
      expect(section).toContain('<mode slug="spec" name="Spec">');
      expect(section).toContain(SPEC_WORKFLOW_PROMPT.trim().slice(0, 200));
      expect(section).toContain(`${join(ws, '.nexgile', 'specs')}/<name>/`);
      expect(section).toContain('Each spec_checkpoint the user approves also approves that document');
      expect(section).not.toContain('There is no spec_checkpoint tool');
      const bugfix = getSessionModePromptSection('bugfix', { workspaceRootPath: ws, workingDirectory: ws });
      expect(bugfix).toContain('<bugfix_agent>');
      const plan = getSessionModePromptSection('plan', { workspaceRootPath: ws, workingDirectory: ws });
      expect(plan).toContain(PLAN_MODE_APP_NOTE);
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it('does not repeat the Spec agent\'s section in Spec mode', () => {
    ensureConfigDir();
    const ws = mkdtempSync(join(tmpdir(), 'spec-mode-system-'));
    try {
      const args = [undefined, undefined, ws, ws, undefined, undefined, undefined, undefined, undefined, undefined, 'spec', undefined] as const;
      expect(getSystemPrompt(...args, 'code')).toContain('<spec_agent>');
      const specMode = getSystemPrompt(...args, 'spec');
      expect(specMode).not.toContain('<spec_agent>');
      expect(specMode).toContain('<mode slug="spec" name="Spec">');
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });
});
