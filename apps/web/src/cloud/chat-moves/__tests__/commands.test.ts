import { execFileSync } from 'node:child_process'
import { expect, test } from 'bun:test'
import { branchCommands, repositoryOf } from '../commands'

test('a branch is one word of the shell, whatever it is called (CLI-6)', () => {
  expect(branchCommands('fix/voucher')).toBe('git fetch\ngit switch fix/voucher')
  for (const branch of ['fix/voucher', "it's;touch${IFS}x", '$(touch x)', 'größe&co', '`touch x`']) {
    const [, line] = branchCommands(branch).split('\n')
    expect(execFileSync('sh', ['-c', line!.replace('git switch', 'printf %s')], { encoding: 'utf8' })).toBe(branch)
  }
})

test('the repository is the folder in which the chat works, not one inside of it (CLI-6)', () => {
  const folder = (more: object) => ({ name: 'shop', kind: 'repository', ...more }) as Parameters<typeof repositoryOf>[0]['folders'][number]
  expect(repositoryOf({ folders: [folder({ kind: 'folder', name: 'notes' }), folder({ at: 'lib', name: 'lib' }), folder({ name: 'shop' })] })?.name).toBe('shop')
  expect(repositoryOf({ folders: [folder({ kind: 'folder' })] })).toBeUndefined()
})
