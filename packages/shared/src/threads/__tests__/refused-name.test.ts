/** #2305: the Git host refuses a push because of the name of the branch. GitLab's words are from public reports of 2020, 2021 and its change of 2022. */
import { describe, expect, it } from 'bun:test'
import { nameRefused, nameRefusedNote } from '../refused-name.ts'

const end = "\n ! [remote rejected] x -> x (pre-receive hook declined)\nerror: failed to push some refs to 'https://git.test/acme/shop.git'\n"
const GITHUB = `remote: error: GH013: Repository rule violations found for refs/heads/nexgile/thread-1a2b3c4d/x.\r
remote: Review all repository rules at https://github.com/acme/shop/rules?ref=refs%2Fheads%2Fx\r
remote: \r
`

describe('a push that was refused because of the name of its branch', () => {
  it('is known in the words of each host', () => {
    expect(nameRefused(`remote: \nremote: GitLab: Branch name does not follow the pattern '(feat|fix|doc)\\/*'\nremote: ${end}`)).toBe("Branch name does not follow the pattern '(feat|fix|doc)\\/*'")
    expect(nameRefused(`remote: GitLab: Branch name 'nexgile/thread-1a2b3c4d/x' does not follow the pattern 'feature\\/.*'${end}`)).toBe("Branch name 'nexgile/thread-1a2b3c4d/x' does not follow the pattern 'feature\\/.*'")
    expect(nameRefused(`${GITHUB}remote: - Branch name must start with the given pattern: feature/        \nremote: ${end}`)).toBe('Branch name must start with the given pattern: feature/')
    expect(nameRefused(`${GITHUB}remote: - Cannot create ref due to creations being restricted.\nremote: ${end}`)).toBe('Cannot create ref due to creations being restricted.')
    expect(nameRefused(`! [remote rejected] x -> x (TF401027: You need the Git 'CreateBranch' permission to perform this action.)`)).toStartWith("TF401027: You need the Git 'CreateBranch' permission")
    expect(nameRefused(`remote: Permission denied to create branch nexgile/thread-1a2b3c4d/x${end}`)).toBe('Permission denied to create branch nexgile/thread-1a2b3c4d/x')
  })
  it('is not another refusal, whose words the thread reads in its push', () => {
    for (const text of [
      `remote: GitLab: Commit message does not follow the pattern 'TICKET-.*'${end}`,
      `${GITHUB}remote: - Changes must be made through a pull request.${end}`,
      `${GITHUB}remote: - Commit message must match the given pattern: ABC-[0-9]+${end}`,
      'remote: - Branch name must start with feature/\n * [new branch] x -> x',
      `To https://git.test/acme/shop.git\n ! [rejected] x -> x (non-fast-forward)`,
      '',
    ]) expect({ text, said: nameRefused(text) }).toEqual({ text, said: undefined })
  })
  it('is told with what to do, one command after the other', () => {
    const note = nameRefusedNote('nexgile/thread-1a2b3c4d/x', 'it must start with feature/', 'feature/ABC-1-x')
    expect(note).toContain('`git branch -m <new name>` as a command of its own')
    expect(note).toContain('such as `feature/ABC-1-x`')
    expect(note).toContain('**Names of branches**')
  })
})
