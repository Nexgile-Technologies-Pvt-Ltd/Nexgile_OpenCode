/** The trackers that tickets can live in, and what an epic, a story and a task usually are in each. */
import { isTrackerKind, ticketKindOf, type KnowledgeConnection, type TrackerConnectionKind, type WorkItemTicketKind } from '@nexgile/platform-client'

export interface TrackerHome {
  kind: WorkItemTicketKind
  name: string
  hint: string
  /** The kind of connection that its form starts with. */
  connects: TrackerConnectionKind
  /** "Epic becomes" with the type there, and so on, as the server proposes them (`trackers/levels/rules.ts`). */
  levels: ReadonlyArray<readonly [level: string, type: string]>
}
const levels = (epic: string, story: string, task: string): TrackerHome['levels'] => [
  ['specs.trackers.where.epic', epic],
  ['specs.trackers.where.story', story],
  ['specs.trackers.where.task', task],
]

export const TRACKER_HOMES: readonly TrackerHome[] = [
  {
    kind: 'jira', name: 'specs.trackers.where.jiraName', hint: 'specs.trackers.where.jira', connects: 'jira_cloud',
    levels: levels('specs.trackers.where.type.epic', 'specs.trackers.where.type.story', 'specs.trackers.where.type.subtask'),
  },
  {
    kind: 'azure_devops', name: 'specs.trackers.where.azureDevOpsName', hint: 'specs.trackers.where.azureDevOps', connects: 'azure_devops',
    levels: levels('specs.trackers.where.type.feature', 'specs.trackers.where.type.userStory', 'specs.trackers.where.type.task'),
  },
  {
    kind: 'github', name: 'specs.trackers.where.githubName', hint: 'specs.trackers.where.github', connects: 'github_issues',
    levels: levels('specs.trackers.where.type.issueWithSubIssues', 'specs.trackers.where.type.feature', 'specs.trackers.where.type.task'),
  },
  {
    kind: 'gitlab', name: 'specs.trackers.where.gitlabName', hint: 'specs.trackers.where.gitlab', connects: 'gitlab_issues',
    levels: levels('specs.trackers.where.type.epic', 'specs.trackers.where.type.issue', 'specs.trackers.where.type.task'),
  },
  {
    kind: 'linear', name: 'specs.trackers.where.linearName', hint: 'specs.trackers.where.linear', connects: 'linear',
    levels: levels('specs.trackers.where.type.issueWithSubIssues', 'specs.trackers.where.type.issue', 'specs.trackers.where.type.subIssue'),
  },
]

/** Those to choose from. `linear`: whether it can be connected (`cloud.ticket_agents`); one that is connected stays when that is turned off. */
export const homesToChoose = (linear: boolean, connected?: ReadonlySet<WorkItemTicketKind> | null): readonly TrackerHome[] => TRACKER_HOMES.filter((home) => home.kind !== 'linear' || linear || connected?.has('linear') === true)

/** The trackers that the organisation has a connection to, whatever its state: a project is chosen, or the reason said, there. */
export const connectedHomes = (connections: ReadonlyArray<Pick<KnowledgeConnection, 'kind'>>): ReadonlySet<WorkItemTicketKind> =>
  new Set(connections.filter((c) => isTrackerKind(c.kind)).map((c) => ticketKindOf(c.kind)))
