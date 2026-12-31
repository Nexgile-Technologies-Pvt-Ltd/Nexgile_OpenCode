/**
 * The long runs of the walk (WLK-4): three projects of one organisation get their pages written from the code at the same time, up to six
 * branches in each (WHL-3), while forty people work. One run is in the very large product, below a feature that somebody moves in the
 * middle. The played agent (agent.ts) writes a page after the other. At the end a person takes the pages over, and each is there once.
 */
import type { SQL } from 'bun'
import type { PagesToTake, PageTake, PageToTake, RecoveryAreaPage, RecoveryRun, RecoveryTree } from '@nexgile/platform-client'
import { createAuditSink } from '../../../apps/platform-api/src/audit/sink.ts'
import { assignPlan } from '../../../apps/platform-api/src/modules/usage/plans.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../../apps/platform-api/src/specs/store.ts'
import { allTitles, families, madeUpRepository, runWithTree, type MadeFeature } from '../../../apps/platform-api/test/helpers/tree-run.ts'
import type { OrgsWorld, Person } from '../../../apps/platform-api/test/helpers/two-orgs.ts'
import { addressOf, type Walker } from './people.ts'
import type { Product } from './product.ts'

/** How many branches of one run write at the same time at most. */
const BRANCHES = 6
/** How often somebody who waits for a run looks at its page. */
const LOOK_MS = 10_000
/** The same while the pages that they took over are made, and how long that may take. */
const TAKE_LOOK_MS = 1_000
const MOST_TAKE_MS = 300_000

export interface LongRun {
  name: string
  orgId: string
  projectId: string
  runId: string
  /** The features that get a page and a design each. */
  titles: string[]
  /** The feature that all of them go below; null: the top. */
  under: string | null
  /** Where somebody moves that feature to while the pages are written. */
  movesTo: string | null
}

/** Two pages for each new feature: the feature and its design. */
export const pagesOf = (run: Pick<LongRun, 'titles'>): number => run.titles.length * 2

/** `count` features, in groups of five as a product has them, or of two when there are few: each group is work for one branch. */
export function familiesOf(count: number): MadeFeature[] {
  const inGroup = count >= 20 ? 5 : 2
  return families(Math.max(1, Math.round(count / inGroup)), inGroup - 1)
}

/** How long the played agent needs for a page, so that the longest run works for about `ms`. */
export const pageMsFor = (runs: ReadonlyArray<Pick<LongRun, 'titles'>>, ms: number): number => Math.round(ms / Math.max(1, ...runs.map((run) => Math.ceil(pagesOf(run) / BRANCHES))))

/** Makes three runs whose trees wait for a person: one in the product, below its first feature, and two in projects of their own. */
export async function planRuns(w: OrgsWorld, input: { product: Product; owner: Person; admin: Person; features: number }): Promise<LongRun[]> {
  const { product, owner, admin, features } = input
  const { orgId } = product
  const by = { userId: owner.userId, source: 'person' as const }
  const context: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: Date.now }
  // the usual plan lets three workspaces run, and so three branches
  await assignPlan({ db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) }, { org: orgId, planId: 'default', overrides: { 'runners.running.max': 100 }, operator: 'the walk' })
  const repository = await madeUpRepository(w.t.admin, { orgId, by: owner.userId, name: 'acme-walk/product' })
  const under = product.featureIds.find((id) => product.parentOf.get(id) === null)!
  const beside = product.featureIds.find((id) => id !== under && product.parentOf.get(id) === null)!
  for (const id of [under, beside]) product.held.add(id)
  const [parent] = await w.t.admin<Array<{ title: string }>>`select title from spec_documents where id = ${under}`
  const inOrg = <T>(work: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(orgId, work, { userId: owner.userId })
  const run = { by, startedBy: admin.userId, gitRepositoryId: repository.id, repository: repository.fullName, budgetUsd: 1_000 }

  const inProduct = familiesOf(features)
  const first = await inOrg((tx) => runWithTree(tx, context, { ...run, projectId: product.projectId, features: [{ code: 'WALK', name: parent!.title, documentId: under, files: 20, parts: inProduct }] }))
  const runs: LongRun[] = [{ name: 'the very large product', orgId, projectId: product.projectId, runId: first.runId, titles: allTitles(inProduct), under, movesTo: beside }]
  for (const n of [1, 2]) {
    const own = familiesOf(Math.max(2, Math.round(features / 2)))
    const made = await inOrg(async (tx) => {
      const project = await createProject(tx, context, by, { name: `Another product ${n}`, key: `MORE${n}`, description: 'Made up', visibility: 'private' })
      await putMember(tx, context, by, project.id, admin.userId, 'admin')
      return { projectId: project.id, ...(await runWithTree(tx, context, { ...run, projectId: project.id, features: own })) }
    })
    runs.push({ name: `another product ${n}`, orgId, projectId: made.projectId, runId: made.runId, titles: allTitles(own), under: null, movesTo: null })
  }
  return runs
}

export interface RunEnded {
  name: string
  state: string
  /** Seconds from the approval to the end. */
  seconds: number
  pages: number
  /** How many branches wrote at the same moment, at most. */
  most: number
}

/** The person whose runs these are: approves the trees, looks at each run now and then, and takes its pages over at the end. */
export class RunWatcher {
  private readonly began = new Map<string, number>()
  private readonly most = new Map<string, number>()
  readonly ended: RunEnded[] = []
  /** What was not as it has to be. */
  readonly problems: string[] = []

  constructor(private readonly walker: Walker, readonly runs: readonly LongRun[]) {}

  private readonly at = (run: LongRun) => ({ orgId: run.orgId, projectId: run.projectId, runId: run.runId })

  async approve(): Promise<void> {
    for (const run of this.runs) {
      const tree = await this.walker.ask<RecoveryTree>('specs.recovery.tree.get', 'GET', addressOf('specs.recovery.tree.get', this.at(run)))
      const answer = await this.walker.ask('specs.recovery.tree.approve', 'POST', addressOf('specs.recovery.tree.approve', this.at(run)), { body: { version: tree?.body.version ?? 1 } })
      if (answer?.status !== 200) throw new Error(`the tree of ${run.name} was not approved: ${answer?.status} ${JSON.stringify(answer?.body).slice(0, 300)}`)
      this.began.set(run.runId, performance.now())
    }
  }

  /** Looks at the runs until all of them ended, or until `mostMs` are over. */
  async follow(mostMs: number): Promise<void> {
    const until = performance.now() + mostMs
    const open = new Set(this.runs)
    while (open.size > 0 && performance.now() < until) {
      for (const run of [...open]) {
        const now = await this.walker.ask<RecoveryRun>('specs.recovery.get', 'GET', addressOf('specs.recovery.get', this.at(run)))
        const areas = await this.walker.ask<RecoveryAreaPage>('specs.recovery.areas', 'GET', addressOf('specs.recovery.areas', this.at(run)))
        const pages = await this.pages(run)
        if (now?.status !== 200 || areas?.status !== 200) continue
        this.most.set(run.runId, Math.max(this.most.get(run.runId) ?? 0, areas.body.items.filter((one) => one.state === 'running').length))
        const { state } = now.body
        if (state === 'running') continue
        open.delete(run)
        this.ended.push({ name: run.name, state, seconds: Math.round((performance.now() - this.began.get(run.runId)!) / 1_000), pages: pages.length, most: this.most.get(run.runId)! })
        if (state !== 'done') this.problems.push(`${run.name} is ${state} (${now.body.pause ?? 'no reason'})`)
      }
      if (open.size > 0) await Bun.sleep(Math.min(LOOK_MS, Math.max(0, until - performance.now())))
    }
    for (const run of open) this.problems.push(`${run.name} did not end`)
  }

  private async pages(run: LongRun): Promise<PageToTake[]> {
    const answer = await this.walker.ask<PagesToTake>('specs.pagesToTake.ofRun', 'GET', addressOf('specs.pagesToTake.ofRun', this.at(run)))
    return answer?.status === 200 ? answer.body.items : []
  }

  /**
   * Takes over every page that waits: those without a flag with one press (BIG-3), and then one by one the ones that somebody reads first, in the
   * order of the list, a feature after the one that it goes below.
   */
  async takeOver(): Promise<number> {
    let taken = 0
    for (const run of this.runs) {
      const clean = (await this.pages(run)).filter((one) => one.state === 'waits' && one.flag === null && !one.oneByOne)
      if (clean.length > 0) taken += await this.press(run, clean)
      for (const page of (await this.pages(run)).filter((one) => one.state === 'waits')) {
        const answer = await this.walker.ask('specs.agentChats.apply', 'POST', addressOf('specs.agentChats.apply', { orgId: run.orgId, chatId: page.chatId!, messageId: page.messageId }), { body: { proposalId: page.proposalId } })
        if (answer?.status === 200) taken++
        else this.problems.push(`${page.title} of ${run.name} was not taken over: ${answer?.status} ${JSON.stringify(answer?.body).slice(0, 200)}`)
      }
    }
    return taken
  }

  private async press(run: LongRun, pages: readonly PageToTake[]): Promise<number> {
    const at = { orgId: run.orgId, projectId: run.projectId }
    const pressed = await this.walker.ask<PageTake>('specs.pageTakes.create', 'POST', addressOf('specs.pageTakes.create', at), { body: { of: { runId: run.runId }, pages: pages.map(({ messageId, proposalId }) => ({ messageId, proposalId })) } })
    if (!pressed || pressed.status >= 300) {
      this.problems.push(`the pages of ${run.name} were not taken over: ${pressed?.status} ${JSON.stringify(pressed?.body).slice(0, 200)}`)
      return 0
    }
    let take = pressed.body
    const until = performance.now() + MOST_TAKE_MS
    while (take.state === 'working' && performance.now() < until) {
      await Bun.sleep(TAKE_LOOK_MS)
      const now = await this.walker.ask<PageTake>('specs.pageTakes.get', 'GET', addressOf('specs.pageTakes.get', { ...at, takeId: take.id }))
      if (now?.status === 200) take = now.body
    }
    if (take.state !== 'done') this.problems.push(`the pages of ${run.name} are still ${take.state} after ${MOST_TAKE_MS / 1_000} s`)
    for (const one of take.pages) if (one.state === 'failed') this.problems.push(`${one.title} of ${run.name} was not taken over: ${JSON.stringify(one.problem)}`)
    return take.counts.taken
  }
}

/** What is wrong with the pages of the runs: each feature has one page and one design, written once, and is where the tree says. */
export async function checkRuns(sql: SQL, runs: readonly LongRun[]): Promise<{ missing: string[]; doubled: string[]; misplaced: string[] }> {
  const out = { missing: [] as string[], doubled: [] as string[], misplaced: [] as string[] }
  for (const run of runs) {
    const drafts = await sql<Array<{ title: string; kind: string }>>`select title, kind from recovery_documents where run_id = ${run.runId}`
    const pages = await sql<Array<{ id: string; title: string; kind: string; parentId: string | null }>>`
      select id, title, kind, parent_id as "parentId" from spec_documents where project_id = ${run.projectId} and kind in ('feature', 'system_design') and title like 'Doing %'`
    const parentOf = new Map(pages.map((one) => [one.id, one.parentId]))
    for (const title of run.titles) {
      for (const [kind, name] of [['feature', title], ['system_design', `${title} design`]] as const) {
        const [drafted, made] = [drafts, pages].map((all) => all.filter((one) => one.kind === kind && one.title === name).length)
        if (drafted === 0 || made === 0) out.missing.push(`${name} of ${run.name}${drafted === 0 ? '' : ', which was written and is not there'}`)
        if (drafted! > 1 || made! > 1) out.doubled.push(`${name} of ${run.name}: written ${drafted} times, there ${made} times`)
      }
      const page = pages.find((one) => one.kind === 'feature' && one.title === title)
      let at = page?.parentId ?? null
      while (at !== null && at !== run.under && parentOf.has(at)) at = parentOf.get(at)!
      if (page && at !== run.under) out.misplaced.push(`${title} of ${run.name}`)
    }
  }
  return out
}
