/**
 * A person's edits of a creation that is edited where it is drawn (a sheet, a whiteboard).
 *
 * The edits show at once and are written as a version when the grid or the board says so. The
 * agent, or another person of a shared workspace, may save a version meanwhile: the edits not saved
 * yet are then put into that version (`merge`), so neither side's work is lost, and an edit that was
 * refused because it came a moment too late is saved again on top of it.
 */

import type { ArtifactEditOutcome } from '../renderer-registry'

export interface ArtifactEditKeeperOptions<T> {
  /** The latest version's content; null when it cannot be read. */
  stored: T | null
  /** `mine`, made on `base`, put into `theirs`. */
  merge: (base: T, mine: T, theirs: T) => T
  write: (content: T) => void | Promise<ArtifactEditOutcome | void>
  /** The person's content to draw; null: the version's. */
  onDraft: (draft: T | null) => void
}

export class ArtifactEditKeeper<T> {
  private draft: T | null = null
  /** Edits that no version holds yet */
  private unsaved = false
  private saving = false
  /** Refused as stale before the newer version came in: saved again once it does */
  private saveAgain = false

  constructor(private readonly options: ArtifactEditKeeperOptions<T>) {}

  /** The person changed something. */
  change(next: T): void {
    this.unsaved = true
    this.show(next)
  }

  /** Another version is the latest one: the person's own, or somebody else's. */
  follow(stored: T | null): void {
    const base = this.options.stored
    if (stored === base) return
    this.options.stored = stored
    if (this.draft === null) return
    const kept = this.unsaved || this.saving
    if (kept && base !== null && stored !== null) this.show(this.options.merge(base, this.draft, stored))
    else if (!kept) this.show(null)
    if (!this.saveAgain) return
    this.saveAgain = false
    void this.save()
  }

  /** Writes what is shown as the next version, when no version holds it. */
  async save(): Promise<void> {
    if (this.draft === null || !this.unsaved) return
    const base = this.options.stored
    this.unsaved = false
    this.saving = true
    const outcome = await this.options.write(this.draft)
    this.saving = false
    if (outcome !== 'stale' && outcome !== 'failed') return
    // Kept for the next save; when a newer version was in the way, it goes on top of that one
    this.unsaved = true
    if (outcome === 'failed') return
    if (this.options.stored === base) this.saveAgain = true
    else await this.save()
  }

  private show(draft: T | null): void {
    this.draft = draft
    this.options.onDraft(draft)
  }
}
