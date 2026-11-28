/** THR-17: showing threads side by side on the project's Chat tab, from any tab of the project's page. */

import { useCallback } from 'react'
import { useSetAtom } from 'jotai'
import { projectOpenThreadAtom, projectPageOpenTabsAtom, projectSideBySideAtom } from '@/atoms/project-page'
import { sideBySideIds } from '@nexgile/shared/threads/attempts'

/** Shows the threads side by side (at most four) in place of the project chat; an empty list closes it. */
export function useShowSideBySide(projectSlug: string): (threadIds: readonly string[]) => void {
  const setCompared = useSetAtom(projectSideBySideAtom)
  const setPanes = useSetAtom(projectOpenThreadAtom)
  const setTabs = useSetAtom(projectPageOpenTabsAtom)
  return useCallback((threadIds: readonly string[]) => {
    const ids = sideBySideIds(threadIds)
    setCompared(prev => ({ ...prev, [projectSlug]: ids.length ? ids : undefined }))
    if (!ids.length) return
    setPanes(prev => ({ ...prev, [projectSlug]: undefined }))
    setTabs(prev => ({ ...prev, [projectSlug]: 'chat' }))
  }, [setCompared, setPanes, setTabs, projectSlug])
}
