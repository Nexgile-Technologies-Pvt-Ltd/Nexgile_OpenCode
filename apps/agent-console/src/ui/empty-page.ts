import type { Texts } from '../i18n/index.ts'

/**
 * What stands in the place of the entries when a page of a list has none. Behind the first page that says nothing about the list, because others
 * decide, delete and take back while somebody reads on. `from`: where the page begins, as the address has it. `nothing`: of the first page.
 */
export const nothingOn = (t: Texts['t'], from: string | number | null, nothing: string): string => (from ? t('shell.list.emptyPage') : nothing)
