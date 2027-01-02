/**
 * OLD-6: changes of words in the rules of a project (docs/specs/terms.md, "Change a word everywhere").
 *
 * - `lookAt` counts what a change would do, and what it may cost, and stores nothing. `createChange` makes one and its trial: ten texts, old
 *   and new, side by side. `makeAll` lets the agents go on with all of them, for at most so much money; without agents they are made at once.
 * - Nothing of that is in a document. `putIn` writes the new words there, `follow` the names and the test cases, `goBack` the old ones again
 *   (put.ts): each is a person's word, and each says before how many texts it is about.
 * - A project has one change under way at a time (409 `other_change`): two of them could want other words for the same rule.
 * - Whoever changes one holds its row. Audit entries and activity hold ids, codes and counts, never a word.
 */
import { asUpkeep, type OrgTx } from '@nexgile/db'
import {
  WORD_CHANGE_LIMITS,
  type CreateWordChangeBody,
  type DecideWordTextBody,
  type ListWordTextsQuery,
  type WordChange,
  type WordChangeAction,
  type WordChangeLook,
  type WordChangeRefusal,
  type WordChanges,
  type WordChangeText,
  type WordChangeTexts,
  type WordTextReason,
} from '@nexgile/platform-client'
import { pairProblem, wordHunks } from '@nexgile/spec-model/word-changes'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { tokenPrice } from '../agent-jobs/token-price.ts'
import { peopleOf } from '../parity/reads.ts'
import { rightWords } from '../rule-checks/correction.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { usableTerms, type TermsEnv } from '../terms.ts'
import { uuidArray } from '../work-items/rules.ts'
import { withWords } from './course.ts'
import { estimateOf, type Waiting } from './estimate.ts'
import { said } from './events.ts'
import { findTexts, keyOfText, personFor, shownWords, trialOf, type CaseWords, type FoundText, type WordsAsked } from './look.ts'
import { queuePut } from './put.ts'
import {
  countsOf,
  countTexts,
  forgetOldChanges,
  insertChange,
  insertTexts,
  jobCosts,
  listChanges,
  otherUnderWay,
  pageTexts,
  readChange,
  settleProposed,
  textsByIds,
  tryAgain,
  writeChange,
  writeTexts,
  type ChangeRow,
  type CountedTexts,
  type TextRow,
} from './store.ts'
import { queueWork } from './work.ts'

const L = WORD_CHANGE_LIMITS
const refused = (reason: WordChangeRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const iso = (at: Date | null) => at?.toISOString() ?? null

export interface WordChangesViewer {
  userId: string
  enabled: boolean
  mayChange: boolean
}

// ---- the preview ----

/** Examples of the preview: some that change, and some that a person has to see to. */
const EXAMPLES = { change: 3, person: 3 } as const

export async function lookAt(tx: OrgTx, env: TermsEnv, projectId: string, asked: WordsAsked, viewer: WordChangesViewer, at: Date): Promise<WordChangeLook> {
  const problem = pairProblem(asked.words)
  if (problem) return { rules: 0, using: 0, change: 0, confirmed: 0, person: [], left: 0, names: 0, tests: 0, estimate: null, trialUsd: null, examples: [], problem }
  const found = await findTexts(tx, projectId, asked, await usableTerms(tx, env, projectId, viewer.userId), at)
  const rules = found.texts.filter((t) => t.kind === 'rule')
  const change = rules.filter((t) => personFor(t) === null)
  const person = Map.groupBy(rules, personFor)
  const waiting = waitingOf(found.texts)
  const examples = [...change.slice(0, EXAMPLES.change), ...rules.filter((t) => personFor(t) !== null).slice(0, EXAMPLES.person)]
  return {
    rules: found.rules,
    using: found.using,
    change: change.length,
    confirmed: change.filter((t) => t.isConfirmed).length,
    person: [...person].flatMap(([reason, of]) => (reason === null ? [] : [{ reason, rules: of.length }])).toSorted((a, b) => b.rules - a.rules),
    left: found.left,
    names: found.texts.filter((t) => t.kind === 'name').length,
    tests: found.texts.filter((t) => t.kind === 'test').length,
    estimate: viewer.mayChange ? estimateOf(waiting, [], await tokenPrice(tx)) : null,
    trialUsd: viewer.mayChange && waiting.length > 0 ? L.trialUsd : null,
    examples: examples.map((t) => ({ title: t.title, ref: t.ref, ...sidesOf(t), reason: personFor(t) })),
    problem: null,
  }
}

const waitingOf = (texts: readonly Pick<FoundText, 'state' | 'step' | 'before'>[]): Waiting[] =>
  [...Map.groupBy(texts.filter((t) => t.state === 'waiting'), (t) => t.step!)].map(([step, of]) => ({ step, n: of.length, chars: of.reduce((n, t) => n + t.before.length, 0) }))

// ---- changes ----

export async function createChange(tx: OrgTx, ctx: SpecsContext, env: TermsEnv, actor: SpecsChangeActor, ready: () => Promise<unknown>, projectId: string, body: z.output<typeof CreateWordChangeBody>): Promise<ChangeRow> {
  const problem = pairProblem(body.words)
  if (problem) throw invalid(`body.words.${problem.index}`, { no_words: 'has a side without a word', same: 'has the same word twice', twice: 'has a word that is changed already' }[problem.problem])
  const at = new Date(ctx.now())
  await forgetOldChanges(tx, projectId)
  const id = Bun.randomUUIDv7()
  // first of all: whoever comes second waits here, and hears of the other one
  const isFirst = await insertChange(tx, { id, projectId, way: body.way, words: body.words, writing: body.writing, grammar: body.way === 'rewrite' || body.grammar, keep: body.keep, terms: body.keep && body.words.length > 0 ? 'waiting' : 'not_asked', createdBy: actor.userId, at })
  if (!isFirst) throw refused('other_change', 'Another change of words is under way in this project.', { changeId: await otherUnderWay(tx, projectId, null) })
  const found = await findTexts(tx, projectId, body, await usableTerms(tx, env, projectId, actor.userId), at)
  if (!found.texts.some((t) => t.kind === 'rule')) throw refused('nothing_to_change', 'No rule uses these words.')
  if (found.texts.some((t) => t.state === 'waiting')) await ready()
  const trial = trialOf(found.texts)
  await insertTexts(tx, { id, projectId }, found.texts.map(({ isApproved: _, ...t }, i) => ({ ...t, id: Bun.randomUUIDv7(), place: i + 1, isTrial: trial.has(i), parts: null, suggestionId: null })), at)
  const change = (await readChange(tx, id))!
  if (found.texts.some((t) => t.state === 'waiting')) await queueWork(tx, id)
  await said(tx, ctx, actor, change, 'created', { rules: found.texts.filter((t) => t.kind === 'rule').length })
  return change
}

export async function changeOf(tx: OrgTx, projectId: string, id: string, at: Date, opts: { lock?: boolean } = {}): Promise<ChangeRow> {
  const change = await readChange(tx, id, { projectId, ...opts })
  if (!change) throw new ApiError('not_found')
  await asUpkeep(tx, () => settleProposed(tx, id, at))
  return change
}

/** Goes on with a change that was stopped only while no other one is under way. */
async function requireAlone(tx: OrgTx, change: ChangeRow): Promise<void> {
  const other = await otherUnderWay(tx, change.projectId, change.id)
  if (other) throw refused('other_change', 'Another change of words is under way in this project.', { changeId: other })
}

/** What can be done with a change now, whoever asks. */
function actionsOf(change: ChangeRow, counted: readonly CountedTexts[]): Set<WordChangeAction> {
  const n = (of: (c: CountedTexts) => boolean) => counted.filter(of).reduce((sum, c) => sum + c.n, 0)
  const waiting = n((c) => c.state === 'waiting')
  const inTrial = n((c) => c.state === 'waiting' && c.isTrial)
  const made = (kind: TextRow['kind']) => n((c) => c.kind === kind && (c.state === 'made' || (c.state === 'person' && AGAIN.has(c.reason!))))
  const isIn = n((c) => c.state === 'changed' || c.state === 'proposed')
  const again = n((c) => c.state === 'kept' && AGAIN.has(c.reason!))
  const out = new Set<WordChangeAction>()
  const { state, pause } = change
  if ((state === 'trial' && inTrial === 0) || ((state === 'trial' || state === 'making') && pause !== null) || (state === 'stopped' && waiting > 0)) out.add('make')
  if ((state === 'ready' || state === 'done' || (state === 'stopped' && waiting === 0)) && made('rule') > 0) out.add('put')
  if (state === 'done' && made('name') + made('test') > 0) out.add('follow')
  if (state === 'ready' || state === 'done') out.add('decide')
  if (state === 'trial' || state === 'making' || state === 'ready' || state === 'putting') out.add('stop')
  if (((state === 'done' || state === 'stopped') && (isIn > 0 || change.terms === 'kept')) || (state === 'back' && (again + isIn > 0 || (change.terms === 'kept' && change.termsBefore !== null)))) out.add('back')
  return out
}
/** Why a text was not written that can be written once somebody saw to it. */
const AGAIN: ReadonlySet<string> = new Set(['approved', 'in_the_way', 'no_right'])

async function requireAction(tx: OrgTx, change: ChangeRow, action: WordChangeAction, message: string): Promise<CountedTexts[]> {
  const counted = await countTexts(tx, [change.id])
  if (!actionsOf(change, counted).has(action)) throw refused('change_state', message, { state: change.state })
  return counted
}

/** The new words of all texts: at once, or by agents for at most this much money in all. */
export async function makeAll(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, ready: () => Promise<unknown>, projectId: string, id: string, budgetUsd: number | undefined): Promise<ChangeRow> {
  const at = new Date(ctx.now())
  const change = await changeOf(tx, projectId, id, at, { lock: true })
  const counted = await requireAction(tx, change, 'make', change.state === 'making' ? 'The new words are being made already.' : 'All new words are made.')
  if (change.state === 'stopped') await requireAlone(tx, change)
  const waiting = counted.filter((c) => c.state === 'waiting').reduce((n, c) => n + c.n, 0)
  if (waiting === 0) {
    const next: ChangeRow = { ...change, state: 'ready', pause: null, error: null, startedBy: actor.userId }
    await writeChange(tx, next, at)
    await said(tx, ctx, actor, change, 'ready', { rules: counted.filter((c) => c.kind === 'rule' && c.state === 'made').reduce((n, c) => n + c.n, 0) })
    return next
  }
  if (budgetUsd === undefined) throw invalid('body.budgetUsd', 'is needed: agents work on it')
  if (budgetUsd <= change.spentUsd) throw invalid('body.budgetUsd', `must be more than the ${change.spentUsd.toFixed(2)} US dollars that were spent`)
  await ready()
  const next: ChangeRow = { ...change, state: 'making', pause: null, error: null, failures: 0, budgetUsd, startedBy: actor.userId }
  await writeChange(tx, next, at)
  await queueWork(tx, id)
  await said(tx, ctx, actor, change, change.state === 'trial' && change.pause === null ? 'making' : 'continued', { rules: waiting })
  return next
}

/** Writes texts of one kind into the project: the rules, or what follows them. */
export async function putIn(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string, kind: TextRow['kind']): Promise<ChangeRow> {
  const at = new Date(ctx.now())
  const change = await changeOf(tx, projectId, id, at, { lock: true })
  const counted = await requireAction(tx, change, kind === 'rule' ? 'put' : 'follow', change.state === 'putting' ? 'The new words are being written already.' : 'There are no new words to write.')
  const texts = counted.filter((c) => c.kind === kind && (c.state === 'made' || (c.state === 'person' && AGAIN.has(c.reason!)))).reduce((n, c) => n + c.n, 0)
  if (texts === 0) throw refused('change_state', 'There are no new words to write.', { state: change.state })
  await requireAlone(tx, change)
  await tryAgain(tx, id, kind, at)
  const next: ChangeRow = { ...change, state: 'putting', putting: kind, pause: null, error: null, putBy: actor.userId }
  await writeChange(tx, next, at)
  await queuePut(tx, id)
  await said(tx, ctx, actor, change, 'putting', { kind, rules: texts })
  return next
}

/** Brings the old words back, wherever nobody wrote something else since. */
export async function goBack(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string): Promise<ChangeRow> {
  const at = new Date(ctx.now())
  const change = await changeOf(tx, projectId, id, at, { lock: true })
  await requireAction(tx, change, 'back', change.state === 'going_back' ? 'The old words are being brought back already.' : 'None of the new words are in the project.')
  await requireAlone(tx, change)
  await tx.named('specs.word_changes.back_again')`
    update word_change_texts set state = 'changed', reason = null, updated_at = ${at} where org_id = ${tx.orgId} and change_id = ${id} and state = 'kept' and reason in ('approved', 'in_the_way', 'no_right') and after_text is not null`
  const next: ChangeRow = { ...change, state: 'going_back', putting: null, pause: null, error: null, backBy: actor.userId }
  await writeChange(tx, next, at)
  await queuePut(tx, id)
  await said(tx, ctx, actor, change, 'going_back')
  return next
}

/** Starts nothing more. What an agent works on ends, and what is in a document stays there. */
export async function stopChange(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string): Promise<ChangeRow> {
  const at = new Date(ctx.now())
  const change = await changeOf(tx, projectId, id, at, { lock: true })
  await requireAction(tx, change, 'stop', 'Nothing is being changed.')
  const next: ChangeRow = { ...change, state: 'stopped', putting: null, pause: null, error: null }
  await writeChange(tx, next, at)
  await said(tx, ctx, actor, change, 'stopped')
  return next
}

/** What a person says of one text. Once the others are in the documents, one that is taken goes there at once. */
export async function decideText(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string, body: DecideWordTextBody): Promise<WordChangeText> {
  const at = new Date(ctx.now())
  const change = await changeOf(tx, projectId, id, at, { lock: true })
  const [text] = await textsByIds(tx, id, [body.textId])
  if (!text) throw new ApiError('not_found')
  await requireAction(tx, change, 'decide', 'Wait until the new words are made.')
  if (body.seen && (text.state !== body.seen.state || text.after !== body.seen.after)) throw refused('decided_meanwhile', 'Somebody else decided here meanwhile. Look at what it is now, then answer again.', { text: (await textsJson(tx, [text]))[0]! })
  if (text.state !== 'made' && text.state !== 'person' && text.state !== 'left') throw refused('change_state', 'This text is written already.', { state: text.state })
  if (body.decision === 'leave') {
    const next: TextRow = { ...text, state: 'left', reason: null, step: null }
    await writeTexts(tx, [next], at)
    if (text.state !== 'left') await said(tx, ctx, actor, change, 'decided', { kind: text.kind })
    return (await textsJson(tx, [next]))[0]!
  }
  const next: TextRow = { ...(body.text === undefined ? text : withOwnWords(text, body.text)), state: 'made', reason: null, why: null, step: null }
  if (next.after === null) throw invalid('body.text', 'is needed: there are no new words for this one')
  if (next.afterKey === next.beforeKey) throw invalid('body.text', 'says what stands there now')
  if (change.state === 'done') await requireAlone(tx, change)
  await writeTexts(tx, [next], at)
  await said(tx, ctx, actor, change, 'decided', { kind: text.kind })
  if (change.state === 'done') {
    await writeChange(tx, { ...change, state: 'putting', putting: text.kind, putBy: actor.userId, error: null }, at)
    await queuePut(tx, id)
  }
  return (await textsJson(tx, [next]))[0]!
}

/** The words that a person typed. Where they say more than the exchange does, nobody has said yet that the rule means the same. */
function withOwnWords(text: TextRow, typed: string): TextRow {
  if (text.kind === 'test') throw invalid('body.text', 'is not for a test case: change it on its own page')
  if (text.kind === 'name') {
    const words = typed.replace(/\s+/g, ' ').trim()
    return { ...text, after: words, afterKey: keyOfText(words), madeBy: 'person' }
  }
  const words = rightWords(typed, text.ref)
  if (words === '') throw invalid('body.text', 'has no words')
  const next = withWords(text, words, 'person')
  return next.afterKey === text.afterKey ? { ...next, madeBy: text.madeBy } : { ...next, sameMeaning: false }
}

// ---- answers ----

const sum = (rows: readonly CountedTexts[]) => rows.reduce((n, c) => n + c.n, 0)

async function changesJson(tx: OrgTx, changes: readonly ChangeRow[], viewer: WordChangesViewer): Promise<WordChange[]> {
  const counted = Map.groupBy(await countTexts(tx, changes.map((c) => c.id)), (c) => c.changeId)
  const people = await peopleOf(tx, changes.flatMap((c) => [c.createdBy, c.putBy, c.backBy]))
  const person = (id: string | null) => {
    const p = people(id)
    return p ? { id: p.id, name: p.name?.slice(0, 200) ?? '' } : null
  }
  const out: WordChange[] = []
  for (const change of changes) {
    const mine = counted.get(change.id) ?? []
    const rules = mine.filter((c) => c.kind === 'rule')
    const waiting = [...Map.groupBy(mine.filter((c) => c.state === 'waiting'), (c) => c.step!)].map(([step, of]) => ({ step, n: sum(of), chars: of.reduce((n, c) => n + c.chars, 0) }))
    out.push({
      id: change.id,
      state: change.state,
      pause: change.pause,
      error: change.error,
      way: change.way,
      words: change.words,
      writing: change.writing,
      grammar: change.grammar,
      keep: change.keep,
      createdAt: change.createdAt.toISOString(),
      createdBy: person(change.createdBy),
      putting: change.putting,
      putAt: iso(change.putAt),
      putBy: person(change.putBy),
      backAt: iso(change.backAt),
      backBy: person(change.backBy),
      trial: countsOf(rules.filter((c) => c.isTrial)),
      rules: countsOf(rules),
      byAgent: sum(rules.filter((c) => c.madeBy === 'agent')),
      reasons: reasonsOf(rules),
      names: countsOf(mine.filter((c) => c.kind === 'name')),
      tests: countsOf(mine.filter((c) => c.kind === 'test')),
      handbook: change.way === 'rewrite' && (change.state === 'done' || change.state === 'ready') ? await inHandbook(tx, change.id) : 0,
      spentUsd: viewer.mayChange ? change.spentUsd : null,
      budgetUsd: viewer.mayChange ? change.budgetUsd : null,
      estimate: viewer.mayChange && waiting.length > 0 ? estimateOf(waiting, await jobCosts(tx, change.id), await tokenPrice(tx)) : null,
      terms: change.terms,
      // while the feature is off a change can still be ended and taken back
      allowed: viewer.mayChange ? [...actionsOf(change, mine)].filter((a) => viewer.enabled || a === 'stop' || a === 'back') : [],
    })
  }
  return out
}

/** Why texts wait for a person, or were left as they are. */
function reasonsOf(rules: readonly CountedTexts[]): WordChange['reasons'] {
  const by = Map.groupBy(rules.filter((c) => c.reason !== null && (c.state === 'person' || c.state === 'kept')), (c) => c.reason as WordTextReason)
  return [...by].map(([reason, of]) => ({ reason, rules: sum(of) })).toSorted((a, b) => b.rules - a.rules)
}

/** Rules of a change that say something else now, and that a handbook was compared with before. */
async function inHandbook(tx: OrgTx, changeId: string): Promise<number> {
  const [row] = await tx.named('specs.word_changes.in_handbook')<{ n: number }>`
    select count(distinct t.rule_id)::int as n from word_change_texts t join old_spec_rules o on o.org_id = t.org_id and o.rule_id = t.rule_id and o.text_key = t.before_key
    where t.org_id = ${tx.orgId} and t.change_id = ${changeId} and t.kind = 'rule' and not t.same_meaning and t.state in ('made', 'proposed', 'changed')`
  return row?.n ?? 0
}

export const changeJson = async (tx: OrgTx, change: ChangeRow, viewer: WordChangesViewer): Promise<WordChange> => (await changesJson(tx, [change], viewer))[0]!

export async function changesOfProject(tx: OrgTx, projectId: string, viewer: WordChangesViewer, at: Date): Promise<WordChanges> {
  const changes = await listChanges(tx, projectId)
  for (const change of changes.slice(0, 1)) await asUpkeep(tx, () => settleProposed(tx, change.id, at))
  return { changes: await changesJson(tx, changes, viewer), mayChange: viewer.enabled && viewer.mayChange, enabled: viewer.enabled }
}

/** The old and the new words of a text, and which of them differ. */
function sidesOf(t: Pick<TextRow, 'kind' | 'before' | 'after'>): Pick<WordChangeText, 'before' | 'after' | 'beforeSpans' | 'afterSpans'> {
  const [before, after] = t.kind === 'test' ? caseSides(t.before, t.after) : [shownWords(t.kind, t.before), t.after === null ? null : shownWords(t.kind, t.after)]
  if (after === null) return { before, after, beforeSpans: [], afterSpans: [] }
  let moved = 0
  const hunks = wordHunks(before, after)
  return {
    before,
    after,
    beforeSpans: hunks.filter((h) => h.to > h.from).map((h) => ({ from: h.from, to: h.to })),
    afterSpans: hunks.flatMap((h) => {
      const from = h.from + moved
      moved += h.text.length - (h.to - h.from)
      return h.text === '' ? [] : [{ from, to: from + h.text.length }]
    }),
  }
}

/** The parts of a test case that change, each on a line of its own. */
function caseSides(before: string, after: string | null): [string, string | null] {
  const parts = (c: CaseWords) => [c.title, c.description, c.preconditions, ...c.steps.flatMap((s) => [s.action, s.expected])]
  const old = parts(JSON.parse(before) as CaseWords)
  if (after === null) return [old[0]!, null]
  const next = parts(JSON.parse(after) as CaseWords)
  const differ = old.flatMap((text, i) => (text === next[i] ? [] : [i]))
  return [differ.map((i) => old[i]).join('\n'), differ.map((i) => next[i]).join('\n')]
}

async function textsJson(tx: OrgTx, texts: readonly TextRow[]): Promise<WordChangeText[]> {
  const ids = [...new Set(texts.flatMap((t) => t.documentId ?? []))]
  const names = new Map(
    ids.length === 0
      ? []
      : (await tx.named('specs.word_changes.document_names')<{ id: string; name: string | null }>`
          select id, name from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and deleted_at is null and retired_at is null`).map((d) => [d.id, d.name]),
  )
  const caseIds = texts.flatMap((t) => t.caseId ?? [])
  const numbers = new Map(
    caseIds.length === 0
      ? []
      : (await tx.named('specs.word_changes.case_numbers')<{ id: string; number: number }>`select id, number from test_cases where org_id = ${tx.orgId} and id = any(${uuidArray(caseIds)}::uuid[]) and deleted_at is null`).map((c) => [c.id, c.number]),
  )
  return texts.map((t) => ({
    id: t.id,
    kind: t.kind,
    state: t.state,
    reason: t.reason,
    isTrial: t.isTrial,
    isConfirmed: t.isConfirmed,
    by: t.madeBy,
    title: t.title,
    documentId: t.documentId !== null && names.has(t.documentId) ? t.documentId : null,
    documentName: (t.documentId !== null && names.get(t.documentId)) || null,
    caseId: t.caseId,
    caseNumber: (t.caseId !== null && numbers.get(t.caseId)) || null,
    ref: t.ref,
    heading: t.heading,
    ...sidesOf(t),
    why: t.why,
    suggestionId: t.suggestionId,
  }))
}

/** The place of the last text of a page. */
const cursorOf = (place: number) => String(place)
function placeOf(cursor: string | undefined): number {
  if (cursor === undefined) return 0
  const place = /^\d{1,9}$/.test(cursor) ? Number(cursor) : null
  if (place === null) throw invalid('query.cursor', 'is not one of this list')
  return place
}

export async function textsPage(tx: OrgTx, change: ChangeRow, query: ListWordTextsQuery): Promise<WordChangeTexts> {
  const { texts, total } = await pageTexts(tx, change.id, { kind: query.kind ?? null, show: query.show ?? 'all', after: placeOf(query.cursor) })
  const page = texts.slice(0, L.page)
  return { texts: await textsJson(tx, page), nextCursor: texts.length > page.length ? cursorOf(page.at(-1)!.place) : null, total }
}

