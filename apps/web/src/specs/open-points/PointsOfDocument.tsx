/**
 * The open points that concern a document of the project (a feature, a design, a steering file) or a place in it: who works on it sees
 * that something it says is not settled. They are one of the facts under the name of the page (`product-docs/ProjectDocFacts.tsx`,
 * PGE-5). A spec shows its own where it is approved (`approvals/PointsToDecide.tsx`).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { openPointKey, OPEN_POINT_LIMITS, type OpenPointList } from '@nexgile/platform-client'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { useFlag } from '../../shell/flags'
import { ShellLink } from '../components/parts'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { openPointPath, openPointsPath } from '../paths'

/** `more`: so many are open beside these. */
export function PointsList({ points, more = 0, orgSlug, projectKey }: { points: readonly Pick<OpenPointList['items'][number], 'number' | 'title'>[]; more?: number; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  return (
    <ul className="flex max-h-48 min-w-0 flex-col gap-1.5 overflow-y-auto">
      {points.map((point) => (
        <li key={point.number} className="min-w-0">
          <ShellLink href={openPointPath(orgSlug, projectKey, point.number)} title={point.title} className="line-clamp-2 rounded-sm underline underline-offset-2 wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-document-point={point.number}>
            <span className="font-mono">{openPointKey(point.number)}</span> <span dir="auto">{point.title}</span>
          </ShellLink>
        </li>
      ))}
      {more > 0 && <li><ShellLink href={openPointsPath(orgSlug, projectKey)} className="rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-points-more={more}>{t('common.andMore', { count: more, formatted: formatNumber(more) })}</ShellLink></li>}
    </ul>
  )
}

type Points = Pick<OpenPointList, 'items' | 'counts'>

/** The open points of a document; `documentId` null: they are not asked for. */
export function usePointsOfDocument(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string, documentId: string | null): { list: Points | null; isReading: boolean } {
  const on = useFlag('specs.open_points', orgId) && documentId !== null
  const [list, setList] = useState<Points | null>(null)
  const [isRead, setRead] = useState(false)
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
    setRead(true)
  }, [client, documentId, on, orgId, projectId])
  useEffect(() => {
    void read()
    return () => {
      round.current += 1
    }
  }, [read])
  useProjectEvents(orgId, on ? projectId : null, () => void read())
  return { list: on ? list : null, isReading: on && !isRead }
}
