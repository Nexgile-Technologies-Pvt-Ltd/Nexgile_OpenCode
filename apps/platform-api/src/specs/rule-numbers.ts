/**
 * DPH-1: the requirements in full depth of a feature get their numbers by themselves, behind `specs.full_depth`. Somebody
 * writes a heading, a story and the criteria, or pastes them, and a moment later the heading has its number.
 *
 * - After each new revision of a feature (`onDocumentMaterialized('features.numbers')`, before its rules are read again)
 *   `numbersToGive` says which requirements need one, and which criteria have the same one twice. Mostly none do, and
 *   nothing is written.
 * - The numbers come from the project's counters (`allocateRuleIds`), one change of the document at a time: two
 *   people who write at once, in two windows or on two servers, never get the same one, and one that was given is never
 *   given again.
 * - What is written is worked out again on the live text, as it is in that moment, and only the numbers change. It counts
 *   as the change of the person who wrote last; their own undo takes back what they typed, never a number alone.
 * - An approved document is left as it is, and so is everything that stands on a page for longer than a day.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { setListNumbers } from '@nexgile/spec-editor/list-numbers'
import { suggestionPartKind } from '@nexgile/spec-editor'
import { hasNumbersToGive, NEW_FOR_MS, numbersToGive, type KnownRule, type NewNumbers, type NumbersKnown } from '@nexgile/spec-model/feature-numbers'
import { changedRuleId, ruleIdsOf, ruleIdText } from '@nexgile/spec-model/feature-rule-ids'
import { requirementBlocksOf, ruleLead } from '@nexgile/spec-model/feature-rules'
import { splitCriterionId } from '@nexgile/spec-model/requirement-form'
import { criterionIdFor, parseStableCriterionId } from '@nexgile/spec-model/requirement-ids'
import type { Transaction } from '@tiptap/pm/state'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { applyServerChange, onDocumentMaterialized } from './collab/index.ts'
import { offDocumentMaterialized } from './collab/materialize.ts'
import { ruleRows, syncFeatureRules } from './feature-rules.ts'
import { allocateRuleIds, textBlocks, type TextBlocks } from './rule-ids.ts'

export const RULE_NUMBERS_HANDLER = 'features.numbers'

export interface RuleNumbersEnv {
  db: Db
  logger: Logger
  now: () => number
  /** `specs.full_depth` for the organisation. */
  enabled: (orgId: string) => boolean
  /** Tests give their own. */
  applyServerChange?: typeof applyServerChange
}

interface Seen {
  projectId: string
  title: string
  markdown: string
  known: NumbersKnown
  /** Who typed last, for the history of the page. */
  writer: string | null
}

/** The page and what the platform knows of its rules; null where no number is given. */
async function seen(tx: OrgTx, documentId: string, now: number): Promise<Seen | null> {
  const [doc] = await tx.named('specs.rule_numbers.document')<{ projectId: string; title: string; markdown: string; isRead: boolean }>`
    select project_id as "projectId", title, markdown, rules_revision is not null as "isRead" from spec_documents
    where org_id = ${tx.orgId} and id = ${documentId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null and lock <> 'approved'`
  if (!doc) return null
  const blocks = requirementBlocksOf(doc.markdown)
  if (blocks.length === 0) return null
  // a page that nobody read yet: its rules are as old as the page
  if (!doc.isRead) await syncFeatureRules(tx, documentId, new Date(now))
  const since = new Map((await tx.named('specs.rule_numbers.since')<{ id: string; at: Date }>`select id, created_at as at from feature_rules where org_id = ${tx.orgId} and document_id = ${documentId}`).map((r) => [r.id, r.at.getTime()]))
  const rules = (await ruleRows(tx, documentId)).map((r): KnownRule => ({ ref: r.ref, text: r.text, kind: r.kind ?? 'rule', since: since.get(r.id) ?? now, isGone: r.goneAt !== null }))
  // a number that has been here for long is this page's, whoever else has it
  const old = new Set(rules.flatMap((r) => (r.since < now - NEW_FOR_MS ? [r.ref] : [])))
  const news = [...new Set(blocks.flatMap((b) => (b.ref && !old.has(b.ref) ? [b.ref] : [])))]
  const elsewhere =
    news.length === 0
      ? []
      : await tx.named('specs.rule_numbers.elsewhere')<{ ref: string; at: Date }>`
          select r.ref, min(r.created_at) as at from feature_rules r join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
          where r.org_id = ${tx.orgId} and r.project_id = ${doc.projectId} and r.document_id <> ${documentId} and r.gone_at is null
            and r.ref in (select jsonb_array_elements_text((${{ v: news }}::jsonb) -> 'v')) group by r.ref`
  const [last] = await tx.named('specs.rule_numbers.writer')<{ id: string | null }>`
    select actor_user_id as id from spec_document_updates where org_id = ${tx.orgId} and document_id = ${documentId} order by id desc limit 1`
  return { projectId: doc.projectId, title: doc.title, markdown: doc.markdown, known: { rules, elsewhere: new Map(elsewhere.map((r) => [r.ref, r.at.getTime()])), now }, writer: last?.id ?? null }
}

/** Nothing is to be written: the change is called off before it begins. */
class NothingToGive extends Error {}

/** Gives the requirements of a feature the numbers that they need; how many places changed. */
export async function giveRuleNumbers(env: RuleNumbersEnv, orgId: string, documentId: string): Promise<number> {
  const first = await env.db.withOrg(orgId, (tx) => seen(tx, documentId, env.now()), { name: 'specs.rule_numbers.look' })
  if (!first || !hasNumbersToGive(numbersToGive(first.markdown, first.known))) return 0
  let known = first.known
  let ids: string[] = []
  let given = 0
  try {
    await (env.applyServerChange ?? applyServerChange)(
      orgId,
      documentId,
      { kind: 'system', ref: 'rule_numbers', ...(first.writer ? { actorUserId: first.writer } : {}) },
      ({ doc, adapter, kind }) => {
        const blocks = textBlocks(doc, adapter, kind)
        const numbers = numbersToGive(blocks.markdown, known)
        if (hasNumbersToGive(numbers)) adapter.edit(doc, kind, (tr) => (given = writeNumbers(tr, blocks, numbers, ids)), 'rule-numbers')
      },
      {
        // one change of a document at a time: whoever comes second sees what the first one wrote. A transaction of its own,
        // because the counters' rows hold on to the document's row, which the change needs
        before: () =>
          env.db.withOrg(
            orgId,
            async (tx) => {
              const now = await seen(tx, documentId, env.now())
              const numbers = now && numbersToGive(now.markdown, now.known)
              if (!now || !numbers || !hasNumbersToGive(numbers)) throw new NothingToGive()
              known = now.known
              ids = await allocateRuleIds(tx, { projectId: now.projectId, documentId, title: now.title }, ruleIdsOf(now.markdown), numbers.requirements.filter((r) => r.id === null).length)
            },
            { name: 'specs.rule_numbers.allocate' },
          ),
      },
    )
  } catch (err) {
    if (err instanceof NothingToGive) return 0
    throw err
  }
  return given
}

/** Writes the numbers into the live text, from its end to its beginning so that no place moves before it is used. `ids`: those that the platform gave. */
export function writeNumbers(tr: Transaction, blocks: Pick<TextBlocks, 'of' | 'markdown'>, numbers: NewNumbers, ids: readonly string[]): number {
  const free = [...ids]
  const edits: Array<{ from: number; to: number; text: string }> = []
  let given = 0
  // attributes first: they move nothing
  const lists = new Map<number, Map<number, number>>()
  for (const [line, number] of numbers.criteria) {
    const at = blocks.of(line)
    if (!at || at.waiting || at.leaving) continue
    const $at = tr.doc.resolve(at.pos)
    const written = splitCriterionId($at.parent.textContent)
    const own = written.id ? parseStableCriterionId(written.id) : null
    if (own) {
      const place = textAt(tr, at.pos, written.id!)
      if (!place) continue
      edits.push({ ...place, text: criterionIdFor(own.requirementId, number) })
    } else if ($at.depth >= 2 && $at.node(-1).type.name === 'listItem' && $at.node(-2).type.name === 'orderedList') {
      const list = $at.before(-2)
      lists.set(list, (lists.get(list) ?? new Map()).set($at.index(-2), number))
    } else continue
    given++
  }
  for (const [pos, items] of lists) setListNumbers(tr, pos, items)
  const end = tr.doc.content.size
  for (const { line, end: last, was, id } of numbers.requirements) {
    const at = blocks.of(line)
    if (!at || at.waiting || at.leaving) continue
    const next = id ?? free.shift()
    if (next === undefined) break
    given++
    if (was === null) {
      edits.push({ from: at.pos, to: at.pos + ruleLead(tr.doc.resolve(at.pos).parent.textContent, 'requirement').length, text: ruleIdText(next) })
      continue
    }
    // the copy of a requirement with everything in it that has the number of the first one
    const changed = new Map([[was, next]])
    const after = blockAfter(blocks, last)
    tr.doc.nodesBetween(at.pos, after === null ? end : after - 1, (node, pos) => {
      if (!node.isText || pos < at.pos || node.marks.some((m) => suggestionPartKind(m) !== null)) return
      for (const m of node.text!.matchAll(ID)) {
        const text = changedRuleId(m[0], changed)
        if (text !== m[0]) edits.push({ from: pos + m.index, to: pos + m.index + m[0].length, text })
      }
    })
  }
  for (const { from, to, text } of edits.sort((a, b) => b.from - a.from)) tr.insertText(text, from, to)
  return given
}

/** An id in a text, and not a part of a longer name, a path or an address (`replaceRuleIds` reads them so). */
const ID = /(?<![\w./#-])(?:REQ-[A-Z][A-Z0-9-]*-\d{1,6}|AC-[A-Z][A-Z0-9-]*-\d{1,6}\.\d{1,4})(?![\w/-]|\.\w)/gi

/** Where `text` stands in the block that begins at `pos`, when it is written in one piece. */
function textAt(tr: Transaction, pos: number, text: string): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null
  tr.doc.resolve(pos).parent.forEach((node, offset) => {
    const i = found || !node.isText ? -1 : node.text!.toUpperCase().indexOf(text)
    if (i >= 0) found = { from: pos + offset + i, to: pos + offset + i + text.length }
  })
  return found
}

/** The start of the first block at or after a line; null at the end of the page. */
function blockAfter(blocks: Pick<TextBlocks, 'of' | 'markdown'>, line: number): number | null {
  const count = blocks.markdown.split('\n').length
  for (let i = line; i < count; i++) {
    const at = blocks.of(i)
    if (at) return at.pos
  }
  return null
}

/** Gives numbers after each new revision of a feature (main.ts, where the co-editing rooms run, before `startFeatureRules`). */
export function startRuleNumbers(env: RuleNumbersEnv): () => void {
  onDocumentMaterialized(RULE_NUMBERS_HANDLER, async (e) => {
    if (e.kind !== 'feature' || e.specId !== null || !env.enabled(e.orgId)) return
    try {
      const given = await giveRuleNumbers(env, e.orgId, e.documentId)
      if (given > 0) env.logger.info('Requirements of a feature got their numbers', { event: 'specs.rule_numbers.given', document_id: e.documentId, given })
    } catch (err) {
      // approved, deleted, full or not reachable in between: the next change of the page looks again
      if (!(err instanceof ApiError)) throw err
      env.logger.info('Requirements of a feature did not get their numbers', { event: 'specs.rule_numbers.refused', document_id: e.documentId, code: err.code })
    }
  })
  return () => offDocumentMaterialized(RULE_NUMBERS_HANDLER)
}
