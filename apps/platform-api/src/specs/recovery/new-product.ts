/**
 * WHL-7: what people wrote for a product that has no code yet, beside Knowledge: its description, its first pages, and what
 * somebody answered in Get started (docs/specs/recovery-runs.md, "A product without code").
 *
 * - A page counts once somebody wrote in it: the hints that a new page begins with say nothing about the product.
 * - A chat belongs to one person, so only the chats of the one who started the run are read. The tree says that their answers were
 *   read, and names no chat.
 * - Who reads the tree reads the project's pages and its description, so nothing in it is closed to them.
 */
import type { OrgTx } from '@nexgile/db'
import type { RecoveryTreeRead } from '@nexgile/platform-client'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { hasOwnText, withoutFrontMatter } from '@nexgile/spec-model/starter-text'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { PRODUCT_STARTER_LINES } from '../where-to-begin.ts'
import type { DocumentToRead } from './read-parts.ts'

/** Until helpers can write pages without code (WHL-3, #2246) nobody starts such a run: its tree could not be approved. The tests switch it on; it goes with the last part of WHL-7. */
export const newProducts = { isOn: false }

/** Names for the agent: the page has its own words for them. */
const DESCRIPTION = 'Description of the project'
const ANSWERS = 'Answers in Get started'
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
  /** Of answers: when each text was said, in the order of the text. */
  said?: ReadonlyArray<{ text: string; at: Date }>
}

const dayOf = (at: Date): string => at.toISOString().slice(0, 10)

/** What there is, in the order in which it is read. `only`: of these sources; one that is gone meanwhile is not there. */
export async function writtenForProduct(tx: OrgTx, who: { userId: string; projectId: string }, only?: ReadonlyArray<Pick<DocumentToRead, 'kind'>>): Promise<Written[]> {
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
    const said = await tx.named('specs.recovery.new_answers')<{ text: string; at: Date }>`
      select m.text, m.created_at as at from spec_agent_chat_messages m join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
      where m.org_id = ${tx.orgId} and c.project_id = ${who.projectId} and c.user_id = ${who.userId} and c.deleted_at is null and m.role = 'person' and btrim(m.text) <> ''
        and exists (select 1 from spec_agent_chat_messages s join spec_documents d on d.org_id = s.org_id and d.id = any(s.skill_ids)
          where s.org_id = c.org_id and s.chat_id = c.id and d.project_id = ${who.projectId} and d.skill_source = ${GET_STARTED})
      order by m.created_at desc, m.id desc limit ${MESSAGES}`
    const inOrder = said.map((s) => ({ ...s, text: redactSecretsInText(s.text.trim()) })).reverse()
    if (inOrder.length > 0) out.push({ source: { kind: 'answers', id: who.projectId, title: ANSWERS }, key: 'answers', text: inOrder.map((s) => s.text).join('\n\n'), date: dayOf(said[0]!.at), said: inOrder })
  }
  // (what a page is for in a chat is no word of its text)
  return out.map((w) => (w.said ? w : { ...w, text: redactSecretsInText(w.source.kind === 'page' ? withoutFrontMatter(w.text).trim() : w.text) }))
}

export const documentsOf = (written: readonly Written[]): DocumentToRead[] => written.map((w) => ({ ...w.source, chars: w.text.length }))

/** What the tree says of them. */
export const writtenRead = (written: readonly Written[]): RecoveryTreeRead[] =>
  written.map(({ source, date }) => ({ kind: source.kind as 'page' | 'description' | 'answers', id: source.kind === 'page' ? source.id : null, name: source.title, files: 1, read: 1, why: null, ...(date ? { date } : {}) }))
