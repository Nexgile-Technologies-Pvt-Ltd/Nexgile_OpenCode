/**
 * OLD-4: the agent job `find_rules_in_old_specs`, one run of a plan in its other direction: an agent gets up to 30 rules of the code
 * and the old files, and says of each rule what the files say about it (docs/specs/old-specs.md).
 *
 * - The old texts stand in the prompt, whole while they are short, else the passages that share most words with the rules;
 *   the agent finds the others with the Specs tools, as the person who started the plan.
 * - A passage counts when its words are in the file. Then it becomes a finding as those of the first direction are, with
 *   its open point, or the rule is known to be in the file. "No file speaks of it" counts when the answer says so of that very rule; a
 *   rule that the answer leaves out, or whose passages are in no file, is tried again.
 */
import type { OrgTx } from '@nexgile/db'
import { OLD_SPEC_LIMITS } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { quoteIndex } from '@nexgile/spec-model'
import { kindBetween, largestMoney, sameInOtherUnits } from '@nexgile/spec-model/old-spec-kinds'
import { buildOldSpecRulesPrompt, OLD_SPEC_RULES_FILES, parseOldSpecRulesReply, piecesFor, type FilePiece, type FileToSearch, type RulePassage, type RuleToFind } from '@nexgile/spec-model/old-spec-rules'
import { languageToWrite } from '../agent-language.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import type { AgentJobRow } from '../agent-jobs/store.ts'
import { authorizeSpecs } from '../authz.ts'
import { cutText } from '../feature-rechecks/findings.ts'
import { rulesOfNow } from '../rule-certainty.ts'
import { projectWritingStandard } from '../templates.ts'
import { uuidArray } from '../work-items/rules.ts'
import { sentenceKeys } from './differences.ts'
import type { OldSpecsEnv } from './env.ts'
import { groupOf, headings, saysTheSame, shareWithCopies } from './kind.ts'
import { isSameDifference } from './known.ts'
import { amountOf, readRules, writeRules, type RuleValues } from './rules.ts'
import { filesToSearch, type KnownRule } from './sort-rules.ts'
import { findingsOf, insertFindings, planOfJob, readFiles, type FileRow, type FindingRow, type PlanRow } from './store.ts'
import { Passages, textToCompare } from './texts.ts'

export const FIND_RULES_KIND = 'find_rules_in_old_specs'
export const OLD_SPECS_FROM_CODE_FLAG = 'specs.old_specs_from_code'
const L = OLD_SPEC_LIMITS
/** Characters of old text that are read for one run, to find the passages that it shows. */
const READ_CHARS = 4_000_000

interface FindRulesReport extends Record<string, unknown> {
  kind: typeof FIND_RULES_KIND
  counts: { rules?: number; same?: number; differs?: number; onlyCode?: number }
}

interface RunContext {
  planId: string
  rules: Array<{ key: string; ruleId: string; textKey: string }>
  files: Array<{ key: string; rowId: string; version: number }>
}

export function findRulesKind(envOf: () => OldSpecsEnv): AgentJobKind {
  const isOn = (env: OldSpecsEnv, orgId: string, userId: string) => env.flagEnabled({ orgId, userId }) && env.switchOn(OLD_SPECS_FROM_CODE_FLAG, { orgId, userId })
  return {
    kind: FIND_RULES_KIND,
    automatable: false,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (input.source !== 'automation' || !input.oldSpecs) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, { ...actor, source: 'person' }, 'document.edit', { projectId: input.projectId })
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: FIND_RULES_KIND, counts: {} } satisfies FindRulesReport }
    },

    async buildRequest(tx, job, { specsTools }) {
      const env = envOf()
      const { requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!isOn(env, job.orgId, requestedBy)) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      if (!specsTools) throw new AgentJobTargetGone('no_tools', 'feature_disabled')
      const plan = await planOfJob(tx, job.id, { lock: false })
      if (!plan) throw new AgentJobTargetGone('plan_deleted')
      const looking = (await readRules(tx, plan.id)).filter((r) => r.state === 'looking')
      const { rules, asked } = await textsOfRules(tx, looking)
      if (rules.length === 0) throw new AgentJobTargetGone('rules_gone')
      const rows = filesToSearch(looking, await readFiles(tx, plan.id))
      const { files, all, run } = await textsOfFiles(tx, rows, rules)
      if (files.length === 0) throw new AgentJobTargetGone('files_gone')
      const { language } = await projectWritingStandard(tx, job.projectId)
      return {
        prompt: buildOldSpecRulesPrompt({ rules, files, moreFiles: all - files.length, tools: { ...specsTools, outline: false }, language: languageToWrite(rules.map((r) => r.text).join('\n'), language) }),
        context: { planId: plan.id, rules: asked, files: run } satisfies RunContext,
        noFiles: true,
        specsTools: true,
        needsTools: true,
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const run = raw as RunContext
      const answers = parseOldSpecRulesReply(result.reply, run.rules.map((r) => r.key), run.files.map((f) => f.key))
      if (!answers) return { error: 'no_verdict', detail: 'no_rules_block' }
      const { orgId, requestedBy } = job
      if (!requestedBy) return { error: 'target_gone', detail: 'requester_deleted' }
      if (!isOn(env, orgId, requestedBy)) return { error: 'feature_disabled', status: 'canceled' }
      const counts = await env.db.withOrg(orgId, (tx) => keepRules(tx, env, job, run, answers), { userId: requestedBy, name: 'specs.old_specs.keep_rules' })
      await saveReport(jobs, job, (r) => ({ ...r, counts }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}

/** The rules of a run in the words they were taken for; one that has others by now waits for another run. */
async function textsOfRules(tx: OrgTx, looking: readonly KnownRule[]): Promise<{ rules: RuleToFind[]; asked: RunContext['rules'] }> {
  const now = await rulesOfNow(tx, looking.map((r) => r.ruleId))
  const titles = new Map((await tx.named('specs.old_specs.rule_documents')<{ id: string; title: string }>`
    select id, title from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set([...now.values()].map((r) => r.documentId))])}::uuid[])`).map((d) => [d.id, d.title]))
  const rules: RuleToFind[] = []
  const asked: RunContext['rules'] = []
  for (const row of looking) {
    const rule = now.get(row.ruleId)
    if (!rule || rule.gone || rule.textKey !== row.textKey) continue
    const key = `R${rules.length + 1}`
    rules.push({ key, text: redactSecretsInText(rule.text), under: titles.get(rule.documentId) ?? '' })
    asked.push({ key, ruleId: row.ruleId, textKey: row.textKey })
  }
  return { rules, asked }
}

/** What the prompt shows of the files: all of them whole, or of each the passages that share most words with the rules. */
async function textsOfFiles(tx: OrgTx, rows: readonly FileRow[], rules: readonly RuleToFind[]): Promise<{ files: FileToSearch[]; all: number; run: RunContext['files'] }> {
  const passages = new Passages(tx)
  const texts: Array<{ row: FileRow; version: number; text: string; pieces: Array<Omit<FilePiece, 'file'>> }> = []
  let read = 0
  for (const row of rows) {
    if (texts.length >= OLD_SPEC_RULES_FILES) break
    // the ones after that are named, and found with the tools
    if (read > READ_CHARS) {
      texts.push({ row, version: row.version ?? 0, text: '', pieces: [] })
      continue
    }
    const found = await textToCompare(tx, passages, row)
    // a near-copy that says nothing of its own says what its original says
    if (!found?.text.trim() || found.version !== row.version) continue
    read += found.text.length
    const own = row.copyOf === null ? ((await passages.of(row.fileId))?.passages ?? []) : found.text.split(/\n{2,}/).map((text) => ({ headingPath: [], text }))
    texts.push({ row, version: found.version, text: found.text, pieces: own.map((p) => ({ headingPath: p.headingPath, text: p.text })) })
  }
  const keyOf = (i: number) => `F${i + 1}`
  const isWhole = texts.every((t) => t.text !== '') && texts.reduce((n, t) => n + t.text.length, 0) <= L.charsForRules
  const shown = isWhole ? null : Map.groupBy(piecesFor(rules.map((r) => r.text), texts.flatMap((t, i) => t.pieces.map((p): FilePiece => ({ file: keyOf(i), ...p }))), L.charsForRules), (p) => p.file)
  return {
    files: texts.map((t, i) => ({ key: keyOf(i), id: t.row.fileId, name: t.row.name, markdown: shown ? withHeadings(shown.get(keyOf(i)) ?? []) : t.text, whole: shown === null })),
    all: rows.length,
    run: texts.map((t, i) => ({ key: keyOf(i), rowId: t.row.id, version: t.version })),
  }
}

function withHeadings(pieces: readonly FilePiece[]): string {
  const lines: string[] = []
  let above = ''
  for (const p of pieces) {
    const path = p.headingPath.join(' › ')
    if (path !== above && path !== '') lines.push(`## ${path}`)
    above = path
    lines.push(p.text)
  }
  return lines.join('\n\n')
}

/** Writes what the run found of each rule. One that the answer leaves out, or whose passages are in no file, stays as it is: the end of the job puts it back. */
async function keepRules(tx: OrgTx, env: OldSpecsEnv, job: AgentJobRow, run: RunContext, answers: ReadonlyMap<string, RulePassage[]>): Promise<FindRulesReport['counts']> {
  const counts = { rules: 0, same: 0, differs: 0, onlyCode: 0 }
  const plan = await planOfJob(tx, job.id, { lock: true })
  if (!plan) return counts
  const at = new Date(env.now())
  const files = await readFiles(tx, plan.id)
  const known = new Map((await readRules(tx, plan.id)).map((r) => [r.ruleId, r]))
  const now = await rulesOfNow(tx, run.rules.map((r) => r.ruleId))
  const passages = new Passages(tx)
  const rowOf = new Map(run.files.flatMap((f) => {
    const row = files.find((r) => r.id === f.rowId)
    return row?.state === 'done' && row.version === f.version ? [[f.key, row] as const] : []
  }))
  const values: RuleValues[] = []
  const fresh: FindingRow[] = []
  const named: Array<{ file: FileRow; oldKeys: string[] }> = []
  for (const asked of run.rules) {
    const row = known.get(asked.ruleId)
    const rule = now.get(asked.ruleId)
    const answer = answers.get(asked.key)
    if (row?.state !== 'looking' || row.textKey !== asked.textKey || !answer) continue
    if (!rule || rule.gone || rule.textKey !== asked.textKey) continue
    const text = redactSecretsInText(rule.text)
    const proven: Array<{ file: FileRow; says: RulePassage['says']; said: RulePassage; exact: string; headingPath: string[]; page: number | null; oldKeys: string[] }> = []
    for (const said of answer) {
      const file = rowOf.get(said.file)
      const read = file && (await passages.of(file.fileId))
      if (!file || !read || read.version !== file.version) continue
      const place = quoteIndex(read.passages, L.quoteChars).find(said.quote, said.section)
      if (typeof place === 'string') continue
      // the agent took another unit for a difference
      const says = said.says === 'differs' && said.kind !== 'condition' && sameInOtherUnits(place.exact, text) ? 'same' : said.says
      proven.push({ file, says, said, exact: place.exact, headingPath: headings(place.headingPath), page: await passages.pageOf(file.fileId, place), oldKeys: sentenceKeys(place.exact, read.passages.slice(place.passage)) })
    }
    if (answer.length > 0 && proven.length === 0) {
      values.push({ ...row, error: 'quotes_missing' })
      continue
    }
    named.push(...proven.map(({ file, oldKeys }) => ({ file, oldKeys })))
    const differs = proven.filter((p) => p.says === 'differs')
    for (const p of differs) {
      const finding: FindingRow = {
        id: Bun.randomUUIDv7(),
        planFileId: p.file.id,
        sameId: '',
        kind: 'differs',
        title: cutText(redactSecretsInText(p.said.title), 300) || null,
        quote: p.exact,
        headingPath: p.headingPath,
        documentId: rule.documentId,
        ruleId: rule.id,
        documentQuote: cutText(text, L.quoteChars),
        documentHeading: rule.ref,
        pointId: null,
        pointState: 'waiting',
        pointError: null,
        codeState: null,
        code: [],
        agentJobId: job.id,
        difference: p.said.kind ?? kindBetween(p.exact, text),
        silent: p.said.silent && redactSecretsInText(p.said.silent),
        page: p.page,
        amount: largestMoney([p.exact, text]),
        oldKeys: p.oldKeys,
        nowKeys: [rule.textKey],
      }
      const alike = fresh.find((f) => saysTheSame(f, finding) && groupOf(files.find((r) => r.id === f.planFileId)!) === groupOf(p.file))
      if (alike?.planFileId === finding.planFileId) continue
      fresh.push({ ...finding, sameId: alike?.sameId ?? finding.id })
    }
    const same = differs.length > 0 ? undefined : proven.find((p) => p.says === 'same')
    const base = { id: row.id, ruleId: row.ruleId, textKey: row.textKey, tries: 0, error: null, run: row.run, lookedAt: at, amount: amountOf(text), planFileId: null, version: null }
    if (differs.length > 0) values.push({ ...base, state: 'differs' })
    else if (same) values.push({ ...base, state: 'same', planFileId: same.file.id, version: same.file.version, quote: same.exact, headingPath: same.headingPath, page: same.page })
    else values.push({ ...base, state: 'only_code' })
    counts.rules++
    if (differs.length > 0) counts.differs++
    else if (same) counts.same++
    else counts.onlyCode++
  }
  await dropAnswered(tx, plan, run.rules.filter((r) => values.some((v) => v.ruleId === r.ruleId && v.error === null)), named)
  await insertFindings(tx, plan, fresh, at)
  await writeRules(tx, plan, values, at)
  const touched = files.filter((f) => fresh.some((x) => x.planFileId === f.id))
  if (touched.length > 0) await shareWithCopies(tx, plan, files, touched, passages, at)
  return counts
}

/** What the plan said before and what this run answered anew: of a rule in the words it had, and that nothing of today has a statement which a rule has. */
async function dropAnswered(tx: OrgTx, plan: PlanRow, rules: RunContext['rules'], named: ReadonlyArray<{ file: FileRow; oldKeys: string[] }>): Promise<void> {
  const files = [...new Set(named.map((n) => n.file.id))]
  const only = (await findingsOf(tx, files)).filter((f) => f.kind === 'only_old' && named.some((n) => n.file.id === f.planFileId && isSameDifference({ oldKeys: n.oldKeys, nowSide: 'none', nowKeys: [] }, { oldKeys: f.oldKeys.length > 0 ? f.oldKeys : sentenceKeys(f.quote), nowSide: 'none', nowKeys: [] })))
  await tx.named('specs.old_specs.findings_answered')`
    delete from old_spec_findings where org_id = ${tx.orgId} and plan_id = ${plan.id}
      and (same_id = any(${uuidArray([...new Set(only.map((f) => f.sameId))])}::uuid[]) or rule_id = any(${uuidArray(rules.map((r) => r.ruleId))}::uuid[]))`
}
