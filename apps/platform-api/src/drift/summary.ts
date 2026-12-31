/**
 * What GitHub shows of a drift check that compared something (SAG-06 step 5): the check run's title and summary, and
 * the optional comment's body. English (GitHub shows it outside the app).
 *
 * A check run and a comment are visible to everyone who can read the repository, who are not always members of the
 * spec project, and to the whole internet on a public repository. So:
 * - public repository: the title, the counts and the link to Nexgile only (no evidence, path, item title or spec text);
 * - private repository: a table of the linked items (key with a link, verdict, evidence of at most 300 characters),
 *   the changed files no item covers, the changed files no document covers (SYNC-6, information only: at most 50 by
 *   path, the rest counted), the API files compared with the project's API contracts (DSI-1: the file's path and how many
 *   breaking differences it has, never what they are), the files that tests of today's behaviour say should not change with
 *   the rules by their ids (IMP-2), and how many spec sections would change with the link to review them; never quoted spec
 *   text (not even a heading) and never an item's title. A public repository gets the uncovered files' count only;
 * - DFT-2: the differences between code and documents that this pull request's checks found, each with its link, its question
 *   (the agent's words), where the code is and what it comes to, and how it stands **when this is written**: a person's
 *   decision is written there again (`differences/comment.ts`). What the document says is named by its kind only;
 * - MAP-5: what is not to be touched in the files it changes, each with its link, what the product does in the team's words, and where.
 *   Never why it stays or who relies on it; a public repository's page has how many.
 *
 * The agent's words come from a model that read untrusted pull request text: each sits in a code span (no mention,
 * link, image, HTML or issue reference renders), with `|` escaped for the table. The caller masks the whole output
 * with `redactSecretsInText` (`forGitHub`). The summary stops at `OUTPUT_MAX_CHARS` and cuts a list with "and N more".
 */
import type { OrgTx } from '@nexgile/db'
import type { DriftCounts, DriftReport } from '@nexgile/platform-client'
import { DRIFT_EVIDENCE_SHOWN_CHARS } from '@nexgile/spec-model/agent-jobs-drift'
import type { DriftEnv } from './env.ts'
import { OUTPUT_MAX_CHARS } from './github-writes.ts'
import { contractDiffers, type DriftContract } from './contracts.ts'
import { differencesOfPullRequest, type ShownDifference } from './differences/shown.ts'
import { marksShown, type ShownMark } from './do-not-touch.ts'
import type { DriftHeld } from './held.ts'
import type { CheckOutput } from './output.ts'
import { DRIFT_MAX_FILES } from './pull-request-job.ts'
import type { DriftCheckRow } from './store.ts'

/** Evidence on GitHub is at most this long, and the agent is asked for no more. */
export const GITHUB_EVIDENCE_MAX_CHARS = DRIFT_EVIDENCE_SHOWN_CHARS
/** The hidden first line of the one comment a pull request gets. */
export const COMMENT_MARKER = '<!-- nexgile-drift-check -->'

const VERDICT_WORDS: Record<string, string> = { matches: 'Matches', partial: 'Partial', differs: 'Differs', not_addressed: 'Not addressed' }
const DOCUMENT_FILES: Record<string, string> = { requirements: 'requirements.md', bugfix: 'bugfix.md', design: 'design.md' }

const cut = (s: string, max: number): string => {
  const chars = [...s]
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join('')}…`
}

/** Model text as one inert code span: one line, no backtick to close it early, `|` escaped for a table cell. */
export function codeSpan(text: string, max = GITHUB_EVIDENCE_MAX_CHARS): string {
  const line = cut(text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim(), max).replace(/`/g, "'")
  if (!line) return '–'
  return `\`${line.replace(/\|/g, '\\|')}\``
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** "2 of 3 work items match the spec"; IMP-2: and what it changes that should have stayed. */
function itemsLine(c: Pick<DriftCounts, 'items' | 'matches' | 'heldChanges'>): string {
  const matches = c.items === 1 ? `${c.matches} of 1 work item matches the spec` : `${c.matches} of ${c.items} work items match the spec`
  return c.heldChanges ? `${matches}, but ${plural(c.heldChanges, 'changed file should stay as it is', 'changed files should stay as they are')}` : matches
}

/**
 * The check's title. A host's list of checks shows no more than this, so when every item matches and the check is not a
 * success all the same, it says why: "1 of 1 work item matches the spec, but 1 spec section would change".
 * `contractFilesGone`: API files of a contract that the pull request removes or leaves unreadable (they count for the
 * conclusion without a difference to count).
 */
export function verdictTitle(c: Pick<DriftCounts, 'items' | 'matches'> & Partial<DriftCounts>, contractFilesGone = 0): string {
  if (c.heldChanges || c.matches < c.items) return itemsLine(c)
  const others = [
    ...(c.specUpdates ? [plural(c.specUpdates, 'spec section would change', 'spec sections would change')] : []),
    ...(c.unexpected ? [plural(c.unexpected, 'change is covered by no linked item', 'changes are covered by no linked item')] : []),
    ...(c.contractChanges ? [plural(c.contractChanges, 'breaking difference from an API contract', 'breaking differences from an API contract')] : []),
    ...(c.differences ? [plural(c.differences, 'difference between code and documents', 'differences between code and documents')] : []),
    ...(contractFilesGone ? [plural(contractFilesGone, 'API file of a contract is gone or cannot be read', 'API files of a contract are gone or cannot be read')] : []),
  ]
  return others.length > 0 ? `${itemsLine(c)}, but ${others.length > 2 ? `${others.slice(0, -1).join(', ')} and ${others.at(-1)}` : others.join(' and ')}` : itemsLine(c)
}

/** The counts in words (the whole summary of a public repository's check). */
export function countsLine(c: DriftCounts): string {
  const parts = [`${c.matches} match`, `${c.partial} partial`, `${c.differs} differ`, `${c.notAddressed} not addressed`]
  // SYNC-6: the changed files no document covers, when they could be read (information only)
  const uncovered = c.uncovered === undefined ? '' : `; ${plural(c.uncovered, 'changed file no document covers', 'changed files no document covers')}`
  // DSI-1: absent when no API contract of the project names a file of the repository
  const contracts = c.contractChanges === undefined ? '' : `; ${plural(c.contractChanges, 'breaking difference from an API contract', 'breaking differences from an API contract')}`
  // DFT-2: absent when the check looked for none
  const differences = c.differences === undefined ? '' : `; ${plural(c.differences, 'difference between code and documents', 'differences between code and documents')}`
  // MAP-5: absent when it changes no file with such a place
  const marks = c.doNotTouch === undefined ? '' : `; ${plural(c.doNotTouch, 'thing not to be touched in the files it changes', 'things not to be touched in the files it changes')}`
  return `${itemsLine(c)}: ${parts.join(', ')}. ${plural(c.specUpdates, 'spec section would change', 'spec sections would change')}; ${plural(c.unexpected, 'change no linked item covers', 'changes no linked item covers')}${differences}${uncovered}${contracts}${marks}.`
}

/** The heading of DSI-1's list of API files compared with their contracts. */
export const CONTRACTS_HEADING = '**API contracts**'

const CONTRACT_STATES: Record<Exclude<DriftContract['state'], 'compared'>, string> = {
  file_missing: 'the file is not in this commit',
  file_unreadable: 'the file cannot be read as an API description',
  contract_unreadable: 'its contract cannot be read as an API description',
  other_format: 'the file and its contract follow different standards',
}

/** The heading of IMP-2's list. */
export const HELD_HEADING = "**Tests of today's behaviour**"

/** The rules by id; those without one by their number, because their words are the spec's. */
function rulesNamed(rules: DriftHeld['rules']): string {
  const ids = rules.flatMap((r) => (r.rule === null ? [] : codeSpan(r.rule, 80)))
  const others = rules.length - ids.length
  return [...ids.slice(0, 10), ...(ids.length > 10 ? [`${ids.length - 10} more`] : []), ...(others > 0 ? [plural(others, 'rule without an id', 'rules without an id')] : [])].join(', ')
}

const filesNamed = (files: readonly string[], total: number) => [...files.slice(0, 10).map((f) => codeSpan(f, 200)), ...(total > Math.min(files.length, 10) ? [`${total - Math.min(files.length, 10)} more`] : [])].join(', ')

/** What to say of the held rules, the warnings first. */
export function heldLines(h: DriftHeld): string[] {
  const out: string[] = []
  if (h.product) {
    if (h.product.total > 0) out.push(`- Warning: this pull request is for tests of how the code behaves today, and it changes files of the product: ${filesNamed(h.product.files, h.product.total)}`)
    else out.push('- No file of the product is changed: only tests, and what tests read')
    if (h.product.others.length > 0) out.push(`- Files of the build, to look at: ${filesNamed(h.product.others, h.product.others.length)}`)
    const without = h.rules.filter((r) => !r.isTouched)
    if (without.length > 0) out.push(`- No test here names ${rulesNamed(without)}`)
    return out
  }
  if (h.kept.total > 0) out.push(`- Warning: these tests hold only rules that no spec of this pull request changes, so they should stay as they are: ${filesNamed(h.kept.files, h.kept.total)}`)
  for (const r of h.rules.filter((x) => x.isChanged)) {
    const name = r.rule === null ? 'A rule without an id' : codeSpan(r.rule, 80)
    out.push(r.tests.length === 0 ? `- ${name} changes; no test of this repository is known to hold it` : `- ${name} changes, so its tests need a new value: ${filesNamed(r.tests, r.tests.length)}${r.isTouched ? '' : ' (not changed yet)'}`)
  }
  return out
}

const contractFound = (c: DriftContract): string =>
  c.state === 'compared' ? (c.breaking === 0 ? 'no breaking difference' : plural(c.breaking, 'breaking difference', 'breaking differences')) : CONTRACT_STATES[c.state]

/** One API file and what the comparison found, in the repository's words only. Several contracts of one file are one line: two lines for it would say different things about the same file. */
function contractLine(ofFile: readonly DriftContract[]): string {
  const { path, changed } = ofFile[0]!
  const named = ofFile.length === 1 ? '' : ` (compared with ${ofFile.length} contracts)`
  return `- ${codeSpan(path, 200)}${named}: ${[...ofFile].sort((a, b) => b.breaking - a.breaking).map(contractFound).join('; ')}${changed ? '' : ' (not changed by this pull request, information only)'}`
}

/** The heading of DFT-2's list. */
export const DIFFERENCES_HEADING = '**The code and the documents say different things**'

const DOCUMENT_SIDES: Record<'requirement' | 'design', string> = { requirement: 'the requirements', design: 'the design' }

/** How a difference stands, in the words of whoever reads the pull request; never who decided or why. */
function standing(d: ShownDifference): string {
  if (d.state === 'gone') return d.endedWhy === 'not_merged' ? 'Ended: the pull request was closed without a merge.' : 'Gone: both sides say the same now.'
  if (d.state === 'code_wrong') return '**Decided:** the documents are right, so the code has to change.'
  if (d.state === 'text_wrong') return '**Decided:** the code is right, so the documents have to change.'
  if (d.state === 'not_a_difference') return '**Decided:** this is no difference.'
  if (d.state === 'asked') return 'Somebody was asked which side is right.'
  return d.beforeMerge ? 'Open: a person decides which side is right, at the latest after the merge.' : 'Open: it waits for a person who decides which side is right.'
}

/** "[Difference 12](…) `How long is a basket kept?` In `jobs/clear.ts`, line 14: `60 days`; the requirements say something else. Open: …" */
export function differenceLine(d: ShownDifference): string {
  const { code } = d
  const where = code ? ` In ${codeSpan(code.path, 200)}, line ${code.line}${code.value ? `: ${codeSpan(code.value, 100)}` : ''}; ${d.sides.map((s) => DOCUMENT_SIDES[s]).join(' and ')} ${d.sides.length === 1 && d.sides[0] === 'design' ? 'says' : 'say'} something else.` : ''
  return `- [Difference ${d.number}](${d.url}) ${codeSpan(d.question)}${where} ${standing(d)}`
}

/** The heading of MAP-5's list. */
export const MARKS_HEADING = '**Do not touch**'

const TOUCHES: Record<ShownMark['touch'], string> = { lines: 'This pull request changes it', file: 'This pull request changes other lines of the file', unknown: 'This pull request changes the file' }

/** "[OP-7](…) `The clearing job runs at 03:10, not at midnight`, in `src/clearing.ts`, lines 12 to 14. It is kept on purpose. This pull request changes it: ask before you merge." */
export function markLine(m: ShownMark): string {
  const lines = m.lineFrom === null ? '' : m.lineTo === null || m.lineTo === m.lineFrom ? `, line ${m.lineFrom}` : `, lines ${m.lineFrom} to ${m.lineTo}`
  return `- [${m.key}](${m.url}) ${codeSpan(m.title)}, in ${codeSpan(m.path, 200)}${lines}. ${m.isKept ? 'It is kept on purpose.' : 'Nobody has decided yet whether it stays.'} ${TOUCHES[m.touch]}${m.touch === 'file' ? '.' : ': ask before you merge.'}`
}

/** The heading of SYNC-6's list of changed files no document covers. */
export const UNCOVERED_HEADING = '**Not covered by any document**'

export interface VerdictSummaryInput {
  repositoryPrivate: boolean
  counts: DriftCounts
  /** The report's verdict (null when it was cleared or is missing: the counts only). */
  verdict: DriftReport['verdict'] | null
  detailsUrl: string
  /** The work item's page in Nexgile. */
  itemUrl(key: string): string
  /** The spec page showing this check's suggestions, when it made any. */
  reviewUrl: string | null
  /** DFT-2: what the checks of this pull request found, as it stands now. */
  differences?: readonly ShownDifference[]
  /** MAP-5: what is not to be touched in the files it changes, as it stands now. */
  marks?: readonly ShownMark[]
}

/** The completed check run's output (and the comment's body without its marker). */
export function verdictOutput(input: VerdictSummaryInput): CheckOutput {
  const { counts, verdict } = input
  // #1118: only what the pull request changes of an API file is part of the conclusion (`contractDiffers`), so only that
  // is a reason in the title: a file it leaves alone is information, and a successful check gave "but 3 breaking differences"
  const counting = verdict?.contracts?.items.filter(contractDiffers)
  const title = counting
    ? verdictTitle({ ...counts, contractChanges: counting.reduce((sum, c) => sum + c.breaking, 0) }, new Set(counting.filter((c) => c.state !== 'compared').map((c) => c.path)).size)
    : verdictTitle(counts)
  const details = `[Details in Nexgile](${input.detailsUrl})`
  if (!input.repositoryPrivate || !verdict) {
    return { title, summary: [countsLine(counts), '', details].join('\n') }
  }
  const tail: string[] = []
  if (counts.specUpdates > 0) {
    const byDoc = new Map<string, number>()
    for (const u of verdict.specUpdates) byDoc.set(u.document, (byDoc.get(u.document) ?? 0) + 1)
    const docs = [...byDoc].map(([doc, n]) => `${DOCUMENT_FILES[doc] ?? doc} (${plural(n, 'section', 'sections')})`).join(', ')
    const review = input.reviewUrl && counts.suggestions > 0 ? ` [Review the suggested spec changes](${input.reviewUrl})` : ''
    tail.push('', `**Spec updates:** ${docs}; ${plural(counts.suggestions, 'suggestion', 'suggestions')} for a person to accept or reject.${review}`)
  }
  tail.push('', details)
  const reserve = tail.join('\n').length + 200
  const lines: string[] = [countsLine(counts), '', '| Work item | Verdict | Evidence |', '| --- | --- | --- |']
  let used = lines.join('\n').length
  const fits = (s: string) => used + s.length + 1 + reserve <= OUTPUT_MAX_CHARS
  const items = verdict.items
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!
    const row = `| [${it.key}](${input.itemUrl(it.key)}) | ${VERDICT_WORDS[it.verdict] ?? it.verdict} | ${codeSpan(it.evidence)} |`
    if (!fits(row)) {
      lines.push(`| and ${items.length - i} more | | |`)
      used += 30
      break
    }
    lines.push(row)
    used += row.length + 1
  }
  const marks = input.marks ?? []
  if (marks.length > 0) {
    lines.push('', MARKS_HEADING)
    used += MARKS_HEADING.length + 2
    let shown = 0
    for (const m of marks) {
      const line = markLine(m)
      if (!fits(line)) break
      lines.push(line)
      used += line.length + 1
      shown++
    }
    const more = marks.length - shown + Math.max(0, (verdict.doNotTouch?.total ?? 0) - (verdict.doNotTouch?.items.length ?? 0))
    if (more > 0) lines.push(`- and ${more} more`)
  }
  const differences = input.differences ?? []
  if (differences.length > 0) {
    lines.push('', DIFFERENCES_HEADING)
    used += DIFFERENCES_HEADING.length + 2
    let shown = 0
    for (const d of differences) {
      const line = differenceLine(d)
      if (!fits(line)) break
      lines.push(line)
      used += line.length + 1
      shown++
    }
    const more = differences.length - shown + (counts.differencesLeft ?? 0)
    if (more > 0) lines.push(`- and ${more} more${counts.differencesLeft ? ' (the check found more than it writes down)' : ''}`)
  }
  if (verdict.unexpected.length > 0) {
    const head = ['', '**Changes no linked item covers**']
    lines.push(...head)
    used += 40
    const list = verdict.unexpected
    for (let i = 0; i < list.length; i++) {
      const u = list[i]!
      const line = `- ${codeSpan(u.path, 200)}: ${codeSpan(u.why)}`
      if (!fits(line)) {
        lines.push(`- and ${list.length - i} more`)
        break
      }
      lines.push(line)
      used += line.length + 1
    }
  }
  if (verdict.heldBehavior) {
    const list = heldLines(verdict.heldBehavior)
    lines.push('', HELD_HEADING)
    used += HELD_HEADING.length + 2
    for (const [i, line] of list.entries()) {
      if (!fits(line)) {
        lines.push(`- and ${list.length - i} more`)
        break
      }
      lines.push(line)
      used += line.length + 1
    }
  }
  const contracts = verdict.contracts
  if (contracts && contracts.items.length > 0) {
    const head = ['', CONTRACTS_HEADING]
    lines.push(...head)
    used += head.join('\n').length + 1
    // the ones this pull request breaks first
    const list = [...contracts.items].sort((a, b) => Number(contractDiffers(b)) - Number(contractDiffers(a)))
    let shown = 0
    for (const ofFile of Map.groupBy(list, (c) => c.path).values()) {
      const line = contractLine(ofFile)
      if (!fits(line)) break
      lines.push(line)
      used += line.length + 1
      shown += ofFile.length
    }
    if (contracts.total > shown) lines.push(`- and ${contracts.total - shown} more`)
  }
  const uncovered = verdict.uncovered
  if (uncovered && uncovered.total > 0) {
    const head = ['', `${UNCOVERED_HEADING} (information only: no code link of the project's documents names these changed files or a folder above them)`]
    lines.push(...head)
    used += head.join('\n').length + 1
    let shown = 0
    for (const path of uncovered.paths) {
      const line = `- ${codeSpan(path, 200)}`
      if (!fits(line)) break
      lines.push(line)
      used += line.length + 1
      shown++
    }
    if (uncovered.total > shown) lines.push(`- and ${uncovered.total - shown} more`)
    if (uncovered.truncated) lines.push(`- (only the first ${DRIFT_MAX_FILES} changed files were read)`)
  }
  return { title, summary: [...lines, ...tail].join('\n').slice(0, OUTPUT_MAX_CHARS) }
}

/** The comment's body: the marker, the title and the summary. */
export function commentBody(output: CheckOutput): string {
  return `${COMMENT_MARKER}\n### Nexgile drift check: ${output.title}\n\n${output.summary}`
}

/**
 * The links of a check's output: the organisation's slug, the project's key and the spec's slug, as Nexgile's web app
 * has them. The review link opens the first document with a spec update (`/s/<slug>/<document>`), whose Suggestions
 * tab shows this check's suggestions only (`?drift=<id>`).
 */
export async function outputLinks(env: Pick<DriftEnv, 'publicUrl'>, tx: OrgTx, row: Pick<DriftCheckRow, 'id' | 'projectId'>, specId: string | null, document: string | null = null): Promise<{ itemUrl(key: string): string; reviewUrl: string | null }> {
  const rows = await tx.named('drift.output_links')<{ slug: string; key: string; specSlug: string | null }>`
    select o.slug, p.key, (select s.slug from specs s where s.org_id = p.org_id and s.project_id = p.id and s.id = ${specId} and s.deleted_at is null) as "specSlug"
    from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${row.projectId}`
  const found = rows[0]
  const base = env.publicUrl.replace(/\/+$/, '')
  if (!found) return { itemUrl: () => base, reviewUrl: null }
  const project = `${base}/o/${encodeURIComponent(found.slug)}/specs/${encodeURIComponent(found.key)}`
  return {
    itemUrl: (key) => `${project}/items/${encodeURIComponent(key)}`,
    reviewUrl: found.specSlug ? `${project}/s/${encodeURIComponent(found.specSlug)}${document ? `/${encodeURIComponent(document)}` : ''}?drift=${row.id}` : null,
  }
}

/** The report of a check's job (its kind's own shape), or null. */
export async function driftReportOf(tx: OrgTx, jobId: string | null): Promise<{ report: DriftReport; specId: string | null } | null> {
  if (!jobId) return null
  const rows = await tx.named('drift.job_report')<{ result: DriftReport | null; specId: string | null }>`
    select result, spec_id as "specId" from agent_jobs where org_id = ${tx.orgId} and id = ${jobId} and kind = 'drift_check'`
  const r = rows[0]
  return r?.result && r.result.kind === 'drift_check' ? { report: r.result, specId: r.specId } : null
}

/** `setVerdictOutput`'s function: the row's counts and its job's report. */
export async function driftVerdictOutput(env: DriftEnv, tx: OrgTx, row: DriftCheckRow, detailsUrl: string): Promise<CheckOutput> {
  const found = await driftReportOf(tx, row.jobId)
  const counts = row.counts ?? { items: 0, matches: 0, partial: 0, differs: 0, notAddressed: 0, specUpdates: 0, unexpected: 0, suggestions: 0 }
  const verdict = found?.report.cleared ? null : (found?.report.verdict ?? null)
  const updated = verdict?.specUpdates.find((u) => u.suggestions > 0)?.document ?? null
  const links = await outputLinks(env, tx, row, found?.specId ?? null, updated)
  const differences = row.repositoryPrivate && counts.differences !== undefined && env.differences?.enabled(tx.orgId) ? await differencesOfPullRequest(tx, env.publicUrl, row) : []
  const marks = row.repositoryPrivate && verdict?.doNotTouch && env.oddities?.(tx.orgId) ? await marksShown(tx, env.publicUrl, row.projectId, verdict.doNotTouch) : []
  return verdictOutput({ repositoryPrivate: row.repositoryPrivate, counts, verdict, detailsUrl, ...links, differences, marks })
}
