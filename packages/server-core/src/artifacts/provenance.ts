/**
 * Provenance from the calling session (ART-08, #241).
 *
 * Where an artifact came from is decided here, from what the server knows
 * about the session that writes it, never from tool input: a thread session
 * records its project and thread even when the model passes another
 * `projectId`.
 */

import type { ArtifactOwner, ArtifactProvenance } from '@nexgile/core/types';

/** What the server knows about the session that writes an artifact. */
export interface ArtifactSessionFacts {
  sessionId: string;
  /** The turn: the id of the user message that started it. */
  turnId?: string;
  /** The project the session is bound to. */
  projectId?: string;
  /** The session's mode slug. */
  modeSlug?: string;
  /** Set when the session runs one of a project's threads. */
  thread?: { projectId: string; threadId: string; scheduledTaskId?: string };
  /** Set when the session is a project's coordinator (its project chat). */
  coordinatorOf?: string;
  /** Set when an automation or a scheduled task started the session. */
  triggeredBy?: { automationId?: string; event?: string };
}

/** Events that mean "a scheduled task started this session". */
const SCHEDULED_EVENTS = new Set(['SchedulerTick']);
/** Whether an automation's event is its time, not something that happened. */
export const isScheduled = (event: string | undefined): boolean => SCHEDULED_EVENTS.has(event ?? '');

/**
 * The provenance and owner of an artifact written by an agent in the session
 * `facts` describes. Thread wins over project chat, which wins over a
 * scheduled or automation run, which wins over a plain chat.
 */
export function resolveArtifactProvenance(
  facts: ArtifactSessionFacts,
  createdBy: 'agent' | 'user' = 'agent',
): { provenance: ArtifactProvenance; owner: ArtifactOwner } {
  const base = {
    sessionId: facts.sessionId,
    turnId: facts.turnId ?? '',
    ...(facts.modeSlug ? { mode: facts.modeSlug } : {}),
    createdBy,
  } as const;

  if (facts.thread) {
    return {
      // A thread a scheduled task started: a scheduled run, still owned by (and opened in) its thread.
      provenance: facts.thread.scheduledTaskId
        ? { ...base, projectId: facts.thread.projectId, threadId: facts.thread.threadId, place: 'scheduled', runId: facts.thread.scheduledTaskId }
        : { ...base, projectId: facts.thread.projectId, threadId: facts.thread.threadId, place: 'thread' },
      owner: { kind: 'thread', projectId: facts.thread.projectId, threadId: facts.thread.threadId, sessionId: facts.sessionId },
    };
  }

  if (facts.coordinatorOf) {
    return {
      provenance: { ...base, projectId: facts.coordinatorOf, place: 'project-chat' },
      owner: { kind: 'coordinator', projectId: facts.coordinatorOf, sessionId: facts.sessionId },
    };
  }

  const project = facts.projectId ? { projectId: facts.projectId } : {};
  if (facts.triggeredBy) {
    const scheduled = isScheduled(facts.triggeredBy.event);
    return {
      provenance: {
        ...base,
        ...project,
        place: scheduled ? 'scheduled' : 'automation',
        ...(facts.triggeredBy.automationId ? { runId: facts.triggeredBy.automationId } : {}),
      },
      owner: { kind: 'session', sessionId: facts.sessionId },
    };
  }

  return {
    provenance: { ...base, ...project, place: 'chat' },
    owner: createdBy === 'user' && !facts.sessionId ? { kind: 'user' } : { kind: 'session', sessionId: facts.sessionId },
  };
}

/**
 * Where the session runs, for its `## Artifacts` prompt section. A thread is a thread there even
 * when a scheduled task started it: it still names its artifacts in `report_to_project`.
 */
export function artifactPromptPlace(facts: ArtifactSessionFacts): ArtifactProvenance['place'] {
  return facts.thread ? 'thread' : resolveArtifactProvenance(facts).provenance.place;
}

/** Provenance of an artifact the person made in the UI with no chat behind it. */
export function userArtifactProvenance(): { provenance: ArtifactProvenance; owner: ArtifactOwner } {
  return {
    provenance: { sessionId: '', turnId: '', place: 'chat', createdBy: 'user' },
    owner: { kind: 'user' },
  };
}
