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
 * text too.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { knowledgeOriginLine, knowledgeStateLine } from '@nexgile/spec-model'
import { mayOnKnowledgeFile } from '../../knowledge/authz.ts'
import { replacementsOf } from '../../knowledge/copies/store.ts'
import { folderPathOf } from '../../knowledge/folders.ts'
import { originFields } from '../../knowledge/origins.ts'
import { knowledgeFileText } from '../../knowledge/text.ts'
import { defineSpecsTool } from './define.ts'
import { pageOf } from './read-spec-document.ts'
import { findOne, organisationsOf, requireScope } from './lookup.ts'

/** One line of text. */
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

export const readKnowledgeFileTool = defineSpecsTool('read_knowledge_file', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => deps.app.flags.isEnabled('specs.knowledge', { orgId: o.id, userId: ctx.principal.userId }))
  const what = `The knowledge file ${input.fileId}`
  const found = await findOne(deps, ctx, orgs, 'read_knowledge_file', what, async (tx) => {
    if (!(await mayOnKnowledgeFile(tx, ctx.principal.userId, input.fileId, 'knowledge.read'))) return null
    const file = await knowledgeFileText(tx, input.fileId, input.section)
    if (!file) return null
    const where = await tx.named('mcp.read_knowledge_file.project')<{ projectId: string | null; folderId: string | null; documentId: string | null }>`
      select f.project_id as "projectId", f.folder_id as "folderId", d.id as "documentId"
      from knowledge_files f left join spec_documents d on d.id = f.document_id and d.org_id = f.org_id and d.deleted_at is null
      where f.id = ${input.fileId} and f.org_id = ${tx.orgId}`
    return { ...file, projectId: where[0]?.projectId ?? undefined, folderPath: await folderPathOf(tx, where[0]?.folderId ?? null), documentId: where[0]?.documentId ?? null, replacedBy: (await replacementsOf(tx, [input.fileId])).get(input.fileId) }
  })
  const file = found.hit
  const page = pageOf(file.markdown, Number(input.cursor ?? 0), SPECS_MCP_LIMITS.knowledgePageChars)
  const end = page.offset + page.markdown.length
  const next = page.truncated ? String(end) : null
  const result = { fileId: file.fileId, name: file.name, folderPath: file.folderPath, documentId: file.documentId, version: file.version, status: file.status, text: page.markdown, total: page.total, next, ...(file.readingNotes.length > 0 ? { readingNotes: file.readingNotes } : {}), ...(file.replacedBy ? { replacedBy: file.replacedBy } : {}), ...(file.state ? { documentState: file.state } : {}), ...originFields(file.origin) }
  let text = page.markdown
  if (!text) {
    text = input.section
      ? `No text of ${file.name} is under a heading "${input.section}".`
      : file.status === 'ready'
        ? `${file.name} has no text.`
        : `${file.name} has no text to read yet (it is ${file.status}).`
  } else if (next) {
    text = `${text}\n\n_(${page.total - end} more characters: call again with cursor ${next}.)_`
  }
  // SRC-1: where its original is, on its first page
  const origin = knowledgeOriginLine(file.origin)
  if (page.offset === 0 && origin) text = `${origin}\n\n${text}`
  // DRD-1: what could not be read in it, on its first page
  if (page.offset === 0 && file.readingNotes.length > 0) text = `_Found while this file was read: ${flat(file.readingNotes.join(' '))}_\n\n${text}`
  // KB-2: where the file is kept, on its first page
  if (page.offset === 0 && file.folderPath.length > 0) text = `_${flat(file.name)} is in the folder ${flat(file.folderPath.join(' / '))}._\n\n${text}`
  // REG-3: it is a draft or replaced, on its first page
  const state = file.replacedBy ? null : knowledgeStateLine(file.state)
  if (page.offset === 0 && state) text = `${state}\n\n${text}`
  // REG-2: another file counts instead, on its first page
  if (page.offset === 0 && file.replacedBy) text = `_This is an older copy: a person said that ${flat(file.replacedBy.name)} (file ${file.replacedBy.id}) counts instead._\n\n${text}`
  // KB-4: a note written in the editor is a document: what reads it as it is now and what changes it
  if (page.offset === 0 && file.documentId) text = `_This note is the document ${file.documentId}: read_spec_document reads its text as it is now, and suggest_spec_change and comment_on_document change it._\n\n${text}`
  return { result, text }
})
