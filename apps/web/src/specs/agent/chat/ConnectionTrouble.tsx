/**
 * QAL-1: below an answer that failed for no reason of its own. The person who may look after the AI connection reads there what its
 * provider said last, and gets to the settings in one press: nobody has to ask an Admin who is one. For everybody else, and when no
 * workspace reported anything near that answer, the sentence of the answer is all there is.
 *
 * It reads the readiness again when it shows, so a key that the provider refused brings the setup card at once, not after the next question.
 */
import { useTranslation } from 'react-i18next'
import type { AgentChatMessage, AgentReadiness } from '@nexgile/platform-client'
import { LAST_ERROR_KEYS } from '../../../settings/ai-settings-org-model'
import { ShellLink } from '../../components/parts'
import { needsSetup, useAgentReadiness, type ReadinessClient } from '../readiness'
import { answerProblemKey } from './model'

/** A workspace reports the same error again after ten minutes at the earliest, so the one that stopped this answer may be a little older than it. */
const REPORTED_BEFORE_MS = 15 * 60_000

/** What the connection's provider said around the time of the answer: its name and the key of the sentence. Null when there is nothing to say, or nobody here who could do something. */
export function connectionTrouble(message: Pick<AgentChatMessage, 'status' | 'errorCode' | 'createdAt'>, readiness: AgentReadiness | null): { name: string; error: string } | null {
  if (answerProblemKey(message) !== 'specs.agent.errors.turnFailed' || !readiness?.canFix || !readiness.connection?.lastError) return null
  const { name, lastError } = readiness.connection
  if (!(Date.parse(lastError.at) >= Date.parse(message.createdAt) - REPORTED_BEFORE_MS)) return null
  return { name, error: Object.hasOwn(LAST_ERROR_KEYS, lastError.code) ? LAST_ERROR_KEYS[lastError.code as keyof typeof LAST_ERROR_KEYS] : 'web.settings.ai.lastErrorProvider' }
}

export interface ConnectionTroubleProps {
  client: ReadinessClient
  orgId: string
  orgSlug: string
  projectId: string
  message: Pick<AgentChatMessage, 'status' | 'errorCode' | 'createdAt'>
  /** No setup card stands near by: a connection that stops the agent is said here too. */
  isAlone?: boolean
}

export function ConnectionTrouble({ client, orgId, orgSlug, projectId, message, isAlone = false }: ConnectionTroubleProps) {
  const { t } = useTranslation()
  const state = useAgentReadiness(client, orgId, projectId)
  const trouble = connectionTrouble(message, state.readiness)
  // the setup card says the same in the place of the question box
  if (!trouble || (!isAlone && needsSetup(state, 'chat'))) return null
  return (
    <p className="text-label-sm wrap-anywhere text-foreground/75" role="status" data-connection-trouble="">
      {t('specs.agent.setup.failing', { name: trouble.name, error: t(trouble.error) })}{' '}
      <ShellLink href={`/o/${orgSlug}/settings/ai`} className="inline-flex min-h-6 items-center font-medium text-accent underline underline-offset-2 pointer-coarse:min-h-11" data-connection-trouble-settings="">
        {t('specs.agent.setup.openSettings')}
      </ShellLink>
    </p>
  )
}
