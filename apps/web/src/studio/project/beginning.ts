/** What a new project begins with (TMS-2): nothing, or a whole process from a template. docs/agents/templates.md explains each. */
import type { StudioFileInput } from '@nexgile/platform-client'
import type { TemplateId } from '@nexgile/agent-spec/templates'
import { fetchCode } from '@nexgile/ui/lazy-part'

export type Beginning = 'empty' | TemplateId

interface Words {
  title: string
  /** What it is, in one sentence. */
  text: string
  /** When to take it, and when not. */
  when?: string
  whenNot?: string
}

/** In the order in which they are offered: when two of them fit, the one that stands higher has fewer agents. */
export const BEGINNINGS: Readonly<Record<Beginning, Words>> = {
  empty: { title: 'studio.templates.empty.title', text: 'studio.templates.empty.text' },
  'fixed-flow': { title: 'studio.templates.fixedFlow.title', text: 'studio.templates.fixedFlow.text', when: 'studio.templates.fixedFlow.when', whenNot: 'studio.templates.fixedFlow.whenNot' },
  supervisor: { title: 'studio.templates.supervisor.title', text: 'studio.templates.supervisor.text', when: 'studio.templates.supervisor.when', whenNot: 'studio.templates.supervisor.whenNot' },
  'side-by-side': { title: 'studio.templates.sideBySide.title', text: 'studio.templates.sideBySide.text', when: 'studio.templates.sideBySide.when', whenNot: 'studio.templates.sideBySide.whenNot' },
  'maker-reviewer': { title: 'studio.templates.makerReviewer.title', text: 'studio.templates.makerReviewer.text', when: 'studio.templates.makerReviewer.when', whenNot: 'studio.templates.makerReviewer.whenNot' },
  handover: { title: 'studio.templates.handover.title', text: 'studio.templates.handover.text', when: 'studio.templates.handover.when', whenNot: 'studio.templates.handover.whenNot' },
}

/** The files of version 1. The package is called as the project is, and every word of the template is loaded only now. */
export async function filesOf(beginning: Beginning, title: string): Promise<StudioFileInput[]> {
  if (beginning === 'empty') return []
  const [{ templateFiles }, { edit, idFrom }] = await fetchCode(() => Promise.all([import('@nexgile/agent-spec/templates'), import('@nexgile/agent-spec/edit')]))
  const named = edit(await templateFiles(beginning, idFrom(title, beginning, new Set())), { do: 'setField', file: 'agent-package.yaml', path: ['title'], value: title })
  if (!named.ok) throw new Error(named.problem.message)
  const decoder = new TextDecoder()
  return [...named.files].map(([path, bytes]) => ({ path, content: decoder.decode(bytes) }))
}
