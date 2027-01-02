/** The wiki of a repository as the routes, the tools of an agent and the first page of a thread give it (docs/cloud/repository-wiki.md). */
import type { OrgTx } from '@nexgile/db'
import { WIKI_DEFAULTS } from '@nexgile/platform-client'
import type { Wiki, WikiBlock, WikiEntry, WikiHit, WikiLines, WikiPage, WikiProblem, WikiRun, WikiSection } from '@nexgile/platform-client'
import { filePage } from '../specs/repo-sync/host-pages.ts'
import { folded } from '../text-search/looked-for.ts'
import type { WikiEnv } from './env.ts'
import { isSameRange, type LineRange } from './lines.ts'
import type { SectionLines } from './merge.ts'
import { slugOf, treeOf } from './plan.ts'
import * as store from './store.ts'
import { pageOf, plainOf, readSection } from './text.ts'

const iso = (at: Date): string => at.toISOString()
const dollars = (usd: number): number => Math.round(usd * 10_000) / 10_000

export const repositoryView = ({ id, fullName, provider, htmlUrl, defaultBranch }: store.RepositoryRow): Wiki['repository'] => ({ id, fullName, provider: provider as Wiki['repository']['provider'], htmlUrl, defaultBranch })

/** The addresses of the headings of one page behind its `#`, in their order; what stands before the first one is `top`. */
export function anchorsOf(headings: readonly string[]): string[] {
  const taken = new Set<string>()
  return headings.map((heading) => {
    const name = heading === '' ? 'top' : slugOf(heading) || 'part'
    let anchor = name
    for (let n = 2; taken.has(anchor); n++) anchor = `${name}-${n}`
    taken.add(anchor)
    return anchor
  })
}

const runView = (run: store.RunRow): WikiRun => ({
  kind: run.kind, state: run.state, problem: run.problem, pages: run.pages, written: run.written, commit: run.commit, costUsd: dollars(run.costUsd), startedAt: iso(run.startedAt), endedAt: run.endedAt && iso(run.endedAt),
})

/** Why no page can be written now, when that is known without trying. */
export function problemOf(env: Pick<WikiEnv, 'isHostOn'>, orgId: string, repository: store.RepositoryRow, models: readonly string[]): WikiProblem | null {
  if (repository.provider === 'generic') return 'plain_server'
  if (!env.isHostOn(orgId, repository.provider)) return 'host'
  if (!repository.defaultBranch) return 'no_branch'
  return models.length === 0 ? 'no_model' : null
}

export async function wikiView(tx: OrgTx, env: Pick<WikiEnv, 'isHostOn' | 'models' | 'now'>, repository: store.RepositoryRow, may: Wiki['may']): Promise<Wiki> {
  const at = new Date(env.now())
  const wiki = await store.wikiById(tx, repository.id)
  const pages = wiki ? treeOf(await store.pagesOf(tx, repository.id)) : []
  const run = await store.lastRun(tx, repository.id)
  const { wiki: usd } = await store.spentIn(tx, repository.id, at)
  const models = await env.models.names(tx, { repositoryIds: [repository.id] })
  return {
    repository: repositoryView(repository),
    settings: wiki && { isOn: wiki.isOn, pace: wiki.pace, monthlyUsd: wiki.monthlyUsd, audience: wiki.audience, language: wiki.language, leftOut: wiki.leftOut, model: wiki.model },
    file: wiki?.file ?? null,
    version: wiki?.version ?? 0,
    commit: wiki?.commit ?? null,
    checkedAt: wiki?.checkedAt ? iso(wiki.checkedAt) : null,
    pages: pages.map(({ slug, title, kind, parent, toLookAt }) => ({ slug, title, kind, parent, toLookAt })),
    run: run && runView(run),
    lastUpdate: wiki?.updateAt ? { pages: wiki.updatePages ?? 0, of: wiki.updateOf ?? 0, at: iso(wiki.updateAt) } : null,
    nextAt: wiki?.isOn && wiki.nextAt ? iso(wiki.nextAt) : null,
    month: { usd: dollars(usd), limitUsd: wiki?.monthlyUsd ?? WIKI_DEFAULTS.monthlyUsd, resetsAt: iso(store.monthOf(at).to) },
    unread: wiki?.unread && wiki.unread.files > 0 ? { files: wiki.unread.files, folders: wiki.unread.folders.slice(0, 20) } : null,
    pullRequest: wiki?.prNumber ? { number: wiki.prNumber, url: wiki.prUrl!, state: wiki.prState!, commit: wiki.prCommit! } : null,
    problem: problemOf(env, tx.orgId, repository, models),
    models: models.slice(0, 200),
    may,
  }
}

type Place = Pick<store.RepositoryRow, 'provider' | 'htmlUrl'>

function linesView(ranges: readonly LineRange[], kept: readonly SectionLines[], repository: Place, commit: string): WikiLines[] {
  return ranges.map(({ path, from, to }) => {
    const at = kept.find((one) => isSameRange(one, { path, from, to }))?.at
    return { path, from, to, url: filePage(repository, { path, commit: at ?? commit, from, to }), isChanged: at !== undefined }
  })
}

const readBlocks = (body: string, kept: readonly SectionLines[], repository: Place, commit: string, language: string): { blocks: WikiBlock[]; lines: WikiLines[] } => {
  const { blocks, ranges } = readSection(body, language)
  return { blocks, lines: linesView(ranges, kept, repository, commit) }
}

export const languageOf = (wiki: Pick<store.WikiRow, 'language' | 'file'>): string => wiki.file?.language ?? wiki.language

export function pageView(page: store.PageRow, all: readonly store.SectionRow[], repository: Place, language: string): WikiPage {
  const sections = all.filter((section) => !section.isRemoved)
  const anchors = anchorsOf(sections.map((section) => section.heading))
  return {
    slug: page.slug,
    title: page.title,
    kind: page.kind,
    sections: sections.map((section, i): WikiSection => ({
      id: section.id,
      anchor: anchors[i]!,
      heading: section.heading,
      ...readBlocks(section.body, section.lines, repository, page.commit, language),
      byHand: section.byHand ? { by: { id: section.writtenBy, name: section.writtenByName }, at: iso(section.writtenAt) } : null,
      toLookAt:
        section.lookCommit && section.lookAt
          ? { commit: section.lookCommit, at: iso(section.lookAt), ...(section.offer === null ? { blocks: null, lines: [] } : readBlocks(section.offer, section.offerLines ?? [], repository, page.commit, language)) }
          : null,
    })),
    text: pageOf(sections.map((section) => ({ heading: section.heading, text: section.body }))),
    commit: page.commit,
    checkedAt: iso(page.checkedAt),
    writtenAt: iso(page.writtenAt),
    version: page.version,
  }
}

/** The page with this address, or null. */
export async function readPage(tx: OrgTx, repository: store.RepositoryRow, slug: string): Promise<WikiPage | null> {
  const wiki = await store.wikiById(tx, repository.id)
  const page = wiki && (await store.pageBySlug(tx, repository.id, slug))
  return page && pageView(page, await store.sectionsOf(tx, [page.id]), repository, languageOf(wiki))
}

export function entryView(row: store.ListedWiki): WikiEntry {
  const isWriting = row.runState === 'waiting' || row.runState === 'running'
  const state = isWriting ? 'writing' : row.pages > 0 ? 'ready' : !row.hasWiki || row.runState === null ? 'none' : 'failed'
  return { repository: repositoryView(row), state, pages: row.pages, commit: row.commit, checkedAt: row.checkedAt && iso(row.checkedAt), toLookAt: row.toLookAt }
}

// ── search ──────────────────────────────────────────────────────────────────

const HITS = 50
const SNIPPET_CHARS = 240
const SEARCH_WORDS = 10

/** A piece of the text with one of the words in it. */
export function snippetOf(body: string, words: readonly string[]): string {
  const text = plainOf(body.replace(/\[\[[^\]\n]*\]\]/g, '').replace(/^[^\S\n]*#{1,6}[^\S\n]+/gm, '').replace(/^[^\S\n]*(?:```|(?:\|[^\S\n]*)?-{3})[^\n]*$/gm, ''))
  const wanted = words.map(folded).filter((word) => word !== '')
  const at = [...text.matchAll(/\S+/g)].find(([one]) => wanted.some((word) => folded(one).includes(word)))?.index
  const start = at === undefined ? 0 : Math.max(0, at - 60)
  const from = start === 0 ? 0 : text.indexOf(' ', start) + 1
  const piece = text.slice(from, from + SNIPPET_CHARS)
  const end = from + SNIPPET_CHARS < text.length ? piece.replace(/\s\S*$/, '') : piece
  return `${from > 0 ? '… ' : ''}${end}${end.length < text.length - from ? ' …' : ''}`
}

export async function searchWiki(tx: OrgTx, repositoryId: string, q: string): Promise<WikiHit[]> {
  const words = [...new Set(q.trim().split(/\s+/))].filter((word) => word !== '').slice(0, SEARCH_WORDS)
  const found = await store.searchSections(tx, repositoryId, words, HITS)
  const headings = await store.headingsOf(tx, repositoryId, [...new Set(found.map((one) => one.slug))])
  const anchors = new Map<string, string>()
  for (const slug of new Set(headings.map((one) => one.slug))) {
    const mine = headings.filter((one) => one.slug === slug)
    anchorsOf(mine.map((one) => one.heading)).forEach((anchor, i) => anchors.set(mine[i]!.id, anchor))
  }
  return found.map(({ id, slug, title, heading, body }) => ({ page: slug, title, heading, anchor: anchors.get(id) ?? 'top', text: snippetOf(body, words) }))
}
