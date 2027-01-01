/**
 * What a document is connected to, as the first section of its tab **Connections** (PGE-3): the list of `ConnectionsSheet`, and a
 * button for the same as a map. A row opens beside the text, as a box of the map does.
 */
import { useEffect, useMemo, useState } from 'react'
import { Waypoints } from 'lucide-react'
import type { ConnectionKind, OpenConnectionNode, SpecProjectDetail } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useNow } from '../../shell/use-now'
import { SecondaryButton } from '../../pages/page-parts'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { openSheet } from '../components/sheet-address'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { boxHash, connectionsSheet } from './connections-address'
import { shownConnections } from './connections-model'
import { ConnectionsList } from './ConnectionsList'
import { useWords } from './ConnectionsMap'
import { HiddenConnections, MissingConnections } from './not-shown'
import { openConnections } from './open-connections'
import { useConnections } from './use-connections'

export interface ConnectedHereProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  /** What the page is, as the platform names it (`document:<id>`). */
  of: string
}

/** Only a requirement has a line in which something can be missing. */
const NO_GAPS = { makerOf: () => null, busy: null }

export function ConnectedHere({ org, project, client, of }: ConnectedHereProps) {
  const [opened, setOpened] = useState<readonly ConnectionKind[]>([])
  const { answer, problem, isGone, isReading, reload } = useConnections(client, { orgId: org.orgId, projectId: project.id }, of, opened)
  const [now, setNow] = useNow()
  useEffect(() => setNow(serverNow()), [answer, setNow])
  const words = useWords(now)
  const { t } = words
  const shown = useMemo(() => (answer ? { ...shownConnections(answer, opened), gaps: [] } : null), [answer, opened])
  const open = (node: OpenConnectionNode) => {
    const sheet = connectionsSheet({ of, view: 'list', box: boxHash(node.ref) })
    if (sheet) openSheet(sheet)
  }
  const unfold = (kind: ConnectionKind) => setOpened((was) => (was.includes(kind) ? was.filter((one) => one !== kind) : [...was, kind]))
  const isEmpty = shown !== null && shown.count === 0
  return (
    <section className="side-section" aria-labelledby="connected-here" aria-busy={answer === null && isReading} data-connected-here={shown?.count ?? ''}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="connected-here">{t('specs.frame.connected')}</h2>
        {shown && !isEmpty && (
          <SecondaryButton className="h-7 gap-1.5 px-2 text-label-sm" onClick={() => openConnections(of)} data-connected-map="">
            <Waypoints aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.frame.connectedMap')}
          </SecondaryButton>
        )}
      </div>
      {!answer && isReading && <SkeletonRows rows={3} label={t('specs.frame.connectedLoading')} />}
      {!answer && problem && <SpecsProblemNotice problem={problem} onRetry={reload} />}
      {((isGone && !isReading) || (isEmpty && answer?.missing.length === 0)) && <p className="text-muted-foreground" data-connected-nothing="">{t('specs.connections.nothing')}</p>}
      {answer && <MissingConnections answer={answer} words={words} onRetry={reload} isReading={isReading} />}
      {shown && !isEmpty && <ConnectionsList shown={shown} words={words} focus={null} hasStart={false} onOpen={open} onUnfold={unfold} gaps={NO_GAPS} />}
      {shown && shown.hidden > 0 && <HiddenConnections count={shown.hidden} words={words} />}
    </section>
  )
}
