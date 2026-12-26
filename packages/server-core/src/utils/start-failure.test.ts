import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { git } from '../services/source-control/git-exec'
import { probeGhAuthStatus } from '../threads/github-cli-check'
import { runCommand } from '../threads/github'
import { startFailure } from './start-failure'

const gone = join(tmpdir(), 'nexgile-a-folder-that-is-gone')
const said = `The folder ${gone} is not there any more.`

test('a folder that is gone is not a program that is missing', async () => {
  expect(await git(gone, ['status'])).toMatchObject({ ok: false, stderr: said })
  expect(await git(gone, ['status'])).not.toHaveProperty('missing')
  expect(await probeGhAuthStatus(gone)).toMatchObject({ ok: false, missing: false, output: said })
  expect(await runCommand('git', ['status'], { cwd: gone, timeoutMs: 5_000 })).toMatchObject({ code: null, missing: false, stderr: said })
})

test('a program that is missing is still named as missing, and another error keeps its words', async () => {
  expect(await runCommand('nexgile-no-such-program', [], { cwd: tmpdir(), timeoutMs: 5_000 })).toMatchObject({ code: null, missing: true })
  expect(startFailure(Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }), gone)).toEqual({ missing: false, message: 'spawn EACCES' })
})
