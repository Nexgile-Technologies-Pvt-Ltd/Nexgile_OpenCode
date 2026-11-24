import { describe, expect, it } from 'bun:test';
import {
  PROMPT_SLASH_COMMANDS,
  applyPromptArguments,
  buildPromptCommandMessage,
  formatReviewChangeSet,
  isCommandNameSteeringCannotTake,
  isReservedSlashCommandName,
  parseCreateSkillArgs,
  parseReviewArgs,
  resolveBuiltinSlashCommand,
  type ReviewChangeSet,
} from '../index.ts';
import { INIT_COMMAND_PROMPT } from '../reference/init-command-prompt.ts';
import { REVIEW_COMMAND_PROMPT } from '../reference/review-command-prompt.ts';
import { SECURITY_REVIEW_COMMAND_PROMPT } from '../reference/security-review-command-prompt.ts';
import { CREATE_SKILL_COMMAND_PROMPT } from '../reference/create-skill-command-prompt.ts';
import { resolveSlashInvocation } from '../../plugins/invocations.ts';

const STAGED: ReviewChangeSet = {
  target: 'staged',
  commands: ['git diff --cached'],
  files: ['M src/app.ts'],
  diff: 'diff --git a/src/app.ts b/src/app.ts\n+const staged = 1\n',
  diffTruncated: false,
};

describe('prompt commands (MSH-08)', () => {
  it('lists /init, /review, /security-review, /create-skill, /batch and /computer-use with hints', () => {
    expect(PROMPT_SLASH_COMMANDS.map(c => c.id)).toEqual(['init', 'review', 'security-review', 'create-skill', 'batch', 'computer-use']);
    expect(PROMPT_SLASH_COMMANDS.find(c => c.id === 'batch')?.argumentHint).toBe('<instruction>');
    expect(PROMPT_SLASH_COMMANDS.find(c => c.id === 'computer-use')?.argumentHint).toBe('<task> | off');
    expect(PROMPT_SLASH_COMMANDS.find(c => c.id === 'review')?.argumentHint).toContain('staged');
  });

  it('resolves the commands before steering files, so a file named review never replaces /review', () => {
    expect(resolveBuiltinSlashCommand('/review staged look at errors', ['review'])).toEqual({ kind: 'prompt', command: 'review', args: 'staged look at errors' });
    expect(resolveBuiltinSlashCommand('/Security-Review quick', [])).toEqual({ kind: 'prompt', command: 'security-review', args: 'quick' });
    expect(resolveBuiltinSlashCommand('/init', ['init'])?.kind).toBe('prompt');
    expect(isCommandNameSteeringCannotTake('review')).toBe(true);
    // A steering file may still take a sub-agent command's name (E8-6)
    expect(isCommandNameSteeringCannotTake('context-gatherer')).toBe(false);
  });

  it('reserves the names so skills, plugin commands and command files cannot shadow them', () => {
    for (const name of ['init', 'review', 'security-review', 'create-skill', '/Review']) expect(isReservedSlashCommandName(name)).toBe(true);
    const skill = { slug: 'review', metadata: { name: 'Review', description: 'A skill named review' }, path: '/x/review', source: 'project' };
    expect(resolveSlashInvocation('/review staged', [], [skill as never])).toBeNull();
    // …while a skill with another name still resolves
    expect(resolveSlashInvocation('/reviews x', [], [{ ...skill, slug: 'reviews' } as never])).not.toBeNull();
  });
});

describe('/review', () => {
  it('parses the target, a ref and guidance', () => {
    expect(parseReviewArgs('')).toEqual({ target: 'uncommitted', guidance: '' });
    expect(parseReviewArgs('focus on auth')).toEqual({ target: 'uncommitted', guidance: 'focus on auth' });
    expect(parseReviewArgs('Staged')).toEqual({ target: 'staged', guidance: '' });
    expect(parseReviewArgs('commit abc1234 perf only')).toEqual({ target: 'commit', ref: 'abc1234', guidance: 'perf only' });
    expect(parseReviewArgs('commit HEAD~2')).toEqual({ target: 'commit', ref: 'HEAD~2', guidance: '' });
    expect(parseReviewArgs('pr #42')).toEqual({ target: 'pr', ref: '42', guidance: '' });
    expect(parseReviewArgs('commit -rf')).toEqual({ target: 'commit', guidance: '-rf' });
  });

  it('shows the change set the app read for its scope, as untrusted data', () => {
    const block = formatReviewChangeSet(STAGED);
    expect(block).toStartWith('<app_change_set>');
    expect(block).toContain('the staged changes');
    expect(block).toContain('UNTRUSTED');
    expect(block).toContain('- M src/app.ts');
    expect(block).toContain('+const staged = 1');
    expect(block).toEndWith('</app_change_set>');
  });

  it('says when there is nothing to review, when git failed, and how to read a PR', () => {
    expect(formatReviewChangeSet({ ...STAGED, files: [], diff: '' })).toContain('There are no changes in this scope.');
    expect(formatReviewChangeSet({ ...STAGED, target: 'uncommitted', error: 'not a git repository' })).toContain('The app could not read it: not a git repository');
    const pr = formatReviewChangeSet({ target: 'pr', ref: '7', commands: ['gh pr diff 7'], files: [], diff: '', diffTruncated: false });
    expect(pr).toContain('`gh pr diff 7`');
    expect(pr).toContain('read it with the commands above');
    expect(formatReviewChangeSet({ ...STAGED, diffTruncated: true })).toContain('The diff above was cut');
  });
});

describe('the Coding Agent prompts, verbatim', () => {
  const paths = { projectSkillsDir: '/repo/.agents/skills', globalSkillsDir: '/home/me/.agents/skills' };

  it('uses the reference descriptions and argument hints', () => {
    expect(PROMPT_SLASH_COMMANDS.map(c => [c.id, c.description])).toEqual([
      ['init', 'Analyze codebase and create concise AGENTS.md files for AI assistants'],
      ['review', 'Review code changes [uncommitted, staged, unpushed, branch, commit, pr]'],
      ['security-review', 'Security review of code changes, with scanner findings [uncommitted, staged, unpushed, branch, commit, pr]'],
      ['create-skill', 'Write a skill: from a description, or from what was done in this chat'],
      // As Claude Code's /batch (not a Coding Agent command)
      ['batch', 'Research and plan a large change, then do it in parallel across 5–30 isolated worktree workers that each open a pull request'],
      // This app's own
      ['computer-use', 'Do a task in the desktop apps on this computer by screen (turns computer use on for this chat)'],
    ]);
  });

  it('replaces $ARGUMENTS, or appends the arguments when the prompt has none', () => {
    expect(applyPromptArguments('a $ARGUMENTS b', 'x y')).toBe('a x y b');
    expect(applyPromptArguments('a', ' x ')).toBe('a\n\nx');
    expect(applyPromptArguments('a', '')).toBe('a');
  });

  it('sends the typed command, then the <command> block with the description and the prompt', () => {
    const message = buildPromptCommandMessage('init', '', paths);
    expect(message).toStartWith(`/init\n\n<command name="init">\nDescription: Analyze codebase and create concise AGENTS.md files for AI assistants\n\n${INIT_COMMAND_PROMPT}\n</command>\n\n<host_notes>`);
    expect(message).toContain('word for word');
    expect(message).toContain('AGENTS.md');
  });

  it('puts the /review arguments where the prompt says and adds the sub-agent and follow-up notes', () => {
    const message = buildPromptCommandMessage('review', 'staged watch null checks', paths, [formatReviewChangeSet(STAGED)]);
    expect(message).toContain(REVIEW_COMMAND_PROMPT.split('$ARGUMENTS').join('staged watch null checks'));
    expect(message).toContain('new_parallel_tasks is the Task tool');
    expect(message).toContain('ask_followup_question');
    expect(message.indexOf('</host_notes>')).toBeLessThan(message.indexOf('<app_change_set>'));
  });

  it('tells /security-review that security_scan is the app tool', () => {
    const message = buildPromptCommandMessage('security-review', 'staged deep --fix', paths);
    expect(message).toContain(SECURITY_REVIEW_COMMAND_PROMPT.split('$ARGUMENTS').join('staged deep --fix'));
    expect(message).toContain("security_scan is this app's security_scan tool");
    expect(message).toContain('call security_scan exactly ONCE');
  });

  it('gives /create-skill the absolute skill folders and asks before writing', () => {
    const message = buildPromptCommandMessage('create-skill', 'release notes --global', paths);
    expect(message).toContain(CREATE_SKILL_COMMAND_PROMPT.split('$ARGUMENTS').join('release notes --global'));
    expect(message).toContain('/repo/.agents/skills');
    expect(message).toContain('/home/me/.agents/skills');
    expect(message).toContain('Write nothing until they say yes');
    expect(message).toContain('skill_validate');
    expect(message).toContain('skillPath');
    expect(message).toContain('omitting content');
    expect(message).toContain('Do not report success until the saved-file check passes');
    expect(buildPromptCommandMessage('create-skill', 'x', { ...paths, projectSkillsDir: null })).toContain('this chat has no project folder');
  });
});

describe('/create-skill', () => {
  it('parses --from-chat and --global', () => {
    expect(parseCreateSkillArgs('release notes --from-chat --global')).toEqual({ what: 'release notes', fromChat: true, global: true });
  });
});
