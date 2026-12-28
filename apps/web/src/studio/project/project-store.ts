/**
 * A project with the files of its newest version (STU-2's routes). A version never changes, so its files are read once: reading again asks
 * for the project only, and for the files when somebody saved a newer version.
 *
 * `read` is for a person who waits: it says that it reads, and what went wrong. `look` is for a page that stays up to date by itself. A project
 * that is not there any more, or not for this person (ORG-1), goes from the page with everything of it.
 */
import type { StudioProject } from '@nexgile/platform-client'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { codeOf, reasonOf } from '../../shell/errors'
import type { StudioClient } from '../home-store'
import { isPassing } from '../studio-errors'

export interface OpenProject {
  project: StudioProject
  version: number
  files: PackageFiles
}
export interface ProjectSnapshot {
  open: OpenProject | null
  error: unknown
  reading: boolean
}

/** A network that is away for a moment is nothing to tell. After so many looks in a row the page is not up to date, and says so. */
const MISSED_LOOKS = 3

/** A file that did not change stays the same array: whoever read it knows it again (`PackageMemory`). */
function sameOr(before: Uint8Array | undefined, now: Uint8Array): Uint8Array {
  if (before?.length !== now.length) return now
  // a loop: a package has up to 20 million bytes, and a function for each of them takes ten times as long
  for (let at = 0; at < now.length; at++) if (before[at] !== now[at]) return now
  return before
}

export class ProjectStore {
  private snapshot: ProjectSnapshot = { open: null, error: null, reading: true }
  private reading: Promise<void> | null = null
  private looking: Promise<void> | null = null
  /** Looks in a row that got no answer. */
  private missed = 0
  private readonly listeners = new Set<() => void>()

  constructor(private readonly client: StudioClient, private readonly orgId: string, private readonly projectId: string) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): ProjectSnapshot => this.snapshot

  read(): Promise<void> {
    if (this.reading) return this.reading
    this.set({ ...this.snapshot, reading: true })
    // A look that is on its way may have been answered before the save that this is about
    this.reading = (this.looking ?? Promise.resolve()).then(() => this.ask(true)).finally(() => { this.reading = null })
    return this.reading
  }

  /** After a change of the project itself: a read that is on its way may have been answered before it. */
  async readAfter(): Promise<void> {
    await this.reading
    await this.read()
  }

  /**
   * Asks without a word whether there is something newer. Nothing is drawn again when there is not. `withFiles` false: for a view in which a
   * newer version waits until the person comes back to it. What they may do in the project, and what is locked, changes at once all the same.
   */
  look(withFiles = true): Promise<void> {
    if (this.reading) return this.reading
    return this.looking ??= this.ask(false, withFiles).finally(() => { this.looking = null })
  }

  private async ask(isAwaited: boolean, withFiles = true): Promise<void> {
    const params = { orgId: this.orgId, projectId: this.projectId }
    /** Somebody waits for the read after this look. */
    const still = () => ({ reading: !isAwaited && this.reading !== null })
    try {
      const said = await this.client.call('studio.projects.get', { params })
      let { open } = this.snapshot
      const project = !withFiles && open && open.version !== said.version ? { ...open.project, access: said.access, may: said.may, locks: said.locks } : said
      if (open?.version !== project.version) {
        const { version, files } = await this.client.call('studio.versions.package', { params: { ...params, version: project.version } })
        const encoder = new TextEncoder()
        const before = open?.files
        open = { project, version, files: new Map(files.map(({ path, content }) => [path, sameOr(before?.get(path), encoder.encode(content))])) }
      }
      this.missed = 0
      const { open: before, error } = this.snapshot
      const isSame = !isAwaited && open === before && error === null && JSON.stringify(before.project) === JSON.stringify(project)
      if (!isSame) this.set({ open: { ...open, project }, error: null, ...still() })
    } catch (error) {
      if (!isAwaited && isPassing(error) && ++this.missed < MISSED_LOOKS) return
      const isGone = codeOf(error) === 'not_found' && reasonOf(error) !== 'project_deleted'
      this.set({ open: isGone ? null : this.snapshot.open, error, ...still() })
    }
  }

  private set(next: ProjectSnapshot): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
