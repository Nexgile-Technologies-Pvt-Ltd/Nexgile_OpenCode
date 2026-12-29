/**
 * Makes a Vite development server notice every change in the `src` folders of the repository's packages and in their
 * `package.json`.
 *
 * Vite watches the folder of its own root. A module outside it, which is every shared package's, it watches as a
 * single file, and that watch ends when the file is replaced instead of written: by git (a rebase, a checkout, a
 * stash) and by editors that save through a second file. The server then went on serving the old module, over page
 * reloads too, until its next start. The same happened to a package's `package.json`: a module that a pull added to its
 * exports was `Missing "./new-module" specifier in "@nexgile/shared" package`.
 *
 * A rebase of several commits replaces one file a few times within milliseconds. The server then heard of the first
 * replacement only: when the next one came it did not watch the new file yet, and its folder said a name it knew.
 */
import { existsSync, readdirSync, statSync, watch } from 'node:fs'
import { join } from 'node:path'
import type { Plugin, ViteDevServer } from 'vite'

/** The folders of the repository's packages. */
function packageFolders(repository: string): string[] {
  const packages = join(repository, 'packages')
  if (!existsSync(packages)) return []
  return readdirSync(packages, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(packages, entry.name, 'package.json')))
    .map(entry => join(packages, entry.name))
    .sort()
}

/** The `src` folders of the repository's packages. */
export function packageSources(repository: string): string[] {
  return packageFolders(repository).map(folder => join(folder, 'src')).filter(existsSync)
}

/** How long after a name in a folder has changed the file is looked at once more. */
const LOOK_AGAIN_MS = 150

/** Which file stands under this name, and since when. Null: none. */
function standing(file: string): string | null {
  try {
    const stats = statSync(file)
    return stats.isFile() ? `${stats.ino} ${stats.ctimeMs}` : null
  } catch {
    // gone, or a name below a file: the watch of a file itself names it a second time
    return null
  }
}

/** Tells the server of a file that was replaced once more before it watched the one before. */
function hearOfEachReplacement(watcher: ViteDevServer['watcher'], sources: readonly string[]): () => void {
  const heard = new Map<string, string | null>()
  const looks = new Map<string, ReturnType<typeof setTimeout>>()
  const hear = (file: string) => {
    if (sources.some(source => file.startsWith(source))) heard.set(file, standing(file))
  }
  for (const event of ['add', 'change'] as const) watcher.on(event, hear)
  watcher.on('raw', (event: string, name: unknown, { watchedPath }: { watchedPath?: string } = {}) => {
    if (event !== 'rename' || typeof name !== 'string' || !watchedPath || !sources.some(source => watchedPath.startsWith(source))) return
    const file = join(watchedPath, name)
    clearTimeout(looks.get(file))
    looks.set(file, setTimeout(() => {
      looks.delete(file)
      const now = standing(file)
      if (now !== null && heard.get(file) !== now) watcher.emit('change', file)
    }, LOOK_AGAIN_MS))
  })
  return () => { for (const look of looks.values()) clearTimeout(look) }
}

export function watchPackages(repository: string): Plugin {
  return {
    name: 'nexgile:watch-packages',
    apply: 'serve',
    configureServer(server) {
      const sources = packageSources(repository)
      server.watcher.add(sources)
      const deaf = hearOfEachReplacement(server.watcher, sources)
      // The folder is watched, not the file, which would be lost when it is replaced, and not what is below the folder
      const folders = packageFolders(repository).map(folder => watch(folder, { persistent: false }, (_event, name) => {
        const file = join(folder, 'package.json')
        if (name === 'package.json' && existsSync(file)) server.watcher.emit('change', file)
      }))
      server.httpServer?.once('close', () => {
        deaf()
        for (const folder of folders) folder.close()
      })
    },
  }
}
