/**
 * SCP-9: how the names of an organisation's new repositories look, set by an owner or admin and checked where a person
 * types a name and again on the server. A rule is a name with places in it:
 *
 * - `*` stands for any letters, digits, `.`, `_` and `-` (at least one);
 * - `{shop,billing}` for one of the choices, compared as written;
 * - everything else for itself.
 *
 * `{shop,billing}-*-service` takes `shop-orders-service` and refuses `orders`. Upper and lower case differ, because both
 * hosts keep the case a person typed. It is not a regular expression on purpose: a rule cannot make the check slow
 * (every check is linear in the name for each combination of the choices, at most 100).
 */

/** The limits of a rule and of a repository's name. */
export const REPOSITORY_NAME_LIMITS = {
  ruleChars: 200,
  /** Combinations the choices of one rule give. */
  combinations: 100,
  /** What GitHub takes; GitLab takes more. */
  nameChars: 100,
  /** What GitHub takes for a repository's description. */
  descriptionChars: 350,
} as const

/** Why a rule cannot be used. */
export type RepositoryNameRuleFault = 'empty' | 'too_long' | 'characters' | 'braces' | 'too_many'

const PLAIN = /^[A-Za-z0-9._-]*$/

/** The patterns a rule's choices give (each with `*` only), or why the rule cannot be used. */
export function repositoryNamePatterns(rule: string): { patterns: string[] } | { fault: RepositoryNameRuleFault } {
  if (rule.length === 0) return { fault: 'empty' }
  if (rule.length > REPOSITORY_NAME_LIMITS.ruleChars) return { fault: 'too_long' }
  let patterns = ['']
  for (let at = 0; at < rule.length; ) {
    const open = rule.indexOf('{', at)
    const text = rule.slice(at, open === -1 ? undefined : open)
    if (text.includes('}')) return { fault: 'braces' }
    if (!PLAIN.test(text.replaceAll('*', ''))) return { fault: 'characters' }
    patterns = patterns.map((p) => p + text)
    if (open === -1) break
    const close = rule.indexOf('}', open)
    if (close === -1) return { fault: 'braces' }
    const choices = rule.slice(open + 1, close).split(',')
    if (choices.some((c) => c.length === 0 || c.includes('{'))) return { fault: 'braces' }
    if (!choices.every((c) => PLAIN.test(c))) return { fault: 'characters' }
    if (patterns.length * choices.length > REPOSITORY_NAME_LIMITS.combinations) return { fault: 'too_many' }
    patterns = patterns.flatMap((p) => choices.map((c) => p + c))
    at = close + 1
  }
  return { patterns }
}

/** Why `rule` cannot be used, or null when it can. */
export function repositoryNameRuleFault(rule: string): RepositoryNameRuleFault | null {
  const read = repositoryNamePatterns(rule)
  return 'fault' in read ? read.fault : null
}

/** `*` as one or more characters: the parts between the stars, found from the left, each star taking as little as it can. */
function fits(pattern: string, name: string): boolean {
  const [head, ...rest] = pattern.split(/\*+/) as [string, ...string[]]
  if (rest.length === 0) return name === head
  if (!name.startsWith(head)) return false
  const tail = rest.pop()!
  let at = head.length
  for (const part of rest) {
    const found = name.indexOf(part, at + 1)
    if (found === -1) return false
    at = found + part.length
  }
  return name.length - tail.length >= at + 1 && name.endsWith(tail)
}

/** Whether `name` follows the rule (no rule: every name does; a rule that cannot be used takes none). */
export function repositoryNameFits(rule: string | null, name: string): boolean {
  if (rule === null) return true
  const read = repositoryNamePatterns(rule)
  return 'patterns' in read && read.patterns.some((pattern) => fits(pattern, name))
}

/** Whether a host takes `name` for a repository: letters, digits, `.`, `_` and `-`, not `.`, `..` or an ending the hosts keep. */
export function isRepositoryName(name: string): boolean {
  return name.length >= 1 && name.length <= REPOSITORY_NAME_LIMITS.nameChars && PLAIN.test(name) && name !== '.' && name !== '..' && !/\.(?:git|atom|wiki)$/i.test(name) && /[A-Za-z0-9]/.test(name)
}
