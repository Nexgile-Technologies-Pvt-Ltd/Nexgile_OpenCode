/**
 * Whether the search of Specs stands in the window's header (EAS-5, `specs.full_depth`): on every page of Specs at the same place, so no page
 * has a search of its own beside it. A page outside of the shell's frame keeps its own.
 */
import { useSetFlag } from '../../shell/flags'

/** The place in the header (`ShellFrame.tsx`), or null. */
export const headerPlace = (): HTMLElement | null => (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('[data-shell-search]'))

export function useSearchInHeader(orgId: string): boolean {
  return useSetFlag('specs.full_depth', orgId) && headerPlace() !== null
}
