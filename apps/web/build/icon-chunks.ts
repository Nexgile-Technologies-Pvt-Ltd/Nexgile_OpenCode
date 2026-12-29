/**
 * The icons of the web app in two files. Each icon is a module of its own, and an icon that two parts of the app show became
 * a file of its own: a page of the Specs area asked for 275 to 576 files, and a quarter of them held one icon of 400 bytes.
 * A slow computer needs about as long to ask for such a file as for a large one.
 *
 * - `icons-shell`: those that every page loads at once, so that the first page does not wait for the others.
 * - `icons`: every other that two parts or more show. One that a single part shows stays with it.
 */
import type { Rolldown } from 'vite'

export const SHELL_ICONS_CHUNK = 'icons-shell'
export const ICONS_CHUNK = 'icons'

const ICON = /[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](?!index\.)[\w-]+\.js$/

/** For `codeSplitting.groups`, below the groups that name single modules. React, which each icon needs, stays where it is. */
export const ICON_GROUPS: Rolldown.CodeSplittingGroup[] = [
  { name: SHELL_ICONS_CHUNK, test: ICON, tags: ['$initial'], includeDependenciesRecursively: false, priority: 2 },
  { name: ICONS_CHUNK, test: ICON, minShareCount: 2, includeDependenciesRecursively: false, priority: 1 },
]

/** A function as `manualChunks` takes one, as a group that comes before those of the icons. */
export const namedChunks = (nameOf: (id: string) => string | undefined): Rolldown.CodeSplittingGroup => ({ name: (id) => nameOf(id) ?? null, priority: 3 })
