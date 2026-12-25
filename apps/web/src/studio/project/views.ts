/**
 * The views of a project: each one shows the same files in its own way. To add one: its name in `PROJECT_VIEWS` (`paths.ts`), and a line
 * here with its word, its icon and its page. A view loads when it is first opened.
 */
import { lazy, type ComponentType } from 'react'
import { History, Workflow, type LucideIcon } from 'lucide-react'
import type { StudioProject } from '@nexgile/platform-client'
import type { FileProblem, PackageFiles, ReadResult } from '@nexgile/agent-spec/files'
import type { ProjectView } from '../paths'

export interface ProjectViewProps {
  project: StudioProject
  /** The version that the files are from. It is the base of a save. */
  version: number
  files: PackageFiles
  /** What `files` say. */
  read: ReadResult
  /** What is wrong with them, with the file, the place in it and the line. */
  findings: readonly FileProblem[]
  /** The person may change the package: `studio.package.edit`. */
  mayEdit: boolean
  /** Reads the newest version, for example after a save. */
  onReload(): Promise<void>
}

export const VIEWS: Readonly<Record<ProjectView, { label: string; icon: LucideIcon; View: ComponentType<ProjectViewProps> }>> = {
  picture: { label: 'studio.project.views.picture', icon: Workflow, View: lazy(() => import('../canvas/WorkflowsView')) },
  versions: { label: 'studio.project.views.versions', icon: History, View: lazy(() => import('../changes/VersionsView')) },
}
