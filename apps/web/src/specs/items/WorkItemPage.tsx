/** A work item's page, `/o/:orgSlug/specs/:projectKey/items/:itemKey` (SPC-10 step 7): the way back to the list, and the item. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { withSheet } from '../components/sheet-address'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { workItemsPath } from '../paths'
import { ItemMemory } from './item-memory'
import { itemSheet } from './ItemLink'
import { useItemLookups } from './use-item-lookups'
import { WorkItemContent } from './WorkItemContent'

const list = (org: CurrentOrg, project: SpecProjectDetail) => workItemsPath(org.slug, project.key)

function ItemPage({ org, project, itemKey, client }: { org: CurrentOrg; project: SpecProjectDetail; itemKey: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const { lookups, reload } = useItemLookups(client, org.orgId, project)
  const [memory] = useState(() => new ItemMemory())
  const isNew = useNewScreens()
  return (
    <WorkItemContent org={org} project={project} itemKey={itemKey} client={client} lookups={lookups} memory={memory} onProjectChanged={reload} onDeleted={() => navigateShell(list(org, project))}>
      {({ item, is, buttons, body }) =>
        is === 'missing' ? (
          <NotFoundPage />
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
                {isNew && item && <ShellLink href={`${list(org, project)}${withSheet('', itemSheet(itemKey))}`} className="text-label-sm text-foreground/70 hover:text-accent" data-item-in-list="">{t('specs.workItems.page.openInList')}</ShellLink>}
              </nav>
              {buttons}
            </div>
            {body}
            {is === 'loading' && <SkeletonRows rows={6} label={t('specs.workItems.page.loading')} />}
            {typeof is === 'object' && <SpecsProblemNotice problem={is.problem} onRetry={is.onRetry} />}
          </ProjectFrame>
        )
      }
    </WorkItemContent>
  )
}

export default function WorkItemPage({ projectKey, itemKey, client = platform }: { projectKey: string; itemKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ItemPage key={`${org.orgId}:${project.id}:${itemKey}`} org={org} project={project} itemKey={itemKey} client={client} />} />
}
