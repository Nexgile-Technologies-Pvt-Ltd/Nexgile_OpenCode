/** What a run finds in repositories that are given as files, without a host: the same steps as `readParts` with `deep`. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { filesThatSpeak, withWords } from '../from-code/carries.ts'
import { asOneSystem, filesToRead, partsOfRepository, type FoundPart } from '../from-code/find.ts'
import type { RepositoryFiles } from '../from-code/manifests.ts'
import { asPeopleCallThem } from '../from-code/names.ts'
import { withoutIdleStandIns } from '../from-code/reached.ts'
import { withSharedFolders } from '../from-code/shared.ts'

export function readDeep(repositories: ReadonlyArray<{ name: string; files: RepositoryFiles }>): FoundPart[] {
  const some = (files: RepositoryFiles, paths: readonly string[]) => new Map(paths.flatMap((p) => (files.texts.has(p) ? [[p, files.texts.get(p)!] as const] : [])))
  let parts = asOneSystem(repositories.flatMap(({ name, files }) => partsOfRepository(name, { paths: files.paths, texts: some(files, filesToRead(files.paths, true)) }, true)))
  for (const { name, files } of repositories) {
    const texts = some(files, filesThatSpeak(name, files.paths, parts))
    parts = withSharedFolders(name, files.paths, withWords(name, parts, texts), texts)
  }
  return asPeopleCallThem(withoutIdleStandIns(parts))
}

const FIXTURES = join(import.meta.dir, '../../../../../../infra/dev/fixtures')
/** The names of the sample repositories that lie in this one. */
export const fixtures = (): string[] => readdirSync(FIXTURES, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
export function filesOfFixture(name: string): RepositoryFiles {
  const paths = readdirSync(join(FIXTURES, name), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(join(FIXTURES, name).length + 1).replaceAll('\\', '/'))
  return { paths: new Set(paths), texts: new Map(paths.map((p) => [p, readFileSync(join(FIXTURES, name, p), 'utf8')])) }
}

/** Every arrow as `From > To: what goes over it`. */
export function arrowsOf(parts: readonly FoundPart[]): string[] {
  const names = new Map(parts.map((p) => [p.key, p.name]))
  return parts.flatMap((p) => p.uses.map((u) => `${p.name} > ${names.get(u)}: ${p.words?.find((w) => w.key === u)?.word ?? '-'}`)).sort()
}
