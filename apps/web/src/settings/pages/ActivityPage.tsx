/**
 * Activity (WEB-18 step 6): `/o/<slug>/settings/activity`, for every member. The organisation's recent activity
 * (`activity.list`, newest first, 25 a page with "Load more"): who did what, as a sentence, when (relative, with the
 * exact time in its title), and a link to the workspace or the thread when the person may open that workspace (it is
 * in their `workspaces.list`). A workspace filter narrows it to one workspace. Rows of a workspace someone cannot open
 * never reach them: PLT-10 leaves them out of the answer.
 */
import { useEffect, useId, useMemo, useState } from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { Activity, History } from 'lucide-react'
import { SettingsCard } from '../components/SettingsCard'
import { ListCount, ListEmpty } from '../components/SettingsList'
import { useTranslation } from 'react-i18next'
import type { ActivitySummary, Workspace } from '@nexgile/platform-client'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { useNow } from '../../shell/use-now'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { usePagedList } from '../components/use-paged-list'
import { useNamesInOrg } from '../told-apart-in-org'
import { formatShortDateTime } from '../format'
import { activityLink, activitySentence, activityTitle, relativeTime } from './activity-model'

const FIELD = 'h-9 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** Pages of `workspaces.list` read for the filter and the links (100 each). */
const WORKSPACE_PAGES_MAX = 10

async function openableWorkspaces(orgId: string): Promise<Workspace[]> {
  const all: Workspace[] = []
  let cursor: string | undefined
  for (let page = 0; page < WORKSPACE_PAGES_MAX; page++) {
    const answer: { items: Workspace[]; nextCursor: string | null } = await platform.call('workspaces.list', { params: { orgId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    all.push(...answer.items)
    if (!answer.nextCursor) break
    cursor = answer.nextCursor
  }
  return all.sort((a, b) => a.name.localeCompare(b.name, shownLocale()))
}

export default function ActivityPage() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const id = useId()
  const [workspaceId, setWorkspaceId] = useState('')
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [now] = useNow()

  const [read, list] = usePagedList<ActivitySummary>(`activity:${org.orgId}:${workspaceId}`, cursor =>
    platform.call('activity.list', { params: { orgId: org.orgId }, query: { limit: 25, ...(workspaceId ? { workspaceId } : {}), ...(cursor ? { cursor } : {}) } }),
  )
  const nameInOrg = useNamesInOrg(org.orgId, useMemo(() => read.items.flatMap(({ actor, object }) => [actor, object]), [read.items]))
  const snapshot = { ...read, items: read.items.map(item => ({ ...item, actor: { ...item.actor, displayName: nameInOrg(item.actor) }, object: { ...item.object, displayName: nameInOrg(item.object) } })) }

  useEffect(() => {
    let live = true
    openableWorkspaces(org.orgId).then(
      found => {
        if (live) setWorkspaces(found)
      },
      () => {
        // Without the list the page shows no filter and no links: it never links to a workspace it cannot vouch for
      },
    )
    return () => {
      live = false
    }
  }, [org.orgId])

  const openable = useMemo(() => new Set(workspaces.map(ws => ws.id)), [workspaces])
  const workspaceName = useMemo(() => new Map(workspaces.map(ws => [ws.id, ws.name])), [workspaces])

  const columns: Column<ActivitySummary>[] = [
    {
      key: 'what',
      header: t('web.settings.activity.column.what'),
      cell: item => {
        const sentence = activitySentence(item, t)
        const href = activityLink(item, org.slug, openable)
        const title = activityTitle(item)
        const where = item.workspaceId ? workspaceName.get(item.workspaceId) : undefined
        return (
          <div className="flex min-w-0 flex-col gap-0.5" data-activity-verb={item.verb}>
            <span className="[overflow-wrap:anywhere] font-medium" data-activity-sentence="">{t(sentence.key, sentence.values)}</span>
            {(href || where) && (
              <span className="text-foreground/70">
                {href ? (
                  <a
                    href={href}
                    className="[overflow-wrap:anywhere] font-medium text-accent hover:underline"
                    data-activity-link=""
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
                      event.preventDefault()
                      navigateShell(href)
                    }}
                  >
                    {title && (item.verb.startsWith('thread.') || item.verb === 'task.finished') ? t('web.settings.activity.openThread', { workspace: where ?? t('web.settings.activity.theWorkspace') }) : t('web.settings.activity.openWorkspace', { workspace: where ?? t('web.settings.activity.theWorkspace') })}
                  </a>
                ) : (
                  where
                )}
              </span>
            )}
          </div>
        )
      },
    },
    {
      key: 'when',
      header: t('web.settings.activity.column.when'),
      className: 'whitespace-nowrap text-caption text-secondary sm:text-right',
      cell: item => (
        <time dateTime={item.occurredAt} title={formatShortDateTime(item.occurredAt, locale) ?? undefined}>
          {relativeTime(item.occurredAt, now, locale)}
        </time>
      ),
    },
  ]

  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.activity.title')}>{t('web.settings.activity.description')}</SettingsPageHeading>
      <SettingsCard
        id={`${id}-recent`}
        icon={Activity}
        title={<>{t('web.settings.activity.recent')}{snapshot.status === 'ready' && <ListCount count={snapshot.items.length} more={snapshot.hasMore} />}</>}
        toolbar={workspaces.length > 0 && (
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
            <label htmlFor={`${id}-workspace`} className="text-label-sm font-medium">{t('web.settings.activity.workspace')}</label>
            <select id={`${id}-workspace`} value={workspaceId} onChange={e => setWorkspaceId(e.target.value)} className={`${FIELD} w-full min-w-0 sm:w-64`} data-activity-workspace="">
              <option value="">{t('web.settings.activity.allWorkspaces')}</option>
              {workspaces.map(ws => <option key={ws.id} value={ws.id}>{ws.name}</option>)}
            </select>
          </div>
        )}
      >
        <SettingsTable
          name="activity"
          className="[&_thead]:bg-sunken [&_td]:py-3 [&_th:last-child]:text-right [&_tbody_tr:hover]:bg-fill-hover max-sm:[&_thead]:sr-only max-sm:[&_tbody_tr]:grid max-sm:[&_td:last-child]:pt-0"
          caption={t('web.settings.activity.caption')}
          columns={columns}
          snapshot={snapshot}
          rowKey={item => item.id}
          rowLabel={item => {
            const sentence = activitySentence(item, t)
            return `${t(sentence.key, sentence.values)}, ${relativeTime(item.occurredAt, now, locale)}`
          }}
          emptyText={<ListEmpty icon={History} title={t(workspaceId ? 'web.settings.activity.emptyWorkspace' : 'web.settings.activity.empty')} />}
          onLoadMore={() => void list.loadMore()}
          onRetry={() => void (snapshot.items.length > 0 ? list.loadMore() : list.load())}
        />
      </SettingsCard>
    </SettingsColumn>
  )
}
