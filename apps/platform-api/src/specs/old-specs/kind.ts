/**
 * RUL-9: the agent job `compare_old_specs`, one run of a plan: an agent reads up to ten old files and says what today's
 * documents say otherwise, and what no document says (docs/specs/old-specs.md).
 *
 * - Only the work of a plan creates it (work.ts); SAG-01's create route does not list the kind.
 * - The old texts stand in the prompt. Today's documents are read with the Specs tools, as the person who started the plan,
 *   and the code in a checkout of the project's first repository.
 * - Nothing the agent says counts without its words: the statement has to be in the old file, the passage in today's document
 *   (or the rule in the feature), and lines of code in the repository. What is not there is counted as `unproven`.
 * - The answer becomes findings (`old_spec_findings`). Near-copies that say the same get one each, with the same `same_id`.
 *   The open points are made after the run (points.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { OLD_SPEC_LIMITS } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { documentPassages, quoteIndex } from '@nexgile/spec-model'
import { kindBetween, largestMoney, sameInOtherUnits } from '@nexgile/spec-model/old-spec-kinds'
import { buildOldSpecsPrompt, OLD_SPECS_DOCUMENTS, parseOldSpecsReply, partEnd, type OldSpecAnswer, type OldSpecCode, type OldSpecText } from '@nexgile/spec-model/old-specs'
import { textKey } from '@nexgile/spec-model/quote-find'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import { languageToWrite } from '../agent-language.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import type { AgentJobRow } from '../agent-jobs/store.ts'
import { authorizeSpecs } from '../authz.ts'
import { cutText } from '../feature-rechecks/findings.ts'
import { namedRule } from '../open-points/behaviour.ts'
import { rulesOfNow } from '../rule-certainty.ts'
import { checkedPieces, type CheckedPiece } from '../second-look/kind.ts'
import { projectWritingStandard } from '../templates.ts'
import { sentenceKeys, sha256 } from './differences.ts'
import type { OldSpecsEnv } from './env.ts'
import { deleteFindings, findingsOf, insertFindings, planOfJob, readFiles, writeFiles, type CodePlace, type FileRow, type FindingRow, type PlanRow } from './store.ts'
import { Passages, textToCompare } from './texts.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export const COMPARE_OLD_SPECS_KIND = 'compare_old_specs'
const L = OLD_SPEC_LIMITS
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const HEADINGS = 20
const HEADING_CHARS = 300

/** What the job's report holds: the repository that is looked at, and counts. */
interface OldSpecsReport extends Record<string, unknown> {
  kind: typeof COMPARE_OLD_SPECS_KIND
  repository: { fullName: string; defaultBranch: string } | null
  counts: { files?: number; differs?: number; onlyOld?: number }
}
const reportOf = (result: unknown) => result as OldSpecsReport

/** A file of the run, as its text was when the prompt was made. `key` null: a near-copy that says nothing of its own. */
interface RunFile {
  rowId: string
  key: string | null
  version: number
  from: number
  to: number
  length: number
}
interface RunContext {
  planId: string
  files: RunFile[]
}

/** The documents that say what the product does: not a spec's tasks. */
async function todaysDocuments(tx: OrgTx, projectId: string): Promise<{ documents: Array<{ id: string; kind: string; title: string }>; more: number }> {
  const rows = await tx.named('specs.old_specs.documents')<{ id: string; kind: string; title: string; total: number }>`
    select d.id, d.kind, case when s.id is null then d.title else s.title || ' › ' || d.title end as title, count(*) over ()::int as total
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and d.kind in ('feature', 'product', 'steering', 'system_design', 'requirements', 'bugfix', 'design')
      and s.deleted_at is null
    order by array_position(array['feature', 'product', 'system_design', 'steering', 'requirements', 'bugfix', 'design'], d.kind), ${nameOrder(tx, tx.fragment`d.title`)}, d.id limit ${OLD_SPECS_DOCUMENTS}`
  return { documents: rows.map(({ id, kind, title }) => ({ id, kind, title })), more: Math.max(0, (rows[0]?.total ?? 0) - rows.length) }
}

export function compareOldSpecsKind(envOf: () => OldSpecsEnv): AgentJobKind {
  return {
    kind: COMPARE_OLD_SPECS_KIND,
    automatable: false,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (input.source !== 'automation' || !input.oldSpecs) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, { ...actor, source: 'person' }, 'document.edit', { projectId: input.projectId })
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: COMPARE_OLD_SPECS_KIND, repository: input.oldSpecs.repository, counts: {} } satisfies OldSpecsReport }
    },

    async buildRequest(tx, job, { specsTools }) {
      const env = envOf()
      const { requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!env.flagEnabled({ orgId: job.orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      if (!specsTools) throw new AgentJobTargetGone('no_tools', 'feature_disabled')
      const plan = await planOfJob(tx, job.id, { lock: false })
      if (!plan) throw new AgentJobTargetGone('plan_deleted')
      const rows = (await readFiles(tx, plan.id)).filter((r) => r.state === 'comparing')
      const passages = new Passages(tx)
      const texts: OldSpecText[] = []
      const files: RunFile[] = []
      const keys = new Map<string, string>()
      // the originals first: a copy names its own
      for (const row of rows.toSorted((a, b) => Number(a.copyOf !== null) - Number(b.copyOf !== null) || a.position - b.position)) {
        const read = await textToCompare(tx, passages, row)
        if (!read) continue
        const { version, text } = read
        const from = row.version === version || row.readTo === 0 ? Math.min(row.readTo, text.length) : 0
        const to = partEnd(text, from, L.charsPerRun)
        const key = text.slice(from, to).trim() ? `F${texts.length + 1}` : null
        files.push({ rowId: row.id, key, version, from, to, length: text.length })
        if (key === null) continue
        keys.set(row.fileId, key)
        const original = row.copyOf === null ? undefined : keys.get(row.copyOf)
        texts.push({ key, name: row.name, markdown: text.slice(from, to), ...(original ? { copyOf: original } : {}), ...(from > 0 || to < text.length ? { part: { before: from > 0, after: to < text.length } } : {}) })
      }
      if (texts.length === 0) throw new AgentJobTargetGone('files_gone')
      const { repository } = reportOf(job.result)
      const { documents, more } = await todaysDocuments(tx, job.projectId)
      const { language } = await projectWritingStandard(tx, job.projectId)
      return {
        prompt: buildOldSpecsPrompt({ files: texts, documents, moreDocuments: more, repository: repository?.fullName ?? null, tools: { ...specsTools, outline: false }, language: languageToWrite(texts.map((f) => f.markdown).join('\n'), language) }),
        context: { planId: plan.id, files } satisfies RunContext,
        ...(repository ? { checkout: { repositoryPath: `${REPOSITORY_MOUNT_ROOT}/${repository.fullName}`, ref: `refs/heads/${repository.defaultBranch}` } } : { noFiles: true }),
        specsTools: true,
        needsTools: true,
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const run = raw as RunContext
      const answers = parseOldSpecsReply(result.reply, run.files.flatMap((f) => f.key ?? []))
      if (!answers) return { error: 'no_verdict', detail: 'no_old_specs_block' }
      const { orgId, projectId, requestedBy } = job
      if (!requestedBy) return { error: 'target_gone', detail: 'requester_deleted' }
      if (!env.flagEnabled({ orgId, userId: requestedBy })) return { error: 'feature_disabled', status: 'canceled' }

      const { repository } = reportOf(job.result)
      const commit = job.baseCommit ?? result.checkout?.commit ?? null
      const looked = repository !== null && commit !== null && COMMIT.test(commit) ? { repository: repository.fullName, commit } : null
      // the host is asked outside of the transaction that writes
      const lines = looked ? await checkedPieces(env, { orgId, projectId, userId: requestedBy }, looked.repository, looked.commit, [...answers.values()].flatMap((a) => a.onlyOld.flatMap((o) => o.lines))) : new Map<OldSpecCode, CheckedPiece>()
      const counts = await env.db.withOrg(orgId, (tx) => keep(tx, env, job, run, answers, looked && { ...looked, lines }), { userId: requestedBy, name: 'specs.old_specs.keep' })
      await saveReport(jobs, job, (r) => ({ ...r, counts }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}

interface Looked {
  repository: string
  commit: string
  lines: ReadonlyMap<OldSpecCode, CheckedPiece>
}

/** Writes what the run found. A file that the answer leaves out, or of which nothing could be proven, stays as it is: the end of the job puts it back. */
async function keep(tx: OrgTx, env: OldSpecsEnv, job: AgentJobRow, run: RunContext, answers: ReadonlyMap<string, OldSpecAnswer>, looked: Looked | null): Promise<OldSpecsReport['counts']> {
  const counts = { files: 0, differs: 0, onlyOld: 0 }
  const plan = await planOfJob(tx, job.id, { lock: true })
  if (!plan) return counts
  const at = new Date(env.now())
  const rows = await readFiles(tx, plan.id)
  const passages = new Passages(tx)
  const today = new Today(tx, plan.projectId, at)
  const done: FileRow[] = []
  for (const file of run.files) {
    const row = rows.find((r) => r.id === file.rowId)
    const answer: OldSpecAnswer | undefined = file.key === null ? { covered: false, differs: [], onlyOld: [] } : answers.get(file.key)
    if (!row || row.state !== 'comparing' || !answer) continue
    const read = await passages.of(row.fileId)
    if (read?.version !== file.version) continue
    const find = quoteIndex(read.passages, L.quoteChars).find
    const others = await sayTheSame(tx, rows, row)
    let unproven = 0
    const found: FindingRow[] = []
    const add = async (quote: string, section: string | null, now: string | null, said: Omit<FindingRow, 'id' | 'planFileId' | 'sameId' | 'quote' | 'headingPath' | 'pointId' | 'pointState' | 'pointError' | 'agentJobId' | 'page' | 'amount' | 'oldKeys'>): Promise<void> => {
      const place = find(quote, section)
      if (typeof place === 'string') return void unproven++
      let more = said
      if (now !== null && more.difference !== 'condition' && sameInOtherUnits(place.exact, now)) {
        // the agent took another unit for a difference: a document says the same, or the code does it
        if (more.kind === 'differs') return
        more = { ...more, codeState: 'found', nowKeys: [] }
      }
      const finding: FindingRow = {
        ...more,
        difference: more.kind === 'differs' || more.codeState === 'otherwise' ? (more.difference ?? kindBetween(place.exact, now ?? '')) : null,
        id: Bun.randomUUIDv7(),
        planFileId: row.id,
        sameId: '',
        quote: place.exact,
        headingPath: headings(place.headingPath),
        page: await passages.pageOf(row.fileId, place),
        amount: largestMoney([place.exact, more.kind === 'differs' ? now : null]),
        oldKeys: sentenceKeys(place.exact, read.passages.slice(place.passage)),
        pointId: null,
        pointState: more.kind === 'differs' ? 'waiting' : null,
        pointError: null,
        agentJobId: job.id,
      }
      // a near-copy said so before: it is one finding of both
      finding.sameId = others.find((o) => saysTheSame(o, finding))?.sameId ?? finding.id
      if (!found.some((f) => saysTheSame(f, finding))) found.push(finding)
    }
    for (const d of answer.differs) {
      const passage = await today.passage(d.document, d.rule, d.now)
      if (!passage) unproven++
      else await add(d.old, d.section, passage.documentQuote, { kind: 'differs', title: cutText(redactSecretsInText(d.title), 300) || null, codeState: null, code: [], difference: d.kind, silent: d.silent && redactSecretsInText(d.silent), ...passage })
    }
    for (const o of answer.onlyOld) {
      const lines = o.lines.flatMap((l) => looked?.lines.get(l) ?? [])
      const code = lines.map((l): CodePlace => ({ repository: looked!.repository, path: l.path, from: l.from, to: l.to, commit: looked!.commit }))
      // "found" and "otherwise" are what somebody can open: without lines that are in the repository it is not found
      const codeState = looked === null || o.code === null ? 'not_looked' : code.length > 0 ? o.code : 'not_found'
      const says = codeState === 'otherwise' ? lines.map((l) => l.text ?? '').join('\n') : null
      await add(o.old, o.section, says, { kind: 'only_old', title: null, documentId: null, ruleId: null, documentQuote: null, documentHeading: null, codeState, code, difference: o.kind, silent: null, nowKeys: says === null ? [] : lineKeys(says) })
    }
    if (found.length === 0 && unproven > 0) {
      row.error = 'quotes_missing'
      await writeFiles(tx, plan, [row], at)
      continue
    }
    if (file.from === 0) await deleteFindings(tx, row.id)
    await insertFindings(tx, plan, found, at)
    const over = file.to >= file.length
    const first = file.from === 0
    Object.assign(row, {
      state: over ? 'done' : 'waiting',
      version: file.version,
      readTo: over ? 0 : file.to,
      characters: file.length,
      covered: (!first && row.covered === true) || answer.covered,
      unproven: (first ? 0 : row.unproven) + unproven,
      tries: 0,
      error: null,
      comparedAt: over ? at : null,
    } satisfies Partial<FileRow>)
    await writeFiles(tx, plan, [row], at)
    done.push(row)
    counts.files++
    counts.differs += found.filter((f) => f.kind === 'differs').length
    counts.onlyOld += found.filter((f) => f.kind === 'only_old').length
  }
  await shareWithCopies(tx, plan, rows, done, passages, at)
  return counts
}

/** What lines of code say, wherever they stand: one key for each that says something. */
const lineKeys = (text: string): string[] => [...new Set(text.split('\n').map((l) => l.trim()).filter((l) => /[\p{L}\p{N}]/u.test(l)))].slice(0, 200).map(sha256)

export const headings = (path: readonly string[]): string[] => path.slice(0, HEADINGS).map((h) => cutText(h, HEADING_CHARS))

/** The same statement about the same thing: the words of near-copies differ in spaces and signs at most. */
export const saysTheSame = (a: FindingRow, b: FindingRow): boolean =>
  a.kind === b.kind && textKey(a.quote) === textKey(b.quote) && (a.kind === 'only_old' || (a.documentId === b.documentId && a.ruleId === b.ruleId && (a.ruleId !== null || a.documentQuote === b.documentQuote)))

/** An original and its copies. */
export const groupOf = (r: Pick<FileRow, 'copyOf' | 'fileId'>): string => r.copyOf ?? r.fileId
const sayTheSame = (tx: OrgTx, rows: readonly FileRow[], row: FileRow) => findingsOf(tx, rows.filter((r) => r.id !== row.id && groupOf(r) === groupOf(row)).map((r) => r.id))

/**
 * What one of several near-copies says, the others that have the same words say too: each of them gets the finding, so that
 * every file has its own count and the open point names all of them. Only files that were compared are looked at.
 */
export async function shareWithCopies(tx: OrgTx, plan: PlanRow, rows: readonly FileRow[], changed: readonly FileRow[], passages: Passages, at: Date): Promise<void> {
  for (const group of new Set(changed.map(groupOf))) {
    const members = rows.filter((r) => groupOf(r) === group && r.state === 'done')
    if (members.length < 2) continue
    const findings = await findingsOf(tx, members.map((r) => r.id))
    const fresh: FindingRow[] = []
    for (const member of members) {
      const read = await passages.of(member.fileId)
      if (!read || read.version !== member.version) continue
      const { find } = quoteIndex(read.passages, L.quoteChars)
      const known = new Set(findings.filter((f) => f.planFileId === member.id).map((f) => f.sameId))
      for (const f of findings) {
        if (known.has(f.sameId)) continue
        known.add(f.sameId)
        const place = find(f.quote, f.headingPath.at(-1))
        if (typeof place === 'string') continue
        fresh.push({
          ...f,
          id: Bun.randomUUIDv7(),
          planFileId: member.id,
          quote: place.exact,
          headingPath: headings(place.headingPath),
          page: await passages.pageOf(member.fileId, place),
          oldKeys: sentenceKeys(place.exact, read.passages.slice(place.passage)),
          pointId: null,
          pointState: f.kind === 'differs' ? 'waiting' : null,
          pointError: null,
        })
      }
    }
    await insertFindings(tx, plan, fresh, at)
  }
}

type Passage = Pick<FindingRow, 'documentId' | 'ruleId' | 'documentQuote' | 'documentHeading' | 'nowKeys'>

/** Today's documents, each read once: the passage or the rule that a difference names. */
class Today {
  private readonly documents = new Map<string, Promise<{ kind: string; markdown: string; ofSpec: boolean } | null>>()
  constructor(
    private readonly tx: OrgTx,
    private readonly projectId: string,
    private readonly at: Date,
  ) {}

  private read(id: string) {
    let found = this.documents.get(id)
    if (!found) {
      found = this.tx.named('specs.old_specs.document')<{ kind: string; markdown: string; ofSpec: boolean }>`
        select d.kind, d.markdown, d.spec_id is not null as "ofSpec" from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where d.org_id = ${this.tx.orgId} and d.project_id = ${this.projectId} and d.id = ${id} and d.deleted_at is null and s.deleted_at is null`.then((rows) => rows[0] ?? null)
      this.documents.set(id, found)
    }
    return found
  }

  /** Null when the document does not say so. */
  async passage(documentId: string, rule: string | null, quote: string): Promise<Passage | null> {
    const document = UUID.test(documentId) ? await this.read(documentId) : null
    if (!document) return null
    if (document.kind === 'feature' && !document.ofSpec) {
      // the line names the rule as well as its id does
      for (const named of [rule, quote]) {
        if (!named) continue
        const found = await namedRule(this.tx, this.projectId, documentId, named, this.at)
        if ('problem' in found) continue
        const text = (await rulesOfNow(this.tx, [found.id])).get(found.id)
        if (text) return { documentId, ruleId: found.id, documentQuote: cutText(redactSecretsInText(text.text), L.quoteChars), documentHeading: text.ref, nowKeys: [text.textKey] }
      }
    }
    const passages = documentPassages(redactSecretsInText(document.markdown))
    const place = quoteIndex(passages, L.quoteChars).find(quote)
    if (typeof place === 'string') return null
    return { documentId, ruleId: null, documentQuote: place.exact, documentHeading: place.headingPath.length > 0 ? cutText(place.headingPath.at(-1)!, HEADING_CHARS) : null, nowKeys: sentenceKeys(place.exact, passages.slice(place.passage)) }
  }
}
