/**
 * The links between the things of a project (LNK-1), as SQL: one statement for one step away from many things at once, made of
 * one arm for each table that holds a link. An arm is left out when nothing of the step can have its link, so a step from a
 * work item asks nothing of features. Each arm goes through an index from the things of the step.
 *
 * A row is a link from a thing of the step (`f`) to another one (`t`), with what it means (`m`) and which way it goes (`d`):
 * `up` to where it comes from (a source, a theme, the feature of a spec), `down` to the code and the tests, `out` and `in`
 * for a link that is neither. A step goes on only from things that were reached the same way (`way`), so a chain never
 * turns back and across the project.
 *
 * Whether a link counts is said here as the page of its own says it: accepted rule links by `ACCEPTED_LINKS`, a source that
 * is active, a pull request that is still linked. What the person may not open is not decided here (reader.ts).
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { ConnectionMeaning, ConnectionPart } from '@nexgile/platform-client'
import { RULE_FIT } from '@nexgile/spec-model/rule-reasons-prompt'
import { ACCEPTED_LINKS, FITS } from '../../testing/rule-rows.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { documentRepositorySql, linkFilePathSql, linkFileRepositorySql } from '../design-docs/link-repository.ts'
import { NAMED_FOR_EARLIER, WORDS_OF, WORDS_OF_RULES } from '../rule-certainty.ts'
import { idOf, kindOf, numbersOf, placeOf } from './refs.ts'

/** How a thing was reached: `start` is the one asked about, and nothing goes on from a `leaf`. */
export type Way = 'start' | 'up' | 'down' | 'leaf'
export type Direction = 'up' | 'down' | 'out' | 'in'

export interface LinkRow {
  f: string
  /** `closed:<something>` for a thing that is there and that this transaction does not see. */
  t: string
  m: ConnectionMeaning
  d: Direction
  /** The words it rests on. */
  q: string | null
  /** The place of the document that it is about, where `f` is more than the place. */
  p: string | null
  x: Record<string, unknown> | null
}

/** The source whose words a row has from a knowledge file, asked from the requirement and from the file. */
export const passageOf = (r: Pick<LinkRow, 'q' | 'x'>): string | null => {
  if (r.x?.fit !== undefined) return null
  const id = r.q === null ? null : r.x?.kind === 'knowledge' ? r.x.id : r.x?.passage
  return typeof id === 'string' ? id : null
}

/** What the arms need to know of the project and of the thing asked about. */
export interface StepContext {
  projectId: string
  projectKey: string
  /** Where the documents of the thing asked about are in the repository: a link may name the path only. */
  paths: ReadonlyArray<{ ref: string; documentId: string; path: string }>
  /** SOU-5: also the tickets and change requests that fit a rule so well that they are its reason, where no person said anything of them. */
  reasons: boolean
}

/** Rows of one arm: a project has fewer, and an answer that has more says so by its counts only. */
const ARM_ROWS = 10_000

/** What stands for a document: the spec for its texts, the file for a note, else the page itself. `d` is a row of `spec_documents`. */
export const documentRefSql = (tx: OrgTx, d: SqlFragment): SqlFragment => tx.fragment`
  case when ${d}.kind in ('requirements', 'bugfix', 'tasks') then 'spec:' || ${d}.spec_id
       when ${d}.kind in ('design', 'system_design', 'contract') then 'design:' || ${d}.id
       when ${d}.kind = 'feature' then 'feature:' || ${d}.id
       when ${d}.kind = 'knowledge' then coalesce((select 'knowledge:' || k.id from knowledge_files k where k.org_id = ${d}.org_id and k.document_id = ${d}.id), 'closed:' || ${d}.id)
       else 'page:' || ${d}.id end`

const isDesign = (tx: OrgTx, d: SqlFragment) => tx.fragment`${d}.kind in ('design', 'system_design', 'contract')`
/** A document that is there, of a spec that is there. */
const isLive = (tx: OrgTx, d: SqlFragment) => tx.fragment`
  ${d}.deleted_at is null and (${d}.spec_id is null or exists (select 1 from specs ds where ds.org_id = ${d}.org_id and ds.id = ${d}.spec_id and ds.deleted_at is null))`

interface Arm {
  part: ConnectionPart
  /** The kinds of the step that can have this link, and the ways it goes on from. `place` is a requirement or a criterion. */
  from: readonly string[]
  ways: readonly Way[]
  sql: SqlFragment
}

const ANY: readonly Way[] = ['start', 'up', 'down']
const UP: readonly Way[] = ['start', 'up']
const DOWN: readonly Way[] = ['start', 'down']
const START: readonly Way[] = ['start']
const DOCUMENTS = ['spec', 'feature', 'design', 'page'] as const

function armsOf(tx: OrgTx, c: StepContext): Arm[] {
  const org = tx.orgId
  const [d, t, o] = [tx.fragment`d`, tx.fragment`t`, tx.fragment`o`]
  const ref = (alias: SqlFragment) => documentRefSql(tx, alias)
  const spec = tx.fragment`s.org_id = ${org} and s.deleted_at is null and s.project_id = ${c.projectId}`
  const inProject = tx.fragment`d.org_id = ${org} and d.project_id = ${c.projectId} and ${isLive(tx, d)}`
  const none = tx.fragment`null::text, null::text, null::jsonb`
  /** Whether the number `id` is of the place `pl`, and the place that an answer about more than one names. */
  const isOf = (id: SqlFragment) => tx.fragment`(${id} = pl.id or (pl.children is not null and starts_with(${id}, pl.children)))`
  const placeIfOther = (id: SqlFragment) => tx.fragment`nullif(${id}, pl.id)`

  // In what follows a number ends where no letter of A to Z, digit or hyphen goes on. Not `[:alnum:]`: Chinese, Japanese and Korean write on without
  // a space, 根据REQ-ORD-001处理, and which signs are letters depends on the language that the database was set up with.
  /** Whether the work item `i` names the rule with this number, as a word of its own. */
  const namesRule = (number: SqlFragment) => tx.fragment`concat_ws(' ', i.title, i.purpose, i.acceptance::text) ~* ('(^|[^A-Za-z0-9-])' || replace(${number}, '.', '\\.') || '($|[^A-Za-z0-9-])')`

  /**
   * Whether a number that an item without a spec names is that of this feature's rule: the feature is in the item's Context, or none there has a
   * rule with the number.
   */
  const isNumberOf = (item: SqlFragment, feature: SqlFragment, number: SqlFragment) => tx.fragment`(
    exists (select 1 from work_item_context_links cl where cl.org_id = ${org} and cl.item_id = ${item} and cl.document_id = ${feature})
    or not exists (
      select 1 from work_item_context_links cl join feature_rules cr on cr.org_id = ${org} and cr.document_id = cl.document_id and cr.gone_at is null and upper(cr.ref) = ${number}
      where cl.org_id = ${org} and cl.item_id = ${item}))`

  /** Whether a text names a rule by its number, alone or between two others: "REQ-DUE-001 to REQ-DUE-009". */
  const namesNumber = (text: SqlFragment, number: SqlFragment) => tx.fragment`(
    ${text} ~ ('(^|[^A-Za-z0-9-])' || replace(${number}, '.', '\\.') || '($|[^A-Za-z0-9-])')
    or (${number} ~ '[0-9]{1,6}$' and exists (
      select 1 from regexp_matches(${text}, '(?:^|[^A-Za-z0-9-])' || replace(regexp_replace(${number}, '[0-9]+$', ''), '.', '\\.') || '([0-9]{1,6})[[:space:]]*(?:to|through|until|bis|[-–—…]|\\.\\.\\.?)[[:space:]]*(?:' || replace(regexp_replace(${number}, '[0-9]+$', ''), '.', '\\.') || ')([0-9]{1,6})', 'g') as m
      where substring(${number} from '[0-9]{1,6}$')::int between m[1]::int and m[2]::int)))`

  /** Whether a text names a criterion of the requirement `pl`, or the requirement of the criterion `pl`: what is said of one is said of the other too. */
  const namesAround = (text: SqlFragment) => tx.fragment`(
    ${text} ~* ('(^|[^A-Za-z0-9-])' || replace(pl.children, '.', '\\.') || '[0-9]') or ${text} ~* ('(^|[^A-Za-z0-9-])' || replace(pl.parent, '.', '\\.') || '($|[^A-Za-z0-9.-])'))`

  /**
   * A file that was deleted and can be brought back for 30 days: its row is there, and nobody may open it. It is no thing of its own any
   * more, as after those days, so nobody reads that they may not open it. One that is not for this person stays hidden.
   */
  const isDeleted = (file: SqlFragment) => tx.fragment`exists (select 1 from knowledge_files gf where gf.org_id = ${org} and gf.id = ${file} and gf.status = 'deleted')`

  /** The sources that count at the documents and the places of the step. */
  const sources = tx.fragment`(
    select o.r, o.w, r.* from own o join requirement_sources r on r.org_id = ${org} and r.document_id = o.id where o.whole and r.removed_at is null and r.activated_at is not null
    union all
    select pl.r, pl.w, r.* from pl join requirement_sources r on r.org_id = ${org} and r.document_id = pl.doc
      where (r.anchor = pl.a or r.anchor = pl.parent or (pl.children is not null and starts_with(r.anchor, pl.children))) and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null)`
  const sourcePlace = tx.fragment`case when r.anchor_gone_at is null and not exists (select 1 from pl where pl.r = r.r and pl.a = r.anchor) then r.anchor end`

  /** A link between a document of the step `o` and another one `t`: what it means, and which way it goes from `o`. */
  const between = (side: 'out' | 'in') => tx.fragment`
    case when t.id is null then 'refers_to' when ${isDesign(tx, o)} <> ${isDesign(tx, t)} and (case when ${isDesign(tx, o)} then t.kind else o.kind end) in ('requirements', 'bugfix', 'tasks', 'feature') then 'designed_in' else 'refers_to' end as m,
    case when t.id is null then ${side} when ${isDesign(tx, o)} <> ${isDesign(tx, t)} and (case when ${isDesign(tx, o)} then t.kind else o.kind end) in ('requirements', 'bugfix', 'tasks', 'feature') then (case when ${isDesign(tx, o)} then 'up' else 'down' end) else ${side} end as d`
  /** What of the links between documents a step takes: all of the thing asked about, and of a place or of a thing on the way only those of its way. */
  const taken = tx.fragment`((z.w = 'start' and (z.whole or z.d = 'down')) or z.d = z.w)`

  return [
    // ── documents ───────────────────────────────────────────────────────────
    { part: 'documents', from: ['feature'], ways: DOWN, sql: tx.fragment`
      select n.r, 'spec:' || s.id, 'changed_by', 'down', ${none}
      from n join spec_feature_links l on l.org_id = ${org} and l.document_id = n.id join specs s on ${spec} and s.id = l.spec_id
      where n.k = 'feature' and n.w in ('start', 'down')` },
    { part: 'documents', from: ['spec'], ways: UP, sql: tx.fragment`
      select n.r, 'feature:' || d.id, 'changed_by', 'up', ${none}
      from n join spec_feature_links l on l.org_id = ${org} and l.spec_id = n.id join spec_documents d on ${inProject} and d.id = l.document_id
      where n.k = 'spec' and n.w in ('start', 'up')` },
    // a rule of a feature and the criteria that change it
    { part: 'documents', from: ['place'], ways: DOWN, sql: tx.fragment`
      select pl.r, 'place:' || d.id || '/' || rc.criterion_id, 'changed_by', 'down', null::text, ${placeIfOther(tx.fragment`f.ref`)}, null::jsonb
      from pl join feature_rules f on f.org_id = ${org} and f.document_id = pl.doc and ${isOf(tx.fragment`f.ref`)} and f.gone_at is null
        join spec_rule_changes rc on rc.org_id = f.org_id and rc.rule_id = f.id and rc.status = 'active' and rc.criterion_gone_at is null
        join spec_documents d on ${inProject} and d.spec_id = rc.spec_id and d.kind in ('requirements', 'bugfix')
      where pl.w in ('start', 'down')` },
    { part: 'documents', from: ['place'], ways: UP, sql: tx.fragment`
      select pl.r, case when f.ref is null then 'feature:' || d.id else 'place:' || d.id || '/' || f.ref end, 'changed_by', 'up', null::text, coalesce(case when f.ref is null then left(f.text, 200) end, ${placeIfOther(tx.fragment`rc.criterion_id`)}), null::jsonb
      from pl join spec_rule_changes rc on rc.org_id = ${org} and rc.spec_id = pl.spec and ${isOf(tx.fragment`rc.criterion_id`)} and rc.status = 'active' and rc.criterion_gone_at is null
        join feature_rules f on f.org_id = rc.org_id and f.id = rc.rule_id and f.gone_at is null join spec_documents d on ${inProject} and d.id = f.document_id
      where pl.w in ('start', 'up')` },
    // a spec, or a place of it, and its design
    { part: 'documents', from: ['spec', 'place'], ways: DOWN, sql: tx.fragment`
      select z.r, 'design:' || d.id, 'designed_in', 'down', ${none}
      from (select n.r, n.w, n.id as spec from n where n.k = 'spec' union all select pl.r, pl.w, pl.spec from pl) z join spec_documents d on ${inProject} and d.spec_id = z.spec and d.kind in ('design', 'contract')
      where z.w in ('start', 'down')` },
    { part: 'documents', from: ['design'], ways: UP, sql: tx.fragment`
      select n.r, 'spec:' || d.spec_id, 'designed_in', 'up', ${none}
      from n join spec_documents d on ${inProject} and d.id = n.id and d.spec_id is not null
      where n.k = 'design' and n.w in ('start', 'up')` },
    // the design of a feature, for a rule of it when the design names its number
    { part: 'documents', from: ['feature'], ways: DOWN, sql: tx.fragment`
      select n.r, 'design:' || d.id, 'designed_in', 'down', ${none}
      from n join spec_documents d on ${inProject} and d.design_feature_id = n.id and d.retired_at is null
      where n.k = 'feature' and n.w in ('start', 'down')` },
    { part: 'documents', from: ['place'], ways: DOWN, sql: tx.fragment`
      select pl.r, 'design:' || d.id, 'designed_in', 'down', ${none}
      from pl join spec_documents d on ${inProject} and d.design_feature_id = pl.doc and d.retired_at is null
      where pl.w in ('start', 'down') and (${namesNumber(tx.fragment`d.markdown`, tx.fragment`pl.id`)} or ${namesAround(tx.fragment`d.markdown`)})` },
    { part: 'documents', from: ['design'], ways: UP, sql: tx.fragment`
      select n.r, 'feature:' || f.id, 'designed_in', 'up', ${none}
      from n join spec_documents d on ${inProject} and d.id = n.id join spec_documents f on f.org_id = ${org} and f.id = d.design_feature_id and f.project_id = ${c.projectId} and f.deleted_at is null
      where n.k = 'design' and n.w in ('start', 'up')` },
    // the links in the texts, from here and to here
    { part: 'documents', from: [...DOCUMENTS, 'place'], ways: ANY, sql: tx.fragment`
      select z.r, z.t, z.m, z.d, ${none} from (
        select o.r, o.w, o.whole, case when t.id is null then 'closed:' || l.id else ${ref(t)} end as t, ${between('out')}
        from own o join spec_document_links l on l.org_id = ${org} and l.document_id = o.id and l.kind = 'document' and l.target_document_id is not null
          left join spec_documents t on t.org_id = l.org_id and t.id = l.target_document_id and (t.project_id = ${c.projectId} or t.kind = 'knowledge')
        where t.id is null or (${isLive(tx, t)} and t.id <> o.id and (o.spec_id is null or t.spec_id is distinct from o.spec_id))
      ) z where ${taken}` },
    { part: 'documents', from: [...DOCUMENTS, 'place'], ways: ANY, sql: tx.fragment`
      select z.r, z.t, z.m, z.d, null::text, null::text, jsonb_build_object('from', true) from (
        select o.r, o.w, o.whole, ${ref(t)} as t, ${between('in')}
        from own o join spec_document_links l on l.org_id = ${org} and l.target_document_id = o.id and l.document_id <> o.id
          join spec_documents t on t.org_id = l.org_id and t.id = l.document_id and t.project_id = ${c.projectId} and ${isLive(tx, t)}
        where o.spec_id is null or t.spec_id is distinct from o.spec_id
      ) z where ${taken}` },
    ...(c.paths.length === 0 ? [] : [{ part: 'documents' as const, from: DOCUMENTS, ways: START, sql: tx.fragment`
      select z.r, z.t, z.m, z.d, null::text, null::text, jsonb_build_object('from', true) from (
        select o.r, ${ref(t)} as t, ${between('in')}
        from jsonb_to_recordset((${{ v: c.paths.map((p) => ({ r: p.ref, id: p.documentId, path: p.path })) }}::jsonb) -> 'v') as h(r text, id uuid, path text)
          join own o on o.id = h.id and o.whole
          join spec_document_links l on l.org_id = ${org} and l.project_id = ${c.projectId} and l.target_path = h.path and l.target_document_id is null and l.kind <> 'external' and l.document_id <> h.id
          join spec_documents t on t.org_id = l.org_id and t.id = l.document_id and ${isLive(tx, t)}
        where (l.link_repository is null or l.link_repository_id = (select ${documentRepositorySql(tx)} from spec_documents d where d.org_id = ${org} and d.id = h.id)) and (o.spec_id is null or t.spec_id is distinct from o.spec_id)
      ) z` }]),
    // a feature has no file, so a document links to the address of its page (feature-page.ts says whether it does)
    { part: 'documents', from: ['feature'], ways: ANY, sql: tx.fragment`
      select z.r, z.t, z.m, z.d, null::text, null::text, jsonb_build_object('page', z.href, 'name', z.name, 'from', true) from (
        select o.r, o.w, o.whole, ${ref(t)} as t, ${between('in')}, l.href, f.name
        from own o join spec_documents f on f.org_id = ${org} and f.id = o.id join spec_document_links l on ${externalFeatureLinks(tx, c)} and l.document_id <> o.id and position('/features/' || f.name in l.href) > 0
          join spec_documents t on t.org_id = l.org_id and t.id = l.document_id and ${isLive(tx, t)}
        where o.kind = 'feature'
      ) z where ${taken}` },
    { part: 'documents', from: DOCUMENTS, ways: ANY, sql: tx.fragment`
      select z.r, z.t, z.m, z.d, null::text, null::text, jsonb_build_object('page', z.href, 'name', z.name) from (
        select o.r, o.w, o.whole, ${ref(t)} as t, ${between('out')}, l.href, t.name
        from own o join spec_document_links l on ${externalFeatureLinks(tx, c)} and l.document_id = o.id
          join spec_documents t on t.org_id = l.org_id and t.project_id = l.project_id and t.kind = 'feature' and t.deleted_at is null and t.id <> o.id and position('/features/' || t.name in l.href) > 0
        where o.whole
      ) z where ${taken}` },
    // the other addresses of a text; reader.ts leaves out those that name a thing of the project. One of a phase or of an open point, which
    // are no things here, has its name
    { part: 'documents', from: DOCUMENTS, ways: START, sql: tx.fragment`
      select o.r, 'source:' || l.id, 'refers_to', 'out', null::text, null::text, jsonb_build_object('link', true, 'id', l.id, 'kind', 'web', 'url', l.href, 'label', coalesce(
        (select h.name from spec_project_phases h where h.org_id = ${org} and h.project_id = l.project_id and l.href like '%/items/roadmap#phase-' || h.id),
        (select 'OP-' || op.number || ' ' || op.title from open_points op where op.org_id = ${org} and op.project_id = l.project_id and l.href like ${`%/specs/${likeEscape(c.projectKey)}/open-points/OP-`} || op.number)))
      from own o join spec_document_links l on l.org_id = ${org} and l.document_id = o.id and l.kind = 'external' and l.href ~* '^https?://'
      where o.whole and o.w = 'start'` },
    // contradictions: an open point that nobody decided, and two specs that want something else of one rule
    { part: 'documents', from: [...DOCUMENTS, 'knowledge'], ways: START, sql: tx.fragment`
      select z.r, case when b.file_id is not null then 'knowledge:' || b.file_id else ${ref(d)} end, 'contradicts', 'out', b.quote, null::text, jsonb_build_object('point', op.number, 'title', op.title)
      from (select o.r, a.id, a.point_id from own o join open_point_sides a on a.org_id = ${org} and a.document_id = o.id where o.whole and o.w = 'start'
            union all select n.r, a.id, a.point_id from n join open_point_sides a on a.org_id = ${org} and a.file_id = n.id where n.k = 'knowledge' and n.w = 'start') z
        join open_points op on op.org_id = ${org} and op.id = z.point_id and op.project_id = ${c.projectId} and op.kind = 'contradiction' and op.state = 'open'
        join open_point_sides b on b.org_id = op.org_id and b.point_id = op.id and b.id <> z.id
        left join spec_documents d on ${inProject} and d.id = b.document_id
      where b.file_id is not null or d.id is not null` },
    { part: 'documents', from: ['spec'], ways: START, sql: tx.fragment`
      select n.r, case when s.project_id = ${c.projectId} then 'spec:' || s.id else 'closed:' || s.id end, 'contradicts', 'out', ${none}
      from n join spec_overlaps v on v.org_id = ${org} and (v.spec_a = n.id or v.spec_b = n.id) and v.level = 'conflict' and v.agreed_at is null
        join specs s on s.org_id = v.org_id and s.id = (case when v.spec_a = n.id then v.spec_b else v.spec_a end) and s.deleted_at is null
      where n.k = 'spec' and n.w = 'start'` },

    // ── sources ─────────────────────────────────────────────────────────────
    { part: 'sources', from: [...DOCUMENTS, 'place'], ways: UP, sql: tx.fragment`
      select r.r, case when r.kind = 'knowledge' and r.file_id is not null and not (r.label is not null and ${isDeleted(tx.fragment`r.file_id`)}) then 'knowledge:' || r.file_id when wi.id is not null then 'work_item:' || wi.id else 'source:' || r.id end,
        case when r.kind in ('open_point', 'conclusion') then 'refers_to' else 'decided_in' end, 'up', r.quote, ${sourcePlace},
        jsonb_build_object('id', r.id, 'kind', r.kind, 'fileId', r.file_id, 'missingFileId', r.missing_file_id, 'refId', r.ref_id, 'passageRemoved', r.passage_removed_at is not null, 'label', r.label, 'url', r.url,
          'heading', r.heading_path[cardinality(r.heading_path)], 'documentId', r.document_id, 'saidBy', (select u.display_name from users u where u.id = r.said_by), 'saidAt', r.said_at,
          'point', (select op.title from open_points op where r.kind = 'open_point' and op.org_id = ${org} and op.project_id = ${c.projectId} and op.id = r.ref_id),
          'repositoryId', (select cr.git_repository_id from spec_project_repositories cr where r.kind = 'change' and cr.org_id = ${org} and cr.id = r.ref_id))
      from ${sources} r left join work_items wi on r.kind = 'work_item' and wi.org_id = ${org} and wi.id = r.ref_id and wi.project_id = ${c.projectId}
      where r.w in ('start', 'up') and r.kind <> 'code'` },
    // SOU-5: what was compared with the rules of a feature. One that a person kept is a source of the rule already
    ...(!c.reasons ? [] : [{ part: 'sources' as const, from: ['place'], ways: UP, sql: tx.fragment`
      select pl.r, case when w.file_id is null then 'source:' || p.id else 'knowledge:' || w.file_id end, 'asked_by', 'up', p.quote, ${placeIfOther(tx.fragment`f.ref`)},
        jsonb_build_object('id', p.id, 'fit', p.fit, 'kind', case w.kind when 'request' then 'knowledge' else w.kind end, 'fileId', w.file_id, 'label', case when w.file_id is null then btrim(w.name || ' ' || w.title) end, 'url', w.url,
          'refId', w.repository_id, 'repositoryId', (select cr.git_repository_id from spec_project_repositories cr where cr.org_id = ${org} and cr.id = w.repository_id))
      from pl join feature_rules f on f.org_id = ${org} and f.document_id = pl.doc and ${isOf(tx.fragment`f.ref`)} and f.gone_at is null
        join rule_reason_pairs p on p.org_id = f.org_id and p.rule_id = f.id and p.decision is null and p.fit >= ${RULE_FIT.reason}
        join rule_wishes w on w.org_id = p.org_id and w.id = p.wish_id and w.gone_at is null and w.outcome = 'done'
      where pl.w in ('start', 'up') and (w.file_id is null or not ${isDeleted(tx.fragment`w.file_id`)})` }]),
    { part: 'sources', from: ['knowledge', 'work_item'], ways: START, sql: tx.fragment`
      select z.r, case when z.gone or z.anchor like '#%' then ${ref(d)} else 'place:' || d.id || '/' || z.anchor end, 'decided_in', 'down', z.quote, case when not z.gone and z.anchor like '#%' then z.anchor end, jsonb_strip_nulls(jsonb_build_object('passage', z.passage))
      from (select n.r, r.document_id, r.anchor, r.anchor_gone_at is not null as gone, r.quote, r.id as passage from n join requirement_sources r on r.org_id = ${org} and r.file_id = n.id where n.k = 'knowledge' and n.w = 'start' and r.removed_at is null and r.activated_at is not null
            union all select n.r, r.document_id, r.anchor, r.anchor_gone_at is not null, r.quote, null from n join requirement_sources r on r.org_id = ${org} and r.ref_id = n.id and r.kind = 'work_item' where n.k = 'work_item' and n.w = 'start' and r.removed_at is null and r.activated_at is not null) z
        join spec_documents d on ${inProject} and d.id = z.document_id` },
    { part: 'sources', from: ['knowledge'], ways: START, sql: tx.fragment`
      select n.r, coalesce('work_item:' || i.id, ${ref(d)}), 'refers_to', 'in', ${none}
      from n join knowledge_links l on l.org_id = ${org} and l.file_id = n.id
        left join work_items i on l.target_type = 'work_item' and i.org_id = l.org_id and i.id = l.target_id and i.project_id = ${c.projectId}
        left join spec_documents d on l.target_type = 'document' and ${inProject} and d.id = l.target_id
      where n.k = 'knowledge' and n.w = 'start' and (i.id is not null or d.id is not null)` },
    { part: 'sources', from: [...DOCUMENTS, 'work_item'], ways: START, sql: tx.fragment`
      select z.r, 'knowledge:' || l.file_id, 'refers_to', 'out', ${none}
      from (select n.r, 'work_item' as type, n.id from n where n.k = 'work_item' and n.w = 'start' union all select o.r, 'document', o.id from own o where o.whole and o.w = 'start') z
        join knowledge_links l on l.org_id = ${org} and l.target_type = z.type and l.target_id = z.id` },
    { part: 'sources', from: DOCUMENTS, ways: START, sql: tx.fragment`
      select o.r, 'knowledge:' || m.target_ref, 'refers_to', 'out', ${none}
      from own o join spec_document_mentions m on m.org_id = ${org} and m.document_id = o.id and m.target_kind = 'knowledge' where o.whole and o.w = 'start'` },
    { part: 'sources', from: ['knowledge'], ways: START, sql: tx.fragment`
      select n.r, ${ref(d)}, 'refers_to', 'in', ${none}
      from n join spec_document_mentions m on m.org_id = ${org} and m.project_id = ${c.projectId} and m.target_kind = 'knowledge' and m.target_ref = n.id::text join spec_documents d on ${inProject} and d.id = m.document_id
      where n.k = 'knowledge' and n.w = 'start'` },

    // ── feedback ────────────────────────────────────────────────────────────
    { part: 'feedback', from: ['feature', 'place'], ways: ANY, sql: tx.fragment`
      select z.r, 'theme:' || h.id, 'asked_by', 'up', ${none}
      from (select n.r, n.id from n where n.k = 'feature' union all select pl.r, pl.doc from pl where pl.w = 'start') z join feedback_themes h on h.org_id = ${org} and h.feature_id = z.id and h.project_id = ${c.projectId}` },
    { part: 'feedback', from: [...DOCUMENTS, 'place'], ways: START, sql: tx.fragment`
      select o.r, coalesce('theme:' || h.id, 'feedback:' || i.id), 'asked_by', 'up', null::text, null::text, jsonb_build_object('mention', true)
      from own o join spec_document_mentions m on m.org_id = ${org} and m.document_id = o.id and m.target_kind in ('theme', 'feedback')
        left join feedback_themes h on m.target_kind = 'theme' and h.org_id = m.org_id and h.project_id = m.project_id and h.number = substring(m.target_ref from '^THM-([0-9]{1,9})$')::int
        left join feedback_items i on m.target_kind = 'feedback' and i.org_id = m.org_id and i.project_id = m.project_id and i.number = substring(m.target_ref from '^FB-([0-9]{1,9})$')::int
      where o.w = 'start' and (h.id is not null or i.id is not null)` },
    { part: 'feedback', from: ['spec', 'place', 'work_item'], ways: ANY, sql: tx.fragment`
      select z.r, l.from_kind || ':' || l.from_id, 'asked_by', 'up', ${none}
      from (select n.r, n.k, n.id from n where n.k in ('spec', 'work_item') union all select pl.r, 'spec', pl.spec from pl where pl.w = 'start') z
        join lateral (select case f.from_kind when 'item' then 'feedback' else 'theme' end as from_kind, f.from_id from feedback_links f where f.org_id = ${org} and f.to_kind = z.k and f.to_id = z.id) l on true` },
    { part: 'feedback', from: ['work_item'], ways: ANY, sql: tx.fragment`
      select n.r, coalesce('theme:' || l.theme_id, 'feedback:' || l.feedback_item_id), 'asked_by', 'up', null::text, null::text, jsonb_build_object('context', true)
      from n join work_item_context_links l on l.org_id = ${org} and l.item_id = n.id and l.document_id is null where n.k = 'work_item'` },
    { part: 'feedback', from: ['theme'], ways: START, sql: tx.fragment`
      select n.r, 'feature:' || d.id, 'asked_by', 'down', ${none}
      from n join feedback_themes h on h.org_id = ${org} and h.id = n.id join spec_documents d on ${inProject} and d.id = h.feature_id where n.k = 'theme' and n.w = 'start'` },
    { part: 'feedback', from: ['theme'], ways: START, sql: tx.fragment`
      select n.r, coalesce('spec:' || s.id, 'work_item:' || i.id), 'asked_by', 'down', ${none}
      from n join feedback_links l on l.org_id = ${org} and l.from_kind = 'theme' and l.from_id = n.id
        left join specs s on l.to_kind = 'spec' and ${spec} and s.id = l.to_id left join work_items i on l.to_kind = 'work_item' and i.org_id = l.org_id and i.id = l.to_id and i.project_id = ${c.projectId}
      where n.k = 'theme' and n.w = 'start' and (s.id is not null or i.id is not null)` },
    { part: 'feedback', from: ['theme'], ways: START, sql: tx.fragment`
      select n.r, 'work_item:' || l.item_id, 'asked_by', 'down', ${none}
      from n join work_item_context_links l on l.org_id = ${org} and l.theme_id = n.id where n.k = 'theme' and n.w = 'start'` },
    { part: 'feedback', from: ['theme'], ways: START, sql: tx.fragment`
      select n.r, ${ref(d)}, 'asked_by', 'down', ${none}
      from n join feedback_themes h on h.org_id = ${org} and h.id = n.id join spec_document_mentions m on m.org_id = h.org_id and m.project_id = h.project_id and m.target_kind = 'theme' and m.target_ref = 'THM-' || h.number
        join spec_documents d on ${inProject} and d.id = m.document_id where n.k = 'theme' and n.w = 'start'` },
    { part: 'feedback', from: ['theme'], ways: START, sql: tx.fragment`
      select n.r, 'feedback:' || i.id, 'asked_by', 'up', ${none}
      from n join feedback_items i on i.org_id = ${org} and i.theme_id = n.id and i.project_id = ${c.projectId} where n.k = 'theme' and n.w = 'start'` },

    // ── work ────────────────────────────────────────────────────────────────
    { part: 'work', from: ['spec'], ways: DOWN, sql: tx.fragment`
      select n.r, 'work_item:' || i.id, 'built_by', 'down', ${none}
      from n join work_items i on i.org_id = ${org} and i.spec_id = n.id and i.project_id = ${c.projectId} where n.k = 'spec' and n.w in ('start', 'down')` },
    { part: 'work', from: ['design'], ways: START, sql: tx.fragment`
      select n.r, 'work_item:' || i.id, 'built_by', 'down', ${none}
      from n join spec_documents d on ${inProject} and d.id = n.id join work_items i on i.org_id = ${org} and i.spec_id = d.spec_id and i.project_id = ${c.projectId} where n.k = 'design' and n.w = 'start'` },
    { part: 'work', from: ['place'], ways: DOWN, sql: tx.fragment`
      select pl.r, 'work_item:' || i.id, 'built_by', 'down', null::text, ${placeIfOther(tx.fragment`u.id`)}, null::jsonb
      from pl join work_items i on i.org_id = ${org} and i.spec_id = pl.spec and i.project_id = ${c.projectId} cross join lateral (select substring(q from '[^:]*$') as id from unnest(i.requirement_ids) q) u
      where pl.w in ('start', 'down') and (${isOf(tx.fragment`u.id`)} or u.id = pl.parent)` },
    { part: 'work', from: ['work_item'], ways: UP, sql: tx.fragment`
      select n.r, 'spec:' || s.id, 'built_by', 'up', null::text, null::text, jsonb_build_object('leaf', cardinality(i.requirement_ids) > 0)
      from n join work_items i on i.org_id = ${org} and i.id = n.id join specs s on ${spec} and s.id = i.spec_id where n.k = 'work_item' and n.w in ('start', 'up')` },
    { part: 'work', from: ['work_item'], ways: UP, sql: tx.fragment`
      select n.r, 'place:' || d.id || '/' || u.id, 'built_by', 'up', ${none}
      from n join work_items i on i.org_id = ${org} and i.id = n.id cross join lateral (select substring(q from '[^:]*$') as id from unnest(i.requirement_ids) q) u
        join spec_documents d on ${inProject} and d.spec_id = i.spec_id and d.kind in ('requirements', 'bugfix') where n.k = 'work_item' and n.w in ('start', 'up')` },
    // an item that rests on a feature is the work on those of its rules that it names by their number; what it leaves out is none of it
    { part: 'work', from: ['place'], ways: DOWN, sql: tx.fragment`
      select pl.r, 'work_item:' || i.id, 'built_by', 'down', ${none}
      from pl join spec_documents f on f.org_id = ${org} and f.id = pl.doc and f.kind = 'feature' join work_item_context_links l on l.org_id = ${org} and l.document_id = pl.doc
        join work_items i on i.org_id = ${org} and i.id = l.item_id and i.project_id = ${c.projectId}
      where pl.w in ('start', 'down') and pl.id !~ '^#' and (${namesRule(tx.fragment`pl.id`)} or ${namesAround(tx.fragment`concat_ws(' ', i.title, i.purpose, i.acceptance::text)`)})` },
    { part: 'work', from: ['work_item'], ways: UP, sql: tx.fragment`
      select n.r, 'place:' || d.id || '/' || f.ref, 'built_by', 'up', ${none}
      from n join work_items i on i.org_id = ${org} and i.id = n.id join work_item_context_links l on l.org_id = ${org} and l.item_id = i.id
        join spec_documents d on ${inProject} and d.id = l.document_id and d.kind = 'feature' join feature_rules f on f.org_id = ${org} and f.document_id = d.id and f.gone_at is null
      where n.k = 'work_item' and n.w in ('start', 'up') and f.ref is not null and ${namesRule(tx.fragment`f.ref`)}` },
    // an item without a spec names the rules it is for by their numbers (QAL-2)
    { part: 'work', from: ['place'], ways: DOWN, sql: tx.fragment`
      select pl.r, 'work_item:' || u.id, 'built_by', 'down', null::text, case when u.ref <> upper(pl.id) then u.ref end, null::jsonb
      from pl join (select i.id, upper(substring(q from '[^:]*$')) as ref from work_items i cross join lateral unnest(i.requirement_ids) q where i.org_id = ${org} and i.project_id = ${c.projectId} and i.spec_id is null) u
          on u.ref = upper(pl.id) or u.ref = pl.parent or (pl.children is not null and starts_with(u.ref, pl.children))
        join spec_documents f on f.org_id = ${org} and f.id = pl.doc and f.kind = 'feature'
      where pl.w in ('start', 'down') and pl.id !~ '^#' and ${isNumberOf(tx.fragment`u.id`, tx.fragment`f.id`, tx.fragment`u.ref`)}` },
    { part: 'work', from: ['work_item'], ways: UP, sql: tx.fragment`
      select n.r, 'place:' || d.id || '/' || f.ref, 'built_by', 'up', ${none}
      from n join work_items i on i.org_id = ${org} and i.id = n.id and i.spec_id is null cross join lateral (select upper(substring(q from '[^:]*$')) as id from unnest(i.requirement_ids) q) u
        join feature_rules f on f.org_id = ${org} and f.project_id = ${c.projectId} and upper(f.ref) = u.id and f.gone_at is null
        join spec_documents d on ${inProject} and d.id = f.document_id and d.kind = 'feature'
      where n.k = 'work_item' and n.w in ('start', 'up') and ${isNumberOf(tx.fragment`i.id`, tx.fragment`d.id`, tx.fragment`u.id`)}` },
    // a page that was put on an item for whoever does it
    { part: 'work', from: ['work_item'], ways: UP, sql: tx.fragment`
      select z.* from (select n.r, ${ref(d)} as t, case when ${isDesign(tx, d)} then 'built_by' else 'refers_to' end, case when ${isDesign(tx, d)} then 'up' else 'out' end as d, null::text, '#' || l.heading, null::jsonb
      from n join work_item_context_links l on l.org_id = ${org} and l.item_id = n.id join spec_documents d on ${inProject} and d.id = l.document_id where n.k = 'work_item' and n.w = 'start') z` },
    { part: 'work', from: DOCUMENTS, ways: DOWN, sql: tx.fragment`
      select z.r, z.t, z.m, z.d, null::text, z.heading, null::jsonb from (select o.r, o.w, 'work_item:' || l.item_id as t, case when ${isDesign(tx, o)} then 'built_by' else 'refers_to' end as m, case when ${isDesign(tx, o)} then 'down' else 'in' end as d, '#' || l.heading as heading
        from own o join work_item_context_links l on l.org_id = ${org} and l.document_id = o.id where o.whole) z where z.w = 'start' or (z.w = 'down' and z.d = 'down')` },
    { part: 'work', from: ['work_item'], ways: DOWN, sql: tx.fragment`
      select n.r, 'pull_request:' || coalesce(l.ref ->> 'provider', 'github') || '/' || lower(l.ref ->> 'repo') || '#' || (l.ref ->> 'number'), 'built_by', 'down', null::text, null::text, l.ref
      from n join work_item_links l on l.org_id = ${org} and l.item_id = n.id and l.kind = 'pull_request' and l.unlinked_at is null and l.ref ->> 'takesBack' is null where n.k = 'work_item' and n.w in ('start', 'down')` },
    { part: 'work', from: ['pull_request'], ways: START, sql: tx.fragment`
      select pr.r, 'work_item:' || l.item_id, 'built_by', 'up', null::text, null::text, l.ref
      from pr cross join lateral links_of_pull_request(pr.repository, pr.number) as known (id) join work_item_links l on l.org_id = ${org} and l.id = known.id and l.project_id = ${c.projectId} and coalesce(l.ref ->> 'provider', 'github') = pr.host and l.kind = 'pull_request' and l.unlinked_at is null and l.ref ->> 'takesBack' is null` },
    { part: 'work', from: DOCUMENTS, ways: START, sql: tx.fragment`
      select o.r, 'work_item:' || i.id, 'refers_to', 'out', ${none}
      from own o join spec_document_mentions m on m.org_id = ${org} and m.document_id = o.id and m.target_kind = 'work_item'
        join work_items i on i.org_id = m.org_id and i.project_id = m.project_id and i.number = substring(m.target_ref from '-([0-9]{1,9})$')::int where o.whole and o.w = 'start'` },
    { part: 'work', from: ['work_item'], ways: START, sql: tx.fragment`
      select n.r, ${ref(d)}, 'refers_to', 'in', ${none}
      from n join work_items i on i.org_id = ${org} and i.id = n.id join spec_document_mentions m on m.org_id = i.org_id and m.project_id = i.project_id and m.target_kind = 'work_item' and m.target_ref = ${c.projectKey} || '-' || i.number
        join spec_documents d on ${inProject} and d.id = m.document_id where n.k = 'work_item' and n.w = 'start'` },

    // ── code ────────────────────────────────────────────────────────────────
    { part: 'code', from: DOCUMENTS, ways: DOWN, sql: tx.fragment`
      select z.r, 'code:' || coalesce(z.x ->> 'repository', '') || '/' || coalesce(z.x ->> 'filePath', z.x ->> 'targetPath', z.x ->> 'href'), case when z.page then 'refers_to' else 'built_by' end, case when z.page then 'out' else 'down' end, null::text, null::text, z.x from (
        select o.r, o.w, o.kind not in ('requirements', 'bugfix', 'tasks', 'feature', 'design', 'system_design', 'contract') as page,
          jsonb_build_object('linkId', l.id, 'position', l.position, 'kind', l.kind, 'inFile', case when l.target_path like '%.md' then jsonb_build_object('kind', d.kind, 'name', d.name, 'exportPath', d.export_path, 'specSlug', (select s.slug from specs s where s.org_id = d.org_id and s.id = d.spec_id)) end, 'href', l.href, 'linkRepository', l.link_repository, 'linkRepositoryId', l.link_repository_id, 'targetPath', l.target_path, 'lineFrom', l.line_from, 'lineTo', l.line_to, 'status', l.status,
            'checkedCommitSha', l.checked_commit_sha, 'checkedAt', l.checked_at, 'provider', g.provider, 'htmlUrl', g.url, 'defaultBranch', g.default_branch, 'repository', coalesce(g.full_name, l.link_repository), 'filePath', ${linkFilePathSql(tx)}, 'inSubmodule', l.submodule_repository_id is not null, 'aboutRelease', d.code_release_id is not null) as x
        from own o
          -- by the page's id, also while PostgreSQL knows nothing yet of a product that was just taken in: it read the links of all pages for each page then
          cross join lateral (select * from spec_document_links l where l.org_id = ${org} and l.document_id = o.id and l.kind = 'code' offset 0) l
          join spec_documents d on d.org_id = ${org} and d.id = o.id
          left join lateral (select r.provider, r.full_name, r.default_branch, ${repositoryUrlSql(tx)} as url from spec_project_repositories cr join repositories r on r.org_id = cr.org_id and r.id = cr.git_repository_id where cr.org_id = l.org_id and cr.id = ${linkFileRepositorySql(tx)}) g on true
        where o.whole) z where z.w = 'start' or (z.w = 'down' and not z.page)` },
    { part: 'code', from: [...DOCUMENTS, 'place'], ways: DOWN, sql: tx.fragment`
      select r.r, 'code:' || x.repository || '/' || x.path, 'built_by', 'down', null::text, ${sourcePlace},
        -- lines were named for the words that a rule had then: once it says something else, they show nothing of it (rule-certainty.ts)
        jsonb_build_object('evidence', true, 'earlier', ${NAMED_FOR_EARLIER(tx, tx.fragment`r`)}, 'lineFrom', x.line_from, 'lineTo', x.line_to, 'status', x.state, 'commit', x.commit_sha, 'commitGone', x.commit_gone, 'routine', x.routine, 'path', x.path, 'repository', x.repository, 'provider', g.provider, 'htmlUrl', g.url)
      from ${sources} r join requirement_source_code x on x.org_id = ${org} and x.source_id = r.id
        left join ${WORDS_OF_RULES(tx, tx.fragment`select o.id from own o union all select pl.doc from pl`)} w on ${WORDS_OF(tx, tx.fragment`r`)}
        left join lateral (select r.provider, ${repositoryUrlSql(tx)} as url from spec_project_repositories cr join repositories r on r.org_id = cr.org_id and r.id = cr.git_repository_id where cr.org_id = x.org_id and cr.id = x.repository_id) g on true
      where r.w in ('start', 'down') and r.kind = 'code'` },

    // ── tests ───────────────────────────────────────────────────────────────
    { part: 'tests', from: ['spec', 'place'], ways: DOWN, sql: tx.fragment`
      select z.r, 'test:' || tc.id, 'proved_by', 'down', null::text, z.p, jsonb_build_object('spec', z.spec, 'criterion', z.criterion, 'key', z.key) from (
          select n.r, n.w, cc.case_id, cc.criterion_id as p, cc.spec_id as spec, cc.criterion_id as criterion, cc.criterion_key as key from n join test_case_criteria cc on cc.org_id = ${org} and cc.spec_id = n.id where n.k = 'spec'
          union all select pl.r, pl.w, cc.case_id, ${placeIfOther(tx.fragment`cc.criterion_id`)}, cc.spec_id, cc.criterion_id, cc.criterion_key from pl join test_case_criteria cc on cc.org_id = ${org} and cc.spec_id = pl.spec and ${isOf(tx.fragment`cc.criterion_id`)}) z
        join test_cases tc on tc.org_id = ${org} and tc.id = z.case_id and tc.deleted_at is null where z.w in ('start', 'down')` },
    { part: 'tests', from: ['feature', 'place'], ways: DOWN, sql: tx.fragment`
      select z.r, 'test:' || c.id, 'proved_by', 'down', null::text, case when z.ref is null or f.ref is distinct from z.ref then coalesce(f.ref, left(f.text, 80)) end, jsonb_build_object('rule', f.id, 'position', f.position, 'fits', ${FITS(tx)})
      from (select n.r, n.w, n.id, null::text as ref, null::text as children from n where n.k = 'feature' union all select pl.r, pl.w, pl.doc, pl.id, pl.children from pl) z
        cross join ${ACCEPTED_LINKS(tx, { retired: true })} where l.org_id = ${org} and f.document_id = z.id and (z.ref is null or f.ref = z.ref or (z.children is not null and starts_with(f.ref, z.children))) and l.project_id = ${c.projectId} and z.w in ('start', 'down')` },
    { part: 'tests', from: ['work_item'], ways: DOWN, sql: tx.fragment`
      select n.r, 'test:' || tc.id, 'proved_by', 'down', ${none}
      from n join test_case_work_items l on l.org_id = ${org} and l.work_item_id = n.id join test_cases tc on tc.org_id = l.org_id and tc.id = l.case_id and tc.deleted_at is null where n.k = 'work_item' and n.w in ('start', 'down')` },
    { part: 'tests', from: ['test'], ways: UP, sql: tx.fragment`
      select n.r, 'place:' || d.id || '/' || cc.criterion_id, 'proved_by', 'up', null::text, null::text, jsonb_build_object('spec', cc.spec_id, 'criterion', cc.criterion_id, 'key', cc.criterion_key)
      from n join test_case_criteria cc on cc.org_id = ${org} and cc.case_id = n.id join spec_documents d on ${inProject} and d.spec_id = cc.spec_id and d.kind in ('requirements', 'bugfix') where n.k = 'test' and n.w in ('start', 'up')` },
    { part: 'tests', from: ['test'], ways: UP, sql: tx.fragment`
      select n.r, case when f.ref is null then 'feature:' || f.document_id else 'place:' || f.document_id || '/' || f.ref end, 'proved_by', 'up', null::text, case when f.ref is null then left(f.text, 80) end, jsonb_build_object('rule', f.id, 'fits', ${FITS(tx)})
      from n cross join ${ACCEPTED_LINKS(tx, { retired: true })} where l.org_id = ${org} and l.case_id = n.id and n.k = 'test' and n.w in ('start', 'up')` },
    { part: 'tests', from: ['test'], ways: UP, sql: tx.fragment`
      select n.r, 'work_item:' || i.id, 'proved_by', 'up', ${none}
      from n join test_case_work_items l on l.org_id = ${org} and l.case_id = n.id join work_items i on i.org_id = l.org_id and i.id = l.work_item_id and i.project_id = ${c.projectId} where n.k = 'test' and n.w in ('start', 'up')` },
  ]
}

const likeEscape = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`)

/** The links `l` of a project's documents that may be the address of one of its features' pages (`namesFeaturePage` says whether one is). */
export const externalFeatureLinks = (tx: OrgTx, c: Pick<StepContext, 'projectId' | 'projectKey'>): SqlFragment => tx.fragment`
  l.org_id = ${tx.orgId} and l.project_id = ${c.projectId} and l.kind = 'external' and l.href like ${`%/specs/${likeEscape(c.projectKey)}/features/%`}`

const UUID_KINDS: ReadonlySet<string> = new Set(['spec', 'feature', 'design', 'page', 'knowledge', 'work_item', 'theme', 'test'])
/** The kinds with a document of their own, whose links are in its text. */
const WITH_TEXT: ReadonlySet<string> = new Set([...DOCUMENTS, 'place'])
const armKind = (ref: string) => (kindOf(ref) === 'requirement' || kindOf(ref) === 'criterion' ? 'place' : kindOf(ref))

/** The links one step away from `things`, of `parts` only. */
export async function linksOf(tx: OrgTx, c: StepContext, things: ReadonlyArray<{ ref: string; way: Way }>, parts: ReadonlySet<ConnectionPart>): Promise<LinkRow[]> {
  const from = things.filter((x) => x.way !== 'leaf').map((x) => ({ r: x.ref, k: armKind(x.ref), w: x.way }))
  const arms = armsOf(tx, c).filter((a) => parts.has(a.part) && from.some((x) => a.from.includes(x.k) && a.ways.includes(x.w)))
  if (arms.length === 0) return []
  const n = from.flatMap((x) => (UUID_KINDS.has(x.k) ? [{ ...x, id: idOf(x.r) }] : []))
  const places = from.flatMap((x) => {
    if (x.k !== 'place') return []
    const { documentId, anchor } = placeOf(x.r)
    const { written, children, parent } = numbersOf(anchor)
    return [{ r: x.r, w: x.w, doc: documentId, a: anchor, id: written, children, parent }]
  })
  const pulls = from.flatMap((x) => {
    const m = x.k === 'pull_request' ? /^([a-z_]+)\/(.+)#(\d+)$/.exec(idOf(x.r)) : null
    return m ? [{ r: x.r, host: m[1], repository: m[2], number: m[3] }] : []
  })
  const hasText = from.some((x) => WITH_TEXT.has(x.k))
  const all = arms.map((a) => tx.fragment`(${a.sql} limit ${ARM_ROWS})`).reduce((a, b) => tx.fragment`${a} union all ${b}`)
  return tx.named('specs.connections.links')<LinkRow>`
    with n as materialized (select * from jsonb_to_recordset((${{ v: n }}::jsonb) -> 'v') as n(r text, k text, w text, id uuid)),
      pr as materialized (select * from jsonb_to_recordset((${{ v: pulls }}::jsonb) -> 'v') as pr(r text, host text, repository text, number text)),
      pl as materialized (select p.*, d.spec_id as spec from jsonb_to_recordset((${{ v: places }}::jsonb) -> 'v') as p(r text, w text, doc uuid, a text, id text, children text, parent text) join spec_documents d on d.org_id = ${tx.orgId} and d.id = p.doc),
      own as materialized (${hasText ? ownDocuments(tx) : tx.fragment`select null::text as r, null::text as w, null::uuid as id, null::text as kind, null::uuid as spec_id, false as whole where false`})
    select r.f, r.t, r.m, r.d, r.q, r.p, r.x from (${all}) as r(f, t, m, d, q, p, x)`
}

/**
 * The documents whose text belongs to a thing of the step (`o`): a page's own, those of a spec that are the spec itself (its design is another
 * thing), and for a place the texts it stands in and beside (`whole` is false: what is said of the document is not said of the place).
 */
const ownDocuments = (tx: OrgTx): SqlFragment => tx.fragment`
  select n.r, n.w, d.id, d.kind, d.spec_id, true as whole from n join spec_documents d on d.org_id = ${tx.orgId} and d.id = n.id and d.deleted_at is null where n.k in ('feature', 'design', 'page')
  union all
  select n.r, n.w, d.id, d.kind, d.spec_id, true from n join spec_documents d on d.org_id = ${tx.orgId} and d.spec_id = n.id and d.kind in ('requirements', 'bugfix', 'tasks') and d.deleted_at is null where n.k = 'spec'
  union all
  select pl.r, pl.w, d.id, d.kind, d.spec_id, false from pl join spec_documents d on d.org_id = ${tx.orgId} and d.deleted_at is null and (d.id = pl.doc or (d.spec_id = pl.spec and d.kind in ('requirements', 'bugfix', 'tasks')))`
