/** `create_artifact` with `src` opens a file by itself, in the runner of a cloud workspace: a command that swaps the file for a link meanwhile gets nothing of the runner. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setCloudDenyList } from '@nexgile/shared/agent/cloud-path-guard'
import { readSource } from '../tool-callbacks'

let root = ''
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'tool-source-')))
  for (const folder of ['work', 'ws', 'runner']) mkdirSync(join(root, folder))
  writeFileSync(join(root, 'work', 'page.md'), 'a page')
  writeFileSync(join(root, 'runner', 'key'), 'a secret of the runner')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe.skipIf(process.platform !== 'linux')('the file of create_artifact', () => {
  it('is read from the folders of the chat, and through no link that leads out of them', async () => {
    const work = join(root, 'work')
    expect(await readSource('page.md', work, join(root, 'ws'))).toBe('a page')
    symlinkSync(join(root, 'runner', 'key'), join(work, 'link.md'))
    for (const src of ['link.md', '../runner/key', join(root, 'runner', 'key')]) await expect(readSource(src, work, join(root, 'ws'))).rejects.toThrow('outside this session')
  })

  it('is the one that was asked about, also while a command swaps it for a link', async () => {
    const saved = process.env.NEXGILE_SANDBOX_REQUIRED
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    setCloudDenyList([])
    const work = join(root, 'work')
    const swap = `const fs = require('node:fs'); const [file, key] = process.argv.slice(-2); let n = 0
      for (const end = Date.now() + 20000; Date.now() < end; n++) { fs.writeFileSync(file + '.a', 'a page'); fs.renameSync(file + '.a', file); fs.symlinkSync(key, file + '.b'); fs.renameSync(file + '.b', file) }`
    const swapper = Bun.spawn([process.execPath, '-e', swap, join(work, 'swapped.md'), join(root, 'runner', 'key')], { stdout: 'ignore', stderr: 'ignore' })
    try {
      const got = new Map<string, number>()
      for (const end = Date.now() + 2_500; Date.now() < end;) {
        const said = await readSource('swapped.md', work, join(root, 'ws')).catch((error: Error) => error.message.replace(/".*/, ''))
        got.set(said, (got.get(said) ?? 0) + 1)
      }
      expect(got.get('a page')).toBeGreaterThan(10)
      expect([...got.keys()]).not.toContain('a secret of the runner')
    } finally {
      swapper.kill()
      await swapper.exited
      setCloudDenyList(null)
      if (saved === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
      else process.env.NEXGILE_SANDBOX_REQUIRED = saved
    }
  }, 20_000)
})
