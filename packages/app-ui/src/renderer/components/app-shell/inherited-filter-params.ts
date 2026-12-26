import { findTaskLabel, getDescendantIds, type LabelConfig } from '@nexgile/shared/labels'

/** Filter mode for tri-state filtering: include shows only matching, exclude hides matching. */
export type FilterMode = 'include' | 'exclude'

export interface InheritedNewSessionParams {
  status?: string
  label?: string
  project?: string
}

const includeKeys = <K extends string>(m: Map<K, FilterMode>): K[] =>
  [...m.entries()].filter(([, mode]) => mode === 'include').map(([id]) => id)

/**
 * Resolve the "inherit sole active filter" rule for new sessions.
 *
 * Only include-mode filters are inheritance candidates — an excluded
 * status/label/project must NEVER be inherited (#970: a lone `Done → exclude`
 * filter used to create new sessions as `Done`). Inherit only when exactly one
 * include filter is active across statuses + labels + projects; otherwise return
 * null and let the caller fall back to the workspace default status.
 */
export function resolveInheritedFilterParams<S extends string, L extends string, P extends string>(
  statusFilter: Map<S, FilterMode>,
  labelFilter: Map<L, FilterMode>,
  projectFilter: Map<P, FilterMode>
): InheritedNewSessionParams | null {
  const statusIncludes = includeKeys(statusFilter)
  const labelIncludes = includeKeys(labelFilter)
  const projectIncludes = includeKeys(projectFilter)
  const total = statusIncludes.length + labelIncludes.length + projectIncludes.length
  if (total !== 1) return null
  if (statusIncludes.length === 1) return { status: statusIncludes[0] }
  if (labelIncludes.length === 1) return { label: labelIncludes[0] }
  if (projectIncludes.length === 1) return { project: projectIncludes[0] }
  return null
}

/**
 * The label filter a new chat starts with. A task opened from the board narrows the list to that task's own chats by its
 * label; a chat started afterwards is not one of them, so the task's label neither goes onto it nor hides it from the list.
 * The same map when it names no task.
 */
export function withoutTaskLabels(labelFilter: Map<string, FilterMode>, labelConfigs: LabelConfig[]): Map<string, FilterMode> {
  const root = findTaskLabel(labelConfigs)
  if (!root) return labelFilter
  const ofTasks = new Set([root.id, ...getDescendantIds(labelConfigs, root.id)])
  const kept = [...labelFilter].filter(([id, mode]) => mode !== 'include' || !ofTasks.has(id))
  return kept.length === labelFilter.size ? labelFilter : new Map(kept)
}
