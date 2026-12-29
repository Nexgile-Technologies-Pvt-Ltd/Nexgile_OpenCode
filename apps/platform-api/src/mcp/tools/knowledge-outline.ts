/**
 * `read_knowledge_outline` (TRC-8): the map of a knowledge file, so that an agent reads the chapters that matter instead of the
 * first page. Each heading with its level, its page and the length of what is under it; a long text without headings in
 * pieces of about 5,000 characters, each named by its first line, with the numbered headings that stand in it (`within`).
 * `section` of an entry is what `read_knowledge_file` reads and what `search_knowledge` names for more hits.
 *
 * - At most 300 entries an answer. Of a file with more, the deepest levels are left out and counted (`deeperLeftOut`): `section`
 *   shows what is under one entry. What does not fit even so comes in pages.
 * - `about`: one sentence that an agent wrote of a chapter of a long file (knowledge/outline/describe-kind.ts). The first time one
 *   of our own agents asks for the outline of such a file, the job that writes them is started; the answer does not wait for it.
 * - The same rights as `read_knowledge_file`. `feature_disabled`, and not listed, while `specs.knowledge_outline` is off.
 */
import { wholeText } from '@nexgile/db'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { chaptersOf, upperOutline, type OutlineEntry } from '@nexgile/spec-model'
import { chapterKey, chapterWords } from '../../knowledge/outline/chapters.ts'
import { startDescribingChapters } from '../../knowledge/outline/describe-kind.ts'
import { DESCRIBED_FROM_CHARS, fileOutline, numberedHeadingsIn, titlesOf, type NumberedHeadings } from '../../knowledge/outline/outline.ts'
import { sectionId, sectionOf } from '../../knowledge/outline/sections.ts'
import { KNOWLEDGE_OUTLINE_FLAG } from '../../knowledge/outline/switch.ts'
import { McpToolFailure } from '../errors.ts'
import { mayReadKnowledgeFile } from '../work-project.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { findOne, organisationsOf, requireScope } from './lookup.ts'

/** What the tool answers while `specs.knowledge_outline` is off. */
export const OUTLINE_OFF = 'The outline of knowledge files is turned off for now in this organisation: read the file with read_knowledge_file.'
/** What a section id from before the file was read anew answers. */
export const SECTION_FROM_BEFORE = 'The file was read anew since that section was named: call read_knowledge_outline again for its sections as they are now.'

export const knowledgeOutlineOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(KNOWLEDGE_OUTLINE_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
const cut = (s: string, max: number) => (s.length <= max ? s : `${wholeText(s.slice(0, max - 1))}…`)
const thousands = (n: number) => (n < 1000 ? `${n}` : `${Math.round(n / 1000)}k`)

export const knowledgeOutlineTool = defineSpecsTool('read_knowledge_outline', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const all = await organisationsOf(deps, ctx, input.organisation)
  const orgs = all.filter((o) => knowledgeOutlineOn(deps, ctx, o.id) && deps.app.flags.isEnabled('specs.knowledge', { orgId: o.id, userId: ctx.principal.userId }))
  if (all.length > 0 && !all.some((o) => knowledgeOutlineOn(deps, ctx, o.id))) throw new McpToolFailure('feature_disabled', OUTLINE_OFF, { flag: KNOWLEDGE_OUTLINE_FLAG })
  const section = input.section === undefined ? null : sectionOf(input.section)
  if (input.section !== undefined && !section) throw new McpToolFailure('invalid_input', 'section is the id of a section, as an earlier answer of read_knowledge_outline gave it.')
  const max = SPECS_MCP_LIMITS.outlineEntries
  const offset = Number(input.cursor ?? 0)
  const found = await findOne(deps, ctx, orgs, 'read_knowledge_outline', `The knowledge file ${input.fileId}`, async (tx) => {
    if (!(await mayReadKnowledgeFile(tx, ctx, input.fileId))) return null
    const [file] = await tx.named('mcp.knowledge_outline.file')<{ name: string; projectId: string | null; status: string; currentVersion: number }>`
      select name, project_id as "projectId", status, current_version as "currentVersion" from knowledge_files where id = ${input.fileId} and org_id = ${tx.orgId} and status <> 'deleted'`
    if (!file) return null
    const outline = await fileOutline(tx, input.fileId)
    const base = { name: file.name, projectId: file.projectId ?? undefined, status: file.status }
    if (!outline) return { ...base, version: file.currentVersion, chars: 0, isLong: false, isDescribed: false, entries: [], hasPieces: false, total: 0, deeper: 0 }
    if (section && section.reading !== outline.reading) throw new McpToolFailure('invalid_input', SECTION_FROM_BEFORE)
    const inside = section ? outline.entries.filter((e) => e.from >= section.from && e.to <= section.to && !(e.from === section.from && e.to === section.to)) : outline.entries
    // an answer that is one page of a level goes on with the same entries
    const { entries, leftOut } = upperOutline(inside, max)
    const shown = entries.slice(offset, offset + max)
    const words = await chapterWords(tx, input.fileId, outline.reading)
    const titles = await titlesOf(tx, input.fileId, shown)
    const numbered = await numberedHeadingsIn(tx, input.fileId, shown, titles, SPECS_MCP_LIMITS.outlineNumberedHeadings)
    return {
      ...base,
      version: outline.version,
      chars: section ? outline.parts.slice(section.from, section.to).reduce((sum, chars) => sum + chars, 0) : outline.chars,
      isLong: outline.chars > DESCRIBED_FROM_CHARS && chaptersOf(outline.entries).length > 1,
      isDescribed: words.size > 0,
      entries: shown.map((e, i) => entryOf(e, titles[i]!, numbered[i]!, outline.reading, words.get(chapterKey(e)))),
      hasPieces: shown.filter((e) => e.kind === 'piece').length > 1,
      total: entries.length,
      deeper: leftOut,
    }
  })
  const { hit, org } = found
  if (hit.isLong && !hit.isDescribed && (ctx.agentTurn || ctx.agentJob)) await startDescribingChapters(deps.app, { orgId: org.id, userId: ctx.principal.userId, fileId: input.fileId, log: ctx.log })
  const end = offset + hit.entries.length
  const next = end < hit.total ? String(end) : null
  const result = {
    fileId: input.fileId,
    name: hit.name,
    version: hit.version,
    chars: hit.chars,
    entries: hit.entries,
    ...(hit.deeper > 0 ? { deeperLeftOut: hit.deeper } : {}),
    next,
  }
  const least = hit.entries.reduce((least, e) => Math.min(least, e.level), 9)
  const lines = hit.entries.map((e) => {
    const facts = [`section ${e.section}`, ...(e.page === null ? [] : [`page ${e.page}`]), `${thousands(e.chars)} characters`]
    const within = e.within ? `; in it: ${[...e.within.map(flat), ...(e.withinLeftOut ? [`${e.withinLeftOut} more`] : [])].join(' · ')}` : ''
    return `${'  '.repeat(Math.min(e.level - least, 8))}- ${flat(e.title) || '(no words)'} (${facts.join(', ')}${within})${e.about ? `: ${flat(e.about)}` : ''}`
  })
  const notes = [
    ...(hit.hasPieces ? ['An entry that is no heading of the file is a piece of its text, named by its first line. Read what stands further down in it by the section of the piece, not by a heading. What you do not find here, look for with search_knowledge, one word at a time.'] : []),
    ...(hit.deeper > 0 ? [`${hit.deeper} headings of deeper levels are left out: call again with the section of an entry for what is under it.`] : []),
    ...(next ? [`${hit.total - end} more: call again with cursor ${next}.`] : []),
    ...(hit.entries.some((e) => e.about) ? ['What stands after a colon was written by an agent: use it to find a chapter, never as a source.'] : []),
  ]
  const empty = () => {
    if (hit.total > 0) return `No entry of ${flat(hit.name)} comes after cursor ${offset}: it has ${hit.total}.`
    if (section) return 'Nothing is divided further in this section: read it with read_knowledge_file.'
    return hit.status === 'ready' ? `${flat(hit.name)} has no text.` : `${flat(hit.name)} has no text to read yet (it is ${hit.status}).`
  }
  const text = hit.entries.length === 0 ? empty() : [`${flat(hit.name)}, ${thousands(hit.chars)} characters:`, lines.join('\n'), ...notes].join('\n\n')
  return { result, text }
}, { files: (result) => [result.fileId] })

function entryOf(e: OutlineEntry, title: string, numbered: NumberedHeadings, reading: string, about: string | undefined) {
  return {
    section: sectionId({ reading, from: e.from, to: e.to }),
    title: cut(title, SPECS_MCP_LIMITS.outlineTitleChars),
    level: e.depth,
    page: e.page,
    chars: e.chars,
    ...(numbered.shown.length > 0 ? { within: numbered.shown } : {}),
    ...(numbered.more > 0 ? { withinLeftOut: numbered.more } : {}),
    ...(about ? { about } : {}),
  }
}
