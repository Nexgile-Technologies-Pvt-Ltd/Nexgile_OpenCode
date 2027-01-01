/**
 * What a person said about the tree of a product without code (WHL-7): the answers to its questions, and what they told the agent about it.
 *
 * - A feature that an answer asks for is no idea of the agent any more: the answer is what asks for it (`decideTree`). Which features an answer asks
 *   for, the agent says when it makes the tree (`wants` of an option); of one in own words, the agent that changes the tree for it does.
 * - A page that rests on an answer names it as a source, like what somebody said in Get started (`written: answers`), and the second agent reads it
 *   beside the documents.
 */
import type { OrgTx } from '@nexgile/db'
import { RECOVERY_TREE_LIMITS } from '@nexgile/platform-client'
import { decideTree, treeDecision, type ProductFeature, type ProductSource, type ProductTreeContext, type TreeDecision } from '@nexgile/spec-model/product-tree'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { TreeQuestionRow } from './tree-store.ts'

const L = RECOVERY_TREE_LIMITS
/** Runs of a project whose answers count, the newest of them. */
const RUNS = 10
/** What people told the agent about a tree, the newest of it. */
const TOLD = 100

type Answered = Pick<TreeQuestionRow, 'text' | 'options' | 'answer'>

/** What a question was answered with, in words; null: nobody answered it. */
export const answerOf = ({ options, answer }: Pick<Answered, 'options' | 'answer'>): string | null => (answer === null ? null : answer.option === null ? answer.text : (options[answer.option]?.label ?? answer.text)) || null

/** What the answer to a question decides about the features; null: nobody answered it. */
export function decisionOf(q: Answered): TreeDecision | null {
  const words = answerOf(q)
  return words === null ? null : treeDecision(q.text, words, q.answer!.option === null ? null : (q.options[q.answer!.option]?.wants ?? []))
}

/** What a person told the agent about the tree, as what asks for the features that it adds for it. */
export const toldAgent = (words: string): ProductSource => ({ kind: 'decision', fileId: null, title: [...words.replace(/\s+/g, ' ').trim()].slice(0, 300).join('').trim(), at: null })

/**
 * The approved features as the pages to come are written from them. An answer may be given, or be another one, after the approval: it changes nothing
 * of the tree then, and what it asks for is still no idea of the agent.
 */
export function rowsAsDecided(rows: readonly ProductFeature[], questions: readonly TreeQuestionRow[]): ProductFeature[] {
  const ctx: ProductTreeContext = { by: 'person', newId: () => Bun.randomUUIDv7(), limits: { ...L } }
  return questions.reduce<ProductFeature[]>((now, q) => {
    const decision = decisionOf(q)
    return decision ? decideTree(now, decision, ctx) : now
  }, rows.map((f) => ({ ...f, approvedAt: null })))
}

export interface TreeAnswer {
  /** The question with its answer in one line: an answer alone is often one word, which is no quote. */
  text: string
  at: Date
  by: string
}

/** The answers as a page names them and a prompt lists them. */
export const answerLine = (question: string, answer: string): string => `${question} → ${answer}`.replace(/\s+/g, ' ').trim()

/**
 * What people said about the trees of a project, the oldest first: their answers to its questions (of a question that several trees asked, the newest
 * one), and what they told the agent where a feature rests on it.
 */
export async function treeAnswers(tx: OrgTx, projectId: string): Promise<TreeAnswer[]> {
  const runs = await tx.named('specs.recovery.tree_answers')<{ questions: TreeQuestionRow[] }>`
    select tree -> 'questions' as questions from recovery_runs
    where org_id = ${tx.orgId} and project_id = ${projectId} and is_new and jsonb_typeof(tree -> 'questions') = 'array' order by created_at desc, id desc limit ${RUNS}`
  const byQuestion = new Map<string, TreeAnswer>()
  for (const q of runs.flatMap((r) => r.questions)) {
    const words = answerOf(q)
    if (words !== null && !byQuestion.has(q.text)) byQuestion.set(q.text, { text: redactSecretsInText(answerLine(q.text, words)), at: new Date(q.answer!.at), by: q.answer!.userId })
  }
  const told = await tx.named('specs.recovery.tree_told')<{ ask: string; at: Date; by: string | null; titles: string[] }>`
    select c.ask, c.created_at as at, c.user_id as by, d.titles
    from recovery_runs r
      cross join lateral (
        select array_agg(distinct s ->> 'title') as titles from recovery_features f cross join lateral jsonb_array_elements(f.sources) s
        where f.org_id = r.org_id and f.run_id = r.id and s ->> 'kind' = 'decision' and s ->> 'at' is null
      ) d
      join recovery_tree_changes c on c.org_id = r.org_id and c.run_id = r.id
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.is_new and d.titles is not null and c.ask is not null and c.state = 'made'
    order by c.created_at desc, c.id desc limit ${TOLD}`
  for (const { ask, at, by, titles } of told) {
    const { title } = toldAgent(ask)
    if (by !== null && titles.includes(title) && !byQuestion.has(title)) byQuestion.set(title, { text: redactSecretsInText(title), at, by })
  }
  return [...byQuestion.values()].sort((a, b) => a.at.getTime() - b.at.getTime())
}
