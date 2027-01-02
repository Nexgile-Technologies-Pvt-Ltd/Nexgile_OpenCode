/**
 * The open points that concern the spec, in the Approve dialog (REG-1.3): how many there are, whether the policy lets
 * nobody approve before they are decided, and a link to each. A point opens in a new tab, so the dialog and the note
 * written in it stay; the page reads the approvals again when a point changes, and the list follows without a reload.
 *
 * A rule of a feature that looks wrong (RUL-4) is one of them. The same for the assumptions nobody confirmed that the spec rests on (REG-4), which block only where the policy says so,
 * and for what an agent proposed and nobody looked at, which blocks nothing.
 */
import { SPECS_LINK as LINK } from '../components/specs-styles'
import { useTranslation } from 'react-i18next'
import { openPointKey, type SpecApprovals } from '@nexgile/platform-client'
import { NO_FILTERS, pointFiltersSearch } from '../open-points/model'
import { openPointPath, openPointsPath } from '../paths'


export interface PointsPlace {
  orgSlug: string
  projectKey: string
  specId: string
}

/** `filters`: of the list behind **Show all**. Both kinds that somebody decides are counted together, so it has no filter for them. */
const WORDS = {
  contradiction: { count: 'specs.approvals.approve.openPoints', all: 'specs.approvals.approve.allPoints', filters: {} },
  assumption: { count: 'specs.approvals.approve.assumptions', all: 'specs.approvals.approve.allAssumptions', filters: { kind: 'assumption' } },
  proposed: { count: 'specs.approvals.approve.proposedPoints', all: 'specs.approvals.approve.allProposedPoints', filters: { state: 'proposed' } },
} as const

export function PointsToDecide({ kind = 'contradiction', points, at, blocks }: { kind?: keyof typeof WORDS; points: NonNullable<SpecApprovals['openPoints']>; at: PointsPlace; blocks: boolean }) {
  const { t } = useTranslation()
  const words = t(WORDS[kind].count, { count: points.count })
  return (
    <li className="flex min-w-0 flex-col gap-1" data-approve-points={points.count} data-approve-points-kind={kind}>
      <p role="status">
        {words}
        {blocks && points.count > 0 && <span className="text-destructive"> {t('specs.approvals.approve.blocks')}</span>}
      </p>
      {points.items.length > 0 && (
        <ul aria-label={words} className="flex max-h-48 min-w-0 flex-col gap-1.5 overflow-y-auto ps-3">
          {points.items.map((point) => (
            <li key={point.number} className="min-w-0">
              <a href={openPointPath(at.orgSlug, at.projectKey, point.number)} target="_blank" rel="noopener" title={point.title} className={`${LINK} line-clamp-2 wrap-anywhere`} data-approve-point={point.number}>
                <span className="font-mono">{openPointKey(point.number)}</span> <span dir="auto">{point.title}</span>
                <span className="sr-only"> {t('specs.sources.newTab')}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {points.count > points.items.length && (
        <a href={openPointsPath(at.orgSlug, at.projectKey, pointFiltersSearch({ ...NO_FILTERS, spec: at.specId, ...WORDS[kind].filters }))} target="_blank" rel="noopener" className={`${LINK} self-start`} data-approve-points-all="">
          {t(WORDS[kind].all, { count: points.count })}
          <span className="sr-only"> {t('specs.sources.newTab')}</span>
        </a>
      )}
    </li>
  )
}
