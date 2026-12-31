/**
 * What an entry of the memory is: a preference, an agreement, or a kind that the area has named itself (REM-3, #2167). Whoever writes an entry says it: a
 * model, a program, or a word in it that the area has a rule for. A person can change it. By the kind go the filters of the page, the weight, and who
 * may read an entry. Pure.
 */
import { Finder, wordsOf } from '@nexgile/agent-spec/documents'
import { ENTRY_KINDS, type KindRule, type MemoryRules } from './owners.ts'

/** The kinds of the area: the usual ones, then its own ones. */
export const kindsOfArea = ({ usualKinds, kinds }: Pick<MemoryRules, 'usualKinds' | 'kinds'>): string[] => [...(usualKinds ?? ENTRY_KINDS), ...kinds]

/** Who has said of what kind an entry is. `writer`: whoever wrote it, an agent or a program. `model`: one that went through the entries of before. Null: nobody has looked. */
export type KindBy = 'writer' | 'rule' | 'model' | 'person'

const finders = new WeakMap<KindRule, Finder[]>()
const findersOf = (rule: KindRule): Finder[] => {
  const known = finders.get(rule) ?? rule.words.map((words) => new Finder(wordsOf(words))).filter(({ size }) => size > 0)
  finders.set(rule, known)
  return known
}

/** The kind whose words stand in the text, in any form. When those of several kinds do, the one with the most of them, and then the one that the area names first. */
export function kindByWords(text: string, rules: Pick<MemoryRules, 'usualKinds' | 'kinds' | 'ofKind'>): string | null {
  const words = wordsOf(text)
  let [best, most] = [null as string | null, 0]
  for (const kind of kindsOfArea(rules)) {
    const rule = rules.ofKind[kind]
    if (!rule || rule.words.length === 0) continue
    const found = findersOf(rule).filter((finder) => finder.countIn(words).size === finder.size).length
    if (found > most) [best, most] = [kind, found]
  }
  return best
}

/** Who wants to read or write an entry. */
export type Reader = { package: string; agent: string } | { program: string } | { roles: readonly string[] }

/** Whether this one may read and write entries of this kind. One without a kind has no rule of its own. */
export function mayHave(rules: Pick<MemoryRules, 'ofKind'>, kind: string | null, who: Reader): boolean {
  const rule = kind === null ? undefined : rules.ofKind[kind]
  if (!rule) return true
  if ('roles' in who) return rule.roles === null || rule.roles.some((role) => who.roles.includes(role))
  if ('program' in who) return rule.programs === null || rule.programs.includes(who.program)
  return rule.agents === null || rule.agents.includes(who.package) || rule.agents.includes(`${who.package}/${who.agent}`)
}

/** The kinds of the area that this one may not have, for a question to the database. */
export const kindsWithout = (rules: Pick<MemoryRules, 'ofKind'>, who: Reader): string[] => Object.keys(rules.ofKind).filter((kind) => !mayHave(rules, kind, who))

/** Who looks: a person with roles in the area, or whoever the entries are about, who sees all of them. */
export type Viewer = { roles: readonly string[] } | 'self'
/** Nobody has said who looks: then what the area keeps for some roles is not shown. */
export const NOBODY: Viewer = { roles: [] }
/** The kinds of which this one sees no entry. */
export const kindsHiddenFrom = (rules: Pick<MemoryRules, 'ofKind'> | null, viewer: Viewer): string[] => (rules === null || viewer === 'self' ? [] : kindsWithout(rules, viewer))
