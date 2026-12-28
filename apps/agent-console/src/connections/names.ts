/** The names of the connections of an area. */
import { useMemo } from 'react'
import type { Setting } from '../settings/words.ts'
import { useAnswer } from '../state/console.tsx'

/** Those that the settings know, which are the ones of pages. */
export const namesIn = (settings: readonly Pick<Setting, 'name' | 'value' | 'file'>[]): string[] =>
  settings.filter(({ name, value, file }) => name.startsWith('connections.') && (value !== null || file !== null)).map(({ name }) => name.slice('connections.'.length))

/** The names that an area has already. Those of its settings file stand in the list of all connections alone. */
export function useTaken(area: string, settings: readonly Setting[]): readonly string[] {
  const { data } = useAnswer('connections.list', { params: { area } })
  return useMemo(() => [...new Set([...namesIn(settings), ...(data?.connections ?? []).map(({ name }) => name)])], [settings, data])
}

const LONGEST = 63
/** `sales`, and `sales-2` where the area has one with this name. */
export function freeName(wanted: string, taken: readonly string[]): string {
  if (!taken.includes(wanted)) return wanted
  for (let number = 2; ; number++) {
    const name = `${wanted.slice(0, LONGEST - 1 - String(number).length)}-${number}`
    if (!taken.includes(name)) return name
  }
}
