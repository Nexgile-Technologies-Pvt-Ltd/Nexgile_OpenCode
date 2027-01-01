/**
 * The GitHub Issues, GitLab Issues and Linear of the local stack's document systems (`fake-documents.ts`, port 4140): one of each
 * as the maker runs it (`https://github.com`, `https://gitlab.com`, `https://linear.app/acme`), and of the first two one on a server of
 * the made-up customer's own. What they start with, and the commands that change them. The Git side of the product has another made-up
 * GitHub (`fake-github.ts`), which knows no issues; the connections of the agents (port 4154) have a Linear like this one, with issues of
 * its own.
 *
 * Test people sign in with a token only: what each token may do is said with it, as on the pages of GitHub, GitLab and Linear. For Linear
 * there is also an app of the customer, which signs in for itself.
 */
import { createFakeGithubIssues, type FakeGithubIssues, type GithubOrganisation, type GithubRole } from '../../apps/platform-api/test/fakes/fake-github-issues.ts'
import { createFakeLinear, type FakeLinear, type LinearValues } from '../../apps/platform-api/test/fakes/fake-linear.ts'
import { createFakeGitlabIssues, type FakeGitlabIssues, type GitlabGroup, type GitlabRole } from '../../apps/platform-api/test/fakes/fake-gitlab-issues.ts'

/** Made up: they open nothing but this server. The second token may write, and is asked for before the first change is sent. */
export const DEV_GITHUB = { owner: 'fabrikam', repository: 'fabrikam/shop', token: 'made-up-github-token', writerToken: 'made-up-github-writer-token' } as const
export const DEV_GITLAB = { group: 'fabrikam', project: 'fabrikam/shop', token: 'made-up-gitlab-token', writerToken: 'made-up-gitlab-writer-token' } as const
/** The third key may also make the webhook, as only an administrator's can. */
export const DEV_LINEAR_KEYS = { team: 'ENG', token: 'made-up-linear-key', writerToken: 'made-up-linear-writer-key', adminToken: 'made-up-linear-admin-key' } as const

export interface FakeIssues {
  github: FakeGithubIssues
  githubServer: FakeGithubIssues
  gitlab: FakeGitlabIssues
  gitlabServer: FakeGitlabIssues
  linear: FakeLinear
}

/** One status for each reason an issue is closed for, as GitHub has them: closing an issue gives it the status of its reason. */
const GITHUB_HAS: GithubOrganisation = {
  types: ['Task', 'Bug', 'Feature'],
  statuses: [{ name: 'Triage', category: 'backlog' }, { name: 'Ready', category: 'planned' }, { name: 'In progress', category: 'started' }, { name: 'Done', category: 'completed' }, { name: 'Dropped', category: 'not_planned' }, { name: 'Duplicate', category: 'duplicate' }],
  fields: [{ name: 'Priority', kind: 'SingleSelect', options: ['Urgent', 'High', 'Medium', 'Low'] }, { name: 'Target date', kind: 'Date' }],
}
const GITLAB_HAS: GitlabGroup = {
  statuses: [{ name: 'New', category: 'triage' }, { name: 'To do', category: 'to_do' }, { name: 'In progress', category: 'in_progress' }, { name: 'Done', category: 'done' }, { name: 'Shelved', category: 'canceled' }],
  fields: [{ name: 'Priority', kind: 'SINGLE_SELECT', options: ['Urgent', 'High', 'Medium', 'Low'] }],
}

function fillGithub(github: FakeGithubIssues): void {
  github.organisation(DEV_GITHUB.owner, GITHUB_HAS)
  github.repository(DEV_GITHUB.repository, { 'nexgile-reader': 'READ', 'nexgile-writer': 'TRIAGE', olivia: 'ADMIN' })
  github.token(DEV_GITHUB.token, { person: 'nexgile-reader', issues: 'read' })
  github.token(DEV_GITHUB.writerToken, { person: 'nexgile-writer', issues: 'write' })
  const paying = github.add(DEV_GITHUB.repository, { title: 'Paying', type: 'Feature', body: 'Customers pay in the way they know.', by: 'olivia' })
  const card = github.add(DEV_GITHUB.repository, { title: 'Pay by card', type: 'Task', parent: paying, status: 'In progress', fields: { Priority: 'High' }, body: 'A customer pays with a card.\n\n- [ ] A refused card says why\n- [ ] The money is taken when the parcel leaves', by: 'olivia' })
  github.comment(DEV_GITHUB.repository, card, { body: 'The bank tells us only that the card was refused.', by: 'eddie' })
  github.add(DEV_GITHUB.repository, { title: 'The total is wrong with a voucher', type: 'Bug', labels: ['vouchers'], by: 'eddie' })
}

function fillGitlab(gitlab: FakeGitlabIssues): void {
  gitlab.group(DEV_GITLAB.group, GITLAB_HAS)
  gitlab.role(DEV_GITLAB.group, 'nexgile-reader', 'reporter')
  gitlab.role(DEV_GITLAB.group, 'nexgile-writer', 'reporter')
  gitlab.project(DEV_GITLAB.project, { 'nexgile-reader': 'reporter', 'nexgile-writer': 'reporter', olivia: 'owner' })
  gitlab.token(DEV_GITLAB.token, { username: 'nexgile-reader', scopes: ['read_api'] })
  gitlab.token(DEV_GITLAB.writerToken, { username: 'nexgile-writer', scopes: ['api'] })
  const paying = gitlab.add(DEV_GITLAB.group, { title: 'Paying', type: 'Epic', text: 'Customers pay in the way they know.' })
  const card = gitlab.add(DEV_GITLAB.project, { title: 'Pay by card', parent: paying, status: 'In progress', fields: { Priority: 'High' }, text: 'A customer pays with a card.\n\n- [ ] A refused card says why' })
  gitlab.comment(card, { body: 'The bank tells us only that the card was refused.', by: 'eddie' })
  gitlab.add(DEV_GITLAB.project, { title: 'The total is wrong with a voucher', labels: ['vouchers'] })
}

function fillLinear(linear: FakeLinear): void {
  linear.key(DEV_LINEAR_KEYS.token, { person: 'gus', scopes: ['read'] })
  linear.key(DEV_LINEAR_KEYS.writerToken, { person: 'gus', scopes: ['read', 'write'] })
  linear.key(DEV_LINEAR_KEYS.adminToken, { person: 'olivia', scopes: ['read', 'admin'] })
}

export function startFakeIssues(): FakeIssues {
  const issues = {
    github: createFakeGithubIssues(),
    githubServer: createFakeGithubIssues({ address: 'https://github.fabrikam.test' }),
    gitlab: createFakeGitlabIssues(),
    gitlabServer: createFakeGitlabIssues({ address: 'https://gitlab.fabrikam.test' }),
    linear: createFakeLinear(),
  }
  fillGithub(issues.github)
  fillGithub(issues.githubServer)
  fillGitlab(issues.gitlab)
  fillGitlab(issues.gitlabServer)
  fillLinear(issues.linear)
  return issues
}

/** What `GET /_dev` says of them. */
export const issuesToEnter = (issues: FakeIssues) => ({
  github: { address: `${issues.github.address}/${DEV_GITHUB.owner}`, own: `${issues.githubServer.address}/${DEV_GITHUB.owner}`, repository: 'shop', token: DEV_GITHUB.token, writerToken: DEV_GITHUB.writerToken },
  gitlab: { address: issues.gitlab.address, own: issues.gitlabServer.address, project: DEV_GITLAB.project, token: DEV_GITLAB.token, writerToken: DEV_GITLAB.writerToken },
  linear: { address: issues.linear.address, team: DEV_LINEAR_KEYS.team, token: DEV_LINEAR_KEYS.token, writerToken: DEV_LINEAR_KEYS.writerToken, adminToken: DEV_LINEAR_KEYS.adminToken, app: issues.linear.app },
})

export const issueMessages = (issues: FakeIssues) => [issues.github, issues.githubServer, issues.gitlab, issues.gitlabServer, issues.linear].flatMap((of) => of.messages())

type Input = Record<string, any>

/** `need` refuses a command in which something is missing. */
export function issueCommands(issues: FakeIssues, need: <T>(value: T | null | undefined, what: string) => T): Record<string, { takes: string; run(input: Input): unknown }> {
  const githubOf = (i: Input) => (i.own ? issues.githubServer : issues.github)
  const gitlabOf = (i: Input) => (i.own ? issues.gitlabServer : issues.gitlab)
  return {
    github: {
      takes: '{ own?, repository: "owner/name", has?: { types?, statuses?: [{ name, category }], fields?: [{ name, kind, options? }] }, people?: { <login>: "READ" | "TRIAGE" | "WRITE" | "MAINTAIN" | "ADMIN" | null }, tokens?: { <token>: { person, issues?: "read" | "write" | "none", scopes?, sso? } }, fill?: number, webhook?: { url, secret, form? } }: a repository, on a server of their own with own; what its organisation has, who may do what in it, and a webhook made by hand there',
      run(i) {
        const github = githubOf(i)
        const path = need(i.repository, 'repository') as string
        if (i.has) github.organisation(path.split('/')[0]!, i.has as GithubOrganisation)
        if (!github.has(path)) github.repository(path, {})
        for (const [login, role] of Object.entries((i.people ?? {}) as Record<string, GithubRole | null>)) github.role(path, login, role)
        for (const [value, token] of Object.entries((i.tokens ?? {}) as Record<string, Parameters<FakeGithubIssues['token']>[1]>)) github.token(value, token)
        if (i.fill) github.fill(path, i.fill)
        if (i.webhook) github.hook(path, { url: need(i.webhook.url, 'webhook.url'), secret: need(i.webhook.secret, 'webhook.secret'), form: i.webhook.form === true })
        return { address: `${github.address}/${path}` }
      },
    },
    githubissue: {
      takes: '{ own?, repository, title, body?, type?, status?, parent?, labels?, assignee?, milestone?, fields?, closed?: "completed" | "not_planned" | "duplicate", by? } adds an issue; { repository, number, ...the same, closed: null opens it again, remove?, blocks?: number } changes one; { repository, number, comment, by? } says something about it. { repository, number } alone answers what it says',
      run(i) {
        const github = githubOf(i)
        const { own: _own, repository, number, comment, remove, blocks, by, ...says } = i
        need(repository, 'repository')
        if (!number) return { number: github.add(repository, { ...says, title: need(i.title, 'title'), ...(by ? { by } : {}) }) }
        if (remove) github.remove(repository, number)
        else if (comment !== undefined) return { id: github.comment(repository, number, { body: comment, ...(by ? { by } : {}) }) }
        else if (blocks) github.block(repository, number, blocks)
        else if (Object.keys(says).length > 0) github.change(repository, number, says)
        else return github.view(repository, number)
        return { number }
      },
    },
    gitlab: {
      takes: '{ own?, project: "group/name", has?: { statuses?: [{ name, category }], fields?: [{ name, kind, options? }] }, people?: { <username>: "guest" | "planner" | "reporter" | "developer" | "maintainer" | "owner" | null }, tokens?: { <token>: { username, scopes? } }, fill?: number, webhook?: { url, secret } }: a project, on a server of their own with own; what its group has, who may do what in both, and a webhook made by hand there',
      run(i) {
        const gitlab = gitlabOf(i)
        const path = need(i.project, 'project') as string
        const group = path.split('/').slice(0, -1).join('/')
        if (i.has) gitlab.group(group, i.has as GitlabGroup)
        if (!gitlab.has(path)) gitlab.project(path)
        for (const [username, role] of Object.entries((i.people ?? {}) as Record<string, GitlabRole | null>)) for (const place of i.has ? [group, path] : [path]) gitlab.role(place, username, role)
        for (const [value, token] of Object.entries((i.tokens ?? {}) as Record<string, Parameters<FakeGitlabIssues['token']>[1]>)) gitlab.token(value, token)
        if (i.fill) gitlab.fill(path, i.fill)
        if (i.webhook) gitlab.hook(path, { url: need(i.webhook.url, 'webhook.url'), secret: need(i.webhook.secret, 'webhook.secret') })
        return { address: `${gitlab.address}/${path}` }
      },
    },
    gitlabissue: {
      takes: '{ own?, project, title, text?, type?: "Issue" | "Task" | "Incident" | "Epic", status?, parent?: id, labels?, assignee?, due?, weight?, fields?, closed?, by? } adds a work item, an epic in a group; { id, ...the same, remove? } changes one; { id, comment, internal?, by? } says something about it. { id } or { key: "group/name#5" } alone answers what it says',
      run(i) {
        const gitlab = gitlabOf(i)
        const { own: _own, project, id: given, key, comment, internal, remove, by, ...says } = i
        const id: number | undefined = given ?? (key ? gitlab.find(key) : undefined)
        if (!id) {
          const made = gitlab.add(need(project, 'project'), { ...says, title: need(i.title, 'title'), ...(by ? { by } : {}) })
          return { id: made, key: gitlab.key(made) }
        }
        if (remove) gitlab.remove(id)
        else if (comment !== undefined) return { id: gitlab.comment(id, { body: comment, ...(internal ? { internal: true } : {}), ...(by ? { by } : {}) }) }
        else if (Object.keys(says).length > 0) gitlab.change(id, says)
        else return { id, ...gitlab.view(id) }
        return { id }
      },
    },
    linear: {
      takes: '{ team: "ENG", name?, private?, rename?: "its new key", fill?: number, keys?: { <key>: { person, scopes: ["read" | "write" | "admin"], teams? } }, webhook?: { url }, app_signs_in?: boolean, labels?: ["its new ones"] }: a team, made when there is none; keys that people made there; and a webhook made by hand, whose secret Linear thinks of and the answer says',
      async run(i) {
        const { linear } = issues
        const team = need(i.team, 'team') as string
        if (!(await linear.teamId(team).catch(() => null))) await linear.team(team, i.name, i.private === true)
        for (const [value, key] of Object.entries((i.keys ?? {}) as Record<string, Parameters<FakeLinear['key']>[1]>)) linear.key(value, key)
        if (i.app_signs_in !== undefined) linear.appSignsIn(i.app_signs_in === true)
        for (const label of (i.labels ?? []) as string[]) linear.label(team, label)
        if (i.fill) linear.fill(team, i.fill)
        if (i.rename) linear.rename(team, i.rename, i.name)
        return { address: linear.address, ...(i.webhook ? { secret: await linear.hook(team, need(i.webhook.url, 'webhook.url')) } : {}) }
      },
    },
    linearissue: {
      takes: '{ team, title, text?, state?, parent?: "ENG-1", labels?, assignee?, agent?, priority?: 0-4, due?, estimate?, project?, milestone?, cycle?, by? } adds an issue; { issue: "ENG-2", ...the same, remove?, restore?, archive?, move?: "OPS" } changes one; { issue, comment, parent?, by? } says something about it; { issue, stop: true, by? } presses Stop at its agent, and { issue, dismiss: true, by? } sends it away. { issue } alone answers what it says, with the talks of agents',
      run(i) {
        const { linear } = issues
        const { team, issue, comment, remove, restore, archive, move, stop, dismiss, by, parent, ...says } = i
        const values = { ...says, ...(parent !== undefined && comment === undefined ? { parent } : {}), ...(by ? { person: by } : {}) } as LinearValues
        if (!issue) return { issue: linear.add(need(team, 'team'), { ...values, title: need(i.title, 'title') }) }
        if (comment !== undefined) return { comment: linear.comment(issue, comment, { ...(by ? { by } : {}), ...(parent ? { parent } : {}) }) }
        if (stop) linear.stop(issue, by)
        else if (dismiss) linear.dismiss(issue, by)
        else if (remove) linear.remove(issue)
        else if (restore) linear.restore(issue)
        else if (archive !== undefined) linear.archive(issue, archive === true)
        else if (move) return { issue: linear.move(issue, move) }
        else if (Object.keys(says).length > 0 || parent !== undefined) linear.change(issue, values)
        else return { ...linear.view(issue), sessions: linear.sessions(issue) }
        return { issue }
      },
    },
  }
}
