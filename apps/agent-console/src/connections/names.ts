/** The names of the connections of an area. */
import type { Setting } from '../settings/words.ts'

/** The names that an area has already, on its pages or in its file. */
export const namesIn = (settings: readonly Pick<Setting, 'name' | 'value' | 'file'>[]): string[] =>
  settings.filter(({ name, value, file }) => name.startsWith('connections.') && (value !== null || file !== null)).map(({ name }) => name.slice('connections.'.length))

const LONGEST = 63
/** `sales`, and `sales-2` where the area has one with this name. */
export function freeName(wanted: string, taken: readonly string[]): string {
  if (!taken.includes(wanted)) return wanted
  for (let number = 2; ; number++) {
    const name = `${wanted.slice(0, LONGEST - 1 - String(number).length)}-${number}`
    if (!taken.includes(name)) return name
  }
}
