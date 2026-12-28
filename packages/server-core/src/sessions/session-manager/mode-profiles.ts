/**
 * Profile per mode (MSH-04): each mode remembers the configuration profile it last ran on, per
 * workspace, and switching a session's mode moves it to that profile unless the workspace locks
 * the profile across modes. As in the Coding Agent's `handleModeSwitch` / `setModeConfig`.
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of
 * SessionManager methods; the class delegates to them.
 */

import { resolveSessionConnection } from '@nexgile/shared/agent/backend'
import { getLlmConnections } from '@nexgile/shared/config/storage'

type LlmConnection = ReturnType<typeof getLlmConnections>[number]
import { getProfileReasoningEffort } from '@nexgile/shared/config/profile-settings'
import { decideModeProfile, modeModelWarning, modeProfileFor, normalizeSessionModeSlug, resolveModeModel, thinkingLevelForEffort, withModeProfile, type ModeConfig, type ModeProfileOutcome } from '@nexgile/shared/modes'
import { loadWorkspaceConfig, saveWorkspaceConfig } from '@nexgile/shared/workspaces'
import type { WorkspaceConfig } from '@nexgile/shared/workspaces'
import { sessionLog } from './runtime'
import { hasConversationStarted, resolveSupportsBranching } from './managed-session'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

export type { ModeProfileOutcome }

/** The profile the session runs on: its own, else the workspace or app default it resolves to. */
function currentConnection(managed: ManagedSession, config: WorkspaceConfig | null) {
  return resolveSessionConnection(managed.llmConnection, config?.defaults?.defaultLlmConnection) ?? undefined
}

function saveBinding(managed: ManagedSession, modeSlug: string | undefined, connectionSlug: string): void {
  const config = loadWorkspaceConfig(managed.workspace.rootPath)
  if (!config) return
  const next = withModeProfile(config, modeSlug, connectionSlug)
  if (!next) return
  saveWorkspaceConfig(managed.workspace.rootPath, next)
  sessionLog.info(`Mode ${normalizeSessionModeSlug(modeSlug)} now remembers profile "${connectionSlug}" (workspace ${managed.workspace.id})`)
}

/**
 * Bind the profile the session was just put on to its mode (picking a profile, Coding Agent
 * `upsertProviderProfile` → `setModeConfig(mode, id)`). Never fails the caller.
 */
export function rememberModeProfile(this: SessionManager, managed: ManagedSession, connectionSlug: string): void {
  try {
    saveBinding(managed, managed.modeSlug, connectionSlug)
  } catch (error) {
    sessionLog.warn(`Session ${managed.id}: could not remember the mode's profile:`, error)
  }
}

/**
 * After a session's mode changed: move it to the profile the mode last ran on, or bind the
 * session's profile to a mode that has none. Locked workspaces keep the profile. A started
 * conversation moves only between profiles of the same provider (its backend keeps the history);
 * otherwise the session keeps its profile and the outcome says why.
 */
export async function applyModeProfile(this: SessionManager, managed: ManagedSession, modeSlug: string, previousModeSlug?: string): Promise<ModeProfileOutcome> {
  let config = loadWorkspaceConfig(managed.workspace.rootPath)
  const connections = getLlmConnections()
  const current = currentConnection(managed, config)
  // The mode being left remembers the profile it ran on, if it had none yet (the Coding Agent
  // seeds every mode with the current profile once)
  if (previousModeSlug && current && config && config.lockProfileAcrossModes !== true && !modeProfileFor(config, previousModeSlug)) {
    saveBinding(managed, previousModeSlug, current.slug)
    config = loadWorkspaceConfig(managed.workspace.rootPath)
  }
  const conversationStarted = hasConversationStarted(managed) || managed.messages.length > 0
  const decision = decideModeProfile({ settings: config, modeSlug, current, connections, conversationStarted })
  const nameOf = (slug: string | undefined) => (slug ? connections.find(connection => connection.slug === slug)?.name : undefined)
  const outcome: ModeProfileOutcome = {
    ...decision,
    ...('connection' in decision ? { connectionName: nameOf(decision.connection) } : {}),
    ...(current ? { currentName: current.name } : {}),
  }

  switch (decision.kind) {
    case 'bind':
      saveBinding(managed, modeSlug, decision.connection)
      return outcome
    case 'switch': {
      const target = connections.find(connection => connection.slug === decision.connection)!
      await moveToProfile.call(this, managed, target, `mode ${modeSlug} switched the profile`)
      return outcome
    }
    case 'incompatible':
      sessionLog.info(`Session ${managed.id}: mode ${modeSlug}'s profile "${decision.connection}" uses another provider than "${decision.current}"; keeping it`)
      return outcome
    case 'missing':
      sessionLog.info(`Session ${managed.id}: mode ${modeSlug}'s profile "${decision.connection}" no longer exists; keeping the current one`)
      return outcome
    default:
      return outcome
  }
}

/** Put the session on `target`'s profile: its model, its reasoning effort, the live agent refreshed. */
async function moveToProfile(this: SessionManager, managed: ManagedSession, target: LlmConnection, why: string): Promise<void> {
  managed.llmConnection = target.slug
  // The profile holds its model (PRV-03): a model picked for the previous profile does not carry over
  const hadModel = managed.model !== undefined
  managed.model = undefined
  const thinkingLevel = getProfileReasoningEffort(target)
  if (thinkingLevel) {
    managed.thinkingLevel = thinkingLevel
    managed.agent?.setThinkingLevel(thinkingLevel)
  }
  this.persistSession(managed)
  await this.flushSession(managed.id)
  sessionLog.info(`Session ${managed.id}: ${why} to "${target.slug}"`)
  this.sendEvent({
    type: 'connection_changed',
    sessionId: managed.id,
    connectionSlug: target.slug,
    supportsBranching: resolveSupportsBranching(managed),
    ...(thinkingLevel ? { thinkingLevel } : {}),
  }, managed.workspace.id)
  if (hadModel) this.sendEvent({ type: 'session_model_changed', sessionId: managed.id, model: null }, managed.workspace.id)
  // A live agent picks the new profile up when idle: in place, or rebuilt resuming the conversation
  if (managed.agent) await this.tryRefreshAgentRuntime(managed, 'mode profile switch')
}

/**
 * A delegated sub-task's profile and effort, before its first message (Coding Agent
 * `handleModeSwitch` for a sub-agent, G6 and #363): the workspace's lock keeps the delegating
 * chat's profile; else the mode's `model:` (a profile by name, or `inherit` for the delegating
 * chat's); else the profile the mode remembers, as any switch into the mode. Its `effort:` then
 * sets the reasoning effort of its requests. `keepsModel`: a cloud run named its model (CWK-7), so only the effort counts.
 */
export async function applyDelegatedModeSettings(this: SessionManager, child: ManagedSession, mode: ModeConfig, { keepsModel = false } = {}): Promise<void> {
  const config = loadWorkspaceConfig(child.workspace.rootPath)
  if (!keepsModel && config?.lockProfileAcrossModes !== true) {
    const connections = getLlmConnections()
    const resolution = resolveModeModel(mode, connections)
    if (resolution.kind === 'profile') {
      const target = connections.find(connection => connection.slug === resolution.slug)
      const current = currentConnection(child, config)
      if (target && target.slug !== current?.slug) await moveToProfile.call(this, child, target, `mode ${mode.slug}'s model: "${resolution.requested}" moved the sub-task`)
    } else if (resolution.kind !== 'inherit') {
      const warning = modeModelWarning(mode.slug, resolution)
      if (warning) sessionLog.warn(warning)
      await applyModeProfile.call(this, child, mode.slug)
    }
  }
  const effort = thinkingLevelForEffort(mode.effort)
  if (effort && child.thinkingLevel !== effort) {
    child.thinkingLevel = effort
    child.agent?.setThinkingLevel(effort)
    this.persistSession(child)
    sessionLog.info(`Session ${child.id}: mode ${mode.slug}'s effort: ${effort}`)
  }
}
