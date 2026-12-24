/**
 * The open points that concern a document of the project (a feature, a design, a steering file) or a place in it, above its
 * text: who works on it sees that something it says is not settled. A spec shows its own where it is approved
 * (`approvals/PointsToDecide.tsx`). Nothing is shown where no open point names the document.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { openPointKey, OPEN_POINT_LIMITS, type OpenPointList } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { ShellLink } from '../components/parts'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { openPointPath } from '../paths'

export interface PointsOfDocumentViewProps {
  points: readonly Pick<OpenPointList['items'][number], 'number' | 'title'>[]
  count: number
  orgSlug: string
  projectKey: string
}

export function PointsOfDocumentView({ points, count, orgSlug, projectKey }: PointsOfDocumentViewProps) {
  const { t } = useTranslation()
  if (points.length === 0) return null
  const words = t('specs.openPoints.ofDocument', { count })
  return (
    <section aria-label={words} className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-3 text-label-sm" data-document-points={count}>
      <p className="font-medium">{words}</p>
      <ul className="flex max-h-48 min-w-0 flex-col gap-1 overflow-y-auto">
        {points.map((point) => (
          <li key={point.number} className="min-w-0">
            <ShellLink href={openPointPath(orgSlug, projectKey, point.number)} title={point.title} className="line-clamp-2 rounded-sm underline underline-offset-2 wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-document-point={point.number}>
              <span className="font-mono">{openPointKey(point.number)}</span> <span dir="auto">{point.title}</span>
            </ShellLink>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function PointsOfDocument({ client, orgId, orgSlug, projectId, projectKey, documentId }: { client: Pick<SpecsClient, 'call'>; orgId: string; orgSlug: string; projectId: string; projectKey: string; documentId: string }) {
  const on = useFlag('specs.open_points', orgId)
  const [list, setList] = useState<Pick<OpenPointList, 'items' | 'counts'> | null>(null)
  const round = useRef(0)
  const read = useCallback(async () => {
    if (!on) return
    const mine = ++round.current
    try {
      const answer = await client.call('specs.openPoints.list', { params: { orgId, projectId }, query: { documentId, state: 'open', limit: OPEN_POINT_LIMITS.page } })
      if (mine === round.current) setList(answer)
    } catch {
      // the document is there without it, and the next event reads it again
    }
  }, [client, documentId, on, orgId, projectId])
  useEffect(() => {
    void read()
    return () => {
      round.current += 1
    }
  }, [read])
  useProjectEvents(orgId, projectId, () => void read())
  if (!list) return null
  return <PointsOfDocumentView points={list.items} count={list.counts.open} orgSlug={orgSlug} projectKey={projectKey} />
}
