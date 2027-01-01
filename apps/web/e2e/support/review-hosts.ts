/**
 * The other code hosts of the automatic review (PRQ-3) and of approvals by a rule (PRQ-9): a repository of its own at the made-up GitLab, Azure DevOps, Bitbucket or
 * Bitbucket Data Center of the local stack, and what a person does there and sees there.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { fakeGitlabRequest } from './gitlab.ts'
import { BEFORE, PATH } from './review-model.ts'
import { stack } from './stack.ts'

export const NEEDS_MADE_UP_NAMES = 'the containers must reach the made-up Azure DevOps and Bitbucket under their real names: bun infra/dev/made-up-names.ts up and NEXGILE_E2E_MADE_UP_NAMES=1 (docs/cloud/local-stack.md, "Workspaces with a made-up Azure DevOps or Bitbucket")'
/** A file with one function, and this line in it. */
export const greet = (line: string) => `/** A greeting for \`name\`. */\nexport function greet(name: string): string {\n  ${line}\n}\n`

interface Comment {
  path: string
  line: number | null
  text: string
  isResolved: boolean
}
export interface Made {
  /** What `git.connections.create` takes. */
  connect: Record<string, unknown>
  fullName: string
  /** The webhook that an administrator of the host sets up with what Nexgile shows; null: this made-up host sends none, and Nexgile looks. */
  hook: ((at: { url: string; secret: string }) => Promise<void>) | null
  push(branch: string, files: Record<string, string>, message: string): Promise<void>
  branchOf(number: number): Promise<string>
  /** Somebody who may write opens one from a new branch with these files, and its number. */
  open(o: { branch: string; title: string; body?: string; files: Record<string, string> }): Promise<number>
  /** Makes a draft of one that is open. Not there: nobody needed it at this host yet. */
  draft?(number: number): Promise<void>
  /** The checks of the repository's own pipeline on the newest commit. */
  ci(number: number, state: 'passed' | 'failed'): Promise<void>
  /** How many approvals of the connection's account stand at the pull request (PRQ-9). */
  approvals(number: number): Promise<number>
  /** The numbers of the pull requests into this branch. */
  into(branch: string): Promise<number[]>
  /** The comments of the review beside a line, in the order in which they were written. */
  comments(number: number): Promise<Comment[]>
  /** How the check of the review stands on the newest commit. */
  check(number: number): Promise<string | undefined>
  /** What else happens there (AUT-3), as `POST /_dev/news` of the host takes it: a run of the checks, a release, an issue. Not there: the host has none by hand. */
  news?(body: object): Promise<{ id: number | string }>
  /** Takes the right to comment away from the connection; not there where whoever reads may comment. */
  weaken?(): Promise<void>
  /** What an Owner enters so that people sign in there (PRQ-6), where the host takes them back to `redirect`, and a person who may write in the repository. */
  people(redirect: string): Promise<{ app: { clientId: string; clientSecret: string; tenant?: string }; login: string; name: string }>
  isMerged(number: number): Promise<boolean>
  /** Merges as a person does on the page of a host that lets no token merge. */
  mergeByHand?(n: number): Promise<void>
  /** Takes away what the made-up host would keep for its next start. */
  end?(): Promise<void>
}

/** An address of this machine: the made-up hosts send only here. */
const here = (url: string) => `${stack.api}${new URL(url).pathname}`

async function order<T>(base: string, command: string, body: object): Promise<T> {
  const answer = await fetch(`${base}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the made-up host refused ${command}: ${answer.status} ${(await answer.text()).slice(0, 300)}`)
  return (await answer.json()) as T
}

async function onGitlab(): Promise<Made> {
  const command = async <T>(name: string, body: object): Promise<T> => {
    const answer = await fakeGitlabRequest('POST', `/_dev/${name}`, { body })
    if (answer.status !== 200) throw new Error(`the fake GitLab answered ${name} with ${answer.status}: ${JSON.stringify(answer.body).slice(0, 300)}`)
    return answer.body as T
  }
  const project = `acme/platform/greet-${randomUUID().slice(0, 8)}`
  const token = ['glpat', randomUUID().replaceAll('-', '').slice(0, 20)].join('-')
  await command('project', { project })
  await command('token', { token, project })
  await command('commit', { project, files: { [PATH]: greet(BEFORE) }, message: 'A greeting' })
  interface Request {
    iid: number
    state: string
    sourceBranch: string
    targetBranch: string
    discussions: Array<{ notes: Array<{ body: string; position?: { path: string; line: number }; resolved?: boolean }> }>
    statuses: Array<{ name: string; status: string }>
    approvedBy: string[]
  }
  const requests = async () => (await command<{ mergeRequests: Request[] }>('merge_request', { project })).mergeRequests
  const request = async (iid: number) => (await requests()).find((mr) => mr.iid === iid)!
  return {
    connect: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token, label: 'Fake GitLab' },
    fullName: project,
    hook: ({ url, secret }) => command('webhook', { of: project, url: here(url), secret }),
    push: (branch, files, message) => command('commit', { project, branch, files, message }),
    branchOf: async (n) => (await request(n)).sourceBranch,
    open: async ({ branch, title, body, files }) => {
      await command('member', { project, username: 'vera-made-up', role: 'developer' })
      await command('commit', { project, branch, from: 'main', files, message: title })
      const { mergeRequests } = await command<{ mergeRequests: Request[] }>('merge_request', { project, source: branch, target: 'main', title, description: body, author: 'vera-made-up' })
      return mergeRequests.find((mr) => mr.sourceBranch === branch)!.iid
    },
    draft: async (iid) => void (await command('merge_request', { project, iid, draft: true })),
    ci: (iid, state) => command('pipeline', { project, iid, jobs: [{ name: 'build', state }] }),
    approvals: async (n) => (await request(n)).approvedBy.length,
    into: async (branch) => (await requests()).flatMap((mr) => (mr.targetBranch === branch ? [mr.iid] : [])),
    comments: async (n) => (await request(n)).discussions.map((d) => d.notes[0]!).flatMap((c) => (c.position ? [{ path: c.position.path, line: c.position.line, text: c.body, isResolved: c.resolved === true }] : [])),
    check: async (n) => (await request(n)).statuses.findLast((s) => s.name === 'Nexgile review')?.status,
    isMerged: async (n) => (await request(n)).state === 'merged',
    news: (body) => command('news', { project, ...body }),
    people: async (redirect) => {
      const [app, login] = [{ clientId: randomUUID().replaceAll('-', ''), clientSecret: `made-up-${randomUUID()}` }, `olga-${randomUUID().slice(0, 8)}`]
      await command('sign_in', { clientId: app.clientId, secret: app.clientSecret, redirect })
      await command('member', { project, username: login, role: 'maintainer' })
      return { app, login, name: login }
    },
    weaken: () => command('token', { token, project, scopes: ['read_api', 'read_repository', 'write_repository'] }),
    end: async () => {
      await command('token', { token, revoke: true })
      await command('project', { project, remove: true })
    },
  }
}

async function onAzureDevOps(): Promise<Made> {
  const [organisation, app] = [`greet-${randomUUID().slice(0, 8)}`, { clientId: randomUUID(), secret: `made-up-${randomUUID()}` }]
  const at = { organisation, project: 'Shop', name: 'web' }
  const command = <T>(name: string, body: object) => order<T>(stack.fakeAzureDevOps, name, body)
  await command('app', app)
  await command('repository', at)
  await command('commit', { ...at, files: { [PATH]: greet(BEFORE) }, message: 'A greeting' })
  await command('user', { organisation, identity: app.clientId, level: 'express', projects: { Shop: 'contributor' } })
  interface Request {
    id: number
    status: string
    source: string
    target: string
    threads: Array<{ status: string; comments: Array<{ content: string }>; file?: { path: string; line: number } }>
    statuses: Array<{ state: string; context?: { name: string }; name?: string }>
    votes: Array<{ vote: number }>
  }
  const requests = async () => (await command<{ pullRequests: Request[] }>('pull_request', at)).pullRequests
  const request = async (id: number) => (await requests()).find((pr) => pr.id === id)!
  return {
    connect: { provider: 'azure_devops', baseUrl: organisation, label: organisation, signIn: { method: 'client_secret', tenant: 'fabrikam.onmicrosoft.com', clientId: app.clientId, secret: app.secret } },
    fullName: `${organisation}/Shop/web`,
    hook: null,
    push: async (branch, files, message) => void (await command('commit', { ...at, branch, files, message })),
    branchOf: async (n) => (await request(n)).source.replace('refs/heads/', ''),
    open: async ({ branch, title, body, files }) => {
      await command('commit', { ...at, branch, files, message: title })
      return (await command<{ opened: number }>('pull_request', { ...at, source: branch, target: 'main', title, description: body })).opened
    },
    ci: async (n, state) => void (await command('build', { ...at, branch: (await request(n)).source.replace('refs/heads/', ''), jobs: [{ name: 'build', state }], policy: 'main' })),
    approvals: async (n) => (await request(n)).votes.filter((v) => v.vote > 0).length,
    into: async (branch) => (await requests()).flatMap((pr) => (pr.target.replace('refs/heads/', '') === branch ? [pr.id] : [])),
    comments: async (n) => (await request(n)).threads.flatMap((t) => (t.file ? [{ path: t.file.path.replace(/^\//, ''), line: t.file.line, text: t.comments[0]!.content, isResolved: t.status !== 'active' && t.status !== 'pending' }] : [])),
    check: async (n) => (await request(n)).statuses.at(-1)?.state,
    isMerged: async (n) => (await request(n)).status === 'completed',
    news: (body) => command('news', { ...at, ...body }),
    people: async (redirect) => {
      const [people, login] = [{ clientId: randomUUID(), clientSecret: `made-up-${randomUUID()}`, tenant: 'fabrikam.onmicrosoft.com' }, `olga-${randomUUID().slice(0, 8)}@people.test`]
      await command('sign_in', { clientId: people.clientId, secret: people.clientSecret, redirect, organisation, email: login, name: 'Olga Owner', projects: { Shop: 'contributor' } })
      return { app: people, login, name: 'Olga Owner' }
    },
    weaken: () => command('user', { organisation, identity: app.clientId, projects: { Shop: 'reader' } }),
  }
}

interface BitbucketRequest {
  id: number
  state: string
  source: string
  /** Bitbucket and its server have a name of their own for it. */
  destination?: string
  target?: string
  comments: Array<{ body?: string; text?: string; inline?: { path: string; to?: number }; anchor?: { path: string; line: number | null } | null; resolved?: boolean; parent?: number }>
  statuses?: Array<{ state: string; name?: string }>
  builds?: Array<{ state: string; name?: string }>
  verdicts?: Array<{ who: string; is: string }>
  reviewers?: Array<{ status?: string }>
  others?: Array<{ status?: string }>
}

async function onBitbucket(server: boolean): Promise<Made> {
  const [prefix, at, token] = server
    ? ['server_', { project: `G${randomUUID().slice(0, 8).toUpperCase()}`, name: 'web' }, `made-up-${randomUUID()}`] as const
    : ['', { workspace: `greet-${randomUUID().slice(0, 8)}`, name: 'web' }, `made-up-${randomUUID()}`] as const
  const command = <T>(name: string, body: object) => order<T>(stack.fakeBitbucket, `${prefix}${name}`, body)
  const target = 'project' in at ? at.project : at.workspace
  const { fullName } = await command<{ fullName: string }>('repository', at)
  await command('commit', { ...at, files: { [PATH]: greet(BEFORE) }, message: 'A greeting' })
  await command('token', { token, target })
  const requests = async () => (await command<{ pullRequests: BitbucketRequest[] }>('pull_request', at)).pullRequests
  const request = async (id: number) => (await requests()).find((pr) => pr.id === id)!
  return {
    connect: { provider: 'bitbucket', baseUrl: server ? `https://bitbucket.contoso.test/git/projects/${target}` : `https://bitbucket.org/${target}`, label: target, token },
    fullName,
    hook: ({ url, secret }) => command('webhook', { ...('project' in at ? { project: target } : { workspace: target }), url: here(url), secret }),
    push: async (branch, files, message) => void (await command('commit', { ...at, branch, files, message })),
    branchOf: async (n) => (await request(n)).source.replace('refs/heads/', ''),
    open: async ({ branch, title, body, files }) => {
      await command('commit', { ...at, branch, files, message: title })
      return (await command<{ opened: number }>('pull_request', { ...at, source: branch, [server ? 'target' : 'destination']: 'main', title, description: body })).opened
    },
    ci: async (n, state) => {
      const branch = (await request(n)).source.replace('refs/heads/', '')
      if (server) await command('build', { ...at, branch, state: state === 'passed' ? 'SUCCESSFUL' : 'FAILED' })
      else await command('pipeline', { ...at, branch, steps: [{ name: 'build', state }] })
    },
    approvals: async (n) => {
      const { verdicts = [], reviewers = [], others = [] } = await request(n)
      return server ? [...reviewers, ...others].filter((x) => x.status === 'APPROVED').length : verdicts.filter((v) => v.is === 'approved').length
    },
    into: async (branch) => (await requests()).flatMap((pr) => ((pr.destination ?? pr.target)!.replace('refs/heads/', '') === branch ? [pr.id] : [])),
    comments: async (n) =>
      (await request(n)).comments.flatMap((c) => {
        const spot = c.inline ? { path: c.inline.path, line: c.inline.to ?? null } : c.anchor ? { path: c.anchor.path, line: c.anchor.line } : null
        return spot && c.parent === undefined ? [{ ...spot, text: c.body ?? c.text ?? '', isResolved: c.resolved === true }] : []
      }),
    people: async (redirect) => {
      const [app, login] = [{ clientId: randomUUID().replaceAll('-', ''), clientSecret: `made-up-${randomUUID()}` }, `olga-${randomUUID().slice(0, 8)}`]
      await command('sign_in', { clientId: app.clientId, secret: app.clientSecret, redirect, ...('project' in at ? { project: target } : { workspace: target }), user: login, name: 'Olga Owner' })
      return { app, login, name: 'Olga Owner' }
    },
    check: async (n) => {
      const pr = await request(n)
      return (pr.statuses ?? pr.builds ?? []).at(-1)?.state
    },
    isMerged: async (n) => (await request(n)).state === 'MERGED',
    // no token merges on a server of Bitbucket (docs/cloud/bitbucket-server.md)
    ...(server ? { mergeByHand: async (n) => void (await command('pull_request', { ...at, merge: n })) } : { weaken: () => command<void>('token', { token, target, scopes: ['repository:write'] }) }),
  }
}

/** The pages on which people sign in (PRQ-6), each at the real address of its host: whoever opens one is signed in there as `login` and allows it. */
export async function signedInThere(page: Page, login: string): Promise<void> {
  const answeredBy: Record<string, string> = { [new URL(stack.fakeGitlab).host]: stack.fakeGitlab, 'login.microsoftonline.com': stack.fakeAzureDevOps, 'bitbucket.org': stack.fakeBitbucket, 'bitbucket.contoso.test': stack.fakeBitbucket }
  await page.context().route((url) => url.pathname.endsWith('/authorize') && Object.hasOwn(answeredBy, url.host), async (route) => {
    const url = new URL(route.request().url())
    url.searchParams.set('login', login)
    const at = new URL(answeredBy[url.host]!).origin
    // its certificate is its own, which only this helper knows
    const answer = at === new URL(stack.fakeGitlab).origin
      ? await fakeGitlabRequest('GET', `${url.pathname}${url.search}`)
      : await fetch(`${at}${url.pathname}${url.search}`, { headers: { 'x-fake-host': url.host }, redirect: 'manual' }).then(async (r) => ({ status: r.status, body: await r.text(), location: r.headers.get('location') ?? undefined }))
    const { location } = answer
    if (!location) throw new Error(`the made-up ${url.host} sent nobody back: ${answer.status} ${String(answer.body).slice(0, 300)}`)
    // a page that sends the browser on: a browser test cannot answer with a redirect everywhere (#822)
    await route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><title>Sign in</title><meta http-equiv="refresh" content="0;url=${location.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">` })
  })
}

/** The hosts, and what differs between them. */
export const REVIEW_HOSTS = [
  { name: 'GitLab', provider: 'gitlab', number: '!', make: onGitlab, isGreen: /^success$/, right: 'api', flag: null },
  { name: 'Azure DevOps', provider: 'azure_devops', number: '!', make: onAzureDevOps, isGreen: /^succeeded$/i, right: 'Contribute to pull requests', flag: 'cloud.azure_devops' },
  { name: 'Bitbucket', provider: 'bitbucket', number: '#', make: () => onBitbucket(false), isGreen: /^SUCCESSFUL$/, right: 'pullrequest', flag: 'cloud.bitbucket' },
  { name: 'Bitbucket Data Center', provider: 'bitbucket', number: '#', make: () => onBitbucket(true), isGreen: /^SUCCESSFUL$/, right: null, flag: 'cloud.bitbucket' },
] as const
