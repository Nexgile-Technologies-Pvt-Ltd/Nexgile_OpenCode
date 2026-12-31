/**
 * PRQ-6: rulesets of a repository at the fake GitHub, as far as the platform asks for them
 * (https://docs.github.com/en/rest/repos/rules, read on 2026-12-30):
 *
 * - `GET /repos/:owner/:repo/rules/branches/:branch`: the active rules of a branch, which need not exist;
 * - `GET /repos/:owner/:repo/rulesets` (`targets`) and `/rulesets/:id`: with `current_user_can_bypass` for whoever asks.
 *
 * `POST /_dev/repos/:owner/:repo/rulesets` `{ rulesets: [{ target?, name, rules?, bypass?, enforcement? }] }` sets them; `name` is the
 * branch or tag that a set is for, or `*` for all, and `bypass` maps a login to `always` or `pull_requests_only`.
 */
export interface Ruleset {
  id: number
  target: 'branch' | 'tag'
  name: string
  rules: string[]
  bypass: Record<string, 'always' | 'pull_requests_only' | 'exempt'>
  enforcement: 'active' | 'evaluate' | 'disabled'
}

export class Rulesets {
  private readonly of = new Map<string, Ruleset[]>()
  private last = 40

  set(fullName: string, sets: ReadonlyArray<Partial<Ruleset>>): Ruleset[] {
    const made = sets.map((s): Ruleset => ({ id: ++this.last, target: s.target ?? 'branch', name: s.name ?? '*', rules: s.rules ?? ['pull_request'], bypass: s.bypass ?? {}, enforcement: s.enforcement ?? 'active' }))
    this.of.set(fullName.toLowerCase(), made)
    return made
  }

  /** Whether an active set of a branch has the rule. */
  has(fullName: string, branch: string, rule: string): boolean {
    return (this.of.get(fullName.toLowerCase()) ?? []).some((s) => s.target === 'branch' && s.enforcement === 'active' && (s.name === '*' || s.name === branch) && s.rules.includes(rule))
  }

  /** The answer of one of the routes below `/repos/:owner/:repo`; undefined: it is none of them. Null: there is no such set. */
  answer(fullName: string, rest: readonly string[], query: URLSearchParams, login: string): unknown {
    const sets = this.of.get(fullName.toLowerCase()) ?? []
    const json = (s: Ruleset) => ({
      id: s.id, name: `set ${s.id}`, target: s.target, source_type: 'Repository', source: fullName, enforcement: s.enforcement,
      current_user_can_bypass: Object.entries(s.bypass).find(([l]) => l.toLowerCase() === login.toLowerCase())?.[1] ?? 'never',
    })
    if (rest[0] === 'rules' && rest[1] === 'branches' && rest.length > 2) {
      const branch = rest.slice(2).join('/')
      return sets
        .filter((s) => s.target === 'branch' && s.enforcement === 'active' && (s.name === '*' || s.name === branch))
        .flatMap((s) => s.rules.map((type) => ({ type, ruleset_source_type: 'Repository', ruleset_source: fullName, ruleset_id: s.id })))
    }
    if (rest[0] !== 'rulesets') return undefined
    if (rest.length === 1) {
      const targets = query.get('targets')?.split(',')
      return sets.filter((s) => !targets || targets.includes(s.target)).map(json)
    }
    const one = rest.length === 2 ? sets.find((s) => s.id === Number(rest[1])) : undefined
    return one ? { ...json(one), rules: one.rules.map((type) => ({ type })) } : null
  }
}
