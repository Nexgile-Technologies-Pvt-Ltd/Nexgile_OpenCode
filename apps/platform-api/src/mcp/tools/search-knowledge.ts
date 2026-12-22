/**
 * `search_knowledge` (SAG-02 step 7): the knowledge files of a project and its organisation (or the organisation's own
 * files without `project`), searched as the person with SAG-02's retriever (`route: 'mcp'`): the same permissions as
 * the web app's search, checked before the query. Without `organisation` or `project`, each of the person's
 * organisations is searched and the best hits kept. Nothing is found in an organisation whose kill switch
 * `specs.knowledge` is off. KB-2: each hit gives its file's folder path (`folderPath`), which the text shows too.
 * SRC-1: a hit in a file with a source gives the source's name, the original's address and state (`sourceName`,
 * `sourceUrl`, `sourceState`, in the text too).
 * DRD-1: a hit in a file whose reading left something out says so (`readingNotes`, in the text too).
 * LNG-1.3: a hit says what found it (`match`); the text marks those found by meaning alone, and says to read them first.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { knowledgeOriginLine } from '@nexgile/spec-model'
import { readingNoteTexts } from '../../knowledge/reading-report.ts'
import { knowledgeRetrieverOf, type KnowledgeRetriever } from '../../knowledge/retrieve.ts'
import { defineSpecsTool, type McpToolDeps } from './define.ts'
import { findOne, findVisibleProject, inOrg, noteScope, organisationsOf, requireScope } from './lookup.ts'

const retrievers = new WeakMap<McpToolDeps['app'], KnowledgeRetriever>()

function retrieverOf(deps: McpToolDeps): KnowledgeRetriever {
  let r = retrievers.get(deps.app)
  if (!r) {
    r = knowledgeRetrieverOf(deps.app, 'mcp')
    retrievers.set(deps.app, r)
  }
  return r
}

/** One line of text for the summary. */
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

export const searchKnowledgeTool = defineSpecsTool('search_knowledge', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  let orgs = await organisationsOf(deps, ctx, input.organisation)
  let projectId: string | undefined
  if (input.project !== undefined) {
    const ref = input.project
    const project = await findOne(deps, ctx, orgs, 'search_knowledge', `The project ${ref}`, (tx) => findVisibleProject(deps, tx, ctx.actor, ref))
    orgs = [project.org]
    projectId = project.hit.id
  } else if (orgs.length === 1) {
    noteScope(ctx, orgs[0]!)
  }
  const limit = input.limit ?? SPECS_MCP_LIMITS.knowledgeHitsDefault
  const retriever = retrieverOf(deps)
  const hits = []
  for (const org of orgs) {
    if (!deps.app.flags.isEnabled('specs.knowledge', { orgId: org.id, userId: ctx.principal.userId })) continue
    const found = await inOrg(deps, ctx, org, 'search_knowledge', (tx) =>
      retriever.search(tx, { ...(projectId ? { projectId } : {}), viewerId: ctx.principal.userId, query: input.query, limit }),
    )
    for (const { readingReport, ...h } of found) hits.push({ ...h, organisation: org.slug, ...(readingReport ? { readingNotes: readingNoteTexts(readingReport) } : {}) })
  }
  hits.sort((a, b) => b.score - a.score)
  const kept = hits.slice(0, limit)
  const text =
    kept.length === 0
      ? 'No knowledge file matches. Try other words, or fewer of them.'
      : kept
          .map((h) => `- **${flat(h.name)}**${h.folderPath.length > 0 ? ` (in ${flat(h.folderPath.join(' / '))})` : ''}${h.headingPath.length > 0 ? ` › ${flat(h.headingPath.join(' › '))}` : ''} (file ${h.fileId}${h.match === 'meaning' ? ', found by meaning' : ''}): ${flat(h.snippet)}${h.readingNotes ? ` _(Found while this file was read: ${flat(h.readingNotes.join(' '))})_` : ''}${h.sourceName !== undefined ? ` ${knowledgeOriginLine({ name: h.sourceName, url: h.sourceUrl ?? null, withdrawn: h.sourceState === 'withdrawn' })}` : ''}`)
          .join('\n') + (kept.some((h) => h.match === 'meaning') ? '\n\nA passage found by meaning may hold none of the words of the query and be about something else: read it with read_knowledge_file before you quote it.' : '')
  return { result: { hits: kept }, text }
})
