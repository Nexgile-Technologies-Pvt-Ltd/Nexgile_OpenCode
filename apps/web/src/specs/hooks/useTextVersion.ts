import { useRef } from 'react'
import { HeldVersion } from './held-version'

/**
 * The version that a save of one text names, for a page with several texts that are edited one by one. The page reads
 * itself again while an editor is open, so the version it shows can be newer than the words the person started from.
 *
 * - While nobody else changed this text, it is the page's version: another field that changed meanwhile is no conflict.
 * - Once the text changed, it stays the version from before that. The API then answers `version_conflict`, and the page
 *   asks before anything is replaced.
 */
export class TextVersion {
  private readonly held = new HeldVersion<number>()
  private startedFrom: string | null = null

  of(shown: { text: string; version: number }, editing: boolean): number {
    if (!editing || this.startedFrom === null) this.startedFrom = shown.text
    if (shown.text === this.startedFrom) this.held.told(shown.version)
    return this.held.of(shown.version, editing)
  }
}

/** `TextVersion` of one editor: `text` as the page shows it now, not what is typed. */
export function useTextVersion(text: string, version: number, editing: boolean): number {
  const held = useRef<TextVersion | null>(null)
  held.current ??= new TextVersion()
  return held.current.of({ text, version }, editing)
}
