/**
 * The views of a project: each one shows the same files in its own way. To add one: its name in `PROJECT_VIEWS` (`paths.ts`), and a line
 * here with its word, its icon and its page. A view loads when it is first opened.
 */
import { lazy, type ComponentType } from 'react'
import { BookOpen, FileCode, FlaskConical, GitBranch, History, ListChecks, MapPinned, MessageSquareText, PackageCheck, Table2, UsersRound, Workflow, type LucideIcon } from 'lucide-react'
import type { StudioProject } from '@nexgile/platform-client'
import type { Finding } from '@nexgile/agent-spec/check'
import type { PackageFiles, ReadResult } from '@nexgile/agent-spec/files'
import type { UndoHistory } from '../edit/edit-store'
import type { AsFile } from '../notes/use-notes'
import type { ProjectView } from '../paths'

export interface ProjectViewProps {
  project: StudioProject
  /** The version that the files are from. It is the base of a save. */
  version: number
  files: PackageFiles
  /** What `files` say. */
  read: ReadResult
  /** What the check found: errors and warnings, each with its file, line and repair. At most 200 (`MOST_FINDINGS`). */
  findings: readonly Finding[]
  /** The person may change the package: `studio.package.edit`. */
  mayEdit: boolean
  /** Reads the newest version, for example after a save. */
  onReload(): Promise<void>
  /** What the person can undo on the canvas. It stays while the page of the project is open, whichever view it shows. */
  history: UndoHistory
  /** The project as a file, and a file as a version of it (FLW-8). Undefined while this part of Studio is off. */
  asFile?: AsFile
}

interface ViewOfProject {
  label: string
  icon: LucideIcon
  View: ComponentType<ProjectViewProps>
  /** Only for who may change the package: nobody else is shown the way to it. */
  forEditors?: true
  /** What others save comes by itself while the page is open. Any other view has it as soon as the person comes back to the window. */
  isLive?: true
}

export const VIEWS: Readonly<Record<ProjectView, ViewOfProject>> = {
  picture: { label: 'studio.project.views.picture', icon: Workflow, View: lazy(() => import('../canvas/WorkflowsView')), isLive: true },
  code: { label: 'studio.project.views.code', icon: FileCode, View: lazy(() => import('../code/CodeView')) },
  map: { label: 'studio.project.views.map', icon: MapPinned, View: lazy(() => import('../ontology/MapView')) },
  documents: { label: 'studio.project.views.documents', icon: BookOpen, View: lazy(() => import('../documents/DocumentsView')) },
  tables: { label: 'studio.project.views.tables', icon: Table2, View: lazy(() => import('../tables/TablesView')) },
  assistant: { label: 'studio.project.views.assistant', icon: MessageSquareText, View: lazy(() => import('../assistant/AssistantView')), forEditors: true },
  try: { label: 'studio.project.views.try', icon: FlaskConical, View: lazy(() => import('../try/TryView')) },
  tests: { label: 'studio.project.views.tests', icon: ListChecks, View: lazy(() => import('../tests/TestsView')) },
  versions: { label: 'studio.project.views.versions', icon: History, View: lazy(() => import('../changes/VersionsView')) },
  releases: { label: 'studio.project.views.releases', icon: PackageCheck, View: lazy(() => import('../release/ReleasesView')) },
  git: { label: 'studio.project.views.git', icon: GitBranch, View: lazy(() => import('../git/GitView')) },
  members: { label: 'studio.project.views.members', icon: UsersRound, View: lazy(() => import('../access/MembersView')) },
}
