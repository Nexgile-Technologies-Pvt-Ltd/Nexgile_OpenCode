/** Prints what ten made-up Java files of 4 MB need in an index's memory (`very-large-files.test.ts`). */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CodebaseIndex } from '../codebase-index.ts'
import { SOURCE_FILE_MAX_BYTES } from '../file-rules.ts'
import { largeSource } from './made-up-large-file.ts'

const root = mkdtempSync(join(tmpdir(), 'very-large-memory-'))
try {
  writeFileSync(join(root, 'small.ts'), 'export const small = 1\n')
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null, tracked: true })
  await index.ensureReady()
  const used = () => {
    Bun.gc(true)
    Bun.gc(true)
    return process.memoryUsage().heapUsed
  }
  // no two files have the same routines
  for (let i = 0; i < 10; i++) writeFileSync(join(root, `Tariffs${i}.java`), largeSource('java', SOURCE_FILE_MAX_BYTES).replaceAll('premiumOf', `premium${'ABCDEFGHIJ'[i]}f`))
  const [heap, own] = [used(), index.memoryBytes]
  await index.refresh()
  console.log(JSON.stringify({ files: index.status().fileCount, heap: used() - heap, reckoned: index.memoryBytes - own }))
  index.dispose()
} finally {
  rmSync(root, { recursive: true, force: true })
}
