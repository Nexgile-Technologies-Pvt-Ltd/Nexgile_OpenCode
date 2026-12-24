/**
 * The four processes of Azure DevOps as the made-up one has them (JSY-4, #1093): their types of work items with states,
 * ways between them, categories and fields.
 *
 * Read on 23 December 2026: the types, fields and ways of Agile from the example of
 * https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-item-types/list, the states and their categories of all four from
 * https://learn.microsoft.com/en-us/azure/devops/boards/work-items/workflow-and-state-categories, the types from the page of
 * each process. Not documented, and so decided here: the ways of the other three (each state leads to each other one, and a
 * removed work item only back to the first).
 */
export type AzureProcess = 'Agile' | 'Scrum' | 'CMMI' | 'Basic'
export type AzureCategory = 'Proposed' | 'InProgress' | 'Resolved' | 'Completed' | 'Removed'

export interface FakeType {
  name: string
  reference: string
  states: Array<{ name: string; category: AzureCategory }>
  /** What each state leads to, by name; each other one without it. */
  ways?: Record<string, string[]>
  fields: string[]
  /** Reference names of the categories it is in. */
  categories: string[]
}

export const FIELD = {
  title: 'System.Title', description: 'System.Description', state: 'System.State', reason: 'System.Reason', type: 'System.WorkItemType', assignee: 'System.AssignedTo', tags: 'System.Tags', history: 'System.History', project: 'System.TeamProject',
  area: 'System.AreaPath', iteration: 'System.IterationPath', parent: 'System.Parent', comments: 'System.CommentCount', createdAt: 'System.CreatedDate', createdBy: 'System.CreatedBy', changedAt: 'System.ChangedDate', changedBy: 'System.ChangedBy',
  stateChangedAt: 'Microsoft.VSTS.Common.StateChangeDate', closedAt: 'Microsoft.VSTS.Common.ClosedDate', resolvedReason: 'Microsoft.VSTS.Common.ResolvedReason', priority: 'Microsoft.VSTS.Common.Priority', acceptance: 'Microsoft.VSTS.Common.AcceptanceCriteria', severity: 'Microsoft.VSTS.Common.Severity',
  steps: 'Microsoft.VSTS.TCM.ReproSteps', systemInfo: 'Microsoft.VSTS.TCM.SystemInfo', foundIn: 'Microsoft.VSTS.Build.FoundIn', points: 'Microsoft.VSTS.Scheduling.StoryPoints', effort: 'Microsoft.VSTS.Scheduling.Effort', size: 'Microsoft.VSTS.Scheduling.Size',
  due: 'Microsoft.VSTS.Scheduling.DueDate', target: 'Microsoft.VSTS.Scheduling.TargetDate', start: 'Microsoft.VSTS.Scheduling.StartDate', finish: 'Microsoft.VSTS.Scheduling.FinishDate',
} as const

/** Reference name → name and type, as `_apis/wit/fields` has them. */
export const FIELDS: Readonly<Record<string, readonly [string, string]>> = {
  'System.Id': ['ID', 'integer'], 'System.Rev': ['Rev', 'integer'], [FIELD.title]: ['Title', 'string'], [FIELD.description]: ['Description', 'html'], [FIELD.state]: ['State', 'string'], [FIELD.reason]: ['Reason', 'string'], [FIELD.type]: ['Work Item Type', 'string'],
  [FIELD.assignee]: ['Assigned To', 'string'], [FIELD.tags]: ['Tags', 'plainText'], [FIELD.history]: ['History', 'history'], [FIELD.project]: ['Team Project', 'string'], [FIELD.area]: ['Area Path', 'treePath'], [FIELD.iteration]: ['Iteration Path', 'treePath'], [FIELD.parent]: ['Parent', 'integer'],
  [FIELD.comments]: ['Comment Count', 'integer'], [FIELD.createdAt]: ['Created Date', 'dateTime'], [FIELD.createdBy]: ['Created By', 'string'], [FIELD.changedAt]: ['Changed Date', 'dateTime'], [FIELD.changedBy]: ['Changed By', 'string'],
  [FIELD.stateChangedAt]: ['State Change Date', 'dateTime'], [FIELD.closedAt]: ['Closed Date', 'dateTime'], [FIELD.resolvedReason]: ['Resolved Reason', 'string'], [FIELD.priority]: ['Priority', 'integer'], [FIELD.acceptance]: ['Acceptance Criteria', 'html'], [FIELD.severity]: ['Severity', 'string'],
  [FIELD.steps]: ['Repro Steps', 'html'], [FIELD.systemInfo]: ['System Info', 'html'], [FIELD.foundIn]: ['Found In', 'string'], [FIELD.points]: ['Story Points', 'double'], [FIELD.effort]: ['Effort', 'double'], [FIELD.size]: ['Size', 'double'],
  [FIELD.due]: ['Due Date', 'dateTime'], [FIELD.target]: ['Target Date', 'dateTime'], [FIELD.start]: ['Start Date', 'dateTime'], [FIELD.finish]: ['Finish Date', 'dateTime'],
}

/** The fields that every type has, also one that a customer made. */
export const COMMON: string[] = Object.keys(FIELDS).filter((f) => f.startsWith('System.') && f !== FIELD.parent).concat(FIELD.parent, FIELD.stateChangedAt, FIELD.closedAt, FIELD.priority)
const s = (category: AzureCategory, ...names: string[]) => names.map((name) => ({ name, category }))
const OWN = 'Microsoft.VSTS.WorkItemTypes.'
const type = (name: string, states: FakeType['states'], fields: string[], categories: string[], ways?: FakeType['ways'], own = name.replaceAll(' ', '')): FakeType => ({ name, reference: OWN + own, states, fields: [...COMMON, ...fields], categories: categories.map((c) => `Microsoft.${c}Category`), ...(ways ? { ways } : {}) })

/** Tests, reviews of code and feedback, which every process has. */
const TOOLS = (): FakeType[] => {
  const closed = (category: AzureCategory, name: string) => [...s(category, name), ...s('Completed', 'Closed')]
  return [
    type('Test Case', [...s('Proposed', 'Design'), ...s('InProgress', 'Ready'), ...s('Completed', 'Closed')], [], ['TestCase']),
    type('Test Plan', [...s('InProgress', 'Active'), ...s('Completed', 'Inactive')], [], ['TestPlan', 'Hidden']),
    type('Test Suite', [...s('InProgress', 'In Planning', 'In Progress'), ...s('Completed', 'Completed')], [], ['TestSuite', 'Hidden']),
    type('Shared Steps', closed('InProgress', 'Active'), [], ['SharedStep', 'Hidden'], undefined, 'SharedStep'),
    type('Shared Parameter', [...s('InProgress', 'Active'), ...s('Completed', 'Inactive')], [], ['SharedParameter', 'Hidden']),
    type('Code Review Request', closed('InProgress', 'Requested'), [], ['CodeReviewRequest', 'Hidden'], { Requested: ['Closed'], Closed: [] }),
    type('Code Review Response', [...s('InProgress', 'Requested', 'Accepted'), ...s('Completed', 'Closed')], [], ['CodeReviewResponse', 'Hidden']),
    type('Feedback Request', closed('InProgress', 'Active'), [], ['FeedbackRequest', 'Hidden']),
    type('Feedback Response', closed('InProgress', 'Active'), [], ['FeedbackResponse', 'Hidden']),
  ]
}

const BUG = [FIELD.steps, FIELD.systemInfo, FIELD.severity, FIELD.foundIn, FIELD.resolvedReason]

export const PROCESSES: Readonly<Record<AzureProcess, () => FakeType[]>> = {
  Agile() {
    const plan = [...s('Proposed', 'New'), ...s('InProgress', 'Active', 'Resolved'), ...s('Completed', 'Closed'), ...s('Removed', 'Removed')]
    const ways = { New: ['Removed', 'Closed', 'Resolved', 'Active'], Active: ['Removed', 'Closed', 'Resolved', 'New'], Resolved: ['Removed', 'Closed', 'Active', 'New'], Closed: ['Resolved', 'Active', 'New'], Removed: ['New'] }
    return [
      type('Epic', plan, [FIELD.start, FIELD.target, FIELD.effort, FIELD.resolvedReason], ['Epic'], ways),
      type('Feature', plan, [FIELD.start, FIELD.target, FIELD.effort, FIELD.resolvedReason], ['Feature'], ways),
      type('User Story', plan, [FIELD.acceptance, FIELD.points, FIELD.start, FIELD.finish, FIELD.resolvedReason], ['Requirement'], ways),
      type('Bug', [...s('Proposed', 'New'), ...s('InProgress', 'Active'), ...s('Resolved', 'Resolved'), ...s('Completed', 'Closed')], [...BUG, FIELD.points], ['Bug', 'Requirement'], { New: ['Closed', 'Resolved', 'Active'], Active: ['Closed', 'Resolved', 'New'], Resolved: ['Closed', 'Active', 'New'], Closed: ['Resolved', 'Active', 'New'] }),
      type('Task', [...s('Proposed', 'New'), ...s('InProgress', 'Active'), ...s('Completed', 'Closed'), ...s('Removed', 'Removed')], [FIELD.start, FIELD.finish], ['Task'], { New: ['Removed', 'Closed', 'Active'], Active: ['Removed', 'Closed', 'New'], Closed: ['Active', 'New'], Removed: ['New'] }),
      type('Issue', [...s('InProgress', 'Active'), ...s('Completed', 'Closed')], [FIELD.due], ['Issue'], { Active: ['Closed'], Closed: ['Active'] }),
      ...TOOLS(),
    ]
  },
  Scrum() {
    const portfolio = [...s('Proposed', 'New'), ...s('InProgress', 'In Progress'), ...s('Completed', 'Done'), ...s('Removed', 'Removed')]
    const backlog = [...s('Proposed', 'New', 'Approved'), ...s('InProgress', 'Committed'), ...s('Completed', 'Done'), ...s('Removed', 'Removed')]
    return [
      type('Epic', portfolio, [FIELD.acceptance, FIELD.effort, FIELD.start, FIELD.target], ['Epic']),
      type('Feature', portfolio, [FIELD.acceptance, FIELD.effort, FIELD.start, FIELD.target], ['Feature']),
      type('Product Backlog Item', backlog, [FIELD.acceptance, FIELD.effort], ['Requirement']),
      type('Bug', backlog, [...BUG, FIELD.acceptance, FIELD.effort], ['Bug', 'Requirement']),
      type('Task', [...s('Proposed', 'To Do'), ...s('InProgress', 'In Progress'), ...s('Completed', 'Done'), ...s('Removed', 'Removed')], [], ['Task']),
      type('Impediment', [...s('InProgress', 'Open'), ...s('Completed', 'Closed')], [], ['Issue']),
      ...TOOLS(),
    ]
  },
  CMMI() {
    const plan = [...s('Proposed', 'Proposed'), ...s('InProgress', 'Active', 'Resolved'), ...s('Completed', 'Closed')]
    const problem = [...s('Proposed', 'Proposed'), ...s('InProgress', 'Active'), ...s('Resolved', 'Resolved'), ...s('Completed', 'Closed')]
    return [
      type('Epic', plan, [FIELD.effort, FIELD.start, FIELD.target], ['Epic']),
      type('Feature', plan, [FIELD.effort, FIELD.start, FIELD.target], ['Feature']),
      type('Requirement', plan, [FIELD.size, FIELD.start, FIELD.finish], ['Requirement']),
      type('Bug', problem, [...BUG, FIELD.size], ['Bug', 'Requirement']),
      type('Change Request', problem, [], []),
      type('Issue', problem, [FIELD.due], ['Issue']),
      type('Review', problem.slice(1), [], []),
      type('Risk', problem, [], []),
      type('Task', plan, [FIELD.start, FIELD.finish], ['Task']),
      ...TOOLS(),
    ]
  },
  Basic() {
    const all = [...s('Proposed', 'To Do'), ...s('InProgress', 'Doing'), ...s('Completed', 'Done')]
    return [
      type('Epic', all, [FIELD.effort, FIELD.start, FIELD.target], ['Epic']),
      type('Issue', all, [FIELD.effort, FIELD.start, FIELD.target], ['Requirement']),
      type('Task', all, [FIELD.start, FIELD.target], ['Task']),
      ...TOOLS(),
    ]
  },
}

/** What is said for a state when nobody picked a reason. Azure DevOps has words of its own for most of them. */
export const REASONS: Readonly<Record<string, string>> = { New: 'New', Proposed: 'New', 'To Do': 'Added to backlog', Active: 'Implementation started', Doing: 'Started', 'In Progress': 'Work started', Committed: 'Commitment made by the team', Approved: 'Approved by the Product Owner', Resolved: 'Code complete and unit tests pass', Closed: 'Acceptance tests pass', Done: 'Work finished', Removed: 'Removed from the backlog' }
