/**
 * ART-37 (#270): what an organisation's retention limit (`artifacts.retentionDays`) removes.
 *
 * An artifact is removed only when all of these hold:
 *
 * - it was last changed more than `retentionDays` days ago;
 * - it is not pinned;
 * - nothing still shows it: no chat card (`chat:<sessionId>:…`) whose chat still exists, no
 *   thread report (`thread-report:<threadId>:…`) whose thread still exists, and no referrer of a
 *   kind this module does not know (those always count as live, so a new kind never loses work);
 * - no Library links it: its project (the owner's, else where it was made) no longer exists, and
 *   the chat or thread that owns it is gone too.
 *
 * Pure: the caller answers which chats, threads and projects still exist.
 */

import type { ArtifactConfig } from '@nexgile/core/types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** What still exists in the workspace, as the caller reads it. */
export interface ArtifactRetentionLinks {
  sessionExists(sessionId: string): boolean;
  threadExists(threadId: string): boolean;
  projectExists(projectId: string): boolean;
}

/** Why an artifact is kept: the first link found, or null when nothing holds it. */
export type ArtifactRetentionHold =
  | { kind: 'pinned' }
  | { kind: 'recent' }
  | { kind: 'chat_card'; referrer: string }
  | { kind: 'thread_report'; referrer: string }
  | { kind: 'reference'; referrer: string }
  | { kind: 'library'; projectId: string }
  | { kind: 'owner' };

/** The project an artifact belongs to: its owner's, else the one it was made in. */
export function artifactProjectId(config: ArtifactConfig): string | undefined {
  const owner = config.owner;
  if (owner.kind === 'coordinator' || owner.kind === 'thread') return owner.projectId;
  return config.provenance.projectId;
}

/** What holds a referrer: a chat card, a thread report, or an unknown kind (always live). */
function referrerHold(referrer: string, links: ArtifactRetentionLinks): ArtifactRetentionHold | null {
  const [kind, id] = referrer.split(':');
  if (kind === 'chat') return id && links.sessionExists(id) ? { kind: 'chat_card', referrer } : null;
  if (kind === 'thread-report') return id && links.threadExists(id) ? { kind: 'thread_report', referrer } : null;
  return { kind: 'reference', referrer };
}

/**
 * What keeps `config` past the limit, or null when it may be removed. `retentionDays` null keeps
 * everything (no limit set).
 */
export function artifactRetentionHold(
  config: ArtifactConfig,
  retentionDays: number | null,
  now: number,
  links: ArtifactRetentionLinks,
): ArtifactRetentionHold | null {
  if (retentionDays === null) return { kind: 'recent' };
  if (config.pinned) return { kind: 'pinned' };
  const changed = Date.parse(config.updatedAt);
  // An unreadable date never counts as old
  if (!Number.isFinite(changed) || now - changed <= retentionDays * DAY_MS) return { kind: 'recent' };
  for (const referrer of Object.keys(config.references ?? {})) {
    const hold = referrerHold(referrer, links);
    if (hold) return hold;
  }
  const projectId = artifactProjectId(config);
  if (projectId && links.projectExists(projectId)) return { kind: 'library', projectId };
  const owner = config.owner;
  if (owner.kind === 'thread' && links.threadExists(owner.threadId)) return { kind: 'owner' };
  if ((owner.kind === 'session' || owner.kind === 'coordinator') && links.sessionExists(owner.sessionId)) return { kind: 'owner' };
  return null;
}

/** The artifacts of `configs` that retention removes now. */
export function artifactsPastRetention(
  configs: readonly ArtifactConfig[],
  retentionDays: number | null,
  now: number,
  links: ArtifactRetentionLinks,
): ArtifactConfig[] {
  if (retentionDays === null) return [];
  return configs.filter((config) => artifactRetentionHold(config, retentionDays, now, links) === null);
}
