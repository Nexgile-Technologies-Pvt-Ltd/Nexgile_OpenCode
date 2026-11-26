/**
 * What the artifact viewer shows (ART-16, #249), as plain functions so they are tested
 * without a window: the state of the content area, the "Version N is newer" banner, the
 * version arrows and the byline.
 */

import type { ArtifactVersion } from '@nexgile/core/types'
import { stickyFindingLabel, type StickyFindingLabel } from '@nexgile/shared/artifacts/fix-passes'

/** A version larger than this shows "too large to show" with Download (the store's own limit, ART-07). */
export const ARTIFACT_VIEW_MAX_BYTES = 5 * 1024 * 1024

export type ArtifactContentState =
  | { kind: 'loading' }
  | { kind: 'not-found' }
  | { kind: 'deleted' }
  | { kind: 'unreadable'; version: number }
  | { kind: 'too-large'; version: number; sizeBytes: number }
  | { kind: 'unknown-type'; type: string }
  | { kind: 'ready' }

export interface ArtifactContentInputs {
  /** The artifact was deleted while (or before) the viewer showed it. */
  deleted: boolean
  /** null: still loading; false: no such artifact. */
  found: boolean | null
  type?: string
  /** The version being shown, when known. */
  version?: { n: number; sizeBytes: number } | null
  /** The read of that version: null while loading, 'unreadable' when its file is missing. */
  read: 'loaded' | 'unreadable' | null
  hasRenderer: boolean
}

/** The content area's state, in the order the checks must run. */
export function artifactContentState(input: ArtifactContentInputs): ArtifactContentState {
  if (input.deleted) return { kind: 'deleted' }
  if (input.found === false) return { kind: 'not-found' }
  if (input.found === null || !input.version) return { kind: 'loading' }
  if (input.version.sizeBytes > ARTIFACT_VIEW_MAX_BYTES) {
    return { kind: 'too-large', version: input.version.n, sizeBytes: input.version.sizeBytes }
  }
  if (input.read === 'unreadable') return { kind: 'unreadable', version: input.version.n }
  if (!input.hasRenderer) return { kind: 'unknown-type', type: input.type ?? '' }
  if (input.read === null) return { kind: 'loading' }
  return { kind: 'ready' }
}

/**
 * The newer version the banner offers, or null. The viewer follows the latest version unless
 * the person chose an older one (by the arrows or an `artifacts/<id>/v/<n>` route); only then
 * does a new version show the banner instead of replacing the view.
 */
export function newerVersionBanner(viewing: number | null, current: number): number | null {
  if (viewing === null) return null
  return current > viewing ? current : null
}

/** The version the arrows move to from `viewing`, clamped to 1..current. */
export function stepVersion(viewing: number, delta: number, current: number): number {
  return Math.min(Math.max(viewing + delta, 1), Math.max(current, 1))
}

/**
 * The version the viewer follows after `selected` was chosen: null (follow the latest) when it is
 * the latest, so the next agent update shows in place.
 */
export function followedVersion(selected: number, current: number): number | null {
  return selected >= current ? null : selected
}

/** "notes.md": the artifact's name as a file name, with `extension`. */
export function artifactFileName(name: string, extension: string): string {
  const base = name
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  return `${base || 'artifact'}.${extension}`
}

/** A size for people: "820 B", "14 KB", "5.2 MB". */
export function formatArtifactBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Milliseconds since the epoch for a store time, which may be a number or an ISO string. */
export function artifactTime(value: number | string | undefined): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? 0 : parsed
  }
  return 0
}

/**
 * The language of a type whose content is source that builds into what the viewer draws (ART-68):
 * an `app`'s TSX. Such a type gets the Preview / Code switch; the Code view highlights the content
 * in that language. Null for every other type (a `code` artifact is its source already).
 */
export function artifactSourceLanguage(type: string | undefined): string | null {
  return type === 'app' ? 'tsx' : null
}

/** An error from the main process as the person reads it: without Electron's "Error invoking remote method …" prefix. */
export function readableIpcError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

const LEFT_LABELS: readonly StickyFindingLabel[] = ['contrast', 'cutOff', 'overflow']

/**
 * What the agent's last pass left on the version (`check.left`: contrast, cut-off or overflowing
 * text the person would see), as the card's words: the kinds, and each finding for the tooltip.
 */
export function cardLeftFindings(version: ArtifactVersion | null): { labels: StickyFindingLabel[]; lines: string[] } | null {
  const left = version?.check?.left
  if (!left || left.length === 0) return null
  const labels = LEFT_LABELS.filter(label => left.some(finding => stickyFindingLabel(finding.kind) === label))
  if (labels.length === 0) return null
  return { labels, lines: [...new Set(left.map(finding => finding.text))] }
}
