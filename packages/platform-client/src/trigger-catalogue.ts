/**
 * AUT-2: everything that can start work by itself, in one list for both products: an automation of a Specs project (`automations.ts`) and a
 * task of a Cowork workspace (`schemas/task-triggers.ts`). The editors of both make their choices from it, a run is told from it what a start
 * was, and the guide's table (docs/cloud/start-a-task.md) is made of it.
 *
 * An entry says to which group it belongs, which systems it hears from, which products have it, what it can be narrowed by, and what a run gets
 * of it as `{{event.<name>}}`, with a made-up example of each. Whatever a product does not have has its reason in `LEFT_OUT`.
 */
import type { AutomationTriggerType } from './automations.ts'
import { GIT_PLACES, NOT_AT, REPOSITORY_EVENT_TYPES, type GitPlace, type RepositoryEventType } from './repository-events.ts'

export const TRIGGER_GROUPS = ['time', 'outside', 'messages', 'numbers', 'alarms', 'tickets', 'code', 'documents', 'work', 'tests', 'approvals'] as const
export type TriggerGroup = (typeof TRIGGER_GROUPS)[number]
export const TRIGGER_PRODUCTS = ['specs', 'cowork'] as const
export type TriggerProduct = (typeof TRIGGER_PRODUCTS)[number]
/** The systems of a team that a start can come from. Ours are none of them. */
export const TRIGGER_SYSTEMS = ['alertmanager', 'grafana', 'sentry', 'datadog', 'pagerduty', 'jira', 'azure_boards', 'linear', 'github', 'gitlab', 'azure_devops', 'bitbucket', 'slack', 'teams'] as const
export type TriggerSystem = (typeof TRIGGER_SYSTEMS)[number]

/** What only a task of Cowork has besides the triggers of Specs. `address` and `github_event` are set on the task itself. */
export const COWORK_ONLY_TRIGGER_TYPES = ['address', 'github_event', 'chat_message', 'chat_marked', 'number_watched', 'alarm', 'ticket_labeled', 'ticket_assigned', 'ticket_status', ...REPOSITORY_EVENT_TYPES] as const
export type TriggerType = AutomationTriggerType | (typeof COWORK_ONLY_TRIGGER_TYPES)[number]

export interface TriggerEntry {
  group: TriggerGroup
  systems: readonly TriggerSystem[]
  products: readonly TriggerProduct[]
  /** What happened, for the words of a run, which are English. */
  words: string
  /** The settings that narrow it, by their names. */
  filters: readonly string[]
  /** What a run gets, by name, as a made-up event has it. */
  example: Readonly<Record<string, string | number | boolean>>
}

const BOTH = ['specs', 'cowork'] as const
const COWORK = ['cowork'] as const
const ALARM_SYSTEMS = ['alertmanager', 'grafana', 'sentry', 'datadog', 'pagerduty'] as const
const TICKET_SYSTEMS = ['jira', 'azure_boards', 'github', 'gitlab', 'linear'] as const
const CODE_SYSTEMS = ['github', 'gitlab', 'azure_devops', 'bitbucket'] as const

const PROJECT = { project: 'Shop', link: 'https://nexgile.example/o/acme/specs/p/shop' }
const DOCUMENT = { title: 'Refunds without a form', kind: 'requirements', document: '0197a1b2-0000-7000-8000-000000000001', ...PROJECT }
const FILE = { title: 'Opening hours of the shops.pdf', file: '0197a1b2-0000-7000-8000-000000000002', ...PROJECT }
const ITEM = { key: 'SHOP-12', title: 'Customers get no receipt', type: 'bug', status: 'ready', labels: 'error, checkout', ...PROJECT }
const TICKET = {
  key: 'SHOP-418', title: 'Checkout answers 500', type: 'Bug', status: 'To Do', labels: 'error, checkout', assignee: 'Mia Member', priority: 'High', reporter: 'Eddie Editor',
  text: 'Since this morning some customers cannot pay.', system: 'jira', tracker: 'Web shop', link: 'https://tickets.example/browse/SHOP-418',
}
const MESSAGE = {
  title: 'Checkout answers 500 since the release', text: 'Checkout answers 500 since the release. It happens with every gift card.', author: 'Mia Member', channel: 'support', system: 'slack',
  written: '2026-12-30T10:41:00.000Z', files: 'checkout.png', link: 'https://acme.example/archives/C0SUPPORT/p1798627260000100',
}
const REPOSITORY = { repository: 'acme/shop-app', host: 'gitlab' }
const REQUEST = {
  title: 'Send receipts by email', number: 42, author: 'mia', text: 'Customers asked for it.', head: 'receipts', base: 'main', commit: '4f1c0a9d2b7e8f3a6c5d4e3f2a1b0c9d8e7f6a5b', labels: 'checkout',
  draft: false, link: 'https://git.example/acme/shop-app/-/merge_requests/42',
}
const COMMENT = { title: REQUEST.title, number: REQUEST.number, author: 'eddie', text: 'Agent, please add a test for this.', on: 'pull_request', link: `${REQUEST.link}#note_311` }
const ISSUE = { title: 'Receipts are missing', number: 17, author: 'mia', text: 'Since Monday no receipt comes.', labels: 'error', link: 'https://git.example/acme/shop-app/-/issues/17' }
const CASE = { case: 'TC-7', title: 'Pay with a gift card', ...PROJECT }
const PHASE = { phase: 'requirements', title: 'Refunds without a form', spec: '0197a1b2-0000-7000-8000-000000000003', ...PROJECT }

/** The systems of the places: both products of Bitbucket are one system. */
const SYSTEM_OF: Readonly<Record<GitPlace, TriggerSystem>> = { github: 'github', gitlab: 'gitlab', azure_devops: 'azure_devops', bitbucket_cloud: 'bitbucket', bitbucket_server: 'bitbucket' }
function ofRepository(type: RepositoryEventType, words: string, example: TriggerEntry['example']): TriggerEntry {
  const places = GIT_PLACES.filter((place) => !NOT_AT[type]?.includes(place))
  return { group: 'code', systems: [...new Set(places.map((place) => SYSTEM_OF[place]))], products: COWORK, words, filters: ['filters', 'requireWriteAccess'], example: { ...example, ...REPOSITORY } }
}

export const TRIGGER_CATALOGUE: Readonly<Record<TriggerType, TriggerEntry>> = {
  schedule: { group: 'time', systems: [], products: BOTH, words: 'its schedule', filters: ['cron', 'timezone'], example: {} },
  once: { group: 'time', systems: [], products: BOTH, words: 'its one time', filters: ['runAt'], example: {} },
  address: { group: 'outside', systems: [], products: COWORK, words: "a message to the task's address", filters: [], example: { title: 'Checkout answers 500' } },
  chat_message: {
    group: 'messages', systems: ['slack', 'teams'], products: COWORK, words: 'a message in a channel with a word', filters: ['words', 'programs', 'replies'], example: MESSAGE,
  },
  chat_marked: {
    group: 'messages', systems: ['slack'], products: COWORK, words: 'a message in a channel that somebody marked', filters: ['marks', 'words'], example: { ...MESSAGE, mark: 'bug', markedBy: 'Eddie Editor' },
  },
  number_watched: {
    group: 'numbers', systems: [], products: COWORK, words: 'a watched number of the company map that is not as it should be', filters: [],
    example: {
      title: 'Deliveries on time', entry: 'number/deliveries-on-time', rule: 'under', value: '93.1', unit: '%', limit: '95', before: '95.6', from: '2026-12-24', to: '2026-12-30', sources: 'ERP', lookedAt: '2026-12-31T06:00:00.000Z',
      link: 'https://nexgile.example/o/acme/map/entries?entry=number%2Fdeliveries-on-time',
    },
  },
  alarm: {
    group: 'alarms', systems: ALARM_SYSTEMS, products: COWORK, words: 'an alarm of a monitoring tool',
    filters: ['tools', 'severities', 'services', 'environments', 'words', 'onlyNew'],
    example: {
      title: 'Checkout answers 500', tool: 'grafana', severity: 'critical', service: 'checkout', environment: 'production', text: '38 of 200 requests failed in 5 minutes.', state: 'firing', times: 1,
      began: '2026-12-30T10:41:00.000Z', feedback: 'FB-31', alarmLink: 'https://grafana.example/d/checkout', ...PROJECT,
    },
  },
  ticket_labeled: { group: 'tickets', systems: TICKET_SYSTEMS, products: COWORK, words: 'a ticket that got a label', filters: ['labels', 'types', 'words'], example: { ...TICKET, label: 'error' } },
  ticket_assigned: { group: 'tickets', systems: TICKET_SYSTEMS, products: COWORK, words: 'a ticket that was assigned', filters: ['people', 'types', 'words'], example: TICKET },
  ticket_status: {
    group: 'tickets', systems: TICKET_SYSTEMS, products: COWORK, words: 'a ticket whose status changed', filters: ['to', 'from', 'types', 'words'], example: { ...TICKET, status: 'In Progress', statusBefore: 'To Do' },
  },
  code_push: {
    group: 'code', systems: CODE_SYSTEMS, products: BOTH, words: 'a push to a repository', filters: ['branches', 'releaseBranches', 'linkedFilesOnly'],
    example: {
      title: 'shop-app: push to main', repository: 'acme/shop-app', branch: 'main', commit: '4f1c0a9d2b7e8f3a6c5d4e3f2a1b0c9d8e7f6a5b', before: '9b8a7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b', files: 'src/checkout.ts, src/receipt.ts',
      host: 'github',
    },
  },
  github_event: { group: 'code', systems: ['github'], products: COWORK, words: 'an event of GitHub', filters: ['event', 'filters', 'requireWriteAccess'], example: { title: 'Receipts by email' } },
  pr_opened: ofRepository('pr_opened', 'a pull request (at GitLab: a merge request) that was opened', REQUEST),
  pr_updated: ofRepository('pr_updated', 'new commits in a pull request', REQUEST),
  pr_merged: ofRepository('pr_merged', 'a merged pull request', REQUEST),
  pr_draft: ofRepository('pr_draft', 'a pull request that became a draft', { ...REQUEST, draft: true }),
  review_given: ofRepository('review_given', 'a review of a pull request', { ...REQUEST, author: 'eddie', result: 'changes_requested', text: 'Who tests the empty basket?' }),
  comment_written: ofRepository('comment_written', 'a comment on a pull request or an issue', COMMENT),
  ci_finished: ofRepository('ci_finished', 'checks (a pipeline, a build) that finished', {
    title: 'Pipeline failed on main', name: 'test and build', result: 'failed', branch: 'main', commit: '4f1c0a9d2b7e8f3a6c5d4e3f2a1b0c9d8e7f6a5b', author: 'mia', number: 318,
    link: 'https://git.example/acme/shop-app/-/pipelines/318',
  }),
  release_published: ofRepository('release_published', 'a published release', {
    title: 'Release 4.2', tag: 'v4.2.0', text: 'Receipts by email.', author: 'mia', link: 'https://git.example/acme/shop-app/-/releases/v4.2.0',
  }),
  deployment_finished: ofRepository('deployment_finished', 'a deployment that finished', {
    title: 'production: passed', environment: 'production', result: 'passed', branch: 'main', commit: '4f1c0a9d2b7e8f3a6c5d4e3f2a1b0c9d8e7f6a5b', author: 'mia', link: 'https://git.example/acme/shop-app/-/environments/3',
  }),
  issue_opened: ofRepository('issue_opened', 'an issue that was opened', ISSUE),
  issue_labeled: ofRepository('issue_labeled', 'an issue that got a label', { ...ISSUE, label: 'error' }),
  document_created: { group: 'documents', systems: [], products: BOTH, words: 'a new document in Specs', filters: ['kinds'], example: DOCUMENT },
  document_edited: { group: 'documents', systems: [], products: BOTH, words: 'a new version of a document in Specs', filters: ['kinds', 'quietMinutes'], example: DOCUMENT },
  knowledge_file_added: { group: 'documents', systems: [], products: BOTH, words: 'a new file of Knowledge', filters: [], example: FILE },
  knowledge_file_changed: { group: 'documents', systems: [], products: BOTH, words: 'a new version of a file of Knowledge', filters: [], example: FILE },
  work_item_created: { group: 'work', systems: [], products: BOTH, words: 'a new work item', filters: ['specId', 'labels'], example: ITEM },
  work_item_labeled: { group: 'work', systems: [], products: BOTH, words: 'a work item that got a label', filters: ['labels', 'specId', 'phaseId', 'itemTypes'], example: { ...ITEM, label: 'error' } },
  work_item_status: { group: 'work', systems: [], products: BOTH, words: 'a work item whose status changed', filters: ['to', 'from'], example: { ...ITEM, statusTo: 'ready', statusFrom: 'backlog' } },
  feedback_created: { group: 'work', systems: [], products: BOTH, words: 'new feedback', filters: ['themeId'], example: { feedback: 'FB-31', title: 'The receipt never comes', text: 'I paid three days ago and never got a receipt.', ...PROJECT } },
  test_case_created: { group: 'tests', systems: [], products: BOTH, words: 'a new test case', filters: [], example: CASE },
  test_case_edited: { group: 'tests', systems: [], products: BOTH, words: 'a changed test case', filters: ['quietMinutes'], example: CASE },
  test_run_completed: {
    group: 'tests', systems: [], products: BOTH, words: 'a run of tests that ended', filters: ['failedOnly'],
    example: { title: 'Release 4.2', testRunId: '0197a1b2-0000-7000-8000-000000000004', pass: 41, fail: 2, blocked: 0, skipped: 1, untested: 0, invalid: 0, ...PROJECT },
  },
  bug_reported: { group: 'tests', systems: [], products: BOTH, words: 'a bug that a test found', filters: [], example: { bug: 'BUG-9', title: 'The gift card is charged twice', text: 'Pay with a gift card and press Pay twice.', ...PROJECT } },
  review_requested: { group: 'approvals', systems: [], products: BOTH, words: 'a phase of a spec that waits for a review', filters: ['phases'], example: PHASE },
  phase_approved: { group: 'approvals', systems: [], products: BOTH, words: 'an approved phase of a spec', filters: ['phases'], example: PHASE },
  phase_reopened: { group: 'approvals', systems: [], products: BOTH, words: 'an approved phase of a spec that is open again', filters: ['phases'], example: PHASE },
  release_frozen: { group: 'approvals', systems: [], products: BOTH, words: 'a frozen release', filters: [], example: { title: 'Release 4.2', documents: 12, openPoints: 0, unapprovedPhases: 0, ...PROJECT } },
}
export const TRIGGER_TYPES = Object.keys(TRIGGER_CATALOGUE) as TriggerType[]

/** Why a product does not have a trigger that the other one has. */
export const LEFT_OUT: Readonly<Partial<Record<TriggerType, string>>> = {
  address: 'An automation of Specs is started by what happens in its project. What another tool sends comes in as feedback or as an alarm, and starts it from there.',
  github_event: 'An automation of Specs starts at a push. The other events of a pull request reach it through the work items and the tests that the pull request belongs to.',
  chat_message: 'A project of Specs belongs to no channel. A task that listens there can write a work item or feedback, which starts an automation.',
  chat_marked: 'A project of Specs belongs to no channel. A task that listens there can write a work item or feedback, which starts an automation.',
  number_watched: 'A watch belongs to one person, and a project of Specs has no numbers of the company map. A task that starts at it can write a work item or feedback, which starts an automation.',
  ...Object.fromEntries(REPOSITORY_EVENT_TYPES.map((type) => [type, 'An automation of Specs starts at a push. The other events of a repository reach it through the work items and the tests that they belong to.'])),
  alarm: 'An alarm is feedback of its project in Specs: "New feedback" starts an automation.',
  ticket_labeled: 'In Specs a ticket is a work item: "A work item gets a label" starts an automation, also when the label was put on in the tracker.',
  ticket_assigned: 'In Specs a ticket is a work item, and who works on it is asked there with a label.',
  ticket_status: 'In Specs a ticket is a work item: "A work item\'s status changes" starts an automation, also when it changed in the tracker.',
}

/** The triggers of a product, in the order of the catalogue. */
export const triggersOf = (product: TriggerProduct): TriggerType[] => TRIGGER_TYPES.filter((type) => TRIGGER_CATALOGUE[type].products.includes(product))
/** Those of a group. */
export const triggersInGroup = (product: TriggerProduct, group: TriggerGroup): TriggerType[] => triggersOf(product).filter((type) => TRIGGER_CATALOGUE[type].group === group)
/** The names of the fields that a run gets. */
export const triggerFields = (type: TriggerType): string[] => Object.keys(TRIGGER_CATALOGUE[type].example)
