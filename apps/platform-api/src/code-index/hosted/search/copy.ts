/**
 * What one copy of the service answers from the files that are its own to answer for (WIS-1): it brings each onto its disk, asks a thread, and says for each repository
 * what it found or why not. Which copy that is, says copies.ts; who may ask for what, says service.ts, before anything comes here.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { UsesOfThing } from '@nexgile/code-graph'
import type { CodebaseSymbolMatch } from '@nexgile/shared/codebase-index'
import type { Logger } from '../../../observability/logger.ts'
import type { HostedCodeEnv } from '../env.ts'
import { openKey } from '../keys.ts'
import type { HostedCodeMetrics } from '../metrics.ts'
import { sealedSize } from '../seal.ts'
import { askAgain, readFiles, type HostedFile } from '../store.ts'
import { LocalFiles, type LoadProblem, type WantedFile } from './local-files.ts'
import type { LocalFile, ThreadAnswers, ThreadAsk, ThreadProblem, UsesQuestion, WordOptions } from './messages.ts'
import type { PathsQuestion } from './paths.ts'
import { Threads, type Answered, type ThreadLike } from './threads.ts'

const DAY_MS = 86_400_000

/** A question to the files of one organisation; `withinMs`: what comes later is not needed. */
export type CopyAsk = { orgId: string; repositoryIds: string[]; withinMs: number } & (
  | { do: 'rank'; query: string; options: WordOptions }
  | { do: 'words'; query: string; options: WordOptions }
  | { do: 'names'; text: string; limit: number }
  | { do: 'file'; path: string }
  | { do: 'paths'; question: PathsQuestion }
  | { do: 'uses'; question: UsesQuestion }
)
export interface CopyAnswers {
  rank: ThreadAnswers['rank']
  words: ThreadAnswers['words']
  names: CodebaseSymbolMatch[]
  file: ThreadAnswers['file']
  paths: ThreadAnswers['paths']
  uses: UsesOfThing
}
/** `none`: there is no such file. `loading`: it is on its way from the storage. `not_available`: it cannot be had, or read, now. */
export type CopyProblem = 'none' | 'loading' | 'not_available'
/** Of which commit an answer is, for each repository. */
export type CopyAnswer<D extends CopyAsk['do'] = CopyAsk['do']> = Map<string, { found: CopyAnswers[D]; commit: string } | { problem: CopyProblem }>

export interface CopyOptions {
  env: Pick<HostedCodeEnv, 'objects' | 'keys' | 'now'> & { db: Db; logger: Logger; metrics: HostedCodeMetrics }
  folder: string
  diskBytes: number
  memoryBytes: number
  threads: number
  idleMs?: number
  /** For tests. */
  createThread?: () => ThreadLike
}

interface Opened extends HostedFile {
  key: Uint8Array
}

export class CodeCopy {
  private readonly files: LocalFiles
  private readonly words: Threads
  /** Who calls something can take seconds in a large repository: nobody's words wait for it. */
  private readonly graphs: Threads

  constructor(private readonly o: CopyOptions) {
    this.files = new LocalFiles({
      folder: o.folder,
      maxBytes: o.diskBytes,
      fetch: ({ orgId, id }) => o.env.objects.read(orgId, id),
      onDrop: (ids) => {
        this.words.drop(ids)
        this.graphs.drop(ids)
      },
    })
    const threads = (count: number, memoryBytes: number) =>
      new Threads({
        count, limits: { memoryBytes: Math.floor(memoryBytes / count), folder: o.folder }, idleMs: o.idleMs ?? 15 * 60_000, ...(o.createThread ? { create: o.createThread } : {}),
        onEnded: (why) => o.env.logger.error('A thread that searches the code index was ended', { event: 'hosted_code.thread_ended', why }),
      })
    this.words = threads(o.threads, o.memoryBytes * 0.75)
    this.graphs = threads(1, o.memoryBytes * 0.25)
  }

  /** Answers for every repository that was asked for; it waits `withinMs` at most, and what is being fetched goes on behind it. */
  async answer<A extends CopyAsk>(ask: A): Promise<CopyAnswer<A['do']>> {
    const until = Date.now() + ask.withinMs
    const files = await this.opened(ask.orgId, ask.repositoryIds, ask.do === 'uses' ? null : 'index')
    const answers: CopyAnswer = new Map()
    const work = ask.repositoryIds.map(async (repositoryId) => {
      const [index, graph] = [files.get(`${repositoryId}:index`), files.get(`${repositoryId}:graph`)]
      const file = ask.do === 'uses' ? graph : index
      answers.set(repositoryId, { problem: file ? 'loading' : 'none' })
      if (!file) return
      const answered = ask.do === 'uses'
        ? await this.withFile(ask.orgId, file, this.graphs, async (graph) => ({ do: 'uses', file: graph, texts: index ? await this.local(ask.orgId, index) : null, question: ask.question, until }))
        : await this.withFile(ask.orgId, file, this.words, (local) => questionOf(ask, local, until))
      if ('answer' in answered) answers.set(repositoryId, { found: answered.answer as CopyAnswers[CopyAsk['do']], commit: file.commit })
      else answers.set(repositoryId, { problem: answered.problem === 'time' ? 'loading' : 'not_available' })
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([Promise.all(work), new Promise((resolve) => (timer = setTimeout(resolve, Math.max(0, until - Date.now()))))])
    clearTimeout(timer)
    // What comes from now on is of no use to whoever asked
    return new Map(answers) as CopyAnswer<A['do']>
  }

  /** Files whose repository, or whose commit, is not searched any more go from the disk. */
  async tidy(): Promise<number> {
    const held = this.files.ids
    if (held.length === 0) return 0
    const kept = new Set(
      (await this.o.env.db.system('code_index.hosted', (tx) => tx.named('hosted_code.still_used')<{ id: string }>`select object_id as id from hosted_code_files where object_id = any(${`{${held.join(',')}}`}::uuid[])`, { name: 'hosted_code.still_used' })).map((r) => r.id),
    )
    const gone = held.filter((id) => !kept.has(id))
    for (const id of gone) this.files.forget(id)
    return gone.length
  }

  get state(): { files: number; bytes: number; threads: number } {
    return { ...this.files.size, threads: this.words.running + this.graphs.running }
  }

  close(): void {
    this.words.close()
    this.graphs.close()
  }

  private async opened(orgId: string, repositoryIds: readonly string[], kind: 'index' | null): Promise<Map<string, Opened>> {
    const { db, keys } = this.o.env
    const files = await db.withOrg(
      orgId,
      async (tx: OrgTx) => {
        const out: Opened[] = []
        for (const file of await readFiles(tx, repositoryIds, kind)) out.push({ ...file, key: await openKey(keys, tx, file) })
        return out
      },
      { name: 'hosted_code.search_files' },
    )
    return new Map(files.map((file) => [`${file.repositoryId}:${file.kind}`, file]))
  }

  /** The file on this disk; null when it cannot be had. */
  private async local(orgId: string, file: Opened): Promise<LocalFile | null> {
    return (await this.files.load({ orgId, id: file.objectId, bytes: sealedSize(file.bytes) })) ? null : { id: file.objectId, path: this.files.pathOf(file.objectId), size: file.bytes, key: file.key }
  }

  private async withFile<A extends ThreadAsk>(orgId: string, file: Opened, threads: Threads, make: (local: LocalFile) => A | Promise<A>): Promise<Answered<A['do']>> {
    const { logger, metrics } = this.o.env
    const wanted: WantedFile = { orgId, id: file.objectId, bytes: sealedSize(file.bytes) }
    let problem: LoadProblem | ThreadProblem = 'gone'
    for (let attempt = 0; attempt < 2; attempt++) {
      metrics.loads.inc({ from: this.files.has(wanted) ? 'disk' : 'storage' })
      const failed = await this.files.load(wanted)
      if (failed) {
        problem = failed
        break
      }
      const answered = await this.files.using(file.objectId, async (path) => threads.ask(await make({ id: file.objectId, path, size: file.bytes, key: file.key })))
      if (answered && 'answer' in answered) return answered
      // It went from the disk before its turn came: fetched once more
      problem = answered?.problem ?? 'gone'
      if (problem === 'time') return { problem }
      if (answered && 'detail' in answered) logger.warn('A question to the code index failed', { event: 'hosted_code.question_failed', repository_id: file.repositoryId, detail: answered.detail })
      if (problem === 'failed' || problem === 'other_version') break
      this.files.forget(file.objectId)
    }
    logger.warn('A file of the code index cannot be read now', { event: 'hosted_code.not_readable', org_id: orgId, repository_id: file.repositoryId, kind: file.kind, reason: problem })
    if (problem === 'broken' || problem === 'lost' || problem === 'other_version') await this.askAgain(orgId, file, problem === 'other_version' ? DAY_MS : 10 * 60_000)
    return { problem: 'failed' }
  }

  /** No question will ever open it: it is made again, unless it is as young as `olderThanMs`, when the machine would only make the same one. */
  private async askAgain(orgId: string, file: Opened, olderThanMs: number): Promise<void> {
    const at = this.o.env.now()
    await this.o.env.db.withOrg(orgId, (tx) => askAgain(tx, file, new Date(at), new Date(at - olderThanMs)), { name: 'hosted_code.again' }).catch(() => undefined)
  }
}

function questionOf(ask: Exclude<CopyAsk, { do: 'uses' }>, file: LocalFile, until: number): ThreadAsk {
  if (ask.do === 'names') return { do: 'names', file, text: ask.text, limit: ask.limit, until }
  if (ask.do === 'file') return { do: 'file', file, path: ask.path, until }
  if (ask.do === 'paths') return { do: 'paths', file, question: ask.question, until }
  return { do: ask.do, file, query: ask.query, options: ask.options, until }
}
