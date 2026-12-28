/** What each place of a project says while nothing is in it (HLP-3): what it is for, in one sentence of 20 words at most. */
import { BookOpen, FileText, FlaskConical, FolderOpen, MessageSquareText, Palette, Sparkles, SquareKanban, Zap, type LucideIcon } from 'lucide-react'
import type { WordId } from './words'

interface PlaceWords {
  icon: LucideIcon
  heading: string
  sentence: string
  /** The word that its tip explains. */
  word: WordId
}

export const EMPTY_PLACES = {
  specs: { icon: FileText, heading: 'specs.help.empty.requirements.heading', sentence: 'specs.help.empty.requirements.sentence', word: 'requirement-page' },
  design: { icon: Palette, heading: 'specs.help.empty.designs.heading', sentence: 'specs.help.empty.designs.sentence', word: 'design' },
  items: { icon: SquareKanban, heading: 'specs.help.empty.work.heading', sentence: 'specs.help.empty.work.sentence', word: 'work-item' },
  tests: { icon: FlaskConical, heading: 'specs.help.empty.tests.heading', sentence: 'specs.help.empty.tests.sentence', word: 'test' },
  feedback: { icon: MessageSquareText, heading: 'specs.help.empty.feedback.heading', sentence: 'specs.help.empty.feedback.sentence', word: 'feedback-theme' },
  knowledge: { icon: BookOpen, heading: 'specs.help.empty.knowledge.heading', sentence: 'specs.help.empty.knowledge.sentence', word: 'knowledge' },
  automations: { icon: Zap, heading: 'specs.help.empty.automations.heading', sentence: 'specs.help.empty.automations.sentence', word: 'automation' },
  skills: { icon: Sparkles, heading: 'specs.help.empty.skills.heading', sentence: 'specs.help.empty.skills.sentence', word: 'skill' },
  /** A folder of the requirements, and one of the knowledge. */
  folder: { icon: FolderOpen, heading: 'specs.help.empty.folder.heading', sentence: 'specs.help.empty.folder.sentence', word: 'requirement-page' },
  knowledgeFolder: { icon: FolderOpen, heading: 'specs.help.empty.folder.heading', sentence: 'specs.help.empty.knowledgeFolder.sentence', word: 'knowledge' },
} as const satisfies Record<string, PlaceWords>

export type EmptyPlace = keyof typeof EMPTY_PLACES
