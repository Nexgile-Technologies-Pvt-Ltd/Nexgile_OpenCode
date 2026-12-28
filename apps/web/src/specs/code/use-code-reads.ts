/**
 * HLP-4: how much of a project's code the agent reads, for the places that show it (`CodeReadState.tsx`). They share the
 * project's one source with the chat, so that all of them say the same at the same time, and one press shows in all.
 */
import { useMemo } from 'react'
import { canInstallApp } from '../../cloud/agents/agents-model'
import { codeOf, reasonOf } from '../../shell/errors'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { useCodeRepositories, type CodeRepositoriesClient, type CodeRepositoriesSource, type CodeRepositoriesState } from '../agent/chat/code-repositories'
import { orgGitSettingsPath, projectSettingsPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import type { CodeReads } from './CodeReadState'

export interface CodeReadsPlace {
  client: CodeRepositoriesClient
  orgId: string
  orgSlug: string
  projectId: string
  /** null: not known here, so that nothing leads to the project's settings. */
  projectKey: string | null
}

/** What the server refused, in words about the reading. */
export function readProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (reasonOf(error) === 'no_project_owner') return { key: 'specs.codeRead.errors.noOwner' }
  if (code === 'quota_exceeded') return { key: 'specs.codeRead.errors.plan' }
  if (code === 'capacity_full') return { key: 'cloud.capacity.full', retryable: true }
  if (code === 'runner_provider_not_configured') return { key: 'specs.codeRead.errors.noMachines' }
  return specsProblem(error)
}

const NONE: ReadonlySet<string> = new Set()

/** What the person can do about it, from the project's states. */
export function useReads(state: CodeRepositoriesState, source: CodeRepositoriesSource | null, place: Pick<CodeReadsPlace, 'orgSlug' | 'projectKey'> | null): CodeReads | null {
  const org = useOptionalCurrentOrg()
  const mayRead = state.code?.mayRead ?? false
  const mayConnect = org !== null && canInstallApp(org.role)
  const orgSlug = place?.orgSlug
  const projectKey = place?.projectKey
  const asked = state.asked ?? NONE
  return useMemo(
    () => (source && orgSlug
      ? {
          mayRead,
          asked,
          read: source.read,
          problem: readProblem,
          gitHref: mayConnect ? orgGitSettingsPath(orgSlug) : null,
          connectHref: mayRead && projectKey ? projectSettingsPath(orgSlug, projectKey, 'repositories') : null,
        }
      : null),
    [source, orgSlug, projectKey, mayRead, mayConnect, asked],
  )
}

/** The states and what can be done, read again while the page is open; `readKey`: read at once when it changes. Without a place, nothing. */
export function useCodeReads(place: CodeReadsPlace | null, readKey = ''): { state: CodeRepositoriesState; reads: CodeReads | null } {
  const { state, source } = useCodeRepositories(place, readKey, false, true)
  return { state, reads: useReads(state, source, place) }
}
