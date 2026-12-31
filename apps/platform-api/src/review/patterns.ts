/**
 * The patterns in the settings of a repository's reviews (PRQ-2): files that are never read, branches, accounts. An admin wrote them, the paths and names that
 * they are held against come from strangers, so each is made into a program that takes one step for a sign and never goes back more than once. Pure.
 */

/** Every folder above a file, without the root. */
export function foldersFrom(path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

/** Whether `text` is what `pattern` says: `*` is any number of signs, `?` is one. */
function fits(pattern: string, text: string): boolean {
  let p = 0
  let t = 0
  let star = -1
  let from = 0
  while (t < text.length) {
    if (p < pattern.length && (pattern[p] === '?' || (pattern[p] !== '*' && pattern[p] === text[t]))) {
      p++
      t++
    } else if (p < pattern.length && pattern[p] === '*') {
      star = p++
      from = t
    } else if (star >= 0) {
      p = star + 1
      t = ++from
    } else return false
  }
  while (pattern[p] === '*') p++
  return p === pattern.length
}

/** The same for names with `/` between them: `*` stays within one name, `**` is any number of names. */
function fitsParts(pattern: readonly string[], parts: readonly string[]): boolean {
  let p = 0
  let t = 0
  let star = -1
  let from = 0
  while (t < parts.length) {
    if (p < pattern.length && pattern[p] === '**') {
      star = p++
      from = t
    } else if (p < pattern.length && fits(pattern[p]!, parts[t]!)) {
      p++
      t++
    } else if (star >= 0) {
      p = star + 1
      t = ++from
    } else return false
  }
  while (pattern[p] === '**') p++
  return p === pattern.length
}

const names = (text: string): string[] => text.split('/').filter((part) => part !== '')

/**
 * Whether a path is one of these: `docs/` and `docs/**` everything in the folder, `*.snap` and `CHANGELOG.md` that name in any folder, `/README.md` the one at
 * the top, `src/generated/*.ts` files of that folder.
 */
export function matcherOf(patterns: readonly string[]): (path: string) => boolean {
  const made = patterns.flatMap((raw) => {
    const pattern = raw.trim().replace(/^\.\//, '')
    const parts = names(pattern)
    if (parts.length === 0) return []
    const isFolder = pattern.endsWith('/')
    // like in a `.gitignore`: a name without a slash before its end can stand in any folder
    const isAnywhere = !pattern.replace(/\/+$/, '').includes('/')
    const from = isAnywhere ? ['**', ...parts] : parts
    return isFolder ? [[...from, '**', '*']] : [from, [...from, '**', '*']]
  })
  if (made.length === 0) return () => false
  return (path) => {
    const parts = names(path)
    return made.some((pattern) => fitsParts(pattern, parts))
  }
}

/** Whether a branch is one of these; without a pattern every one is. `release/*` is one name after the slash, `release/**` all below it. */
export function isBranchOf(patterns: readonly string[], branch: string): boolean {
  const given = patterns.map((p) => p.trim()).filter(Boolean)
  return given.length === 0 || given.some((p) => fitsParts(names(p), names(branch)))
}

const account = (name: string): string => name.trim().replace(/^@/, '').toLowerCase()
/** Whether an account of the code host is one of these, whatever letters it is written in. */
export const isAccountOf = (patterns: readonly string[], name: string | null): boolean => name !== null && patterns.some((p) => account(p) !== '' && fits(account(p), account(name)))
