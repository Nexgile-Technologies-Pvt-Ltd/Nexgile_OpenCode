/** The systems of the ready projects "Set up a project" and "Plan a sprint", for the settings of a bench: the made-up ones, a world for each test, with the key of somebody who may make projects there. */
import { asanaToken, DEV_ASANA, DEV_JIRA, DEV_TRELLO, type FakeApps, jiraToken, trelloToken } from '../../../../../infra/dev/fake-apps.ts'

export const PROJECT_KEYS = { ASANA_KEY: asanaToken('olivia'), TRELLO_KEY: trelloToken('olivia'), JIRA_KEY: jiraToken('olivia', true) }

/** The two lines of the settings. `isShared`: every try works in the same world, where a test makes things before and looks at them after. */
export const projectLines = ({ url }: Pick<FakeApps, 'url'>, isShared = false): string =>
  ([['asana', { workspace: DEV_ASANA.workspace }, 'ASANA_KEY'], ['trello', { api_key: DEV_TRELLO.key }, 'TRELLO_KEY'], ['jira', { cloud: DEV_JIRA.cloud, site: DEV_JIRA.site }, 'JIRA_KEY']] as const)
    .map(([app, fields, env]) => `      ${app}: ${JSON.stringify({ kind: 'app', settings: { app, sign_in: 'key', fields, made_up: url }, secret: { env }, test: isShared || { worlds: `${url}/_dev/worlds`, system: app } })}\n`).join('')

export const withProjects = (apps: Pick<FakeApps, 'url'>) => (settings: string): string => settings.replace('    connections:\n', `    connections:\n${projectLines(apps)}`)
