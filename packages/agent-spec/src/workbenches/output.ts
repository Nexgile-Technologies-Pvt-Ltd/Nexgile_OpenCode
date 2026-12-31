/** What a step `workbench` gives to the steps after it: `${steps.repair.output.result.table}`, `${steps.repair.output.files}`. */
import type { Agent } from '../schema/agents.ts'
import type { ObjectData } from '../schema/data.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import type { Workbench } from '../schema/workbench.ts'

/**
 * How it stands with a repository of a workbench. `unchanged`: nothing was committed. `changed`: there are commits that have not left. `pushed`: its branch is
 * on the server, without a pull request. `open`: with one. `failed`: it could not be fetched, or its last push did not work.
 */
export const REPOSITORY_STATES = ['unchanged', 'changed', 'pushed', 'open', 'failed'] as const
export type RepositoryState = (typeof REPOSITORY_STATES)[number]
/** What the server says about the last push. `none`: it checks nothing. `not_answered`: the time of the package was over before it did. */
export const CHECKS_STATES = ['not_asked', 'none', 'running', 'green', 'red', 'not_answered'] as const
export type ChecksState = (typeof CHECKS_STATES)[number]

/** `workbench`: with repositories, the step also says what became of each. */
export const outputOfWorkbench = (agent: Pick<Agent, 'output'>, workbench?: Pick<Workbench, 'repositories'>): ObjectData => ({
  type: 'object',
  properties: {
    result: agent.output,
    files: { type: 'array', items: { type: 'string', format: 'file' }, maxItems: PACKAGE_LIMITS.filesOfWorkbench, description: 'The files that the agent has handed out, the first one first.' },
    ...(workbench?.repositories && {
      repositories: {
        type: 'array',
        maxItems: PACKAGE_LIMITS.repositoriesAtOnce,
        description: 'Each repository with what became of it, as the Runtime knows it.',
        items: {
          type: 'object',
          properties: {
            repository: { type: 'string', title: 'Repository' },
            state: { type: 'string', title: 'State', enum: [...REPOSITORY_STATES] },
            checks: { type: 'string', title: 'Checks', enum: [...CHECKS_STATES] },
            branch: { type: 'string', title: 'Branch', description: 'Left out when nothing was pushed.' },
            commit: { type: 'string', title: 'Last commit that was pushed' },
            pull_request: { type: 'string', title: 'Pull request' },
            address: { type: 'string', title: 'Address of the pull request' },
            why: { type: 'string', title: 'Why it failed' },
          },
          required: ['repository', 'state', 'checks'],
        },
      } as const,
    }),
  },
  required: ['result', 'files', ...(workbench?.repositories ? ['repositories'] : [])],
})
