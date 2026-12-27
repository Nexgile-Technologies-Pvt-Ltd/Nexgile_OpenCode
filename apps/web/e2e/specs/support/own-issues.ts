/**
 * The local stack's made-up GitHub and GitLab with issues (`infra/dev/fake-issues.ts`) for a test: an organisation or group of
 * the test's own with a repository or project, an account that may read its issues and one that may change them, each with a
 * token. Both have the same few things to ask for, so that one test can go through both.
 */
import { randomUUID } from 'node:crypto'
import { stack } from '../../support/stack.ts'
import { clientOf, expect, type SpecsTeam } from './specs-fixtures.ts'

async function order<T = Record<string, unknown>>(command: 'github' | 'githubissue' | 'gitlab' | 'gitlabissue', body: Record<string, unknown>): Promise<T> {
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
  kind: 'github_issues' | 'gitlab_issues'
  tracker: 'GitHub' | 'GitLab'
  /** What a person enters: the organisation in GitHub, the whole GitLab. */
  address: string
  /** What a person enters as the only place, and how it is called afterwards. */
  place: string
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
  hook(webhook: { url: string; secret: string }): Promise<void>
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
    hook: async (webhook) => void (await order('github', { repository: path, webhook })),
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
    statuses: { ready: 'To do', doing: 'In progress', done: 'Done' },
    levels: { epic: 'Epic', story: 'Issue', task: 'Task' },
    add: async (says) => (await order<{ key: string }>('gitlabissue', { project: says.type === 'Epic' ? group : project, ...(await sent(says)) })).key,
    change: async (key, says) => void (await order('gitlabissue', { key, ...(await sent(says)) })),
    comment: async (key, text) => void (await order('gitlabissue', { key, comment: text })),
    see: (key) => order<IssueThere>('gitlabissue', { key }),
    page: (key) => (key.includes('&') ? `https://gitlab.com/groups/${key.replace('&', '/-/epics/')}` : `https://gitlab.com/${key.replace('#', '/-/issues/')}`),
    hook: async (webhook) => void (await order('gitlab', { project, webhook })),
  }
}

/** Connects it with the token that reads and copies its repository or project, through the API, for the tests that are not about that. */
export async function copiedIssues(team: SpecsTeam, projectId: string, issues: Issues, tickets: number): Promise<string> {
  const { orgId } = team
  const client = clientOf(team)
  const { connection } = await client.call('specs.knowledgeConnections.create', { params: { orgId }, body: { kind: issues.kind, name: `Our ${issues.tracker}`, address: issues.address, credential: { token: issues.tokens.reader }, places: [issues.place] } }, { idempotencyKey: randomUUID() })
  const { projects } = await client.call('specs.trackers.choices', { params: { orgId, connectionId: connection.id } })
  const { tracker } = await client.call('specs.trackers.add', { params: { orgId, projectId }, body: { connectionId: connection.id, externalId: projects[0]!.externalId } }, { idempotencyKey: randomUUID() })
  await expect(async () => {
    const { tracker: now } = await client.call('specs.trackers.get', { params: { orgId, trackerId: tracker.id } })
    expect([now.run?.state, now.tickets]).toEqual(['done', tickets])
  }).toPass({ timeout: 45_000 })
  return tracker.id
}
