/**
 * A work item's page, `/o/:orgSlug/specs/:projectKey/items/:itemKey` (SPC-10 step 7): the way back to the list, and the item. Opened from the
 * sheet beside a list it goes on to the next one there (EAS-3).
 */
import { useCallback, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PanelRight } from 'lucide-react'
import type { SpecProjectDetail, WorkItemDetail } from '@nexgile/platform-client'
import NotFoundPage from '../../shell/NotFoundPage'
import { ShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { useWayFromHere } from '../../shell/router'
import { PageBar, type PageBarGroup, type PageBarProps } from '../components/PageBar'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { withSheet } from '../components/sheet-address'
import { useSearchAndAgent } from '../components/useSearchAndAgent'
import { WalkNote, WalkSteps } from '../components/walk/WalkSteps'
import { useConnectionsAction } from '../connections/useConnectionsAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { workItemsPath } from '../paths'
import { seesLess } from '../permissions'
import { useItemMemories, type ItemMemory } from './item-memory'
import { itemSheet } from './ItemLink'
import { useItemLookups, type ItemLookups } from './use-item-lookups'
import { useItemsWalk } from './walk'
import { WorkItemContent } from './WorkItemContent'

const list = (org: CurrentOrg, project: SpecProjectDetail) => workItemsPath(org.slug, project.key)

interface ItemBarProps extends Pick<PageBarProps, 'state'> {
  org: CurrentOrg
  project: SpecProjectDetail
  itemKey: string
  /** The item is there: its title is the heading of the page then. */
  isThere: boolean
  /** What the page is, for **Connections**; null while there is nothing, and for who sees less than the project. */
  connections: string | null
  menu: readonly PageBarGroup[]
  /** The steps through the list that it was opened from. */
  steps: ReactNode
}

/** The bar of the page. As in `FrameBar`, **Connections** (LNK-2) has the place of the search, which stands in the menu then. */
function ItemBar({ org, project, itemKey, isThere, connections, state, menu, steps }: ItemBarProps) {
  const { t } = useTranslation()
  const [search, agent] = useSearchAndAgent(org, project)
  const heading = usePageHeadingFocus()
  const connected = useConnectionsAction(connections)
  return (
    <PageBar
      title={itemKey}
      isHeading={!isThere}
      headingRef={heading}
      {...(steps ? { walk: steps } : {})}
      state={state}
      actions={[connected ?? search, agent]}
      menu={[{ id: 'places', entries: [
        connected && search,
        { id: 'list', label: t('specs.workItems.page.openInList'), icon: PanelRight, data: { 'data-item-in-list': '' }, href: `${list(org, project)}${withSheet('', itemSheet(itemKey))}` },
      ] }, ...menu]}
    />
  )
}

interface ItemPageProps {
  org: CurrentOrg
  project: SpecProjectDetail
  itemKey: string
  client: SpecsClient
  /** What was read of it beforehand, while the one before was open (EAS-3). */
  first: WorkItemDetail | null
  lookups: ItemLookups
  memory: ItemMemory
  steps(item: WorkItemDetail | null): ReactNode
  note: ReactNode
  onRead(item: WorkItemDetail): void
  onProjectChanged(): void
}

function ItemPage({ org, project, itemKey, client, first, lookups, memory, steps, note, onRead, onProjectChanged }: ItemPageProps) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  return (
    <WorkItemContent org={org} project={project} itemKey={itemKey} client={client} lookups={lookups} memory={memory} first={first} heading={1} onRead={onRead} onProjectChanged={onProjectChanged} onDeleted={() => leadOn(list(org, project), { isGone: true })}>
      {({ item, is, body, state, menu }) =>
        is === 'missing' ? (
          <NotFoundPage />
        ) : (
          <ProjectFrame
            orgSlug={org.slug}
            project={project}
            current="items"
            title={item ? `${item.key} ${item.title}` : itemKey}
            bar={
              <ItemBar
                org={org}
                project={project}
                itemKey={itemKey}
                connections={item && !seesLess(project) ? `work_item:${item.key}` : null}
                isThere={!!item}
                state={state && { label: state.label, tone: state.tone, control: state.chip }}
                menu={menu}
                steps={steps(item)}
              />
            }
          >
            <ShownAs name={item?.title} />
            <div className="mx-auto w-full max-w-5xl min-w-0">
              {note}
              {body}
              {is === 'loading' && <SkeletonRows rows={6} label={t('specs.workItems.page.loading')} />}
              {typeof is === 'object' && <SpecsProblemNotice problem={is.problem} onRetry={is.onRetry} comesBack={is.comesBack} />}
            </div>
          </ProjectFrame>
        )
      }
    </WorkItemContent>
  )
}

/** EAS-3: the item, and the way through the list that it was opened from. Opened from a link it stands alone: an item is in many lists. */
function WalkedItem({ org, project, itemKey, client }: { org: CurrentOrg; project: SpecProjectDetail; itemKey: string; client: SpecsClient }) {
  const { lookups, reload } = useItemLookups(client, org.orgId, project)
  // what was begun in an item is there again when the person comes back to it
  const memories = useItemMemories(org)
  const { walk, state, isWalk } = useItemsWalk(client, org, itemKey)
  const { t } = useTranslation()
  const onRead = useCallback((item: WorkItemDetail) => walk.knows({ id: item.key, key: item.key, title: item.title }, item), [walk])
  return (
    <ItemPage
      key={itemKey}
      org={org}
      project={project}
      itemKey={itemKey}
      client={client}
      first={walk.take(itemKey)}
      lookups={lookups}
      memory={memories.of(itemKey)}
      onRead={onRead}
      onProjectChanged={reload}
      steps={(item) => isWalk && <WalkSteps state={state} label={t('specs.walk.handedOn')} title={item?.title ?? null} onPress={(way) => walk.press(way)} />}
      note={isWalk && <WalkNote state={state} onPress={(way) => walk.press(way)} onLook={() => void walk.look()} />}
    />
  )
}

export default function WorkItemPage({ projectKey, itemKey, client = platform }: { projectKey: string; itemKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <WalkedItem key={`${org.orgId}:${project.id}`} org={org} project={project} itemKey={itemKey} client={client} />} />
}
