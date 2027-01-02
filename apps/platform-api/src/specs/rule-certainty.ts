/**
 * RUL-2: how far each rule of a feature document can be relied on (`@nexgile/spec-model/rule-certainty`): `read` in the
 * code, `concluded` by the agent, `observed` on a screen, `confirmed` by a person, or `without_evidence`
 * (docs/specs/rule-evidence.md).
 *
 * The state is stored nowhere. `CERTAINTY` works it out from what is stored beside the rule, and every page, report and
 * answer reads it from there, so that their numbers are the same:
 *
 * - **confirmed**: the rule's words are those a person confirmed (`feature_rules.confirmed_key`, `rule-confirmations.ts`);
 * - **concluded**: the agent named a conclusion for these words, a source of the kind `conclusion`;
 * - **read**: lines of code were named for these words and compared with their file. A push that changes them later
 *   (`changed`, `gone`) leaves the rule read, with a mark: it was read at that commit. Lines that no host has compared
 *   yet, or that turned out wrong, show nothing, and nor do those of a test that is switched off (DBR-7);
 * - **observed** (DBR-10): somebody saw it on a screen of a program whose source is lost, a source of the kind
 *   `observation` for these words. Lines of code that say the same count more;
 * - else **without evidence**.
 *
 * What counts are the words without spaces and case (`wordingKey`): evidence that was named for "at most 5" says nothing
 * of "at most 7", whoever changed the text. Rules are matched with their sources by the id their line begins with (the
 * second line with an id is `REQ-BIL-014~2`, as in `sourceAnchorsOf`), so only a rule with an id is read or concluded.
 *
 * The title of a requirement that has criteria is no statement of its own (DPH-1): its criteria say what holds (`HOLDS`). It is in no state
 * and in no count, nobody confirms or checks it, and what was named for it stays with it.
 *
 * The callers check the kill switch `specs.rule_certainty`.
 */
import { wholeProject, type OrgTx, type SqlFragment } from '@nexgile/db'
import { OLD_SPEC_LIMITS, type FeatureRuleCertainty, type RuleCertaintyCounts } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { countRules, type RuleCertainty } from '@nexgile/spec-model/rule-certainty'
import { uuidArray } from '../modules/storage/lifecycle.ts'
import { cutText } from './cut-text.ts'
import { fullDepthOf } from './full-depth.ts'

export const RULE_CERTAINTY_FLAG = 'specs.rule_certainty'

/** What two wordings of a rule share when only spaces and case differ, as the rows hold it. */
export const wordingKey = (text: string): string => new Bun.CryptoHasher('sha256').update(ruleKey(text.replaceAll('\u0000', ''))).digest('hex')

/** One rule as its row has it now, with its place among the sources of its document (null without an id, and once it left the text). */
export interface RuleOfNow {
  id: string
  documentId: string
  ref: string | null
  text: string
  textKey: string
  /** Its line is not in the text. */
  gone: boolean
  anchor: string | null
  /** DPH-1: the title of a requirement whose criteria say what holds. */
  hasCriteria: boolean
}

/** Rules by their ids (their documents read up to the text by the caller). */
export async function rulesOfNow(tx: OrgTx, ruleIds: readonly string[]): Promise<Map<string, RuleOfNow>> {
  if (ruleIds.length === 0) return new Map()
  const ids = tx.fragment`any(array(select value::uuid from jsonb_array_elements_text((${{ v: [...new Set(ruleIds)] }}::jsonb) -> 'v')))`
  const rows = await tx.named('specs.rule_certainty.now')<RuleOfNow>`
    with placed as materialized (${RULES(tx, tx.fragment`f.document_id = any(array(select document_id from feature_rules where org_id = ${tx.orgId} and id = ${ids}))`)})
    select g.id, g.document_id as "documentId", g.ref, g.text, coalesce(g.text_key, '') as "textKey", g.gone_at is not null as gone, r.anchor, g.has_criteria as "hasCriteria"
    from feature_rules g left join placed r on r.id = g.id
    where g.org_id = ${tx.orgId} and g.id = ${ids}`
  return new Map(rows.map((r) => [r.id, { ...r, textKey: r.textKey || wordingKey(r.text) }]))
}

/** Whether a rule (`f`: its row, or one of `RULES`) says something that holds by itself: every rule but the title of a requirement whose criteria say it. */
export const HOLDS = (tx: OrgTx, f: SqlFragment) => tx.fragment`not ${f}.has_criteria`

/**
 * The rules in the text of the documents that `which` picks (`f` is a row of `feature_rules`), each with its place among the sources.
 *
 * `offset 0` keeps it a step of its own, and `anchor` a column of it. Without that PostgreSQL writes how `anchor` is put together into
 * each comparison with it, and under row-level security a comparison that calls a function that is not leakproof looks up no index: all
 * sources of the document are then gone through for each of its rules, which took 0.6 s for 8,420 rules.
 */
export const RULES = (tx: OrgTx, which: ReturnType<OrgTx['fragment']>) => tx.fragment`
  select n.*, case when n.ref is null then null when n.nth = 1 then n.ref else n.ref || '~' || n.nth end as anchor
  from (
    select f.id, f.document_id, f.ref, f.text, f.section, f.heading, f.position, f.text_key, f.confirmed_at, f.confirmed_by, f.confirmed_expert, f.confirmed_text, f.confirmed_key, f.read_text, f.kind, f.requirement_id, f.has_criteria,
           row_number() over (partition by f.document_id, f.ref order by f.position, f.id) as nth
    from feature_rules f where f.org_id = ${tx.orgId} and f.gone_at is null and ${which}
  ) n offset 0`

/**
 * The keys of the words that the rules of these documents have now, by document and number, for a left join as `w` with a row `s` of
 * `requirement_sources` (`WORDS_OF`), and whether `s` was named for words that its rule no longer has (`NAMED_FOR_EARLIER`). A place that
 * is no rule of a feature, and a rule without a key, say nothing about that. The rules are read once: as a part of the join, PostgreSQL
 * goes through all of them again for each source while its statistics do not know rows that were just written.
 */
export const WORDS_OF_RULES = (tx: OrgTx, documentIds: SqlFragment) => tx.fragment`(
  with words as materialized (
    select f.document_id, f.ref, array_agg(f.text_key) as keys from feature_rules f
    where f.org_id = ${tx.orgId} and f.gone_at is null and f.document_id = any(array(${documentIds})) group by f.document_id, f.ref
  ) select * from words)`
export const WORDS_OF = (tx: OrgTx, s: SqlFragment) => tx.fragment`w.document_id = ${s}.document_id and w.ref = split_part(${s}.anchor, '~', 1)`
export const NAMED_FOR_EARLIER = (tx: OrgTx, s: SqlFragment) => tx.fragment`coalesce(${s}.wording_key <> all(w.keys), false)`

/**
 * The code that is named for the rules of these documents, for a `with`: `sources` (one `requirement_sources` each) and `code` (its
 * `requirement_source_code`). To be joined with `RULES`, by document and anchor. Each table is read once: joined directly, PostgreSQL
 * goes through all code of the organisation again for each rule while its statistics do not know rows that were just written, and
 * that takes more than a statement may.
 */
export const CODE_OF_RULES = (tx: OrgTx, documentIds: readonly string[]) => tx.fragment`
  sources as materialized (
    select s.id, s.document_id, s.anchor, s.wording_key, s.created_at, s.activated_at from requirement_sources s
    where s.org_id = ${tx.orgId} and s.document_id = any(${uuidArray([...documentIds])}::uuid[]) and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null
  ), code as materialized (
    select x.* from requirement_source_code x where x.org_id = ${tx.orgId} and x.source_id = any(array(select id from sources))
  )`

/**
 * The newest conclusion for the words of `r` (`c`), the lines of code named for it (`e`), and what was seen of it on a screen (`o`).
 *
 * The code is looked up for the sources of the rule, never the other way round (`offset 0`). Left to choose while its statistics knew a few
 * rows, PostgreSQL went through all sources again for each line of code and that for each rule: 12 s in place of 0.04 s for 300 rules (WLK-4).
 */
const BASIS = (tx: OrgTx) => tx.fragment`
  left join lateral (
    select s.quote as reason from requirement_sources s
    where s.org_id = ${tx.orgId} and s.document_id = r.document_id and s.anchor = r.anchor and s.kind = 'conclusion'
      and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null and (s.wording_key is null or s.wording_key = r.text_key)
    order by s.activated_at desc, s.id desc limit 1
  ) c on true
  left join lateral (
    select count(*)::int as pieces,
           count(*) filter (where x.state = 'unchecked')::int as unchecked,
           count(*) filter (where x.state in ('changed', 'gone'))::int as changed,
           count(*) filter (where s.wording_key <> r.text_key)::int as earlier,
           -- lines that somebody said "Still right" of are other lines than those that were named
           md5(coalesce(string_agg(s.id::text || case when s.confirmed_at is null then '' else '@' || round(extract(epoch from s.confirmed_at) * 1000)::bigint end
             || case when x.state in ('changed', 'gone') then '!' else '' end || case when x.test_state = 'off' then '-' else '' end, ',' order by s.id), '')) as evidence_key,
           count(*) filter (where x.test_state is not null)::int as tests,
           count(*) filter (where x.test_state = 'off')::int as "testsOff",
           -- lines of the code itself, for the words of now: those of an earlier wording show nothing of these
           count(*) filter (where x.test_state is null and x.state <> 'wrong' and (s.wording_key is null or s.wording_key = r.text_key))::int as routines,
           count(*) filter (where x.state in ('checked', 'changed', 'gone') and x.test_state is distinct from 'off' and (s.wording_key is null or s.wording_key = r.text_key))::int as holds
    from (
      select s.id, s.wording_key, s.confirmed_at from requirement_sources s
      where s.org_id = ${tx.orgId} and s.document_id = r.document_id and s.anchor = r.anchor and s.kind = 'code'
        and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null offset 0
    ) s cross join lateral (select x.state, x.test_state from requirement_source_code x where x.org_id = ${tx.orgId} and x.source_id = s.id offset 0) x
  ) e on true
  left join lateral (
    select coalesce(s.quote, s.label, '') as seen from requirement_sources s
    where s.org_id = ${tx.orgId} and s.document_id = r.document_id and s.anchor = r.anchor and s.kind = 'observation'
      and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null and (s.wording_key is null or s.wording_key = r.text_key)
    order by s.activated_at desc, s.id desc limit 1
  ) o on true`

/** `BASIS` of rules whose documents have no evidence at all. */
const NO_BASIS = (tx: OrgTx) => tx.fragment`cross join (select null::text as reason) c cross join (select 0 as holds) e cross join (select null::text as seen) o`

/** The one place that says which state a rule is in. */
const CERTAINTY = (tx: OrgTx) => tx.fragment`
  case when r.confirmed_key = r.text_key then 'confirmed' when c.reason is not null then 'concluded' when e.holds > 0 then 'read' when o.seen is not null then 'observed' else 'without_evidence' end`

/** Why an agent concluded the rule, or what was seen of an observed one. */
const REASON = (tx: OrgTx) => tx.fragment`case ${CERTAINTY(tx)} when 'concluded' then c.reason when 'observed' then nullif(o.seen, '') end`

/** DPH-4: how many sources of `r` are neither code nor what an agent or a person said of the rule itself. */
const TOLD = (tx: OrgTx) => tx.fragment`(
  select count(*)::int from requirement_sources s
  where s.org_id = ${tx.orgId} and s.document_id = r.document_id and s.anchor = r.anchor and s.kind not in ('code', 'conclusion', 'observation', 'open_point')
    and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null)`

/** How far one rule can be relied on, as its row and its sources say. */
export interface RuleCertaintyRow {
  id: string
  documentId: string
  ref: string | null
  text: string
  state: RuleCertainty
  /** Of a concluded rule why, and of an observed one what was seen. */
  reason: string | null
  confirmedAt: Date | null
  confirmedBy: string | null
  confirmedByName: string | null
  /** EAS-6: who said so, where `confirmedBy` vouches for somebody without an account. */
  confirmedExpert: string | null
  confirmedText: string | null
  pieces: number
  unchecked: number
  changed: number
  earlier: number
  /** Of `pieces`: those that are a test's, and those of a test that is switched off. */
  tests: number
  testsOff: number
  /** The words it has now rest on tests alone: no line of the code that does it is named for them. */
  onlyTests: boolean
  /** What it said when the lines were named, while none are named for the words it has now. */
  readText: string | null
  /** DPH-4: in full depth, how many files, tickets, answers and other things that are no code are named for it. */
  told: number
}

/** Every rule in the text of one feature that says what holds (`HOLDS`; its rows read up to the text by the caller, `syncFeatureRules`), in its order. */
export async function rulesOfFeature(tx: OrgTx, documentId: string): Promise<RuleCertaintyRow[]> {
  return tx.named('specs.rule_certainty.rules')<RuleCertaintyRow>`
    select r.id, r.document_id as "documentId", r.ref, r.text, ${CERTAINTY(tx)} as state, ${REASON(tx)} as reason,
           r.confirmed_at as "confirmedAt", r.confirmed_by as "confirmedBy", left(u.display_name, 200) as "confirmedByName", r.confirmed_expert as "confirmedExpert", r.confirmed_text as "confirmedText",
           e.pieces, e.unchecked, e.changed, e.earlier, e.tests, e."testsOff", e.holds > 0 and e.routines = 0 as "onlyTests",
           case when e.earlier > 0 and e.earlier = e.pieces then r.read_text end as "readText",
           ${fullDepthOf(tx.orgId) ? TOLD(tx) : tx.fragment`0`} as told
    from (${RULES(tx, tx.fragment`f.document_id = ${documentId}`)}) r ${BASIS(tx)}
    left join users u on u.id = r.confirmed_by
    where ${HOLDS(tx, tx.fragment`r`)}
    order by r.position, r.id`
}

/** A rule in the text of a feature, as a check of it needs it (RUL-3). */
export interface CheckableRule {
  id: string
  documentId: string
  ref: string | null
  /** Its place among the document's sources; null for a rule without an id. */
  anchor: string | null
  text: string
  textKey: string
  section: 'requirements' | 'behaviour'
  heading: string | null
  position: number
  state: RuleCertainty
  reason: string | null
  pieces: number
  /** What lines of code are named for it and which of them changed since: another key, other evidence. */
  evidenceKey: string
}

/**
 * The live features of a project. The reads of all its rules ask for them first and then say which documents they mean: as a condition on each rule,
 * PostgreSQL went through all documents again for each of 60,000 rules (20 s) while its statistics did not know rows that were just written (BIG-1).
 */
const liveFeatures = async (tx: OrgTx, projectId: string): Promise<string[]> =>
  (
    await tx.named('specs.rule_certainty.features')<{ id: string }>`
      select d.id from spec_documents d
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and d.retired_at is null and d.kind = 'feature' and d.spec_id is null`
  ).map((d) => d.id)
const OF_DOCUMENTS = (tx: OrgTx, ids: readonly string[]) => tx.fragment`f.document_id = any(${uuidArray(ids)}::uuid[])`

/** The rules of the project's live features, or of some of them, in the order of each document (read up to their texts by the caller). */
export async function checkableRules(tx: OrgTx, projectId: string, documentIds: readonly string[] | null = null): Promise<CheckableRule[]> {
  if (documentIds?.length === 0) return []
  const wanted = documentIds && new Set(documentIds)
  const features = (await liveFeatures(tx, projectId)).filter((id) => wanted?.has(id) ?? true)
  if (features.length === 0) return []
  return tx.named('specs.rule_certainty.checkable')<CheckableRule>`
    select r.id, r.document_id as "documentId", r.ref, r.anchor, r.text, r.text_key as "textKey", r.section, r.heading, r.position, ${CERTAINTY(tx)} as state, ${REASON(tx)} as reason,
           e.pieces, e.evidence_key as "evidenceKey"
    from (${RULES(tx, OF_DOCUMENTS(tx, features))}) r ${BASIS(tx)}
    where ${HOLDS(tx, tx.fragment`r`)}
    order by r.document_id, r.position, r.id`
}

/** What a rule says now, and whose confirmation it has: without what it rests on, which costs most of `checkableRules`. */
export interface RuleTextNow {
  id: string
  text: string
  textKey: string
  confirmedKey: string | null
  confirmedBy: string | null
  confirmedExpert: string | null
}

/** Of these rules the ones that `checkableRules` would name: they are in the text of a live feature. */
export async function ruleTextsNow(tx: OrgTx, projectId: string, ruleIds: readonly string[]): Promise<RuleTextNow[]> {
  if (ruleIds.length === 0) return []
  const features = await liveFeatures(tx, projectId)
  return tx.named('specs.rule_certainty.texts')<RuleTextNow>`
    select f.id, f.text, f.text_key as "textKey", f.confirmed_key as "confirmedKey", f.confirmed_by as "confirmedBy", f.confirmed_expert as "confirmedExpert"
    from feature_rules f
    where f.org_id = ${tx.orgId} and f.id = any(array(select unnest(${uuidArray(ruleIds)}::uuid[]))) and f.gone_at is null and ${OF_DOCUMENTS(tx, features)} and ${HOLDS(tx, tx.fragment`f`)}`
}

/** What a prompt or a brief calls uncertain: why an agent concluded a rule, or what was seen of it on a screen. */
export type Uncertain = { concluded: string } | { observed: string }

/** The rules of a feature that an agent concluded or that were seen only, each with the reason. */
export async function uncertainRules(tx: OrgTx, documentId: string): Promise<Map<string, Uncertain>> {
  const out = new Map<string, Uncertain>()
  for (const r of await rulesOfFeature(tx, documentId)) {
    if (r.state === 'concluded' && r.reason) out.set(r.id, { concluded: r.reason })
    if (r.state === 'observed') out.set(r.id, { observed: r.reason ?? r.text })
  }
  return out
}

/** A rule's state as the API answers it. */
export function certaintyOf(r: RuleCertaintyRow): FeatureRuleCertainty {
  return {
    state: r.state,
    reason: r.reason,
    confirmation:
      r.confirmedAt === null || r.confirmedText === null
        ? null
        : { at: r.confirmedAt.toISOString(), by: r.confirmedBy, byName: r.confirmedByName, ...(r.confirmedExpert === null ? {} : { expert: r.confirmedExpert }), text: r.confirmedText, current: r.state === 'confirmed' },
    evidence: { pieces: r.pieces, unchecked: r.unchecked, changed: r.changed, earlierWording: r.earlier, tests: r.tests, testsOff: r.testsOff, onlyTests: r.onlyTests, readText: r.readText, ...(r.told > 0 ? { told: r.told } : {}) },
  }
}

export const countsOf = (rows: ReadonlyArray<Pick<RuleCertaintyRow, 'state'>>): RuleCertaintyCounts => countRules(rows.map((r) => r.state))

/**
 * #2231: whether the project has no code, and nobody read or saw any of the rules counted here. Of a product that nobody built yet, "no code
 * named" says nothing, and it stood beside every criterion that a person wrote.
 */
export async function isWithoutCode(tx: OrgTx, projectId: string, { read, observed }: Pick<RuleCertaintyCounts, 'read' | 'observed'>): Promise<boolean> {
  if (read + observed > 0) return false
  const [found] = await tx.named('specs.rule_certainty.has_code')<{ has: boolean }>`
    select exists (select 1 from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id and r.removed_at is null where c.org_id = ${tx.orgId} and c.project_id = ${projectId}) as has`
  return found!.has === false
}

/**
 * How many rules of the project's features are in each state, and how many features have rules.
 *
 * Most features of a large project have no evidence, or none yet: only for the rules of the others it is looked for, one by one (BIG-1: 50,000
 * rules in 60 ms, not in 280).
 */
export async function projectRuleCounts(tx: OrgTx, projectId: string): Promise<{ features: number; counts: RuleCertaintyCounts }> {
  const features = await liveFeatures(tx, projectId)
  const sourced = new Set(
    (
      await tx.named('specs.rule_certainty.sourced')<{ id: string }>`
        select distinct s.document_id as id from requirement_sources s
        where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.kind in ('conclusion', 'code', 'observation') and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null`
    ).map((r) => r.id),
  )
  const counted = (ids: readonly string[], basis: SqlFragment) => tx.fragment`
    select r.document_id as "documentId", ${CERTAINTY(tx)} as state, count(*)::int as n
    from (${RULES(tx, OF_DOCUMENTS(tx, ids))}) r ${basis}
    where ${HOLDS(tx, tx.fragment`r`)}
    group by 1, 2`
  const rows = await tx.named('specs.rule_certainty.of_project')<{ documentId: string; state: RuleCertainty; n: number }>`
    ${counted(features.filter((id) => sourced.has(id)), BASIS(tx))} union all ${counted(features.filter((id) => !sourced.has(id)), NO_BASIS(tx))}`
  const counts = countRules([])
  for (const r of rows) {
    const one = countRules([r.state])
    for (const k of Object.keys(counts) as Array<keyof RuleCertaintyCounts>) counts[k] += one[k] * r.n
  }
  return { features: new Set(rows.map((r) => r.documentId)).size, counts }
}

/** Keeps what rules said when their code was read, now that they say something else: what the code still does, until lines are named for the new words. */
export async function keepReadWords(tx: OrgTx, documentId: string, rules: ReadonlyArray<{ id: string; text: string; key: string }>): Promise<void> {
  await tx.named('specs.rule_certainty.keep_read_words')`
    update feature_rules r set read_text = left(w.text, 4000)
    from jsonb_to_recordset(${[...rules]}::jsonb) as w(id uuid, text text, key text)
    where r.org_id = ${tx.orgId} and r.id = w.id and exists (
      select 1 from requirement_sources s where s.org_id = r.org_id and s.document_id = ${documentId} and s.kind = 'code' and s.wording_key = w.key and s.removed_at is null and s.activated_at is not null)`
}

/** A rule whose words are the same and whose key is another one, because its values are kept with it now. */
export interface RekeyedRule {
  id: string
  old: string
  key: string
  text: string
  /** Its id: with it only its own evidence moves, and not that of another rule that has the same words. */
  ref?: string | null
}

/**
 * What was said of the words of these rules is said of them still: their confirmations and checks, evidence, test cases, decisions, and what
 * they were compared with. For the whole project, whoever reads the document first: a person with a part of it sees few of these rows.
 */
export async function rekeyRules(tx: OrgTx, documentId: string, rules: readonly RekeyedRule[]): Promise<void> {
  await wholeProject(tx, () => rekeyWhole(tx, documentId, rules))
}

async function rekeyWhole(tx: OrgTx, documentId: string, rules: readonly RekeyedRule[]): Promise<void> {
  // the words that another rule of the project still has: what was said of them stays with it
  const taken = new Set(
    (
      await tx.named('specs.rule_certainty.rekey_taken')<{ key: string }>`
        select distinct o.text_key as key from spec_documents d join feature_rules o on o.org_id = d.org_id and o.project_id = d.project_id and o.gone_at is null
        where d.org_id = ${tx.orgId} and d.id = ${documentId} and o.text_key = any(${`{${[...new Set(rules.map((r) => r.old))].join(',')}}`}::text[])`
    ).map((r) => r.key),
  )
  const of = tx.fragment`jsonb_to_recordset(${rules.map((r) => ({ ...r, alone: !taken.has(r.old) }))}::jsonb) as n(id uuid, old text, key text, text text, ref text, alone boolean)`
  await tx.named('specs.rule_certainty.rekey_confirmed')`
    update feature_rules r set confirmed_key = n.key, confirmed_text = n.text from ${of} where r.org_id = ${tx.orgId} and r.id = n.id and r.confirmed_key = n.old`
  await tx.named('specs.rule_certainty.rekey_evidence')`
    update requirement_sources s set wording_key = n.key from ${of} where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.wording_key = n.old
      and (n.ref is null or s.anchor = n.ref or s.anchor like n.ref || '~%')`
  await tx.named('specs.rule_certainty.rekey_checks')`
    update rule_checks c set wording_key = n.key, wording = n.text from ${of} where c.org_id = ${tx.orgId} and c.rule_id = n.id and c.wording_key = n.old`
  await tx.named('specs.rule_certainty.rekey_tests')`
    update test_case_rules l set rule_key = n.key from ${of} where l.org_id = ${tx.orgId} and l.rule_id = n.id and l.rule_key = n.old`
  await tx.named('specs.rule_certainty.rekey_sightings')`
    update rule_sightings s set rule_key = n.key from ${of} where s.org_id = ${tx.orgId} and s.rule_id = n.id and s.rule_key = n.old`
  // the verdicts before the open points: a push that moves the lines of a rule takes them in this order too (`rule-verdicts/moved.ts`)
  // a recovery run reads rules that are in no document yet: it knows their words and no row of theirs, and is asked by those words
  await tx.named('specs.rule_certainty.rekey_verdicts')`
    update rule_verdicts v set before_key = case when v.before_key = n.old then n.key else v.before_key end, wording_key = case when v.wording_key = n.old then n.key else v.wording_key end
    from ${of} join spec_documents d on d.org_id = ${tx.orgId} and d.id = ${documentId}
    where v.org_id = d.org_id and v.project_id = d.project_id and (v.before_key = n.old or v.wording_key = n.old) and (n.alone or (v.document_id = d.id and v.rule_id = n.id))`
  await tx.named('specs.rule_certainty.rekey_points')`
    update open_points p set rule_key = n.key, rule_text = n.text from ${of} where p.org_id = ${tx.orgId} and p.rule_id = n.id and p.rule_key = n.old`
  // what was compared with the rule was compared with what it says (SOU-5)
  await tx.named('specs.rule_certainty.rekey_reasons')`
    update rule_reason_rules x set text_key = n.key from ${of} where x.org_id = ${tx.orgId} and x.rule_id = n.id and x.text_key = n.old`
  await tx.named('specs.rule_certainty.rekey_reason_pairs')`
    update rule_reason_pairs p set rule_key = n.key from ${of} where p.org_id = ${tx.orgId} and p.rule_id = n.id and p.rule_key = n.old`
  await tx.named('specs.rule_certainty.rekey_handbook')`
    update old_spec_rules o set text_key = n.key from ${of} where o.org_id = ${tx.orgId} and o.rule_id = n.id and o.text_key = n.old`
  const compared = new Set(
    (
      await tx.named('specs.rule_certainty.rekey_compared')<{ id: string }>`
        select distinct rule_id as id from old_spec_findings where org_id = ${tx.orgId} and rule_id = any(${uuidArray(rules.map((r) => r.id))}::uuid[])`
    ).map((r) => r.id),
  )
  if (compared.size > 0) {
    const quotes = rules.filter((r) => compared.has(r.id)).map((r) => ({ id: r.id, old: r.old, key: r.key, quote: cutText(redactSecretsInText(r.text), OLD_SPEC_LIMITS.quoteChars) }))
    await tx.named('specs.rule_certainty.rekey_differences')`
      update old_spec_findings x set now_keys = array_replace(x.now_keys, n.old, n.key), document_quote = n.quote
      from jsonb_to_recordset(${quotes}::jsonb) as n(id uuid, old text, key text, quote text) where x.org_id = ${tx.orgId} and x.rule_id = n.id and n.old = any(x.now_keys)`
  }
  await tx.named('specs.rule_certainty.rekey_decisions')`
    update old_spec_decisions x set now_keys = array_replace(x.now_keys, n.old, n.key) from ${of} where x.org_id = ${tx.orgId} and x.rule_id = n.id and n.old = any(x.now_keys)`
  await tx.named('specs.rule_certainty.rekey_comparisons')`
    update feature_comparison_cells c set text_key = n.key from ${of} where c.org_id = ${tx.orgId} and c.rule_id = n.id and c.text_key = n.old`
}

/** Somebody read the lines of a source beside what its rule says now, and said that they show it: they are named for those words from here on. */
export async function nameForWordsOfNow(tx: OrgTx, documentId: string, sourceId: string): Promise<void> {
  await tx.named('specs.rule_certainty.words_of_now')`
    update requirement_sources s set wording_key = r.text_key
    from (${RULES(tx, tx.fragment`f.document_id = ${documentId}`)}) r
    where s.org_id = ${tx.orgId} and s.id = ${sourceId} and s.document_id = r.document_id and s.anchor = r.anchor and s.kind = 'code' and r.text_key is not null`
}

/**
 * Evidence that was named before the words were kept with it (before RUL-2) is of the words the rule has when they are
 * read first. A reader of the rules calls this once for a document whose rows had no key yet.
 */
export async function keyOldEvidence(tx: OrgTx, documentIds: readonly string[]): Promise<void> {
  await tx.named('specs.rule_certainty.key_old')`
    update requirement_sources s set wording_key = r.text_key
    from (${RULES(tx, tx.fragment`f.document_id = any(${uuidArray(documentIds)}::uuid[])`)}) r
    where s.org_id = ${tx.orgId} and s.document_id = r.document_id and s.anchor = r.anchor and s.kind = 'code' and s.wording_key is null
      and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null`
}
