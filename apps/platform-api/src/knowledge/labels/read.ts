/**
 * SRC-15: the confidentiality labels of a file and the rule that holds for it.
 *
 * A file has the label a person gave it, those its source names, those its own bytes carry, and all of what it is attached to:
 * a page of a wiki, or an email. The strictest rule of them holds. A label that nobody decided on has the organisation's rule for
 * such labels (`knowledge_label_settings.default_rule`), which is "not for AI" unless an Admin says otherwise.
 *
 * What a model gets is decided in the database: a transaction that reads for one (`OrgTx.readForModel`) sees no file that its
 * labels keep from it, nor the file's text (the policies `kept_from_model` of migration knowledge_labels).
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_FILE_LABELS_SHOWN, KNOWLEDGE_LABEL_RULES, type KnowledgeFileLabel, type KnowledgeFileLabels, type KnowledgeLabelRule } from '@nexgile/platform-client'
import { nameOrder } from '../../text-search/name-order.ts'

/** `refused_reason` of a file whose label says that nothing of it is kept here, as `rule:line` (files.ts `refusedOf`). */
export const LABEL_RULE = 'label'
export const LABEL_REASON = `${LABEL_RULE}:0`

/** The rule that holds for the label `l`; `l` stands alone in the query's outer part. */
export const RULE_OF = (tx: OrgTx) => tx.fragment`coalesce(l.rule, (select d.default_rule from knowledge_label_settings d where d.org_id = l.org_id), 'search_only')`

/** The labels whose files are not copied, as an array. */
export const NO_COPY_LABELS = (tx: OrgTx) => tx.fragment`(select coalesce(array_agg(l.id), '{}') from knowledge_labels l where l.org_id = ${tx.orgId} and ${RULE_OF(tx)} = 'no_copy')::uuid[]`

export interface LabelRow {
  /** Set for a note that people write in the editor. */
  documentId: string | null
  labels: KnowledgeFileLabel[] | null
  labelSetByName: string | null
  labelSetAt: Date | null
}

/** The columns of a file `f` that `labelsJson` shows. */
export const LABEL_COLUMNS = (tx: OrgTx) => tx.fragment`
  case when f.label_id is not null or f.source_label_ids <> '{}' or f.inner_label_ids <> '{}' or f.attached_to is not null then (
    with recursive up (label_id, source_ids, inner_ids, attached_to, depth) as (
      select f.label_id, f.source_label_ids, f.inner_label_ids, f.attached_to, 0
      union all
      select o.label_id, o.source_label_ids, o.inner_label_ids, o.attached_to, up.depth + 1 from up join knowledge_files o on o.org_id = f.org_id and o.id = up.attached_to and o.status <> 'deleted' where up.depth < 10
    ),
    said (id, place) as (
      select up.label_id, case when up.depth = 0 then 0 else 3 end from up where up.label_id is not null
      union all select s.id, case when up.depth = 0 then 1 else 3 end from up, unnest(up.source_ids) s(id)
      union all select i.id, case when up.depth = 0 then 2 else 3 end from up, unnest(up.inner_ids) i(id)
    )
    select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'origin', l.origin, 'from', (array['person', 'source', 'file', 'attached_to'])[n.place + 1], 'rule', ${RULE_OF(tx)}) order by l.position nulls first, ${nameOrder(tx, tx.fragment`l.name`)}, l.id)
    from (select id, min(place) as place from said group by id) n join knowledge_labels l on l.org_id = f.org_id and l.id = n.id
  ) end as labels,
  (select u.display_name from users u where u.id = f.label_set_by) as "labelSetByName", f.label_set_at as "labelSetAt"`

const strictness = (rule: KnowledgeLabelRule) => KNOWLEDGE_LABEL_RULES.indexOf(rule)

export function labelsJson(r: LabelRow): KnowledgeFileLabels | null {
  if (!r.labels || r.labels.length === 0) return null
  // a note that people write here is no copy of anything: what forbids to copy it keeps it from every model
  const here = r.documentId === null ? r.labels : r.labels.map((l) => (l.rule === 'no_copy' ? { ...l, rule: 'search_only' as const } : l))
  // the order of the organisation stays among labels with the same rule
  const labels = here.toSorted((a, b) => strictness(a.rule) - strictness(b.rule))
  return {
    labels: labels.slice(0, KNOWLEDGE_FILE_LABELS_SHOWN),
    rule: labels[0]!.rule,
    set: r.labelSetAt ? { personName: r.labelSetByName?.slice(0, 200) ?? null, at: r.labelSetAt.toISOString() } : null,
  }
}
