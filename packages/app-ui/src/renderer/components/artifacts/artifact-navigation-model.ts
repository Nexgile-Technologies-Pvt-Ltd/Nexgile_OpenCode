/**
 * The pure part of finding artifacts fast (ART-30 #263): the artifact changed last (`Ctrl+]`) and
 * where **Open in chat** goes. The hooks are in `artifact-navigation.ts`.
 */

import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types'
import { artifactTime } from './artifact-view-model'

/** The artifact made or changed last, by anyone; null when there is none. */
export function latestArtifact(artifacts: readonly ArtifactConfig[]): ArtifactConfig | null {
  let latest: ArtifactConfig | null = null
  let latestAt = -Infinity
  for (const artifact of artifacts) {
    const at = artifactTime(artifact.updatedAt)
    if (at > latestAt) {
      latest = artifact
      latestAt = at
    }
  }
  return latest
}

/** Where **Open in chat** goes for an artifact. */
export interface ArtifactChatTarget {
  sessionId: string
  /** The user message of the turn that made the version (scrolled to its card). */
  turnId?: string
  /** The answer the artifact was saved from (ART-31), when no turn is known. */
  messageId?: string
  version: number
  place: 'session' | 'thread' | 'project-chat'
  /** The project's id, for a thread or a project chat. */
  projectId?: string
  threadId?: string
}

/**
 * The session and turn that made `version` (the current one), else where the artifact was saved
 * from, else the chat that made it. A version the person wrote (no session) goes to the chat that
 * made the artifact. Null when no chat is known (an imported file, say).
 */
export function artifactChatTarget(config: ArtifactConfig, version?: Pick<ArtifactVersion, 'n' | 'sessionId' | 'turnId'> & { author?: ArtifactVersion['author'] } | null): ArtifactChatTarget | null {
  const provenance = config.provenance
  // A version an agent wrote names its session and turn. One the person saved from an answer
  // (ART-31) records the chat's turn at saving time, not the answer: that goes to the answer.
  const saved = config.savedFrom
  const fromAgent = !!version?.sessionId && (version.author === undefined || version.author === 'agent')
  const savedVersion = !!saved && !!version && !fromAgent && (!version.sessionId || version.sessionId === saved.sessionId)
  const sessionId = savedVersion ? saved!.sessionId : version?.sessionId || saved?.sessionId || provenance?.sessionId
  if (!sessionId) return null
  const turnId = savedVersion
    ? undefined
    : version?.sessionId
      ? version.turnId || undefined
      : saved ? undefined : provenance?.turnId || undefined
  const messageId = !turnId && saved?.sessionId === sessionId ? saved.messageId : undefined
  const base = {
    sessionId,
    ...(turnId ? { turnId } : {}),
    ...(messageId ? { messageId } : {}),
    version: version?.n ?? config.currentVersion,
  }
  // The place is known for the session that made the artifact
  if (provenance && provenance.sessionId === sessionId && provenance.projectId) {
    // A thread, or a scheduled run that ran in one
    if ((provenance.place === 'thread' || provenance.place === 'scheduled') && provenance.threadId) {
      return { ...base, place: 'thread', projectId: provenance.projectId, threadId: provenance.threadId }
    }
    if (provenance.place === 'project-chat') return { ...base, place: 'project-chat', projectId: provenance.projectId }
  }
  return { ...base, place: 'session' }
}

/**
 * The place of the message `id` among a chat's turns, -1 without it. A message sent in this window keeps the id it was
 * drawn with until the chat is loaded again; the id the workspace gave it, which a creation's version names, is its
 * `serverId`.
 */
export function sentMessageIndex(turns: ReadonlyArray<{ type: string; message?: { id: string; serverId?: string } }>, id: string): number {
  return turns.findIndex(turn => turn.type === 'user' && (turn.message?.id === id || turn.message?.serverId === id))
}
