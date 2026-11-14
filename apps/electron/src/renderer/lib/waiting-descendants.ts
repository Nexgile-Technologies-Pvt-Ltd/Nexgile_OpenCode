/** Pending approvals belong to their child session; surface a link, never copy
 * or approve the request under the parent's identity. */
export function waitingDescendants<T extends { id: string; parentSessionId?: string; workspaceId: string; isArchived?: boolean }>(
  parentId: string,
  metas: ReadonlyMap<string, T>,
  permissions: ReadonlyMap<string, readonly unknown[]>,
): T[] {
  const parent = metas.get(parentId)
  if (!parent) return []
  return [...metas.values()].filter(meta => {
    if (meta.id === parentId || meta.isArchived || meta.workspaceId !== parent.workspaceId || !permissions.get(meta.id)?.length) return false
    const seen = new Set<string>([meta.id])
    let ancestor = meta.parentSessionId
    while (ancestor && !seen.has(ancestor)) {
      if (ancestor === parentId) return true
      seen.add(ancestor)
      const node = metas.get(ancestor)
      if (!node || node.workspaceId !== parent.workspaceId) return false
      ancestor = node.parentSessionId
    }
    return false
  })
}
