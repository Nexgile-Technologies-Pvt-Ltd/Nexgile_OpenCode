/**
 * DOR-8 (#2313): the made-up Linear of `infra/dev/fake-apps/linear.ts` (CNX-7), as the tests of the trackers use the others: behind the
 * made-up network, and with what a test does there as a person. It is the same one that the connections of the agents are tried with, so
 * there is one place that says what Linear refuses, and the documents of Linear stand there.
 *
 * It starts with a few people (olivia and adam are administrators), the teams ENG, OPS and PAY (private) and an app of the customer. What a
 * webhook tells is kept in `messages()`, and a test brings it to its address.
 */
import { type AppCall, Limits, type Send } from '../../../../infra/dev/fake-apps/core.ts'
import { createLinear, DEV_LINEAR, linearKey } from '../../../../infra/dev/fake-apps/linear.ts'
import type { SourceFake } from './source-server.ts'

export interface LinearIssueIs {
  issue: string
  title: string
  text: string | null
  state: string
  assignee: string | null
  delegate: string | null
  priority: number
  estimate: number | null
  due: string | null
  labels: string[]
  parent: string | null
  project: string | null
  cycle: number | null
  in_trash: boolean
  is_archived: boolean
  comments: Array<{ id: string; body: string; by: string; parent: string | null }>
  links: Array<{ url: string; title: string }>
}
export interface LinearValues {
  title?: string
  text?: string
  state?: string
  assignee?: string | null
  agent?: string | null
  labels?: string[]
  priority?: number
  due?: string | null
  estimate?: number | null
  parent?: string | null
  project?: string
  milestone?: string | null
  cycle?: number
  /** Who does it; `eddie`. */
  person?: string
}
export interface LinearMessage {
  url: string
  headers: Record<string, string>
  body: string
}
export interface LinearSession {
  id: string
  agent: string
  issue: string
  comment: string
  status: string
  plan: Array<{ content: string; status: string }> | null
  links: Array<{ label: string; url: string }>
  activities: Array<{ by: string; type: string; body?: string; ephemeral: boolean; signal: string | null; signalMetadata: unknown }>
}

export interface FakeLinear extends SourceFake {
  readonly address: string
  /** The app of the customer, which signs in for itself. */
  readonly app: { clientId: string; clientSecret: string; name: string }
  /** The whole key of a person. */
  keyOf(person: string): string
  /** A key that may do less than its person. */
  key(key: string, of: { person: string; scopes: string[]; teams?: string[] }): void
  /** Whether the app may sign in for itself. */
  appSignsIn(on: boolean): void
  /** The id of a person, or of the app. */
  personId(person: string): Promise<string>
  /** The id of a team, which a tracker has as the id of its project. */
  teamId(key: string): Promise<string>
  team(key: string, name?: string, isPrivate?: boolean): Promise<string>
  rename(team: string, to: string, name?: string): void
  leave(team: string, person: string): void
  /** Of one team. */
  label(team: string, name: string): void
  /** The key of the new one. */
  add(team: string, values: LinearValues & { title: string }): string
  fill(team: string, count: number): void
  change(issue: string, values: LinearValues): void
  /** To another team; its new key. */
  move(issue: string, team: string): string
  remove(issue: string): void
  restore(issue: string): void
  archive(issue: string, isIn?: boolean): void
  /** The id of the new one. */
  comment(issue: string, text: string, of?: { by?: string; parent?: string }): string
  editComment(id: string, text: string): void
  deleteComment(id: string): void
  view(issue: string): LinearIssueIs
  sessions(issue: string): LinearSession[]
  stop(issue: string, person?: string): void
  /** Somebody sends the agent of an issue away. */
  dismiss(issue: string, person?: string): void
  /** The changes that were asked for through the interface, by their names. */
  readonly writes: string[]
  /** An administrator makes a webhook by hand; the secret that Linear thinks of. */
  hook(team: string, url: string): Promise<string>
  readonly webhooks: Array<{ id: string; url: string; team: string | null; enabled: boolean; types: string[] }>
  webhooksOff(): void
  /** What the webhooks have to tell, and nobody has brought yet. */
  messages(): LinearMessage[]
  /** The pages of a list hold so many at most. */
  pageSize: number | null
}

/** The address that mentions somebody in a text. */
export const linearMention = (name: string): string => `https://linear.app/${DEV_LINEAR.workspace}/profiles/${name}`

export function createFakeLinear({ now = Date.now }: { now?: () => number } = {}): FakeLinear {
  const waiting: Send[] = []
  let count = 0
  const service = createLinear({
    base: () => '',
    at: (host) => `https://${host}`,
    now: () => new Date(now()),
    send(message) {
      waiting.push(message)
      return Promise.resolve({ status: 200, headers: {}, body: '' } as never)
    },
    later: () => undefined,
    service: () => {
      throw new Error('there is no other service')
    },
    limits: new Limits(() => new Date(now())),
    next: () => ++count,
  })
  const run = (command: string, input: Record<string, unknown>) => service.commands[command]!.run(input) as never
  const state = () => service.state() as { issues: LinearIssueIs[]; changes: string[]; webhooks: FakeLinear['webhooks']; sessions: LinearSession[] }
  const callOf = (host: string, method: string, url: URL, headers: Record<string, string>, body: Uint8Array): AppCall => ({ service: 'linear', host, method, path: url.pathname, query: url.searchParams, search: url.search.slice(1), headers, body, pageSize: fake.pageSize })
  /** As the owner of the workspace. */
  async function asked(query: string, variables: object): Promise<any> {
    const answer = await service.handle(callOf('api.linear.app', 'POST', new URL('https://api.linear.app/graphql'), { 'content-type': 'application/json', authorization: linearKey('olivia') }, new TextEncoder().encode(JSON.stringify({ query, variables }))))
    const { data, errors } = answer.body as { data?: unknown; errors?: unknown }
    if (errors) throw new Error(JSON.stringify(errors))
    return data
  }

  const fake: FakeLinear = {
    address: `https://linear.app/${DEV_LINEAR.workspace}`,
    app: { clientId: DEV_LINEAR.clientId, clientSecret: DEV_LINEAR.clientSecret, name: DEV_LINEAR.program },
    pageSize: null,
    answersFor: (host) => service.hosts.includes(host),
    async handle(request) {
      const { status, headers = {}, body = '' } = await service.handle(callOf(request.host, request.method, request.url, request.headers, request.body))
      return { status, headers, body: body as string | Uint8Array | object }
    },
    failure(status, request) {
      const kind = status === 429 ? 'limit_429' : status === 401 ? 'token_ended' : 'error_500'
      const { headers = {}, body = '' } = service.failure(kind, callOf(request.host, request.method, request.url, request.headers, request.body), 60)
      return { status, headers, body: body as string | object }
    },
    keyOf: linearKey,
    key: (key, { person, scopes, teams }) => run('key', { key, person, scopes, ...(teams ? { teams } : {}) }),
    appSignsIn: (on) => run('client_credentials', { on }),
    personId: async (person) => (await asked('query ($name: String!) { users(filter: { displayName: { eq: $name } }) { nodes { id } } }', { name: person })).users.nodes[0].id,
    teamId: async (key) => (await asked('query ($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { id } } }', { key })).teams.nodes[0].id,
    async team(key, name = key, isPrivate = false) {
      run('new_team', { key, name, private: isPrivate })
      return fake.teamId(key)
    },
    rename: (team, to, name) => run('rename_team', { team, to, ...(name === undefined ? {} : { name }) }),
    label: (team, name) => void run('new_label', { team, name }),
    leave: (team, person) => run('member', { team, person, in: false }),
    add: (team, values) => (run('issue', { team, ...values }) as { issue: string }).issue,
    fill(team, many) {
      for (let i = 1; i <= many; i++) run('issue', { team, title: `Issue ${i}` })
    },
    change: (issue, values) => void run('change', { issue, ...values }),
    move: (issue, team) => (run('change', { issue, team }) as { issue: string }).issue,
    remove: (issue) => run('delete', { issue }),
    restore: (issue) => run('restore', { issue }),
    archive: (issue, isIn = true) => run('archive', { issue, in: isIn }),
    comment: (issue, text, { by = 'mia', parent } = {}) => (run('comment', { issue, text, person: by, ...(parent ? { parent } : {}) }) as { comment: string }).comment,
    editComment: (comment, text) => run('edit_comment', { comment, text }),
    deleteComment: (comment) => run('edit_comment', { comment }),
    view(issue) {
      const found = state().issues.find((one) => one.issue === issue)
      if (!found) throw new Error(`there is no issue ${issue}`)
      return found
    },
    sessions: (issue) => state().sessions.filter((one) => one.issue === issue),
    stop: (issue, person = 'mia') => run('stop', { issue, person }),
    dismiss: (issue, person = 'mia') => run('dismiss', { issue, person }),
    get writes() {
      return state().changes
    },
    async hook(team, url) {
      const secret = `lin_wh_${crypto.randomUUID().replaceAll('-', '')}`
      await asked('mutation ($input: WebhookCreateInput!) { webhookCreate(input: $input) { success } }', { input: { url, secret, teamId: await fake.teamId(team), resourceTypes: ['Issue', 'Comment'] } })
      return secret
    },
    get webhooks() {
      return state().webhooks
    },
    webhooksOff: () => run('webhook_off', {}),
    messages: () => waiting.splice(0).map(({ url, body, headers }) => ({ url, body, headers: headers('right', 1, null) })),
  }
  return fake
}
