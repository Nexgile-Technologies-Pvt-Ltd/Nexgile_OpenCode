/**
 * Opening Settings › Directory (#63) from elsewhere in the app with a filter:
 * the Plugins page opens it on plugins, the composer's source picker on
 * connectors. The page keeps the last filter while the app runs.
 */

import * as React from 'react'
import { navigate, routes } from '@/lib/navigate'

export type DirectoryFilter = 'all' | 'plugin' | 'connector'

let current: DirectoryFilter = 'all'
const listeners = new Set<(filter: DirectoryFilter) => void>()

function setCurrent(filter: DirectoryFilter): void {
  current = filter
  for (const listener of listeners) listener(filter)
}

/** Open Settings › Directory, optionally showing only plugins or only connectors */
export function openDirectory(filter: DirectoryFilter = 'all'): void {
  setCurrent(filter)
  navigate(routes.view.settings('directory'))
}

/** The directory filter, shared with openDirectory */
export function useDirectoryFilter(): [DirectoryFilter, (filter: DirectoryFilter) => void] {
  const [filter, setFilter] = React.useState<DirectoryFilter>(() => current)
  React.useEffect(() => {
    listeners.add(setFilter)
    setFilter(current)
    return () => {
      listeners.delete(setFilter)
    }
  }, [])
  return [filter, setCurrent]
}
