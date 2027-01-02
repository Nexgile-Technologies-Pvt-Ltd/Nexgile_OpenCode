/**
 * What the local stack's GitLab does beside the API of `fake-gitlab.ts` (#1113): its own pages under `/_dev`, as the
 * made-up Azure DevOps and Bitbucket have them (`made-up-server.ts`), the webhooks of its projects and groups, and a file
 * that keeps the projects, tokens, webhooks and merge requests for the next start.
 *
 * `GET /_dev` says what is in it and lists the commands, such as
 * `curl --cacert infra/.data/fake-gitlab/tls/cert.pem -d '{"project":"acme/platform/api","iid":1,"status":"failed"}' https://localhost:4111/_dev/pipeline`.
 *
 * A webhook is sent for what really changed, whoever did it (a `git push`, the API, a command): after each request the
 * branches and merge requests are compared with the ones before. It goes to this machine only (`webhooks.ts`).
 */
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gitlabWebhook, type FakeGitLab, type FakeGitLabMergeRequest, type FakeGitLabProject, type FakeGitLabToken } from '../../../apps/platform-api/test/fakes/fake-gitlab.ts'
import { madeUpJobs } from '../../../apps/platform-api/test/fakes/pipelines.ts'
import { parseSigningToken } from '../../../apps/platform-api/src/modules/git/gitlab-webhook-signature.ts'
import { git } from '../fake-github/repos.ts'
import { makeNews, NEWS_TAKES, type MadeNews } from '../made-up-news.ts'
import { answerDev, BadCommand, need, type Commands } from '../made-up-server.ts'
import { deliverHere } from '../webhooks.ts'

interface Webhook {
  /** The path of a project, or of a group with everything below it. */
  of: string
  url: string
  secret?: string
  signingToken?: string
}

interface Kept {
  projects: FakeGitLabProject[]
  tokens: Array<[string, FakeGitLabToken]>
  webhooks: Webhook[]
  mergeRequests: Array<Omit<FakeGitLabMergeRequest, 'reviewers' | 'tooLarge'> & { reviewers?: Array<[string, string]>; tooLarge?: string[] }>
}

/** One project as it was after the last request. */
interface Before {
  branches: Record<string, string>
  mergeRequests: Map<number, { state: string; head: string; draft: boolean; title: string; description: string }>
}

/** What GitLab tells of it (https://docs.gitlab.com/user/project/integrations/webhook_events/). A label is an event of its issue. */
const NEWS_HOOKS: Readonly<Record<MadeNews['what'], { event: string; body: string }>> = {
  run: { event: 'Pipeline Hook', body: 'pipeline' }, release: { event: 'Release Hook', body: 'release' }, deployment: { event: 'Deployment Hook', body: 'deployment' }, issue: { event: 'Issue Hook', body: 'issue' },
  label: { event: 'Issue Hook', body: 'issue' }, comment: { event: 'Note Hook', body: 'note' },
}

export interface GitLabControls {
  /** Brings back what the last start kept, and looks at everything once. */
  start(): void
  front(req: Request): Promise<Response | null>
  changed(): void
}

/** `dir`: the folder of this GitLab, with its repositories below `git/`; what it holds is kept in `state.json` there. */
export function gitLabControls(gitlab: () => FakeGitLab, dir: string): GitLabControls {
  const stateFile = join(dir, 'state.json')
  const webhooks: Webhook[] = []
  const tokens = new Map<string, FakeGitLabToken>()
  const before = new Map<number, Before>()
  /** The heads of open merge requests, for `oldrev`. */
  const headOf = (mr: FakeGitLabMergeRequest) => (mr.state === 'opened' ? gitlab().projects.get(mr.projectId)?.branches[mr.sourceBranch] ?? mr.sha : mr.sha)

  const projectOf = (path: unknown): FakeGitLabProject => {
    const wanted = String(need(path, 'project')).toLowerCase()
    return need([...gitlab().projects.values()].find(p => String(p.id) === wanted || gitlab().fullPath(p.id).toLowerCase() === wanted), `the project ${wanted}`)
  }
  const groupOf = (path: unknown) => {
    const wanted = String(need(path, 'group')).toLowerCase()
    return need([...gitlab().groups.values()].find(g => g.fullPath.toLowerCase() === wanted), `the group ${wanted}`)
  }

  const look = (p: FakeGitLabProject): Before => ({
    branches: { ...p.branches },
    mergeRequests: new Map(gitlab().mergeRequests(p.id).map(mr => [mr.iid, { state: mr.state, head: headOf(mr), draft: mr.draft, title: mr.title, description: mr.description }])),
  })

  const send = (p: FakeGitLabProject, event: string, body: Record<string, unknown>) => {
    const path = gitlab().fullPath(p.id).toLowerCase()
    deliverHere(webhooks.filter(h => path === h.of.toLowerCase() || path.startsWith(`${h.of.toLowerCase()}/`)).map(h => ({
      url: h.url,
      ...gitlabWebhook({ event, body, instance: gitlab().baseUrl, secretToken: h.secret, signingKey: h.signingToken ? parseSigningToken(h.signingToken) ?? undefined : undefined }),
    })))
  }

  /** The body of GitLab's "Merge request events", with the fields that Nexgile reads. */
  const mergeRequestBody = (p: FakeGitLabProject, mr: FakeGitLabMergeRequest, action: string, more: { oldrev?: string; changes?: object } = {}) => {
    const path = gitlab().fullPath(p.id)
    return {
      object_kind: 'merge_request',
      event_type: 'merge_request',
      user: { username: mr.author, name: mr.author },
      project: { id: p.id, path_with_namespace: path, default_branch: p.defaultBranch, web_url: `${gitlab().baseUrl}/${path}`, visibility_level: { private: 0, internal: 10, public: 20 }[p.visibility] },
      object_attributes: {
        id: p.id * 1000 + mr.iid, iid: mr.iid, title: mr.title, description: mr.description, state: mr.state, draft: mr.draft, action,
        source_branch: mr.sourceBranch, target_branch: mr.targetBranch, source_project_id: mr.sourceProjectId ?? p.id, target_project_id: p.id,
        last_commit: { id: headOf(mr) }, merge_commit_sha: mr.mergeCommitSha, url: `${gitlab().baseUrl}/${path}/-/merge_requests/${mr.iid}`,
        ...(more.oldrev ? { oldrev: more.oldrev } : {}),
      },
      labels: mr.labels.map(title => ({ title })),
      changes: more.changes ?? {},
    }
  }

  /** Tells the webhooks what changed since the last request, and remembers what is there now. */
  const tell = () => {
    for (const p of gitlab().projects.values()) {
      const was = before.get(p.id)
      const now = look(p)
      before.set(p.id, now)
      if (!was) continue
      for (const branch of new Set([...Object.keys(was.branches), ...Object.keys(now.branches)])) {
        const [from, to] = [was.branches[branch] ?? null, now.branches[branch] ?? null]
        if (from === to) continue
        const push = gitlab().pushHook(p.id, `refs/heads/${branch}`, from, to)
        send(p, push.event, push.body)
      }
      for (const mr of gitlab().mergeRequests(p.id)) {
        const [old, is] = [was.mergeRequests.get(mr.iid), now.mergeRequests.get(mr.iid)!]
        const say = (action: string, more?: { oldrev?: string; changes?: object }) => send(p, 'Merge Request Hook', mergeRequestBody(p, mr, action, more))
        if (!old) {
          say('open')
          continue
        }
        if (old.state !== is.state) say(is.state === 'merged' ? 'merge' : is.state === 'closed' ? 'close' : 'reopen')
        else if (old.head !== is.head) say('update', { oldrev: old.head })
        else if (old.draft !== is.draft || old.title !== is.title || old.description !== is.description)
          say('update', { changes: old.draft !== is.draft ? { draft: { previous: old.draft, current: is.draft } } : { title: { previous: old.title, current: is.title } } })
      }
    }
  }

  const keep = () => {
    const kept: Kept = {
      projects: [...gitlab().projects.values()],
      tokens: [...tokens],
      webhooks,
      mergeRequests: [...gitlab().projects.keys()].flatMap(id => gitlab().mergeRequests(id)).map(mr => ({ ...mr, reviewers: [...mr.reviewers], tooLarge: [...mr.tooLarge] })),
    }
    writeFileSync(`${stateFile}.new`, JSON.stringify(kept), { mode: 0o600 })
    renameSync(`${stateFile}.new`, stateFile)
  }

  const commands: Commands = {
    project: {
      takes: '{ project: <path>, group?: <path of its group, acme/platform>, projects?: <number of made-up ones>, rename?, defaultBranch?, visibility?, archived?, remove? }: a project with one commit, or changes one',
      run(i) {
        if (i.projects) return gitlab().addProjects(groupOf(i.group ?? 'acme/platform').id, i.projects, Math.max(20_001, gitlab().freeProjectId()))
        const known = [...gitlab().projects.values()].find(p => gitlab().fullPath(p.id).toLowerCase() === String(i.project).toLowerCase())
        if (i.remove) {
          const gone = projectOf(i.project)
          before.delete(gone.id)
          return void gitlab().projects.delete(gone.id)
        }
        const path = String(need(i.project, 'project'))
        const project = known ?? gitlab().addProject({ id: gitlab().freeProjectId(), path: path.split('/').at(-1)!, groupId: groupOf(i.group ?? path.split('/').slice(0, -1).join('/')).id, defaultBranch: i.defaultBranch ?? 'main' })
        if (!known) gitlab().seedRepository(project.id)
        // The bare repository has the path as its folder
        if (i.rename) {
          const from = gitlab().repositoryPath(project.id)
          project.path = i.rename
          renameSync(from, gitlab().repositoryPath(project.id))
        }
        if (i.defaultBranch) {
          project.defaultBranch = i.defaultBranch
          // A clone learns it from the repository itself
          git(['symbolic-ref', 'HEAD', `refs/heads/${i.defaultBranch}`], { cwd: gitlab().repositoryPath(project.id) })
        }
        if (i.visibility) project.visibility = i.visibility
        if (i.archived !== undefined) project.archived = i.archived === true
        return { id: project.id, path: gitlab().fullPath(project.id), defaultBranch: project.defaultBranch, archived: project.archived }
      },
    },
    token: {
      takes: '{ token, project?: <path>, group?: <path>, scopes?: [<scope>], expiresAt?: "YYYY-MM-DD", person?: true, revoke?: true }: an access token of a project or a group',
      run(i) {
        const value = String(need(i.token, 'token'))
        if (i.revoke) {
          tokens.delete(value)
          return gitlab().revoke(value)
        }
        const token: FakeGitLabToken = {
          kind: i.project ? 'project' : 'group',
          targetId: i.project ? projectOf(i.project).id : groupOf(i.group).id,
          scopes: i.scopes ?? ['api', 'read_repository', 'write_repository'],
          expiresAt: i.expiresAt ?? null,
          ...(i.person ? { bot: false } : {}),
        }
        tokens.set(value, token)
        gitlab().addToken(value, token)
      },
    },
    member: {
      takes: '{ project, username, role: "reporter" | "developer" | "maintainer" | null }: what a person may do in a project; null: they are no member any more',
      run(i) {
        const p = projectOf(i.project)
        const login = need(i.username, 'username') as string
        const { people } = gitlab()
        const person = people.all.get(login) ?? people.add({ id: gitlab().idOf(login), login, name: login, email: `${login}@people.test` })
        if (i.role === null) person.roles.delete(p.id)
        else person.roles.set(p.id, need((['reporter', 'developer', 'maintainer'] as const).find(one => one === i.role), 'role'))
      },
    },
    sign_in: {
      takes: '{ clientId, secret, redirect: <where Nexgile takes people back> }: an application with which the members of projects sign in (the page: `login=<username>` is who is signed in at the browser)',
      run: i => gitlab().people.oauth.register({ clientId: need(i.clientId, 'clientId'), secret: need(i.secret, 'secret'), redirectUris: [need(i.redirect, 'redirect')], scopes: ['api', 'write_repository', 'read_user'] }),
    },
    webhook: {
      takes: '{ of: <path of a project or group>, url: <on this machine>, secret? | signingToken?, remove? }: what changes there is sent to the address',
      run(i) {
        const of = String(need(i.of, 'of'))
        const at = webhooks.findIndex(h => h.of === of && (!i.url || h.url === i.url))
        if (at >= 0) webhooks.splice(at, 1)
        if (i.remove) return
        if (![...gitlab().groups.values()].some(g => g.fullPath === of)) projectOf(of)
        webhooks.push({ of, url: need(i.url, 'url'), ...(i.secret ? { secret: i.secret } : {}), ...(i.signingToken ? { signingToken: i.signingToken } : {}) })
      },
    },
    commit: {
      takes: '{ project, files: { <path>: <text> | null }, branch?, from?, message? }: one commit on a branch, which `from` starts when it is new',
      run(i) {
        const p = projectOf(i.project)
        return { commit: gitlab().commitFiles(p.id, i.branch ?? p.defaultBranch ?? 'main', need(i.files, 'files'), i.message ?? 'A change', i.from) }
      },
    },
    template: {
      takes: '{ project, settings?: <text> | null, group?: { <name>: <text> } }: the description that the settings of a project give to a merge request, and the templates of its groups (those of the repository are files: commit)',
      run(i) {
        const p = projectOf(i.project)
        if (i.settings !== undefined) p.mergeRequestsTemplate = i.settings ?? undefined
        if (i.group !== undefined) p.groupTemplates = i.group ?? undefined
      },
    },
    merge_request: {
      takes: '{ project, source?, target?, title?, description?, draft?, author?, labels?, reviewers?: [<user name>] } opens one; { project, iid, title?, description?, draft?, labels?, close?, reopen? } changes one; the answer lists them all',
      run(i) {
        const p = projectOf(i.project)
        if (i.source) gitlab().openMergeRequest(p.id, { source: i.source, target: i.target, title: i.title ?? i.source, description: i.description, draft: i.draft, author: i.author, labels: i.labels, reviewers: i.reviewers })
        else if (i.iid) {
          const mr = gitlab().mergeRequest(p.id, i.iid)
          for (const key of ['title', 'description', 'draft', 'labels'] as const) if (i[key] !== undefined) Object.assign(mr, { [key]: i[key] })
          if (i.close) mr.state = 'closed'
          if (i.reopen && mr.state === 'closed') mr.state = 'opened'
        }
        return { mergeRequests: gitlab().mergeRequests(p.id).map(mr => ({ ...mr, statuses: gitlab().statuses(p.id).filter(s => s.sha === headOf(mr)) })) }
      },
    },
    pipeline: {
      takes: '{ project, iid, status: "running" | "success" | "failed" | … | null }: the pipeline of a merge request; or { project, iid, jobs: [{ name, stage?, state?: "failed" | "passed" | "running" | "waiting" | "manual" | "cancelled" | "skipped", allowedToFail?, reason?, log?, tests?: [{ name, message? }], child?: { jobs } }] }: a new one with these jobs and their logs',
      run: i => {
        const [project, iid] = [projectOf(i.project).id, need(i.iid, 'iid')]
        if (i.jobs === undefined) return gitlab().setPipeline(project, iid, i.status === null ? null : need(i.status, 'status'))
        const pipeline = gitlab().runPipeline(project, iid, madeUpJobs(i.jobs))
        const p = projectOf(i.project)
        send(p, 'Pipeline Hook', { object_kind: 'pipeline', project: { id: p.id, path_with_namespace: gitlab().fullPath(p.id), default_branch: p.defaultBranch }, object_attributes: { id: pipeline, status: gitlab().mergeRequest(p.id, iid).pipeline!.status } })
        return { pipeline }
      },
    },
    train: {
      takes: '{ project, on: true | false }: whether the project merges through a merge train; { project, iid, merge: true }: its turn has come; { project, iid, out: <GitLab\'s reason> | null }: it is out again, null: a person took it out',
      run(i) {
        const p = projectOf(i.project)
        if (i.on !== undefined) p.trains = i.on === true
        if (i.merge || i.out !== undefined) gitlab().leaveTrain(p.id, need(i.iid, 'iid'), i.merge ? { merged: true } : { because: i.out })
        return { trains: p.trains === true, inTrain: gitlab().mergeRequests(p.id).filter(mr => mr.trainAt).map(mr => mr.iid) }
      },
    },
    findings: {
      takes: '{ project, entries?: [part of a vulnerability], set?: { id, …its new values }, ran?: true (a pipeline of the default branch ended), job?: { name, files: { path: text }, ref?, sha? } (its results), report?: true | false (GitLab has one), refuseChanges?: true | false }: the vulnerability report of a project, which is answered as it stands now',
      run(i) {
        const p = projectOf(i.project)
        const { findings } = gitlab()
        if (i.report !== undefined) findings.has.report = i.report === true
        if (i.refuseChanges !== undefined) findings.refuseChanges = i.refuseChanges === true
        for (const one of i.entries ?? []) findings.add(p.id, one)
        if (i.set) Object.assign(need(findings.all.find(one => one.projectId === p.id && one.number === Number(i.set.id)), `the vulnerability ${i.set.id}`), { ...i.set, id: undefined })
        if (i.job) findings.job(p.id, need(i.job.name, 'job.name'), i.job.files ?? null, { ...(i.job.ref ? { ref: i.job.ref } : {}), sha: i.job.sha ?? p.branches[p.defaultBranch ?? 'main'] })
        if (i.ran || i.entries) findings.ran(p.id, Date.now())
        return { vulnerabilities: findings.all.filter(one => one.projectId === p.id) }
      },
    },
    logs: {
      takes: '{ refused: true | false }: the logs of jobs answer 403',
      run: i => gitlab().refuseLogs(i.refused === true),
    },
    approval: {
      takes: '{ project, iid, by?: <user name>, required?: <number> }: approves a merge request, or says how many must',
      run(i) {
        const p = projectOf(i.project)
        if (i.required !== undefined) gitlab().setApprovalsRequired(p.id, need(i.iid, 'iid'), i.required)
        if (i.by) gitlab().approve(p.id, need(i.iid, 'iid'), i.by)
      },
    },
    note: {
      takes: '{ project, iid, body, author?, path?, line? }: a comment on a merge request, or on a line of a file; { project, iid, answers: <id of a comment>, body, author? } answers below one; { project, iid, resolve: <id>, open?: true } closes a conversation, or opens it again',
      run(i) {
        const p = projectOf(i.project)
        const iid = need(i.iid, 'iid')
        const mr = need(gitlab().mergeRequests(p.id).find(m => m.iid === iid), `the merge request ${iid}`)
        const talkOf = (note: unknown) => need(mr.discussions.find(d => d.notes.some(n => n.id === note)), `the comment ${note}`)
        const username = String(i.author ?? 'a-person')
        const authorId = [...username].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 900_000, 7) + 100_000
        if (i.resolve) {
          talkOf(i.resolve)
          gitlab().resolveNote(p.id, iid, i.resolve, i.open ? null : { id: authorId, username })
          return { id: i.resolve }
        }
        if (i.answers) talkOf(i.answers)
        const body = need(i.body, 'body')
        const id = i.answers
          ? gitlab().answerNote(p.id, iid, i.answers, { body, author: username, authorId })
          : gitlab().addNote(p.id, iid, { body, author: username, ...(i.path ? { position: { path: i.path, line: i.line ?? 1 } } : {}) })
        const about = mergeRequestBody(p, mr, 'update')
        send(p, 'Note Hook', { object_kind: 'note', event_type: 'note', user: about.user, project: about.project, object_attributes: { id, note: body, noteable_type: 'MergeRequest', discussion_id: talkOf(id).id, action: 'create' }, merge_request: { iid, state: mr.state } })
        return { id }
      },
    },
    news: {
      takes: `{ project, ${NEWS_TAKES}`,
      run(i) {
        const p = projectOf(i.project)
        const { people } = gitlab()
        const made = makeNews({
          news: gitlab().news(p.id), branch: p.defaultBranch ?? 'main', shaOf: (branch) => p.branches[branch],
          person: (login) => ({ id: people.all.get(login)?.id ?? gitlab().idOf(login), login, name: people.all.get(login)?.name ?? login }),
        }, i)
        const { event, body } = NEWS_HOOKS[made.what]
        const status = made.result && { passed: 'success', failed: 'failed', stopped: 'canceled', running: 'running' }[made.result]
        const path = gitlab().fullPath(p.id)
        send(p, event, { object_kind: body, project: { id: p.id, path_with_namespace: path, default_branch: p.defaultBranch }, ...(made.what === 'deployment' ? { status } : { object_attributes: { id: made.id, ...(status ? { status } : {}) } }) })
        return made
      },
    },
    fail: {
      takes: '{ status, times?, path?: <pattern>, retryAfter? }: the next answers of the API fail; { latencyMs } makes every answer slow; { clear: true } takes both back',
      run(i) {
        if (i.clear) {
          gitlab().clearFailures()
          return gitlab().set({ latencyMs: 0 })
        }
        if (i.latencyMs !== undefined) return gitlab().set({ latencyMs: i.latencyMs })
        if (!Number.isInteger(i.status)) throw new BadCommand('status is a number')
        gitlab().failNext(i.times ?? 1, i.status, { ...(i.retryAfter ? { retryAfter: String(i.retryAfter) } : {}), ...(i.path ? { path: new RegExp(i.path) } : {}) })
      },
    },
  }

  const holds = () => ({
    enter: { address: gitlab().baseUrl, token: 'in infra/.data/fake-gitlab/token' },
    groups: [...gitlab().groups.values()].map(g => g.fullPath),
    projects: [...gitlab().projects.values()].slice(0, 100).map(p => ({ id: p.id, path: gitlab().fullPath(p.id), defaultBranch: p.defaultBranch, archived: p.archived, mergeRequests: gitlab().mergeRequests(p.id).length })),
    webhooks: webhooks.map(h => ({ of: h.of, url: h.url })),
  })

  return {
    start() {
      if (existsSync(stateFile)) {
        let kept: Kept | null = null
        try {
          kept = JSON.parse(readFileSync(stateFile, 'utf8')) as Kept
        } catch {
          // half written: start as if it were not there
          rmSync(stateFile, { force: true })
        }
        for (const p of kept?.projects ?? []) {
          if (gitlab().projects.has(p.id)) continue
          gitlab().addProject(p)
          // The thousands that `projects` makes up have no repository
          if (existsSync(join(dir, 'git', `${gitlab().fullPath(p.id)}.git`))) gitlab().seedRepository(p.id)
        }
        for (const [value, token] of kept?.tokens ?? []) {
          tokens.set(value, token)
          gitlab().addToken(value, token)
        }
        webhooks.push(...(kept?.webhooks ?? []))
        for (const mr of (kept?.mergeRequests ?? []).sort((a, b) => a.iid - b.iid)) if (gitlab().projects.has(mr.projectId)) Object.assign(gitlab().openMergeRequest(mr.projectId, { source: mr.sourceBranch, target: mr.targetBranch, title: mr.title }), mr, { reviewers: new Map(Array.isArray(mr.reviewers) ? mr.reviewers : []), tooLarge: new Set(Array.isArray(mr.tooLarge) ? mr.tooLarge : []) })
      }
      for (const p of gitlab().projects.values()) before.set(p.id, look(p))
    },
    async front(req) {
      const { pathname } = new URL(req.url)
      if (!pathname.startsWith('/_dev')) return null
      const answer = answerDev({ holds, commands }, req.method, pathname, req.method === 'POST' ? await req.text() : '')
      return answer && Response.json(answer.body, { status: answer.status })
    },
    changed() {
      tell()
      keep()
    },
  }
}
