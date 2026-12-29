/** A work item's page, `/o/:orgSlug/specs/:projectKey/items/:itemKey` (SPC-10 step 7): the way back to the list, and the item. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PanelRight } from 'lucide-react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import { ShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { PageBar, type PageBarGroup, type PageBarProps } from '../components/PageBar'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { withSheet } from '../components/sheet-address'
import { useSearchAndAgent } from '../components/useSearchAndAgent'
import { useConnectionsAction } from '../connections/useConnectionsAction'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { workItemsPath } from '../paths'
import { seesLess } from '../permissions'
import { ItemMemory } from './item-memory'
import { itemSheet } from './ItemLink'
import { useItemLookups } from './use-item-lookups'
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
}

/** The bar of the page. As in `FrameBar`, **Connections** (LNK-2) has the place of the search, which stands in the menu then. */
function ItemBar({ org, project, itemKey, isThere, connections, state, menu }: ItemBarProps) {
  const { t } = useTranslation()
  const [search, agent] = useSearchAndAgent(org, project)
  const heading = usePageHeadingFocus()
  const connected = useConnectionsAction(connections)
  return (
    <PageBar
      title={itemKey}
      isHeading={!isThere}
      headingRef={heading}
      state={state}
      actions={[connected ?? search, agent]}
      menu={[{ id: 'places', entries: [
        connected && search,
        { id: 'list', label: t('specs.workItems.page.openInList'), icon: PanelRight, data: { 'data-item-in-list': '' }, href: `${list(org, project)}${withSheet('', itemSheet(itemKey))}` },
      ] }, ...menu]}
    />
  )
}

function ItemPage({ org, project, itemKey, client }: { org: CurrentOrg; project: SpecProjectDetail; itemKey: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const { lookups, reload } = useItemLookups(client, org.orgId, project)
  const [memory] = useState(() => new ItemMemory())
  const isNew = useNewScreens()
  return (
    <WorkItemContent org={org} project={project} itemKey={itemKey} client={client} lookups={lookups} memory={memory} {...(isNew ? { heading: 1 as const } : {})} onProjectChanged={reload} onDeleted={() => navigateShell(list(org, project), { isGone: true })}>
      {({ item, is, buttons, body, state, menu }) =>
        is === 'missing' ? (
          <NotFoundPage />
        ) : isNew ? (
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
              />
            }
          >
            <ShownAs name={item?.title} />
            <div className="mx-auto w-full max-w-5xl min-w-0">
              {body}
              {is === 'loading' && <SkeletonRows rows={6} label={t('specs.workItems.page.loading')} />}
              {typeof is === 'object' && <SpecsProblemNotice problem={is.problem} onRetry={is.onRetry} comesBack={is.comesBack} />}
            </div>
          </ProjectFrame>
        ) : (
          <ProjectFrame
            orgSlug={org.slug}
            project={project}
            current="items"
            connections={item ? `work_item:${item.key}` : null}
            title={item ? <span className="flex min-w-0 flex-wrap items-baseline gap-2"><span className="font-mono">{item.key}</span><span className="min-w-0 break-words" {...nameProps(item.title, 300)} /></span> : itemKey}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <nav aria-label={t('specs.workItems.page.backLabel')} className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <ShellLink href={list(org, project)} className="text-label-sm text-foreground/70 hover:text-accent" data-item-back="">{t('specs.workItems.page.back')}</ShellLink>
              </nav>
              {buttons}
            </div>
            <ShownAs name={item?.title} />
            {body}
            {is === 'loading' && <SkeletonRows rows={6} label={t('specs.workItems.page.loading')} />}
            {typeof is === 'object' && <SpecsProblemNotice problem={is.problem} onRetry={is.onRetry} comesBack={is.comesBack} />}
          </ProjectFrame>
        )
      }
    </WorkItemContent>
  )
}

export default function WorkItemPage({ projectKey, itemKey, client = platform }: { projectKey: string; itemKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ItemPage key={`${org.orgId}:${project.id}:${itemKey}`} org={org} project={project} itemKey={itemKey} client={client} />} />
}
