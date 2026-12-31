/**
 * The wikis of repositories for an agent: a thread of a workspace (`runner.repositoryWiki`, runner-routes.ts) and other AI tools
 * (`read_repository_wiki` of the MCP server). Pages go out as they are written, with `[[path:18-44]]` behind each sentence.
 */
import type { OrgTx } from '@nexgile/db'
import type { RunnerWiki, RunnerWikiPage } from '@nexgile/platform-client/internal'
import { treeOf } from './plan.ts'
import * as store from './store.ts'
import { searchWiki } from './views.ts'

/** Hits of one wiki that an agent gets. */
const HITS = 20

export interface WikiQuestion {
  page?: string | undefined
  query?: string | undefined
}

async function pageForAgent(tx: OrgTx, repository: Pick<store.RepositoryRow, 'fullName'>, page: store.PageRow): Promise<RunnerWikiPage> {
  const sections = (await store.sectionsOf(tx, [page.id])).filter((section) => !section.isRemoved)
  return {
    repository: repository.fullName, slug: page.slug, title: page.title, commit: page.commit,
    parts: sections.map((section) => ({ heading: section.heading, text: section.body, isByHand: section.byHand, isToLookAt: section.lookCommit !== null })),
  }
}

/** What these repositories' wikis say to a question: the first page of each when it is about nothing, the page, or where its words stand. */
export async function wikiForAgent(tx: OrgTx, repositories: readonly Pick<store.RepositoryRow, 'id' | 'fullName'>[], { page: slug, query }: WikiQuestion): Promise<RunnerWiki> {
  const wikis: RunnerWiki['wikis'] = []
  const pages: RunnerWikiPage[] = []
  const hits: NonNullable<RunnerWiki['hits']> = []
  for (const repository of repositories) {
    const all = treeOf(await store.pagesOf(tx, repository.id))
    if (all.length === 0) continue
    wikis.push({ repository: repository.fullName, pages: all.map(({ slug, title, parent }) => ({ slug, title, parent })) })
    if (query !== undefined) hits.push(...(await searchWiki(tx, repository.id, query)).slice(0, HITS).map(({ page, title, heading, text }) => ({ repository: repository.fullName, page, title, heading, text })))
    const page = slug !== undefined ? all.find((one) => one.slug === slug) : query === undefined ? all[0] : undefined
    if (page) pages.push(await pageForAgent(tx, repository, page))
  }
  return { wikis, pages, hits: query === undefined ? null : hits }
}
