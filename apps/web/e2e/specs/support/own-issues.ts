/**
 * The local stack's made-up GitHub, GitLab and Linear with issues (`infra/dev/fake-issues.ts`) for a test: an organisation or group of
 * the test's own with a repository or project, or a team, an account that may read its issues and one that may change them, each with a
 * token. All have the same few things to ask for, so that one test can go through them.
 */
import { randomUUID } from 'node:crypto'
import { stack } from '../../support/stack.ts'
import { clientOf, expect, type SpecsTeam } from './specs-fixtures.ts'

export async function order<T = Record<string, unknown>>(command: 'github' | 'githubissue' | 'gitlab' | 'gitlabissue' | 'linear' | 'linearissue', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

export interface IssueSays {
  title?: string
  text?: string
  status?: string
  type?: string
  labels?: string[]
  priority?: string
  /** The key of the one above it. */
  parent?: string
}
export interface IssueThere {
  title: string
  type: string | null
  status: string | null
  open: boolean
  labels: string[]
  parent: string | null
  comments: string[]
}
export interface Issues {
  kind: 'github_issues' | 'gitlab_issues' | 'linear'
  tracker: 'GitHub' | 'GitLab' | 'Linear'
  /** The organisation in GitHub, the whole GitLab, the workspace of Linear. */
  address: string
  /** What a person enters to connect it: an app of Linear has an id and a secret, and no address is asked for. */
  entered: Partial<Record<'address' | 'token' | 'clientId' | 'secret', string>>
  /** What a person enters as the only place. */
  place: string
  /** What it is called afterwards, and its page. */
  project: { name: string; page: string }
  tokens: { reader: string; writer: string }
  /** The names of its statuses, from the first to the last. */
  statuses: { ready: string; doing: string; done: string }
  /** What an epic, a story and a task of a plan become. */
  levels: { epic: string; story: string; task: string }
  /** Adds an issue; its key. */
  add(says: IssueSays & { title: string }): Promise<string>
  change(key: string, says: IssueSays): Promise<void>
  comment(key: string, text: string): Promise<void>
  see(key: string): Promise<IssueThere>
  /** Its page there. */
  page(key: string): string
  /** Makes the webhook there with this address; Linear thinks of the secret itself and answers it. */
  hook(webhook: { url: string; secret: string }): Promise<string>
}

export async function ownGithub(): Promise<Issues> {
  const tag = randomUUID().slice(0, 8)
  const [owner, repository] = [`fabrikam-${tag}`, 'shop']
  const path = `${owner}/${repository}`
  const [reader, writer] = [`reader-${tag}`, `writer-${tag}`]
  const tokens = { reader: `made-up-${randomUUID()}`, writer: `made-up-${randomUUID()}` }
  await order('github', {
    repository: path,
    has: {
      types: ['Task', 'Bug', 'Feature'],
      statuses: [{ name: 'Ready', category: 'planned' }, { name: 'In progress', category: 'started' }, { name: 'Done', category: 'completed' }, { name: 'Dropped', category: 'not_planned' }],
      fields: [{ name: 'Priority', kind: 'SingleSelect', options: ['Urgent', 'High', 'Medium', 'Low'] }, { name: 'Target date', kind: 'Date' }],
    },
    people: { [reader]: 'READ', [writer]: 'TRIAGE' },
    tokens: { [tokens.reader]: { person: reader, issues: 'read' }, [tokens.writer]: { person: writer, issues: 'write' } },
  })
  const numberOf = (key: string) => Number(key.split('#')[1])
  const sent = ({ text, priority, parent, ...says }: IssueSays) => ({ ...says, ...(text === undefined ? {} : { body: text }), ...(priority ? { fields: { Priority: priority } } : {}), ...(parent ? { parent: numberOf(parent) } : {}) })
  return {
    kind: 'github_issues', tracker: 'GitHub', address: `https://github.com/${owner}`, place: repository, tokens,
    entered: { address: `https://github.com/${owner}`, token: tokens.reader },
    project: { name: repository, page: `https://github.com/${path}/issues` },
    statuses: { ready: 'Ready', doing: 'In progress', done: 'Done' },
    levels: { epic: 'Feature', story: 'Feature', task: 'Task' },
    add: async (says) => `${repository}#${(await order<{ number: number }>('githubissue', { repository: path, ...sent(says) })).number}`,
    change: async (key, says) => void (await order('githubissue', { repository: path, number: numberOf(key), ...sent(says) })),
    comment: async (key, text) => void (await order('githubissue', { repository: path, number: numberOf(key), comment: text })),
    see: async (key) => {
      const seen = await order<Omit<IssueThere, 'open'> & { state: string }>('githubissue', { repository: path, number: numberOf(key) })
      return { ...seen, open: seen.state === 'open' }
    },
    page: (key) => `https://github.com/${path}/issues/${numberOf(key)}`,
    hook: async (webhook) => (await order('github', { repository: path, webhook }), webhook.secret),
  }
}

export async function ownGitlab(): Promise<Issues> {
  const tag = randomUUID().slice(0, 8)
  const [group, project] = [`fabrikam-${tag}`, `fabrikam-${tag}/shop`]
  const [reader, writer] = [`reader-${tag}`, `writer-${tag}`]
  const tokens = { reader: `made-up-${randomUUID()}`, writer: `made-up-${randomUUID()}` }
  await order('gitlab', {
    project,
    has: {
      statuses: [{ name: 'To do', category: 'to_do' }, { name: 'In progress', category: 'in_progress' }, { name: 'Done', category: 'done' }, { name: 'Shelved', category: 'canceled' }],
      fields: [{ name: 'Priority', kind: 'SINGLE_SELECT', options: ['Urgent', 'High', 'Medium', 'Low'] }],
    },
    people: { [reader]: 'reporter', [writer]: 'reporter' },
    tokens: { [tokens.reader]: { username: reader }, [tokens.writer]: { username: writer, scopes: ['api'] } },
  })
  const sent = async ({ priority, parent, ...says }: IssueSays) => ({ ...says, ...(priority ? { fields: { Priority: priority } } : {}), ...(parent ? { parent: (await order<{ id: number }>('gitlabissue', { key: parent })).id } : {}) })
  return {
    kind: 'gitlab_issues', tracker: 'GitLab', address: 'https://gitlab.com', place: project, tokens,
    entered: { address: 'https://gitlab.com', token: tokens.reader },
    project: { name: 'shop', page: `https://gitlab.com/${project}/-/issues` },
    statuses: { ready: 'To do', doing: 'In progress', done: 'Done' },
    levels: { epic: 'Epic', story: 'Issue', task: 'Task' },
    add: async (says) => (await order<{ key: string }>('gitlabissue', { project: says.type === 'Epic' ? group : project, ...(await sent(says)) })).key,
    change: async (key, says) => void (await order('gitlabissue', { key, ...(await sent(says)) })),
    comment: async (key, text) => void (await order('gitlabissue', { key, comment: text })),
    see: (key) => order<IssueThere>('gitlabissue', { key }),
    page: (key) => (key.includes('&') ? `https://gitlab.com/groups/${key.replace('&', '/-/epics/')}` : `https://gitlab.com/${key.replace('#', '/-/issues/')}`),
    hook: async (webhook) => (await order('gitlab', { project, webhook }), webhook.secret),
  }
}

/** What the agent does inside an issue of Linear: its session there. */
export interface LinearSession {
  status: string
  comment: string
  plan: Array<{ content: string; status: string }> | null
  links: Array<{ label: string; url: string }>
  activities: Array<{ by: string; type: string; body?: string; ephemeral: boolean; signal: string | null; signalMetadata: unknown }>
}
export const sessionsOf = async (issue: string): Promise<LinearSession[]> => (await order<{ sessions: LinearSession[] }>('linearissue', { issue })).sessions

/**
 * The keys are of people of its one workspace. The app in `entered` is of the workspace, and all tests share it: a test that lets it only
 * read takes the rights to write from the others until they sign in again, as in Linear.
 */
export async function ownLinear(): Promise<Issues> {
  const tag = randomUUID().slice(0, 6).toUpperCase()
  const [team, name] = [`S${tag}`, `Shop ${tag}`]
  const tokens = { reader: `made-up-${randomUUID()}`, writer: `made-up-${randomUUID()}` }
  const { address } = await order<{ address: string }>('linear', { team, name, labels: ['vouchers'], keys: { [tokens.reader]: { person: 'gus', scopes: ['read'] }, [tokens.writer]: { person: 'gus', scopes: ['read', 'write'] } } })
  const PRIORITIES = ['None', 'Urgent', 'High', 'Medium', 'Low']
  // what it holds makes an issue an epic there, so nothing is said of its type
  const sent = ({ status, priority, type: _, ...says }: IssueSays) => ({ ...says, ...(status ? { state: status } : {}), ...(priority ? { priority: PRIORITIES.indexOf(priority) } : {}) })
  const { app } = ((await (await fetch(`${stack.fakeDocuments}/_dev`)).json()) as { linear: { app: { clientId: string; clientSecret: string } } }).linear
  return {
    kind: 'linear', tracker: 'Linear', address, place: team, tokens,
    entered: { clientId: app.clientId, secret: app.clientSecret },
    project: { name, page: `${address}/team/${team}/all` },
    statuses: { ready: 'Todo', doing: 'In Progress', done: 'Done' },
    levels: { epic: 'Issue with sub-issues', story: 'Issue', task: 'Issue' },
    add: async (says) => (await order<{ issue: string }>('linearissue', { team, ...sent(says) })).issue,
    change: async (key, says) => void (await order('linearissue', { issue: key, ...sent(says) })),
    comment: async (key, text) => void (await order('linearissue', { issue: key, comment: text })),
    see: async (key) => {
      const seen = await order<{ title: string; state: string; labels: string[]; parent: string | null; comments: Array<{ body: string }> }>('linearissue', { issue: key })
      return { title: seen.title, type: seen.labels.includes('Bug') ? 'Bug' : 'Issue', status: seen.state, open: !['Done', 'Canceled', 'Duplicate'].includes(seen.state), labels: seen.labels, parent: seen.parent, comments: seen.comments.map((c) => c.body) }
    },
    page: (key) => `${address}/issue/${key}`,
    hook: async ({ url }) => (await order<{ secret: string }>('linear', { team, webhook: { url } })).secret,
  }
}

/** Connects it with the token that reads and copies its repository or project, through the API, for the tests that are not about that. */
export async function copiedIssues(team: SpecsTeam, projectId: string, issues: Issues, tickets: number): Promise<string> {
  const { orgId } = team
  const client = clientOf(team)
  const { connection } = await client.call('specs.knowledgeConnections.create', { params: { orgId }, body: { ...(issues.kind === 'linear' ? { kind: issues.kind } : { kind: issues.kind, address: issues.address }), name: `Our ${issues.tracker}`, credential: { token: issues.tokens.reader }, places: [issues.place] } }, { idempotencyKey: randomUUID() })
  const { projects } = await client.call('specs.trackers.choices', { params: { orgId, connectionId: connection.id } })
  const { tracker } = await client.call('specs.trackers.add', { params: { orgId, projectId }, body: { connectionId: connection.id, externalId: projects[0]!.externalId } }, { idempotencyKey: randomUUID() })
  await expect(async () => {
    const { tracker: now } = await client.call('specs.trackers.get', { params: { orgId, trackerId: tracker.id } })
    expect([now.run?.state, now.tickets]).toEqual(['done', tickets])
  }).toPass({ timeout: 45_000 })
  return tracker.id
}
