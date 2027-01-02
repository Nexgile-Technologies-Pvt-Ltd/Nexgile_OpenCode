/**
 * The world of the review's tests with GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center beside GitHub (PRQ-3): each a made-up host with a
 * real Git repository, connected through the product's route. `ReviewHostDriver` says once what people do there and what stands there afterwards, so that
 * one test runs on all of them. Where a comment really stands is what the host says of it, with the text of its line (`comment-places.ts`).
 */
import { randomBytes } from 'node:crypto'
import type { SpecAgentJobRequest } from '@nexgile/spec-model'
import { azureCommentEvent, azurePullRequestEvent } from '../../../test/fakes/azure-webhook.ts'
import type { FakeSpot } from '../../../test/fakes/comment-places.ts'
import { API_HOST, WEB_HOST, type FakeBuildStatus } from '../../../test/fakes/fake-bitbucket-cloud.ts'
import type { FakeServerBuild, FakeServerToken } from '../../../test/fakes/fake-bitbucket-server.ts'
import { createFakeGitLab, gitlabWebhook, newSigningToken, type FakeGitLab, type FakeGitLabToken } from '../../../test/fakes/fake-gitlab.ts'
import { FakeGitRepository, type FileContent } from '../../../test/fakes/git-repository.ts'
import { AZURE_PROJECT, azureDevOpsWorld, type AzureDevOpsWorld } from '../../../test/helpers/azure-devops.ts'
import { bitbucketWorld, type BitbucketWorld } from '../../../test/helpers/bitbucket.ts'
import { BASE, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import { AZURE_WEBHOOK_JOB, registerAzureWebhookJob } from '../../modules/git/azure-devops/webhooks.ts'
import { BITBUCKET_WEBHOOK_JOB, registerBitbucketWebhookJob } from '../../modules/git/bitbucket/webhooks.ts'
import { WEBHOOK_JOB } from '../../modules/git/github/webhooks.ts'
import { GITLAB_WEBHOOK_JOB, registerGitLabWebhookJob } from '../../modules/git/gitlab-webhooks.ts'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import { wholeCommitOf } from '../../specs/repo-sync/hosts.ts'
import { FIX_COMMAND_JOB } from '../fix-command.ts'
import { REVIEW_CHECK_NAME, SUMMARY_MARK } from '../host.ts'
import { azureCommentId, azureThreadOf } from '../hosts/azure-devops.ts'
import { BITBUCKET_REVIEW_KEY } from '../hosts/bitbucket.ts'
import { wordsOfHost, type ReviewProduct } from '../hosts/words.ts'
import { LOOK_JOB, LOOK_SWEEP_JOB } from '../look.ts'
import { PUBLIC_REPO, REPO, ReviewWorld } from './review-world.ts'

/** A comment beside the lines, as the host shows it. */
export interface Placed extends Partial<FakeSpot> {
  /** The number that the review knows it by. */
  id: number
  body: string
  path: string
  side: 'new' | 'old'
  line: number | null
  /** What the line says at which it stands. */
  text: string | null
  resolved: boolean
  /** Its task, where the host has tasks: whether it is done. */
  task: boolean | null
  answers: Array<{ id: number; body: string }>
}

export interface Opened {
  title?: string
  body?: string
  draft?: boolean
  target?: string
  /** Its branch is in another repository. */
  fork?: boolean
  /** Who opens it; else somebody who may write there. */
  who?: Writer
  /** Who pushed its branch before; else whoever opens it. */
  pushedBy?: Writer
}

type Told = 'opened' | 'changed' | 'draft' | 'ready' | 'merged' | 'closed'

/** What happens in a repository besides its pull requests, and what people say of those (AUT-3). The host tells of it where it has a message for it. */
export interface HostNews {
  /** A pipeline, a workflow, a build of a branch's newest commit went on. */
  run(o?: { name?: string; result?: 'passed' | 'failed' | 'stopped' | 'running'; branch?: string; who?: Writer; fork?: boolean; silent?: boolean }): Promise<void>
  /** Somebody approves, or asks for changes. */
  review(n: number, said: 'approved' | 'changes_requested', who?: Writer, text?: string): Promise<void>
  release?(tag: string, o?: { name?: string; text?: string; who?: Writer }): Promise<void>
  deploy?(environment: string, o?: { result?: 'passed' | 'failed' | 'stopped'; branch?: string; who?: Writer }): Promise<void>
  /** The connection may read deployments from now on, at a host where that is a right of its own. */
  allowDeployments?(): Promise<void>
  /** Its number. */
  issue?(title: string, o?: { text?: string; labels?: string[]; who?: Writer }): Promise<number>
  label?(issue: number, label: string, who?: Writer): Promise<void>
  /** A comment below an issue. */
  say?(issue: number, text: string, who?: Writer): Promise<void>
}

export interface ReviewHostDriver {
  readonly news: HostNews
  readonly name: string
  readonly product: ReviewProduct
  readonly fullName: string
  readonly installationId: string
  readonly repositoryId: string
  readonly git: FakeGitRepository
  /** The page of a pull request. */
  page(n: number): string
  /** Its address with the place of a comment. */
  pageOf(n: number, comment: number): string
  /** Files on a new branch, and its pull request. */
  open(branch: string, files: Record<string, FileContent>, more: Opened): Promise<number>
  /** One more commit; `force`: in the place of all that were there. `who` pushes it; else whoever opens a pull request here when nobody is named. */
  push(n: number, files: Record<string, FileContent>, o: { force?: boolean; who?: Writer }): Promise<void>
  /** The branch of a pull request. */
  branch(n: number): string
  edit(n: number, change: { draft?: boolean; target?: string }): void
  end(n: number, how: 'merged' | 'closed'): void
  placed(n: number): Placed[]
  /** The comments that stand at no line. */
  said(n: number): string[]
  check(n: number, sha: string): { state: 'running' | 'good' | 'bad'; text: string } | null
  /** A person writes under a comment. Returns the number that the review knows it by. */
  answer(n: number, comment: number, body: string, who?: Writer): number
  /** The name that a person types for an account of this host. */
  loginOf(who: Writer): string
  /** The host's own number or name of a person's account, as their sign-in there (PRQ-6) gives it. */
  accountOf(who?: Writer): string
  /** A person closes a conversation, or opens it again. */
  close(n: number, comment: number, closed: boolean): void
  /** A person takes a comment away; null: this host keeps comments that have answers. */
  remove(n: number, comment: number): void
  /** The comment says something else from now on, and nobody is told. */
  rewrite(n: number, comment: number, body: string): void
  /** Sets the webhook up. From then on `tell` and `tellComment` send what the host sends. */
  hook(): Promise<void>
  tell(n: number, what: Told, before?: string): Promise<void>
  tellComment(n: number, comment: number, answer: number): Promise<void>
  /** A person writes a comment below the pull request, beside a line of the change or under another comment, and the host tells of it (DOR-9). Its number. */
  write(n: number, body: string, o?: { who?: Writer; at?: { path: string; line: number }; under?: number }): Promise<number>
  /** What stands in the conversation of a comment after it, or on GitHub below the pull request, where it has none. */
  after(n: number, comment: number): Array<{ id: number; body: string }>
  /** The signs that somebody put on a comment. */
  signs(n: number, comment: number): number
  /** Whether a person may push to the repository. */
  mayPush(who: Writer, may: boolean): Promise<void>
  /** A rule that takes nothing onto the branch but from a pull request. */
  protect(branch: string): Promise<void>
  /** The next calls whose address has `path` get this answer. */
  fail(path: RegExp, status: number, o?: { times?: number; retryAfter?: number; method?: string }): void
  repair(): void
  /** The token may from now on do less: read alone, or comment and set no status. */
  weaken(may: 'read' | 'comment' | 'all'): void
  /** What the CI says of its newest commit, under the name `ci` (PRQ-9). */
  ci(n: number, state: 'passed' | 'failed' | 'running'): Promise<void>
  /** Azure DevOps alone: what says how it stands without the push that it is about. */
  loose?: {
    /** A build that a policy of the branch asks for, of the newest commit. */
    build(n: number, state: 'passed' | 'failed' | 'running'): void
    /** A status that names no push. */
    status(n: number, name: string): void
    /** The branch has no policy any more. */
    noPolicy(): void
    /** Whether our account may see builds. */
    showBuilds(may: boolean): void
  }
  /** The approvals of our account that stand there (PRQ-9), with their commit where the host keeps one. */
  approved(n: number): Array<{ commit: string | null }>
  /** Our account is signed in by hand, and approves. */
  approvedByHand(n: number): void
  /** The calls to the host since the last call, without Git's own. */
  asked(): string[]
}
export interface Writer {
  id: string
  name: string
}
export const OTTO: Writer = { id: '7001', name: 'octo-owner' }
/** Who opens the merge requests of the made-up GitLab when nobody is named. */
const ANYBODY = { name: 'a-person' }

/** `by`: the name that the made-up host knows whoever pushes by. */
const written = (git: FakeGitRepository, branch: string, files: Record<string, FileContent>, parent: string | null, by: string, force = false): void => {
  // two pull requests with the same change are two commits, also within one second
  if (!git.write(branch, files, { parent, force, by, message: `A change on ${branch}` })) throw new Error('the commit is empty')
}
const pushed = (git: FakeGitRepository, branch: string, files: Record<string, FileContent>, o: { force?: boolean }, by: string): void => written(git, branch, files, o.force ? git.mergeBase('main', git.head(branch)!) : git.head(branch), by, o.force)
const lineOf = (spot: Partial<FakeSpot> | undefined) => ({ side: spot?.side ?? 'new', line: spot?.line ?? null, startLine: spot?.startLine ?? null, text: spot?.text ?? null, commit: spot?.commit })

export class HostReviewWorld extends ReviewWorld {
  gitlab!: FakeGitLab
  az!: AzureDevOpsWorld
  bb!: BitbucketWorld
  app!: WorldApp
  readonly secrets: string[] = []
  readonly drivers: ReviewHostDriver[] = []
  protected override readonly hooks = [WEBHOOK_JOB, GITLAB_WEBHOOK_JOB, AZURE_WEBHOOK_JOB, BITBUCKET_WEBHOOK_JOB]
  private made = 0
  /** Who may push at Azure DevOps, which says it to nobody but themselves. */
  readonly pushers = new Map<string, boolean>()
  /** Who may do what in GitLab's projects. */
  private readonly members = new Map<number, Record<number, 'developer'>>()

  protected override async depsOf(): Promise<AppDeps> {
    const { w } = this
    const audit = createAuditSink({ db: w.t.db, env: 'test' })
    this.gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test', now: () => w.clock.now })
    this.gitlab.addGroup({ id: 77, fullPath: 'acme' })
    this.az = await azureDevOpsWorld(w, { auditSink: audit, logger: this.log.logger })
    this.bb = await bitbucketWorld(w, { auditSink: audit, logger: this.log.logger })
    // one set of connections for all hosts
    this.az.net.route('gitlab.test', { addresses: ['93.184.215.14'], port: this.gitlab.port })
    for (const host of [API_HOST, WEB_HOST, new URL(this.bb.dataCenter.baseUrl).host]) this.az.net.route(host, { addresses: ['104.192.142.25'], port: this.bb.server.port })
    const { gitTokens } = this.az
    for (const key of ['cloud.azure_devops', 'cloud.bitbucket']) await this.flag(key, true)
    this.app = w.app({ deps: { gitTokens } })
    const { bus } = w.deps.git
    registerGitLabWebhookJob(this.registry, () => ({ ...gitTokens, pushesEnabled: () => true }), () => bus)
    registerAzureWebhookJob(this.registry, () => ({ ...gitTokens, enabled: () => true }), () => bus)
    registerBitbucketWebhookJob(this.registry, () => ({ ...gitTokens, enabled: () => true, wholeCommit: wholeCommitOf({ db: w.t.db, gitTokens }) }), () => bus)
    return { ...w.deps, gitTokens }
  }

  async flag(key: string, on: boolean): Promise<void> {
    await this.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: on, percent: on ? 100 : 0 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await this.w.deps.flags.refresh()
  }

  override async close(): Promise<string[]> {
    const tokens = [...this.secrets, ...(this.az?.secrets ?? []), ...(this.bb?.secrets ?? [])]
    const seen = [...this.log.lines, ...(this.app?.lines ?? [])].filter((l) => tokens.some((t) => l.includes(t)))
    this.gitlab?.stop()
    await this.az?.stop()
    await this.bb?.stop()
    return [...seen, ...(await super.close())]
  }

  // ── what a test does on any host ──────────────────────────────────────────

  private step = 0
  /** Files on a new branch, and a pull request of it. */
  async pr(h: ReviewHostDriver, files: Record<string, FileContent>, more: Opened = {}): Promise<number> {
    this.tick()
    const n = await h.open(`change-${++this.step}`, files, { title: 'Add up the orders', body: 'The total of all orders.', ...more })
    await h.tell(n, 'opened')
    return n
  }
  /** One more commit; `force`: in the place of all that were there. */
  async commit(h: ReviewHostDriver, n: number, files: Record<string, FileContent>, o: { force?: boolean; who?: Writer } = {}): Promise<string> {
    const before = this.newest(h, n)
    this.tick()
    await h.push(n, files, o)
    await h.tell(n, 'changed', before)
    return this.newest(h, n)
  }
  /** After the tests of one repository: its reviews end, and its workspaces are gone: an organisation of this plan has room for 20, and three at once. */
  async leave(h: ReviewHostDriver): Promise<void> {
    await this.turnOn(h.fullName, { isOn: false })
    await this.w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted' where org_id = ${this.A} and id in (select workspace_id from workspace_repositories where repository_id = ${h.repositoryId})`
    await this.w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped' where org_id = ${this.A} and state <> 'deleted'`
  }
  newest(h: ReviewHostDriver, n: number): string {
    return h.git.head(h.branch(n))!
  }
  /** The summaries of ours on a pull request. */
  summariesOf(h: ReviewHostDriver, n: number): string[] {
    const mark = wordsOfHost(h.product).hidden(SUMMARY_MARK)
    return h.said(n).filter((s) => s.startsWith(mark))
  }
  /** The hosts keep times: every change is a second later than the one before. */
  tick(ms = 1_000): void {
    this.w.clock.now = Math.max(this.now(), this.w.clock.now + ms)
  }
  /** The looks that are due now, and the jobs that they begin. */
  async lookNow(): Promise<Error[]> {
    this.skew += 300_000
    this.tick()
    await this.w.t.admin`insert into jobs (id, kind, payload, max_attempts, run_at) values (${Bun.randomUUIDv7()}, ${LOOK_SWEEP_JOB}, '{}'::jsonb, 1, now())`
    const errors = [...(await this.run(LOOK_SWEEP_JOB)), ...(await this.run(LOOK_JOB, { places: 50 }))].filter((e): e is Error => e !== null)
    return [...errors, ...(await this.settle())]
  }

  protected override commitOf(req: SpecAgentJobRequest): string {
    const { repositoryPath, ref, commit } = req.checkout!
    const h = this.drivers.find((d) => d.fullName === repositoryPath.slice(REPOSITORY_MOUNT_ROOT.length + 1))
    if (!h) return super.commitOf(req)
    return commit ?? h.git.head(h.branch(Number(/\d+/.exec(ref)![0])))!
  }

  private async connected(h: ReviewHostDriver): Promise<ReviewHostDriver> {
    this.repoId[h.fullName] = h.repositoryId
    this.drivers.push(h)
    return h
  }

  // ── the hosts ─────────────────────────────────────────────────────────────

  async onGitLab(files: Record<string, string>, o: { visibility?: 'private' | 'public' } = {}): Promise<ReviewHostDriver> {
    const { gitlab } = this
    const id = 9_000 + ++this.made
    const path = `shop-${this.made}`
    gitlab.addProject({ id, path, groupId: 77, visibility: o.visibility ?? 'private' })
    gitlab.seedRepository(id, files)
    const token = ['glpat', randomBytes(15).toString('base64url')].join('-')
    const held: FakeGitLabToken = { kind: 'project', targetId: id, scopes: ['api', 'read_repository', 'write_repository'] }
    this.secrets.push(token)
    gitlab.addToken(token, held)
    this.members.set(Number(OTTO.id), { ...this.members.get(Number(OTTO.id)), [id]: 'developer' })
    const author = 'a-person'
    gitlab.people.add({ id: gitlab.idOf(author), login: author, name: 'A Person', email: 'person@example.test', roles: this.members.get(Number(OTTO.id)) })
    gitlab.people.add({ id: Number(OTTO.id), login: OTTO.name, name: 'Otto Owner', email: 'otto@octo.test', roles: this.members.get(Number(OTTO.id)) })
    const { owner } = this.c.members.A
    const created = await this.app.call(owner, 'POST', `/api/v1/orgs/${this.A}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: path })
    if (created.status !== 201) throw new Error(`the connection answered ${created.status} ${created.text}`)
    const installationId = created.body.installation.id as string
    const git = new FakeGitRepository(gitlab.repositoryPath(id))
    const mr = (n: number) => gitlab.mergeRequest(id, n)
    const us = `project_${id}_bot_${'0'.repeat(8)}`
    let send: ((event: string, body: Record<string, unknown>) => Promise<void>) | null = null
    let read = gitlab.requests.length
    const made = () => gitlab.news(id)
    const person = (who: Writer) => ({ id: Number(who.id), login: who.name, name: who.name })
    const time = () => new Date(this.w.clock.now).toISOString()
    const tellNote = async (n: number, id: number) => {
      const talk = mr(n).discussions.find((d) => d.notes.some((x) => x.id === id))!
      const note = talk.notes.find((x) => x.id === id)!
      await send?.('Note Hook', { object_kind: 'note', event_type: 'note', project, object_attributes: { id: note.id, note: note.body, noteable_type: 'MergeRequest', discussion_id: talk.id, author_id: Number(OTTO.id), action: 'create' }, merge_request: { iid: n, state: mr(n).state } })
    }
    const project = { id, path_with_namespace: `acme/${path}`, visibility_level: o.visibility === 'public' ? 20 : 0 }
    return this.connected({
      name: 'GitLab', product: 'gitlab', fullName: `acme/${path}`, installationId, repositoryId: created.body.repositories[0].id, git,
      news: {
        run: async ({ name = 'Tests', result = 'passed', branch = 'main', who = OTTO, fork, silent } = {}) => {
          const run = made().run({ name, result, branch, sha: git.head(branch)!, by: person(who), ...(fork ? { source: 'external_pull_request_event' } : {}) })
          if (!silent) await send?.('Pipeline Hook', { object_kind: 'pipeline', project, object_attributes: { id: run.id, ref: branch, status: { passed: 'success', failed: 'failed', stopped: 'canceled', running: 'running' }[result] }, commit: { message: 'A secret plan' } })
        },
        review: async (n, said, who = OTTO) => {
          if (said === 'approved') gitlab.approve(id, n, who.name)
          // who asks for changes takes the own approval back with it
          else mr(n).approvedBy = mr(n).approvedBy.filter((name) => name !== who.name)
          mr(n).reviewers.set(who.name, said === 'approved' ? 'approved' : 'requested_changes')
          Object.assign(mr(n), { updatedAt: time() })
          await send?.('Merge Request Hook', { object_kind: 'merge_request', project, object_attributes: { iid: n, id: 90_000 + n, action: 'approved', state: 'opened', last_commit: { id: git.head(mr(n).sourceBranch) } } })
        },
        release: async (tag, { name, text, who = OTTO } = {}) => {
          made().release({ tag, by: person(who), ...(name ? { name } : {}), ...(text ? { text } : {}) })
          await send?.('Release Hook', { object_kind: 'release', project, tag, name, description: text, action: 'create' })
        },
        deploy: async (environment, { result = 'passed', branch = 'main', who = OTTO } = {}) => {
          made().deploy({ environment, result, run: made().run({ name: 'Deploy', branch, sha: git.head(branch)!, by: person(who) }) })
          await send?.('Deployment Hook', { object_kind: 'deployment', project, environment, status: { passed: 'success', failed: 'failed', stopped: 'canceled' }[result] })
        },
        issue: async (title, { text, labels, who = OTTO } = {}) => {
          const { iid } = made().issue({ title, by: person(who), ...(text ? { text } : {}), ...(labels ? { labels } : {}) })
          await send?.('Issue Hook', { object_kind: 'issue', project, object_attributes: { iid, title, description: text, action: 'open' } })
          return iid
        },
        label: async (iid, label, who = OTTO) => {
          made().label(iid, label, person(who))
          await send?.('Issue Hook', { object_kind: 'issue', project, object_attributes: { iid, action: 'update' }, changes: { labels: {} } })
        },
        say: async (iid, text, who = OTTO) => {
          const said = made().say(iid, text, person(who))
          await send?.('Note Hook', { object_kind: 'note', event_type: 'note', project, object_attributes: { id: said, note: text, noteable_type: 'Issue', action: 'create' }, issue: { iid } })
        },
      },
      page: (n) => `https://gitlab.test/acme/${path}/-/merge_requests/${n}`,
      pageOf: (n, c) => `https://gitlab.test/acme/${path}/-/merge_requests/${n}#note_${c}`,
      branch: (n) => mr(n).sourceBranch,
      push: async (n, files, o) => pushed(git, mr(n).sourceBranch, files, o, (o.who ?? ANYBODY).name),
      open: async (branch, files, more) => {
        written(git, branch, files, git.head('main'), (more.pushedBy ?? more.who ?? ANYBODY).name)
        let sourceProjectId: number | undefined
        if (more.fork) gitlab.addProject({ id: (sourceProjectId = 19_000 + ++this.made), path: `fork-${this.made}`, groupId: 77, visibility: 'public' })
        const made = gitlab.openMergeRequest(id, { source: branch, target: more.target, title: more.title!, description: more.body, draft: more.draft, sourceProjectId, ...(more.who ? { author: more.who.name } : {}) })
        made.createdAt = new Date(this.w.clock.now).toISOString()
        return made.iid
      },
      edit: (n, change) => void Object.assign(mr(n), { ...(change.draft === undefined ? {} : { draft: change.draft }), ...(change.target ? { targetBranch: change.target } : {}), updatedAt: new Date(this.w.clock.now).toISOString() }),
      end: (n, how) => void Object.assign(mr(n), { state: how, updatedAt: time(), ...(how === 'merged' ? { mergedAt: time() } : {}) }),
      placed: (n) => mr(n).discussions.flatMap((d) => {
        const [first, ...answers] = d.notes
        return first?.position ? [{ id: first.id, body: first.body, path: first.position.path, ...lineOf(first.position), resolved: first.resolved === true, task: null, answers: answers.map((a) => ({ id: a.id, body: a.body })) }] : []
      }),
      said: (n) => mr(n).discussions.flatMap((d) => (d.notes[0]?.position ? [] : d.notes.map((x) => x.body))),
      check: (_n, sha) => {
        const s = gitlab.statuses(id).filter((x) => x.sha === sha && x.name === REVIEW_CHECK_NAME).at(-1)
        return s ? { state: s.status === 'pending' || s.status === 'running' ? 'running' : s.status === 'success' ? 'good' : 'bad', text: s.description ?? '' } : null
      },
      answer: (n, c, body, who = OTTO) => gitlab.answerNote(id, n, c, { body, author: who.name, authorId: Number(who.id) }),
      write: async (n, body, { who = OTTO, at, under } = {}) => {
        const by = { body, author: who.name, authorId: Number(who.id), createdAt: time() }
        const made = under === undefined ? gitlab.addNote(id, n, { ...by, ...(at ? { position: { ...at, side: 'new' as const, startLine: null, commit: git.head(mr(n).sourceBranch)! } } : {}) }) : gitlab.answerNote(id, n, under, by)
        await tellNote(n, made)
        return made
      },
      after: (n, c) => {
        const { notes } = mr(n).discussions.find((d) => d.notes.some((x) => x.id === c))!
        return notes.slice(notes.findIndex((x) => x.id === c) + 1).map((x) => ({ id: x.id, body: x.body }))
      },
      signs: (n, c) => mr(n).discussions.flatMap((d) => d.notes).find((x) => x.id === c)!.emojis?.length ?? 0,
      mayPush: async (who, may) => {
        const roles: Record<number, 'developer' | 'reporter'> = { ...this.members.get(Number(who.id)), [id]: may ? 'developer' : 'reporter' }
        this.members.set(Number(who.id), roles as Record<number, 'developer'>)
        gitlab.people.add({ id: Number(who.id), login: who.name, name: who.name, email: `${who.name}@octo.test`, roles })
      },
      protect: async (branch) => gitlab.protectBranch(id, branch),
      loginOf: (who) => who.name,
      accountOf: (who = OTTO) => who.id,
      close: (n, c, closed) => gitlab.resolveNote(id, n, c, closed ? { id: Number(OTTO.id), username: OTTO.name } : null),
      remove: (n, c) => void (mr(n).discussions = mr(n).discussions.filter((d) => d.notes[0]!.id !== c)),
      rewrite: (n, c, body) => void (mr(n).discussions.flatMap((d) => d.notes).find((x) => x.id === c)!.body = body),
      hook: async () => {
        const signing = newSigningToken()
        const res = await this.app.call(owner, 'POST', `/api/v1/orgs/${this.A}/git/connections/${installationId}/webhook`, { signingToken: signing.text })
        if (res.status !== 200) throw new Error(`the webhook answered ${res.status} ${res.text}`)
        send = async (event, body) => {
          const d = gitlabWebhook({ event, body, signingKey: signing.key, timestamp: Math.floor(this.w.clock.now / 1000) })
          const answer = await this.app.fetch(`${BASE}/api/v1/webhooks/gitlab/${installationId}`, { method: 'POST', headers: d.headers, body: d.body })
          if (answer.status !== 202) throw new Error(`the webhook route answered ${answer.status}`)
        }
      },
      tell: async (n, what, before) => {
        const { state, sourceBranch, draft } = mr(n)
        const isDraftNews = what === 'draft' || what === 'ready'
        await send?.('Merge Request Hook', {
          object_kind: 'merge_request', project,
          object_attributes: { iid: n, id: 90_000 + n, action: { opened: 'open', changed: 'update', draft: 'update', ready: 'update', merged: 'merge', closed: 'close' }[what], state, draft, last_commit: { id: git.head(sourceBranch) }, ...(before ? { oldrev: before } : {}) },
          changes: isDraftNews ? { draft: { previous: what === 'ready', current: what === 'draft' } } : {},
        })
      },
      tellComment: (n, _c, answer) => tellNote(n, answer),
      fail: (at, status, f = {}) => gitlab.failNext(f.times ?? 1, status, { path: at, ...(f.retryAfter ? { retryAfter: String(f.retryAfter) } : {}) }),
      repair: () => gitlab.clearFailures(),
      weaken: (may) => void Object.assign(held, { scopes: may === 'read' ? ['read_api', 'read_repository'] : ['api', 'read_repository', 'write_repository'], role: may === 'comment' ? 'reporter' : undefined }),
      ci: async (n, state) => void gitlab.runPipeline(id, n, [{ name: 'ci', state }]),
      approved: (n) => mr(n).approvedBy.filter((who) => who === us).map(() => ({ commit: null })),
      approvedByHand: (n) => gitlab.approve(id, n, us),
      asked: () => {
        const part = gitlab.requests.slice(read)
        read = gitlab.requests.length
        return part.filter((r) => r.includes(' /api/'))
      },
    })
  }

  async onAzureDevOps(files: Record<string, string>, o: { visibility?: 'private' | 'public' } = {}): Promise<ReviewHostDriver> {
    const { az } = this
    const { owner } = this.c.members.A
    const r = await az.connect(this.app, owner, this.A, { files, ...o })
    const { repository } = r
    const pr = (n: number) => repository.pullRequests.find((p) => p.id === n)!
    const at = (n: number, id: number) => {
      const { thread, comment } = azureThreadOf(id)
      const found = pr(n).threads.find((t) => t.id === thread)!
      return { thread: found, comment }
    }
    const { boards } = r.organisation
    const loginOf = (who: { name: string } = { name: 'person' }) => `${who.name}@example.test`
    const person = (who: Writer) => ({ id: who.id, login: loginOf(who), name: who.name })
    // one account has one id in the whole organisation
    const member = (who: Writer) => boards.person(who.name, `${who.name}@example.test`, { id: who.id })
    let send: ((event: object) => Promise<number>) | null = null
    const told = async (event: object) => {
      if (!send) return
      const status = await send(event)
      if (status !== 202) throw new Error(`the webhook route answered ${status}`)
    }
    return this.connected({
      name: 'Azure DevOps', product: 'azure_devops', fullName: r.fullName, installationId: r.installationId, repositoryId: r.gitRepositoryId, git: repository.git,
      news: {
        run: async ({ name = 'Tests', result = 'passed', branch = 'main', who = OTTO, fork } = {}) => void repository.news.run({ name, result, branch, sha: repository.git.head(branch)!, by: person(who), ...(fork ? { fork } : {}) }),
        review: async (n, said, who = OTTO) => {
          const [id, vote] = [who.id, said === 'approved' ? 10 : -10] as const
          const own = pr(n).votes.find((v) => v.id === id)
          if (own) own.vote = vote
          else pr(n).votes.push({ id, name: who.name, email: `${who.name}@example.test`, vote })
          await told(azurePullRequestEvent('updated', repository, pr(n)))
        },
        deploy: async (environment, { result = 'passed', branch = 'main', who = OTTO } = {}) =>
          void repository.news.deploy({ environment, result, run: repository.news.run({ name: 'Deploy', branch, sha: repository.git.head(branch)!, by: person(who) }) }),
        issue: async (title, { text, labels, who = OTTO } = {}) => boards.add(AZURE_PROJECT, { title, type: 'Bug', by: member(who), ...(text ? { text } : {}), ...(labels ? { tags: labels } : {}) }),
        label: async (id, label, who = OTTO) => boards.change(id, { tags: [...String(boards.fieldsOf(id)['System.Tags'] ?? '').split(';').map((t) => t.trim()).filter(Boolean), label], by: member(who) }),
      },
      page: (n) => `${r.url}/pullrequest/${n}`,
      pageOf: (n, c) => `${r.url}/pullrequest/${n}?discussionId=${azureThreadOf(c).thread}`,
      branch: (n) => pr(n).source,
      push: async (n, files, o) => {
        pushed(repository.git, pr(n).source, files, o, loginOf(o.who))
        // Azure DevOps counts it at once, also when nobody asks before the next one
        const head = repository.git.head(pr(n).source)!
        pr(n).iterations.push({ head, base: repository.git.mergeBase(pr(n).target, head)!, at: this.w.clock.now })
      },
      open: async (branch, files, more) => {
        written(repository.git, branch, files, repository.git.head('main'), loginOf(more.pushedBy ?? more.who))
        return repository.pullRequest({ source: branch, target: more.target, title: more.title, description: more.body, draft: more.draft, fork: more.fork, ...(more.who ? { author: { name: more.who.name, email: `${more.who.name}@example.test` } } : {}) }).id
      },
      edit: (n, change) => void Object.assign(pr(n), change),
      end: (n, how) => {
        if (how === 'closed') repository.abandon(n)
        else if (!repository.complete(n)) throw new Error('the pull request conflicts')
      },
      placed: (n) => pr(n).threads.flatMap((t) => {
        const [first, ...answers] = t.comments.filter((c) => !c.deleted)
        return t.file && first && !t.deleted ? [{ id: azureCommentId(t.id, first.id), body: first.content, ...lineOf(t.file), path: t.file.path, resolved: ['fixed', 'closed', 'wontfix', 'wontFix', 'byDesign'].includes(t.status), task: null, answers: answers.map((a) => ({ id: azureCommentId(t.id, a.id), body: a.content })) }] : []
      }),
      said: (n) => pr(n).threads.flatMap((t) => (t.file ? [] : t.comments.filter((c) => !c.deleted).map((c) => c.content))),
      check: (n, sha) => {
        const iteration = pr(n).iterations.findIndex((i) => i.head === sha) + 1
        const s = pr(n).statuses.filter((x) => x.genre === 'nexgile' && x.name === 'review' && x.iteration === iteration).at(-1)
        return s ? { state: s.state === 'pending' ? 'running' : ['succeeded', 'notApplicable'].includes(s.state) ? 'good' : 'bad', text: s.description ?? '' } : null
      },
      answer: (n, c, body, who = OTTO) => {
        const { thread, comment } = at(n, c)
        const id = Math.max(...thread.comments.map((x) => x.id)) + 1
        thread.comments.push({ id, author: who.id, content: body, type: 'text', parent: comment, by: { displayName: who.name, uniqueName: `${who.name}@example.test` } })
        return azureCommentId(thread.id, id)
      },
      write: async (n, body, { who = OTTO, at: place, under } = {}) => {
        const by = { author: who.id, content: body, type: 'text' as const, by: { displayName: who.name, uniqueName: `${who.name}@example.test` }, at: new Date(this.w.clock.now).toISOString() }
        const old = under === undefined ? null : at(n, under)
        const thread = old?.thread ?? {
          id: Math.max(0, ...pr(n).threads.map((t) => t.id)) + 1, status: 'active', comments: [], deleted: false,
          ...(place ? { file: { ...place, side: 'new' as const, startLine: null, commit: repository.git.head(pr(n).source)! }, context: { iteration: pr(n).iterations.length, change: 1 } } : {}),
        }
        const made = { id: Math.max(0, ...thread.comments.map((x) => x.id)) + 1, ...by, ...(old ? { parent: old.comment } : {}) }
        thread.comments.push(made)
        if (!old) pr(n).threads.push(thread)
        await told(azureCommentEvent(repository, pr(n), thread.id, made))
        return azureCommentId(thread.id, made.id)
      },
      after: (n, c) => {
        const { thread, comment } = at(n, c)
        return thread.comments.filter((x) => x.id > comment && !x.deleted).map((x) => ({ id: azureCommentId(thread.id, x.id), body: x.content }))
      },
      signs: (n, c) => at(n, c).thread.likes?.filter((id) => id === at(n, c).comment).length ?? 0,
      mayPush: async (who, may) => void this.pushers.set(who.id, may),
      protect: async (branch) => void repository.policies.push({ branch, type: 'Minimum number of reviewers', status: 'queued', blocking: true }),
      loginOf,
      accountOf: (who = OTTO) => who.id,
      close: (n, c, closed) => void (at(n, c).thread.status = closed ? 'fixed' : 'active'),
      remove: (n, c) => {
        const { thread, comment } = at(n, c)
        thread.comments.find((x) => x.id === comment)!.deleted = true
      },
      rewrite: (n, c, body) => {
        const { thread, comment } = at(n, c)
        thread.comments.find((x) => x.id === comment)!.content = body
      },
      hook: async () => void (send = await az.hook(this.app, owner, this.A, r.installationId)),
      tell: (n, what) => told(azurePullRequestEvent(what === 'opened' ? 'created' : 'updated', repository, pr(n))),
      tellComment: async (n, _c, answer) => {
        const { thread, comment } = at(n, answer)
        await told(azureCommentEvent(repository, pr(n), thread.id, thread.comments.find((x) => x.id === comment)!))
      },
      fail: (path, status, f = {}) => void az.server.fail({ path, times: f.times ?? 1, ...(f.method ? { method: f.method } : {}) }, { kind: 'status', status, ...(f.retryAfter ? { retryAfter: f.retryAfter } : {}) }),
      repair: () => az.server.clearFaults(),
      weaken: (may) => {
        if (may === 'all') repository.denyPullRequests.clear()
        else repository.denyPullRequests.add(r.clientId)
      },
      ci: async (n, state) => {
        const { iterations, statuses } = pr(n)
        statuses.push({ id: statuses.length + 1, state: { passed: 'succeeded', failed: 'failed', running: 'pending' }[state], description: null, genre: null, name: 'ci', targetUrl: null, iteration: iterations.length })
      },
      loose: {
        build: (n, state) => void repository.build(pr(n).source, [{ name: 'build', state }], { policy: 'main' }),
        status: (n, name) => void pr(n).statuses.push({ id: pr(n).statuses.length + 1, state: 'succeeded', description: null, genre: null, name, targetUrl: null, iteration: null, at: this.w.clock.now }),
        noPolicy: () => void repository.policies.splice(0),
        showBuilds: (may) => void (may ? r.organisation.noBuilds.delete(r.clientId.toLowerCase()) : r.organisation.noBuilds.add(r.clientId.toLowerCase())),
      },
      approved: (n) => pr(n).votes.filter((v) => v.id !== undefined && v.vote > 0).map(() => ({ commit: null })),
      approvedByHand: (n) => {
        const own = pr(n).votes.find((v) => v.id !== undefined)
        if (own) own.vote = 10
        else pr(n).votes.push({ id: r.userId, name: 'nexgile', email: r.userId, vote: 10 })
      },
      asked: () => az.asked(),
    })
  }

  async onBitbucketCloud(files: Record<string, string>, o: { visibility?: 'private' | 'public' } = {}): Promise<ReviewHostDriver> {
    const { bb } = this
    const { owner } = this.c.members.A
    const r = await bb.connect(this.app, owner, this.A, { files, ...o })
    const { repository } = r
    const pr = (n: number) => repository.pullRequests.find((p) => p.id === n)!
    const at = (n: number, id: number) => pr(n).comments.find((c) => c.id === id)!
    let send: ((key: string, event: object) => Promise<number>) | null = null
    const told = async (key: string, event: object) => {
      if (!send) return
      const status = await send(key, event)
      if (status !== 202) throw new Error(`the webhook route answered ${status}`)
    }
    const people = new Map<string, ReturnType<typeof bb.fake.person>>()
    const personOf = (who: Writer) => people.get(who.id) ?? people.set(who.id, bb.fake.person(who.name)).get(who.id)!
    return this.connected({
      name: 'Bitbucket Cloud', product: 'bitbucket_cloud', fullName: r.fullName, installationId: r.installationId, repositoryId: r.gitRepositoryId, git: repository.git,
      news: {
        run: async ({ name = 'Tests', result = 'passed', branch = 'main', silent } = {}) => {
          const [commit, state] = [repository.git.head(branch)!, { passed: 'SUCCESSFUL', failed: 'FAILED', stopped: 'STOPPED', running: 'INPROGRESS' }[result]]
          const kept = repository.statuses(commit) as FakeBuildStatus[]
          const own = kept.find((s) => s.key === name)
          const is = { key: name, name, state, url: `${r.url}/pipelines/1`, description: '', refname: branch, at: this.w.clock.now }
          if (own) Object.assign(own, is, { updates: own.updates + 1 })
          else kept.push({ ...is, updates: 1 })
          const { actor, repository: about } = repository.event({ changes: [] }) as unknown as { actor: object; repository: object }
          if (!silent) await told(own ? 'repo:commit_status_updated' : 'repo:commit_status_created', { actor, repository: about, commit_status: { key: name, name, state, type: 'build', links: { commit: { href: `https://api.bitbucket.org/2.0/repositories/${r.fullName}/commit/${commit}` } } } })
        },
        review: async (n, said, who = OTTO) => {
          const by = personOf(who)
          pr(n).verdicts.set(by, said)
          ;(pr(n).verdictsAt ??= new Map()).set(by, this.w.clock.now)
          await told(said === 'approved' ? 'pullrequest:approved' : 'pullrequest:changes_request_created', repository.event({ pullRequest: n }))
        },
        deploy: async (environment, { result = 'passed', branch = 'main', who = OTTO } = {}) => {
          const { uuid, displayName, nickname } = personOf(who)
          repository.news.deploy({ environment, result, run: repository.news.run({ name: 'Deploy', branch, sha: repository.git.head(branch)!, by: { id: uuid, login: nickname, name: displayName } }) })
        },
        allowDeployments: async () => void bb.fake.token(r.token, { kind: 'workspace', target: r.fullName.split('/')[0]!, scopes: ['repository:write', 'pullrequest:write', 'pipeline'] }),
      },
      page: (n) => `${r.url}/pull-requests/${n}`,
      pageOf: (n, c) => `${r.url}/pull-requests/${n}/_/diff#comment-${c}`,
      branch: (n) => pr(n).source,
      push: async (n, files, o) => pushed(repository.git, pr(n).source, files, o, o.who ? personOf(o.who).displayName : 'Ada Example'),
      open: async (branch, files, more) => {
        written(repository.git, branch, files, repository.git.head('main'), 'Ada Example')
        return repository.pullRequest({ source: branch, destination: more.target, title: more.title, description: more.body, draft: more.draft, ...(more.fork ? { fork: 'someone/web-shop' } : {}), ...(more.who ? { author: personOf(more.who) } : {}) }).id
      },
      edit: (n, { draft, target }) => void Object.assign(pr(n), { ...(draft === undefined ? {} : { draft }), ...(target ? { destination: target } : {}) }),
      end: (n, how) => {
        if (how === 'closed') repository.decline(n)
        else if (!repository.merge(n)) throw new Error('the pull request conflicts')
      },
      placed: (n) => pr(n).comments.flatMap((c) => {
        if (!c.inline || c.deleted || c.parent) return []
        const tasks = pr(n).tasks.filter((t) => t.comment === c.id)
        const within = (id: number): number => at(n, id).parent ? within(at(n, id).parent!) : id
        return [{ id: c.id, body: c.body, path: c.inline.path, ...lineOf(c.spot), resolved: c.resolved === true, task: tasks.length > 0 ? tasks.every((t) => t.isDone) : null, answers: pr(n).comments.filter((a) => a.parent && !a.deleted && within(a.id) === c.id).map((a) => ({ id: a.id, body: a.body })) }]
      }),
      said: (n) => pr(n).comments.filter((c) => !c.inline && !c.parent && !c.deleted).map((c) => c.body),
      check: (_n, sha) => {
        const s = repository.statuses(sha).find((x) => x.key === BITBUCKET_REVIEW_KEY)
        return s ? { state: s.state === 'INPROGRESS' ? 'running' : s.state === 'SUCCESSFUL' ? 'good' : 'bad', text: s.description } : null
      },
      answer: (n, c, body, who = OTTO) => repository.comment(n, body, personOf(who), { parent: c }).id,
      write: async (n, body, { who = OTTO, at: place, under } = {}) => {
        const { id } = repository.comment(n, body, personOf(who), { ...(place ? { inline: { path: place.path, to: place.line } } : {}), ...(under === undefined ? {} : { parent: under }) })
        await told('pullrequest:comment_created', { ...repository.event({ pullRequest: n }), comment: { id, ...(under === undefined ? {} : { parent: { id: under } }), content: { raw: body } } })
        return id
      },
      after: (n, c) => {
        const top = (id: number): number => at(n, id).parent ? top(at(n, id).parent!) : id
        return pr(n).comments.filter((x) => x.id > c && !x.deleted && top(x.id) === top(c)).map((x) => ({ id: x.id, body: x.body }))
      },
      signs: () => 0,
      mayPush: async (who, may) => {
        this.pushers.set(who.id, may)
        bb.fake.mayIn(personOf(who), r.fullName, may ? 'write' : 'read')
      },
      protect: async (branch) => void (repository.branchingModel = { development: branch, production: 'main', releasePrefix: 'release/' }),
      loginOf: (who) => personOf(who).nickname,
      accountOf: (who = OTTO) => personOf(who).uuid,
      close: (n, c, closed) => void Object.assign(at(n, c), { resolved: closed, resolvedBy: closed ? personOf(OTTO) : undefined }),
      remove: (n, c) => void (at(n, c).deleted = true),
      rewrite: (n, c, body) => void (at(n, c).body = body),
      hook: async () => void (send = await bb.hook(this.app, owner, this.A, r.installationId)),
      tell: (n, what) => told({ opened: 'pullrequest:created', changed: 'pullrequest:updated', draft: 'pullrequest:updated', ready: 'pullrequest:updated', merged: 'pullrequest:fulfilled', closed: 'pullrequest:rejected' }[what], repository.event({ pullRequest: n })),
      tellComment: async (n, c, answer) => told('pullrequest:comment_created', { ...repository.event({ pullRequest: n }), comment: { id: answer, parent: { id: c }, content: { raw: at(n, answer).body } } }),
      fail: (path, status, f = {}) => void bb.server.fail({ path, times: f.times ?? 1, ...(f.method ? { method: f.method } : {}) }, { kind: 'status', status, ...(f.retryAfter ? { retryAfter: f.retryAfter } : {}) }),
      repair: () => bb.server.clearFaults(),
      weaken: (may) => {
        bb.fake.token(r.token, { kind: 'workspace', target: r.fullName.split('/')[0]!, scopes: may === 'all' ? ['repository:write', 'pullrequest:write'] : may === 'read' ? ['repository'] : ['pullrequest'] })
      },
      ci: async (n, state) => {
        const kept = repository.statuses(repository.git.head(pr(n).source)!) as FakeBuildStatus[]
        const is = { state: { passed: 'SUCCESSFUL', failed: 'FAILED', running: 'INPROGRESS' }[state], updates: 1 }
        const own = kept.find((s) => s.key === 'ci')
        if (own) Object.assign(own, is)
        else kept.push({ key: 'ci', name: 'ci', url: `${r.url}/ci`, description: '', refname: null, ...is })
      },
      approved: (n) => [...pr(n).verdicts].filter(([who, what]) => what === 'approved' && who.uuid === r.account.uuid).map(() => ({ commit: null })),
      approvedByHand: (n) => void pr(n).verdicts.set([...pr(n).verdicts.keys()].find((who) => who.uuid === r.account.uuid) ?? r.account, 'approved'),
      asked: () => bb.asked().filter((a) => a.includes(`${API_HOST}/`)),
    })
  }

  async onBitbucketServer(files: Record<string, string>, o: { visibility?: 'private' | 'public' } = {}): Promise<ReviewHostDriver> {
    const { bb } = this
    const { owner } = this.c.members.A
    const r = await bb.connectServer(this.app, owner, this.A, { files, public: o.visibility === 'public' })
    const { repository } = r
    const pr = (n: number) => repository.pullRequests.find((p) => p.id === n)!
    const at = (n: number, id: number) => pr(n).comments.find((c) => c.id === id)!
    let send: ((key: string, event: object) => Promise<number>) | null = null
    const told = async (key: string, event: object) => {
      if (!send) return
      const status = await send(key, event)
      if (status !== 202) throw new Error(`the webhook route answered ${status}`)
    }
    const host = new URL(bb.dataCenter.baseUrl).host
    return this.connected({
      name: 'Bitbucket Data Center', product: 'bitbucket_server', fullName: r.fullName, installationId: r.installationId, repositoryId: r.gitRepositoryId, git: repository.git,
      news: {
        run: async ({ name = 'Tests', result = 'passed', branch = 'main' } = {}) => {
          const kept = repository.builds(repository.git.head(branch)!) as FakeServerBuild[]
          const own = kept.find((s) => s.key === name)
          const is = { key: name, name, state: { passed: 'SUCCESSFUL', failed: 'FAILED', stopped: 'CANCELLED', running: 'INPROGRESS' }[result], url: `${r.url}/builds`, description: '', ref: `refs/heads/${branch}`, at: this.w.clock.now }
          if (own) Object.assign(own, is, { updates: own.updates + 1 })
          else kept.push({ ...is, updates: 1 })
        },
        review: async (n, said, who = OTTO) => {
          const [user, status] = [bb.dataCenter.user(who.name), said === 'approved' ? 'APPROVED' : 'NEEDS_WORK'] as const
          const own = pr(n).reviewers.find((x) => x.user === user)
          if (own) own.status = status
          else pr(n).reviewers.push({ user, status })
          const key = said === 'approved' ? 'pr:reviewer:approved' : 'pr:reviewer:changes_requested'
          await told(key, repository.event({ pullRequest: n, key }))
        },
      },
      page: (n) => `${r.url}/pull-requests/${n}`,
      pageOf: (n, c) => `${r.url}/pull-requests/${n}/overview?commentId=${c}`,
      branch: (n) => pr(n).source,
      push: async (n, files, o) => pushed(repository.git, pr(n).source, files, o, o.who?.name ?? 'ada'),
      open: async (branch, files, more) => {
        written(repository.git, branch, files, repository.git.head('main'), 'ada')
        return repository.pullRequest({ source: branch, target: more.target, title: more.title, description: more.body, draft: more.draft, ...(more.fork ? { fork: '~SOMEONE/web-shop' } : {}), ...(more.who ? { author: bb.dataCenter.user(more.who.name) } : {}) }).id
      },
      edit: (n, change) => void Object.assign(pr(n), { ...change, updatedAt: this.w.clock.now }),
      end: (n, how) => {
        if (how === 'closed') repository.decline(n)
        else if (!repository.merge(n)) throw new Error('the pull request conflicts')
      },
      placed: (n) => pr(n).comments.flatMap((c) => {
        const all = (list: typeof c.answers): typeof c.answers => list.flatMap((a) => [a, ...all(a.answers)])
        const isTask = c.severity === 'BLOCKER'
        return c.anchor ? [{ id: c.id, body: c.text, path: c.anchor.path, ...lineOf(c.spot), resolved: isTask ? c.isDone === true : c.resolved, task: isTask ? c.isDone === true : null, answers: all(c.answers).map((a) => ({ id: a.id, body: a.text })) }] : []
      }),
      said: (n) => pr(n).comments.filter((c) => !c.anchor).map((c) => c.text),
      check: (_n, sha) => {
        const s = repository.builds(sha).find((x) => x.key === BITBUCKET_REVIEW_KEY)
        return s ? { state: s.state === 'INPROGRESS' ? 'running' : s.state === 'SUCCESSFUL' ? 'good' : 'bad', text: s.description } : null
      },
      answer: (n, c, body, who = OTTO) => repository.comment(n, body, bb.dataCenter.user(who.name), { answers: at(n, c) }).id,
      write: async (n, body, { who = OTTO, at: place, under } = {}) => {
        const all = (list: ReturnType<typeof pr>['comments']): typeof list => list.flatMap((a) => [a, ...all(a.answers)])
        const { id } = repository.comment(n, body, bb.dataCenter.user(who.name), {
          ...(place ? { anchor: { path: place.path, line: place.line, lineType: 'ADDED' as const, fileType: 'TO' as const } } : {}),
          ...(under === undefined ? {} : { answers: all(pr(n).comments).find((c) => c.id === under)! }),
        })
        const key = 'pr:comment:added'
        await told(key, { ...repository.event({ pullRequest: n, key }), comment: { id, version: 0, text: body }, ...(under === undefined ? {} : { commentParentId: under }) })
        return id
      },
      after: (n, c) => {
        const all = (list: ReturnType<typeof pr>['comments']): typeof list => list.flatMap((a) => [a, ...all(a.answers)])
        return all(pr(n).comments.filter((top) => all([top]).some((x) => x.id === c))).filter((x) => x.id > c).map((x) => ({ id: x.id, body: x.text }))
      },
      signs: (n, c) => {
        const all = (list: ReturnType<typeof pr>['comments']): typeof list => list.flatMap((a) => [a, ...all(a.answers)])
        return all(pr(n).comments).find((x) => x.id === c)!.reactions?.length ?? 0
      },
      mayPush: async (who, may) => void bb.dataCenter.mayIn(bb.dataCenter.user(who.name), r.fullName, may ? 'write' : 'read'),
      protect: async (branch) => void (repository.branchingModel = { development: branch, production: null, releasePrefix: 'release/' }),
      loginOf: (who) => who.name,
      accountOf: (who = OTTO) => String(bb.dataCenter.user(who.name).id),
      close: (n, c, closed) => {
        const comment = at(n, c)
        const by = closed ? bb.dataCenter.user(OTTO.name) : undefined
        if (comment.severity === 'BLOCKER') Object.assign(comment, { isDone: closed, resolver: by })
        else Object.assign(comment, { resolved: closed, threadResolver: by })
        comment.version += 1
      },
      remove: (n, c) => void pr(n).comments.splice(pr(n).comments.indexOf(at(n, c)), 1),
      rewrite: (n, c, body) => void (at(n, c).text = body),
      hook: async () => void (send = await bb.hook(this.app, owner, this.A, r.installationId)),
      tell: async (n, what) => {
        const key = { opened: 'pr:opened', changed: 'pr:from_ref_updated', draft: 'pr:modified', ready: 'pr:modified', merged: 'pr:merged', closed: 'pr:declined' }[what]
        await told(key, repository.event({ pullRequest: n, key }))
      },
      tellComment: async (n, c, answer) => {
        const key = 'pr:comment:added'
        await told(key, { ...repository.event({ pullRequest: n, key }), comment: { id: answer, version: 0, text: at(n, c).answers.find((a) => a.id === answer)!.text }, commentParentId: c })
      },
      fail: (path, status, f = {}) => void bb.server.fail({ path, times: f.times ?? 1, ...(f.method ? { method: f.method } : {}) }, { kind: 'status', status, ...(f.retryAfter ? { retryAfter: f.retryAfter } : {}) }),
      repair: () => bb.server.clearFaults(),
      weaken: (may) => {
        const permission: FakeServerToken['permission'] = may === 'all' ? 'write' : 'read'
        bb.dataCenter.token(r.token, { kind: 'project', target: r.fullName.split('/')[0]!, permission, user: r.account })
      },
      ci: async (n, state) => {
        const kept = repository.builds(repository.git.head(pr(n).source)!) as FakeServerBuild[]
        const is = { state: { passed: 'SUCCESSFUL', failed: 'FAILED', running: 'INPROGRESS' }[state], updates: 1 }
        const own = kept.find((s) => s.key === 'ci')
        if (own) Object.assign(own, is)
        else kept.push({ key: 'ci', name: 'ci', url: `${r.url}/ci`, description: '', ref: null, ...is })
      },
      approved: (n) => [...pr(n).reviewers, ...(pr(n).others ?? [])].filter((x) => x.status === 'APPROVED' && x.user === r.account).map((x) => ({ commit: x.at ?? null })),
      approvedByHand: (n) => void (pr(n).others ??= []).push({ user: r.account, status: 'APPROVED', at: repository.git.head(pr(n).source)! }),
      asked: () => bb.asked().filter((a) => a.includes(`${host}/`) && !a.includes('.git/')),
    })
  }

  /** GitHub, whose own tests are in the other files: what is said here of all hosts holds there too. Its webhooks need no hand. */
  async onGitHub(files: Record<string, string>, o: { visibility?: 'private' | 'public' } = {}): Promise<ReviewHostDriver> {
    const { gh } = this
    const repo = o.visibility === 'public' ? PUBLIC_REPO : REPO
    const post = async (path: string, body: Record<string, unknown> = {}) => void (await this.dev(`${repo}/${path}`, body))
    const dev = async (path: string, body: Record<string, unknown>) => {
      const res = await fetch(`${gh.apiUrl}/_dev/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      if (!res.ok) throw new Error(`_dev/${path} answered ${res.status}`)
      return (await res.json()) as Record<string, unknown>
    }
    const texts = (given: Record<string, FileContent>) => given as Record<string, string | null>
    await this.onMain(files, repo)
    const git = new FakeGitRepository(gh.state.gitDir(repo))
    let read = gh.requests.length
    return this.connected({
      name: 'GitHub', product: 'github', fullName: repo, installationId: '', repositoryId: this.repoId[repo]!, git,
      news: {
        run: async ({ name, result = 'passed', branch, who = OTTO, fork, silent } = {}) => void (await dev(`news/${repo}/run`, { name, conclusion: { passed: 'success', failed: 'failure', stopped: 'cancelled', running: 'running' }[result], branch, login: who.name, fork, silent })),
        review: (n, said, who = OTTO, text = '') => post(`${n}/reviews`, { state: said === 'approved' ? 'APPROVED' : 'CHANGES_REQUESTED', body: text, login: who.name }),
        release: async (tag, { name, text, who = OTTO } = {}) => void (await dev(`news/${repo}/release`, { tag, name, body: text, login: who.name })),
        deploy: async (environment, { result = 'passed', branch, who = OTTO } = {}) => void (await dev(`news/${repo}/deployment`, { environment, state: { passed: 'success', failed: 'failure', stopped: 'error' }[result], branch, login: who.name })),
        allowDeployments: async () => {
          gh.state.app.permissions.deployments = 'read'
          await this.w.t.admin`update git_installations set permissions = permissions || '{"deployments":"read"}'::jsonb where provider = 'github'`
        },
        issue: async (title, { text, labels, who = OTTO } = {}) => (await dev(`news/${repo}/issue`, { title, body: text, labels, login: who.name })).number as number,
        label: async (number, label, who = OTTO) => void (await dev(`news/${repo}/label`, { number, label, login: who.name })),
        say: async (number, text, who = OTTO) => void (await dev(`news/${repo}/comment`, { number, body: text, login: who.name })),
      },
      page: (n) => `${gh.webUrl}/${repo}/pull/${n}`,
      pageOf: (n, c) => `${gh.webUrl}/${repo}/pull/${n}#discussion_r${c}`,
      branch: (n) => this.pull(n, repo).head,
      open: async (branch, given, more) => (await this.dev(repo, { title: more.title, body: more.body, head: branch, base: more.target, draft: more.draft, files: texts(given), ...(more.fork ? { fork: 'someone/alpha' } : {}), ...(more.who ? { author: more.who.name } : {}), ...(more.pushedBy ? { pushedBy: more.pushedBy.name } : {}) })).number,
      push: (n, given, f) => post(`${n}/push`, { files: texts(given), force: f.force, login: f.who?.name }),
      edit: (n, change) => void Object.assign(this.pull(n, repo), { ...(change.draft === undefined ? {} : { draft: change.draft }), ...(change.target ? { base: change.target } : {}) }),
      end: () => {},
      placed: (n) => this.comments(n, repo).filter((c) => !c.answers).map((c) => {
        const [side, commit] = [c.side === 'LEFT' ? 'old' : 'new', c.side === 'LEFT' ? git.mergeBase('main', c.commitId!)! : c.commitId!] as const
        const line = c.subject === 'file' ? null : c.line
        // the comment has the file's name of now; the lines of before are in the file as it was called then
        const path = side === 'old' ? (git.changes(commit, c.commitId!).find((x) => x.path === c.path)?.previous ?? c.path) : c.path
        const blob = line === null ? null : git.entry(commit, path)
        const text = blob ? (git.blob(blob.sha).toString().split('\n')[line! - 1] ?? null) : null
        return { id: c.id, body: c.body, path: c.path, side, line, startLine: c.startLine ?? null, text, commit: c.commitId, resolved: c.resolved, task: null, answers: this.comments(n, repo).filter((a) => a.answers === c.id).map((a) => ({ id: a.id, body: a.body })) }
      }),
      said: (n) => this.pull(n, repo).comments.map((c) => c.body),
      check: (n, sha) => {
        const [c] = this.checks(n, sha, repo).slice(-1)
        return c ? { state: c.status !== 'completed' ? 'running' : ['success', 'neutral', 'skipped'].includes(c.conclusion!) ? 'good' : 'bad', text: c.output?.title ?? '' } : null
      },
      answer: () => { throw new Error('review-fix.integration.ts has it') },
      write: async (n, body, { who = OTTO, at, under } = {}) => {
        const said = { body, login: who.name }
        if (under !== undefined) await post(`${n}/answer`, { ...said, comment: under })
        else if (at) await post(`${n}/beside`, { ...said, ...at })
        else await post(`${n}/comment`, said)
        return (under === undefined && !at ? this.pull(n, repo).comments : this.comments(n, repo)).at(-1)!.id
      },
      after: (n, c) => {
        const beside = this.comments(n, repo).find((x) => x.id === c)
        const list = beside ? this.comments(n, repo).filter((x) => x.answers === (beside.answers ?? beside.id)) : this.pull(n, repo).comments
        return list.filter((x) => x.id > c).map((x) => ({ id: x.id, body: x.body }))
      },
      signs: (n, c) => [...this.comments(n, repo), ...this.pull(n, repo).comments, ...this.pull(n, repo).reviews].find((x) => x.id === c)!.reactions?.length ?? 0,
      mayPush: async (who, may) => void (await dev(`repos/${repo}/collaborators`, { login: who.name, role: may ? 'write' : 'read' })),
      protect: async (branch) => void (await dev(`repos/${repo}/protected-branches`, { branches: [branch] })),
      loginOf: (who) => who.name,
      accountOf: (who = OTTO) => String(gh.state.fixtures.users.find((u) => u.login === who.name)?.id ?? who.id),
      close: (n, c, closed) => void Object.assign(this.comments(n, repo).find((x) => x.id === c)!, { resolved: closed, resolvedBy: closed ? OTTO.name : undefined }),
      remove: (n, c) => {
        const list = this.comments(n, repo)
        list.splice(list.findIndex((x) => x.id === c), 1)
      },
      rewrite: (n, c, body) => void ([...this.comments(n, repo), ...this.pull(n, repo).comments].find((x) => x.id === c)!.body = body),
      hook: async () => {},
      tell: async (n, what) => {
        if (what === 'draft' || what === 'ready' || what === 'closed') await post(`${n}/${{ draft: 'draft', ready: 'ready', closed: 'close' }[what]}`)
        if (what === 'merged') await post(`${n}/merge`)
      },
      tellComment: async () => {},
      fail: (path, status, f = {}) => void gh.fault({ path, status, times: f.times ?? 1, method: f.method, ...(f.retryAfter ? { headers: { 'retry-after': String(f.retryAfter) } } : {}) }),
      repair: () => gh.clearFaults(),
      weaken: () => { throw new Error('the App asks for its rights itself') },
      ci: (n, state) => post(`${n}/checks`, { conclusion: { passed: 'success', failed: 'failure', running: 'pending' }[state] }),
      approved: (n) => this.pull(n, repo).reviews.filter((x) => x.author.endsWith('[bot]') && x.state === 'APPROVED').map((x) => ({ commit: x.commitId ?? null })),
      approvedByHand: () => { throw new Error('nobody signs in as an App') },
      asked: () => {
        const part = gh.requests.slice(read)
        read = gh.requests.length
        return part.map((r) => `${r.method} ${r.path}`)
      },
    })
  }
}

export const REVIEWED_HOSTS: Array<[string, (w: HostReviewWorld, files: Record<string, string>, o?: { visibility?: 'private' | 'public' }) => Promise<ReviewHostDriver>]> = [
  ['GitHub', (w, files, o) => w.onGitHub(files, o)],
  ['GitLab', (w, files, o) => w.onGitLab(files, o)],
  ['Azure DevOps', (w, files, o) => w.onAzureDevOps(files, o)],
  ['Bitbucket Cloud', (w, files, o) => w.onBitbucketCloud(files, o)],
  ['Bitbucket Data Center', (w, files, o) => w.onBitbucketServer(files, o)],
]
