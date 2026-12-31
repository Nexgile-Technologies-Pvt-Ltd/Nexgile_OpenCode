/**
 * The set of fingerprints of open projects that new code is compared with (SCN-7, docs/cloud/public-code-check.md), in the object storage of an installation.
 * Run it from apps/platform-api, so that it reads the service's settings; against the local stack put `--env-file=../../infra/.env.local` before the script's path:
 *
 *   bun scripts/public-code-set.ts put <file>    lays the file there that `bun scripts/public-code/build-set.ts --out <file>` made, and compares with it from now on
 *                                                (`-` for the file: from the standard input, as in `kubectl exec -i … put - < public-code.set`)
 *   bun scripts/public-code-set.ts show          which set is used
 *   bun scripts/public-code-set.ts remove        none is used any more
 *
 * Each instance of platform-api sees a change within five minutes. The file holds numbers, names, licences and paths of open projects, and no code.
 */
import { createHash } from 'node:crypto'
import { NotASet, readSet } from '@nexgile/shared/public-code/compare'
import { ConfigError, loadConfig } from '../src/config.ts'
import { createObjectStore, storageProblems } from '../src/modules/storage/index.ts'
import type { ObjectStore } from '../src/modules/storage/object-store.ts'
import { CURRENT_KEY, CurrentSet, MAX_SET_BYTES, setKey } from '../src/security/public-code/set.ts'

export const SET_USAGE = `Usage (from apps/platform-api):
  bun scripts/public-code-set.ts put <file>
  bun scripts/public-code-set.ts show
  bun scripts/public-code-set.ts remove`

async function current(store: ObjectStore): Promise<CurrentSet | null> {
  const pointer = await store.get('objects', CURRENT_KEY)
  return pointer ? CurrentSet.parse(await new Response(pointer).json()) : null
}
const inWords = (s: CurrentSet): string => `${s.projects} open projects, ${s.files} files, ${(s.bytes / 1e6).toFixed(1)} MB, made on ${s.made}`

/** Lays the set there first and names it after that, so that nobody sees a name without a file. The one before goes last. */
export async function putSet(store: ObjectStore, bytes: Uint8Array): Promise<CurrentSet> {
  if (bytes.length > MAX_SET_BYTES) throw new NotASet(`The set is larger than ${MAX_SET_BYTES / 1024 / 1024} MB, and each instance of the service keeps it in its memory. Take projects out of the list.`)
  const set = readSet(bytes)
  const about: CurrentSet = { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, made: set.made, projects: set.projects.length, files: set.files.length }
  const before = await current(store).catch(() => null)
  await store.put('objects', setKey(about.sha256), bytes, { contentType: 'application/octet-stream', sizeBytes: bytes.length })
  await store.put('objects', CURRENT_KEY, new TextEncoder().encode(JSON.stringify(about)), { contentType: 'application/json' })
  if (before && before.sha256 !== about.sha256) await store.deleteObject('objects', setKey(before.sha256))
  return about
}

export async function removeSet(store: ObjectStore): Promise<boolean> {
  const before = await current(store).catch(() => null)
  await store.deleteObject('objects', CURRENT_KEY)
  if (before) await store.deleteObject('objects', setKey(before.sha256))
  return before !== null
}

export async function runSetCommand(argv: readonly string[], store: () => Promise<ObjectStore>, io: { out(line: string): void; err(line: string): void }): Promise<number> {
  const [command, file, ...rest] = argv
  if (!['put', 'show', 'remove'].includes(command ?? '') || (command === 'put') !== (file !== undefined) || rest.length) {
    io.err(SET_USAGE)
    return 2
  }
  try {
    if (command === 'put') {
      if (file !== '-' && !(await Bun.file(file!).exists())) throw new NotASet(`There is no file ${file}.`)
      const bytes = await (file === '-' ? Bun.stdin : Bun.file(file!)).bytes()
      io.out(`New code is compared with ${inWords(await putSet(await store(), bytes))}.`)
    } else if (command === 'show') {
      const about = await current(await store())
      io.out(about ? `New code is compared with ${inWords(about)}.` : 'There is no set.')
    } else io.out((await removeSet(await store())) ? 'The set is gone.' : 'There was no set.')
    return 0
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err))
    return 1
  }
}

if (import.meta.main) {
  const io = { out: (line: string) => process.stdout.write(`${line}\n`), err: (line: string) => process.stderr.write(`${line}\n`) }
  process.exitCode = await runSetCommand(process.argv.slice(2), async () => {
    const config = loadConfig(process.env)
    const store = createObjectStore(config.storage, { baseUrl: config.publicUrl })
    const problems = await storageProblems(store)
    if (problems.length > 0) throw new ConfigError(problems)
    return store
  }, io)
}
