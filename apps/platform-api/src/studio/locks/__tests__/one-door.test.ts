/**
 * ORG-4: a lock holds because every version of a project is made in one place, which asks for the locks. These tests fail when another file
 * begins to write versions or files of its own, or when that place no longer asks.
 */
import { expect, test } from 'bun:test'
import { join, posix, resolve } from 'node:path'

const SRC = resolve(import.meta.dir, '../../..')
const sources = async (): Promise<Map<string, string>> => {
  const files = [...new Bun.Glob('**/*.ts').scanSync(SRC)].map((path) => path.replaceAll('\\', '/')).filter((path) => !path.includes('__tests__'))
  return new Map(await Promise.all(files.map(async (path): Promise<[string, string]> => [path, await Bun.file(join(SRC, path)).text()])))
}
const having = (all: Map<string, string>, words: RegExp): string[] => [...all].filter(([, text]) => words.test(text)).map(([path]) => path).sort()

test('versions and files of projects are written in one file, which only the service of projects uses for that', async () => {
  const all = await sources()
  expect(having(all, /insert into studio_(versions|files)\b/)).toEqual(['studio/projects/store.ts'])
  expect(having(all, /update studio_projects set[^`]*\bversion = /)).toEqual(['studio/projects/store.ts'])
  // making room moves the files of versions that are put together, and changes none
  expect(having(all, /update studio_files\b/)).toEqual(['studio/projects/sittings.ts', 'studio/projects/store.ts'])
  const writers = /import \{[^}]*\b(insertVersion|advanceProject|writeFiles|takeAgain)\b[^}]*\} from '([^']*)'/
  const ofProjects = [...all].filter(([path, text]) => {
    const from = writers.exec(text)?.[2]
    return from !== undefined && posix.join(path, '..', from) === 'studio/projects/store.ts'
  })
  expect(ofProjects.map(([path]) => path)).toEqual(['studio/projects/service.ts'])
})

test('the place that makes the next version asks for the locks with every path that would change', async () => {
  const service = (await sources()).get('studio/projects/service.ts')!
  const next = service.slice(service.indexOf('async function nextVersion('))
  const body = next.slice(0, next.indexOf('\n}\n'))
  expect(body.indexOf('await refuseLocked(env, tx, project.id, changed)')).toBeGreaterThan(-1)
  expect(body.indexOf('await refuseLocked(')).toBeLessThan(body.indexOf('await insertVersion('))
})
