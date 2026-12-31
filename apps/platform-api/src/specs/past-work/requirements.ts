/**
 * PAS-2: which requirement a finished item made, and which criteria have no code behind them. Both come from the code that is named
 * for the requirements of a feature (`requirement_sources`, `requirement_source_code`): no agent is asked, and what is not known is
 * said as that.
 *
 * - An item belongs to the requirement of its feature whose code it changed most; of several with the same, to the one whose words it
 *   shares. Without a file in common there is none.
 * - A criterion has code when lines of code are named for it, or for its requirement as a whole. A rule without criteria is one itself. Lines
 *   that were named for an earlier wording count: something is there, and whether it still fits is said elsewhere (rule-certainty.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { uuidArray } from '../work-items/rules.ts'
import { CODE_OF_RULES, RULES } from '../rule-certainty.ts'

export interface FeatureRequirement {
  /** The rule's row. */
  id: string
  documentId: string
  ref: string | null
  text: string
  /** Files that are named for it and its criteria: the connection, a space and the path; the path alone where no repository is said. */
  files: ReadonlySet<string>
  criteria: ReadonlyArray<{ ref: string | null; text: string; hasCode: boolean }>
}

export interface RuleRead {
  id: string
  documentId: string
  ref: string | null
  text: string
  kind: 'rule' | 'requirement' | 'criterion' | null
  requirementId: string | null
  files: string[]
}

export const fileKey = (connectionId: string | null, path: string) => (connectionId === null ? path : `${connectionId} ${path}`)

/** The requirements of these rules, in their order; a criterion whose requirement is not there stands for itself. Pure. */
export function requirementsFrom(rules: readonly RuleRead[]): FeatureRequirement[] {
  const heads = new Set(rules.filter((r) => r.kind !== 'criterion').map((r) => r.id))
  const below = Map.groupBy(
    rules.filter((r) => r.kind === 'criterion' && r.requirementId !== null && heads.has(r.requirementId)),
    (r) => r.requirementId!,
  )
  return rules
    .filter((r) => r.kind !== 'criterion' || r.requirementId === null || !heads.has(r.requirementId))
    .map((r) => {
      const criteria = below.get(r.id) ?? []
      const whole = r.files.length > 0
      return {
        id: r.id,
        documentId: r.documentId,
        ref: r.ref,
        text: r.text,
        files: new Set([r, ...criteria].flatMap((c) => c.files)),
        criteria: (criteria.length > 0 ? criteria : [r]).map((c) => ({ ref: c.ref, text: c.text, hasCode: whole || c.files.length > 0 })),
      }
    })
}

/** The requirements of these features with the code that is named for them. */
export async function requirementsOf(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, FeatureRequirement[]>> {
  const ids = [...new Set(documentIds)]
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.past_work.requirements')<RuleRead>`
    with ${CODE_OF_RULES(tx, ids)}, files as materialized (
      select s.document_id, s.anchor, array_agg(distinct coalesce(x.repository_id || ' ', '') || x.path) as files from sources s join code x on x.source_id = s.id
      where x.state not in ('wrong', 'gone') group by s.document_id, s.anchor
    )
    select r.id, r.document_id as "documentId", r.ref, r.text, r.kind, r.requirement_id as "requirementId", coalesce(f.files, '{}') as files
    from (${RULES(tx, tx.fragment`f.document_id = any(${uuidArray(ids)}::uuid[])`)}) r left join files f on f.document_id = r.document_id and f.anchor = r.anchor
    order by r.document_id, r.position, r.id`
  return new Map([...Map.groupBy(rows, (r) => r.documentId)].map(([id, rules]) => [id, requirementsFrom(rules)]))
}

const WORDS = /[\p{L}\p{N}]{3,}/gu
const wordsOf = (text: string) => new Set((text.toLowerCase().match(WORDS) ?? []).map((w) => w.replace(/(?:ing|ed|es|s)$/, '')))

/** How many words two texts share, whatever their endings. Pure. */
export function sharedWords(a: string, b: string): number {
  const said = wordsOf(a)
  let n = 0
  for (const w of wordsOf(b)) if (said.has(w)) n++
  return n
}

export interface PastItem {
  title: string
  /** As `FeatureRequirement.files`. */
  files: readonly string[]
}

/** The requirement that an item made or changed; null when no code is named that it changed. Pure. */
export function requirementFor(item: PastItem, requirements: readonly FeatureRequirement[]): FeatureRequirement | null {
  const said = wordsOf(item.title)
  // a place without a repository is the same path in any of them
  const files = new Set(item.files.flatMap((f) => [f, f.slice(f.indexOf(' ') + 1)]))
  let best: { of: FeatureRequirement; files: number; words: number } | null = null
  for (const of of requirements) {
    let same = 0
    for (const f of of.files) if (files.has(f)) same++
    if (same === 0) continue
    let words = 0
    for (const w of wordsOf([of.text, ...of.criteria.map((c) => c.text)].join(' '))) if (said.has(w)) words++
    if (!best || same > best.files || (same === best.files && words > best.words)) best = { of, files: same, words }
  }
  return best?.of ?? null
}

/** What a page says of a requirement. */
export const requirementJson = (r: FeatureRequirement) => ({ id: (r.ref ?? '').slice(0, 80), text: r.text.slice(0, 400), criteria: r.criteria.length, withCode: r.criteria.filter((c) => c.hasCode).length })
