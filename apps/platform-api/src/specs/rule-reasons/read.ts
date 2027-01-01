/**
 * SOU-5: what people see of the reasons of a project's rules: the numbers, the rules with their best reason, everything about one rule, and
 * the tickets and change requests that fit no rule.
 *
 * What a person may not open is not there for them: an entry of a file of Knowledge that is closed to them, and the changes and files of a
 * repository that they cannot open at its Git host while the organisation limits the agent to that (BRN-4). Another person's best reason
 * may therefore be another one, and the numbers are those of who asks.
 */
import type { OrgTx } from '@nexgile/db'
import type { ListRuleReasonsQuery, ListRuleWishesQuery, RuleReasonPair, RuleReasonRow, RuleReasonRows, RuleReasons, RuleReasonsOfRule, RuleReasonState, RuleWish, RuleWishRows } from '@nexgile/platform-client'
import { RULE_REASON_REVIEW_LIMITS } from '@nexgile/platform-client'
import { RULE_FIT } from '@nexgile/spec-model/rule-reasons-prompt'
import { ApiError } from '../../http/errors.ts'
import { isReadByPerson } from '../../modules/git/git-settings.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { peopleOf } from '../parity/reads.ts'
import { sortingPrice } from '../recovery/run-estimate.ts'
import { readableOf } from '../recovery/sources.ts'
import { commitPage } from '../repo-sync/host-pages.ts'
import { checkableRules, HOLDS, RULES } from '../rule-certainty.ts'
import { estimateOf } from './estimate.ts'
import { asksForLines, hasLines, jobCosts, readCheck, repositoriesOf, ruleRows } from './store.ts'
import { TRIES, worksByItself } from './work.ts'

const L = RULE_REASON_REVIEW_LIMITS

export interface Viewer {
  userId: string
  enabled: boolean
  mayEdit: boolean
  /** BRN-4: the Git repositories that the person may open; null: all. */
  readable: ReadonlySet<string> | null
}

/** What this person does not see, as a condition on a row `w` of `rule_wishes`; `files`: the connections whose files are not named. */
interface Hidden {
  files: string[]
  repositories: Set<string>
}
export async function hiddenFrom(tx: OrgTx, projectId: string, viewer: Pick<Viewer, 'userId' | 'readable'>): Promise<Hidden> {
  const files = await tx.named('specs.rule_reasons.files_named')<{ id: string }>`select distinct file_id as id from rule_wishes where org_id = ${tx.orgId} and project_id = ${projectId} and file_id is not null`
  const open = await readableOf(tx, { userId: viewer.userId, projectId }, files.map((f) => f.id))
  const { readable } = viewer
  const repositories =
    readable === null
      ? []
      : (await tx.named('specs.rule_reasons.connections')<{ id: string; git: string }>`select id, git_repository_id::text as git from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId}`).filter((r) => !readable.has(r.git.toLowerCase())).map((r) => r.id)
  return { files: files.map((f) => f.id).filter((id) => !open.has(id)), repositories: new Set(repositories) }
}
const SEEN = (tx: OrgTx, hidden: Hidden) => tx.fragment`
  (w.file_id is null or not (w.file_id = any(${uuidArray(hidden.files)}::uuid[]))) and (w.repository_id is null or not (w.repository_id = any(${uuidArray([...hidden.repositories])}::uuid[])))`

/**
 * The project's features of today are looked up once. As a condition on each rule they are looked up for each: 0.4 s for 60,000 rules. Their ids
 * are taken as one array: right after an import, before PostgreSQL counted the rows, it read the whole list again for each rule (1.2 s).
 */
const FEATURES = (tx: OrgTx, projectId: string, documentId: string | null) => tx.fragment`
  features as materialized (
    select d.id, d.title, d.name as slug from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and (${documentId}::uuid is null or d.id = ${documentId}::uuid)
      and d.deleted_at is null and d.retired_at is null and d.kind = 'feature' and d.spec_id is null
  )`
const RULES_IN_FEATURES = (tx: OrgTx, projectId: string, documentId: string | null) => tx.fragment`
  select r.id, r.document_id, r.ref, r.anchor, r.text, r.position, r.text_key, d.title, d.slug
  from (${RULES(
    tx,
    tx.fragment`f.project_id = ${projectId} and (${documentId}::uuid is null or f.document_id = ${documentId}::uuid) and f.document_id = any(array(select id from features))`,
  )}) r join features d on d.id = r.document_id where ${HOLDS(tx, tx.fragment`r`)}`
/** For numbers: neither the words of the rules nor their places among the sources, which have to be sorted for. */
const RULES_TO_COUNT = (tx: OrgTx, projectId: string) => tx.fragment`
  select f.id, f.text_key from feature_rules f
  where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.gone_at is null and f.document_id = any(array(select id from features)) and ${HOLDS(tx, tx.fragment`f`)}`

/** Every rule in the text of the project's features with its state: `states`, one row each, and `pairs`, those that the person sees. */
const STATES = (tx: OrgTx, projectId: string, hidden: Hidden, { documentId = null, isToCount = false }: { documentId?: string | null; isToCount?: boolean } = {}) => tx.fragment`
  ${FEATURES(tx, projectId, documentId)}, live as materialized (
    ${isToCount ? RULES_TO_COUNT(tx, projectId) : RULES_IN_FEATURES(tx, projectId, documentId)}
  ), pairs as materialized (
    select p.*, w.outcome from rule_reason_pairs p join rule_wishes w on w.org_id = p.org_id and w.id = p.wish_id
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and ${SEEN(tx, hidden)}
  ), fitting as materialized (
    select id, rule_id, decision, fit, row_number() over (partition by rule_id order by decision is not null desc, fit desc nulls last, score desc, id) as nth, count(*) over (partition by rule_id) as n
    from pairs where decision = 'kept' or (decision is null and fit >= ${RULE_FIT.maybe} and outcome <> 'dropped')
  ), waits as materialized (
    select distinct rule_id from pairs where waits and decision is null
  ), states as (
    select l.*, b.id as best_id, coalesce(b.n - 1, 0)::int as others,
      case when b.decision = 'kept' then 'kept' when b.fit >= ${RULE_FIT.reason} then 'reason' when b.id is not null then 'maybe'
        when r.ranked_at is null or r.text_key <> l.text_key or (r.tries < ${TRIES} and w.rule_id is not null) then 'waiting' else 'none' end as state
    from live l left join fitting b on b.rule_id = l.id and b.nth = 1 left join rule_reason_rules r on r.org_id = ${tx.orgId} and r.rule_id = l.id left join waits w on w.rule_id = l.id
  )`

const iso = (at: Date | null) => at?.toISOString() ?? null

/** Tickets and change requests that were compared and that no rule of the project has as its reason, or as what may be one. */
const FIT_NONE = (tx: OrgTx) => tx.fragment`
  not w.is_part and w.gone_at is null and w.outcome = 'done' and exists (select 1 from rule_reason_rules r where r.org_id = w.org_id and r.project_id = w.project_id and r.ranked_at is not null)
  and not exists (select 1 from rule_reason_pairs p join feature_rules f on f.org_id = p.org_id and f.id = p.rule_id and f.gone_at is null
    where p.org_id = w.org_id and p.wish_id = w.id and (p.decision = 'kept' or (p.decision is null and (p.fit >= ${RULE_FIT.maybe} or (p.fit is null and p.waits)))))
  -- the plan of other tickets is in what they ask for
  and not exists (select 1 from tracker_items i join tracker_items c on c.org_id = i.org_id and c.tracker_id = i.tracker_id and c.parent_key = i.key where i.org_id = w.org_id and i.id = w.tracker_item_id)`

/** Of how many rules with a place in the code the history was asked (gather.ts). */
async function linesRead(tx: OrgTx, projectId: string): Promise<{ done: number; all: number }> {
  const rules = (await checkableRules(tx, projectId)).filter(hasLines)
  const known = await ruleRows(tx, projectId)
  return { done: rules.filter((rule) => !asksForLines(rule, known.get(rule.id))).length, all: rules.length }
}

export async function ruleReasons(tx: OrgTx, projectId: string, viewer: Viewer): Promise<RuleReasons> {
  const check = await readCheck(tx, { projectId })
  const hidden = await hiddenFrom(tx, projectId, viewer)
  const states = await tx.named('specs.rule_reasons.numbers')<{ state: RuleReasonState; n: number }>`with ${STATES(tx, projectId, hidden, { isToCount: true })} select state, count(*)::int as n from states group by state`
  const of = (state: RuleReasonState) => states.find((s) => s.state === state)?.n ?? 0
  const [wishes] = await tx.named('specs.rule_reasons.wish_numbers')<RuleReasons['wishes']>`
    select count(*) filter (where w.kind = 'ticket')::int as tickets, count(*) filter (where w.kind = 'request')::int as requests, count(*) filter (where w.kind = 'change')::int as changes,
      count(*) filter (where w.kind <> 'change' and ${FIT_NONE(tx)})::int as "fitNone"
    from rule_wishes w where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.gone_at is null and not w.is_part and ${SEEN(tx, hidden)}`
  const person = await peopleOf(tx, [check?.startedBy])
  const startedBy = person(check?.startedBy)
  const works = check !== null && worksByItself(check)
  const notRead = check && check.state !== 'reading' ? (await repositoriesOf(tx, projectId)).filter((r) => r.state === 'failed' && !hidden.repositories.has(r.repositoryId)) : []
  const names = await repositoryNames(tx, notRead.map((r) => r.repositoryId))
  const lines = check?.state === 'reading' && check.turn === 'lines' ? await linesRead(tx, projectId) : null
  const waiting = of('waiting')
  const may = viewer.enabled && viewer.mayEdit
  return {
    check: check && {
      state: check.state,
      pause: check.pause,
      error: check.pause === null ? null : check.error,
      budgetUsd: check.budgetUsd,
      spentUsd: check.spentUsd,
      follows: check.follows,
      startedAt: check.startedAt.toISOString(),
      startedBy: startedBy && { id: startedBy.id, name: startedBy.name?.slice(0, 200) ?? null },
      endedAt: iso(check.endedAt),
      notRead: notRead.map((r) => ({ repository: names.get(r.repositoryId)?.fullName ?? '', error: r.error! })),
      lines,
    },
    rules: { all: states.reduce((n, s) => n + s.n, 0), kept: of('kept'), reason: of('reason'), maybe: of('maybe'), none: of('none'), waiting },
    wishes: wishes!,
    estimate: estimateOf(waiting, check ? await jobCosts(tx, check.id) : [], await sortingPrice(tx, projectId)),
    enabled: viewer.enabled,
    allowed: !may ? [] : [...(works ? (['stop'] as const) : (['compare'] as const)), 'decide'],
  }
}

interface RepositoryName {
  fullName: string
  provider: string | null
  htmlUrl: string | null
}
async function repositoryNames(tx: OrgTx, ids: readonly string[]): Promise<Map<string, RepositoryName>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.rule_reasons.repository_names')<RepositoryName & { id: string }>`
    select c.id, r.full_name as "fullName", r.provider, ${repositoryUrlSql(tx)} as "htmlUrl" from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.id = any(${uuidArray([...new Set(ids)])}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

interface ShownWish {
  id: string
  kind: RuleWish['kind']
  key: string
  name: string
  title: string
  outcome: RuleWish['outcome']
  on: string | null
  done: string | null
  url: string | null
  fileId: string | null
  fileName: string | null
  repositoryId: string | null
  gone: boolean
  digest: string
}
/** What people see of these wishes, by id. */
export async function shownWishes(tx: OrgTx, ids: readonly string[]): Promise<Map<string, { wish: RuleWish; digest: string; key: string; repositoryId: string | null }>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.rule_reasons.wishes_shown')<ShownWish>`
    select w.id, w.kind, w.key, w.name, w.title, w.outcome, to_char(w.asked_on, 'YYYY-MM-DD') as on, to_char(w.done_on, 'YYYY-MM-DD') as done, w.url, w.file_id as "fileId", f.name as "fileName",
      w.repository_id as "repositoryId", w.gone_at is not null as gone, w.digest
    from rule_wishes w left join knowledge_files f on f.org_id = w.org_id and f.id = w.file_id where w.org_id = ${tx.orgId} and w.id = any(${uuidArray([...new Set(ids)])}::uuid[])`
  const repositories = await repositoryNames(tx, rows.flatMap((r) => r.repositoryId ?? []))
  return new Map(
    rows.map((r) => {
      const repository = r.repositoryId === null ? null : (repositories.get(r.repositoryId) ?? null)
      const url = r.url ?? (r.kind === 'change' && repository ? commitPage(repository as Parameters<typeof commitPage>[0], r.key) : null)
      return [
        r.id,
        {
          wish: { id: r.id, kind: r.kind, name: r.name, title: r.title, outcome: r.outcome, on: r.on, done: r.done, url, file: r.fileId === null ? null : { id: r.fileId, name: (r.fileName ?? '').slice(0, 500) }, repository: repository?.fullName ?? null, gone: r.gone },
          digest: r.digest,
          key: r.key,
          repositoryId: r.repositoryId,
        },
      ]
    }),
  )
}

interface ShownPair {
  id: string
  ruleId: string
  wishId: string
  fit: number | null
  words: string[]
  files: string[]
  lines: boolean
  days: number | null
  quote: string | null
  ruleKey: string
  wishDigest: string
  decision: RuleReasonPair['decision']
  decidedBy: string | null
  decidedAt: Date | null
  textKey: string
}
const PAIR = (tx: OrgTx) => tx.fragment`
  p.id, p.rule_id as "ruleId", p.wish_id as "wishId", p.fit, p.words, p.files, p.lines, p.days, p.quote, p.rule_key as "ruleKey", p.wish_digest as "wishDigest", p.decision, p.decided_by as "decidedBy", p.decided_at as "decidedAt"`

async function pairsJson(tx: OrgTx, pairs: readonly ShownPair[], hidden: Hidden): Promise<Map<string, RuleReasonPair>> {
  const wishes = await shownWishes(tx, pairs.map((p) => p.wishId))
  const person = await peopleOf(tx, pairs.map((p) => p.decidedBy))
  return new Map(
    pairs.flatMap((p) => {
      const of = wishes.get(p.wishId)
      if (!of) return []
      const by = person(p.decidedBy)
      const files = p.files.flatMap((f) => {
        const at = f.indexOf(':')
        return hidden.repositories.has(f.slice(0, at)) ? [] : [f.slice(at + 1).split(/[/\\]/).at(-1)!.slice(0, 300)]
      })
      const json: RuleReasonPair = {
        wish: of.wish,
        fit: p.fit,
        words: p.words,
        files: [...new Set(files)],
        lines: p.lines,
        days: p.days,
        quote: p.quote,
        outdated: p.fit !== null && (p.ruleKey !== p.textKey || p.wishDigest !== of.digest),
        decision: p.decision,
        decidedBy: by && { id: by.id, name: by.name?.slice(0, 200) ?? null },
        decidedAt: iso(p.decidedAt),
      }
      return [[p.id, json] as const]
    }),
  )
}

const invalidCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
const cursorOf = (values: readonly unknown[]) => Buffer.from(JSON.stringify(values)).toString('base64url')
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
function valuesOf(cursor: string): unknown[] {
  try {
    const values: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (Array.isArray(values)) return values as unknown[]
  } catch {
    // answered below
  }
  throw invalidCursor()
}
/** A text as a pattern of `ilike`: its own signs mean nothing. */
const like = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

interface StateRow {
  id: string
  documentId: string
  ref: string | null
  anchor: string | null
  text: string
  position: number
  title: string
  slug: string
  bestId: string | null
  others: number
  state: RuleReasonState
  textKey: string
}
const STATE_ROW = (tx: OrgTx) => tx.fragment`
  s.id, s.document_id as "documentId", s.ref, s.anchor, s.text, s.position, s.title, s.slug, s.best_id as "bestId", s.others, s.state, s.text_key as "textKey"`

/** The rules by feature and place; `most`: of one page, or all of them for a report. */
export async function ruleReasonRows(tx: OrgTx, projectId: string, viewer: Viewer, query: ListRuleReasonsQuery, most: number = L.page): Promise<RuleReasonRows> {
  const hidden = await hiddenFrom(tx, projectId, viewer)
  let after: { title: string; documentId: string; position: number; id: string } | null = null
  if (query.cursor !== undefined) {
    const [title, documentId, position, id] = valuesOf(query.cursor)
    if (typeof title !== 'string' || title.includes('\0') || typeof documentId !== 'string' || !UUID.test(documentId) || !Number.isSafeInteger(position) || Math.abs(position as number) > 2 ** 31 - 1 || typeof id !== 'string' || !UUID.test(id)) throw invalidCursor()
    after = { title, documentId, position: position as number, id }
  }
  const search = query.search ? like(query.search.replaceAll('\0', '')) : null
  const rows = await tx.named('specs.rule_reasons.page')<StateRow>`
    with ${STATES(tx, projectId, hidden, { documentId: query.documentId ?? null })}
    select ${STATE_ROW(tx)} from states s
    where (${query.state ?? null}::text is null or s.state = ${query.state ?? null} or (${query.state === 'fits'} and s.state in ('kept', 'reason'))) and (${search}::text is null or s.text ilike ${search} or s.ref ilike ${search} or s.title ilike ${search}
        or exists (select 1 from fitting f join pairs p on p.id = f.id join rule_wishes w on w.org_id = p.org_id and w.id = p.wish_id where f.rule_id = s.id and w.name || ' ' || w.title ilike ${search}))
      and (${after === null} or (s.title collate "C", s.document_id, s.position, s.id) > (${after?.title ?? ''}::text collate "C", ${after?.documentId ?? null}::uuid, ${after?.position ?? 0}::int, ${after?.id ?? null}::uuid))
    order by s.title collate "C", s.document_id, s.position, s.id limit ${most + 1}`
  const page = rows.slice(0, most)
  const last = page.at(-1)
  return { rules: await rowsJson(tx, page, hidden), nextCursor: rows.length > page.length && last ? cursorOf([last.title, last.documentId, last.position, last.id]) : null }
}

async function rowsJson(tx: OrgTx, rows: readonly StateRow[], hidden: Hidden): Promise<RuleReasonRow[]> {
  const keys = new Map(rows.map((r) => [r.id, r.textKey]))
  const best = await tx.named('specs.rule_reasons.best')<Omit<ShownPair, 'textKey'>>`select ${PAIR(tx)} from rule_reason_pairs p where p.org_id = ${tx.orgId} and p.id = any(${uuidArray(rows.flatMap((r) => r.bestId ?? []))}::uuid[])`
  // what was asked for and decided against is worth a line: nobody has to ask it again
  const dropped = await tx.named('specs.rule_reasons.dropped')<{ ruleId: string; wishId: string }>`
    select distinct on (p.rule_id) p.rule_id as "ruleId", p.wish_id as "wishId" from rule_reason_pairs p join rule_wishes w on w.org_id = p.org_id and w.id = p.wish_id
    where p.org_id = ${tx.orgId} and p.rule_id = any(${uuidArray(rows.map((r) => r.id))}::uuid[]) and w.outcome = 'dropped' and p.fit >= ${RULE_FIT.maybe} and p.decision is null and ${SEEN(tx, hidden)}
    order by p.rule_id, p.fit desc, p.score desc, p.id`
  const pairs = await pairsJson(tx, best.map((p) => ({ ...p, textKey: keys.get(p.ruleId)! })), hidden)
  const wishes = await shownWishes(tx, dropped.map((d) => d.wishId))
  const droppedOf = new Map(dropped.map((d) => [d.ruleId, wishes.get(d.wishId)?.wish ?? null]))
  return rows.map((r) => ({
    ruleId: r.id,
    documentId: r.documentId,
    feature: r.title,
    slug: r.slug,
    ref: r.ref,
    anchor: r.anchor,
    text: r.text,
    state: r.state,
    best: r.bestId === null ? null : (pairs.get(r.bestId) ?? null),
    others: r.others,
    dropped: droppedOf.get(r.id) ?? null,
  }))
}

/** Everything that was compared with these rules and is worth a look, in the order of the ids; those that are not in a text any more are left out. */
export async function reasonsOfRules(tx: OrgTx, projectId: string, viewer: Pick<Viewer, 'userId' | 'readable'>, ruleIds: readonly string[]): Promise<RuleReasonsOfRule[]> {
  const hidden = await hiddenFrom(tx, projectId, viewer)
  const ids = uuidArray([...new Set(ruleIds)])
  const documents = await tx.named('specs.rule_reasons.documents')<{ id: string }>`select distinct document_id as id from feature_rules where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${ids}::uuid[])`
  const one = documents.length === 1 ? documents[0]!.id : null
  const rows = await tx.named('specs.rule_reasons.of_rules')<StateRow & { since: string | null }>`
    with ${STATES(tx, projectId, hidden, { documentId: one })}
    select ${STATE_ROW(tx)}, (select to_char(r.since, 'YYYY-MM-DD') from rule_reason_rules r where r.org_id = ${tx.orgId} and r.rule_id = s.id) as since from states s where s.id = any(${ids}::uuid[])`
  const keys = new Map(rows.map((r) => [r.id, r.textKey]))
  const pairs = await tx.named('specs.rule_reasons.pairs_of_rules')<Omit<ShownPair, 'textKey'>>`
    select ${PAIR(tx)} from rule_reason_pairs p join rule_wishes w on w.org_id = p.org_id and w.id = p.wish_id
    where p.org_id = ${tx.orgId} and p.rule_id = any(${ids}::uuid[]) and (p.fit >= ${RULE_FIT.maybe} or p.decision is not null) and ${SEEN(tx, hidden)}
    order by p.decision = 'kept' desc nulls last, p.decision = 'refused' nulls first, w.outcome = 'dropped', p.fit desc nulls last, p.score desc, p.id`
  const shown = await pairsJson(tx, pairs.flatMap((p) => (keys.has(p.ruleId) ? [{ ...p, textKey: keys.get(p.ruleId)! }] : [])), hidden)
  const byId = new Map(rows.map((r) => [r.id, r]))
  return [...new Set(ruleIds)].flatMap((id) => {
    const r = byId.get(id)
    if (!r) return []
    return [{ ruleId: r.id, documentId: r.documentId, feature: r.title, slug: r.slug, ref: r.ref, anchor: r.anchor, text: r.text, state: r.state, since: r.since, pairs: pairs.flatMap((p) => (p.ruleId === id ? (shown.get(p.id) ?? []) : [])) }]
  })
}

/** The reason of a rule, for the places where its text stands. */
export interface BestReason extends Pick<RuleReasonsOfRule, 'ruleId' | 'documentId' | 'feature' | 'ref' | 'text'>, Pick<RuleReasonPair, 'wish' | 'fit' | 'quote'> {
  /** `kept`: a person said so. `reason`: it was compared, and nobody looked at it. */
  state: 'kept' | 'reason'
}
/**
 * The reasons of these rules, for a text that others read too. `forEverybody`: whoever reads the documents, so nothing of a file that only some
 * may open. Where the organisation shows code only to who may open its repository, no merged work is named: who that is, only the host can say.
 */
export async function bestReasons(tx: OrgTx, projectId: string, who: { userId: string; forEverybody?: true }, of: { ruleIds: readonly string[] } | { documentIds: readonly string[] }): Promise<BestReason[]> {
  const readable = (await isReadByPerson(tx)) ? new Set<string>() : null
  const hidden = await hiddenFrom(tx, projectId, { userId: who.userId, readable })
  if (who.forEverybody) {
    const closed = await tx.named('specs.rule_reasons.files_of_some')<{ id: string }>`
      select distinct w.file_id as id from rule_wishes w where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.file_id is not null
        and not exists (select 1 from knowledge_files f where f.org_id = w.org_id and f.id = w.file_id and f.access_state = 'open' and f.only_opened_by is null)`
    hidden.files.push(...closed.map((f) => f.id))
  }
  const [column, ids] = 'ruleIds' in of ? [tx.fragment`s.id`, of.ruleIds] : [tx.fragment`s.document_id`, of.documentIds]
  const rows = await tx.named('specs.rule_reasons.best_of')<StateRow>`
    with ${STATES(tx, projectId, hidden)}
    select ${STATE_ROW(tx)} from states s where s.state in ('kept', 'reason') and ${column} = any(${uuidArray([...new Set(ids)])}::uuid[]) order by s.title collate "C", s.document_id, s.position, s.id`
  const pairs = new Map(
    (await tx.named('specs.rule_reasons.best_pairs')<{ id: string; wishId: string; fit: number | null; quote: string | null }>`
      select id, wish_id as "wishId", fit, quote from rule_reason_pairs where org_id = ${tx.orgId} and id = any(${uuidArray(rows.flatMap((r) => r.bestId ?? []))}::uuid[])`).map((p) => [p.id, p]),
  )
  const wishes = await shownWishes(tx, [...pairs.values()].map((p) => p.wishId))
  return rows.flatMap((r) => {
    const pair = pairs.get(r.bestId ?? '')
    const wish = pair && wishes.get(pair.wishId)?.wish
    return wish ? [{ ruleId: r.id, documentId: r.documentId, feature: r.title, ref: r.ref, text: r.text, state: r.state as BestReason['state'], wish, fit: pair.fit, quote: pair.quote }] : []
  })
}

/** Tickets and change requests that fit no rule, those asked for last first: often a feature that nobody wrote down. */
export async function wishesWithoutRule(tx: OrgTx, projectId: string, viewer: Viewer, query: ListRuleWishesQuery, most: number = L.page): Promise<RuleWishRows> {
  const hidden = await hiddenFrom(tx, projectId, viewer)
  let after: { on: string; id: string } | null = null
  if (query.cursor !== undefined) {
    const [on, id] = valuesOf(query.cursor)
    if (typeof on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(on) || Number.isNaN(Date.parse(on)) || typeof id !== 'string' || !UUID.test(id)) throw invalidCursor()
    after = { on, id }
  }
  const search = query.search ? like(query.search.replaceAll('\0', '')) : null
  const rows = await tx.named('specs.rule_reasons.without_rule')<{ id: string; on: string }>`
    select w.id, to_char(coalesce(w.asked_on, date '1970-01-01'), 'YYYY-MM-DD') as on from rule_wishes w
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and ${query.kind ? tx.fragment`w.kind = ${query.kind}` : tx.fragment`w.kind <> 'change'`} and ${FIT_NONE(tx)} and ${SEEN(tx, hidden)}
      and (${search}::text is null or w.title ilike ${search} or w.name ilike ${search})
      and (${after === null} or (coalesce(w.asked_on, date '1970-01-01'), w.id) < (${after?.on ?? null}::date, ${after?.id ?? null}::uuid))
    order by coalesce(w.asked_on, date '1970-01-01') desc, w.id desc limit ${most + 1}`
  const page = rows.slice(0, most)
  const wishes = await shownWishes(tx, page.map((r) => r.id))
  const nearest = await tx.named('specs.rule_reasons.nearest')<{ wishId: string; ruleId: string; documentId: string; slug: string; ref: string | null; text: string; fit: number }>`
    select distinct on (p.wish_id) p.wish_id as "wishId", f.id as "ruleId", f.document_id as "documentId", d.name as slug, f.ref, f.text, p.fit from rule_reason_pairs p
      join feature_rules f on f.org_id = p.org_id and f.id = p.rule_id and f.gone_at is null join spec_documents d on d.org_id = f.org_id and d.id = f.document_id
    where p.org_id = ${tx.orgId} and p.wish_id = any(${uuidArray(page.map((r) => r.id))}::uuid[]) and p.decision is null and p.fit between 20 and ${RULE_FIT.maybe - 1} order by p.wish_id, p.fit desc, p.score desc, p.id`
  const near = new Map(nearest.map((n) => [n.wishId, n]))
  const last = page.at(-1)
  return {
    wishes: page.flatMap((r) => {
      const of = wishes.get(r.id)
      const n = near.get(r.id)
      return of ? [{ wish: of.wish, nearest: n ? { ruleId: n.ruleId, documentId: n.documentId, slug: n.slug, ref: n.ref, anchor: n.ref, text: n.text, fit: n.fit } : null }] : []
    }),
    nextCursor: rows.length > page.length && last ? cursorOf([last.on, last.id]) : null,
  }
}
