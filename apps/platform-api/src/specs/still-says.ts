/**
 * QAL-2: what else still says a value that a rule has no more. A decision changes "14 days" to "21 days" in one rule, and another
 * rule of the page, one of another feature and the design say 14 as before: each of them is unchanged, so nothing told anybody.
 *
 * It asks only for rules whose words changed after their code was read (`feature_rules.read_text`), and only while no code was read
 * for the new words: once somebody built it and lines are named for them, the question is over. Where it looks: the other rules of
 * the feature, the design of the feature, and the rules of other features that rest on the same lines of the code, or lines beside
 * them. What two numbers have in common is `@nexgile/spec-model/still-says`'s to say; no model is asked, and nothing is written.
 */
import type { OrgTx } from '@nexgile/db'
import { stillSays, valueChanges } from '@nexgile/spec-model/still-says'
import { uuidArray } from './work-items/rules.ts'
import { nameOrder } from '../text-search/name-order.ts'

/** Rules that are looked for, and characters of a design that are read. */
const RULES_MAX = 50
const DESIGN_CHARS = 200_000
/** Lines between two pieces of code that are still about one thing. */
const BESIDE = 10
const PLACES_MAX = 50

export interface PlaceThatSays {
  on: 'rule' | 'design'
  /** Of the rule, or of the design. */
  id: string
  /** The rule's number, or the title of the design; for a rule without a number that of its page. */
  name: string
  documentId: string
  /** The document's name in its address. */
  page: string
}

export interface ValueElsewhere {
  /** The page with the rule that has another value now. */
  documentId: string
  rule: { id: string; name: string }
  /** As both are written: "14 days", "21 days". */
  was: string
  now: string | null
  since: Date
  places: PlaceThatSays[]
}

interface Changed {
  id: string
  documentId: string
  title: string
  page: string
  ref: string | null
  text: string
  readText: string
  since: Date
}

/** The rules of these features that say another value than when their code was read, each with the places that still say the old one. */
export async function valuesElsewhere(tx: OrgTx, projectId: string, documentIds: readonly string[]): Promise<ValueElsewhere[]> {
  if (documentIds.length === 0) return []
  const ofCode = tx.fragment`s.org_id = r.org_id and s.document_id = r.document_id and split_part(s.anchor, '~', 1) = r.ref and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null`
  const rows = await tx.named('specs.still_says.changed')<Changed>`
    with reworded as materialized (
      select r.id, r.org_id, r.document_id, r.ref, r.text, r.read_text, r.text_key, r.updated_at from feature_rules r
      where r.org_id = ${tx.orgId} and r.document_id = any(${uuidArray([...documentIds])}::uuid[]) and r.gone_at is null and r.read_text is not null and r.ref is not null)
    select r.id, r.document_id as "documentId", d.title, d.name as page, r.ref, r.text, r.read_text as "readText", r.updated_at as since
    from reworded r join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null and d.retired_at is null
    where exists (select 1 from requirement_sources s where ${ofCode} and s.wording_key <> r.text_key)
      and not exists (select 1 from requirement_sources s where ${ofCode} and s.wording_key = r.text_key)
    order by r.updated_at desc, r.id limit ${RULES_MAX}`
  const changed = rows.map((r) => ({ ...r, values: valueChanges(r.readText, r.text) })).filter((r) => r.values.length > 0)
  if (changed.length === 0) return []
  const features = [...new Set(changed.map((r) => r.documentId))]
  const here = await tx.named('specs.still_says.here')<{ id: string; documentId: string; ref: string | null; text: string }>`
    select id, document_id as "documentId", ref, text from feature_rules
    where org_id = ${tx.orgId} and document_id = any(${uuidArray(features)}::uuid[]) and gone_at is null order by document_id, position, id`
  const designs = await tx.named('specs.still_says.designs')<{ id: string; of: string; title: string; page: string; text: string }>`
    select id, design_feature_id as of, title, name as page, left(markdown, ${DESIGN_CHARS}) as text from spec_documents
    where org_id = ${tx.orgId} and design_feature_id = any(${uuidArray(features)}::uuid[]) and deleted_at is null and retired_at is null order by created_at, id`
  const beside = await tx.named('specs.still_says.beside')<{ of: string; id: string; documentId: string; title: string; page: string; ref: string | null; text: string }>`
    with own as materialized (
      select r.id, r.document_id, x.repository_id, x.path, x.line_from, x.line_to
      from feature_rules r join requirement_sources s on ${ofCode} join requirement_source_code x on x.org_id = s.org_id and x.source_id = s.id
      where r.org_id = ${tx.orgId} and r.id = any(${uuidArray(changed.map((r) => r.id))}::uuid[]) and x.repository_id is not null
    )
    select * from (
    select distinct o.id as of, r.id, r.document_id as "documentId", d.title, d.name as page, r.ref, r.text
    from own o
    join requirement_source_code x on x.org_id = ${tx.orgId} and x.repository_id = o.repository_id and x.path = o.path and x.line_from <= o.line_to + ${BESIDE} and x.line_to >= o.line_from - ${BESIDE}
    join requirement_sources s on s.org_id = x.org_id and s.id = x.source_id and s.document_id <> o.document_id
    join spec_documents d on d.org_id = s.org_id and d.id = s.document_id and d.project_id = ${projectId} and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null and d.retired_at is null
    join feature_rules r on r.gone_at is null and ${ofCode}
    ) x order by ${nameOrder(tx, tx.fragment`x.title`)}, x."documentId", x.ref limit 500`

  return changed.flatMap((r) => {
    const others: Array<PlaceThatSays & { text: string }> = [
      ...here.filter((o) => o.documentId === r.documentId && o.id !== r.id).map((o) => ({ on: 'rule' as const, id: o.id, name: o.ref ?? r.title, documentId: o.documentId, page: r.page, text: o.text })),
      ...designs.filter((d) => d.of === r.documentId).map((d) => ({ on: 'design' as const, id: d.id, name: d.title, documentId: d.id, page: d.page, text: d.text })),
      ...beside.filter((b) => b.of === r.id).map((b) => ({ on: 'rule' as const, id: b.id, name: b.ref ?? b.title, documentId: b.documentId, page: b.page, text: b.text })),
    ]
    const found = others.map(({ text, ...place }) => ({ place, says: new Set(stillSays(r.readText, r.text, text).map((c) => c.was)) }))
    return r.values.flatMap(({ was, now }) => {
      const places = found.filter((o) => o.says.has(was)).map((o) => o.place).slice(0, PLACES_MAX)
      return places.length === 0 ? [] : [{ documentId: r.documentId, rule: { id: r.id, name: r.ref ?? r.title }, was, now, since: r.since, places }]
    })
  })
}
