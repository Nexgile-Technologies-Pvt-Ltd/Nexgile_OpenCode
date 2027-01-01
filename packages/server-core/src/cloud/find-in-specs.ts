/**
 * What "@" in a chat's message box finds in Specs (CWK-1): the open work items, requirements and designs of the projects that
 * the chat knows, with the rights of whoever types. The lists come from the Specs MCP server and are kept for a minute, in
 * memory, for that person alone: a menu that opens at every key cannot ask each time. Words that match little in them are
 * also searched for, which finds items that are done and words inside a document.
 *
 * Without an answer it finds nothing: the menu has files and skills besides.
 */
import type { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { parseAnswer } from '@nexgile/platform-client/newer-answers'
import { CraftMcpClient } from '@nexgile/shared/mcp'
import type { CoworkSpecsFound, CoworkSpecsHost, CoworkSpecsProject } from '@nexgile/shared/specs/cowork-specs'
import { signedSpecsFetch } from '../sessions/session-manager/cowork-specs'
import { sessionLog } from '../sessions/session-manager/runtime'

/** How long a list is used. */
export const FOUND_KEPT_MS = 60_000
/** The most that a search gives. */
export const FOUND_MAX = 12
const PROJECTS_MAX = 5
const PEOPLE_KEPT = 50
const ANSWER_MS = 5_000
/** Fewer matches than this are not enough: the words are searched for as well. */
const ENOUGH = 5

const DOCUMENTS = ['requirements', 'bugfix', 'design'] as const
type Tool = 'list_work_items' | 'list_spec_documents' | 'search_specs'
type Ask = <T extends Tool>(tool: T, input: Record<string, unknown>) => Promise<ReturnType<(typeof SPECS_MCP_TOOLS)[T]['output']['parse']>>

/** Whether every word is in what the thing is called, and how well: a key first, then a title that begins with them. */
export function rankOf(found: CoworkSpecsFound, words: string): number | null {
  const all = words.toLowerCase().split(/\s+/).filter(Boolean)
  const text = found.text.toLowerCase()
  const title = found.title.toLowerCase()
  if (!all.every(word => text.includes(word) || title.includes(word))) return null
  if (text === all[0]) return 0
  if (all.length > 0 && text.startsWith(all[0]!)) return 1
  return title.startsWith(all.join(' ')) ? 2 : 3
}

/** The best matches, items before documents where they match alike. The order within is the lists' own. */
export function matching(everything: readonly CoworkSpecsFound[], words: string): CoworkSpecsFound[] {
  return everything
    .map((found, at) => ({ found, at, rank: rankOf(found, words) }))
    .filter((one): one is typeof one & { rank: number } => one.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map(one => one.found)
    .slice(0, FOUND_MAX)
}

export class SpecsFinder {
  private readonly kept = new Map<string, { at: number; everything: Promise<CoworkSpecsFound[]> }>()

  constructor(private readonly host: Pick<CoworkSpecsHost, 'accessOf' | 'refused'>, private readonly now: () => number = Date.now, private readonly send?: Parameters<typeof signedSpecsFetch>[2]) {}

  /** `projects` are those that this person can open, as the host says it now. */
  async find(personId: string, projects: readonly CoworkSpecsProject[], words: string): Promise<CoworkSpecsFound[]> {
    const some = projects.slice(0, PROJECTS_MAX)
    if (some.length === 0) return []
    const key = `${personId} ${some.map(project => project.id).join(' ')}`
    const have = this.kept.get(key)
    const everything = have && this.now() - have.at < FOUND_KEPT_MS ? have.everything : this.read(key, personId, some)
    const found = matching(await everything, words)
    if (found.length >= ENOUGH || words.trim().length < 3) return found
    const known = new Set(found.map(one => one.text))
    const more = await this.asking(personId, ask => searched(ask, some, words)).catch(() => [])
    return [...found, ...more.filter(one => !known.has(one.text) && known.add(one.text))].slice(0, FOUND_MAX)
  }

  private read(key: string, personId: string, projects: readonly CoworkSpecsProject[]): Promise<CoworkSpecsFound[]> {
    const everything = this.asking(personId, async ask => (await Promise.all(projects.map(project => listed(ask, project)))).flat())
      .catch((error) => {
        sessionLog.warn(`[cowork-specs] the lists for "@" were not read: ${error instanceof Error ? error.name : 'error'}`)
        this.kept.delete(key)
        return []
      })
    this.kept.delete(key)
    this.kept.set(key, { at: this.now(), everything })
    for (const oldest of this.kept.keys()) {
      if (this.kept.size <= PEOPLE_KEPT) break
      this.kept.delete(oldest)
    }
    return everything
  }

  /** What anybody knew is asked for again: a project was taken away, or the specs were switched off. */
  forget(): void {
    this.kept.clear()
  }

  private async asking<T>(personId: string, work: (ask: Ask) => Promise<T>): Promise<T> {
    const { url } = await this.host.accessOf(personId)
    const client = new CraftMcpClient({ transport: 'http', url, fetch: signedSpecsFetch(this.host, () => ({ kind: 'person', id: personId }), this.send) as typeof fetch }, { logSource: 'cowork-specs', serverName: 'Nexgile Specs' })
    try {
      const { SPECS_MCP_TOOLS } = await import('@nexgile/platform-client/mcp-tools')
      // Before two calls at once: each of them would connect
      await client.connect()
      return await work(async (tool, input) => {
        const answer = await client.callTool(tool, input, { timeoutMs: ANSWER_MS }) as { structuredContent?: unknown; isError?: boolean }
        const parsed = answer.isError ? null : parseAnswer(SPECS_MCP_TOOLS[tool].output, answer.structuredContent)
        if (!parsed?.success) throw new Error(`${tool} was not answered`)
        return parsed.data as never
      })
    } finally {
      await client.close().catch(() => {})
    }
  }
}

/** The specs of a project with their documents: one answer holds 100 of them, and a project has 500 at most. The project's own documents follow on the pages after. */
async function allSpecs(ask: Ask, project: string) {
  const all: ReturnType<(typeof SPECS_MCP_TOOLS)['list_spec_documents']['output']['parse']>['specs'] = []
  let cursor: string | null | undefined
  for (let page = 0; page < 10; page++) {
    const answer = await ask('list_spec_documents', { project, ...(cursor ? { cursor } : {}) })
    all.push(...answer.specs)
    cursor = answer.nextCursor
    if (!cursor || all.length >= (answer.total?.specs ?? 0)) break
  }
  return all
}

async function listed(ask: Ask, project: CoworkSpecsProject): Promise<CoworkSpecsFound[]> {
  const [items, documents] = await Promise.all([
    ask('list_work_items', { project: project.id, assignee: 'anyone', limit: 100 }),
    allSpecs(ask, project.id),
  ])
  return [
    ...items.items.map((item): CoworkSpecsFound => ({ kind: 'item', title: item.title, project: project.key, text: item.key })),
    ...documents.flatMap(({ spec, documents: own }) => DOCUMENTS.filter(kind => own.some(document => document.kind === kind))
      .map((kind): CoworkSpecsFound => ({ kind, title: spec.title, project: project.key, text: `${project.key}/${spec.slug}/${kind}` }))),
  ]
}

async function searched(ask: Ask, projects: readonly CoworkSpecsProject[], words: string): Promise<CoworkSpecsFound[]> {
  const query = words.replace(/[\p{Cc}":]/gu, ' ').trim().slice(0, 200)
  if (!query) return []
  const answers = await Promise.all(projects.map(project => ask('search_specs', { project: project.id, query, limit: 10 })))
  return answers.flatMap(({ results }) => results).flatMap((result): CoworkSpecsFound[] => {
    if (result.objectType === 'work_item') return result.anchor.key ? [{ kind: 'item', title: result.title, project: result.projectKey, text: result.anchor.key }] : []
    const kind = DOCUMENTS.find(one => one === result.documentKind)
    return kind && result.specSlug ? [{ kind, title: result.title, project: result.projectKey, text: `${result.projectKey}/${result.specSlug}/${kind}` }] : []
  })
}
