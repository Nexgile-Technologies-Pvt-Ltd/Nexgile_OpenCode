import { Blocks, Bot, Box, BrainCircuit, Calculator, CodeXml, Drama, Eye, FilePenLine, FileText, Gavel, GitCompareArrows, Link2, ListChecks, MessageCircleQuestionMark, Package, Paperclip, Plug, Scale, ShieldCheck, Sparkles, StickyNote, Table2, Target, Waypoints, WholeWord, Workflow, Zap, type LucideIcon } from 'lucide-react'
import type { PartName } from '@nexgile/agent-spec/schema'

export const PART_ICON: Record<PartName, LucideIcon> = {
  manifest: Package, agents: Bot, workflows: Workflow, objects: Box, links: Link2, things: Blocks, matches: GitCompareArrows, words: WholeWord, numbers: Calculator, examples: MessageCircleQuestionMark, reads: Eye, rules: Gavel,
  actions: Zap, policies: ShieldCheck, python: CodeXml, javascript: CodeXml, connections: Plug, models: BrainCircuit, skills: Sparkles, skillFiles: Paperclip, templates: FilePenLine, tables: Table2, documents: FileText, facts: Waypoints, tests: ListChecks, judges: Scale, personas: Drama, wishes: Target, notes: StickyNote,
}
