/**
 * Which files of a repository use which others, by the names of the files alone (SCN-2): enough to say what a change may reach when a search reads
 * only what changed. It takes too many rather than too few, and needs no code graph, so it holds in a repository that was never read before.
 */

/** Names that say nothing on their own: a file with one is only meant where a line brings something in. */
const COMMON: ReadonlySet<string> = new Set(['index', 'main', 'util', 'utils', 'helper', 'helpers', 'common', 'type', 'types', 'app', 'server', 'client', 'model', 'models', 'view', 'views', 'route', 'routes', 'config', 'init', '__init__', 'constants', 'errors', 'handler', 'handlers', 'service', 'services', 'store', 'lib', 'core', 'base', 'test', 'program', 'startup', 'module', 'page', 'layout'])
const BRINGS_IN = /\b(?:import|require|require_once|include|include_once|from|use|using|export)\b/
const LINE_MAX_CHARS = 400

const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const lastOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** What other files call it: its name without its endings; for one that is called `index`, the name of its folder too. */
export function namesOf(path: string): string[] {
  const own = lastOf(path).replace(/^\.+/, '').split('.')[0] ?? ''
  const folder = lastOf(folderOf(path))
  // a package of Go is its folder, whatever its files are called
  return [...new Set([own, ...(/\.go$/.test(path) || ['index', '__init__', 'mod'].includes(own) ? [folder] : [])])].filter((name) => name !== '')
}

export class Mentions {
  private readonly named = new Map<string, number[]>()
  private readonly users = new Map<number, number[]>()

  constructor(private readonly paths: readonly string[]) {
    paths.forEach((path, i) => {
      for (const name of namesOf(path)) {
        const same = this.named.get(name)
        if (same) same.push(i)
        else this.named.set(name, [i])
      }
    })
  }

  /** What the file at `index` brings in or names. */
  read(index: number, lines: readonly string[]): void {
    const used = new Set<number>()
    for (const raw of lines) {
      const line = raw.slice(0, LINE_MAX_CHARS)
      const brings = BRINGS_IN.test(line)
      for (const [word] of line.matchAll(/[A-Za-z_][\w-]*/g)) {
        // elsewhere only the name of a class says that its file is used: `new OrderService()` of the same package
        if (!brings && !/^[A-Z][a-z0-9]+[A-Z]/.test(word)) continue
        const files = this.named.get(word)
        // a name that many files have means none of them
        if (!files || files.length > 20 || (!brings && COMMON.has(word.toLowerCase()))) continue
        for (const file of files) if (file !== index) used.add(file)
      }
    }
    // the files of one package of Go use each other without a word
    for (const file of used) {
      const same = this.users.get(file)
      if (same) same.push(index)
      else this.users.set(file, [index])
    }
  }

  /** The files that use one of these, directly or over others, nearest first; not these themselves. */
  usersOf(changed: Iterable<string>, steps = 3, max = 2_000): string[] {
    const indexOf = new Map(this.paths.map((path, i) => [path, i]))
    let at = [...changed].flatMap((path) => indexOf.get(path) ?? [])
    const seen = new Set(at)
    const found: string[] = []
    for (let step = 0; step < steps && at.length > 0 && found.length < max; step++) {
      const next: number[] = []
      for (const index of at) {
        for (const user of this.users.get(index) ?? []) {
          if (seen.has(user) || found.length >= max) continue
          seen.add(user)
          next.push(user)
          found.push(this.paths[user]!)
        }
      }
      at = next
    }
    return found
  }
}
