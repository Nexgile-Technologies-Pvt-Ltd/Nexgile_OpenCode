/** Jira of the cloud and Jira of a data center, each with a team that plans (ACT-4, #2138). "Payments board" has the sprints 13 (closed), 14 (running, with PAY-2) and 15 (planned). */
import { DEV_JIRA, jiraToken } from '../../../../../../../infra/dev/fake-apps.ts'
import type { AskForStart, JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld } from './world.ts'

export interface JiraKind { app: string; service: 'jira' | 'jira_data_center'; fields: Record<string, string>; isCloud: boolean }
export const JIRAS: JiraKind[] = [
  { app: 'jira', service: 'jira', fields: { cloud: DEV_JIRA.cloud, site: DEV_JIRA.site }, isCloud: true },
  { app: 'jira-data-center', service: 'jira_data_center', fields: { host: DEV_JIRA.host }, isCloud: false },
]

/** `projects`: the connection is held to these. Olivia administers Jira, and nobody else does. */
export function jiraWorld({ app, service, fields, isCloud }: JiraKind, { projects, person = 'mia' }: { projects?: string; person?: string } = {}) {
  const world = madeUpWorld({ app, service, secretOf: (who) => jiraToken(who, isCloud), person, fields: { ...fields, ...(projects !== undefined && { projects }) } })
  const { read, state } = world
  const board = async (name = 'Payments board'): Promise<string> => (await read('list-boards', {})).find((one: any) => one.name === name).board
  return {
    ...world,
    get apps() { return world.apps },
    get connector() { return world.connector },
    get time() { return world.time },
    does: (command: string, input: JsonObject = {}): any => world.apps.do(service, command, input),
    fault: (input: JsonObject) => world.apps.fault({ service, ...input } as never),
    board,
    sprint: async (name: string, on?: string): Promise<string> => (await read('list-sprints', { board: await board(on) })).find((one: any) => one.name === name).sprint,
    version: async (name: string, project = 'PAY'): Promise<string> => (await read('list-versions', { project })).find((one: any) => one.name === name).version,
    who: async (person: string): Promise<string> => (await read('find-people', { words: `${person}@acme.test` }))[0].person,
    issue: (key: string): any => state().issues.find((one: any) => one.key === key),
    /** Looks again and again, as a start does: each look gets what the one before has kept. */
    looking(start: string, chosen: JsonObject, limit = 100): () => Promise<any[]> {
      let remembered: JsonObject | null = null
      return async () => {
        const found = await world.connector.happened({ areaId: 'office', connection: 'mine', app, start, version: '1', chosen, since: new Date(world.time.getTime() - 60_000), until: world.time, limit, timeoutMs: 20_000, remembered } as unknown as AskForStart)
        if (!found.ok) throw new Error(JSON.stringify(found))
        remembered = found.remember ?? null
        return found.entries.map(({ output }) => output)
      }
    },
    /** The issues of a sprint, as the company has them. */
    inSprint: (name: string): string[] => state().sprints.find((one: any) => one.name === name).issues,
  }
}
export type JiraWorld = ReturnType<typeof jiraWorld>

const LOGGED = { issue: 'PAY-2', time: '2h 30m', startedAt: '2027-03-29T08:00:00Z', text: 'Found the cause' }
export interface JiraChange {
  action: string
  /** What stands there before, and what is asked. */
  input(world: JiraWorld): Promise<JsonObject> | JsonObject
  /** The requests that change something, one after the other. */
  sends: ReadonlyArray<{ method: 'POST' | 'PUT' | 'DELETE'; path: string }>
  /** What somebody has to administer whose account does this. `reads`: whoever sees the issue may do it, and only the person who says yes stands in between. */
  needs?: 'jira' | 'project' | 'reads'
}
/** Every new action that changes something, once. A test fails when one of them is missing here. */
export const JIRA_CHANGES: JiraChange[] = [
  { action: 'make-sprint', sends: [{ method: 'POST', path: '/sprint' }], input: async (w) => ({ board: await w.board(), name: 'Sprint 16', goal: 'Invoices' }) },
  { action: 'change-sprint', sends: [{ method: 'POST', path: '/sprint/' }], input: async (w) => ({ sprint: await w.sprint('Sprint 15'), name: 'Sprint 15b', goal: 'Cards' }) },
  { action: 'start-sprint', sends: [{ method: 'POST', path: '/sprint/' }], input: async (w) => { await w.does('sprint', { sprint: 'Sprint 14', state: 'closed', to: '' }); return { sprint: await w.sprint('Sprint 15'), startsAt: '2027-03-31T09:00:00Z', endsAt: '2027-04-14T09:00:00Z' } } },
  { action: 'close-sprint', sends: [{ method: 'POST', path: '/sprint/' }, { method: 'POST', path: '/issue' }], input: async (w) => ({ sprint: await w.sprint('Sprint 14'), openTo: await w.sprint('Sprint 15') }) },
  { action: 'delete-sprint', sends: [{ method: 'DELETE', path: '/sprint/' }], input: async (w) => ({ sprint: await w.sprint('Sprint 15') }) },
  { action: 'move-to-sprint', sends: [{ method: 'POST', path: '/issue' }], input: async (w) => ({ sprint: await w.sprint('Sprint 15'), issues: ['PAY-3', 'PAY-1'] }) },
  { action: 'move-to-backlog', sends: [{ method: 'POST', path: '/backlog/issue' }], input: () => ({ issues: ['PAY-2'] }) },
  { action: 'link-issues', sends: [{ method: 'POST', path: '/issueLink' }], input: () => ({ issue: 'PAY-2', relation: 'relates to', other: 'PAY-4' }) },
  { action: 'link-page', sends: [{ method: 'POST', path: '/remotelink' }], input: () => ({ issue: 'PAY-2', url: 'https://docs.acme.test/payments', title: 'How a payment is made' }) },
  { action: 'remove-link', sends: [{ method: 'DELETE', path: '/issueLink/' }], input: async (w) => ({ issue: 'PAY-2', link: (await w.read('read-links', { issue: 'PAY-2' })).links[0].link }) },
  { action: 'write-work-log', sends: [{ method: 'POST', path: '/worklog' }], input: () => LOGGED },
  { action: 'change-work-log', sends: [{ method: 'PUT', path: '/worklog/' }], input: async (w) => ({ issue: 'PAY-2', log: (await w.done('write-work-log', LOGGED)).log, time: '3h' }) },
  { action: 'delete-work-log', sends: [{ method: 'DELETE', path: '/worklog/' }], input: async (w) => ({ issue: 'PAY-2', log: (await w.done('write-work-log', LOGGED)).log }) },
  { action: 'add-watcher', sends: [{ method: 'POST', path: '/watchers' }], input: async (w) => ({ issue: 'PAY-2', person: await w.who('editor') }) },
  { action: 'remove-watcher', sends: [{ method: 'DELETE', path: '/watchers' }], input: async (w) => { const person = await w.who('editor'); await w.done('add-watcher', { issue: 'PAY-2', person }); return { issue: 'PAY-2', person } } },
  { action: 'tell-about-issue', needs: 'reads', sends: [{ method: 'POST', path: '/notify' }], input: async (w) => ({ issue: 'PAY-2', text: 'It is repaired.', people: [await w.who('editor')] }) },
  { action: 'make-issues', sends: [{ method: 'POST', path: '/issue/bulk' }], input: () => ({ project: 'PAY', issues: [{ kind: 'Task', title: 'Ask the bank' }, { kind: 'Bug', title: 'No date' }, { kind: 'Task', title: 'Ask the bank' }] }) },
  { action: 'make-version', needs: 'project', sends: [{ method: 'POST', path: '/version' }], input: () => ({ project: 'PAY', name: '1.2', releasesOn: '2027-05-14' }) },
  { action: 'change-version', needs: 'project', sends: [{ method: 'PUT', path: '/version/' }], input: async (w) => ({ project: 'PAY', version: '1.1', name: '1.1.1', about: 'Bills' }) },
  { action: 'release-version', needs: 'project', sends: [{ method: 'PUT', path: '/version/' }], input: () => ({ project: 'PAY', version: '1.1', day: '2027-03-31' }) },
  { action: 'reopen-version', needs: 'project', sends: [{ method: 'PUT', path: '/version/' }], input: () => ({ project: 'PAY', version: '1.0' }) },
  { action: 'make-project', needs: 'jira', sends: [{ method: 'POST', path: '/project' }], input: () => ({ project: 'SHOP', name: 'Shop', kind: 'scrum' }) },
  { action: 'change-project', needs: 'jira', sends: [{ method: 'PUT', path: '/project/' }], input: () => ({ project: 'PAY', name: 'Payments and bills', about: 'All about money' }) },
]
