/**
 * EAS-6: what a table that came back says, and what becomes of each verdict once it is taken over (docs/specs/rule-checks.md, "Verdicts in
 * Excel"). Worked out anew whenever somebody looks: others grade meanwhile, and documents change. `seen` stands for all of it, so that
 * nobody takes over what looks different by now.
 */
import type { OrgTx } from '@nexgile/db'
import { RULE_SAMPLE_FILE_LIMITS, type RuleGrade, type RuleSampleNow, type VerdictFile, type VerdictFileHead, type VerdictFileRow, type VerdictFileView, type VerdictRowDoes, type VerdictRowProblem, type VerdictRowShow, type VerdictRowState } from '@nexgile/platform-client'
import { expertKey } from '@nexgile/spec-model/verdict-words'
import { syncProjectRules } from '../../feature-rules.ts'
import { peopleOf } from '../../parity/reads.ts'
import { ruleTextsNow, wordingKey, type RuleTextNow } from '../../rule-certainty.ts'
import { verdictOf, type Said } from '../../rule-checks/settle.ts'
import { checksOfRules } from '../../rule-checks/store.ts'
import { uuidArray } from '../../work-items/rules.ts'
import { stateOf } from '../read.ts'
import { sampleRules, type SampleRow, type SampleRuleRow } from '../store.ts'
import { countTaken, countToWrite, type FileRecord, type RowRecord } from './store.ts'

const L = RULE_SAMPLE_FILE_LIMITS

/** What others say of the same rule. */
interface Other {
  name: string | null
  answer: RuleGrade
  right: string | null
}

export interface SeenRow {
  row: RowRecord
  rule: SampleRuleRow | null
  expert: string | null
  state: VerdictRowState
  problem: VerdictRowProblem | null
  before: { answer: RuleGrade; right: string | null } | null
  /** Those who say something else. */
  others: Other[]
  now: RuleSampleNow
  nowText: string | null
  does: VerdictRowDoes | null
}

export interface SeenFile {
  file: FileRecord
  sample: SampleRow
  rows: SeenRow[]
  needsExpert: boolean
  seen: string
}

/** Switches that say what a verdict can do at its rule. */
export interface Can {
  /** Two answers that contradict one another become an open point. */
  asks: boolean
  /** "The code does it wrong" becomes one. */
  raises: boolean
}

/** Whether the person who brings the file has to say what a row means before it counts. A row of no rule of the sample never does. */
export const ofNoRule = (p: VerdictRowProblem | null): boolean => p === 'no_rule' || p === 'other_sample'

/** What is right by a row, with the answer that it has now. */
export const rightOf = (r: Pick<RowRecord, 'answer' | 'right'>): string | null => (r.answer === null || r.answer === 'right' || r.answer === 'unknown' ? null : r.right)

const isSameText = (a: string | null, b: string | null) => (a === null || b === null ? a === b : wordingKey(a) === wordingKey(b))
/** Two answers of which only one can hold. */
const contradict = (a: Pick<Other, 'answer' | 'right'>, b: Pick<Other, 'answer' | 'right'>): boolean =>
  a.answer !== 'unknown' && b.answer !== 'unknown' && ((a.answer === 'right') !== (b.answer === 'right') || (a.right !== null && b.right !== null && !isSameText(a.right, b.right)))

interface CurrentGrade extends Other {
  sampleRuleId: string
  key: string | null
}

/** What everybody says now of the rules of a sample, also what came after its end. */
async function currentGrades(tx: OrgTx, sampleId: string): Promise<Map<string, CurrentGrade[]>> {
  const rows = await tx.named('specs.verdict_files.current')<CurrentGrade>`
    select g.sample_rule_id as "sampleRuleId", g.expert_key as key, coalesce(g.expert_name, left(u.display_name, 200)) as name, g.answer, g.right_text as "right"
    from rule_sample_grades g left join users u on u.id = g.user_id
    where g.org_id = ${tx.orgId} and g.sample_id = ${sampleId} and g.replaced_at is null order by g.nth, g.id`
  return Map.groupBy(rows, (r) => r.sampleRuleId)
}

async function rulesNow(tx: OrgTx, projectId: string, rules: readonly SampleRuleRow[], at: Date): Promise<Map<string, RuleTextNow>> {
  await syncProjectRules(tx, projectId, at)
  return new Map((await ruleTextsNow(tx, projectId, rules.flatMap((r) => r.ruleId ?? []))).map((r) => [r.id, r]))
}

/** An answer as the check of its rule will have it. */
const saidOf = (key: string, answer: RuleGrade, right: string | null, textKey: string, needed: number): Said & { by: string } => ({
  by: key,
  state: answer === 'right' ? 'confirmed' : answer === 'unknown' ? 'unknown' : right === null ? 'rejected' : 'corrected',
  wordingKey: textKey,
  rightKey: right === null ? null : wordingKey(right),
  expertId: null,
  expertKey: key,
  needed,
})

function whatItDoes(own: Said & { by: string }, answer: RuleGrade, right: string | null, rule: RuleTextNow, checks: readonly Said[], can: Can): VerdictRowDoes {
  if (answer === 'unknown') return 'stays_open'
  const verdict = verdictOf(rule, checks)
  if (verdict.disagree && can.asks && [...verdict.right, ...verdict.wrong].includes(own)) return 'question'
  if (answer === 'right') return verdict.enough || rule.confirmedKey === rule.textKey ? 'confirm' : 'mark'
  if (right === null) return 'mark'
  return answer === 'handbook' && can.raises ? 'point' : 'suggest'
}

/**
 * What is unclear about the rows of a file, and which ones say again what another one of the same person says. Who filled in a row may only be known
 * since somebody said who filled in the file, so two verdicts of one person may show only now.
 */
function sameTwice(rows: readonly RowRecord[], nameOf: (r: RowRecord) => string | null): { problems: Map<RowRecord, VerdictRowProblem>; again: Set<RowRecord> } {
  const problems = new Map(rows.flatMap((r) => (r.problem === null ? [] : [[r, r.problem] as const])))
  const again = new Set<RowRecord>()
  const clear = rows.filter((r) => r.sampleRuleId !== null && r.answer !== null && !r.leftOut && (r.decided || r.problem === null))
  for (const group of Map.groupBy(clear, (r) => `${r.sampleRuleId} ${expertKey(nameOf(r) ?? '')}`).values()) {
    const [first, ...more] = group
    for (const r of more) if (r.answer === first!.answer && isSameText(rightOf(r), rightOf(first!))) again.add(r)
    if (more.some((r) => !again.has(r))) for (const r of group) if (!again.has(r) && !r.decided) problems.set(r, 'two_verdicts')
  }
  return { problems, again }
}

/** Looks at the rows of a file against what the sample and the documents say now. */
export async function lookAt(tx: OrgTx, sample: SampleRow, file: FileRecord, rows: readonly RowRecord[], can: Can, at: Date): Promise<SeenFile> {
  const rules = await sampleRules(tx, sample.id, [...new Set(rows.flatMap((r) => r.sampleRuleId ?? []))])
  const today = await rulesNow(tx, sample.projectId, [...rules.values()], at)
  const grades = await currentGrades(tx, sample.id)
  const checks = Map.groupBy(await checksOfRules(tx, [...rules.values()].flatMap((r) => (r.ruleId !== null && today.has(r.ruleId) ? [r.ruleId] : []))), (c) => c.ruleId)
  const isRead = file.state === 'read'
  const nameOf = (r: RowRecord) => r.expert ?? file.expert
  const { problems, again } = sameTwice(rows, nameOf)
  const isAsked = (r: RowRecord) => !r.decided && problems.has(r)
  const says = (r: RowRecord) => r.sampleRuleId !== null && r.answer !== null && !r.leftOut && !isAsked(r) && !ofNoRule(r.problem) && !again.has(r)
  const together = Map.groupBy(rows.filter(says), (r) => r.sampleRuleId!)

  const seen = rows.map((row): SeenRow => {
    const rule = row.sampleRuleId === null ? null : (rules.get(row.sampleRuleId) ?? null)
    const expert = nameOf(row)
    const key = expertKey(expert ?? '')
    const now = rule?.ruleId == null ? undefined : today.get(rule.ruleId)
    const nowState: RuleSampleNow = !now ? 'gone' : now.textKey !== rule!.textKey ? 'words' : 'same'
    const right = rightOf(row)
    const known = rule ? (grades.get(rule.id) ?? []) : []
    const mine = known.find((g) => g.key !== null && g.key === key)
    const before = isRead && mine ? { answer: mine.answer, right: mine.right } : null
    const base = { row, rule, expert, problem: problems.get(row) ?? null, before, others: [], now: nowState, nowText: nowState === 'words' ? now!.text : null, does: null }
    if (row.leftOut) return { ...base, state: 'left_out' }
    if (isAsked(row) || ofNoRule(row.problem)) return { ...base, state: 'problem' }
    if (row.answer === null || !rule) return { ...base, state: 'empty' }
    const answer = row.answer
    if (row.effect === 'same' || again.has(row) || (isRead && mine && mine.answer === answer && isSameText(mine.right, right))) return { ...base, state: 'same' }

    const others: Other[] = known.filter((g) => g !== mine && g.key !== key).map(({ name, answer: a, right: r }) => ({ name, answer: a, right: r }))
    const beside = (together.get(rule.id) ?? []).filter((r) => r !== row && expertKey(nameOf(r) ?? '') !== key)
    // those of this file are among the grades once it is taken over
    if (isRead) for (const r of beside) others.push({ name: nameOf(r), answer: r.answer!, right: rightOf(r) })
    let does: VerdictRowDoes = 'counts'
    if (nowState === 'same') {
      const there = checks.get(now!.id) ?? []
      const needed = Math.max(1, ...there.map((c) => c.needed))
      const own = saidOf(key, answer, right, now!.textKey, needed)
      const fresh = [own, ...beside.map((r) => saidOf(expertKey(nameOf(r) ?? ''), r.answer!, rightOf(r), now!.textKey, needed))]
      const keys = new Set(fresh.map((f) => f.by))
      const old = there.filter((c) => c.expertKey === null || !keys.has(c.expertKey))
      does = whatItDoes(own, answer, right, now!, [...old, ...fresh], can)
      // somebody in the queue of the rules, or in another sample, says something else: nobody here does
      for (const c of old) {
        if ((c.state !== 'confirmed' && c.state !== 'corrected' && c.state !== 'rejected') || c.wordingKey !== now!.textKey) continue
        const other = { name: c.expertName, answer: c.state === 'confirmed' ? ('right' as const) : c.codeWrong ? ('handbook' as const) : c.rightText === null ? ('wrong' as const) : ('nearly' as const), right: c.rightText }
        if (!others.some((o) => o.name === other.name)) others.push(other)
      }
    }
    const state: VerdictRowState = !isRead ? (row.gradeId === null ? 'empty' : 'taken') : mine ? 'changes' : 'new'
    return { ...base, state, others: others.filter((o) => contradict(o, { answer, right })).slice(0, 20), does }
  })
  const needsExpert = file.expert === null && seen.some((s) => s.expert === null && s.rule !== null && s.state !== 'empty' && s.state !== 'left_out')
  const what = seen.map((s) => [s.row.id, s.state, s.row.answer, rightOf(s.row), s.expert, s.before, s.others, s.now, s.nowText, s.does])
  return { file, sample, rows: seen, needsExpert, seen: new Bun.CryptoHasher('sha256').update(JSON.stringify([sample.endedBecause, file.state, what])).digest('hex') }
}

export const isToTake = (s: Pick<SeenRow, 'state'>): boolean => s.state === 'new' || s.state === 'changes'
const counts = (s: SeenRow) => isToTake(s) || s.state === 'taken'
const SHOWS: Readonly<Record<VerdictRowShow, (s: SeenRow) => boolean>> = {
  all: () => true,
  take: counts,
  differ: (s) => counts(s) && (s.others.length > 0 || s.does === 'question'),
  changed: (s) => counts(s) && s.now !== 'same',
  problem: (s) => s.state === 'problem',
  changes: (s) => s.state === 'changes',
  empty: (s) => s.state === 'empty',
  same: (s) => s.state === 'same',
  left_out: (s) => s.state === 'left_out',
}

/** The names of who filled the file in, those with the most rows first. */
function expertsOf({ file, rows }: Pick<SeenFile, 'file' | 'rows'>): string[] {
  const names = new Map<string, { name: string; rows: number }>()
  for (const { expert, state } of rows) {
    if (expert === null || state === 'empty') continue
    const known = names.get(expertKey(expert)) ?? { name: expert, rows: 0 }
    names.set(expertKey(expert), { ...known, rows: known.rows + 1 })
  }
  const found = [...names.values()].toSorted((a, b) => b.rows - a.rows).map((n) => n.name)
  return (found.length > 0 ? found : file.expert === null ? [] : [file.expert]).slice(0, 20)
}

type People = Awaited<ReturnType<typeof peopleOf>>
const person = (people: People, id: string | null) => {
  const p = people(id)
  return p ? { id: p.id, name: p.name?.slice(0, 200) ?? null } : null
}

function headOf(file: FileRecord, experts: string[], verdicts: number, people: People): VerdictFileHead {
  return {
    id: file.id,
    number: file.number,
    name: file.name,
    state: file.state,
    experts,
    broughtBy: person(people, file.broughtBy),
    broughtAt: file.broughtAt.toISOString(),
    takenBy: person(people, file.takenBy),
    takenAt: file.takenAt?.toISOString() ?? null,
    takenBackBy: person(people, file.takenBackBy),
    takenBackAt: file.takenBackAt?.toISOString() ?? null,
    verdicts,
  }
}

const peopleIn = (tx: OrgTx, files: readonly FileRecord[]) => peopleOf(tx, files.flatMap((f) => [f.broughtBy, f.takenBy, f.takenBackBy]))

/** The files of a sample, the newest first, without looking at each row. */
export async function headsJson(tx: OrgTx, files: readonly FileRecord[]): Promise<VerdictFileHead[]> {
  if (files.length === 0) return []
  const ids = files.map((f) => f.id)
  const taken = await countTaken(tx, ids)
  const named = Map.groupBy(
    await tx.named('specs.verdict_files.names')<{ id: string; name: string }>`
      select file_id as id, expert as name from rule_sample_file_rows where org_id = ${tx.orgId} and file_id = any(${uuidArray(ids)}::uuid[]) and expert is not null group by 1, 2 order by 1, count(*) desc, 2`,
    (r) => r.id,
  )
  const people = await peopleIn(tx, files)
  return files.map((f) => {
    const names = [...(f.expert === null ? [] : [f.expert]), ...(named.get(f.id) ?? []).map((n) => n.name)]
    return headOf(f, [...new Map(names.map((n) => [expertKey(n), n])).values()].slice(0, 20), taken.get(f.id) ?? 0, people)
  })
}

/** The old system whose rules the sample is about; null: it is there no longer. */
async function systemOfSample(tx: OrgTx, { projectId, repositoryIds }: SampleRow): Promise<VerdictFile['system']> {
  const [row] = await tx.named('specs.verdict_files.system')<{ id: string; name: string }>`
    select s.id, s.name from old_system_repositories r join old_systems s on s.org_id = r.org_id and s.id = r.system_id
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.repository_id = any(${uuidArray(repositoryIds)}::uuid[]) order by s.id limit 1`
  return row ? { id: row.id, name: row.name } : null
}

export async function fileJson(tx: OrgTx, seen: SeenFile, at: Date): Promise<VerdictFile> {
  const { file, sample, rows } = seen
  const count = (show: VerdictRowShow) => rows.filter(SHOWS[show]).length
  const waiting = file.state === 'read' ? 0 : await countToWrite(tx, file)
  return {
    ...headOf(file, expertsOf(seen), file.state === 'taken' ? rows.filter((s) => s.row.gradeId !== null).length : 0, await peopleIn(tx, [file])),
    sampleId: sample.id,
    sampleNumber: sample.number,
    system: await systemOfSample(tx, sample),
    sampleState: stateOf(sample),
    expert: file.expert,
    needsExpert: seen.needsExpert,
    counts: { all: rows.length, take: count('take'), differ: count('differ'), changed: count('changed'), problem: count('problem'), changes: count('changes'), empty: count('empty'), same: count('same'), left_out: count('left_out') },
    doubled: file.doubled,
    waiting,
    isBusy: waiting > 0 && file.busyUntil !== null && file.busyUntil > at,
    isLate: sample.endedBecause !== null && file.state === 'read',
    kept: file.state === 'taken_back' ? rows.filter((s) => s.row.effect !== null && s.row.effect !== 'taken_back' && s.row.effect !== 'same').length : 0,
    seen: seen.seen,
  }
}

function rowJson({ row, rule, expert, state, problem, before, others, now, nowText, does }: SeenRow, features: ReadonlyMap<string, string>): VerdictFileRow {
  return {
    id: row.id,
    sheet: row.sheet,
    row: row.row,
    rule: rule && { id: rule.id, place: rule.place, ref: rule.ref, text: rule.text, title: rule.title, feature: rule.documentId === null ? null : (features.get(rule.documentId) ?? null) },
    words: row.words,
    expert,
    said: row.said,
    answer: row.answer,
    right: row.right,
    sure: row.sure,
    remark: row.remark,
    state,
    problem,
    decided: row.decided,
    before,
    others,
    now: rule ? now : 'same',
    nowText,
    does,
    effect: row.effect === null || row.effect === 'same' ? null : row.effect,
    point: row.point,
  }
}

export async function viewJson(tx: OrgTx, seen: SeenFile, { show, cursor, limit }: { show: VerdictRowShow; cursor?: number | undefined; limit: number }, at: Date): Promise<VerdictFileView> {
  const all = seen.rows.filter((s) => SHOWS[show](s) && s.row.position > (cursor ?? 0))
  const page = all.slice(0, Math.min(limit, L.page))
  const documents = [...new Set(page.flatMap((s) => s.rule?.documentId ?? []))]
  const features = new Map(
    (await tx.named('specs.verdict_files.features')<{ id: string; name: string }>`
      select id, name from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(documents)}::uuid[]) and deleted_at is null and retired_at is null and name is not null`).map((d) => [d.id, d.name]),
  )
  return { file: await fileJson(tx, seen, at), rows: page.map((s) => rowJson(s, features)), nextCursor: all.length > page.length ? page.at(-1)!.row.position : null }
}
