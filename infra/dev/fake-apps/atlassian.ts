/**
 * A made-up Jira for agents (CNX-7, #2015): the one of the cloud, with the sign-in of Atlassian, and one in a data center of the company.
 *
 * The Jira itself is the one of Studio's tests (`apps/platform-api/test/fakes/fake-jira.ts`): its search language, its workflow, its fields by
 * project and type, its documents. Here are its people, its projects, the sign-in, the limits, and the events that it sends.
 *
 * Its search is behind by a minute, as in the cloud, and a comment in a service project goes to the customer as a mail unless it is an internal
 * note. Sources: `guide` at the end of this file.
 */
import { createHmac } from 'node:crypto'
import { createFakeJira, type FakeJira, type JiraPerson, type JiraText, jiraText, type JiraWay } from '../../../apps/platform-api/test/fakes/fake-jira.ts'
import type { SourceAnswer } from '../../../apps/platform-api/test/fakes/source-server.ts'
import { type Answer, type AppCall, appAddress, type AppService, type Around, BadCommand, bearerOf, isRecord, jsonOf, type Input, listIn, mediaType, onlyFields, PEOPLE, type Person, personOf, textIn } from './core.ts'
import { deskToken, DeskSignIn, maybeText } from './desk.ts'
import { Planning } from './jira-more.ts'
import { html } from './oauth.ts'

export const SIGN_IN = 'auth.atlassian.com'
export const GATEWAY = 'api.atlassian.com'
export const SITE = 'acme.atlassian.net'
const OWN_HOST = 'jira.acme.test'
/** Below a path, as companies often have it. */
const OWN_ADDRESS = `https://${OWN_HOST}/jira`

/** Boards and sprints have scopes of their own: https://developer.atlassian.com/cloud/jira/software/scopes-for-oauth-2-3LO-and-forge-apps/ */
const SCOPES = [
  'read:jira-work', 'write:jira-work', 'read:jira-user', 'manage:jira-project', 'manage:jira-configuration', 'offline_access',
  'read:board-scope:jira-software', 'write:board-scope:jira-software', 'read:board-scope.admin:jira-software', 'read:sprint:jira-software', 'write:sprint:jira-software', 'delete:sprint:jira-software', 'read:project:jira', 'read:issue-details:jira', 'read:jql:jira',
] as const
const PROGRAM = { clientId: 'made-up-atlassian-app', clientSecret: 'made-up-atlassian-secret' } as const
/** `cloud`: the number of the site, which every address of the cloud has. */
export const DEV_JIRA = { site: 'acme', cloud: createFakeJira({ address: `https://${SITE}` }).cloudId, host: `${OWN_HOST}/jira`, ...PROGRAM } as const

/** The fields that this company has made. */
export const JIRA_FIELDS = { severity: 'customfield_10050', customer: 'customfield_10051', machine: 'customfield_10052', points: 'customfield_10053', notes: 'customfield_10054', reviewer: 'customfield_10055', regions: 'customfield_10056', urgency: 'customfield_10057' } as const

/** "Recent updates might not be immediately visible in the returned search results." How long that is, no page says. */
export const INDEX_MS = 60_000
/** "can happen between 5 and 15 minutes after the previous one", five times */
const AGAIN_MS = [10, 10, 10, 10, 10].map((minutes) => minutes * 60_000)
/** The example of the page on rate limits: so many at once, and then so many a second. The real numbers differ from plan to plan. */
export const AT_ONCE = 100
export const A_SECOND = 10
const TYPES_OF = 'com.atlassian.jira.plugin.system.customfieldtypes'
const DAY = 86_400_000

export const jiraSignature = (secret: string, body: string): string => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`

/** A text as somebody reads it: a line between two paragraphs. */
function asRead(text: JiraText | null, isCloud: boolean): string | null {
  if (text === null) return null
  if (!isCloud) return text.wiki ?? asRead(text, true)
  const words = (node: unknown): string => (!isRecord(node) ? '' : node.type === 'hardBreak' ? '\n' : node.type === 'mention' ? String((node.attrs as Record<string, unknown>).text ?? '') : (typeof node.text === 'string' ? node.text : '') + (Array.isArray(node.content) ? node.content.map(words).join('') : ''))
  return isRecord(text.adf) && Array.isArray(text.adf.content) ? text.adf.content.map(words).join('\n\n') : ''
}

/** One Jira with what a company has in it. */
class Company {
  readonly jira: FakeJira
  planning!: Planning
  private readonly people: Map<string, JiraPerson>
  constructor(private readonly around: Around, readonly isCloud: boolean) {
    const now = () => around.now().getTime()
    const jira = createFakeJira({ product: isCloud ? 'cloud' : 'datacenter', address: isCloud ? `https://${SITE}` : OWN_ADDRESS, now, wholeScreens: true, ...(isCloud && { searchBehindMs: INDEX_MS }), beside: (inside) => (this.planning = new Planning(inside)) })
    this.jira = jira
    this.people = new Map(PEOPLE.filter(({ outside }) => !outside).map(({ key, name, email }) => [key, jira.person(name, email, { username: key, editor: key !== 'victor', admin: key === 'olivia', timeZone: key === 'mia' ? 'Europe/Berlin' : 'Etc/UTC' })]))
    const customer = jira.person('Kim Kunde', 'kim@kunde.test', { username: 'kim', editor: true })
    this.people.set('kim', customer)
    const { severity, customer: company, machine, points, notes, reviewer, regions, urgency } = JIRA_FIELDS
    for (const [id, name, type, kind, items] of [
      [severity, 'Severity', 'option', 'select'], [company, 'Customer', 'string', 'textfield'], [machine, 'Machine', 'option-with-child', 'cascadingselect'], [points, 'Story points', 'number', 'float'],
      [notes, 'Release notes', 'string', 'textarea'], [reviewer, 'Reviewer', 'user', 'userpicker'], [regions, 'Regions', 'array', 'multiselect', 'option'], [urgency, 'Urgency', 'option', 'select'],
    ] as const) jira.field({ id, name, type, custom: `${TYPES_OF}:${kind}`, ...(items && { items }) })
    for (const name of ['Incident', 'Service request']) jira.type(name)
    jira.status('Waiting for customer', 'indeterminate')

    const at = (days: number) => now() - days * DAY
    const [olivia, eddie, mia, adam] = ['olivia', 'eddie', 'mia', 'adam'].map((key) => this.people.get(key)!) as [JiraPerson, JiraPerson, JiraPerson, JiraPerson]
    const pay = jira.project('PAY', 'Payments')
    jira.createScreen('PAY', [
      { id: 'components', options: ['Checkout', 'Invoices'] },
      { id: severity, types: ['Bug'], options: ['Low', 'High', 'Critical'] }, { id: company }, { id: machine, options: [{ name: 'Printer', below: ['Laser', 'Ink'] }, { name: 'Scanner', below: [] }] },
      { id: points, types: ['Story', 'Epic'] }, { id: notes }, { id: reviewer }, { id: regions, options: ['Nord', 'Süd', 'West'] },
    ])
    pay.addTicket({ title: 'Payments for shops', type: 'Epic', status: 'In Progress', by: olivia, at: at(90) })
    pay.addTicket({
      title: 'A payment over 1,000 € fails', type: 'Bug', by: eddie, assignee: mia, parent: 'PAY-1', labels: ['shop', 'urgent'], components: ['Checkout'], priority: 'High', due: new Date(at(-7)).toISOString().slice(0, 10), at: at(20),
      text: jiraText('The customer sees "Error 500" and tries again.', 'It began on Monday.'),
      fields: { [severity]: { value: 'High' }, [company]: 'Kunde GmbH', [machine]: { value: 'Printer', child: { value: 'Laser' } }, [regions]: [{ value: 'Nord' }, { value: 'West' }] },
    })
    pay.addTicket({ title: 'Pay with an invoice', type: 'Story', by: olivia, parent: 'PAY-1', at: at(15), fields: { [points]: 5 } })
    pay.addTicket({ title: 'Clean up the old checkout', type: 'Task', status: 'Done', by: mia, assignee: mia, at: at(60) })
    jira.link('PAY-2', 'Blocks', 'PAY-3')
    jira.comment('PAY-2', { text: 'I can see it too.', by: mia, at: at(19) })
    jira.attach('PAY-2', { name: 'error.log', type: 'text/plain', bytes: Buffer.from('500 at 09:12\n'), by: eddie, at: at(19) })

    const help = jira.project('HELP', 'Help desk', { serviceDesk: true, types: ['Incident', 'Service request'] })
    // nobody can make an incident without it
    jira.createScreen('HELP', [{ id: urgency, types: ['Incident'], required: true, options: ['Today', 'This week'] }])
    help.addTicket({ title: 'The printer is on fire', type: 'Incident', by: customer, assignee: mia, at: at(2), text: jiraText('Please help.'), fields: { [urgency]: { value: 'Today' } } })
    jira.comment('HELP-1', { text: 'She has called twice.', by: eddie, internal: true, at: at(1) })
    help.addTicket({ title: 'A new keyboard', type: 'Service request', by: customer, at: at(1) })

    // two people on one board, and one over everything
    const { planning } = this
    const board = planning.board('Payments board', 'scrum', ['PAY'])
    planning.board('Everything', 'scrum', ['PAY', 'HELP', 'STAFF'])
    planning.board('Help desk board', 'kanban', ['HELP'])
    const before = planning.sprint(board, 'Sprint 13', { state: 'closed', goal: 'The old checkout is gone', startsAt: at(28), endsAt: at(14), closedAt: at(14) })
    const running = planning.sprint(board, 'Sprint 14', { state: 'active', goal: 'Shops can pay', startsAt: at(10), endsAt: at(-4) })
    planning.sprint(board, 'Sprint 15')
    planning.version('PAY', '0.9', { isReleased: true, isArchived: true, releasedOn: new Date(at(200)).toISOString().slice(0, 10) })
    planning.version('PAY', '1.0', { about: 'Cards', isReleased: true, releasedOn: new Date(at(60)).toISOString().slice(0, 10) })
    planning.version('PAY', '1.1', { about: 'Invoices', releasedOn: new Date(at(-14)).toISOString().slice(0, 10) })
    for (const [key, sprint, version] of [['PAY-4', before, '1.0'], ['PAY-2', running, '1.1'], ['PAY-3', null, '1.1']] as const) {
      const ticket = [...planning.inside.tickets.values()].find((one) => one.key === key)!
      Object.assign(ticket, { sprints: sprint === null ? [] : [sprint], fixVersions: [version] })
    }
    // the search has known all of this for a long time
    for (const ticket of planning.inside.tickets.values()) ticket.before = []

    // whoever is not in it does not even hear that it is there
    const staff = jira.project('STAFF', 'Staff', { readers: [olivia, adam], types: ['Task'] })
    staff.addTicket({ title: 'Salaries', type: 'Task', by: olivia, at: at(30) })
    jira.messages()
  }

  who(value: unknown): JiraPerson {
    const known = typeof value === 'string' ? this.people.get(value.toLowerCase()) : undefined
    const person = known ?? this.people.get(personOf(value).key)
    if (!person) throw new BadCommand(`${String(value)} has no account here: ${[...this.people.keys()].join(', ')} have one`)
    return person
  }

  answer(call: AppCall, person: Person | null, scopes: readonly string[] | null): Answer {
    const token = bearerOf(call.headers.authorization)
    if (token) {
      if (person) this.jira.token(token, { account: this.who(person.key), ...(scopes && { scopes: [...scopes] }) })
      else this.jira.revoke(token)
    }
    const url = new URL(`https://${call.host}${call.path}`)
    url.search = call.query.toString()
    const request = { method: call.method, host: call.host, url, headers: call.headers, body: call.body }
    // a smaller page than was asked for, which the documents allow
    if (call.pageSize !== null) {
      const least = (asked: unknown) => Math.min(call.pageSize!, Number(asked ?? Infinity))
      const sent = call.method === 'POST' && /\/search(?:\/jql)?$/.test(call.path) ? jsonOf(call.body) : undefined
      if (isRecord(sent)) request.body = Buffer.from(JSON.stringify({ ...sent, maxResults: least(sent.maxResults) }))
      else if (call.method === 'GET') url.searchParams.set('maxResults', String(least(url.searchParams.get('maxResults') ?? undefined)))
    }
    const answer = this.jira.handle(request) as SourceAnswer
    this.tell()
    return answer
  }

  /** Sends what waits to the addresses that somebody has entered in Jira. */
  tell(): void {
    for (const { url, headers, body } of this.jira.messages()) {
      const { webhookEvent } = JSON.parse(body) as { webhookEvent: string }
      const secret = this.jira.webhooks.find((one) => one.url === url)?.secret ?? null
      void this.around.send({
        service: this.isCloud ? 'jira' : 'jira_data_center', kind: `event/${webhookEvent}`, url, body, timeoutMs: 20_000, again: this.isCloud ? AGAIN_MS : [],
        // Jira signs no time, so `old` changes nothing here
        headers: (signed, attempt) => ({ ...headers, ...(secret !== null && { 'x-hub-signature': jiraSignature(signed === 'wrong' ? 'another secret' : secret, body) }), ...(this.isCloud && { 'x-atlassian-webhook-flow': 'Primary', ...(attempt > 1 && { 'x-atlassian-webhook-retry': String(attempt - 1) }) }) }),
        // "408, 409, 425, 429, 5xx" are tried again
        stops: ({ status }) => status !== 0 && ![408, 409, 425, 429].includes(status) && status < 500,
      }).catch(() => {})
    }
  }

  state(): Record<string, unknown> {
    const { jira } = this
    return {
      cloud_id: this.isCloud ? jira.cloudId : null,
      issues: ['PAY', 'HELP', 'STAFF'].flatMap((project) => jira.keys(project).map((key) => {
        const { text: _text, comments: _comments, ...shown } = jira.see(key)
        const files = jira.filesOf(key).map(({ id, name, type, by, bytes }) => ({ id, name, type, by, text: Buffer.from(bytes).toString() }))
        return { key, project, ...shown, parent: jira.parentOf(key), text: asRead(jira.textOf(key), this.isCloud), fields: jira.shownFieldsOf(key), files, comments: jira.commentsOf(key).map(({ id, by, text, isInternal, onlyFor }) => ({ id, by, text: asRead(text, this.isCloud), is_internal: isInternal, only_for: onlyFor })) }
      })),
      // what a customer has got as a mail
      mails: jira.keys('HELP').flatMap((key) => jira.commentsOf(key).filter(({ isInternal, by }) => !isInternal && by !== 'Kim Kunde').map(({ text }) => ({ issue: key, to: 'kim@kunde.test', text: asRead(text, this.isCloud) }))),
      changes: jira.writes.map((one, index) => ({ id: index + 1, ...one })), ...this.planning.state(),
      webhooks: jira.webhooks.map(({ id, url, project, events }) => ({ id, url, project, events })),
    }
  }
}

/** The sign-in that all products of the cloud have. */
export async function atSignIn(signIn: DeskSignIn, call: AppCall): Promise<Answer> {
  if (call.path === '/authorize' && call.method === 'GET') return call.query.get('audience') === GATEWAY && call.query.get('prompt') === 'consent' ? signIn.authorize(call) : html(400, 'Not complete', '<h1>Not complete</h1><p>audience is api.atlassian.com, and prompt is consent.</p>')
  if (call.path !== '/oauth/token' || call.method !== 'POST') return { status: 404, body: { message: 'Not found' } }
  const answer = await signIn.token(call)
  // "403 Forbidden with {"error": "invalid_grant", "error_description": "Unknown or invalid refresh token."}"
  return isRecord(answer.body) && answer.body.error === 'invalid_grant' ? { ...answer, status: 403, body: { error: 'invalid_grant', error_description: 'Unknown or invalid refresh token.' } } : answer
}

const isWays = (value: unknown): value is JiraWay[] => Array.isArray(value) && value.every((one) => isRecord(one) && typeof one.to === 'string')

function service(around: Around, isCloud: boolean): AppService {
  const name = isCloud ? 'jira' : 'jira_data_center'
  const { limits } = around
  const signIn = new DeskSignIn(around.now, { system: name, title: 'Atlassian', ...PROGRAM, scopes: isCloud ? SCOPES : [], between: ' ', lasts: 3600, replacesRefresh: true, itself: 'mia' })
  // most tests never ask it
  let company: Company | null = null
  const here = () => (company ??= new Company(around, isCloud))
  const known = (key: unknown): string => {
    const { jira } = here()
    if (typeof key !== 'string' || !['PAY', 'HELP', 'STAFF'].some((project) => jira.keys(project).includes(key))) throw new BadCommand(`there is no issue ${JSON.stringify(String(key).slice(0, 40))}`)
    return key
  }
  const textFrom = (input: Input, field: string): JiraText | undefined => {
    const text = maybeText(input, field)
    return text === undefined ? undefined : { ...jiraText(...text.split('\n\n')), ...(!isCloud && { wiki: text }) }
  }
  /** What a command does, and then its events. */
  const does = (run: (company: Company, input: Input) => unknown) => (input: Input) => {
    const done = run(here(), input)
    here().tell()
    return done
  }
  const cloudOnly = isCloud ? [
    { what: 'A call outside the scopes of the token', answer: '401 "Unauthorized; scope does not match"', document: 'https://developer.atlassian.com/cloud/jira/platform/scopes-for-oauth-2-3LO-and-forge-apps/' },
    { what: 'A refresh token that was used before, or is unknown', answer: '403 invalid_grant', document: 'https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/' },
    { what: 'A sign-in without "audience" or "prompt"', answer: 'a page that says so', document: 'https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/' },
    { what: 'A search without a condition', answer: '400 Unbounded JQL queries are not allowed here', document: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/#api-rest-api-3-search-jql-post' },
    { what: 'A document that is not in the format of Atlassian', answer: '400 that says where', document: 'https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/' },
    { what: 'More than 100 calls at once', answer: '429 with Retry-After', document: 'https://developer.atlassian.com/cloud/jira/platform/rate-limiting/' },
  ] : [
    { what: 'A sign-in with a name and a password', answer: '401', document: 'https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html' },
  ]

  return {
    name,
    label: isCloud ? 'Jira (cloud)' : 'Jira Data Center',
    hosts: isCloud ? [GATEWAY, SIGN_IN, SITE] : [OWN_HOST],
    async handle(call) {
      if (isCloud && call.host === SIGN_IN) return atSignIn(signIn, call)
      const token = bearerOf(call.headers.authorization)
      const wait = token && isCloud ? limits.take(`${name}/${token}/${call.method}`, AT_ONCE, A_SECOND) : null
      if (wait !== null) return { status: 429, headers: { 'retry-after': String(wait), 'ratelimit-reason': 'jira-burst-based' }, body: { errorMessages: ['Rate limit exceeded.'], errors: {} } }
      const who = signIn.who(call)
      // here nobody signs in, and everybody can see the number of the site
      return typeof who === 'string' ? here().answer(call, null, null) : here().answer(call, who.person, isCloud ? who.scopes : null)
    },
    failure(kind, call, retryAfter) {
      if (isCloud && call.host === SIGN_IN) return { status: kind === 'limit_429' ? 429 : 500, headers: kind === 'limit_429' ? { 'retry-after': String(retryAfter) } : {}, body: { error: 'server_error', error_description: 'Ordered' } }
      if (kind === 'token_ended') {
        signIn.end(call)
        return here().answer({ ...call, headers: { ...call.headers, authorization: 'Bearer ended' } }, null, null)
      }
      const { status, headers, body } = here().jira.failure(kind === 'limit_429' ? 429 : 500, { method: call.method, host: call.host, url: new URL(`https://${call.host}${call.path}`), headers: call.headers, body: call.body })
      return { status, headers: { ...headers, ...(kind === 'limit_429' && { 'retry-after': String(retryAfter) }) }, body }
    },
    state: () => ({ ...here().state(), sign_ins: isCloud ? signIn.state() : [] }),
    signIns: () => (isCloud ? { site: DEV_JIRA.site, cloud: DEV_JIRA.cloud, ...signIn.signIns() } : { host: DEV_JIRA.host, personal_tokens: signIn.signIns().personal_tokens }),
    guide: {
      follows: isCloud
        ? ['https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/', 'https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/', 'https://developer.atlassian.com/cloud/jira/platform/webhooks/', 'https://developer.atlassian.com/cloud/jira/platform/rate-limiting/', 'https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/', 'https://support.atlassian.com/user-management/docs/create-oauth-2-0-credential-for-service-accounts/', 'https://support.atlassian.com/jira-software-cloud/docs/use-advanced-search-with-jira-query-language-jql/']
        : ['https://docs.atlassian.com/software/jira/docs/api/REST/latest/', 'https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html', 'https://developer.atlassian.com/server/jira/platform/webhooks/', 'https://jira.atlassian.com/secure/WikiRendererHelpAction.jspa?section=all'],
      read: '2026-12-28',
      notPlayed: ['quick filters, swimlanes and reports of a board, its settings, and epics as such', 'a custom estimate with a work log', 'parts of a project (components), roles, schemes, and deleting a project', 'requests of a customer in their portal, queues and times of a service project', 'the points that a call costs in an hour', ...(isCloud ? ['the other scopes, one for each kind of thing', 'a list of the sites of an app (accessible-resources)'] : ['a sign-in with OAuth 2.0 of the data center'])],
      refusals: [
        { what: 'A token that ended or is unknown', answer: '401', document: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/#status-codes' },
        ...cloudOnly,
        { what: 'A field that is not on the screen of this type in this project, or one that is required and missing', answer: '400 with the field in "errors"', document: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-post' },
        { what: 'A way that the workflow does not have from here', answer: '400', document: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-transitions-post' },
        { what: 'More than 20 changes of one issue in two seconds', answer: '429 with Retry-After', document: 'https://developer.atlassian.com/cloud/jira/platform/rate-limiting/' },
        { what: 'A file without "X-Atlassian-Token: no-check"', answer: '403', document: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-attachments/#api-rest-api-3-issue-issueidorkey-attachments-post' },
        { what: 'An issue that this account may not see', answer: '404, as if it were not there', document: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-get' },
        { what: 'Sprints of a board that has none', answer: '400', document: 'https://developer.atlassian.com/cloud/jira/software/rest/api-group-board/#api-rest-agile-1-0-board-boardid-sprint-get' },
        { what: 'A sprint that starts without both days, or ends before it began', answer: '400', document: 'https://developer.atlassian.com/cloud/jira/software/rest/api-group-sprint/#api-rest-agile-1-0-sprint-sprintid-post' },
        { what: 'More than 50 issues for a sprint at once, or one for a sprint that is over', answer: '400, and none has moved', document: 'https://developer.atlassian.com/cloud/jira/software/rest/api-group-sprint/#api-rest-agile-1-0-sprint-sprintid-issue-post' },
        ...(isCloud ? [{ what: 'The issues of a board or a sprint at /rest/agile/1.0, which ends on 30 January 2027', answer: '410. They stand at /rest/software/1.0', document: 'https://developer.atlassian.com/cloud/jira/software/rest/api-group-other-operations/' }] : []),
        { what: 'More than 50 new issues with one call', answer: '400. Of 50, those that cannot be made stand in "errors" with their place', document: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-bulk-post' },
        { what: 'The work log of somebody else', answer: isCloud ? '400' : '403', document: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-worklogs/#api-rest-api-3-issue-issueidorkey-worklog-id-put' },
        { what: 'A version by somebody who does not administer the project', answer: isCloud ? '404 for a new one, 400 for a change' : '404 for a new one, 403 for a change', document: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-project-versions/#api-rest-api-3-version-post' },
        { what: 'A project by somebody who does not administer Jira', answer: '403', document: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-projects/#api-rest-api-3-project-post' },
        { what: 'A notice to nobody but the sender', answer: '400', document: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-notify-post' },
      ],
    },
    commands: {
      issue: {
        takes: '{ "project": "PAY", "title": "…", "kind"?: "Bug", "text"?, "person"?: "eddie", "assignee"?, "labels"?: [], "parent"? } makes an issue as a person',
        run: does((at, input) => {
          onlyFields(input, 'project', 'title', 'kind', 'text', 'person', 'assignee', 'labels', 'parent')
          const project = textIn(input, 'project')
          if (!['PAY', 'HELP', 'STAFF'].includes(project)) throw new BadCommand('project is one of PAY, HELP, STAFF')
          return {
            issue: at.jira.project(project, '').addTicket({
              title: textIn(input, 'title'), type: textIn(input, 'kind', project === 'HELP' ? 'Incident' : 'Task'), text: textFrom(input, 'text') ?? null, by: at.who(input.person ?? 'eddie'),
              ...(input.assignee !== undefined && { assignee: at.who(input.assignee) }), ...(input.labels !== undefined && { labels: listIn(input, 'labels') }), ...(input.parent !== undefined && { parent: known(input.parent) }),
            }),
          }
        }),
      },
      change: {
        takes: '{ "issue": "PAY-2", "person"?: "eddie", "title"?, "text"?, "state"?: "Done", "priority"?, "assignee"?: "mia" or "" for nobody, "labels"?: [], "fields"?: {} } changes an issue as a person',
        run: does((at, input) => {
          onlyFields(input, 'issue', 'person', 'title', 'text', 'state', 'priority', 'assignee', 'labels', 'fields')
          const [title, text, status, priority] = [maybeText(input, 'title'), textFrom(input, 'text'), maybeText(input, 'state'), maybeText(input, 'priority')]
          at.jira.change(known(input.issue), {
            by: at.who(input.person ?? 'eddie'), ...(title !== undefined && { title }), ...(text !== undefined && { text }), ...(status !== undefined && { status }), ...(priority !== undefined && { priority }),
            ...(input.assignee !== undefined && { assignee: input.assignee === '' ? null : at.who(input.assignee) }), ...(input.labels !== undefined && { labels: listIn(input, 'labels') }), ...(isRecord(input.fields) && { fields: input.fields }),
          })
        }),
      },
      comment: {
        takes: '{ "issue": "HELP-1", "text": "…", "person"?: "kim", "internal"?: true, "only_for"?: "<group>" } comments on an issue as a person',
        run: does((at, input) => {
          onlyFields(input, 'issue', 'text', 'person', 'internal', 'only_for')
          const group = maybeText(input, 'only_for')
          return { comment: at.jira.comment(known(input.issue), { text: textFrom(input, 'text') ?? '', by: at.who(input.person ?? 'eddie'), internal: input.internal === true, ...(group && { group }) }) }
        }),
      },
      file: {
        takes: '{ "issue": "PAY-2", "name": "a.txt", "text": "…", "person"?: "eddie" } attaches a file as a person',
        run: does((at, input) => {
          onlyFields(input, 'issue', 'name', 'text', 'person')
          return { file: at.jira.attach(known(input.issue), { name: textIn(input, 'name'), type: 'text/plain', bytes: Buffer.from(textIn(input, 'text')), by: at.who(input.person ?? 'eddie') }) }
        }),
      },
      delete: { takes: '{ "issue": "PAY-3" } deletes an issue', run: does((at, input) => (onlyFields(input, 'issue'), at.jira.remove(known(input.issue)), undefined)) },
      workflow: {
        takes: '{ "ways": [{ "from"?: "To Do", "to": "In Progress", "resolution"?: "may" or "must", "needs"?: [{ "id", "name" }], "refuses"?: "…" }] } are the only ways between the states from now on',
        run(input) {
          onlyFields(input, 'ways')
          if (!isWays(input.ways)) throw new BadCommand('ways is a list of { from?, to, resolution?, needs?, refuses? }')
          here().jira.workflow(input.ways)
        },
      },
      refuse: {
        takes: '{ "field": "summary" or "status", "words": "…", "project"?: "PAY" }: a rule of the company refuses each change of this field with these words. No words: it is gone',
        run(input) {
          onlyFields(input, 'field', 'words', 'project')
          here().jira.refuse(textIn(input, 'field'), maybeText(input, 'words') || null, maybeText(input, 'project'))
        },
      },
      readers: {
        takes: '{ "project": "PAY", "people": ["mia"] }: only they see the project from now on. "people": null for everybody',
        run(input) {
          onlyFields(input, 'project', 'people')
          here().jira.projectReaders(textIn(input, 'project'), input.people === null ? null : listIn(input, 'people').map((one) => here().who(one)))
        },
      },
      role: {
        takes: '{ "person": "eddie", "only_reads"?: true, "administers"?: true, "without"?: ["ADMINISTER_PROJECTS"] }: this person can only read from now on, administers Jira, or has everything but these permissions',
        run(input) {
          onlyFields(input, 'person', 'only_reads', 'administers', 'without')
          const person = here().who(input.person)
          person.editor = input.only_reads !== true
          if (input.administers !== undefined) person.admin = input.administers === true
          person.without = input.without === undefined ? [] : listIn(input, 'without')
        },
      },
      webhook: {
        takes: '{ "request_url": "http://127.0.0.1:…", "secret"?: "…", "project"?: "PAY" }: an administrator enters a webhook. An empty address: there is none any more',
        run(input) {
          onlyFields(input, 'request_url', 'secret', 'project')
          const { jira } = here()
          jira.webhooks.length = 0
          if (input.request_url === '') return
          const [secret, project] = [maybeText(input, 'secret'), maybeText(input, 'project')]
          jira.webhook({ url: appAddress(input.request_url, 'request_url'), ...(secret && { secret }), ...(project && { project }) })
          // https://developer.atlassian.com/cloud/jira/platform/webhooks/#registering-events-for-a-webhook
          jira.webhooks.at(-1)!.events.push('sprint_created', 'sprint_updated', 'sprint_started', 'sprint_closed', 'sprint_deleted', 'jira:version_created', 'jira:version_updated', 'jira:version_released')
        },
      },
      board: {
        takes: '{ "name": "…", "kind"?: "scrum", "kanban" or "simple", "projects": ["PAY"] } makes a board',
        run: does((at, input) => {
          onlyFields(input, 'name', 'kind', 'projects')
          const [kind, projects] = [textIn(input, 'kind', 'scrum'), listIn(input, 'projects')]
          if (kind !== 'scrum' && kind !== 'kanban' && kind !== 'simple') throw new BadCommand('kind is one of scrum, kanban, simple')
          return { board: at.planning.board(textIn(input, 'name'), kind, projects).id }
        }),
      },
      sprint: {
        takes: '{ "sprint": "Sprint 14", "state"?: "active" or "closed", "name"?, "issues"?: ["PAY-3"], "to"?: "Sprint 15" or "" for the backlog, "person"? }: a person begins or ends a sprint, names it anew, or puts issues into it. When it ends, what is open goes to "to". With "board" in place of "sprint" they make one: { "board": "Payments board", "name": "Sprint 16", "starts"?, "ends"? }',
        run: does((at, input) => {
          onlyFields(input, 'sprint', 'state', 'name', 'issues', 'to', 'person', 'board', 'starts', 'ends')
          return { sprint: at.planning.byHand(input, at.who(input.person ?? 'eddie')) }
        }),
      },
      version: {
        takes: '{ "project": "PAY", "name": "2.0", "released"?: true, "archived"?: true, "day"?: "2027-04-30", "issues"?: ["PAY-3"] }: a person makes this version or changes it, and names it at these issues',
        run: does((at, input) => {
          onlyFields(input, 'project', 'name', 'released', 'archived', 'day', 'issues')
          return { version: at.planning.versionByHand(input) }
        }),
      },
      log_work: {
        takes: '{ "issue": "PAY-2", "minutes": 90, "text"?: "…", "person"?: "eddie" }: a person logs work, now',
        run: does((at, input) => {
          onlyFields(input, 'issue', 'minutes', 'text', 'person')
          return { work: at.planning.workByHand(known(input.issue), Number(input.minutes), textFrom(input, 'text') ?? null, at.who(input.person ?? 'eddie')) }
        }),
      },
      turned_off: {
        takes: '{ "what": ["links", "work", "watching", "voting", "mail"] }: an administrator has turned these off for the whole Jira. An empty list: all is on again',
        run: does((at, input) => {
          onlyFields(input, 'what')
          const off = listIn(input, 'what')
          const all = Object.keys(at.planning.isOn) as Array<keyof Planning['isOn']>
          if (off.some((one) => !all.includes(one as (typeof all)[number]))) throw new BadCommand(`what is a list of ${all.join(', ')}`)
          for (const one of all) at.planning.isOn[one] = !off.includes(one)
        }),
      },
      ...(isCloud ? signIn.commands : {}),
    },
    ...(isCloud && { account: (person: Person) => signIn.account(person) }),
    reset() {
      company = null
      signIn.reset()
    },
  }
}

export const createJira = (around: Around): AppService => service(around, true)
export const createJiraDataCenter = (around: Around): AppService => service(around, false)
/** The access of a person that has no end: the token of a service account in the cloud, a personal access token in a data center. */
export const jiraToken = (person: string, isCloud = true): string => deskToken(isCloud ? 'jira' : 'jira_data_center', person)
