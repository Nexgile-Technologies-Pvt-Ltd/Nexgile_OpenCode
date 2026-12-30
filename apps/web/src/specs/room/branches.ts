/** BIG-1: the parts of a product that can get a project of their own, without React. */
import type { FeatureTreeNode } from '@nexgile/platform-client'
import { titleMatches } from '../features/tree-model'

export interface Branch {
  id: string
  title: string
  /** The features of it, itself among them: those furthest below first, so that none moves up while they are deleted. */
  ids: readonly string[]
}

type Node = Pick<FeatureTreeNode, 'id' | 'title' | 'parentId'>

/**
 * The features at the top, each with everything below it. Where all of the product stands under one feature, those below that one:
 * else nothing could be divided.
 */
export function branchesOf(nodes: readonly Node[]): Branch[] {
  const below = Map.groupBy(nodes, (n) => n.parentId)
  const idsOf = (id: string): string[] => [...(below.get(id) ?? []).flatMap((child) => idsOf(child.id)), id]
  let tops = below.get(null) ?? []
  while (tops.length === 1 && below.has(tops[0]!.id)) tops = below.get(tops[0]!.id)!
  return tops.map(({ id, title }) => ({ id, title, ids: idsOf(id) }))
}

/** Of a longer list only the first are shown; the search finds the others. */
export const BRANCHES_SHOWN = 100

/** What the search leaves; those that are chosen stay in sight. */
export function branchesShown(branches: readonly Branch[], search: string, chosen: ReadonlySet<string>, locale: string): { shown: Branch[]; more: number } {
  const found = branches.filter((b) => chosen.has(b.id) || titleMatches(b.title, search, locale))
  const shown = found.filter((b, n) => n < BRANCHES_SHOWN || chosen.has(b.id))
  return { shown, more: found.length - shown.length }
}

/** The features of the chosen parts. */
export const idsIn = (branches: readonly Branch[], chosen: ReadonlySet<string>): string[] => branches.flatMap((b) => (chosen.has(b.id) ? b.ids : []))

export type BranchFault = 'none' | 'all'
/** Nothing goes, or nothing would stay. */
export function branchFault(branches: readonly Branch[], chosen: ReadonlySet<string>): BranchFault | null {
  if (chosen.size === 0) return 'none'
  return branches.every((b) => chosen.has(b.id)) ? 'all' : null
}
