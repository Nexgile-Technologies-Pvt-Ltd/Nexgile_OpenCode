/**
 * A made-up GitHub for agents (CNX-7, #2015): the issues, files, pull requests and checks of a company, with the sign-in of a GitHub App.
 *
 * The GitHub itself is the one of Studio's tests (`apps/platform-api/test/fakes/fake-github-issues.ts` and what stands beside it): its lists and its
 * search, its questions in GraphQL, its roles. Here are its people, its repositories, the ways to sign in, the limits, and the events that it sends.
 *
 * Its search is behind by a minute. Sources: `guide` at the end of this file.
 */
import { createHmac, createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { type ChangeGithubIssue, createFakeGithubIssues, type FakeGithubIssues, type GithubAge, type GithubRole } from '../../../apps/platform-api/test/fakes/fake-github-issues.ts'
import type { GithubVerdict } from '../../../apps/platform-api/test/fakes/fake-github-more.ts'
import type { ProjectField } from '../../../apps/platform-api/test/fakes/fake-github-projects.ts'
import { type GithubConclusion, zipOf } from '../../../apps/platform-api/test/fakes/fake-github-runs.ts'
import type { TalkReason } from '../../../apps/platform-api/test/fakes/fake-github-talks.ts'
import { type Answer, type AppCall, appAddress, type AppService, type Around, BadCommand, bearerOf, isRecord, type Input, listIn, onlyFields, PEOPLE, type Person, personOf, textIn } from './core.ts'
import { deskToken, DeskSignIn, maybeText } from './desk.ts'
import { readJwt, signedBy } from './oauth.ts'

/** Where it answers. A server that a company runs itself has one host for almost all of it, and a storage of the company (https://docs.github.com/en/enterprise-server@3.23/rest/using-the-rest-api/getting-started-with-the-rest-api). */
interface Place {
  name: 'github' | 'github_enterprise_server'
  label: string
  site: string
  hosts: string[]
  stores: { files: string; logs: string }
  /** The path of the API below its host, before that of a call. */
  before: string
}
const CLOUD: Place = {
  name: 'github', label: 'GitHub', site: 'github.com', before: '',
  stores: { files: 'release-assets.githubusercontent.com', logs: 'productionresultssa0.blob.core.windows.net' }, hosts: ['api.github.com', 'uploads.github.com', 'release-assets.githubusercontent.com', 'productionresultssa0.blob.core.windows.net', 'github.com'],
}
const OWN: Place = {
  name: 'github_enterprise_server', label: 'GitHub Enterprise Server', site: 'github.acme.example', before: '/api/v3',
  stores: { files: 'media.github.acme.example', logs: 'storage.acme.example:9000' }, hosts: ['github.acme.example', 'media.github.acme.example', 'storage.acme.example:9000'],
}
/** For the settings of a connection to the server of the company. */
export const DEV_GITHUB_SERVER = { host: OWN.site, storage: OWN.stores.logs } as const
/** The versions of the server that it can play, the newest first. */
const VERSIONS = ['3.23', '3.22', '3.21', '3.19'] as const satisfies readonly GithubAge[]
/** The app of the company, as it stands on its page and where it is installed. */
export const DEV_GITHUB = { clientId: 'made-up-github-app', clientSecret: 'made-up-github-secret', installation: '40010001', login: 'acme-agents[bot]' } as const
/** What the tokens of the app may do. An administrator has chosen it, and the sign-in names no scopes. */
const WHOLE = { issues: 'write', contents: 'write', pulls: 'write', checks: 'read', actions: 'write', administration: 'write', discussions: 'write', projects: 'write' } as const

/** "It takes some time until the search knows what is new." How long that is, no page says. */
const INDEX_MS = 60_000
/** "Up to 30 requests per minute for authenticated requests" to the search. */
const SEARCHES = 30
/** "Up to 10 requests per minute" to the search in code, which counts by itself. */
const CODE_SEARCHES = 10
/** "In general, no more than 80 content-generating requests per minute" */
const CHANGES = 80
const DAY = 86_400_000
/** With these it begins. A call or a command can make another one. */
const REPOSITORIES = ['acme/shop', 'acme/handbook', 'acme/tools', 'acme/payroll', 'mia/notes'] as const
const ROLES: readonly GithubRole[] = ['READ', 'TRIAGE', 'WRITE', 'MAINTAIN', 'ADMIN']
const STATES = ['open', 'completed', 'not_planned', 'duplicate'] as const
const RESULTS: readonly GithubConclusion[] = ['success', 'failure', 'neutral', 'cancelled', 'skipped', 'timed_out', 'action_required', 'startup_failure']

export const githubSignature = (secret: string, body: string): string => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
const isOneOf = <T extends string>(all: readonly T[], value: unknown): value is T => (all as readonly unknown[]).includes(value)

const CI = 'name: Tests\non:\n  push:\n  pull_request:\n  workflow_dispatch:\njobs:\n  tests:\n    runs-on: ubuntu-latest\n    steps:\n      - run: bun test\n'
const SHIP = 'name: Ship it\non:\n  workflow_dispatch:\n    inputs:\n      version:\n        description: Which version\n        required: true\n      stage:\n        type: choice\n        options: [trial, live]\n        default: trial\njobs:\n  ship:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ./ship.sh\n'
const FAILS = ['##[group]Run bun test', 'bun test', '##[endgroup]', '\u001B[32m✓\u001B[0m a label has its name', '\u001B[31m✗\u001B[0m a label has its price', '  Expected: "9.90"', '  Received: "9.9"', '    at src/label.test.ts:14:22', '1 of 12 tests failed.', '##[error]Process completed with exit code 1.', ''].map((line, second) => (line === '' ? line : `2026-12-28T08:00:${String(second).padStart(2, '0')}.1234567Z ${line}`)).join('\n')

/** What a company has at GitHub. */
class Company {
  readonly hub: FakeGithubIssues
  readonly hooks: Array<{ repository: string; url: string; secret: string }> = []
  constructor(private readonly around: Around, private readonly place: Place, age: GithubAge) {
    const now = () => around.now().getTime()
    const at = (days: number) => now() - days * DAY
    const hub = createFakeGithubIssues({ now, wholeMessages: true, searchBehindMs: INDEX_MS, age, address: `https://${place.site}`, stores: place.stores })
    this.hub = hub
    for (const { key, name, outside } of PEOPLE) if (!outside) hub.person(key, { name })
    hub.person(DEV_GITHUB.login, { bot: true })
    hub.organisation('acme', {
      owners: ['olivia'],
      types: ['Bug', 'Feature', 'Task'],
      statuses: [{ name: 'Backlog', category: 'backlog' }, { name: 'Todo', category: 'planned' }, { name: 'In progress', category: 'started' }, { name: 'In review', category: 'started' }, { name: 'Done', category: 'completed' }, { name: 'Not planned', category: 'not_planned' }, { name: 'Duplicate', category: 'duplicate' }],
      fields: [{ name: 'Severity', kind: 'SingleSelect', options: ['Low', 'High', 'Critical'] }, { name: 'Customer', kind: 'Text' }, { name: 'Points', kind: 'Number' }, { name: 'Due', kind: 'Date' }, { name: 'Regions', kind: 'MultiSelect', options: ['Nord', 'Süd', 'West'] }],
    })
    const app: Record<string, GithubRole> = { [DEV_GITHUB.login]: 'WRITE' }

    hub.repository('acme/shop', { olivia: 'ADMIN', adam: 'MAINTAIN', eddie: 'WRITE', mia: 'WRITE', grace: 'WRITE', gus: 'TRIAGE', victor: 'READ', gina: 'READ', ...app })
    hub.labels('acme/shop', { labels: ['bug', 'checkout', 'urgent', 'good first issue', 'needs: answer'], milestones: ['Spring', 'Summer'] })
    hub.more.commit('acme/shop', {
      by: 'olivia', at: at(300), message: 'The shop as it was',
      files: { 'README.md': '# Shop\n\nThe shop of Acme. See [the prices](docs/prices.csv).\n', 'src/checkout.ts': 'export const total = (prices: number[]) => prices.reduce((a, b) => a + b, 0)\n', 'src/index.ts': "export { total } from './checkout.ts'\n", 'docs/prices.csv': 'name;price\nLaser 300;1200\n', 'docs/a page (draft).md': 'Nothing yet.\n' },
    })
    hub.more.commit('acme/shop', { by: 'mia', at: at(120), message: 'A logo', files: { 'docs/logo.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') } })
    hub.add('acme/shop', { title: 'Payments for shops', type: 'Feature', status: 'In progress', by: 'olivia', at: at(90) })
    hub.add('acme/shop', {
      title: 'A payment over 1,000 € fails', type: 'Bug', by: 'eddie', assignees: ['mia'], parent: 1, labels: ['bug', 'checkout'], milestone: 'Spring', at: at(20),
      body: 'The customer sees `Error 500` and tries again.\n\n- It began on **Monday**.\n- See #1.\n', fields: { Severity: 'High', Customer: 'Kunde GmbH', Regions: ['Nord', 'West'] },
    })
    hub.add('acme/shop', { title: 'Pay with an invoice', type: 'Feature', by: 'olivia', parent: 1, at: at(15), fields: { Points: 5 } })
    hub.add('acme/shop', { title: 'Clean up the old checkout', type: 'Task', by: 'mia', assignees: ['mia'], closed: 'completed', at: at(60) })
    hub.comment('acme/shop', 2, { body: 'I can see it too.', by: 'mia', at: at(19) })
    hub.comment('acme/shop', 2, { body: 'Only with a card, @eddie?', by: 'adam', at: at(18) })
    hub.more.commit('acme/shop', { by: 'eddie', at: at(6), branch: 'round', message: 'Round the total', files: { 'src/checkout.ts': 'export const total = (prices: number[]) => Math.round(prices.reduce((a, b) => a + b, 0) * 100) / 100\n', 'src/checkout.test.ts': "import { total } from './checkout.ts'\n" } })
    const pull = hub.more.pull('acme/shop', { title: 'Round the total', body: 'Closes #2.', from: 'round', by: 'eddie', at: at(5), labels: ['checkout'], reviewers: ['adam'], teams: ['checkout'] })
    hub.more.review('acme/shop', pull, { by: 'adam', verdict: 'CHANGES_REQUESTED', body: 'Please add a test.', at: at(4) })
    hub.more.remark('acme/shop', pull, { by: 'adam', path: 'src/checkout.ts', line: 1, body: 'Why 100?', at: at(4) })
    hub.more.check('acme/shop', pull, { name: 'build', conclusion: 'success', at: at(5) })
    hub.more.check('acme/shop', pull, { name: 'tests', conclusion: 'failure', at: at(5) })

    for (const team of ['acme/checkout', 'acme/reviewers']) hub.team(team)

    // its main branch takes a change by a pull request only
    hub.repository('acme/handbook', { olivia: 'ADMIN', adam: 'WRITE', eddie: 'WRITE', mia: 'READ', grace: 'WRITE', victor: 'READ', ...app })
    hub.more.commit('acme/handbook', { by: 'olivia', at: at(200), message: 'How we work', files: { 'README.md': '# Handbook\n', 'holidays.md': '# Holidays\n\nAsk your lead two weeks before.\n' } })
    hub.more.commit('acme/handbook', { by: 'adam', at: at(30), branch: 'drafts', message: 'A draft', files: { 'travel.md': '# Travel\n' } })
    hub.more.guard('acme/handbook', 'main', true)
    // it has workflows and releases
    hub.repository('acme/tools', { olivia: 'ADMIN', adam: 'MAINTAIN', eddie: 'WRITE', mia: 'WRITE', victor: 'READ', ...app })
    hub.more.commit('acme/tools', { by: 'olivia', at: at(80), message: 'Tools for the shop', files: { 'README.md': '# Tools\n', 'src/label.ts': "export const label = (name: string) => `# ${name}`\n", '.github/workflows/ci.yml': CI, '.github/workflows/ship.yml': SHIP } })
    hub.more.release('acme/tools', { tag: 'v1.0.0', title: 'The first one', text: 'It prints labels.', by: 'olivia', at: at(70), files: [{ name: 'tools-1.0.0.txt', bytes: Buffer.from('The tools, version 1.0.0\n'), type: 'text/plain' }] })
    hub.more.commit('acme/tools', { by: 'mia', at: at(12), branch: 'wide', message: 'Wide labels', files: { 'src/label.ts': "export const label = (name: string) => `## ${name}`\n" } })
    hub.more.merge('acme/tools', hub.more.pull('acme/tools', { title: 'Wide labels', from: 'wide', by: 'mia', at: at(12) }), 'adam')
    hub.more.run('acme/tools', { workflow: 'ci.yml', by: 'adam', at: at(11), title: 'Wide labels', jobs: [{ name: 'tests' }, { name: 'build', step: 'Pack it' }], artifacts: [{ name: 'report', zip: zipOf({ 'report.txt': '12 tests passed.\n' }) }] })
    hub.more.run('acme/tools', { workflow: 'ci.yml', by: 'mia', at: at(2), title: 'Labels with a price', result: 'failure', jobs: [{ name: 'tests', log: FAILS }, { name: 'build', step: 'Pack it', result: 'skipped', log: null }] })
    hub.more.switchTalks('acme/tools', true)
    const talk = hub.more.discuss('acme/tools', { title: 'Which printers do you use?', body: 'We want to know before we change the labels.', category: 'Q&A', by: 'adam', at: at(9) })
    const first = hub.more.say('acme/tools', talk, { body: 'Two with rolls, in the hall.', by: 'mia', at: at(8) })
    hub.more.say('acme/tools', talk, { body: 'How wide are they?', by: 'adam', at: at(8), answers: first })
    hub.more.say('acme/tools', talk, { body: 'One for sheets, in the office.', by: 'eddie', at: at(7) })
    hub.more.changeTalk('acme/tools', talk, { answer: first })
    hub.more.changeTalk('acme/tools', hub.more.discuss('acme/tools', { title: 'Labels in two languages', body: 'German below English?', category: 'Ideas', by: 'eddie', at: at(50) }), { closed: 'OUTDATED' })
    // whoever is not in it does not even hear that it is there
    hub.repository('acme/payroll', { olivia: 'ADMIN', adam: 'WRITE' })
    hub.add('acme/payroll', { title: 'Salaries of January', by: 'olivia', at: at(30) })
    // of a person: it has no types, no statuses and no fields
    hub.repository('mia/notes', { mia: 'ADMIN', eddie: 'WRITE' })
    hub.labels('mia/notes', { labels: ['idea'] })
    hub.add('mia/notes', { title: 'A better name for the shop', by: 'mia', labels: ['idea'], at: at(40) })
    const day = (days: number) => new Date(at(days)).toISOString().slice(0, 10)
    hub.more.project('acme', {
      title: 'The shop this year', about: 'What we do, and when', readme: '# The shop\n\nWe look at it every Monday.\n', at: at(3), people: { olivia: 'WRITE', adam: 'WRITE', eddie: 'WRITE', mia: 'WRITE', victor: 'READ', [DEV_GITHUB.login]: 'WRITE' },
      fields: [{ name: 'Status', type: 'SINGLE_SELECT', options: ['Todo', 'In progress', 'Done'] }, { name: 'Sprint', type: 'ITERATION', iterations: [{ title: 'Sprint 1', start: day(19), days: 14 }, { title: 'Sprint 2', start: day(5), days: 14 }, { title: 'Sprint 3', start: day(-9), days: 14 }] }, { name: 'Effort', type: 'NUMBER' }, { name: 'Ship by', type: 'DATE' }, { name: 'Remark', type: 'TEXT' }],
    })
    hub.more.entry('acme', 1, { what: 'acme/shop#2', values: { Status: 'In progress', Sprint: 'Sprint 2', Effort: 3 } })
    hub.more.entry('acme', 1, { what: 'acme/shop#3', values: { Status: 'Todo', 'Ship by': '2027-03-01' } })
    hub.more.entry('acme', 1, { what: 'acme/shop#5', values: { Status: 'In progress' } })
    hub.more.entry('acme', 1, { what: 'acme/shop#4', values: { Status: 'Done', Sprint: 'Sprint 1' }, isArchived: true })
    hub.more.entry('acme', 1, { what: 'acme/payroll#1', values: { Status: 'Todo', Remark: 'Before January' } })
    hub.more.entry('acme', 1, { what: { title: 'Ask the bank about fees', body: 'By phone.' }, values: { Status: 'Todo' } })
    hub.more.project('acme', { title: 'The shop last year', isClosed: true, at: at(200), people: { olivia: 'WRITE', eddie: 'READ', mia: 'READ', [DEV_GITHUB.login]: 'WRITE' } })
    hub.more.project('mia', { title: 'My own things', at: at(20), people: { mia: 'WRITE' } })
    hub.messages()
  }

  /** With their first names, also when somebody has given one another name since then, and then what came after. */
  private repositories(): string[] {
    const known = REPOSITORIES.map((one) => this.hub.nameNow(one))
    return [...REPOSITORIES, ...this.hub.repositories().filter((one) => !known.includes(one))]
  }

  async answer(call: AppCall): Promise<Answer> {
    const url = new URL(`https://${call.host}${call.path}`)
    url.search = call.query.toString()
    // a smaller page than was asked for, which the documents allow
    if (call.pageSize !== null && call.method === 'GET' && url.searchParams.has('per_page')) url.searchParams.set('per_page', String(Math.min(call.pageSize, Number(url.searchParams.get('per_page')))))
    const answer = await this.hub.handle({ method: call.method, host: call.host, url, headers: call.headers, body: call.body })
    this.tell()
    return answer
  }

  /** A store knows nothing of GitHub's accounts. */
  store(call: AppCall): Answer {
    const url = new URL(`https://${call.host}${call.path}`)
    url.search = call.query.toString()
    return this.hub.more.store({ method: call.method, host: call.host, url, headers: call.headers, body: call.body })
  }

  /** Sends what waits to the addresses that somebody has entered for a repository. */
  tell(): void {
    for (const { url, headers, body } of this.hub.messages()) {
      const secret = this.hooks.find((one) => one.url === url)?.secret ?? ''
      const event = headers['x-github-event']!
      const { action } = JSON.parse(body) as { action?: string }
      // "GitHub does not automatically redeliver failed webhook deliveries." It signs no time either, so `old` changes nothing here
      void this.around.send({ service: this.place.name, kind: `event/${event}${action ? `/${action}` : ''}`, url, body, timeoutMs: 10_000, again: [], headers: (signed) => ({ ...headers, 'x-hub-signature-256': githubSignature(signed === 'wrong' ? 'another secret' : secret, body) }) }).catch(() => {})
    }
  }

  state(): Record<string, unknown> {
    const { hub } = this
    const all = this.repositories()
    const each = <T>(of: (repository: string) => T) => Object.fromEntries(all.map((repository) => [repository, of(repository)]))
    return {
      issues: all.flatMap((repository) => hub.all(repository).map(({ number, isPull, title, body, ...one }) => ({ issue: `${repository}#${number}`, ...(isPull && { is_pull: true }), title, text: body, ...one }))),
      files: Object.fromEntries(all.filter((repository) => repository !== 'mia/notes' && repository !== 'acme/payroll').map((repository) => [repository, Object.fromEntries(Object.entries(hub.more.files(repository)).map(([path, text]) => [path, text.length > 2_000 ? `${text.length} signs` : text]))])),
      commits: each((one) => hub.more.commits(one)),
      pulls: all.flatMap((repository) => hub.more.pulls(repository).map(({ number, ...one }) => ({ pull: `${repository}#${number}`, ...one }))),
      branches: each((one) => hub.more.branches(one)),
      releases: each((one) => hub.more.releases(one)),
      runs: each((one) => hub.more.runs(one)),
      about: each((one) => hub.more.about(one)),
      discussions: all.flatMap((repository) => hub.more.discussions(repository).map(({ number, ...one }) => ({ discussion: `${repository}#${number}`, ...one }))),
      projects: hub.more.projectsThere(),
      changes: [...hub.writes],
      webhooks: this.hooks.map(({ repository, url }) => ({ repository, url })),
    }
  }
}

export const createGithub = (around: Around): AppService => service(around, CLOUD)
/** The same company once more, at a server of its own. */
export const createGithubServer = (around: Around): AppService => service(around, OWN)

function service(around: Around, place: Place): AppService {
  const { limits, now } = around
  const isOwn = place === OWN
  let version: GithubAge = isOwn ? VERSIONS[0] : 'statuses'
  const signIn = new DeskSignIn(now, { system: place.name, title: place.label, clientId: DEV_GITHUB.clientId, clientSecret: DEV_GITHUB.clientSecret, scopes: ['repo', 'read:org'], between: ' ', lasts: 28_800, replacesRefresh: true, itself: null })
  const searches = new Map<string, { until: number; count: number }>()
  /** Null: this account may search again in this minute. Otherwise when the minute is over. */
  const searchesEnd = (who: string, most: number): number | null => {
    const at = now().getTime()
    const before = searches.get(who)
    const minute = before && before.until > at ? before : { until: at + 60_000, count: 0 }
    searches.set(who, minute)
    return limits.on && ++minute.count > most ? minute.until : null
  }
  // most tests never ask it
  let company: Company | null = null
  const here = () => (company ??= new Company(around, place, version))
  let may: { [part in keyof typeof WHOLE]: 'read' | 'write' | 'none' } = { ...WHOLE }
  /** The keys of the app, as an administrator has made them on its page. */
  const appKeys: KeyObject[] = []
  /** The tokens of the installed app, and when each ends. */
  const installed = new Map<string, number>()
  const problem = (status: number, message: string, headers: Record<string, string> = {}): Answer => ({ status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers }, body: { message, documentation_url: 'https://docs.github.com/rest', status: String(status) } })
  const inSeconds = (ms: number) => String(Math.ceil(ms / 1000))

  /** The page and the tokens of the sign-in. GitHub says no with the status 200 and words of its own, and as a form unless somebody asks for JSON. */
  async function atSignIn(call: AppCall): Promise<Answer> {
    // GitHub does not ask for "response_type", and takes no notice of the scope that an app of its kind sends
    if (call.path === '/login/oauth/authorize' && call.method === 'GET') {
      call.query.set('response_type', 'code')
      call.query.set('scope', 'repo read:org')
      return signIn.authorize(call)
    }
    if (call.path !== '/login/oauth/access_token' || call.method !== 'POST') return { status: 404, body: 'Not Found' }
    const given = new URLSearchParams(Buffer.from(call.body).toString())
    // the documents name no "grant_type" for a code
    if (!given.has('grant_type')) given.set('grant_type', 'authorization_code')
    const { body } = await signIn.token({ ...call, body: Buffer.from(given.toString()) })
    const said = isRecord(body) ? body : {}
    const isRenewal = given.get('grant_type') === 'refresh_token'
    const answer: Record<string, unknown> = typeof said.error !== 'string' ? { ...said, scope: '', refresh_token_expires_in: 15_811_200 }
      : said.error === 'invalid_client' ? { error: 'incorrect_client_credentials', error_description: 'The client_id and/or client_secret passed are incorrect.' }
        : said.error === 'invalid_grant' ? { error: isRenewal ? 'bad_refresh_token' : 'bad_verification_code', error_description: `The ${isRenewal ? 'refresh token' : 'code'} passed is incorrect or expired.` } : { error: said.error, error_description: said.error_description }
    const asJson = (call.headers.accept ?? '').includes('application/json')
    return asJson ? { status: 200, headers: { 'cache-control': 'no-store' }, body: answer } : { status: 200, headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' }, body: new URLSearchParams(Object.entries(answer).map(([name, value]): [string, string] => [name, String(value)])).toString() }
  }

  /** A token of the installed app: with a statement that the app has signed. */
  function atInstallation(call: AppCall, installation: string): Answer {
    const jwt = readJwt(bearerOf(call.headers.authorization) ?? '')
    const seconds = now().getTime() / 1000
    if (!jwt) return problem(401, 'A JSON web token could not be decoded')
    const { iss, iat, exp } = jwt.claims
    if (jwt.header.alg !== 'RS256' || !appKeys.some((key) => signedBy(jwt, key))) return problem(401, 'A JSON web token could not be decoded')
    if (iss !== DEV_GITHUB.clientId) return problem(401, "'Issuer' claim ('iss') must be an Integer or the client ID")
    if (typeof exp !== 'number' || exp <= seconds) return problem(401, "'Expiration time' claim ('exp') must be a numeric value representing the future time at which the assertion expires")
    if (exp > seconds + 600) return problem(401, "'Expiration time' claim ('exp') is too far in the future")
    if (typeof iat !== 'number' || iat > seconds) return problem(401, "'Issued at' claim ('iat') must be an Integer representing the time that the assertion was issued")
    if (installation !== DEV_GITHUB.installation) return problem(404, 'Not Found')
    const token = `ghs_made-up-${around.next()}`
    const ends = now().getTime() + 3_600_000
    installed.set(token, ends)
    return { status: 201, body: { token, expires_at: new Date(ends).toISOString().replace(/\.\d{3}Z$/, 'Z'), permissions: { ...may, metadata: 'read' }, repository_selection: 'selected' } }
  }

  /** Whose call it is now: the hub knows a token from the first call that brings it. */
  function knows(call: AppCall): boolean {
    const token = bearerOf(call.headers.authorization)
    if (!token) return false
    const { hub } = here()
    const ends = installed.get(token)
    if (ends !== undefined) {
      if (ends <= now().getTime()) return false
      hub.token(token, { person: DEV_GITHUB.login, ...may, checks: may.checks === 'none' ? 'none' : 'read', isInstalled: true })
      return true
    }
    const who = signIn.who(call)
    if (typeof who === 'string') return false
    hub.token(token, { person: who.person.key, ...may, checks: may.checks === 'none' ? 'none' : 'read' })
    return true
  }

  const repositoryIn = (input: Input, usual = 'acme/shop'): string => {
    const path = textIn(input, 'repository', usual)
    const { hub } = here()
    if (!hub.has(path) && !isOneOf(REPOSITORIES, path)) throw new BadCommand(`repository is one of ${hub.repositories().join(', ')}`)
    return path
  }
  /** `acme/shop#2`, or `2` in `acme/shop`. */
  const numbered = (input: Input, field: 'issue' | 'pull'): [string, number] => {
    const [, path = 'acme/shop', number] = /^(?:([^#]+)#)?(\d+)$/.exec(String(input[field])) ?? []
    if (!(here().hub.has(path) || isOneOf(REPOSITORIES, path)) || !here().hub.all(path).some((one) => one.number === Number(number) && (field === 'issue' || one.isPull))) throw new BadCommand(`${field} is one that is there, such as acme/shop#2`)
    return [path, Number(number)]
  }
  /** `acme/tools#2`, or `2` in `acme/tools`. */
  const talkIn = (input: Input): [string, number] => {
    const [, path = 'acme/tools', number] = /^(?:([^#]+)#)?(\d+)$/.exec(String(input.discussion)) ?? []
    if (!here().hub.has(path) || !here().hub.more.discussions(path).some((one) => one.number === Number(number))) throw new BadCommand('discussion is one that is there, such as acme/tools#2')
    return [path, Number(number)]
  }
  const projectIn = (input: Input): [string, number] => {
    const project = textIn(input, 'project', 'acme/1')
    if (!here().hub.more.projectsThere().some((one) => one.project === project)) throw new BadCommand('project is one that is there, such as acme/1')
    const [owner, number] = project.split('/') as [string, string]
    return [owner, Number(number)]
  }
  const who = (input: Input, usual: string): string => {
    const { key, outside } = personOf(input.person ?? usual)
    if (outside) throw new BadCommand(`${key} has no account here`)
    return key
  }
  const changeIn = (input: Input): ChangeGithubIssue => {
    const [title, body, type, status, milestone] = [maybeText(input, 'title'), maybeText(input, 'text'), maybeText(input, 'kind'), maybeText(input, 'status'), maybeText(input, 'milestone')]
    return {
      ...(title !== undefined && { title }), ...(body !== undefined && { body }), ...(type !== undefined && { type: type || null }), ...(status !== undefined && { status }), ...(milestone !== undefined && { milestone: milestone || null }),
      ...(input.assignees !== undefined && { assignees: listIn(input, 'assignees').map((one) => personOf(one).key) }), ...(input.labels !== undefined && { labels: listIn(input, 'labels') }), ...(isRecord(input.fields) && { fields: input.fields as Record<string, string> }),
    }
  }
  /** What a command does, and then its events. */
  const does = (run: (company: Company, input: Input) => unknown) => (input: Input) => {
    const done = run(here(), input)
    here().tell()
    return done
  }
  const DOCS = isOwn ? 'https://docs.github.com/en/enterprise-server@3.23' : 'https://docs.github.com/en'

  return {
    name: place.name,
    label: place.label,
    hosts: place.hosts,
    async handle(call) {
      if (Object.values(place.stores).includes(call.host)) return here().store(call)
      if (call.host === place.site && !(isOwn && call.path.startsWith('/api/'))) return atSignIn(call)
      const below = call.path.startsWith(place.before) ? call.path.slice(place.before.length) : call.path
      const installation = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(below)?.[1]
      if (installation !== undefined && call.method === 'POST') return atInstallation(call, installation)
      if ((call.headers['user-agent'] ?? '') === '') return { status: 403, body: 'Request forbidden by administrative rules. Please make sure your request has a User-Agent header.' }
      const token = bearerOf(call.headers.authorization)
      if (!knows(call)) {
        if (token) here().hub.revoke(token)
        return here().answer(call)
      }
      const isCode = below === '/search/code'
      const most = isCode ? CODE_SEARCHES : SEARCHES
      const endsAt = below.startsWith('/search/') ? searchesEnd(`${token ?? ''}${isCode ? '/code' : ''}`, most) : null
      // the limit of the search says when it ends, and "retry-after" is not there
      if (endsAt !== null) return problem(403, 'API rate limit exceeded for user ID 1.', { 'x-ratelimit-limit': String(most), 'x-ratelimit-remaining': '0', 'x-ratelimit-resource': isCode ? 'code_search' : 'search', 'x-ratelimit-reset': inSeconds(endsAt) })
      const changes = call.method !== 'GET' && !/^(?:\/api)?\/graphql$/.test(call.path) ? limits.take(`${place.name}/${token}/changes`, CHANGES, CHANGES / 60) : null
      if (changes !== null) return problem(403, 'You have exceeded a secondary rate limit and have been temporarily blocked from content creation. Please retry your request again later.', { 'retry-after': String(changes) })
      return here().answer(call)
    },
    failure(kind, call, retryAfter) {
      const isSignIn = call.host === place.site && !call.path.startsWith('/api/')
      if (kind === 'limit_429') return problem(isSignIn ? 429 : 403, 'API rate limit exceeded for user ID 1.', isSignIn ? { 'retry-after': String(retryAfter) } : { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': inSeconds(now().getTime() + retryAfter * 1000) })
      if (kind === 'token_ended') {
        const token = bearerOf(call.headers.authorization) ?? ''
        signIn.end(call)
        installed.delete(token)
        return problem(401, 'Bad credentials')
      }
      return problem(502, 'Server Error')
    },
    state: () => ({ ...here().state(), sign_ins: signIn.state() }),
    signIns: () => ({ ...(isOwn && DEV_GITHUB_SERVER), ...signIn.signIns(), app: { client_id: DEV_GITHUB.clientId, installation: DEV_GITHUB.installation, login: DEV_GITHUB.login, key: `POST /_dev/${place.name}/app_key` } }),
    guide: {
      follows: [`${DOCS}/rest/issues/issues`, `${DOCS}/rest/search/search`, `${DOCS}/rest/repos/contents`, `${DOCS}/rest/git/trees`, `${DOCS}/rest/git/refs`, `${DOCS}/rest/commits/commits`, `${DOCS}/rest/pulls/pulls`, `${DOCS}/rest/pulls/reviews`, `${DOCS}/rest/pulls/comments`, `${DOCS}/rest/releases/releases`, `${DOCS}/rest/releases/assets`, `${DOCS}/rest/actions/workflows`, `${DOCS}/rest/actions/workflow-runs`, `${DOCS}/rest/actions/artifacts`, `${DOCS}/rest/repos/repos`, `${DOCS}/rest/collaborators/collaborators`, `${DOCS}/rest/issues/labels`, `${DOCS}/rest/issues/milestones`, `${DOCS}/rest/issues/assignees`, `${DOCS}/graphql/overview/about-the-graphql-api`, `${DOCS}/graphql/guides/using-the-graphql-api-for-discussions`, `${DOCS}/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects`, `${DOCS}/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app`, `${DOCS}/webhooks/webhook-events-and-payloads`],
      read: '2026-12-30',
      notPlayed: ['packages, polls and votes in a discussion, and the views of a project', 'the main branch, the visibility, the archive and the rules for merging of a repository, by a call', 'what a workflow does: a run that a call has started waits, works and has passed after five seconds', 'a merge by a call', 'the points of a question in GraphQL', 'emoji that people give, and texts as HTML', isOwn ? 'the pages of an administrator, and other sign-ins of a company in front of the server' : 'a server of a company: it is "github_enterprise_server"'],
      refusals: [
        ...(isOwn ? [
          { what: 'A question in GraphQL with a word that this version does not know', answer: '200 with "errors", and nothing else', document: 'https://docs.github.com/en/enterprise-server@3.23/graphql/overview/public-schema' },
          { what: 'A version of the API that a server does not have', answer: '400', document: 'https://docs.github.com/en/enterprise-server@3.23/rest/about-the-rest-api/api-versions' },
        ] : []),
        { what: 'A token that ended or is unknown', answer: '401 Bad credentials', document: `${DOCS}/rest/using-the-rest-api/troubleshooting-the-rest-api` },
        { what: 'A call without the header "User-Agent"', answer: '403', document: `${DOCS}/rest/using-the-rest-api/troubleshooting-the-rest-api#user-agent-required` },
        { what: 'A call outside the rights of the token', answer: '403 Resource not accessible', document: `${DOCS}/rest/using-the-rest-api/troubleshooting-the-rest-api#resource-not-accessible` },
        { what: 'A repository that this account may not see, or a file that it may not change', answer: '404 Not Found', document: `${DOCS}/rest/using-the-rest-api/troubleshooting-the-rest-api#404-not-found-for-an-existing-resource` },
        { what: 'Labels, people, a milestone, a type or a status of an account that may only read', answer: 'nothing: the answer is a success, and they are left out', document: `${DOCS}/rest/issues/issues#create-an-issue` },
        { what: 'A type, a milestone, a status or the value of a field that is not there', answer: '422 Validation Failed', document: `${DOCS}/rest/issues/issues#create-an-issue` },
        { what: 'A file that somebody has changed since, or a change that does not say which one it replaces', answer: '409, 422', document: `${DOCS}/rest/repos/contents#create-or-update-file-contents` },
        { what: 'A file in a branch that takes a change by a pull request only', answer: '409', document: `${DOCS}/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets` },
        { what: 'A branch that is there already, a commit that is not there, or a branch that somebody has moved on in the meantime', answer: '422', document: `${DOCS}/rest/git/refs#update-a-reference` },
        { what: 'A commit into a repository that nobody has written into yet', answer: '409 Git Repository is empty', document: `${DOCS}/rest/git/trees#create-a-tree` },
        { what: 'A second pull request for the same two branches, or one in which nothing differs', answer: '422 Validation Failed', document: `${DOCS}/rest/pulls/pulls#create-a-pull-request` },
        { what: 'A comment at a line that the pull request does not show', answer: '422 Validation Failed', document: `${DOCS}/rest/pulls/comments#create-a-review-comment-for-a-pull-request` },
        { what: 'A review by somebody who does not work there, or by whoever has made the pull request', answer: '422', document: `${DOCS}/rest/pulls/review-requests#request-reviewers-for-a-pull-request` },
        { what: 'The two branches of a pull request have changed the same file, or its branch has moved on', answer: '422', document: `${DOCS}/rest/pulls/pulls#update-a-pull-request-branch` },
        { what: 'A second published release for one tag, or a file with a name that the release has already', answer: '422 already_exists', document: `${DOCS}/rest/releases/releases#create-a-release` },
        { what: 'A draft of a release, for whoever may not write there', answer: '404, and it is in no list', document: `${DOCS}/rest/releases/releases#list-releases` },
        { what: 'An empty file for a release', answer: '400', document: `${DOCS}/rest/releases/assets#upload-a-release-asset` },
        { what: 'A workflow that nobody can start by hand or that is switched off, a branch that is not there, or inputs that it does not take', answer: '422', document: `${DOCS}/rest/actions/workflows#create-a-workflow-dispatch-event` },
        { what: 'A run that still works or is older than 30 days, once more', answer: '403', document: `${DOCS}/rest/actions/workflow-runs#re-run-a-workflow` },
        { what: 'A run that has come to its end, stopped', answer: '409', document: `${DOCS}/rest/actions/workflow-runs#cancel-a-workflow-run` },
        { what: 'A log or an artifact that was deleted because of its age', answer: '410', document: `${DOCS}/rest/actions/artifacts#download-an-artifact` },
        { what: 'A link to a file after a minute, or with a sign-in beside it', answer: '403 or 400 of the store', document: `${DOCS}/rest/actions/workflow-jobs#download-job-logs-for-a-workflow-run` },
        { what: 'A search with more than 256 characters, more than five AND, OR and NOT, or in a repository that this account may not see', answer: '422', document: `${DOCS}/rest/search/search#limitations-on-query-length` },
        { what: 'More than 30 searches in a minute, or 10 in code', answer: '403 with X-RateLimit-Reset', document: `${DOCS}/rest/search/search#rate-limit` },
        { what: 'A search in code or in commits without a word', answer: '422 Validation Failed', document: `${DOCS}/rest/search/search#considerations-for-code-search` },
        { what: 'A repository, a label or a milestone with a name that is taken', answer: '422 Validation Failed', document: `${DOCS}/rest/repos/repos#create-an-organization-repository` },
        { what: 'A new repository in an organisation, by somebody who does not belong to it', answer: '403', document: `${DOCS}/rest/repos/repos#create-an-organization-repository` },
        { what: 'The people of a repository, for somebody who may not write there', answer: '403', document: `${DOCS}/rest/collaborators/collaborators#list-repository-collaborators` },
        { what: 'Who works on an issue, set by an account that may only read', answer: 'nothing: the answer is a success, and nobody is added', document: `${DOCS}/rest/issues/assignees#add-assignees-to-an-issue` },
        { what: 'A comment on an issue that is locked, by somebody who may not write there', answer: '403', document: `${DOCS}/rest/issues/issues#lock-an-issue` },
        { what: 'A discussion of the category for announcements, by somebody who does not look after the repository', answer: 'the error FORBIDDEN', document: `${DOCS}/discussions/managing-discussions-for-your-community/managing-categories-for-discussions` },
        { what: 'An answer to an answer in a discussion', answer: 'the error UNPROCESSABLE', document: `${DOCS}/graphql/guides/using-the-graphql-api-for-discussions#adddiscussioncomment` },
        { what: 'An issue in a project, of a repository that the account may not see', answer: 'an entry of the kind REDACTED, without its content', document: `${DOCS}/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects` },
        { what: 'A value of a field that belongs to the issue, such as its labels, written into a project', answer: 'the error UNPROCESSABLE', document: `${DOCS}/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects#updating-projects` },
        { what: 'More than 80 changes in a minute', answer: '403 with Retry-After', document: `${DOCS}/rest/using-the-rest-api/rate-limits-for-the-rest-api#about-secondary-rate-limits` },
        { what: 'A code or a refresh token that was used before, or a wrong secret', answer: '200 with "error"', document: `${DOCS}/apps/oauth-apps/maintaining-oauth-apps/troubleshooting-oauth-app-access-token-request-errors` },
        { what: 'A statement of the app with a wrong key, or that holds longer than ten minutes', answer: '401', document: `${DOCS}/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app` },
        { what: 'The list of the repositories of a person, for the installed app', answer: '403', document: `${DOCS}/rest/repos/repos#list-repositories-for-the-authenticated-user` },
      ],
    },
    commands: {
      issue: {
        takes: `{ "title": "…", "repository"?: "acme/shop", "text"?, "person"?: "eddie", "kind"?: "Bug", "status"?, "assignees"?: [], "labels"?: [], "milestone"?, "fields"?: {}, "parent"?: "acme/shop#1" } makes an issue as a person. It begins with the repositories ${REPOSITORIES.join(', ')}`,
        run: does(({ hub }, input) => {
          onlyFields(input, 'repository', 'title', 'text', 'person', 'kind', 'status', 'assignees', 'labels', 'milestone', 'fields', 'parent')
          const [repository, parent] = [repositoryIn(input), input.parent === undefined ? undefined : numbered({ issue: input.parent }, 'issue').join('#')]
          return { issue: `${repository}#${hub.add(repository, { ...changeIn(input), title: textIn(input, 'title'), by: who(input, 'eddie'), ...(parent !== undefined && { parent }) } as Parameters<FakeGithubIssues['add']>[1])}` }
        }),
      },
      change: {
        takes: `{ "issue": "acme/shop#2", "person"?: "eddie", "title"?, "text"?, "state"?: "${STATES.join('" or "')}", "status"?: "In review", "kind"?, "assignees"?: [], "labels"?: [], "milestone"?, "fields"?: { "Points": 3, "Customer": null } } changes an issue as a person`,
        run: does(({ hub }, input) => {
          onlyFields(input, 'issue', 'person', 'title', 'text', 'state', 'status', 'kind', 'assignees', 'labels', 'milestone', 'fields')
          const state = maybeText(input, 'state')
          if (state !== undefined && !isOneOf(STATES, state)) throw new BadCommand(`state is one of ${STATES.join(', ')}`)
          hub.change(...numbered(input, 'issue'), { ...changeIn(input), ...(state !== undefined && { closed: state === 'open' ? null : state }) }, who(input, 'eddie'))
        }),
      },
      comment: {
        takes: '{ "issue": "acme/shop#2", "text": "…", "person"?: "mia" } comments on an issue or a pull request as a person',
        run: does(({ hub }, input) => (onlyFields(input, 'issue', 'text', 'person'), { comment: hub.comment(...numbered(input, 'issue'), { body: textIn(input, 'text'), by: who(input, 'mia') }) })),
      },
      delete: { takes: '{ "issue": "acme/shop#3" } deletes an issue', run: does(({ hub }, input) => (onlyFields(input, 'issue'), hub.remove(...numbered(input, 'issue')), undefined)) },
      file: {
        takes: '{ "path": "README.md", "text": "…" or null, "repository"?: "acme/shop", "branch"?, "person"?: "eddie", "times"?: 5000 } writes a file as a person, or deletes it. "times" repeats the text',
        run: does(({ hub }, input) => {
          onlyFields(input, 'repository', 'path', 'text', 'branch', 'person', 'times')
          const [branch, times] = [maybeText(input, 'branch'), Number(input.times ?? 1)]
          return { commit: hub.more.commit(repositoryIn(input), { files: { [textIn(input, 'path')]: input.text === null ? null : textIn(input, 'text').repeat(Math.min(times, 200_000)) }, by: who(input, 'eddie'), message: 'By hand', ...(branch !== undefined && { branch }) }) }
        }),
      },
      place: {
        takes: '{ "path": "docs/shown.csv", "what": "link" or "repository" or "program", "to"?: "prices.csv", "repository"?: "acme/shop" } puts a link to a file or another repository into the main branch, or makes a file one that somebody can start',
        run: does(({ hub }, input) => {
          onlyFields(input, 'repository', 'path', 'what', 'to')
          const [repository, path, what] = [repositoryIn(input), textIn(input, 'path'), textIn(input, 'what')]
          if (what === 'link') hub.more.link(repository, path, textIn(input, 'to'))
          else if (what === 'repository') hub.more.repositoryAt(repository, path)
          else if (what === 'program') hub.more.program(repository, path)
          else throw new BadCommand('what is one of link, repository, program')
        }),
      },
      branch: {
        takes: '{ "branch": "agent/prices", "repository"?: "acme/shop", "from"?: "main", "gone"?: true, "person"?: "eddie" } makes a branch as a person, or deletes it',
        run: does(({ hub }, input) => {
          onlyFields(input, 'repository', 'branch', 'from', 'gone', 'person')
          const [repository, branch, by] = [repositoryIn(input), textIn(input, 'branch'), who(input, 'eddie')]
          if (input.gone === true) return hub.more.deleteBranch(repository, branch, by), undefined
          return { commit: hub.more.makeBranch(repository, branch, textIn(input, 'from', 'main'), by) }
        }),
      },
      tag: { takes: '{ "tag": "v1.2", "repository"?: "acme/shop", "branch"?: "main" } gives the last commit of a branch a name', run: does(({ hub }, input) => (onlyFields(input, 'repository', 'tag', 'branch'), hub.more.tag(repositoryIn(input), textIn(input, 'tag'), textIn(input, 'branch', 'main')), undefined)) },
      repository: {
        takes: '{ "repository": "acme/shop", "archived"?: true, "name"?: "store", "labels"?: [], "milestones"?: [], "new"?: true, "person"?: "olivia" }: nobody can change it any more, or it gets another name, or labels and milestones. "new": this person makes it',
        run: does(({ hub }, input) => {
          onlyFields(input, 'repository', 'archived', 'name', 'labels', 'milestones', 'new', 'person')
          if (input.new === true) {
            const path = textIn(input, 'repository')
            if (!/^[\w-]+\/[\w.-]+$/.test(path) || hub.has(path)) throw new BadCommand('repository is a name such as acme/new, which no other one has')
            hub.repository(path, { olivia: 'ADMIN', [who(input, 'olivia')]: 'ADMIN' })
          }
          hub.labels(repositoryIn(input), { ...(input.labels !== undefined && { labels: listIn(input, 'labels') }), ...(input.milestones !== undefined && { milestones: listIn(input, 'milestones') }) })
          if (input.archived !== undefined) hub.more.archive(repositoryIn(input), input.archived === true)
          if (input.name !== undefined) hub.rename(repositoryIn(input), textIn(input, 'name'))
        }),
      },
      pull: {
        takes: '{ "title": "…", "from": "round", "into"?: "main", "repository"?: "acme/shop", "text"?, "person"?: "eddie", "draft"?: true, "owner"?: "mia" } asks to take a branch over. "owner": it comes from the copy of somebody else, and has the files of the branch with this name',
        run: does(({ hub }, input) => {
          onlyFields(input, 'repository', 'title', 'text', 'from', 'into', 'person', 'draft', 'owner')
          const [into, owner] = [maybeText(input, 'into'), maybeText(input, 'owner')]
          return { pull: `${repositoryIn(input)}#${hub.more.pull(repositoryIn(input), { title: textIn(input, 'title'), body: maybeText(input, 'text') ?? '', from: textIn(input, 'from'), by: who(input, 'eddie'), isDraft: input.draft === true, ...(into !== undefined && { into }), ...(owner !== undefined && { owner }) })}` }
        }),
      },
      merge: { takes: '{ "pull": "acme/shop#5", "person"?: "adam" } takes a pull request over', run: does(({ hub }, input) => (onlyFields(input, 'pull', 'person'), hub.more.merge(...numbered(input, 'pull'), who(input, 'adam')), undefined)) },
      close: { takes: '{ "pull": "acme/shop#5", "person"?: "eddie" } closes a pull request without taking it over', run: does(({ hub }, input) => (onlyFields(input, 'pull', 'person'), hub.more.close(...numbered(input, 'pull'), who(input, 'eddie')), undefined)) },
      review: {
        takes: '{ "pull": "acme/shop#5", "verdict": "APPROVED", "text"?, "person"?: "adam" } says what somebody thinks of a pull request: APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED or PENDING',
        run: does(({ hub }, input) => {
          onlyFields(input, 'pull', 'verdict', 'text', 'person')
          const verdict = textIn(input, 'verdict')
          if (!isOneOf<GithubVerdict>(['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'DISMISSED', 'PENDING'], verdict)) throw new BadCommand('verdict is one of APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED, PENDING')
          hub.more.review(...numbered(input, 'pull'), { by: who(input, 'adam'), verdict, body: maybeText(input, 'text') ?? '' })
        }),
      },
      remark: {
        takes: '{ "pull": "acme/shop#5", "path": "src/checkout.ts", "line": 1, "text": "…", "answers"?: "5000003", "person"?: "adam", "settled"?: true } writes something to a line of a pull request. "settled": and says that this talk is over',
        run: does(({ hub }, input) => {
          onlyFields(input, 'pull', 'path', 'line', 'text', 'answers', 'person', 'settled')
          const answers = maybeText(input, 'answers')
          const remark = hub.more.remark(...numbered(input, 'pull'), { by: who(input, 'adam'), path: textIn(input, 'path'), line: Number(input.line ?? 1), body: textIn(input, 'text'), ...(answers !== undefined && { answers: Number(answers) }) })
          if (input.settled === true) hub.more.settle(...numbered(input, 'pull'), answers === undefined ? remark : Number(answers))
          return { remark: String(remark) }
        }),
      },
      check: {
        takes: '{ "pull": "acme/shop#5", "name": "tests", "result": "success" or null } says how a check of the last commit went. null: it runs',
        run: does(({ hub }, input) => (onlyFields(input, 'pull', 'name', 'result'), hub.more.check(...numbered(input, 'pull'), { name: textIn(input, 'name'), conclusion: input.result === null ? null : textIn(input, 'result') }), undefined)),
      },
      guard: {
        takes: '{ "repository": "acme/shop", "branch"?: "main", "on"?: false }: the branch takes a change by a pull request only',
        run: (input) => (onlyFields(input, 'repository', 'branch', 'on'), here().hub.more.guard(repositoryIn(input), textIn(input, 'branch', 'main'), input.on !== false), undefined),
      },
      release: {
        takes: '{ "tag": "v1.1.0", "title"?, "text"?, "repository"?: "acme/tools", "draft"?: true, "preview"?: true, "files"?: { "tools.txt": "…" }, "person"?: "olivia" } makes a release as a person. A file with null in place of its text is an upload that has broken off. Or { "publish": "…" } publishes a draft by its number',
        run: does(({ hub }, input) => {
          onlyFields(input, 'repository', 'tag', 'title', 'text', 'draft', 'preview', 'files', 'person', 'publish')
          const [repository, by, number] = [repositoryIn({ repository: 'acme/tools', ...input }), who(input, 'olivia'), maybeText(input, 'publish')]
          if (number !== undefined) {
            if (!hub.more.releases(repository).some(({ release, isDraft }) => isDraft && release === number)) throw new BadCommand('publish is the number of a draft')
            hub.more.publish(repository, Number(number), by)
            return { release: number }
          }
          const [title, text] = [maybeText(input, 'title'), maybeText(input, 'text')]
          const files = Object.entries(isRecord(input.files) ? input.files : {}).map(([name, value]) => ({ name, bytes: value === null ? null : Buffer.from(String(value)), type: 'text/plain' }))
          return { release: String(hub.more.release(repository, { tag: textIn(input, 'tag'), by, isDraft: input.draft === true, isPreview: input.preview === true, files, ...(title !== undefined && { title }), ...(text !== undefined && { text }) })) }
        }),
      },
      workflow_run: {
        takes: `{ "repository"?: "acme/tools", "workflow"?: "ci.yml", "result"?: "failure" or null while it runs, "branch"?, "title"?, "person"?: "mia", "job"?: "tests", "step"?, "log"?: "…" or null, "times"?: 5000, "artifacts"?: { "report": "…" } } lets a workflow run after a push. With "run": what becomes of one that is there. "times" repeats the log`,
        run: does(({ hub }, input) => {
          onlyFields(input, 'repository', 'workflow', 'result', 'branch', 'title', 'person', 'job', 'step', 'log', 'times', 'artifacts', 'run')
          const [repository, workflow, branch, title, step, run] = [repositoryIn({ repository: 'acme/tools', ...input }), maybeText(input, 'workflow') ?? 'ci.yml', maybeText(input, 'branch'), maybeText(input, 'title'), maybeText(input, 'step'), maybeText(input, 'run')]
          const result = input.result === undefined ? 'success' : input.result
          if (result !== null && !isOneOf(RESULTS, result)) throw new BadCommand(`result is one of ${RESULTS.join(', ')}, or null`)
          if (run !== undefined ? !hub.more.runs(repository).some((one) => one.run === run) : !(`.github/workflows/${workflow}` in hub.more.files(repository, branch))) throw new BadCommand(run !== undefined ? 'run is the number of one that is there' : `${repository} has no workflow ${workflow} there`)
          const log = input.log === null ? null : input.log === undefined ? undefined : Buffer.from(textIn(input, 'log').repeat(Math.min(Number(input.times ?? 1), 5_000_000)))
          const jobs = input.job === undefined && log === undefined && step === undefined ? undefined : [{ name: textIn(input, 'job', 'tests'), ...(step !== undefined && { step }), ...(log !== undefined && { log }) }]
          const artifacts = Object.entries(isRecord(input.artifacts) ? input.artifacts : {}).map(([name, value]) => ({ name, zip: zipOf({ [`${name}.txt`]: String(value) }) }))
          return { run: String(hub.more.run(repository, { workflow, result, by: who(input, 'mia'), artifacts, ...(run !== undefined && { run: Number(run) }), ...(branch !== undefined && { branch }), ...(title !== undefined && { title }), ...(jobs && { jobs }) })) }
        }),
      },
      workflow: {
        takes: '{ "workflow": "ci.yml", "on": false, "repository"?: "acme/tools" } switches a workflow off or on',
        run: does(({ hub }, input) => (onlyFields(input, 'repository', 'workflow', 'on'), hub.more.switchWorkflow(repositoryIn({ repository: 'acme/tools', ...input }), textIn(input, 'workflow'), input.on !== false))),
      },
      lock: { takes: '{ "issue": "acme/shop#2", "on"?: false }: only those who may write in the repository comment on this issue, or everybody again', run: does(({ hub }, input) => (onlyFields(input, 'issue', 'on'), hub.more.lock(...numbered(input, 'issue'), input.on !== false))) },
      discussion: {
        takes: '{ "title": "…", "text"?, "category"?: "General", "repository"?: "acme/tools", "person"?: "eddie" } begins a discussion as a person. With "discussion": "acme/tools#2" in place of the title: { "closed"?: "RESOLVED" or "OUTDATED" or "DUPLICATE" or null, "locked"?: true, "answer"?: "DC_…" or null }. With "on": the repository has discussions, or none',
        run: does(({ hub }, input) => {
          onlyFields(input, 'repository', 'title', 'text', 'category', 'person', 'discussion', 'closed', 'locked', 'answer', 'on')
          if (input.on !== undefined) return hub.more.switchTalks(repositoryIn(input, 'acme/tools'), input.on === true), undefined
          if (input.discussion !== undefined) {
            const { closed, locked, answer } = input
            if (closed !== undefined && closed !== null && !isOneOf<TalkReason>(['RESOLVED', 'OUTDATED', 'DUPLICATE'], closed)) throw new BadCommand('closed is one of RESOLVED, OUTDATED, DUPLICATE, or null')
            hub.more.changeTalk(...talkIn(input), { ...(closed !== undefined && { closed: closed as TalkReason | null }), ...(locked !== undefined && { isLocked: locked === true }), ...(answer !== undefined && { answer: answer === null ? null : Number(String(answer).replace(/^DC_/, '')) }) })
            return undefined
          }
          const [repository, text, category] = [repositoryIn(input, 'acme/tools'), maybeText(input, 'text'), textIn(input, 'category', 'General')]
          return { discussion: `${repository}#${hub.more.discuss(repository, { title: textIn(input, 'title'), category, by: who(input, 'eddie'), ...(text !== undefined && { body: text }) })}` }
        }),
      },
      discussion_comment: {
        takes: '{ "discussion": "acme/tools#2", "text": "…", "answers"?: "DC_…", "person"?: "mia" } writes in a discussion as a person. "answers": below this comment',
        run: does(({ hub }, input) => {
          onlyFields(input, 'discussion', 'text', 'answers', 'person')
          const answers = maybeText(input, 'answers')
          return { comment: `DC_${hub.more.say(...talkIn(input), { body: textIn(input, 'text'), by: who(input, 'mia'), ...(answers !== undefined && { answers: Number(answers.replace(/^DC_/, '')) }) })}` }
        }),
      },
      project: {
        takes: '{ "title": "…", "owner"?: "acme", "fields"?: [{ "name": "Status", "type": "SINGLE_SELECT", "options": ["Todo"] }], "public"?: true, "person"?: "olivia" } makes a project, which this person and the app can change. With "project": "acme/1" in place of the title: { "closed"?: true, "person"?: "mia", "role"?: "READ" or "WRITE" or null }',
        run: does(({ hub }, input) => {
          onlyFields(input, 'title', 'owner', 'fields', 'public', 'person', 'project', 'closed', 'role')
          if (input.project !== undefined) {
            const { role } = input
            if (role !== undefined && role !== null && !isOneOf(['READ', 'WRITE'] as const, role)) throw new BadCommand('role is one of READ, WRITE, or null')
            hub.more.changeProject(...projectIn(input), { ...(input.closed !== undefined && { isClosed: input.closed === true }), ...(role !== undefined && { people: { [who(input, 'mia')]: role as 'READ' | 'WRITE' | null } }) })
            return undefined
          }
          const owner = textIn(input, 'owner', 'acme')
          return { project: `${owner}/${hub.more.project(owner, { title: textIn(input, 'title'), isPublic: input.public === true, people: { [who(input, 'olivia')]: 'WRITE', [DEV_GITHUB.login]: 'WRITE' }, fields: (Array.isArray(input.fields) ? input.fields : []) as ProjectField[] })}` }
        }),
      },
      project_entry: {
        takes: '{ "project"?: "acme/1", "issue": "acme/shop#2" or "note": "…", "values"?: { "Status": "Done", "Effort": null }, "archived"?: true, "gone"?: true } puts an issue, a pull request or a note into a project as a person, changes its fields there, or takes it out',
        run: does(({ hub }, input) => {
          onlyFields(input, 'project', 'issue', 'note', 'values', 'archived', 'gone')
          const project = projectIn(input)
          const what = input.note === undefined ? numbered(input, 'issue').join('#') : { title: textIn(input, 'note'), body: '' }
          const entry = hub.more.entry(...project, { what, ...(isRecord(input.values) && { values: input.values as Record<string, string | number | null> }), ...(input.archived !== undefined && { isArchived: input.archived === true }) })
          if (input.gone === true) hub.more.takeOut(...project, entry)
          return { entry }
        }),
      },
      role: {
        takes: `{ "person": "mia", "role": "${ROLES.join('" or "')}" or null, "repository"?: "acme/shop" } gives a person a role in a repository, or takes it away`,
        run(input) {
          onlyFields(input, 'person', 'repository', 'role')
          if (input.role !== null && !isOneOf(ROLES, input.role)) throw new BadCommand(`role is one of ${ROLES.join(', ')}, or null`)
          here().hub.role(repositoryIn(input), who(input, 'mia'), input.role)
        },
      },
      rights: {
        takes: '{ "issues"?: "read", "contents"?: "none", "pulls"?, "checks"?, "actions"?, "administration"?, "discussions"?, "projects"? }: what the tokens of the app may do from now on. What is not named may be done',
        run(input) {
          onlyFields(input, 'issues', 'contents', 'pulls', 'checks', 'actions', 'administration', 'discussions', 'projects')
          for (const value of Object.values(input)) if (value !== 'read' && value !== 'write' && value !== 'none') throw new BadCommand('a right is one of read, write, none')
          may = { ...WHOLE, ...input }
        },
      },
      app_key: {
        takes: 'nothing: an administrator makes a private key of the app, and the answer has it',
        run() {
          const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
          appKeys.push(createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })))
          // GitHub gives it in the older form (PKCS#1)
          return { client_id: DEV_GITHUB.clientId, installation: DEV_GITHUB.installation, private_key: privateKey.export({ type: 'pkcs1', format: 'pem' }) }
        },
      },
      webhook: {
        takes: '{ "request_url": "http://127.0.0.1:…", "secret": "…", "repository"?: "acme/shop" }: an administrator enters a webhook. An empty address: there is none any more',
        run(input) {
          onlyFields(input, 'request_url', 'secret', 'repository')
          const { hub, hooks } = here()
          const repository = repositoryIn(input)
          hub.unhook(repository)
          hooks.splice(0, hooks.length, ...hooks.filter((one) => one.repository !== repository))
          if (input.request_url === '') return
          const [url, secret] = [appAddress(input.request_url, 'request_url'), textIn(input, 'secret')]
          hub.hook(repository, { url, secret })
          hooks.push({ repository, url, secret })
        },
      },
      ...(isOwn && {
        version: {
          takes: `{ "version": "${VERSIONS.join('" or "')}" } makes it a server of this version, and it begins anew. Without the command it is the first one`,
          run(input: Input) {
            onlyFields(input, 'version')
            const wanted = String(input.version)
            if (!isOneOf(VERSIONS, wanted)) throw new BadCommand(`version is one of ${VERSIONS.join(', ')}`)
            version = wanted
            company = null
          },
        },
      }),
      ...signIn.commands,
    },
    account: (person: Person) => signIn.account(person),
    reset() {
      company = null
      if (isOwn) version = VERSIONS[0]
      searches.clear()
      may = { ...WHOLE }
      appKeys.length = 0
      installed.clear()
      signIn.reset()
    },
  }
}

/** The fine-grained personal access token of a person. */
export const githubToken = (person: string, isOwn = false): string => deskToken((isOwn ? OWN : CLOUD).name, person)
