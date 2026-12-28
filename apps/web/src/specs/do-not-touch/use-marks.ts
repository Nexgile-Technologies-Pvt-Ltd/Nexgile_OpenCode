/** What must not be touched beside one design document, or on the page of a component (`specs.designMap.marks`), as it is now. */
import { useCallback, useEffect, useRef } from 'react'
import type { DesignMark, DesignMarksQuery } from '@nexgile/platform-client'
import { LINKS_REBUILD_MS, useProjectEventsOf } from '../design-docs/links-store'
import { useQuietRead, type ReadState } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'

/** The page and the cards in its text ask for the same in one moment. */
const underWay = new Map<string, Promise<DesignMark[]>>()

function read(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string, query: DesignMarksQuery): Promise<DesignMark[]> {
  const key = `${orgId}/${projectId}/${query.documentId ?? ''}/${query.component ?? ''}`
  const known = underWay.get(key)
  if (known) return known
  const mine = client.call('specs.designMap.marks', { params: { orgId, projectId }, query }).then((answer) => answer.items).finally(() => underWay.delete(key))
  underWay.set(key, mine)
  return mine
}

const NONE: DesignMark[] = []

/** `of` null: nothing is asked. */
export function useMarksBeside(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string, of: { documentId: string } | { component: string } | null): { state: ReadState<DesignMark[]>; reload(quiet: boolean): Promise<void> } {
  const [documentId, component] = [of && 'documentId' in of ? of.documentId : undefined, of && 'component' in of ? of.component : undefined]
  const get = useCallback(
    async () => (documentId !== undefined ? read(client, orgId, projectId, { documentId }) : component !== undefined ? read(client, orgId, projectId, { component }) : NONE),
    [client, orgId, projectId, documentId, component],
  )
  const answer = useQuietRead(get, orgId, of ? projectId : null)
  const { reload } = answer
  // the blocks of a text, and the places that it names, are read out just after it is stored
  const later = useRef<ReturnType<typeof setTimeout>>(undefined)
  useProjectEventsOf(orgId, of ? projectId : null, (event) => event.documentId !== undefined, () => {
    clearTimeout(later.current)
    later.current = setTimeout(() => void reload(true), LINKS_REBUILD_MS)
  })
  useEffect(() => () => clearTimeout(later.current), [reload])
  return answer
}
