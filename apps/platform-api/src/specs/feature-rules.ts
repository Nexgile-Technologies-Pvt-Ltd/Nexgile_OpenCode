/**
 * The rules of the feature documents, and which spec changes which of them (IMP-3, migration 0165). A rule is a line
 * of a feature's **Requirements** or **Behaviour and rules** (`@nexgile/spec-model/feature-rules`); it has a row, so
 * that it stays the same rule while its words change. A criterion of a spec says which rule it changes, replaces or
 * removes (`spec_rule_changes`).
 *
 * - **Reading the rules** (`syncFeatureRules`): after each new revision of a feature document
 *   (`onDocumentMaterialized('features.rules')`) and before any answer about its rules when the rows are behind the
 *   text (`spec_documents.rules_revision`), under the document's row lock. The lines are matched to the rows by stable
 *   id, by words and by likeness (`matchFeatureRules`). What a line became in the page's new form is known (new-form.ts).
 * - **A requirement in full depth** (DPH-1, migration 0581): the row of its title and the rows of its criteria say what they are
 *   (`kind`), and to which requirement a criterion belongs. The title of a requirement that has criteria is a row like
 *   every other, but it says nothing that holds by itself: it is not counted, checked, tested or compared (`has_criteria`).
 * - **Where a change stands** is worked out when it is read (`specRuleState`: workflow and work items), never stored.
 *   A deleted spec, and one whose work items were all canceled, leaves no mark on the feature.
 * - **Landing**: once a spec is finished, its change of a rule counts as live when the feature's text has it, that is,
 *   after a person accepted the update's suggestion or wrote it: the row gets `live_since` (when the spec was
 *   finished) and the spec, or, when its line is gone, `retired_at` with the reason and the spec. A finished spec
 *   whose change is not in the text yet keeps its mark (`finished`). When the feature update found nothing to change
 *   (`landUnchanged`), the words that are there are the new ones. A spec opened again takes its landings back
 *   (`reopenRuleChanges`): its rules are in work again.
 * - **A link follows its criterion**: when the spec's document is renumbered or reworded, the link stays with the
 *   sentence it was made on (`followRuleChangesInTx` in `rule-change-rows.ts`, in the transaction of the new text), and
 *   never moves to a neighbour that took the number. A criterion that is gone leaves its link without words.
 * - Links are written by people (`specs.document.edit`) or proposed by the drafting agent (`proposeRuleChanges`), and
 *   a proposal counts for nothing until a person accepts it. Each change is recorded with `recordSpecsEvent`
 *   (`specs.rule_change.*`: ids and codes, never a rule's words).
 * - RUL-2: each rule in the text is answered with how far it can be relied on (`rule-certainty.ts`), and each row keeps
 *   the key of its words (`text_key`), which evidence, conclusions and confirmations are compared with.
 * - The kill switch `specs.rule_states` gates the routes; the callers of the other functions check it.
 */
import { onlyReads, wholeProject, type Db, type OrgTx, type SpecRow } from '@nexgile/db'
import { FEATURE_RULE_LIMITS, type CreateRuleChangeBody, type FeatureRuleChange, type FeatureRuleList, type FeatureRuleView, type RuleCertaintyCounts, type RuleSpec, type SPECS_FEATURE_RULE_ROUTES, type SpecRuleChange, type SpecRuleChangeList, type UpdateRuleChangeBody } from '@nexgile/platform-client'
import { isTouchUp, kindOfRule, matchFeatureRules, ruleKey, ruleSimilarity, saysWording, specRuleState, wordingLanded, type FeatureRule, type FeatureRuleKind, type FeatureRuleSection, type RuleMatchInput, type RuleChangeAction, type SpecRuleState } from '@nexgile/spec-model/feature-rules'
import { writtenRuleId } from '@nexgile/spec-model/feature-rule-ids'
import { inNewWords } from '@nexgile/spec-model/new-form'
import { rulesWithValues, ruleWords } from '@nexgile/spec-model/rule-values'
import type { FinishItemStatus, FinishWorkflow } from '@nexgile/spec-model/features'
import { isMarked } from '@nexgile/spec-model/rule-certainty'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { Principal } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { refuseOverwriting } from '../http/meanwhile.ts'
import type { FlagKey } from '../flags/registry.ts'
import type { Logger } from '../observability/logger.ts'
import { allowedTestsActions } from '../testing/authz.ts'
import { RULE_TESTS_FLAG, TEST_CASE_RULES_FLAG, testsOfRules } from '../testing/rule-tests.ts'
import { criteriaTextOf } from '../testing/store.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { linkBroughtRequirements } from './brought-rules.ts'
import { priceOfQuestion } from './agent-jobs/token-price.ts'
import { documentActionsOf, effectiveRole, findLiveProject } from './authz.ts'
import { offDocumentMaterialized, onDocumentMaterialized } from './collab/materialize.ts'
import { actorOf, documentResource, OWN_AUDIT, READS, specResource, specsContext, traceProject, WRITES } from './http.ts'
import { movedToNewForm } from './new-form.ts'
import { ruleDecisions } from './open-points/behaviour-rows.ts'
import { criterionWords, isCriterionOf } from './rule-change-rows.ts'
import { certaintyOf, countsOf, isWithoutCode, keepReadWords, keyOldEvidence, projectRuleCounts, rekeyRules, RULE_CERTAINTY_FLAG, rulesOfFeature, uncertainRules, wordingKey, type RekeyedRule, type Uncertain } from './rule-certainty.ts'
import { retiredWith } from './retirement/store.ts'
import { noteRuleIds } from './rule-ids.ts'
import { handbookOfRules } from './old-specs/of-rules.ts'
import { codeChecksOf } from './rule-verdicts/marks.ts'
import { todayOfRules } from './code-today/pages.ts'
import { codeWrongOfRules } from './source-changes/known-differences.ts'
import { knownDifferencesShown } from './source-changes/switch.ts'
import { getSpecRow, limitReached, type SpecsChangeActor, type SpecsContext } from './store.ts'
import { movedTo, movedWords } from './word-changes/moved.ts'
import { uuidArray } from './work-items/rules.ts'
import { ofToday } from './past-work/today.ts'
import { nameOrder } from '../text-search/name-order.ts'

export const FEATURE_RULES_FLAG = 'specs.rule_states'
export const FEATURE_RULES_HANDLER = 'features.rules'

/** How long the row of a line deleted by hand is kept, so that an undo or a restored version finds the same rule. */
export const GONE_RULE_DAYS = 30

// ── rows ────────────────────────────────────────────────────────────────────

export interface FeatureRuleRow {
  id: string
  ref: string | null
  text: string
  section: FeatureRuleSection
  heading: string | null
  position: number
  liveSince: Date | null
  liveSpecId: string | null
  goneAt: Date | null
  retiredAt: Date | null
  retiredReason: string | null
  retiredSpecId: string | null
  replacedBy: string | null
  /** RUL-2: the key of its words; null for a row that was last read before there was one. */
  textKey: string | null
  /** DPH-1: null for a row that a release from before wrote; then it is a rule of one line. */
  kind: FeatureRuleKind | null
  /** Of a criterion: the row of its requirement. */
  requirementId: string | null
  /** Of a requirement: its criteria say what holds, not its title. */
  hasCriteria: boolean
}

export async function ruleRows(tx: OrgTx, documentId: string): Promise<FeatureRuleRow[]> {
  return tx.named('specs.feature_rules.rows')<FeatureRuleRow>`
    select id, ref, text, section, heading, position, live_since as "liveSince", live_spec_id as "liveSpecId", gone_at as "goneAt",
           retired_at as "retiredAt", retired_reason as "retiredReason", retired_spec_id as "retiredSpecId", replaced_by as "replacedBy", text_key as "textKey",
           kind, requirement_id as "requirementId", has_criteria as "hasCriteria"
    from feature_rules where org_id = ${tx.orgId} and document_id = ${documentId}
    order by (gone_at is not null), position, id`
}

interface LinkRow {
  id: string
  ruleId: string
  specId: string
  slug: string
  title: string
  criterionId: string
  /** The spec's document has no such criterion any more: another one may have its number. */
  criterionGone: boolean
  /** The words of the criterion when the text last had it, or those of the draft that nobody accepted yet. */
  criterionText: string
  action: RuleChangeAction
  reason: string | null
  status: 'proposed' | 'active'
  landedAt: Date | null
  source: SpecRuleChange['source']
  createdBy: string | null
  createdAt: Date
  workflow: FinishWorkflow
  statuses: FinishItemStatus[]
  finishedAt: Date | null
  finishCount: number
  deleted: boolean
}

/** A link with where its spec stands now. */
export interface RuleLink extends LinkRow {
  state: SpecRuleState
}

const LINK_COLUMNS = (tx: OrgTx) => tx.fragment`
  c.id, c.rule_id as "ruleId", c.spec_id as "specId", s.slug, s.title, c.criterion_id as "criterionId", c.criterion_gone_at is not null as "criterionGone", c.criterion_text as "criterionText", c.action, c.reason, c.status, c.landed_at as "landedAt",
  c.source, c.created_by as "createdBy", c.created_at as "createdAt", s.workflow, s.finished_at as "finishedAt", s.finish_count as "finishCount",
  s.deleted_at is not null as deleted,
  coalesce((select array_agg(distinct i.status) from work_items i where i.org_id = s.org_id and i.spec_id = s.id and ${ofToday(tx, 'i')}), '{}') as statuses`

const stateOf = (r: Pick<LinkRow, 'workflow' | 'statuses' | 'deleted' | 'finishCount'>): SpecRuleState =>
  specRuleState({ workflow: r.workflow, items: r.statuses.map((status) => ({ status })), deleted: r.deleted, finishCount: r.finishCount })

/** The accepted links to a document's rules, oldest first, each with where its spec stands. */
export async function linksOfDocument(tx: OrgTx, documentId: string): Promise<RuleLink[]> {
  const rows = await tx.named('specs.feature_rules.links')<LinkRow>`
    select ${LINK_COLUMNS(tx)}
    from spec_rule_changes c
    join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id and r.document_id = ${documentId}
    join specs s on s.org_id = c.org_id and s.id = c.spec_id
    where c.org_id = ${tx.orgId} and c.status = 'active'
    order by c.created_at, c.id`
  return rows.map((r) => ({ ...r, state: stateOf(r) }))
}

/** A finished spec's change that the feature's text does not have yet. Without its criterion the spec decided nothing. */
const isWaiting = (l: RuleLink) => l.state === 'finished' && l.landedAt === null && !l.criterionGone
/** A change that marks its rule: planned, in work, or finished and not in the text yet. */
export const isOpenChange = (l: RuleLink) => l.state === 'planned' || l.state === 'in_work' || isWaiting(l)

/** The words of the links' criteria now, by spec and criterion. */
export async function wordingsOf(tx: OrgTx, links: readonly Pick<RuleLink, 'specId'>[]): Promise<(link: LinkedCriterion) => string | null> {
  const texts = await criteriaTextOf(tx, [...new Set(links.map((l) => l.specId))])
  return (link) => wordsOf(texts.get(link.specId), link)
}

type LinkedCriterion = Pick<RuleLink, 'specId' | 'criterionId' | 'criterionGone' | 'criterionText'>
/** A link may be accepted before the suggestion with its criterion: the text has another one by that number then, or none. */
const wordsOf = (texts: ReadonlyMap<string, string> | undefined, link: Omit<LinkedCriterion, 'specId'>): string | null => {
  if (link.criterionGone) return null
  const inText = texts?.get(link.criterionId) ?? null
  return link.criterionText && !(inText !== null && isCriterionOf(link.criterionText, inText)) ? link.criterionText : inText
}

// ── reading the lines ───────────────────────────────────────────────────────

interface RuleWrite {
  id: string
  ref: string | null
  text: string
  section: FeatureRuleSection
  heading: string | null
  position: number
  live_since: string | null
  live_spec_id: string | null
  gone_at: string | null
  retired_at: string | null
  retired_reason: string | null
  retired_spec_id: string | null
  replaced_by: string | null
  text_key: string | null
  kind: FeatureRuleKind | null
  requirement_id: string | null
  has_criteria: boolean
}

const writeOf = (r: FeatureRuleRow): RuleWrite => ({
  id: r.id,
  ref: r.ref,
  text: r.text,
  section: r.section,
  heading: r.heading,
  position: r.position,
  live_since: r.liveSince?.toISOString() ?? null,
  live_spec_id: r.liveSpecId,
  gone_at: r.goneAt?.toISOString() ?? null,
  retired_at: r.retiredAt?.toISOString() ?? null,
  retired_reason: r.retiredReason,
  retired_spec_id: r.retiredSpecId,
  replaced_by: r.replacedBy,
  text_key: r.textKey,
  kind: r.kind,
  requirement_id: r.requirementId,
  has_criteria: r.hasCriteria,
})

const cut = (text: string, max: number) => (text.length <= max ? text : text.slice(0, max).replace(/[\ud800-\udbff]$/, ''))
/** PostgreSQL's text holds no NUL, and counts characters where JavaScript counts code units: never more than it allows. */
const clean = (text: string, max: number) => cut(text.replaceAll('\u0000', ''), max)

export interface FeatureDocumentRow {
  id: string
  projectId: string
  name: string | null
  title: string
}

/** The words of a requirement in full depth, in every language of the specs, as PostgreSQL looks for them (migration 0581 has the same). */
const FORM_WORDS = '(user[[:space:]-]+story|acceptance[[:space:]]+criteria|nutzergeschichte|anwendergeschichte|akzeptanzkriterien|abnahmekriterien|utilisateur|crit.res[[:space:]]+d.acceptation)'

/**
 * Whether a feature's rules are not read up to its text (`d`: its row): it has a newer revision, or rows without a key (RUL-2). Or a
 * release that does not know requirements in full depth read a page that has some (DPH-1), as the one before does while this one starts.
 */
export const BEHIND = (tx: OrgTx) => tx.fragment`(${OLDER_ROWS(tx)} or exists (
  select 1 from feature_rules k where k.org_id = d.org_id and k.document_id = d.id and k.gone_at is null and (k.text_key is null or (k.kind is null and d.markdown ~* ${FORM_WORDS}))))`
const OLDER_ROWS = (tx: OrgTx) => tx.fragment`d.rules_revision is distinct from d.revision or (d.rules_form_revision is not null and d.rules_form_revision <> d.revision)`

/** Rows as `matchFeatureRules` compares them: each criterion with the place of its requirement in the list. */
function matchable(rows: ReadonlyArray<FeatureRuleRow>, words: (row: FeatureRuleRow) => string): RuleMatchInput[] {
  const at = new Map(rows.map((r, i) => [r.id, i]))
  return rows.map((r) => {
    const of = r.kind === 'criterion' && r.requirementId ? at.get(r.requirementId) : undefined
    return { ref: r.ref, text: words(r), section: r.section, ...(r.kind === 'requirement' || r.kind === 'criterion' ? { kind: r.kind } : {}), ...(of === undefined ? {} : { of }) }
  })
}
/** Whether a line that comes back is the rule a row was: by its id, else by its words. The number of a criterion is given again, so it says nothing. */
const isBack = (row: FeatureRuleRow, line: { ref: string | null; text: string }): boolean => {
  const [was, is] = [writtenRuleId(row), writtenRuleId(line)]
  return was && is ? was === is : ruleKey(row.text) === ruleKey(line.text)
}

/** What lines of the page became in its new form, asked only when a line of one kind went and one of the other came. */
async function formedLines(tx: OrgTx, documentId: string, rows: readonly FeatureRuleRow[], lines: readonly FeatureRule[]): ReturnType<typeof movedToNewForm> {
  const [was, is] = [new Set(rows.map((r) => r.textKey)), new Set(lines.map((l) => wordingKey(l.text)))]
  const went = new Set(rows.flatMap((r) => (r.textKey !== null && !is.has(r.textKey) ? [r.kind === 'criterion'] : [])))
  const came = lines.some((l) => l.kind !== 'requirement' && went.has(l.kind !== 'criterion') && !was.has(wordingKey(l.text)))
  return came ? movedToNewForm(tx, documentId) : { moves: [], keyOf: wordingKey }
}

/**
 * Bring every feature of a project up to its text that is not: before its rules are counted (RUL-2). `BEHIND` for all of them at once: the rules
 * of the project are read once, and the words of a page are looked for once and not for each of its rules (BIG-1).
 */
export async function syncProjectRules(tx: OrgTx, projectId: string, at: Date): Promise<void> {
  const rows = await tx.named('specs.feature_rules.project_behind')<{ id: string }>`
    with old as materialized (
      select k.document_id, bool_or(k.text_key is null) as "hasNoKey" from feature_rules k
      where k.org_id = ${tx.orgId} and k.project_id = ${projectId} and k.gone_at is null and (k.text_key is null or k.kind is null) group by k.document_id)
    select d.id from spec_documents d left join old on old.document_id = d.id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null
      and (${OLDER_ROWS(tx)} or old."hasNoKey" or (old.document_id is not null and d.markdown ~* ${FORM_WORDS})) order by d.id`
  const read = await readFirstRules(tx, projectId, rows.map((r) => r.id), at)
  for (const { id } of rows) if (!read.has(id)) await syncFeatureRules(tx, id, at)
}

/** So many features, or so many characters of them, are read together. */
const FIRST_READ = { features: 100, chars: 4_000_000 }

/**
 * BIG-1: `syncFeatureRules` for those of the features of which no rule was ever stored, as after a copy or an import of a project: nothing
 * is compared, so 1,000 of them are read with a few statements for each hundred, and not with ten for each. One that has a suggestion is
 * read by itself: a finished change may have brought its rules (brought-rules.ts). Answers which they were.
 */
async function readFirstRules(tx: OrgTx, projectId: string, ids: readonly string[], at: Date): Promise<Set<string>> {
  const done = new Set<string>()
  if (ids.length < 2) return done
  const first = await tx.named('specs.feature_rules.never_read')<{ id: string; chars: number }>`
    select d.id, length(d.markdown) as chars from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = any(${uuidArray(ids)}::uuid[]) and d.rules_revision is null
      and not exists (select 1 from feature_rules r where r.org_id = d.org_id and r.document_id = d.id)
      and not exists (select 1 from spec_suggestions g where g.org_id = d.org_id and g.document_id = d.id)
    order by d.id`
  for (let from = 0; from < first.length; ) {
    let [to, chars] = [from, 0]
    while (to < first.length && to - from < FIRST_READ.features && (to === from || chars + first[to]!.chars <= FIRST_READ.chars)) chars += first[to++]!.chars
    // the order of the ids, as in `syncProjectRules`: two who read at once never wait for each other
    const documents = await tx.named('specs.feature_rules.lock_new')<{ id: string; markdown: string; revision: string; createdAt: Date }>`
      select d.id, d.markdown, d.revision::text as revision, d.created_at as "createdAt" from spec_documents d
      where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(first.slice(from, to).map((d) => d.id))}::uuid[]) and d.deleted_at is null and d.rules_revision is null
      order by d.id for no key update`
    from = to
    const read = documents.map((d) => ({ ...d, lines: linesOf(d.markdown) }))
    await writeRules(tx, projectId, read.flatMap(({ id, createdAt, lines }) => {
      const idOf = lines.map(() => Bun.randomUUIDv7())
      const places = placesOf(lines, (at_) => idOf[at_]!)
      return places.map((place, i) => ({ ...newRule(idOf[i]!, place), document_id: id, created_at: createdAt.toISOString() }))
    }), at)
    await keyOldEvidence(tx, read.map((d) => d.id))
    await noteRuleIds(tx, projectId, read.map((d) => ({ documentId: d.id, ids: d.lines.flatMap((r) => writtenRuleId(r) ?? []) })))
    await tx.named('specs.feature_rules.new_read_at')`
      update spec_documents d set rules_revision = r.revision, rules_form_revision = case when r.form then r.revision end
      from jsonb_to_recordset((${{ v: read.map((d) => ({ id: d.id, revision: d.revision, form: d.lines.some((l) => l.kind) })) }}::jsonb) -> 'v') as r(id uuid, revision bigint, form boolean)
      where d.org_id = ${tx.orgId} and d.id = r.id`
    for (const d of read) done.add(d.id)
  }
  return done
}

const linesOf = (markdown: string) => rulesWithValues(markdown).map((r) => ({ ...r, text: clean(r.text, FEATURE_RULE_LIMITS.ruleChars), heading: r.heading ? clean(r.heading, 200) : null }))
type RuleLine = ReturnType<typeof linesOf>[number]

/** What the lines of a page say of the rows of their rules. `idOf`: the row of the requirement in that line, which comes before its criteria. */
function placesOf(lines: readonly RuleLine[], idOf: (line: number) => string) {
  const withCriteria = new Set(lines.flatMap((r) => (r.of === undefined ? [] : [r.of])))
  return lines.map((line, position) => placeOf(line, position, line.of === undefined ? null : idOf(line.of), withCriteria.has(position)))
}
const placeOf = (line: RuleLine, position: number, requirementId: string | null, hasCriteria: boolean) => ({
  ref: line.ref,
  text: line.text,
  section: line.section,
  heading: line.heading,
  position,
  text_key: wordingKey(line.text),
  kind: kindOfRule(line),
  requirement_id: requirementId,
  has_criteria: hasCriteria,
})
const newRule = (id: string, place: ReturnType<typeof placeOf>): RuleWrite => ({ id, ...place, live_since: null, live_spec_id: null, gone_at: null, retired_at: null, retired_reason: null, retired_spec_id: null, replaced_by: null })

/** `created_at`: since when a new rule is there. */
async function writeRules(tx: OrgTx, projectId: string, rows: ReadonlyArray<RuleWrite & { document_id: string; created_at: string }>, at: Date): Promise<void> {
  if (rows.length === 0) return
  await tx.named('specs.feature_rules.write')`
    insert into feature_rules (id, org_id, project_id, document_id, ref, text, section, heading, position, live_since, live_spec_id, gone_at, retired_at, retired_reason, retired_spec_id, replaced_by, text_key, kind, requirement_id, has_criteria, created_at, updated_at)
    select w.id, ${tx.orgId}, ${projectId}, w.document_id, w.ref, w.text, w.section, w.heading, w.position, w.live_since, w.live_spec_id, w.gone_at, w.retired_at, w.retired_reason, w.retired_spec_id, w.replaced_by, w.text_key, w.kind, w.requirement_id, w.has_criteria, w.created_at, ${at}
    from jsonb_to_recordset(${rows}::jsonb) as w(id uuid, document_id uuid, ref text, text text, section text, heading text, position integer, live_since timestamptz, live_spec_id uuid, gone_at timestamptz, retired_at timestamptz, retired_reason text, retired_spec_id uuid, replaced_by uuid, text_key text, kind text, requirement_id uuid, has_criteria boolean, created_at timestamptz)
    on conflict (id) do update set ref = excluded.ref, text = excluded.text, section = excluded.section, heading = excluded.heading, position = excluded.position,
      live_since = excluded.live_since, live_spec_id = excluded.live_spec_id, gone_at = excluded.gone_at, retired_at = excluded.retired_at, retired_reason = excluded.retired_reason,
      retired_spec_id = excluded.retired_spec_id, replaced_by = excluded.replaced_by, text_key = excluded.text_key, kind = excluded.kind, requirement_id = excluded.requirement_id,
      has_criteria = excluded.has_criteria, updated_at = excluded.updated_at`
}

/** How far the rules of a project's features can be relied on, read up to their texts; null while nobody said anything of them (RUL-2). */
export async function markedRules(tx: OrgTx, projectId: string, at: Date): Promise<{ features: number; counts: RuleCertaintyCounts } | null> {
  await syncProjectRules(tx, projectId, at)
  const rules = await projectRuleCounts(tx, projectId)
  return isMarked(rules.counts) ? rules : null
}

/** `syncFeatureRules` for several features: by id, as everybody who reads several takes them, so that no two readings wait for each other. */
export async function syncRulesOf(tx: OrgTx, documentIds: readonly string[], at: Date): Promise<void> {
  for (const id of [...new Set(documentIds)].sort()) await syncFeatureRules(tx, id, at)
}

/**
 * Bring the rows of a feature document's rules up to its text, when it has a newer revision than they were read at (or
 * with `force`, when a spec's finish may have made a change land). Null for a document that is gone or not a feature.
 */
export async function syncFeatureRules(tx: OrgTx, documentId: string, at: Date, opts: { force?: boolean } = {}): Promise<FeatureDocumentRow | null> {
  const [seen] = await tx.named('specs.feature_rules.behind')<FeatureDocumentRow & { behind: boolean }>`
    select id, project_id as "projectId", name, title, ${BEHIND(tx)} as behind
    from spec_documents d where org_id = ${tx.orgId} and id = ${documentId} and kind = 'feature' and spec_id is null and deleted_at is null`
  if (!seen) return null
  const doc: FeatureDocumentRow = { id: seen.id, projectId: seen.projectId, name: seen.name, title: seen.title }
  // while the database takes no changes, a page shows the rules as they were read last
  if ((!seen.behind || (await onlyReads(tx))) && !opts.force) return doc
  const [locked] = await tx.named('specs.feature_rules.lock')<{ markdown: string; revision: string; behind: boolean; createdAt: Date; isSameText: boolean }>`
    select markdown, revision::text as revision, ${BEHIND(tx)} as behind, created_at as "createdAt", rules_revision is null or rules_revision = revision as "isSameText"
    from spec_documents d where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null for no key update`
  if (!locked) return null
  if (!locked.behind && !opts.force) return doc

  // a text that nobody read before, or that is read in a new way: its lines are as old as the page, as far as anybody knows
  const since = locked.isSameText ? locked.createdAt : at

  const rows = await ruleRows(tx, documentId)
  const parsed = linesOf(locked.markdown)
  const links = rows.length > 0 ? await linksOfDocument(tx, documentId) : []
  const waiting = links.filter(isWaiting)
  const wording = waiting.length > 0 ? await wordingsOf(tx, waiting) : () => null
  const waitingOf = (ruleId: string) => waiting.filter((l) => l.ruleId === ruleId)

  const present = rows.filter((r) => r.goneAt === null)
  const absent = rows.filter((r) => r.goneAt !== null)
  const takenAway = new Set(present.flatMap((r, i) => (waitingOf(r.id).some((l) => l.action !== 'change') ? [i] : [])))
  // OLD-6: a rule whose words were exchanged for others that mean the same is found by those
  const moved = movedTo(present.length > 0 ? await wholeProject(tx, () => movedWords(tx, documentId)) : new Map(), present, parsed.map((r) => wordingKey(r.text)))
  const were = matchable(present, (r) => moved.get(r.id)?.text ?? r.text)
  // DPH-1: a line that became a requirement in full depth is found as its criterion, in whatever words
  const { moves, keyOf } = await formedLines(tx, documentId, present, parsed)
  const matched = matchFeatureRules(inNewWords(were, parsed, moves, keyOf), parsed, takenAway)
  const withCriteria = new Set(parsed.flatMap((r) => (r.of === undefined ? [] : [r.of])))
  /** The row of each line, in their order: a requirement comes before its criteria. */
  const rowOf: string[] = []

  const writes = new Map<string, RuleWrite>()
  const landed = new Set<string>()
  const added: Array<{ id: string; text: string }> = []
  const rekeyed: RekeyedRule[] = []
  /** Rules that say something else now, with what they said. */
  const reworded: Array<{ id: string; text: string; key: string }> = []
  // a spec's criterion names a value, and says it on a line of its own
  const says = (text: string, wording: string | null) => saysWording(text, wording) || saysWording(ruleWords(text), wording)
  const liveOf = (link: RuleLink) => ({ live_since: (link.finishedAt ?? at).toISOString(), live_spec_id: link.specId })

  parsed.forEach((line, position) => {
    const place = placeOf(line, position, line.of === undefined ? null : rowOf[line.of]!, withCriteria.has(position))
    let row = matched[position]! >= 0 ? present[matched[position]!]! : null
    if (!row) {
      // a line that comes back (an undo, a restored version): the rule it was, live again
      const at_ = absent.findIndex((r) => isBack(r, line))
      if (at_ >= 0) row = absent.splice(at_, 1)[0]!
    }
    if (!row) {
      const id = Bun.randomUUIDv7()
      rowOf.push(id)
      added.push({ id, text: line.text })
      writes.set(id, newRule(id, place))
      return
    }
    rowOf.push(row.id)
    const next: RuleWrite = { ...writeOf(row), ...place, gone_at: null, retired_at: null, retired_reason: null, retired_spec_id: null, replaced_by: null }
    // a row from before a rule was kept with its values says the same as its line now
    const isRekeyed = row.textKey === null && row.text !== line.text && ruleKey(row.text) === ruleKey(ruleWords(line.text))
    if (isRekeyed) rekeyed.push({ id: row.id, old: wordingKey(row.text), key: place.text_key, text: line.text })
    const hasMoved = moved.get(row.id)?.to === place.text_key
    if (hasMoved) rekeyed.push({ id: row.id, old: row.textKey!, key: place.text_key, text: line.text, ref: line.ref })
    const before = isRekeyed || hasMoved ? line.text : row.text
    if (row.textKey !== null && !isRekeyed && !hasMoved && row.textKey !== place.text_key) reworded.push({ id: row.id, text: row.text, key: row.textKey })
    const candidates = waitingOf(row.id).filter((l) => l.action !== 'remove')
    const lands = candidates.filter((l) => says(line.text, wording(l)) || wordingLanded({ before, after: line.text, wording: wording(l) }))
    if (lands.length > 0) {
      // two finished specs on one rule: the one whose words these are, the other still waits
      const likeness = (l: RuleLink) => ruleSimilarity(line.text, wording(l) ?? '')
      const best = lands.reduce((a, b) => (likeness(b) > likeness(a) ? b : a))
      for (const l of lands) if (l === best || says(line.text, wording(l))) landed.add(l.id)
      Object.assign(next, liveOf(best))
    } else if (!isTouchUp(before, line.text)) {
      // new words by hand: since when they are live, nobody said
      next.live_since = null
      next.live_spec_id = null
    }
    writes.set(row.id, next)
  })

  // the rules whose line is not there any more, and those a spec finished since it left
  const stillThere = new Set(writes.keys())
  for (const row of rows) {
    if (stillThere.has(row.id)) continue
    const next = writeOf(row)
    next.gone_at ??= at.toISOString()
    const ends = waitingOf(row.id)
    if (ends.length > 0) {
      const link = ends.find((l) => l.action !== 'change') ?? ends[0]!
      const words = wording(link)
      next.retired_at = at.toISOString()
      next.retired_reason = link.reason ?? (words ? clean(words, FEATURE_RULE_LIMITS.reasonChars) : null)
      next.retired_spec_id = link.specId
      if (link.action !== 'remove') {
        const heir = added.map((a) => ({ a, s: Math.max(ruleSimilarity(a.text, words ?? ''), ruleSimilarity(a.text, row.text)) })).sort((x, y) => y.s - x.s)[0]
        if (heir && (heir.s >= 0.3 || added.length === 1)) {
          next.replaced_by = heir.a.id
          Object.assign(writes.get(heir.a.id)!, liveOf(link))
        }
        // DPH-1: the criterion came to the page with its requirement, before this line went
        next.replaced_by ??= links.find((l) => l.action === 'change' && l.specId === link.specId && l.criterionId === link.criterionId && stillThere.has(l.ruleId))?.ruleId ?? null
      }
      for (const l of ends) landed.add(l.id)
    }
    writes.set(row.id, next)
  }

  const before = new Map(rows.map((r) => [r.id, JSON.stringify(writeOf(r))]))
  const changed = [...writes.values()].filter((w) => before.get(w.id) !== JSON.stringify(w))
  // the rows a retired rule points to go in first
  changed.sort((a, b) => Number(a.replaced_by !== null) - Number(b.replaced_by !== null))
  await writeRules(tx, doc.projectId, changed.map((w) => ({ ...w, document_id: doc.id, created_at: since.toISOString() })), at)
  if (reworded.length > 0) await keepReadWords(tx, doc.id, reworded)
  if (rekeyed.length > 0) await rekeyRules(tx, doc.id, rekeyed)
  if (rows.length === 0 || rows.some((r) => r.goneAt === null && r.textKey === null)) await keyOldEvidence(tx, [doc.id])
  if (landed.size > 0) {
    await tx.named('specs.feature_rules.landed')`
      update spec_rule_changes set landed_at = ${at}, updated_at = ${at} where org_id = ${tx.orgId} and id = any(${uuidArray([...landed])}::uuid[])`
  }
  if (added.length + reworded.length > 0) {
    const read = rowOf.map((id) => writes.get(id)!)
    await linkBroughtRequirements(tx, doc, read.map((w) => ({ id: w.id, ref: w.ref, text: w.text, kind: w.kind ?? 'rule', requirementId: w.requirement_id })), new Set([...added, ...reworded].map((r) => r.id)), at)
  }
  const cutoff = new Date(at.getTime() - GONE_RULE_DAYS * 86_400_000)
  if (rows.some((r) => r.goneAt !== null && r.retiredAt === null && r.goneAt < cutoff)) {
    await tx.named('specs.feature_rules.forget')`
      delete from feature_rules r where r.org_id = ${tx.orgId} and r.document_id = ${doc.id} and r.gone_at < ${cutoff} and r.retired_at is null
        and not exists (select 1 from spec_rule_changes c where c.org_id = r.org_id and c.rule_id = r.id)`
  }
  // RUL-1: the numbers of ids that somebody wrote are not given to another rule
  await noteRuleIds(tx, doc.projectId, [{ documentId: doc.id, ids: parsed.flatMap((r) => writtenRuleId(r) ?? []) }])
  await tx.named('specs.feature_rules.read_at')`update spec_documents set rules_revision = ${locked.revision}::bigint, rules_form_revision = case when ${parsed.some((r) => r.kind)} then ${locked.revision}::bigint end where org_id = ${tx.orgId} and id = ${doc.id}`
  return doc
}

/**
 * The feature update of a finished spec answered the feature as it is: it says already what the spec decided. The
 * spec's changes of rules that are in the text are live, with the words that are there.
 */
export async function landUnchanged(tx: OrgTx, specId: string, documentId: string, at: Date): Promise<number> {
  if (!(await syncFeatureRules(tx, documentId, at))) return 0
  await lockFeatures(tx, [documentId])
  const rows = await tx.named('specs.feature_rules.land_unchanged')<{ ruleId: string }>`
    update spec_rule_changes c set landed_at = ${at}, updated_at = ${at}
    from feature_rules r, specs s
    where c.org_id = ${tx.orgId} and c.spec_id = ${specId} and c.status = 'active' and c.landed_at is null and c.criterion_gone_at is null and c.action = 'change'
      and r.org_id = c.org_id and r.id = c.rule_id and r.document_id = ${documentId} and r.gone_at is null
      and s.org_id = c.org_id and s.id = c.spec_id and s.finished_at is not null and s.deleted_at is null
    returning c.rule_id as "ruleId"`
  if (rows.length === 0) return 0
  await tx.named('specs.feature_rules.live_unchanged')`
    update feature_rules r set live_since = s.finished_at, live_spec_id = s.id, updated_at = ${at}
    from specs s where r.org_id = ${tx.orgId} and r.id = any(${uuidArray(rows.map((r) => r.ruleId))}::uuid[]) and s.org_id = r.org_id and s.id = ${specId}`
  return rows.length
}

/** A spec was finished: what its features say already is live, and the rules it removes that are gone already are retired. */
export async function finishRuleChanges(tx: OrgTx, specId: string, at: Date): Promise<void> {
  for (const documentId of await documentsWithChanges(tx, specId)) await syncFeatureRules(tx, documentId, at, { force: true })
}

/** A finished spec was opened again: its rules are in work, no longer live since its finish and no longer retired by it. */
export async function reopenRuleChanges(tx: OrgTx, specId: string, at: Date): Promise<void> {
  const documents = await documentsWithChanges(tx, specId)
  if (documents.length === 0) return
  await lockFeatures(tx, documents)
  await tx.named('specs.feature_rules.reopen_links')`update spec_rule_changes set landed_at = null, updated_at = ${at} where org_id = ${tx.orgId} and spec_id = ${specId} and landed_at is not null`
  await tx.named('specs.feature_rules.reopen_live')`update feature_rules set live_since = null, live_spec_id = null, updated_at = ${at} where org_id = ${tx.orgId} and live_spec_id = ${specId}`
  await tx.named('specs.feature_rules.reopen_retired')`
    update feature_rules set retired_at = null, retired_reason = null, retired_spec_id = null, replaced_by = null, updated_at = ${at}
    where org_id = ${tx.orgId} and retired_spec_id = ${specId}`
}

/** Takes these features, in one order, before their rules and the changes of them: who reads a changed text takes it first and then both, the other way round. */
async function lockFeatures(tx: OrgTx, documentIds: readonly string[]): Promise<void> {
  await tx.named('specs.feature_rules.lock_features')`
    select 1 from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray([...documentIds])}::uuid[]) order by id for no key update`
}

async function documentsWithChanges(tx: OrgTx, specId: string): Promise<string[]> {
  const rows = await tx.named('specs.feature_rules.documents_of_spec')<{ id: string }>`
    select distinct r.document_id as id from spec_rule_changes c join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id
    where c.org_id = ${tx.orgId} and c.spec_id = ${specId} order by 1`
  return rows.map((r) => r.id)
}

/** The spec no longer changes these features: its links to their rules go, except those that landed. */
export async function forgetRuleChanges(tx: OrgTx, specId: string, documentIds: readonly string[]): Promise<void> {
  if (documentIds.length === 0) return
  await tx.named('specs.feature_rules.unlinked')`
    delete from spec_rule_changes c using feature_rules r
    where c.org_id = ${tx.orgId} and c.spec_id = ${specId} and c.landed_at is null
      and r.org_id = c.org_id and r.id = c.rule_id and r.document_id = any(${uuidArray(documentIds)}::uuid[])`
}

// ── answers ─────────────────────────────────────────────────────────────────

/** A feature with its rules read up to its text. 404 for a document that is gone, 409 `not_feature` for another kind. */
export async function featureWithRules(tx: OrgTx, documentId: string, at: Date): Promise<FeatureDocumentRow> {
  const doc = await syncFeatureRules(tx, documentId, at)
  if (doc) return doc
  const [other] = await tx.named('specs.feature_rules.kind')<{ id: string }>`select id from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null`
  if (!other) throw new ApiError('not_found')
  throw new ApiError('conflict', 'Only a feature document has rules.', { details: { reason: 'not_feature' } })
}

/** The rules of a feature with where each stands, and how far it can be relied on (`certainty`: while `specs.rule_certainty` is on). RUL-4: with what was decided about those that looked wrong (`decisionsFor`: the reader, while `specs.rule_decisions` is on), for people of the project, who may read its open points. OLD-3: for them also with what an agent said that read the rules beside their code (`codeChecksFor`: the reader, while `specs.rule_verdicts` is on). */
export async function featureRules(tx: OrgTx, documentId: string, at: Date, opts: { certainty: boolean; decisionsFor?: string | null; testsFor?: Principal | null; codeChecksFor?: string | null; handbookFor?: string | null; codeWrongFor?: string | null }): Promise<{ projectId: string; list: FeatureRuleList }> {
  const doc = await featureWithRules(tx, documentId, at)
  const rows = await ruleRows(tx, documentId)
  const relied = opts.certainty ? await rulesOfFeature(tx, documentId) : null
  const certainty = new Map(relied?.map((r) => [r.id, certaintyOf(r)]))
  const reader = opts.decisionsFor ?? opts.codeChecksFor ?? opts.handbookFor ?? opts.codeWrongFor ?? null
  const project = reader === null ? null : await findLiveProject(tx, doc.projectId)
  const isOfProject = project !== null && (await effectiveRole(tx, { userId: reader! }, project)) !== null
  const decisions = isOfProject && opts.decisionsFor ? await ruleDecisions(tx, [documentId]) : null
  // RUL-8: who may not open the tests of the project reads what they say, and not which run said it
  const tests = opts.testsFor ? await testsOfRules(tx, documentId, rows.filter((r) => r.goneAt === null), { runs: (await allowedTestsActions(tx, opts.testsFor, doc.projectId)).includes('tests.read') }) : null
  const checks = isOfProject && opts.codeChecksFor ? await codeChecksOf(tx, doc.projectId, documentId) : null
  const handbook = isOfProject && opts.handbookFor ? await handbookOfRules(tx, documentId) : null
  const codeWrong = isOfProject && opts.codeWrongFor ? await codeWrongOfRules(tx, documentId) : null
  const today = isOfProject && opts.codeWrongFor ? await todayOfRules(tx, reader!, doc.projectId, rows.filter((r) => r.goneAt === null).map((r) => r.id)) : null
  const open = (await linksOfDocument(tx, documentId)).filter(isOpenChange)
  const wording = await wordingsOf(tx, open)
  const specs = await ruleSpecs(tx, rows.flatMap((r) => [r.liveSpecId, r.retiredSpecId]).filter((id): id is string => id !== null))
  const byId = new Map(rows.map((r) => [r.id, r]))
  // IMP-11: a rule ends with its feature
  const end = await retiredWith(tx, documentId)
  const endSpec = end?.specId ? ((await ruleSpecs(tx, [end.specId])).get(end.specId) ?? null) : null
  const view = (r: FeatureRuleRow): FeatureRuleView => {
    const mine = open.filter((l) => l.ruleId === r.id)
    const changes: FeatureRuleChange[] = mine.slice(0, FEATURE_RULE_LIMITS.changesPerSpec).map((l) => ({
      id: l.id,
      spec: { id: l.specId, slug: l.slug, title: l.title },
      state: l.state as FeatureRuleChange['state'],
      action: l.action,
      criterionId: l.criterionId,
      wording: wording(l),
      reason: l.reason,
    }))
    // a spec opened again seconds ago: its rules are in work before its activity's job ran
    const opened = (specId: string | null) => specId !== null && mine.some((l) => l.specId === specId)
    const endsNow = end !== null && r.goneAt === null
    const retired = endsNow || (r.retiredAt !== null && !opened(r.retiredSpecId))
    const heir = r.replacedBy ? byId.get(r.replacedBy) : undefined
    return {
      id: r.id,
      ref: r.ref,
      text: r.text,
      section: r.section,
      heading: r.heading,
      ...(r.kind === 'requirement' ? { kind: r.kind, ...(r.hasCriteria ? { hasCriteria: true as const } : {}) } : r.kind === 'criterion' ? { kind: r.kind, ...(r.requirementId ? { requirementId: r.requirementId } : {}) } : {}),
      state: changes.length > 0 && !retired ? 'changing' : retired ? 'retired' : 'live',
      inText: r.goneAt === null,
      certainty: certainty.get(r.id) ?? null,
      decision: decisions?.get(r.id) ?? null,
      ...(codeWrong?.has(r.id) && r.goneAt === null ? { codeWrong: codeWrong.get(r.id)! } : {}),
      ...(today?.has(r.id) ? { codeToday: today.get(r.id)! } : {}),
      // DPH-1: the criteria of a requirement are tested, not its title; what was linked to it before they came stays in sight
      tests: r.hasCriteria && !tests?.get(r.id)?.cases ? null : (tests?.get(r.id) ?? null),
      ...(checks?.has(r.id) && r.goneAt === null ? { codeCheck: checks.get(r.id)! } : {}),
      ...(handbook?.has(r.id) ? { handbook: handbook.get(r.id)! } : {}),
      liveSince: opened(r.liveSpecId) ? null : (r.liveSince?.toISOString() ?? null),
      liveSpec: r.liveSpecId && !opened(r.liveSpecId) ? (specs.get(r.liveSpecId) ?? null) : null,
      changes: retired ? [] : changes,
      retired: endsNow
        ? { at: end.at.toISOString(), reason: end.reason, spec: endSpec, replacedBy: null }
        : retired
          ? {
              at: r.retiredAt!.toISOString(),
              reason: r.retiredReason,
              spec: r.retiredSpecId ? (specs.get(r.retiredSpecId) ?? null) : null,
              replacedBy: heir ? { id: heir.id, ref: heir.ref, text: heir.text } : null,
            }
          : null,
    }
  }
  const all = rows.map(view)
  const inText = all.filter((r) => r.inText)
  const left = all.filter((r) => !r.inText && r.state === 'changing').slice(0, FEATURE_RULE_LIMITS.retiredListed)
  // the title of a requirement that has criteria says nothing that holds by itself
  const holding = (list: FeatureRuleView[]) => list.filter((r) => !r.hasCriteria)
  const said = holding([...inText, ...left])
  const counted = relied ? countsOf(relied) : null
  const withoutCode = counted !== null && (await isWithoutCode(tx, doc.projectId, counted))
  const retired = all.filter((r) => r.state === 'retired').sort((a, b) => b.retired!.at.localeCompare(a.retired!.at) || a.id.localeCompare(b.id))
  return {
    projectId: doc.projectId,
    list: {
      documentId: doc.id,
      items: [...inText, ...left, ...retired.filter((r) => end === null || !r.inText).slice(0, FEATURE_RULE_LIMITS.retiredListed)],
      counts: {
        live: said.filter((r) => r.state === 'live').length,
        changing: said.filter((r) => r.state === 'changing').length,
        retired: holding(retired).length,
        ...(inText.some((r) => r.kind) ? { requirements: inText.filter((r) => r.kind === 'requirement').length, criteria: inText.filter((r) => r.kind === 'criterion').length } : {}),
      },
      certainty: counted,
      ...(withoutCode ? { withoutCode } : {}),
    },
  }
}

/** The live specs among `ids`, as a rule names them. */
async function ruleSpecs(tx: OrgTx, ids: readonly string[]): Promise<Map<string, RuleSpec>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.feature_rules.specs')<RuleSpec>`
    select id, slug, title from specs where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set(ids)])}::uuid[]) and deleted_at is null`
  return new Map(rows.map((r) => [r.id, r]))
}

interface SpecLinkRow extends LinkRow {
  ref: string | null
  text: string
  section: FeatureRuleSection
  goneAt: Date | null
  documentId: string
  documentName: string
  documentTitle: string
}

async function specLinks(tx: OrgTx, specId: string, changeId: string | null = null): Promise<SpecLinkRow[]> {
  return tx.named('specs.rule_changes.of_spec')<SpecLinkRow>`
    select ${LINK_COLUMNS(tx)}, r.ref, r.text, r.section, r.gone_at as "goneAt", d.id as "documentId", d.name as "documentName", d.title as "documentTitle"
    from spec_rule_changes c
    join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id
    join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
    join specs s on s.org_id = c.org_id and s.id = c.spec_id
    where c.org_id = ${tx.orgId} and c.spec_id = ${specId} and (${changeId}::uuid is null or c.id = ${changeId}::uuid)
    order by c.created_at, c.id
    limit ${FEATURE_RULE_LIMITS.changesPerSpec * 2}`
}

const changeJson = (r: SpecLinkRow, texts: ReadonlyMap<string, string> | undefined): SpecRuleChange => ({
  id: r.id,
  criterionId: r.criterionId,
  wording: wordsOf(texts, r),
  action: r.action,
  reason: r.reason,
  status: r.status,
  rule: { id: r.ruleId, ref: r.ref, text: r.text, section: r.section, inText: r.goneAt === null },
  feature: { id: r.documentId, name: r.documentName, title: r.documentTitle },
  landedAt: r.landedAt?.toISOString() ?? null,
  source: r.source,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
})

/** What the criteria of a spec do to the rules of its features, and where the spec stands. */
export async function specRuleChanges(tx: OrgTx, spec: Pick<SpecRow, 'id'>, at: Date): Promise<SpecRuleChangeList> {
  for (const documentId of await documentsWithChanges(tx, spec.id)) await syncFeatureRules(tx, documentId, at)
  const progress = await specProgress(tx, [spec.id])
  const texts = (await criteriaTextOf(tx, [spec.id])).get(spec.id) ?? new Map<string, string>()
  const mine = progress.get(spec.id)
  return {
    specId: spec.id,
    state: mine?.state ?? 'planned',
    finishedAt: mine?.finishedAt?.toISOString() ?? null,
    criteria: [...texts].slice(0, 2_000).map(([id, text]) => ({ id, text })),
    items: (await specLinks(tx, spec.id)).map((r) => changeJson(r, texts)),
  }
}

/** Where each of the specs stands (`specRuleState`); a spec of no id here is left out. */
export async function specProgress(tx: OrgTx, specIds: readonly string[]): Promise<Map<string, { state: SpecRuleState; finishedAt: Date | null }>> {
  if (specIds.length === 0) return new Map()
  const rows = await tx.named('specs.rule_changes.progress')<{ id: string } & Pick<LinkRow, 'workflow' | 'statuses' | 'deleted' | 'finishCount' | 'finishedAt'>>`
    select s.id, s.workflow, s.finished_at as "finishedAt", s.finish_count as "finishCount", s.deleted_at is not null as deleted,
           coalesce((select array_agg(distinct i.status) from work_items i where i.org_id = s.org_id and i.spec_id = s.id and ${ofToday(tx, 'i')}), '{}') as statuses
    from specs s where s.org_id = ${tx.orgId} and s.id = any(${uuidArray([...new Set(specIds)])}::uuid[])`
  return new Map(rows.map((r) => [r.id, { state: stateOf(r), finishedAt: r.finishedAt }]))
}

// ── links ───────────────────────────────────────────────────────────────────

const noChange = () => new ApiError('not_found', 'This spec has no such change of a rule.')
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/** A rule in the text of a live feature the spec changes, or null. */
async function rulesOfSpec(tx: OrgTx, specId: string, ruleIds: readonly string[]): Promise<Map<string, { id: string; documentId: string }>> {
  if (ruleIds.length === 0) return new Map()
  const rows = await tx.named('specs.rule_changes.rule')<{ id: string; documentId: string }>`
    select r.id, r.document_id as "documentId"
    from feature_rules r
    join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null and d.kind = 'feature'
    join spec_feature_links l on l.org_id = r.org_id and l.document_id = r.document_id and l.spec_id = ${specId}
    where r.org_id = ${tx.orgId} and r.id = any(${uuidArray(ruleIds)}::uuid[]) and r.gone_at is null and d.retired_at is null`
  return new Map(rows.map((r) => [r.id, r]))
}

const event = (spec: SpecRow, change: { id: string; documentId: string }, actor: SpecsChangeActor) =>
  ({ projectId: spec.projectId, objectType: 'spec_rule_change', objectId: change.id, specId: spec.id, ...eventActor(actor), meta: actor.meta }) as const

async function one(tx: OrgTx, specId: string, changeId: string): Promise<SpecRuleChange> {
  const [row] = await specLinks(tx, specId, changeId)
  if (!row) throw noChange()
  return changeJson(row, (await criteriaTextOf(tx, [specId])).get(specId))
}

/**
 * Say what a criterion of the spec does to a rule. The spec's row is locked first. The same criterion and rule again
 * is one link: it takes what is said now, and a reason that is not named stays. When that link was the agent's
 * proposal, it is accepted with the person's words.
 */
export async function createRuleChange(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, specId: string, body: CreateRuleChangeBody): Promise<{ spec: SpecRow; change: SpecRuleChange }> {
  const spec = await getSpecRow(tx, specId, { forUpdate: true })
  if (!spec) throw new ApiError('not_found')
  const texts = (await criteriaTextOf(tx, [spec.id])).get(spec.id)
  if (!texts?.has(body.criterionId)) throw invalid('body.criterionId', 'is not a criterion of this spec')
  const rule = (await rulesOfSpec(tx, spec.id, [body.ruleId])).get(body.ruleId)
  if (!rule) throw new ApiError('not_found', 'This rule is not in the text of a feature this spec changes.')
  const [existing] = await tx.named('specs.rule_changes.same')<{ id: string; status: string }>`
    select id, status from spec_rule_changes where org_id = ${tx.orgId} and spec_id = ${spec.id} and criterion_id = ${body.criterionId} and rule_id = ${rule.id} and criterion_gone_at is null`
  if (existing) {
    if (existing.status === 'active') return updateRuleChange(tx, ctx, actor, spec.id, existing.id, { action: body.action, ...(body.reason ? { reason: body.reason } : {}) })
    return updateRuleChange(tx, ctx, actor, spec.id, existing.id, { action: body.action, reason: body.reason ?? null, status: 'active' })
  }
  const [count] = await tx.named('specs.rule_changes.count')<{ n: number }>`select count(*)::int as n from spec_rule_changes where org_id = ${tx.orgId} and spec_id = ${spec.id}`
  if ((count?.n ?? 0) >= FEATURE_RULE_LIMITS.changesPerSpec) throw limitReached(ctx, 'rule_changes_per_spec', FEATURE_RULE_LIMITS.changesPerSpec)
  const at = new Date(ctx.now())
  const id = Bun.randomUUIDv7()
  await tx.named('specs.rule_changes.insert')`
    insert into spec_rule_changes (id, org_id, project_id, spec_id, criterion_id, criterion_text, rule_id, action, reason, status, source, source_ref, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${spec.projectId}, ${spec.id}, ${body.criterionId}, ${criterionWords(texts.get(body.criterionId))}, ${rule.id}, ${body.action}, ${body.reason ?? null}, 'active', ${actor.source}, ${actor.sourceRef?.slice(0, 200) ?? null}, ${actor.userId}, ${at}, ${at})`
  await landIfFinished(tx, spec, { id, ruleId: rule.id, action: body.action, wording: texts.get(body.criterionId) ?? null }, at)
  await recordSpecsEvent(tx, ctx, { ...event(spec, { id, documentId: rule.documentId }, actor), verb: 'specs.rule_change.created', data: { project_id: spec.projectId, spec_id: spec.id, document_id: rule.documentId, action: body.action } })
  return { spec, change: await one(tx, spec.id, id) }
}

/**
 * A change of a rule named after its spec was finished. It is live when the rule says it, or when the feature's update
 * ran and nothing it suggested still waits for a person: the words in the text are the ones the spec gave it. Else it
 * waits for the text, as a link made before the finish does.
 */
async function landIfFinished(tx: OrgTx, spec: SpecRow, link: { id: string; ruleId: string; action: RuleChangeAction; wording: string | null }, at: Date): Promise<void> {
  if (link.action !== 'change') return
  const progress = (await specProgress(tx, [spec.id])).get(spec.id)
  if (progress?.state !== 'finished') return
  const [now] = await tx.named('specs.rule_changes.feature_now')<{ text: string; updated: boolean }>`
    select r.text,
           exists (select 1 from spec_feature_links l join agent_jobs j on j.org_id = l.org_id and j.id = l.update_job_id and j.status = 'succeeded'
                   where l.org_id = r.org_id and l.document_id = r.document_id and l.spec_id = ${spec.id} and l.update_state = 'started')
             and not exists (select 1 from spec_suggestions g where g.org_id = r.org_id and g.document_id = r.document_id and g.status = 'pending') as updated
    from feature_rules r where r.org_id = ${tx.orgId} and r.id = ${link.ruleId}`
  if (!now || !(now.updated || saysWording(now.text, link.wording))) return
  await tx.named('specs.rule_changes.land_late')`update spec_rule_changes set landed_at = ${at} where org_id = ${tx.orgId} and id = ${link.id}`
  await tx.named('specs.rule_changes.live_late')`update feature_rules set live_since = ${progress.finishedAt ?? at}, live_spec_id = ${spec.id}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${link.ruleId}`
}

/** Change what a link says, or accept the agent's proposal. */
export async function updateRuleChange(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, specId: string, changeId: string, body: UpdateRuleChangeBody): Promise<{ spec: SpecRow; change: SpecRuleChange }> {
  const spec = await getSpecRow(tx, specId, { forUpdate: true })
  if (!spec) throw new ApiError('not_found')
  const [row] = await specLinks(tx, spec.id, changeId)
  if (!row) throw noChange()
  const action = body.action ?? row.action
  const reason = body.reason === undefined ? row.reason : body.reason
  refuseOverwriting({ action: row.action, reason: row.reason }, { action, reason }, body.was)
  if (action === 'remove' && !reason) throw invalid('body.reason', 'is needed when a rule is removed')
  const accept = body.status === 'active' && row.status === 'proposed'
  const fields = [...(action !== row.action ? ['action' as const] : []), ...(reason !== row.reason ? ['reason' as const] : []), ...(accept ? ['status' as const] : [])]
  if (fields.length === 0) return { spec, change: await one(tx, spec.id, row.id) }
  if (row.landedAt && fields.some((f) => f !== 'reason')) throw new ApiError('conflict', 'This change is in the feature already.', { details: { reason: 'landed' } })
  const at = new Date(ctx.now())
  await tx.named('specs.rule_changes.update')`
    update spec_rule_changes set action = ${action}, reason = ${reason}, status = ${accept ? 'active' : row.status}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id}`
  if (row.landedAt && reason !== row.reason) {
    // the reason under Retired rules follows
    await tx.named('specs.rule_changes.retired_reason')`update feature_rules set retired_reason = ${reason}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${row.ruleId} and retired_spec_id = ${spec.id}`
  }
  if (accept) {
    const wording = wordsOf((await criteriaTextOf(tx, [spec.id])).get(spec.id), row)
    await landIfFinished(tx, spec, { id: row.id, ruleId: row.ruleId, action, wording }, at)
  }
  await recordSpecsEvent(tx, ctx, { ...event(spec, row, actor), objectId: row.id, verb: 'specs.rule_change.updated', data: { project_id: spec.projectId, spec_id: spec.id, document_id: row.documentId, fields } })
  return { spec, change: await one(tx, spec.id, row.id) }
}

export async function deleteRuleChange(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, specId: string, changeId: string): Promise<SpecRow> {
  const spec = await getSpecRow(tx, specId, { forUpdate: true })
  if (!spec) throw new ApiError('not_found')
  const [row] = await specLinks(tx, spec.id, changeId)
  if (!row) throw noChange()
  await tx.named('specs.rule_changes.delete')`delete from spec_rule_changes where org_id = ${tx.orgId} and id = ${row.id}`
  await recordSpecsEvent(tx, ctx, { ...event(spec, row, actor), objectId: row.id, verb: 'specs.rule_change.deleted', data: { project_id: spec.projectId, spec_id: spec.id, document_id: row.documentId, action: row.action } })
  return spec
}

// ── the agent's side ────────────────────────────────────────────────────────

/** A rule as a prompt names it. */
export interface PromptRule {
  id: string
  ref: string | null
  text: string
  feature: string
  /** DPH-1: the title of a requirement in full depth, or one of its criteria; absent for a rule of one line. */
  kind?: 'requirement' | 'criterion'
  /** RUL-2: why an agent concluded it: the prompt calls it uncertain. */
  concluded?: string
  /** DBR-10: what was seen of it on a screen of a program whose source is lost: uncertain too. */
  observed?: string
}

/** The rules in the text of the features a spec changes, for the drafting agent (at most `max`, feature by feature). */
export async function rulesForDrafting(tx: OrgTx, specId: string, at: Date, max: number, opts: { certainty: boolean }): Promise<PromptRule[]> {
  const documents = await tx.named('specs.rule_changes.features')<{ id: string; title: string }>`
    select d.id, d.title from spec_feature_links l
    join spec_documents d on d.org_id = l.org_id and d.id = l.document_id and d.deleted_at is null and d.retired_at is null and d.kind = 'feature'
    where l.org_id = ${tx.orgId} and l.spec_id = ${specId} order by ${nameOrder(tx, tx.fragment`d.title`)}, d.id`
  const out: PromptRule[] = []
  await syncRulesOf(tx, documents.map((d) => d.id), at)
  for (const d of documents) {
    if (out.length >= max) break
    const reasons = opts.certainty ? await uncertainRules(tx, d.id) : new Map<string, Uncertain>()
    for (const r of await ruleRows(tx, d.id)) {
      if (r.goneAt === null && out.length < max) out.push({ id: r.id, ref: r.ref, text: r.text, feature: d.title, ...(r.kind === 'requirement' || r.kind === 'criterion' ? { kind: r.kind } : {}), ...reasons.get(r.id) })
    }
  }
  return out
}

export interface ProposedRuleChange {
  criterionId: string
  /** The criterion's words in the draft: its text is a suggestion that nobody accepted yet. */
  criterionText: string
  ruleId: string
  action: RuleChangeAction
  reason: string | null
}

/**
 * The drafting agent's proposals for a spec: links a person accepts or dismisses. One the spec has already (accepted or
 * proposed), a rule that is gone since, and what goes past the limit are left out. Returns how many were made.
 */
export async function proposeRuleChanges(tx: OrgTx, ctx: Pick<SpecsContext, 'audit' | 'onActivityJob'>, actor: SpecsChangeActor, specId: string, proposals: readonly ProposedRuleChange[], at: Date): Promise<number> {
  if (proposals.length === 0) return 0
  const spec = await getSpecRow(tx, specId, { forUpdate: true })
  if (!spec) return 0
  const rules = await rulesOfSpec(tx, spec.id, [...new Set(proposals.map((p) => p.ruleId))])
  const [count] = await tx.named('specs.rule_changes.count')<{ n: number }>`select count(*)::int as n from spec_rule_changes where org_id = ${tx.orgId} and spec_id = ${spec.id}`
  let room = FEATURE_RULE_LIMITS.changesPerSpec - (count?.n ?? 0)
  let made = 0
  for (const p of proposals) {
    const rule = rules.get(p.ruleId)
    if (!rule || room <= 0) continue
    const id = Bun.randomUUIDv7()
    const rows = await tx.named('specs.rule_changes.propose')<{ id: string }>`
      insert into spec_rule_changes (id, org_id, project_id, spec_id, criterion_id, criterion_text, rule_id, action, reason, status, source, source_ref, created_by, created_at, updated_at)
      values (${id}, ${tx.orgId}, ${spec.projectId}, ${spec.id}, ${p.criterionId}, ${criterionWords(p.criterionText)}, ${rule.id}, ${p.action}, ${p.reason ? clean(p.reason, FEATURE_RULE_LIMITS.reasonChars) : null}, 'proposed', ${actor.source}, ${actor.sourceRef?.slice(0, 200) ?? null}, ${actor.userId}, ${at}, ${at})
      on conflict (org_id, spec_id, criterion_id, rule_id) where criterion_gone_at is null do nothing
      returning id`
    if (!rows[0]) continue
    room--
    made++
    await recordSpecsEvent(tx, ctx, { ...event(spec, { id, documentId: rule.documentId }, actor), verb: 'specs.rule_change.proposed', data: { project_id: spec.projectId, spec_id: spec.id, document_id: rule.documentId, action: p.action } })
  }
  return made
}

/** What a finished spec does to the rules of one feature, for the feature update: accepted links to rules in its text. */
export async function changesForUpdate(tx: OrgTx, specId: string, documentId: string, at: Date): Promise<Array<{ ref: string | null; text: string; action: RuleChangeAction; criterionId: string; reason: string | null }>> {
  if (!(await syncFeatureRules(tx, documentId, at))) return []
  return tx.named('specs.rule_changes.for_update')<{ ref: string | null; text: string; action: RuleChangeAction; criterionId: string; reason: string | null }>`
    select r.ref, r.text, c.action, c.criterion_id as "criterionId", c.reason
    from spec_rule_changes c join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id
    where c.org_id = ${tx.orgId} and c.spec_id = ${specId} and r.document_id = ${documentId} and c.status = 'active' and c.criterion_gone_at is null and r.gone_at is null
    order by r.position, c.criterion_id`
}

// ── wiring ──────────────────────────────────────────────────────────────────

export interface FeatureRulesEnv {
  db: Db
  logger: Logger
  now: () => number
  enabled: (orgId: string) => boolean
}

/** Registers the reading of a feature's rules after each new revision (main.ts, where the co-editing rooms run). */
export function startFeatureRules(env: FeatureRulesEnv): () => void {
  onDocumentMaterialized(FEATURE_RULES_HANDLER, async (e) => {
    if (e.kind !== 'feature' || !env.enabled(e.orgId)) return
    await env.db.withOrg(e.orgId, (tx) => syncFeatureRules(tx, e.documentId, new Date(env.now())), { name: 'specs.feature_rules.sync' })
  })
  return () => offDocumentMaterialized(FEATURE_RULES_HANDLER)
}

type R = Omit<typeof SPECS_FEATURE_RULE_ROUTES, 'specs.featureRules.confirm' | 'specs.featureRules.unconfirm'>

/** DBR-3.2: what the agent reads for one **Why?** (up to three places of code, each with the words of its commits, pull requests and tickets), and writes. */
const WHY_TOKENS = { read: 8_000, write: 400 } as const

export function featureRuleHandlers(deps: AppDeps): Handlers<R> {
  const at = () => new Date(deps.now())
  return {
    'specs.featureRules.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { userId } = actorOf(ctx)
        const on = (flag: FlagKey) => deps.flags.isEnabled(flag, { orgId: params.orgId, userId })
        const { projectId, list } = await featureRules(orgScope(ctx).tx, params.documentId, at(), { certainty: on(RULE_CERTAINTY_FLAG), decisionsFor: on('specs.open_points') && on('specs.rule_decisions') ? userId : null, testsFor: on('specs.tests') && on(RULE_TESTS_FLAG) && on(TEST_CASE_RULES_FLAG) ? ctx.principal : null, codeChecksFor: on('specs.rule_verdicts') ? userId : null, handbookFor: userId, codeWrongFor: knownDifferencesShown(params.orgId) ? userId : null })
        traceProject(ctx, projectId)
        const { tx } = orgScope(ctx)
        const mayAsk = on('specs.rule_why') && on('specs.rule_evidence') && (await documentActionsOf(tx, ctx.principal!, params.documentId))?.actions.has('specs.document.suggest')
        const whyPrice = mayAsk ? await priceOfQuestion(tx, WHY_TOKENS) : null
        return whyPrice ? { ...list, whyPrice } : list
      },
    },

    'specs.ruleChanges.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const spec = await getSpecRow(tx, params.specId)
        if (!spec) throw new ApiError('not_found')
        traceProject(ctx, spec.projectId)
        return specRuleChanges(tx, spec, at())
      },
    },

    'specs.ruleChanges.create': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { spec, change } = await createRuleChange(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.specId, body)
        traceProject(ctx, spec.projectId)
        return change
      },
    },

    'specs.ruleChanges.update': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { spec, change } = await updateRuleChange(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.specId, params.changeId, body)
        traceProject(ctx, spec.projectId)
        return change
      },
    },

    'specs.ruleChanges.delete': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const spec = await deleteRuleChange(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.specId, params.changeId)
        traceProject(ctx, spec.projectId)
        return undefined
      },
    },
  }
}
