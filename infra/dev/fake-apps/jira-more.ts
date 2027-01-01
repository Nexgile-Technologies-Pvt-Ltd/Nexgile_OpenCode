/**
 * What the made-up Jira of `atlassian.ts` has for teams that plan with it (ACT-4, #2138): boards and sprints, links and pages outside, work logs,
 * watchers and votes, versions, projects, many issues with one call, and notices by mail.
 *
 * - Boards and sprints: https://developer.atlassian.com/cloud/jira/software/rest/api-group-board/ and the page of sprints beside it. In a data
 *   center: https://docs.atlassian.com/jira-software/REST/9.17.0/
 * - From 30 January 2027 on, the cloud lists the issues of a board only at `/rest/software/1.0`, page by page with a sign. This one does so today.
 *   https://developer.atlassian.com/cloud/jira/software/rest/api-group-other-operations/
 * - The rest: https://developer.atlassian.com/cloud/jira/platform/rest/v3/ and https://docs.atlassian.com/software/jira/docs/api/REST/9.17.0/
 *
 * The pages say which status comes when, and hardly ever with which words. Those here are marked "Not documented" once, at `NO`.
 */
import type { JiraBeside, JiraCreateField, JiraInside, JiraPerson, JiraProjectState, JiraSprint, JiraText, JiraTicket } from '../../../apps/platform-api/test/fakes/fake-jira.ts'
import type { SourceAnswer, SourceRequest } from '../../../apps/platform-api/test/fakes/source-server.ts'
import { BadCommand, isRecord } from './core.ts'

type Body = Record<string, unknown>
export interface JiraBoard { id: number; name: string; type: 'scrum' | 'kanban' | 'simple'; projects: string[] }
export interface PlannedSprint extends JiraSprint { id: number; board: number; state: 'closed' | 'active' | 'future'; goal: string; startsAt: number | null; endsAt: number | null; closedAt: number | null }
export interface JiraVersion { id: string; project: string; name: string; about: string; startsOn: string | null; releasedOn: string | null; isReleased: boolean; isArchived: boolean }
interface Work { id: string; by: JiraPerson; at: number; changedAt: number; startedAt: number; seconds: number; text: JiraText | null; properties: Map<string, unknown> }
interface Outside { id: number; globalId: string | null; relationship: string | null; object: Body }
export interface JiraNotice { issue: string; subject: string; text: string; to: string[] }

/** The words of a no. Not documented, but for the three with "Issue does not exist", "scope" and the one for a sprint that is over. */
const NO = {
  board: 'Board does not exist or you do not have permission to see it.',
  sprint: 'Sprint does not exist.',
  noSprints: 'The board does not support sprints',
  over: 'Issue can be assigned only active or future sprints.',
  issue: 'Issue does not exist or you do not have permission to see it.',
  sprints: "You do not have permission to manage sprints for this board.",
  fifty: 'Maximum number of issues that can be moved in one operation is 50.',
} as const
/** The kinds of projects that somebody can make, by the kind of product: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-projects/#api-rest-api-3-project-post */
const TEMPLATES: Readonly<Record<'cloud' | 'own', Readonly<Record<string, string>>>> = {
  cloud: {
    'com.pyxis.greenhopper.jira:gh-simplified-agility-scrum': 'software', 'com.pyxis.greenhopper.jira:gh-simplified-agility-kanban': 'software', 'com.pyxis.greenhopper.jira:gh-simplified-basic': 'software',
    'com.pyxis.greenhopper.jira:gh-simplified-scrum-classic': 'software', 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic': 'software',
    'com.atlassian.jira-core-project-templates:jira-core-simplified-project-management': 'business', 'com.atlassian.jira-core-project-templates:jira-core-simplified-task-tracking': 'business', 'com.atlassian.jira-core-project-templates:jira-core-simplified-process-control': 'business',
    'com.atlassian.servicedesk:simplified-it-service-management': 'service_desk', 'com.atlassian.servicedesk:simplified-external-service-desk': 'service_desk', 'com.atlassian.servicedesk:team-managed-general-service-project': 'service_desk',
  },
  // https://support.atlassian.com/jira/kb/creating-projects-via-rest-api-in-jira-server-and-data-center/
  own: {
    'com.pyxis.greenhopper.jira:gh-scrum-template': 'software', 'com.pyxis.greenhopper.jira:gh-kanban-template': 'software', 'com.pyxis.greenhopper.jira:basic-software-development-template': 'software',
    'com.atlassian.jira-core-project-templates:jira-core-project-management': 'business', 'com.atlassian.jira-core-project-templates:jira-core-task-management': 'business', 'com.atlassian.jira-core-project-templates:jira-core-process-management': 'business',
    'com.atlassian.servicedesk:basic-service-desk-project': 'service_desk', 'com.atlassian.servicedesk:itil-v2-service-desk-project': 'service_desk', 'com.atlassian.servicedesk:customer-service-desk-project': 'service_desk',
  },
}
const UNITS: Readonly<Record<string, number>> = { w: 5 * 8 * 3600, d: 8 * 3600, h: 3600, m: 60 }
/** "3h 20m", with a day of eight hours and a week of five days, as Jira counts as long as nobody says something else. */
const secondsOf = (words: string): number | null => (/^\s*(?:\d+(?:\.\d+)?[wdhm]\s*)+$/.test(words) ? [...words.matchAll(/(\d+(?:\.\d+)?)([wdhm])/g)].reduce((all, [, count, unit]) => all + Number(count) * UNITS[unit!]!, 0) : null)
const inWords = (seconds: number): string => {
  let left = seconds
  return Object.entries(UNITS).flatMap(([unit, size]) => { const count = Math.floor(left / size); left -= count * size; return count > 0 ? [`${count}${unit}`] : [] }).join(' ') || '0m'
}
const stamp = (at: number): string => new Date(at).toISOString().replace('Z', '+0000')
const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value)
const count = (value: string | null, otherwise: number, most: number): number => (value === null || !/^\d+$/.test(value) ? otherwise : Math.min(Number(value), most))
/** What was sent. Without a body it is empty, and what is not JSON is nothing. */
const bodyOf = ({ body }: SourceRequest): unknown => { try { return JSON.parse(Buffer.from(body).toString() || '{}') as unknown } catch { return undefined } }
const noContent: SourceAnswer = { status: 204 }

export class Planning implements JiraBeside {
  readonly boards: JiraBoard[] = []
  readonly sprints: PlannedSprint[] = []
  readonly versions: JiraVersion[] = []
  readonly notices: JiraNotice[] = []
  /** An administrator can turn these off for the whole Jira. */
  readonly isOn = { links: true, work: true, watching: true, voting: true, mail: true }
  /** What the company has a license for. */
  types = ['software', 'business', 'service_desk']
  private readonly works = new Map<number, Work[]>()
  private readonly watching = new Map<number, Set<JiraPerson>>()
  private readonly votes = new Map<number, Set<JiraPerson>>()
  private readonly outside = new Map<number, Outside[]>()
  private readonly leads = new Map<string, { lead: JiraPerson | null; about: string; assigneeType: string }>()
  private readonly ranks = new Map<number, number>()
  constructor(readonly inside: JiraInside) {}

  // ── What somebody has set up ────────────────────────────────────────────────

  board(name: string, type: JiraBoard['type'], projects: string[]): JiraBoard {
    const board = { id: this.boards.length + 1, name, type, projects }
    this.boards.push(board)
    return board
  }
  sprint(board: JiraBoard, name: string, more: Partial<Pick<PlannedSprint, 'state' | 'goal' | 'startsAt' | 'endsAt' | 'closedAt'>> = {}): PlannedSprint {
    const made: PlannedSprint = { id: 11 + this.sprints.length, board: board.id, name, state: 'future', goal: '', startsAt: null, endsAt: null, closedAt: null, ...more }
    this.sprints.push(made)
    return made
  }
  version(project: string, name: string, more: Partial<Omit<JiraVersion, 'id' | 'project' | 'name'>> = {}): JiraVersion {
    const made: JiraVersion = { id: this.inside.nextId(), project, name, about: '', startsOn: null, releasedOn: null, isReleased: false, isArchived: false, ...more }
    this.versions.push(made)
    return made
  }
  vote(ticket: JiraTicket, by: JiraPerson): void { this.setOf(this.votes, ticket).add(by) }
  watchersOf(ticket: JiraTicket): JiraPerson[] { return [...this.setOf(this.watching, ticket, [ticket.by])] }
  worksOf = (ticket: JiraTicket): Work[] => this.works.get(ticket.id) ?? this.works.set(ticket.id, []).get(ticket.id)!
  pagesOf = (ticket: JiraTicket): Outside[] => this.outside.get(ticket.id) ?? this.outside.set(ticket.id, []).get(ticket.id)!
  private setOf(all: Map<number, Set<JiraPerson>>, { id }: JiraTicket, first: JiraPerson[] = []): Set<JiraPerson> { return all.get(id) ?? all.set(id, new Set(first)).get(id)! }

  // ── What the fields of an issue say of it ──────────────────────────────────

  fieldValue(ticket: JiraTicket, id: string): unknown {
    if (id !== 'fixVersions' && id !== 'versions') return undefined
    const found = ticket[id].flatMap((name) => this.versions.find((one) => one.project === ticket.project.key && one.name === name) ?? [])
    return found.length === ticket[id].length ? found.map((one) => this.versionOf(one)) : undefined
  }
  screen(project: string): JiraCreateField[] {
    const all = this.versions.filter((one) => one.project === project && !one.isArchived)
    return all.length === 0 ? [] : [{ id: 'fixVersions', options: all.map(({ id, name }) => ({ id, name, below: [] })) }]
  }

  // ── Its calls ──────────────────────────────────────────────────────────────

  answer(request: SourceRequest, path: string, who: JiraPerson, inScope: (scope: string) => boolean): SourceAnswer | null {
    const { method } = request
    const at = (pattern: RegExp): string[] | null => pattern.exec(path)?.slice(1).map((one) => decodeURIComponent(one ?? '')) ?? null
    /** One of its calls, when the token may do it. */
    const with_ = (scopes: string[], run: () => SourceAnswer): SourceAnswer => (scopes.every(inScope) ? run() : this.inside.outOfScope())
    const [read, write] = ['read:jira-work', 'write:jira-work']

    if (path.startsWith('/agile/1.0/') || path.startsWith('/software/1.0/')) return this.agile(request, path, who, inScope)
    if (path === '/api/issue/bulk' && method === 'POST') return with_([write], () => this.makeMany(request, who))
    if (path === '/api/issueLink' && method === 'POST') return with_([write], () => this.link(request, who))
    const link = at(/^\/api\/issueLink\/(\d+)$/)
    if (link && method === 'DELETE') return with_([write], () => this.unlink(link[0]!, who))
    const page = at(/^\/api\/issue\/([^/]+)\/remotelink(?:\/(\d+))?$/)
    if (page) return with_([method === 'GET' ? read : write], () => this.ofIssue(page[0]!, who, (ticket) => this.remote(request, ticket, page[1]!, who)))
    const work = at(/^\/api\/issue\/([^/]+)\/worklog(?:\/(\d+))?$/)
    if (work) return with_([method === 'GET' ? read : write], () => this.ofIssue(work[0]!, who, (ticket) => this.work(request, ticket, work[1]!, who)))
    const watchers = at(/^\/api\/issue\/([^/]+)\/watchers$/)
    if (watchers) return with_([method === 'GET' ? read : write], () => this.ofIssue(watchers[0]!, who, (ticket) => this.watch(request, ticket, who)))
    const votes = at(/^\/api\/issue\/([^/]+)\/votes$/)
    if (votes && method === 'GET') return with_([read], () => this.ofIssue(votes[0]!, who, (ticket) => {
      if (!this.isOn.voting) return this.inside.errors(404, 'Voting for issues is currently disabled for this instance of JIRA.')
      const all = [...this.setOf(this.votes, ticket)]
      return { status: 200, body: { self: this.inside.self(`/issue/${ticket.key}/votes`), votes: all.length, hasVoted: all.includes(who), voters: all.map((one) => this.inside.userOf(one)) } }
    }))
    const notify = at(/^\/api\/issue\/([^/]+)\/notify$/)
    if (notify && method === 'POST') return with_([write], () => this.ofIssue(notify[0]!, who, (ticket) => this.notify(request, ticket, who)))
    const versions = at(/^\/api\/project\/([^/]+)\/version$/)
    if (versions && method === 'GET') return with_([read], () => this.versionsOf(request, versions[0]!, who))
    if (path === '/api/version' && method === 'POST') return with_(['manage:jira-project'], () => this.makeVersion(request, who))
    const version = at(/^\/api\/version\/([^/]+)(\/unresolvedIssueCount)?$/)
    if (version) return with_([method === 'GET' ? read : 'manage:jira-project'], () => this.oneVersion(request, version[0]!, version[1] !== '', who))
    const removed = at(/^\/api\/version\/([^/]+)\/removeAndSwap$/)
    if (removed && method === 'POST') return with_(['manage:jira-project'], () => this.deleteVersion(request, removed[0]!, who))
    const results = this.inside.cloud ? path === '/api/resolution/search' : path === '/api/resolution'
    if (results && method === 'GET') return with_([read], () => this.results(request))
    const type = at(/^\/api\/project\/type\/([^/]+)\/accessible$/)
    const typeOf = (key: string) => ({ key, formattedKey: key, descriptionI18nKey: `jira.project.type.${key}.description`, icon: '', color: '#1D7AFC' })
    if (this.inside.cloud && path === '/api/project/type/accessible' && method === 'GET') return with_([read], () => ({ status: 200, body: this.types.map(typeOf) }))
    if (type && method === 'GET') return with_([read], () => (this.types.includes(type[0]!) ? { status: 200, body: typeOf(type[0]!) } : this.inside.errors(404, `The project type '${type[0]!}' is not accessible.`)))
    // how long a day and a week of work are
    if (path === '/api/configuration' && method === 'GET') return with_(['read:jira-user'], () => ({ status: 200, body: { votingEnabled: this.isOn.voting, watchingEnabled: this.isOn.watching, unassignedIssuesAllowed: true, subTasksEnabled: true, issueLinkingEnabled: true, timeTrackingEnabled: this.isOn.work, attachmentsEnabled: true, timeTrackingConfiguration: { workingHoursPerDay: 8, workingDaysPerWeek: 5, timeFormat: 'pretty', defaultUnit: 'minute' } } }))
    if (path === '/api/project' && method === 'POST') return with_(['manage:jira-configuration'], () => this.makeProject(request, who))
    const project = at(/^\/api\/project\/([^/]+)$/)
    if (project && method === 'DELETE') return with_(['manage:jira-configuration'], () => this.deleteProject(project[0]!, who))
    if (project && method === 'PUT') return with_(['manage:jira-project'], () => this.changeProject(request, project[0]!, who))
    if (project && method === 'GET' && this.leads.has(project[0]!)) return with_([read], () => { const known = this.projectSeen(project[0]!, who); return known ? { status: 200, body: this.projectOf(known) } : this.noProject(project[0]!) })
    return null
  }

  // ── Boards and sprints ─────────────────────────────────────────────────────

  private agile(request: SourceRequest, path: string, who: JiraPerson, inScope: (scope: string) => boolean): SourceAnswer {
    const { cloud, errors, outOfScope } = this.inside
    const { method, url: { searchParams: q } } = request
    const [READ, READ_ISSUES, READ_SPRINT, WRITE_SPRINT, WRITE_BOARD, READ_SET_UP, END_SPRINT, READ_PROJECTS, READ_ONE, READ_INSIDE] = [
      ['read:board-scope:jira-software', 'read:project:jira'], ['read:board-scope:jira-software', 'read:issue-details:jira'], ['read:sprint:jira-software'], ['write:sprint:jira-software'], ['write:board-scope:jira-software'],
      ['read:board-scope.admin:jira-software', 'read:project:jira'], ['delete:sprint:jira-software'], ['read:board-scope.admin:jira-software', 'read:project:jira'], ['read:board-scope:jira-software', 'read:issue-details:jira'],
      ['read:sprint:jira-software', 'read:issue-details:jira', 'read:jql:jira'],
    ]
    const may = (scopes: string[], run: () => SourceAnswer): SourceAnswer => (scopes.every(inScope) ? run() : outOfScope())
    const inPages = (all: readonly unknown[]): SourceAnswer => {
      const [startAt, maxResults] = [count(q.get('startAt'), 0, Number.MAX_SAFE_INTEGER), count(q.get('maxResults'), 50, 50)]
      return { status: 200, body: { maxResults, startAt, ...(cloud && { total: all.length }), isLast: startAt + maxResults >= all.length, values: all.slice(startAt, startAt + maxResults) } }
    }
    if (path === '/agile/1.0/board' && method === 'GET') {
      return may(READ, () => {
        const [types, name, project] = [q.get('type')?.split(','), q.get('name')?.toLowerCase(), q.get('projectKeyOrId')]
        if (project && !this.projectSeen(project, who)) return errors(400, `No project could be found with key or id '${project}'.`)
        return inPages(this.boards.filter((one) => this.seesBoard(one, who) && (!types || types.includes(one.type)) && (!name || one.name.toLowerCase().includes(name)) && (!project || one.projects.includes(this.projectSeen(project, who)!.key))).map((one) => this.boardOf(one)))
      })
    }
    const ofBoard = /^\/(agile|software)\/1\.0\/board\/([^/]+)(\/[a-z]+)?$/.exec(path)
    if (ofBoard && method === 'GET') {
      const [, api, id, below = ''] = ofBoard
      const isList = below === '/issue' || below === '/backlog'
      if (isList && (api === 'software') !== cloud) return cloud ? errors(410, 'The requested API has been removed. Please migrate to the /rest/software/1.0 API.') : errors(404, 'null for uri')
      if (api === 'software' && !isList) return errors(404, 'null for uri')
      return may(isList ? READ_ISSUES : below === '/sprint' ? READ_SPRINT : below === '/configuration' ? READ_SET_UP : below === '/project' ? READ_PROJECTS : below === '' ? READ_ONE : READ, () => {
        const board = this.boards.find((one) => String(one.id) === id)
        if (!board || !this.seesBoard(board, who)) return errors(404, NO.board)
        if (below === '') return { status: 200, body: this.boardOf(board) }
        if (below === '/project') return inPages(board.projects.flatMap((key) => this.projectSeen(key, who) ?? []).map((one) => this.inside.projectOf(one)))
        if (below === '/configuration') return { status: 200, body: this.setUpOf(board) }
        if (below === '/sprint') {
          if (board.type === 'kanban') return errors(400, NO.noSprints)
          const states = q.get('state')?.split(',')
          return inPages(this.sprintsOf(board).filter(({ state }) => !states || states.includes(state)).map((one) => this.sprintOf(one)))
        }
        if (!isList) return errors(404, 'null for uri')
        const inside = this.onBoard(board, who)
        return this.issues(request, below === '/issue' ? inside : inside.filter((one) => !this.inside.isDone(one) && this.openSprintOf(one) === undefined && one.type !== 'Epic'), who)
      })
    }
    if (path === '/agile/1.0/sprint' && method === 'POST') return may(WRITE_SPRINT, () => this.makeSprint(request, who))
    const ofSprint = /^\/(agile|software)\/1\.0\/sprint\/([^/]+)(\/issue)?$/.exec(path)
    if (ofSprint) {
      const [, api, id, below = ''] = ofSprint
      const sprint = this.sprints.find((one) => String(one.id) === id)
      const isSeen = sprint !== undefined && this.seesBoard(this.boards.find((one) => one.id === sprint.board)!, who)
      if (below !== '' && method === 'GET') {
        if ((api === 'software') !== cloud) return cloud ? errors(410, 'The requested API has been removed. Please migrate to the /rest/software/1.0 API.') : errors(404, 'null for uri')
        return may(READ_INSIDE, () => (isSeen ? this.issues(request, this.ranked([...this.inside.tickets.values()].filter((one) => one.sprints.includes(sprint) && this.inside.sees(one.project, who))), who) : errors(404, NO.sprint)))
      }
      if (api === 'software') return errors(404, 'null for uri')
      return may(method === 'GET' ? READ_SPRINT : method === 'DELETE' ? END_SPRINT : WRITE_SPRINT, () => {
        if (!isSeen) return errors(404, NO.sprint)
        if (below !== '') return method === 'POST' ? this.moveInto(request, sprint, who) : errors(405, 'Not in the fake')
        return method === 'GET' ? { status: 200, body: this.sprintOf(sprint) } : method === 'POST' ? this.changeSprint(request, sprint, who) : method === 'DELETE' ? this.deleteSprint(sprint, who) : errors(405, 'Not in the fake')
      })
    }
    const backlog = /^\/agile\/1\.0\/backlog(?:\/(\d+))?\/issue$/.exec(path)
    if (backlog && method === 'POST' && (cloud || backlog[1] === undefined)) return may(WRITE_BOARD, () => this.moveInto(request, null, who))
    return errors(404, 'null for uri')
  }

  private readonly agileSelf = (path: string): string => this.inside.self('').replace(/\/rest\/api\/\d$/, `/rest/agile/1.0${path}`)
  private seesBoard({ projects }: JiraBoard, who: JiraPerson): boolean { return projects.some((key) => this.projectSeen(key, who)) }
  private readonly sprintsOf = ({ id }: JiraBoard): PlannedSprint[] => { const order = ['closed', 'active', 'future']; return this.sprints.filter((one) => one.board === id).toSorted((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.id - b.id) }
  openSprintOf = (ticket: JiraTicket): JiraSprint | undefined => ticket.sprints.find(({ state = 'active' }) => state !== 'closed')
  /** A data center says less of a board. */
  private boardOf({ id, name, type, projects: [first] }: JiraBoard): Body {
    const project = this.inside.projects.get(first!)!
    return { id, self: this.agileSelf(`/board/${id}`), name, type, ...(this.inside.cloud && { location: { projectId: Number(project.id), displayName: `${project.name} (${project.key})`, projectName: project.name, projectKey: project.key, projectTypeKey: project.serviceDesk ? 'service_desk' : 'software', avatarURI: '', name: `${project.name} (${project.key})` }, isPrivate: false }) }
  }
  private sprintOf(one: PlannedSprint): Body {
    const at = (moment: number | null) => (moment === null ? undefined : new Date(moment).toISOString())
    return Object.fromEntries(Object.entries({ id: one.id, self: this.agileSelf(`/sprint/${one.id}`), state: one.state, name: one.name, startDate: at(one.startsAt), endDate: at(one.endsAt), completeDate: at(one.closedAt), originBoardId: one.board, goal: one.goal }).filter(([, value]) => value !== undefined))
  }
  private setUpOf(board: JiraBoard): Body {
    const { statusNames, statusOf, projects } = this.inside
    const column = (name: string, category: 'new' | 'indeterminate' | 'done') => ({ name, statuses: statusNames(category).map((each) => { const { id, self } = statusOf(each) as { id: string; self: string }; return { id, self } }) })
    return {
      id: board.id, name: board.name, type: board.type, self: this.agileSelf(`/board/${board.id}/configuration`), location: { type: 'project', key: board.projects[0], id: projects.get(board.projects[0]!)!.id }, filter: { id: String(1000 + board.id), self: this.inside.self(`/filter/${1000 + board.id}`) },
      ...(board.type === 'kanban' && { subQuery: { query: 'fixVersion in unreleasedVersions() OR fixVersion is EMPTY' } }), columnConfig: { columns: [column('To Do', 'new'), column('In Progress', 'indeterminate'), column('Done', 'done')], constraintType: 'none' },
      ...(board.type === 'scrum' && { estimation: { type: 'field', field: { fieldId: 'customfield_10053', displayName: 'Story points' } } }), ranking: { rankCustomFieldId: 10_019 },
    }
  }
  /** In the order in which people have put them. */
  private readonly ranked = (all: JiraTicket[]): JiraTicket[] => all.toSorted((a, b) => (this.ranks.get(a.id) ?? a.id) - (this.ranks.get(b.id) ?? b.id))
  private onBoard({ projects }: JiraBoard, who: JiraPerson): JiraTicket[] { return this.ranked(projects.flatMap((key) => { const project = this.projectSeen(key, who); return project ? [...project.tickets.values()] : [] })) }
  private issues({ url: { searchParams: q } }: SourceRequest, all: JiraTicket[], who: JiraPerson): SourceAnswer {
    const { cloud, search, indexed, issueOf, errors } = this.inside
    const jql = q.get('jql')
    let found = all.filter((one) => indexed(one) !== null)
    if (jql) {
      const asked = search(jql, who)
      if (typeof asked === 'string') return errors(400, asked)
      found = /\border\s+by\b/i.test(jql) ? asked.filter((one) => found.includes(one)) : found.filter((one) => asked.includes(one))
    }
    const [wanted, maxResults] = [q.get('fields')?.split(',') ?? ['*navigable'], count(q.get('maxResults'), 50, 100)]
    const token = q.get('nextPageToken')
    const startAt = cloud ? (token === null ? 0 : Number(Buffer.from(token, 'base64url').toString())) : count(q.get('startAt'), 0, Number.MAX_SAFE_INTEGER)
    if (Number.isNaN(startAt)) return errors(400, 'The provided nextPageToken is invalid or has expired.')
    const [end, issues] = [startAt + maxResults, found.slice(startAt, startAt + maxResults).map((one) => issueOf(one, wanted, new Set(), who))]
    return { status: 200, body: cloud ? { issues, isLast: end >= found.length, ...(end < found.length && { nextPageToken: Buffer.from(String(end)).toString('base64url') }) } : { expand: 'schema,names', startAt, maxResults, total: found.length, issues } }
  }

  private maySprint({ projects }: JiraBoard, who: JiraPerson): boolean { return this.inside.may(who, 'MANAGE_SPRINTS_PERMISSION') && projects.every((key) => this.projectSeen(key, who)) }
  /** What is wrong with the days and the name of a sprint. */
  private wrongIn({ name, startDate, endDate }: Body): Record<string, string> {
    const moment = (value: unknown) => typeof value === 'string' && !Number.isNaN(Date.parse(value))
    const wrong: Record<string, string> = {}
    if (name !== undefined && (typeof name !== 'string' || name.trim() === '')) wrong.name = 'Sprint name is required.'
    if (typeof name === 'string' && name.trim().length > 30) wrong.name = 'Sprint name must be shorter than 30 characters.'
    for (const [field, value] of Object.entries({ startDate, endDate })) if (value !== undefined && value !== null && !moment(value)) wrong[field] = `Could not parse the date '${String(value)}'.`
    if (moment(startDate) && moment(endDate) && Date.parse(String(endDate)) <= Date.parse(String(startDate))) wrong.endDate = 'The end date must be after the start date.'
    return wrong
  }
  private makeSprint(request: SourceRequest, who: JiraPerson): SourceAnswer {
    const { errors, fieldErrors, wrote } = this.inside
    const input = bodyOf(request) as Body
    const board = this.boards.find(({ id }) => id === input.originBoardId)
    if (!board || !this.seesBoard(board, who)) return errors(404, NO.board)
    if (board.type === 'kanban') return errors(400, NO.noSprints)
    if (!this.maySprint(board, who)) return errors(403, NO.sprints)
    const wrong = this.wrongIn({ ...input, name: input.name ?? '' })
    if (Object.keys(wrong).length > 0) return fieldErrors(wrong)
    const at = (value: unknown) => (typeof value === 'string' ? Date.parse(value) : null)
    const made = this.sprint(board, String(input.name).trim(), { goal: String(input.goal ?? ''), startsAt: at(input.startDate), endsAt: at(input.endDate) })
    wrote({ key: String(made.id), what: 'sprint', said: `new ${made.name}`, by: who.name })
    return { status: 201, body: this.sprintOf(made) }
  }
  private changeSprint(request: SourceRequest, sprint: PlannedSprint, who: JiraPerson): SourceAnswer {
    const { errors, fieldErrors, now, tellOf, wrote } = this.inside
    const input = bodyOf(request) as Body
    if (!this.maySprint(this.boards.find(({ id }) => id === sprint.board)!, who)) return errors(403, NO.sprints)
    const isOver = sprint.state === 'closed'
    const wrong = this.wrongIn({ ...input, ...(input.startDate === undefined && input.endDate !== undefined && sprint.startsAt !== null && { startDate: new Date(sprint.startsAt).toISOString() }) })
    if (Object.keys(wrong).length > 0) return fieldErrors(wrong)
    const [startsAt, endsAt] = [typeof input.startDate === 'string' ? Date.parse(input.startDate) : sprint.startsAt, typeof input.endDate === 'string' ? Date.parse(input.endDate) : sprint.endsAt]
    if (input.state !== undefined && input.state !== sprint.state) {
      if (!(sprint.state === 'future' && input.state === 'active') && !(sprint.state === 'active' && input.state === 'closed')) return errors(400, `A sprint in the state '${sprint.state}' cannot get the state '${String(input.state)}'.`)
      if (input.state === 'active' && (startsAt === null || endsAt === null)) return fieldErrors({ ...(startsAt === null && { startDate: 'The start date is required to start a sprint.' }), ...(endsAt === null && { endDate: 'The end date is required to start a sprint.' }) })
    }
    // "For closed sprints, only the name and goal can be updated; changes to other fields will be ignored"
    Object.assign(sprint, { ...(input.name !== undefined && { name: String(input.name).trim() }), ...(input.goal !== undefined && { goal: String(input.goal ?? '') }), ...(!isOver && { startsAt, endsAt }) })
    if (input.state !== undefined && input.state !== sprint.state) {
      sprint.state = input.state as PlannedSprint['state']
      if (sprint.state === 'closed') sprint.closedAt = now()
      tellOf(sprint.state === 'active' ? 'sprint_started' : 'sprint_closed', { sprint: this.sprintOf(sprint) })
    }
    wrote({ key: String(sprint.id), what: 'sprint', said: Object.keys(input).join(' '), by: who.name })
    return { status: 200, body: this.sprintOf(sprint) }
  }
  /** "Once a sprint is deleted, all open issues in the sprint will be moved to the backlog." */
  private deleteSprint(sprint: PlannedSprint, who: JiraPerson): SourceAnswer {
    if (!this.maySprint(this.boards.find(({ id }) => id === sprint.board)!, who)) return this.inside.errors(403, NO.sprints)
    this.sprints.splice(this.sprints.indexOf(sprint), 1)
    for (const one of this.inside.tickets.values()) one.sprints = one.sprints.filter((each) => each !== sprint)
    this.inside.wrote({ key: String(sprint.id), what: 'delete', said: sprint.name, by: who.name })
    return noContent
  }
  /** Into a sprint, or with null into the backlog. All of them go, or none. */
  private moveInto(request: SourceRequest, sprint: PlannedSprint | null, who: JiraPerson): SourceAnswer {
    const { errors, may, change, wrote } = this.inside
    const { issues, rankBeforeIssue, rankAfterIssue } = bodyOf(request) as { issues?: unknown; rankBeforeIssue?: string; rankAfterIssue?: string }
    if (!Array.isArray(issues) || issues.length === 0) return errors(400, 'The list of issues is empty.')
    if (issues.length > 50) return errors(400, NO.fifty)
    if (sprint?.state === 'closed') return errors(400, NO.over)
    const all = issues.map((key) => this.seen(String(key), who))
    const lost = issues.filter((_, index) => all[index] === null)
    if (lost.length > 0) return errors(404, ...lost.map((key) => `Issue '${String(key)}' does not exist or you do not have permission to see it.`))
    if (!may(who, 'SCHEDULE_ISSUES') || !may(who, 'EDIT_ISSUES')) return errors(403, 'You do not have permission to assign issues.')
    for (const ticket of all as JiraTicket[]) {
      const kept = ticket.sprints.filter(({ state = 'active' }) => state === 'closed')
      const next = sprint === null ? kept : [...kept, sprint]
      if (next.length !== ticket.sprints.length || next.some((one, index) => one !== ticket.sprints[index])) change(ticket.key, { sprints: next, by: who })
    }
    const next = this.seen(String(rankBeforeIssue ?? rankAfterIssue), who)
    if (next) for (const [index, ticket] of (all as JiraTicket[]).entries()) this.ranks.set(ticket.id, (this.ranks.get(next.id) ?? next.id) + (rankBeforeIssue ? -0.5 : 0.5) + index / 1_000)
    wrote({ key: sprint === null ? 'backlog' : String(sprint.id), what: 'sprint', said: `${issues.length} issues`, by: who.name })
    return noContent
  }

  // ── Issues: many, their links, their work, who watches them ─────────────────

  private seen(key: string, who: JiraPerson): JiraTicket | null {
    const found = /^\d+$/.test(key) ? this.inside.tickets.get(Number(key)) : this.inside.byKey.get(key.toUpperCase())
    return found && this.inside.sees(found.project, who) ? found : null
  }
  private ofIssue(key: string, who: JiraPerson, run: (ticket: JiraTicket) => SourceAnswer): SourceAnswer {
    const ticket = this.seen(key, who)
    return ticket ? run(ticket) : this.inside.errors(404, NO.issue)
  }
  /** "201: any of the issue or subtask creation requests were successful. 400: all requests are invalid." */
  private makeMany(request: SourceRequest, who: JiraPerson): SourceAnswer {
    const { errors, makeIssue } = this.inside
    const { issueUpdates } = bodyOf(request) as { issueUpdates?: unknown }
    if (!Array.isArray(issueUpdates) || issueUpdates.length === 0) return errors(400, 'The list of issues is empty.')
    if (issueUpdates.length > 50) return errors(400, 'The number of issues to create must not be more than 50.')
    const answers = issueUpdates.map((one) => makeIssue(one, who))
    const issues = answers.flatMap(({ status, body }) => (status === 201 ? [body as Body] : []))
    const failed = answers.flatMap(({ status, body }, failedElementNumber) => (status === 201 ? [] : [{ status, elementErrors: body as Body, failedElementNumber }]))
    return { status: issues.length > 0 ? 201 : 400, body: { issues, errors: failed } }
  }

  /** The first one gets the words of the outer side: "PAY-2 blocks PAY-3", with `inwardIssue` PAY-2 and `outwardIssue` PAY-3. A link that is there already is answered as if it were new. */
  private link(request: SourceRequest, who: JiraPerson): SourceAnswer {
    const { cloud, errors, linkTypes, may, wrote, link } = this.inside
    if (!this.isOn.links) return errors(404, 'Issue linking is currently disabled.')
    const { type, inwardIssue, outwardIssue } = bodyOf(request) as { type?: { id?: string; name?: string }; inwardIssue?: { key?: string; id?: string }; outwardIssue?: { key?: string; id?: string } }
    const kind = linkTypes.find(({ id, name }) => id === type?.id || name === type?.name)
    if (!kind) return errors(404, `No issue link type with name '${String(type?.name ?? type?.id)}' found.`)
    const [from, to] = [inwardIssue, outwardIssue].map((one) => this.seen(String(one?.key ?? one?.id), who))
    if (!from || !to) return errors(404, NO.issue)
    if (!may(who, 'LINK_ISSUES')) return errors(cloud ? 404 : 401, `No Link Issue Permission for issue '${from.key}'`)
    if (from === to) return errors(400, 'You cannot link an issue to itself.')
    if (!from.links.some((one) => one.type === kind.name && one.to === to && (one.outward || kind.inward === kind.outward))) link(from.key, kind.name, to.key)
    wrote({ key: from.key, what: 'link', said: `${kind.outward} ${to.key}`, by: who.name })
    return { status: 201 }
  }
  private unlink(id: string, who: JiraPerson): SourceAnswer {
    const { cloud, errors, may, sees, tickets, wrote } = this.inside
    const both = [...tickets.values()].filter((one) => one.links.some((each) => each.id === id))
    if (both.length === 0 || !both.every((one) => sees(one.project, who))) return errors(404, 'No issue link with this id exists.')
    if (!may(who, 'LINK_ISSUES')) return errors(cloud ? 404 : 401, `No Link Issue Permission for issue '${both[0]!.key}'`)
    for (const one of both) one.links = one.links.filter((each) => each.id !== id)
    wrote({ key: both[0]!.key, what: 'delete', said: `link ${id}`, by: who.name })
    return cloud ? noContent : { status: 200 }
  }
  private remote(request: SourceRequest, ticket: JiraTicket, id: string, who: JiraPerson): SourceAnswer {
    const { errors, fieldErrors, may, nextId, self, wrote } = this.inside
    if (!this.isOn.links) return errors(this.inside.cloud ? 403 : 403, 'Issue linking is currently disabled.')
    const all = this.pagesOf(ticket)
    const address = (one: Outside) => self(`/issue/${ticket.key}/remotelink/${one.id}`)
    if (request.method === 'GET') {
      const shown = (one: Outside) => ({ id: one.id, self: address(one), ...(one.globalId && { globalId: one.globalId }), application: {}, ...(one.relationship && { relationship: one.relationship }), object: one.object })
      if (id === '') return { status: 200, body: all.map(shown) }
      const found = all.find((one) => String(one.id) === id)
      return found ? { status: 200, body: shown(found) } : errors(404, 'Remote issue link does not exist.')
    }
    if (!may(who, 'LINK_ISSUES')) return errors(403, `No Link Issue Permission for issue '${ticket.key}'`)
    if (request.method === 'DELETE' && id !== '') {
      const at = all.findIndex((one) => String(one.id) === id)
      if (at === -1) return errors(404, 'Remote issue link does not exist.')
      all.splice(at, 1)
      wrote({ key: ticket.key, what: 'delete', said: `page ${id}`, by: who.name })
      return noContent
    }
    if (request.method !== 'POST' || id !== '') return errors(405, 'Not in the fake')
    const { globalId, relationship, object } = bodyOf(request) as { globalId?: string; relationship?: string; object?: Body }
    if (!isRecord(object) || typeof object.url !== 'string' || !URL.canParse(object.url) || typeof object.title !== 'string' || object.title === '') return fieldErrors({ ...(typeof object?.title !== 'string' || object.title === '' ? { title: "'title' is required." } : { url: "'url' is required." }) })
    if (globalId !== undefined && globalId.length > 255) return fieldErrors({ globalId: "'globalId' can have at most 255 characters." })
    const found = globalId === undefined ? undefined : all.find((one) => one.globalId === globalId)
    const made: Outside = found ?? { id: Number(nextId()), globalId: globalId ?? null, relationship: null, object }
    Object.assign(made, { relationship: relationship ?? null, object: { url: object.url, title: object.title, ...(typeof object.summary === 'string' && { summary: object.summary }), icon: object.icon ?? {}, status: object.status ?? { icon: {} } } })
    if (!found) all.push(made)
    wrote({ key: ticket.key, what: 'link', said: object.url, by: who.name })
    return { status: found ? 200 : 201, body: { id: made.id, self: address(made) } }
  }

  /** A data center gives no properties, and takes none. */
  private workOf = (ticket: JiraTicket, one: Work, isWhole = false): Body => ({
    self: this.inside.self(`/issue/${ticket.id}/worklog/${one.id}`), author: this.inside.userOf(one.by), updateAuthor: this.inside.userOf(one.by), ...(one.text === null ? (this.inside.cloud ? {} : { comment: '' }) : { comment: this.inside.shown(one.text) }), created: stamp(one.at), updated: stamp(one.changedAt), started: stamp(one.startedAt),
    timeSpent: inWords(one.seconds), timeSpentSeconds: one.seconds, id: one.id, issueId: String(ticket.id), ...(isWhole && this.inside.cloud && { properties: [...one.properties].map(([key, value]) => ({ key, value })) }),
  })
  private work(request: SourceRequest, ticket: JiraTicket, id: string, who: JiraPerson): SourceAnswer {
    const { cloud, errors, fieldErrors, may, nextId, now, propertiesIn, textIn, wrote } = this.inside
    const { method, url: { searchParams: q } } = request
    if (!this.isOn.work) return errors(404, 'Time tracking is currently disabled.')
    const all = this.worksOf(ticket)
    const isWhole = q.get('expand')?.split(',').includes('properties') === true
    if (method === 'GET' && id === '') {
      const [after, before] = [cloud ? q.get('startedAfter') : null, cloud ? q.get('startedBefore') : null]
      const found = all.filter(({ startedAt }) => (after === null || startedAt > Number(after)) && (before === null || startedAt < Number(before)))
      const [startAt, maxResults] = cloud ? [count(q.get('startAt'), 0, Number.MAX_SAFE_INTEGER), count(q.get('maxResults'), 5_000, 5_000)] : [0, found.length]
      return { status: 200, body: { startAt, maxResults, total: found.length, worklogs: found.slice(startAt, startAt + maxResults).map((one) => this.workOf(ticket, one, isWhole)) } }
    }
    const found = all.find((one) => one.id === id)
    if (id !== '' && !found) return errors(404, `Cannot find worklog with id: '${id}'.`)
    if (method === 'GET') return { status: 200, body: this.workOf(ticket, found!, isWhole) }
    if (!may(who, 'WORK_ON_ISSUES')) return errors(cloud ? 400 : 403, 'You do not have the permission to associate a worklog to this issue.')
    if (found && found.by !== who && !who.admin) return errors(cloud ? 400 : 403, `You do not have permission to ${method === 'DELETE' ? 'delete' : 'update'} this worklog.`)
    const estimate = q.get('adjustEstimate') ?? 'auto'
    if (!['auto', 'leave'].includes(estimate)) return errors(400, 'Not in the fake')
    if (method === 'DELETE' && found) {
      all.splice(all.indexOf(found), 1)
      wrote({ key: ticket.key, what: 'delete', said: `work ${id}`, by: who.name })
      return noContent
    }
    const input = bodyOf(request) as Body
    if (typeof input.timeSpent === 'string' && input.timeSpentSeconds !== undefined) return errors(400, "Either 'timeSpent' or 'timeSpentSeconds' can be set, not both.")
    const seconds = typeof input.timeSpentSeconds === 'number' ? input.timeSpentSeconds : typeof input.timeSpent === 'string' ? secondsOf(input.timeSpent) : undefined
    // Jira counts in minutes
    if ((seconds === undefined && !found) || seconds === null || (seconds !== undefined && seconds < 60)) return fieldErrors({ timeLogged: seconds === undefined ? 'You must indicate the time spent working.' : 'Invalid time duration entered.' })
    const started = input.started === undefined ? undefined : /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}[+-]\d{4}$/.test(String(input.started)) ? Date.parse(String(input.started).replace(/(\d\d)$/, ':$1')) : null
    if (started === null) return errors(500, 'Internal server error')
    const text = input.comment === undefined ? undefined : textIn(input.comment)
    if (typeof text === 'string') return fieldErrors({ comment: text })
    if (!cloud && input.properties !== undefined) return errors(400, 'Unrecognized field "properties"')
    const noted = propertiesIn(input.properties)
    if (typeof noted === 'string') return errors(400, noted)
    const change = { changedAt: now(), ...(started !== undefined && { startedAt: started }), ...(seconds !== undefined && { seconds: Math.floor(seconds / 60) * 60 }), ...(text !== undefined && { text }) }
    if (found) Object.assign(found, change)
    const one: Work = found ?? { id: nextId(), by: who, at: now(), startedAt: now(), seconds: 0, text: null, properties: noted, ...change }
    if (found) for (const [name, value] of noted) found.properties.set(name, value)
    else all.push(one)
    wrote({ key: ticket.key, what: 'work', said: inWords(one.seconds), by: who.name })
    return { status: found ? 200 : 201, body: this.workOf(ticket, one) }
  }

  private personFrom(value: unknown): JiraPerson | undefined { return [...this.inside.people.values()].find((one) => (this.inside.cloud ? one.accountId : one.username) === value) }
  private watch(request: SourceRequest, ticket: JiraTicket, who: JiraPerson): SourceAnswer {
    const { cloud, errors, may, sees, self, userOf, wrote } = this.inside
    if (!this.isOn.watching) return errors(404, 'Watching issues is currently disabled.')
    const all = this.setOf(this.watching, ticket, [ticket.by])
    if (request.method === 'GET') return { status: 200, body: { self: self(`/issue/${ticket.key}/watchers`), isWatching: all.has(who), watchCount: all.size, watchers: [...all].map((one) => userOf(one)) } }
    const isNew = request.method === 'POST'
    const said = isNew ? bodyOf(request) : request.url.searchParams.get(cloud ? 'accountId' : 'username')
    if (isNew && said === undefined) return errors(400, 'Invalid request payload. Refer to the REST API documentation and try again.')
    if (!isNew && said === null) return errors(400, `The ${cloud ? 'accountId' : 'username'} parameter is required.`)
    const person = typeof said === 'string' ? this.personFrom(said) : who
    if (person !== who && !may(who, 'MANAGE_WATCHERS')) return errors(cloud ? 403 : 401, `User '${who.name}' is not allowed to manage the watchers of the issue '${ticket.key}'.`)
    if (!person || (isNew && !sees(ticket.project, person))) return errors(404, `The user '${String(said)}' does not have permission to view this issue. This user will not be added to the watch list.`)
    if (isNew) all.add(person)
    else all.delete(person)
    wrote({ key: ticket.key, what: 'watch', said: `${isNew ? '+' : '-'}${person.name}`, by: who.name })
    return noContent
  }

  private notify(request: SourceRequest, ticket: JiraTicket, who: JiraPerson): SourceAnswer {
    const { cloud, errors, sees, wrote } = this.inside
    if (!this.isOn.mail) return errors(403, 'Outgoing mail is disabled, or no SMTP server is configured.')
    const { subject, textBody, to } = bodyOf(request) as { subject?: string; textBody?: string; to?: { assignee?: boolean; reporter?: boolean; watchers?: boolean; voters?: boolean; users?: Array<{ accountId?: string; name?: string }> } }
    if (to?.assignee && ticket.assignee === null) return errors(400, 'The issue is not assigned to anybody.')
    const named = (to?.users ?? []).map((one) => this.personFrom(cloud ? one.accountId : one.name))
    if (named.includes(undefined)) return errors(400, 'One of the users does not exist.')
    const all = new Set([...(to?.assignee ? [ticket.assignee!] : []), ...(to?.reporter ? [ticket.by] : []), ...(to?.watchers ? this.watchersOf(ticket) : []), ...(to?.voters ? this.setOf(this.votes, ticket) : []), ...(named as JiraPerson[])])
    all.delete(who)
    const reached = [...all].filter((one) => sees(ticket.project, one))
    if (reached.length === 0) return errors(400, 'No recipients were defined for notification.')
    this.notices.push({ issue: ticket.key, subject: subject ?? `(${ticket.key}) ${ticket.title}`, text: textBody ?? '', to: reached.map(({ email }) => email) })
    wrote({ key: ticket.key, what: 'notify', said: `${reached.length} people`, by: who.name })
    return noContent
  }

  // ── Versions and projects ──────────────────────────────────────────────────

  private projectSeen(id: string, who: JiraPerson): JiraProjectState | undefined {
    const found = this.inside.projects.get(id) ?? [...this.inside.projects.values()].find((one) => one.id === id)
    return found && this.inside.sees(found, who) ? found : undefined
  }
  private readonly noProject = (id: string): SourceAnswer => this.inside.errors(404, `No project could be found with ${/^\d+$/.test(id) ? 'id' : 'key'} '${id}'.`)
  private readonly versionOf = (one: JiraVersion): Body => ({
    self: this.inside.self(`/version/${one.id}`), id: one.id, ...(one.about !== '' && { description: one.about }), name: one.name, archived: one.isArchived, released: one.isReleased, ...(one.startsOn && { startDate: one.startsOn }), ...(one.releasedOn && { releaseDate: one.releasedOn }),
    ...(!one.isReleased && one.releasedOn && { overdue: Date.parse(one.releasedOn) < this.inside.now() - 86_400_000 }), projectId: Number(this.inside.projects.get(one.project)!.id),
  })
  private versionsOf({ url: { searchParams: q } }: SourceRequest, project: string, who: JiraPerson): SourceAnswer {
    const known = this.projectSeen(project, who)
    if (!known) return this.noProject(project)
    const [words, states] = this.inside.cloud ? [q.get('query')?.toLowerCase(), q.get('status')?.split(',')] : [undefined, undefined]
    const all = this.versions.filter((one) => one.project === known.key && (!words || `${one.name}\n${one.about}`.toLowerCase().includes(words)) && (!states || states.includes(one.isArchived ? 'archived' : one.isReleased ? 'released' : 'unreleased')))
    if (q.get('orderBy') === '-sequence') all.reverse()
    const [startAt, maxResults] = [count(q.get('startAt'), 0, Number.MAX_SAFE_INTEGER), count(q.get('maxResults'), 50, 50)]
    return { status: 200, body: { self: this.inside.self(`/project/${known.key}/version?maxResults=${maxResults}&startAt=${startAt}`), maxResults, startAt, total: all.length, isLast: startAt + maxResults >= all.length, values: all.slice(startAt, startAt + maxResults).map(this.versionOf) } }
  }
  private wrongVersion({ name, startDate, releaseDate }: Body, project: string, itself?: JiraVersion): Record<string, string> {
    const wrong: Record<string, string> = {}
    if (name !== undefined && (typeof name !== 'string' || name.trim() === '')) wrong.name = 'You must specify a valid version name'
    else if (typeof name === 'string' && name.length > 255) wrong.name = 'The version name is too long. It must be 255 characters or less.'
    else if (this.versions.some((one) => one !== itself && one.project === project && one.name.toLowerCase() === String(name).trim().toLowerCase())) wrong.name = 'A version with this name already exists in this project.'
    for (const [field, value] of Object.entries({ startDate, releaseDate })) if (value !== undefined && value !== null && value !== '' && !isDay(value)) wrong[field] = 'Please enter the date in the following format: yyyy-MM-dd'
    if (isDay(startDate ?? itself?.startsOn) && isDay(releaseDate ?? itself?.releasedOn) && String(startDate ?? itself?.startsOn) > String(releaseDate ?? itself?.releasedOn)) wrong.releaseDate = 'The start date must be before the release date.'
    return wrong
  }
  private makeVersion(request: SourceRequest, who: JiraPerson): SourceAnswer {
    const { may, fieldErrors, wrote } = this.inside
    const input = bodyOf(request) as Body
    const project = this.projectSeen(String(input.projectId ?? input.project), who)
    if (!project || !may(who, 'ADMINISTER_PROJECTS')) return this.noProject(String(input.projectId ?? input.project))
    const wrong = this.wrongVersion({ ...input, name: input.name ?? '' }, project.key)
    if (Object.keys(wrong).length > 0) return fieldErrors(wrong)
    const made = this.version(project.key, String(input.name).trim(), { about: String(input.description ?? ''), startsOn: (input.startDate as string | undefined) ?? null, releasedOn: (input.releaseDate as string | undefined) ?? null, isReleased: input.released === true, isArchived: input.archived === true })
    wrote({ key: made.id, what: 'version', said: `new ${made.name}`, by: who.name })
    return { status: 201, body: this.versionOf(made) }
  }
  /** Those that name the version and have no result yet. */
  unfixed = (version: JiraVersion): JiraTicket[] => [...this.inside.tickets.values()].filter((one) => one.project.key === version.project && one.fixVersions.includes(version.name) && one.resolution === null)
  private oneVersion(request: SourceRequest, id: string, isCount: boolean, who: JiraPerson): SourceAnswer {
    const { cloud, errors, fieldErrors, may, tellOf, change, wrote, self, tickets } = this.inside
    const found = this.versions.find((one) => one.id === id)
    if (!found || !this.projectSeen(found.project, who)) return errors(404, `Could not find version for id '${id}'`)
    if (request.method === 'GET') {
      if (!isCount) return { status: 200, body: this.versionOf(found) }
      const all = [...tickets.values()].filter((one) => one.project.key === found.project && one.fixVersions.includes(found.name))
      return { status: 200, body: { self: self(`/version/${id}`), issuesUnresolvedCount: this.unfixed(found).length, ...(cloud && { issuesCount: all.length }) } }
    }
    if (request.method !== 'PUT') return errors(405, 'Not in the fake')
    if (!may(who, 'ADMINISTER_PROJECTS')) return errors(cloud ? 400 : 403, 'You must have global or project administrator rights to modify versions.')
    const input = bodyOf(request) as Body
    const wrong = this.wrongVersion(input, found.project, found)
    if (Object.keys(wrong).length > 0) return fieldErrors(wrong)
    const target = typeof input.moveUnfixedIssuesTo === 'string' ? this.versions.find((one) => self(`/version/${one.id}`) === input.moveUnfixedIssuesTo) : undefined
    if (input.moveUnfixedIssuesTo !== undefined && (!target || target.project !== found.project || target.isArchived)) return fieldErrors({ moveUnfixedIssuesTo: 'The version to move the issues to does not exist.' })
    if (target && input.released === true) for (const ticket of this.unfixed(found)) change(ticket.key, { fixVersions: [...ticket.fixVersions.filter((name) => name !== found.name && name !== target.name), target.name], by: who })
    const [before, wasReleased] = [found.name, found.isReleased]
    const day = (value: unknown) => (isDay(value) ? value : null)
    Object.assign(found, { ...(input.name !== undefined && { name: String(input.name).trim() }), ...(input.description !== undefined && { about: String(input.description ?? '') }), ...(input.startDate !== undefined && { startsOn: day(input.startDate) }), ...(input.releaseDate !== undefined && { releasedOn: day(input.releaseDate) }), ...(typeof input.released === 'boolean' && { isReleased: input.released }), ...(typeof input.archived === 'boolean' && { isArchived: input.archived }) })
    if (found.name !== before) for (const ticket of tickets.values()) if (ticket.project.key === found.project) ticket.fixVersions = ticket.fixVersions.map((name) => (name === before ? found.name : name))
    if (found.isReleased && !wasReleased) tellOf('jira:version_released', { version: this.versionOf(found) })
    wrote({ key: id, what: 'version', said: Object.keys(input).join(' '), by: who.name })
    return { status: 200, body: this.versionOf(found) }
  }
  private deleteVersion(request: SourceRequest, id: string, who: JiraPerson): SourceAnswer {
    const { errors, fieldErrors, may, tickets, wrote } = this.inside
    const found = this.versions.find((one) => one.id === id)
    if (!found || !this.projectSeen(found.project, who) || !may(who, 'ADMINISTER_PROJECTS')) return errors(404, `Could not find version for id '${id}'`)
    const { moveFixIssuesTo } = bodyOf(request) as Body
    const target = moveFixIssuesTo === undefined ? undefined : this.versions.find((one) => one.id === String(moveFixIssuesTo) && one.project === found.project && one !== found)
    if (moveFixIssuesTo !== undefined && !target) return fieldErrors({ moveFixIssuesTo: 'The version to move the issues to does not exist.' })
    for (const ticket of tickets.values()) {
      if (ticket.project.key !== found.project || !ticket.fixVersions.includes(found.name)) continue
      ticket.fixVersions = [...new Set(ticket.fixVersions.flatMap((name) => (name !== found.name ? [name] : target ? [target.name] : [])))]
    }
    this.versions.splice(this.versions.indexOf(found), 1)
    wrote({ key: id, what: 'delete', said: `version ${found.name}`, by: who.name })
    return noContent
  }
  private results({ url: { searchParams: q } }: SourceRequest): SourceAnswer {
    const { cloud, self } = this.inside
    const all = ['Done', "Won't Do", 'Duplicate', 'Cannot Reproduce'].map((name, index) => ({ self: self(`/resolution/${10_000 + index}`), id: String(10_000 + index), description: '', ...(cloud && { iconUrl: '', default: false }), name }))
    if (!cloud) return { status: 200, body: all }
    const [startAt, maxResults] = [count(q.get('startAt'), 0, Number.MAX_SAFE_INTEGER), count(q.get('maxResults'), 50, 50)]
    return { status: 200, body: { self: self('/resolution/search'), startAt, maxResults, total: all.length, isLast: startAt + maxResults >= all.length, values: all.slice(startAt, startAt + maxResults) } }
  }

  private projectOf(project: JiraProjectState): Body {
    const { lead, about, assigneeType } = this.leads.get(project.key) ?? { lead: null, about: '', assigneeType: 'UNASSIGNED' }
    return { ...this.inside.projectOf(project), description: about, ...(lead && { lead: this.inside.userOf(lead) }), assigneeType, components: [], issueTypes: project.types.map((name) => ({ name, subtask: name === 'Sub-task' })), versions: this.versions.filter((one) => one.project === project.key).map(this.versionOf) }
  }
  private makeProject(request: SourceRequest, who: JiraPerson): SourceAnswer {
    const { cloud, errors, fieldErrors, projects, makeProject, self, wrote } = this.inside
    if (!who.admin) return errors(403, 'You are not authorized to create projects.')
    const input = bodyOf(request) as Body
    const [key, name] = [String(input.key ?? ''), String(input.name ?? '').trim()]
    const lead = this.personFrom(cloud ? input.leadAccountId : input.lead)
    const kinds = TEMPLATES[cloud ? 'cloud' : 'own']
    const wrong: Record<string, string> = {}
    if (!/^[A-Z][A-Z0-9_]{1,9}$/.test(key)) wrong.projectKey = 'Project keys must start with an uppercase letter, followed by one or more uppercase alphanumeric characters.'
    else if (projects.has(key)) wrong.projectKey = `Project '${projects.get(key)!.name}' uses this project key.`
    if (name.length < 2) wrong.projectName = 'You must specify a valid project name.'
    else if ([...projects.values()].some((one) => one.name.toLowerCase() === name.toLowerCase())) wrong.projectName = 'A project with that name already exists.'
    if (!lead) wrong.projectLead = 'You must specify a valid project lead.'
    const type = kinds[String(input.projectTemplateKey)]
    if (type === undefined) wrong.projectTemplateKey = 'The project template specified does not exist or is not accessible.'
    else if (!this.types.includes(type) || (input.projectTypeKey !== undefined && input.projectTypeKey !== type)) wrong.projectTypeKey = 'The project type is not accessible, or the template is not of this type.'
    if (Object.keys(wrong).length > 0) return fieldErrors(wrong)
    makeProject(key, name, { types: type === 'service_desk' ? ['Incident', 'Service request'] : ['Epic', 'Story', 'Bug', 'Task', 'Sub-task'], serviceDesk: type === 'service_desk' })
    this.leads.set(key, { lead: lead!, about: String(input.description ?? ''), assigneeType: String(input.assigneeType ?? 'UNASSIGNED') })
    if (type === 'software') this.board(`${key} board`, String(input.projectTemplateKey).includes('scrum') ? 'scrum' : 'kanban', [key])
    wrote({ key, what: 'project', said: `new ${name}`, by: who.name })
    const { id } = projects.get(key)!
    return { status: 201, body: { self: self(`/project/${id}`), id: Number(id), key } }
  }
  private changeProject(request: SourceRequest, id: string, who: JiraPerson): SourceAnswer {
    const { cloud, errors, fieldErrors, may, projects, wrote } = this.inside
    const project = this.projectSeen(id, who)
    if (!project) return this.noProject(id)
    if (!may(who, 'ADMINISTER_PROJECTS')) return errors(403, 'You do not have permission to edit this project.')
    const input = bodyOf(request) as Body
    const [name, said] = [input.name === undefined ? undefined : String(input.name).trim(), cloud ? input.leadAccountId : input.lead]
    const lead = said === undefined ? undefined : this.personFrom(said)
    if (name !== undefined && (name.length < 2 || [...projects.values()].some((one) => one !== project && one.name.toLowerCase() === name.toLowerCase()))) return fieldErrors({ projectName: name.length < 2 ? 'You must specify a valid project name.' : 'A project with that name already exists.' })
    if (said !== undefined && !lead) return fieldErrors({ projectLead: 'You must specify a valid project lead.' })
    if (name !== undefined) project.name = name
    // `/project/{key}` of the fake names the first person as the lead of each project that nobody has changed
    const before = this.leads.get(project.key) ?? { lead: [...this.inside.people.values()][0]!, about: '', assigneeType: 'UNASSIGNED' }
    this.leads.set(project.key, { lead: lead ?? before.lead, about: input.description === undefined ? before.about : String(input.description ?? ''), assigneeType: String(input.assigneeType ?? before.assigneeType) })
    wrote({ key: project.key, what: 'project', said: Object.keys(input).join(' '), by: who.name })
    return { status: 200, body: this.projectOf(project) }
  }

  /** With all that is in it. The boards that show nothing else go too. */
  private deleteProject(id: string, who: JiraPerson): SourceAnswer {
    const { errors, projects, tickets, byKey, wrote } = this.inside
    const project = this.projectSeen(id, who)
    if (!project || !who.admin) return project ? errors(403, 'You cannot delete this project as you are not a Jira administrator.') : this.noProject(id)
    const its = new Set([...tickets.values()].filter((one) => one.project === project))
    for (const { id: number, key } of its) { tickets.delete(number); byKey.delete(key) }
    for (const other of tickets.values()) other.links = other.links.filter(({ to }) => !its.has(to))
    const [gone, kept] = [new Set(this.boards.filter((one) => one.projects.every((key) => key === project.key)).map((one) => one.id)), <T>(all: T[], is: (one: T) => boolean) => void all.splice(0, all.length, ...all.filter(is))]
    kept(this.boards, (one) => !gone.has(one.id))
    for (const board of this.boards) board.projects = board.projects.filter((key) => key !== project.key)
    kept(this.sprints, ({ board }) => !gone.has(board))
    kept(this.versions, (one) => one.project !== project.key)
    this.leads.delete(project.key)
    projects.delete(project.key)
    wrote({ key: project.key, what: 'delete', said: 'project', by: who.name })
    return noContent
  }

  // ── What a person does without a program ───────────────────────────────────

  byHand(input: Body, by: JiraPerson): number {
    const { now, tellOf, byKey, change } = this.inside
    const day = (value: unknown) => (typeof value === 'string' ? Date.parse(value) : null)
    const known = (name: unknown): PlannedSprint => this.sprints.find((one) => one.name === name) ?? (() => { throw new BadCommand(`there is no sprint "${String(name)}"`) })()
    if (input.board !== undefined) {
      const board = this.boards.find(({ name }) => name === input.board)
      if (!board) throw new BadCommand(`there is no board "${String(input.board)}"`)
      return this.sprint(board, String(input.name), { startsAt: day(input.starts), endsAt: day(input.ends) }).id
    }
    const sprint = known(input.sprint)
    const move = (key: string, to: PlannedSprint | null) => {
      const ticket = byKey.get(key)
      if (!ticket) throw new BadCommand(`${key} is not there`)
      change(key, { sprints: [...ticket.sprints.filter(({ state = 'active' }) => state === 'closed'), ...(to ? [to] : [])], by })
    }
    if (typeof input.name === 'string') sprint.name = input.name
    if (Array.isArray(input.issues)) for (const key of input.issues) move(String(key), sprint)
    if (input.state === 'active' || input.state === 'closed') {
      const left = [...this.inside.tickets.values()].filter((one) => one.sprints.includes(sprint) && !this.inside.isDone(one))
      Object.assign(sprint, { state: input.state, startsAt: sprint.startsAt ?? now(), endsAt: sprint.endsAt ?? now() + 14 * 86_400_000, ...(input.state === 'closed' && { closedAt: now() }) })
      if (input.state === 'closed') for (const { key } of left) move(key, input.to === undefined || input.to === '' ? null : known(input.to))
      tellOf(input.state === 'active' ? 'sprint_started' : 'sprint_closed', { sprint: this.sprintOf(sprint) })
    }
    return sprint.id
  }
  versionByHand({ project, name, released, archived, day, issues }: Body): string {
    const { projects, byKey, change, tellOf } = this.inside
    if (!projects.has(String(project))) throw new BadCommand(`there is no project ${String(project)}`)
    const found = this.versions.find((one) => one.project === project && one.name === name) ?? this.version(String(project), String(name))
    const wasReleased = found.isReleased
    Object.assign(found, { ...(released !== undefined && { isReleased: released === true }), ...(archived !== undefined && { isArchived: archived === true }), ...(isDay(day) && { releasedOn: day }) })
    if (Array.isArray(issues)) for (const key of issues) change(String(key), { fixVersions: [...new Set([...byKey.get(String(key))!.fixVersions, found.name])] })
    if (found.isReleased && !wasReleased) tellOf('jira:version_released', { version: this.versionOf(found) })
    return found.id
  }
  workByHand(key: string, minutes: number, text: JiraText | null, by: JiraPerson): string {
    const one: Work = { id: this.inside.nextId(), by, at: this.inside.now(), changedAt: this.inside.now(), startedAt: this.inside.now(), seconds: minutes * 60, text, properties: new Map() }
    this.worksOf(this.inside.byKey.get(key)!).push(one)
    return one.id
  }

  // ── What a test reads ──────────────────────────────────────────────────────

  state(): Body {
    const { tickets } = this.inside
    return {
      boards: this.boards, sprints: this.sprints.map((one) => ({ ...one, issues: this.ranked([...tickets.values()].filter(({ sprints }) => sprints.includes(one))).map(({ key }) => key) })), versions: this.versions,
      work: [...tickets.values()].flatMap((ticket) => this.worksOf(ticket).map(({ id, by, seconds, startedAt }) => ({ id, issue: ticket.key, by: by.name, minutes: seconds / 60, startedAt: new Date(startedAt).toISOString() }))),
      links: [...tickets.values()].flatMap((ticket) => ticket.links.filter(({ outward }) => outward).map(({ id, type, to }) => ({ id, type, from: ticket.key, to: to.key }))), pages: [...tickets.values()].flatMap((ticket) => this.pagesOf(ticket).map(({ id, object }) => ({ id, issue: ticket.key, url: object.url }))),
      watchers: Object.fromEntries([...tickets.values()].map((ticket) => [ticket.key, this.watchersOf(ticket).map(({ name }) => name)])), notices: this.notices,
      projects: [...this.inside.projects.values()].map(({ key, name }) => ({ key, name, about: this.leads.get(key)?.about ?? '', lead: this.leads.get(key)?.lead?.name ?? null })),
    }
  }
}
