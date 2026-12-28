/**
 * OLD-4: which rules of the code are still to be looked for in the old files of a plan, once those files were compared. Pure.
 *
 * What is known of a rule counts for the words it had. "No old file speaks of it" counts for the files that were compared until then: a
 * file that was compared later is looked through again, and only that one.
 */
import { OLD_SPEC_LIMITS } from '@nexgile/platform-client'

const L = OLD_SPEC_LIMITS

export type RuleState = 'waiting' | 'looking' | 'same' | 'differs' | 'only_code' | 'failed'

export interface KnownRule {
  id: string
  ruleId: string
  textKey: string
  state: RuleState
  /** The file that says the same, and its version. */
  planFileId: string | null
  version: number | null
  tries: number
  error: string | null
  run: number | null
  lookedAt: Date | null
}
export interface RuleNow {
  id: string
  textKey: string
  /** An old file says otherwise: the first direction found it, or a run of this one. */
  differs: boolean
}
export interface ComparedFile {
  id: string
  state: string
  version: number | null
  comparedAt: Date | null
  /** The file it nearly equals, and how much it says that this one does not. */
  copyOf: string | null
  characters: number
}
/** A near-copy without words of its own says what its original says: nobody has to look through it. */
const hasOwnWords = (f: Pick<ComparedFile, 'copyOf' | 'characters'>) => f.copyOf === null || f.characters > 0
const searchedSince = (f: ComparedFile): number => (f.state === 'done' && hasOwnWords(f) ? (f.comparedAt?.getTime() ?? 0) : 0)

export interface SortedRules {
  /** Rules with what is to be written of them: new ones (`id` null), and those that changed. */
  changed: Array<Omit<KnownRule, 'id'> & { id: string | null }>
  /** Rows of rules that are not in the code any more, or not of the business. */
  gone: string[]
  /** All rules that are there, with their state. */
  rules: Array<Omit<KnownRule, 'id'> & { id: string | null }>
}

/** `isWorking`: a run looks for some of them now. `at`: when this is done. */
export function sortRules(known: readonly KnownRule[], now: readonly RuleNow[], files: readonly ComparedFile[], { isWorking, at }: { isWorking: boolean; at: Date }): SortedRules {
  const byRule = new Map(known.map((k) => [k.ruleId, k]))
  const there = new Set(now.map((r) => r.id))
  const byId = new Map(files.map((f) => [f.id, f]))
  const newest = Math.max(0, ...files.map(searchedSince))
  const changed: SortedRules['changed'] = []
  const rules = now.map((r): SortedRules['rules'][number] => {
    const row = byRule.get(r.id)
    const fresh = { id: row?.id ?? null, ruleId: r.id, textKey: r.textKey, state: 'waiting' as const, planFileId: null, version: null, tries: 0, error: null, run: null, lookedAt: null }
    const next = ((): SortedRules['rules'][number] => {
      if (row?.state === 'looking' && isWorking) return row
      if (r.differs) return row?.state === 'differs' && row.textKey === r.textKey ? row : { ...fresh, state: 'differs', lookedAt: at }
      if (!row || row.textKey !== r.textKey) return fresh
      switch (row.state) {
        case 'same': {
          const file = byId.get(row.planFileId ?? '')
          return file?.state === 'done' && file.version === row.version ? row : fresh
        }
        // what said otherwise is not there any more: its file has other words
        case 'differs':
          return fresh
        // the time stays: only what was compared since is looked through
        case 'only_code':
          return newest > (row.lookedAt?.getTime() ?? 0) ? { ...row, state: 'waiting', tries: 0, error: null } : row
        case 'looking':
          return { ...row, state: 'waiting' }
        default:
          return row
      }
    })()
    if (next !== row) changed.push(next)
    return next
  })
  return { changed, gone: known.filter((k) => !there.has(k.ruleId) && !(k.state === 'looking' && isWorking)).map((k) => k.id), rules }
}

/**
 * The rules of the next run, in the order they are given: those that nobody looked for first. What failed before is tried
 * with fewer rules at a time. Empty: none is left.
 */
export function nextRules<R extends Pick<KnownRule, 'state' | 'lookedAt' | 'tries'>>(rules: readonly R[]): R[] {
  const waiting = rules.filter((r) => r.state === 'waiting')
  const never = waiting.filter((r) => r.lookedAt === null)
  const from = never.length > 0 ? never : waiting
  const tries = Math.min(...from.map((r) => r.tries))
  return from.filter((r) => r.tries === tries).slice(0, Math.max(1, Math.floor(L.rulesPerRun / 3 ** tries)))
}

/** The files that a run looks through: all that were compared and say something of their own, or for rules that were looked for already those of them that were compared since. */
export function filesToSearch<F extends ComparedFile>(rules: ReadonlyArray<Pick<KnownRule, 'lookedAt'>>, files: readonly F[]): F[] {
  const since = Math.min(...rules.map((r) => r.lookedAt?.getTime() ?? 0))
  return files.filter((f) => searchedSince(f) > since)
}

export const rulesLeft = (rules: ReadonlyArray<Pick<KnownRule, 'state'>>): number => rules.filter((r) => r.state === 'waiting' || r.state === 'looking').length
/** Runs that are left for this many rules. */
export const ruleRunsLeft = (rules: number): number => Math.ceil(rules / L.rulesPerRun)
