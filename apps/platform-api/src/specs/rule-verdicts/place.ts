/**
 * OLD-3: where the outcome of a check goes. Nothing here changes a rule of a document: a person accepts it, or decides.
 *
 * - **Words that an agent wrote again and another one agreed to** (or that a person chose) go into the proposal, as long as
 *   nobody created the document; into a document of the project as a suggestion on the rule's own line, with its lines of code.
 * - **A rule that people confirmed** and that does not say what the code does becomes an open point (RUL-4), with what the
 *   reader found on its other side.
 *
 * What cannot be written waits for a person, with the reason. One worker takes a rule on at a time (`takeToPlace`). One that ends, or stands still, half way
 * leaves the rest to the next (`stillToPlace`), which finds the words that were written already by their id (`idOfWords`).
 */
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS, REQUIREMENT_SOURCE_LIMITS } from '@nexgile/platform-client'
import type { FeatureRule } from '@nexgile/spec-model/feature-rules'
import { rulesWithValues } from '@nexgile/spec-model/rule-values'
import { withRuleText } from '@nexgile/spec-model/rule-verdicts'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { ApiError } from '../../http/errors.ts'
import type { DocumentProposal } from '../agent-chat/proposals.ts'
import { readMessage } from '../agent-chat/store.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { holdsQuote } from '../flags/place.ts'
import { heldPlaces, type ProposalFlag } from '../flags/stored.ts'
import { cutText, knownRules, writeFindings, type Finding, type KnownRule } from '../feature-rechecks/findings.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { ruleWithCode } from '../open-points/behaviour.ts'
import { createPoint, OpenPointExists } from '../open-points/service.ts'
import { readPoint } from '../open-points/store.ts'
import { HOLDS, wordingKey } from '../rule-certainty.ts'
import { uuidArray } from '../work-items/rules.ts'
import { raisesPoints } from '../rule-checks/code-wrong.ts'
import { saidOfCode } from '../said-of-code.ts'
import type { RuleVerdictsEnv } from './env.ts'
import { hasOtherCode, rulesWithCode } from './evidence.ts'
import { agentJobOf, stillToPlace, takeToPlace, writeVerdicts, type VerdictRow } from './store.ts'
import { takeBackEarlier } from './take-back.ts'

/** Rules placed in one go. */
const AT_ONCE = 100

export interface PlaceFor {
  orgId: string
  projectId: string
  runId: string
  /** As whom: the person the run works for, or the one who decided. */
  userId: string
}

const placed = (row: VerdictRow, more: Partial<VerdictRow> = {}): VerdictRow => ({ ...row, toPlace: null, placeError: null, ...more })
/** Its words are others by now: nothing that was read says anything of them. */
const changedMeanwhile = (row: VerdictRow): VerdictRow => placed(row, { state: 'skipped', reason: 'changed_meanwhile', decidedBy: null, decidedAt: null })
/** Its lines say something else since they were read (rule-evidence/pushes.ts), so what was found is of code that is gone: the rule keeps its words. */
const codeChanged = (row: VerdictRow): VerdictRow => placed(row, { state: 'skipped', reason: 'code_changed', text: row.versions[0]!.text, wordingKey: row.beforeKey })
/** People decided that the code is wrong about it, or what the sentence says: its words stay. */
const decidedOtherwise = (row: VerdictRow): VerdictRow => placed(row, { state: 'skipped', reason: 'code_is_wrong', text: row.versions[0]!.text, wordingKey: row.beforeKey })
/** A person sees to it: the words are kept, and may be chosen again. */
const waits = (row: VerdictRow, reason: 'not_placed' | 'created_meanwhile', error: string | null = null): VerdictRow => placed(row, { state: 'person', reason, placeError: error, decidedBy: null, decidedAt: null })

/** Brings the outcome of checked rules where it belongs, until nothing of the run waits for that. */
export async function placeVerdicts(env: RuleVerdictsEnv, p: PlaceFor): Promise<number> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(p.orgId, work, { userId: p.userId, name: `specs.rule_verdicts.${name}` })
  let count = 0
  for (;;) {
    const at = new Date(env.now())
    const rows = await inOrg('take', (tx) => takeToPlace(tx, p.runId, at, AT_ONCE))
    if (rows.length === 0) return count
    count += rows.length
    const later: VerdictRow[] = []
    for (const row of rows) {
      // after a stand of ten minutes another server has them, and may be through with them
      if (row.toPlace === 'point') await inOrg('point', async (tx) => (await stillToPlace(tx, [row], at)).length > 0 && writeVerdicts(tx, [await asPoint(env, tx, p, row)], new Date(env.now())))
      else if (row.recoveryDocumentId === null) later.push(row)
      else {
        const next = await inOrg('proposal', async (tx) => ((await stillToPlace(tx, [row], at)).length > 0 ? intoProposal(env, tx, row) : null))
        if (next) later.push(next)
      }
    }
    for (const [documentId, of] of Map.groupBy(later, (r) => r.documentId!)) {
      const mine = await inOrg('mine', (tx) => stillToPlace(tx, of, at))
      if (mine.length > 0) await asSuggestions(env, p, documentId, mine, at, inOrg)
    }
  }
}

/** The words into the proposal. Answers the rule as one of the project when somebody created the document meanwhile, and the rule is in its text. */
async function intoProposal(env: RuleVerdictsEnv, tx: OrgTx, row: VerdictRow): Promise<VerdictRow | null> {
  const at = new Date(env.now())
  const read = async () => (await tx.named('specs.rule_verdicts.proposal_of')<{ messageId: string; proposalId: string; documentId: string | null }>`
    select message_id as "messageId", proposal_id as "proposalId", document_id as "documentId" from recovery_documents where org_id = ${tx.orgId} and id = ${row.recoveryDocumentId}`)[0]
  const before = await read()
  // whoever creates the document holds the answer first, too
  const message = before && (await readMessage(tx, before.messageId, { lock: true }))
  const doc = message && (await read())
  const keep = async (next: VerdictRow) => {
    await writeVerdicts(tx, [next], at)
    return null
  }
  if (!doc) return keep(changedMeanwhile(row))
  if (doc.documentId !== null) {
    const rule = (await syncFeatureRules(tx, doc.documentId, at)) && (await ruleWithWords(tx, doc.documentId, row.beforeKey))
    if (!rule) return keep(waits(row, 'created_meanwhile'))
    return { ...row, recoveryDocumentId: null, documentId: doc.documentId, ruleId: rule }
  }
  const proposal = message!.proposals.find((p): p is DocumentProposal => p.id === doc.proposalId && p.kind === 'document')
  // WHL-4: a person decided what this sentence says, before the page was taken over
  if (row.anchor !== null && row.state !== 'decided' && heldPlaces(proposal?.flags).has(row.anchor)) return keep(decidedOtherwise(row))
  const rules = proposal ? rulesWithValues(proposal.markdown) : []
  const rule = ruleOf(rules, row)
  const markdown = proposal && rule && withRuleText(proposal.markdown, rule, row.text)
  if (!markdown) return keep(changedMeanwhile(row))
  const anchors = new Map(sourceAnchorsOf(markdown, 'feature').map((a) => [a.id, a.text]))
  const flags = proposal.flags && { flags: proposal.flags.map((f) => (f.anchor === row.anchor ? withLine(f, anchors.get(f.anchor) ?? f.anchorText) : f)) }
  const next: DocumentProposal = { ...proposal, markdown, ...flags, ...(proposal.sources ? { sources: proposal.sources.map((s) => ({ ...s, anchorText: s.anchor === row.anchor ? (anchors.get(s.anchor) ?? s.anchorText) : s.anchorText })) } : {}) }
  await tx.named('specs.rule_verdicts.proposal_write')`
    update spec_agent_chat_messages set proposals = ${JSON.stringify(message!.proposals.map((p) => (p.id === proposal.id ? next : p)))}::text::jsonb where org_id = ${tx.orgId} and id = ${message!.id}`
  return keep(placed(row))
}

/** SOU-2: a flag at its line with other words. An answer that would change words which are gone is none any more. */
export function withLine(flag: ProposalFlag, line: string): ProposalFlag {
  if (flag.quote === null || holdsQuote(line, flag.quote)) return { ...flag, anchorText: line }
  const answers = flag.answers.filter((a) => a.side === 'there' || a.change === 'keep')
  return { ...flag, anchorText: line, quote: null, answers: answers.length > 1 ? answers : [], recommended: null }
}

/** The rule of the proposal: the one in its place, else the only one with its words (first ones, or those it was given before). */
function ruleOf(rules: readonly FeatureRule[], row: VerdictRow): FeatureRule | null {
  const keys = new Set(row.versions.map((v) => wordingKey(v.text)))
  const there = rules[row.position]
  if (there && keys.has(wordingKey(there.text))) return there
  const same = rules.filter((r) => keys.has(wordingKey(r.text)))
  return same.length === 1 ? same[0]! : null
}

async function ruleWithWords(tx: OrgTx, documentId: string, key: string): Promise<string | null> {
  const rows = await tx.named('specs.rule_verdicts.rule_with_words')<{ id: string }>`
    select id from feature_rules where org_id = ${tx.orgId} and document_id = ${documentId} and gone_at is null and ${HOLDS(tx, tx.fragment`feature_rules`)} and text_key = ${key} order by position, id limit 1`
  return rows[0]?.id ?? null
}

type InOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => Promise<T>

/** The words as suggestions in a document of the project, each on its rule's own line. */
async function asSuggestions(env: RuleVerdictsEnv, p: PlaceFor, documentId: string, rows: readonly VerdictRow[], takenAt: Date, inOrg: InOrg): Promise<void> {
  const seen = await inOrg('document', async (tx) => {
    const at = new Date(env.now())
    const project = await findLiveProject(tx, p.projectId)
    const mayWrite = project !== null && (await allowedSpecsActions(tx, { userId: p.userId }, project)).allowed.includes('document.suggest')
    if (!(await syncFeatureRules(tx, documentId, at))) return null
    const [document] = await tx.named('specs.rule_verdicts.document')<{ title: string; markdown: string; approved: boolean }>`
      select title, markdown, lock = 'approved' as approved from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null and retired_at is null`
    if (!document) return null
    const rules = rulesWithValues(document.markdown)
    const code = new Map((await rulesWithCode(tx, p.projectId, [documentId])).map((r) => [r.id, r]))
    return { document, mayWrite, jobId: await agentJobOf(tx, p.runId, rows[0]!.id), rules, known: await knownRules(tx, documentId, rules), code }
  })
  const byRule = new Map<string, { line: number; rule: FeatureRule; known: KnownRule }>()
  for (const rule of seen?.rules ?? []) {
    const known = seen!.known.get(rule.line)
    if (known) byRule.set(known.ruleId, { line: rule.line, rule, known })
  }
  const out: VerdictRow[] = []
  const asked: Array<{ row: VerdictRow; finding: Finding }> = []
  /** Words that a person chose. */
  const chosen: typeof asked = []
  const rulesAt = new Map<number, KnownRule>()
  const commits = new Map<string, string>()
  for (const row of rows) {
    const there = row.ruleId === null ? undefined : byRule.get(row.ruleId)
    if (!there || there.known.key !== row.beforeKey) out.push(changedMeanwhile(row))
    // what a person chose is theirs, whatever became of the code
    else if (row.state !== 'decided' && hasOtherCode(seen!.code.get(row.ruleId!) ?? { evidence: [] }, row)) out.push(codeChanged(row))
    else if (seen!.document.approved) out.push(waits(row, 'not_placed', 'document_approved'))
    else if (!seen!.mayWrite) out.push(waits(row, 'not_placed', 'forbidden'))
    else {
      rulesAt.set(there.line, there.known)
      const [code, ...more] = row.code.map((c) => ({ repository: c.repository, path: c.path, from: c.from, to: c.to }))
      for (const c of row.code) if (c.commit && !commits.has(c.repository)) commits.set(c.repository, c.commit)
      const finding: Finding = { verdict: 'changed', rule: there.rule, text: row.text, why: whyOf(row), code: code ?? null, more }
      ;(row.state === 'decided' ? chosen : asked).push({ row, finding })
    }
  }
  // written by a try before this one, which ended before it said so
  const ids = new Map([...asked, ...chosen].map(({ row }) => [row.ruleId!, idOfWords(row)]))
  const there = await inOrg('written_already', (tx) => tx.named('specs.rule_verdicts.written_already')<{ id: string; isOver: boolean }>`
    select id, status in ('withdrawn', 'outdated') as "isOver" from spec_suggestions where org_id = ${tx.orgId} and document_id = ${documentId} and id = any(${uuidArray([...ids.values()])}::uuid[])`)
  const waiting = new Map<string, { suggestionId: string; asked: string[] }>()
  for (const [ruleId, id] of ids) {
    const words = there.find((t) => t.id === id)
    if (words) ids.delete(ruleId)
    if (words && !words.isOver) waiting.set(ruleId, { suggestionId: id, asked: [] })
  }
  // the words for the code that was there before would be in the way
  await takeBackEarlier(env, p.orgId, p.projectId, [...asked, ...chosen].map((a) => a.row.ruleId!), rows.map((r) => r.id))
  for (const [some, isChosen] of [[asked, false], [chosen, true]] as const) {
    if (some.length === 0) continue
    const written = await writeFindings(env, {
      job: { id: seen!.jobId ?? p.runId, orgId: p.orgId, projectId: p.projectId },
      requestedBy: p.userId,
      model: undefined,
      document: { id: documentId, ...seen!.document },
      rules: rulesAt,
      findings: some.map((a) => a.finding),
      commits,
      isChosen,
      waiting,
      ids,
    })
    some.forEach(({ row }, i) => {
      const id = written.findings[i]?.suggestionId ?? null
      if (written.findings[i]?.decided !== undefined) out.push(decidedOtherwise(row))
      else out.push(id === null ? waits(row, 'not_placed', written.error ?? 'in_the_way') : placed(row, { suggestionId: id }))
    })
  }
  await inOrg('placed', async (tx) => writeVerdicts(tx, await stillToPlace(tx, out, takenAt, { hold: true }), new Date(env.now())))
}

/** The suggestion that these words of a rule become, the same one each time they are tried. */
const idOfWords = (row: VerdictRow): string => Bun.randomUUIDv5(row.text, row.id)

/** Why the rule got other words: what the last reader that did not agree said of the ones before. */
function whyOf(row: VerdictRow): string {
  const read = row.versions.findLast((v) => (v.verdict === 'wrong' || v.verdict === 'not_whole') && v.why !== '')
  return read ? `${read.why} The code: ${read.says}` : ''
}

const span = (c: { path: string; from: number; to: number }) => `${c.path}:${c.from}${c.to > c.from ? `-${c.to}` : ''}`

/** What the reader says of a rule, for the other side of a point. */
export function statementOf(row: Pick<VerdictRow, 'versions' | 'code' | 'commitSha' | 'checkedAt'>): string {
  const { says, why } = row.versions.at(-1)!
  const place = `${cutText(row.code.map(span).join(', '), 400)}${row.commitSha ? `, commit ${row.commitSha.slice(0, 12)}` : ''}`
  const head = `A check against the code${row.checkedAt ? ` on ${row.checkedAt.toISOString().slice(0, 10)}` : ''}`
  return saidOfCode(head, [says, why].filter((s) => s !== '').join(' '), { place }, REQUIREMENT_SOURCE_LIMITS.quoteChars)
}

/** Refusals that keep one point from being made, and nothing else. */
const OWN: ReadonlySet<string> = new Set(['limit_reached', 'personal_data_refused', 'forbidden', 'validation_failed', 'feature_disabled', 'not_found', 'conflict'])

/** A rule that people confirmed and the code does not bear out, as an open point; the one there is, when somebody asks about it already. */
async function asPoint(env: RuleVerdictsEnv, tx: OrgTx, p: PlaceFor, row: VerdictRow): Promise<VerdictRow> {
  if (!raisesPoints(env.points, p.orgId, p.userId)) return placed(row, { placeError: 'feature_disabled' })
  const project = await findLiveProject(tx, p.projectId)
  const rule = row.ruleId && project ? await ruleWithCode(tx, project.id, row.ruleId, new Date(env.now())) : null
  if (!project || !rule || rule.textKey !== row.beforeKey) return changedMeanwhile(row)
  const now = (await rulesWithCode(tx, project.id, [rule.documentId])).find((r) => r.id === rule.id)
  if (now && hasOtherCode(now, row)) return codeChanged(row)
  if (!(await allowedSpecsActions(tx, { userId: p.userId }, project)).allowed.includes('document.suggest')) return placed(row, { placeError: 'forbidden' })
  try {
    const point = await createPoint(tx, env.points, { userId: p.userId }, { userId: p.userId, source: 'agent' }, project, {
      body: { kind: 'behaviour', title: cutText(`Does the code say something else? ${rule.ref ?? rule.text}`, OPEN_POINT_LIMITS.titleChars), ruleId: rule.id, sides: [{ target: { kind: 'statement', statement: statementOf(row) } }] },
      links: [],
      state: 'proposed',
    })
    return placed(row, { pointId: point.id })
  } catch (err) {
    // both are found before anything was written
    if (err instanceof OpenPointExists) return placed(row, { pointId: (await readPoint(tx, project.id, err.point.number))?.id ?? null })
    if (err instanceof ApiError && OWN.has(err.code)) return placed(row, { placeError: err.code })
    throw err
  }
}
