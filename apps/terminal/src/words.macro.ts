import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Runs while the program is built (Bun macro): the app's texts whose keys begin so. */
export function textsOf(beginnings: string[]): Record<string, string> {
  const all = JSON.parse(readFileSync(join(import.meta.dir, '../../../packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
  return Object.fromEntries(Object.entries(all).filter(([key]) => beginnings.some((one) => key.startsWith(one))))
}
