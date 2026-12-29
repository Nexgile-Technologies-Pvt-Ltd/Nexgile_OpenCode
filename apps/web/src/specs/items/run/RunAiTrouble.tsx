/**
 * QAL: below a run that ended on an error, whether the AI connection was the reason, and the way to repair it. The thread says only that
 * "your API key" was refused, which helps neither the owner, who looks for the place, nor an editor, who has no key. An owner or admin
 * connects a provider right there or gets to the settings; everybody else reads who can. Nothing when the connection works and its
 * provider reported nothing around the end of the run.
 */
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentReadiness, CloudRun } from '@nexgile/platform-client'
import { ConnectionTrouble, connectionTrouble } from '../../agent/chat/ConnectionTrouble'
import { OrConnectAi } from '../../agent/missing-ai'
import { useAgentReadiness, type ReadinessClient } from '../../agent/readiness'

/** A failed answer as `ConnectionTrouble` knows it: what the provider reported shortly before, or since, belongs to it. */
const answerOf = (run: Pick<CloudRun, 'finishedAt' | 'updatedAt'>) => ({ status: 'failed' as const, errorCode: null, createdAt: run.finishedAt ?? run.updatedAt })

export const endedOnError = (run: Pick<CloudRun, 'status' | 'errorCode'>): boolean => run.status === 'failed' && run.errorCode === 'thread_failed'

/**
 * The key of the sentence that says why the agent cannot work at all, when that may have ended the run; null otherwise. A connection that is
 * missing says nothing about a run that had an answer: its workspace has a key of its own.
 */
export function runRefusalKey(run: Pick<CloudRun, 'status' | 'errorCode' | 'steps' | 'finishedAt' | 'updatedAt'>, readiness: AgentReadiness | null): string | null {
  if (!endedOnError(run) || !readiness || readiness.ready) return null
  if (readiness.reason === 'connection_failing') return connectionTrouble(answerOf(run), { ...readiness, canFix: true }) && 'specs.agent.errors.agentConnectionFailing'
  if (run.steps.some((step) => step.state === 'done')) return null
  if (readiness.reason === 'no_default_connection') return 'specs.agent.errors.agentNotReady'
  return readiness.reason === 'connection_not_shared' ? 'specs.agent.errors.agentNotShared' : null
}

export function RunAiTrouble({ client, orgId, orgSlug, run }: { client: ReadinessClient; orgId: string; orgSlug: string; run: CloudRun }) {
  const { t } = useTranslation()
  const { readiness } = useAgentReadiness(client, orgId, run.projectId, endedOnError(run))
  // once a provider is connected here, the words that say so keep their place and the focus
  const said = useRef<{ run: string; key: string } | null>(null)
  const key = runRefusalKey(run, readiness)
  if (key) said.current = { run: run.id, key }
  if (said.current?.run === run.id) {
    return (
      <div className="text-label-sm" data-run-ai-trouble="">
        <OrConnectAi problem={said.current}><p>{t(said.current.key)}</p></OrConnectAi>
      </div>
    )
  }
  const answer = answerOf(run)
  return endedOnError(run) && connectionTrouble(answer, readiness) && <ConnectionTrouble client={client} orgId={orgId} orgSlug={orgSlug} projectId={run.projectId} message={answer} />
}
