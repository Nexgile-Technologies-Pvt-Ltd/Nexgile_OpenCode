import type { Workspace } from '@nexgile/core/types'
import { createLabel } from '@nexgile/shared/labels/crud'
import { listLabels } from '@nexgile/shared/labels/storage'
import { findLabelById, type CreateLabelInput, type LabelConfig } from '@nexgile/shared/labels'
import type { Session } from '@nexgile/shared/protocol'
import type { SessionManager } from '@nexgile/server-core/sessions'
import { mainLog } from '../logger'
import type { CraftyCreateSessionResult, CraftySessionModel, CraftySessionSummary } from '@nexgile/app-ui/shared/crafty'

/** Label for Crafty's sessions, so they're easy to find and delete ("Nexgile Assist" in the product). */
export const CRAFTY_LABEL = 'nexgile-assist'

/** The label as Crafty creates it in a workspace that lacks it. */
const CRAFTY_LABEL_INPUT: CreateLabelInput = { name: 'Nexgile Assist', color: 'foreground/50' }

/** One label check per workspace at a time: two first questions at once would each create it ("nexgile-assist-2"). */
const labelChecks = new Map<string, Promise<string>>()

/** The `crafty` label's id in a workspace, created where it's missing. `list` and `create` reach the workspace's labels. */
function ensureCraftyLabel(
  workspaceId: string,
  list: () => LabelConfig[] | Promise<LabelConfig[]>,
  create: (input: CreateLabelInput) => LabelConfig | Promise<LabelConfig>,
): Promise<string> {
  const running = labelChecks.get(workspaceId)
  if (running) return running
  const check = (async () => {
    if (findLabelById(await list(), CRAFTY_LABEL)) return CRAFTY_LABEL
    return (await create(CRAFTY_LABEL_INPUT)).id
  })().finally(() => labelChecks.delete(workspaceId))
  labelChecks.set(workspaceId, check)
  return check
}

/**
 * Crafty's session work in one workspace: checking the target, the target menu's list, the sessions
 * Crafty creates and its one-shots (Rewrite, Translate). The sessions live in this process's
 * SessionManager (this app has no remote workspaces, issue #7).
 */
export interface CraftySessions {
  /** The session, if it can take Crafty's questions; null when it's gone, archived or hidden. */
  find(sessionId: string): Promise<CraftySessionSummary | null>
  /** The sessions that can take them, most recent first. */
  list(limit: number): Promise<CraftySessionSummary[]>
  /** A new session, labelled `nexgile-assist`; unset fields take the workspace's defaults. */
  create(model: CraftySessionModel): Promise<CraftyCreateSessionResult>
  /** One completion outside any session, on the connection's mini model. Nothing is stored. */
  complete(prompt: string, model: CraftySessionModel): Promise<string>
}

/** Archived and hidden sessions (a task's or an automation's internals) can't be targets. */
export function canTakeCrafty(session: Pick<Session, 'isArchived' | 'hidden'>): boolean {
  return !session.isArchived && !session.hidden
}

/** `workspaceId`: the workspace the summary names. */
export function summarize(session: Session, workspaceId: string): CraftySessionSummary {
  return {
    workspaceId,
    sessionId: session.id,
    name: session.name ?? null,
    preview: session.preview ?? null,
    lastMessageAt: session.lastMessageAt ?? null,
    isProcessing: !!session.isProcessing,
    llmConnection: session.llmConnection,
    model: session.model,
    thinkingLevel: session.thinkingLevel,
  }
}

function created(session: Session, workspaceId: string): CraftyCreateSessionResult {
  return {
    sessionId: session.id,
    workspaceId,
    llmConnection: session.llmConnection,
    model: session.model,
    thinkingLevel: session.thinkingLevel,
  }
}

/** A local workspace: everything runs in this process. */
export function localCraftySessions(sessionManager: SessionManager, workspace: Workspace): CraftySessions {
  return {
    async find(sessionId) {
      // At startup sessions load in the background; until then every session reads as missing
      await sessionManager.waitForSessionsLoaded()
      const session = sessionManager.getSessionSnapshot(sessionId)
      return session && session.workspaceId === workspace.id && canTakeCrafty(session) ? summarize(session, workspace.id) : null
    },

    async list(limit) {
      await sessionManager.waitForSessionsLoaded()
      return sessionManager.getSessions(workspace.id)
        .filter(canTakeCrafty)
        .slice(0, limit)
        .map(session => summarize(session, workspace.id))
    },

    async create(model) {
      let labels: string[] | undefined
      try {
        labels = [await ensureCraftyLabel(workspace.id, () => listLabels(workspace.rootPath), input => createLabel(workspace.rootPath, input))]
      } catch (error) {
        mainLog.warn('[crafty] could not ensure the crafty label', error)
      }
      // createSession announces it to every window, so the main window lists it right away and
      // "Open in Nexgile Code" finds it
      const session = await sessionManager.createSession(workspace.id, { labels, ...model })
      return created(session, workspace.id)
    },

    complete(prompt, model) {
      return sessionManager.runUtilityCompletion(workspace.id, prompt, { llmConnection: model.llmConnection, model: model.model })
    },
  }
}
