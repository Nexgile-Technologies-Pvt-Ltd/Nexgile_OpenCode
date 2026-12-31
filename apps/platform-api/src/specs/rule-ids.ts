/**
 * RUL-1 step 1: the ids of the rules of feature documents (`REQ-BIL-014`), given by the platform so that a project never
 * has one twice.
 *
 * - `allocateRuleIds` gives the next numbers of the document's prefix. `feature_rule_prefixes` keeps the highest number
 *   given under each prefix of a project, and its row's lock makes two people who number at once wait for each other. A
 *   number never comes back: not when its rule is removed, nor when the suggestion that brought it is rejected.
 * - The prefix is the one the document's rules have, else the letters of its name (`rulePrefixFor`), else those with a
 *   number when another feature has them.
 * - `noteRuleIds` raises the counters to ids that people wrote themselves (after each revision of a feature).
 * - Ids an agent wrote are claimed before its text is kept (`claimRuleIds`): in a new document those that were given
 *   before become the next numbers (`claimOrRenumber`), and a suggestion with one is refused (mcp/tools/rule-ids.ts).
 *   Where an agent answers with the whole document, its rules get the ids they had (`settledFeatureText`).
 * - `numberRules` (`POST …/documents/:documentId/rule-ids`, **Number the rules**): one suggestion that writes an id at
 *   the start of every rule without one. A rule whose id waits in a suggestion already is left alone. DPH-1: in a
 *   requirement in full depth the id goes into its heading, in the place of `Requirement 3:`, and a criterion that is a
 *   bullet gets the next number of its requirement (`AC-BIL-014.4`).
 *
 * Kill switch: `specs.rule_evidence`.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_RULE_ID_ROUTES } from '@nexgile/platform-client'
import { proposeInsertions, SpecSerializeError, suggestionMark, type CollabDocAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { highestNumbers, ruleIdsOf, ruleIdText, rulePrefixFor, settleRuleIds, writeRuleIds } from '@nexgile/spec-model/feature-rule-ids'
import { parseFeatureRules, ruleLead } from '@nexgile/spec-model/feature-rules'
import { countedCriteria } from '@nexgile/spec-model/requirement-form'
import { criterionIdFor, formatStableRequirementId, isStableRequirementId, parseStableCriterionId } from '@nexgile/spec-model/requirement-ids'
import * as Y from 'yjs'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { readLiveDocument } from './collab/index.ts'
import { actorOf, documentResource, OWN_AUDIT, traceProject, WRITES } from './http.ts'
import { prefixesOfOthers, type NumberedDocument } from './rule-prefixes.ts'
import { createWrittenSuggestion, suggestionJson, suggestionsEnv, type SuggestionActor, type SuggestionRow, type SuggestionsEnv } from './suggestions.ts'

/** The heading that a template shows as an example, `### REQ-BIL-001: <requirement title>`: no rule has its number yet. */
const EXAMPLE_HEADING = '(?:^|\n)#{1,6}[ \t]+REQ-[A-Z0-9-]+[ \t]*:[ \t]*\\\\?<[^<>\n]{1,100}>[ \t]*(?=\n|$)'

/** The numbers of the examples in a document's own template: still to give, to a rule of this document. */
export const exampleIdsOf = (markdown: string): string[] => (markdown.toUpperCase().match(new RegExp(EXAMPLE_HEADING, 'g')) ?? []).map((heading) => /REQ-[A-Z0-9-]+/.exec(heading)![0])

/**
 * The highest number of a prefix that a document of the project or a rule that was there once has. `documentId`: the number of the example in this
 * document's own template is still to give, to a rule of this document. In another one it waits for a rule of that one.
 */
async function highestWritten(tx: OrgTx, projectId: string, prefix: string, documentId: string | null = null): Promise<number> {
  const start = `REQ-${prefix}-`
  const rows = await tx.named('specs.rule_ids.highest')<{ number: number }>`
    select greatest(
      coalesce((select max(m[1]::int) from spec_documents d
                cross join lateral (select case when d.id = ${documentId}::uuid then regexp_replace(upper(d.markdown), ${EXAMPLE_HEADING}::text, '', 'g') else upper(d.markdown) end as text) t
                cross join lateral regexp_matches(t.text, ${`(?:^|[^A-Z0-9-])${start}([0-9]{1,6})(?![A-Z0-9-])`}::text, 'g') as m
                where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind in ('feature', 'requirements', 'bugfix') and strpos(upper(d.markdown), ${start}::text) > 0), 0),
      coalesce((select max(substring(r.ref from '([0-9]{1,6})$')::int) from feature_rules r
                where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and upper(r.ref) ~ ${`^${start}[0-9]{1,6}$`}::text), 0)) as number`
  return rows[0]?.number ?? 0
}

/** The next `count` ids for rules of `doc`, whose rules have `ids` now. */
export async function allocateRuleIds(tx: OrgTx, doc: NumberedDocument, ids: readonly string[], count: number): Promise<string[]> {
  if (count <= 0) return []
  const others = ids.some(isStableRequirementId) ? new Set<string>() : await prefixesOfOthers(tx, doc)
  const prefix = rulePrefixFor({ title: doc.title, ids, taken: (p) => others.has(p) })
  return allocateOf(tx, doc, prefix, Math.max(await highestWritten(tx, doc.projectId, prefix), highestNumbers(ids).get(prefix) ?? 0), count)
}

async function allocateOf(tx: OrgTx, doc: Pick<NumberedDocument, 'projectId' | 'documentId'>, prefix: string, floor: number, count: number): Promise<string[]> {
  const rows = await tx.named('specs.rule_ids.allocate')<{ last: number }>`
    insert into feature_rule_prefixes as p (org_id, project_id, prefix, last_number, document_id)
    values (${tx.orgId}, ${doc.projectId}, ${prefix}, ${floor + count}, ${doc.documentId})
    on conflict (org_id, project_id, prefix) do update set last_number = greatest(p.last_number, ${floor}::int) + ${count}::int, document_id = coalesce(p.document_id, excluded.document_id), updated_at = now()
    returning last_number as last`
  const last = rows[0]!.last
  return Array.from({ length: count }, (_, i) => formatStableRequirementId(prefix, last - count + 1 + i))
}

/** The highest number given so far under each of these prefixes in a project. */
async function lastNumbers(tx: OrgTx, projectId: string, prefixes: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (prefixes.length === 0) return out
  const rows = await tx.named('specs.rule_ids.last')<{ prefix: string; last: number }>`
    select prefix, last_number as last from feature_rule_prefixes
    where org_id = ${tx.orgId} and project_id = ${projectId} and prefix in (select jsonb_array_elements_text((${{ v: [...prefixes] }}::jsonb) -> 'v'))`
  for (const r of rows) out.set(r.prefix, r.last)
  return out
}

/** Raises the counters to ids that somebody wrote, so that their numbers are not given again. */
export async function noteRuleIds(tx: OrgTx, projectId: string, documents: ReadonlyArray<{ documentId: string; ids: readonly string[] }>): Promise<void> {
  // a prefix belongs to the first document that has it
  const highest = new Map<string, { number: number; document_id: string }>()
  for (const { documentId, ids } of documents) {
    for (const [prefix, number] of highestNumbers(ids)) {
      const before = highest.get(prefix)
      highest.set(prefix, { number: Math.max(number, before?.number ?? number), document_id: before?.document_id ?? documentId })
    }
  }
  if (highest.size === 0) return
  const last = await lastNumbers(tx, projectId, [...highest.keys()])
  // in one order, so that two documents that note the same prefixes never wait for each other
  const rows = [...highest].filter(([prefix, { number }]) => (last.get(prefix) ?? -1) < number).sort(([a], [b]) => (a < b ? -1 : 1)).map(([prefix, of]) => ({ prefix, ...of }))
  if (rows.length === 0) return
  await tx.named('specs.rule_ids.note')`
    insert into feature_rule_prefixes as p (org_id, project_id, prefix, last_number, document_id)
    select ${tx.orgId}, ${projectId}, r.prefix, r.number, r.document_id
    from jsonb_array_elements((${{ v: rows }}::jsonb) -> 'v') with ordinality as x(row, nth) cross join lateral jsonb_to_record(x.row) as r(prefix text, number bigint, document_id uuid)
    order by x.nth
    on conflict (org_id, project_id, prefix) do update set last_number = greatest(p.last_number, excluded.last_number), document_id = coalesce(p.document_id, excluded.document_id), updated_at = now()`
}

/** What `claimRuleIds` found and changed. */
export interface ClaimedRuleIds {
  /** Ids that the project gave before, or that another text has. */
  taken: string[]
  /** What the counters were raised by, for `giveBackRuleIds`. */
  raised: Array<{ prefix: string; from: number; to: number }>
}

/**
 * Takes ids that an agent wrote for a document: those above the last number of their prefix are its own from now on,
 * and the others are `taken`. `own`: ids that the document has already. Two agents that write the same id at once wait
 * for each other here, and only one of them gets it.
 */
export async function claimRuleIds(tx: OrgTx, doc: Pick<NumberedDocument, 'projectId' | 'documentId'>, ids: readonly string[], own: ReadonlySet<string> = new Set()): Promise<ClaimedRuleIds> {
  const out: ClaimedRuleIds = { taken: [], raised: [] }
  const byPrefix = new Map<string, string[]>()
  for (const id of new Set(ids)) {
    const [prefix] = highestNumbers([id]).keys()
    if (prefix !== undefined && !own.has(id)) byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), id])
  }
  // in one order, so that two texts with the same prefixes never wait for each other
  for (const [prefix, news] of [...byPrefix].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const last = await lockPrefix(tx, doc, prefix)
    const numberOf = (id: string) => highestNumbers([id]).get(prefix)!
    const free = news.filter((id) => numberOf(id) > last)
    out.taken.push(...news.filter((id) => numberOf(id) <= last))
    if (free.length === 0) continue
    const to = Math.max(...free.map(numberOf))
    await tx.named('specs.rule_ids.claim')`
      update feature_rule_prefixes set last_number = ${to}, document_id = coalesce(document_id, ${doc.documentId}::uuid), updated_at = now() where org_id = ${tx.orgId} and project_id = ${doc.projectId} and prefix = ${prefix}`
    out.raised.push({ prefix, from: last, to })
  }
  return out
}

/** Locks a prefix's counter to the end of the transaction and answers the highest number that was given under it. */
async function lockPrefix(tx: OrgTx, doc: Pick<NumberedDocument, 'projectId' | 'documentId'>, prefix: string): Promise<number> {
  const rows = await tx.named('specs.rule_ids.lock')<{ last: number }>`
    insert into feature_rule_prefixes as p (org_id, project_id, prefix, last_number, document_id) values (${tx.orgId}, ${doc.projectId}, ${prefix}, 0, ${doc.documentId})
    on conflict (org_id, project_id, prefix) do update set updated_at = p.updated_at returning last_number as last`
  return Math.max(rows[0]!.last, await highestWritten(tx, doc.projectId, prefix, doc.documentId))
}

/** Ids that were claimed for a text nobody ever saw (its suggestion was refused) are free again, unless later ones were given since. */
export async function giveBackRuleIds(tx: OrgTx, projectId: string, claimed: ClaimedRuleIds): Promise<void> {
  for (const { prefix, from, to } of claimed.raised) {
    await tx.named('specs.rule_ids.give_back')`
      update feature_rule_prefixes set last_number = ${from}, updated_at = now() where org_id = ${tx.orgId} and project_id = ${projectId} and prefix = ${prefix} and last_number = ${to}`
  }
}

/** The next id of `id`'s prefix that nobody has, for a refusal's text: not given to anybody by this. */
export async function nextFreeRuleId(tx: OrgTx, projectId: string, id: string): Promise<string> {
  const [prefix] = highestNumbers([id]).keys()
  if (prefix === undefined) return id
  const last = Math.max((await lastNumbers(tx, projectId, [prefix])).get(prefix) ?? 0, await highestWritten(tx, projectId, prefix))
  return formatStableRequirementId(prefix, last + 1)
}

/**
 * New ids for the rules of a proposed text whose own ids are taken: `renumbered` (old to new). The rest stay as they
 * are and are the text's from now on.
 */
export async function claimOrRenumber(tx: OrgTx, doc: NumberedDocument, ids: readonly string[], own: ReadonlySet<string>): Promise<Map<string, string>> {
  const { taken } = await claimRuleIds(tx, doc, ids, own)
  const renumbered = new Map<string, string>()
  const prefixes = [...new Set(taken.flatMap((id) => [...highestNumbers([id]).keys()]))].sort()
  for (const prefix of prefixes) {
    const of = taken.filter((id) => highestNumbers([id]).has(prefix))
    const given = await allocateOf(tx, doc, prefix, await highestWritten(tx, doc.projectId, prefix), of.length)
    of.forEach((id, i) => renumbered.set(id, given[i]!))
  }
  return renumbered
}

/**
 * An agent's whole new text of a feature document (`base`: the one it was given) with the ids its rules have to have:
 * rules that stay keep theirs, invented ones are taken out, and new rules get the next numbers where the document's
 * rules have ids (`settleRuleIds`). `gone`: the rules a finished spec replaces or removes.
 */
export async function settledFeatureText(db: { withOrg: AppDeps['db']['withOrg'] }, orgId: string, documentId: string, base: string, reply: string, gone: ReadonlyArray<{ ref: string | null; text: string }> = []): Promise<string> {
  const settled = settleRuleIds(base, reply, gone)
  if (settled.fresh.length === 0) return settled.markdown
  const ids = await db.withOrg(
    orgId,
    async (tx) => {
      const [doc] = await tx.named('specs.rule_ids.document')<{ projectId: string; title: string }>`
        select project_id as "projectId", title from spec_documents where id = ${documentId} and org_id = ${tx.orgId} and deleted_at is null`
      return doc ? allocateRuleIds(tx, { ...doc, documentId }, ruleIdsOf(base), settled.fresh.length) : []
    },
    { name: 'specs.rule_ids.settle' },
  )
  return writeRuleIds(settled.markdown, new Map(settled.fresh.flatMap((line, i) => (ids[i] ? [[line, ids[i]] as const] : []))))
}

// ── Number the rules ────────────────────────────────────────────────────────

const OPEN = '\ue000'
const CLOSE = '\ue001'
const MARKER = /\ue000(\d+)\ue001/g

interface UnnumberedRules {
  /** Where the id of each rule without one goes in the live document, in the text's order. `drop`: characters there that it takes the place of. */
  at: Array<{ pos: number; drop: number }>
  /** The same for criteria without a number: the id of their requirement, or its place in `at`, and the number below it. */
  criteria: Array<{ pos: number; of: string | number; item: number }>
  /** Rules whose id waits in a suggestion already. */
  waiting: number
  /** The ids the text has, those that wait in a suggestion too. */
  ids: string[]
}

export type LiveDoc = Parameters<CollabDocAdapter['read']>[0]

/** A block of text of the live document that a line of its Markdown begins with. */
export interface TextBlock {
  /** The start of its text. */
  pos: number
  /** The id of a rule or of a criterion that waits in a suggestion at its start. */
  waiting: string | null
  /** A suggestion takes all its text away. */
  leaving: boolean
}

export interface TextBlocks {
  markdown: string
  /** In the document's order. */
  blocks: TextBlock[]
  /** The block that a line of the Markdown (from 0) begins with; null for a line without one, or that cannot be told. */
  of: (line: number) => TextBlock | null
}

/**
 * Which block of the live document each line of its Markdown is, from a copy of the document that has a mark at the start
 * of every block.
 */
export function textBlocks(live: LiveDoc, adapter: CollabDocAdapter, kind: SpecDocumentKind): TextBlocks {
  const markdown = adapter.toMarkdown(live, kind)
  const doc = adapter.read(live, kind)
  const insert = suggestionMark(doc.type.schema, 'insert', 'x').type
  const remove = suggestionMark(doc.type.schema, 'delete', 'x').type
  const starts: TextBlock[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    let waiting = ''
    let leaving = node.childCount > 0
    let started = false
    node.forEach((child) => {
      const inserted = child.marks.some((m) => m.type === insert)
      if (!child.marks.some((m) => m.type === remove)) leaving = false
      if (inserted && !started) waiting += child.text ?? ''
      else started = true
    })
    const id = /^\s*(REQ-[A-Z0-9-]*-\d{1,6}|AC-[A-Z0-9-]*-\d{1,6}\.\d{1,4})\b/i.exec(waiting)?.[1]?.toUpperCase() ?? null
    starts.push({ pos: pos + 1, waiting: id && (isStableRequirementId(id) || parseStableCriterionId(id)) ? id : null, leaving })
    return false
  })
  const marked = new Y.Doc()
  let lines: string[]
  try {
    Y.applyUpdate(marked, Y.encodeStateAsUpdate(live))
    adapter.edit(
      marked,
      kind,
      (tr) => {
        for (let i = starts.length - 1; i >= 0; i--) if (tr.doc.resolve(starts[i]!.pos).parent.type.spec.code !== true) tr.insert(starts[i]!.pos, tr.doc.type.schema.text(`${OPEN}${i}${CLOSE}`))
      },
      'rule-ids',
    )
    lines = adapter.toMarkdown(marked, kind).split('\n')
  } finally {
    marked.destroy()
  }
  const marks = sameLines(markdown.split('\n'), lines)
  return {
    markdown,
    blocks: starts,
    of: (at) => starts[Number(/\ue000(\d+)\ue001/.exec(marks[at] ?? '')?.[1] ?? NaN)] ?? null,
  }
}

/** The words of a line, without its marks, the sign of its list and every other sign. */
const wordsOf = (line: string): string => line.replace(MARKER, '').replace(/^\s*\d{1,9}[.)]\s/, '').replace(/[^\p{L}\p{N}]+/gu, '')

/**
 * The line with marks that each line of the text is. A block that got a mark is written anew, and where the text kept the
 * signs of its writer the same words can stand in others: `[\<type\>]` becomes `\[\<type>\]`. So lines are compared by their
 * words, in order; one whose words are not found says nothing about its block.
 */
function sameLines(plain: readonly string[], marked: readonly string[]): Array<string | null> {
  const places = new Map<string, number[]>()
  marked.forEach((line, i) => {
    const words = wordsOf(line)
    if (words !== '') places.set(words, [...(places.get(words) ?? []), i])
  })
  let next = 0
  return plain.map((line) => {
    const at = places.get(wordsOf(line))?.find((i) => i >= next)
    if (at === undefined) return null
    next = at + 1
    return marked[at]!
  })
}

/** The rules and the criteria without an id, and the place at the start of each. */
export function unnumberedRules(live: LiveDoc, adapter: CollabDocAdapter, kind: SpecDocumentKind): UnnumberedRules {
  const { markdown, blocks, of } = textBlocks(live, adapter, kind)
  const doc = adapter.read(live, kind)
  const lines = countedCriteria(markdown).split(/\r?\n/)
  const out: UnnumberedRules = { at: [], criteria: [], waiting: 0, ids: ruleIdsOf(markdown) }
  for (const b of blocks) if (b.waiting && isStableRequirementId(b.waiting)) out.ids.push(b.waiting)
  const rules = parseFeatureRules(markdown)
  /** The id of a requirement, or its place in `out.at`; none while it cannot have one. */
  const named = new Map<number, string | number>()
  /** The highest number of the criteria of a requirement. */
  const highest = new Map<number, number>()
  const numberOf = (line: number, id: string | null) => Number(/^\s*(\d{1,4})[.)]/.exec(lines[line]!)?.[1] ?? (id && parseStableCriterionId(id)?.item) ?? 0)
  for (const rule of rules) if (rule.of !== undefined) highest.set(rule.of, Math.max(highest.get(rule.of) ?? 0, numberOf(rule.line, rule.ref ?? of(rule.line)?.waiting ?? null)))
  rules.forEach((rule, i) => {
    if (rule.ref !== null) return void named.set(i, rule.ref)
    const start = of(rule.line)
    if (!start || start.leaving) return
    if (start.waiting) {
      out.waiting++
      named.set(i, start.waiting)
    } else if (rule.kind !== 'criterion') {
      const lead = rule.kind === 'requirement' ? ruleLead(doc.resolve(start.pos).parent.textContent, 'requirement').length : 0
      named.set(i, out.at.push({ pos: start.pos, drop: lead }) - 1)
    } else if (numberOf(rule.line, null) === 0 && named.has(rule.of!)) {
      const item = highest.get(rule.of!)! + 1
      highest.set(rule.of!, item)
      out.criteria.push({ pos: start.pos, of: named.get(rule.of!)!, item })
    }
  })
  return out
}

export interface NumberedRules {
  /** Null when no rule is without an id. */
  suggestion: SuggestionRow | null
  numbered: number
  waiting: number
}

/** Proposes an id for every rule of a feature that has none, as one suggestion. */
export async function numberRules(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, doc: NumberedDocument & { documentId: string }): Promise<NumberedRules> {
  const read = env.readLiveDocument ?? readLiveDocument
  const found = await read(orgId, doc.documentId, ({ doc: live, adapter, kind }) => unnumberedRules(live, adapter, kind))
  if (!found) throw new ApiError('not_found')
  if (found.at.length + found.criteria.length === 0) return { suggestion: null, numbered: 0, waiting: found.waiting }
  const ids = await env.db.withOrg(orgId, (tx) => allocateRuleIds(tx, doc, found.ids, found.at.length), { userId: actor.userId, name: 'specs.rule_ids.allocate' })
  let numbered = 0
  let waiting = found.waiting
  const made = await createWrittenSuggestion(env, actor, orgId, doc.documentId, {
    write: (live, adapter, kind) => {
      // read again in the change itself: somebody may have typed, or numbered the rules, since
      const now = unnumberedRules(live, adapter, kind)
      const rules = now.at.slice(0, ids.length).map((r, i) => ({ ...r, text: ruleIdText(ids[i]!) }))
      const criteria = now.criteria.flatMap(({ pos, of, item }) => {
        const requirement = typeof of === 'string' ? of : ids[of]
        return requirement ? [{ pos, drop: 0, text: ruleIdText(criterionIdFor(requirement, item)) }] : []
      })
      const at = [...rules, ...criteria]
      numbered = at.length
      waiting = now.waiting
      return (tr, id) => {
        if (at.length === 0) return false
        for (const { pos, drop } of at) if (drop > 0) tr.addMark(pos, pos + drop, suggestionMark(tr.doc.type.schema, 'delete', id))
        proposeInsertions(tr, { id, at })
        return true
      }
    },
  })
  return 'skipped' in made ? { suggestion: null, numbered: 0, waiting } : { suggestion: made.row, numbered, waiting }
}

type R = typeof SPECS_RULE_ID_ROUTES

export function ruleIdHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.ruleIds.create': {
      // the document's room and the suggestion have transactions of their own
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        const doc = await deps.db.withOrg(
          params.orgId,
          async (tx) =>
            (
              await tx.named('specs.rule_ids.document')<{ projectId: string; title: string; kind: string }>`
                select project_id as "projectId", title, kind from spec_documents where id = ${params.documentId} and org_id = ${tx.orgId} and deleted_at is null`
            )[0],
          { userId: actor.userId, name: 'specs.rule_ids.document' },
        )
        if (!doc) throw new ApiError('not_found')
        if (doc.kind !== 'feature') throw new ApiError('conflict', 'Only a feature document has rules.', { details: { reason: 'not_feature' } })
        traceProject(ctx, doc.projectId)
        try {
          const made = await numberRules(suggestionsEnv(deps), actor, params.orgId, { projectId: doc.projectId, title: doc.title, documentId: params.documentId })
          return { ...made, suggestion: made.suggestion ? suggestionJson(made.suggestion) : null }
        } catch (err) {
          if (err instanceof SpecSerializeError) throw new ApiError('conflict', 'The document cannot be read as a feature document.')
          throw err
        }
      },
    },
  }
}
