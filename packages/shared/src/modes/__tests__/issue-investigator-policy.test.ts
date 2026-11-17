import { describe, expect, it } from 'bun:test';
import { resolveSessionMode } from '../builtin';
import { evaluateModeToolUse } from '../policy';
import { getBashRejectionReason, type ModeConfig as PermissionModeConfig } from '../../agent/mode-manager';
import defaults from '../../../../../apps/electron/resources/permissions/default.json';
describe('Issue Investigator command discipline (no commands executed)', () => {
  const check = (command: string, slug = 'issue-investigator') => evaluateModeToolUse(resolveSessionMode(slug), 'Bash', { command });
  it('blocks unsupported probes and ambiguous all-branch grep', () => {
    for (const command of ['find Calculator -type f | sort', 'find Calculator -type f', 'python -c "print(1)"', 'grep -n test file', 'git grep -n "first_number" --all', 'git status > status.txt', 'git status &', 'rm -f']) {
      expect(check(command).type).toBe('block');
    }
  });
  it('allows explicit ref inspection and normal posting/cleanup pipeline', () => {
    for (const command of ['git for-each-ref --format="%(refname:short)" refs/heads refs/remotes', 'git show qa/fixed:src/file.py', 'git grep -n -e field qa/fixed -- src', 'git grep --all-match -e first -e second -- src', 'gh issue view 13 --repo owner/repo', 'gh issue comment 13 --repo owner/repo --body-file .nexgile-gh-comment.md', 'rm -f .nexgile-gh-comment.md', 'Remove-Item -LiteralPath .nexgile-gh-comment.md']) {
      expect(check(command).type).toBe('allow');
    }
    expect(check('rm -rf elsewhere').type).toBe('block');
  });
  it('does not restrict other modes', () => {
    for (const slug of ['code', 'merge-resolver', 'pr-fixer']) {
      expect(check('python -m unittest', slug).type).toBe('allow');
    }
  });

  it('recommended repository inspection also passes the bundled Explore gate', () => {
    const explore: PermissionModeConfig = {
      blockedTools: new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']),
      readOnlyBashPatterns: defaults.allowedBashPatterns.map(p => ({ regex: new RegExp(p.pattern), source: p.pattern, comment: p.comment })),
      readOnlyMcpPatterns: [], allowedApiEndpoints: [], displayName: 'Explore', shortcutHint: 'SHIFT+TAB',
    };
    for (const command of [
      'git branch -a', 'git branch -avv', 'git branch -a --contains 6b9469f',
      'git show --no-patch --format=%P 6b9469f', 'git log --oneline HEAD..qa/issue13-fixed-fixture',
      'git ls-tree -r --name-only origin/test', 'git ls-remote --heads origin',
      'git grep -n -e absent HEAD -- Calculator/Proposal',
      'gh issue view 13 --repo jnanendra-meesala/Threads --json body,comments',
    ]) {
      expect(check(command).type).toBe('allow');
      expect(getBashRejectionReason(command, explore)).toBeNull();
    }
    // The guidance adapts to Explore; it does not broaden the permission gate.
    for (const command of ['git for-each-ref refs/heads', 'git merge-base --is-ancestor fix HEAD',
      'git push origin main', 'gh issue comment 13 --repo jnanendra-meesala/Threads --body-file .nexgile-gh-comment.md']) {
      expect(getBashRejectionReason(command, explore)).not.toBeNull();
    }
  });
});
