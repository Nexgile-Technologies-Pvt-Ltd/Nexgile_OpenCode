/**
 * WHL-7: what people wrote for a product that has no code yet, beside Knowledge: its description, its first pages, and what
 * somebody answered in Get started (docs/specs/recovery-runs.md, "A product without code").
 *
 * - A page counts once somebody wrote in it: the hints that a new page begins with say nothing about the product.
 * - A chat belongs to one person, so only the chats of the one who started the run are read. The tree says that their answers were
 *   read, and names no chat.
 * - EAS-2: an answer to a question of the agent stands under its question, and only the last one to each question counts. "I do not know",
 *   "Decide for me" and a question for somebody else are no answers, so nothing rests on them. Whoever names an answer as a source may name one
 *   of any chat of theirs in the project (`cards`): every guided way asks before it writes. So is what they wrote there themselves (WLK-1): "the caretaker
 *   gives out new PINs" changes four pages, and each of them says who asked for it. Not what an automation or a long run wrote in their name.
 * - Who reads the tree reads the project's pages and its description, so nothing in it is closed to them.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatAnswers, AgentChatQuestion, RecoveryTreeRead } from '@nexgile/platform-client'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { hasOwnText, withoutFrontMatter } from '@nexgile/spec-model/starter-text'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { PRODUCT_STARTER_LINES } from '../where-to-begin.ts'
import type { DocumentToRead } from './read-parts.ts'
import { treeAnswers } from './tree-decisions.ts'

/** Names for the agent: the page has its own words for them. */
const DESCRIPTION = 'Description of the project'
const ANSWERS = 'Answers in Get started'
const TREE_ANSWERS = 'Answers about the tree of features'
/** What a page calls the description, in the language of the project's documents; an answer is said by a person and has no name. */
export const DESCRIPTION_NAME: Readonly<Record<SpecLanguage, string>> = { en: DESCRIPTION, de: 'Beschreibung des Projekts', fr: 'Description du projet' }
const GET_STARTED = 'builtin/get-started'
const PAGES = 40
/** Messages of a person in Get started, the newest of them. */
const MESSAGES = 200

export interface Written {
  source: Pick<DocumentToRead, 'kind' | 'id' | 'title'>
  /** How an agent names it as a source of what it writes: `description`, `answers`, or `page:problem` (`written` of propose_document). */
  key: string
  text: string
  /** The day it is from. */
  date: string | null
  /** Of answers: when each text was said, in the order of the text, and to which question of the agent. */
  said?: ReadonlyArray<Said>
}

export interface Said {
  text: string
  at: Date
  question?: string
  /** Who said it; absent: the person who asks. */
  by?: string
}

const dayOf = (at: Date): string => at.toISOString().slice(0, 10)

interface SaidRow {
  id: string
  text: string
  at: Date
  answers: AgentChatAnswers | null
  questions: AgentChatQuestion[] | null
}

/** What a person said in these messages, the newest message first: a message as it is, and of a card each answer that holds, under its question. */
export function saidIn(rows: ReadonlyArray<Omit<SaidRow, 'id'>>): Said[] {
  const seen = new Set<string>()
  const out: Said[] = []
  for (const { text, at, answers, questions } of rows) {
    if (!answers || !questions) {
      out.push({ text: text.trim(), at })
      continue
    }
    const here: Said[] = []
    for (const q of questions) {
      const a = answers.answers.find((one) => one.questionId === q.id)
      const key = `${answers.messageId} ${q.id}`
      if (!a || seen.has(key)) continue
      seen.add(key)
      const words = a.as ? '' : a.optionId ? (q.kind === 'choice' ? (q.options.find((o) => o.id === a.optionId)?.label ?? '') : '') : (a.text ?? '')
      if (words.trim()) here.push({ text: words.trim(), at, question: q.text })
    }
    if (answers.note?.trim()) here.push({ text: answers.note.trim(), at })
    out.push(...here.reverse())
  }
  return out.reverse().map((s) => ({ ...s, text: redactSecretsInText(s.text) }))
}

/**
 * What there is, in the order in which it is read. `only`: of these sources; one that is gone meanwhile is not there. `tree`: also what anybody
 * answered to the questions of the tree, which a page may rest on, under the same key as those in Get started. The agent that makes a tree does not read them.
 */
export async function writtenForProduct(tx: OrgTx, who: { userId: string; projectId: string }, only?: ReadonlyArray<Pick<DocumentToRead, 'kind'>>, { cards = false, tree = false }: { cards?: boolean; tree?: boolean } = {}): Promise<Written[]> {
  const wants = (kind: DocumentToRead['kind']): boolean => only === undefined || only.some((s) => s.kind === kind)
  const out: Written[] = []
  if (wants('description')) {
    const [project] = await tx.named('specs.recovery.new_description')<{ description: string | null }>`select description from spec_projects where org_id = ${tx.orgId} and id = ${who.projectId}`
    if (project?.description?.trim()) out.push({ source: { kind: 'description', id: who.projectId, title: DESCRIPTION }, key: 'description', text: project.description, date: null })
  }
  if (wants('page')) {
    const pages = await tx.named('specs.recovery.new_pages')<{ id: string; name: string; title: string; markdown: string; at: Date }>`
      select d.id, d.name, left(d.title, 200) as title, d.markdown, d.updated_at as at from spec_documents d
      where d.org_id = ${tx.orgId} and d.project_id = ${who.projectId} and d.spec_id is null and d.deleted_at is null and (d.kind = 'product' or (d.kind = 'steering' and d.name = 'product'))
      order by d.kind = 'product', array_position(array['problem', 'users', 'measures', 'constraints'], d.name) nulls last, d.name, d.id limit ${PAGES}`
    for (const p of pages) if (hasOwnText(p.markdown, PRODUCT_STARTER_LINES)) out.push({ source: { kind: 'page', id: p.id, title: p.title || 'Page' }, key: `page:${p.name}`, text: p.markdown, date: dayOf(p.at) })
  }
  if (wants('answers')) {
    // a question that chose the skill and an answer that read it both name it, so that a chat that came to it later counts as well
    const rows = await tx.named('specs.recovery.new_answers')<SaidRow>`
      select m.id, m.text, m.created_at as at, m.answers, a.questions
      from spec_agent_chat_messages m join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
        left join spec_agent_chat_messages a on a.org_id = m.org_id and a.chat_id = m.chat_id and a.id = (m.answers ->> 'messageId')::uuid
      where m.org_id = ${tx.orgId} and c.project_id = ${who.projectId} and c.user_id = ${who.userId} and c.deleted_at is null and m.role = 'person' and btrim(m.text) <> ''
        and ((${cards} and (m.answers is not null or (c.automation_message_id is null and not exists (select 1 from recovery_jobs j where j.org_id = c.org_id and j.chat_id = c.id)))) or exists (select 1 from spec_agent_chat_messages s join spec_documents d on d.org_id = s.org_id and d.id = any(s.skill_ids)
          where s.org_id = c.org_id and s.chat_id = c.id and d.project_id = ${who.projectId} and d.skill_source = ${GET_STARTED}))
      order by m.created_at desc, m.id desc limit ${MESSAGES}`
    const said = saidIn(rows)
    if (said.length > 0) out.push({ source: { kind: 'answers', id: who.projectId, title: ANSWERS }, key: 'answers', text: said.map((s) => (s.question ? `${s.question}\n${s.text}` : s.text)).join('\n\n'), date: dayOf(said.at(-1)!.at), said })
    const decided = tree ? await treeAnswers(tx, who.projectId) : []
    if (decided.length > 0) out.push({ source: { kind: 'answers', id: who.projectId, title: TREE_ANSWERS }, key: 'answers', text: decided.map((s) => s.text).join('\n\n'), date: dayOf(decided.at(-1)!.at), said: decided })
  }
  // (what a page is for in a chat is no word of its text)
  return out.map((w) => (w.said ? w : { ...w, text: redactSecretsInText(w.source.kind === 'page' ? withoutFrontMatter(w.text).trim() : w.text) }))
}

export const documentsOf = (written: readonly Written[]): DocumentToRead[] => written.map((w) => ({ ...w.source, chars: w.text.length }))

/** What the tree says of them. */
export const writtenRead = (written: readonly Written[]): RecoveryTreeRead[] =>
  written.map(({ source, date }) => ({ kind: source.kind as 'page' | 'description' | 'answers', id: source.kind === 'page' ? source.id : null, name: source.title, files: 1, read: 1, why: null, ...(date ? { date } : {}) }))
