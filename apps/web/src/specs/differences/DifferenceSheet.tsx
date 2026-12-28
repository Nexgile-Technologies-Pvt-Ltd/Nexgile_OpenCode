/**
 * DFT-3: a difference beside the document that it is about (`?sheet=difference:<number>`): the same question, sides and answers as on
 * its page, which the button of the sheet opens. A document's comments of the kind Differs lead here (`OpenDifference`).
 */
import { useTranslation } from 'react-i18next'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { DIFFERENCE } from '../comments/OpenDifference'
import { SideSheet } from '../components/SideSheet'
import type { SheetRef } from '../components/sheet-address'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { differencePath } from '../paths'
import { DifferenceView } from './DifferenceView'
import { ReadPlaceSheet } from './PlaceSheet'
import { DIFFERENCE_PLACE } from './SideCards'
import { sinceWords, standingWords } from './say'
import { useDifference } from './useDifference'

const numberOf = (id: string): number | null => (/^[1-9][0-9]{0,8}$/.test(id) ? Number(id) : null)

/** The sheets of differences on a page of a document: the question, and the place of a side. */
export function DifferenceSheets({ sheet, projectId, projectKey, client = platform }: { sheet: SheetRef | null; projectId: string; projectKey: string; client?: SpecsClient }) {
  const org = useCurrentOrg()
  if (sheet?.kind === DIFFERENCE_PLACE) return <ReadPlaceSheet key={sheet.id} sheet={sheet} org={org} projectId={projectId} projectKey={projectKey} client={client} />
  return sheet?.kind === DIFFERENCE ? <Question sheet={sheet} project={{ id: projectId, key: projectKey }} client={client} /> : null
}

function Question({ sheet, project, client }: { sheet: SheetRef; project: { id: string; key: string }; client: SpecsClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const number = numberOf(sheet.id)
  const { difference: d, problem, isReading, reload, put } = useDifference(client, org.orgId, project.id, number)
  const is = d ? 'ready' : number === null || problem?.gone || problem?.notAllowed ? 'missing' : problem ? { problem, onRetry: () => void reload(), isRetrying: isReading } : 'loading'
  return (
    <SideSheet sheet={sheet} title={number === null ? '' : t('specs.differences.sheetTitle', { number })} is={is} startWidth="wide" {...(number === null ? {} : { openFull: differencePath(org.slug, project.key, number) })}>
      {d && (
        <div className="flex min-w-0 flex-col gap-4 p-5" data-difference-sheet={d.number}>
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="text-label-sm text-foreground/70" data-difference-turn="">{standingWords(d, t)}</p>
            <h2 dir="auto" className="text-title font-semibold text-balance wrap-anywhere" data-difference-question="">{d.question}</h2>
            <p className="text-label-sm wrap-anywhere text-foreground/80" data-difference-since="">{sinceWords(d, t)}</p>
          </div>
          <DifferenceView client={client} org={org} project={project} difference={d} onChanged={put} reload={reload} isInside />
        </div>
      )}
    </SideSheet>
  )
}
