/**
 * `read_knowledge_file` (SAG-02 step 7): the text of a knowledge file the person may read (`knowledge.read`, as in the
 * web app), as SAG-02 converted and indexed it (knowledge/text.ts), in pages of at most 50,000 characters with a
 * `next` cursor; `section` keeps only what is under one heading. A file the person cannot read is not found, as one
 * that does not exist. While the kill switch `specs.knowledge` is off, nothing is found. KB-2: the answer gives the
 * file's folder path (`folderPath`), and the first page's text says which folder it is in. KB-4: a note written in the
 * editor (KB-3) gives its document's id (`documentId`), so an agent reads its text as it is now with read_spec_document
 * and suggests in it (the built-in skill Decision log appends to its log this way); null for an uploaded file. DRD-1: a
 * file whose reading left something out says so (`readingNotes`), on its first page's text too. SRC-1: a file with a
 * source answers the source's name, the original's address and state (`sourceName`, `sourceUrl`, `sourceState`), on its
 * first page's text too. REG-2: a file that another one replaces says which one counts (`replacedBy`), on its first
 * page's text too. TRC-3: a withdrawn file says since when and why it does not count (`withdrawn`), on its first page's
 * text too. TRC-8: `section` also takes the id of a section, as read_knowledge_outline and search_knowledge give it. What an answer
 * of a chat or an agent job reads is noted part by part, so that the chapters it did not read can be named (outline/reads.ts). SOU-1: what
 * an answer of a long recovery run reads is also noted for the run, which reads long files by their sections only (mcp/run-reads.ts).
 * #2547: days and amounts on the page that can be read in two ways, and that nothing in the file settles, are named in its text.
 * JSY-4: a list of tickets that ServiceNow or Rally exported says which column holds what (`ticketExport`), on its first page's text too.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { knowledgeOriginLine, knowledgeStateLine, knowledgeTrustLabel } from '@nexgile/spec-model'
import { replacementsOf } from '../../knowledge/copies/store.ts'
import { fileFolderPaths } from '../../knowledge/folders.ts'
import { ownerOfFile } from '../../knowledge/owners/store.ts'
import { originFields } from '../../knowledge/origins.ts'
import { noteRead } from '../../knowledge/outline/reads.ts'
import { sectionOf } from '../../knowledge/outline/sections.ts'
import { knowledgeFileText, type KnowledgeFileText } from '../../knowledge/text.ts'
import { twoWaysOfFile } from '../../specs/source-two-ways.ts'
import { twoWaysOn } from '../../specs/two-ways.ts'
import { ticketExportLine, ticketExportOf } from '../../trackers/exports.ts'
import { McpToolFailure } from '../errors.ts'
import { noteForRun, refusePastRunReads, refuseWholeFile } from '../run-reads.ts'
import { mayReadKnowledgeFile } from '../work-project.ts'
import type { McpOrganisation } from '../store.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { knowledgeOutlineOn, SECTION_FROM_BEFORE } from './knowledge-outline.ts'
import { pageOf } from './read-spec-document.ts'
import { findOne, inOrg, organisationsOf, requireScope } from './lookup.ts'

/** One line of text. */
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Notes the parts that end on the page, for the answer or the job that reads. An answer that ended meanwhile notes nothing. */
async function noteWhatWasRead(deps: McpToolDeps, ctx: McpToolContext, org: McpOrganisation, file: KnowledgeFileText, from: number, to: number): Promise<void> {
  const at = ctx.agentTurn ?? ctx.agentJob
  if (!at || at.orgId !== org.id) return
  const parts = file.parts.filter((p) => p.end > from && p.end <= to).map((p) => p.part)
  if (parts.length === 0) return
  await noteForRun(deps, ctx, org, { fileId: file.fileId, reading: file.reading!, parts }, to - from)
  if (!knowledgeOutlineOn(deps, ctx, org.id)) return
  const reader = 'messageId' in at ? { messageId: at.messageId } : { jobId: at.jobId }
  await inOrg(deps, ctx, org, 'read_knowledge_file.note', (tx) => noteRead(tx, reader, file.fileId, file.reading!, parts))
}

export const readKnowledgeFileTool = defineSpecsTool('read_knowledge_file', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => deps.app.flags.isEnabled('specs.knowledge', { orgId: o.id, userId: ctx.principal.userId }))
  const what = `The knowledge file ${input.fileId}`
  const section = input.section === undefined ? undefined : (sectionOf(input.section) ?? input.section)
  const found = await findOne(deps, ctx, orgs, 'read_knowledge_file', what, async (tx) => {
    if (!(await mayReadKnowledgeFile(tx, ctx, input.fileId))) return null
    const file = await knowledgeFileText(tx, input.fileId, section)
    if (!file) return null
    if (typeof section === 'object' && section.reading !== file.reading) throw new McpToolFailure('invalid_input', SECTION_FROM_BEFORE)
    await refusePastRunReads(tx, ctx)
    if (section === undefined && knowledgeOutlineOn(deps, ctx, tx.orgId)) await refuseWholeFile(tx, ctx, { fileId: file.fileId, name: file.name, chars: file.markdown.length })
    const where = await tx.named('mcp.read_knowledge_file.project')<{ projectId: string | null; documentId: string | null }>`
      select f.project_id as "projectId", d.id as "documentId"
      from knowledge_files f left join spec_documents d on d.id = f.document_id and d.org_id = f.org_id and d.deleted_at is null
      where f.id = ${input.fileId} and f.org_id = ${tx.orgId}`
    return { ...file, projectId: where[0]?.projectId ?? undefined, folderPath: (await fileFolderPaths(tx, [file.fileId])).get(file.fileId) ?? [], documentId: where[0]?.documentId ?? null, replacedBy: (await replacementsOf(tx, [input.fileId])).get(input.fileId), owner: await ownerOfFile(tx, input.fileId) }
  })
  const file = found.hit
  const page = pageOf(file.markdown, Number(input.cursor ?? 0), SPECS_MCP_LIMITS.knowledgePageChars)
  const end = page.offset + page.markdown.length
  const next = page.truncated ? String(end) : null
  await noteWhatWasRead(deps, ctx, found.org, file, page.offset, end)
  const ticketExport = section === undefined && page.offset === 0 ? ticketExportOf(file.markdown) : null
  const result = { fileId: file.fileId, name: file.name, folderPath: file.folderPath, documentId: file.documentId, version: file.version, status: file.status, text: page.markdown, total: page.total, next, ...(file.readingNotes.length > 0 ? { readingNotes: file.readingNotes } : {}), ...(file.replacedBy ? { replacedBy: file.replacedBy } : {}), ...(file.state ? { documentState: file.state } : {}), ...(file.trust ? { trust: file.trust } : {}), ...originFields(file.origin), ...(ticketExport ? { ticketExport } : {}) }
  let text = page.markdown
  if (!text) {
    text = input.section
      ? typeof section === 'object'
        ? `${file.name} has no section ${input.section}: read_knowledge_outline lists its sections.`
        : `No text of ${file.name} is under a heading "${input.section}".`
      : file.status === 'ready'
        ? `${file.name} has no text.`
        : `${file.name} has no text to read yet (it is ${file.status}).`
  } else if (next) {
    const map = section === undefined && page.offset === 0 && knowledgeOutlineOn(deps, ctx, found.org.id) ? ' read_knowledge_outline lists its chapters.' : ''
    text = `${text}\n\n_(${page.total - end} more characters: call again with cursor ${next}.${map})_`
  }
  // #2547: which days and amounts of this page can be two, before an agent writes one of them down as if the file said it
  const twoWays = page.markdown && twoWaysOn(deps.app.flags, found.org.id, ctx.principal.userId) ? await inOrg(deps, ctx, found.org, 'read_knowledge_file.two_ways', (tx) => twoWaysOfFile(tx, ctx.principal.userId, file, page.markdown)) : null
  if (twoWays) text = `${twoWays}\n\n${text}`
  if (ticketExport) text = `${ticketExportLine(ticketExport)}\n\n${text}`
  // SRC-1: where its original is, on its first page
  const origin = knowledgeOriginLine(file.origin)
  if (page.offset === 0 && origin) text = `${origin}\n\n${text}`
  // DRD-1: what could not be read in it, on its first page
  if (page.offset === 0 && file.readingNotes.length > 0) text = `_Found while this file was read: ${flat(file.readingNotes.join(' '))}_\n\n${text}`
  // TRC-5: who keeps the file, on its first page: whoever may read the file sees its owner, and so does the agent that reads for them
  if (page.offset === 0 && file.owner?.name) text = `_${flat(file.name)} is kept by ${flat(file.owner.name)}, who can say what it means._\n\n${text}`
  // KB-2: where the file is kept, on its first page
  if (page.offset === 0 && file.folderPath.length > 0) text = `_${flat(file.name)} is in the folder ${flat(file.folderPath.join(' / '))}._\n\n${text}`
  // REG-3: it is a draft or replaced, on its first page
  const state = file.replacedBy ? null : knowledgeStateLine(file.state)
  if (page.offset === 0 && state) text = `${state}\n\n${text}`
  // REG-2: another file counts instead, on its first page
  if (page.offset === 0 && file.replacedBy) text = `_This is an older copy: a person said that ${flat(file.replacedBy.name)} (file ${file.replacedBy.id}) counts instead._\n\n${text}`
  // KB-4: a note written in the editor is a document: what reads it as it is now and what changes it
  if (page.offset === 0 && file.documentId) text = `_This note is the document ${file.documentId}: read_spec_document reads its text as it is now, and suggest_spec_change and comment_on_document change it._\n\n${text}`
  // SRC-16: on each page, before anything the file says
  if (page.markdown && file.trust) text = `${knowledgeTrustLabel(file.trust)}\n\n${text}`
  return { result, text }
}, { files: (result) => [result.fileId] })
