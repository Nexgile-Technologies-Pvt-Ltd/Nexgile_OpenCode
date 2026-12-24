/**
 * Makes a Vite development server notice every change in the `src` folders of the repository's packages and in their
 * `package.json`.
 *
 * Vite watches the folder of its own root. A module outside it, which is every shared package's, it watches as a
 * single file, and that watch ends when the file is replaced instead of written: by git (a rebase, a checkout, a
 * stash) and by editors that save through a second file. The server then went on serving the old module, over page
 * reloads too, until its next start. The same happened to a package's `package.json`: a module that a pull added to its
 * exports was `Missing "./new-module" specifier in "@nexgile/shared" package`.
 */
import { existsSync, readdirSync, watch } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'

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

export function watchPackages(repository: string): Plugin {
  return {
    name: 'nexgile:watch-packages',
    apply: 'serve',
    configureServer(server) {
      server.watcher.add(packageSources(repository))
      // The folder is watched, not the file, which would be lost when it is replaced, and not what is below the folder
      const folders = packageFolders(repository).map(folder => watch(folder, { persistent: false }, (_event, name) => {
        const file = join(folder, 'package.json')
        if (name === 'package.json' && existsSync(file)) server.watcher.emit('change', file)
      }))
      server.httpServer?.once('close', () => { for (const folder of folders) folder.close() })
    },
  }
}
