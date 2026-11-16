import { describe, expect, it } from 'bun:test';
import { resolveSessionMode } from '../builtin';
import { evaluateModeToolUse } from '../policy';

const mode = resolveSessionMode('merge-resolver');
const decide = (command: string) => evaluateModeToolUse(mode, 'Bash', { command }).type;

describe('Merge Resolver command regressions (policy only; no Git execution)', () => {
  it('rejects the observed directory chain and accepts root-relative test commands', () => {
    expect(decide('cd Calculator/Proposal && python -m unittest discover -s tests -t . -v')).toBe('block');
    for (const command of ['python -m unittest discover -s Calculator/Proposal/tests -t Calculator/Proposal -v', 'npm --prefix frontend test', 'python -m pytest path/to/tests']) {
      expect(decide(command)).toBe('allow');
      expect(mode.customInstructions).toContain(command);
    }
  });

  for (const [scenario, commands] of Object.entries({
    merge: ['git diff --name-only --diff-filter=U', 'git add Calculator/Proposal/api/operations.py', 'git commit --no-edit --cleanup=strip'],
    rebase: ['git show REBASE_HEAD', 'git -c core.editor=true rebase --continue'],
    'cherry-pick': ['git show CHERRY_PICK_HEAD', 'git -c core.editor=true cherry-pick --continue'],
    preservation: ['git diff --cached --name-only', 'git status --porcelain', 'sha256sum Calculator/Proposal/tests/test_operations.py'],
    'no conflict': ['git status', 'git diff --name-only --diff-filter=U', 'git grep -n -I -e "^<<<<<<< " -e "^>>>>>>> " -e "^=======$"'],
  })) {
    it(`retains single-command policy for ${scenario}`, () => {
      for (const command of commands) expect(decide(command)).toBe('allow');
    });
  }

  it('keeps chained-command behavior in Code mode unchanged', () => {
    expect(evaluateModeToolUse(resolveSessionMode('code'), 'Bash', { command: 'npm test && npm run build' }).type).toBe('allow');
  });

  it('guides no-conflict assessments to stop while retaining active-operation ref access', () => {
    expect(mode.customInstructions).toContain('only after the status confirms the corresponding operation is active');
    expect(mode.customInstructions).toContain('report "No conflict resolution is needed" and stop');
    expect(mode.customInstructions).toContain('Never suppress or relabel that error as success');
    for (const ref of ['MERGE_HEAD', 'REBASE_HEAD', 'CHERRY_PICK_HEAD']) {
      expect(decide(`git show ${ref}`)).toBe('allow');
    }
    expect(resolveSessionMode('code').customInstructions ?? '').not.toContain('no-conflict stopping rule');
  });
});
