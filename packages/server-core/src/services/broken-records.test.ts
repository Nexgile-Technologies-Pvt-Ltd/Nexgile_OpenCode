/**
 * Records that are refused when they cannot be read, so their page says so. The person hears of them in the app's notice too, with the name of the file and where it
 * stands (#2305), but not of one that a newer version of the app wrote: nothing is wrong with that.
 */
import { afterAll, afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { artifactPaths, createArtifact, readArtifactVersion } from '@nexgile/shared/artifacts/store'
import { readWorkspaceLook, workspaceLookPath } from '@nexgile/shared/look-back/node'
import { readThreadsIndex } from '@nexgile/shared/threads'
import { loadHooksJsonFile } from '@nexgile/shared/hooks'
import { brokenFiles, forgetBrokenFiles } from '@nexgile/shared/utils/broken-files'
import { goalPath, readGoal } from '../threads/goal-store'

const root = mkdtempSync(join(tmpdir(), 'broken-records-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
afterEach(forgetBrokenFiles)

const page = (await createArtifact(root, { type: 'html', name: 'Overview', description: 'What is open.', icon: 'page', content: '<h1>Hi</h1>', provenance: { sessionId: '', turnId: '', createdBy: 'user' }, owner: 'user' } as never)).config.id

const records: [string, string, () => unknown][] = [
  ['the threads of a workstream', join(dirname(goalPath(root, 'shop')), 'threads.json'), () => readThreadsIndex(root, 'shop')],
  ['the goal of a workstream', goalPath(root, 'shop'), () => readGoal(root, 'shop')],
  ['the look back', workspaceLookPath(root), () => readWorkspaceLook(root)],
  ['a version of a page', artifactPaths(root, page).version(1).meta, () => readArtifactVersion(root, page, 1)],
]

test.each(records)('%s', async (_, file, read) => {
  mkdirSync(dirname(file), { recursive: true })
  for (const text of ['{"version":1,"thr', '\0\0\0', 'null', '[]', '{}', '"x"']) {
    writeFileSync(file, text)
    await expect((async () => read())()).rejects.toThrow()
    expect({ text, told: brokenFiles().map(one => one.file) }).toEqual({ text, told: [file] })
    forgetBrokenFiles()
  }
  if (file.endsWith('version.json')) return
  writeFileSync(file, '{"version":99}')
  await expect((async () => read())()).rejects.toThrow()
  expect(brokenFiles()).toEqual([])
})

test('the hooks of a person, which may be there to stop an agent, and not those of a repository', () => {
  const file = join(root, 'hooks.json')
  for (const [text, isTold] of [['{"hooks": [', true], ['// mine\n{}', false], ['', false]] as const) {
    writeFileSync(file, text)
    for (const scope of ['project', 'global'] as const) {
      expect(loadHooksJsonFile(file, scope).issues.filter(({ level }) => level === 'error')).toHaveLength(isTold ? 1 : 0)
      expect(brokenFiles().map(one => one.file)).toEqual(isTold && scope === 'global' ? [file] : [])
    }
    forgetBrokenFiles()
  }
})
