/**
 * What package managers keep of their downloads goes when the disk is full and nothing else may go (`disk-room.ts`). A month of builds leaves
 * gigabytes there, and each of these tools loads again what it misses. Somebody who has to start new work cannot, until the disk has room.
 *
 * Not here: `~/.cache/uv`, which the tool servers of chats run from, and `~/.m2/repository`, which also holds what a build has made itself.
 */
import { chmodSync, lstatSync, readdirSync, realpathSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'

export const PACKAGE_CACHES: readonly string[] = Object.freeze([
  '.npm/_cacache', '.bun/install/cache', '.yarn/berry/cache', '.cache/yarn', '.cache/pnpm', '.local/share/pnpm/store', '.cache/deno',
  '.cache/pip', '.cache/pypoetry/cache', '.cache/pypoetry/artifacts',
  'go/pkg/mod', '.cache/go-build', '.cargo/registry/cache', '.cargo/registry/src',
  '.gradle/caches', '.ivy2/cache', '.cache/coursier', '.nuget/packages',
  '.composer/cache', '.cache/composer', '.pub-cache/hosted', '.hex/packages',
])
/** A cache that was written to since then may belong to an install that still runs. */
export const IN_USE_MS = 30 * 60_000

const entriesOf = (path: string) => {
  try {
    return readdirSync(path, { withFileTypes: true })
  } catch {
    return []
  }
}

/** When something was last written in `path`, or in a folder of it or of these. */
function writtenAt(path: string, deep = 2): number {
  let at = 0
  try {
    at = lstatSync(path).mtimeMs
  } catch {
    return at
  }
  if (deep > 0) for (const entry of entriesOf(path)) if (entry.isDirectory()) at = Math.max(at, writtenAt(join(path, entry.name), deep - 1))
  return at
}

/** Go writes its modules so that nobody can change them, and a folder that cannot be written gives nothing away. */
function makeWritable(path: string): void {
  try {
    chmodSync(path, 0o700)
  } catch {
    return
  }
  for (const entry of entriesOf(path)) if (entry.isDirectory()) makeWritable(join(path, entry.name))
}

/** Removes the caches of `homeDir` that nobody uses just now, the one that was used the longest ago first, until `hasRoom`. Returns how many. */
export async function removePackageCaches(homeDir: string, hasRoom: () => boolean, now = Date.now()): Promise<number> {
  let home: string
  try {
    home = realpathSync(homeDir)
  } catch {
    return 0
  }
  const caches = PACKAGE_CACHES.flatMap((name) => {
    const path = join(home, name)
    try {
      // Commands write in these folders: one that leads somewhere else is not followed
      if (!lstatSync(path).isDirectory() || realpathSync(dirname(path)) !== dirname(path) || !path.startsWith(home + sep)) return []
    } catch {
      return []
    }
    const at = writtenAt(path)
    return now - at < IN_USE_MS ? [] : [{ path, at }]
  }).sort((a, b) => a.at - b.at)
  let gone = 0
  for (const { path } of caches) {
    if (hasRoom()) break
    await removeFolder(path).catch(async () => {
      makeWritable(path)
      await removeFolder(path)
    })
    gone += 1
  }
  return gone
}
