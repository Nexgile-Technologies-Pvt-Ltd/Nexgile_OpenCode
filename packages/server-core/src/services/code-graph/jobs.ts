/** The batch jobs of one repository with their files (DBR-6, `@nexgile/protocol`'s code-jobs.ts), for people and the agent. */
import type { JobsOfCode } from '@nexgile/code-graph'
import type { CodeJobsAnswer, CodeJobsRequest } from '@nexgile/shared/protocol'
import { mayNotSee, type CodeGraphAccess } from './answers.ts'
import { askForData } from './uses.ts'

export async function answerCodeJobs(access: CodeGraphAccess, { request, folder, workspaceRootPath }: { request: CodeJobsRequest; folder: string; workspaceRootPath: string }): Promise<CodeJobsAnswer> {
  const answer = await askForData<JobsOfCode>(access, 'jobs', { names: request.names }, { repository: request.repository, folder, workspaceRootPath })
  if (answer.state !== 'answered') return answer
  const place = access.locate(folder, request.repository)
  if (!place || typeof place !== 'object' || 'choose' in place) return { state: 'failed', code: 'not_available' }
  const { jobs, found, cut } = answer.found
  // a script or a source that the graph does not have was not in the list of what the agent may not see
  const programs = jobs.flatMap(job => job.programs)
  const hidden = mayNotSee([...found.filter(one => !one.listed), ...programs.filter(one => one.listed === false)].map(one => one.file!), place.view, { folder, workspaceRootPath })
  const shown = jobs.map(job => ({ ...job, programs: job.programs.filter(one => one.file === null || !hidden.has(one.file)).map(({ name, file, line }) => ({ name, file, line })) }))
  return { state: 'answered', graph: answer.graph, jobs: shown, found: found.filter(one => !hidden.has(one.file)).map(({ name, file, line }) => ({ name, file, line })), cut }
}
