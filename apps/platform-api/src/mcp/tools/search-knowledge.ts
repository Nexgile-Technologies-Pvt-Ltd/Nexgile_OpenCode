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
 * REG-2: files that another one replaces are left out, and `replacedLeftOut` says how many would have been there; with
 * `includeReplaced` they come after all the others, each with the file that counts (`replacedBy`).
 * REG-3: a hit in a file that is a draft or replaced, or looks like one, says so (`documentState`, in the text too).
 * TRC-4: a file that holds from or until a day says so (`validity`, in the text too); those that do not hold today come after
 * those that do.
 * TRC-3: withdrawn files are left out and counted the same way (`withdrawnLeftOut`); with `includeWithdrawn` they come after
 * the files that count, each with since when and why (`withdrawn`, in the text too).
 * TRC-8: at most two passages of a file are hits. Its first one says how many more match and in which sections (`moreHits`), which
 * the text lists after the hits, so that a rule that is spread over a manual is read everywhere.
 * In an answer of Ask the agent a call without `project` searches the chat's project too: agents leave it out, and would tell the
 * person that nothing is written about it.
 * Fewer hits than asked for say that only passages with every word of the query are among them: agents took one file found for the
 * only file about a thing, and said so.
 * KNW-3: what the caller keeps for themselves in the project is found too, where the answer goes to nobody else (`answersItsPersonAlone`):
 * such a hit has `private`, and its `projectId` is the project's.
 * SRC-15: files whose label keeps them from the model that asks are left out, and counted without their names (`keptByLabel`).
 */
import { KNOWLEDGE_SEARCH_MAX_HITS, type KnowledgeHit } from '@nexgile/platform-client'
import type { MoreHits } from '../../knowledge/outline/more-hits.ts'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { knowledgeOriginLine, knowledgeStateLine, knowledgeTrustLabel } from '@nexgile/spec-model'
import { originOfHit } from '../../knowledge/origins.ts'
import { readingNoteTexts } from '../../knowledge/reading-report.ts'
import { knowledgeRetrieverOf, type KnowledgeRetriever } from '../../knowledge/retrieve.ts'
import { keptSentence } from '../../knowledge/labels/kept.ts'
import { noteKept } from '../kept-files.ts'
import type { McpOrganisation } from '../store.ts'
import { workProjectOf } from '../work-project.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { findOne, findVisibleProject, inOrg, leftOutOf, noteScope, OrgRefused, ofWhom, organisationsOf, requireScope } from './lookup.ts'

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

type HitSaid = Omit<KnowledgeHit, 'readingReport' | 'score'> & { readingNotes?: string[] }

/** A hit as an agent reads it: what counts for how sure it is, where it is, its words, and what is known of the file. */
export const knowledgeHitLine = (h: HitSaid, ofWhom = ''): string =>
  `- ${h.trust ? `${knowledgeTrustLabel(h.trust)} ` : ''}**${flat(h.name)}**${ofWhom}${h.folderPath.length > 0 ? ` (in ${flat(h.folderPath.join(' / '))})` : ''}${h.headingPath.length > 0 ? ` › ${flat(h.headingPath.join(' › '))}` : ''} (file ${h.fileId}${h.match === 'meaning' ? ', found by meaning' : ''}${h.private ? ', only the person who asks sees it' : ''}): ${flat(h.snippet)}${h.readingNotes ? ` _(Found while this file was read: ${flat(h.readingNotes.join(' '))})_` : ''}${originOfHit(h) ? ` ${knowledgeOriginLine(originOfHit(h))}` : ''}${h.replacedBy || !knowledgeStateLine(h.documentState) ? '' : ` ${knowledgeStateLine(h.documentState)}`}${h.replacedBy ? ` _(An older copy: ${flat(h.replacedBy.name)}, file ${h.replacedBy.id}, counts instead.)_` : ''}`

/** "10 more passages of Manual.pdf match, in 10 more sections: …", with the id of each section to read it by. */
function moreText(name: string, { count, sections, sectionsLeftOut = 0 }: MoreHits): string {
  const all = sections.length + sectionsLeftOut
  const begin = `${count} more ${count === 1 ? 'passage' : 'passages'} of ${flat(name)} ${count === 1 ? 'matches' : 'match'}`
  if (all === 0) return `${begin}, in the sections above.`
  return [
    `${begin}, in ${all} more ${all === 1 ? 'section' : 'sections'} (read each with read_knowledge_file):`,
    ...sections.map((s) => `- section ${s.section}: ${flat(s.heading) || '(no heading)'}`),
    ...(sectionsLeftOut > 0 ? [`- and ${sectionsLeftOut} more: use more exact words, or read_knowledge_outline.`] : []),
  ].join('\n')
}

/** The project that the agent who asks works in, when its organisation is one of `orgs`. */
async function workProject(deps: McpToolDeps, ctx: McpToolContext, orgs: readonly McpOrganisation[]): Promise<string | undefined> {
  const at = ctx.agentTurn ?? ctx.agentJob
  const org = at && orgs.find((o) => o.id === at.orgId)
  if (!org) return undefined
  return (await inOrg(deps, ctx, org, 'search_knowledge', (tx) => workProjectOf(tx, ctx))) ?? undefined
}

export const searchKnowledgeTool = defineSpecsTool('search_knowledge', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  let orgs = await organisationsOf(deps, ctx, input.organisation)
  let projectId: string | undefined
  const ref = input.project ?? (await workProject(deps, ctx, orgs))
  if (ref !== undefined) {
    const project = await findOne(deps, ctx, orgs, 'search_knowledge', `The project ${ref}`, (tx) => findVisibleProject(deps, tx, ctx.actor, ref))
    orgs = [project.org]
    projectId = project.hit.id
  } else if (orgs.length === 1) {
    noteScope(ctx, orgs[0]!)
  }
  const limit = input.limit ?? SPECS_MCP_LIMITS.knowledgeHitsDefault
  const retriever = retrieverOf(deps)
  const hits: Array<Omit<KnowledgeHit, 'readingReport'> & { organisation: string; readingNotes?: string[]; moreHits?: MoreHits }> = []
  const include = [...(input.includeReplaced ? (['replaced'] as const) : []), ...(input.includeWithdrawn ? (['withdrawn'] as const) : [])]
  const leftOut = { replaced: 0, withdrawn: 0 }
  const late = new Set<string>()
  let keptByLabel = 0
  const refused: string[] = []
  for (const org of orgs) {
    if (!deps.app.flags.isEnabled('specs.knowledge', { orgId: org.id, userId: ctx.principal.userId })) continue
    const found = await inOrg(deps, ctx, org, 'search_knowledge', (tx) => retriever.searchCounting(tx, { ...(projectId ? { projectId } : {}), viewerId: ctx.principal.userId, query: input.query, limit, include, more: true })).catch((err: unknown) => {
      if (!(err instanceof OrgRefused) || orgs.length === 1) throw err
      refused.push(err.message)
      return null
    })
    if (!found) continue
    leftOut.replaced += found.leftOut.replaced
    leftOut.withdrawn += found.leftOut.withdrawn
    for (const source of found.notChecked) late.add(source)
    keptByLabel += found.kept.length
    await noteKept(deps, ctx, org.id, found.kept)
    for (const { readingReport, ...h } of found.hits) hits.push({ ...h, ...(h.private ? { projectId: projectId! } : {}), organisation: org.slug, ...(readingReport ? { readingNotes: readingNoteTexts(readingReport) } : {}) })
  }
  const after = (h: (typeof hits)[number]) => (h.replacedBy ? 3 : h.withdrawn ? 2 : h.validity && h.validity.holds !== 'now' ? 1 : 0)
  hits.sort((a, b) => after(a) - after(b) || b.score - a.score)
  const kept = hits.slice(0, limit)
  const text =
    kept.length === 0
      ? `No knowledge file ${projectId ? '' : 'of the organisation itself '}matches. Try other words, or fewer of them${projectId ? '' : ', or name a project to search its files too'}.`
      : kept
          .map((h) => knowledgeHitLine(h, ofWhom(orgs, h.organisation)))
          .join('\n') + (kept.some((h) => h.match === 'meaning') ? '\n\nA passage found by meaning may hold none of the words of the query and be about something else: read it with read_knowledge_file before you quote it.' : '')
  const { replaced, withdrawn } = leftOut
  const notChecked = [...late].slice(0, KNOWLEDGE_SEARCH_MAX_HITS)
  // an agent reads "one file found" as "no other file": a hit holds all the words, and other files may say it in fewer or other ones
  const allWords = kept.length > 0 && hits.length < limit && input.query.trim().split(/\s+/).length > 1
  const notes = [
    ...(allWords ? ['Found are passages with all the words of the query, or close to its meaning. Other files may write of the same thing in other words: search again with a single word before you say that no other file does.'] : []),
    ...kept.flatMap((h) => (h.moreHits ? [moreText(h.name, h.moreHits)] : [])),
    ...(replaced === 0 ? [] : [replaced === 1 ? '1 replaced copy left out: a person said that another file counts instead of it.' : `${replaced} replaced copies left out: a person said that other files count instead of them.`]),
    ...(withdrawn === 0 ? [] : [`${withdrawn === 1 ? '1 withdrawn file left out: it does not say what holds now.' : `${withdrawn} withdrawn files left out: they do not say what holds now.`} Asked for what held before, search again with includeWithdrawn, and say that it was withdrawn and when.`]),
    ...(notChecked.length === 0 ? [] : [`Files of ${notChecked.map(flat).join(', ')} match and are left out: the source did not say in time who may open them. Say so in your answer, and search again later if it matters.`]),
    ...(keptByLabel === 0 ? [] : [`${keptSentence(keptByLabel)} Say so in your answer.`]),
    ...leftOutOf(orgs, refused),
  ]
  return { result: { hits: kept, ...(replaced > 0 ? { replacedLeftOut: replaced } : {}), ...(withdrawn > 0 ? { withdrawnLeftOut: withdrawn } : {}), ...(notChecked.length > 0 ? { notChecked } : {}), ...(keptByLabel > 0 ? { keptByLabel } : {}) }, text: [text, ...notes].join('\n\n') }
}, { files: (result) => result.hits.map((h) => h.fileId) })
