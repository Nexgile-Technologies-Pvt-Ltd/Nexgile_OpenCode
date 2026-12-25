/**
 * A project with the files of its newest version (STU-2's routes). A version never changes, so its files are read once: reading again asks
 * for the project only, and for the files when somebody saved a newer version.
 */
import type { StudioProject } from '@nexgile/platform-client'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { StudioClient } from '../home-store'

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

export class ProjectStore {
  private snapshot: ProjectSnapshot = { open: null, error: null, reading: true }
  private running: Promise<void> | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly client: StudioClient, private readonly orgId: string, private readonly projectId: string) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): ProjectSnapshot => this.snapshot

  read(): Promise<void> {
    if (this.running) return this.running
    this.set({ ...this.snapshot, reading: true })
    this.running = (async () => {
      const params = { orgId: this.orgId, projectId: this.projectId }
      try {
        const project = await this.client.call('studio.projects.get', { params })
        let { open } = this.snapshot
        if (open?.version !== project.version) {
          const { version, files } = await this.client.call('studio.versions.package', { params: { ...params, version: project.version } })
          const encoder = new TextEncoder()
          open = { project, version, files: new Map(files.map(({ path, content }) => [path, encoder.encode(content)])) }
        }
        this.set({ open: { ...open, project }, error: null, reading: false })
      } catch (error) {
        this.set({ ...this.snapshot, error, reading: false })
      } finally {
        this.running = null
      }
    })()
    return this.running
  }

  private set(next: ProjectSnapshot): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
