/**
 * Makes a Vite development server notice every change in the `src` folders of the repository's packages.
 *
 * Vite watches the folder of its own root. A module outside it, which is every shared package's, it watches as a
 * single file, and that watch ends when the file is replaced instead of written: by git (a rebase, a checkout, a
 * stash) and by editors that save through a second file. The server then went on serving the old module, over page
 * reloads too, until its next start.
 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'

/** The `src` folders of the repository's packages. */
export function packageSources(repository: string): string[] {
  const packages = join(repository, 'packages')
  if (!existsSync(packages)) return []
  return readdirSync(packages, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => join(packages, entry.name, 'src'))
    .filter(existsSync)
    .sort()
}

export function watchPackages(repository: string): Plugin {
  return {
    name: 'nexgile:watch-packages',
    apply: 'serve',
    configureServer(server) {
      server.watcher.add(packageSources(repository))
    },
  }
}
