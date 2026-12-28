/**
 * OLD-6: the new words go into the documents, and back again (docs/specs/terms.md, "Change a word everywhere"). A person started it: the
 * job `specs.word_changes.put` writes as that person, with their rights at that moment, one document or test case after the other.
 *
 * - **A rule** gets its new words on its own line (document.ts). One that people confirmed gets them as a suggestion: the words are
 *   somebody's. Where only a word is another one, what was said of the rule stays (moved.ts).
 * - **Names** are the titles of features and the headings in them; **test cases** are changed as somebody would change them by hand.
 * - Only what still says what it said when the change was made is written. What somebody changed since, a document that is approved, words
 *   on which a suggestion waits: a person sees to those, and the page says why. Going back leaves them as they are and names them.
 *
 * Every step can be done twice: a text that has its new words already is only marked so. A job that is cut off goes on with what is left, and
 * a change that somebody stops ends after the document at hand. Logs hold ids, codes and counts.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { WordTextKind, WordTextReason } from '@nexgile/platform-client'
import { headingTexts } from '@nexgile/spec-model/word-changes'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { updateTestCase } from '../../testing/service.ts'
import { readCase } from '../../testing/store.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { applyServerChange, ServerChangeStoredError } from '../collab/index.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { updateProjectDoc } from '../project-docs.ts'
import { correctRule } from '../rule-checks/correction.ts'
import { createWrittenSuggestion, decideSuggestion } from '../suggestions.ts'
import { SpoiledDocument, writeHeadings, writeRules, type HeadingEdit, type RuleEdit, type SavedLine, type Written } from './document.ts'
import type { WordChangesEnv } from './env.ts'
import { said } from './events.ts'
import { caseWords, type CaseWords } from './look.ts'
import { countsOf, countTexts, nextToWrite, readChange, settleProposed, textsByIds, writeChange, writeTexts, type ChangeRow, type TextRow } from './store.ts'
import { bringTermsBack, keepNewWords } from './terms.ts'

export const WORD_CHANGES_PUT_JOB = 'specs.word_changes.put'
/** One job writes for this long and then lets others work. */
const WORKS_FOR_MS = 20_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the writing of new words is queued in the transaction of the change only')
    },
  }),
)
export async function queuePut(tx: OrgTx, changeId: string): Promise<void> {
  await IN_TX.enqueue({ kind: WORD_CHANGES_PUT_JOB, payload: { changeId }, maxAttempts: 8 }, tx)
}

/** One text and where it goes: from the old words to the new ones, or back. */
interface Way {
  text: TextRow
  from: { words: string; key: string }
  to: { words: string; key: string }
}
const wayOf = (text: TextRow, back: boolean): Way => {
  const [before, after] = [
    { words: text.before, key: text.beforeKey },
    { words: text.after!, key: text.afterKey! },
  ]
  return back ? { text, from: after, to: before } : { text, from: before, to: after }
}

interface Writing {
  orgId: string
  change: ChangeRow
  userId: string
  back: boolean
}

/** The text has the words that it should have. */
const written = (t: TextRow, back: boolean, saved: SavedLine | null = null): TextRow => ({ ...t, state: back ? 'back' : 'changed', reason: null, parts: back ? null : saved })
/** It stays as it is, and the page says why. */
const stays = (t: TextRow, back: boolean, reason: WordTextReason): TextRow => ({ ...t, state: back ? 'kept' : 'person', reason })

export async function putChange(env: WordChangesEnv, orgId: string, changeId: string): Promise<void> {
  const until = performance.now() + WORKS_FOR_MS
  for (;;) {
    const next = await env.db.withOrg(orgId, (tx) => takeNext(env, tx, changeId), { name: 'specs.word_changes.put_next' })
    if (!next) return
    if (next === 'terms') {
      await endWriting(env, orgId, changeId)
      return
    }
    await writeTogether(env, next.writing, next.texts)
    if (performance.now() < until) continue
    await env.db.withOrg(orgId, (tx) => queuePut(tx, changeId), { name: 'specs.word_changes.put_again' })
    return
  }
}

/** The texts of the next document or test case; `terms` when only the end is left; null when there is nothing to do any more. */
async function takeNext(env: WordChangesEnv, tx: OrgTx, changeId: string): Promise<{ writing: Writing; texts: TextRow[] } | 'terms' | null> {
  const change = await readChange(tx, changeId, { lock: true })
  if (!change) return null
  const back = change.state === 'going_back'
  if (!back && change.state !== 'putting') return null
  const userId = back ? change.backBy : change.putBy
  if (userId === null) {
    // the account is gone: somebody else starts it again
    await writeChange(tx, { ...change, state: 'stopped', putting: null, error: 'no_person' }, new Date(env.now()))
    await said(tx, env.events, null, change, 'stopped')
    return null
  }
  if (back) await settleProposed(tx, changeId, new Date(env.now()))
  // what followed is taken back first, so that a change that is stopped in between leaves no name with a word that no rule has
  for (const kind of back ? (['test', 'name', 'rule'] as const) : [change.putting!]) {
    const texts = await nextToWrite(tx, changeId, { kind, states: back ? ['changed', 'proposed'] : ['made'] })
    if (texts.length > 0) return { writing: { orgId: tx.orgId, change, userId, back }, texts }
  }
  return 'terms'
}

/** All of one kind is written: the change is done, or back. */
async function endWriting(env: WordChangesEnv, orgId: string, changeId: string): Promise<void> {
  const change = await env.db.withOrg(orgId, (tx) => readChange(tx, changeId), { name: 'specs.word_changes.put_ended' })
  if (!change || (change.state !== 'putting' && change.state !== 'going_back')) return
  const back = change.state === 'going_back'
  const userId = (back ? change.backBy : change.putBy)!
  // the list of terms in a transaction of its own: what it refuses takes back nothing else
  let terms = change.terms
  let termsBefore = change.termsBefore
  const onList = <T>(work: (tx: OrgTx) => Promise<T>) =>
    env.db.withOrg(orgId, work, { userId, name: 'specs.word_changes.terms' }).catch((err) => {
      if (!(err instanceof ApiError) || err.code === 'unavailable') throw err
      return null
    })
  if (back && change.terms === 'kept' && change.termsBefore) {
    const isBack = await onList(async (tx) => {
      if (!(await mayWrite(tx, change.projectId, userId)).edit) throw new ApiError('forbidden')
      return bringTermsBack(tx, env.specs, { userId, source: 'person' }, change.projectId, change.termsBefore!)
    })
    // refused, because the old word is on the list again: it can be tried once more. Changed by somebody since: it stays for good
    if (isBack !== null) [terms, termsBefore] = [isBack ? 'back' : 'kept', null]
  } else if (!back && change.terms === 'waiting') {
    // the rules are the first that are written: after them it says what became of the list
    termsBefore = await onList(async (tx) => {
      if (!(await mayWrite(tx, change.projectId, userId)).edit) throw new ApiError('forbidden')
      return keepNewWords(tx, env.specs, { userId, source: 'person' }, change.projectId, change.words)
    })
    terms = termsBefore === null ? 'refused' : 'kept'
  }
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const now = await readChange(tx, changeId, { lock: true })
      // the list of terms was changed: that is kept also when somebody stopped the rest in between
      if (!now) return
      const at = new Date(env.now())
      const over = now.state === change.state && now.putting === change.putting
      await writeChange(tx, { ...now, terms, termsBefore, ...(over ? { state: back ? 'back' : 'done', putting: null, error: null, ...(back ? { backAt: at } : change.putting === 'rule' && now.putAt === null ? { putAt: at } : {}) } : {}) }, at)
      if (!over) return
      const counted = countsOf((await countTexts(tx, [changeId])).filter((c) => back || c.kind === change.putting))
      await said(tx, env.events, null, change, back ? 'back' : change.putting === 'rule' ? 'put' : 'followed', { ...(back ? {} : { kind: change.putting! }), rules: back ? counted.back : counted.changed + counted.proposed })
      env.logger.info('Change of words: the texts are written', { event: 'specs.word_changes.written', change_id: changeId, back, kind: change.putting ?? 'all', changed: counted.changed, proposed: counted.proposed, person: counted.person, back_again: counted.back, kept: counted.kept })
    },
    { name: 'specs.word_changes.put_end' },
  )
}

async function mayWrite(tx: OrgTx, projectId: string, userId: string): Promise<{ edit: boolean; suggest: boolean }> {
  const project = await findLiveProject(tx, projectId)
  const allowed = project ? (await allowedSpecsActions(tx, { userId }, project)).allowed : []
  return { edit: allowed.includes('document.edit'), suggest: allowed.includes('document.suggest') }
}

/** Keeps what became of texts, with the row of their change held. What another job wrote of one meanwhile holds: this one was overtaken. */
async function keep(env: WordChangesEnv, w: Writing, texts: readonly TextRow[]): Promise<void> {
  if (texts.length === 0) return
  await env.db.withOrg(
    w.orgId,
    async (tx) => {
      await readChange(tx, w.change.id, { lock: true })
      const now = new Map((await textsByIds(tx, w.change.id, texts.map((t) => t.id))).map((t) => [t.id, t]))
      const open = new Set(w.back ? ['changed', 'proposed'] : ['made'])
      await writeTexts(tx, texts.filter((t) => open.has(now.get(t.id)?.state ?? '')), new Date(env.now()))
    },
    { name: 'specs.word_changes.written' },
  )
}

async function writeTogether(env: WordChangesEnv, w: Writing, texts: readonly TextRow[]): Promise<void> {
  const [first] = texts
  if (first!.kind === 'test') return keep(env, w, [await writeTest(env, w, first!)])
  if (first!.documentId === null) return keep(env, w, texts.map((t) => stays(t, w.back, 'gone')))
  if (first!.kind === 'rule') return putRules(env, w, first!.documentId, texts)
  return putNames(env, w, first!.documentId, texts)
}

// ---- documents ----

interface DocumentNow {
  title: string
  approved: boolean
  markdown: string
}
interface RuleNow {
  id: string
  ref: string | null
  textKey: string
  isConfirmed: boolean
  /** Which of the rules with this id and these words it is, from 0. */
  nth: number
}

async function documentNow(tx: OrgTx, documentId: string, at: Date): Promise<DocumentNow | null> {
  if (!(await syncFeatureRules(tx, documentId, at))) return null
  const [doc] = await tx.named('specs.word_changes.document')<DocumentNow>`
    select title, lock = 'approved' as approved, markdown from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null and retired_at is null`
  return doc ?? null
}

async function rulesNow(tx: OrgTx, documentId: string): Promise<Map<string, RuleNow>> {
  const rows = await tx.named('specs.word_changes.rules_now')<Omit<RuleNow, 'nth'>>`
    select id, ref, text_key as "textKey", coalesce(confirmed_key = text_key, false) as "isConfirmed" from feature_rules
    where org_id = ${tx.orgId} and document_id = ${documentId} and gone_at is null and text_key is not null order by position, id`
  const seen = new Map<string, number>()
  return new Map(
    rows.map((r) => {
      const key = JSON.stringify([r.ref, r.textKey])
      const nth = seen.get(key) ?? 0
      seen.set(key, nth + 1)
      return [r.id, { ...r, nth }]
    }),
  )
}

class DocumentIsApproved extends Error {}

/** Changes the live document; what cannot be written is left out, and the rest is tried again. Null: somebody approved the document in between. */
async function changeDocument<E extends { id: string }>(env: WordChangesEnv, w: Writing, documentId: string, edits: readonly E[], write: (live: Parameters<Parameters<typeof applyServerChange>[3]>[0], edits: readonly E[]) => Written): Promise<Written | null> {
  const apply = env.suggestions.applyServerChange ?? applyServerChange
  const refused: string[] = []
  let left = [...edits]
  while (left.length > 0) {
    let out: Written | null = null
    try {
      await apply(
        w.orgId,
        documentId,
        { kind: 'api', actorUserId: w.userId, ref: w.change.id },
        (live) => {
          out = write(live, left)
        },
        {
          async precondition(tx) {
            const [doc] = await tx.named('specs.word_changes.lock')<{ approved: boolean }>`select lock = 'approved' as approved from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
            if (doc?.approved) throw new DocumentIsApproved()
          },
        },
      )
    } catch (err) {
      if (err instanceof DocumentIsApproved) return null
      if (err instanceof SpoiledDocument) {
        const bad = new Set(err.ids.length > 0 ? err.ids : left.map((e) => e.id))
        refused.push(...bad)
        left = left.filter((e) => !bad.has(e.id))
        continue
      }
      // it is stored, and its copy as Markdown follows
      if (!(err instanceof ServerChangeStoredError)) {
        // the document would be too large, or is gone
        if (!(err instanceof ApiError) || err.code === 'unavailable') throw err
        return { done: new Map(), refused: [...refused, ...left.map((e) => e.id)] }
      }
    }
    const made = out as Written | null
    return { done: made?.done ?? new Map(), refused: [...refused, ...(made?.refused ?? [])] }
  }
  return { done: new Map(), refused }
}

async function putRules(env: WordChangesEnv, w: Writing, documentId: string, texts: readonly TextRow[]): Promise<void> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(w.orgId, work, { userId: w.userId, name: `specs.word_changes.${name}` })
  const read = () => inOrg('rules', async (tx) => ({ doc: await documentNow(tx, documentId, new Date(env.now())), rules: await rulesNow(tx, documentId), may: await mayWrite(tx, w.change.projectId, w.userId) }))
  const seen = await read()
  const out: TextRow[] = []
  const edits: Array<{ way: Way; edit: RuleEdit }> = []
  const proposals: Array<{ way: Way; rule: RuleNow }> = []
  for (const text of texts) {
    const way = wayOf(text, w.back)
    const rule = text.ruleId === null ? undefined : seen.rules.get(text.ruleId)
    if (text.state === 'proposed') out.push(await withdrawn(env, w, text))
    else if (!seen.doc || !rule) out.push(stays(text, w.back, 'gone'))
    else if (rule.textKey === way.to.key) out.push(written(text, w.back, text.parts))
    else if (rule.textKey !== way.from.key) out.push(stays(text, w.back, 'changed_meanwhile'))
    else if (seen.doc.approved) out.push(stays(text, w.back, 'approved'))
    else if (!w.back && rule.isConfirmed) proposals.push({ way, rule })
    else if (!seen.may.edit) out.push(stays(text, w.back, 'no_right'))
    else edits.push({ way, edit: { id: text.id, ref: rule.ref, key: rule.textKey, nth: rule.nth, right: way.to.words, saved: w.back ? text.parts : null } })
  }
  if (edits.length > 0) {
    const made = await changeDocument(env, w, documentId, edits.map((e) => e.edit), writeRules)
    // what is in the document now counts, whoever wrote it
    const now = made && (await read())
    for (const { way } of edits) {
      const { text } = way
      const key = now?.rules.get(text.ruleId!)?.textKey
      if (made?.done.has(text.id)) out.push(written(text, w.back, made.done.get(text.id)))
      else if (made === null) out.push(stays(text, w.back, 'approved'))
      else if (key === way.to.key) out.push(written(text, w.back))
      else out.push(stays(text, w.back, key === way.from.key ? 'in_the_way' : 'changed_meanwhile'))
    }
  }
  await keep(env, w, out)
  // one after the other, and each is kept at once: a suggestion is a change of the document of its own
  for (const { way, rule } of proposals) await keep(env, w, [seen.may.suggest ? await propose(env, w, documentId, way, rule) : stays(way.text, false, 'no_right')])
}

/** The new words of a rule that people confirmed, as a suggestion on its line. */
async function propose(env: WordChangesEnv, w: Writing, documentId: string, way: Way, rule: RuleNow): Promise<TextRow> {
  const { text } = way
  // the suggestion has the text's own id: one that was written before the job was cut off is found again
  const proposed: TextRow = { ...text, state: 'proposed', reason: null, isConfirmed: true, suggestionId: text.id }
  const known = await env.db.withOrg(w.orgId, (tx) => tx.named('specs.word_changes.suggestion')<{ id: string }>`select id from spec_suggestions where org_id = ${tx.orgId} and id = ${text.id}`, { name: 'specs.word_changes.suggestion' })
  if (known.length > 0) return proposed
  try {
    const made = await createWrittenSuggestion(env.suggestions, { userId: w.userId, source: 'person' }, w.orgId, documentId, {
      id: text.id,
      write: correctRule({ ref: rule.ref, key: rule.textKey, nth: rule.nth }, way.to.words),
    })
    return 'skipped' in made ? { ...stays(text, false, 'in_the_way'), isConfirmed: true } : proposed
  } catch (err) {
    if (!(err instanceof ApiError) || err.code === 'unavailable') throw err
    return { ...stays(text, false, err.code === 'document_locked' ? 'approved' : err.code === 'forbidden' ? 'no_right' : err.code === 'not_found' ? 'gone' : 'in_the_way'), isConfirmed: true }
  }
}

/** A suggestion that nobody decided is taken away: the rule never had the new words. */
async function withdrawn(env: WordChangesEnv, w: Writing, text: TextRow): Promise<TextRow> {
  if (text.suggestionId === null) return stays(text, true, 'gone')
  try {
    await decideSuggestion(env.suggestions, { userId: w.userId, source: 'person' }, w.orgId, text.suggestionId, 'reject')
  } catch (err) {
    if (!(err instanceof ApiError) || err.code === 'unavailable') throw err
    if (err.code === 'forbidden') return stays(text, true, 'no_right')
    if (err.code === 'document_locked') return stays(text, true, 'approved')
    // somebody decided it in this moment: the next look at the change sees what
    return stays(text, true, 'changed_meanwhile')
  }
  // as whoever looks at the change in this moment settles it: the rule had its old words all the time
  return { ...text, state: 'left', reason: null }
}

async function putNames(env: WordChangesEnv, w: Writing, documentId: string, texts: readonly TextRow[]): Promise<void> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(w.orgId, work, { userId: w.userId, name: `specs.word_changes.${name}` })
  const read = () => inOrg('names', async (tx) => ({ doc: await documentNow(tx, documentId, new Date(env.now())), may: await mayWrite(tx, w.change.projectId, w.userId) }))
  const { doc, may } = await read()
  const out: TextRow[] = []
  const headings = doc ? headingTexts(doc.markdown) : []
  const edits: Array<{ way: Way; edit: HeadingEdit }> = []
  for (const text of texts) {
    const way = wayOf(text, w.back)
    const has = (words: string) => (text.heading === null ? doc?.title === words : headings.includes(words))
    if (!doc) out.push(stays(text, w.back, 'gone'))
    else if (!has(way.from.words)) out.push(has(way.to.words) ? written(text, w.back, text.parts) : stays(text, w.back, 'changed_meanwhile'))
    else if (doc.approved) out.push(stays(text, w.back, 'approved'))
    else if (!may.edit) out.push(stays(text, w.back, 'no_right'))
    else if (text.heading === null) {
      try {
        await inOrg('title', (tx) => updateProjectDoc(tx, env.specs, { userId: w.userId, source: 'person' }, documentId, { title: way.to.words }))
        out.push(written(text, w.back))
      } catch (err) {
        if (!(err instanceof ApiError) || err.code === 'unavailable') throw err
        out.push(stays(text, w.back, 'in_the_way'))
      }
    } else edits.push({ way, edit: { id: text.id, now: way.from.words, right: way.to.words, saved: w.back ? text.parts : null } })
  }
  if (edits.length > 0) {
    const made = await changeDocument(env, w, documentId, edits.map((e) => e.edit), writeHeadings)
    for (const { way: { text } } of edits) {
      if (made?.done.has(text.id)) out.push(written(text, w.back, made.done.get(text.id)))
      else out.push(stays(text, w.back, made === null ? 'approved' : 'in_the_way'))
    }
  }
  await keep(env, w, out)
}

// ---- test cases ----

async function writeTest(env: WordChangesEnv, w: Writing, text: TextRow): Promise<TextRow> {
  const way = wayOf(text, w.back)
  if (text.caseId === null) return stays(text, w.back, 'gone')
  try {
    return await env.db.withOrg(
      w.orgId,
      async (tx) => {
        const row = await readCase(tx, text.caseId!, { forUpdate: true })
        if (!row) return stays(text, w.back, 'gone')
        const now = caseWords(row)
        if (now === way.to.words) return written(text, w.back)
        if (now !== way.from.words) return stays(text, w.back, 'changed_meanwhile')
        if (!env.testsOn({ orgId: w.orgId, userId: w.userId }) || !(await mayOnTests(tx, w.userId, w.change.projectId, 'tests.write'))) return stays(text, w.back, 'no_right')
        await updateTestCase(tx, env.tests, { userId: w.userId, source: 'person' }, row.id, { version: row.version, ...(JSON.parse(way.to.words) as CaseWords) })
        return written(text, w.back)
      },
      { userId: w.userId, name: 'specs.word_changes.test_case' },
    )
  } catch (err) {
    if (!(err instanceof ApiError) || err.code === 'unavailable') throw err
    return stays(text, w.back, 'in_the_way')
  }
}

export function registerPut(registry: JobRegistry, envOf: () => WordChangesEnv): void {
  if (registry.has(WORD_CHANGES_PUT_JOB)) return
  registry.register(WORD_CHANGES_PUT_JOB, {
    samplePayload: { changeId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 8,
    async handler(payload, ctx) {
      if (ctx.orgId && typeof payload.changeId === 'string') await putChange(envOf(), ctx.orgId, payload.changeId)
    },
  })
}
