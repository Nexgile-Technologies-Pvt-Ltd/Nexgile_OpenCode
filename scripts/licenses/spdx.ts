/**
 * The licence policy check of `scripts/licenses/collect.ts` (DSK-14, #441): reads an npm `license`
 * value as an SPDX expression and decides, against `scripts/licenses/policy.json`, whether it is
 * allowed, denied or unknown.
 *
 * - A licence id in the policy's `allow` list is allowed; one matching `deny` (AGPL, SSPL) is denied;
 *   anything else (no licence, `UNLICENSED`, `SEE LICENSE IN <file>`, an id nobody reviewed) is unknown.
 * - `A OR B` is allowed when one side is allowed (the recipient may pick it), `A AND B` only when both are.
 * - Unknown and denied licences fail the check unless the policy has an exception for that package
 *   with a reason; `--require-approved` (release builds) also needs the owner's approval on it.
 */

export type LicenceVerdict = 'allowed' | 'denied' | 'unknown'

export interface LicencePolicyException {
  /** npm package name, or the `name` of a binaries.json program */
  package: string
  /** The licence value the exception covers, exactly as the package declares it */
  licence: string
  /** Why the package may ship anyway */
  reason: string
  /** Who approved it and where (the owner, Aryan, on #441); empty while the approval is pending */
  approvedBy: string
}

export interface LicencePolicy {
  status: string
  description?: string
  allow: string[]
  /** Licence ids that are refused, exactly or as a prefix ending in `*` (`AGPL-*`) */
  deny: string[]
  exceptions: LicencePolicyException[]
}

/** npm `license` values that mean "no open-source licence": always unknown, never parsed as SPDX. */
const NOT_A_LICENCE = /^(UNLICENSED|UNKNOWN|NONE|SEE LICEN[CS]E IN .*)$/i

/** Normalises the legacy forms npm still accepts: `{ type }`, an array of them, or a plain string. */
export function licenceFromPackageJson(pkg: { license?: unknown; licenses?: unknown }): string {
  const one = (value: unknown): string | null => {
    if (typeof value === 'string') return value.trim() || null
    if (value && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string') {
      return ((value as { type: string }).type).trim() || null
    }
    return null
  }
  const direct = one(pkg.license)
  if (direct) return direct
  const list = Array.isArray(pkg.licenses) ? pkg.licenses : Array.isArray(pkg.license) ? pkg.license : null
  if (list) {
    const ids = list.map(one).filter((id): id is string => Boolean(id))
    if (ids.length === 1) return ids[0]!
    if (ids.length > 1) return `(${ids.join(' OR ')})`
  }
  return 'UNKNOWN'
}

type Node = { id: string } | { op: 'AND' | 'OR'; left: Node; right: Node }

/** Parses an SPDX expression (`MIT`, `(MIT OR Apache-2.0)`, `GPL-2.0 WITH Classpath-exception-2.0`); null when it is not one. */
export function parseSpdx(expression: string): Node | null {
  const tokens = expression.replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').split(/\s+/).filter(Boolean)
  let position = 0
  const peek = () => tokens[position]
  const atom = (): Node | null => {
    const token = tokens[position++]
    if (token === undefined) return null
    if (token === '(') {
      const inner = or()
      if (tokens[position++] !== ')') return null
      return inner
    }
    if (token === ')' || /^(AND|OR|WITH)$/i.test(token)) return null
    // `WITH <exception>` stays part of the id: the exception changes what the licence allows
    if (peek()?.toUpperCase() === 'WITH') {
      position++
      const exception = tokens[position++]
      if (!exception || exception === '(' || exception === ')') return null
      return { id: `${token} WITH ${exception}` }
    }
    return { id: token }
  }
  const and = (): Node | null => {
    let left = atom()
    while (left && peek()?.toUpperCase() === 'AND') {
      position++
      const right = atom()
      if (!right) return null
      left = { op: 'AND', left, right }
    }
    return left
  }
  const or = (): Node | null => {
    let left = and()
    while (left && peek()?.toUpperCase() === 'OR') {
      position++
      const right = and()
      if (!right) return null
      left = { op: 'OR', left, right }
    }
    return left
  }
  const tree = or()
  return tree && position === tokens.length ? tree : null
}

/** `GPL-2.0+` is the old spelling of `GPL-2.0-or-later`. */
function normaliseId(id: string): string {
  return id.endsWith('+') ? `${id.slice(0, -1)}-or-later` : id
}

function matches(id: string, patterns: string[]): boolean {
  const lower = id.toLowerCase()
  return patterns.some(pattern => {
    const p = pattern.toLowerCase()
    return p.endsWith('*') ? lower.startsWith(p.slice(0, -1)) : lower === p
  })
}

function judge(node: Node, policy: Pick<LicencePolicy, 'allow' | 'deny'>): LicenceVerdict {
  if ('id' in node) {
    const id = normaliseId(node.id)
    const base = id.split(' WITH ')[0]!
    if (matches(id, policy.deny) || matches(base, policy.deny)) return 'denied'
    if (matches(id, policy.allow)) return 'allowed'
    return 'unknown'
  }
  const left = judge(node.left, policy)
  const right = judge(node.right, policy)
  if (node.op === 'OR') {
    if (left === 'allowed' || right === 'allowed') return 'allowed'
    return left === 'unknown' || right === 'unknown' ? 'unknown' : 'denied'
  }
  if (left === 'denied' || right === 'denied') return 'denied'
  return left === 'unknown' || right === 'unknown' ? 'unknown' : 'allowed'
}

/** The policy's verdict on one `license` value. */
export function evaluateLicence(licence: string, policy: Pick<LicencePolicy, 'allow' | 'deny'>): LicenceVerdict {
  const value = licence.trim()
  if (!value || NOT_A_LICENCE.test(value)) return 'unknown'
  const tree = parseSpdx(value)
  return tree ? judge(tree, policy) : 'unknown'
}
