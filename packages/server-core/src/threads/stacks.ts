/**
 * PRQ-10 (#2324): keeps stacks of pull requests in order, from below. Each pass compares what a stack should be with what the repository, the Git server and the
 * host say that it is, and does the next step; so a pass that was cut off is simply gone through again, and one with nothing to do changes nothing.
 *
 * - A part follows what the Git server has of the branch below it. Only branches of threads are written, and only where the thread itself could push without asking
 *   anybody. Otherwise, and where somebody has to decide about a conflict, its thread is asked to do the merge.
 * - Nothing is pushed over a commit that is not known here. A branch is written anew (the workstream's choice to rebase) only while all of its commits are threads'.
 * - Once a part is merged, the next one is moved to where that went, so that its difference shows its own change alone.
 *
 * The order, and what waits for what, is in `@nexgile/shared/threads/stacks`; what Git does in `stack-git.ts`.
 */
import { existsSync } from 'fs'
import { isDeepStrictEqual } from 'util'
import type { LoadedProject } from '@nexgile/shared/projects'
import { DESCRIPTION_ROOM } from '@nexgile/shared/threads/pr-template'
import { prBaseBranch, requestHostOf, requestNumber } from '@nexgile/shared/threads/pull-requests'
import { partsFromBelow, STACK_UPDATES, stackLines, stacksOf, stackTakeText, standsOn, wantedBase, withStackLines, type StackLanding, type StackNews, type StackPlace, type StackUpdate } from '@nexgile/shared/threads/stacks'
import type { ThreadRecord } from '@nexgile/shared/threads'
import { threadIdKey, threadTrailer } from '@nexgile/shared/threads/worktrees'
import type { ThreadGitHost } from './git-host'
import type { Env, RemoteTip, StackGit } from './stack-git'
import type { UpdateFromBaseResult } from './worktrees'

export interface StacksHost {
  /** The switch `cloud.stacked_prs`; a desktop has it always. */
  isOn(): boolean
  /** Asked for every part: to read, never to change. */
  threads(project: LoadedProject): readonly ThreadRecord[]
  patch(project: LoadedProject, threadId: string, change: (thread: ThreadRecord) => void): ThreadRecord | undefined
  /** A folder of its repository. */
  place(project: LoadedProject, thread: ThreadRecord): string | undefined
  /** Its turn runs, or is about to. */
  isBusy(project: LoadedProject, thread: ThreadRecord): boolean
  /** It works on a machine of its own: nobody can bring its worktree up to date from here. */
  isFar(thread: ThreadRecord): boolean
  /** With what commits are made for it. Throws, in words, where none may be made. */
  commits(project: LoadedProject, thread: ThreadRecord, dir: string): Promise<{ env: Env; trailers: string[] }>
  how(project: LoadedProject): StackUpdate
  /** Whether its own pushes go through without asking a person. */
  pushesFreely(project: LoadedProject, thread: ThreadRecord): boolean
  /** Throws, in words, when the people that it works for may not write to the repository at `dir`. */
  mayWrite(thread: ThreadRecord, dir: string): Promise<void>
  tell(workspaceId: string, project: LoadedProject, threadId: string, text: string): boolean
  say(workspaceId: string, project: LoadedProject, threadId: string, news: StackNews): void
  /** One after another with everything else that changes the thread's pull request. */
  alone<T>(project: LoadedProject, threadId: string, work: () => Promise<T>): Promise<T>
  /** The pull request goes somewhere else now, or has other commits: it is looked at. */
  look(workspaceId: string, project: LoadedProject, threadId: string): void
  changed(workspaceId: string, project: LoadedProject): void
  log?: { info(line: string): void; warn(line: string): void }
}

const TRIES = 3
const isEnded = (thread: ThreadRecord): boolean => thread.pr?.state === 'merged' || thread.pr?.state === 'closed'
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** A pull request as people know it, or the title while there is none. */
export const nameOfPart = ({ pr, title }: Pick<ThreadRecord, 'pr' | 'title'>): string => (pr ? requestNumber(pr.url, pr.number) : `"${title}"`)

/** What the Git server has, asked once for all parts of a repository in a pass. */
class Tips {
  private readonly known = new Map<string, Promise<Map<string, RemoteTip>>>()
  constructor(private readonly git: StackGit, private readonly branchesOf: (folder: string) => string[]) {}

  async of(dir: string, folder: string, branch: string): Promise<RemoteTip> {
    let asked = this.known.get(folder)
    if (!asked) this.known.set(folder, asked = this.git.remoteTips(dir, this.branchesOf(folder)))
    const tips = await asked
    if (!tips.has(branch)) tips.set(branch, await this.git.remoteTip(dir, branch))
    return tips.get(branch)!
  }

  async put(folder: string, branch: string, commit: string): Promise<void> {
    ;(await this.known.get(folder))?.set(branch, { state: 'there', commit })
  }

  forget(folder: string): void {
    this.known.delete(folder)
  }
}

interface Pass {
  workspaceId: string
  project: LoadedProject
  tips: Tips
  updated: Array<{ id: string; name: string; below: ThreadRecord; target: string }>
  /** Parts that went somewhere else: that those above them have a new commit then is nothing to say. */
  moved: Set<string>
}

/** One part, and what is known about it in this pass. */
interface At extends Pass {
  part: ThreadRecord
  stack: StackPlace
  threads: readonly ThreadRecord[]
  dir: string
  branch: string
  server: RemoteTip
  /** What the repository has of its branch. */
  own?: string
  /** What its pull request shows: the Git server's, else the repository's. */
  tip: string
}

/** Where a part has to go: `target` is the tip there, `held` the newest of what is below that the part has. */
interface Step {
  target: string
  held: string
  how: 'updated' | 'merged' | 'without'
  below: string
  /** The name of the branch of `target` at the Git server. */
  from: string
}

/** Where a part begins that has no branch yet. */
export interface StackStart {
  commit: string
  /** What its changes are compared with: `origin/<branch below>`. Absent: as for any other thread. */
  base?: string
  /** The branch of the part below. */
  from?: string
  stack: StackPlace
}

export class ThreadStacks {
  private readonly runs = new Map<string, { again: boolean; done: Promise<void> }>()
  /** The lines that a pull request has already. */
  private readonly written = new Map<string, string>()

  constructor(private readonly host: StacksHost, private readonly git: StackGit, private readonly requests: ThreadGitHost) {}

  /** Goes through the stacks of a workstream, now or right after the pass that runs. Settles when that is done. */
  settle(workspaceId: string, project: LoadedProject): Promise<void> {
    if (!this.host.isOn() || project.config.archivedAt || !this.host.threads(project).some(th => th.stack)) return Promise.resolve()
    const { id } = project.config
    const running = this.runs.get(id)
    if (running) {
      running.again = true
      return running.done
    }
    const run = { again: false, done: Promise.resolve() }
    this.runs.set(id, run)
    run.done = (async () => {
      do {
        run.again = false
        await this.pass(workspaceId, project).catch(error => this.host.log?.warn(`[threads] ${project.config.slug}: stacks: ${words(error)}`))
      } while (run.again)
      this.runs.delete(id)
    })()
    return run.done
  }

  /**
   * Where a part begins, in the repository at `dir`: at the newest commit of the part below, or, when that was merged or a person let go of it, where that went.
   * Undefined: the part below was closed, and a person decides first. Throws, in words, when there is nothing to begin from.
   */
  async startOf(project: LoadedProject, part: ThreadRecord, dir: string): Promise<StackStart | undefined> {
    const threads = this.host.threads(project)
    const stack: StackPlace = { ...part.stack }
    const tips = new Tips(this.git, () => [])
    const newest = async (below: ThreadRecord): Promise<{ commit: string; isThere: boolean }> => {
      const server = below.branch ? await tips.of(dir, below.folder, below.branch) : undefined
      const own = below.branch ? await this.git.branchTip(dir, below.branch) : undefined
      if (server?.state !== 'there') {
        if (own) return { commit: own, isThere: false }
        throw new Error(`${nameOfPart(below)}, which it stands on, has no branch${server?.state === 'away' ? ` here, and ${server.why}` : ''}`)
      }
      // what the thread below finished and did not push belongs to what this one builds on
      return { commit: own && await this.git.isIn(dir, server.commit, own) ? own : server.commit, isThere: true }
    }
    const onBase = async (base: string): Promise<string> => {
      const tip = await tips.of(dir, part.folder, prBaseBranch(base))
      const commit = tip.state === 'there' ? tip.commit : await this.git.commitOf(dir, base)
      if (commit) return commit
      throw new Error(`The branch ${prBaseBranch(base)}, which it begins from, is not there`)
    }
    const at = new Date().toISOString()

    if (stack.start) {
      // taken out of a large branch: its commits are made already, on those of the part below
      const from = threads.find(th => th.id === stack.on)?.branch
      const holds = from && await this.git.commitOf(dir, `${stack.start}^`)
      if (!await this.git.commitOf(dir, stack.start)) throw new Error('The commits of its part are not in the repository any more')
      return { commit: stack.start, ...(from ? { from, base: `origin/${from}` } : {}), stack: { ...stack, ...(holds ? { holds } : {}) } }
    }
    for (;;) {
      if (stack.moving?.on || stack.moving?.base) {
        const { on, base, how } = stack.moving
        if (on) Object.assign(stack, { on })
        else Object.assign(stack, { landed: { base, how, at } })
        delete stack.moving
      }
      if (stack.landed) {
        const closed = stack.landed.how === 'along' ? threads.find(th => th.id === stack.on) : undefined
        return { commit: closed ? (await newest(closed)).commit : await onBase(stack.landed.base), base: stack.landed.base, stack }
      }
      const { below, base, merged } = standsOn({ ...part, stack }, threads)
      const gone = merged ?? (below?.pr?.state === 'merged' ? below : undefined)
      if (gone) {
        const into = gone.pr?.into ?? wantedBase(gone, threads)
        if (!into) throw new Error(`Nobody knows which branch ${nameOfPart(gone)} was merged into`)
        const other = threads.find(th => th.stack && th.branch === into && th.id !== gone.id)
        if (other) stack.on = other.id
        else stack.landed = { base: `origin/${into}`, how: 'merge', at }
        continue
      }
      if (!below) {
        if (!base) throw new Error('Nobody knows what it stands on')
        return { commit: await onBase(base), base, stack }
      }
      if (below.pr?.state === 'closed') return undefined
      const { commit, isThere } = await newest(below)
      return { commit, base: isThere ? `origin/${below.branch}` : below.branch!, from: below.branch!, stack: { ...stack, holds: commit } }
    }
  }

  private async pass(workspaceId: string, project: LoadedProject): Promise<void> {
    const parts = partsFromBelow(this.host.threads(project))
    const tips = new Tips(this.git, folder => parts.filter(th => th.folder === folder).flatMap(th => [
      ...(th.branch ? [th.branch] : []), ...(th.base ? [prBaseBranch(th.base)] : []), ...(th.pr?.into ? [th.pr.into] : []),
    ]))
    const pass: Pass = { workspaceId, project, tips, updated: [], moved: new Set() }
    for (const { id } of parts) {
      if (!this.host.isOn()) return
      let problem: string | undefined
      try {
        // again: somebody pushed meanwhile, or it stands on another part now
        for (let tries = 1; await this.step(pass, id) === 'again' && tries < TRIES; tries++);
      } catch (error) {
        problem = words(error).slice(0, 500)
        this.host.log?.warn(`[threads] ${project.config.slug}: the stack of thread ${id}: ${problem}`)
      }
      if (this.host.threads(project).find(th => th.id === id)?.stack?.problem !== problem) {
        this.patch(project, id, stack => { stack.problem = problem })
        this.host.changed(workspaceId, project)
      }
    }
    const [first] = pass.updated
    if (first && !pass.moved.has(first.below.id)) {
      this.host.say(workspaceId, project, first.id, { what: 'updated', request: pass.updated.map(one => one.name).join(', '), below: nameOfPart(first.below), count: pass.updated.length, key: `updated:${first.id}:${first.target}` })
    }
    for (const thread of this.host.threads(project)) if (thread.stack) await this.writeLines(project, thread.id)
  }

  private patch(project: LoadedProject, threadId: string, change: (stack: StackPlace, thread: ThreadRecord) => void): ThreadRecord | undefined {
    const apply = (thread: ThreadRecord): void => {
      const stack: StackPlace = { ...thread.stack }
      change(stack, thread)
      for (const key of Object.keys(stack) as Array<keyof StackPlace>) if (stack[key] === undefined) delete stack[key]
      thread.stack = stack
    }
    // a pass notes the same as the one before for most parts: that writes nothing
    const was = this.host.threads(project).find(th => th.id === threadId)
    const would = was && structuredClone(was)
    if (would) apply(would)
    return was && isDeepStrictEqual(would, was) ? was : this.host.patch(project, threadId, apply)
  }

  // ─── One part ─────────────────────────────────────────────────────────────

  private async step(pass: Pass, id: string): Promise<'done' | 'again'> {
    const { project, tips } = pass
    const threads = this.host.threads(project)
    const part = threads.find(th => th.id === id)
    if (!part?.stack || !part.branch || part.pr?.state === 'merged' || (part.resolvedAt && !part.pr) || this.host.isBusy(project, part)) return 'done'
    const dir = this.host.place(project, part)
    if (!dir || !existsSync(dir)) return 'done'
    if (part.pr?.state === 'closed') return this.closed(pass, part, threads, dir)
    if (part.stack.isClosedWithBase) this.patch(project, id, stack => { stack.isClosedWithBase = undefined })

    if (part.stack.work) await this.finish(pass, part, dir)
    const { branch } = part
    const server = await tips.of(dir, part.folder, branch)
    if (server.state === 'away') throw new Error(server.why)
    const own = await this.git.branchTip(dir, branch)
    const tip = server.state === 'there' ? server.commit : own
    if (!tip) return 'done'
    const at: At = { ...pass, part, stack: part.stack, threads, dir, branch, server, ...(own ? { own } : {}), tip }
    if (this.goesElsewhere(at)) return 'done'
    if (own && server.state === 'there' && own !== tip) await this.catchUp(at, own, tip)

    const { moving } = at.stack
    const { below, merged } = standsOn(part, threads)
    if (moving?.commit && await this.git.isIn(dir, moving.commit, tip)) return this.landed(at, tip)
    if (moving?.how === 'without') return this.leave(at)
    if (merged) return this.land(at, merged)
    if (!below) return this.keep(at, tip)
    if (below.pr?.state === 'closed') {
      this.say(at, { what: 'closed_below', below: nameOfPart(below), key: `closed:${id}:${below.id}` })
      return 'done'
    }
    return below.pr?.state === 'merged' ? this.land(at, below) : this.follow(at, below)
  }

  private say({ workspaceId, project, part }: Pick<At, 'workspaceId' | 'project' | 'part'>, news: StackNews): void {
    this.host.say(workspaceId, project, part.id, { request: nameOfPart(part), ...news })
  }

  /** The part below is not merged: this one takes in what is new there. */
  private async follow(at: At, below: ThreadRecord): Promise<'done' | 'again'> {
    const { dir, part, project } = at
    const there = below.branch ? await this.tipOf(at, below) : undefined
    if (!there) return 'done'
    const { commit: target, isThere } = there
    let tip = at.tip
    if (!await this.git.isIn(dir, target, tip)) {
      const taken = await this.take(at, { target, held: await this.held(at, target), how: 'updated', below: nameOfPart(below), from: below.branch! })
      if (typeof taken === 'string') return taken
      tip = taken.tip
      at.updated.push({ id: part.id, name: nameOfPart(part), below, target })
    }
    this.patch(project, part.id, stack => { Object.assign(stack, { holds: target, conflict: undefined, moving: undefined }) })
    await this.goesInto(at, { branch: below.branch!, isThere })
    await this.measure(at, target, tip)
    return 'done'
  }

  /** What there is of the branch below: the Git server's, else the repository's while nobody pushed it. */
  private async tipOf({ dir, tips }: At, below: ThreadRecord): Promise<{ commit: string; isThere: boolean } | undefined> {
    const server = await tips.of(dir, below.folder, below.branch!)
    if (server.state === 'away') throw new Error(server.why)
    if (server.state === 'there') return { commit: server.commit, isThere: true }
    const commit = await this.git.branchTip(dir, below.branch!)
    return commit && !below.pr ? { commit, isThere: false } : undefined
  }

  /** The newest commit of the branch below that this one has. One that was written anew shares an older one: then it is what was noted. */
  private async held({ dir, tip, stack }: At, other: string | undefined): Promise<string> {
    const met = other && await this.git.mergeBase(dir, tip, other)
    const { holds } = stack
    if (holds && await this.git.commitOf(dir, holds) && await this.git.isIn(dir, holds, tip) && !(met && await this.git.isIn(dir, holds, met))) return holds
    if (!met) throw new Error('Its branch has nothing in common with the one below it any more.')
    return met
  }

  /** The part below was merged: this one goes to where that went. */
  private async land(at: At, below: ThreadRecord): Promise<'done' | 'again'> {
    const { dir, part, project, threads, stack } = at
    const into = below.pr!.into ?? wantedBase(below, threads)
    if (!into) throw new Error(`Nobody knows which branch ${nameOfPart(below)} was merged into.`)
    const other = threads.find(th => th.stack && th.branch === into && th.id !== part.id && th.id !== below.id)
    if (other) {
      // merged into another part: this one stands on that now, and what it has of the merged one is still `holds`
      const held = await this.held(at, await this.git.branchTip(dir, below.branch!))
      this.patch(project, part.id, now => { Object.assign(now, { on: other.id, holds: held }) })
      return 'again'
    }
    const ground = await this.ground(at, into)
    const merged = await this.git.branchTip(dir, below.branch!)
    const held = await this.held(at, merged)
    const how: StackLanding = stack.moving?.how ?? await this.git.howLanded(dir, merged ?? held, await this.git.mergeBase(dir, merged ?? held, ground) ?? held, ground)
    this.patch(project, part.id, now => { now.moving = { base: `origin/${into}`, commit: ground, how, at: now.moving?.at ?? new Date().toISOString() } })
    // its commits went there as they are: then the difference is right with no commit of its own
    if (await this.git.isIn(dir, held, ground)) return this.landed(at, at.tip)
    const taken = await this.take(at, { target: ground, held, how: 'merged', below: nameOfPart(below), from: into })
    return typeof taken === 'string' ? taken : this.landed(at, taken.tip)
  }

  private async ground({ dir, part, tips }: At, branch: string): Promise<string> {
    const tip = await tips.of(dir, part.folder, branch)
    if (tip.state === 'there') return tip.commit
    throw new Error(tip.state === 'away' ? tip.why : `The branch ${branch} is not at the Git server any more.`)
  }

  /** A person wants it without the part below, which was closed. */
  private async leave(at: At): Promise<'done' | 'again'> {
    const { dir, threads, stack } = at
    const below = threads.find(th => th.id === stack.on)
    const onto = stack.moving!.on ? threads.find(th => th.id === stack.moving!.on) : undefined
    const from = onto?.branch ?? prBaseBranch(stack.moving!.base ?? '')
    const target = onto ? (await this.tipOf(at, onto))?.commit : await this.ground(at, from)
    if (!below?.branch || !target) throw new Error('What the part below stood on is not there any more.')
    const asked = stack.conflict && /^[0-9a-f]{40,}$/.test(stack.conflict.commit) ? stack.conflict.commit : undefined
    if (asked && await this.git.isIn(dir, asked, at.tip)) return this.left(at, at.tip)
    const held = await this.held(at, await this.git.branchTip(dir, below.branch))
    const taken = await this.take(at, { target, held, how: 'without', below: nameOfPart(below), from })
    return typeof taken === 'string' ? taken : this.left(at, taken.tip)
  }

  private left(at: At, tip: string): Promise<'done' | 'again'> {
    this.patch(at.project, at.part.id, now => { if (now.moving) now.moving = { ...now.moving, commit: tip } })
    return this.landed(at, tip)
  }

  /** It is where it goes: its pull request goes there too, and the record says so. */
  private async landed(at: At, tip: string): Promise<'done' | 'again'> {
    const { dir, part, project, threads } = at
    const { moving, on } = this.host.threads(project).find(th => th.id === part.id)!.stack!
    const below = threads.find(th => th.id === on)
    const onto = moving!.on ? threads.find(th => th.id === moving!.on) : undefined
    const branch = onto?.branch ?? prBaseBranch(moving!.base!)
    await this.goesInto(at, { branch, isThere: true })
    const target = onto ? (await this.tipOf(at, onto))?.commit : await this.git.commitOf(dir, `refs/remotes/origin/${branch}`)
    // said before it is noted: a stop in between says it once more, and the chat has it already then
    const isMerge = moving!.how === 'merge' || moving!.how === 'squash' || moving!.how === 'rebase'
    this.say(at, { what: isMerge ? 'moved' : 'let_go', how: moving!.how, onto: branch, ...(below ? { below: nameOfPart(below) } : {}), key: `${isMerge ? 'moved' : 'let_go'}:${part.id}:${on}` })
    this.patch(project, part.id, stack => {
      if (moving!.on) Object.assign(stack, { on: moving!.on, holds: target })
      else Object.assign(stack, { landed: { base: moving!.base!, how: moving!.how, at: new Date().toISOString() }, holds: undefined })
      Object.assign(stack, { moving: undefined, conflict: undefined })
    })
    this.host.log?.info(`[threads] ${project.config.slug}: ${nameOfPart(part)} of thread ${part.id} goes into ${branch} now (${moving!.how})`)
    at.moved.add(part.id)
    if (target) await this.measure(at, target, tip)
    this.host.changed(at.workspaceId, project)
    return 'done'
  }

  /** The lowest part, and one that has landed: an ordinary pull request, of which the stack only keeps where it goes. */
  private async keep(at: At, tip: string): Promise<'done'> {
    const { part, threads, dir } = at
    const { base } = standsOn(part, threads)
    if (!base) return 'done'
    const branch = prBaseBranch(base)
    if (part.stack!.landed) await this.goesInto(at, { branch, isThere: true })
    const target = await this.git.commitOf(dir, `refs/remotes/origin/${branch}`) ?? await this.git.commitOf(dir, base)
    if (target) await this.measure(at, target, tip)
    return 'done'
  }

  /** Lines of its own change, and whether any is left. */
  private async measure(at: At, base: string, tip: string): Promise<void> {
    const { part, project, dir } = at
    const { size, isEmpty } = await this.git.ownChange(dir, base, tip)
    const empty = isEmpty && !!part.pr
    const now = this.host.threads(project).find(th => th.id === part.id)?.stack
    if (now?.size?.added === size.added && now.size.removed === size.removed && !!now.isEmpty === empty) return
    // one that was merged a moment ago has nothing left either
    if (empty && !now?.isEmpty && !await this.isOpenNow(at)) return
    this.patch(project, part.id, stack => { Object.assign(stack, { size, isEmpty: empty || undefined }) })
    if (empty && !now?.isEmpty) {
      const on = standsOn(part, at.threads)
      this.say(at, { what: 'empty', below: on.below ? nameOfPart(on.below) : `\`${prBaseBranch(on.base ?? '')}\``, key: `empty:${part.id}:${base}` })
    }
    this.host.changed(at.workspaceId, project)
  }

  /** What the host says now: between two looks somebody may have merged or closed it. */
  private async isOpenNow({ dir, part, project, workspaceId }: At): Promise<boolean> {
    const { state } = await this.requests.prView(dir, part.pr!)
    if (state === 'OPEN') return true
    this.host.look(workspaceId, project, part.id)
    return false
  }

  // ─── Its branch ───────────────────────────────────────────────────────────

  /** Brings `target` into the branch, here and at the Git server. What is not done by itself is asked of the thread. */
  private async take(at: At, step: Step): Promise<{ tip: string } | 'done' | 'again'> {
    const { project, part, dir, branch, server, own, tip } = at
    const { target, held, how } = step
    const { env, trailers } = await this.host.commits(project, part, dir)
    const end = [threadTrailer(project.config.id, part.id), ...trailers].join('\n')
    const message = how === 'updated' ? `Take in the changes of ${step.below}` : how === 'merged' ? `Go on from where ${step.below} was merged` : `Go on without ${step.below}`
    // what only this branch may hold of the one below, for a part that is closed: its change is given up
    const other = await this.git.landed(dir, held, target, `${step.from}, which has what this branch took from ${step.below}\n\n${end}`, env)
    const merged = await this.git.merge(dir, tip, other, `${message}\n\n${end}`, env)
    const isThere = server.state === 'there'
    const files = 'conflict' in merged ? merged.conflict : []
    if ('conflict' in merged || (isThere && !this.host.pushesFreely(project, part))) return this.ask(at, step, other, files)

    if (merged.commit === tip) return { tip }
    let next = merged.commit
    let over: string | undefined
    const isAnew = (how === 'without' || this.host.how(project) === STACK_UPDATES[1]) && own === tip && !this.host.isFar(part)
    if (isAnew && (await this.git.others(dir, held, tip, `${threadTrailer(project.config.id, part.id).split('/')[0]}/`)).length === 0 && !await this.git.blocked({ dir, branch, from: tip, ...(part.worktree ? { worktree: part.worktree } : {}) })) {
      const anew = await this.git.rebase(dir, { held, tip, onto: target, tree: await this.git.treeOf(dir, next), env })
      if (anew) {
        next = anew
        over = tip
      }
    }
    if (this.host.isBusy(project, this.host.threads(project).find(th => th.id === part.id) ?? part)) return 'done'
    if (isThere) {
      await this.host.mayWrite(part, dir)
      if (over) this.patch(project, part.id, stack => { stack.work = { from: tip, to: next, remote: tip } })
      const pushed = await this.git.push(dir, branch, next, over)
      if (!pushed.ok) {
        if (over) this.patch(project, part.id, stack => { stack.work = undefined })
        at.tips.forget(part.folder)
        if (pushed.isMoved) return 'again'
        throw new Error(pushed.detail)
      }
      this.host.log?.info(`[threads] ${project.config.slug}: ${branch} went from ${tip.slice(0, 8)} to ${next.slice(0, 8)} (${over ? 'rebase' : 'merge'}, ${how})`)
      await at.tips.put(part.folder, branch, next)
      // where one of the stack has checks, this commit gets some too, even if none were read for the last one yet
      if (part.pr && stacksOf(part.id, this.host.threads(project)).flat().some(one => one.stack?.pushed || (one.pr && one.pr.checks !== 'none'))) this.patch(project, part.id, stack => { stack.pushed = { commit: next, at: new Date().toISOString() } })
      this.host.look(at.workspaceId, project, part.id)
    }
    if (own) await this.bringHome(at, own, next, over !== undefined)
    return { tip: next }
  }

  /** The worktree of the thread: `to` with what only it has. What cannot be brought there now is brought the next time, or the thread pulls it. */
  private async bringHome({ project, part, dir, branch }: At, own: string, to: string, isAnew = false): Promise<void> {
    if (this.host.isFar(part) || own === to) return
    let next = to
    if (!isAnew && !await this.git.isIn(dir, own, to)) {
      if (await this.git.isIn(dir, to, own)) return
      const { env, trailers } = await this.host.commits(project, part, dir)
      const both = await this.git.merge(dir, own, to, [`Take in what the Git server has of this branch\n`, threadTrailer(project.config.id, part.id), ...trailers].join('\n'), env)
      if ('conflict' in both) return
      next = both.commit
    }
    this.patch(project, part.id, stack => { stack.work = { from: own, to: next, ...(isAnew && stack.work?.remote ? { remote: stack.work.remote } : {}) } })
    const placed = await this.git.place({ dir, branch, from: own, to: next, ...(part.worktree && !part.worktreeRemovedAt ? { worktree: part.worktree } : {}) })
    if (!placed.ok) this.host.log?.info(`[threads] ${project.config.slug}: the worktree of thread ${part.id} stays at ${own.slice(0, 8)} for now: ${placed.why}${placed.detail ? ` (${placed.detail})` : ''}`)
    // a branch that was written anew has to come home before anything is built on the older one
    if (placed.ok || !isAnew) this.patch(project, part.id, stack => { stack.work = undefined })
  }

  private async catchUp(at: At, own: string, tip: string): Promise<void> {
    if (!at.part.stack!.work) await this.bringHome(at, own, tip)
    const now = await this.git.branchTip(at.dir, at.branch)
    if (now) at.own = now
  }

  /** After a pass that was cut off while a worktree went from one commit to the next. */
  private async finish({ project, tips }: Pass, part: ThreadRecord, dir: string): Promise<void> {
    const { from, to, remote } = part.stack!.work!
    const branch = part.branch!
    const worktree = part.worktree && !part.worktreeRemovedAt ? { worktree: part.worktree } : {}
    const done = () => this.patch(project, part.id, stack => { stack.work = undefined })
    if (this.host.isFar(part)) return void done()
    if (remote) {
      const server = await tips.of(dir, part.folder, branch)
      if (server.state === 'away') throw new Error(server.why)
      // what was written anew did not come to the Git server, or a person pushed since: it is worked out again from what is there
      if (server.state !== 'there' || !await this.git.isIn(dir, to, server.commit)) return void done()
    }
    await this.git.repair({ ...worktree, branch, from, to })
    if (await this.git.branchTip(dir, branch) === from) {
      const placed = await this.git.place({ ...worktree, dir, branch, from, to })
      if (!placed.ok && remote) throw new Error(placed.why === 'dirty' ? 'Its worktree has changes that are not committed, so its branch could not be brought up to date there.' : placed.detail ?? 'Its worktree could not be brought up to date.')
    }
    done()
  }

  /** The thread does it: once for each state that it has to reach, and not again while it has not read the first. */
  private async ask(at: At, step: Step, commit: string, files: string[]): Promise<'done'> {
    const { project, part, dir, workspaceId, branch } = at
    const before = this.host.threads(project).find(th => th.id === part.id)?.stack?.conflict
    if (before?.isTold && (before.onto === step.target || !(part.turnStart && part.turnStart.at > before.at))) return 'done'
    const isFar = this.host.isFar(part)
    await this.git.keep(dir, `${threadIdKey(part.id)}/take`, commit)
    // on another machine the commit is made there: it follows from what both have
    const named = !isFar ? commit : commit === step.target ? commit : `$(git commit-tree ${step.target}^{tree} -p ${step.held} -p ${step.target} -m ${JSON.stringify(`${step.from}, which has what this branch took from the part below`)})`
    const told = this.host.tell(workspaceId, project, part.id, stackTakeText({ branch, below: step.below, commit: named, how: step.how, files, ...(isFar ? { fetch: step.from } : {}) }))
    this.patch(project, part.id, stack => { stack.conflict = { commit, onto: step.target, files, at: new Date().toISOString(), ...(told ? { isTold: true as const } : {}) } })
    if (files.length > 0) this.say(at, { what: 'conflict', below: step.below, ...(step.how === 'updated' ? {} : { onto: step.from }), files: files.slice(0, 20), key: `conflict:${part.id}:${step.target}` })
    this.host.changed(workspaceId, project)
    return 'done'
  }

  // ─── Its pull request ─────────────────────────────────────────────────────

  /** A person, or something else, let the pull request go into a branch that is no part of the stack: nobody touches it. */
  private goesElsewhere(at: At): boolean {
    const { part, threads, project, workspaceId } = at
    const into = part.pr?.into
    const isOurs = !into || into === prBaseBranch(part.base ?? '') || into === wantedBase(part, threads) || into === this.bottomOf(part, threads)
      || stacksOf(part.id, threads).some(parts => parts.some(one => one.branch === into && one.id !== part.id))
    const elsewhere = isOurs ? undefined : into
    if (part.stack!.elsewhere !== elsewhere) {
      this.patch(project, part.id, stack => { stack.elsewhere = elsewhere })
      if (elsewhere) this.say(at, { what: 'elsewhere', onto: elsewhere, key: `elsewhere:${part.id}:${elsewhere}` })
      this.host.changed(workspaceId, project)
    }
    return !!elsewhere
  }

  /** The pull request goes into `branch`, where its host says something else; and the thread's own changes are compared with that branch. */
  private async goesInto(at: At, { branch, isThere }: { branch: string; isThere: boolean }): Promise<void> {
    const { part, project, dir, workspaceId } = at
    const { pr } = part
    const base = isThere ? `origin/${branch}` : branch
    const isOther = !!pr?.into && pr.into !== branch && isThere
    if (isOther) {
      if (!this.requests.prSetBase) throw new Error('This Git host cannot change into which branch a pull request goes.')
      await this.host.mayWrite(part, dir)
      await this.host.alone(project, part.id, () => this.requests.prSetBase!(dir, pr, branch))
      this.host.log?.info(`[threads] ${project.config.slug}: ${nameOfPart(part)} goes into ${branch}, no longer into ${pr.into}`)
      this.host.look(workspaceId, project, part.id)
    }
    if (part.base === base && !isOther) return
    this.host.patch(project, part.id, thread => {
      thread.base = base
      if (isOther && thread.pr) thread.pr = { ...thread.pr, into: branch }
    })
    this.host.changed(workspaceId, project)
  }

  /** The branch that the whole stack goes into. */
  private bottomOf(part: ThreadRecord, threads: readonly ThreadRecord[]): string | undefined {
    const lowest = stacksOf(part.id, threads)[0]?.[0] ?? part
    return lowest.base ? prBaseBranch(lowest.base) : lowest.baseBranch
  }

  /** A pull request that is closed. Its host closes it when the branch below is deleted with no merge; it is opened again once a person said how it goes on. */
  private async closed({ workspaceId, project, tips }: Pass, part: ThreadRecord, threads: readonly ThreadRecord[], dir: string): Promise<'done' | 'again'> {
    const { stack, pr } = part
    const into = pr?.into
    const { below } = standsOn(part, threads)
    if (!into || !stack) return 'done'
    if (!stack.isClosedWithBase) {
      if (!below || below.branch !== into || below.pr?.state !== 'closed' || (await tips.of(dir, part.folder, into)).state !== 'gone') return 'done'
      this.patch(project, part.id, now => { now.isClosedWithBase = true })
      this.say({ workspaceId, project, part }, { what: 'closed_below', below: nameOfPart(below), key: `closed:${part.id}:${below.id}` })
      this.host.changed(workspaceId, project)
      return 'done'
    }
    const wanted = stack.moving ? (stack.moving.on ? threads.find(th => th.id === stack.moving!.on)?.branch : prBaseBranch(stack.moving.base ?? '')) : wantedBase(part, threads)
    if (!wanted || wanted === into || !part.branch) return 'done'
    if (!this.requests.prReopen || !this.requests.prSetBase) throw new Error('This Git host cannot open a closed pull request again.')
    await this.host.mayWrite(part, dir)
    const gone = (await this.git.remoteTip(dir, into)).state === 'gone'
    const commit = gone ? await this.git.branchTip(dir, into) ?? stack.holds : undefined
    // a host opens it again only while the branch that it went into is there, and lets its base be changed only while it is open
    if (commit) {
      const back = await this.git.push(dir, into, commit)
      if (!back.ok) throw new Error(back.detail)
    }
    try {
      await this.host.alone(project, part.id, async () => {
        await this.requests.prReopen!(dir, pr!)
        await this.requests.prSetBase!(dir, pr!, wanted)
      })
    } finally {
      if (commit) await this.git.deleteRemote(dir, into)
    }
    this.patch(project, part.id, (now, thread) => {
      now.isClosedWithBase = undefined
      if (thread.pr) thread.pr = { ...thread.pr, state: 'open', into: wanted }
    })
    const old = threads.find(th => th.branch === into)
    this.say({ workspaceId, project, part }, { what: 'reopened', ...(old ? { below: nameOfPart(old) } : {}), key: `reopened:${part.id}:${into}` })
    this.host.look(workspaceId, project, part.id)
    return 'again'
  }

  /** The line of the stack in the text of its pull request. */
  private async writeLines(project: LoadedProject, threadId: string): Promise<void> {
    await this.host.alone(project, threadId, async () => {
      const threads = this.host.threads(project)
      const part = threads.find(th => th.id === threadId)
      const pr = part?.pr
      const dir = part && this.host.place(project, part)
      if (!part || !pr || isEnded(part) || !dir || !existsSync(dir)) return
      const lines = stackLines(threadId, threads)
      const key = `${project.config.id}/${threadId}`
      const wanted = `${pr.url}\n${lines.join('\n')}`
      if (this.written.get(key) === wanted) return
      try {
        const address = { number: pr.number, url: pr.url, repo: pr.repo }
        const body = await this.requests.prBody(dir, address)
        const next = withStackLines(body, lines, DESCRIPTION_ROOM[requestHostOf(pr.url) ?? 'github'])
        if (next.trim() !== body.trim()) {
          await this.requests.prEditBody(dir, address, next)
          this.host.log?.info(`[threads] ${project.config.slug}: ${nameOfPart(part)} says where it stands in its stack`)
        }
        this.written.set(key, wanted)
      } catch (error) {
        this.host.log?.warn(`[threads] ${project.config.slug}: ${nameOfPart(part)} does not say where it stands in its stack now: ${words(error)}`)
      }
    })
  }

  // ─── A person decides ─────────────────────────────────────────────────────

  /** The part below was closed: this one takes its change along, or goes on without it. */
  letGo(workspaceId: string, project: LoadedProject, threadId: string, how: 'along' | 'without'): Promise<void> {
    const threads = this.host.threads(project)
    const part = threads.find(th => th.id === threadId)
    const below = part && standsOn(part, threads).below
    if (!part?.stack || below?.pr?.state !== 'closed') throw new Error('The part below it is not closed any more: open the workstream again.')
    const down = standsOn(below, threads)
    const to = down.below ? { on: down.below.id } : down.base ? { base: down.base } : undefined
    if (!to) throw new Error('Nobody knows what the closed part stood on.')
    const at = new Date().toISOString()
    if (how === 'without') this.patch(project, threadId, stack => { stack.moving = { ...to, how, at } })
    else {
      this.patch(project, threadId, stack => {
        if ('on' in to) Object.assign(stack, { on: to.on, holds: undefined })
        else stack.landed = { base: to.base!, how, at }
      })
      this.host.say(workspaceId, project, threadId, { what: 'let_go', request: nameOfPart(part), below: nameOfPart(below), how, onto: down.below ? down.below.branch ?? down.below.title : prBaseBranch(down.base!), key: `let_go:${threadId}:${below.id}` })
    }
    this.host.changed(workspaceId, project)
    return this.settle(workspaceId, project)
  }

  isOn(): boolean {
    return this.host.isOn()
  }

  /** A person asks for it now, also where its thread was asked already. Undefined: it stands on no other part, or its thread works, and it is updated as any other. */
  async update(workspaceId: string, project: LoadedProject, threadId: string): Promise<UpdateFromBaseResult | undefined> {
    const read = () => this.host.threads(project).find(th => th.id === threadId)
    const part = read()
    const dir = part && this.host.place(project, part)
    if (!this.host.isOn() || !part?.stack || !part.branch || !dir || this.host.isBusy(project, part)) return undefined
    const { below, merged } = standsOn(part, this.host.threads(project))
    if (!below && !merged) return undefined
    const tips = async () => `${await this.git.branchTip(dir, part.branch!)} ${await this.git.commitOf(dir, `refs/remotes/origin/${part.branch}`)}`
    const before = await tips()
    this.patch(project, threadId, stack => { Object.assign(stack, { conflict: undefined, problem: undefined }) })
    await this.settle(workspaceId, project)
    const { conflict, problem } = read()?.stack ?? {}
    if (problem) return { outcome: 'failed', detail: problem }
    if (conflict) return conflict.files.length > 0 ? { outcome: 'conflict', detail: conflict.files.join(', ') } : { outcome: 'refused', detail: 'asked' }
    return { outcome: await tips() === before ? 'up_to_date' : 'merged' }
  }
}
