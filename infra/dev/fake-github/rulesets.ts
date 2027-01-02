/**
 * PRQ-6: rulesets of a repository at the fake GitHub, as far as the platform asks for them
 * (https://docs.github.com/en/rest/repos/rules, read on 2026-12-30):
 *
 * - `GET /repos/:owner/:repo/rules/branches/:branch`: the active rules of a branch, which need not exist;
 * - `GET /repos/:owner/:repo/rulesets` (`targets`) and `/rulesets/:id`: with `current_user_can_bypass` for whoever asks.
 *
 * `POST /_dev/repos/:owner/:repo/rulesets` `{ rulesets: [{ target?, name, rules?, parameters?, bypass?, enforcement? }] }` sets them; `name`
 * is the branch or tag that a set is for, or `*` for all, `parameters` holds what a rule says by its type
 * (`{ pull_request: { allowed_merge_methods: ['squash'] } }`), and `bypass` maps a login to `always` or `pull_requests_only`.
 *
 * #2305: `merge_queue`, `required_linear_history` and `allowed_merge_methods` count at each way to merge. The branch rules of before the
 * sets (`Ref.refUpdateRule` of GraphQL) are the ones of the set with `isOld`. Of a set for all branches, `branch_name_pattern` and
 * `commit_message_pattern` (`{ operator: 'regex', pattern }`) count at each push (`hooks/update`).
 */
export interface Ruleset {
  id: number
  target: 'branch' | 'tag'
  name: string
  rules: string[]
  parameters: Record<string, Record<string, unknown>>
  /** A branch rule of before the sets: only GraphQL tells it, to whoever may read. */
  isOld: boolean
  bypass: Record<string, 'always' | 'pull_requests_only' | 'exempt'>
  enforcement: 'active' | 'evaluate' | 'disabled'
}

export class Rulesets {
  private readonly of = new Map<string, Ruleset[]>()
  private last = 40

  set(fullName: string, sets: ReadonlyArray<Partial<Ruleset>>): Ruleset[] {
    const made = sets.map((s): Ruleset => ({ id: ++this.last, target: s.target ?? 'branch', name: s.name ?? '*', rules: s.rules ?? ['pull_request'], parameters: s.parameters ?? {}, isOld: s.isOld === true, bypass: s.bypass ?? {}, enforcement: s.enforcement ?? 'active' }))
    this.of.set(fullName.toLowerCase(), made)
    return made
  }

  private forBranch(fullName: string, branch: string): Ruleset[] {
    return (this.of.get(fullName.toLowerCase()) ?? []).filter((s) => s.target === 'branch' && s.enforcement === 'active' && (s.name === '*' || s.name === branch))
  }

  /** Whether an active set of a branch has the rule. */
  has(fullName: string, branch: string, rule: string): boolean {
    return this.forBranch(fullName, branch).some((s) => s.rules.includes(rule))
  }

  /** What an active set of a branch says with one of its rules, one for each. */
  says(fullName: string, branch: string, rule: string): Array<Record<string, unknown>> {
    return this.forBranch(fullName, branch).flatMap((s) => (s.rules.includes(rule) ? [s.parameters[rule] ?? {}] : []))
  }

  /** The expression that a rule of all branches gives for each push, for `hooks/update`. */
  pattern(fullName: string, rule: 'branch_name_pattern' | 'commit_message_pattern'): string | undefined {
    return this.says(fullName, '*', rule).flatMap((p) => (typeof p.pattern === 'string' ? [p.pattern] : []))[0]
  }

  /** `Ref.refUpdateRule`: the branch rules of before the sets; null: there are none. */
  refUpdateRule(fullName: string, branch: string): Record<string, unknown> | null {
    const old = this.forBranch(fullName, branch).filter((s) => s.isOld)
    if (old.length === 0) return null
    const has = (rule: string): boolean => old.some((s) => s.rules.includes(rule))
    const said = (rule: string) => old.flatMap((s) => (s.rules.includes(rule) ? [s.parameters[rule] ?? {}] : []))
    return {
      requiresConversationResolution: said('pull_request').some((p) => p.required_review_thread_resolution === true), requiresLinearHistory: has('required_linear_history'), requiresSignatures: has('required_signatures'),
      requiredStatusCheckContexts: said('required_status_checks').flatMap((p) => (p.required_status_checks as Array<{ context: string }> | undefined ?? []).map((c) => c.context)),
    }
  }

  /** Why a rule of the branch does not let a pull request be merged in this way; null: none does. */
  refusesMerge(fullName: string, branch: string, method: 'merge' | 'squash' | 'rebase'): string | null {
    const broken = (why: string) => `Repository rule violations found\n\n${why}\n\n`
    if (this.has(fullName, branch, 'merge_queue')) return broken('Changes must be made through the merge queue')
    if (method === 'merge' && this.has(fullName, branch, 'required_linear_history')) return broken('This branch must not contain merge commits.')
    const only = this.says(fullName, branch, 'pull_request').flatMap((p) => (Array.isArray(p.allowed_merge_methods) ? [p.allowed_merge_methods as string[]] : []))
    return only.some((some) => !some.includes(method)) ? broken(`Merge method ${method} is not allowed on this branch.`) : null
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
      return this.forBranch(fullName, branch)
        .filter((s) => !s.isOld)
        .flatMap((s) => s.rules.map((type) => ({ type, ...(s.parameters[type] ? { parameters: s.parameters[type] } : {}), ruleset_source_type: 'Repository', ruleset_source: fullName, ruleset_id: s.id })))
    }
    if (rest[0] !== 'rulesets') return undefined
    if (rest.length === 1) {
      const targets = query.get('targets')?.split(',')
      return sets.filter((s) => !targets || targets.includes(s.target)).map(json)
    }
    const one = rest.length === 2 ? sets.find((s) => s.id === Number(rest[1])) : undefined
    return one ? { ...json(one), rules: one.rules.map((type) => ({ type, ...(one.parameters[type] ? { parameters: one.parameters[type] } : {}) })) } : null
  }
}
