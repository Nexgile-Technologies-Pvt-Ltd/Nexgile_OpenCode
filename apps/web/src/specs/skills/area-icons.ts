/** The symbol of each area of skills. */
import { BookOpen, CheckSquare, ClipboardList, Code, FlaskConical, History, MessageSquareText, Palette, Sparkles, type LucideIcon } from 'lucide-react'
import type { SkillArea } from './skill-list'

export const AREA_ICONS: Record<SkillArea, LucideIcon> = {
  requirements: ClipboardList,
  design: Palette,
  work_items: CheckSquare,
  tests: FlaskConical,
  feedback: MessageSquareText,
  knowledge: BookOpen,
  old_systems: History,
  coding_agents: Code,
  general: Sparkles,
}
