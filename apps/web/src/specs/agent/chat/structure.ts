/**
 * DOC-7: a structure of the specification that the agent proposes, as its card shows it (`ProposedStructure.tsx`): the folders in
 * order with their level, what goes into each, and how many of everything Create makes. Pure; the unit tests call it.
 */
import type { AgentChatMessage, AgentChatProposal, AgentChatStructureFolder } from '@nexgile/platform-client'
import { sameFolderName } from '@nexgile/spec-model/spec-contents'

export type StructureProposal = Extract<AgentChatProposal, { kind: 'structure' }>
type DocumentCard = Extract<AgentChatProposal, { kind: 'document' }>
type T = (key: string, values?: Record<string, unknown>) => string

export interface StructureRow {
  folder: AgentChatStructureFolder
  /** 0 at the top. */
  level: number
  index: number
}

/** The folders as a tree reads: each before what is in it, in the order of the proposal. */
export function structureRows(folders: readonly AgentChatStructureFolder[]): StructureRow[] {
  const inside = new Map<number | null, number[]>()
  folders.forEach((f, i) => inside.set(f.parent, [...(inside.get(f.parent) ?? []), i]))
  const walk = (parent: number | null, level: number): StructureRow[] => (inside.get(parent) ?? []).flatMap((index) => [{ folder: folders[index]!, level, index }, ...walk(index, level + 1)])
  return walk(null, 0)
}

/** The answer's own new documents that go into the folder at `index`: each has a card with its text below the structure. */
export function cardsInFolder(folders: readonly AgentChatStructureFolder[], index: number, proposals: readonly AgentChatProposal[]): DocumentCard[] {
  const path: string[] = []
  for (let at: number | null = index; at !== null; at = folders[at]!.parent) path.unshift(folders[at]!.name)
  const isHere = (folder: readonly string[] | undefined) => folder?.length === path.length && folder.every((name, i) => sameFolderName(name, path[i]!))
  return proposals.filter((p): p is DocumentCard => p.kind === 'document' && isHere(p.folder))
}

/** "3 new folders, 4 new specs, 6 specs and documents put in a folder", without what there is none of. */
export function structureCounts(p: Pick<StructureProposal, 'folders'>, t: T): string {
  const folders = p.folders.filter((f) => !f.there).length
  const specs = p.folders.reduce((n, f) => n + f.specs.length, 0)
  const placed = p.folders.reduce((n, f) => n + f.entries.length, 0)
  return countsLine({ folders, specs, placed }, t)
}

export function countsLine(n: { folders: number; specs: number; placed: number }, t: T): string {
  return [
    n.folders > 0 ? t('specs.agent.chat.proposal.structureFolders', { count: n.folders }) : '',
    n.specs > 0 ? t('specs.agent.chat.proposal.structureSpecs', { count: n.specs }) : '',
    n.placed > 0 ? t('specs.agent.chat.proposal.structurePlaced', { count: n.placed }) : '',
  ]
    .filter(Boolean)
    .join(', ')
}

/** The cards of an answer as they are read: the structure first, as it says where the others go. */
export const cardsInOrder = (proposals: readonly AgentChatProposal[]): AgentChatProposal[] => [...proposals.filter((p) => p.kind === 'structure'), ...proposals.filter((p) => p.kind !== 'structure')]

/** What **Create all** makes, a structure first: the new documents of an answer often go into its folders. One alone has its own button. */
export function createdTogether(message: Pick<AgentChatMessage, 'proposals' | 'status'>): string[] {
  if (message.status === 'streaming') return []
  const waiting = message.proposals.filter((p) => !p.applied && (p.kind === 'structure' || p.kind === 'document'))
  if (waiting.length < 2) return []
  return cardsInOrder(waiting).map((p) => p.id)
}
