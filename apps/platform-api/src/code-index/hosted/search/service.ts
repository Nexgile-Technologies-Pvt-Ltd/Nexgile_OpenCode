/**
 * Questions to the code of an organisation without a workspace (WIS-1, docs/cloud/code-index-on-the-platform.md): words, names, who calls something, and one file.
 *
 * - **Who may.** Each question asks anew which repositories the person may open (access.ts). Everything that is said, a name of a repository as well as a line of its code,
 *   rests on an answer of the Git host of the last minute; what is searched and then not said may rest on one of ten minutes, or two hundred repositories would mean two
 *   hundred questions to the host each time.
 * - **The same answers as in a workspace.** The order over several repositories is that of the runner (`github/reading.ts`): most words first, then the score.
 * - **It never waits for a build.** A repository without an index is named with the reason, and whoever has a workspace asks that one.
 */
import type { Db } from '@nexgile/db'
import { type CodebaseSearchHit, type CodebaseSymbolMatch, queryTerms, symbolScore } from '@nexgile/shared/codebase-index'
import { CODE_READING_LIMITS, CODE_USES_LIMITS, type CodeUseKind, type CodeUsesAnswer } from '@nexgile/shared/protocol'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { usesPage } from '@nexgile/server-core/services/code-graph/uses-page'
import type { PersonAccessDeps } from '../../../modules/repository-rights/person-access.ts'
import type { Logger } from '../../../observability/logger.ts'
import { openCode, SHOWN_AGE_MS, type OpenCode } from '../access.ts'
import { HOSTED_CODE_FLAG } from '../env.ts'
import type { HostedCodeMetrics } from '../metrics.ts'
import { askedRepositories, type AskedRepository } from '../store.ts'
import type { CodeCopies } from './copies.ts'
import type { CopyAnswer, CopyAsk, CopyProblem } from './copy.ts'
import type { UsesQuestion } from './messages.ts'
import type { PathsFound, PathsQuestion } from './paths.ts'

/** Who asks. `mayOpen`: the caller has asked already which of the repositories it names may be opened, for whomever it works. */
export interface Asker {
  orgId: string
  userId: string | null
  mayOpen?: true
}

export type SearchedRepository = Pick<AskedRepository, 'id' | 'fullName' | 'provider' | 'htmlUrl' | 'defaultBranch'> & { commit: string; builtAt: Date; files: number; isPartly: boolean }
/** `building`: its first index is being made. `off`: it has none, because nobody wants one or the plan has no room. `loading`: ask again in a moment. */
export type NotSearchedWhy = 'building' | 'failed' | 'off' | 'loading' | 'not_available'
export interface NotSearched {
  id: string
  fullName: string
  why: NotSearchedWhy
}

/** `why`: it cannot be searched now. */
export type KnownRepository = AskedRepository & { why: NotSearchedWhy | null }

export interface Answer<Hit> {
  hits: Array<Hit & { repositoryId: string }>
  /** The repositories of the hits, and those of which only a part is indexed. Where the caller has asked itself who may open what (`Asker.mayOpen`): all that were searched. */
  searched: Map<string, SearchedRepository>
  /** How many were searched, named or not. */
  searchedCount: number
  notSearched: NotSearched[]
  problem: OpenCode['problem']
}
export interface WordsAnswer extends Answer<CodebaseSearchHit> {
  /** Words of the question that are looked for; 0: it has none that can be found. */
  words: number
}

export interface WordsQuestion {
  query: string
  /** Null: all that the person may open. */
  repositoryIds?: readonly string[] | null
  /** Of one repository; without it as many as a workspace gives. */
  maxHitsEach?: number
  maxHits?: number
  /** Lines of text around the first line with a word; null: the whole passage. */
  excerpt?: number | null
  maxChars?: number
  waitMs?: number
}

const WAIT_MS = 10_000
/** The hits are ready, and what is still to be read is on the disk: this never takes long. */
const TEXT_MS = 10_000

export class HostedCodeSearch {
  constructor(private readonly o: { db: Db; access: PersonAccessDeps; flagOn(key: string, orgId: string): boolean; copies: CodeCopies; metrics: HostedCodeMetrics; logger: Logger; now(): number }) {}

  isOn(orgId: string): boolean {
    return this.o.flagOn(HOSTED_CODE_FLAG, orgId)
  }

  /** The copies of the service, for the internal listener and the end of the process. */
  get copies(): CodeCopies {
    return this.o.copies
  }

  close(): Promise<void> {
    return this.o.copies.close()
  }

  /** Which of these repositories can be searched now, whoever asks. */
  async withIndex(orgId: string, repositoryIds: readonly string[]): Promise<Set<string>> {
    if (!this.isOn(orgId) || repositoryIds.length === 0) return new Set()
    const rows = await this.repositories(orgId, repositoryIds)
    return new Set(rows.filter((r) => r.index).map((r) => r.id))
  }

  /** Whether all of these are there and open to the caller; also while the Git host cannot say so, which the answer to the question tells. */
  async knows(who: Asker, repositoryIds: readonly string[]): Promise<boolean> {
    const { open, answer } = await this.begin(who, repositoryIds)
    return open.length === repositoryIds.length || answer.problem !== null
  }

  async words(who: Asker, asked: WordsQuestion): Promise<WordsAnswer> {
    return this.measured('words', who, async () => {
      const { all, open, answer } = await this.begin<CodebaseSearchHit>(who, asked.repositoryIds ?? null)
      const words = queryTerms(asked.query).length
      if (words === 0) return { ...answer, words }
      const named = asked.repositoryIds?.length ?? all.length
      const options = {
        maxHits: asked.maxHitsEach ?? (named <= 3 ? CODE_READING_LIMITS.searchHitsFew : CODE_READING_LIMITS.searchHitsPerRepository),
        ...(asked.excerpt === null ? {} : { excerpt: asked.excerpt ?? CODE_READING_LIMITS.searchExcerptLines }),
        ...(asked.maxChars ? { maxChars: asked.maxChars } : {}),
      }
      const most = asked.maxHits ?? CODE_READING_LIMITS.searchHits
      const ranked = await this.ask(who.orgId, open, { do: 'rank', query: asked.query, options, withinMs: asked.waitMs ?? WAIT_MS })
      const passages = open.flatMap((r) => {
        const got = ranked.get(r.id)
        return got && 'found' in got ? got.found.hits.map((hit) => ({ ...hit, id: r.id })) : []
      })
      passages.sort(best)
      const shown = await this.shown(who, passages, most)
      const texts = await this.ask(who.orgId, open.filter((r) => shown.has(r.id)), { do: 'words', query: asked.query, options, withinMs: TEXT_MS })
      const hits = open.flatMap((r) => {
        const [got, rank] = [texts.get(r.id), ranked.get(r.id)]
        // A whole passage does not say how many of the words it has: its place in the order does
        const matched = (i: number) => (rank && 'found' in rank ? rank.found.hits[i]?.matched : undefined) ?? 0
        return got && 'found' in got ? got.found.hits.map((hit, i) => ({ hit: { ...hit, text: redactSecretsInText(hit.text), repositoryId: r.id }, matched: hit.matched ?? matched(i), score: hit.score })) : []
      })
      hits.sort(best)
      return { ...(await this.end(who, answer, open, new Map<string, Said>([...ranked, ...texts]), shown)), hits: hits.slice(0, most).map(({ hit }) => hit), words }
    })
  }

  /** What is defined under a name of at least two signs, over all repositories, the closest names first. */
  async names(who: Asker, asked: { text: string; repositoryIds?: readonly string[] | null; limit?: number; waitMs?: number }): Promise<Answer<CodebaseSymbolMatch>> {
    return this.measured('names', who, async () => {
      const { open, answer } = await this.begin<CodebaseSymbolMatch>(who, asked.repositoryIds ?? null)
      const needle = asked.text.trim().toLowerCase()
      const limit = asked.limit ?? 20
      if (needle.length < 2) return answer
      const found = await this.ask(who.orgId, open, { do: 'names', text: asked.text, limit, withinMs: asked.waitMs ?? WAIT_MS })
      const hits = open.flatMap((r) => {
        const got = found.get(r.id)
        return got && 'found' in got ? got.found.map((hit) => ({ ...hit, id: r.id, score: symbolScore(hit, needle) })) : []
      })
      hits.sort((a, b) => b.score - a.score || a.name.length - b.name.length)
      const shown = await this.shown(who, hits, limit)
      return {
        ...(await this.end(who, answer, open, found, shown)),
        hits: hits.filter((hit) => shown.has(hit.id)).slice(0, limit).map(({ id, score: _, ...hit }) => ({ ...hit, repositoryId: id })),
      }
    })
  }

  /** Who uses something in one repository. Null: the caller may not open it, or it is not there. */
  async uses(who: Asker, asked: UsesQuestion & { repositoryId: string; kind?: CodeUseKind; tests?: boolean; offset?: number; limit?: number; waitMs?: number }): Promise<{ repository: AskedRepository; answer: CodeUsesAnswer | NotSearchedWhy } | null> {
    return this.measured('uses', who, async () => {
      const repository = await this.one(who, asked.repositoryId)
      if (!repository) return null
      const { symbol, match, column, steps = CODE_USES_LIMITS.defaultSteps } = asked
      const got = (await this.ask(who.orgId, [repository], { do: 'uses', question: { symbol, steps, ...(match ? { match } : {}), ...(column ? { column } : {}) }, withinMs: asked.waitMs ?? WAIT_MS })).get(repository.id)
      if (!got || 'problem' in got) return { repository, answer: whyNot(repository, got?.problem ?? 'none') }
      const { rows, maybe, ...thing } = got.found
      const page = usesPage(rows, maybe, { tests: asked.tests ?? true, offset: asked.offset ?? 0, limit: asked.limit ?? CODE_USES_LIMITS.pageSize, ...(asked.kind ? { kind: asked.kind } : {}) })
      const graph = { commit: got.commit, builtAt: repository.index?.builtAt.getTime() ?? this.o.now(), files: repository.index?.files ?? 0, newer: repository.index !== null && repository.index.commit !== got.commit }
      return { repository, answer: { state: 'answered', graph, ...thing, ...page } }
    })
  }

  /**
   * Who uses what has exactly this name: in the repositories that are named, or in the first ones that define it. Where nothing has the name, what has one like it.
   */
  async callers(
    who: Asker,
    asked: { symbol: string; repositoryIds?: readonly string[] | null; steps?: number; tests?: boolean; offset?: number; limit?: number; waitMs?: number },
  ): Promise<Answer<{ answer: Answered }> & { similar: Array<CodebaseSymbolMatch & { repositoryId: string }> }> {
    const named = await this.names(who, { text: asked.symbol, repositoryIds: asked.repositoryIds ?? null, limit: CALLERS_NAMES, ...(asked.waitMs ? { waitMs: asked.waitMs } : {}) })
    const wanted = asked.symbol.toLowerCase()
    const exact = named.hits.filter((hit) => hit.name.toLowerCase() === wanted || hit.name.toLowerCase().endsWith(`.${wanted}`))
    const ids = asked.repositoryIds ?? [...new Set(exact.map((hit) => hit.repositoryId))].slice(0, CALLERS_REPOSITORIES)
    const answers = await Promise.all(ids.map((repositoryId) => this.uses(who, { ...asked, repositoryId })))
    const hits: Array<{ answer: Answered; repositoryId: string }> = []
    const notSearched = new Map(named.notSearched.map((r) => [r.id, r]))
    const searched = new Map(named.searched)
    for (const got of answers) {
      if (!got) continue
      const { repository, answer } = got
      const { id, fullName } = repository
      if (typeof answer === 'string') notSearched.set(id, { id, fullName, why: answer })
      else if (answer.state === 'answered') {
        searched.set(id, searchedOf(repository, answer.graph.commit ?? ''))
        if (answer.target || answer.matches.length > 0) hits.push({ answer, repositoryId: id })
      }
    }
    return { ...named, hits, searched, notSearched: [...notSearched.values()], similar: hits.length > 0 ? [] : named.hits.slice(0, CALLERS_SIMILAR) }
  }

  /** What a repository has in its folders, or which of its files have some words in their path. */
  async paths(who: Asker, asked: PathsQuestion & { repositoryId: string; waitMs?: number }): Promise<{ repository: AskedRepository; found: PathsFound } | { repository: AskedRepository; why: NotSearchedWhy } | null> {
    return this.measured('paths', who, async () => {
      const { repositoryId, waitMs, ...question } = asked
      const repository = await this.one(who, repositoryId)
      if (!repository) return null
      const got = (await this.ask(who.orgId, [repository], { do: 'paths', question, withinMs: waitMs ?? WAIT_MS })).get(repository.id)
      return got && 'found' in got ? { repository, found: got.found } : { repository, why: whyNot(repository, got?.problem ?? 'none') }
    })
  }

  /**
   * The repositories that the person may open, each with its index or why it has none; `ids`: only those, null: all. The names of the first `most` rest on an answer of
   * the Git host of the last minute, so only those may be said.
   */
  async known(who: Asker, ids: readonly string[] | null, most: number): Promise<{ all: KnownRepository[]; named: KnownRepository[]; problem: OpenCode['problem'] }> {
    const { open, answer } = await this.begin(who, ids)
    const all = open.map((r) => ({ ...r, why: r.index ? null : whyNot(r, 'none') }))
    const may = await this.mayName(who, all.slice(0, most).map((r) => r.id))
    return { all, named: all.slice(0, most).filter((r) => may.has(r.id)), problem: answer.problem }
  }

  /** One file as it was at the commit of the index. Null: the caller may not open the repository, or it is not there; `file` null: it has no such file. */
  async file(who: Asker, asked: { repositoryId: string; path: string; waitMs?: number }): Promise<{ repository: AskedRepository; commit: string; file: { text: string | null; size: number } | null } | { repository: AskedRepository; why: NotSearchedWhy } | null> {
    return this.measured('file', who, async () => {
      const repository = await this.one(who, asked.repositoryId)
      if (!repository) return null
      const got = (await this.ask(who.orgId, [repository], { do: 'file', path: asked.path, withinMs: asked.waitMs ?? WAIT_MS })).get(repository.id)
      if (!got || 'problem' in got) return { repository, why: whyNot(repository, got?.problem ?? 'none') }
      return { repository, commit: got.commit, file: got.found && { ...got.found, text: got.found.text === null ? null : redactSecretsInText(got.found.text) } }
    })
  }

  // ---------------------------------------------------------------------------------------------------------------------

  private repositories(orgId: string, ids: readonly string[] | null): Promise<AskedRepository[]> {
    return this.o.db.withOrg(orgId, (tx) => askedRepositories(tx, ids), { name: 'hosted_code.asked' })
  }

  private async one(who: Asker, repositoryId: string): Promise<AskedRepository | null> {
    const [repository] = await this.repositories(who.orgId, [repositoryId])
    return repository && (await this.mayName(who, [repositoryId])).has(repositoryId) ? repository : null
  }

  /** The repositories that are searched, and an answer that has nothing yet. */
  private async begin<Hit>(who: Asker, ids: readonly string[] | null): Promise<{ all: AskedRepository[]; open: AskedRepository[]; answer: Answer<Hit> }> {
    const all = await this.repositories(who.orgId, ids)
    const { ids: may, problem }: OpenCode = who.mayOpen ? { ids: new Set(all.map((r) => r.id)), problem: null } : await openCode(this.o.access, who, all.map((r) => r.id))
    // In the order in which they were asked for, as a workspace has them
    const at = new Map(ids?.map((id, i) => [id, i]))
    const open = all.filter((r) => may.has(r.id)).sort((a, b) => (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0))
    return { all, open, answer: { hits: [], searched: new Map(), searchedCount: 0, notSearched: [], problem } }
  }

  private async ask<Q extends Omit<Extract<CopyAsk, { do: D }>, 'orgId' | 'repositoryIds'>, D extends CopyAsk['do']>(orgId: string, repositories: readonly AskedRepository[], question: Q & { do: D }): Promise<CopyAnswer<D>> {
    if (repositories.length === 0) return new Map()
    return this.o.copies.ask({ ...question, orgId, repositoryIds: repositories.map((r) => r.id) } as unknown as Extract<CopyAsk, { do: D }>) as Promise<CopyAnswer<D>>
  }

  /** The repositories of the first `most` hits that the person may open at this moment, however many others have to be passed over for it. */
  private async shown(who: Asker, hits: ReadonlyArray<{ id: string }>, most: number): Promise<Set<string>> {
    const asked = new Set<string>()
    const may = new Set<string>()
    for (;;) {
      const first = new Set<string>()
      let n = 0
      for (const { id } of hits) {
        if (n >= most) break
        if (asked.has(id) && !may.has(id)) continue
        first.add(id)
        n++
      }
      const unknown = [...first].filter((id) => !asked.has(id))
      if (unknown.length === 0) return first
      for (const id of unknown) asked.add(id)
      for (const id of await this.mayName(who, unknown)) may.add(id)
    }
  }

  private async mayName(who: Asker, ids: readonly string[]): Promise<ReadonlySet<string>> {
    return who.mayOpen ? new Set(ids) : (await openCode(this.o.access, who, ids, { maxAgeMs: SHOWN_AGE_MS })).ids
  }

  /** What is said of the repositories themselves: of those with hits, or with a part of their files, what they are; of the others only why they were not searched. */
  private async end<Hit>(who: Asker, answer: Answer<Hit>, open: readonly AskedRepository[], said: ReadonlyMap<string, Said>, shown: ReadonlySet<string>): Promise<Answer<Hit>> {
    const missed = open.flatMap((r) => {
      const got = said.get(r.id)
      return got && 'found' in got ? [] : [{ id: r.id, fullName: r.fullName, why: whyNot(r, got?.problem ?? 'none') }]
    })
    const partly = open.filter((r) => !shown.has(r.id) && isPartly(r) && 'found' in (said.get(r.id) ?? {}))
    const may = await this.mayName(who, [...missed.slice(0, NAMED_MAX), ...partly.slice(0, NAMED_MAX)].map((r) => r.id))
    const searched = new Map<string, SearchedRepository>()
    for (const r of open) {
      const got = said.get(r.id)
      if (!got || !('found' in got) || !r.index || !(who.mayOpen || shown.has(r.id) || may.has(r.id))) continue
      searched.set(r.id, searchedOf(r, got.commit))
    }
    return { ...answer, searched, searchedCount: open.length - missed.length, notSearched: missed.filter((m) => may.has(m.id)) }
  }

  private async measured<T>(of: string, who: Asker, work: () => Promise<T>): Promise<T> {
    const started = performance.now()
    let result = 'failed'
    try {
      const answer = await work()
      result = 'ok'
      return answer
    } finally {
      const seconds = (performance.now() - started) / 1000
      this.o.metrics.searches.inc({ of, result })
      this.o.metrics.searchSeconds.observe({ of }, seconds)
      // Never the question, nor what was found
      this.o.logger.info('A question to the code index of the platform', { event: 'hosted_code.question', org_id: who.orgId, of, result, duration_ms: Math.round(seconds * 1000) })
    }
  }
}

type Said = { found: unknown; commit: string } | { problem: CopyProblem }

type Answered = Extract<CodeUsesAnswer, { state: 'answered' }>
/** Names that are looked through for the exact one, repositories that are then asked who uses it, and names that are told instead. */
const CALLERS_NAMES = 200
const CALLERS_REPOSITORIES = 5
const CALLERS_SIMILAR = 10

/** Repositories that are named with the reason why they were not searched. */
const NAMED_MAX = 50

const searchedOf = (r: AskedRepository, commit: string): SearchedRepository => {
  const { id, fullName, provider, htmlUrl, defaultBranch, index } = r
  return { id, fullName, provider, htmlUrl, defaultBranch, commit, builtAt: index?.builtAt ?? new Date(0), files: index?.files ?? 0, isPartly: isPartly(r) }
}

const isPartly = ({ index }: AskedRepository): boolean => index !== null && index.filesTotal > index.files

const best = (a: { matched: number; score: number }, b: { matched: number; score: number }): number => b.matched - a.matched || b.score - a.score

function whyNot({ state, index }: AskedRepository, problem: CopyProblem): NotSearchedWhy {
  if (problem !== 'none') return problem
  if (index) return 'not_available'
  return state === 'failed' ? 'failed' : state === 'off' || state === 'over_limit' ? 'off' : 'building'
}
