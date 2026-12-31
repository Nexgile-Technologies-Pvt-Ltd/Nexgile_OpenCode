/** Names of branches and files that an area allows or forbids (TOL-5). */

/** Why no branch can be called so, or null (https://git-scm.com/docs/git-check-ref-format). */
export function branchProblem(name: string): string | null {
  if (name === '' || name.length > 200) return 'The name of a branch has 1 to 200 signs.'
  if (/[\0-\x20\x7f~^:?*[\\]|\.\.|@\{|\/\/|\.$|^\/|\/$|^-|^@$/.test(name)) return `No branch can be called "${name}". Take letters, digits, "-" and "/".`
  if (name.split('/').some((part) => part.startsWith('.') || part.endsWith('.lock'))) return `No branch can be called "${name}": a part of it begins with a point or ends with ".lock".`
  return null
}

/**
 * Whether a pattern fits this file. It is written as in a `.gitignore`: `*.pem` fits in every folder, `/build.gradle` only in the first one, `infra/` is
 * the folder with all that is in it, `docs/**` too. Small and capital letters are the same, because on many machines they are.
 */
export function fits(pattern: string, path: string): boolean {
  const known = PATTERNS.get(pattern) ?? made(pattern)
  return known.test(path)
}
const PATTERNS = new Map<string, RegExp>()
function made(pattern: string): RegExp {
  const isFolder = pattern.endsWith('/')
  const plain = pattern.replace(/^\/+|\/+$/g, '')
  // one that names a folder on its way is meant from the first folder on, and so is one with a slash before it
  const isFromTop = pattern.startsWith('/') || plain.includes('/')
  let words = ''
  for (let at = 0; at < plain.length; at++) {
    if (plain.startsWith('**/', at)) {
      words += '(?:[^/]+/)*'
      at += 2
    } else if (plain.startsWith('**', at)) {
      words += '.*'
      at += 1
    } else if (plain[at] === '*') words += '[^/]*'
    else if (plain[at] === '?') words += '[^/]'
    else words += plain[at]!.replace(/[\\^$.|?*+()[\]{}]/g, '\\$&')
  }
  const expression = new RegExp(`^${isFromTop ? '' : '(?:.*/)?'}${words}${isFolder ? '/.*' : '(?:/.*)?'}$`, 'iu')
  if (PATTERNS.size > 5_000) PATTERNS.clear()
  PATTERNS.set(pattern, expression)
  return expression
}
/** The first of the patterns that fits. Null: none of them. */
export const fitting = (patterns: readonly string[], path: string): string | null => patterns.find((one) => fits(one, path)) ?? null

/** Why no repository can be called so, or null. An owner, a project or a group stands before a slash. The name of a project in Azure DevOps can have spaces. */
export function repositoryProblem(name: string): string | null {
  if (name === '' || name.length > 500) return 'Write the name of a repository as the server has it, such as "acme/shop".'
  if (/:\/\/|@/.test(name)) return 'Write only the name of the repository, such as "acme/shop". The address of the server stands beside it.'
  if (/[\p{Cc}\\?#%*:"<>|]/u.test(name) || name.split('/').some((part) => part === '' || part.trim() !== part || part === '.' || part === '..')) return `No repository can be called "${name}". Write it as the server has it, such as "acme/shop".`
  if (/\.git$/i.test(name)) return 'Leave out ".git" at the end.'
  return null
}

/** Whether `acme/*`, `acme/platform/*`, `*` or a whole name allows this repository. Its owner and its name can be written in small and capital letters. */
export function isRepositoryOf(name: string, allowed: readonly string[]): boolean {
  // `acme/../globex/shop` begins like one of `acme`, and a server would go back up
  if (repositoryProblem(name) !== null) return false
  const small = name.toLowerCase()
  return allowed.some((one) => {
    const wide = one.toLowerCase()
    return wide === '*' || wide === small || (wide.endsWith('/*') && small.startsWith(wide.slice(0, -1)))
  })
}
