/**
 * EAS-1: what a person has the list of features show beside how complete each one is ("Show" above the list), kept in this browser for all of their
 * projects: `nexgile.specs.featureColumns.<userId>`. When each changed last is shown until they say otherwise; the places in the code, the file in the
 * repository and the changes below each feature stand under Details of a feature for whoever does not want them in the list.
 */
import { useCallback, useMemo } from 'react'
import { useKept } from '../../menu/menu-choices'

export const FEATURE_COLUMNS = ['changed', 'code', 'file', 'changes'] as const
export type FeatureColumn = (typeof FEATURE_COLUMNS)[number]
const AT_FIRST: readonly FeatureColumn[] = ['changed']

export function columnsIn(kept: string | null): readonly FeatureColumn[] {
  if (kept === null) return AT_FIRST
  const chosen = kept.split(' ')
  return FEATURE_COLUMNS.filter((id) => chosen.includes(id))
}

export function useFeatureColumns(userId: string | null): [readonly FeatureColumn[], (id: FeatureColumn) => void] {
  const [kept, set] = useKept(userId && `nexgile.specs.featureColumns.${userId}`)
  const shown = useMemo(() => columnsIn(kept), [kept])
  return [shown, useCallback((id: FeatureColumn) => set(FEATURE_COLUMNS.filter((one) => (one === id ? !shown.includes(one) : shown.includes(one))).join(' ')), [set, shown])]
}
