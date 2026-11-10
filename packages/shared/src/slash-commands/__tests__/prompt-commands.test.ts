import { describe, expect, it } from 'bun:test';
import {
  PROMPT_SLASH_COMMANDS,
  buildCreateSkillPrompt,
  buildInitPrompt,
  buildReviewPrompt,
  buildSecurityReviewPrompt,
  formatScanFinding,
  isCommandNameSteeringCannotTake,
  isReservedSlashCommandName,
  parseCreateSkillArgs,
  parseReviewArgs,
  parseSecurityReviewArgs,
  resolveBuiltinSlashCommand,
  type ReviewChangeSet,
} from '../index.ts';
import { resolveSlashInvocation } from '../../plugins/invocations.ts';

const STAGED: ReviewChangeSet = {
  target: 'staged',
  commands: ['git diff --cached'],
  files: ['M src/app.ts'],
  diff: 'diff --git a/src/app.ts b/src/app.ts\n+const staged = 1\n',
  diffTruncated: false,
};

describe('prompt commands (MSH-08)', () => {
  it('lists /init, /review, /security-review and /create-skill with hints', () => {
    expect(PROMPT_SLASH_COMMANDS.map(c => c.id)).toEqual(['init', 'review', 'security-review', 'create-skill']);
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

  it('reviews only the change set, fans out to reviewers and does not change files', () => {
    const prompt = buildReviewPrompt(parseReviewArgs('staged watch null checks'), STAGED);
    expect(prompt).toStartWith('<command name="review" target="staged">');
    expect(prompt).toContain('the staged changes only');
    expect(prompt).toContain('Review only this change set');
    expect(prompt).toContain('reviewer sub-agent');
    expect(prompt).toContain('Do not change any files');
    expect(prompt).toContain("The user's guidance for this review: watch null checks");
    expect(prompt).toContain('- M src/app.ts');
    expect(prompt).toContain('+const staged = 1');
  });

  it('says when there is nothing to review, when git failed, and how to read a PR', () => {
    expect(buildReviewPrompt(parseReviewArgs('staged'), { ...STAGED, files: [], diff: '' })).toContain('There are no changes in this scope.');
    expect(buildReviewPrompt(parseReviewArgs(''), { ...STAGED, target: 'uncommitted', error: 'not a git repository' })).toContain('The app could not read it: not a git repository');
    const pr = buildReviewPrompt(parseReviewArgs('pr 7'), { target: 'pr', ref: '7', commands: ['gh pr diff 7'], files: [], diff: '', diffTruncated: false });
    expect(pr).toContain('gh pr view 7');
    expect(pr).toContain('read it with the commands above');
    expect(buildReviewPrompt(parseReviewArgs('staged'), { ...STAGED, diffTruncated: true })).toContain('The diff above was cut');
  });
});

describe('/security-review', () => {
  it('parses scope, depth, --fix and --until-clean', () => {
    expect(parseSecurityReviewArgs('')).toEqual({ scope: '', depth: 'quick', fix: false, untilClean: null, unknown: [] });
    expect(parseSecurityReviewArgs('src/api deep --fix')).toEqual({ scope: 'src/api', depth: 'deep', fix: true, untilClean: null, unknown: [] });
    expect(parseSecurityReviewArgs('--until-clean')).toMatchObject({ fix: true, untilClean: 3 });
    expect(parseSecurityReviewArgs('--until-clean=5 --nope')).toMatchObject({ fix: true, untilClean: 5, unknown: ['--nope'] });
    expect(parseSecurityReviewArgs('--until-clean=99').untilClean).toBe(10);
  });

  it('lists the scanner findings with severities and reports by severity', () => {
    const scan = {
      scope: 'the whole project',
      fileCount: 12,
      findings: [{ severity: 'critical' as const, file: 'src/config.ts', line: 3, rule: 'secret.aws-access-key', message: 'AWS access key in the code', excerpt: 'const key = `AKIA...`' }],
      omitted: 2,
    };
    const prompt = buildSecurityReviewPrompt(parseSecurityReviewArgs('quick'), scan);
    expect(prompt).toContain('<scanner_findings>');
    expect(prompt).toContain("- [Critical] src/config.ts:3 (secret.aws-access-key): AWS access key in the code — `const key = 'AKIA...'`");
    expect(prompt).toContain('…and 2 more');
    expect(prompt).toContain('[Critical|High|Medium|Low]');
    expect(prompt).toContain('Quick review');
    expect(prompt).toContain('Do not change any files');
    expect(prompt).toContain('semgrep');
  });

  it('fans out when deep and fixes until clean when asked', () => {
    const empty = { scope: 'x', fileCount: 0, findings: [], omitted: 0 };
    expect(buildSecurityReviewPrompt(parseSecurityReviewArgs('deep'), empty)).toContain('Fan out');
    const fix = buildSecurityReviewPrompt(parseSecurityReviewArgs('--until-clean=2'), empty);
    expect(fix).toContain('fix the Critical and High findings');
    expect(fix).toContain('at most 2 rounds');
    expect(fix).not.toContain('Do not change any files');
    expect(buildSecurityReviewPrompt(parseSecurityReviewArgs(''), empty)).toContain('It found nothing.');
    expect(formatScanFinding({ severity: 'low', file: 'a.py', rule: 'r', message: 'm' })).toBe('- [Low] a.py (r): m');
  });
});

describe('/create-skill', () => {
  const dirs = { projectSkillsDir: '/repo/.agents/skills', globalSkillsDir: '/home/me/.agents/skills' };

  it('parses --from-chat and --global', () => {
    expect(parseCreateSkillArgs('release notes --from-chat --global')).toEqual({ what: 'release notes', fromChat: true, global: true });
  });

  it('drafts from the chat and asks before writing anything', () => {
    const prompt = buildCreateSkillPrompt(parseCreateSkillArgs('--from-chat'), dirs);
    expect(prompt).toContain('Draft it from this chat');
    expect(prompt).toContain('/repo/.agents/skills/<slug>/SKILL.md');
    expect(prompt).toContain('ask the user whether to write it. Do not write any file until the user says yes');
  });

  it('writes globally with --global or without a project, and asks what when nothing is given', () => {
    expect(buildCreateSkillPrompt(parseCreateSkillArgs('x --global'), dirs)).toContain('/home/me/.agents/skills/<slug>/SKILL.md');
    expect(buildCreateSkillPrompt(parseCreateSkillArgs('x'), { ...dirs, projectSkillsDir: null })).toContain('this chat has no project folder');
    expect(buildCreateSkillPrompt(parseCreateSkillArgs(''), dirs)).toContain('ask them first');
  });
});

describe('/init', () => {
  it('creates AGENTS.md starting with "# AGENTS.md" when there is none', () => {
    const prompt = buildInitPrompt('', { agentsMd: null, instructionFiles: ['CLAUDE.md'], topLevel: ['package.json', 'src/'] });
    expect(prompt).toContain('create AGENTS.md at the project root');
    expect(prompt).toContain('The file starts with the line "# AGENTS.md".');
    expect(prompt).toContain('CLAUDE.md');
    expect(prompt).toContain('<project_top_level>\npackage.json\nsrc/\n</project_top_level>');
  });

  it('improves an existing AGENTS.md', () => {
    const prompt = buildInitPrompt('mention the e2e setup', { agentsMd: 'AGENTS.md', instructionFiles: [], topLevel: [] });
    expect(prompt).toContain("improve the project's AGENTS.md");
    expect(prompt).toContain('The user adds: mention the e2e setup');
  });
});
