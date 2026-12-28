import { BookOpen, Code, FileText, FolderTree, GitPullRequest, FlaskConical, Link, MessageSquareText, Network, Puzzle, SquareKanban, type LucideIcon } from 'lucide-react'
import type { ConnectionKind } from '@nexgile/platform-client'

/** The picture of each kind of thing, as the side menu and the stages of a project have it. */
export const KIND_ICONS: Readonly<Record<ConnectionKind, LucideIcon>> = {
  knowledge: BookOpen,
  source: Link,
  theme: MessageSquareText,
  feedback: MessageSquareText,
  feature: Puzzle,
  spec: FolderTree,
  page: FileText,
  requirement: FileText,
  criterion: FileText,
  design: Network,
  work_item: SquareKanban,
  pull_request: GitPullRequest,
  code: Code,
  test: FlaskConical,
}
