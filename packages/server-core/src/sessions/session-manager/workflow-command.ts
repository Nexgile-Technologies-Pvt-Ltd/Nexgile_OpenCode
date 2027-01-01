/**
 * `/workflow-run` in a chat: the message starts a workflow instead of reaching the model.
 *
 * Part of SessionManager. The tasks RPC handlers register the handler that parses the command and
 * starts the run (`setWorkflowCommandHandler`); here the message is recorded like any user
 * message and answered with an info message (success or the error, e.g. a missing param), so the
 * same path serves chats and automations that send the command.
 */
import { generateMessageId, type SendMessageOptions } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import { lookAtMessage } from './message-rules'
import type { SessionManager } from '../SessionManager'
import type { MessageAdmission } from '../../handlers/session-manager-interface'

export async function handleWorkflowRunMessage(
  this: SessionManager,
  managed: ManagedSession,
  message: string,
  options: SendMessageOptions | undefined,
  onAck?: (messageId: string, outcome: MessageAdmission) => void,
): Promise<void> {
  const handler = this.workflowCommandHandler
  if (!handler) return
  await this.ensureMessagesLoaded(managed)
  const sessionId = managed.id
  const workspaceId = managed.workspace.id

  // CTL-13: nobody is asked about a command for the app. What a rule asks about stays hidden
  const id = generateMessageId()
  const looked = await lookAtMessage.call(this, managed, id, { message, options }, true)
  if (looked) ({ message, options } = looked)
  const underRules = looked?.underRules && { ...looked.underRules, did: looked.refusal ? 'refused' as const : 'hid' as const }
  const userMessage: Message = {
    id,
    role: 'user',
    content: message,
    timestamp: this.monotonic(),
    badges: options?.badges,
    ...(underRules && { underRules }),
  }
  managed.messages.push(userMessage)
  managed.lastMessageRole = 'user'
  this.persistSession(managed)
  await this.flushSession(sessionId)
  onAck?.(userMessage.id, 'started')
  this.sendEvent({ type: 'user_message', sessionId, message: userMessage, status: 'accepted', optimisticMessageId: options?.optimisticMessageId }, workspaceId)

  let result: { ok: boolean; message: string }
  try {
    result = looked?.refusal ? { ok: false, message: looked.refusal } : await handler({ sessionId, workspaceId, message })
  } catch (err) {
    result = { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
  sessionLog.info('[workflow-run] command handled', { sessionId, ok: result.ok })

  const info: Message = {
    id: generateMessageId(),
    role: 'info',
    content: result.message,
    timestamp: this.monotonic(),
    infoLevel: result.ok ? 'success' : 'error',
  }
  managed.messages.push(info)
  this.persistSession(managed)
  await this.flushSession(sessionId)
  this.sendEvent({ type: 'info', sessionId, message: result.message, level: result.ok ? 'success' : 'error', timestamp: info.timestamp }, workspaceId)
  // The renderer marked the chat busy when it sent the message; no turn runs, so end it here
  // (unless a real turn is still running in this chat).
  if (!managed.isProcessing) this.sendEvent({ type: 'complete', sessionId }, workspaceId)
}
