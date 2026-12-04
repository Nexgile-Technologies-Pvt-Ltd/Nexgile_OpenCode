/**
 * `read_knowledge_file` (SAG-02 step 7): the text of a knowledge file the person may read (`knowledge.read`, as in the
 * web app), as SAG-02 converted and indexed it (knowledge/text.ts), in pages of at most 50,000 characters with a
 * `next` cursor; `section` keeps only what is under one heading. A file the person cannot read is not found, as one
 * that does not exist. While the kill switch `specs.knowledge` is off, nothing is found.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { mayOnKnowledgeFile } from '../../knowledge/authz.ts'
import { knowledgeFileText } from '../../knowledge/text.ts'
import { defineSpecsTool } from './define.ts'
import { pageOf } from './read-spec-document.ts'
import { findOne, organisationsOf, requireScope } from './lookup.ts'

export const readKnowledgeFileTool = defineSpecsTool('read_knowledge_file', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => deps.app.flags.isEnabled('specs.knowledge', { orgId: o.id, userId: ctx.principal.userId }))
  const what = `The knowledge file ${input.fileId}`
  const found = await findOne(deps, ctx, orgs, 'read_knowledge_file', what, async (tx) => {
    if (!(await mayOnKnowledgeFile(tx, ctx.principal.userId, input.fileId, 'knowledge.read'))) return null
    const file = await knowledgeFileText(tx, input.fileId, input.section)
    if (!file) return null
    const where = await tx.named('mcp.read_knowledge_file.project')<{ projectId: string | null }>`select project_id as "projectId" from knowledge_files where id = ${input.fileId} and org_id = ${tx.orgId}`
    return { ...file, projectId: where[0]?.projectId ?? undefined }
  })
  const file = found.hit
  const page = pageOf(file.markdown, Number(input.cursor ?? 0), SPECS_MCP_LIMITS.knowledgePageChars)
  const end = page.offset + page.markdown.length
  const next = page.truncated ? String(end) : null
  const result = { fileId: file.fileId, name: file.name, version: file.version, status: file.status, text: page.markdown, total: page.total, next }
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
  return { result, text }
})
