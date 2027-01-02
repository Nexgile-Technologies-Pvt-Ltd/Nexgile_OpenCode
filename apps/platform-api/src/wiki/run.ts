/**
 * Writes the wiki of a repository, and keeps it up to date (docs/cloud/repository-wiki.md). One run reads the repository at the
 * commit that its default branch is at, and then:
 *
 * - without a wiki, with other readers or another language, or when a person asks for all of it: plans the pages with one question and
 *   writes them, each with a question and a check;
 * - else compares: lines that moved are put to their new place, and only the pages with lines that read otherwise are written again,
 *   and of them only those parts. What a person wrote stays, and is offered for a look.
 *
 * The plan is kept in the run and each page is saved as soon as it is there, so that a run goes on where it was when its program was
 * stopped, the database was away or the model did not answer. It works in slices of a few minutes (`workOn` is one), so that a
 * large repository does not hold a worker's place for an hour. Until a page is written the one of before stays, right at its own
 * commit. Before each question the most that it can cost is set aside, so a limit of money holds with several at the same time.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { isDbUnavailable, throughOutage } from '@nexgile/db'
import type { WikiProblem } from '@nexgile/platform-client'
import { fileOutline } from '@nexgile/shared/codebase-index/file-outline'
import type { Logger } from '../observability/logger.ts'
import { chooseFiles, folderOf, READ_LIMITS, rolesOf, type RepoFile } from './choose.ts'
import { changesOf, isToWrite, shortSha, type KeptPage, type PageChange } from './changes.ts'
import type { LineRange } from './lines.ts'
import { atCommit, partsAnew, wholeAnew, type FreshSection, type MergeSection } from './merge.ts'
import { isKeptFrom, ModelRefused, type ModelAnswer, type WikiModel, type WikiModels } from './model.ts'
import { objectIn, PLAN_LIMITS, planPages, productsIn, proposedPages, sizesFor, slugOf, treeOf, USUAL_SLUGS, freeSlug, FileFinder, type PlannedPage } from './plan.ts'
import { againQuestion, morePagesQuestion, pageQuestion, planQuestion, type Question } from './prompts.ts'
import { excerptsOf, saysSecret, withoutSecrets, type ReadFile } from './reading.ts'
import { effectiveSettings, filesForWiki, settingsAt, type Effective } from './settings.ts'
import { connected, headOf, openSource, SourceError, textAt, type Connected, type Source, type SourceEnv } from './source.ts'
import * as store from './store.ts'
import { pageOf } from './text.ts'
import { PageError, writtenBy } from './write-page.ts'

export const RUN_LIMITS = {
  pagesAtOnce: 3,
  /** Characters of code for one page. */
  pageChars: 90_000,
  /** Characters of the outlines of all files, for the plan. */
  outlineChars: 100_000,
  readmeChars: 12_000,
  planTokens: 12_000,
  /** So long one slice begins new pages. */
  sliceMs: 240_000,
  /** So many new files that no page has anything near are worth the question whether they need a page. */
  unplaced: 3,
  morePages: 3,
  /** Times in a row that something does not answer before the run ends. */
  failures: 6,
} as const

export interface WikiRunEnv extends SourceEnv {
  db: Db
  now: () => number
  log: Pick<Logger, 'info' | 'warn'>
  models: WikiModels
  limits?: Partial<Record<keyof typeof RUN_LIMITS, number>>
}

/** After so many failures in a row it is tried again so many minutes later. */
const PAUSES = [1, 2, 5, 10, 30]
const DAY_MS = 86_400_000
export const STOP_LOOK_MS = 3_000

type PageState = 'todo' | 'written' | 'same' | 'none' | 'failed'

interface PlannedWork extends PlannedPage {
  position: number
  /** The whole page, or only the parts whose code changed. */
  isWhole: boolean
  newFiles: string[]
  state: PageState
}

interface RunPlan {
  settings: Effective
  pages: PlannedWork[]
  /** All pages in their order with the one that each stands under; null: they stay as they are. */
  order: Array<{ slug: string; parent: string | null }> | null
  /** Pages that go when the others are there, because nobody planned them again. */
  isNewPlan: boolean
  /** New files that no page speaks of yet: they are new also the next time. */
  unplaced: string[]
  unread: { files: number; folders: string[] } | null
}

/** The run ends now, with or without its pages. */
class RunEnds extends Error {
  override readonly name = 'RunEnds'
  /** `againAt`: when it can go on, where that is known. */
  constructor(readonly problem: WikiProblem, readonly againAt: Date | null = null) {
    super(`The run ends: ${problem}`)
  }
}
/** Something does not answer now. `at`: when it may again (ms), when that is known. */
class RunWaits extends Error {
  override readonly name = 'RunWaits'
  constructor(
    readonly problem: WikiProblem,
    readonly at: number | null,
  ) {
    super(`The run waits: ${problem}`)
  }
}

export type SliceEnd = { goesOn: false } | { goesOn: true; at: Date }

export async function workOn(env: WikiRunEnv, orgId: string, runId: string, signal: AbortSignal): Promise<SliceEnd> {
  const now = () => new Date(env.now())
  const begun = await env.db.withOrg(orgId, (tx) => store.runBegins(tx, runId, now()), { name: 'wiki.run.begin' })
  if (!begun) return { goesOn: false }
  if (!begun.isTaken) return { goesOn: true, at: begun.freeAt }

  const stop = new AbortController()
  const watch = setInterval(() => {
    env.db.withOrg(orgId, (tx) => store.isStopAsked(tx, runId), { name: 'wiki.run.stop_look' }).then(
      (isAsked) => isAsked && stop.abort(),
      () => undefined,
    )
  }, STOP_LOOK_MS)
  watch.unref()
  const slice = new Slice(env, orgId, runId, AbortSignal.any([signal, stop.signal]), () => stop.signal.aborted)
  try {
    return await slice.work()
  } finally {
    clearInterval(watch)
  }
}

export const toMerge = (row: store.SectionRow): MergeSection => ({
  id: row.id, heading: row.heading, body: row.body, lines: row.lines, byHand: row.byHand, writtenBy: row.writtenBy, writtenAt: row.writtenAt, isRemoved: row.isRemoved,
  look: row.lookCommit && row.lookAt ? { commit: row.lookCommit, at: row.lookAt, offer: row.offer === null ? null : { body: row.offer, lines: row.offerLines ?? [] } } : null,
})
export const toPut = (sections: readonly MergeSection[]): store.SectionToPut[] => sections.map((section, position) => ({ ...section, position }))
const toKept = (page: store.PageRow, sections: readonly store.SectionRow[]): KeptPage => ({
  id: page.id, slug: page.slug, kind: page.kind, files: page.files,
  sections: sections.filter((section) => section.pageId === page.id).map((section) => ({ id: section.id, heading: section.heading, lines: section.lines, isByHand: section.byHand && !section.isRemoved, offer: section.offerLines })),
})

class Slice {
  private readonly began: number
  private readonly limits: Record<keyof typeof RUN_LIMITS, number>
  private asked: Promise<WikiModel> | null = null
  /** Questions of this run that wait for their answer. */
  private readonly going = new Set<Promise<unknown>>()
  constructor(
    private readonly env: WikiRunEnv,
    private readonly orgId: string,
    private readonly runId: string,
    private readonly signal: AbortSignal,
    private readonly isStopped: () => boolean,
  ) {
    this.began = env.now()
    this.limits = { ...RUN_LIMITS, ...env.limits }
  }

  private now(): Date {
    return new Date(this.env.now())
  }
  private tx<T>(name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> {
    return this.env.db.withOrg(this.orgId, run, { name: `wiki.${name}` })
  }
  /** What was paid for is not lost to a database that restarts. */
  private save<T>(name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> {
    return throughOutage(() => this.tx(name, run))
  }

  async work(): Promise<SliceEnd> {
    const { run, wiki, repository } = await this.tx('run.load', async (tx) => {
      const run = (await store.runById(tx, this.runId))!
      return { run, wiki: await store.wikiById(tx, run.repositoryId), repository: await store.repositoryById(tx, run.repositoryId) }
    })
    let plan = run.plan as unknown as RunPlan | null
    try {
      if (run.isStopAsked) throw new RunEnds('stopped')
      if (!wiki || !repository) throw new RunEnds('gone')
      const at = connected(this.env, this.orgId, repository)
      let commit = plan && run.commit ? await this.commitAt(at, run.commit) : null
      if (!commit) {
        plan = null
        commit = await headOf(at)
      }
      const source = await openSource(this.env, at, commit, () => this.signal.aborted)
      if (!plan) {
        const made = await this.plan(run, wiki, repository, at, source)
        plan = made.plan
        await this.save('run.plan', (tx) => store.runPlanned(tx, this.runId, { kind: made.kind, commit: source.commit, plan: made.plan, pages: made.plan.pages.length }))
      }
      const files = filesForWiki(source.files, plan.settings)
      const isWhole = await this.writePages(repository, source, files, plan)
      if (!isWhole) {
        const at = this.now()
        await this.save('run.pause', (tx) => store.runWaits(tx, this.runId, { until: () => at, problem: null }))
        return { goesOn: true, at }
      }
      await this.end(null, plan, { source, files })
      return { goesOn: false }
    } catch (err) {
      return await this.stumbled(err, run, plan)
    }
  }

  /** The commit that the run began with; null when the host does not have it any more. */
  private async commitAt(at: Connected, sha: string): Promise<{ commitSha: string; treeSha: string } | null> {
    return at.host.getCommit(at.ref, sha).catch(() => null)
  }

  // ── how it ends ───────────────────────────────────────────────────────────

  private async stumbled(err: unknown, run: store.RunRow, plan: RunPlan | null): Promise<SliceEnd> {
    // another program has the run now, or this one ends: whoever takes it next goes on
    if (this.signal.aborted && !this.isStopped()) throw err
    let problem: WikiProblem
    let at: number | null = null
    let isPassing = false
    let next: Date | null = null
    // somebody can have stopped it, or deleted the wiki, since it looked last
    if (this.isStopped() || (await this.tx('run.stop_look', (tx) => store.isStopAsked(tx, this.runId)).catch(() => false))) problem = 'stopped'
    else if (err instanceof RunEnds) [problem, next] = [err.problem, err.againAt]
    else if (err instanceof RunWaits) [problem, at, isPassing] = [err.problem, err.at, true]
    else if (err instanceof SourceError) [problem, at, isPassing] = [err.problem, err.retryAt ?? null, err.retryAt !== undefined]
    else if (err instanceof PageError) problem = err.problem
    else if (isDbUnavailable(err)) throw err
    else {
      // a mistake of ours: tried again a few times, and then the run says so instead of beginning for ever
      this.env.log.warn('The wiki of a repository could not be written', { event: 'wiki.run_failed', org_id: this.orgId, repository_id: run.repositoryId, run_id: this.runId, error: err instanceof Error ? err.name : 'unknown', detail: err instanceof Error ? err.message.slice(0, 200) : '' })
      problem = 'failed'
      isPassing = true
    }
    if (isPassing) {
      let goOnAt = this.now()
      const failures = await this.save('run.wait', (tx) =>
        store.runWaits(tx, this.runId, {
          problem,
          until: (failures) => {
            const pause = PAUSES[Math.min(failures, PAUSES.length) - 1]! * 60_000
            return (goOnAt = new Date(Math.min(Math.max(this.env.now() + pause, at ?? 0), this.env.now() + DAY_MS)))
          },
        }),
      )
      this.env.log.info('The wiki of a repository waits', { event: 'wiki.run_waits', org_id: this.orgId, repository_id: run.repositoryId, run_id: this.runId, problem, failures })
      if (failures <= this.limits.failures) return { goesOn: true, at: goOnAt }
    }
    await this.end(problem, plan, { next })
    return { goesOn: false }
  }

  /** Saves how far it came. Without `problem` everything was done, though a page may have failed. */
  private async end(problem: WikiProblem | null, plan: RunPlan | null, { source, files, next: againAt = null }: { source?: Source; files?: ReadonlyMap<string, RepoFile>; next?: Date | null } = {}): Promise<void> {
    const at = this.now()
    const ended = await this.save('run.end', async (tx) => {
      const { repositoryId } = (await store.runById(tx, this.runId)) ?? {}
      const wiki = repositoryId === undefined ? null : await store.wikiById(tx, repositoryId, true)
      const run = await store.runById(tx, this.runId)
      if (!run || run.endedAt) return null
      const pages = (run.plan as unknown as RunPlan | null)?.pages ?? []
      const open = pages.filter((page) => page.state === 'todo' || page.state === 'failed')
      if (wiki && plan && run.commit) {
        const order = plan.order
        if (order) await this.putInOrder(tx, run.repositoryId, order, plan.isNewPlan && open.length === 0)
        if (source && files) {
          // a new file that its page does not speak of yet, or that no page is near, is new also the next time
          const later = new Set([...plan.unplaced, ...open.flatMap((page) => page.newFiles)])
          await store.keepChecked(tx, run.repositoryId, {
            commit: source.commit, at, writtenFor: open.length === 0 || !plan.isNewPlan ? plan.settings.print : null,
            files: store.packFiles([...files.values()].filter((file) => !later.has(file.path))), unread: plan.unread,
            ...(run.kind === 'update' ? { update: { pages: run.written, of: (await store.pagesOf(tx, run.repositoryId)).length } } : {}),
          })
        }
      }
      const missing = problem ?? (open.length > 0 ? 'answer' : null)
      const state = problem === 'stopped' ? 'stopped' : missing === null ? 'done' : run.written > 0 || pages.some((page) => page.state === 'same') ? 'partly' : 'failed'
      if (!(await store.runEnds(tx, this.runId, { state, problem: missing, at }))) return null
      if (wiki?.isOn) {
        const next = againAt ? againAt : missing === 'limit' || missing === 'org_limit' ? store.monthOf(at).to : missing !== null && TOMORROW.has(missing) ? new Date(at.getTime() + DAY_MS) : null
        if (next) await store.lookAgain(tx, run.repositoryId, next, true)
      }
      return { ...run, state, problem: missing }
    })
    if (ended) {
      const { repositoryId, kind, state, problem: why, pages, written, costUsd } = ended
      this.env.log.info('The wiki of a repository was written', { event: 'wiki.run_ended', org_id: this.orgId, repository_id: repositoryId, run_id: this.runId, kind, state, problem: why, pages, written, cost_usd: costUsd })
    }
  }

  private async putInOrder(tx: OrgTx, repositoryId: string, order: NonNullable<RunPlan['order']>, dropsOthers: boolean): Promise<void> {
    const there = await store.pagesOf(tx, repositoryId)
    const places = new Map(order.map((page, i) => [page.slug, i]))
    const others = there.filter((page) => !places.has(page.slug))
    if (dropsOthers && others.length > 0) {
      const own = new Set((await store.sectionsOf(tx, others.map((page) => page.id))).filter((section) => section.byHand && !section.isRemoved).map((section) => section.pageId))
      // a page that somebody wrote on stays, whatever the plan says
      const gone = others.filter((page) => !own.has(page.id))
      await store.deletePages(tx, gone.map((page) => page.id))
      const goneIds = new Set(gone.map((page) => page.id))
      there.splice(0, there.length, ...there.filter((page) => !goneIds.has(page.id)))
    }
    const parents = new Map(order.map((page) => [page.slug, page.parent]))
    const slugs = new Set(there.map((page) => page.slug))
    const sorted = [...there].sort((a, b) => (places.get(a.slug) ?? order.length + a.position) - (places.get(b.slug) ?? order.length + b.position)).map((page) => {
      const parent = parents.has(page.slug) ? parents.get(page.slug)! : page.parent
      return { ...page, parent: parent !== null && slugs.has(parent) ? parent : null }
    })
    for (const [position, page] of treeOf(sorted).entries()) await store.movePage(tx, page.id, { parent: page.parent, position })
  }

  // ── asking the model ──────────────────────────────────────────────────────

  private model(): Promise<WikiModel> {
    return (this.asked ??= (async () => {
      const { wanted, repositoryIds } = await this.tx('run.model', async (tx) => {
        const run = await store.runById(tx, this.runId)
        return { wanted: run ? ((await store.wikiById(tx, run.repositoryId))?.model ?? null) : null, repositoryIds: run ? [run.repositoryId] : [] }
      })
      const model = await this.env.models.of(this.orgId, wanted, { repositoryIds })
      if (!model) throw new RunEnds('no_model')
      return model
    })())
  }

  private readonly ask = async (question: Question, maxTokens: number): Promise<ModelAnswer> => {
    const model = await this.model()
    this.signal.throwIfAborted()
    const upTo = (usd: number) => Math.ceil(usd * 1_000_000) / 1_000_000
    let aside = upTo(model.mostUsd(question, maxTokens))
    const setAside = (usd = aside) =>
      this.save('money.aside', async (tx) => {
        const run = await store.runById(tx, this.runId)
        const wiki = run && (await store.wikiById(tx, run.repositoryId))
        if (!run || !wiki) return 'gone' as const
        return store.setAside(tx, run, usd, { wiki: wiki.monthlyUsd, all: (await store.orgSettings(tx)).monthlyUsd }, this.now())
      })
    let refused = await setAside()
    // what is set aside for the questions beside this one is mostly not spent: when they are paid there may be room
    while ((refused === 'limit' || refused === 'org_limit') && this.going.size > 0) {
      await Promise.race(this.going)
      this.signal.throwIfAborted()
      refused = await setAside()
    }
    if (refused) throw new RunEnds(refused)
    const pay = (usd: number, tokensIn = 0, tokensOut = 0) => this.save('money.paid', (tx) => store.paid(tx, this.runId, { aside, usd, tokensIn, tokensOut, model: model.name }))
    let isPaid = () => {}
    const going = new Promise<void>((resolve) => (isPaid = resolve))
    this.going.add(going)
    try {
      const answer = await model.ask(question, {
        signal: this.signal, maxTokens,
        mayCost: async (usd) => {
          const more = Math.max(0, upTo(usd - aside))
          if (await setAside(more)) return false
          aside = upTo(aside + more)
          return true
        },
      })
      await pay(answer.usd, answer.tokensIn, answer.tokensOut)
      return answer
    } catch (err) {
      if (!(err instanceof ModelRefused)) throw err
      await pay(err.usd)
      this.signal.throwIfAborted()
      if (err.isPassing) throw new RunWaits(err.problem, null)
      // it is about this one page
      if (err.problem === 'answer') throw new PageError('answer')
      throw new RunEnds(err.problem, err.againAt)
    } finally {
      this.going.delete(going)
      isPaid()
    }
  }

  // ── which pages ───────────────────────────────────────────────────────────

  private async plan(run: store.RunRow, wiki: store.WikiRow, repository: store.RepositoryRow, at: Connected, source: Source): Promise<{ kind: store.RunKind; plan: RunPlan }> {
    const settings = await settingsAt((path, maxBytes) => textAt(at, source.commit, path, maxBytes), wiki)
    await this.save('file', (tx) => store.keepFile(tx, repository.id, settings.file, settings.folder))
    const files = filesForWiki(source.files, settings)
    // CTL-13: a file that a rule for messages names is none for a model
    const model = files.size === 0 ? null : await this.model().catch((err: unknown) => {
      if (err instanceof RunEnds) return null
      throw err
    })
    if (model) for (const path of [...files.keys()]) if (isKeptFrom(model, path)) files.delete(path)
    if (files.size === 0) throw new RunEnds('empty')
    const { pages, sections, before } = await this.tx('pages', async (tx) => {
      const pages = await store.pagesOf(tx, repository.id)
      return { pages, sections: await store.sectionsOf(tx, pages.map((page) => page.id)), before: await store.filesOf(tx, repository.id) }
    })
    const isNewPlan = run.kind === 'all' || pages.length === 0 || wiki.writtenFor !== settings.print
    const chosen = chooseFiles([...files.values()])
    const kind: store.RunKind = run.kind === 'all' ? 'all' : pages.length === 0 || wiki.writtenFor === null ? 'first' : isNewPlan ? 'all' : 'update'

    const changes = await changesOf({ pages: pages.map((page) => toKept(page, sections)), now: files, before: before ?? new Map([...files.values()].map((file) => [file.path, shortSha(file.sha)])), read: async (path) => (await source.read(path))?.lines ?? null })
    const stands = (change: PageChange) => pages.find((page) => page.id === change.page.id)!.writtenFor === settings.print && run.kind !== 'all'
    const again = (change: PageChange, position: number): PlannedWork => {
      const { slug, parent, kind, title, about, files } = pages.find((page) => page.id === change.page.id)!
      return { slug, parent, kind, title, about, files, position, isWhole: false, newFiles: change.newFiles, state: 'todo' }
    }

    let work: PlannedWork[]
    let order: RunPlan['order'] = null
    let unplaced: string[] = []
    if (isNewPlan) {
      const planned = await this.newPlan(repository, source, files, chosen, settings, pages)
      order = planned.map(({ slug, parent }) => ({ slug, parent }))
      work = planned.flatMap((page, position): PlannedWork[] => {
        const change = changes.pages.find((one) => one.page.slug === page.slug)
        if (change && stands(change)) return isToWrite(change) ? [again(change, position)] : []
        return [{ ...page, position, isWhole: true, newFiles: [], state: 'todo' }]
      })
    } else {
      work = changes.pages.filter(isToWrite).map((change) => again(change, pages.findIndex((page) => page.id === change.page.id)))
      if (changes.unplaced.length >= this.limits.unplaced) {
        const more = await this.morePages(repository, source, files, changes.unplaced, settings, pages)
        const tree = treeOf([...pages.map(({ slug, parent }) => ({ slug, parent })), ...more.map(({ slug, parent }) => ({ slug, parent }))])
        if (more.length > 0) order = tree
        work.push(...more.map((page): PlannedWork => ({ ...page, position: tree.findIndex((one) => one.slug === page.slug), isWhole: true, newFiles: [], state: 'todo' })))
      } else unplaced = changes.unplaced
    }
    // what nobody has to write again holds for this commit, once its lines are where they are now
    const written = new Set(work.map((page) => page.slug))
    await this.holdPages(changes.pages.filter((change) => !written.has(change.page.slug) && (!isNewPlan || stands(change))), pages, sections, source.commit)
    return { kind, plan: { settings, pages: work, order, isNewPlan, unplaced, unread: chosen.unread } }
  }

  private async holdPages(changes: readonly PageChange[], pages: readonly store.PageRow[], sections: readonly store.SectionRow[], commit: string): Promise<void> {
    const at = this.now()
    const moved = changes.flatMap((change) => {
      const page = pages.find((one) => one.id === change.page.id)!
      const before = sections.filter((section) => section.pageId === page.id).map(toMerge)
      const after = before.map((section) => atCommit(section, change.sections.find((one) => one.id === section.id), { sha: commit, before: page.commit, at }))
      const isSame = JSON.stringify(after) === JSON.stringify(before)
      return isSame ? [] : [{ page, after, hasNewText: after.some((section, i) => section.body !== before[i]!.body || section.look?.offer?.body !== before[i]!.look?.offer?.body) }]
    })
    const others = changes.map((change) => change.page.id).filter((id) => !moved.some((one) => one.page.id === id))
    await this.save('pages.hold', (tx) => store.pagesHold(tx, others, commit, at))
    for (const { page, after, hasNewText } of moved) {
      await this.save('page.move', async (tx) => {
        const now = await store.pageBySlug(tx, (await store.runById(tx, this.runId))!.repositoryId, page.slug, true)
        // somebody changed it in this moment: its lines are looked at again with the next push
        if (!now || now.version !== page.version) return
        await store.putSections(tx, page.id, toPut(after))
        await store.pageChanged(tx, page.id, { commit, at, isWritten: false, hasNewText })
      })
    }
  }

  private async outlines(source: Source, files: readonly RepoFile[], maxChars: number): Promise<Array<{ path: string; text: string }>> {
    const each = Math.max(80, Math.min(400, Math.floor(maxChars / Math.max(1, files.length))))
    const out: Array<{ path: string; text: string }> = []
    // a part at a time: their texts together are more than has to be in memory
    for (let i = 0; i < files.length; i += 60) {
      const part = files.slice(i, i + 60)
      const read = await source.readAll(part.map((file) => file.path))
      read.forEach((file, k) => out.push({ path: part[k]!.path, text: file ? fileOutline(file.path, withoutSecrets(file.lines).join('\n'), each).replace(/\s+/g, ' ').trim() : '' }))
    }
    return out
  }

  private async newPlan(repository: store.RepositoryRow, source: Source, files: ReadonlyMap<string, RepoFile>, chosen: ReturnType<typeof chooseFiles>, settings: Effective, before: readonly store.PageRow[]): Promise<PlannedPage[]> {
    await this.model()
    const readmes = chosen.files.filter((file) => rolesOf(file.path).has('readme') || rolesOf(file.path).has('manifest')).slice(0, 3)
    const readme = excerptsOf((await source.readAll(readmes.map((file) => file.path))).filter((file): file is ReadFile => file !== null), this.limits.readmeChars)
    const outlines = await this.outlines(source, chosen.files, this.limits.outlineChars)
    const { flows, areas } = sizesFor(files.size)
    const question = planQuestion({ repository: repository.fullName, reader: settings.reader, chosen, files: files.size, outlines, readme, flows, areas, before })
    let proposed: ReturnType<typeof proposedPages> = null
    // an answer that cannot be read twice is no reason to have no wiki: the usual pages are made from what each file is
    for (let attempt = 0; attempt < 2 && proposed === null; attempt++) {
      try {
        proposed = proposedPages((await this.ask(question, this.limits.planTokens)).text)
      } catch (err) {
        if (!(err instanceof PageError)) throw err
      }
    }
    return planPages({ files: [...files.values()], chosen, language: settings.reader.language, proposed: proposed?.filter((page) => !saysSecret(`${page.title}\n${page.about}`)) ?? null, wanted: settings.pages, before })
  }

  /** Pages for new files that none of the pages has anything near. */
  private async morePages(repository: store.RepositoryRow, source: Source, files: ReadonlyMap<string, RepoFile>, unplaced: readonly string[], settings: Effective, before: readonly store.PageRow[]): Promise<PlannedPage[]> {
    // who named the pages wants these and no others
    if (settings.pages) return []
    const fresh = chooseFiles(unplaced.map((path) => files.get(path)!), 120).files
    const question = morePagesQuestion({ repository: repository.fullName, reader: settings.reader, pages: before, outlines: await this.outlines(source, fresh, this.limits.outlineChars / 3), max: this.limits.morePages })
    let answer = ''
    try {
      answer = (await this.ask(question, this.limits.planTokens)).text
    } catch (err) {
      if (!(err instanceof PageError)) throw err
    }
    const finder = new FileFinder([...files.values()])
    const taken = new Set([...before.map((page) => page.slug), ...Object.values(USUAL_SLUGS)])
    const parentOf = (kind: 'flow' | 'area') => before.find((page) => page.kind === (kind === 'flow' ? 'flows' : 'parts'))?.slug ?? null
    return (proposedPages(answer) ?? []).slice(0, this.limits.morePages).flatMap((page): PlannedPage[] => {
      const named = finder.all(page.files, PLAN_LIMITS.pageFiles)
      if ((page.kind !== 'flow' && page.kind !== 'area') || page.title === '' || named.length === 0 || saysSecret(`${page.title}\n${page.about}`) || before.some((one) => slugOf(one.title) === slugOf(page.title))) return []
      const slug = freeSlug(page.title, taken)
      taken.add(slug)
      return [{ slug, parent: parentOf(page.kind), kind: page.kind, title: page.title, about: page.about, files: named }]
    })
  }

  // ── writing them ──────────────────────────────────────────────────────────

  /** False when this slice's time is over before all pages are there. */
  private async writePages(repository: store.RepositoryRow, source: Source, files: ReadonlyMap<string, RepoFile>, plan: RunPlan): Promise<boolean> {
    let failed: { err: unknown } | null = null
    const waiting = plan.pages.map((page, place) => ({ page, place })).filter(({ page }) => page.state === 'todo')
    // the first page first: whoever waits reads it
    const work = async () => {
      while (failed === null && this.env.now() - this.began < this.limits.sliceMs) {
        const next = waiting.shift()
        if (!next) return
        try {
          const state = await this.writePage(repository, source, files, plan, next.page, next.place).catch((err: unknown) => {
            if (err instanceof PageError) return 'failed' as const
            throw err
          })
          next.page.state = state
          if (state === 'failed') await this.save('run.page_failed', (tx) => store.runPageEnds(tx, this.runId, next.place, 'failed', false))
        } catch (err) {
          failed ??= { err }
        }
      }
    }
    await Promise.all(Array.from({ length: this.limits.pagesAtOnce }, work))
    if (failed) throw (failed as { err: unknown }).err
    return waiting.length === 0
  }

  private async writePage(repository: store.RepositoryRow, source: Source, files: ReadonlyMap<string, RepoFile>, plan: RunPlan, page: PlannedWork, place: number): Promise<PageState> {
    this.signal.throwIfAborted()
    const { settings } = plan
    const load = () =>
      this.tx('page.load', async (tx) => {
        const row = await store.pageBySlug(tx, repository.id, page.slug)
        return row && { page: row, sections: await store.sectionsOf(tx, [row.id]) }
      })
    type Snapshot = NonNullable<Awaited<ReturnType<typeof load>>>
    const compare = async ({ page: row, sections }: Snapshot): Promise<PageChange> => {
      const kept = toKept(row, sections)
      const { pages } = await changesOf({ pages: [kept], now: files, before: new Map([...files.values()].map((file) => [file.path, ''])), read: async (path) => (await source.read(path))?.lines ?? null })
      const change = pages[0]!
      change.newFiles = page.newFiles.filter((path) => files.has(path))
      return change
    }
    const others = await this.tx('page.others', (tx) => store.pagesOf(tx, repository.id))
    const titles = [...new Map([...others, ...plan.pages].filter((one) => one.slug !== page.slug).map((one) => [one.slug, one])).values()]

    let snapshot = await load()
    // somebody deleted the page or the wiki while the run went on
    if (!snapshot && !page.isWhole) return this.pageEnds(place, 'none')
    let change = snapshot && (await compare(snapshot))
    let fresh: FreshSection[] | null = []
    let isAsked = false
    if (page.isWhole) {
      isAsked = true
      const read = (await source.readAll(page.files.filter((path) => files.has(path)))).filter((file): file is ReadFile => file !== null && file.lines.length > 0)
      if (read.length === 0) return this.pageEnds(place, 'none', snapshot)
      const seen = { files: read, excerpts: excerptsOf(read, this.limits.pageChars) }
      const byHand = (snapshot?.sections ?? []).filter((section) => section.byHand).map((section) => ({ heading: section.heading, text: section.isRemoved ? '(taken away: say nothing about it)' : section.body }))
      fresh = await writtenBy(this.ask, (complaint) => pageQuestion({ repository: repository.fullName, reader: settings.reader, page, others: titles, files: seen.excerpts, byHand, ...(complaint ? { complaint } : {}) }), seen, settings.reader.language, page.kind === 'overview' ? { mustName: productsIn(read).map(folderOf) } : undefined)
    } else if (isToWrite(change!)) {
      isAsked = true
      fresh = await this.partsOf(repository, source, files, settings, page, snapshot!, change!)
    }

    const at = this.now()
    for (;;) {
      const [current, against] = [snapshot, change]
      const state = await this.save('page.save', async (tx): Promise<PageState | null> => {
        const now = await store.pageBySlug(tx, repository.id, page.slug, true)
        // a person changed it while the model wrote: what they did is compared again
        if ((now?.version ?? null) !== (current?.page.version ?? null)) return null
        const wiki = await store.wikiById(tx, repository.id)
        if (!wiki) return 'none'
        const commit = { sha: source.commit, before: now?.commit ?? source.commit, at }
        const look = new Set(against?.byHand ?? [])
        const sections = (current?.sections ?? []).map(toMerge).map((section) => atCommit(section, against?.sections.find((one) => one.id === section.id), commit, look.has(section.id)))
        const parts = page.isWhole ? wholeAnew(sections, fresh ?? [], at) : partsAnew(sections, new Set(against!.again), fresh ?? [], at)
        const state: PageState = !parts.some((section) => !section.isRemoved) ? 'none' : isAsked && fresh !== null ? 'written' : 'same'
        if (state === 'none') {
          if (now) await store.deletePages(tx, [now.id])
        } else {
          const id = now && !page.isWhole ? now.id : await store.putPage(tx, repository.id, page, source.commit, settings.print, at)
          if (now && !page.isWhole) {
            const used = [...now.files.filter((path) => files.has(path)), ...page.newFiles, ...parts.flatMap((section) => section.lines.map((kept) => kept.path))]
            await store.pageChanged(tx, id, { commit: source.commit, at, isWritten: state === 'written', hasNewText: true, files: [...new Set(used)].slice(0, 100) })
          }
          await store.putSections(tx, id, toPut(parts))
        }
        await store.runPageEnds(tx, this.runId, place, state, state === 'written')
        return state
      })
      if (state) return state
      snapshot = await load()
      if (!snapshot && !page.isWhole) return this.pageEnds(place, 'none')
      change = snapshot && (await compare(snapshot))
    }
  }

  private async pageEnds(place: number, state: PageState, snapshot: { page: store.PageRow; sections: readonly store.SectionRow[] } | null = null): Promise<PageState> {
    await this.save('page.ends', async (tx) => {
      // a page without any file left goes, unless a person wrote on it
      if (state === 'none' && snapshot && !snapshot.sections.some((section) => section.byHand && !section.isRemoved)) await store.deletePages(tx, [snapshot.page.id])
      await store.runPageEnds(tx, this.runId, place, state, false)
    })
    return state
  }

  /** The parts whose code changed, written again; null when nothing has to change. */
  private async partsOf(repository: store.RepositoryRow, source: Source, files: ReadonlyMap<string, RepoFile>, settings: Effective, page: PlannedWork, { sections }: { sections: readonly store.SectionRow[] }, change: PageChange): Promise<FreshSection[] | null> {
    const again = change.again.map((id) => ({ section: sections.find((one) => one.id === id)!, change: change.sections.find((one) => one.id === id)! }))
    const wanted = new Map<string, Array<{ from: number; to: number }>>()
    const want = ({ path, from, to }: LineRange) => void wanted.set(path, [...(wanted.get(path) ?? []), { from, to }])
    for (const one of again) for (const range of [...one.change.changed, ...one.change.lines]) want(range)
    for (const path of change.newFiles) if (!wanted.has(path)) wanted.set(path, [])
    // the files of the changed lines first, then the rest of the page while there is room
    const paths = [...new Set([...wanted.keys(), ...page.files])].filter((path) => files.has(path)).slice(0, PLAN_LIMITS.ownPageFiles)
    const read = (await source.readAll(paths)).filter((file): file is ReadFile => file !== null && file.lines.length > 0)
    // all the code of these parts is gone
    if (read.length === 0) return []
    const seen = { files: read, excerpts: excerptsOf(read, this.limits.pageChars, wanted) }
    const isGone = again.length > 0 && again.every((one) => one.change.changed.every((range) => !files.has(range.path)) && one.change.lines.length === 0)
    const text = pageOf(sections.filter((section) => !section.isRemoved).map((section) => ({ heading: section.heading, text: section.body })))
    const question = (complaint?: string) =>
      againQuestion({
        repository: repository.fullName, reader: settings.reader, page, text, newFiles: change.newFiles, files: seen.excerpts,
        again: again.map((one) => ({ heading: one.section.heading, changed: one.change.changed, isByHand: one.section.byHand })), ...(complaint ? { complaint } : {}),
      })
    const fresh = await writtenBy(this.ask, question, seen, settings.reader.language, page.kind === 'overview' ? { mustName: [] } : undefined)
    if (fresh !== null || again.length === 0) return fresh
    // "nothing": believed when the code is gone, or when only a person's part is concerned
    if (isGone || again.every((one) => one.section.byHand)) return []
    throw new PageError('answer')
  }
}

/** What somebody may have put right by tomorrow, or what passes. */
const TOMORROW: ReadonlySet<WikiProblem> = new Set(['busy', 'host', 'host_access', 'credentials', 'balance', 'model', 'no_model'])

/** The settings as they are without looking into the repository, for the page. */
export const settingsNow = (wiki: store.WikiRow): Effective => effectiveSettings(wiki, null)
export { READ_LIMITS }
