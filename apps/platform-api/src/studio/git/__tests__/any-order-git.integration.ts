/**
 * A project and its folder in Git, in any order (STU-11, docs/agents/git.md).
 *
 * People save in Studio, also on a version that is not the newest any more, and restore old versions. Others push to the branch and to the
 * branch of the pull request, now and then with force, and GitHub does not always tell of it. Requests are merged in each way of GitHub,
 * and closed.
 * Meanwhile the job works, and at any of its calls to the host it can fail, somebody can save or push, or it can stand still for so long
 * that another job takes over, and go on after that. All of it in random order, and nothing may be lost:
 *
 *   - Each value that somebody wrote stands at its place in the end, unless somebody who had seen it wrote another one there, or a person
 *     decided against it. Two people who wrote at one place without knowing of each other are asked, always, and nobody else is.
 *   - The folder has the bytes of the newest version. Each commit of Studio has those of the version that it names, and changes something.
 *   - Commits of people stay in the branch, and so do all files that no package has.
 *   - One request at a time is open, and whoever answers what the page asks gets the two in step.
 *
 * Each run has a number. To repeat one: `ANY_ORDER=17 bun run test:platform studio/git/__tests__/any-order`; to try more:
 * `ANY_ORDER=1000-1200`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { STUDIO_GIT_DECISIONS, StudioPackage, StudioSaved, StudioVersionList, type StudioGitConnection, type StudioGitTake } from '@nexgile/platform-client'
import { WEBHOOK_JOB } from '../../../modules/git/github/webhooks.ts'
import { randomOf, type Random } from '../../../../test/helpers/random.ts'
import { LEASE_SECONDS } from '../links.ts'
import { syncProject } from '../sync.ts'
import { FILES, GONE, join, KEYS, same, sideOf, textOf, Words, type Side, type Spots, type Values } from './any-order-git-model.ts'
import { gitWorld, hostWith, REPO, type GitWorld } from './git-world.ts'

const [FIRST = 1, LAST = process.env.ANY_ORDER ? FIRST : 5] = (process.env.ANY_ORDER ?? '').split('-').filter(Boolean).map(Number)
const STEPS = 22

/** What happens at one call of the job to the host. */
type Fault = 'fails before' | 'fails after' | 'somebody before' | 'somebody after' | 'stands still before' | 'stands still after'
const FAULTS: readonly Fault[] = ['fails before', 'fails after', 'somebody before', 'somebody before', 'somebody after', 'stands still before', 'stands still after']

const DEAD = 'the machine is gone'

let g: GitWorld
beforeAll(async () => {
  g = await gitWorld('anygit')
}, 180_000)
afterAll(() => g?.close(), 60_000)

/** A version or a commit: what the folder holds, and who wrote it. */
interface Kept {
  files: Readonly<Record<string, string>>
  side: Side
  spots: Spots
}

class Story {
  readonly told: string[] = []
  private id = ''
  private start = ''
  private n = 0
  private readonly words = new Words()
  private readonly versions = new Map<number, Kept>()
  private readonly commits = new Map<string, Kept>()
  /** Commits that people pushed to main, or that the host made there, and that no forced push has taken away. */
  private theirs: string[] = []
  private beside: Record<string, string> = {}
  private wasForced = false
  private readonly asleep: Array<{ wake(): void; job: Promise<unknown> }> = []
  private readonly real = g.env.host

  constructor(private readonly random: Random, private readonly folder: string, private readonly mode: 'branch' | 'pull_request') {}

  private say = (line: string): void => void this.told.push(line)
  private get url(): string {
    return `/api/v1/orgs/${g.A}/studio/projects/${this.id}`
  }
  private value = (): string => `v${++this.n}`
  private fresh = (): NonNullable<Values> => Object.fromEntries(KEYS.map((key) => [key, this.value()])) as NonNullable<Values>

  // ── what stands where ──────────────────────────────────────────────────────

  private keptOf(files: Readonly<Record<string, string>>, spots: (side: Side) => Spots): Kept {
    const side = sideOf(files)
    return { files, side, spots: spots(side) }
  }
  private async readVersion(version: number): Promise<Record<string, string>> {
    const { files } = StudioPackage.parse((await g.w.call(g.c.members.A.viewer, 'GET', `${this.url}/versions/${version}/package`)).body)
    return Object.fromEntries(files.map(({ path, content }) => [path, content]))
  }
  /** The newest version. Those that the job made since the last look are known then too. */
  private async newest(upTo = Infinity): Promise<number> {
    const { versions } = StudioVersionList.parse((await g.w.call(g.c.members.A.viewer, 'GET', `${this.url}/versions`)).body)
    for (const { version, madeBy } of versions.toReversed()) {
      if (this.versions.has(version) || version > upTo) continue
      if (madeBy !== 'git') throw new Error(`nobody saved version ${version}`)
      const [read] = (await g.w.t.admin`select read_commit from studio_git_commits where project_id = ${this.id} and version = ${version}`) as Array<{ read_commit: string }>
      const from = this.commit(read!.read_commit)
      this.versions.set(version, this.keptOf(await this.readVersion(version), (side) => this.words.joined(this.versions.get(version - 1)!.spots, from.spots, side, `version ${version}`)))
      this.words.takeOver(this.versions.get(version)!.spots)
    }
    return Math.min(upTo, versions[0]!.version)
  }
  private commit(sha: string): Kept {
    const known = this.commits.get(sha)
    if (known) return known
    const [about = '', text = ''] = g.git(['log', '-1', '--format=%P%x00%B', sha]).split('\0')
    const [parent, other] = about.split(' ')
    const version = this.versions.get(Number(/^Nexgile-Studio-Version: (\d+)$/m.exec(text)?.[1] ?? 0))
    const kept = this.keptOf(this.read(sha), (side) => {
      if (other) return this.words.joined(this.commit(parent!).spots, this.commit(other).spots, side, 'the merge')
      if (!version) throw new Error(`nobody pushed the commit ${sha.slice(0, 7)}`)
      return this.words.joined(version.spots, version.spots, side, `the commit ${sha.slice(0, 7)}`)
    })
    this.commits.set(sha, kept)
    return kept
  }
  /** The files of the package at a commit, read with one call of Git each. */
  private read(ref: string): Record<string, string> {
    const paths = FILES.map((path) => `${this.folder}/${path}`)
    const parts = g.git(['cat-file', '--batch'], paths.map((path) => `${ref}:${path}\n`).join(''))
    const out: Record<string, string> = {}
    let at = 0
    for (const path of FILES) {
      const end = parts.indexOf('\n', at)
      const size = /^[0-9a-f]+ blob (\d+)$/.exec(parts.slice(at, end))?.[1]
      at = end + 1
      if (size === undefined) continue
      out[path] = parts.slice(at, at + Number(size))
      at += Number(size) + 1
    }
    return out
  }
  private main = (): Kept => this.commit(g.head())
  /** The requests of this project that are open at the host. */
  private pulls = () => g.gh.state.pulls.filter((one) => one.repo === REPO && one.state === 'open' && one.title.startsWith(`${this.folder}:`))
  private headOf = (pull: ReturnType<Story['pulls']>[number]): string => g.gh.state.headSha(pull)!

  private async link(): Promise<Array<{ version: number; commit: string; together: number | null }>> {
    const [row] = (await g.w.t.admin`select place, request from studio_git_links where project_id = ${this.id}`) as Array<{ place: { version: number; commit: string | null; together: number | null }; request: { version: number; commit: string; together: number | null } | null }>
    return [row!.place, row!.request].flatMap((at) => (at?.commit ? [{ ...at, commit: at.commit }] : []))
  }
  /** What both sides had when they were last in step: whoever writes that again has changed nothing. */
  private bases = async (): Promise<Side[]> => (await this.link()).map(({ commit }) => this.commit(commit).side)
  /** The job notes which version stands in which commit, or was joined with it: then what both have there is one. */
  private async areInStep(): Promise<void> {
    await this.newest()
    for (const { version, commit, together } of await this.link()) {
      const [here, there] = [this.versions.get(together ?? version), this.commit(commit)]
      if (!here) continue
      if (together === null && !FILES.every((path) => same(here.side.get(path)!, there.side.get(path)!))) throw new Error(`the job says that version ${version} is in ${commit.slice(0, 7)}, and it is not`)
      this.words.meet(here.spots, there.spots)
    }
  }

  // ── what people do ─────────────────────────────────────────────────────────

  /** One or two files of a side as somebody changes them. */
  private edits(side: Side): Map<string, Values> {
    const out = new Map<string, Values>()
    for (let count = this.random.one([1, 1, 2]); count > 0; count--) {
      const path = this.random.one(FILES)
      const values = side.get(path)!
      const others = [...side].some(([one, there]) => one !== path && there !== null && out.get(one) !== null)
      if (!values) out.set(path, this.fresh())
      // a package has a file at least
      else if (others && this.random.chance(0.12)) out.set(path, null)
      else out.set(path, { ...values, [this.random.one(KEYS)]: this.value(), ...(this.random.chance(0.2) && { [this.random.one(KEYS)]: this.value() }) })
    }
    return out
  }
  private listOf = (edits: ReadonlyMap<string, Values>): string => [...edits].map(([path, values]) => `${path} ${values ? Object.values(values).join(' ') : GONE}`).join(', ')

  /** A version that somebody made, after those that the job made meanwhile. */
  private async made(answer: { body: unknown }, change: (before: Kept) => Side): Promise<void> {
    const { saved, version: { version } } = StudioSaved.parse(answer.body)
    if (!saved) return
    await this.newest(version - 1)
    const before = this.versions.get(version - 1)!
    const wanted = change(before)
    const spots = this.words.change(before.spots, wanted, await this.bases())
    this.versions.set(version, this.keptOf(await this.readVersion(version), (side) => {
      for (const path of FILES) if (!same(side.get(path)!, wanted.get(path)!)) throw new Error(`version ${version} has ${JSON.stringify(side.get(path))} in ${path}, and it has to be ${JSON.stringify(wanted.get(path))}`)
      return spots
    }))
  }

  /** Somebody saves in Studio, on the newest version or on the one that their page still shows. */
  private async saves(): Promise<void> {
    const newest = await this.newest()
    const base = Math.max(1, newest - (this.random.chance(0.25) ? this.random.one([1, 2]) : 0))
    const was = this.versions.get(base)!.side
    const edits = this.edits(was)
    const results = (now: Side): Map<string, Values | 'conflict'> => new Map(FILES.map((path) => [path, edits.has(path) ? join(was.get(path)!, now.get(path)!, edits.get(path)!) : now.get(path)!]))
    const answer = await g.w.call(g.c.members.A.editor, 'POST', `${this.url}/versions`, {
      base, files: [...edits].flatMap(([path, values]) => (values ? [{ path, content: textOf(values) }] : [])), deleted: [...edits].flatMap(([path, values]) => (values ? [] : [path])), message: `Studio ${this.n}`,
    })
    this.say(`Studio: save on ${base} of ${newest}: ${this.listOf(edits)}: ${answer.status}`)
    const isRefused = [...results(this.versions.get(newest)!.side).values()].includes('conflict')
    if (answer.status !== (isRefused ? 409 : 200)) throw new Error(`the save answered ${answer.status} and not ${isRefused ? 409 : 200}: ${answer.text.slice(0, 300)}`)
    if (!isRefused) await this.made(answer, ({ side }) => results(side) as Map<string, Values>)
  }

  private async restores(): Promise<void> {
    const newest = await this.newest()
    if (newest === 1) return this.saves()
    const version = this.random.one([...this.versions.keys()].filter((one) => one < newest).slice(-4))
    const answer = await g.w.call(g.c.members.A.editor, 'POST', `${this.url}/versions/${version}/restore`, { base: newest })
    this.say(`Studio: restore ${version} on ${newest}: ${answer.status}`)
    expect(answer.status).toBe(200)
    await this.made(answer, () => this.versions.get(version)!.side)
  }

  /** Somebody pushes a commit. `isForced`: it stands on an earlier one, and those after it are gone. */
  private async pushes(branch = 'main', isForced = false): Promise<void> {
    await this.newest()
    const head = g.head(branch)
    const onto = isForced ? this.before(head, this.random.one([1, 2, 3])) : head
    const [now, from] = [this.commit(head), this.commit(onto)]
    if ([...from.side.values()].every((values) => values === null)) return
    const edits = this.edits(from.side)
    const more: Record<string, string> = {}
    if (branch === 'main' && this.random.chance(0.2)) more[this.random.one([`${this.folder}/README.md`, `${this.folder}-beside.txt`])] = `${this.value()}\n`
    const told = this.random.chance(0.75)
    const files = Object.fromEntries([...edits].map(([path, values]) => [`${this.folder}/${path}`, values && textOf(values)]))
    if (isForced) this.words.drop(now.spots, [from.spots])
    const spots = this.words.change(from.spots, new Map(FILES.map((path) => [path, edits.has(path) ? edits.get(path)! : from.side.get(path)!])), await this.bases())
    const commit = await g.push({ ...files, ...more }, { branch, message: `Git ${this.n}`, told, ...(isForced && { onto }) })
    this.commits.set(commit, this.keptOf(this.read(commit), () => spots))
    this.say(`Git: ${isForced ? 'forced ' : ''}push to ${branch === 'main' ? 'main' : 'the request'}${told ? '' : ', nobody hears of it'}: ${this.listOf(edits)}${Object.keys(more).length > 0 ? ' and a file beside them' : ''}: ${commit.slice(0, 7)} on ${onto.slice(0, 7)}`)
    if (isForced) {
      this.wasForced = true
      this.beside = this.besideAt(commit)
      const left = this.inMain(commit)
      this.theirs = this.theirs.filter((one) => left.has(one))
    }
    Object.assign(this.beside, more)
    if (branch === 'main') this.theirs.push(commit)
  }
  /** The commit that is `n` before this one, but none from before the project came. */
  private before(commit: string, n: number): string {
    const all = g.git(['rev-list', '--first-parent', `${this.start}..${commit}`]).split('\n').filter(Boolean)
    return all[Math.min(n, all.length - 1)] ?? commit
  }
  private inMain = (head = g.head()): Set<string> => new Set(g.git(['rev-list', `${this.start}..${head}`]).split('\n').filter(Boolean))
  private besideAt(ref: string): Record<string, string> {
    const there = g.git(['ls-tree', '--name-only', ref, '--', `${this.folder}/README.md`, `${this.folder}-beside.txt`]).split('\n').filter(Boolean)
    return Object.fromEntries(there.map((path) => [path, g.git(['show', `${ref}:${path}`])]))
  }

  /** Somebody merges the request at the host, in one of its three ways, or closes it. */
  private async endsRequest(how = this.random.one(['merge', 'merge', 'squash', 'rebase', 'close'] as const)): Promise<void> {
    const [pull] = this.pulls()
    if (!pull) return this.pushes()
    const newest = await this.newest()
    const [sha, main] = [this.headOf(pull), g.head()]
    const branch = this.commit(sha)
    const send = async (what: string): Promise<number> => (await fetch(`${g.gh.apiUrl}/_dev/pulls/${REPO}/${pull.number}/${what}`, { method: 'POST', body: JSON.stringify({ method: how }) })).status
    if (how === 'close') {
      expect(await send('close')).toBe(200)
      // what a reviewer pushed there and nobody has taken over yet is closed with it
      this.words.drop(branch.spots, [this.versions.get(newest)!.spots, this.main().spots])
      return this.say(`Git: request ${pull.number} is closed`)
    }
    const status = await send('merge')
    expect([200, 405]).toContain(status)
    this.say(`Git: request ${pull.number} ${status === 200 ? `is merged (${how}): ${g.head().slice(0, 7)}` : 'conflicts with main'}`)
    if (status !== 200) return
    if (how === 'merge') return void this.main()
    // the host makes other commits of those on the branch
    const list = (range: string): string[] => g.git(['rev-list', '--reverse', '--no-merges', range]).split('\n').filter(Boolean)
    const of = how === 'squash' ? [sha] : list(`${main}..${sha}`)
    list(`${main}..${g.head()}`).forEach((commit, at, all) => {
      const [before, made] = [this.commit(all[at - 1] ?? main), this.commit(of[at]!)]
      this.commits.set(commit, this.keptOf(this.read(commit), (side) => this.words.joined(before.spots, made.spots, side, `the ${how}`)))
      this.theirs.push(commit)
    })
  }

  private async somebody(): Promise<void> {
    const [pull] = this.pulls()
    const deeds: Array<() => Promise<void>> = [() => this.saves(), () => this.saves(), () => this.saves(), () => this.pushes(), () => this.pushes(), () => this.restores()]
    if (pull) deeds.push(() => this.pushes(pull.head), () => this.endsRequest(), () => this.endsRequest())
    if (this.random.chance(0.12)) deeds.push(() => this.pushes('main', true))
    await this.random.one(deeds)()
  }

  // ── what the job does ──────────────────────────────────────────────────────

  /** One job, and something that happens at one of its calls to the host. */
  private async jobWith(fault: Fault): Promise<void> {
    let left = this.random.one([0, 1, 2, 3, 4, 5, 6, 8, 10, 13])
    let standsStill = (): void => {}
    const still = new Promise<void>((resolve) => { standsStill = resolve })
    const happens = async (when: 'before' | 'after', name: string): Promise<void> => {
      if (when === 'before') await this.areInStep()
      if (!fault.endsWith(when) || left-- !== 0) return
      this.say(`  the job ${fault} ${name}`)
      if (fault.startsWith('fails')) throw new Error(DEAD)
      if (fault.startsWith('somebody')) return this.somebody()
      let wake = (): void => {}
      const woken = new Promise<void>((resolve) => { wake = resolve })
      this.asleep.push({ wake, job })
      standsStill()
      await woken
    }
    const job: Promise<unknown> = syncProject({ ...g.env, host: (...of) => hostWith(this.real(...of), happens) }, g.A, this.id).then(() => null, (error: Error) => error)
    const error = await Promise.race([job, still])
    if (error instanceof Error && error.message !== DEAD) throw error
    await this.areInStep()
  }

  /** Those that stood still go on, long after others took over what they did. */
  private async wakesAll(): Promise<void> {
    for (const { wake, job } of this.asleep.splice(0)) {
      this.say('a job that stood still goes on')
      wake()
      const error = await job
      if (error instanceof Error) throw error
      await this.areInStep()
    }
  }

  /** The jobs work with nobody and nothing in their way, until nothing is left. */
  private async settles(): Promise<StudioGitConnection> {
    if (this.asleep.length > 0) g.w.clock.now += (LEASE_SECONDS + 1) * 1000
    expect((await g.w.call(g.c.members.A.editor, 'POST', `${this.url}/git/look`)).status).toBe(200)
    g.env.host = (...of) => hostWith(this.real(...of), async (when) => void (when === 'before' && (await this.areInStep())))
    try {
      await g.work()
    } finally {
      g.env.host = this.real
    }
    await this.areInStep()
    const now = await g.connection(this.id)
    this.say(`the jobs are through: ${now.state}${now.problem ? ` ${now.problem.code}` : ''}`)
    return now
  }

  /** Somebody answers what the page asks. */
  private async decides({ problem }: StudioGitConnection): Promise<void> {
    const { code, commit, version, conflicts = [] } = problem!
    const take = this.random.one(STUDIO_GIT_DECISIONS[code] ?? [])
    const files = [...new Set(conflicts.map(({ file }) => file))]
    const other: StudioGitTake = take === 'studio' ? 'git' : 'studio'
    const others = code === 'both_changed' ? files.filter(() => this.random.chance(0.3)) : []
    const bases = await this.bases()
    const answer = await g.w.call(g.c.members.A.editor, 'POST', `${this.url}/git/decide`, { commit, version, take, files: others.map((path) => ({ path, take: other })) })
    this.say(`Studio: take ${take}${others.length > 0 ? `, and ${other} for ${others.join(', ')}` : ''}: ${answer.status}`)
    expect(answer.status).toBe(200)
    if (code === 'request_closed' && take === 'studio') return
    // a closed request asks about what the branch has
    const [studio, git] = [this.versions.get(version)!.spots, (code === 'request_closed' ? this.main() : this.commit(commit!)).spots]
    const [pull] = this.pulls()
    const elsewhere = commit && !this.inMain().has(commit) ? this.main().spots : pull && this.commit(this.headOf(pull)).spots
    this.words.decide({ studio, git, elsewhere, bases, take: (path) => (code === 'both_changed' && !files.includes(path) ? null : others.includes(path) ? other : take) })
  }

  // ── what has to be true when the jobs are through ──────────────────────────

  private async isRight({ state, problem, request, version }: StudioGitConnection): Promise<void> {
    const newest = await this.newest()
    const pulls = this.pulls()
    if (pulls.length > 1) throw new Error(`${pulls.length} requests are open: ${pulls.map(({ number }) => number).join(', ')}`)
    const [studio, ...git] = [this.versions.get(newest)!, this.main(), ...pulls.map((one) => this.commit(this.headOf(one)))]
    const asks = this.words.check(studio!.spots, git.map(({ spots }) => spots), problem !== null)
    if (problem === null) {
      expect(state).toBe(pulls.length > 0 && version !== newest ? 'waiting' : 'in_step')
      expect(git.at(state === 'waiting' ? -1 : 0)!.files).toEqual(studio!.files)
      if (state === 'in_step') this.wasForced = false
    } else if (problem.code === 'both_changed') {
      const wrong = [...new Set(problem.conflicts!.map(({ file }) => file))].filter((path) => !asks.has(path))
      if (wrong.length > 0) throw new Error(`the page asks about ${wrong.join(', ')}, and only one side changed it`)
    } else if (problem.code === 'history_rewritten') expect(this.wasForced).toBe(true)
    else if (problem.code === 'folder_gone') expect(git.some(({ files }) => Object.keys(files).length === 0)).toBe(true)
    else expect([problem.code, request?.open]).toEqual(['request_closed', false])
    this.commitsAreRight()
  }

  private commitsAreRight(): void {
    const all = this.inMain()
    for (const commit of this.theirs) if (!all.has(commit)) throw new Error(`the commit ${commit.slice(0, 7)} of a person is not in main any more`)
    expect(this.besideAt(g.head())).toEqual(this.beside)
    for (const one of g.git(['log', '--format=%H %T %P%x00%B%x01', `${this.start}..${g.head()}`]).split('\x01')) {
      const [about = '', text = ''] = one.trim().split('\0')
      const [commit, tree, parent, other] = about.split(' ')
      const version = Number(/^Nexgile-Studio-Version: (\d+)$/m.exec(text)?.[1] ?? 0)
      // a commit that the host made of others has their text
      if (!commit || version === 0 || other || this.theirs.includes(commit)) continue
      expect([version, this.commit(commit).files]).toEqual([version, this.versions.get(version)!.files])
      if (g.git(['rev-parse', `${parent}^{tree}`]).trim() === tree) throw new Error(`the commit of version ${version} changes nothing`)
    }
  }

  // ── the whole order ────────────────────────────────────────────────────────

  async begin(): Promise<void> {
    this.start = g.head()
    const first: Side = new Map(FILES.map((path, at) => [path, at === 0 || this.random.chance(0.5) ? this.fresh() : null]))
    const files = [...first].flatMap(([path, values]) => (values ? [{ path, content: textOf(values) }] : []))
    this.id = await g.project(files, this.folder)
    const { version, folder } = this.words.begin(first)
    this.versions.set(1, this.keptOf(await this.readVersion(1), () => version))
    this.commits.set(this.start, this.keptOf({}, () => folder))
    expect((await g.connect(this.id, { folder: this.folder, mode: this.mode })).status).toBe(200)
    this.say(`${this.folder}: ${this.mode}, ${files.map(({ path }) => path).join(', ')}`)
    await this.isRight(await this.settles())
  }

  async goesOnFor(steps: number): Promise<void> {
    for (let n = 0; n < steps; n++) {
      g.w.clock.now += 5_000
      for (let count = this.random.one([1, 1, 2, 3]); count > 0; count--) await this.somebody()
      if (this.random.chance(0.6)) {
        await g.run(WEBHOOK_JOB)
        await this.jobWith(this.random.one(FAULTS))
      }
      if (this.asleep.length > 0 && this.random.chance(0.4)) {
        // another job takes over, and then the first one goes on
        if (this.random.chance(0.7)) await this.settles()
        await this.wakesAll()
      }
      if (this.random.chance(0.4)) {
        const now = await this.settles()
        await this.isRight(now)
        if (now.problem && this.random.chance(0.7)) {
          await this.decides(now)
          await this.isRight(await this.settles())
        }
      }
    }
  }

  /** Whoever answers what the page asks gets the two in step. */
  async ends(): Promise<void> {
    await this.wakesAll()
    for (let n = 0; ; n++) {
      if (n === 12) throw new Error('After 12 answers the two are still not in step.')
      const now = await this.settles()
      await this.isRight(now)
      if (now.problem) await this.decides(now)
      else if (now.state !== 'waiting') return
      else {
        const [pull] = this.pulls()
        await this.endsRequest('merge')
        // a request that conflicts with its branch is solved by closing it: Studio opens another one from the newest state
        if (this.pulls().includes(pull!)) await this.endsRequest('close')
      }
    }
  }
}

test('whatever people do in Studio and in Git at the same moment, and wherever a job dies, no word is lost', async () => {
  for (let seed = FIRST; seed <= LAST; seed++) {
    const story = new Story(randomOf(seed), `any-${seed}`, seed % 2 === 0 ? 'branch' : 'pull_request')
    try {
      await story.begin()
      await story.goesOnFor(STEPS)
      await story.ends()
    } catch (error) {
      throw new Error(`ANY_ORDER=${seed}: ${(error as Error).message}\n${story.told.map((line, at) => `  ${at + 1}. ${line}`).join('\n')}`, { cause: error })
    }
    if (process.env.ANY_ORDER) console.info(`${seed}: ${story.told.length} lines`)
  }
}, 900_000)
