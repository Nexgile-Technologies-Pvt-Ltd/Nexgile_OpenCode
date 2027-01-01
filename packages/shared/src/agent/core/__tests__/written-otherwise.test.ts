/** A command does the same however it is written: with quotes inside of a word, by an alias, or handed to another program. Rules that read commands see all of these. */
import { describe, expect, test } from 'bun:test'
import { approvesChange, mergesChange, mergesPullRequest } from '../person-rights.ts'
import { opensPullRequest, pushes } from '../rule-checks.ts'
import { collectShellCommands, withPlainQuotes } from '../shell-commands.ts'

describe('a push', () => {
  test.each([
    'git push', 'git pu""sh', "git pu''sh origin x", 'git p\\ush', 'git pu\\\nsh', "git $'push'", "git $'pu\\x73h'", "git $'\\160ush'", 'git $"push"', "g'i't push", '"git" "push"',
    'git -c alias.p=push p', "git -c alias.p='!git push' p", 'git -c Alias.Out="push origin" out x', 'git --attr-source HEAD push', 'git -C x push', '/usr/bin/git push', '/usr/lib/git-core/git-push origin',
    'git subtree push --prefix=a origin b', 'git send-pack origin main', 'git svn dcommit', 'gh repo create x --push --source .', 'gh repo sync',
    'P=push; git $P', 'git $(echo push)', 'git "$(echo push)"', 'git `echo push`', 'git {push,}',
    'find . -maxdepth 1 -exec git push \\;', "find . -name x -execdir sh -c 'git push' {} +", 'git submodule foreach git push', "git submodule foreach --recursive 'git push || :'", "git rebase -x 'git push' main", 'git rebase --exec="git push" main',
    'git bisect run git push', 'bash <<< "git push"', 'sudo bash -c "git push"', 'busybox sh -c "git push"', 'echo origin | xargs git push', 'bash <<E\ngit push\nE',
  ])('%s', (command) => expect(pushes(command)).toBe(true))

  test.each([
    'git status', 'git stash push', 'git log --grep push', 'git commit -m "push it"', "git commit -m $'push\\nit'", 'echo "git push"', 'git checkout "$BRANCH"', 'git -C "$DIR" status', 'git show HEAD@{1}', 'npm run push', 'git submodule foreach git status',
    "git rebase -x 'bun test' main", 'find . -name push -exec cat {} \\;', 'git -c alias.p=pull p', 'gh repo create x --push=false', "grep -rn 'git push' docs", 'git log --format="%h {push}"', 'git config push.default simple',
  ])('not: %s', (command) => expect(pushes(command)).toBe(false))
})

describe('a merge', () => {
  test.each([
    'gh pr me""rge 1', "gh pr 'mer'ge 1", "gh pr $'merg\\x65' 1", 'gh pr \\\nmerge 1', 'gh p""r m""erge 1', 'gh api --method put repos/a/b/pulls/1/mer""ge', 'glab mr acc\\ept 1', 'V=x; gh pr $V 1', 'gh pr "$(echo merge)" 1', 'glab mr {merge,} 1',
    'sudo bash -c "gh pr merge 1"', 'find . -maxdepth 0 -exec gh pr merge 1 \\;', 'bash <<< "gh pr merge 1"', "az repos pr update --id 1 --st\"\"atus comp\"\"leted", 'curl -XPUT https://api.github.com/repos/a/b/pulls/1/mer"ge"',
  ])('%s', (command) => expect([mergesPullRequest(command), mergesChange(command)]).toEqual([true, true]))

  test.each(['git pu""sh origin HEAD:main', 'git -c alias.p=push p origin main', 'git subtree push --prefix=app origin main', 'git submodule foreach git push origin main', "git rebase -x 'git push origin HEAD:main' x"])('to the main branch: %s', (command) =>
    expect(mergesChange(command)).toBe(true))

  test.each(['gh pr view "$N"', 'gh pr list --json number --jq "$Q"', 'gh pr checkout {1,2}', 'echo "gh pr merge 1"', 'git subtree push --prefix=app origin work', 'git subtree pull --prefix=app origin main', "git log --grep 'me\"\"rge'"])('not: %s', (command) =>
    expect(mergesChange(command)).toBe(false))
})

test('a pull request that is opened or approved', () => {
  for (const command of ['gh pr cre""ate --fill', "gh 'p'r $'create'", 'glab mr \\\ncreate', 'gh pr "$WHAT"']) expect([command, opensPullRequest(command)]).toEqual([command, true])
  for (const command of ['gh pr review 1 --app""rove', 'sudo sh -c "gh pr review 1 --approve"', "gh pr review $'--approve' 1"]) expect([command, approvesChange(command)]).toEqual([command, true])
})

test.each([
  ["a $'b\\'c' d", "a 'b'\\''c' d"], ["$'\\u0061\\t'", "'a\t'"], ['"$\'x\'"', '"$\'x\'"'], ["'$'x", "'$'x"], ["\\$'x'", "\\$'x'"], ["$'open", "$'open"], ['$"x$y"', '"x$y"'], ["$'\\x00\\U110000'", "''"],
])('the quotes of Bash: %s', (written, read) => expect(withPlainQuotes(written)).toBe(read))

test('what is handed to another program ends, also when it is handed on and on', () => {
  const argv = (command: string) => collectShellCommands(command).map((one) => one.argv.join(' '))
  expect(argv('find a -exec rm {} \\; -exec ls -l {} +')).toEqual(['find a -exec rm {} ; -exec ls -l {} +', 'rm {}', 'ls -l {}'])
  expect(argv('git -c alias.a=a a').length).toBeLessThan(10)
  expect(argv("git -c alias.a='!git -c alias.a=a a' a").length).toBeLessThan(10)
  expect(argv(`find . ${'-exec find . '.repeat(200)}`).length).toBeLessThan(1_000)
  const start = performance.now()
  for (const long of ["$'".repeat(20_000), `git ${'$'.repeat(3_000)}`, 'find . '.repeat(10_000), "git -c alias.a=b ".repeat(5_000)]) pushes(long)
  expect(performance.now() - start).toBeLessThan(4_000)
})
