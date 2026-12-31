/**
 * TIM-4: the card of work that a page of a project started, while it waits in line for a free workspace: a job of the agent (a draft, a check, a comparison), a
 * long run, a test, a walk, a task in the cloud. Pages put it where their "Queued" stands; it is there for the person who asked, and the page's own words stay
 * for everybody else.
 */
import type { ReactNode } from 'react'
import type { WorkspaceWorkRef } from '@nexgile/platform-client'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import type { LineClient } from './line-store'
import { useWorkInLine, type LineOfWork, type WorkInLineProps } from './WorkInLine'

export interface ProjectWorkInLineProps extends Pick<WorkInLineProps, 'often' | 'onChanged' | 'canStop'> {
  projectId: string
  /** The work that may wait; null while there is none. */
  work: WorkspaceWorkRef | null
  client?: LineClient
}

export function useProjectWorkInLine({ projectId, work, client = platform, ...o }: ProjectWorkInLineProps): LineOfWork {
  const org = useOptionalCurrentOrg()
  return useWorkInLine(org && work ? { place: { client, orgId: org.orgId, projectId }, work, ...o } : null)
}

export function ProjectWorkInLine({ children, ...o }: ProjectWorkInLineProps & { children?: ReactNode }) {
  const { card, live } = useProjectWorkInLine(o)
  return (
    <>
      {card ?? children}
      {live}
    </>
  )
}

/** The id of a job that waits for its start (`queued`), null for every other one. */
export const waitingJob = (job: { id: string; status: string } | null | undefined): string | null => (job?.status === 'queued' ? job.id : null)

export interface JobInLineProps extends Omit<ProjectWorkInLineProps, 'work'> {
  /** The job that has not begun; null while there is none. */
  jobId: string | null
}

export const useJobInLine = ({ jobId, projectId, ...o }: JobInLineProps): LineOfWork => useProjectWorkInLine({ projectId, work: jobId ? { type: 'job', projectId, jobId } : null, ...o })

export function JobInLine({ jobId, projectId, ...o }: JobInLineProps & { children?: ReactNode }) {
  return <ProjectWorkInLine projectId={projectId} work={jobId ? { type: 'job', projectId, jobId } : null} {...o} />
}
