/**
 * RUL-7 steps 4 and 5: what the agent found of a feature's rules, as suggestions in its document. Nothing changes there
 * until a person accepts one.
 *
 * - One suggestion for each rule, so that each can be decided by itself: a changed one on the rule's own line
 *   (`correctRule`), one that is gone with a line in its place that says why (`takeRuleOut`), a new one after the last
 *   rule of its section, with the next id where the feature's rules have ids.
 * - The lines of code that the agent names for a rule are compared with the file (`checkCodeSources`) and wait with the
 *   suggestion as evidence, unless they are what stands in the place of the evidence the rule has.
 * - Of a rule that people confirmed, the suggestion says who, when and which words, and it waits in the queue of each of
 *   them who may still answer (RUL-3, `propose`). The rule stays confirmed until its text is another one.
 * - An approved document takes no suggestions: what was found is listed only.
 */
import type { OrgTx } from '@nexgile/db'
import { FEATURE_RULE_LIMITS, SUGGESTION_LIMITS } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { RecheckCode, RecheckFinding } from '@nexgile/spec-model/feature-recheck'
import { ruleIdsOf } from '@nexgile/spec-model/feature-rule-ids'
import { FEATURE_RULE_SECTIONS, featureRuleSectionOf, type FeatureRule, type FeatureRuleSection } from '@nexgile/spec-model/feature-rules'
import { rewordedRule } from '@nexgile/spec-model/rule-values'
import { isStableRequirementId } from '@nexgile/spec-model/requirement-ids'
import { applyUrgentFixChanges } from '@nexgile/spec-model/urgent-fix'
import { ApiError } from '../../http/errors.ts'
import { diffBlocks, placeHunk, planSuggestions, textBlocks } from '../agent-jobs/block-diff.ts'
import type { AgentJobRow } from '../agent-jobs/store.ts'
import { findLiveProject, projectPeople } from '../authz.ts'
import { cutText } from '../cut-text.ts'
import { codeSource, conclusionSource, type SuggestedSources } from '../requirement-sources.ts'
import { RULES, wordingKey } from '../rule-certainty.ts'
import { correctRule, takeRuleOut, type RuleInText } from '../rule-checks/correction.ts'
import { notifySent } from '../rule-checks/notify.ts'
import { confirmedBy } from '../rule-checks/reasons.ts'
import { confirmersOf, mayAnswer, propose, type NewProposal } from '../rule-checks/store.ts'
import type { RuleChecksEnv } from '../rule-checks/service.ts'
import { checkCodeSources, type CodeCheckEnv } from '../rule-evidence/check.ts'
import { allocateRuleIds } from '../rule-ids.ts'
import { createBlockSuggestion, createWrittenSuggestion, type BlockSuggestionPlace, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'
import { bringsBack, rightAbout, rightIn, type RightWords } from '../../drift/differences/right-words.ts'
import type { WaitingSuggestion } from './earlier.ts'
import type { RightSource, StoredFinding } from './store.ts'

/** A piece of a rule's evidence, with the lines that stand in its place. */
export interface RulePiece {
  sourceId: string
  state: 'checked' | 'changed' | 'gone'
  path: string
  lineFrom: number
  lineTo: number
  lines: string
  nowPath: string | null
  nowFrom: number | null
  nowTo: number | null
  nowLines: string | null
  changedAt: Date | null
  /** Its lines went or changed before the commit that the feature's rules are right at (`feature_code_commits`). */
  lostBefore: boolean
}

/** A rule as the prompt listed it, with its row. */
export interface KnownRule extends RuleInText {
  ruleId: string
  pieces: RulePiece[]
}

/** What an agent found of a rule. `more`: other lines that show it; `concluded`: what it was concluded from, for one that stands in no line. */
export type Finding = RecheckFinding & { more?: readonly RecheckCode[]; concluded?: string | null }

export interface FindingsInput {
  job: Pick<AgentJobRow, 'id' | 'orgId' | 'projectId'>
  /** The person the agent works for. */
  requestedBy: string
  model: string | undefined
  document: { id: string; title: string; markdown: string; approved: boolean }
  /** By the line of the rule in the document's text. */
  rules: ReadonlyMap<number, KnownRule>
  findings: readonly Finding[]
  /** The commit of now, by the repository's name. */
  commits: ReadonlyMap<string, string>
  /** A person chose these words: they are written also where an answer says that the code is wrong. */
  isChosen?: boolean
  /** Suggestions that wait already and say the same, by the rule's id (earlier.ts). */
  waiting?: ReadonlyMap<string, WaitingSuggestion>
  /** The ids that the suggestions get, by the rule's id, for whoever must find them again should this process end before it says what it made. */
  ids?: ReadonlyMap<string, string>
}

export interface FindingsEnv {
  suggestions: SuggestionsEnv
  evidence: CodeCheckEnv
  ruleChecks: RuleChecksEnv
  now: () => number
  /** Kill switches: evidence and ids of rules, and the queues of the people who know them. */
  evidenceOn: (who: { orgId: string; userId: string }) => boolean
}

export { cutText }
/** A rule's words as a finding keeps them. */
export const mask = (text: string) => cutText(redactSecretsInText(text), FEATURE_RULE_LIMITS.ruleChars)

/** Lines that stand in the place of a rule's evidence: once a person says so, the rule rests on them. */
export const sourcesOf = (rule: KnownRule | undefined): RightSource[] =>
  (rule?.pieces ?? []).flatMap((p) => (p.state === 'changed' && p.changedAt ? [{ sourceId: p.sourceId, changedAt: p.changedAt.toISOString() }] : []))

/**
 * The rule has these lines already. Evidence counts for the words it was named for (rule-certainty.ts): for a rule that
 * gets other words the agent's lines are named again, and take the place of the ones that a push changed once the words are
 * accepted (`replaceSourcesInTx`). Changed lines that the agent did not name wait for a person (`sourcesOf`).
 */
const isThere = (rule: KnownRule | undefined, code: RecheckCode, reworded: boolean): boolean =>
  !reworded &&
  (rule?.pieces ?? []).some((p) => {
    const [path, from, to] = p.state === 'changed' ? [p.nowPath, p.nowFrom, p.nowTo] : [p.path, p.lineFrom, p.lineTo]
    return p.state !== 'gone' && path === code.path && from! <= code.to && to! >= code.from
  })

/** The section a new rule goes to: where a document has the other one of the two only, that one, since each rule is a suggestion of its own and would bring the missing section along. */
function sectionFor(markdown: string, section: FeatureRuleSection): FeatureRuleSection {
  const there = new Set(markdown.split(/\r?\n/).map(featureRuleSectionOf))
  return there.has(section) ? section : (FEATURE_RULE_SECTIONS.find((s) => there.has(s)) ?? section)
}

/** The document with a new rule in a block of its own, so that it is one suggestion. */
export function withNewRule(markdown: string, section: FeatureRuleSection, text: string): string {
  const added = applyUrgentFixChanges(markdown, [{ action: 'add', feature: 0, section: sectionFor(markdown, section), text, why: '' }])
  const before = textBlocks(markdown, 'feature')
  const hunk = diffBlocks(before, textBlocks(added, 'feature'))[0]
  if (!hunk || hunk.baseTo === hunk.baseFrom) return added
  // a list that got one more item: with another marker the item is a list of its own, right after it
  const list = before.slice(0, hunk.baseTo).join('')
  const marker = /^\s*-[ \t]/.test(before[hunk.baseTo - 1]!) ? '*' : '-'
  return `${list.trimEnd()}\n${marker} ${text}\n\n${before.slice(hunk.baseTo).join('')}`
}

/** Where a new rule goes as a suggestion of its own; null when it changes nothing. `own`: suggestions of the same writer, which are not in the way. */
export const placeOfNewRule = (markdown: string, section: FeatureRuleSection, text: string, own: Set<string> = new Set()): BlockSuggestionPlace | null => placeOfReply(markdown, withNewRule(markdown, section, text), own)

/** The title of a requirement in full depth that is gone: the note stands in the place of the whole requirement (DPH-1). */
const placeOfGoneRequirement = (markdown: string, rule: FeatureRule, why: string, own: Set<string>): BlockSuggestionPlace | null =>
  placeOfReply(markdown, applyUrgentFixChanges(markdown, [{ action: 'remove', feature: 0, rule, why }]), own)

/** The first change of a new text of the document as a suggestion of its own. */
function placeOfReply(markdown: string, reply: string, own: Set<string>): BlockSuggestionPlace | null {
  const plan = planSuggestions({ base: markdown, reply, kind: 'feature' })
  const planned = plan.suggestions[0]
  if (!planned) return null
  return (doc) => {
    const at = placeHunk(doc, plan.baseKeys, planned.hunk, own)
    return at ? { ...at, markdown: planned.markdown } : null
  }
}

/** Writes the findings as suggestions; answers each as it is kept, and an error that ended the writing. */
export async function writeFindings(env: FindingsEnv, input: FindingsInput): Promise<{ findings: StoredFinding[]; made: number; error: string | null }> {
  const { job, requestedBy, document, rules, commits } = input
  const { orgId, projectId } = job
  const user = { userId: requestedBy }
  const evidenceOn = env.evidenceOn({ orgId, userId: requestedBy })
  const ruleOf = (f: Finding) => (f.verdict === 'new' ? undefined : rules.get(f.rule.line))
  const confirmers = new Map<string, Awaited<ReturnType<typeof confirmersOf>>>()
  let right: RightWords[] = []
  const named = await env.suggestions.db.withOrg(
    orgId,
    async (tx) => {
      const known = input.findings.flatMap((f) => ruleOf(f)?.ruleId ?? [])
      for (const c of await confirmersOf(tx, known)) confirmers.set(c.ruleId, [...(confirmers.get(c.ruleId) ?? []), c])
      if (!input.isChosen) right = await rightIn(tx, document.id)
      const ids = ruleIdsOf(document.markdown)
      const fresh = document.approved ? 0 : input.findings.filter((f) => f.verdict === 'new').length
      return evidenceOn && ids.some(isStableRequirementId) ? allocateRuleIds(tx, { projectId, title: document.title, documentId: document.id }, ids, fresh) : []
    },
    { ...user, name: 'specs.feature_rechecks.findings_read' },
  )

  const withCode = input.findings.map((f) => (f.verdict === 'gone' || !evidenceOn ? [] : [...(f.code ? [f.code] : []), ...(f.more ?? [])].filter((c) => !isThere(ruleOf(f), c, f.verdict === 'changed'))))
  const asked = withCode.flat().map((c) => ({ repository: c.repository, path: c.path, lineFrom: c.from, lineTo: c.to, commit: commits.get(c.repository) ?? null }))
  const outcomes = document.approved ? [] : await checkCodeSources(env.evidence, { orgId, projectId, userId: requestedBy, byAgent: true }, asked)
  const sourceFor = (index: number, ref: string | null): SuggestedSources | undefined => {
    if (ref === null || !evidenceOn) return undefined
    const from = withCode.slice(0, index).flat().length
    const checked = outcomes.slice(from, from + withCode[index]!.length).flatMap((o) => ('code' in o ? [codeSource(o.code)] : []))
    const concluded = input.findings[index]!.concluded
    if (concluded && checked.length === 0) checked.push(conclusionSource(concluded))
    return checked.length > 0 ? { items: checked.map((c) => ({ anchor: ref, checked: c })), strict: false } : undefined
  }

  const actor: SuggestionActor = { userId: requestedBy, source: 'agent', sourceRef: `agent-job:${job.id}`, sourceDetails: { agentRunId: job.id, ...(input.model ? { model: input.model.slice(0, 100) } : {}) } }
  const own = new Set<string>()
  const out: StoredFinding[] = []
  let made = 0
  let error: string | null = null
  let nextId = 0
  for (const [i, f] of input.findings.entries()) {
    const rule = ruleOf(f)
    const ref = f.verdict === 'new' ? (named[nextId++] ?? null) : f.rule.ref
    const why = mask(f.why)
    const people = rule ? (confirmers.get(rule.ruleId) ?? []) : []
    const note = cutText(
      [
        ...(people.length > 0 && f.verdict !== 'new' ? [`${confirmedBy(people, cutText(f.rule.text, 400))} The code changed since.`] : []),
        ...(why ? [why] : []),
      ].join('\n'),
      SUGGESTION_LIMITS.noteChars,
    )
    const kept: StoredFinding = { verdict: f.verdict, ref, before: f.verdict === 'new' ? null : mask(f.rule.text), after: f.verdict === 'gone' ? null : mask(f.verdict === 'new' ? f.text : rewordedRule(f.rule.text, f.text)), why, suggestionId: null, asked: [], sources: f.verdict === 'changed' ? sourcesOf(rule) : [] }
    out.push(kept)
    // the code is wrong about this rule, and what it says goes into no document
    const decided = f.verdict === 'new' ? undefined : rightAbout(right, f.rule).find((w) => bringsBack(w, f.rule.text, kept.after))
    if (decided) kept.decided = decided.difference.number
    if (document.approved || error !== null || decided) continue
    const waiting = rule && input.waiting?.get(rule.ruleId)
    if (waiting) {
      Object.assign(kept, { suggestionId: waiting.suggestionId, asked: [...waiting.asked] })
      continue
    }
    const sources = sourceFor(i, ref)
    const id = rule && input.ids?.get(rule.ruleId)
    const more = { ...(id ? { id } : {}), ...(note ? { note } : {}), ...(sources ? { sources } : {}) }
    try {
      let result
      if (f.verdict === 'new') {
        const place = placeOfNewRule(document.markdown, f.section, `${ref ? `${ref}: ` : ''}${kept.after!}`, own)
        if (!place) continue
        result = await createBlockSuggestion(env.suggestions, actor, orgId, document.id, { ...more, place })
      } else {
        if (!rule) continue
        const whole = f.verdict === 'gone' && f.rule.kind === 'requirement' && f.rule.blockEnd !== undefined ? placeOfGoneRequirement(document.markdown, f.rule, why, own) : null
        if (whole) result = await createBlockSuggestion(env.suggestions, actor, orgId, document.id, { ...more, place: whole })
        else result = await createWrittenSuggestion(env.suggestions, actor, orgId, document.id, { ...more, write: f.verdict === 'gone' ? takeRuleOut(rule, why) : correctRule(rule, kept.after!) })
      }
      if ('skipped' in result) continue
      kept.suggestionId = result.row.id
      own.add(result.row.id)
      made++
    } catch (err) {
      const code = err instanceof ApiError ? err.code : null
      if (code === null || !['limit_reached', 'suggestions_paused', 'feature_disabled', 'not_found', 'personal_data_refused'].includes(code)) throw err
      // one rule's words that may not be written keep no other from theirs
      if (code !== 'personal_data_refused') error = code
    }
  }
  await askConfirmers(env, input, out, confirmers)
  return { findings: out, made, error }
}

/** The people who confirmed a rule get the agent's words for it into their queue. */
async function askConfirmers(env: FindingsEnv, input: FindingsInput, findings: StoredFinding[], confirmers: ReadonlyMap<string, Awaited<ReturnType<typeof confirmersOf>>>): Promise<void> {
  const { orgId, projectId } = input.job
  if (confirmers.size === 0 || !env.ruleChecks.flagEnabled({ orgId })) return
  const at = new Date(env.now())
  await env.suggestions.db.withOrg(
    orgId,
    async (tx: OrgTx) => {
      const project = await findLiveProject(tx, projectId)
      if (!project) return
      const people = await projectPeople(tx, project)
      const proposals: NewProposal[] = []
      input.findings.forEach((f, i) => {
        const kept = findings[i]!
        const rule = f.verdict === 'new' ? undefined : input.rules.get(f.rule.line)
        if (!rule || kept.suggestionId === null || kept.suggestionId === input.waiting?.get(rule.ruleId)?.suggestionId) return
        for (const { personId } of confirmers.get(rule.ruleId) ?? []) {
          if (!mayAnswer(people.get(personId))) continue
          proposals.push({ ruleId: rule.ruleId, personId, suggestionId: kept.suggestionId, text: kept.after, why: cutText(kept.why, 1_000) })
          kept.asked.push(personId)
        }
      })
      const written = await propose(tx, proposals, input.requestedBy, at)
      const counts = new Map<string, number>()
      for (const w of written) counts.set(w.personId, (counts.get(w.personId) ?? 0) + 1)
      await notifySent(tx, env.ruleChecks, projectId, input.requestedBy, counts, at)
    },
    { name: 'specs.feature_rechecks.ask' },
  )
}

interface PieceRow extends RulePiece {
  ruleId: string
}

/** The evidence of the rules in a feature's text, as RUL-2 counts it. */
const piecesOf = (tx: OrgTx, documentId: string) => tx.named('specs.feature_rechecks.pieces')<PieceRow>`
  select r.id as "ruleId", s.id as "sourceId", x.state, x.path, x.line_from as "lineFrom", x.line_to as "lineTo", coalesce(x.lines, '') as lines,
         x.now_path as "nowPath", x.now_line_from as "nowFrom", x.now_line_to as "nowTo", x.now_lines as "nowLines", x.changed_at as "changedAt",
         x.state <> 'checked' and x.changed_at <= c.found_at as "lostBefore"
  from (${RULES(tx, tx.fragment`f.document_id = ${documentId}`)}) r
    join requirement_sources s on s.org_id = ${tx.orgId} and s.document_id = r.document_id and s.anchor = r.anchor and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null
    join requirement_source_code x on x.org_id = s.org_id and x.source_id = s.id and x.state in ('checked', 'changed', 'gone')
    left join feature_code_commits c on c.org_id = s.org_id and c.document_id = s.document_id and c.repository_id = x.repository_id
  order by r.position, s.created_at, s.id`

/** The first rules of a feature's text (`rulesWithValues`, its rows read up to the text by the caller), by their line. */
export async function knownRules(tx: OrgTx, documentId: string, rules: readonly FeatureRule[]): Promise<Map<number, KnownRule>> {
  const rows = await tx.named('specs.feature_rechecks.rules')<{ id: string; ref: string | null; text: string }>`
    select id, ref, text from feature_rules where org_id = ${tx.orgId} and document_id = ${documentId} and gone_at is null order by position, id`
  const byRule = new Map<string, RulePiece[]>()
  for (const { ruleId, ...p } of await piecesOf(tx, documentId)) byRule.set(ruleId, [...(byRule.get(ruleId) ?? []), p])
  return new Map(rules.map((r, i): [number, KnownRule] => [r.line, { ...ruleInText(rows, i), ruleId: rows[i]!.id, pieces: byRule.get(rows[i]!.id) ?? [] }]))
}

/** The rule of a finding by the words it had: which of those with the same id and words it is. */
export function ruleInText(rows: ReadonlyArray<{ ref: string | null; text: string }>, index: number): RuleInText {
  const { ref, text } = rows[index]!
  const key = wordingKey(text.slice(0, FEATURE_RULE_LIMITS.ruleChars))
  return { ref, key, nth: rows.slice(0, index).filter((r) => r.ref === ref && wordingKey(r.text.slice(0, FEATURE_RULE_LIMITS.ruleChars)) === key).length }
}
